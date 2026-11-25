<?php
declare(strict_types=1);

namespace App\Core;

/**
 * Purchase (maal ki kharid) from a supplier: pure rules. Must stay identical to packages/core/src/purchase.ts
 * (tests/golden/core.json proves it). See that file for the reasoning behind each rule.
 */
final class Purchase
{
    /**
     * @param list<array{quantity: int|float, unitCost: int|float}> $lines
     * @return array<string, mixed>
     */
    public static function calculate(array $lines, mixed $discount = 0, mixed $paid = 0): array
    {
        if ($lines === []) {
            throw new \InvalidArgumentException('a purchase needs at least one line');
        }
        foreach ($lines as $l) {
            $q = $l['quantity'] ?? null;
            if (!Money::isFiniteNumber($q) || $q <= 0) {
                throw new \InvalidArgumentException('quantity must be above zero');
            }
            if (Money::assertPaisa($l['unitCost'] ?? null, 'unitCost') < 0) {
                throw new \InvalidArgumentException('unitCost must not be negative');
            }
        }
        $discount = Money::assertPaisa($discount, 'discount');
        $paid = Money::assertPaisa($paid, 'paid');

        $grosses = array_map(static fn (array $l) => Money::jsRound($l['unitCost'] * $l['quantity']), $lines);
        $subtotal = array_sum($grosses);
        if ($discount < 0 || $discount > $subtotal) {
            throw new \InvalidArgumentException('discount out of range');
        }
        $total = $subtotal - $discount;
        if ($paid < 0 || $paid > $total) {
            throw new \InvalidArgumentException('paid out of range');
        }

        $cumulative = 0;
        $sharedSoFar = 0;
        $out = [];
        foreach ($lines as $i => $l) {
            $gross = $grosses[$i];
            $cumulative += $gross;
            $sharedNow = $subtotal === 0 ? 0 : Money::jsRound(($discount * $cumulative) / $subtotal);
            $share = $sharedNow - $sharedSoFar;
            $sharedSoFar = $sharedNow;
            $net = $gross - $share;
            $out[] = [
                'quantity' => $l['quantity'],
                'unitCost' => (int) $l['unitCost'],
                'gross' => $gross,
                'discountShare' => $share,
                'net' => $net,
                'effectiveUnitCost' => Money::jsRound($net / $l['quantity']),
            ];
        }
        return ['lines' => $out, 'subtotal' => $subtotal, 'discount' => $discount, 'total' => $total, 'paid' => $paid, 'credit' => $total - $paid];
    }
}
