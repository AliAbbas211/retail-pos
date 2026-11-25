<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Core\Loyalty;
use App\Db\Database;
use App\Domain\Customers\CustomerRepository;
use App\Domain\Customers\CustomerService;
use App\Domain\DomainError;
use App\Domain\Products\ProductRepository;
use App\Domain\Products\ProductService;
use App\Domain\Sales\SaleRepository;
use App\Domain\Sales\SalesService;
use App\Domain\Settings\SettingsService;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

/** Port of apps/api/test/sales.service.test.ts: the same bills must give the same results on MySQL/PHP. */
final class SalesServiceTest extends TestCase
{
    private const BRANCH = 'branch-1';
    private static Database $db;
    private \stdClass $clock;
    private ProductService $products;
    private CustomerService $customers;
    private SettingsService $settings;
    private SalesService $sales;
    /** @var array<string, array<string, mixed>> */
    private array $p = [];
    /** @var array<string, mixed> */
    private array $kamran;

    public static function setUpBeforeClass(): void
    {
        self::$db = TestDatabase::create();
    }

    protected function setUp(): void
    {
        TestDatabase::reset(self::$db);
        foreach (['branch-1', 'branch-2'] as $id) {
            self::$db->run('INSERT INTO branches (id, name) VALUES (?, ?)', [$id, $id]);
        }
        foreach ([['u-owner', 'branch-1', 'OWNER'], ['u-cashier', 'branch-1', 'CASHIER'], ['u-m', 'branch-1', 'MANAGER'], ['u-x', 'branch-2', 'OWNER']] as [$id, $branch, $role]) {
            self::$db->run('INSERT INTO users (id, branch_id, name, identifier, password_hash, role) VALUES (?,?,?,?,?,?)', [$id, $branch, $id, "$id@test", 'x', $role]);
        }
        $this->clock = new \stdClass();
        $this->clock->now = new \DateTimeImmutable('2026-11-01T10:00:00Z');
        $now = fn () => $this->clock->now;
        $this->products = new ProductService(self::$db, $now);
        $this->customers = new CustomerService(self::$db, $now);
        $this->settings = new SettingsService(self::$db);
        $this->sales = SalesService::create(self::$db, $now);

        $b = self::BRANCH;
        $this->p['tapal'] = $this->products->createProduct($b, ['name' => 'Tapal Danedar 100gm', 'barcode' => '8961001234567', 'unit' => 'PACK', 'costPrice' => 13800, 'salePrice' => 15000, 'openingStock' => 48]);
        $this->p['daal'] = $this->products->createProduct($b, ['name' => 'Daal Masoor 1kg', 'barcode' => '8961009999991', 'unit' => 'KG', 'costPrice' => 29000, 'salePrice' => 32000, 'openingStock' => 20]);
        $this->p['pump'] = $this->products->createProduct($b, ['name' => 'Water Pump 1HP', 'unit' => 'PIECE', 'costPrice' => 1_000_000, 'salePrice' => 1_200_000, 'openingStock' => 5]);
        $this->p['cheeni'] = $this->products->createProduct($b, ['name' => 'Cheeni 1kg', 'barcode' => '8961007777771', 'unit' => 'PACK', 'costPrice' => 15000, 'salePrice' => 16500, 'openingStock' => 50, 'purchaseLimit' => ['quantity' => 5, 'period' => 'PER_ORDER']]);
        $this->p['ghee'] = $this->products->createProduct($b, ['name' => 'Ghee 1kg', 'barcode' => '8961006666661', 'unit' => 'PACK', 'costPrice' => 50000, 'salePrice' => 56000, 'openingStock' => 50, 'purchaseLimit' => ['quantity' => 5, 'period' => 'PER_DAY']]);
        $this->kamran = $this->customers->createCustomer($b, ['name' => 'Kamran Traders', 'phone' => '0300-1111111']);
    }

    private function owner(): array
    {
        return ['id' => 'u-owner', 'branchId' => self::BRANCH, 'role' => 'OWNER'];
    }

