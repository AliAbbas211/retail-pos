<?php
declare(strict_types=1);

namespace App\Core;

/** A discount is ['type' => 'percent', 'value' => 0..100] or ['type' => 'fixed', 'value' => paisa]. */
final class Discount
{
    /** @param array<string, mixed> $d */
    private static function validate(array $d): void
    {
        $type = $d['type'] ?? null;
        $value = $d['value'] ?? null;
        if ($type === 'percent') {
            if (!Money::isFiniteNumber($value) || $value < 0 || $value > 100) {
                throw new \InvalidArgumentException('percent discount must be between 0 and 100');
            }
            return;
        }
        if ($type !== 'fixed') {
            throw new \InvalidArgumentException('discount type must be percent or fixed');
        }
        if (Money::assertPaisa($value, 'fixed discount') < 0) {
            throw new \InvalidArgumentException('fixed discount must not be negative');
        }
    }

    /**
     * The discount is capped so the net is never negative.
     * @param array<string, mixed>|null $discount
     * @return array{discountAmount: int, net: int}
     */
    public static function apply(mixed $amount, ?array $discount): array
    {
        $amount = Money::assertPaisa($amount, 'amount');
        if ($amount < 0) {
            throw new \InvalidArgumentException('amount must not be negative');
        }
        if ($discount === null) {
            return ['discountAmount' => 0, 'net' => $amount];
        }
        self::validate($discount);
        $raw = $discount['type'] === 'percent' ? Money::percentOf($amount, $discount['value']) : (int) $discount['value'];
        $applied = min($raw, $amount);
        return ['discountAmount' => $applied, 'net' => $amount - $applied];
    }

    /**
     * Would this discount exceed what a cashier may give? A fixed amount is compared by its effective
     * percentage of the base (integer cross-multiplication, so no float rounding at the boundary).
     * @param array<string, mixed>|null $discount
     */
    public static function exceedsCashierLimit(?array $discount, mixed $baseAmount, int|float $maxPercent): bool
    {
        if ($discount === null || $baseAmount === 0) {
            return false;
        }
        self::validate($discount);
        if ($discount['type'] === 'percent') {
            return $discount['value'] > $maxPercent;
        }
        $effective = min((int) $discount['value'], (int) $baseAmount);
        return $effective * 100 > $maxPercent * $baseAmount;
    }
}
