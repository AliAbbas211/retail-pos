<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Db\UniqueViolation;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

final class DatabaseTest extends TestCase
{
    private static Database $db;

    public static function setUpBeforeClass(): void
    {
        self::$db = TestDatabase::create();
    }

    protected function setUp(): void
    {
        TestDatabase::reset(self::$db);
    }

    private function branchCount(): int
    {
        return (int) self::$db->value('SELECT COUNT(*) FROM branches');
    }

    public function testATransactionIsSavedWhenItFinishesAndReturnsTheResult(): void
    {
        $result = self::$db->transaction(function (Database $db) {
            $db->run('INSERT INTO branches (id, name) VALUES (?, ?)', ['b1', 'Main']);
            return 'done';
        });
        $this->assertSame('done', $result);
        $this->assertSame(1, $this->branchCount());
    }

    public function testEverythingIsUndoneWhenSomethingFailsHalfWay(): void
    {
        try {
            self::$db->transaction(function (Database $db) {
                $db->run('INSERT INTO branches (id, name) VALUES (?, ?)', ['b1', 'Main']);
                $db->run('INSERT INTO branches (id, name) VALUES (?, ?)', ['b2', 'Second']);
                throw new \RuntimeException('boom');
            });
            $this->fail('the error must reach the caller');
        } catch (\RuntimeException $e) {
            $this->assertSame('boom', $e->getMessage());
        }
        $this->assertSame(0, $this->branchCount());
    }

    public function testADuplicateReportsWhichRuleWasBroken(): void
    {
        self::$db->run('INSERT INTO branches (id, name) VALUES (?, ?)', ['b1', 'Main']);
        self::$db->run("INSERT INTO users (id, branch_id, name, identifier, password_hash, role) VALUES ('u1', 'b1', 'A', 'a@x.pk', 'h', 'OWNER')");
        try {
            self::$db->run("INSERT INTO users (id, branch_id, name, identifier, password_hash, role) VALUES ('u2', 'b1', 'B', 'a@x.pk', 'h', 'OWNER')");
            $this->fail('should be refused');
        } catch (UniqueViolation $e) {
            $this->assertSame('users_identifier_uq', $e->constraint);
        }
    }

    public function testADuplicateInsideATransactionStillUndoesTheTransaction(): void
    {
        self::$db->run('INSERT INTO branches (id, name) VALUES (?, ?)', ['b1', 'Main']);
        $this->expectException(UniqueViolation::class);
        try {
            self::$db->transaction(function (Database $db) {
                $db->run('INSERT INTO branches (id, name) VALUES (?, ?)', ['b2', 'Second']);
                $db->run('INSERT INTO branches (id, name) VALUES (?, ?)', ['b1', 'Again']);
            });
        } finally {
            $this->assertSame(1, $this->branchCount());
        }
    }

    public function testADeadlockIsRetriedAndTheSecondTryWins(): void
    {
        $tries = 0;
        $result = self::$db->transaction(function (Database $db) use (&$tries) {
            $tries++;
            $db->run('INSERT INTO branches (id, name) VALUES (?, ?)', ["b$tries", 'Try']);
            if ($tries < 3) {
                $e = new \PDOException('Deadlock found when trying to get lock', 40001);
                $e->errorInfo = ['40001', 1213, 'Deadlock found'];
                throw $e;
            }
            return $tries;
        });
        $this->assertSame(3, $result);
        $this->assertSame(1, $this->branchCount(), 'the failed tries left nothing behind');
    }

    public function testOtherErrorsAreNotRetried(): void
    {
        $tries = 0;
        try {
            self::$db->transaction(function () use (&$tries) {
                $tries++;
                throw new \RuntimeException('not a deadlock');
            });
        } catch (\RuntimeException) {
        }
        $this->assertSame(1, $tries);
    }

    public function testAGivenUpDeadlockReachesTheCaller(): void
    {
        $this->expectException(\PDOException::class);
        self::$db->transaction(function () {
            $e = new \PDOException('Deadlock', 40001);
            $e->errorInfo = ['40001', 1213, 'Deadlock'];
            throw $e;
        }, 2);
    }

    public function testATransactionInsideATransactionJoinsTheOuterOne(): void
    {
        try {
            self::$db->transaction(function (Database $db) {
                $db->transaction(fn (Database $d) => $d->run('INSERT INTO branches (id, name) VALUES (?, ?)', ['b1', 'Inner']));
                throw new \RuntimeException('outer fails');
            });
        } catch (\RuntimeException) {
        }
        $this->assertSame(0, $this->branchCount(), 'inner work is undone with the outer one');
    }

    public function testTimesAreKeptInUtcWithMilliseconds(): void
    {
        self::$db->run("INSERT INTO branches (id, name, created_at) VALUES ('b1', 'Main', '2026-10-31 19:00:00.123')");
        $this->assertSame('+00:00', self::$db->value('SELECT @@session.time_zone'));
        $this->assertSame('2026-10-31 19:00:00.123', substr((string) self::$db->value("SELECT created_at FROM branches WHERE id = 'b1'"), 0, 23));
    }

    public function testTextIsStoredAsFullUnicode(): void
    {
        self::$db->run('INSERT INTO branches (id, name) VALUES (?, ?)', ['b1', 'دکان Al-Madina 🛒']);
        $this->assertSame('دکان Al-Madina 🛒', self::$db->value("SELECT name FROM branches WHERE id = 'b1'"));
    }
}
