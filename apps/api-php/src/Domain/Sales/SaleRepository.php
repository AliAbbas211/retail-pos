<?php
declare(strict_types=1);

namespace App\Domain\Sales;

use App\Db\Database;
use App\Support\Iso;

final class SaleRepository
{
    public function __construct(private readonly Database $db)
    {
    }

    /** @param array<string, mixed> $s */
    public function insertSale(array $s): void
    {
        $this->db->run(
            'INSERT INTO sales (id, branch_id, receipt_no, client_id, cashier_id, customer_id, sold_at, created_at, subtotal, item_discount_total, bill_discount, loyalty_redeemed, loyalty_redeemed_amount, net_total, cost_total, profit, loyalty_earned, credit_amount, warnings, status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [$s['id'], $s['branchId'], $s['receiptNo'], $s['clientId'], $s['cashierId'], $s['customerId'] ?? null, Iso::toDb($s['soldAt']), Iso::toDb($s['createdAt']), $s['subtotal'], $s['itemDiscountTotal'], $s['billDiscount'], $s['loyaltyRedeemed'], $s['loyaltyRedeemedAmount'], $s['netTotal'], $s['costTotal'], $s['profit'], $s['loyaltyEarned'], $s['creditAmount'], json_encode($s['warnings'], JSON_THROW_ON_ERROR), $s['status']],
        );
        foreach ($s['lines'] as $i => $l) {
            $this->db->run(
                'INSERT INTO sale_lines (sale_id, line_no, product_id, name, quantity, unit_price, gross, discount_amount, net, cost) VALUES (?,?,?,?,?,?,?,?,?,?)',
                [$s['id'], $i + 1, $l['productId'], $l['name'], $l['quantity'], $l['unitPrice'], $l['gross'], $l['discountAmount'], $l['net'], $l['cost']],
            );
        }
        foreach ($s['payments'] as $p) {
            $this->db->run('INSERT INTO sale_payments (sale_id, method, amount) VALUES (?,?,?)', [$s['id'], $p['method'], $p['amount']]);
        }
    }

    /** @return array<string, mixed>|null */
    public function findSale(string $branchId, string $id): ?array
    {
        $rows = $this->db->all('SELECT * FROM sales WHERE branch_id = ? AND id = ?', [$branchId, $id]);
        return $this->hydrateAll($rows)[0] ?? null;
    }

    /**
     * Like findSale, but locks the bill until the transaction ends, so two returns of one bill take turns.
     * @return array<string, mixed>|null
     */
    public function findSaleForUpdate(string $branchId, string $id): ?array
    {
        $rows = $this->db->all('SELECT * FROM sales WHERE branch_id = ? AND id = ? FOR UPDATE', [$branchId, $id]);
        return $this->hydrateAll($rows)[0] ?? null;
    }

    /** @param array<string, mixed> $r */
    public function insertReturn(array $r): void
    {
        $this->db->run(
            'INSERT INTO sale_returns (id, branch_id, sale_id, return_no, client_id, user_id, created_at, reason, refund_total, credit_reversed, cash_refund, refund_method, points_restored, loyalty_adjustment, cost_returned) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [$r['id'], $r['branchId'], $r['saleId'], $r['returnNo'], $r['clientId'], $r['userId'], Iso::toDb($r['createdAt']), $r['reason'] ?? null, $r['refundTotal'], $r['creditReversed'], $r['cashRefund'], $r['refundMethod'], $r['pointsRestored'], $r['loyaltyAdjustment'], $r['costReturned']],
        );
        foreach ($r['lines'] as $l) {
            $this->db->run(
                'INSERT INTO sale_return_lines (return_id, line_no, product_id, name, quantity, refund_base, cost, restocked) VALUES (?,?,?,?,?,?,?,?)',
                [$r['id'], $l['lineNo'], $l['productId'], $l['name'], $l['quantity'], $l['refundBase'], $l['cost'], $l['restocked'] ? 1 : 0],
            );
        }
    }

    /** @return array<string, mixed>|null */
    public function findReturnByClientId(string $branchId, string $clientId): ?array
    {
        return $this->hydrateReturns($this->db->all('SELECT * FROM sale_returns WHERE branch_id = ? AND client_id = ?', [$branchId, $clientId]))[0] ?? null;
    }

