<?php
declare(strict_types=1);

namespace App\Db;

/**
 * Applies every migrations/*.sql file that has not run yet, in name order. Safe to run on every deploy.
 * MySQL cannot undo table changes (each CREATE/ALTER saves at once), so a file that fails halfway is not recorded:
 * fix the cause (or the half-made table) by hand and run again. Never edit a file that already ran; add a new one.
 */
final class Migrator
{
    private const LOCK = 'retail_pos_migrate';

    /** @return list<string> the files applied now */
    public static function run(Database $db, string $dir): array
    {
        $pdo = $db->pdo();
        // Two servers starting at once take turns instead of racing.
        if ((int) $db->value('SELECT GET_LOCK(?, 60)', [self::LOCK]) !== 1) {
            throw new \RuntimeException('could not get the migration lock within 60 seconds');
        }
        $applied = [];
        try {
            $pdo->exec('CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(190) NOT NULL PRIMARY KEY, applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)) ENGINE=InnoDB');
            $done = array_column($db->all('SELECT name FROM schema_migrations'), 'name');

            $files = glob(rtrim($dir, '/') . '/*.sql') ?: [];
            sort($files);
            foreach ($files as $path) {
                $name = basename($path);
                if (in_array($name, $done, true)) {
                    continue;
                }
                try {
                    $pdo->exec((string) file_get_contents($path));
                    $db->run('INSERT INTO schema_migrations (name) VALUES (?)', [$name]);
                } catch (\PDOException $e) {
                    throw new \RuntimeException("migration $name failed: " . $e->getMessage(), 0, $e);
                }
                $applied[] = $name;
            }
        } finally {
            $db->run('SELECT RELEASE_LOCK(?)', [self::LOCK]);
        }
        return $applied;
    }
}
