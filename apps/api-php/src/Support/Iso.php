<?php
declare(strict_types=1);

namespace App\Support;

/** Times are UTC. The database keeps `2026-10-31 19:00:00.123`; the API speaks `2026-10-31T19:00:00.123Z`. */
final class Iso
{
    public static function fromDb(string $db): string
    {
        $d = \DateTimeImmutable::createFromFormat('Y-m-d H:i:s.u', strlen($db) === 19 ? "$db.000" : str_pad($db, 26, '0'), new \DateTimeZone('UTC'));
        return self::fromDate($d ?: new \DateTimeImmutable($db, new \DateTimeZone('UTC')));
    }

    public static function fromDate(\DateTimeInterface $d): string
    {
        return \DateTimeImmutable::createFromInterface($d)->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');
    }

    /** ISO text (any offset) or a date to the database format; null stays null. */
    public static function toDb(string|\DateTimeInterface|null $t): ?string
    {
        if ($t === null) {
            return null;
        }
        $d = $t instanceof \DateTimeInterface ? \DateTimeImmutable::createFromInterface($t) : new \DateTimeImmutable($t);
        return $d->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s.v');
    }
}
