<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Domain\Cashbook\CashbookService;
use App\Domain\Customers\CustomerService;
use App\Domain\DomainError;
use App\Domain\Products\ProductService;
use App\Domain\Sales\ReturnsService;
use App\Domain\Sales\SaleRepository;
use App\Domain\Sales\SalesService;
use App\Domain\Settings\SettingsService;
use App\Domain\Sync\JournalRepository;
use App\Domain\Sync\SyncService;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

/** Port of apps/api/test/sync.service.test.ts: the phone must get the same answers from MySQL/PHP. */
final class SyncServiceTest extends TestCase
{
    private const BRANCH = 'branch-1';
    private static Database $db;
    private \stdClass $clock;
    private ProductService $products;
    private CustomerService $customers;
    private SalesService $sales;
    private ReturnsService $returns;
    private CashbookService $cashbook;
    private SyncService $sync;
    /** @var array<string, array<string, mixed>> */
    private array $p = [];
    /** @var array<string, mixed> */
    private array $kamran;

    public static function setUpBeforeClass(): void
    {
        self::$db = TestDatabase::create();
    }

    protected function tearDown(): void
    {
        JournalRepository::useClock(null);
    }

    protected function setUp(): void
    {
        TestDatabase::reset(self::$db);
        foreach (['branch-1', 'branch-2'] as $id) {
            self::$db->run('INSERT INTO branches (id, name) VALUES (?, ?)', [$id, $id]);
        }
        foreach ([['u-manager', 'MANAGER'], ['u-cashier', 'CASHIER']] as [$id, $role]) {
            self::$db->run('INSERT INTO users (id, branch_id, name, identifier, password_hash, role) VALUES (?,?,?,?,?,?)', [$id, 'branch-1', $id, "$id@test", 'x', $role]);
        }
        $this->clock = new \stdClass();
        $this->clock->now = new \DateTimeImmutable('2026-11-01T10:00:00Z');
        $now = fn () => $this->clock->now;
        JournalRepository::useClock($now);
        $this->products = new ProductService(self::$db, $now);
        $this->customers = new CustomerService(self::$db, $now);
        $this->sales = SalesService::create(self::$db, $now);
        $this->returns = ReturnsService::create(self::$db, $now);
        $this->cashbook = CashbookService::create(self::$db, $now);
        $this->sync = $this->makeSync($now);
        $b = self::BRANCH;
        $this->p['tapal'] = $this->products->createProduct($b, ['name' => 'Tapal Danedar 100gm', 'barcode' => '8961001234567', 'unit' => 'PACK', 'costPrice' => 13800, 'salePrice' => 15000, 'openingStock' => 48]);
        $this->p['daal'] = $this->products->createProduct($b, ['name' => 'Daal Masoor 1kg', 'unit' => 'KG', 'costPrice' => 29000, 'salePrice' => 32000, 'openingStock' => 20]);
        $this->p['pump'] = $this->products->createProduct($b, ['name' => 'Water Pump 1HP', 'unit' => 'PIECE', 'costPrice' => 1000000, 'salePrice' => 1200000, 'openingStock' => 5]);
        $this->p['cheeni'] = $this->products->createProduct($b, ['name' => 'Cheeni 1kg', 'unit' => 'PACK', 'costPrice' => 15000, 'salePrice' => 16500, 'openingStock' => 50, 'purchaseLimit' => ['quantity' => 5, 'period' => 'PER_ORDER']]);
        $this->p['ghee'] = $this->products->createProduct($b, ['name' => 'Ghee 1kg', 'unit' => 'PACK', 'costPrice' => 50000, 'salePrice' => 56000, 'openingStock' => 50]);
        $this->kamran = $this->customers->createCustomer($b, ['name' => 'Kamran Traders', 'phone' => '0300-1111111']);
    }