    /** In the order they were made. @return list<array<string, mixed>> */
    public function listReturns(string $branchId, string $saleId): array
    {
        return $this->hydrateReturns($this->db->all('SELECT * FROM sale_returns WHERE branch_id = ? AND sale_id = ? ORDER BY seq', [$branchId, $saleId]));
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
        foreach ($this->db->all("SELECT * FROM sale_return_lines WHERE return_id IN ($marks) ORDER BY return_id, line_no", $ids) as $l) {
            $lines[$l['return_id']][] = [
                'lineNo' => (int) $l['line_no'],
                'productId' => $l['product_id'],
                'name' => $l['name'],
                'quantity' => (float) $l['quantity'],
                'refundBase' => (int) $l['refund_base'],
                'cost' => (int) $l['cost'],
                'restocked' => (bool) $l['restocked'],
            ];
        }
        return array_map(static function (array $r) use ($lines) {
            $ret = [
                'id' => $r['id'],
                'branchId' => $r['branch_id'],
                'saleId' => $r['sale_id'],
                'returnNo' => $r['return_no'],
                'clientId' => $r['client_id'],
                'userId' => $r['user_id'],
                'createdAt' => Iso::fromDb($r['created_at']),
                'lines' => $lines[$r['id']] ?? [],
                'refundTotal' => (int) $r['refund_total'],
                'creditReversed' => (int) $r['credit_reversed'],
                'cashRefund' => (int) $r['cash_refund'],
                'refundMethod' => $r['refund_method'],
                'pointsRestored' => (int) $r['points_restored'],
                'loyaltyAdjustment' => (int) $r['loyalty_adjustment'],
                'costReturned' => (int) $r['cost_returned'],
            ];
            if ($r['reason'] !== null) {
                $ret['reason'] = $r['reason'];
            }
            return $ret;
        }, $rows);
    }

    /** @return array<string, mixed>|null */
    public function findByClientId(string $branchId, string $clientId): ?array
    {
        $rows = $this->db->all('SELECT * FROM sales WHERE branch_id = ? AND client_id = ?', [$branchId, $clientId]);
        return $this->hydrateAll($rows)[0] ?? null;
    }

    /** Bills sold from `from` (inclusive) up to `to` (exclusive), by the time of sale. @return list<array<string, mixed>> */
    public function listSalesBetween(string $branchId, string $fromIso, string $toIso): array
    {
        return $this->hydrateAll($this->db->all(
            'SELECT * FROM sales WHERE branch_id = ? AND sold_at >= ? AND sold_at < ? ORDER BY sold_at, receipt_no',
            [$branchId, Iso::toDb($fromIso), Iso::toDb($toIso)],
        ));
    }

    /** Returns recorded in the same window. @return list<array<string, mixed>> */
    public function listReturnsBetween(string $branchId, string $fromIso, string $toIso): array
    {
        return $this->hydrateReturns($this->db->all(
            'SELECT * FROM sale_returns WHERE branch_id = ? AND created_at >= ? AND created_at < ? ORDER BY seq',
            [$branchId, Iso::toDb($fromIso), Iso::toDb($toIso)],
        ));
    }

    /** Newest first. @return list<array<string, mixed>> */
    /** @param list<string> $customerIds bills whose customer id is one of these also match, even without matching the receipt number */
    public function listSales(string $branchId, ?int $limit = null, ?string $search = null, array $customerIds = []): array
    {
        $sql = 'SELECT * FROM sales WHERE branch_id = ?';
        $params = [$branchId];
        $needle = $search === null ? '' : trim($search);
        if ($needle !== '') {
            // %, _ and | in what the cashier typed are plain characters, not wildcards.
            $sql .= " AND (receipt_no LIKE ? ESCAPE '|'";
            $params[] = '%' . str_replace(['|', '%', '_'], ['||', '|%', '|_'], $needle) . '%';
            if ($customerIds !== []) {
                $placeholders = implode(',', array_fill(0, count($customerIds), '?'));
                $sql .= " OR customer_id IN ($placeholders)";
                array_push($params, ...$customerIds);
            }
            $sql .= ')';
        }
        $sql .= ' ORDER BY sold_at DESC, receipt_no DESC';
        if ($limit !== null) {
            $sql .= ' LIMIT ' . max(1, $limit);
        }
        return $this->hydrateAll($this->db->all($sql, $params));
    }

