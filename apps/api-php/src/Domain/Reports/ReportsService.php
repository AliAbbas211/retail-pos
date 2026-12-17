<?php
declare(strict_types=1);

namespace App\Domain\Reports;

use App\Core\Money;
use App\Core\Reports;
use App\Db\Database;
use App\Domain\Auth\UserRepository;
use App\Domain\Customers\CustomerRepository;
use App\Domain\DomainError;
use App\Domain\Products\ProductRepository;
use App\Domain\Purchasing\PurchasingRepository;
use App\Domain\Sales\SaleRepository;
use App\Support\Iso;
use App\Support\ShopDate;

/** Same behaviour as apps/api/src/reports/service.ts. */
final class ReportsService
{
    private const MAX_DAYS = 366;
    private const DEFAULT_DAYS = 7;
    private const DEFAULT_LIMIT = 10;
    private const MAX_LIMIT = 100;

    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(
        private readonly Database $db,
        private readonly \Closure $now,
        private readonly SaleRepository $sales,
        private readonly ProductRepository $products,
        private readonly CustomerRepository $customers,
        private readonly PurchasingRepository $purchasing,
        private readonly UserRepository $users,
    ) {
    }

    /** @param \Closure(): \DateTimeImmutable $now */
    public static function create(Database $db, \Closure $now): self
    {
        return new self($db, $now, new SaleRepository($db), new ProductRepository($db), new CustomerRepository($db), new PurchasingRepository($db), new UserRepository($db));
    }

    /**
     * Sales, discounts, cost and profit per shop day, with totals. Days without bills are included as zeros.
     * @param array{from?: string, to?: string} $input
     * @return array<string, mixed>
     */
    public function salesReport(string $branchId, array $input): array
    {
        $range = $this->range($input);
        [$from, $to] = $this->window($range);
        $sales = $this->sales->listSalesBetween($branchId, $from, $to);
        $returns = $this->sales->listReturnsBetween($branchId, $from, $to);
        $report = Reports::salesByDay(
            $range['from'],
            $range['to'],
            array_map(static fn (array $s) => ['soldAt' => $s['soldAt'], 'netTotal' => $s['netTotal'], 'costTotal' => $s['costTotal'], 'discounts' => $s['itemDiscountTotal'] + $s['billDiscount']], $sales),
            array_map(static function (array $x) {
                $cost = 0;
                foreach ($x['lines'] as $l) {
                    if ($l['restocked']) {
                        $cost += $l['cost'];
                    }
                }
                return ['createdAt' => $x['createdAt'], 'refundTotal' => $x['refundTotal'], 'restockedCost' => $cost];
            }, $returns),
        );
        return $range + $report;
    }

    /**
     * Best sellers of the period. Only returns of bills sold in the same period are counted.
     * @param array<string, mixed> $input from, to, by, limit
     * @return array<string, mixed>
     */
    public function topProducts(string $branchId, array $input): array
    {
        $range = $this->range($input);
        $errors = [];
        $by = array_key_exists('by', $input) ? $input['by'] : 'revenue';
        if (!is_string($by) || !in_array($by, ['quantity', 'revenue', 'profit'], true)) {
            $errors[] = 'BY_INVALID';
        }
        $limit = array_key_exists('limit', $input) ? $input['limit'] : self::DEFAULT_LIMIT;
        if ((!is_int($limit) && !is_float($limit)) || !Money::isWhole($limit) || $limit < 1 || $limit > self::MAX_LIMIT) {
            $errors[] = 'LIMIT_INVALID';
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }

        [$from, $to] = $this->window($range);
        $sales = $this->sales->listSalesBetween($branchId, $from, $to);
        $returns = $this->sales->listReturnsBetween($branchId, $from, $to);
        $soldIds = [];
        foreach ($sales as $s) {
            $soldIds[$s['id']] = true;
        }
        $lines = [];
        foreach ($sales as $s) {
            foreach ($s['lines'] as $l) {
                $lines[] = ['productId' => $l['productId'], 'name' => $l['name'], 'quantity' => $l['quantity'], 'net' => $l['net'], 'cost' => $l['cost']];
            }
        }
        $returned = [];
        foreach ($returns as $x) {
            if (!isset($soldIds[$x['saleId']])) {
                continue;
            }
            foreach ($x['lines'] as $l) {
                $returned[] = ['productId' => $l['productId'], 'quantity' => $l['quantity']];
            }
        }
        return $range + ['by' => $by, 'limit' => (int) $limit, 'items' => Reports::topProducts($lines, $returned, $by, (int) $limit)];
    }

    /** What the stock on the shelf is worth, at cost and at the selling price. @return array<string, mixed> */
    public function stockValue(string $branchId): array
    {
        $onHand = $this->products->onHandByProduct($branchId);
        $items = array_map(
            static fn (array $p) => ['onHand' => round($onHand[$p['id']] ?? 0, 3), 'costPrice' => $p['costPrice'], 'salePrice' => $p['salePrice']],
            $this->products->listProducts($branchId),
        );
        return Reports::stockValue($items);
    }

