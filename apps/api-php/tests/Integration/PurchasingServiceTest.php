<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Domain\DomainError;
use App\Domain\Products\ProductRepository;
use App\Domain\Products\ProductService;
use App\Domain\Purchasing\PurchasingRepository;
use App\Domain\Purchasing\PurchasingService;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

/** Port of apps/api/test/purchasing.service.test.ts: the same purchases must give the same results on MySQL/PHP. */
final class PurchasingServiceTest extends TestCase
{
    private const BRANCH = 'branch-1';
    private static Database $db;
    private \stdClass $clock;
    private ProductService $products;
    private PurchasingService $purchasing;
    /** @var array<string, array<string, mixed>> */
    private array $p = [];
    /** @var array<string, mixed> */
    private array $supplier;
    private int $n = 0;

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
        foreach ([['u-m', 'branch-1', 'MANAGER'], ['u-x', 'branch-2', 'OWNER']] as [$id, $branch, $role]) {
            self::$db->run('INSERT INTO users (id, branch_id, name, identifier, password_hash, role) VALUES (?,?,?,?,?,?)', [$id, $branch, $id, "$id@test", 'x', $role]);
        }
        $this->clock = new \stdClass();
        $this->clock->now = new \DateTimeImmutable('2026-11-01T10:00:00Z');
        $now = fn () => $this->clock->now;
        $this->products = new ProductService(self::$db, $now);
        $this->purchasing = PurchasingService::create(self::$db, $now);
        $this->p['tapal'] = $this->products->createProduct(self::BRANCH, ['name' => 'Tapal Danedar 100gm', 'unit' => 'PACK', 'costPrice' => 13800, 'salePrice' => 15000, 'openingStock' => 48]);
        $this->p['daal'] = $this->products->createProduct(self::BRANCH, ['name' => 'Daal Masoor 1kg', 'unit' => 'KG', 'costPrice' => 29000, 'salePrice' => 32000, 'openingStock' => 20]);
        $this->supplier = $this->purchasing->createSupplier(self::BRANCH, ['name' => 'Lucky Traders', 'phone' => '0321-1234567']);
        $this->n = 0;
    }

    private function manager(string $branch = self::BRANCH): array
    {
        return ['id' => 'u-m', 'branchId' => $branch, 'role' => 'MANAGER'];
    }

    /** @return array{purchase: array<string, mixed>, created: bool} */
    private function buy(array $items, array $extra = []): array
    {
        return $this->purchasing->createPurchase($this->manager(), ['clientId' => 'p' . ++$this->n, 'supplierId' => $this->supplier['id'], 'items' => $items] + $extra);
    }

    private function line(string $key = 'tapal', int|float $qty = 10, int|float $cost = 14000, array $extra = []): array
    {
        return ['productId' => $this->p[$key]['id'], 'quantity' => $qty, 'unitCost' => $cost] + $extra;
    }

    private function product(string $key): array
    {
        return $this->products->getProduct(self::BRANCH, $this->p[$key]['id']);
    }

    private function payable(): int
    {
        return $this->purchasing->getSupplier(self::BRANCH, $this->supplier['id'])['payable'];
    }

    private function assertRejected(string $code, callable $fn, ?array $details = null): void
    {
        try {
            $fn();
        } catch (DomainError $e) {
            $this->assertSame($code, $e->errorCode);
            if ($details !== null) {
                $this->assertSame($details, $e->details);
            }
            return;
        }
        $this->fail("expected $code");
    }

    private function untouched(): void
    {
        $this->assertEquals(48, $this->product('tapal')['onHand']);
        $this->assertSame(13800, $this->product('tapal')['costPrice']);
        $this->assertSame(0, $this->payable());
        $this->assertSame([], $this->purchasing->listPurchases(self::BRANCH, []));
    }

    // ---------------------------------------------------------------- suppliers

    public function testSupplierStartsWithNothingOwed(): void
    {
        $this->assertSame('Lucky Traders', $this->supplier['name']);
        $this->assertSame(0, $this->supplier['payable']);
        $s = $this->purchasing->createSupplier(self::BRANCH, ['name' => '  Al-Madina Mills  ']);
        $this->assertSame('Al-Madina Mills', $s['name']);
        $this->assertArrayNotHasKey('phone', $s);
    }

    public function testNameIsRequiredAndUnique(): void
    {
        $this->assertRejected('VALIDATION_FAILED', fn () => $this->purchasing->createSupplier(self::BRANCH, ['name' => '   ']), ['NAME_REQUIRED']);
        $this->assertRejected('NAME_TAKEN', fn () => $this->purchasing->createSupplier(self::BRANCH, ['name' => 'lucky TRADERS']));
        $this->assertSame('branch-2', $this->purchasing->createSupplier('branch-2', ['name' => 'Lucky Traders'])['branchId']);
    }

    public function testListSearchAndNotFound(): void
    {
        $this->purchasing->createSupplier(self::BRANCH, ['name' => 'Ali Brothers', 'phone' => '0300-5550000']);
        $names = fn (array $filter) => array_column($this->purchasing->listSuppliers(self::BRANCH, $filter), 'name');
        $this->assertSame(['Ali Brothers', 'Lucky Traders'], $names([]));
        $this->assertSame(['Lucky Traders'], $names(['search' => 'lucky']));
        $this->assertSame(['Ali Brothers'], $names(['search' => '5550']));
        $this->assertRejected('NOT_FOUND', fn () => $this->purchasing->getSupplier(self::BRANCH, 'nope'));
        $this->assertRejected('NOT_FOUND', fn () => $this->purchasing->getSupplier('branch-2', $this->supplier['id']));
    }

    // ---------------------------------------------------------------- purchases

    public function testPurchasePutsStockOnShelfAndRemembersWhatIsOwed(): void
    {
        ['purchase' => $p, 'created' => $created] = $this->buy([$this->line('tapal', 24, 14000)], ['paid' => 100000]);
        $this->assertTrue($created);
        $this->assertSame('PUR-000001', $p['purchaseNo']);
        $this->assertSame([336000, 0, 336000, 100000, 236000, 'CASH', 'u-m'], [$p['subtotal'], $p['discount'], $p['total'], $p['paid'], $p['credit'], $p['paymentMethod'], $p['userId']]);
        $this->assertSame('Tapal Danedar 100gm', $p['lines'][0]['name']);
        $this->assertEquals(72, $this->product('tapal')['onHand']);
        $this->assertSame(236000, $this->payable());
    }

    public function testStatementShowsPurchaseAndPaymentWithRunningBalance(): void
    {
        $this->buy([$this->line()], ['paid' => 40000, 'paymentMethod' => 'BANK_TRANSFER']);
        $ledger = $this->purchasing->ledger(self::BRANCH, $this->supplier['id']);
        $this->assertSame([['PURCHASE', 140000, 140000, null], ['PAYMENT', -40000, 100000, 'BANK_TRANSFER']], array_map(fn ($e) => [$e['type'], $e['amount'], $e['balance'], $e['method'] ?? null], $ledger));
    }

    public function testUnpaidIsAllUdhaarAndPaidInFullLeavesNothingNew(): void
    {
        $this->buy([$this->line()]);
        $this->assertSame(140000, $this->payable());
        $this->buy([$this->line()], ['paid' => 140000]);
        $this->assertSame(140000, $this->payable());
        $payments = array_filter($this->purchasing->ledger(self::BRANCH, $this->supplier['id']), fn ($e) => $e['type'] === 'PAYMENT');
        $this->assertCount(1, $payments);
    }

    public function testCostPriceBecomesWhatOneUnitReallyCostAfterDiscountAndChangeIsRecorded(): void
    {
        $this->buy([$this->line('tapal', 100, 14000)], ['discount' => 100000]);
        $p = $this->product('tapal');
        $this->assertSame(13000, $p['costPrice']);
        $this->assertSame(15000, $p['salePrice']);
        $history = $this->products->priceHistory(self::BRANCH, $this->p['tapal']['id']);
        $this->assertCount(1, $history);
        $this->assertSame([13800, 13000, 15000, 15000, 'u-m'], [$history[0]['oldCostPrice'], $history[0]['newCostPrice'], $history[0]['oldSalePrice'], $history[0]['newSalePrice'], $history[0]['changedBy']]);
    }

    public function testNewSalePriceCanBeSetInTheSameStep(): void
    {
        $this->buy([$this->line('tapal', 10, 14500, ['newSalePrice' => 16000])]);
        $p = $this->product('tapal');
        $this->assertSame([14500, 16000], [$p['costPrice'], $p['salePrice']]);
        $this->assertCount(1, $this->products->priceHistory(self::BRANCH, $this->p['tapal']['id']));
    }

    public function testNoPriceChangeWhenNothingChanged(): void
    {
        $this->buy([$this->line('tapal', 10, 13800)]);
        $this->assertCount(0, $this->products->priceHistory(self::BRANCH, $this->p['tapal']['id']));
    }

    public function testSeveralItemsIncludingLooseByKg(): void
    {
        ['purchase' => $p] = $this->buy([$this->line('tapal', 12, 14000), $this->line('daal', 25.5, 29200)]);
        $this->assertSame(168000 + 744600, $p['total']);
        $this->assertEquals(45.5, $this->product('daal')['onHand']);
    }

    public function testKeepsInvoiceNumberAndNote(): void
    {
        ['purchase' => $p] = $this->buy([$this->line('tapal', 1)], ['supplierInvoiceNo' => 'LT-4471', 'note' => 'gaari subah aayi']);
        $this->assertSame(['LT-4471', 'gaari subah aayi'], [$p['supplierInvoiceNo'], $p['note']]);
    }

    public function testNumbersCountUpAndAFailedPurchaseDoesNotUseUpANumber(): void
    {
        $a = $this->buy([$this->line('tapal', 1)]);
        $this->assertRejected('PRODUCT_NOT_FOUND', fn () => $this->buy([['productId' => 'nope', 'quantity' => 1, 'unitCost' => 100]]));
        $b = $this->buy([$this->line('tapal', 1)]);
        $this->assertSame(['PUR-000001', 'PUR-000002'], [$a['purchase']['purchaseNo'], $b['purchase']['purchaseNo']]);
    }

    public function testRepeatedRequestDoesNothingTheSecondTime(): void
    {
        $input = ['clientId' => 'same', 'supplierId' => $this->supplier['id'], 'items' => [$this->line()], 'paid' => 10000];
        $a = $this->purchasing->createPurchase($this->manager(), $input);
        $b = $this->purchasing->createPurchase($this->manager(), $input);
        $this->assertFalse($b['created']);
        $this->assertSame($a['purchase']['id'], $b['purchase']['id']);
        $this->assertEquals(58, $this->product('tapal')['onHand']);
        $this->assertSame(130000, $this->payable());
        $this->assertCount(1, $this->purchasing->listPurchases(self::BRANCH, []));
    }

    public function testListsNewestFirstAndShowsOne(): void
    {
        $other = $this->purchasing->createSupplier(self::BRANCH, ['name' => 'Ali Brothers']);
        $a = $this->buy([$this->line('tapal', 1)]);
        $b = $this->purchasing->createPurchase($this->manager(), ['clientId' => 'x', 'supplierId' => $other['id'], 'items' => [$this->line('tapal', 1)]]);
        $this->assertSame(['PUR-000002', 'PUR-000001'], array_column($this->purchasing->listPurchases(self::BRANCH, []), 'purchaseNo'));
        $this->assertSame([$b['purchase']['id']], array_column($this->purchasing->listPurchases(self::BRANCH, ['supplierId' => $other['id']]), 'id'));
        $this->assertSame($a['purchase']['id'], $this->purchasing->getPurchase(self::BRANCH, $a['purchase']['id'])['id']);
        $this->assertRejected('NOT_FOUND', fn () => $this->purchasing->getPurchase('branch-2', $a['purchase']['id']));
    }

    /** @return array<string, array{0: callable(self): mixed, 1: string, 2: ?list<string>}> */
    public static function badPurchases(): array
    {
        return [
            'no clientId' => [fn (self $t) => $t->purchasing->createPurchase($t->manager(), ['clientId' => '', 'supplierId' => $t->supplier['id'], 'items' => [$t->line()]]), 'VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']],
            'no items' => [fn (self $t) => $t->buy([]), 'VALIDATION_FAILED', ['EMPTY_PURCHASE']],
            'zero quantity' => [fn (self $t) => $t->buy([$t->line('tapal', 0)]), 'VALIDATION_FAILED', ['QUANTITY_INVALID']],
            'half a pack' => [fn (self $t) => $t->buy([$t->line('tapal', 2.5)]), 'VALIDATION_FAILED', ['QUANTITY_INVALID']],
            'fraction of a paisa' => [fn (self $t) => $t->buy([$t->line('tapal', 1, 1050 / 100)]), 'VALIDATION_FAILED', ['COST_INVALID']],
            'negative cost' => [fn (self $t) => $t->buy([$t->line('tapal', 1, -1)]), 'VALIDATION_FAILED', ['COST_INVALID']],
            'bad new selling price' => [fn (self $t) => $t->buy([$t->line('tapal', 1, 100, ['newSalePrice' => -5])]), 'VALIDATION_FAILED', ['PRICE_INVALID']],
            'same item twice' => [fn (self $t) => $t->buy([$t->line(), $t->line()]), 'VALIDATION_FAILED', ['PRODUCT_REPEATED']],
            'discount above the bill' => [fn (self $t) => $t->buy([$t->line()], ['discount' => 140101]), 'VALIDATION_FAILED', ['DISCOUNT_TOO_BIG']],
            'negative discount' => [fn (self $t) => $t->buy([$t->line()], ['discount' => -1]), 'VALIDATION_FAILED', ['DISCOUNT_INVALID']],
            'paid above total' => [fn (self $t) => $t->buy([$t->line()], ['paid' => 140001]), 'VALIDATION_FAILED', ['PAID_TOO_BIG']],
            'paid fraction' => [fn (self $t) => $t->buy([$t->line()], ['paid' => 10.5]), 'VALIDATION_FAILED', ['PAID_INVALID']],
            'unknown method' => [fn (self $t) => $t->buy([$t->line()], ['paid' => 100, 'paymentMethod' => 'GOLD']), 'VALIDATION_FAILED', ['PAYMENT_METHOD_INVALID']],
            'unknown item' => [fn (self $t) => $t->buy([['productId' => 'nope', 'quantity' => 1, 'unitCost' => 100]]), 'PRODUCT_NOT_FOUND', null],
            'unknown supplier' => [fn (self $t) => $t->purchasing->createPurchase($t->manager(), ['clientId' => 'z', 'supplierId' => 'nope', 'items' => [$t->line()]]), 'SUPPLIER_NOT_FOUND', null],
            'supplier of another branch' => [fn (self $t) => $t->purchasing->createPurchase($t->manager('branch-2'), ['clientId' => 'q', 'supplierId' => $t->supplier['id'], 'items' => [$t->line()]]), 'SUPPLIER_NOT_FOUND', null],
        ];
    }

    /** @dataProvider badPurchases */
    public function testBadPurchaseIsRefusedAndNothingChanges(callable $run, string $code, ?array $details): void
    {
        $this->assertRejected($code, fn () => $run($this), $details);
        $this->untouched();
    }

    public function testFailureHalfwayUndoesEverythingAndRetryWorks(): void
    {
        $failing = new class(self::$db) extends PurchasingRepository {
            public function insertPurchase(array $p): void
            {
                throw new \RuntimeException('simulated database failure');
            }
        };
        $now = fn () => $this->clock->now;
        $broken = new PurchasingService(self::$db, $now, $failing, new ProductRepository(self::$db));
        $input = ['clientId' => 'atomic', 'supplierId' => $this->supplier['id'], 'items' => [$this->line('tapal', 10, 13000)], 'paid' => 50000];
        try {
            $broken->createPurchase($this->manager(), $input);
            $this->fail('expected a failure');
        } catch (\RuntimeException $e) {
            $this->assertSame('simulated database failure', $e->getMessage());
        }
        $this->untouched();
        $ok = $this->purchasing->createPurchase($this->manager(), $input);
        $this->assertTrue($ok['created']);
        $this->assertSame('PUR-000001', $ok['purchase']['purchaseNo']);
    }

    // ---------------------------------------------------------------- paying the supplier

    public function testPayingReducesWhatWeOweAndShowsInStatement(): void
    {
        $this->buy([$this->line()]);
        $s = $this->purchasing->paySupplier(self::BRANCH, $this->supplier['id'], ['amount' => 50000, 'method' => 'EASYPAISA', 'note' => 'pehli qist']);
        $this->assertSame(90000, $s['payable']);
        $last = array_slice($this->purchasing->ledger(self::BRANCH, $this->supplier['id']), -1)[0];
        $this->assertSame(['PAYMENT', -50000, 'EASYPAISA', 'pehli qist', 90000], [$last['type'], $last['amount'], $last['method'], $last['note'], $last['balance']]);
    }

    public function testCanPayTheWholeBalanceButNotMore(): void
    {
        $this->buy([$this->line()]);
        $this->assertRejected('PAYMENT_EXCEEDS_BALANCE', fn () => $this->purchasing->paySupplier(self::BRANCH, $this->supplier['id'], ['amount' => 140001, 'method' => 'CASH']));
        $this->assertSame(0, $this->purchasing->paySupplier(self::BRANCH, $this->supplier['id'], ['amount' => 140000, 'method' => 'CASH'])['payable']);
        $this->assertRejected('PAYMENT_EXCEEDS_BALANCE', fn () => $this->purchasing->paySupplier(self::BRANCH, $this->supplier['id'], ['amount' => 1, 'method' => 'CASH']));
    }

    /** @dataProvider badAmounts */
    public function testBadPaymentAmountIsRefused(int|float $amount): void
    {
        $this->assertRejected('PAYMENT_INVALID', fn () => $this->purchasing->paySupplier(self::BRANCH, $this->supplier['id'], ['amount' => $amount, 'method' => 'CASH']));
    }

    /** @return array<string, array{0: int|float}> */
    public static function badAmounts(): array
    {
        return ['zero' => [0], 'negative' => [-5], 'fraction' => [10.5]];
    }

    public function testBadMethodAndUnknownSupplierAreRefused(): void
    {
        $this->assertRejected('PAYMENT_INVALID', fn () => $this->purchasing->paySupplier(self::BRANCH, $this->supplier['id'], ['amount' => 100, 'method' => 'GOLD']));
        $this->assertRejected('NOT_FOUND', fn () => $this->purchasing->paySupplier(self::BRANCH, 'nope', ['amount' => 100, 'method' => 'CASH']));
        $this->assertRejected('NOT_FOUND', fn () => $this->purchasing->paySupplier('branch-2', $this->supplier['id'], ['amount' => 100, 'method' => 'CASH']));
    }
}
