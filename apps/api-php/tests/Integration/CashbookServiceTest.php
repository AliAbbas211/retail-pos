<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Domain\Cashbook\CashbookService;
use App\Domain\Customers\CustomerService;
use App\Domain\DomainError;
use App\Domain\Products\ProductService;
use App\Domain\Purchasing\PurchasingService;
use App\Domain\Sales\ReturnsService;
use App\Domain\Sales\SalesService;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

/** Port of apps/api/test/cashbook.service.test.ts: the day's cash must add up the same way on MySQL/PHP. */
final class CashbookServiceTest extends TestCase
{
    private const BRANCH = 'branch-1';
    private static Database $db;
    private \stdClass $clock;
    private ProductService $products;
    private CustomerService $customers;
    private SalesService $sales;
    private ReturnsService $returns;
    private PurchasingService $purchasing;
    private CashbookService $cashbook;
    /** @var array<string, mixed> */
    private array $tapal;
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
        foreach ([['u-manager', 'branch-1', 'MANAGER']] as [$id, $branch, $role]) {
            self::$db->run('INSERT INTO users (id, branch_id, name, identifier, password_hash, role) VALUES (?,?,?,?,?,?)', [$id, $branch, $id, "$id@test", 'x', $role]);
        }
        $this->clock = new \stdClass();
        $this->clock->now = new \DateTimeImmutable('2026-11-01T10:00:00Z'); // 15:00 in Pakistan
        $now = fn () => $this->clock->now;
        $this->products = new ProductService(self::$db, $now);
        $this->customers = new CustomerService(self::$db, $now);
        $this->sales = SalesService::create(self::$db, $now);
        $this->returns = ReturnsService::create(self::$db, $now);
        $this->purchasing = PurchasingService::create(self::$db, $now);
        $this->cashbook = CashbookService::create(self::$db, $now);
        $this->tapal = $this->products->createProduct(self::BRANCH, ['name' => 'Tapal Danedar 100gm', 'unit' => 'PACK', 'costPrice' => 13800, 'salePrice' => 15000, 'openingStock' => 48]);
        $this->kamran = $this->customers->createCustomer(self::BRANCH, ['name' => 'Kamran Traders', 'phone' => '0300-1111111']);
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

    /** @return array<string, mixed> */
    private function sell(int $qty, array $payments, array $extra = []): array
    {
        return $this->sales->createSale($this->manager(), ['clientId' => 's' . ++$this->n, 'items' => [['productId' => $this->tapal['id'], 'quantity' => $qty]], 'payments' => $payments] + $extra)['sale'];
    }

    /** @return array<string, mixed> */
    private function entry(string $kind, int $amount, array $extra = []): array
    {
        $extra += $kind === 'EXPENSE' ? ['category' => 'Tea'] : [];
        return $this->cashbook->addEntry($this->manager(), ['clientId' => 'e' . ++$this->n, 'kind' => $kind, 'amount' => $amount] + $extra)['entry'];
    }