    /**
     * What the customer spent on bills made between two instants (after discounts, minus money refunded on those bills),
     * for the MONTHLY loyalty mode.
     */
    public function customerSpendBetween(string $branchId, string $customerId, string $fromIso, string $toIsoExclusive): int
    {
        $args = [$branchId, $customerId, Iso::toDb($fromIso), Iso::toDb($toIsoExclusive)];
        $spent = (int) ($this->db->value(
            'SELECT COALESCE(SUM(net_total), 0) FROM sales WHERE branch_id = ? AND customer_id = ? AND sold_at >= ? AND sold_at < ?',
            $args,
        ) ?? 0);
        $refunded = (int) ($this->db->value(
            'SELECT COALESCE(SUM(r.refund_total), 0) FROM sale_returns r JOIN sales s ON s.id = r.sale_id WHERE s.branch_id = ? AND s.customer_id = ? AND s.sold_at >= ? AND s.sold_at < ?',
            $args,
        ) ?? 0);
        return $spent - $refunded;
    }

    /** How much of one item the customer already bought between two instants (the per-day purchase limit). */
    public function customerQuantityBetween(string $branchId, string $customerId, string $productId, string $fromIso, string $toIsoExclusive): int|float
    {
        return (float) ($this->db->value(
            'SELECT COALESCE(SUM(l.quantity), 0) FROM sale_lines l JOIN sales s ON s.id = l.sale_id WHERE s.branch_id = ? AND s.customer_id = ? AND l.product_id = ? AND s.sold_at >= ? AND s.sold_at < ?',
            [$branchId, $customerId, $productId, Iso::toDb($fromIso), Iso::toDb($toIsoExclusive)],
        ) ?? 0);
    }

    /**
     * The next receipt number of the branch. The counter row is locked until the bill's transaction ends,
     * so numbers never repeat, and a bill that fails gives its number back.
     */
    public function nextReceiptNo(string $branchId): int
    {
        $this->db->run(
            'INSERT INTO receipt_counters (branch_id, last_no) VALUES (?, LAST_INSERT_ID(1)) ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1)',
            [$branchId],
        );
        return (int) $this->db->value('SELECT LAST_INSERT_ID()');
    }

    /**
     * @param list<array<string, mixed>> $rows
     * @return list<array<string, mixed>>
     */
    private function hydrateAll(array $rows): array
    {
        if ($rows === []) {
            return [];
        }
        $ids = array_column($rows, 'id');
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $lines = [];
        foreach ($this->db->all("SELECT * FROM sale_lines WHERE sale_id IN ($marks) ORDER BY sale_id, line_no", $ids) as $l) {
            $lines[$l['sale_id']][] = [
                'productId' => $l['product_id'],
                'name' => $l['name'],
                'quantity' => (float) $l['quantity'],
                'unitPrice' => (int) $l['unit_price'],
                'gross' => (int) $l['gross'],
                'discountAmount' => (int) $l['discount_amount'],
                'net' => (int) $l['net'],
                'cost' => (int) $l['cost'],
            ];
        }
        $payments = [];
        foreach ($this->db->all("SELECT * FROM sale_payments WHERE sale_id IN ($marks) ORDER BY seq", $ids) as $p) {
            $payments[$p['sale_id']][] = ['method' => $p['method'], 'amount' => (int) $p['amount']];
        }

        return array_map(static function (array $r) use ($lines, $payments) {
            $sale = [
                'id' => $r['id'],
                'branchId' => $r['branch_id'],
                'receiptNo' => $r['receipt_no'],
                'clientId' => $r['client_id'],
                'cashierId' => $r['cashier_id'],
                'soldAt' => Iso::fromDb($r['sold_at']),
                'createdAt' => Iso::fromDb($r['created_at']),
                'lines' => $lines[$r['id']] ?? [],
                'subtotal' => (int) $r['subtotal'],
                'itemDiscountTotal' => (int) $r['item_discount_total'],
                'billDiscount' => (int) $r['bill_discount'],
                'loyaltyRedeemed' => (int) $r['loyalty_redeemed'],
                'loyaltyRedeemedAmount' => (int) $r['loyalty_redeemed_amount'],
                'netTotal' => (int) $r['net_total'],
                'costTotal' => (int) $r['cost_total'],
                'profit' => (int) $r['profit'],
                'loyaltyEarned' => (int) $r['loyalty_earned'],
                'payments' => $payments[$r['id']] ?? [],
                'creditAmount' => (int) $r['credit_amount'],
                'warnings' => json_decode((string) $r['warnings'], true) ?: [],
                'status' => $r['status'],
            ];
            if ($r['customer_id'] !== null) {
                $sale['customerId'] = $r['customer_id'];
            }
            return $sale;
        }, $rows);
    }
}