    private function cashier(?float $max = null): array
    {
        return ['id' => 'u-cashier', 'branchId' => self::BRANCH, 'role' => 'CASHIER'] + ($max !== null ? ['maxDiscountPercent' => $max] : []);
    }

    private function clockAt(string $iso): void
    {
        $this->clock->now = new \DateTimeImmutable($iso);
    }

    /** @return array<string, mixed> */
    private function sell(array $staff, string $clientId, array $items, int $cash, array $extra = []): array
    {
        return $this->sales->createSale($staff, ['clientId' => $clientId, 'items' => $items, 'payments' => [['method' => 'CASH', 'amount' => $cash]]] + $extra);
    }

    private function line(string $key, int|float $qty): array
    {
        return ['productId' => $this->p[$key]['id'], 'quantity' => $qty];
    }

    private function onHand(string $key): int|float
    {
        return $this->products->getProduct(self::BRANCH, $this->p[$key]['id'])['onHand'];
    }

    private function assertRejected(string $code, callable $fn): void
    {
        try {
            $fn();
        } catch (DomainError $e) {
            $this->assertSame($code, $e->errorCode);
            return;
        }
        $this->fail("expected $code");
    }

    // ---- a simple cash sale

    public function testSavesTheBillWithTotalsProfitAndReceiptNumber(): void
    {
        ['sale' => $s, 'created' => $created] = $this->sell($this->cashier(), 'a1', [$this->line('tapal', 4)], 60000);
        $this->assertTrue($created);
        $this->assertSame('000001', $s['receiptNo']);
        $this->assertSame([60000, 60000, 55200, 4800, 'COMPLETED'], [$s['subtotal'], $s['netTotal'], $s['costTotal'], $s['profit'], $s['status']]);
        $this->assertSame('Tapal Danedar 100gm', $s['lines'][0]['name']);
        $this->assertSame(15000, $s['lines'][0]['unitPrice']);
    }

    public function testReceiptsAreNumberedOneByOnePerBranch(): void
    {
        $a = $this->sell($this->owner(), 'a1', [$this->line('tapal', 1)], 15000)['sale'];
        $b = $this->sell($this->owner(), 'a2', [$this->line('tapal', 1)], 15000)['sale'];
        $this->assertSame(['000001', '000002'], [$a['receiptNo'], $b['receiptNo']]);
    }

    public function testServerPriceIsUsedAndClientPriceIgnored(): void
    {
        $s = $this->sell($this->cashier(), 'a1', [$this->line('tapal', 1) + ['unitPrice' => 1]], 15000)['sale'];
        $this->assertSame(15000, $s['netTotal']);
    }

    public function testSoldItemsLeaveStockIncludingLooseKg(): void
    {
        $this->sell($this->owner(), 'a1', [$this->line('tapal', 4), $this->line('daal', 2.5)], 60000 + 80000);
        $this->assertEquals(44, $this->onHand('tapal'));
        $this->assertEquals(17.5, $this->onHand('daal'));
    }

    public function testStockMayGoBelowZero(): void
    {
        $this->sell($this->owner(), 'a1', [$this->line('pump', 6)], 7_200_000);
        $this->assertEquals(-1, $this->onHand('pump'));
    }

    public function testNewBillsUseTheNewPriceOldBillsKeepTheirs(): void
    {
        $before = $this->sell($this->owner(), 'pc1', [$this->line('tapal', 4)], 60000)['sale'];
        $this->products->updatePrices(self::BRANCH, $this->p['tapal']['id'], ['salePrice' => 16000, 'costPrice' => 14000], 'u-owner');
        $after = $this->sell($this->owner(), 'pc2', [$this->line('tapal', 4)], 64000)['sale'];
        $this->assertSame([64000, 56000, 8000], [$after['netTotal'], $after['costTotal'], $after['profit']]);
        $old = $this->sales->getSale(self::BRANCH, $before['id']);
        $this->assertSame([60000, 4800], [$old['netTotal'], $old['profit']]);
    }

    // ---- discounts

