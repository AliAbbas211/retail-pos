<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Domain\Customers\CustomerService;
use App\Domain\CustomerAuth\CustomerAuthService;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

/** Port of apps/api/test/customer-auth.service.test.ts: same registration, login and lockout rules on MySQL/PHP. */
final class CustomerAuthServiceTest extends TestCase
{
    private const BRANCH = 'branch-1';
    private static Database $db;
    private \stdClass $clock;
    private CustomerService $customers;
    private CustomerAuthService $customerAuth;

    public static function setUpBeforeClass(): void
    {
        self::$db = TestDatabase::create();
    }

    protected function setUp(): void
    {
        TestDatabase::reset(self::$db);
        self::$db->run('INSERT INTO branches (id, name) VALUES (?, ?)', [self::BRANCH, self::BRANCH]);
        $this->clock = new \stdClass();
        $this->clock->now = new \DateTimeImmutable('2026-11-01T10:00:00Z');
        $now = fn () => $this->clock->now;
        $this->customers = new CustomerService(self::$db, $now);
        $this->customerAuth = new CustomerAuthService(self::$db, $now);
    }

    /** @param array<string, mixed> $over @return array<string, mixed> */
    private function register(array $over = []): array
    {
        return $this->customerAuth->register(self::BRANCH, array_merge(
            ['name' => 'Bilal Khan', 'phone' => '0333-1234567', 'password' => 'secret123'],
            $over,
        ));
    }

    public function testCreatesAnAccountAndAMatchingCustomerWithoutLeakingThePasswordHash(): void
    {
        $account = $this->register();
        $this->assertArrayNotHasKey('passwordHash', $account);
        $this->assertSame(self::BRANCH, $account['branchId']);
        $this->assertSame('0333-1234567', $account['phone']);
        $customer = $this->customers->getCustomer(self::BRANCH, $account['customerId']);
        $this->assertSame('Bilal Khan', $customer['name']);
    }

    public function testLinksToAnExistingWalkInCustomerWithTheSamePhoneInsteadOfDuplicating(): void
    {
        $existing = $this->customers->createCustomer(self::BRANCH, ['name' => 'Bilal Khan (shop entry)', 'phone' => '0333-9999999']);
        $account = $this->register(['phone' => '0333-9999999']);
        $this->assertSame($existing['id'], $account['customerId']);
    }

    public function testRejectsBadInput(): void
    {
        try {
            $this->register(['name' => '  ']);
            $this->fail('expected VALIDATION_FAILED');
        } catch (\App\Domain\DomainError $e) {
            $this->assertSame('VALIDATION_FAILED', $e->errorCode);
            $this->assertSame(['NAME_REQUIRED'], $e->details);
        }
    }

    public function testRefusesRegistrationUnderAShopCodeThatDoesntExist(): void
    {
        try {
            $this->customerAuth->register('not-a-real-branch', ['name' => 'Someone', 'phone' => '0300-9998888', 'password' => 'secret123']);
            $this->fail('expected BRANCH_NOT_FOUND');
        } catch (\App\Domain\DomainError $e) {
            $this->assertSame('BRANCH_NOT_FOUND', $e->errorCode);
        }
    }

    public function testRefusesAPhoneAlreadyRegistered(): void
    {
        $this->register();
        try {
            $this->register(['name' => 'Someone Else']);
            $this->fail('expected PHONE_TAKEN');
        } catch (\App\Domain\DomainError $e) {
            $this->assertSame('PHONE_TAKEN', $e->errorCode);
        }
    }

    public function testLogsInWithTheRightPhoneAndPassword(): void
    {
        $account = $this->register();
        $logged = $this->customerAuth->login('0333-1234567', 'secret123');
        $this->assertSame($account['id'], $logged['id']);
    }

    public function testRejectsAWrongPasswordOrAnUnregisteredPhone(): void
    {
        $this->register();
        try {
            $this->customerAuth->login('0333-1234567', 'wrongpass');
            $this->fail('expected INVALID_CREDENTIALS');
        } catch (\App\Domain\DomainError $e) {
            $this->assertSame('INVALID_CREDENTIALS', $e->errorCode);
        }
        try {
            $this->customerAuth->login('0300-0000000', 'secret123');
            $this->fail('expected INVALID_CREDENTIALS');
        } catch (\App\Domain\DomainError $e) {
            $this->assertSame('INVALID_CREDENTIALS', $e->errorCode);
        }
    }

