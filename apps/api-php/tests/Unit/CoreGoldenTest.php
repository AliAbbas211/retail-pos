<?php
declare(strict_types=1);

namespace Tests\Unit;

use App\Core\CashBook;
use App\Core\Discount;
use App\Core\Inventory;
use App\Core\Loyalty;
use App\Core\Money;
use App\Core\Order;
use App\Core\Purchase;
use App\Core\PurchaseReturn;
use App\Core\Permissions;
use App\Core\Reports;
use App\Core\Sale;
use App\Core\SaleReturn;
use App\Core\ShopTime;
use App\Core\Sync;
use PHPUnit\Framework\TestCase;

/**
 * The PHP rules must give EXACTLY the same answers as the TypeScript core (the reference).
 * tests/golden/core.json is written by `npm run golden -w @retail-pos/core`.
 * `null` in the file means the reference refused the input, so PHP must refuse it as well.
 */
final class CoreGoldenTest extends TestCase
{
    /** @var array<string, list<array<string, mixed>>> */
    private static array $g;

    public static function setUpBeforeClass(): void
    {
        self::$g = json_decode((string) file_get_contents(__DIR__ . '/../golden/core.json'), true, 512, JSON_THROW_ON_ERROR);
    }

    /** Same answer, whatever the number type (1 and 1.0 are the same money). Keys are sorted. */
    private static function canon(mixed $v): string
    {
        $walk = static function (mixed $x) use (&$walk): mixed {
            if (is_float($x) && is_finite($x) && floor($x) === $x && abs($x) < 9e15) {
                return (int) $x;
            }
            if (is_float($x) && is_infinite($x)) {
                return 'UNLIMITED';
            }
            if (is_array($x)) {
                $out = array_map($walk, $x);
                if (!array_is_list($out)) {
                    ksort($out);
                }
                return $out;
            }
            return $x;
        };
        return json_encode($walk($v), JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION);
    }

    /** Runs `$fn`; a refusal (exception) becomes null, like the reference's null. */
    private static function attempt(callable $fn): mixed
    {
        try {
            return $fn();
        } catch (\InvalidArgumentException) {
            return null;
        }
    }

    private function check(string $group, callable $run): void
    {
        $this->assertNotEmpty(self::$g[$group], "no cases for $group");
        foreach (self::$g[$group] as $i => $case) {
            $this->assertSame(self::canon($case['out']), self::canon(self::attempt(static fn () => $run($case))), "$group #$i " . json_encode($case));
        }
    }

    public function testPercentOf(): void
    {
        $this->check('percentOf', static fn (array $c) => Money::percentOf($c['amount'], $c['percent']));
    }

    public function testApplyDiscount(): void
    {
        $this->check('applyDiscount', static fn (array $c) => Discount::apply($c['amount'], $c['discount']));
    }

    public function testCashierLimit(): void
    {
        $this->check('cashierLimit', static fn (array $c) => Discount::exceedsCashierLimit($c['discount'], $c['base'], $c['max']));
    }

    public function testEarnedPoints(): void
    {
        $this->check('earnedPoints', static fn (array $c) => Loyalty::earnedPoints($c['payable'], $c['config'], $c['period']));
    }

    public function testPeriodEntitlementAndReconcile(): void
    {
        $this->check('periodEntitlement', static fn (array $c) => Loyalty::periodEntitlement($c['spend'], $c['config']));
        $this->check('reconcile', static fn (array $c) => Loyalty::reconcilePeriodPoints($c['spend'], $c['earned'], $c['config']));
    }

    public function testRedeemAndReverse(): void
    {
        $this->check('maxRedeemable', static fn (array $c) => Loyalty::maxRedeemablePoints($c['balance'], $c['bill'], $c['config']));
        $this->check('pointsToValue', static fn (array $c) => Loyalty::pointsToValue($c['points'], $c['config']));
        $this->check('pointsToReverse', static fn (array $c) => Loyalty::pointsToReverseOnReturn($c['earnedPoints'], $c['billNet'], $c['refundedAmount']));
    }

