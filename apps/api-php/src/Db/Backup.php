<?php
declare(strict_types=1);

namespace App\Db;

/**
 * Plain-SQL backup that needs only PHP (shared hosting often blocks the mysqldump program).
 * One statement per line, so `restore()` can read the file line by line without loading it all.
 */
final class Backup
{
    private const ROWS_PER_INSERT = 200;

    /** @param callable(string): void $write receives the SQL text piece by piece */
    public static function dump(Database $db, callable $write): void
    {
        $pdo = $db->pdo();
        $write("-- retail-pos backup " . gmdate('Y-m-d H:i:s') . " UTC\n");
        $write("SET FOREIGN_KEY_CHECKS=0;\n");
        $tables = $db->all("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name");
        foreach ($tables as $row) {
            $t = $row['t'];
            $create = (string) ($db->one("SHOW CREATE TABLE `$t`")['Create Table'] ?? '');
            $write("DROP TABLE IF EXISTS `$t`;\n");
            $write(trim((string) preg_replace('/\s*\n\s*/', ' ', $create)) . ";\n");

            $batch = [];
            $cols = null;
            $stmt = $pdo->query("SELECT * FROM `$t`");
            while (($r = $stmt->fetch(\PDO::FETCH_ASSOC)) !== false) {
                $cols ??= '`' . implode('`,`', array_keys($r)) . '`';
                $batch[] = '(' . implode(',', array_map(static fn ($v) => $v === null ? 'NULL' : $pdo->quote((string) $v), array_values($r))) . ')';
                if (count($batch) >= self::ROWS_PER_INSERT) {
                    $write("INSERT INTO `$t` ($cols) VALUES " . implode(',', $batch) . ";\n");
                    $batch = [];
                }
            }
            if ($batch !== []) {
                $write("INSERT INTO `$t` ($cols) VALUES " . implode(',', $batch) . ";\n");
            }
        }
        $write("SET FOREIGN_KEY_CHECKS=1;\n");
        $write("-- end of backup\n");
    }

    /** Runs a file made by dump(). Refuses a file that does not end with the end marker (a cut-off copy). */
    public static function restore(Database $db, string $file): int
    {
        $lines = new \SplFileObject($file, 'r');
        $statements = 0;
        $sawEnd = false;
        foreach ($lines as $line) {
            $line = rtrim((string) $line, "\r\n");
            if ($line === '' || str_starts_with($line, '--')) {
                $sawEnd = $line === '-- end of backup' ? true : $sawEnd;
                continue;
            }
            $db->pdo()->exec($line);
            $statements++;
        }
        if (!$sawEnd) {
            throw new \RuntimeException('backup file is incomplete (no end marker); the database may be half restored');
        }
        return $statements;
    }
}
