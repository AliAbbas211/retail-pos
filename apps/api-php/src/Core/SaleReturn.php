<?php
declare(strict_types=1);

namespace App\Core;

/**
 * Returns (wapsi): pure rules. Must stay identical to packages/core/src/return.ts
 * (tests/golden/core.json proves it). See that file for the reasoning behind each rule.
 *
 * Shapes (plain arrays, same names as the TypeScript objects):
 *   sale     lines[] {quantity, net, cost}, netTotal, loyaltyRedeemed, loyaltyRedeemedAmount, creditAmount, loyaltyEarned
 *   history  lines[] {quantity, base, cost}, base, refunded, creditReversed, pointsRestored, earnedPointsReversed
 *   request  list of {lineNo, quantity}
 */
final class SaleReturn
{
    private static function milli(int|float $q): int
    {
        return Money::jsRound($q * 1000);
    }

    /** @param array<string, mixed> $sale @return array<string, mixed> */
    public static function emptyHistory(array $sale): array
    {
        return [
            'lines' => array_map(static fn () => ['quantity' => 0, 'base' => 0, 'cost' => 0], $sale['lines']),
            'base' => 0,
            'refunded' => 0,
            'creditReversed' => 0,
            'pointsRestored' => 0,
            'earnedPointsReversed' => 0,
        ];
    }

    /**
     * Quantity still returnable on each line.
     * @param array<string, mixed> $sale
     * @param array<string, mixed> $history
     * @return list<int|float>
     */
    public static function remaining(array $sale, array $history): array
    {
        $out = [];
        foreach ($sale['lines'] as $i => $l) {
            $out[] = (self::milli($l['quantity']) - self::milli($history['lines'][$i]['quantity'] ?? 0)) / 1000;
        }
        return $out;
    }

    /**
     * What each line carried of the bill's payable value (before points), adding up to exactly the bill.
     * @param array<string, mixed> $sale
     * @return list<int>
     */
    private static function lineBases(array $sale): array
    {
        $base = $sale['netTotal'] + $sale['loyaltyRedeemedAmount'];
        $afterItem = array_sum(array_column($sale['lines'], 'net'));
        if ($afterItem <= 0) {
            return array_map(static fn () => 0, $sale['lines']);
        }
        $cum = 0;
        $prev = 0;
        $out = [];
        foreach ($sale['lines'] as $l) {
            $cum += $l['net'];
            $upTo = Money::jsRound(($base * $cum) / $afterItem);
            $out[] = $upTo - $prev;
            $prev = $upTo;
        }
        return $out;
    }

    /**
     * @param array<string, mixed> $sale
     * @param array<string, mixed> $history
     * @param list<array<string, mixed>> $request
     * @return array<string, mixed>
     */
    public static function calculate(array $sale, array $history, array $request): array
    {
        if ($request === []) {
            throw new \InvalidArgumentException('a return needs at least one item');
        }

        $count = count($sale['lines']);
        $seen = [];
        foreach ($request as $item) {
            $lineNo = $item['lineNo'] ?? null;
            if (!Money::isWhole($lineNo) || $lineNo < 1 || $lineNo > $count) {
                throw new \InvalidArgumentException('unknown bill line');
            }
            $lineNo = (int) $lineNo;
            if (isset($seen[$lineNo])) {
                throw new \InvalidArgumentException("line $lineNo appears twice");
            }
            $seen[$lineNo] = true;
            $q = $item['quantity'] ?? null;
            if (!Money::isFiniteNumber($q) || $q <= 0) {
                throw new \InvalidArgumentException('quantity must be greater than 0');
            }
            $left = self::milli($sale['lines'][$lineNo - 1]['quantity']) - self::milli($history['lines'][$lineNo - 1]['quantity'] ?? 0);
            if (self::milli($q) > $left) {
                throw new \InvalidArgumentException("line $lineNo: not that much left to return");
            }
        }

        $bases = self::lineBases($sale);
        $nextLines = $history['lines'];
        $lines = [];

        usort($request, static fn (array $a, array $b) => $a['lineNo'] <=> $b['lineNo']);
        foreach ($request as $item) {
            $i = (int) $item['lineNo'] - 1;
            $line = $sale['lines'][$i];
            $before = $history['lines'][$i] ?? ['quantity' => 0, 'base' => 0, 'cost' => 0];
            $returnedMilli = self::milli($before['quantity']) + self::milli($item['quantity']);
            $soldMilli = self::milli($line['quantity']);
            $baseNow = Money::jsRound(($bases[$i] * $returnedMilli) / $soldMilli) - $before['base'];
            $costNow = Money::jsRound(($line['cost'] * $returnedMilli) / $soldMilli) - $before['cost'];
            $nextLines[$i] = ['quantity' => $returnedMilli / 1000, 'base' => $before['base'] + $baseNow, 'cost' => $before['cost'] + $costNow];
            $lines[] = ['lineNo' => (int) $item['lineNo'], 'quantity' => $item['quantity'], 'base' => $baseNow, 'cost' => $costNow];
        }

        $baseTotal = array_sum(array_column($lines, 'base'));
        $costReturned = array_sum(array_column($lines, 'cost'));
        $cumBase = $history['base'] + $baseTotal;
        $saleBase = $sale['netTotal'] + $sale['loyaltyRedeemedAmount'];

        $pointsRestored = 0;
        $pointValue = 0;
        if ($sale['loyaltyRedeemed'] > 0 && $saleBase > 0) {
            $pointValue = $sale['loyaltyRedeemedAmount'] / $sale['loyaltyRedeemed'];
            $target = (int) floor(($sale['loyaltyRedeemed'] * $cumBase) / $saleBase);
            $byShare = max(0, $target - $history['pointsRestored']);
            $byValue = $pointValue > 0 ? (int) floor($baseTotal / $pointValue) : $byShare;
            $pointsRestored = min($byShare, $byValue, $sale['loyaltyRedeemed'] - $history['pointsRestored']);
        }

        $refundTotal = $baseTotal - Money::jsRound($pointsRestored * $pointValue);

        $creditLeft = max(0, $sale['creditAmount'] - $history['creditReversed']);
        $creditReversed = min($refundTotal, $creditLeft);
        $cashRefund = $refundTotal - $creditReversed;

        $cumRefunded = $history['refunded'] + $refundTotal;
        $reverseTarget = Loyalty::pointsToReverseOnReturn($sale['loyaltyEarned'], $sale['netTotal'], $cumRefunded);
        $earnedPointsReversed = max(0, $reverseTarget - $history['earnedPointsReversed']);

        $nextHistory = [
            'lines' => $nextLines,
            'base' => $cumBase,
            'refunded' => $cumRefunded,
            'creditReversed' => $history['creditReversed'] + $creditReversed,
            'pointsRestored' => $history['pointsRestored'] + $pointsRestored,
            'earnedPointsReversed' => $history['earnedPointsReversed'] + $earnedPointsReversed,
        ];

        $fully = true;
        foreach ($sale['lines'] as $i => $l) {
            if (self::milli($nextLines[$i]['quantity']) < self::milli($l['quantity'])) {
                $fully = false;
            }
        }

        return [
            'lines' => $lines,
            'baseTotal' => $baseTotal,
            'pointsRestored' => $pointsRestored,
            'refundTotal' => $refundTotal,
            'creditReversed' => $creditReversed,
            'cashRefund' => $cashRefund,
            'earnedPointsReversed' => $earnedPointsReversed,
            'costReturned' => $costReturned,
            'fullyReturned' => $fully,
            'nextHistory' => $nextHistory,
        ];
    }
}