    /** Customers who owe money, biggest first. @return array<string, mixed> */
    public function udhaar(string $branchId): array
    {
        $owed = [];
        foreach ($this->customers->listBalances($branchId) as $b) {
            if ($b['balance'] > 0) {
                $owed[$b['customerId']] = $b['balance'];
            }
        }
        $items = [];
        foreach ($this->customers->listCustomers($branchId) as $c) {
            if (isset($owed[$c['id']])) {
                $items[] = ['customerId' => $c['id'], 'name' => $c['name'], 'phone' => $c['phone'], 'balance' => $owed[$c['id']]];
            }
        }
        return self::listOf($items);
    }

    /** Suppliers we owe money, biggest first. @return array<string, mixed> */
    public function payables(string $branchId): array
    {
        $owed = [];
        foreach ($this->purchasing->listPayables($branchId) as $b) {
            if ($b['balance'] > 0) {
                $owed[$b['supplierId']] = $b['balance'];
            }
        }
        $items = [];
        foreach ($this->purchasing->listSuppliers($branchId) as $s) {
            if (isset($owed[$s['id']])) {
                $row = ['supplierId' => $s['id'], 'name' => $s['name']];
                if (isset($s['phone']) && $s['phone'] !== '') {
                    $row['phone'] = $s['phone'];
                }
                $items[] = $row + ['balance' => $owed[$s['id']]];
            }
        }
        return self::listOf($items);
    }

    /**
     * Who did what, newest first: every bill (with its discount) and every return in the range, with
     * the staff member's name resolved. Not a separate audit log -- it's a view over the sales/returns
     * already stored, so there is nothing extra to write or to fall out of sync.
     * @param array{from?: string, to?: string} $input
     * @return array<string, mixed>
     */
    public function activityLog(string $branchId, array $input): array
    {
        $range = $this->range($input);
        [$from, $to] = $this->window($range);
        $sales = $this->sales->listSalesBetween($branchId, $from, $to);
        $returns = $this->sales->listReturnsBetween($branchId, $from, $to);
        $names = [];
        foreach ($this->users->listByBranch($branchId) as $u) {
            $names[$u['id']] = $u['name'];
        }
        $items = Reports::buildActivityLog(
            array_map(static fn (array $s) => [
                'soldAt' => $s['soldAt'], 'cashierId' => $s['cashierId'], 'receiptNo' => $s['receiptNo'],
                'netTotal' => $s['netTotal'], 'itemDiscountTotal' => $s['itemDiscountTotal'], 'billDiscount' => $s['billDiscount'],
            ], $sales),
            array_map(static fn (array $x) => [
                'createdAt' => $x['createdAt'], 'userId' => $x['userId'], 'returnNo' => $x['returnNo'], 'refundTotal' => $x['refundTotal'],
            ], $returns),
            $names,
        );
        return $range + ['items' => $items];
    }

    /** @param list<array<string, mixed>> $items @return array<string, mixed> */
    private static function listOf(array $items): array
    {
        usort($items, static fn (array $a, array $b) => ($b['balance'] <=> $a['balance']) ?: strcmp($a['name'], $b['name']));
        return ['count' => count($items), 'total' => (int) array_sum(array_column($items, 'balance')), 'items' => $items];
    }

    /**
     * @param array<string, mixed> $input
     * @return array{from: string, to: string}
     */
    private function range(array $input): array
    {
        foreach (['from', 'to'] as $k) {
            if (array_key_exists($k, $input) && $input[$k] !== null && (!is_string($input[$k]) || ShopDate::start($input[$k]) === null)) {
                throw new DomainError('VALIDATION_FAILED', ['DATE_INVALID']);
            }
        }
        $to = $input['to'] ?? ShopDate::of(($this->now)());
        $from = $input['from'] ?? ShopDate::add($to, -(self::DEFAULT_DAYS - 1));
        if ($from > $to) {
            throw new DomainError('VALIDATION_FAILED', ['RANGE_INVALID']);
        }
        if (ShopDate::daysBetween($from, $to) + 1 > self::MAX_DAYS) {
            throw new DomainError('VALIDATION_FAILED', ['RANGE_TOO_LARGE']);
        }
        return ['from' => $from, 'to' => $to];
    }

    /**
     * The instants a range of shop days covers, as ISO text.
     * @param array{from: string, to: string} $range
     * @return array{0: string, 1: string}
     */
    private function window(array $range): array
    {
        return [Iso::fromDate(ShopDate::start($range['from'])), Iso::fromDate(ShopDate::start(ShopDate::next($range['to'])))];
    }
}