    public function testItemAndBillDiscountsApplyInOrder(): void
    {
        $s = $this->sell($this->owner(), 'd1', [$this->line('tapal', 4) + ['discount' => ['type' => 'percent', 'value' => 10]]], 54000 - 4000, ['billDiscount' => ['type' => 'fixed', 'value' => 4000]])['sale'];
        $this->assertSame([60000, 6000, 4000, 50000], [$s['subtotal'], $s['itemDiscountTotal'], $s['billDiscount'], $s['netTotal']]);
    }

    public function testBelowCostIsWarnedAndProfitIsAfterDiscounts(): void
    {
        $s = $this->sell($this->owner(), 'd2', [$this->line('tapal', 4) + ['discount' => ['type' => 'percent', 'value' => 20]]], 48000)['sale'];
        $this->assertSame(48000 - 55200, $s['profit']);
        $this->assertContains('LINE_BELOW_COST', array_column($s['warnings'], 'code') ?: $s['warnings']);
    }

    public function testInvalidDiscountIsRejected(): void
    {
        $this->assertRejected('VALIDATION_FAILED', fn () => $this->sell($this->owner(), 'd3', [$this->line('tapal', 1) + ['discount' => ['type' => 'percent', 'value' => 150]]], 15000));
    }

    public function testCashierLimitBlocksAboveAndAllowsAtTheLimit(): void
    {
        $this->assertRejected('DISCOUNT_LIMIT_EXCEEDED', fn () => $this->sell($this->cashier(5), 'c1', [$this->line('tapal', 4) + ['discount' => ['type' => 'percent', 'value' => 5.5]]], 56700));
        $ok = $this->sell($this->cashier(5), 'c2', [$this->line('tapal', 4) + ['discount' => ['type' => 'percent', 'value' => 5]]], 57000);
        $this->assertTrue($ok['created']);
    }

    public function testCashierFixedDiscountIsComparedByEffectivePercent(): void
    {
        $this->assertRejected('DISCOUNT_LIMIT_EXCEEDED', fn () => $this->sell($this->cashier(5), 'c3', [$this->line('tapal', 4) + ['discount' => ['type' => 'fixed', 'value' => 3100]]], 56900));
        $this->assertTrue($this->sell($this->cashier(5), 'c4', [$this->line('tapal', 4) + ['discount' => ['type' => 'fixed', 'value' => 3000]]], 57000)['created']);
    }

    public function testCashierWithNoLimitCannotDiscountButManagerCan(): void
    {
        $item = [$this->line('tapal', 4) + ['discount' => ['type' => 'percent', 'value' => 1]]];
        $this->assertRejected('DISCOUNT_LIMIT_EXCEEDED', fn () => $this->sell($this->cashier(), 'c5', $item, 59400));
        $this->assertTrue($this->sell(['id' => 'u-m', 'branchId' => self::BRANCH, 'role' => 'MANAGER'], 'c6', $item, 59400)['created']);
    }

    // ---- validation

    public function testNeedsItemsAndAClientId(): void
    {
        $this->assertRejected('VALIDATION_FAILED', fn () => $this->sell($this->owner(), 'v1', [], 0));
        $this->assertRejected('VALIDATION_FAILED', fn () => $this->sell($this->owner(), '', [$this->line('tapal', 1)], 15000));
    }

    public function testRejectsZeroNegativeAndFractionalWholeUnits(): void
    {
        foreach ([0, -1, 1.5] as $i => $q) {
            $this->assertRejected('VALIDATION_FAILED', fn () => $this->sell($this->owner(), "q$i", [$this->line('tapal', $q)], 15000));
        }
    }

    public function testUnknownProductSavesNothing(): void
    {
        try {
            $this->sell($this->owner(), 'v2', [['productId' => 'nope', 'quantity' => 1]], 100);
            $this->fail('expected PRODUCT_NOT_FOUND');
        } catch (DomainError $e) {
            $this->assertSame('PRODUCT_NOT_FOUND', $e->errorCode);
            $this->assertSame(['nope'], $e->details);
        }
        $this->assertSame([], $this->sales->listSales(self::BRANCH));
    }

