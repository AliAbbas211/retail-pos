<?php
declare(strict_types=1);

namespace App\Core;

/** Shop calendar days and months. Default offset is Pakistan (UTC+5, no daylight saving). */
final class ShopTime
{
    public const PAKISTAN_OFFSET_MINUTES = 300;

    /** @return array{start: \DateTimeImmutable, endExclusive: \DateTimeImmutable} */
    public static function dayBounds(\DateTimeInterface $date, int $utcOffsetMinutes = self::PAKISTAN_OFFSET_MINUTES): array
    {
        [$y, $m, $d] = self::localParts($date, $utcOffsetMinutes);
        return self::window($y, $m, $d, $y, $m, $d + 1, $utcOffsetMinutes);
    }

    /** @return array{start: \DateTimeImmutable, endExclusive: \DateTimeImmutable} */
    public static function monthBounds(\DateTimeInterface $date, int $utcOffsetMinutes = self::PAKISTAN_OFFSET_MINUTES): array
    {
        [$y, $m] = self::localParts($date, $utcOffsetMinutes);
        return self::window($y, $m, 1, $y, $m + 1, 1, $utcOffsetMinutes);
    }

    /** UTC ISO-8601 with milliseconds, e.g. 2026-10-31T19:00:00.000Z (same format JavaScript prints). */
    public static function iso(\DateTimeInterface $d): string
    {
        return \DateTimeImmutable::createFromInterface($d)->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');
    }

    /** @return array{0: int, 1: int, 2: int} year, month, day on the shop's wall clock */
    private static function localParts(\DateTimeInterface $date, int $offsetMinutes): array
    {
        $shifted = $date->getTimestamp() + $offsetMinutes * 60;
        return [(int) gmdate('Y', $shifted), (int) gmdate('n', $shifted), (int) gmdate('j', $shifted)];
    }

    /** @return array{start: \DateTimeImmutable, endExclusive: \DateTimeImmutable} */
    private static function window(int $y1, int $m1, int $d1, int $y2, int $m2, int $d2, int $offsetMinutes): array
    {
        $shift = $offsetMinutes * 60;
        return [
            'start' => (new \DateTimeImmutable('@' . (gmmktime(0, 0, 0, $m1, $d1, $y1) - $shift)))->setTimezone(new \DateTimeZone('UTC')),
            'endExclusive' => (new \DateTimeImmutable('@' . (gmmktime(0, 0, 0, $m2, $d2, $y2) - $shift)))->setTimezone(new \DateTimeZone('UTC')),
        ];
    }
}
