<?php
declare(strict_types=1);

namespace App\Support;

/** Shop calendar days (YYYY-MM-DD). Shop time is Pakistan, UTC+5 without daylight saving. Same as apps/api/src/shop-date.ts. */
final class ShopDate
{
    private const OFFSET_SECONDS = 5 * 3600;
    private const DAY_SECONDS = 86400;

    /** The shop day an instant falls on. */
    public static function of(\DateTimeInterface $d): string
    {
        return gmdate('Y-m-d', $d->getTimestamp() + self::OFFSET_SECONDS);
    }

    /** First instant of a shop day, or null when the text is not a real calendar date. */
    public static function start(string $date): ?\DateTimeImmutable
    {
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $date, $m) !== 1 || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
            return null;
        }
        return (new \DateTimeImmutable('@' . (gmmktime(0, 0, 0, (int) $m[2], (int) $m[3], (int) $m[1]) - self::OFFSET_SECONDS)))->setTimezone(new \DateTimeZone('UTC'));
    }

    /** The shop day `$days` after (before, when negative) the given valid one. */
    public static function add(string $date, int $days): string
    {
        return self::of(self::start($date)->modify(($days >= 0 ? '+' : '') . $days . ' day'));
    }

    public static function next(string $date): string
    {
        return self::add($date, 1);
    }

    /** Whole days from `$from` to `$to` (both valid shop days). */
    public static function daysBetween(string $from, string $to): int
    {
        return intdiv(self::start($to)->getTimestamp() - self::start($from)->getTimestamp(), self::DAY_SECONDS);
    }
}
