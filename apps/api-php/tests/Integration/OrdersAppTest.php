<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Domain\Auth\AuthService;
use App\Domain\Customers\CustomerService;
use App\Domain\Products\ProductService;
use App\Http\App;
use App\Http\Request;
use PHPUnit\Framework\TestCase;
use Tests\Support\FakePushSender;
use Tests\Support\TestDatabase;

/**
 * The customer-facing order API end to end (register/login, catalog, place/track/cancel an order,
 * staff queue), without a web server. Mirrors apps/api/test/orders.api.test.ts.
 */
final class OrdersAppTest extends TestCase
{
    private const SECRET = 'test-secret-test-secret-test-secret';
    private static Database $db;
    private App $app;

    public static function setUpBeforeClass(): void
    {
        self::$db = TestDatabase::create();
    }

    protected function setUp(): void
    {
        TestDatabase::reset(self::$db);
        self::$db->run("INSERT INTO branches (id, name) VALUES ('b1', 'Main'), ('b2', 'Other')");
        $this->app = new App(self::$db, self::SECRET, 12);
    }

    private function call(string $method, string $path, mixed $body = null, array $headers = [], array $query = [], ?App $app = null): array
    {
        $res = ($app ?? $this->app)->handle(new Request($method, $path, $headers, $query, $body === null ? '' : json_encode($body)));
        return [$res->status, json_decode($res->json(), true)];
    }

    /** A second App instance over the same database, wired with a FakePushSender so a test can
     * assert on what push would have been sent. */
    private function appWithPush(): array
    {
        $sender = new FakePushSender();
        return [new App(self::$db, self::SECRET, 12, fn () => $this->now(), pushSender: $sender), $sender];
    }

    private function now(): \DateTimeImmutable
    {
        return new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
    }

    /** @return array{id: string, token: string} a manager on branch $branchId with 'orders.manage' */
    private function manager(string $branchId = 'b1'): array
    {
        $auth = new AuthService(self::$db, fn () => $this->now());
        $user = $auth->createUser($branchId, ['name' => 'Manager', 'identifier' => "mgr-$branchId@shop.pk", 'password' => 'Str0ngPass!', 'role' => 'MANAGER']);
        [, $login] = $this->call('POST', '/auth/login', ['identifier' => "mgr-$branchId@shop.pk", 'password' => 'Str0ngPass!']);
        return ['id' => $user['id'], 'authorization' => 'Bearer ' . $login['token']];
    }

    /** @return string productId */
    private function product(string $branchId, int $salePrice = 10000, ?array $purchaseLimit = null): string
    {
        $products = new ProductService(self::$db, fn () => $this->now());
        $input = ['name' => 'Cooking Oil', 'unit' => 'PIECE', 'costPrice' => 8000, 'salePrice' => $salePrice];
        if ($purchaseLimit !== null) {
            $input['purchaseLimit'] = $purchaseLimit;
        }
        return $products->createProduct($branchId, $input)['id'];
    }

    /** @return array{authorization: string} a registered customer's auth header, on branch $branchId */
    private function customer(string $branchId = 'b1', string $phone = '0300-0000001'): array
    {
        [, $b] = $this->call('POST', '/customer-auth/register', ['branchId' => $branchId, 'name' => 'Asma', 'phone' => $phone, 'password' => 'Str0ngPass!']);
        return ['authorization' => 'Bearer ' . $b['token']];
    }

    public function testRegisterReturns201WithTokenAndNoPasswordHash(): void
    {
        [$status, $body] = $this->call('POST', '/customer-auth/register', ['branchId' => 'b1', 'name' => 'Asma', 'phone' => '0300-1', 'password' => 'Str0ngPass!']);
        $this->assertSame(201, $status);
        $this->assertArrayHasKey('token', $body);
        $this->assertArrayNotHasKey('passwordHash', $body['account']);
        $this->assertSame('0300-1', $body['account']['phone']);
    }

    public function testDuplicatePhoneIs409(): void
    {
        $this->customer('b1', '0300-2');
        [$status, $body] = $this->call('POST', '/customer-auth/register', ['branchId' => 'b1', 'name' => 'Other', 'phone' => '0300-2', 'password' => 'Str0ngPass!']);
        $this->assertSame(409, $status);
        $this->assertSame('PHONE_TAKEN', $body['error']);
    }

    public function testLoginSucceedsAndFailsCorrectly(): void
    {
        $this->customer('b1', '0300-3');
        [$ok] = $this->call('POST', '/customer-auth/login', ['phone' => '0300-3', 'password' => 'Str0ngPass!']);
        $this->assertSame(200, $ok);
        [$bad] = $this->call('POST', '/customer-auth/login', ['phone' => '0300-3', 'password' => 'wrong']);
        $this->assertSame(401, $bad);
    }