    /** @return array{closing: array<string, mixed>, created: bool} */
    private function close(array $extra = []): array
    {
        return $this->cashbook->closeDay($this->manager(), $extra + ['clientId' => 'c' . ++$this->n, 'countedCash' => 0]);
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

    private function cashPay(int $amount): array
    {
        return [['method' => 'CASH', 'amount' => $amount]];
    }

    // ------------------------------------------------------------ the day summary

    public function testAnEmptyDayHasNothingInItAndExpectsNoCash(): void
    {
        $s = $this->cashbook->daySummary(self::BRANCH);
        $this->assertSame('2026-11-01', $s['date']);
        $this->assertSame([0, 0, 0, 0], [$s['openingCash'], $s['expectedCash'], $s['cashIn'], $s['cashOut']]);
        $this->assertArrayNotHasKey('closing', $s);
    }

    public function testDefaultsToTodayInShopTimeAndAcceptsADate(): void
    {
        $this->setClock('2026-11-01T20:30:00Z'); // 01:30 on 2 November in Pakistan
        $this->assertSame('2026-11-02', $this->cashbook->daySummary(self::BRANCH)['date']);
        $this->assertSame('2026-11-01', $this->cashbook->daySummary(self::BRANCH, '2026-11-01')['date']);
    }

    public function testCountsWhatCustomersPaidByMethodAndCreditIsNotMoney(): void
    {
        $this->sell(2, $this->cashPay(30000));
        $this->sell(1, [['method' => 'CARD', 'amount' => 15000]]);
        $this->sell(2, $this->cashPay(10000), ['customerId' => $this->kamran['id'], 'creditAmount' => 20000]);
        $s = $this->cashbook->daySummary(self::BRANCH);
        $this->assertSame(55000, $s['totals']['sales']);
        $this->assertSame(['in' => 40000, 'out' => 0, 'net' => 40000], $s['byMethod']['CASH']);
        $this->assertSame(['in' => 15000, 'out' => 0, 'net' => 15000], $s['byMethod']['CARD']);
        $this->assertSame(40000, $s['expectedCash']);
    }

    public function testCountsUdhaarPaidBackSupplierPaymentsAndSupplierRefunds(): void
    {
        $sale = $this->sell(2, $this->cashPay(10000), ['customerId' => $this->kamran['id'], 'creditAmount' => 20000]);
        $this->customers->receivePayment(self::BRANCH, $this->kamran['id'], 5000, 'CASH');
        $this->returns->createReturn($this->manager(), $sale['id'], ['clientId' => 'r1', 'items' => [['lineNo' => 1, 'quantity' => 1]]]); // udhaar cancelled first, no cash
        $supplier = $this->purchasing->createSupplier(self::BRANCH, ['name' => 'Lucky Traders']);
        $purchase = $this->purchasing->createPurchase($this->manager(), ['clientId' => 'b1', 'supplierId' => $supplier['id'], 'items' => [['productId' => $this->tapal['id'], 'quantity' => 10, 'unitCost' => 14000]], 'paid' => 60000])['purchase'];
        $this->purchasing->createPurchaseReturn($this->manager(), $purchase['id'], ['clientId' => 'pr1', 'items' => [['lineNo' => 1, 'quantity' => 2]], 'refundReceived' => 28000]);
        $s = $this->cashbook->daySummary(self::BRANCH);
        $this->assertSame(10000, $s['totals']['sales']);
        $this->assertSame(5000, $s['totals']['customerPayments']);
        $this->assertSame(0, $s['totals']['saleRefunds']);
        $this->assertSame(60000, $s['totals']['supplierPayments']);
        $this->assertSame(28000, $s['totals']['supplierRefunds']);
        $this->assertSame(10000 + 5000 - 60000 + 28000, $s['expectedCash']);
    }

    public function testACashRefundOnAReturnGoesOutOfTheDrawerInTheRefundMethod(): void
    {
        $sale = $this->sell(2, $this->cashPay(30000));
        $this->returns->createReturn($this->manager(), $sale['id'], ['clientId' => 'r1', 'items' => [['lineNo' => 1, 'quantity' => 1]], 'refundMethod' => 'EASYPAISA']);
        $this->returns->createReturn($this->manager(), $sale['id'], ['clientId' => 'r2', 'items' => [['lineNo' => 1, 'quantity' => 1]]]);
        $s = $this->cashbook->daySummary(self::BRANCH);
        $this->assertSame(15000, $s['byMethod']['EASYPAISA']['out']);
        $this->assertSame(['in' => 30000, 'out' => 15000, 'net' => 15000], $s['byMethod']['CASH']);
        $this->assertSame(30000, $s['totals']['saleRefunds']);
    }

    public function testExpensesAndTheOwnersCashInAndOut(): void
    {
        $this->entry('CASH_IN', 500000, ['note' => 'opening float']);
        $this->entry('EXPENSE', 50000, ['category' => 'Electricity']);
        $this->entry('EXPENSE', 80000, ['category' => 'Salary', 'method' => 'EASYPAISA']);
        $this->entry('CASH_OUT', 100000);
        $s = $this->cashbook->daySummary(self::BRANCH);
        $this->assertSame(130000, $s['totals']['expenses']);
        $this->assertSame([500000, 100000], [$s['totals']['ownerIn'], $s['totals']['ownerOut']]);
        $this->assertSame(500000 - 50000 - 100000, $s['expectedCash']);
        $this->assertSame(80000, $s['byMethod']['EASYPAISA']['out']);
    }

    public function testPutsEveryRecordOnTheShopDayNotTheUtcDay(): void
    {
        $this->setClock('2026-11-01T20:30:00Z'); // 1:30 am on 2 November in Pakistan
        $this->sell(1, $this->cashPay(15000));
        $this->entry('EXPENSE', 5000);
        $this->assertSame(0, $this->cashbook->daySummary(self::BRANCH, '2026-11-01')['expectedCash']);
        $this->assertSame(10000, $this->cashbook->daySummary(self::BRANCH, '2026-11-02')['expectedCash']);
    }

    public function testDoesNotMixUpBranches(): void
    {
        $this->entry('CASH_IN', 10000);
        $this->assertSame(0, $this->cashbook->daySummary('branch-2')['expectedCash']);
    }

    public function testRefusesADateThatIsNotARealCalendarDate(): void
    {
        foreach (['2026-13-01', '2026-02-30', '01-11-2026', 'today', '2026-11-1', ''] as $bad) {
            $this->expectDomainError('VALIDATION_FAILED', ['DATE_INVALID'], fn () => $this->cashbook->daySummary(self::BRANCH, $bad));
        }
    }

    // ------------------------------------------------------------ adding an entry

    public function testRecordsAnEntryWithWhoAndWhenAndListsTheEntriesOfADay(): void
    {
        $r = $this->cashbook->addEntry($this->manager(), ['clientId' => 'x1', 'kind' => 'EXPENSE', 'amount' => 25000, 'category' => 'Tea', 'note' => 'mehmaan', 'method' => 'CASH']);
        $this->assertTrue($r['created']);
        $this->assertSame(['EXPENSE', 25000, 'Tea', 'mehmaan', 'CASH', 'u-manager', '2026-11-01T10:00:00.000Z'], [$r['entry']['kind'], $r['entry']['amount'], $r['entry']['category'], $r['entry']['note'], $r['entry']['method'], $r['entry']['userId'], $r['entry']['createdAt']]);
        $this->entry('CASH_IN', 100000);
        $this->assertSame(['EXPENSE', 'CASH_IN'], array_column($this->cashbook->listEntries(self::BRANCH, '2026-11-01'), 'kind'));
        $this->assertSame([], $this->cashbook->listEntries(self::BRANCH, '2026-11-02'));
    }

    public function testTheSameEntrySentAgainIsStoredOnce(): void
    {
        $in = ['clientId' => 'same', 'kind' => 'EXPENSE', 'amount' => 10000, 'category' => 'Tea'];
        $first = $this->cashbook->addEntry($this->manager(), $in);
        $again = $this->cashbook->addEntry($this->manager(), $in);
        $this->assertSame([true, false, $first['entry']['id']], [$first['created'], $again['created'], $again['entry']['id']]);
        $this->assertSame(10000, $this->cashbook->daySummary(self::BRANCH)['totals']['expenses']);
    }

    public function testMethodDefaultsToCashOwnerMovementsAreAlwaysCashAndAnExpenseNeedsACategory(): void
    {
        $this->assertSame('CASH', $this->entry('EXPENSE', 100)['method']);
        $this->expectDomainError('VALIDATION_FAILED', ['METHOD_INVALID'], fn () => $this->entry('CASH_IN', 100, ['method' => 'CARD']));
        $this->expectDomainError('VALIDATION_FAILED', ['CATEGORY_REQUIRED'], fn () => $this->cashbook->addEntry($this->manager(), ['clientId' => 'x', 'kind' => 'EXPENSE', 'amount' => 100]));
        $this->assertArrayNotHasKey('category', $this->entry('CASH_IN', 100));
    }

    public function testRefusesBadInput(): void
    {
        $bad = fn (array $over) => fn () => $this->cashbook->addEntry($this->manager(), $over + ['clientId' => 'b', 'kind' => 'EXPENSE', 'amount' => 100, 'category' => 'Tea']);
        $this->expectDomainError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED'], $bad(['clientId' => '']));
        $this->expectDomainError('VALIDATION_FAILED', ['KIND_INVALID'], $bad(['kind' => 'GIFT']));
        foreach ([0, -5, 10.5, '100', null] as $amount) {
            $this->expectDomainError('VALIDATION_FAILED', ['AMOUNT_INVALID'], $bad(['amount' => $amount]));
        }
        $this->expectDomainError('VALIDATION_FAILED', ['METHOD_INVALID'], $bad(['method' => 'GOLD']));
        $this->expectDomainError('VALIDATION_FAILED', ['CATEGORY_INVALID'], $bad(['category' => str_repeat('x', 61)]));
        $this->expectDomainError('VALIDATION_FAILED', ['NOTE_INVALID'], $bad(['note' => str_repeat('x', 501)]));
    }

    // ------------------------------------------------------------ closing the day

    /** Expected cash today: Rs 250 (a Rs 300 bill and a Rs 50 expense). */
    private function busyDay(): void
    {
        $this->sell(2, $this->cashPay(30000));
        $this->entry('EXPENSE', 5000);
    }

    public function testBalancedWhenCountedCashEqualsWhatWasExpected(): void
    {
        $this->busyDay();
        $r = $this->close(['countedCash' => 25000, 'note' => 'sab theek']);
        $c = $r['closing'];
        $this->assertTrue($r['created']);
        $this->assertSame(['2026-11-01', 0, 25000, 25000, 0, 'BALANCED', 'sab theek', 'u-manager', '2026-11-01T10:00:00.000Z'], [$c['businessDate'], $c['openingCash'], $c['expectedCash'], $c['countedCash'], $c['variance'], $c['status'], $c['note'], $c['userId'], $c['closedAt']]);
        $this->assertSame(30000, $c['summary']['totals']['sales']);
    }

    public function testShortAndOverShowTheDifference(): void
    {
        $this->busyDay();
        $short = $this->close(['countedCash' => 24000])['closing'];
        $this->assertSame([-1000, 'SHORT'], [$short['variance'], $short['status']]);
        $this->setClock('2026-11-02T10:00:00Z');
        $over = $this->close(['countedCash' => 25000])['closing'];
        $this->assertSame([24000, 1000, 'OVER'], [$over['openingCash'], $over['variance'], $over['status']]);
    }

    public function testTheDaySummaryThenShowsTheClosingAndNoChangeSince(): void
    {
        $this->busyDay();
        $this->close(['countedCash' => 25000]);
        $s = $this->cashbook->daySummary(self::BRANCH, '2026-11-01');
        $this->assertSame('BALANCED', $s['closing']['status']);
        $this->assertFalse($s['changedSinceClose']);
    }

    public function testABillThatReachesTheServerLateForAClosedDayIsFlaggedNotSilentlyLost(): void
    {
        $this->busyDay();
        $this->close(['countedCash' => 25000]);
        $this->sell(1, $this->cashPay(15000), ['soldAt' => '2026-11-01T09:00:00Z']);
        $s = $this->cashbook->daySummary(self::BRANCH, '2026-11-01');
        $this->assertSame(40000, $s['expectedCash']);
        $this->assertTrue($s['changedSinceClose']);
        $this->assertSame(25000, $s['closing']['expectedCash']);
    }

    public function testTheNextDayStartsFromTheCashThatWasCounted(): void
    {
        $this->busyDay();
        $this->close(['countedCash' => 24000]);
        $this->setClock('2026-11-02T10:00:00Z');
        $this->sell(1, $this->cashPay(15000));
        $s = $this->cashbook->daySummary(self::BRANCH);
        $this->assertSame(['2026-11-02', 24000, 39000], [$s['date'], $s['openingCash'], $s['expectedCash']]);
        $this->assertSame(24000, $this->close(['countedCash' => 39000])['closing']['openingCash']);
    }

    public function testADayLeftUnclosedIsCarriedIntoTheNextClosing(): void
    {
        $this->busyDay();
        $this->close(['countedCash' => 25000]);
        $this->setClock('2026-11-02T10:00:00Z');
        $this->sell(1, $this->cashPay(15000)); // 2 Nov, never closed
        $this->setClock('2026-11-03T10:00:00Z');
        $this->entry('EXPENSE', 2000);
        $s = $this->cashbook->daySummary(self::BRANCH);
        $this->assertSame([25000, 25000 + 15000 - 2000], [$s['openingCash'], $s['expectedCash']]);
        $this->assertSame([15000, 2000], [$s['totals']['sales'], $s['totals']['expenses']]);
    }

    public function testTheSameClosingSentAgainIsStoredOnceAnotherForTheSameDayIsRefused(): void
    {
        $this->busyDay();
        $first = $this->cashbook->closeDay($this->manager(), ['clientId' => 'cl', 'countedCash' => 25000]);
        $again = $this->cashbook->closeDay($this->manager(), ['clientId' => 'cl', 'countedCash' => 25000]);
        $this->assertSame([true, false, $first['closing']['id']], [$first['created'], $again['created'], $again['closing']['id']]);
        $this->expectDomainError('DAY_ALREADY_CLOSED', [], fn () => $this->close(['countedCash' => 25000]));
    }

    public function testADayBeforeTheLastClosedDayCannotBeClosedAnyMore(): void
    {
        $this->busyDay();
        $this->setClock('2026-11-03T10:00:00Z');
        $this->close(['countedCash' => 0]);
        $this->expectDomainError('DAY_ALREADY_CLOSED', [], fn () => $this->close(['date' => '2026-11-02']));
    }

    public function testRefusesAFutureDateAnInvalidDateAndBadCountedCash(): void
    {
        $this->expectDomainError('VALIDATION_FAILED', ['DATE_IN_FUTURE'], fn () => $this->close(['date' => '2026-11-02']));
        $this->expectDomainError('VALIDATION_FAILED', ['DATE_INVALID'], fn () => $this->close(['date' => 'soon']));
        foreach ([-1, 10.5, '100', null] as $counted) {
            $this->expectDomainError('VALIDATION_FAILED', ['COUNTED_CASH_INVALID'], fn () => $this->close(['countedCash' => $counted]));
        }
        $this->expectDomainError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED'], fn () => $this->cashbook->closeDay($this->manager(), ['clientId' => '', 'countedCash' => 0]));
        $this->expectDomainError('VALIDATION_FAILED', ['NOTE_INVALID'], fn () => $this->close(['note' => str_repeat('x', 501)]));
    }

    public function testListsTheClosingsNewestFirst(): void
    {
        $this->busyDay();
        $this->close(['countedCash' => 25000]);
        $this->setClock('2026-11-02T10:00:00Z');
        $this->close(['countedCash' => 25000]);
        $this->assertSame(['2026-11-02', '2026-11-01'], array_column($this->cashbook->listClosings(self::BRANCH), 'businessDate'));
        $this->assertSame([], $this->cashbook->listClosings('branch-2'));
    }

    // ------------------------------------------------------------ the database rules behind the retries

    public function testTheDatabaseItselfRefusesTheSameClientIdOrTheSameDayTwice(): void
    {
        $repo = new \App\Domain\Cashbook\CashbookRepository(self::$db);
        $entry = ['id' => 'e-1', 'branchId' => self::BRANCH, 'clientId' => 'dup', 'kind' => 'EXPENSE', 'amount' => 100, 'method' => 'CASH', 'category' => 'Tea', 'userId' => 'u-manager', 'createdAt' => '2026-11-01T10:00:00.000Z'];
        $repo->insertEntry($entry);
        try {
            $repo->insertEntry(['id' => 'e-2'] + $entry);
            $this->fail('expected a unique violation');
        } catch (\App\Db\UniqueViolation $e) {
            $this->assertSame('cash_entries_branch_client_uq', $e->constraint);
        }

        $closing = ['id' => 'c-1', 'branchId' => self::BRANCH, 'clientId' => 'one', 'businessDate' => '2026-11-01', 'openingCash' => 0, 'expectedCash' => 0, 'countedCash' => 0, 'variance' => 0, 'status' => 'BALANCED', 'userId' => 'u-manager', 'closedAt' => '2026-11-01T10:00:00.000Z', 'summary' => ['x' => 1]];
        $repo->insertClosing($closing);
        foreach ([['id' => 'c-2', 'clientId' => 'two', 'expect' => 'cash_closings_branch_date_uq'], ['id' => 'c-3', 'clientId' => 'one', 'businessDate' => '2026-11-02', 'expect' => 'cash_closings_branch_client_uq']] as $case) {
            $expect = $case['expect'];
            unset($case['expect']);
            try {
                $repo->insertClosing($case + $closing);
                $this->fail('expected a unique violation');
            } catch (\App\Db\UniqueViolation $e) {
                $this->assertSame($expect, $e->constraint);
            }
        }
        $stored = $repo->findClosingByDate(self::BRANCH, '2026-11-01');
        $this->assertSame('2026-11-01', $stored['businessDate']);
        $this->assertSame(['x' => 1], $stored['summary']);
    }
}
