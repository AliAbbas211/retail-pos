<?php
declare(strict_types=1);

namespace App\Domain\Purchasing;

use App\Db\Database;
use App\Support\Iso;

/** Same behaviour as apps/api/src/db/pg-repos.ts (PgPurchasingRepository). */
class PurchasingRepository
{
    public function __construct(private readonly Database $db)
    {
    }

    /** @param array<string, mixed> $s */
    public function insertSupplier(array $s): void
    {
        $this->db->run(
            'INSERT INTO suppliers (id, branch_id, name, phone, address, created_at) VALUES (?,?,?,?,?,?)',
            [$s['id'], $s['branchId'], $s['name'], $s['phone'] ?? null, $s['address'] ?? null, Iso::toDb($s['createdAt'])],
        );
    }

    /** @return array<string, mixed>|null */
    public function findSupplier(string $branchId, string $id): ?array
    {
        $r = $this->db->one('SELECT * FROM suppliers WHERE branch_id = ? AND id = ?', [$branchId, $id]);
        return $r === null ? null : self::supplier($r);
    }

    /** Same, but other requests that also lock this supplier must wait until our transaction ends. @return array<string, mixed>|null */
    public function findSupplierForUpdate(string $branchId, string $id): ?array
    {
        $r = $this->db->one('SELECT * FROM suppliers WHERE branch_id = ? AND id = ? FOR UPDATE', [$branchId, $id]);
        return $r === null ? null : self::supplier($r);
    }

    /** @return array<string, mixed>|null */
    public function findSupplierByName(string $branchId, string $name): ?array
    {
        $r = $this->db->one('SELECT * FROM suppliers WHERE branch_id = ? AND name = ?', [$branchId, $name]);
        return $r === null ? null : self::supplier($r);
    }

    /** @return list<array<string, mixed>> */
    public function listSuppliers(string $branchId): array
    {
        return array_map([self::class, 'supplier'], $this->db->all('SELECT * FROM suppliers WHERE branch_id = ? ORDER BY name', [$branchId]));
    }

    /** @param array<string, mixed> $e */
    public function insertSupplierLedger(array $e): void
    {
        $this->db->run(
            'INSERT INTO supplier_ledger (id, branch_id, supplier_id, type, amount, purchase_id, method, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
            [$e['id'], $e['branchId'], $e['supplierId'], $e['type'], $e['amount'], $e['purchaseId'] ?? null, $e['method'] ?? null, $e['note'] ?? null, Iso::toDb($e['createdAt'])],
        );
    }

    /** @return list<array<string, mixed>> */
    public function listSupplierLedger(string $branchId, string $supplierId): array
    {
        return array_map(static function (array $r) {
            $e = [
                'id' => $r['id'],
                'branchId' => $r['branch_id'],
                'supplierId' => $r['supplier_id'],
                'type' => $r['type'],
                'amount' => (int) $r['amount'],
                'createdAt' => Iso::fromDb($r['created_at']),
            ];
            foreach (['purchase_id' => 'purchaseId', 'method' => 'method', 'note' => 'note'] as $col => $key) {
                if ($r[$col] !== null) {
                    $e[$key] = $r[$col];
                }
            }
            return $e;
        }, $this->db->all('SELECT * FROM supplier_ledger WHERE branch_id = ? AND supplier_id = ? ORDER BY seq', [$branchId, $supplierId]));
    }

    /** What we owe each supplier (sum of the statement; negative = the supplier owes us). @return list<array{supplierId: string, balance: int}> */
    public function listPayables(string $branchId): array
    {
        return array_map(
            static fn (array $r) => ['supplierId' => $r['supplier_id'], 'balance' => (int) $r['balance']],
            $this->db->all('SELECT supplier_id, SUM(amount) AS balance FROM supplier_ledger WHERE branch_id = ? GROUP BY supplier_id', [$branchId]),
        );
    }

    /** Payments to suppliers and refunds from suppliers, from `from` (inclusive) up to `to` (exclusive). @return list<array<string, mixed>> */
    public function listSupplierMoneyBetween(string $branchId, string $fromIso, string $toIso): array
    {
        return array_map(static function (array $r) {
            $e = [
                'id' => $r['id'],
                'branchId' => $r['branch_id'],
                'supplierId' => $r['supplier_id'],
                'type' => $r['type'],
                'amount' => (int) $r['amount'],
                'createdAt' => Iso::fromDb($r['created_at']),
            ];
            foreach (['purchase_id' => 'purchaseId', 'method' => 'method', 'note' => 'note'] as $col => $key) {
                if ($r[$col] !== null) {
                    $e[$key] = $r[$col];
                }
            }
            return $e;
        }, $this->db->all(
            "SELECT * FROM supplier_ledger WHERE branch_id = ? AND type IN ('PAYMENT','REFUND') AND created_at >= ? AND created_at < ? ORDER BY seq",
            [$branchId, Iso::toDb($fromIso), Iso::toDb($toIso)],
        ));
    }

