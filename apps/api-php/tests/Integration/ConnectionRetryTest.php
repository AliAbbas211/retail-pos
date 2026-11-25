<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use PHPUnit\Framework\TestCase;
use Tests\Support\MariaDbServer;

/** Shared hosting sometimes refuses a new connection for a moment ("2002 Operation not permitted"); we wait and try again. */
final class ConnectionRetryTest extends TestCase
{
    /** @var list<float> */
    private array $slept = [];
    private int $attempts = 0;

    protected function setUp(): void
    {
        $this->slept = [];
        $this->attempts = 0;
    }

    /** @param list<int> $failWith error codes to fail with, one per attempt, before connecting for real */
    private function database(array $failWith): Database
    {
        $p = MariaDbServer::params();
        $connector = function (string $dsn, string $user, string $pass, array $options) use ($failWith): \PDO {
            $code = $failWith[$this->attempts] ?? null;
            $this->attempts++;
            if ($code !== null) {
                throw new \PDOException("SQLSTATE[HY000] [$code] simulated", $code);
            }
            return new \PDO($dsn, $user, $pass, $options);
        };
        $sleep = function (float $seconds): void {
            $this->slept[] = $seconds;
        };
        return new Database($p['host'], $p['port'], '', $p['user'], $p['pass'], $connector, $sleep);
    }

    public function testATemporaryRefusalIsRetriedUntilItWorks(): void
    {
        $db = $this->database([2002, 2002]);
        $this->assertSame(1, (int) $db->value('SELECT 1'));
        $this->assertSame(3, $this->attempts);
        $this->assertCount(2, $this->slept);
        $this->assertGreaterThan($this->slept[0], $this->slept[1], 'waits longer each time');
    }

    public function testAHealthyConnectionDoesNotWaitAtAll(): void
    {
        $db = $this->database([]);
        $db->value('SELECT 1');
        $this->assertSame(1, $this->attempts);
        $this->assertSame([], $this->slept);
    }

    public function testItGivesUpAfterAFewTriesAndShowsTheRealError(): void
    {
        $db = $this->database([2002, 2002, 2002, 2002, 2002, 2002, 2002]);
        try {
            $db->value('SELECT 1');
            $this->fail('should have thrown');
        } catch (\PDOException $e) {
            $this->assertSame(2002, $e->getCode());
        }
        $this->assertSame(5, $this->attempts);
        $this->assertCount(4, $this->slept);
        $this->assertLessThan(6.0, array_sum($this->slept), 'never hangs a request for long');
    }

    public function testAWrongPasswordIsNotRetried(): void
    {
        $db = $this->database([1045]);
        try {
            $db->value('SELECT 1');
            $this->fail('should have thrown');
        } catch (\PDOException $e) {
            $this->assertSame(1045, $e->getCode());
        }
        $this->assertSame(1, $this->attempts);
        $this->assertSame([], $this->slept);
    }

    public function testTheErrorNumberIsAlsoReadFromTheMessageWhenTheCodeIsSqlstateText(): void
    {
        $p = MariaDbServer::params();
        $calls = 0;
        $connector = function (string $dsn, string $user, string $pass, array $options) use (&$calls): \PDO {
            if ($calls++ === 0) {
                $e = new \PDOException('SQLSTATE[HY000] [2002] Operation not permitted');
                (new \ReflectionProperty(\Exception::class, 'code'))->setValue($e, 'HY000');
                throw $e;
            }
            return new \PDO($dsn, $user, $pass, $options);
        };
        $db = new Database($p['host'], $p['port'], '', $p['user'], $p['pass'], $connector, static function (float $s): void {
        });
        $this->assertSame(1, (int) $db->value('SELECT 1'));
        $this->assertSame(2, $calls);
    }

    /** @dataProvider temporaryCodes */
    public function testOtherTemporaryServerStatesAreRetriedToo(int $code): void
    {
        $db = $this->database([$code]);
        $db->value('SELECT 1');
        $this->assertSame(2, $this->attempts);
    }

    /** @return array<string, array{int}> */
    public static function temporaryCodes(): array
    {
        return ['cannot connect' => [2002], 'server gone away' => [2006], 'lost connection' => [2013], 'too many connections' => [1040], 'user connection limit' => [1203]];
    }
}
