<?php
declare(strict_types=1);

namespace App\Domain\Sync;

use App\Db\Database;
use App\Support\Iso;

/**
 * The change journal that pull works from. The product and customer repositories write into it.
 * Rows are stamped with the program's clock (UTC); tests can replace it with useClock().
 */
final class JournalRepository
{
    /** @var (\Closure(): \DateTimeImmutable)|null */
    private static ?\Closure $clock = null;

    public function __construct(private readonly Database $db)
    {
    }

    /** @param (\Closure(): \DateTimeImmutable)|null $clock null = the real clock */
    public static function useClock(?\Closure $clock): void
    {
        self::$clock = $clock;
    }

    private static function now(): \DateTimeImmutable
    {
        return self::$clock !== null ? (self::$clock)() : new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
    }

    /** @param 'PRODUCT'|'CUSTOMER' $entity */
    public function record(string $branchId, string $entity, string $entityId): void
    {
        $this->db->run('INSERT INTO change_journal (branch_id, entity, entity_id, at) VALUES (?,?,?,?)', [$branchId, $entity, $entityId, Iso::toDb(self::now())]);
    }

    /** Newest seq of the branch, 0 when there is none. */
    public function maxSeq(string $branchId): int
    {
        return (int) ($this->db->value('SELECT COALESCE(MAX(seq), 0) FROM change_journal WHERE branch_id = ?', [$branchId]) ?? 0);
    }

    /** Seqs after `$since` written less than `$settleMs` ago (slower transactions may still join them). @return list<int> */
    public function freshSeqs(string $branchId, int $since, int $settleMs): array
    {
        $limit = self::now()->modify("-{$settleMs} milliseconds");
        return array_map(
            static fn (array $r) => (int) $r['seq'],
            $this->db->all('SELECT seq FROM change_journal WHERE branch_id = ? AND seq > ? AND at > ? ORDER BY seq', [$branchId, $since, Iso::toDb($limit)]),
        );
    }

    /** Distinct things changed after `$since`, oldest change first. @return list<array{entity: string, entityId: string}> */
    public function changedSince(string $branchId, int $since): array
    {
        return array_map(
            static fn (array $r) => ['entity' => $r['entity'], 'entityId' => $r['entity_id']],
            $this->db->all('SELECT entity, entity_id FROM change_journal WHERE branch_id = ? AND seq > ? GROUP BY entity, entity_id ORDER BY MIN(seq)', [$branchId, $since]),
        );
    }
}
