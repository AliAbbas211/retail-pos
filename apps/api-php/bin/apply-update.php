<?php
declare(strict_types=1);

// One-step update. Upload the update zip into pos-api, then:
//   unzip -o pos-update.zip
//   php bin/apply-update.php
// It backs up the database, checks every PHP file, puts the files in place (keeping the old ones),
// and runs any new migration. If anything fails, the files go back as they were.
//   php bin/apply-update.php --rollback <backup folder>     puts the old files back
require __DIR__ . '/_boot.php';
require __DIR__ . '/UpdateApplier.php';

use PosUpdate\UpdateApplier;
use PosUpdate\UpdateException;

$out = static fn (string $line) => fwrite(STDOUT, $line . "\n");
$fail = static function (string $line): never {
    fwrite(STDERR, $line . "\n");
    exit(1);
};

$backups = dirname($root) . '/pos-backups';
$applier = new UpdateApplier($root, $root . '/update', $backups . '/updates');

// Pure PHP on purpose (no exec/proc_open): shared hosting often switches those off.
$lint = static function (string $file): ?string {
    try {
        token_get_all((string) file_get_contents($file), TOKEN_PARSE);
        return null;
    } catch (\ParseError $e) {
        return 'line ' . $e->getLine() . ': ' . $e->getMessage();
    }
};

/** Same as bin/backup.php, without starting another process. Returns the file path. */
$backupDatabase = static function (string $dir) use ($root): string {
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new UpdateException("Cannot create the backup folder $dir");
    }
    $path = $dir . '/pos-' . gmdate('Y-m-d_His') . '.sql.gz';
    $gz = gzopen($path . '.part', 'wb9');
    \App\Db\Backup::dump(boot_db($root), static function (string $sql) use ($gz): void {
        gzwrite($gz, $sql);
    });
    gzclose($gz);
    rename($path . '.part', $path);
    return $path;
};

try {
    if (($argv[1] ?? '') === '--rollback') {
        $folder = $argv[2] ?? '';
        $files = $applier->rollback($folder);
        $out('Old files are back (' . count($files) . '): ' . implode(', ', $files));
        $out('The database is not changed by a rollback (new tables are harmless to old code).');
        exit(0);
    }

    $plan = $applier->plan();
    $out('Update has ' . count($plan) . ' file(s):');
    foreach ($plan as $rel) {
        $out('  ' . $rel);
    }

    // The database backup comes first: if it fails, nothing is touched.
    $migrates = $applier->hasMigrations();
    if ($migrates) {
        $out('Saving a database backup first...');
        try {
            $saved = $backupDatabase($backups);
        } catch (\Throwable $e) {
            $fail('The backup failed (' . $e->getMessage() . '), so the update was NOT applied. Nothing was changed.');
        }
        $out('  Backup saved: ' . $saved . ' (' . round(filesize($saved) / 1024) . ' KB)');
    }

    $result = $applier->apply($lint);
    $out('Files in place. Old files kept in: ' . $result['backupDir']);

    if ($migrates) {
        try {
            $applied = \App\Db\Migrator::run(boot_db($root), $root . '/migrations');
        } catch (\Throwable $e) {
            $applier->rollback($result['backupDir']);
            $fail('The database change failed (' . $e->getMessage() . '). The old files were put back.');
        }
        $out($applied === [] ? 'Database already up to date.' : 'Database updated: ' . implode(', ', $applied));
    }

    $applier->clearStaging();
    $out('');
    $out('DONE. Now check the site: open  /api/health  in the browser (it must say ok).');
    $out('To undo the files:  php bin/apply-update.php --rollback ' . $result['backupDir']);
} catch (UpdateException $e) {
    $fail($e->getMessage());
}