    private function makeSync(\Closure $now): SyncService
    {
        return new SyncService(self::$db, $now, $this->products, $this->customers, $this->sales, $this->returns, $this->cashbook, new SettingsService(self::$db), new SaleRepository(self::$db), new JournalRepository(self::$db));
    }

    private function manager(): array
    {
        return ['id' => 'u-manager', 'branchId' => self::BRANCH, 'role' => 'MANAGER'];
    }

    private function cashier(): array
    {
        return ['id' => 'u-cashier', 'branchId' => self::BRANCH, 'role' => 'CASHIER'];
    }

    private function later(int $seconds): void
    {
        $this->clock->now = $this->clock->now->modify("+{$seconds} seconds");
    }

    private function settle(): void
    {
        $this->later(11);
    }

    private function onHand(string $key): int|float
    {
        return $this->products->getProduct(self::BRANCH, $this->p[$key]['id'])['onHand'];
    }

    /** @param list<array{0: string, 1: int|float}> $items */
    private function sale(string $clientId, array $items, int $paid, array $extra = []): array
    {
        return ['type' => 'SALE', 'clientId' => $clientId, 'payload' => [
            'items' => array_map(fn (array $i) => ['productId' => $this->p[$i[0]]['id'], 'quantity' => $i[1]], $items),
            'payments' => $paid > 0 ? [['method' => 'CASH', 'amount' => $paid]] : [],
        ] + $extra];
    }

    /** @return list<string> */
    private static function statuses(array $r): array
    {
        return array_map(static fn (array $x) => $x['status'], $r['results']);
    }

    // ------------------------------------------------------------------ push

    public function testSavesABillOnceHoweverManyTimesItIsSent(): void
    {
        $op = $this->sale('b1', [['tapal', 2]], 30000);
        $first = $this->sync->push($this->manager(), [$op]);
        $this->assertSame(['CREATED'], self::statuses($first));
        $this->assertSame(['b1', 'SALE'], [$first['results'][0]['clientId'], $first['results'][0]['type']]);
        $this->assertNotEmpty($first['results'][0]['id']);
        $this->assertNotEmpty($first['results'][0]['receiptNo']);

        $again = $this->sync->push($this->manager(), [$op]);
        $this->assertSame(['DUPLICATE'], self::statuses($again));
        $this->assertSame($first['results'][0]['id'], $again['results'][0]['id']);
        $this->assertEquals(46, $this->onHand('tapal'));
    }

    public function testTakesAWholeOfflineSessionInOrderAndAResendChangesNothing(): void
    {
        $ops = [
            $this->sale('b1', [['tapal', 2]], 30000),
            $this->sale('b2', [['daal', 1]], 0, ['customerId' => $this->kamran['id'], 'creditAmount' => 32000]),
            ['type' => 'SALE_RETURN', 'clientId' => 'r1', 'payload' => ['saleClientId' => 'b1', 'items' => [['lineNo' => 1, 'quantity' => 1]]]],
            ['type' => 'CUSTOMER_PAYMENT', 'clientId' => 'p1', 'payload' => ['customerId' => $this->kamran['id'], 'amount' => 10000, 'method' => 'CASH']],
            ['type' => 'CASH_ENTRY', 'clientId' => 'k1', 'payload' => ['kind' => 'EXPENSE', 'amount' => 5000, 'category' => 'Chai']],
        ];
        $r = $this->sync->push($this->manager(), $ops);
        $this->assertSame(array_fill(0, 5, 'CREATED'), self::statuses($r));
        $this->assertSame(['SALE_RETURN', $r['results'][0]['id']], [$r['results'][2]['type'], $r['results'][2]['saleId']]);
        $this->assertSame(22000, $r['results'][3]['udhaarBalance']);
        $this->assertEquals(47, $this->onHand('tapal'));
        $this->assertSame(22000, $this->customers->getCustomer(self::BRANCH, $this->kamran['id'])['udhaarBalance']);

        $again = $this->sync->push($this->manager(), $ops);
        $this->assertSame(array_fill(0, 5, 'DUPLICATE'), self::statuses($again));
        $this->assertEquals(47, $this->onHand('tapal'));
        $this->assertSame(22000, $this->customers->getCustomer(self::BRANCH, $this->kamran['id'])['udhaarBalance']);
        $this->assertCount(1, $this->cashbook->listEntries(self::BRANCH));
    }

