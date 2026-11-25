<?php
declare(strict_types=1);

namespace App\Domain\Customers;

use App\Db\Database;
use App\Domain\Sync\JournalRepository;
use App\Support\Iso;

class CustomerRepository
{
    private readonly JournalRepository $journal;

    public function __construct(private readonly Database $db)
    {
        $this->journal = new JournalRepository($db);
    }

    /** @param array<string, mixed> $c */
    public function insertCustomer(array $c): void
    {
        $this->db->run('INSERT INTO customers (id, branch_id, name, phone, credit_limit, created_at) VALUES (?,?,?,?,?,?)', [$c['id'], $c['branchId'], $c['name'], $c['phone'], $c['creditLimit'] ?? null, Iso::toDb($c['createdAt'])]);
        $this->journal->record($c['branchId'], 'CUSTOMER', $c['id']);
    }

    /** @return array<string, mixed>|null */
    public function findCustomer(string $branchId, string $id): ?array
    {
        $r = $this->db->one('SELECT * FROM customers WHERE branch_id = ? AND id = ?', [$branchId, $id]);
        return $r === null ? null : self::hydrate($r);
    }

    /**
     * Same, but other requests that also lock this customer must wait until our transaction ends.
     * @return array<string, mixed>|null
     */
    public function findCustomerForUpdate(string $branchId, string $id): ?array
    {
        $r = $this->db->one('SELECT * FROM customers WHERE branch_id = ? AND id = ? FOR UPDATE', [$branchId, $id]);
        return $r === null ? null : self::hydrate($r);
    }

    /** @return array<string, mixed>|null */
    public function findCustomerByPhone(string $branchId, string $phone): ?array
    {
        $r = $this->db->one('SELECT * FROM customers WHERE branch_id = ? AND phone = ?', [$branchId, $phone]);
        return $r === null ? null : self::hydrate($r);
    }

    /** @return list<array<string, mixed>> */
    public function listCustomers(string $branchId): array
    {
        return array_map([self::class, 'hydrate'], $this->db->all('SELECT * FROM customers WHERE branch_id = ? ORDER BY name', [$branchId]));
    }

    /** @param array<string, mixed> $e */
    public function insertLedger(array $e): void
    {
        $this->db->run(
            'INSERT INTO customer_ledger (id, branch_id, customer_id, type, amount, sale_id, method, client_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
            [$e['id'], $e['branchId'], $e['customerId'], $e['type'], $e['amount'], $e['saleId'] ?? null, $e['method'] ?? null, $e['clientId'] ?? null, Iso::toDb($e['createdAt'])],
        );
        $this->journal->record($e['branchId'], 'CUSTOMER', $e['customerId']);
    }

    /** @return array<string, mixed>|null */
    public function findLedgerByClientId(string $branchId, string $clientId): ?array
    {
        $r = $this->db->one('SELECT * FROM customer_ledger WHERE branch_id = ? AND client_id = ?', [$branchId, $clientId]);
        return $r === null ? null : self::ledgerRow($r);
    }

    /** @return list<array<string, mixed>> */
    public function listLedger(string $branchId, string $customerId): array
    {
        return array_map([self::class, 'ledgerRow'], $this->db->all('SELECT * FROM customer_ledger WHERE branch_id = ? AND customer_id = ? ORDER BY seq', [$branchId, $customerId]));
    }

    /** @param array<string, mixed> $r @return array<string, mixed> */
    private static function ledgerRow(array $r): array
    {
        $e = [
            'id' => $r['id'],
            'branchId' => $r['branch_id'],
            'customerId' => $r['customer_id'],
            'type' => $r['type'],
            'amount' => (int) $r['amount'],
            'createdAt' => Iso::fromDb($r['created_at']),
        ];
        if ($r['sale_id'] !== null) {
            $e['saleId'] = $r['sale_id'];
        }
        if ($r['method'] !== null) {
            $e['method'] = $r['method'];
        }
        if ($r['client_id'] !== null) {
            $e['clientId'] = $r['client_id'];
        }
        return $e;
    }

    /** What each customer owes (sum of their ledger), only customers with ledger rows. @return list<array{customerId: string, balance: int}> */
    public function listBalances(string $branchId): array
    {
        return array_map(
            static fn (array $r) => ['customerId' => $r['customer_id'], 'balance' => (int) $r['balance']],
            $this->db->all('SELECT customer_id, SUM(amount) AS balance FROM customer_ledger WHERE branch_id = ? GROUP BY customer_id', [$branchId]),
        );
    }

    /** Udhaar payments received from `from` (inclusive) up to `to` (exclusive), all customers. @return list<array<string, mixed>> */
    public function listPaymentsBetween(string $branchId, string $fromIso, string $toIso): array
    {
        return array_map([self::class, 'ledgerRow'], $this->db->all(
            "SELECT * FROM customer_ledger WHERE branch_id = ? AND type = 'PAYMENT' AND created_at >= ? AND created_at < ? ORDER BY seq",
            [$branchId, Iso::toDb($fromIso), Iso::toDb($toIso)],
        ));
    }

    public function udhaarBalance(string $branchId, string $customerId): int
    {
        return (int) ($this->db->value('SELECT COALESCE(SUM(amount), 0) FROM customer_ledger WHERE branch_id = ? AND customer_id = ?', [$branchId, $customerId]) ?? 0);
    }

    public function pointsBalance(string $branchId, string $customerId): int
    {
        return (int) ($this->db->value('SELECT COALESCE(SUM(points), 0) FROM loyalty_transactions WHERE branch_id = ? AND customer_id = ?', [$branchId, $customerId]) ?? 0);
    }

    /** @param array<string, mixed> $t */
    public function insertLoyalty(array $t): void
    {
        $this->db->run(
            'INSERT INTO loyalty_transactions (id, branch_id, customer_id, type, points, sale_id, created_at) VALUES (?,?,?,?,?,?,?)',
            [$t['id'], $t['branchId'], $t['customerId'], $t['type'], $t['points'], $t['saleId'] ?? null, Iso::toDb($t['createdAt'])],
        );
        $this->journal->record($t['branchId'], 'CUSTOMER', $t['customerId']);
    }

    /**
     * Points earned (EARN) minus points taken back (REVERSAL) on bills made between two instants; used by the MONTHLY
     * loyalty mode. A point belongs to the month of the BILL it came from, also when a return happened later.
     */
    public function pointsEarnedBetween(string $branchId, string $customerId, string $fromIso, string $toIsoExclusive): int
    {
        return (int) ($this->db->value(
            "SELECT COALESCE(SUM(t.points), 0) FROM loyalty_transactions t JOIN sales s ON s.id = t.sale_id WHERE t.branch_id = ? AND t.customer_id = ? AND t.type IN ('EARN', 'REVERSAL') AND s.sold_at >= ? AND s.sold_at < ?",
            [$branchId, $customerId, Iso::toDb($fromIso), Iso::toDb($toIsoExclusive)],
        ) ?? 0);
    }

    /** @param array<string, mixed> $r @return array<string, mixed> */
    private static function hydrate(array $r): array
    {
        $c = [
            'id' => $r['id'],
            'branchId' => $r['branch_id'],
            'name' => $r['name'],
            'phone' => $r['phone'],
            'createdAt' => Iso::fromDb($r['created_at']),
        ];
        if ($r['credit_limit'] !== null) {
            $c['creditLimit'] = (int) $r['credit_limit'];
        }
        return $c;
    }
}