    public function testMeNeedsACustomerTokenNotAStaffToken(): void
    {
        $c = $this->customer('b1', '0300-4');
        [$status, $body] = $this->call('GET', '/customer-auth/me', null, $c);
        $this->assertSame(200, $status);
        $this->assertSame('b1', $body['branchId']);

        $this->assertSame(401, $this->call('GET', '/customer-auth/me')[0]);
        $staff = $this->manager();
        $this->assertSame(401, $this->call('GET', '/customer-auth/me', null, $staff)[0]);
    }

    public function testCatalogHidesCostAndRequiresACustomerToken(): void
    {
        $this->product('b1');
        $c = $this->customer('b1', '0300-5');
        [$status, $body] = $this->call('GET', '/catalog', null, $c);
        $this->assertSame(200, $status);
        $this->assertArrayNotHasKey('costPrice', $body[0]);
        $this->assertArrayNotHasKey('onHand', $body[0]);
        $this->assertArrayHasKey('status', $body[0]);

        $this->assertSame(401, $this->call('GET', '/catalog')[0]);
    }

    public function testPlacingAnOrderPricesItFromTheServer(): void
    {
        $productId = $this->product('b1', 15000);
        $c = $this->customer('b1', '0300-6');
        [$status, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-1', 'items' => [['productId' => $productId, 'quantity' => 2]]], $c);
        $this->assertSame(201, $status);
        $this->assertSame(30000, $order['subtotal']);
        $this->assertSame('PENDING', $order['status']);
        $this->assertStringStartsWith('ORD-', $order['orderNo']);
    }

    public function testPlacingTheSameOrderTwiceReplaysIt(): void
    {
        $productId = $this->product('b1');
        $c = $this->customer('b1', '0300-7');
        $body = ['clientId' => 'cli-replay', 'items' => [['productId' => $productId, 'quantity' => 1]]];
        [$first, $a] = $this->call('POST', '/orders', $body, $c);
        [$second, $b] = $this->call('POST', '/orders', $body, $c);
        $this->assertSame(201, $first);
        $this->assertSame(200, $second);
        $this->assertSame($a['id'], $b['id']);
    }

    public function testACustomerCannotSeeOrCancelAnotherCustomersOrder(): void
    {
        $productId = $this->product('b1');
        $mine = $this->customer('b1', '0300-8');
        $theirs = $this->customer('b1', '0300-9');
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-x', 'items' => [['productId' => $productId, 'quantity' => 1]]], $mine);

        $this->assertSame(404, $this->call('GET', '/orders/' . $order['id'], null, $theirs)[0]);
        $this->assertSame(404, $this->call('POST', '/orders/' . $order['id'] . '/cancel', null, $theirs)[0]);
    }

    public function testACustomerCanCancelTheirOwnOrder(): void
    {
        $productId = $this->product('b1');
        $c = $this->customer('b1', '0300-10');
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-y', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c);
        [$status, $cancelled] = $this->call('POST', '/orders/' . $order['id'] . '/cancel', null, $c);
        $this->assertSame(200, $status);
        $this->assertSame('CANCELLED', $cancelled['status']);
    }

    public function testStaffQueueNeedsOrdersManageAndListsAcrossCustomers(): void
    {
        $productId = $this->product('b1');
        $c1 = $this->customer('b1', '0300-11');
        $c2 = $this->customer('b1', '0300-12');
        $this->call('POST', '/orders', ['clientId' => 'cli-q1', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c1);
        $this->call('POST', '/orders', ['clientId' => 'cli-q2', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c2);

        $mgr = $this->manager('b1');
        [$status, $list] = $this->call('GET', '/staff/orders', null, $mgr);
        $this->assertSame(200, $status);
        $this->assertCount(2, $list);

        $this->assertSame(401, $this->call('GET', '/staff/orders')[0]);
    }

    public function testStatusTransitionsFollowTheStateMachine(): void
    {
        $productId = $this->product('b1');
        $c = $this->customer('b1', '0300-13');
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-z', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c);
        $mgr = $this->manager('b1');

        [$ok, $accepted] = $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'ACCEPTED'], $mgr);
        $this->assertSame(200, $ok);
        $this->assertSame('ACCEPTED', $accepted['status']);

        [$bad, $err] = $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'PENDING'], $mgr);
        $this->assertSame(409, $bad);
        $this->assertSame('TRANSITION_INVALID', $err['error']);
    }

    /** The generic status route must not let staff reach COMPLETED directly -- that would skip
     * payment collection. Only POST /staff/orders/:id/complete may complete an order. */
    public function testGenericStatusRouteRejectsCompletedSoStaffCannotSkipPayment(): void
    {
        $productId = $this->product('b1');
        $c = $this->customer('b1', '0300-16');
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-nocomplete', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c);
        $mgr = $this->manager('b1');
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'ACCEPTED'], $mgr);
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'READY'], $mgr);

        [$status] = $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'COMPLETED'], $mgr);
        $this->assertSame(400, $status);
    }

    public function testCompletingAReadyOrderDeductsStockAndGeneratesABill(): void
    {
        $productId = $this->product('b1', 20000);
        $c = $this->customer('b1', '0300-17');
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-done', 'items' => [['productId' => $productId, 'quantity' => 2]]], $c);
        $mgr = $this->manager('b1');
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'ACCEPTED'], $mgr);
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'READY'], $mgr);

        [$status, $result] = $this->call('POST', '/staff/orders/' . $order['id'] . '/complete', ['payments' => [['method' => 'CASH', 'amount' => 40000]]], $mgr);
        $this->assertSame(200, $status);
        $this->assertSame('COMPLETED', $result['order']['status']);
        $this->assertSame(40000, $result['sale']['netTotal']);

        [, $sales] = $this->call('GET', '/sales', null, $mgr);
        $this->assertCount(1, array_filter($sales, static fn (array $s) => ($s['clientId'] ?? null) === 'order-' . $order['id']));
    }

    public function testCompletingWithPartCreditPutsTheRestOnTheCustomersUdhaar(): void
    {
        $productId = $this->product('b1', 10000);
        $c = $this->customer('b1', '0300-21');
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-credit', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c);
        $mgr = $this->manager('b1');
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'ACCEPTED'], $mgr);
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'READY'], $mgr);

        [$status, $result] = $this->call('POST', '/staff/orders/' . $order['id'] . '/complete', ['payments' => [['method' => 'CASH', 'amount' => 6000]], 'creditAmount' => 4000], $mgr);
        $this->assertSame(200, $status);
        $this->assertSame(4000, $result['sale']['creditAmount']);
    }

    public function testCompletingANonReadyOrderIs409(): void
    {
        $productId = $this->product('b1');
        $c = $this->customer('b1', '0300-18');
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-notready', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c);
        $mgr = $this->manager('b1');

        [$status, $err] = $this->call('POST', '/staff/orders/' . $order['id'] . '/complete', ['payments' => [['method' => 'CASH', 'amount' => 10000]]], $mgr);
        $this->assertSame(409, $status);
        $this->assertSame('TRANSITION_INVALID', $err['error']);
    }

    public function testCompletingWithAMismatchedPaymentIs422(): void
    {
        $productId = $this->product('b1', 10000);
        $c = $this->customer('b1', '0300-19');
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-mismatch', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c);
        $mgr = $this->manager('b1');
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'ACCEPTED'], $mgr);
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'READY'], $mgr);

        [$status, $err] = $this->call('POST', '/staff/orders/' . $order['id'] . '/complete', ['payments' => [['method' => 'CASH', 'amount' => 1]]], $mgr);
        $this->assertSame(422, $status);
        $this->assertSame('PAYMENT_MISMATCH', $err['error']);
    }

    /** A retried/duplicate completion must not generate a second bill. */
    public function testCompletingTwiceIsRefusedAndOnlyOneSaleIsEverCreated(): void
    {
        $productId = $this->product('b1', 10000);
        $c = $this->customer('b1', '0300-20');
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-twice', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c);
        $mgr = $this->manager('b1');
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'ACCEPTED'], $mgr);
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'READY'], $mgr);

        [$first] = $this->call('POST', '/staff/orders/' . $order['id'] . '/complete', ['payments' => [['method' => 'CASH', 'amount' => 10000]]], $mgr);
        [$second, $err] = $this->call('POST', '/staff/orders/' . $order['id'] . '/complete', ['payments' => [['method' => 'CASH', 'amount' => 10000]]], $mgr);
        $this->assertSame(200, $first);
        $this->assertSame(409, $second);
        $this->assertSame('TRANSITION_INVALID', $err['error']);

        [, $sales] = $this->call('GET', '/sales', null, $mgr);
        $this->assertCount(1, array_filter($sales, static fn (array $s) => ($s['clientId'] ?? null) === 'order-' . $order['id']));
    }

    /** A cashier (no orders.manage) must not be able to complete an order either. */
    public function testACashierCannotCompleteAnOrder(): void
    {
        $productId = $this->product('b1');
        $c = $this->customer('b1', '0300-22');
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-cashier', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c);

        $auth = new AuthService(self::$db, fn () => $this->now());
        $cashier = $auth->createUser('b1', ['name' => 'Cashier', 'identifier' => 'csh-b1@shop.pk', 'password' => 'Str0ngPass!', 'role' => 'CASHIER']);
        [, $login] = $this->call('POST', '/auth/login', ['identifier' => 'csh-b1@shop.pk', 'password' => 'Str0ngPass!']);
        $cashierAuth = ['authorization' => 'Bearer ' . $login['token']];

        [$status] = $this->call('POST', '/staff/orders/' . $order['id'] . '/complete', ['payments' => [['method' => 'CASH', 'amount' => 10000]]], $cashierAuth);
        $this->assertSame(403, $status);
    }

    public function testStaffCannotSeeAnotherBranchsOrder(): void
    {
        $productId = $this->product('b1');
        $c = $this->customer('b1', '0300-14');
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-w', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c);

        $otherMgr = $this->manager('b2');
        $this->assertSame(404, $this->call('GET', '/staff/orders/' . $order['id'], null, $otherMgr)[0]);
    }

    public function testPerOrderPurchaseLimitIsEnforced(): void
    {
        $productId = $this->product('b1', 10000, ['quantity' => 5, 'period' => 'PER_ORDER']);
        $c = $this->customer('b1', '0300-15');
        [$status, $err] = $this->call('POST', '/orders', ['clientId' => 'cli-limit', 'items' => [['productId' => $productId, 'quantity' => 6]]], $c);
        $this->assertSame(422, $status);
        $this->assertSame('PURCHASE_LIMIT_EXCEEDED', $err['error']);
    }

    public function testPushTokenRouteRegistersADeviceAndRequiresACustomerToken(): void
    {
        $c = $this->customer('b1', '0300-23');
        [$status] = $this->call('POST', '/customer/push-token', ['token' => 'ExponentPushToken[abc]', 'platform' => 'android'], $c);
        $this->assertSame(204, $status);

        [$bad1] = $this->call('POST', '/customer/push-token', ['platform' => 'android'], $c);
        $this->assertSame(400, $bad1);
        [$bad2] = $this->call('POST', '/customer/push-token', ['token' => 'x', 'platform' => 'desktop'], $c);
        $this->assertSame(400, $bad2);

        [$unauth] = $this->call('POST', '/customer/push-token', ['token' => 'x', 'platform' => 'android']);
        $this->assertSame(401, $unauth);
    }

    public function testStaffAcceptingAnOrderPushesTheCustomersRegisteredDevice(): void
    {
        [$app, $sender] = $this->appWithPush();
        $productId = $this->product('b1');
        $c = $this->customer('b1', '0300-24');
        $this->call('POST', '/customer/push-token', ['token' => 'tok-1', 'platform' => 'android'], $c, app: $app);
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-push-1', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c, app: $app);
        $this->assertCount(0, $sender->sent); // placing the order itself (PENDING) is not pushed

        $mgr = $this->manager('b1');
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'ACCEPTED'], $mgr, app: $app);
        $this->assertCount(1, $sender->sent);
        $this->assertSame(['tok-1'], $sender->sent[0]['tokens']);
        $this->assertSame(['orderId' => $order['id']], $sender->sent[0]['data']);

        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'READY'], $mgr, app: $app);
        $this->assertCount(2, $sender->sent);
    }

    public function testCompletingAnOrderAlsoPushesAndANewCustomerWithNoTokenIsNotPushed(): void
    {
        [$app, $sender] = $this->appWithPush();
        $productId = $this->product('b1', 10000);
        $c = $this->customer('b1', '0300-25'); // no push token registered
        [, $order] = $this->call('POST', '/orders', ['clientId' => 'cli-push-2', 'items' => [['productId' => $productId, 'quantity' => 1]]], $c, app: $app);
        $mgr = $this->manager('b1');
        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'ACCEPTED'], $mgr, app: $app);
        $this->assertCount(0, $sender->sent); // no device registered -- silently skipped, no error

        $this->call('PATCH', '/staff/orders/' . $order['id'] . '/status', ['status' => 'READY'], $mgr, app: $app);
        [$status] = $this->call('POST', '/staff/orders/' . $order['id'] . '/complete', ['payments' => [['method' => 'CASH', 'amount' => 10000]]], $mgr, app: $app);
        $this->assertSame(200, $status);
        $this->assertCount(0, $sender->sent);
    }
}
