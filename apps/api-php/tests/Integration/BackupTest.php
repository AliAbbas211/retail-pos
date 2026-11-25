<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Backup;
use App\Db\Database;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

final class BackupTest extends TestCase
{
    private static Database $db;

    public static function setUpBeforeClass(): void
    {
        self::$db = TestDatabase::create();
    }

    private function fingerprint(Database $db): array
    {
        $out = [];
        foreach ($db->all("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type='BASE TABLE' ORDER BY 1") as $r) {
            $rows = $db->all("SELECT * FROM `{$r['t']}`");
            usort($rows, static fn ($a, $b) => strcmp(json_encode($a), json_encode($b)));
            $out[$r['t']] = md5(json_encode($rows));
        }
        return $out;
    }

    public function testDumpThenRestoreGivesTheSameDataIncludingAwkwardText(): void
    {
        TestDatabase::reset(self::$db);
        self::$db->run("INSERT INTO branches (id, name) VALUES ('b1', ?)", ["Ali's \"Store\"\nsecond line; -- not a comment \\ backslash — اردو"]);
        self::$db->run("INSERT INTO users (id, branch_id, name, identifier, password_hash, role) VALUES ('u1','b1','Ali','a@b.pk','h','OWNER')");
        for ($i = 0; $i < 450; $i++) { // more than one INSERT batch
            self::$db->run("INSERT INTO products (id, branch_id, name, unit, cost_price, sale_price) VALUES (?, 'b1', ?, 'PIECE', 100, 200)", [sprintf('p%04d', $i), "Item $i"]);
        }
        self::$db->run("INSERT INTO stock_movements (id, branch_id, product_id, quantity, kind) VALUES ('s1','b1','p0001', 12.345, 'OPENING')");
        $before = $this->fingerprint(self::$db);

        $sql = '';
        Backup::dump(self::$db, static function (string $s) use (&$sql): void {
            $sql .= $s;
        });
        $file = tempnam(sys_get_temp_dir(), 'bk');
        file_put_contents($file, $sql);

        $other = TestDatabase::create(); // a different, empty database with the same tables
        try {
            Backup::restore($other, $file);
            $this->assertSame($before, $this->fingerprint($other));
            // restoring over a database that already has other data replaces it
            $other->run("INSERT INTO branches (id, name) VALUES ('extra', 'Extra')");
            Backup::restore($other, $file);
            $this->assertSame($before, $this->fingerprint($other));
        } finally {
            unlink($file);
        }
    }

    public function testACutOffBackupIsRefused(): void
    {
        $file = tempnam(sys_get_temp_dir(), 'bk');
        file_put_contents($file, "SET FOREIGN_KEY_CHECKS=0;\n");
        try {
            $this->expectException(\RuntimeException::class);
            Backup::restore(TestDatabase::create(), $file);
        } finally {
            unlink($file);
        }
    }
}
