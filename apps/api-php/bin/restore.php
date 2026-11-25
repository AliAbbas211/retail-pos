<?php
declare(strict_types=1);

// Puts a backup back (REPLACES the current data).   php bin/restore.php pos-2026-11-01_020000.sql.gz --yes
require __DIR__ . '/_boot.php';

$file = $argv[1] ?? '';
if ($file === '' || !is_file($file) || ($argv[2] ?? '') !== '--yes') {
    fwrite(STDERR, "usage: php bin/restore.php <backup.sql.gz|backup.sql> --yes   (this REPLACES all current data)\n");
    exit(2);
}
$plain = $file;
if (str_ends_with($file, '.gz')) {
    $plain = sys_get_temp_dir() . '/restore-' . bin2hex(random_bytes(4)) . '.sql';
    $in = gzopen($file, 'rb');
    $out = fopen($plain, 'wb');
    while (!gzeof($in)) {
        fwrite($out, (string) gzread($in, 1 << 20));
    }
    gzclose($in);
    fclose($out);
}
try {
    $n = \App\Db\Backup::restore(boot_db($root), $plain);
    fwrite(STDOUT, "Restored ($n statements).\n");
} finally {
    if ($plain !== $file) {
        @unlink($plain);
    }
}
