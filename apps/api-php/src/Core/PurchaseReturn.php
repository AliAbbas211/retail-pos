<?php
declare(strict_types=1);

namespace App\Core;

/**
 * Sending goods back to the supplier (maal wapsi): pure rules. Must stay identical to
 * packages/core/src/purchase-return.ts (tests/golden/core.json proves it).
 *
 * Shapes (plain arrays, same names as the TypeScript objects):
 *   purchase lines[] {quantity, net}
 *   history  lines[] {quantity, credit}
 *   request  list of {lineNo, quantity}
 */
final class PurchaseReturn
{
    private static function milli(int|float $q): int
    {
        return Money::jsRound($q * 1000);
    }

    /** @param array<string, mixed> $purchase @return array<string, mixed> */
    public static function emptyHistory(array $purchase): array
    {
        return ['lines' => array_map(static fn () => ['quantity' => 0, 'credit' => 0], $purchase['lines'])];
    }

    /**
     * Quantity still returnable on each line.
     * @param array<string, mixed> $purchase
     * @param array<string, mixed> $history
     * @return list<int|float>
     */
    public static function remaining(array $purchase, array $history): array
    {
        $out = [];
        foreach ($purchase['lines'] as $i => $l) {
            $out[] = (self::milli($l['quantity']) - self::milli($history['lines'][$i]['quantity'] ?? 0)) / 1000;
        }
        return $out;
    }

    /**
     * @param array<string, mixed> $purchase
     * @param array<string, mixed> $history
     * @param list<array{lineNo: mixed, quantity: mixed}> $request
     * @return array<string, mixed>
     */
    public static function calculate(array $purchase, array $history, array $request): array
    {
        if ($request === []) {
            throw new \InvalidArgumentException('a return needs at least one item');
        }

        $count = count($purchase['lines']);
        $seen = [];
        foreach ($request as $item) {
            $lineNo = $item['lineNo'] ?? null;
            if (!Money::isWhole($lineNo) || $lineNo < 1 || $lineNo > $count) {
                throw new \InvalidArgumentException('unknown purchase line');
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
            $left = self::milli($purchase['lines'][$lineNo - 1]['quantity']) - self::milli($history['lines'][$lineNo - 1]['quantity'] ?? 0);
            if (self::milli($q) > $left) {
                throw new \InvalidArgumentException("line $lineNo: not that much left to return");
            }
        }

        $nextLines = $history['lines'];
        $lines = [];

        usort($request, static fn (array $a, array $b) => $a['lineNo'] <=> $b['lineNo']);
        foreach ($request as $item) {
            $i = (int) $item['lineNo'] - 1;
            $line = $purchase['lines'][$i];
            $before = $history['lines'][$i] ?? ['quantity' => 0, 'credit' => 0];
            $returnedMilli = self::milli($before['quantity']) + self::milli($item['quantity']);
            $creditNow = Money::jsRound(($line['net'] * $returnedMilli) / self::milli($line['quantity'])) - $before['credit'];
            $nextLines[$i] = ['quantity' => $returnedMilli / 1000, 'credit' => $before['credit'] + $creditNow];
            $lines[] = ['lineNo' => (int) $item['lineNo'], 'quantity' => $item['quantity'], 'credit' => $creditNow];
        }

        $fully = true;
        foreach ($purchase['lines'] as $i => $l) {
            if (self::milli($nextLines[$i]['quantity']) < self::milli($l['quantity'])) {
                $fully = false;
                break;
            }
        }

        return [
            'lines' => $lines,
            'creditTotal' => array_sum(array_column($lines, 'credit')),
            'fullyReturned' => $fully,
            'nextHistory' => ['lines' => array_values($nextLines)],
        ];
    }
}
