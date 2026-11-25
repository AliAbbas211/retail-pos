<?php
declare(strict_types=1);

namespace App\Domain\CustomerAuth;

use App\Db\Database;
use App\Db\UniqueViolation;
use App\Domain\Customers\CustomerRepository;
use App\Domain\DomainError;
use App\Support\Iso;
use App\Support\Uuid;

/**
 * Customer self-service registration + login for the ordering app, separate from staff auth
 * (apps/api-php/src/Domain/Auth/AuthService.php). Same behaviour as apps/api/src/customer-auth/service.ts.
 */
final class CustomerAuthService
{
    private const MIN_PASSWORD_LENGTH = 8;

    private static ?string $dummyHash = null;

    private readonly CustomerAccountRepository $accounts;
    private readonly CustomerRepository $customers;

    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(private readonly Database $db, private readonly \Closure $now)
    {
        $this->accounts = new CustomerAccountRepository($db);
        $this->customers = new CustomerRepository($db);
    }

    private static function normalizePhone(string $phone): string
    {
        return trim($phone);
    }

    /**
     * Reuses an existing walk-in customer found by phone in this branch instead of duplicating it.
     * @param array<string, mixed> $input name, phone, password
     * @return array<string, mixed> the account without its password hash
     */
    public function register(string $branchId, array $input): array
    {
        $errors = [];
        if (trim((string) ($input['name'] ?? '')) === '') {
            $errors[] = 'NAME_REQUIRED';
        }
        $phone = self::normalizePhone((string) ($input['phone'] ?? ''));
        if ($phone === '') {
            $errors[] = 'PHONE_REQUIRED';
        }
        $password = (string) ($input['password'] ?? '');
        if (mb_strlen($password) < self::MIN_PASSWORD_LENGTH) {
            $errors[] = 'WEAK_PASSWORD';
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }

        // Slow on purpose, so done before the transaction (same reasoning as AuthService::createUser).
        $passwordHash = password_hash($password, PASSWORD_DEFAULT);

        try {
            return $this->db->transaction(function () use ($branchId, $input, $phone, $passwordHash) {
                if ($this->accounts->findByPhone($phone) !== null) {
                    throw new DomainError('PHONE_TAKEN');
                }
                $customer = $this->customers->findCustomerByPhone($branchId, $phone);
                if ($customer === null) {
                    $customer = [
                        'id' => Uuid::v4(),
                        'branchId' => $branchId,
                        'name' => trim((string) $input['name']),
                        'phone' => $phone,
                        'createdAt' => Iso::fromDate(($this->now)()),
                    ];
                    $this->customers->insertCustomer($customer);
                }
                $account = [
                    'id' => Uuid::v4(),
                    'branchId' => $branchId,
                    'customerId' => $customer['id'],
                    'phone' => $phone,
                    'passwordHash' => $passwordHash,
                    'createdAt' => Iso::fromDate(($this->now)()),
                ];
                $this->accounts->insert($account);
                return self::view($account);
            });
        } catch (UniqueViolation) {
            throw new DomainError('PHONE_TAKEN');
        }
    }

    /** @return array<string, mixed> the account without its password hash */
    public function login(string $phone, string $password): array
    {
        $account = $this->accounts->findByPhone(self::normalizePhone($phone));
        if ($account === null) {
            // Still spend the hashing time so an attacker cannot tell which phones are registered.
            password_verify($password, self::dummyHash());
            throw new DomainError('INVALID_CREDENTIALS');
        }
        if (!password_verify($password, $account['passwordHash'])) {
            throw new DomainError('INVALID_CREDENTIALS');
        }
        return self::view($account);
    }

    /** @return array<string, mixed>|null the account without its password hash */
    public function findById(string $id): ?array
    {
        $account = $this->accounts->findById($id);
        return $account === null ? null : self::view($account);
    }

    /** @param array<string, mixed> $a @return array<string, mixed> */
    private static function view(array $a): array
    {
        $view = $a;
        unset($view['passwordHash']);
        return $view;
    }

    private static function dummyHash(): string
    {
        return self::$dummyHash ??= password_hash('not-a-real-password', PASSWORD_DEFAULT);
    }
}