    public function testPaymentsPlusUdhaarMustEqualTheNetTotal(): void
    {
        $this->assertRejected('PAYMENT_MISMATCH', fn () => $this->sell($this->owner(), 'v3', [$this->line('tapal', 4)], 59999));
        $this->assertRejected('PAYMENT_MISMATCH', fn () => $this->sell($this->owner(), 'v4', [$this->line('tapal', 4)], 60001));
    }

    public function testBadPaymentMethodOrAmountIsRejectedAndSeveralMethodsAreFine(): void
    {
        $bad = fn (array $pay) => $this->sales->createSale($this->owner(), ['clientId' => uniqid('p'), 'items' => [$this->line('tapal', 1)], 'payments' => $pay]);
        $this->assertRejected('VALIDATION_FAILED', fn () => $bad([['method' => 'BARTER', 'amount' => 15000]]));
        $this->assertRejected('VALIDATION_FAILED', fn () => $bad([['method' => 'CASH', 'amount' => 150.5]]));
        $this->assertRejected('VALIDATION_FAILED', fn () => $bad([['method' => 'CASH', 'amount' => -1]]));
        $ok = $bad([['method' => 'CASH', 'amount' => 10000], ['method' => 'EASYPAISA', 'amount' => 5000]]);
        $this->assertSame([['method' => 'CASH', 'amount' => 10000], ['method' => 'EASYPAISA', 'amount' => 5000]], $ok['sale']['payments']);
    }

    // ---- udhaar

    public function testCreditNeedsACustomerAndAddsToTheLedger(): void
    {
        $items = [$this->line('tapal', 4)];
        $this->assertRejected('CUSTOMER_REQUIRED', fn () => $this->sell($this->owner(), 'u1', $items, 0, ['creditAmount' => 60000]));
        $this->sell($this->owner(), 'u2', $items, 20000, ['creditAmount' => 40000, 'customerId' => $this->kamran['id']]);
        $this->assertSame(40000, $this->customers->getCustomer(self::BRANCH, $this->kamran['id'])['udhaarBalance']);
        $this->sell($this->owner(), 'u3', $items, 60000, ['customerId' => $this->kamran['id']]);
        $this->assertSame(40000, $this->customers->getCustomer(self::BRANCH, $this->kamran['id'])['udhaarBalance']);
    }

    public function testCreditLimitCountsWhatIsAlreadyOwed(): void
    {
        $c = $this->customers->createCustomer(self::BRANCH, ['name' => 'Limited', 'phone' => '0301-2222222', 'creditLimit' => 100000]);
        $items = [$this->line('tapal', 4)];
        $this->sell($this->owner(), 'l1', $items, 0, ['creditAmount' => 60000, 'customerId' => $c['id']]);
        $this->assertRejected('CREDIT_LIMIT_EXCEEDED', fn () => $this->sell($this->owner(), 'l2', $items, 0, ['creditAmount' => 60000, 'customerId' => $c['id']]));
        $this->assertTrue($this->sell($this->owner(), 'l3', $items, 20000, ['creditAmount' => 40000, 'customerId' => $c['id']])['created']);
    }

    public function testCustomerOfAnotherBranchIsNotFound(): void
    {
        $foreign = $this->customers->createCustomer('branch-2', ['name' => 'Far', 'phone' => '0302-3333333']);
        $this->assertRejected('CUSTOMER_NOT_FOUND', fn () => $this->sell($this->owner(), 'u8', [$this->line('tapal', 4)], 60000, ['customerId' => $foreign['id']]));
    }

    // ---- loyalty

    public function testPerBillBigBillEarnsPointsSmallBillDoesNot(): void
    {
        $big = $this->sell($this->owner(), 'y1', [$this->line('pump', 1)], 1_200_000, ['customerId' => $this->kamran['id']])['sale'];
        $this->assertSame(120, $big['loyaltyEarned']);
        $this->assertSame(120, $this->customers->getCustomer(self::BRANCH, $this->kamran['id'])['points']);
        $small = $this->sell($this->owner(), 'y2', [$this->line('daal', 20)], 640000, ['customerId' => $this->kamran['id']])['sale'];
        $this->assertSame(0, $small['loyaltyEarned']);
        $walkIn = $this->sell($this->owner(), 'y3', [$this->line('pump', 1)], 1_200_000)['sale'];
        $this->assertSame(0, $walkIn['loyaltyEarned']);
    }

