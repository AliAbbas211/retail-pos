<?php
declare(strict_types=1);

namespace App\Core;

/**
 * All money is a whole number of paisa (1 Rs = 100 paisa). Never floats for rupees.
 * Rules refuse bad input by throwing InvalidArgumentException.
 */
final class Money
{
    /** True when $v is a whole number (also 10.0 from JSON), within the range that is exact in a double. */
    public static function isWhole(mixed $v): bool
    {
        if (is_int($v)) {
            return true;
        }
        return is_float($v) && is_finite($v) && floor($v) === $v && abs($v) <= 9_007_199_254_740_991.0;
    }

    /** Returns $v as int, or throws. */
    public static function assertPaisa(mixed $v, string $label = 'amount'): int
    {
        if (!self::isWhole($v)) {
            throw new \InvalidArgumentException("$label must be a whole number of paisa");
        }
        return (int) $v;
    }

    public static function isFiniteNumber(mixed $v): bool
    {
        return (is_int($v) || is_float($v)) && is_finite((float) $v);
    }

    /**
     * Rounds half up, exactly like JavaScript's Math.round (so PHP and the TypeScript reference agree).
     * PHP's own round() differs on values such as 28.499999999999996.
     */
    public static function jsRound(int|float $x): int
    {
        if (is_int($x)) {
            return $x;
        }
        $floor = floor($x);
        return (int) (($x - $floor >= 0.5) ? $floor + 1 : $floor);
    }

    /** `percent` of `amount`, rounded half up to a whole paisa. Percent is taken to 2 decimals. */
    public static function percentOf(mixed $amount, mixed $percent): int
    {
        $amount = self::assertPaisa($amount, 'amount');
        if ($amount < 0) {
            throw new \InvalidArgumentException('amount must not be negative');
        }
        if (!self::isFiniteNumber($percent) || $percent < 0) {
            throw new \InvalidArgumentException('percent must be a non-negative number');
        }
        $hundredths = self::jsRound($percent * 100);
        return intdiv($amount * $hundredths + 5_000, 10_000);
    }
}
