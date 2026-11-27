<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Db\Migrator;
use PHPUnit\Framework\TestCase;
use Tests\Support\MariaDbServer;

/** `php bin/apply-update.php` the way it is run on the hosting: a real program folder, a real database, a real backup. */
final class ApplyUpdateCliTest extends TestCase
{
    private string $site;
    private string $program;
    private string $dbName;
    private Database $db;

    protected function setUp(): void
    {
        $this->site = sys_get_temp_dir() . '/pos-site-' . bin2hex(random_bytes(4));
        $this->program = $this->site . '/pos-api';
        $repo = dirname(__DIR__, 2);
        foreach (['src', 'bin', 'migrations'] as $folder) {
            $this->copyDir("$repo/$folder", "{$this->program}/$folder");
        }
        // The site is one update behind: without the last migration, as it was before the update.
        $old = glob($this->program . '/migrations/*.sql') ?: [];
        sort($old);
        $this->latestMigration = basename((string) end($old));
        unlink((string) end($old));

        $p = MariaDbServer::params();
        $this->dbName = 't_' . bin2hex(random_bytes(6));
        $admin = new \PDO("mysql:host={$p['host']};port={$p['port']}", $p['user'], $p['pass'], [\PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION]);
        $admin->exec("CREATE DATABASE `{$this->dbName}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        $this->db = new Database($p['host'], $p['port'], $this->dbName, $p['user'], $p['pass']);
        Migrator::run($this->db, $this->program . '/migrations');
    }

    private string $latestMigration = '';

    protected function tearDown(): void
    {
        $this->wipe($this->site);
    }

    private function copyDir(string $from, string $to): void
    {
        mkdir($to, 0777, true);
        foreach (scandir($from) ?: [] as $f) {
            if ($f === '.' || $f === '..') {
                continue;
            }
            is_dir("$from/$f") ? $this->copyDir("$from/$f", "$to/$f") : copy("$from/$f", "$to/$f");
        }
    }

    private function wipe(string $path): void
    {
        if (is_dir($path)) {
            foreach (scandir($path) ?: [] as $f) {
                if ($f !== '.' && $f !== '..') {
                    $this->wipe("$path/$f");
                }
            }
            rmdir($path);
        } elseif (file_exists($path)) {
            unlink($path);
        }
    }

    private function stage(string $rel, string $content): void
    {
        $file = $this->program . '/update/' . $rel;
        @mkdir(dirname($file), 0777, true);
        file_put_contents($file, $content);
    }

    /** @return array{int, string} exit code and everything it printed */
    private function applyUpdate(string ...$args): array
    {
        $p = MariaDbServer::params();
        $env = ['DB_HOST' => $p['host'], 'DB_PORT' => (string) $p['port'], 'DB_NAME' => $this->dbName, 'DB_USER' => $p['user'], 'DB_PASS' => $p['pass'], 'JWT_SECRET' => str_repeat('x', 40), 'PATH' => getenv('PATH') ?: ''];
        $cmd = array_merge([PHP_BINARY, $this->program . '/bin/apply-update.php'], $args);
        $proc = proc_open($cmd, [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $this->program, $env);
        $text = stream_get_contents($pipes[1]) . stream_get_contents($pipes[2]);
        return [proc_close($proc), $text];
    }

    private function tableExists(string $name): bool
    {
        return $this->db->one('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?', [$name])['n'] > 0;
    }

    private function columnExists(string $table, string $column): bool
    {
        return $this->db->one(
            'SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?',
            [$table, $column],
        )['n'] > 0;
    }

    public function testAppliesFilesAndMigrationAfterABackupAndTidiesUp(): void
    {
        $this->assertFalse($this->columnExists('customer_accounts', 'failed_attempts'));
        $this->stage('migrations/' . $this->latestMigration, (string) file_get_contents(dirname(__DIR__, 2) . '/migrations/' . $this->latestMigration));
        $this->stage('src/Http/Marker.php', "<?php\n// new file\n");

        [$code, $text] = $this->applyUpdate();

        $this->assertSame(0, $code, $text);
        $this->assertStringContainsString('DONE', $text);
        $this->assertTrue($this->columnExists('customer_accounts', 'failed_attempts'), $text);
        $this->assertFileExists($this->program . '/src/Http/Marker.php');
        $this->assertDirectoryDoesNotExist($this->program . '/update');
        $this->assertNotEmpty(glob($this->site . '/pos-backups/pos-*.sql.gz'), 'the database backup');
        $this->assertNotEmpty(glob($this->site . '/pos-backups/updates/update-*/manifest.json'), 'the file backup');
    }

    public function testABrokenPhpFileChangesNothingAndRunsNoMigration(): void
    {
        $this->stage('migrations/' . $this->latestMigration, (string) file_get_contents(dirname(__DIR__, 2) . '/migrations/' . $this->latestMigration));
        $this->stage('src/Http/Marker.php', "<?php\nthis is not php {\n");

        [$code, $text] = $this->applyUpdate();

        $this->assertSame(1, $code);
        $this->assertStringContainsString('NOT applied', $text);
        $this->assertFileDoesNotExist($this->program . '/src/Http/Marker.php');
        $this->assertFalse($this->columnExists('customer_accounts', 'failed_attempts'));
    }

    public function testAFailingMigrationPutsTheOldFilesBack(): void
    {
        $this->stage('migrations/999_bad.sql', 'THIS IS NOT SQL;');
        $this->stage('src/Http/Marker.php', "<?php\n// new file\n");

        [$code, $text] = $this->applyUpdate();

        $this->assertSame(1, $code);
        $this->assertStringContainsString('old files were put back', $text);
        $this->assertFileDoesNotExist($this->program . '/src/Http/Marker.php');
    }

    public function testNothingToUpdateIsReportedPlainly(): void
    {
        [$code, $text] = $this->applyUpdate();
        $this->assertSame(1, $code);
        $this->assertStringContainsString('Nothing to update', $text);
    }

    public function testRefusesAZipThatTriesToTouchTheSettings(): void
    {
        $this->stage('src/Http/Marker.php', "<?php\n");
        file_put_contents($this->program . '/update/config.php', "<?php\nreturn [];\n");
        [$code, $text] = $this->applyUpdate();
        $this->assertSame(1, $code);
        $this->assertStringContainsString('Not allowed in an update: config.php', $text);
        $this->assertFileDoesNotExist($this->program . '/src/Http/Marker.php');
    }

    public function testRollbackPutsTheOldFilesBack(): void
    {
        file_put_contents($this->program . '/src/Http/Marker.php', "<?php\n// old marker\n");
        $this->stage('src/Http/Marker.php', "<?php\n// new marker\n");
        [$code, $text] = $this->applyUpdate();
        $this->assertSame(0, $code, $text);
        $this->assertStringContainsString('new marker', (string) file_get_contents($this->program . '/src/Http/Marker.php'));

        preg_match('#--rollback (\S+)#', $text, $m);
        [$code2, $text2] = $this->applyUpdate('--rollback', $m[1]);
        $this->assertSame(0, $code2, $text2);
        $this->assertStringContainsString('old marker', (string) file_get_contents($this->program . '/src/Http/Marker.php'));
    }
}