    public function testRedeemingPointsAndEarningOnWhatIsPaid(): void
    {
        $this->sell($this->owner(), 'y4', [$this->line('pump', 1)], 1_200_000, ['customerId' => $this->kamran['id']]);
        $s = $this->sell($this->owner(), 'y5', [$this->line('pump', 1)], 1_190_000, ['customerId' => $this->kamran['id'], 'redeemPoints' => 100])['sale'];
        $this->assertSame([100, 10000, 1_190_000, 119], [$s['loyaltyRedeemed'], $s['loyaltyRedeemedAmount'], $s['netTotal'], $s['loyaltyEarned']]);
        $this->assertSame(120 - 100 + 119, $this->customers->getCustomer(self::BRANCH, $this->kamran['id'])['points']);
    }

    public function testNeverRedeemsMoreThanTheBalanceAndNeedsACustomer(): void
    {
        $this->sell($this->owner(), 'y6', [$this->line('pump', 1)], 1_200_000, ['customerId' => $this->kamran['id']]);
        $s = $this->sell($this->owner(), 'y7', [$this->line('tapal', 4)], 60000 - 12000, ['customerId' => $this->kamran['id'], 'redeemPoints' => 9999])['sale'];
        $this->assertSame(120, $s['loyaltyRedeemed']);
        $this->assertRejected('CUSTOMER_REQUIRED', fn () => $this->sell($this->owner(), 'y8', [$this->line('tapal', 1)], 14000, ['redeemPoints' => 10]));
    }

    public function testSwitchedOffLoyaltyEarnsNothing(): void
    {
        $this->settings->setLoyalty(self::BRANCH, ['enabled' => false] + Loyalty::defaultConfig());
        $s = $this->sell($this->owner(), 'y9', [$this->line('pump', 1)], 1_200_000, ['customerId' => $this->kamran['id']])['sale'];
        $this->assertSame(0, $s['loyaltyEarned']);
    }

    public function testMonthlyModeTwoSixThousandBillsUnlockTheMonth(): void
    {
        $this->settings->setLoyalty(self::BRANCH, ['mode' => 'MONTHLY'] + Loyalty::defaultConfig());
        $six = [$this->line('daal', 18.75)];
        $a = $this->sell($this->owner(), 'm1', $six, 600000, ['customerId' => $this->kamran['id']])['sale'];
        $b = $this->sell($this->owner(), 'm2', $six, 600000, ['customerId' => $this->kamran['id']])['sale'];
        $this->assertSame([0, 120], [$a['loyaltyEarned'], $b['loyaltyEarned']]);
    }

    public function testMonthlyModeIgnoresLastMonthAndUsesShopTime(): void
    {
        $this->settings->setLoyalty(self::BRANCH, ['mode' => 'MONTHLY'] + Loyalty::defaultConfig());
        $six = [$this->line('daal', 18.75)];
        $this->clockAt('2026-10-20T10:00:00Z');
        $this->sell($this->owner(), 'm3', $six, 600000, ['customerId' => $this->kamran['id']]);
        $this->clockAt('2026-11-02T10:00:00Z');
        $this->assertSame(0, $this->sell($this->owner(), 'm4', $six, 600000, ['customerId' => $this->kamran['id']])['sale']['loyaltyEarned']);

        // 20:00 UTC on 31 Oct is 01:00 on 1 Nov in Pakistan: a new month.
        $other = $this->customers->createCustomer(self::BRANCH, ['name' => 'Second', 'phone' => '0303-4444444']);
        $this->clockAt('2026-10-31T10:00:00Z');
        $this->sell($this->owner(), 'm5', $six, 600000, ['customerId' => $other['id']]);
        $this->clockAt('2026-10-31T20:00:00Z');
        $this->assertSame(0, $this->sell($this->owner(), 'm6', $six, 600000, ['customerId' => $other['id']])['sale']['loyaltyEarned']);
    }

