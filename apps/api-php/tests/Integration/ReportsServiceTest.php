<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Domain\Customers\CustomerService;
use App\Domain\DomainError;
use App\Domain\Products\ProductService;
use App\Domain\Purchasing\PurchasingService;
use App\Domain\Reports\ReportsService;
use App\Domain\Sales\ReturnsService;
use App\Domain\Sales\SalesService;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

/** Port of apps/api/test/reports.service.test.ts: the same shop must give the same reports on MySQL/PHP. */
final class ReportsServiceTest extends TestCase
{
    private const BRANCH = 'branch-1';
    private static Database $db;
    private \stdClass $clock;
    private ProductService $products;
    private CustomerService $customers;
    private SalesService $sales;
    private ReturnsService $returns;
    private PurchasingService $purchasing;
    private ReportsService $reports;
    /** @var array<string, array<string, mixed>> */
    private array $p = [];
    /** @var array<string, mixed> */
    private array $kamran;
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
        self::$db->run('INSERT INTO users (id, branch_id, name, identifier, password_hash, role) VALUES (?,?,?,?,?,?)', ['u-manager', 'branch-1', 'm', 'm@test', 'x', 'MANAGER']);
        $this->clock = new \stdClass();
        $this->clock->now = new \DateTimeImmutable('2026-11-01T10:00:00Z'); // 15:00 in Pakistan
        $now = fn () => $this->clock->now;
        $this->products = new ProductService(self::$db, $now);
        $this->customers = new CustomerService(self::$db, $now);
        $this->sales = SalesService::create(self::$db, $now);
        $this->returns = ReturnsService::create(self::$db, $now);
        $this->purchasing = PurchasingService::create(self::$db, $now);
        $this->reports = ReportsService::create(self::$db, $now);
        $b = self::BRANCH;
        $this->p['tapal'] = $this->products->createProduct($b, ['name' => 'Tapal Danedar 100gm', 'unit' => 'PACK', 'costPrice' => 13800, 'salePrice' => 15000, 'openingStock' => 48]);
        $this->p['daal'] = $this->products->createProduct($b, ['name' => 'Daal Masoor 1kg', 'unit' => 'KG', 'costPrice' => 29000, 'salePrice' => 32000, 'openingStock' => 20]);
        $this->p['pump'] = $this->products->createProduct($b, ['name' => 'Water Pump 1HP', 'unit' => 'PIECE', 'costPrice' => 1000000, 'salePrice' => 1200000, 'openingStock' => 5]);
        $this->p['cheeni'] = $this->products->createProduct($b, ['name' => 'Cheeni 1kg', 'unit' => 'PACK', 'costPrice' => 15000, 'salePrice' => 16500, 'openingStock' => 50]);
        $this->p['ghee'] = $this->products->createProduct($b, ['name' => 'Ghee 1kg', 'unit' => 'PACK', 'costPrice' => 50000, 'salePrice' => 56000, 'openingStock' => 50]);
        $this->kamran = $this->customers->createCustomer($b, ['name' => 'Kamran Traders', 'phone' => '0300-1111111']);
        $this->n = 0;
    }

    private function manager(): array
    {
        return ['id' => 'u-manager', 'branchId' => self::BRANCH, 'role' => 'MANAGER'];
    }

    private function setClock(string $iso): void
    {
        $this->clock->now = new \DateTimeImmutable($iso);
    }

    /** @param list<array{0: string, 1: int|float}> $items @return array<string, mixed> */
    private function sell(array $items, int $cash, array $extra = []): array
    {
        return $this->sales->createSale($this->manager(), [
            'clientId' => 's' . ++$this->n,
            'items' => array_map(fn (array $i) => ['productId' => $this->p[$i[0]]['id'], 'quantity' => $i[1]], $items),
            'payments' => $cash > 0 ? [['method' => 'CASH', 'amount' => $cash]] : [],
        ] + $extra)['sale'];
    }

    private function expectDomainError(string $code, array $details, callable $fn): void
    {
        try {
            $fn();
            $this->fail("expected $code");
        } catch (DomainError $e) {
            $this->assertSame($code, $e->errorCode);
            $this->assertSame($details, $e->details);
        }
    }

    // ------------------------------------------------------------ sales report

    public function testDefaultsToTheLast7DaysEndingTodayEmptyDaysIncluded(): void
    {
        $r = $this->reports->salesReport(self::BRANCH, []);
        $this->assertSame(['2026-10-26', '2026-11-01', 7], [$r['from'], $r['to'], count($r['days'])]);
        $this->assertSame([0, 0, 0], [$r['totals']['bills'], $r['totals']['netSales'], $r['totals']['profit']]);
    }

    public function testOnlyOneEndGivenTheOtherOneDefaults(): void
    {
        $this->assertSame('2026-11-04', $this->reports->salesReport(self::BRANCH, ['to' => '2026-11-10'])['from']);
        $this->assertSame('2026-11-01', $this->reports->salesReport(self::BRANCH, ['from' => '2026-10-30'])['to']);
    }

    public function testAddsUpBillsDiscountsCostAndProfit(): void
    {
        $this->sell([['tapal', 2]], 30000);
        $this->sell([['daal', 1]], 30000, ['billDiscount' => ['type' => 'fixed', 'value' => 2000]]);
        $r = $this->reports->salesReport(self::BRANCH, ['from' => '2026-11-01', 'to' => '2026-11-01']);
        $this->assertCount(1, $r['days']);
        $d = $r['days'][0];
        $this->assertSame(['2026-11-01', 2, 60000, 2000, 56600, 3400, 60000, 0], [$d['date'], $d['bills'], $d['grossSales'], $d['discounts'], $d['cost'], $d['profit'], $d['netSales'], $d['refunds']]);
        $this->assertSame(30000, $r['totals']['averageBill']);
    }

    public function testAReturnLowersNetSalesOnItsDayAndTakesTheCostBackWhenRestocked(): void
    {
        $sale = $this->sell([['tapal', 2]], 30000);
        $this->setClock('2026-11-02T10:00:00Z');
        $this->returns->createReturn($this->manager(), $sale['id'], ['clientId' => 'r1', 'items' => [['lineNo' => 1, 'quantity' => 1]]]);
        $r = $this->reports->salesReport(self::BRANCH, ['from' => '2026-11-01', 'to' => '2026-11-02']);
        $this->assertSame([30000, 27600, 2400], [$r['days'][0]['netSales'], $r['days'][0]['cost'], $r['days'][0]['profit']]);
        $d = $r['days'][1];
        $this->assertSame([1, 15000, -15000, -13800, -1200], [$d['returns'], $d['refunds'], $d['netSales'], $d['cost'], $d['profit']]);
        $this->assertSame([15000, 13800, 1200], [$r['totals']['netSales'], $r['totals']['cost'], $r['totals']['profit']]);
    }

    public function testDamagedGoodsThatComeBackAreALoss(): void
    {
        $sale = $this->sell([['tapal', 2]], 30000);
        $this->returns->createReturn($this->manager(), $sale['id'], ['clientId' => 'r1', 'items' => [['lineNo' => 1, 'quantity' => 1, 'restock' => false]]]);
        $t = $this->reports->salesReport(self::BRANCH, ['from' => '2026-11-01', 'to' => '2026-11-01'])['totals'];
        $this->assertSame([15000, 27600, -12600], [$t['netSales'], $t['cost'], $t['profit']]);
    }

    public function testALateSyncedBillCountsOnTheDayItWasSoldAndBranchesAreSeparate(): void
    {
        $this->sell([['tapal', 1]], 15000, ['soldAt' => '2026-10-30T09:00:00Z']);
        $r = $this->reports->salesReport(self::BRANCH, ['from' => '2026-10-30', 'to' => '2026-11-01']);
        $this->assertSame([1, 0, 0], array_column($r['days'], 'bills'));
        $this->assertSame(0, $this->reports->salesReport('branch-2', ['from' => '2026-10-30', 'to' => '2026-11-01'])['totals']['bills']);
    }

    public function testRefusesBadDatesAndRanges(): void
    {
        $bad = fn (array $in) => fn () => $this->reports->salesReport(self::BRANCH, $in);
        $this->expectDomainError('VALIDATION_FAILED', ['DATE_INVALID'], $bad(['from' => '2026-02-30']));
        $this->expectDomainError('VALIDATION_FAILED', ['DATE_INVALID'], $bad(['to' => 'today']));
        $this->expectDomainError('VALIDATION_FAILED', ['RANGE_INVALID'], $bad(['from' => '2026-11-02', 'to' => '2026-11-01']));
        $this->expectDomainError('VALIDATION_FAILED', ['RANGE_TOO_LARGE'], $bad(['from' => '2025-01-01', 'to' => '2026-11-01']));
    }

    // ------------------------------------------------------------ top products

    private function busyShop(): void
    {
        $this->sell([['tapal', 4]], 60000);
        $this->sell([['daal', 2.5]], 80000);
        $this->sell([['tapal', 1], ['pump', 1]], 1215000);
    }

    /** @return array<string, mixed> */
    private function top(array $input = []): array
    {
        return $this->reports->topProducts(self::BRANCH, $input + ['from' => '2026-11-01', 'to' => '2026-11-01']);
    }

    public function testRanksByRevenueByDefaultWithQuantityRevenueCostAndProfit(): void
    {
        $this->busyShop();
        $r = $this->top();
        $this->assertSame(['Water Pump 1HP', 'Daal Masoor 1kg', 'Tapal Danedar 100gm'], array_column($r['items'], 'name'));
        $this->assertEquals(['productId' => $this->p['tapal']['id'], 'name' => 'Tapal Danedar 100gm', 'soldQuantity' => 5, 'returnedQuantity' => 0, 'netQuantity' => 5, 'revenue' => 75000, 'cost' => 69000, 'profit' => 6000], $r['items'][2]);
        $this->assertSame(['revenue', 10, '2026-11-01'], [$r['by'], $r['limit'], $r['from']]);
    }

    public function testCanRankByQuantityOrProfitAndCutTheList(): void
    {
        $this->busyShop();
        $this->assertSame('Tapal Danedar 100gm', $this->top(['by' => 'quantity'])['items'][0]['name']);
        $this->assertSame(['Water Pump 1HP'], array_column($this->top(['by' => 'profit', 'limit' => 1])['items'], 'name'));
    }

    public function testReturnsInTheSamePeriodReduceQuantityAndInProportionRevenueAndCost(): void
    {
        $this->busyShop();
        $sale = $this->sell([['tapal', 5]], 75000);
        $this->returns->createReturn($this->manager(), $sale['id'], ['clientId' => 'r1', 'items' => [['lineNo' => 1, 'quantity' => 5]]]);
        $tapal = null;
        foreach ($this->top()['items'] as $i) {
            if ($i['productId'] === $this->p['tapal']['id']) {
                $tapal = $i;
            }
        }
        $this->assertEquals([10, 5, 5, 75000, 69000], [$tapal['soldQuantity'], $tapal['returnedQuantity'], $tapal['netQuantity'], $tapal['revenue'], $tapal['cost']]);
    }

    public function testAReturnOfABillSoldInAnEarlierPeriodIsNotCountedAgainstThisOne(): void
    {
        $sale = $this->sell([['cheeni', 1]], 16500, ['soldAt' => '2026-10-30T09:00:00Z']);
        $this->setClock('2026-11-02T10:00:00Z');
        $this->returns->createReturn($this->manager(), $sale['id'], ['clientId' => 'r1', 'items' => [['lineNo' => 1, 'quantity' => 1]]]);
        $this->assertSame([], $this->reports->topProducts(self::BRANCH, ['from' => '2026-11-02', 'to' => '2026-11-02'])['items']);
    }

    public function testRefusesABadRankingOrLimit(): void
    {
        $this->expectDomainError('VALIDATION_FAILED', ['BY_INVALID'], fn () => $this->top(['by' => 'luck']));
        foreach ([0, 101, 2.5, '5', 'abc'] as $limit) {
            $this->expectDomainError('VALIDATION_FAILED', ['LIMIT_INVALID'], fn () => $this->top(['limit' => $limit]));
        }
    }

    // ------------------------------------------------------------ stock value

    public function testValuesTheShelfAtCostAndAtTheSellingPrice(): void
    {
        $r = $this->reports->stockValue(self::BRANCH);
        $this->assertEquals(['products' => 5, 'inStock' => 5, 'outOfStock' => 0, 'units' => 173, 'costValue' => 9492400, 'retailValue' => 10985000, 'potentialProfit' => 1492600], $r);
    }

    public function testSoldStockLeavesTheValueEmptyItemsAreOutOfStock(): void
    {
        $this->sell([['pump', 5]], 6000000);
        $r = $this->reports->stockValue(self::BRANCH);
        $this->assertEquals([4, 1, 168, 9492400 - 5000000], [$r['inStock'], $r['outOfStock'], $r['units'], $r['costValue']]);
    }

    public function testAShopWithoutItemsHasNothing(): void
    {
        $r = $this->reports->stockValue('branch-2');
        $this->assertEquals([0, 0, 0], [$r['products'], $r['costValue'], $r['units']]);
    }

    // ------------------------------------------------------------ udhaar and payables

    public function testListsCustomersWhoOweBiggestFirstWithTheTotal(): void
    {
        $asif = $this->customers->createCustomer(self::BRANCH, ['name' => 'Asif Store', 'phone' => '0300-2222222']);
        $this->customers->createCustomer(self::BRANCH, ['name' => 'Clean Account', 'phone' => '0300-3333333']);
        $this->sell([['tapal', 2]], 0, ['customerId' => $this->kamran['id'], 'creditAmount' => 30000]);
        $this->sell([['daal', 1]], 0, ['customerId' => $asif['id'], 'creditAmount' => 32000]);
        $this->customers->receivePayment(self::BRANCH, $this->kamran['id'], 10000, 'CASH');
        $r = $this->reports->udhaar(self::BRANCH);
        $this->assertSame([['Asif Store', 32000], ['Kamran Traders', 20000]], array_map(fn (array $c) => [$c['name'], $c['balance']], $r['items']));
        $this->assertSame([2, 52000], [$r['count'], $r['total']]);
        $this->assertSame([$asif['id'], '0300-2222222'], [$r['items'][0]['customerId'], $r['items'][0]['phone']]);
    }

    public function testACustomerWhoPaidEverythingDropsOffTheList(): void
    {
        $this->sell([['tapal', 2]], 0, ['customerId' => $this->kamran['id'], 'creditAmount' => 30000]);
        $this->customers->receivePayment(self::BRANCH, $this->kamran['id'], 30000, 'CASH');
        $r = $this->reports->udhaar(self::BRANCH);
        $this->assertSame([[], 0, 0], [$r['items'], $r['count'], $r['total']]);
    }

    public function testListsSuppliersWeOweBiggestFirstWithTheTotal(): void
    {
        $lucky = $this->purchasing->createSupplier(self::BRANCH, ['name' => 'Lucky Traders']);
        $kisan = $this->purchasing->createSupplier(self::BRANCH, ['name' => 'Kisan Mills']);
        $this->purchasing->createSupplier(self::BRANCH, ['name' => 'Settled Co']);
        $this->purchasing->createPurchase($this->manager(), ['clientId' => 'b1', 'supplierId' => $lucky['id'], 'items' => [['productId' => $this->p['tapal']['id'], 'quantity' => 10, 'unitCost' => 14000]], 'paid' => 40000]);
        $this->purchasing->createPurchase($this->manager(), ['clientId' => 'b2', 'supplierId' => $kisan['id'], 'items' => [['productId' => $this->p['daal']['id'], 'quantity' => 10, 'unitCost' => 30000]]]);
        $r = $this->reports->payables(self::BRANCH);
        $this->assertSame([['Kisan Mills', 300000], ['Lucky Traders', 100000]], array_map(fn (array $s) => [$s['name'], $s['balance']], $r['items']));
        $this->assertSame([2, 400000, $kisan['id']], [$r['count'], $r['total'], $r['items'][0]['supplierId']]);
    }

    public function testBranchesAreSeparate(): void
    {
        $this->sell([['tapal', 2]], 0, ['customerId' => $this->kamran['id'], 'creditAmount' => 30000]);
        $this->assertSame([], $this->reports->udhaar('branch-2')['items']);
        $this->assertSame([], $this->reports->payables('branch-2')['items']);
    }

    public function testActivityLogListsBillsWithWhoSoldThemAndHowMuchDiscountWasGiven(): void
    {
        $this->sell([['tapal', 2]], 28000, ['billDiscount' => ['type' => 'fixed', 'value' => 2000]]);
        $r = $this->reports->activityLog(self::BRANCH, ['from' => '2026-11-01', 'to' => '2026-11-01']);
        $this->assertCount(1, $r['items']);
        $this->assertSame(['SALE', 'u-manager', 'm', '000001', 30000, 2000], [
            $r['items'][0]['type'], $r['items'][0]['staffId'], $r['items'][0]['staffName'], $r['items'][0]['refNo'], $r['items'][0]['amount'], $r['items'][0]['discount'],
        ]);
    }

    public function testActivityLogListsAReturnUnderWhoProcessedItNewestFirstAlongsideSales(): void
    {
        $sale = $this->sell([['tapal', 2]], 30000);
        $this->setClock('2026-11-01T18:00:00Z');
        $this->returns->createReturn($this->manager(), $sale['id'], ['clientId' => 'r1', 'items' => [['lineNo' => 1, 'quantity' => 1]]]);
        $r = $this->reports->activityLog(self::BRANCH, ['from' => '2026-11-01', 'to' => '2026-11-01']);
        $this->assertSame(['RETURN', 'SALE'], array_map(fn (array $i) => $i['type'], $r['items']));
        $this->assertSame('000001-R1', $r['items'][0]['refNo']);
    }

    public function testActivityLogDoesNotShowAnotherBranch(): void
    {
        $this->sell([['tapal', 1]], 15000);
        $this->assertSame([], $this->reports->activityLog('branch-2', ['from' => '2026-11-01', 'to' => '2026-11-01'])['items']);
    }
}