    public function payable(string $branchId, string $supplierId): int
    {
        return (int) ($this->db->value('SELECT COALESCE(SUM(amount), 0) FROM supplier_ledger WHERE branch_id = ? AND supplier_id = ?', [$branchId, $supplierId]) ?? 0);
    }

    /** @param array<string, mixed> $p */
    public function insertPurchase(array $p): void
    {
        $this->db->run(
            'INSERT INTO purchases (id, branch_id, purchase_no, client_id, supplier_id, supplier_invoice_no, user_id, created_at, subtotal, discount, total, paid, credit, payment_method, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [$p['id'], $p['branchId'], $p['purchaseNo'], $p['clientId'], $p['supplierId'], $p['supplierInvoiceNo'] ?? null, $p['userId'], Iso::toDb($p['createdAt']), $p['subtotal'], $p['discount'], $p['total'], $p['paid'], $p['credit'], $p['paymentMethod'] ?? null, $p['note'] ?? null],
        );
        foreach ($p['lines'] as $i => $l) {
            $this->db->run(
                'INSERT INTO purchase_lines (purchase_id, line_no, product_id, name, quantity, unit_cost, gross, discount_share, net) VALUES (?,?,?,?,?,?,?,?,?)',
                [$p['id'], $i + 1, $l['productId'], $l['name'], $l['quantity'], $l['unitCost'], $l['gross'], $l['discountShare'], $l['net']],
            );
        }
    }

    /** @return array<string, mixed>|null */
    public function findPurchase(string $branchId, string $id): ?array
    {
        return $this->hydrate($this->db->all('SELECT * FROM purchases WHERE branch_id = ? AND id = ?', [$branchId, $id]))[0] ?? null;
    }

    /** Same, but a second return of this purchase must wait until our transaction ends. @return array<string, mixed>|null */
    public function findPurchaseForUpdate(string $branchId, string $id): ?array
    {
        return $this->hydrate($this->db->all('SELECT * FROM purchases WHERE branch_id = ? AND id = ? FOR UPDATE', [$branchId, $id]))[0] ?? null;
    }

    /** @return array<string, mixed>|null */
    public function findPurchaseByClientId(string $branchId, string $clientId): ?array
    {
        return $this->hydrate($this->db->all('SELECT * FROM purchases WHERE branch_id = ? AND client_id = ?', [$branchId, $clientId]))[0] ?? null;
    }

    /** Newest first. @return list<array<string, mixed>> */
    public function listPurchases(string $branchId, ?string $supplierId = null): array
    {
        $rows = $supplierId === null
            ? $this->db->all('SELECT * FROM purchases WHERE branch_id = ? ORDER BY seq DESC', [$branchId])
            : $this->db->all('SELECT * FROM purchases WHERE branch_id = ? AND supplier_id = ? ORDER BY seq DESC', [$branchId, $supplierId]);
        return $this->hydrate($rows);
    }

    public function nextPurchaseNo(string $branchId): int
    {
        $this->db->run(
            'INSERT INTO purchase_counters (branch_id, last_no) VALUES (?, LAST_INSERT_ID(1)) ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1)',
            [$branchId],
        );
        return (int) $this->db->value('SELECT LAST_INSERT_ID()');
    }

    /** @param array<string, mixed> $r */
    public function insertPurchaseReturn(array $r): void
    {
        $this->db->run(
            'INSERT INTO purchase_returns (id, branch_id, purchase_id, return_no, client_id, user_id, created_at, reason, credit_total, refund_received, refund_method) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [$r['id'], $r['branchId'], $r['purchaseId'], $r['returnNo'], $r['clientId'], $r['userId'], Iso::toDb($r['createdAt']), $r['reason'] ?? null, $r['creditTotal'], $r['refundReceived'], $r['refundMethod'] ?? null],
        );
        foreach ($r['lines'] as $l) {
            $this->db->run(
                'INSERT INTO purchase_return_lines (return_id, line_no, product_id, name, quantity, credit) VALUES (?,?,?,?,?,?)',
                [$r['id'], $l['lineNo'], $l['productId'], $l['name'], $l['quantity'], $l['credit']],
            );
        }
    }