    public function testASaleThatRedeemsPointsShowsTheLoyaltyFiguresInThePushResult(): void
    {
        $this->sync->push($this->manager(), [$this->sale('y1', [['pump', 1]], 1_200_000, ['customerId' => $this->kamran['id']])]);
        $r = $this->sync->push($this->manager(), [$this->sale('y2', [['pump', 1]], 1_190_000, ['customerId' => $this->kamran['id'], 'redeemPoints' => 100])]);
        $this->assertSame(['CREATED'], self::statuses($r));
        $this->assertSame([100, 10000, 119], [$r['results'][0]['loyaltyRedeemed'], $r['results'][0]['loyaltyRedeemedAmount'], $r['results'][0]['loyaltyEarned']]);
    }

    public function testARefusedBillDoesNotStopTheOnesAfterItAndSaysWhy(): void
    {
        $r = $this->sync->push($this->cashier(), [$this->sale('b1', [['cheeni', 6]], 99000), $this->sale('b2', [['tapal', 1]], 15000)]);
        $this->assertSame(['REJECTED', 'CREATED'], self::statuses($r));
        $this->assertSame('PURCHASE_LIMIT_EXCEEDED', $r['results'][0]['error']['code']);
        $this->assertEquals(50, $this->onHand('cheeni'));
    }

    public function testAReturnWhoseBillNeverArrivedIsRefusedUntilTheBillIsSent(): void
    {
        $ret = ['type' => 'SALE_RETURN', 'clientId' => 'r1', 'payload' => ['saleClientId' => 'b1', 'items' => [['lineNo' => 1, 'quantity' => 1]]]];
        $r = $this->sync->push($this->manager(), [$ret]);
        $this->assertSame(['REJECTED', 'SALE_NOT_SYNCED', ['b1']], [$r['results'][0]['status'], $r['results'][0]['error']['code'], $r['results'][0]['error']['details']]);
        $this->sync->push($this->manager(), [$this->sale('b1', [['tapal', 2]], 30000)]);
        $this->assertSame(['CREATED'], self::statuses($this->sync->push($this->manager(), [$ret])));
    }

    public function testChecksWhatTheStaffMemberMayDoOneOperationAtATime(): void
    {
        $r = $this->sync->push($this->cashier(), [
            $this->sale('b1', [['tapal', 1]], 15000),
            ['type' => 'SALE_RETURN', 'clientId' => 'r1', 'payload' => ['saleClientId' => 'b1', 'items' => [['lineNo' => 1, 'quantity' => 1]]]],
            ['type' => 'CASH_ENTRY', 'clientId' => 'k1', 'payload' => ['kind' => 'EXPENSE', 'amount' => 100, 'category' => 'Chai']],
        ]);
        $this->assertSame(['CREATED', 'REJECTED', 'REJECTED'], self::statuses($r));
        $this->assertSame(['FORBIDDEN', 'FORBIDDEN'], [$r['results'][1]['error']['code'], $r['results'][2]['error']['code']]);
        $this->assertCount(0, $this->cashbook->listEntries(self::BRANCH));
    }

