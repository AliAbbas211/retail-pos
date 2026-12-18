<?php
declare(strict_types=1);

namespace App\Domain\Push;

use App\Db\Database;
use App\Support\Iso;

/** Customer devices registered for order-status push notifications. Same table/behaviour as
 * apps/api/src/push/in-memory.ts and apps/api/src/db/pg-repos.ts' PgPushTokenRepository. */
final class PushTokenRepository
{
    public function __construct(private readonly Database $db)
    {
    }

    /** Same token re-registering (reinstall, re-login on the same device) just updates which
     * customer it belongs to now, rather than piling up duplicate rows. @param array<string, mixed> $t */
    public function upsert(array $t): void
    {
        $this->db->run(
            'INSERT INTO push_tokens (id, branch_id, customer_id, token, platform, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE customer_id = VALUES(customer_id), platform = VALUES(platform), updated_at = VALUES(updated_at)',
            [$t['id'], $t['branchId'], $t['customerId'], $t['token'], $t['platform'], Iso::toDb($t['createdAt']), Iso::toDb($t['updatedAt'])],
        );
    }

    /** @return list<array<string, mixed>> */
    public function listByCustomer(string $branchId, string $customerId): array
    {
        $rows = $this->db->all('SELECT * FROM push_tokens WHERE branch_id = ? AND customer_id = ?', [$branchId, $customerId]);
        return array_map(self::hydrate(...), $rows);
    }

    /** @param array<string, mixed> $r @return array<string, mixed> */
    private static function hydrate(array $r): array
    {
        return [
            'id' => $r['id'],
            'branchId' => $r['branch_id'],
            'customerId' => $r['customer_id'],
            'token' => $r['token'],
            'platform' => $r['platform'],
            'createdAt' => Iso::fromDb($r['created_at']),
            'updatedAt' => Iso::fromDb($r['updated_at']),
        ];
    }
}
