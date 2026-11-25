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
use App\Domain\Sales\ReturnsService;
use App\Domain\Sales\SaleRepository;
use App\Domain\Sales\SalesService;
use App\Domain\Settings\SettingsService;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

/** Port of apps/api/test/returns.service.test.ts: the same returns must give the same results on MySQL/PHP. */
final class ReturnsServiceTest extends TestCase
{
    private const BRANCH = 'branch-1';
    private static Database $db;
    private \stdClass $clock;
    private ProductService $products;
    private CustomerService $customers;
    private SettingsService $settings;
    private SalesService $sales;
    private ReturnsService $returns;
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
        foreach ([['u-owner', 'branch-1', 'OWNER'], ['u-m', 'branch-1', 'MANAGER'], ['u-x', 'branch-2', 'OWNER']] as [$id, $branch, $role]) {
            self::$db->run('INSERT INTO users (id, branch_id, name, identifier, password_hash, role) VALUES (?,?,?,?,?,?)', [$id, $branch, $id, "$id@test", 'x', $role]);
        }
        $this->clock = new \stdClass();
        $this->clock->now = new \DateTimeImmutable('2026-11-01T10:00:00Z');
        $now = fn () => $this->clock->now;
        $this->products = new ProductService(self::$db, $now);
        $this->customers = new CustomerService(self::$db, $now);
        $this->settings = new SettingsService(self::$db);
        $this->sales = SalesService::create(self::$db, $now);
        $this->returns = ReturnsService::create(self::$db, $now);
        $b = self::BRANCH;
        $this->p['tapal'] = $this->products->createProduct($b, ['name' => 'Tapal Danedar 100gm', 'unit' => 'PACK', 'costPrice' => 13800, 'salePrice' => 15000, 'openingStock' => 48]);
        $this->p['daal'] = $this->products->createProduct($b, ['name' => 'Daal Masoor 1kg', 'unit' => 'KG', 'costPrice' => 29000, 'salePrice' => 32000, 'openingStock' => 100]);
        $this->kamran = $this->customers->createCustomer($b, ['name' => 'Kamran Traders', 'phone' => '0300-1111111']);
        $this->n = 0;
    }

    private function owner(): array
    {
        return ['id' => 'u-owner', 'branchId' => self::BRANCH, 'role' => 'OWNER'];
    }

    private function manager(string $branch = self::BRANCH): array
    {
        return ['id' => 'u-m', 'branchId' => $branch, 'role' => 'MANAGER'];
    }

    /** @return array<string, mixed> */
    private function sell(string $key, int|float $qty, int $cash, array $extra = []): array
    {
        return $this->sales->createSale($this->owner(), [
            'clientId' => 's' . ++$this->n,
            'items' => [['productId' => $this->p[$key]['id'], 'quantity' => $qty]],
            'payments' => $cash > 0 ? [['method' => 'CASH', 'amount' => $cash]] : [],
        ] + $extra)['sale'];
    }

    /** @return array{ret: array<string, mixed>, created: bool} */
    private function giveBack(string $saleId, array $items, array $extra = [], ?array $staff = null): array
    {
        return $this->returns->createReturn($staff ?? $this->manager(), $saleId, ['clientId' => 'r' . ++$this->n, 'items' => $items] + $extra);
    }

    private function onHand(string $key): int|float
    {
        return $this->products->getProduct(self::BRANCH, $this->p[$key]['id'])['onHand'];
    }

    private function customer(): array
    {
        return $this->customers->getCustomer(self::BRANCH, $this->kamran['id']);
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

    public function testCashReturnPutsGoodsBackAndRefundsCash(): void
    {
        $sale = $this->sell('tapal', 4, 60000);
        $this->assertEquals(44, $this->onHand('tapal'));
        ['ret' => $ret, 'created' => $created] = $this->giveBack($sale['id'], [['lineNo' => 1, 'quantity' => 1]]);
        $this->assertTrue($created);
        $this->assertSame('000001-R1', $ret['returnNo']);
        $this->assertSame(15000, $ret['refundTotal']);
        $this->assertSame(15000, $ret['cashRefund']);
        $this->assertSame(0, $ret['creditReversed']);
        $this->assertSame('CASH', $ret['refundMethod']);
        $this->assertSame(13800, $ret['costReturned']);
        $this->assertTrue($ret['lines'][0]['restocked']);
        $this->assertEquals(45, $this->onHand('tapal'));
    }

    public function testNumbersReturnsOfOneBillAndRefusesMoreThanWasSold(): void
    {
        $sale = $this->sell('tapal', 4, 60000);
        $a = $this->giveBack($sale['id'], [['lineNo' => 1, 'quantity' => 3]]);
        $this->assertSame('000001-R1', $a['ret']['returnNo']);
        $this->assertRejected('RETURN_EXCEEDS_SOLD', fn () => $this->giveBack($sale['id'], [['lineNo' => 1, 'quantity' => 2]]), ['1']);
        $b = $this->giveBack($sale['id'], [['lineNo' => 1, 'quantity' => 1]]);
        $this->assertSame('000001-R2', $b['ret']['returnNo']);
        $this->assertEquals(48, $this->onHand('tapal'));
        $this->assertSame(['000001-R1', '000001-R2'], array_column($this->returns->listReturns(self::BRANCH, $sale['id']), 'returnNo'));
    }

    public function testDamagedGoodsAreNotRestockedButHistoryShowsBoth(): void
    {
        $sale = $this->sell('tapal', 4, 60000);
        $r = $this->giveBack($sale['id'], [['lineNo' => 1, 'quantity' => 2, 'restock' => false]]);
        $this->assertFalse($r['ret']['lines'][0]['restocked']);
        $this->assertEquals(44, $this->onHand('tapal'));
        $kinds = array_column($this->products->stockHistory(self::BRANCH, $this->p['tapal']['id']), 'kind');
        $this->assertContains('RETURN', $kinds);
        $this->assertContains('DAMAGE', $kinds);
    }

    public function testRepeatedRequestDoesNothingTheSecondTime(): void
    {
        $sale = $this->sell('tapal', 4, 60000);
        $input = ['clientId' => 'same', 'items' => [['lineNo' => 1, 'quantity' => 1]]];
        $a = $this->returns->createReturn($this->manager(), $sale['id'], $input);
        $b = $this->returns->createReturn($this->manager(), $sale['id'], $input);
        $this->assertFalse($b['created']);
        $this->assertSame($a['ret']['id'], $b['ret']['id']);
        $this->assertEquals(45, $this->onHand('tapal'));
    }

    public function testUnknownBillAndOtherBranchAreNotFound(): void
    {
        $sale = $this->sell('tapal', 1, 15000);
        $this->assertRejected('NOT_FOUND', fn () => $this->giveBack('nope', [['lineNo' => 1, 'quantity' => 1]]));
        $this->assertRejected('NOT_FOUND', fn () => $this->giveBack($sale['id'], [['lineNo' => 1, 'quantity' => 1]], [], $this->manager('branch-2')));
        $this->assertRejected('NOT_FOUND', fn () => $this->returns->listReturns('branch-2', $sale['id']));
    }

    public function testBadRequestsAreValidationFailedWithReasons(): void
    {
        $sale = $this->sell('tapal', 2, 30000);
        $bad = fn (array $input) => fn () => $this->returns->createReturn($this->manager(), $sale['id'], $input);
        $this->assertRejected('VALIDATION_FAILED', $bad(['items' => [['lineNo' => 1, 'quantity' => 1]]]), ['CLIENT_ID_REQUIRED']);
        $this->assertRejected('VALIDATION_FAILED', $bad(['clientId' => 'x', 'items' => []]), ['EMPTY_RETURN']);
        $this->assertRejected('VALIDATION_FAILED', $bad(['clientId' => 'x', 'items' => [['lineNo' => 9, 'quantity' => 1]]]), ['LINE_INVALID']);
        $this->assertRejected('VALIDATION_FAILED', $bad(['clientId' => 'x', 'items' => [['lineNo' => 1, 'quantity' => 0]]]), ['QUANTITY_INVALID']);
        $this->assertRejected('VALIDATION_FAILED', $bad(['clientId' => 'x', 'items' => [['lineNo' => 1, 'quantity' => 1], ['lineNo' => 1, 'quantity' => 1]]]), ['LINE_REPEATED']);
        $this->assertRejected('VALIDATION_FAILED', $bad(['clientId' => 'x', 'items' => [['lineNo' => 1, 'quantity' => 1]], 'refundMethod' => 'GOLD']), ['REFUND_METHOD_INVALID']);
        $this->assertRejected('VALIDATION_FAILED', $bad(['clientId' => 'x', 'items' => [['lineNo' => 1, 'quantity' => 1.5]]]), ['QUANTITY_INVALID']);
        $this->assertEquals(46, $this->onHand('tapal'));
    }

    public function testUdhaarIsCancelledFirstThenCashIsPaid(): void
    {
        $sale = $this->sell('tapal', 4, 20000, ['customerId' => $this->kamran['id'], 'creditAmount' => 40000]);
        $this->assertSame(40000, $this->customer()['udhaarBalance']);
        $a = $this->giveBack($sale['id'], [['lineNo' => 1, 'quantity' => 2]])['ret'];
        $this->assertSame([30000, 30000, 0], [$a['refundTotal'], $a['creditReversed'], $a['cashRefund']]);
        $this->assertSame(10000, $this->customer()['udhaarBalance']);
        $b = $this->giveBack($sale['id'], [['lineNo' => 1, 'quantity' => 2]])['ret'];
        $this->assertSame([30000, 10000, 20000], [$b['refundTotal'], $b['creditReversed'], $b['cashRefund']]);
        $this->assertSame(0, $this->customer()['udhaarBalance']);
        $ledger = $this->customers->ledger(self::BRANCH, $this->kamran['id']);
        $this->assertSame([['SALE', 40000], ['RETURN', -30000], ['RETURN', -10000]], array_map(fn ($e) => [$e['type'], $e['amount']], $ledger));
    }

    public function testPerBillPointsAreTakenBackAndSpentPointsComeBack(): void
    {
        $big = ['customerId' => $this->kamran['id']];
        $first = $this->sell('daal', 31.25, 1_000_000, $big);
        $this->assertSame(100, $this->customer()['points']);
        $r = $this->giveBack($first['id'], [['lineNo' => 1, 'quantity' => 6.25]])['ret'];
        $this->assertSame(200000, $r['refundTotal']);
        $this->assertSame(-20, $r['loyaltyAdjustment']);
        $this->assertSame(80, $this->customer()['points']);

        $second = $this->sell('daal', 31.25, 992_000, $big + ['redeemPoints' => 80]);
        $this->assertSame(0, $this->customer()['points']);
        $back = $this->giveBack($second['id'], [['lineNo' => 1, 'quantity' => 31.25]])['ret'];
        $this->assertSame(992000, $back['refundTotal']);
        $this->assertSame(80, $back['pointsRestored']);
        $this->assertSame(80, $this->customer()['points']);
    }

    public function testMonthlyReturnDropsPointsAndLaterPurchaseEarnsAgain(): void
    {
        $this->settings->setLoyalty(self::BRANCH, ['mode' => 'MONTHLY'] + Loyalty::defaultConfig());
        $big = ['customerId' => $this->kamran['id']];
        $a = $this->sell('daal', 34.375, 1_100_000, $big);
        $this->assertSame(110, $this->customer()['points']);
        $small = $this->giveBack($a['id'], [['lineNo' => 1, 'quantity' => 3.125]])['ret'];
        $this->assertSame(-10, $small['loyaltyAdjustment']);
        $this->assertSame(100, $this->customer()['points']);
        $rest = $this->giveBack($a['id'], [['lineNo' => 1, 'quantity' => 31.25]])['ret'];
        $this->assertSame(-100, $rest['loyaltyAdjustment']);
        $this->assertSame(0, $this->customer()['points']);
        $again = $this->sell('daal', 34.375, 1_100_000, $big);
        $this->assertSame(110, $again['loyaltyEarned']);
        $this->assertSame(110, $this->customer()['points']);
    }

    public function testFailureHalfwayUndoesTheWholeReturn(): void
    {
        $sale = $this->sell('tapal', 2, 0, ['customerId' => $this->kamran['id'], 'creditAmount' => 30000]);
        $failing = new class(self::$db) extends CustomerRepository {
            public function insertLedger(array $e): void
            {
                throw new \RuntimeException('simulated database failure');
            }
        };
        $now = fn () => $this->clock->now;
        $broken = new ReturnsService(self::$db, $now, new ProductRepository(self::$db), $failing, new SaleRepository(self::$db), new SettingsService(self::$db));
        try {
            $broken->createReturn($this->manager(), $sale['id'], ['clientId' => 'atomic-1', 'items' => [['lineNo' => 1, 'quantity' => 2]]]);
            $this->fail('expected a failure');
        } catch (\RuntimeException $e) {
            $this->assertSame('simulated database failure', $e->getMessage());
        }
        $this->assertEquals(46, $this->onHand('tapal'));
        $this->assertSame(30000, $this->customer()['udhaarBalance']);
        $this->assertSame([], $this->returns->listReturns(self::BRANCH, $sale['id']));
        $ok = $this->returns->createReturn($this->manager(), $sale['id'], ['clientId' => 'atomic-1', 'items' => [['lineNo' => 1, 'quantity' => 2]]]);
        $this->assertTrue($ok['created']);
        $this->assertEquals(48, $this->onHand('tapal'));
    }
}