    // ---- offline sync

    public function testSameClientIdReturnsTheSameBillAndChangesNothing(): void
    {
        $send = fn () => $this->sell($this->owner(), 'off-1', [$this->line('pump', 1)], 200000, ['customerId' => $this->kamran['id'], 'creditAmount' => 1_000_000]);
        $first = $send();
        $again = $send();
        $this->assertTrue($first['created']);
        $this->assertFalse($again['created']);
        $this->assertSame($first['sale']['id'], $again['sale']['id']);
        $this->assertEquals(4, $this->onHand('pump'));
        $c = $this->customers->getCustomer(self::BRANCH, $this->kamran['id']);
        $this->assertSame([1_000_000, 120], [$c['udhaarBalance'], $c['points']]);
        $this->assertCount(1, $this->sales->listSales(self::BRANCH));
    }

    public function testListSalesGivesNewestFirstAtMostLimitAndFindsByReceiptNumberAsPlainText(): void
    {
        $owner = $this->owner();
        foreach (['l-1', 'l-2', 'l-3'] as $i => $id) {
            $this->clockAt('2026-03-0' . ($i + 1) . 'T10:00:00.000Z');
            $this->sell($owner, $id, [$this->line('tapal', 1)], 15000);
        }
        $numbers = fn (?int $limit = null, ?string $search = null) => array_map(
            static fn (array $x) => $x['receiptNo'],
            $this->sales->listSales(self::BRANCH, $limit, $search),
        );
        $all = $numbers();
        $this->assertCount(3, $all);
        $newestFirst = $all;
        rsort($newestFirst);
        $this->assertSame($newestFirst, $all);
        $this->assertSame(array_slice($all, 0, 2), $numbers(2));
        $this->assertSame([$all[1]], $numbers(null, $all[1]));
        $this->assertSame([], $numbers(null, '%'));
        $this->assertSame([], $numbers(null, '_'));
        $this->assertSame([], $numbers(null, 'ZZZ'));
        $this->assertSame([$all[0]], $numbers(1, '0'));
    }

    public function testListSalesAlsoMatchesTheCustomersNameNotOnlyTheReceiptNumber(): void
    {
        $owner = $this->owner();
        $kamranC = $this->customers->createCustomer(self::BRANCH, ['name' => 'Kamran Traders', 'phone' => '0300-1112222']);
        $bilalC = $this->customers->createCustomer(self::BRANCH, ['name' => 'Bilal Store', 'phone' => '0321-9998888']);
        $this->sell($owner, 'name-1', [$this->line('tapal', 1)], 15000, ['customerId' => $kamranC['id']]);
        $this->sell($owner, 'name-2', [$this->line('tapal', 1)], 15000);
        $bilal = $this->sell($owner, 'name-3', [$this->line('tapal', 1)], 15000, ['customerId' => $bilalC['id']]);

        $byName = $this->sales->listSales(self::BRANCH, null, 'Kamran');
        $this->assertCount(1, $byName);
        $this->assertSame($kamranC['id'], $byName[0]['customerId']);

        // partial, case-insensitive
        $this->assertCount(1, $this->sales->listSales(self::BRANCH, null, 'bilal sto'));

        // matches by receipt number still work alongside the name search
        $byReceipt = $this->sales->listSales(self::BRANCH, null, $bilal['sale']['receiptNo']);
        $this->assertSame($bilal['sale']['id'], $byReceipt[0]['id']);

        // a name nobody has, and no matching receipt number, finds nothing
        $this->assertSame([], $this->sales->listSales(self::BRANCH, null, 'ZZZ-NOBODY'));
    }

    public function testSameClientIdInAnotherBranchIsADifferentBill(): void
    {
        $this->sell($this->owner(), 'off-2', [$this->line('tapal', 1)], 15000);
        $other = $this->products->createProduct('branch-2', ['name' => 'X', 'unit' => 'PIECE', 'costPrice' => 100, 'salePrice' => 200, 'openingStock' => 5]);
        $res = $this->sell(['id' => 'u-x', 'branchId' => 'branch-2', 'role' => 'OWNER'], 'off-2', [['productId' => $other['id'], 'quantity' => 1]], 200);
        $this->assertTrue($res['created']);
    }

