<?php
declare(strict_types=1);

namespace App\Domain\Cashbook;

use App\Core\CashBook;
use App\Core\Money;
use App\Db\Database;
use App\Db\UniqueViolation;
use App\Domain\Customers\CustomerRepository;
use App\Domain\Customers\CustomerService;
use App\Domain\DomainError;
use App\Domain\Purchasing\PurchasingRepository;
use App\Domain\Sales\SaleRepository;
use App\Support\Iso;
use App\Support\ShopDate;
use App\Support\Uuid;

/** Same behaviour as apps/api/src/cashbook/service.ts. */
final class CashbookService
{
    private const KINDS = ['EXPENSE', 'CASH_IN', 'CASH_OUT'];

    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(
        private readonly Database $db,
        private readonly \Closure $now,
        private readonly CashbookRepository $repo,
        private readonly SaleRepository $sales,
        private readonly CustomerRepository $customers,
        private readonly PurchasingRepository $purchasing,
    ) {
    }

    /** @param \Closure(): \DateTimeImmutable $now */
    public static function create(Database $db, \Closure $now): self
    {
        return new self($db, $now, new CashbookRepository($db), new SaleRepository($db), new CustomerRepository($db), new PurchasingRepository($db));
    }

    // -------------------------------------------------------------- entries

    /**
     * @param array{id: string, branchId: string, role: string} $staff
     * @param array<string, mixed> $input
     * @return array{entry: array<string, mixed>, created: bool}
     */
    public function addEntry(array $staff, array $input): array
    {
        $branchId = $staff['branchId'];
        $clientId = $input['clientId'] ?? '';
        if (!is_string($clientId) || $clientId === '') {
            throw new DomainError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);
        }
        $replay = $this->repo->findEntryByClientId($branchId, $clientId);
        if ($replay !== null) {
            return ['entry' => $replay, 'created' => false];
        }

        $errors = [];
        $kind = $input['kind'] ?? null;
        $kindOk = is_string($kind) && in_array($kind, self::KINDS, true);
        if (!$kindOk) {
            $errors[] = 'KIND_INVALID';
        }
        $amount = $input['amount'] ?? null;
        if (!Money::isWhole($amount) || $amount <= 0) {
            $errors[] = 'AMOUNT_INVALID';
        }

        $method = 'CASH';
        if (array_key_exists('method', $input) && $input['method'] !== null) {
            $m = $input['method'];
            if (!is_string($m) || !in_array($m, CustomerService::PAYMENT_METHODS, true) || ($kindOk && $kind !== 'EXPENSE' && $m !== 'CASH')) {
                $errors[] = 'METHOD_INVALID';
            } else {
                $method = $m;
            }
        }

        $category = isset($input['category']) && is_string($input['category']) ? trim($input['category']) : null;
        if ($kindOk && $kind === 'EXPENSE') {
            if ($category === null || $category === '') {
                $errors[] = 'CATEGORY_REQUIRED';
            } elseif (mb_strlen($category) > 60) {
                $errors[] = 'CATEGORY_INVALID';
            }
        }
        $note = isset($input['note']) && is_string($input['note']) ? trim($input['note']) : null;
        if ($note !== null && mb_strlen($note) > 500) {
            $errors[] = 'NOTE_INVALID';
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }

        $entry = ['id' => Uuid::v4(), 'branchId' => $branchId, 'clientId' => $clientId, 'kind' => $kind, 'amount' => (int) $amount, 'method' => $method];
        if ($kind === 'EXPENSE' && $category !== null && $category !== '') {
            $entry['category'] = $category;
        }
        if ($note !== null && $note !== '') {
            $entry['note'] = $note;
        }
        $entry['userId'] = $staff['id'];
        $entry['createdAt'] = Iso::fromDate(($this->now)());