    public function testRefusesAPaymentAboveWhatIsOwedAndOneWithoutACustomer(): void
    {
        $this->sync->push($this->manager(), [$this->sale('b1', [['daal', 1]], 0, ['customerId' => $this->kamran['id'], 'creditAmount' => 32000])]);
        $r = $this->sync->push($this->manager(), [
            ['type' => 'CUSTOMER_PAYMENT', 'clientId' => 'p1', 'payload' => ['customerId' => $this->kamran['id'], 'amount' => 50000, 'method' => 'CASH']],
            ['type' => 'CUSTOMER_PAYMENT', 'clientId' => 'p2', 'payload' => ['amount' => 1000, 'method' => 'CASH']],
            ['type' => 'CUSTOMER_PAYMENT', 'clientId' => 'p3', 'payload' => ['customerId' => 'nobody', 'amount' => 1000, 'method' => 'CASH']],
        ]);
        $this->assertSame(['PAYMENT_EXCEEDS_BALANCE', 'VALIDATION_FAILED', 'NOT_FOUND'], array_map(static fn (array $x) => $x['error']['code'], $r['results']));
    }

    public function testRefusesBadlyShapedOperationsOneByOneTheRestGoThrough(): void
    {
        $r = $this->sync->push($this->manager(), [
            null,
            ['type' => 'PURCHASE', 'clientId' => 'x', 'payload' => []],
            ['type' => 'SALE', 'clientId' => '', 'payload' => []],
            ['type' => 'SALE', 'clientId' => 'b0', 'payload' => 'x'],
            ['type' => 'SALE', 'clientId' => 'b9', 'payload' => ['items' => 'many', 'payments' => []]],
            ['type' => 'CASH_ENTRY', 'clientId' => 'k0', 'payload' => ['kind' => 'EXPENSE', 'amount' => 'ten']],
            $this->sale('b1', [['tapal', 1]], 15000),
        ]);
        $this->assertSame(['REJECTED', 'REJECTED', 'REJECTED', 'REJECTED', 'REJECTED', 'REJECTED', 'CREATED'], self::statuses($r));
        foreach (array_slice($r['results'], 0, 6) as $x) {
            $this->assertSame('VALIDATION_FAILED', $x['error']['code']);
        }
        $this->assertSame(['OP_INVALID'], $r['results'][0]['error']['details']);
        $this->assertSame(['OP_TYPE_INVALID'], $r['results'][1]['error']['details']);
        $this->assertSame(['CLIENT_ID_INVALID'], $r['results'][2]['error']['details']);
        $this->assertSame(['PAYLOAD_INVALID'], $r['results'][3]['error']['details']);
    }

    public function testRefusesAnEmptyHugeOrNonListBatchAsAWhole(): void
    {
        foreach ([[[], 'BATCH_EMPTY'], [array_fill(0, 101, $this->sale('b', [], 0)), 'BATCH_TOO_LARGE'], ['x', 'BATCH_INVALID']] as [$ops, $why]) {
            try {
                $this->sync->push($this->manager(), $ops);
                $this->fail("expected $why");
            } catch (DomainError $e) {
                $this->assertSame(['VALIDATION_FAILED', [$why]], [$e->errorCode, $e->details]);
            }
        }
        $this->assertEquals(48, $this->onHand('tapal'));
    }

    public function testAServerProblemSaysRetryAndLeavesNothingHalfSaved(): void
    {
        $op = $this->sale('b1', [['daal', 1]], 0, ['customerId' => $this->kamran['id'], 'creditAmount' => 32000]);
        $journalBefore = (int) self::$db->value('SELECT COUNT(*) FROM change_journal');
        // The udhaar table is "broken" for a moment: the bill fails after stock was already written.
        self::$db->run('RENAME TABLE customer_ledger TO customer_ledger_away');
        try {
            $r = $this->sync->push($this->manager(), [$op]);
        } finally {
            self::$db->run('RENAME TABLE customer_ledger_away TO customer_ledger');
        }
        $this->assertSame(['RETRY', 'INTERNAL_ERROR'], [$r['results'][0]['status'], $r['results'][0]['error']['code']]);
        $this->assertEquals(20, $this->onHand('daal'));
        $this->assertSame(0, $this->customers->getCustomer(self::BRANCH, $this->kamran['id'])['udhaarBalance']);
        $this->assertSame($journalBefore, (int) self::$db->value('SELECT COUNT(*) FROM change_journal'));
        // the server is fine again: the same bill goes through
        $this->assertSame(['CREATED'], self::statuses($this->sync->push($this->manager(), [$op])));
    }

