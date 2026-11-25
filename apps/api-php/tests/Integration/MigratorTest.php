<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Db\Migrator;
use PHPUnit\Framework\TestCase;
use Tests\Support\MariaDbServer;

final class MigratorTest extends TestCase
{
    private Database $db;
    private string $dir;

    protected function setUp(): void
    {
        $p = MariaDbServer::params();
        $name = 'm_' . bin2hex(random_bytes(6));
        (new \PDO("mysql:host={$p['host']};port={$p['port']}", $p['user'], $p['pass']))->exec("CREATE DATABASE `$name`");
        $this->db = new Database($p['host'], $p['port'], $name, $p['user'], $p['pass']);
        $this->dir = sys_get_temp_dir() . '/migr-' . bin2hex(random_bytes(4));
        mkdir($this->dir);
    }

    protected function tearDown(): void
    {
        array_map('unlink', glob($this->dir . '/*') ?: []);
        rmdir($this->dir);
    }

    private function write(string $file, string $sql): void
    {
        file_put_contents("{$this->dir}/$file", $sql);
    }

    public function testAppliesEveryFileInNameOrderAndRemembersThem(): void
    {
        $this->write('002_more.sql', 'ALTER TABLE a ADD COLUMN note VARCHAR(20) NULL;');
        $this->write('001_first.sql', 'CREATE TABLE a (id INT PRIMARY KEY); INSERT INTO a (id) VALUES (1);');

        $this->assertSame(['001_first.sql', '002_more.sql'], Migrator::run($this->db, $this->dir));
        $this->assertSame(1, (int) $this->db->value('SELECT COUNT(*) FROM a'));
        $this->assertSame(2, (int) $this->db->value('SELECT COUNT(*) FROM schema_migrations'));
    }

    public function testRunningAgainDoesNothing(): void
    {
        $this->write('001_first.sql', 'CREATE TABLE a (id INT PRIMARY KEY);');
        Migrator::run($this->db, $this->dir);
        $this->assertSame([], Migrator::run($this->db, $this->dir));
    }

    public function testANewFileIsAppliedLaterWithoutTouchingOldOnes(): void
    {
        $this->write('001_first.sql', 'CREATE TABLE a (id INT PRIMARY KEY);');
        Migrator::run($this->db, $this->dir);
        $this->write('002_next.sql', 'CREATE TABLE b (id INT PRIMARY KEY);');
        $this->assertSame(['002_next.sql'], Migrator::run($this->db, $this->dir));
    }

    public function testABrokenFileStopsEverythingAndIsNotRemembered(): void
    {
        $this->write('001_ok.sql', 'CREATE TABLE a (id INT PRIMARY KEY);');
        $this->write('002_bad.sql', 'CREATE TABLE b (id INT PRIMARY KEY); THIS IS NOT SQL;');
        $this->write('003_never.sql', 'CREATE TABLE c (id INT PRIMARY KEY);');
        try {
            Migrator::run($this->db, $this->dir);
            $this->fail('a broken migration must stop the start');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('002_bad.sql', $e->getMessage());
        }
        $names = array_column($this->db->all('SELECT name FROM schema_migrations ORDER BY name'), 'name');
        $this->assertSame(['001_ok.sql'], $names);
        $this->assertSame(0, (int) $this->db->value("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'c'"));
    }

    public function testTheRealSchemaCreatesAllTables(): void
    {
        Migrator::run($this->db, __DIR__ . '/../../migrations');
        $tables = array_column($this->db->all("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY table_name"), 't');
        foreach (['branches', 'users', 'products', 'stock_movements', 'customers', 'sales', 'sale_lines', 'sale_payments', 'customer_ledger', 'loyalty_transactions', 'loyalty_settings', 'receipt_counters', 'price_changes'] as $t) {
            $this->assertContains($t, $tables);
        }
    }
}