        try {
            $this->db->transaction(fn () => $this->repo->insertEntry($entry));
        } catch (UniqueViolation $e) {
            if ($e->constraint === 'cash_entries_branch_client_uq') {
                $winner = $this->repo->findEntryByClientId($branchId, $clientId);
                if ($winner !== null) {
                    return ['entry' => $winner, 'created' => false];
                }
            }
            throw $e;
        }
        return ['entry' => $entry, 'created' => true];
    }

    /** @return list<array<string, mixed>> */
    public function listEntries(string $branchId, ?string $date = null): array
    {
        $day = $this->resolveDate($date);
        return $this->repo->listEntriesBetween($branchId, self::iso(ShopDate::start($day)), self::iso(ShopDate::start(ShopDate::next($day))));
    }

    // -------------------------------------------------------------- summary

    /** @return array<string, mixed> */
    public function daySummary(string $branchId, ?string $date = null): array
    {
        return $this->summarize($branchId, $this->resolveDate($date));
    }

    // -------------------------------------------------------------- closing

    /**
     * @param array{id: string, branchId: string, role: string} $staff
     * @param array<string, mixed> $input
     * @return array{closing: array<string, mixed>, created: bool}
     */
    public function closeDay(array $staff, array $input): array
    {
        $branchId = $staff['branchId'];
        $clientId = $input['clientId'] ?? '';
        if (!is_string($clientId) || $clientId === '') {
            throw new DomainError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);
        }
        $replay = $this->repo->findClosingByClientId($branchId, $clientId);
        if ($replay !== null) {
            return ['closing' => $replay, 'created' => false];
        }

        $errors = [];
        $today = ShopDate::of(($this->now)());
        $date = array_key_exists('date', $input) && $input['date'] !== null ? $input['date'] : $today;
        if (!is_string($date) || ShopDate::start($date) === null) {
            $errors[] = 'DATE_INVALID';
        } elseif ($date > $today) {
            $errors[] = 'DATE_IN_FUTURE';
        }
        $counted = $input['countedCash'] ?? null;
        if (!Money::isWhole($counted) || $counted < 0) {
            $errors[] = 'COUNTED_CASH_INVALID';
        }
        $note = isset($input['note']) && is_string($input['note']) ? trim($input['note']) : null;
        if ($note !== null && mb_strlen($note) > 500) {
            $errors[] = 'NOTE_INVALID';
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }

        try {
            return $this->db->transaction(function () use ($staff, $branchId, $clientId, $date, $counted, $note) {
                if ($this->repo->findClosingFromDate($branchId, $date) !== null) {
                    throw new DomainError('DAY_ALREADY_CLOSED');
                }
                $view = $this->summarize($branchId, $date);
                $result = CashBook::close($view['expectedCash'], (int) $counted);
                unset($view['date'], $view['closing'], $view['changedSinceClose']);
                $closing = [
                    'id' => Uuid::v4(),
                    'branchId' => $branchId,
                    'clientId' => $clientId,
                    'businessDate' => $date,
                    'openingCash' => $view['openingCash'],
                    'expectedCash' => $result['expectedCash'],
                    'countedCash' => $result['countedCash'],
                    'variance' => $result['variance'],
                    'status' => $result['status'],
                ];
                if ($note !== null && $note !== '') {
                    $closing['note'] = $note;
                }
                $closing['userId'] = $staff['id'];
                $closing['closedAt'] = Iso::fromDate(($this->now)());
                $closing['summary'] = $view;
                $this->repo->insertClosing($closing);
                return ['closing' => $closing, 'created' => true];
            });
        } catch (UniqueViolation $e) {
            if ($e->constraint === 'cash_closings_branch_client_uq') {
                $winner = $this->repo->findClosingByClientId($branchId, $clientId);
                if ($winner !== null) {
                    return ['closing' => $winner, 'created' => false];
                }
            }
            throw new DomainError('DAY_ALREADY_CLOSED');
        }
    }

    /** @return list<array<string, mixed>> */
    public function listClosings(string $branchId): array
    {
        return $this->repo->listClosings($branchId);
    }

    // -------------------------------------------------------------- helpers

    private function resolveDate(?string $date): string
    {
        $day = $date ?? ShopDate::of(($this->now)());
        if (ShopDate::start($day) === null) {
            throw new DomainError('VALIDATION_FAILED', ['DATE_INVALID']);
        }
        return $day;
    }

    private static function iso(\DateTimeInterface $d): string
    {
        return Iso::fromDate($d);
    }

    /** @return array<string, mixed> */
    private function summarize(string $branchId, string $day): array
    {
        $last = $this->repo->findLastClosingBefore($branchId, $day);
        $from = $last === null ? '1970-01-01T00:00:00.000Z' : self::iso(ShopDate::start(ShopDate::next($last['businessDate'])));
        $to = self::iso(ShopDate::start(ShopDate::next($day)));

        $sales = $this->sales->listSalesBetween($branchId, $from, $to);
        $returns = $this->sales->listReturnsBetween($branchId, $from, $to);
        $payments = $this->customers->listPaymentsBetween($branchId, $from, $to);
        $supplierMoney = $this->purchasing->listSupplierMoneyBetween($branchId, $from, $to);
        $entries = $this->repo->listEntriesBetween($branchId, $from, $to);

        $money = static function (array $rows): array {
            $out = [];
            foreach ($rows as $r) {
                if ($r['amount'] > 0) {
                    $out[] = ['method' => $r['method'] ?? 'CASH', 'amount' => $r['amount']];
                }
            }
            return $out;
        };
        $ofKind = static fn (string $kind): array => array_values(array_filter($entries, static fn (array $e) => $e['kind'] === $kind));
        $sumKind = static fn (string $kind): int => (int) array_sum(array_map(static fn (array $e) => $e['amount'], $ofKind($kind)));

        $salePayments = [];
        foreach ($sales as $s) {
            foreach ($s['payments'] as $p) {
                $salePayments[] = $p;
            }
        }
        $input = [
            'salePayments' => $money($salePayments),
            'saleRefunds' => $money(array_map(static fn (array $r) => ['method' => $r['refundMethod'], 'amount' => $r['cashRefund']], $returns)),
            'customerPayments' => $money(array_map(static fn (array $p) => ['method' => $p['method'] ?? null, 'amount' => -$p['amount']], $payments)),
            'supplierPayments' => $money(array_map(
                static fn (array $p) => ['method' => $p['method'] ?? null, 'amount' => -$p['amount']],
                array_values(array_filter($supplierMoney, static fn (array $p) => $p['type'] === 'PAYMENT')),
            )),
            'supplierRefunds' => $money(array_values(array_filter($supplierMoney, static fn (array $p) => $p['type'] === 'REFUND'))),
            'expenses' => $money($ofKind('EXPENSE')),
            'cashIn' => $sumKind('CASH_IN'),
            'cashOut' => $sumKind('CASH_OUT'),
        ];
        $summary = CashBook::summarize($last['countedCash'] ?? 0, $input);

        $view = ['date' => $day] + $summary;
        $closing = $this->repo->findClosingByDate($branchId, $day);
        if ($closing !== null) {
            $view['closing'] = $closing;
            $view['changedSinceClose'] = !self::sameFigures($summary, $closing['summary']);
        }
        return $view;
    }

    /**
     * @param array<string, mixed> $a
     * @param array<string, mixed> $b
     */
    private static function sameFigures(array $a, array $b): bool
    {
        if ($a['openingCash'] !== $b['openingCash'] || $a['expectedCash'] !== $b['expectedCash']) {
            return false;
        }
        foreach ($a['totals'] as $key => $value) {
            if ($value !== ($b['totals'][$key] ?? null)) {
                return false;
            }
        }
        foreach (CashBook::METHODS as $m) {
            if ($a['byMethod'][$m]['in'] !== ($b['byMethod'][$m]['in'] ?? null) || $a['byMethod'][$m]['out'] !== ($b['byMethod'][$m]['out'] ?? null)) {
                return false;
            }
        }
        return true;
    }
}