    // ----------------------------------------------- udhaar payments are safe to repeat

    public function testTheSameClientIdTakesThePaymentOnce(): void
    {
        $this->sales->createSale($this->manager(), ['clientId' => 's1', 'customerId' => $this->kamran['id'], 'items' => [['productId' => $this->p['daal']['id'], 'quantity' => 1]], 'payments' => [], 'creditAmount' => 32000]);
        $a = $this->customers->takePayment(self::BRANCH, $this->kamran['id'], 10000, 'CASH', 'p1');
        $b = $this->customers->takePayment(self::BRANCH, $this->kamran['id'], 10000, 'CASH', 'p1');
        $this->assertSame([true, false], [$a['created'], $b['created']]);
        $this->assertSame(22000, $b['customer']['udhaarBalance']);
    }

    public function testWithoutAClientIdEveryCallIsANewPayment(): void
    {
        $this->sales->createSale($this->manager(), ['clientId' => 's1', 'customerId' => $this->kamran['id'], 'items' => [['productId' => $this->p['daal']['id'], 'quantity' => 1]], 'payments' => [], 'creditAmount' => 32000]);
        $this->customers->receivePayment(self::BRANCH, $this->kamran['id'], 10000, 'CASH');
        $this->assertSame(12000, $this->customers->receivePayment(self::BRANCH, $this->kamran['id'], 10000, 'CASH')['udhaarBalance']);
    }

    public function testRefusesAClientIdThatIsEmptyOrTooLong(): void
    {
        foreach (['', str_repeat('x', 101)] as $bad) {
            try {
                $this->customers->takePayment(self::BRANCH, $this->kamran['id'], 100, 'CASH', $bad);
                $this->fail('expected VALIDATION_FAILED');
            } catch (DomainError $e) {
                $this->assertSame('VALIDATION_FAILED', $e->errorCode);
            }
        }
    }

    // ------------------------------------------------------------------ pull

    private function expectPullError(string $why, mixed $since): void
    {
        try {
            $this->sync->pull(self::BRANCH, $since);
            $this->fail("expected $why");
        } catch (DomainError $e) {
            $this->assertSame(['CURSOR_INVALID', [$why]], [$e->errorCode, $e->details]);
        }
    }

    public function testTheFirstPullIsEverything(): void
    {
        $this->settle();
        $r = $this->sync->pull(self::BRANCH, null);
        $this->assertTrue($r['full']);
        $names = array_column($r['products'], 'name');
        sort($names);
        $this->assertSame(['Cheeni 1kg', 'Daal Masoor 1kg', 'Ghee 1kg', 'Tapal Danedar 100gm', 'Water Pump 1HP'], $names);
        $tapal = array_values(array_filter($r['products'], fn (array $p) => $p['id'] === $this->p['tapal']['id']))[0];
        $this->assertEquals([48, 15000, '8961001234567'], [$tapal['onHand'], $tapal['salePrice'], $tapal['barcode']]);
        $this->assertCount(1, $r['customers']);
        $this->assertEquals([$this->kamran['id'], 0, 0], [$r['customers'][0]['id'], $r['customers'][0]['udhaarBalance'], $r['customers'][0]['points']]);
        $this->assertArrayHasKey('enabled', $r['loyalty']);
        $this->assertIsString($r['cursor']);
        $this->assertSame('2026-11-01T10:00:11.000Z', $r['serverTime']);
    }

