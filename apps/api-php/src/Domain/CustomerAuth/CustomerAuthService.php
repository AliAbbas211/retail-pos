<?php
declare(strict_types=1);

namespace App\Domain\CustomerAuth;

use App\Db\Database;
use App\Db\UniqueViolation;
use App\Domain\Customers\CustomerRepository;
use App\Domain\DomainError;
use App\Security\IpThrottle;
use App\Support\Iso;
use App\Support\Uuid;

/**
 * Customer self-service registration + login for the ordering app, separate from staff auth
 * (apps/api-php/src/Domain/Auth/AuthService.php). Same behaviour as apps/api/src/customer-auth/service.ts.
 */
final class CustomerAuthService
{
    private const MIN_PASSWORD_LENGTH = 8;
    private const MAX_FAILED_ATTEMPTS = 5;
    private const LOCK_MINUTES = 15;

    private static ?string $dummyHash = null;

    private readonly CustomerAccountRepository $accounts;
    private readonly CustomerRepository $customers;
    private readonly IpThrottle $ipThrottle;

    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(private readonly Database $db, private readonly \Closure $now)
    {
        $this->accounts = new CustomerAccountRepository($db);
        $this->customers = new CustomerRepository($db);
        $this->ipThrottle = new IpThrottle($db, $now);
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

        // `branchId` is a "shop code" the customer types in themselves (see apps/customer register.tsx),
        // not derived server-side -- so a typo or a made-up code must be rejected here, before it can
        // create an orphaned account/customer row under a branch that doesn't exist.
        if ($this->db->one('SELECT id FROM branches WHERE id = ?', [$branchId]) === null) {
            throw new DomainError('BRANCH_NOT_FOUND');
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
                    'failedAttempts' => 0,
                    'lockedUntil' => null,
                ];
                $this->accounts->insert($account);
                return self::view($account);
            });
        } catch (UniqueViolation) {
            throw new DomainError('PHONE_TAKEN');
        }
    }

    /** @return array<string, mixed> the account without its password hash */
    public function login(string $phone, string $password, string $ip = 'unknown'): array
    {
        $this->ipThrottle->assertNotLocked($ip);

        $account = $this->accounts->findByPhone(self::normalizePhone($phone));
        if ($account === null) {
            // Still spend the hashing time so an attacker cannot tell which phones are registered.
            password_verify($password, self::dummyHash());
            $this->ipThrottle->recordFailure($ip);
            throw new DomainError('INVALID_CREDENTIALS');
        }

        $now = ($this->now)();
        if ($account['lockedUntil'] !== null && new \DateTimeImmutable($account['lockedUntil']) > $now) {
            // Still counts towards the IP throttle -- an attacker who locked several accounts and
            // keeps hammering them is exactly the pattern it should also catch.
            $this->ipThrottle->recordFailure($ip);
            throw new DomainError('ACCOUNT_LOCKED');
        }

        if (!password_verify($password, $account['passwordHash'])) {
            $failed = $account['failedAttempts'] + 1;
            if ($failed >= self::MAX_FAILED_ATTEMPTS) {
                $account['failedAttempts'] = 0;
                $account['lockedUntil'] = Iso::fromDate($now->modify('+' . self::LOCK_MINUTES . ' minutes'));
            } else {
                $account['failedAttempts'] = $failed;
            }
            $this->accounts->save($account);
            $this->ipThrottle->recordFailure($ip);
            throw new DomainError('INVALID_CREDENTIALS');
        }

        $account['failedAttempts'] = 0;
        $account['lockedUntil'] = null;
        $this->accounts->save($account);
        $this->ipThrottle->recordSuccess($ip);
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
        unset($view['passwordHash'], $view['failedAttempts'], $view['lockedUntil']);
        return $view;
    }

    private static function dummyHash(): string
    {
        return self::$dummyHash ??= password_hash('not-a-real-password', PASSWORD_DEFAULT);
    }
}
