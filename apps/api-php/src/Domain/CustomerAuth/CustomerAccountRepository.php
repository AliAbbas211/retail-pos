<?php
declare(strict_types=1);

namespace App\Domain\CustomerAuth;

use App\Db\Database;
use App\Support\Iso;

/** Customer self-service login accounts, separate from staff users. Same behaviour as apps/api/src/customer-auth/in-memory.ts. */
final class CustomerAccountRepository
{
    public function __construct(private readonly Database $db)
    {
    }

    /** @param array<string, mixed> $a */
    public function insert(array $a): void
    {
        $this->db->run(
            'INSERT INTO customer_accounts (id, branch_id, customer_id, phone, password_hash, created_at, failed_attempts, locked_until) VALUES (?,?,?,?,?,?,?,?)',
            [$a['id'], $a['branchId'], $a['customerId'], $a['phone'], $a['passwordHash'], Iso::toDb($a['createdAt']), $a['failedAttempts'] ?? 0, Iso::toDb($a['lockedUntil'] ?? null)],
        );
    }

    /** @param array<string, mixed> $a */
    public function save(array $a): void
    {
        $this->db->run(
            'UPDATE customer_accounts SET failed_attempts=?, locked_until=? WHERE id=?',
            [$a['failedAttempts'], Iso::toDb($a['lockedUntil'] ?? null), $a['id']],
        );
    }

    /** Phone is globally unique (not branch-scoped). @return array<string, mixed>|null */
    public function findByPhone(string $phone): ?array
    {
        $row = $this->db->one('SELECT * FROM customer_accounts WHERE phone = ?', [$phone]);
        return $row === null ? null : self::hydrate($row);
    }

    /** @return array<string, mixed>|null */
    public function findById(string $id): ?array
    {
        $row = $this->db->one('SELECT * FROM customer_accounts WHERE id = ?', [$id]);
        return $row === null ? null : self::hydrate($row);
    }

    /** @param array<string, mixed> $r @return array<string, mixed> */
    private static function hydrate(array $r): array
    {
        return [
            'id' => $r['id'],
            'branchId' => $r['branch_id'],
            'customerId' => $r['customer_id'],
            'phone' => $r['phone'],
            'passwordHash' => $r['password_hash'],
            'createdAt' => Iso::fromDb($r['created_at']),
            'failedAttempts' => (int) $r['failed_attempts'],
            'lockedUntil' => $r['locked_until'] === null ? null : Iso::fromDb($r['locked_until']),
        ];
    }
}
