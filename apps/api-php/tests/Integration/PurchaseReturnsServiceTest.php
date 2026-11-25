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

/** Port of apps/api/test/purchase-returns.service.test.ts: sending goods back must give the same results on MySQL/PHP. */
final class PurchaseReturnsServiceTest extends TestCase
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
    /** @var array<string, mixed> */
    private array $purchase;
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
        self::$db->run('INSERT INTO users (id, branch_id, name, identifier, password_hash, role) VALUES (?,?,?,?,?,?)', ['u-m', 'branch-1', 'm', 'm@test', 'x', 'MANAGER']);
        $this->clock = new \stdClass();
        $this->clock->now = new \DateTimeImmutable('2026-11-01T10:00:00Z');
        $now = fn () => $this->clock->now;
        $this->products = new ProductService(self::$db, $now);
        $this->purchasing = PurchasingService::create(self::$db, $now);
        $this->p['tapal'] = $this->products->createProduct(self::BRANCH, ['name' => 'Tapal Danedar 100gm', 'unit' => 'PACK', 'costPrice' => 13800, 'salePrice' => 15000, 'openingStock' => 48]);
        $this->p['daal'] = $this->products->createProduct(self::BRANCH, ['name' => 'Daal Masoor 1kg', 'unit' => 'KG', 'costPrice' => 29000, 'salePrice' => 32000, 'openingStock' => 20]);
        $this->supplier = $this->purchasing->createSupplier(self::BRANCH, ['name' => 'Lucky Traders']);
        $this->n = 0;
        // 24 tapal at Rs 140 (Rs 3360) and 5 kg daal at Rs 300 (Rs 1500); Rs 1000 paid, Rs 3860 owed.
        $this->purchase = $this->purchasing->createPurchase($this->manager(), [
            'clientId' => 'buy-1',
            'supplierId' => $this->supplier['id'],
            'items' => [
                ['productId' => $this->p['tapal']['id'], 'quantity' => 24, 'unitCost' => 14000],
                ['productId' => $this->p['daal']['id'], 'quantity' => 5, 'unitCost' => 30000],
            ],
            'paid' => 100000,
        ])['purchase'];
    }

    private function manager(string $branch = self::BRANCH): array
    {
        return ['id' => 'u-m', 'branchId' => $branch, 'role' => 'MANAGER'];
    }

    private function sendBack(array $items, array $extra = [], ?string $purchaseId = null, ?array $staff = null): array
    {
        return $this->purchasing->createPurchaseReturn($staff ?? $this->manager(), $purchaseId ?? $this->purchase['id'], ['clientId' => 'r' . ++$this->n, 'items' => $items] + $extra);
    }

    private function onHand(string $key): int|float
    {
        return $this->products->getProduct(self::BRANCH, $this->p[$key]['id'])['onHand'];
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

    public function testTakesStockOffTheShelfNumbersTheReturnAndLowersWhatWeOwe(): void
    {
        $this->assertSame(386000, $this->payable());
        $r = $this->sendBack([['lineNo' => 1, 'quantity' => 4]], ['reason' => 'Expired']);
        $this->assertTrue($r['created']);
        $ret = $r['ret'];
        $this->assertSame('PUR-000001-R1', $ret['returnNo']);
        $this->assertSame(56000, $ret['creditTotal']);
        $this->assertSame(0, $ret['refundReceived']);
        $this->assertSame('Expired', $ret['reason']);
        $this->assertEquals([['lineNo' => 1, 'productId' => $this->p['tapal']['id'], 'name' => 'Tapal Danedar 100gm', 'quantity' => 4, 'credit' => 56000]], $ret['lines']);
        $this->assertEquals(48 + 24 - 4, $this->onHand('tapal'));
        $this->assertSame(386000 - 56000, $this->payable());
    }

    public function testTheStatementShowsTheReturnAsACredit(): void
    {
        $this->sendBack([['lineNo' => 1, 'quantity' => 4]]);
        $rows = array_map(static fn (array $e) => [$e['type'], $e['amount'], $e['balance']], $this->purchasing->ledger(self::BRANCH, $this->supplier['id']));
        $this->assertSame([['PURCHASE', 486000, 486000], ['PAYMENT', -100000, 386000], ['RETURN', -56000, 330000]], $rows);
    }

    public function testTheCreditFollowsWhatWasReallyPaidPerLine(): void
    {
        $p2 = $this->purchasing->createPurchase($this->manager(), ['clientId' => 'buy-2', 'supplierId' => $this->supplier['id'], 'items' => [['productId' => $this->p['tapal']['id'], 'quantity' => 4, 'unitCost' => 10000]], 'discount' => 1])['purchase'];
        $r = $this->purchasing->createPurchaseReturn($this->manager(), $p2['id'], ['clientId' => 'r-d', 'items' => [['lineNo' => 1, 'quantity' => 1]]]);
        $this->assertSame(10000, $r['ret']['creditTotal']); // 39999 / 4 = 9999.75 -> 10000
    }

    public function testPartReturnsAddUpToExactlyWhatTheLineCost(): void
    {
        $p3 = $this->purchasing->createPurchase($this->manager(), ['clientId' => 'buy-3', 'supplierId' => $this->supplier['id'], 'items' => [['productId' => $this->p['tapal']['id'], 'quantity' => 3, 'unitCost' => 33333]]])['purchase'];
        $total = 0;
        foreach ([1, 2, 3] as $i) {
            $r = $this->purchasing->createPurchaseReturn($this->manager(), $p3['id'], ['clientId' => "p3-$i", 'items' => [['lineNo' => 1, 'quantity' => 1]]]);
            $total += $r['ret']['creditTotal'];
            $this->assertSame("PUR-000002-R$i", $r['ret']['returnNo']);
        }
        $this->assertSame(99999, $total);
    }

    public function testCannotSendBackMoreThanWasBoughtAndARefusedOneChangesNothing(): void
    {
        $this->sendBack([['lineNo' => 2, 'quantity' => 3]]);
        $this->assertRejected('RETURN_EXCEEDS_BOUGHT', fn () => $this->sendBack([['lineNo' => 2, 'quantity' => 2.001]]), ['2']);
        $this->assertEquals(20 + 5 - 3, $this->onHand('daal'));
        $this->assertTrue($this->sendBack([['lineNo' => 2, 'quantity' => 2]])['created']);
        $this->assertRejected('RETURN_EXCEEDS_BOUGHT', fn () => $this->sendBack([['lineNo' => 2, 'quantity' => 0.001]]));
    }

    public function testTheSameReturnSentAgainIsNotTakenTwice(): void
    {
        $input = ['clientId' => 'same', 'items' => [['lineNo' => 1, 'quantity' => 4]]];
        $first = $this->purchasing->createPurchaseReturn($this->manager(), $this->purchase['id'], $input);
        $again = $this->purchasing->createPurchaseReturn($this->manager(), $this->purchase['id'], $input);
        $this->assertFalse($again['created']);
        $this->assertSame($first['ret']['id'], $again['ret']['id']);
        $this->assertEquals(48 + 24 - 4, $this->onHand('tapal'));
        $this->assertSame(386000 - 56000, $this->payable());
    }

    public function testRefusesGoodsThatAreNoLongerOnTheShelfAndChangesNothing(): void
    {
        $this->products->removeStock(self::BRANCH, $this->p['tapal']['id'], 70, 'DAMAGE');
        $this->assertEquals(2, $this->onHand('tapal'));
        $this->assertRejected('INSUFFICIENT_STOCK', fn () => $this->sendBack([['lineNo' => 1, 'quantity' => 4]]), ['Tapal Danedar 100gm']);
        $this->assertEquals(2, $this->onHand('tapal'));
        $this->assertSame(386000, $this->payable());
        $this->assertTrue($this->sendBack([['lineNo' => 1, 'quantity' => 2]])['created']);
    }

    public function testWholePiecesOnlyForPieceItemsAndLooseGoodsMayBeFractions(): void
    {
        $this->assertRejected('VALIDATION_FAILED', fn () => $this->sendBack([['lineNo' => 1, 'quantity' => 1.5]]), ['QUANTITY_INVALID']);
        $this->assertSame(15000, $this->sendBack([['lineNo' => 2, 'quantity' => 0.5]])['ret']['creditTotal']);
    }

    public function testTheCostPriceOfTheItemIsLeftAlone(): void
    {
        $before = $this->products->getProduct(self::BRANCH, $this->p['tapal']['id'])['costPrice'];
        $this->sendBack([['lineNo' => 1, 'quantity' => 4]]);
        $this->assertSame($before, $this->products->getProduct(self::BRANCH, $this->p['tapal']['id'])['costPrice']);
    }

    public function testCashReceivedBackIsRecordedAndOnlyTheRestLowersWhatWeOwe(): void
    {
        $r = $this->sendBack([['lineNo' => 1, 'quantity' => 4]], ['refundReceived' => 20000, 'refundMethod' => 'EASYPAISA'])['ret'];
        $this->assertSame([56000, 20000, 'EASYPAISA'], [$r['creditTotal'], $r['refundReceived'], $r['refundMethod']]);
        $this->assertSame(386000 - 56000 + 20000, $this->payable());
        $last = array_slice($this->purchasing->ledger(self::BRANCH, $this->supplier['id']), -2);
        $this->assertSame([['RETURN', -56000, null], ['REFUND', 20000, 'EASYPAISA']], array_map(static fn (array $e) => [$e['type'], $e['amount'], $e['method'] ?? null], $last));
    }

    public function testCashReceivedDefaultsToCashAndCannotBeMoreThanTheCredit(): void
    {
        $this->assertSame('CASH', $this->sendBack([['lineNo' => 1, 'quantity' => 4]], ['refundReceived' => 56000])['ret']['refundMethod']);
        $this->assertRejected('VALIDATION_FAILED', fn () => $this->sendBack([['lineNo' => 1, 'quantity' => 1]], ['refundReceived' => 14100]), ['REFUND_TOO_BIG']);
    }

    public function testWhatWeOweMayGoBelowZeroAndPayingMoreIsThenRefused(): void
    {
        $this->purchasing->paySupplier(self::BRANCH, $this->supplier['id'], ['amount' => 386000, 'method' => 'CASH']);
        $this->sendBack([['lineNo' => 1, 'quantity' => 4]]);
        $this->assertSame(-56000, $this->payable());
        $this->assertRejected('PAYMENT_EXCEEDS_BALANCE', fn () => $this->purchasing->paySupplier(self::BRANCH, $this->supplier['id'], ['amount' => 1, 'method' => 'CASH']));
    }

    public function testChecksTheRequest(): void
    {
        $bad = fn (array $items, array $extra = []) => fn () => $this->purchasing->createPurchaseReturn($this->manager(), $this->purchase['id'], ['clientId' => 'bad', 'items' => $items] + $extra);
        $this->assertRejected('VALIDATION_FAILED', fn () => $this->purchasing->createPurchaseReturn($this->manager(), $this->purchase['id'], ['clientId' => '', 'items' => [['lineNo' => 1, 'quantity' => 1]]]), ['CLIENT_ID_REQUIRED']);
        $this->assertRejected('VALIDATION_FAILED', $bad([]), ['EMPTY_RETURN']);
        $this->assertRejected('VALIDATION_FAILED', $bad([['lineNo' => 1, 'quantity' => 0]]), ['QUANTITY_INVALID']);
        $this->assertRejected('VALIDATION_FAILED', $bad([['lineNo' => 1, 'quantity' => -1]]), ['QUANTITY_INVALID']);
        $this->assertRejected('VALIDATION_FAILED', $bad([['lineNo' => 0, 'quantity' => 1]]), ['LINE_INVALID']);
        $this->assertRejected('VALIDATION_FAILED', $bad([['lineNo' => 3, 'quantity' => 1]]), ['LINE_INVALID']);
        $this->assertRejected('VALIDATION_FAILED', $bad([['lineNo' => 1, 'quantity' => 1], ['lineNo' => 1, 'quantity' => 1]]), ['LINE_REPEATED']);
        $one = [['lineNo' => 1, 'quantity' => 1]];
        $this->assertRejected('VALIDATION_FAILED', $bad($one, ['refundReceived' => -1]), ['REFUND_INVALID']);
        $this->assertRejected('VALIDATION_FAILED', $bad($one, ['refundReceived' => 10.5]), ['REFUND_INVALID']);
        $this->assertRejected('VALIDATION_FAILED', $bad($one, ['refundMethod' => 'GOLD']), ['REFUND_METHOD_INVALID']);
        $this->assertRejected('VALIDATION_FAILED', $bad($one, ['reason' => str_repeat('x', 501)]), ['REASON_INVALID']);
    }

    public function testNotFoundForAnUnknownPurchaseOrOneFromAnotherBranch(): void
    {
        $this->assertRejected('NOT_FOUND', fn () => $this->sendBack([['lineNo' => 1, 'quantity' => 1]], [], 'nope'));
        $this->assertRejected('NOT_FOUND', fn () => $this->sendBack([['lineNo' => 1, 'quantity' => 1]], [], null, $this->manager('branch-2')));
    }

    public function testListsTheReturnsOfAPurchaseOldestFirst(): void
    {
        $this->assertSame([], $this->purchasing->listPurchaseReturns(self::BRANCH, $this->purchase['id']));
        $this->sendBack([['lineNo' => 1, 'quantity' => 1]]);
        $this->sendBack([['lineNo' => 2, 'quantity' => 1]]);
        $this->assertSame(['PUR-000001-R1', 'PUR-000001-R2'], array_column($this->purchasing->listPurchaseReturns(self::BRANCH, $this->purchase['id']), 'returnNo'));
        $this->assertRejected('NOT_FOUND', fn () => $this->purchasing->listPurchaseReturns(self::BRANCH, 'nope'));
    }

    public function testAFailureHalfwayUndoesStockAndStatementTogetherAndARetryWorks(): void
    {
        $failing = new class(self::$db) extends PurchasingRepository {
            public function insertPurchaseReturn(array $r): void
            {
                throw new \RuntimeException('simulated database failure');
            }
        };
        $broken = new PurchasingService(self::$db, fn () => $this->clock->now, $failing, new ProductRepository(self::$db));
        $input = ['clientId' => 'atomic', 'items' => [['lineNo' => 1, 'quantity' => 4]], 'refundReceived' => 10000];
        try {
            $broken->createPurchaseReturn($this->manager(), $this->purchase['id'], $input);
            $this->fail('expected a failure');
        } catch (\RuntimeException $e) {
            $this->assertSame('simulated database failure', $e->getMessage());
        }
        $this->assertEquals(72, $this->onHand('tapal'));
        $this->assertSame(386000, $this->payable());
        $ok = $this->purchasing->createPurchaseReturn($this->manager(), $this->purchase['id'], $input);
        $this->assertTrue($ok['created']);
        $this->assertSame('PUR-000001-R1', $ok['ret']['returnNo']);
    }
}
