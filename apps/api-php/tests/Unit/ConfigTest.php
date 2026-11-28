<?php
declare(strict_types=1);

namespace Tests\Unit;

use App\Config;
use App\ConfigException;
use PHPUnit\Framework\TestCase;

final class ConfigTest extends TestCase
{
    private const GOOD = ['DB_NAME' => 'pos', 'DB_USER' => 'u', 'DB_PASS' => 'p', 'JWT_SECRET' => 'x_x_x_x_x_x_x_x_x_x_x_x_x_x_x_x_'];

    public function testReadsSettingsFromTheEnvironmentWithSafeDefaults(): void
    {
        $c = Config::load(self::GOOD);
        $this->assertSame('localhost', $c->dbHost);
        $this->assertSame(3306, $c->dbPort);
        $this->assertSame('pos', $c->dbName);
        $this->assertSame(12, $c->tokenHours);
        $this->assertSame(self::GOOD['JWT_SECRET'], $c->jwtSecret);
    }

    public function testTakesHostPortAndTokenHoursWhenGiven(): void
    {
        $c = Config::load(self::GOOD + ['DB_HOST' => '127.0.0.1', 'DB_PORT' => '3307', 'TOKEN_HOURS' => '4']);
        $this->assertSame([ '127.0.0.1', 3307, 4], [$c->dbHost, $c->dbPort, $c->tokenHours]);
    }

    public function testDefaultsAllowedOriginsToEmptyAndReadsItAsATrimmedCommaSeparatedList(): void
    {
        $this->assertSame([], Config::load(self::GOOD)->allowedOrigins);
        $c = Config::load(self::GOOD + ['ALLOWED_ORIGINS' => ' https://admin.shop.pk, https://shop.pk ']);
        $this->assertSame(['https://admin.shop.pk', 'https://shop.pk'], $c->allowedOrigins);
    }

    public function testFallsBackToAConfigFileWhenThereIsNoEnvironment(): void
    {
        $file = tempnam(sys_get_temp_dir(), 'cfg');
        file_put_contents($file, "<?php return " . var_export(self::GOOD + ['DB_HOST' => 'db.example'], true) . ';');
        $c = Config::load([], $file);
        $this->assertSame('db.example', $c->dbHost);
        unlink($file);
    }

    public function testEnvironmentWinsOverTheFile(): void
    {
        $file = tempnam(sys_get_temp_dir(), 'cfg');
        file_put_contents($file, "<?php return " . var_export(self::GOOD + ['DB_NAME' => 'from_file'], true) . ';');
        $this->assertSame('from_env', Config::load(['DB_NAME' => 'from_env'], $file)->dbName);
        unlink($file);
    }

    public function testRefusesToStartWithoutADatabaseOrWithAShortSecret(): void
    {
        foreach ([['DB_NAME'], ['DB_USER']] as [$missing]) {
            $env = self::GOOD;
            unset($env[$missing]);
            try {
                Config::load($env);
                $this->fail("should refuse without $missing");
            } catch (ConfigException $e) {
                $this->assertStringContainsString($missing, $e->getMessage());
            }
        }
        $this->expectException(ConfigException::class);
        Config::load(['JWT_SECRET' => 'short'] + self::GOOD);
    }

    public function testListsEveryProblemAndNeverPrintsSecretValues(): void
    {
        try {
            Config::load(['JWT_SECRET' => 'my-short-secret', 'DB_PORT' => 'abc', 'DB_PASS' => 'hunter2']);
            $this->fail('should refuse');
        } catch (ConfigException $e) {
            $this->assertCount(4, $e->problems); // DB_NAME, DB_USER, DB_PORT, JWT_SECRET
            $this->assertStringNotContainsString('my-short-secret', $e->getMessage());
            $this->assertStringNotContainsString('hunter2', $e->getMessage());
        }
    }
}