    /** @return array<string, mixed>|null */
    public function findPurchaseReturnByClientId(string $branchId, string $clientId): ?array
    {
        return $this->hydrateReturns($this->db->all('SELECT * FROM purchase_returns WHERE branch_id = ? AND client_id = ?', [$branchId, $clientId]))[0] ?? null;
    }

    /** Oldest first. @return list<array<string, mixed>> */
    public function listPurchaseReturns(string $branchId, string $purchaseId): array
    {
        return $this->hydrateReturns($this->db->all('SELECT * FROM purchase_returns WHERE branch_id = ? AND purchase_id = ? ORDER BY seq', [$branchId, $purchaseId]));
    }

    /**
     * @param list<array<string, mixed>> $rows
     * @return list<array<string, mixed>>
     */
    private function hydrateReturns(array $rows): array
    {
        if ($rows === []) {
            return [];
        }
        $ids = array_column($rows, 'id');
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $lines = [];
        foreach ($this->db->all("SELECT * FROM purchase_return_lines WHERE return_id IN ($marks) ORDER BY return_id, line_no", $ids) as $l) {
            $lines[$l['return_id']][] = [
                'lineNo' => (int) $l['line_no'],
                'productId' => $l['product_id'],
                'name' => $l['name'],
                'quantity' => (float) $l['quantity'],
                'credit' => (int) $l['credit'],
            ];
        }
        return array_map(static function (array $r) use ($lines) {
            $ret = [
                'id' => $r['id'],
                'branchId' => $r['branch_id'],
                'purchaseId' => $r['purchase_id'],
                'returnNo' => $r['return_no'],
                'clientId' => $r['client_id'],
                'userId' => $r['user_id'],
                'createdAt' => Iso::fromDb($r['created_at']),
                'lines' => $lines[$r['id']] ?? [],
                'creditTotal' => (int) $r['credit_total'],
                'refundReceived' => (int) $r['refund_received'],
            ];
            foreach (['reason' => 'reason', 'refund_method' => 'refundMethod'] as $col => $key) {
                if ($r[$col] !== null) {
                    $ret[$key] = $r[$col];
                }
            }
            return $ret;
        }, $rows);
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
        foreach ($this->db->all("SELECT * FROM purchase_lines WHERE purchase_id IN ($marks) ORDER BY purchase_id, line_no", $ids) as $l) {
            $lines[$l['purchase_id']][] = [
                'productId' => $l['product_id'],
                'name' => $l['name'],
                'quantity' => (float) $l['quantity'],
                'unitCost' => (int) $l['unit_cost'],
                'gross' => (int) $l['gross'],
                'discountShare' => (int) $l['discount_share'],
                'net' => (int) $l['net'],
            ];
        }
        return array_map(static function (array $r) use ($lines) {
            $p = [
                'id' => $r['id'],
                'branchId' => $r['branch_id'],
                'purchaseNo' => $r['purchase_no'],
                'clientId' => $r['client_id'],
                'supplierId' => $r['supplier_id'],
                'userId' => $r['user_id'],
                'createdAt' => Iso::fromDb($r['created_at']),
                'lines' => $lines[$r['id']] ?? [],
                'subtotal' => (int) $r['subtotal'],
                'discount' => (int) $r['discount'],
                'total' => (int) $r['total'],
                'paid' => (int) $r['paid'],
                'credit' => (int) $r['credit'],
            ];
            foreach (['supplier_invoice_no' => 'supplierInvoiceNo', 'payment_method' => 'paymentMethod', 'note' => 'note'] as $col => $key) {
                if ($r[$col] !== null) {
                    $p[$key] = $r[$col];
                }
            }
            return $p;
        }, $rows);
    }

    /** @param array<string, mixed> $r @return array<string, mixed> */
    private static function supplier(array $r): array
    {
        $s = ['id' => $r['id'], 'branchId' => $r['branch_id'], 'name' => $r['name'], 'createdAt' => Iso::fromDb($r['created_at'])];
        if ($r['phone'] !== null) {
            $s['phone'] = $r['phone'];
        }
        if ($r['address'] !== null) {
            $s['address'] = $r['address'];
        }
        return $s;
    }
}