    public function testLocksTheAccountFor15MinutesAfter5WrongPasswords(): void
    {
        $this->register();
        for ($i = 0; $i < 5; $i++) {
            try {
                $this->customerAuth->login('0333-1234567', 'wrong');
            } catch (\App\Domain\DomainError) {
            }
        }
        try {
            $this->customerAuth->login('0333-1234567', 'secret123');
            $this->fail('expected ACCOUNT_LOCKED');
        } catch (\App\Domain\DomainError $e) {
            $this->assertSame('ACCOUNT_LOCKED', $e->errorCode);
        }

        $this->clock->now = $this->clock->now->modify('+14 minutes');
        try {
            $this->customerAuth->login('0333-1234567', 'secret123');
            $this->fail('expected ACCOUNT_LOCKED');
        } catch (\App\Domain\DomainError $e) {
            $this->assertSame('ACCOUNT_LOCKED', $e->errorCode);
        }

        $this->clock->now = $this->clock->now->modify('+2 minutes');
        $this->assertNotEmpty($this->customerAuth->login('0333-1234567', 'secret123'));
    }

    public function testASuccessfulLoginResetsTheFailureCount(): void
    {
        $this->register();
        for ($i = 0; $i < 4; $i++) {
            try {
                $this->customerAuth->login('0333-1234567', 'wrong');
            } catch (\App\Domain\DomainError) {
            }
        }
        $this->customerAuth->login('0333-1234567', 'secret123');
        for ($i = 0; $i < 4; $i++) {
            try {
                $this->customerAuth->login('0333-1234567', 'wrong');
            } catch (\App\Domain\DomainError) {
            }
        }
        $this->assertNotEmpty($this->customerAuth->login('0333-1234567', 'secret123'));
    }

    public function testNeverLeaksTheLockoutBookkeepingInTheAccountView(): void
    {
        $account = $this->register();
        $this->assertArrayNotHasKey('failedAttempts', $account);
        $this->assertArrayNotHasKey('lockedUntil', $account);
        $found = $this->customerAuth->findById($account['id']);
        $this->assertArrayNotHasKey('failedAttempts', $found);
        $this->assertArrayNotHasKey('lockedUntil', $found);
    }

    public function testFindByIdReturnsTheAccountForAValidIdAndNullOtherwise(): void
    {
        $account = $this->register();
        $this->assertSame('0333-1234567', $this->customerAuth->findById($account['id'])['phone']);
        $this->assertNull($this->customerAuth->findById('nope'));
    }

    public function testLocksTheIpAfter20FailedLoginsEvenAcrossDifferentPhones(): void
    {
        $this->register();
        $this->register(['name' => 'Someone Else', 'phone' => '0300-1112222']);
        // Spraying different (wrong) phones from one IP -- per-account lockout alone wouldn't catch this.
        for ($i = 0; $i < 20; $i++) {
            try {
                $this->customerAuth->login($i % 2 === 0 ? '0333-1234567' : '0300-1112222', 'wrong', '7.7.7.7');
            } catch (\App\Domain\DomainError) {
            }
        }
        try {
            $this->customerAuth->login('0333-1234567', 'secret123', '7.7.7.7');
            $this->fail('expected TOO_MANY_ATTEMPTS');
        } catch (\App\Domain\DomainError $e) {
            $this->assertSame('TOO_MANY_ATTEMPTS', $e->errorCode);
        }
        // The lock is IP-scoped: a different IP isn't stopped by it (the account itself is separately
        // locked by now too, from the same spray, so it still can't log in -- just not for THIS reason).
        try {
            $this->customerAuth->login('0333-1234567', 'secret123', '8.8.8.8');
            $this->fail('expected ACCOUNT_LOCKED');
        } catch (\App\Domain\DomainError $e) {
            $this->assertSame('ACCOUNT_LOCKED', $e->errorCode);
        }
    }
}