    public function testShopDayAndMonthBounds(): void
    {
        $this->assertNotEmpty(self::$g['time']);
        foreach (self::$g['time'] as $i => $c) {
            $at = new \DateTimeImmutable($c['at']);
            $day = ShopTime::dayBounds($at, $c['offset']);
            $month = ShopTime::monthBounds($at, $c['offset']);
            $got = [
                'day' => ['start' => ShopTime::iso($day['start']), 'endExclusive' => ShopTime::iso($day['endExclusive'])],
                'month' => ['start' => ShopTime::iso($month['start']), 'endExclusive' => ShopTime::iso($month['endExclusive'])],
            ];
            $this->assertSame(self::canon(['day' => $c['day'], 'month' => $c['month']]), self::canon($got), "time #$i {$c['at']} offset {$c['offset']}");
        }
    }

    public function testWholeBills(): void
    {
        $this->check('sales', static fn (array $c) => Sale::calculate($c['input']));
    }

    public function testReturns(): void
    {
        $this->check('returns', static fn (array $c) => SaleReturn::calculate($c['sale'], $c['history'], $c['request']));
    }

    public function testPurchases(): void
    {
        $this->check('purchases', static fn (array $c) => Purchase::calculate($c['lines'], $c['discount'], $c['paid']));
    }

    public function testPurchaseReturns(): void
    {
        $this->check('purchaseReturns', static fn (array $c) => PurchaseReturn::calculate($c['purchase'], $c['history'], $c['request']));
    }

    public function testCashBook(): void
    {
        $this->check('cashDays', static fn (array $c) => CashBook::summarize($c['opening'], $c['day']));
        $this->check('cashClosings', static fn (array $c) => CashBook::close($c['expected'], $c['counted']));
    }

    public function testReports(): void
    {
        $this->check('reportDays', static fn (array $c) => Reports::salesByDay($c['from'], $c['to'], $c['sales'], $c['returns']));
        $this->check('reportTop', static fn (array $c) => Reports::topProducts($c['lines'], $c['returned'], $c['by'], $c['limit']));
        $this->check('reportStock', static fn (array $c) => Reports::stockValue($c['items']));
    }

    public function testSync(): void
    {
        // JSON cannot carry `undefined`; the generator writes this marker for it.
        $this->check('syncCursor', static fn (array $c) => Sync::parseCursor($c['raw'] === '__undefined__' ? null : $c['raw']));
        $this->check('syncSafe', static fn (array $c) => Sync::safeCursor($c['since'], $c['maxSeq'], $c['fresh']));
        $this->check('syncOps', static fn (array $c) => Sync::validateOp($c['op']));
        $this->check('syncBatch', static fn (array $c) => Sync::validateBatch(is_int($c['size']) ? array_fill(0, $c['size'], 0) : $c['size']));
    }

    public function testPermissions(): void
    {
        $this->check('permissions', static fn (array $c) => Permissions::can($c['role'], $c['permission']));
        $this->check('permissionLists', static fn (array $c) => Permissions::forRole($c['role']));
    }

    public function testInventoryRules(): void
    {
        $this->check('stockOnHand', static fn (array $c) => Inventory::stockOnHand($c['movements']));
        $this->check('stockStatus', static fn (array $c) => Inventory::stockStatus($c['onHand'], $c['level']));
        $this->check('unitProfit', static fn (array $c) => Inventory::unitProfit($c['cost'], $c['price']));
        $this->check('allowance', static fn (array $c) => Inventory::remainingAllowance($c['limit'], $c['bought']));
        $this->check('productValidation', static fn (array $c) => Inventory::validateProduct($c['input']));
    }

    public function testOrders(): void
    {
        $this->check('orders', static fn (array $c) => Order::calculate($c['items']));

        $this->check('orderLimits', static function (array $c) {
            $items = [['productId' => 'p1', 'name' => 'P', 'quantity' => $c['quantity'], 'unitPrice' => 100]];
            $contexts = [['productId' => 'p1', 'limit' => $c['limit'], 'alreadyBoughtToday' => $c['bought']]];
            return Order::validateLimits($items, $contexts);
        });

        $this->check('orderTransitions', static fn (array $c) => Order::canTransition($c['from'], $c['to']));
    }
}