    public function testKeepsTheRealSaleTimeAndRejectsFutureOrNonDates(): void
    {
        $s = $this->sell($this->owner(), 'off-3', [$this->line('tapal', 1)], 15000, ['soldAt' => '2026-11-01T08:30:00Z'])['sale'];
        $this->assertSame('2026-11-01T08:30:00.000Z', $s['soldAt']);
        foreach (['2026-11-01T11:00:00Z', 'yesterday', 'now', '+1 day', '2026-02-31T10:00:00Z', ''] as $i => $bad) {
            try {
                $this->sell($this->owner(), "off-b$i", [$this->line('tapal', 1)], 15000, ['soldAt' => $bad]);
                $this->fail('expected SOLD_AT_INVALID');
            } catch (DomainError $e) {
                $this->assertSame(['SOLD_AT_INVALID'], $e->details);
            }
        }
    }

    // ---- purchase limits

    public function testCashierMayBuyUpToTheLimitNotAbove(): void
    {
        $this->assertTrue($this->sell($this->cashier(), 'lim-1', [$this->line('cheeni', 5)], 82500)['created']);
        $this->assertRejected('PURCHASE_LIMIT_EXCEEDED', fn () => $this->sell($this->cashier(), 'lim-2', [$this->line('cheeni', 6)], 99000));
        $this->assertEquals(45, $this->onHand('cheeni'));
    }

    public function testSameItemOnSeveralLinesAddsUpAndManagersMayExceed(): void
    {
        $this->assertRejected('PURCHASE_LIMIT_EXCEEDED', fn () => $this->sell($this->cashier(), 'lim-3', [$this->line('cheeni', 3), $this->line('cheeni', 3)], 99000));
        $this->assertTrue($this->sell(['id' => 'u-m', 'branchId' => self::BRANCH, 'role' => 'MANAGER'], 'lim-4', [$this->line('cheeni', 20)], 330000)['created']);
    }

    public function testPerDayLimitCountsTheSameCustomerToday(): void
    {
        $k = ['customerId' => $this->kamran['id']];
        $this->sell($this->cashier(), 'g1', [$this->line('ghee', 3)], 168000, $k);
        $this->assertRejected('PURCHASE_LIMIT_EXCEEDED', fn () => $this->sell($this->cashier(), 'g2', [$this->line('ghee', 3)], 168000, $k));
        $this->assertTrue($this->sell($this->cashier(), 'g3', [$this->line('ghee', 2)], 112000, $k)['created']);

        $this->clockAt('2026-11-02T10:00:00Z'); // next day: allowance starts again
        $this->assertTrue($this->sell($this->cashier(), 'g4', [$this->line('ghee', 5)], 280000, $k)['created']);

        $other = $this->customers->createCustomer(self::BRANCH, ['name' => 'Other', 'phone' => '0304-0000000']);
        $this->assertTrue($this->sell($this->cashier(), 'g5', [$this->line('ghee', 5)], 280000, ['customerId' => $other['id']])['created']);

        // walk-in: checked per bill only
        $this->assertTrue($this->sell($this->cashier(), 'g6', [$this->line('ghee', 5)], 280000)['created']);
        $this->assertRejected('PURCHASE_LIMIT_EXCEEDED', fn () => $this->sell($this->cashier(), 'g7', [$this->line('ghee', 6)], 336000));
    }

    public function testShopDayBoundaryIsMidnightInPakistan(): void
    {
        $k = ['customerId' => $this->kamran['id']];
        $this->clockAt('2026-11-01T18:30:00Z'); // 23:30 on 1 Nov in Pakistan
        $this->sell($this->cashier(), 'b1', [$this->line('ghee', 5)], 280000, $k);
        $this->clockAt('2026-11-01T19:30:00Z'); // 00:30 on 2 Nov: a new shop day
        $this->assertTrue($this->sell($this->cashier(), 'b2', [$this->line('ghee', 5)], 280000, $k)['created']);
    }

