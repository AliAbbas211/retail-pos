<?php
declare(strict_types=1);

namespace App\Domain\Cashbook;

use App\Db\Database;
use App\Support\Iso;

/** Same behaviour as apps/api/src/db/pg-repos.ts (PgCashbookRepository). */
class CashbookRepository
{
    public function __construct(private readonly Database $db)
    {
    }

    /** @param array<string, mixed> $e */
    public function insertEntry(array $e): void
    {
        $this->db->run(
            'INSERT INTO cash_entries (id, branch_id, client_id, kind, amount, method, category, note, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
            [$e['id'], $e['branchId'], $e['clientId'], $e['kind'], $e['amount'], $e['method'], $e['category'] ?? null, $e['note'] ?? null, $e['userId'], Iso::toDb($e['createdAt'])],
        );
    }

    /** @return array<string, mixed>|null */
    public function findEntryByClientId(string $branchId, string $clientId): ?array
    {
        $r = $this->db->one('SELECT * FROM cash_entries WHERE branch_id = ? AND client_id = ?', [$branchId, $clientId]);
        return $r === null ? null : self::entry($r);
    }

    /** From `from` (inclusive) up to `to` (exclusive), in the order they were written. @return list<array<string, mixed>> */
    public function listEntriesBetween(string $branchId, string $fromIso, string $toIso): array
    {
        return array_map([self::class, 'entry'], $this->db->all(
            'SELECT * FROM cash_entries WHERE branch_id = ? AND created_at >= ? AND created_at < ? ORDER BY seq',
            [$branchId, Iso::toDb($fromIso), Iso::toDb($toIso)],
        ));
    }

    /** @param array<string, mixed> $c */
    public function insertClosing(array $c): void
    {
        $this->db->run(
            'INSERT INTO cash_closings (id, branch_id, client_id, business_date, opening_cash, expected_cash, counted_cash, variance, status, note, user_id, closed_at, summary) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [$c['id'], $c['branchId'], $c['clientId'], $c['businessDate'], $c['openingCash'], $c['expectedCash'], $c['countedCash'], $c['variance'], $c['status'], $c['note'] ?? null, $c['userId'], Iso::toDb($c['closedAt']), json_encode($c['summary'], JSON_THROW_ON_ERROR)],
        );
    }

    /** @return array<string, mixed>|null */
    public function findClosingByClientId(string $branchId, string $clientId): ?array
    {
        return $this->closing($this->db->one('SELECT * FROM cash_closings WHERE branch_id = ? AND client_id = ?', [$branchId, $clientId]));
    }

    /** @return array<string, mixed>|null */
    public function findClosingByDate(string $branchId, string $businessDate): ?array
    {
        return $this->closing($this->db->one('SELECT * FROM cash_closings WHERE branch_id = ? AND business_date = ?', [$branchId, $businessDate]));
    }

    /** The latest closing of a day on or after `date`. @return array<string, mixed>|null */
    public function findClosingFromDate(string $branchId, string $date): ?array
    {
        return $this->closing($this->db->one('SELECT * FROM cash_closings WHERE branch_id = ? AND business_date >= ? ORDER BY business_date DESC LIMIT 1', [$branchId, $date]));
    }

    /** The latest closing of a day strictly before `date`. @return array<string, mixed>|null */
    public function findLastClosingBefore(string $branchId, string $date): ?array
    {
        return $this->closing($this->db->one('SELECT * FROM cash_closings WHERE branch_id = ? AND business_date < ? ORDER BY business_date DESC LIMIT 1', [$branchId, $date]));
    }

    /** Newest day first. @return list<array<string, mixed>> */
    public function listClosings(string $branchId): array
    {
        return array_map(fn (array $r) => $this->closing($r) ?? [], $this->db->all('SELECT * FROM cash_closings WHERE branch_id = ? ORDER BY business_date DESC', [$branchId]));
    }

    /** @param array<string, mixed> $r @return array<string, mixed> */
    private static function entry(array $r): array
    {
        $e = [
            'id' => $r['id'],
            'branchId' => $r['branch_id'],
            'clientId' => $r['client_id'],
            'kind' => $r['kind'],
            'amount' => (int) $r['amount'],
            'method' => $r['method'],
        ];
        if ($r['category'] !== null) {
            $e['category'] = $r['category'];
        }
        if ($r['note'] !== null) {
            $e['note'] = $r['note'];
        }
        $e['userId'] = $r['user_id'];
        $e['createdAt'] = Iso::fromDb($r['created_at']);
        return $e;
    }

    /** @param array<string, mixed>|null $r @return array<string, mixed>|null */
    private function closing(?array $r): ?array
    {
        if ($r === null) {
            return null;
        }
        $c = [
            'id' => $r['id'],
            'branchId' => $r['branch_id'],
            'clientId' => $r['client_id'],
            'businessDate' => $r['business_date'],
            'openingCash' => (int) $r['opening_cash'],
            'expectedCash' => (int) $r['expected_cash'],
            'countedCash' => (int) $r['counted_cash'],
            'variance' => (int) $r['variance'],
            'status' => $r['status'],
        ];
        if ($r['note'] !== null) {
            $c['note'] = $r['note'];
        }
        $c['userId'] = $r['user_id'];
        $c['closedAt'] = Iso::fromDb($r['closed_at']);
        $c['summary'] = json_decode((string) $r['summary'], true, 512, JSON_THROW_ON_ERROR);
        return $c;
    }
}
