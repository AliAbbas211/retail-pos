<?php
declare(strict_types=1);

namespace App\Domain\Customers;

use App\Core\Money;
use App\Db\Database;
use App\Db\UniqueViolation;
use App\Domain\DomainError;
use App\Support\Iso;
use App\Support\Uuid;

final class CustomerService
{
    public const PAYMENT_METHODS = ['CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER'];

    private readonly CustomerRepository $repo;

    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(private readonly Database $db, private readonly \Closure $now)
    {
        $this->repo = new CustomerRepository($db);
    }

    /**
     * @param array{name: string, phone: string, creditLimit?: int|float} $input
     * @return array<string, mixed>
     */
    public function createCustomer(string $branchId, array $input): array
    {
        $errors = [];
        if (trim($input['name']) === '') {
            $errors[] = 'NAME_REQUIRED';
        }
        if (trim($input['phone']) === '') {
            $errors[] = 'PHONE_REQUIRED';
        }
        if (array_key_exists('creditLimit', $input) && !(Money::isWhole($input['creditLimit']) && $input['creditLimit'] >= 0)) {
            $errors[] = 'CREDIT_LIMIT_INVALID';
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }

        $phone = trim($input['phone']);
        try {
            return $this->db->transaction(function () use ($branchId, $input, $phone) {
                if ($this->repo->findCustomerByPhone($branchId, $phone) !== null) {
                    throw new DomainError('PHONE_TAKEN');
                }
                $record = ['id' => Uuid::v4(), 'branchId' => $branchId, 'name' => trim($input['name']), 'phone' => $phone, 'createdAt' => Iso::fromDate(($this->now)())];
                if (array_key_exists('creditLimit', $input)) {
                    $record['creditLimit'] = (int) $input['creditLimit'];
                }
                $this->repo->insertCustomer($record);
                return $this->view($record);
            });
        } catch (UniqueViolation) {
            throw new DomainError('PHONE_TAKEN');
        }
    }

    /** @return array<string, mixed> */
    public function getCustomer(string $branchId, string $id): array
    {
        return $this->view($this->mustFind($branchId, $id));
    }

    /** @param array{search?: string} $filter @return list<array<string, mixed>> */
    public function listCustomers(string $branchId, array $filter): array
    {
        $search = isset($filter['search']) ? mb_strtolower(trim($filter['search'])) : '';
        $views = [];
        foreach ($this->repo->listCustomers($branchId) as $c) {
            if ($search === '' || str_contains(mb_strtolower($c['name']), $search) || str_contains($c['phone'], $search)) {
                $views[] = $this->view($c);
            }
        }
        usort($views, static fn (array $a, array $b) => strcmp(mb_strtolower($a['name']), mb_strtolower($b['name'])));
        return $views;
    }

    /** Ledger oldest first, each row with the running balance after it. @return list<array<string, mixed>> */
    public function ledger(string $branchId, string $id): array
    {
        $this->mustFind($branchId, $id);
        $running = 0;
        return array_map(static function (array $e) use (&$running) {
            $running += $e['amount'];
            return $e + ['balance' => $running];
        }, $this->repo->listLedger($branchId, $id));
    }

    /** "Paisay lo": the customer pays back some or all of what they owe. @return array<string, mixed> */
    public function receivePayment(string $branchId, string $id, mixed $amount, string $method, ?string $clientId = null): array
    {
        return $this->takePayment($branchId, $id, $amount, $method, $clientId)['customer'];
    }

    /**
     * Same as receivePayment, and says whether the payment was new. With a `$clientId` (the phone's own id) the same payment
     * sent twice is taken once: the second time nothing is written and `created` is false.
     * @return array{customer: array<string, mixed>, created: bool}
     */
    public function takePayment(string $branchId, string $id, mixed $amount, string $method, ?string $clientId = null): array
    {
        if (!is_int($amount) && !(is_float($amount) && Money::isWhole($amount)) || $amount <= 0 || !in_array($method, self::PAYMENT_METHODS, true)) {
            throw new DomainError('PAYMENT_INVALID');
        }
        if ($clientId !== null && (trim($clientId) === '' || mb_strlen($clientId) > 100)) {
            throw new DomainError('VALIDATION_FAILED', ['CLIENT_ID_INVALID']);
        }
        $amount = (int) $amount;
        $attempt = fn () => $this->db->transaction(function () use ($branchId, $id, $amount, $method, $clientId) {
            // Lock the customer so two payments at once cannot both be taken from the same balance.
            $customer = $this->repo->findCustomerForUpdate($branchId, $id);
            if ($customer === null) {
                throw new DomainError('NOT_FOUND');
            }
            if ($clientId !== null && $this->repo->findLedgerByClientId($branchId, $clientId) !== null) {
                return ['customer' => $this->view($customer), 'created' => false];
            }
            if ($amount > $this->repo->udhaarBalance($branchId, $id)) {
                throw new DomainError('PAYMENT_EXCEEDS_BALANCE');
            }
            $entry = [
                'id' => Uuid::v4(),
                'branchId' => $branchId,
                'customerId' => $id,
                'type' => 'PAYMENT',
                'amount' => -$amount,
                'method' => $method,
                'createdAt' => Iso::fromDate(($this->now)()),
            ];
            if ($clientId !== null) {
                $entry['clientId'] = $clientId;
            }
            $this->repo->insertLedger($entry);
            return ['customer' => $this->view($customer), 'created' => true];
        });
        try {
            return $attempt();
        } catch (UniqueViolation $e) {
            // Two copies of the same payment arrived at the same moment: the database let only one in, the other is a repeat.
            if ($clientId === null) {
                throw $e;
            }
            return $attempt();
        }
    }

    /**
     * Customers by id (all of them when `$ids` is null), with udhaar balance and points; used by sync pull.
     * @param list<string>|null $ids @return list<array<string, mixed>>
     */
    public function viewsOf(string $branchId, ?array $ids = null): array
    {
        $wanted = $ids === null ? null : array_flip($ids);
        $views = [];
        foreach ($this->repo->listCustomers($branchId) as $c) {
            if ($wanted === null || isset($wanted[$c['id']])) {
                $views[] = $this->view($c);
            }
        }
        return $views;
    }

    /** @return array<string, mixed> */
    private function mustFind(string $branchId, string $id): array
    {
        $c = $this->repo->findCustomer($branchId, $id);
        if ($c === null) {
            throw new DomainError('NOT_FOUND');
        }
        return $c;
    }

    /** @param array<string, mixed> $c @return array<string, mixed> */
    private function view(array $c): array
    {
        return $c + [
            'udhaarBalance' => $this->repo->udhaarBalance($c['branchId'], $c['id']),
            'points' => $this->repo->pointsBalance($c['branchId'], $c['id']),
        ];
    }
}
