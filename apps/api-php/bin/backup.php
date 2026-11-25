<?php
declare(strict_types=1);

// Saves the whole database to a compressed file.   php bin/backup.php [folder]
// Run it every night from hPanel -> Advanced -> Cron Jobs. Keeps the newest 14 files.
require __DIR__ . '/_boot.php';

$dir = rtrim($argv[1] ?? dirname($root) . '/pos-backups', '/');
if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
    fwrite(STDERR, "cannot create $dir\n");
    exit(2);
}
$path = $dir . '/pos-' . gmdate('Y-m-d_His') . '.sql.gz';
$gz = gzopen($path . '.part', 'wb9');
\App\Db\Backup::dump(boot_db($root), static function (string $sql) use ($gz): void {
    gzwrite($gz, $sql);
});
gzclose($gz);
rename($path . '.part', $path);

$old = glob($dir . '/pos-*.sql.gz') ?: [];
sort($old);
foreach (array_slice($old, 0, max(0, count($old) - 14)) as $f) {
    unlink($f);
}
fwrite(STDOUT, "Backup saved: $path (" . round(filesize($path) / 1024) . " KB)\n");
