<?php
declare(strict_types=1);

namespace App\Core;

/**
 * Reports: pure rules. Must stay identical to packages/core/src/reports.ts (tests/golden/core.json proves it).
 * See that file for the reasoning behind each rule.
 */
final class Reports
{
    private const OFFSET_SECONDS = 300 * 60;
    private const MAX_DAYS = 366;
    private const DAY_SECONDS = 86400;

    private static function parseDay(string $date): int
    {
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $date, $m) !== 1 || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
            throw new \InvalidArgumentException("not a real date (YYYY-MM-DD): $date");
        }
        return gmmktime(0, 0, 0, (int) $m[2], (int) $m[3], (int) $m[1]);
    }

    private static function shopDate(string $iso): string
    {
        return gmdate('Y-m-d', (new \DateTimeImmutable($iso))->getTimestamp() + self::OFFSET_SECONDS);
    }

    /**
     * @param list<array<string, mixed>> $sales   {soldAt, netTotal, costTotal, discounts}
     * @param list<array<string, mixed>> $returns {createdAt, refundTotal, restockedCost}
     * @return array<string, mixed>
     */
    public static function salesByDay(string $from, string $to, array $sales, array $returns): array
    {
        $start = self::parseDay($from);
        $end = self::parseDay($to);
        if ($end < $start) {
            throw new \InvalidArgumentException('from is after to');
        }
        $count = intdiv($end - $start, self::DAY_SECONDS) + 1;
        if ($count > self::MAX_DAYS) {
            throw new \InvalidArgumentException('range is too long');
        }

        $days = [];
        for ($i = 0; $i < $count; $i++) {
            $date = gmdate('Y-m-d', $start + $i * self::DAY_SECONDS);
            $days[$date] = ['date' => $date, 'bills' => 0, 'returns' => 0, 'grossSales' => 0, 'discounts' => 0, 'refunds' => 0, 'netSales' => 0, 'cost' => 0, 'profit' => 0];
        }
        foreach ($sales as $s) {
            $d = self::shopDate($s['soldAt']);
            if (!isset($days[$d])) {
                continue;
            }
            $days[$d]['bills']++;
            $days[$d]['grossSales'] += $s['netTotal'];
            $days[$d]['discounts'] += $s['discounts'];
            $days[$d]['cost'] += $s['costTotal'];
        }
        foreach ($returns as $r) {
            $d = self::shopDate($r['createdAt']);
            if (!isset($days[$d])) {
                continue;
            }
            $days[$d]['returns']++;
            $days[$d]['refunds'] += $r['refundTotal'];
            $days[$d]['cost'] -= $r['restockedCost'];
        }
        $totals = ['bills' => 0, 'returns' => 0, 'grossSales' => 0, 'discounts' => 0, 'refunds' => 0, 'netSales' => 0, 'cost' => 0, 'profit' => 0];
        foreach ($days as &$day) {
            $day['netSales'] = $day['grossSales'] - $day['refunds'];
            $day['profit'] = $day['netSales'] - $day['cost'];
            foreach ($totals as $k => $_) {
                $totals[$k] += $day[$k];
            }
        }
        unset($day);
        $totals['averageBill'] = $totals['bills'] > 0 ? Money::jsRound($totals['grossSales'] / $totals['bills']) : 0;
        return ['days' => array_values($days), 'totals' => $totals];
    }

    private static function milli(int|float $q): int
    {
        return Money::jsRound($q * 1000);
    }

    /**
     * @param list<array<string, mixed>> $lines    {productId, name, quantity, net, cost}
     * @param list<array<string, mixed>> $returned {productId, quantity}
     * @return list<array<string, mixed>>
     */
    public static function topProducts(array $lines, array $returned, string $by, int|float $limit): array
    {
        if (!Money::isWhole($limit) || $limit < 1) {
            throw new \InvalidArgumentException('limit must be a whole number, 1 or more');
        }
        if (!in_array($by, ['quantity', 'revenue', 'profit'], true)) {
            throw new \InvalidArgumentException('unknown ranking');
        }
        $sold = [];
        foreach ($lines as $l) {
            $p = $sold[$l['productId']] ?? ['name' => $l['name'], 'qty' => 0, 'net' => 0, 'cost' => 0, 'back' => 0];
            $p['qty'] += self::milli($l['quantity']);
            $p['net'] += $l['net'];
            $p['cost'] += $l['cost'];
            $sold[$l['productId']] = $p;
        }
        foreach ($returned as $r) {
            if (!isset($sold[$r['productId']])) {
                throw new \InvalidArgumentException('returned goods that were never sold');
            }
            $sold[$r['productId']]['back'] += self::milli($r['quantity']);
            if ($sold[$r['productId']]['back'] > $sold[$r['productId']]['qty']) {
                throw new \InvalidArgumentException('more returned than sold');
            }
        }

        $rows = [];
        foreach ($sold as $productId => $p) {
            $netMilli = $p['qty'] - $p['back'];
            $revenue = $p['qty'] === 0 ? 0 : Money::jsRound(($p['net'] * $netMilli) / $p['qty']);
            $cost = $p['qty'] === 0 ? 0 : Money::jsRound(($p['cost'] * $netMilli) / $p['qty']);
            $rows[] = [
                'productId' => (string) $productId,
                'name' => $p['name'],
                'soldQuantity' => $p['qty'] / 1000,
                'returnedQuantity' => $p['back'] / 1000,
                'netQuantity' => $netMilli / 1000,
                'revenue' => $revenue,
                'cost' => $cost,
                'profit' => $revenue - $cost,
            ];
        }
        $key = ['quantity' => 'netQuantity', 'revenue' => 'revenue', 'profit' => 'profit'][$by];
        usort($rows, static fn (array $a, array $b) => ($b[$key] <=> $a[$key]) ?: self::compareText($a['name'], $b['name']) ?: self::compareText($a['productId'], $b['productId']));
        return array_slice($rows, 0, (int) $limit);
    }

    /** Plain character order (not locale order), like the TypeScript core. */
    private static function compareText(string $a, string $b): int
    {
        return strcmp($a, $b) <=> 0;
    }

    /**
     * @param list<array<string, mixed>> $items {onHand, costPrice, salePrice}
     * @return array<string, mixed>
     */
    public static function stockValue(array $items): array
    {
        $inStock = 0;
        $unitsMilli = 0;
        $cost = 0;
        $retail = 0;
        foreach ($items as $i) {
            if (!($i['onHand'] > 0)) {
                continue;
            }
            $inStock++;
            $unitsMilli += self::milli($i['onHand']);
            $cost += Money::jsRound($i['onHand'] * $i['costPrice']);
            $retail += Money::jsRound($i['onHand'] * $i['salePrice']);
        }
        return [
            'products' => count($items),
            'inStock' => $inStock,
            'outOfStock' => count($items) - $inStock,
            'units' => $unitsMilli / 1000,
            'costValue' => $cost,
            'retailValue' => $retail,
            'potentialProfit' => $retail - $cost,
        ];
    }

    /**
     * Who did what, newest first: every sale and every return merged into one feed. Must stay
     * identical to packages/core/src/activity.ts's buildActivityLog().
     * @param list<array<string, mixed>> $sales   {soldAt, cashierId, receiptNo, netTotal, itemDiscountTotal, billDiscount}
     * @param list<array<string, mixed>> $returns {createdAt, userId, returnNo, refundTotal}
     * @param array<string, string> $staffNames userId => name
     * @return list<array<string, mixed>>
     */
    public static function buildActivityLog(array $sales, array $returns, array $staffNames): array
    {
        $nameOf = static fn (string $id): string => $staffNames[$id] ?? $id;
        $items = [];
        foreach ($sales as $s) {
            $items[] = [
                'at' => $s['soldAt'],
                'type' => 'SALE',
                'staffId' => $s['cashierId'],
                'staffName' => $nameOf($s['cashierId']),
                'refNo' => $s['receiptNo'],
                'amount' => $s['netTotal'],
                'discount' => $s['itemDiscountTotal'] + $s['billDiscount'],
            ];
        }
        foreach ($returns as $x) {
            $items[] = [
                'at' => $x['createdAt'],
                'type' => 'RETURN',
                'staffId' => $x['userId'],
                'staffName' => $nameOf($x['userId']),
                'refNo' => $x['returnNo'],
                'amount' => $x['refundTotal'],
            ];
        }
        usort($items, static fn (array $a, array $b) => strcmp($b['at'], $a['at']));
        return $items;
    }
}
