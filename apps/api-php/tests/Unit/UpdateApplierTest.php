<?php
declare(strict_types=1);

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/../../bin/UpdateApplier.php';

use PosUpdate\UpdateApplier;
use PosUpdate\UpdateException;

/** The one-zip updater: puts new files in place with a backup, refuses anything unsafe, and can undo. */
final class UpdateApplierTest extends TestCase
{
    private string $root;

    protected function setUp(): void
    {
        $this->root = sys_get_temp_dir() . '/pos-update-test-' . bin2hex(random_bytes(4));
        mkdir($this->root . '/src/Http', 0777, true);
        mkdir($this->root . '/update', 0777, true);
        file_put_contents($this->root . '/src/Http/App.php', "<?php\n// old app\n");
        file_put_contents($this->root . '/config.php', "<?php\n// secret settings\n");
    }

    protected function tearDown(): void
    {
        $this->wipe($this->root);
    }

    private function wipe(string $path): void
    {
        if (is_dir($path)) {
            foreach (scandir($path) ?: [] as $f) {
                if ($f !== '.' && $f !== '..') {
                    $this->wipe($path . '/' . $f);
                }
            }
            rmdir($path);
        } elseif (file_exists($path)) {
            unlink($path);
        }
    }

    private function stage(string $rel, string $content): void
    {
        $file = $this->root . '/update/' . $rel;
        @mkdir(dirname($file), 0777, true);
        file_put_contents($file, $content);
    }

    private function applier(): UpdateApplier
    {
        return new UpdateApplier($this->root, $this->root . '/update', $this->root . '/backups');
    }

    /** A lint stand-in: a staged PHP file counts as broken when it contains the word BROKEN. */
    private static function lint(string $file): ?string
    {
        return str_contains((string) file_get_contents($file), 'BROKEN') ? 'syntax error in ' . basename($file) : null;
    }

    public function testListsEveryStagedFileWithItsPlace(): void
    {
        $this->stage('src/Http/App.php', "<?php\n// new app\n");
        $this->stage('src/Domain/Products/ProductService.php', "<?php\n// service\n");
        $this->stage('migrations/007_product_images.sql', 'CREATE TABLE x (id INT);');
        $this->assertSame(
            ['migrations/007_product_images.sql', 'src/Domain/Products/ProductService.php', 'src/Http/App.php'],
            $this->applier()->plan(),
        );
    }

    public function testNothingStagedIsAnError(): void
    {
        $this->expectException(UpdateException::class);
        $this->expectExceptionMessage('Nothing to update');
        $this->applier()->plan();
    }

    /** @return array<string, array{string}> */
    public static function unsafePaths(): array
    {
        return [
            'the secret settings' => ['config.php'],
            'a way out of the folder' => ['src/../../evil.php'],
            'outside the program folders' => ['public_html/index.php'],
            'the error log' => ['error.log'],
            'a hidden file' => ['src/.env'],
            'a backup' => ['pos-backups/pos.sql.gz'],
        ];
    }

    /** @dataProvider unsafePaths */
    public function testRefusesUnsafePaths(string $rel): void
    {
        $this->assertFalse(UpdateApplier::isAllowed($rel), $rel);
    }

    public function testAllowsProgramFolders(): void
    {
        foreach (['src/Http/App.php', 'migrations/007_x.sql', 'bin/migrate.php', 'src/Domain/Products/ProductRepository.php'] as $rel) {
            $this->assertTrue(UpdateApplier::isAllowed($rel), $rel);
        }
    }

    public function testReplacesAndCreatesFilesAndKeepsTheOldOnesInTheBackup(): void
    {
        $this->stage('src/Http/App.php', "<?php\n// new app\n");
        $this->stage('src/Http/Response.php', "<?php\n// brand new\n");
        $result = $this->applier()->apply(self::lint(...));

        $this->assertSame("<?php\n// new app\n", file_get_contents($this->root . '/src/Http/App.php'));
        $this->assertSame("<?php\n// brand new\n", file_get_contents($this->root . '/src/Http/Response.php'));
        $this->assertSame("<?php\n// old app\n", file_get_contents($result['backupDir'] . '/files/src/Http/App.php'));
        $this->assertSame(['src/Http/App.php', 'src/Http/Response.php'], $result['applied']);
        $this->assertSame("<?php\n// secret settings\n", file_get_contents($this->root . '/config.php'));
    }

    public function testCreatesMissingFolders(): void
    {
        $this->stage('src/Domain/Products/ProductService.php', "<?php\n// s\n");
        $this->applier()->apply(self::lint(...));
        $this->assertFileExists($this->root . '/src/Domain/Products/ProductService.php');
    }

    public function testABrokenFileStopsEverythingBeforeAnythingLiveIsChanged(): void
    {
        $this->stage('src/Http/App.php', "<?php\n// new app\n");
        $this->stage('src/Http/Response.php', "<?php\nBROKEN\n");
        try {
            $this->applier()->apply(self::lint(...));
            $this->fail('should have stopped');
        } catch (UpdateException $e) {
            $this->assertStringContainsString('syntax error in Response.php', $e->getMessage());
        }
        $this->assertSame("<?php\n// old app\n", file_get_contents($this->root . '/src/Http/App.php'));
        $this->assertFileDoesNotExist($this->root . '/src/Http/Response.php');
    }

    public function testRollbackBringsBackOldFilesAndRemovesNewOnes(): void
    {
        $this->stage('src/Http/App.php', "<?php\n// new app\n");
        $this->stage('src/Http/Response.php', "<?php\n// brand new\n");
        $backup = $this->applier()->apply(self::lint(...))['backupDir'];

        $undone = $this->applier()->rollback($backup);

        $this->assertSame("<?php\n// old app\n", file_get_contents($this->root . '/src/Http/App.php'));
        $this->assertFileDoesNotExist($this->root . '/src/Http/Response.php');
        $this->assertSame(['src/Http/App.php', 'src/Http/Response.php'], $undone);
    }

    public function testRollbackOfAnUnknownFolderIsRefused(): void
    {
        $this->expectException(UpdateException::class);
        $this->applier()->rollback($this->root . '/nowhere');
    }

    public function testFinishRemovesTheStagingFolder(): void
    {
        $this->stage('src/Http/App.php', "<?php\n// new app\n");
        $applier = $this->applier();
        $applier->apply(self::lint(...));
        $applier->clearStaging();
        $this->assertDirectoryDoesNotExist($this->root . '/update');
    }

    public function testListsWhichStagedFilesAreMigrations(): void
    {
        $this->stage('migrations/007_a.sql', 'x');
        $this->stage('src/Http/App.php', "<?php\n");
        $this->assertTrue($this->applier()->hasMigrations());
    }
}