    public function testAfterThatOnlyWhatChangedAndNothingWhenNothingDid(): void
    {
        $this->settle();
        $first = $this->sync->pull(self::BRANCH, null);
        $this->settle();
        $quiet = $this->sync->pull(self::BRANCH, $first['cursor']);
        $this->assertSame([false, [], []], [$quiet['full'], $quiet['products'], $quiet['customers']]);
        $this->assertSame($first['cursor'], $quiet['cursor']);
    }

    public function testASaleShowsItsProductsWithNewStockAndTheCustomerWithNewUdhaar(): void
    {
        $this->settle();
        $first = $this->sync->pull(self::BRANCH, null);
        $this->settle();
        $this->sync->push($this->manager(), [$this->sale('b1', [['daal', 2]], 0, ['customerId' => $this->kamran['id'], 'creditAmount' => 64000])]);
        $r = $this->sync->pull(self::BRANCH, $first['cursor']);
        $this->assertFalse($r['full']);
        $this->assertEquals([[$this->p['daal']['id'], 18]], array_map(fn (array $p) => [$p['id'], $p['onHand']], $r['products']));
        $this->assertEquals([[$this->kamran['id'], 64000]], array_map(fn (array $c) => [$c['id'], $c['udhaarBalance']], $r['customers']));
    }

    public function testABillThatSyncsLateIsStillSeenTheArrivalCountsNotTheTimeOnTheBill(): void
    {
        $this->settle();
        $first = $this->sync->pull(self::BRANCH, null);
        $this->settle();
        $this->sync->push($this->manager(), [$this->sale('old', [['pump', 1]], 1200000, ['soldAt' => '2026-10-30T08:00:00Z'])]);
        $r = $this->sync->pull(self::BRANCH, $first['cursor']);
        $this->assertEquals([[$this->p['pump']['id'], 4]], array_map(fn (array $p) => [$p['id'], $p['onHand']], $r['products']));
    }

    public function testPriceAndNewItemAndNewCustomerChangesShowUp(): void
    {
        $this->settle();
        $first = $this->sync->pull(self::BRANCH, null);
        $this->settle();
        $this->products->updatePrices(self::BRANCH, $this->p['tapal']['id'], ['salePrice' => 15500], 'u-manager');
        $created = $this->products->createProduct(self::BRANCH, ['name' => 'Namak 1kg', 'unit' => 'PACK', 'costPrice' => 4000, 'salePrice' => 5000, 'openingStock' => 10]);
        $asif = $this->customers->createCustomer(self::BRANCH, ['name' => 'Asif Store', 'phone' => '0300-2222222']);
        $r = $this->sync->pull(self::BRANCH, $first['cursor']);
        $ids = array_column($r['products'], 'id');
        sort($ids);
        $expected = [$this->p['tapal']['id'], $created['id']];
        sort($expected);
        $this->assertSame($expected, $ids);
        $tapal = array_values(array_filter($r['products'], fn (array $p) => $p['id'] === $this->p['tapal']['id']))[0];
        $this->assertSame(15500, $tapal['salePrice']);
        $this->assertSame([$asif['id']], array_column($r['customers'], 'id'));
    }

    public function testFreshChangesAreSentAgainUntilTheyHaveSettled(): void
    {
        $this->settle();
        $first = $this->sync->pull(self::BRANCH, null);
        $this->settle();
        $this->sync->push($this->manager(), [$this->sale('b1', [['tapal', 1]], 15000)]);
        $a = $this->sync->pull(self::BRANCH, $first['cursor']);
        $this->assertCount(1, $a['products']);
        $b = $this->sync->pull(self::BRANCH, $a['cursor']); // still fresh: the same change comes again, harmless
        $this->assertSame([$this->p['tapal']['id']], array_column($b['products'], 'id'));
        $this->settle();
        $c = $this->sync->pull(self::BRANCH, $b['cursor']); // last time, now the cursor moves past it
        $this->assertSame([$this->p['tapal']['id']], array_column($c['products'], 'id'));
        $this->assertSame([], $this->sync->pull(self::BRANCH, $c['cursor'])['products']);
    }

