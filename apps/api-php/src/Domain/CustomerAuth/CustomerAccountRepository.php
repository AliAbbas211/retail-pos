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
            'INSERT INTO customer_accounts (id, branch_id, customer_id, phone, password_hash, created_at) VALUES (?,?,?,?,?,?)',
            [$a['id'], $a['branchId'], $a['customerId'], $a['phone'], $a['passwordHash'], Iso::toDb($a['createdAt'])],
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
        ];
    }
}
