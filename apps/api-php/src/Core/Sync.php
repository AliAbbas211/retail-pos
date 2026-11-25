<?php
declare(strict_types=1);

namespace App\Core;

/**
 * Offline sync rules that do not depend on the database: cursors and the shape of a pushed batch.
 * Port of packages/core/src/sync.ts (checked against the same golden vectors).
 */
final class Sync
{
    public const MAX_BATCH = 100;
    /** Journal rows younger than this are not yet trusted to be complete, the cursor stays before them. */
    public const SETTLE_MS = 10_000;
    public const OP_TYPES = ['SALE', 'SALE_RETURN', 'CUSTOMER_PAYMENT', 'CASH_ENTRY'];
    /** Largest whole number JavaScript can hold exactly; the Node server refuses anything above, so does this one. */
    private const MAX_SAFE = 9007199254740991;

    /** null/'' mean "from the start" (0). Returns null for anything that is not a whole number >= 0. */
    public static function parseCursor(mixed $raw): ?int
    {
        if ($raw === null || $raw === '') {
            return 0;
        }
        if (is_int($raw)) {
            return $raw >= 0 && $raw <= self::MAX_SAFE ? $raw : null;
        }
        if (is_float($raw)) {
            return is_finite($raw) && floor($raw) === $raw && $raw >= 0 && $raw <= self::MAX_SAFE ? (int) $raw : null;
        }
        if (is_string($raw)) {
            if (preg_match('/^\d+$/D', $raw) !== 1) {
                return null;
            }
            // more than 16 digits cannot be a safe integer; compare as text first so PHP never overflows
            $trimmed = ltrim($raw, '0');
            if (strlen($trimmed) > 16 || (strlen($trimmed) === 16 && strcmp($trimmed, (string) self::MAX_SAFE) > 0)) {
                return null;
            }
            return (int) $raw;
        }
        return null;
    }

    public static function formatCursor(int $seq): string
    {
        return (string) $seq;
    }

    /**
     * The cursor to give back after a pull: the newest change, or just before the oldest still-fresh change.
     * Never lower than `$since`.
     * @param list<int> $freshSeqs
     */
    public static function safeCursor(int $since, int $maxSeq, array $freshSeqs): int
    {
        $target = $freshSeqs !== [] ? min($freshSeqs) - 1 : $maxSeq;
        return max($since, $target);
    }

    /** An object (not a list); PHP cannot tell `{}` from `[]` after decoding, so an empty array counts as an empty object. */
    private static function isObject(mixed $x): bool
    {
        return is_array($x) && ($x === [] || !array_is_list($x));
    }

    /** Shape check of one pushed operation (not its business rules). Returns the problem or null. */
    public static function validateOp(mixed $op): ?string
    {
        if (!self::isObject($op)) {
            return 'OP_INVALID';
        }
        if (!is_string($op['type'] ?? null) || !in_array($op['type'], self::OP_TYPES, true)) {
            return 'OP_TYPE_INVALID';
        }
        $id = $op['clientId'] ?? null;
        if (!is_string($id) || trim($id) === '' || mb_strlen($id) > 100) {
            return 'CLIENT_ID_INVALID';
        }
        if (!self::isObject($op['payload'] ?? null)) {
            return 'PAYLOAD_INVALID';
        }
        return null;
    }

    public static function validateBatch(mixed $ops): ?string
    {
        if (!is_array($ops) || !array_is_list($ops)) {
            return $ops === [] ? 'BATCH_EMPTY' : 'BATCH_INVALID';
        }
        if ($ops === []) {
            return 'BATCH_EMPTY';
        }
        return count($ops) > self::MAX_BATCH ? 'BATCH_TOO_LARGE' : null;
    }
}