    public function testRefusedWorkLeavesNoTraceInTheJournal(): void
    {
        $this->settle();
        $first = $this->sync->pull(self::BRANCH, null);
        $this->settle();
        $this->sync->push($this->cashier(), [$this->sale('b1', [['cheeni', 6]], 99000)]); // refused
        $this->assertSame([], $this->sync->pull(self::BRANCH, $first['cursor'])['products']);
    }

    public function testOnlyThisShopSeesItsOwnChanges(): void
    {
        $this->sync->push($this->manager(), [$this->sale('b1', [['tapal', 1]], 15000)]);
        $other = $this->sync->pull('branch-2', null);
        $this->assertSame([[], [], '0'], [$other['products'], $other['customers'], $other['cursor']]);
    }

    public function testRefusesACursorThatIsNotANumberOrIsAheadOfTheServer(): void
    {
        foreach (['abc', '-1', '1.5', '12x', ' 5'] as $bad) {
            $this->expectPullError('CURSOR_MALFORMED', $bad);
        }
        $this->expectPullError('CURSOR_AHEAD_OF_SERVER', '999999');
    }

    // ------------------------------------------------------------------ journal

    public function testTheJournalWritesEachChangeOnceOldestFirstAndPerShop(): void
    {
        $journal = new JournalRepository(self::$db);
        $this->assertSame(0, $journal->maxSeq('branch-2'));
        $this->assertSame([], $journal->changedSince('branch-2', 0));
        $before = $journal->maxSeq(self::BRANCH);
        $this->assertGreaterThan(0, $before);
        $this->products->receiveStock(self::BRANCH, $this->p['tapal']['id'], 5);
        $this->products->receiveStock(self::BRANCH, $this->p['tapal']['id'], 5);
        $this->assertSame([['entity' => 'PRODUCT', 'entityId' => $this->p['tapal']['id']]], $journal->changedSince(self::BRANCH, $before));
        $this->assertSame([], $journal->changedSince(self::BRANCH, $journal->maxSeq(self::BRANCH)));
    }

    public function testRowsWrittenAMomentAgoAreFreshAndOlderOnesAreNot(): void
    {
        $journal = new JournalRepository(self::$db);
        $max = $journal->maxSeq(self::BRANCH);
        $this->assertNotSame([], $journal->freshSeqs(self::BRANCH, 0, 10_000));
        $this->assertSame([], $journal->freshSeqs(self::BRANCH, $max, 10_000));
        $this->assertSame([], $journal->freshSeqs('branch-2', 0, 10_000));
        $this->later(1);
        $this->assertSame([], $journal->freshSeqs(self::BRANCH, 0, 500));
    }

    public function testAPaymentClientIdIsPerShopAndUnique(): void
    {
        $this->sales->createSale($this->manager(), ['clientId' => 's1', 'customerId' => $this->kamran['id'], 'items' => [['productId' => $this->p['daal']['id'], 'quantity' => 1]], 'payments' => [], 'creditAmount' => 32000]);
        $this->customers->takePayment(self::BRANCH, $this->kamran['id'], 1000, 'CASH', 'same');
        $repo = new \App\Domain\Customers\CustomerRepository(self::$db);
        $this->assertSame(-1000, $repo->findLedgerByClientId(self::BRANCH, 'same')['amount']);
        $this->assertNull($repo->findLedgerByClientId('branch-2', 'same'));
        $this->assertNull($repo->findLedgerByClientId(self::BRANCH, 'nope'));
        $this->expectException(\App\Db\UniqueViolation::class);
        $repo->insertLedger(['id' => 'dup-1', 'branchId' => self::BRANCH, 'customerId' => $this->kamran['id'], 'type' => 'PAYMENT', 'amount' => -1, 'clientId' => 'same', 'createdAt' => '2026-11-01T10:00:00.000Z']);
    }
}
