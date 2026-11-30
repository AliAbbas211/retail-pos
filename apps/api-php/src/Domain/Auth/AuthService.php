<?php
declare(strict_types=1);

namespace App\Domain\Auth;

use App\Db\Database;
use App\Db\UniqueViolation;
use App\Domain\DomainError;
use App\Security\IpThrottle;
use App\Support\Iso;
use App\Support\Uuid;

final class AuthService
{
    private const MAX_FAILED_ATTEMPTS = 5;
    private const LOCK_MINUTES = 15;
    private const MIN_PASSWORD_LENGTH = 8;
    private const ROLES = ['OWNER', 'MANAGER', 'CASHIER'];

    private static ?string $dummyHash = null;

    private readonly UserRepository $users;
    private readonly IpThrottle $ipThrottle;

    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(private readonly Database $db, private readonly \Closure $now)
    {
        $this->users = new UserRepository($db);
        $this->ipThrottle = new IpThrottle($db, $now);
    }

    private static function normalize(string $identifier): string
    {
        return mb_strtolower(trim($identifier));
    }

    /**
     * @param array<string, mixed> $user ['branchId' not included]: name, identifier, password, role, maxDiscountPercent?
     * @return array<string, mixed> the user without secrets
     */
    public function createUser(string $branchId, array $user): array
    {
        $errors = [];
        if (trim((string) ($user['name'] ?? '')) === '') {
            $errors[] = 'NAME_REQUIRED';
        }
        $identifier = self::normalize((string) ($user['identifier'] ?? ''));
        if ($identifier === '') {
            $errors[] = 'IDENTIFIER_REQUIRED';
        }
        $password = (string) ($user['password'] ?? '');
        if (mb_strlen($password) < self::MIN_PASSWORD_LENGTH) {
            $errors[] = 'WEAK_PASSWORD';
        }
        if (!in_array($user['role'] ?? null, self::ROLES, true)) {
            $errors[] = 'ROLE_INVALID';
        }
        $max = $user['maxDiscountPercent'] ?? null;
        if ($max !== null && !(is_numeric($max) && $max >= 0 && $max <= 100)) {
            $errors[] = 'DISCOUNT_LIMIT_INVALID';
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }

        $record = [
            'id' => Uuid::v4(),
            'branchId' => $branchId,
            'name' => trim((string) $user['name']),
            'identifier' => $identifier,
            // Slow on purpose (that is what makes stolen hashes hard to crack), so done before the transaction.
            'passwordHash' => password_hash($password, PASSWORD_DEFAULT),
            'role' => $user['role'],
            'maxDiscountPercent' => $max === null ? null : (float) $max,
            'isActive' => true,
            'failedAttempts' => 0,
            'lockedUntil' => null,
            'createdAt' => Iso::fromDate(($this->now)()),
        ];
        try {
            $this->db->transaction(function () use ($identifier, $record) {
                if ($this->users->findByIdentifier($identifier) !== null) {
                    throw new DomainError('IDENTIFIER_TAKEN');
                }
                $this->users->insert($record);
            });
        } catch (UniqueViolation) {
            throw new DomainError('IDENTIFIER_TAKEN');
        }
        return self::view($record);
    }

    /** @return array<string, mixed> */
    public function login(string $identifier, string $password, string $ip = 'unknown'): array
    {
        // IP-wide check first: a per-account lockout alone doesn't stop one attacker spraying
        // many different identifiers from the same IP.
        $this->ipThrottle->assertNotLocked($ip);

        $user = $this->users->findByIdentifier(self::normalize($identifier));
        if ($user === null || !$user['isActive']) {
            // Still spend the hashing time so an attacker cannot tell which logins exist.
            password_verify($password, self::dummyHash());
            $this->ipThrottle->recordFailure($ip);
            throw new DomainError('INVALID_CREDENTIALS');
        }
        $now = ($this->now)();
        if ($user['lockedUntil'] !== null && new \DateTimeImmutable($user['lockedUntil']) > $now) {
            // Still counts towards the IP throttle -- an attacker who locked several accounts and
            // keeps hammering them is exactly the pattern it should also catch.
            $this->ipThrottle->recordFailure($ip);
            throw new DomainError('ACCOUNT_LOCKED');
        }

        if (!password_verify($password, $user['passwordHash'])) {
            $failed = $user['failedAttempts'] + 1;
            if ($failed >= self::MAX_FAILED_ATTEMPTS) {
                $user['failedAttempts'] = 0;
                $user['lockedUntil'] = Iso::fromDate($now->modify('+' . self::LOCK_MINUTES . ' minutes'));
            } else {
                $user['failedAttempts'] = $failed;
            }
            $this->users->save($user);
            $this->ipThrottle->recordFailure($ip);
            throw new DomainError('INVALID_CREDENTIALS');
        }

        $user['failedAttempts'] = 0;
        $user['lockedUntil'] = null;
        $this->users->save($user);
        $this->ipThrottle->recordSuccess($ip);
        return self::view($user);
    }

    /** Used on every request, so a deactivated person loses access at once. @return array<string, mixed>|null */
    public function findActive(string $id): ?array
    {
        $user = $this->users->findById($id);
        return $user !== null && $user['isActive'] ? self::view($user) : null;
    }

    /** @return list<array<string, mixed>> */
    public function listUsers(string $branchId): array
    {
        return array_map([self::class, 'view'], $this->users->listByBranch($branchId));
    }

    /** @return array<string, mixed> */
    public function setActive(string $branchId, string $id, bool $isActive): array
    {
        return $this->db->transaction(function () use ($branchId, $id, $isActive) {
            $user = $this->users->findById($id);
            if ($user === null || $user['branchId'] !== $branchId) {
                throw new DomainError('NOT_FOUND');
            }
            $user['isActive'] = $isActive;
            $this->users->save($user);
            return self::view($user);
        });
    }

    /** @param array<string, mixed> $u @return array<string, mixed> */
    public static function view(array $u): array
    {
        $view = [
            'id' => $u['id'],
            'branchId' => $u['branchId'],
            'name' => $u['name'],
            'identifier' => $u['identifier'],
            'role' => $u['role'],
            'isActive' => $u['isActive'],
            'createdAt' => $u['createdAt'],
        ];
        if (($u['maxDiscountPercent'] ?? null) !== null) {
            $view['maxDiscountPercent'] = $u['maxDiscountPercent'];
        }
        return $view;
    }

    private static function dummyHash(): string
    {
        return self::$dummyHash ??= password_hash('not-a-real-password', PASSWORD_DEFAULT);
    }
}
