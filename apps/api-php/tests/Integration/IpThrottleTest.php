<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Domain\DomainError;
use App\Security\IpThrottle;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

/** The IP-wide throttle shared by staff login and customer login (AuthService/CustomerAuthService). */
final class IpThrottleTest extends TestCase
{
    private static Database $db;
    private \stdClass $clock;
    private IpThrottle $throttle;

    public static function setUpBeforeClass(): void
    {
        self::$db = TestDatabase::create();
    }

    protected function setUp(): void
    {
        TestDatabase::reset(self::$db);
        $this->clock = new \stdClass();
        $this->clock->now = new \DateTimeImmutable('2026-11-01T10:00:00Z');
        $this->throttle = new IpThrottle(self::$db, fn () => $this->clock->now);
    }

    public function testAnIpWithNoHistoryIsNeverLocked(): void
    {
        $this->throttle->assertNotLocked('1.2.3.4');
        $this->addToAssertionCount(1);
    }

    public function testLocksAnIpFor15MinutesAfter20FailuresEvenAcrossDifferentAccounts(): void
    {
        for ($i = 0; $i < 19; $i++) {
            $this->throttle->assertNotLocked('9.9.9.9');
            $this->throttle->recordFailure('9.9.9.9');
        }
        // Still under the threshold.
        $this->throttle->assertNotLocked('9.9.9.9');

        $this->throttle->recordFailure('9.9.9.9');
        try {
            $this->throttle->assertNotLocked('9.9.9.9');
            $this->fail('expected TOO_MANY_ATTEMPTS');
        } catch (DomainError $e) {
            $this->assertSame('TOO_MANY_ATTEMPTS', $e->errorCode);
        }

        // A different IP is unaffected.
        $this->throttle->assertNotLocked('1.1.1.1');

        $this->clock->now = $this->clock->now->modify('+14 minutes');
        $this->expectException(DomainError::class);
        $this->throttle->assertNotLocked('9.9.9.9');
    }

    public function testUnlocksAfter15MinutesAndASuccessResetsTheCount(): void
    {
        for ($i = 0; $i < 20; $i++) {
            $this->throttle->recordFailure('5.5.5.5');
        }
        $this->clock->now = $this->clock->now->modify('+16 minutes');
        $this->throttle->assertNotLocked('5.5.5.5');
        $this->addToAssertionCount(1);

        for ($i = 0; $i < 10; $i++) {
            $this->throttle->recordFailure('5.5.5.5');
        }
        $this->throttle->recordSuccess('5.5.5.5');
        for ($i = 0; $i < 10; $i++) {
            $this->throttle->recordFailure('5.5.5.5');
        }
        // Only 10 since the reset, still under the 20 threshold.
        $this->throttle->assertNotLocked('5.5.5.5');
        $this->addToAssertionCount(1);
    }
}
