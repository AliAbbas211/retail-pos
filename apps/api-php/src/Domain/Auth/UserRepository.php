<?php
declare(strict_types=1);

namespace App\Domain\Auth;

use App\Db\Database;
use App\Support\Iso;

final class UserRepository
{
    public function __construct(private readonly Database $db)
    {
    }

    /** @param array<string, mixed> $u */
    public function insert(array $u): void
    {
        $this->db->run(
            'INSERT INTO users (id, branch_id, name, identifier, password_hash, role, max_discount_percent, is_active, failed_attempts, locked_until, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [$u['id'], $u['branchId'], $u['name'], $u['identifier'], $u['passwordHash'], $u['role'], $u['maxDiscountPercent'] ?? null, $u['isActive'] ? 1 : 0, $u['failedAttempts'], Iso::toDb($u['lockedUntil'] ?? null), Iso::toDb($u['createdAt'])],
        );
    }

    /** @param array<string, mixed> $u */
    public function save(array $u): void
    {
        $this->db->run(
            'UPDATE users SET name=?, role=?, max_discount_percent=?, is_active=?, failed_attempts=?, locked_until=?, password_hash=? WHERE id=?',
            [$u['name'], $u['role'], $u['maxDiscountPercent'] ?? null, $u['isActive'] ? 1 : 0, $u['failedAttempts'], Iso::toDb($u['lockedUntil'] ?? null), $u['passwordHash'], $u['id']],
        );
    }

    /** @return array<string, mixed>|null */
    public function findById(string $id): ?array
    {
        $row = $this->db->one('SELECT * FROM users WHERE id = ?', [$id]);
        return $row === null ? null : self::hydrate($row);
    }

    /** @return array<string, mixed>|null */
    public function findByIdentifier(string $identifier): ?array
    {
        $row = $this->db->one('SELECT * FROM users WHERE identifier = ?', [$identifier]);
        return $row === null ? null : self::hydrate($row);
    }

    /** @return list<array<string, mixed>> */
    public function listByBranch(string $branchId): array
    {
        return array_map([self::class, 'hydrate'], $this->db->all('SELECT * FROM users WHERE branch_id = ? ORDER BY seq', [$branchId]));
    }

    /** @param array<string, mixed> $r @return array<string, mixed> */
    private static function hydrate(array $r): array
    {
        return [
            'id' => $r['id'],
            'branchId' => $r['branch_id'],
            'name' => $r['name'],
            'identifier' => $r['identifier'],
            'passwordHash' => $r['password_hash'],
            'role' => $r['role'],
            'maxDiscountPercent' => $r['max_discount_percent'] === null ? null : (float) $r['max_discount_percent'],
            'isActive' => (int) $r['is_active'] === 1,
            'failedAttempts' => (int) $r['failed_attempts'],
            'lockedUntil' => $r['locked_until'] === null ? null : Iso::fromDb($r['locked_until']),
            'createdAt' => Iso::fromDb($r['created_at']),
        ];
    }
}
