<?php
declare(strict_types=1);

namespace App\Domain\Orders;

use App\Db\Database;
use App\Support\Iso;

/** Same behaviour as apps/api/src/db/pg-repos.ts (PgOrderRepository). */
class OrderRepository
{
    public function __construct(private readonly Database $db)
    {
    }

    /** @param array<string, mixed> $o */
    public function insertOrder(array $o): void
    {
        $this->db->run(
            'INSERT INTO orders (id, branch_id, order_no, client_id, customer_id, status, item_count, subtotal, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [$o['id'], $o['branchId'], $o['orderNo'], $o['clientId'], $o['customerId'], $o['status'], $o['itemCount'], $o['subtotal'], $o['note'] ?? null, Iso::toDb($o['createdAt']), Iso::toDb($o['updatedAt'])],
        );
        foreach ($o['lines'] as $i => $l) {
            $this->db->run(
                'INSERT INTO order_lines (order_id, line_no, product_id, name, quantity, unit_price, line_total) VALUES (?,?,?,?,?,?,?)',
                [$o['id'], $i + 1, $l['productId'], $l['name'], $l['quantity'], $l['unitPrice'], $l['lineTotal']],
            );
        }
    }

    /** @return array<string, mixed>|null */
    public function findOrder(string $branchId, string $id): ?array
    {
        return $this->hydrate($this->db->all('SELECT * FROM orders WHERE branch_id = ? AND id = ?', [$branchId, $id]))[0] ?? null;
    }

    /** @return array<string, mixed>|null */
    public function findOrderByClientId(string $branchId, string $clientId): ?array
    {
        return $this->hydrate($this->db->all('SELECT * FROM orders WHERE branch_id = ? AND client_id = ?', [$branchId, $clientId]))[0] ?? null;
    }

    /** Newest first. @return list<array<string, mixed>> */
    public function listOrdersByCustomer(string $branchId, string $customerId): array
    {
        return $this->hydrate($this->db->all('SELECT * FROM orders WHERE branch_id = ? AND customer_id = ? ORDER BY seq DESC', [$branchId, $customerId]));
    }

    /** Newest first; filtered by status when given. @return list<array<string, mixed>> */
    public function listOrders(string $branchId, ?string $status = null): array
    {
        $rows = $status === null
            ? $this->db->all('SELECT * FROM orders WHERE branch_id = ? ORDER BY seq DESC', [$branchId])
            : $this->db->all('SELECT * FROM orders WHERE branch_id = ? AND status = ? ORDER BY seq DESC', [$branchId, $status]);
        return $this->hydrate($rows);
    }

    /** @param array<string, mixed> $o */
    public function updateOrder(array $o): void
    {
        $this->db->run('UPDATE orders SET status = ?, updated_at = ? WHERE branch_id = ? AND id = ?', [$o['status'], Iso::toDb($o['updatedAt']), $o['branchId'], $o['id']]);
    }

    public function nextOrderNo(string $branchId): int
    {
        $this->db->run(
            'INSERT INTO order_counters (branch_id, last_no) VALUES (?, LAST_INSERT_ID(1)) ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1)',
            [$branchId],
        );
        return (int) $this->db->value('SELECT LAST_INSERT_ID()');
    }

    /**
     * @param list<array<string, mixed>> $rows
     * @return list<array<string, mixed>>
     */
    private function hydrate(array $rows): array
    {
        if ($rows === []) {
            return [];
        }
        $ids = array_column($rows, 'id');
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $lines = [];
        foreach ($this->db->all("SELECT * FROM order_lines WHERE order_id IN ($marks) ORDER BY order_id, line_no", $ids) as $l) {
            $lines[$l['order_id']][] = [
                'productId' => $l['product_id'],
                'name' => $l['name'],
                'quantity' => (float) $l['quantity'],
                'unitPrice' => (int) $l['unit_price'],
                'lineTotal' => (int) $l['line_total'],
            ];
        }
        return array_map(static function (array $r) use ($lines) {
            $o = [
                'id' => $r['id'],
                'branchId' => $r['branch_id'],
                'orderNo' => $r['order_no'],
                'clientId' => $r['client_id'],
                'customerId' => $r['customer_id'],
                'status' => $r['status'],
                'lines' => $lines[$r['id']] ?? [],
                'itemCount' => (float) $r['item_count'],
                'subtotal' => (int) $r['subtotal'],
                'createdAt' => Iso::fromDb($r['created_at']),
                'updatedAt' => Iso::fromDb($r['updated_at']),
            ];
            if ($r['note'] !== null) {
                $o['note'] = $r['note'];
            }
            return $o;
        }, $rows);
    }
}
