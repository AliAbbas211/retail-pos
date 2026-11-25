<?php
declare(strict_types=1);

namespace Tests\Support;

use App\Db\Database;
use App\Db\Migrator;

/** A fresh, fully migrated database for one test class; `reset()` empties it between tests. */
final class TestDatabase
{
    public static function create(): Database
    {
        $p = MariaDbServer::params();
        $name = 't_' . bin2hex(random_bytes(6));
        $admin = new \PDO("mysql:host={$p['host']};port={$p['port']}", $p['user'], $p['pass'], [\PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION]);
        $admin->exec("CREATE DATABASE `$name` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");

        $db = new Database($p['host'], $p['port'], $name, $p['user'], $p['pass']);
        Migrator::run($db, __DIR__ . '/../../migrations');
        return $db;
    }

    /** Remove all rows (keeps the tables and the migration record). */
    public static function reset(Database $db): void
    {
        $db->pdo()->exec('SET FOREIGN_KEY_CHECKS=0');
        foreach ($db->all("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name <> 'schema_migrations'") as $row) {
            $db->pdo()->exec('TRUNCATE TABLE `' . $row['t'] . '`');
        }
        $db->pdo()->exec('SET FOREIGN_KEY_CHECKS=1');
    }
}