    public function testAdminChangesAndRemovesTheLimit(): void
    {
        $this->assertRejected('PURCHASE_LIMIT_EXCEEDED', fn () => $this->sell($this->cashier(), 'a-1', [$this->line('cheeni', 6)], 99000));
        $this->products->setPurchaseLimit(self::BRANCH, $this->p['cheeni']['id'], ['quantity' => 10, 'period' => 'PER_ORDER']);
        $this->assertTrue($this->sell($this->cashier(), 'a-2', [$this->line('cheeni', 6)], 99000)['created']);
        $this->products->setPurchaseLimit(self::BRANCH, $this->p['cheeni']['id'], null);
        $this->assertTrue($this->sell($this->cashier(), 'a-3', [$this->line('cheeni', 20)], 330000)['created']);
    }

    public function testRetriedBillIsReturnedAsItWasNotRecheckedAgainstTheLimit(): void
    {
        $first = $this->sell($this->cashier(), 'lim-retry', [$this->line('cheeni', 5)], 82500);
        $again = $this->sell($this->cashier(), 'lim-retry', [$this->line('cheeni', 5)], 82500);
        $this->assertFalse($again['created']);
        $this->assertSame($first['sale']['id'], $again['sale']['id']);
    }

    // ---- all or nothing

    public function testFailureHalfwayUndoesBillStockUdhaarAndReceiptNumber(): void
    {
        $failing = new class(self::$db) extends CustomerRepository {
            public function insertLoyalty(array $t): void
            {
                throw new \RuntimeException('simulated database failure');
            }
        };
        $now = fn () => $this->clock->now;
        $broken = new SalesService(self::$db, $now, new ProductRepository(self::$db), $failing, new SaleRepository(self::$db), new SettingsService(self::$db));
        try {
            $broken->createSale($this->owner(), ['clientId' => 'atomic-1', 'customerId' => $this->kamran['id'], 'items' => [$this->line('pump', 1)], 'payments' => [['method' => 'CASH', 'amount' => 200000]], 'creditAmount' => 1_000_000]);
            $this->fail('expected a failure');
        } catch (\RuntimeException $e) {
            $this->assertSame('simulated database failure', $e->getMessage());
        }
        $this->assertEquals(5, $this->onHand('pump'));
        $this->assertSame(0, $this->customers->getCustomer(self::BRANCH, $this->kamran['id'])['udhaarBalance']);
        $this->assertSame([], $this->sales->listSales(self::BRANCH));
        $ok = $this->sell($this->owner(), 'atomic-2', [$this->line('tapal', 1)], 15000)['sale'];
        $this->assertSame('000001', $ok['receiptNo']);
    }

    // ---- reading bills

    public function testGetSaleIsBranchScopedAndListIsNewestFirst(): void
    {
        $s = $this->sell($this->owner(), 'r1', [$this->line('tapal', 1)], 15000)['sale'];
        $this->assertSame($s['id'], $this->sales->getSale(self::BRANCH, $s['id'])['id']);
        $this->assertRejected('NOT_FOUND', fn () => $this->sales->getSale('branch-2', $s['id']));
        $this->clockAt('2026-11-01T11:00:00Z');
        $this->sell($this->owner(), 'r3', [$this->line('tapal', 2)], 30000);
        $this->assertSame(['000002', '000001'], array_column($this->sales->listSales(self::BRANCH), 'receiptNo'));
    }

    public function testCashierViewHidesCostAndProfit(): void
    {
        $s = $this->sell($this->owner(), 'v9', [$this->line('tapal', 4)], 60000)['sale'];
        $cashierView = SalesService::view($s, 'CASHIER');
        $this->assertArrayNotHasKey('costTotal', $cashierView);
        $this->assertArrayNotHasKey('profit', $cashierView);
        $this->assertArrayNotHasKey('cost', $cashierView['lines'][0]);
        $this->assertArrayHasKey('profit', SalesService::view($s, 'MANAGER'));
    }
}
