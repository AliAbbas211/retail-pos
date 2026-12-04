<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Http\App;
use App\Http\Jwt;
use App\Http\Request;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

/** The HTTP layer without a web server: Request in, Response out. (Full flows run in apps/api `npm run test:php`.) */
final class AppTest extends TestCase
{
    private const SECRET = 'test-secret-test-secret-test-secret';
    private static Database $db;
    private App $app;
    /** @var list<\Throwable> */
    private array $reported = [];

    public static function setUpBeforeClass(): void
    {
        self::$db = TestDatabase::create();
    }

    protected function setUp(): void
    {
        TestDatabase::reset(self::$db);
        self::$db->run("INSERT INTO branches (id, name) VALUES ('b1', 'Main')");
        $this->reported = [];
        $this->app = new App(self::$db, self::SECRET, 12, null, function (\Throwable $e): void {
            $this->reported[] = $e;
        });
        (new \App\Domain\Auth\AuthService(self::$db, static fn () => new \DateTimeImmutable('now', new \DateTimeZone('UTC'))))
            ->createUser('b1', ['name' => 'Owner', 'identifier' => 'o@shop.pk', 'password' => 'Str0ngPass!', 'role' => 'OWNER']);
    }

    private function call(string $method, string $path, mixed $body = null, array $headers = [], string $raw = null, array $query = []): array
    {
        $res = $this->app->handle(new Request($method, $path, $headers, $query, $raw ?? ($body === null ? '' : json_encode($body))));
        return [$res->status, json_decode($res->json(), true)];
    }

    private function login(): array
    {
        [, $b] = $this->call('POST', '/auth/login', ['identifier' => 'O@Shop.pk ', 'password' => 'Str0ngPass!']);
        return ['authorization' => 'Bearer ' . $b['token']];
    }

    public function testHealthIsOpenAndReportsOk(): void
    {
        $this->assertSame([200, ['status' => 'ok']], $this->call('GET', '/health'));
    }

    public function testBranchesIsOpenAndListsBranchesForTheShopPicker(): void
    {
        [$status, $body] = $this->call('GET', '/branches');
        $this->assertSame(200, $status);
        $this->assertSame([['id' => 'b1', 'name' => 'Main']], $body);
    }

    public function testUnknownPathIs404AndWrongMethodIs405(): void
    {
        $this->assertSame(404, $this->call('GET', '/nope')[0]);
        $this->assertSame(405, $this->call('DELETE', '/auth/login')[0]);
    }

    public function testMalformedJsonIs400NotAServerError(): void
    {
        [$status, $body] = $this->call('POST', '/auth/login', null, [], '{"identifier": ');
        $this->assertSame(400, $status);
        $this->assertSame('BAD_REQUEST', $body['error']);
        $this->assertSame([], $this->reported);
    }

    public function testMissingBodyOrWrongTypesAre400(): void
    {
        $this->assertSame(400, $this->call('POST', '/auth/login')[0]);
        $this->assertSame(400, $this->call('POST', '/auth/login', ['identifier' => 5, 'password' => 'x'])[0]);
        $this->assertSame(400, $this->call('POST', '/auth/login', [1, 2])[0]);
    }

    public function testLoginIsCaseAndSpaceInsensitiveAndTokenWorks(): void
    {
        $h = $this->login();
        [$status, $me] = $this->call('GET', '/auth/me', null, $h);
        $this->assertSame(200, $status);
        $this->assertSame('OWNER', $me['role']);
        $this->assertContains('users.manage', $me['permissions']);
        $this->assertArrayNotHasKey('passwordHash', $me);
    }

    public function testTokensThatAreMissingForgedOrExpiredAre401(): void
    {
        $this->assertSame(401, $this->call('GET', '/auth/me')[0]);
        $this->assertSame(401, $this->call('GET', '/auth/me', null, ['authorization' => 'Bearer abc.def.ghi'])[0]);
        $this->assertSame(401, $this->call('GET', '/auth/me', null, ['authorization' => 'Basic xyz'])[0]);
        $id = (string) self::$db->value('SELECT id FROM users LIMIT 1');
        $forged = Jwt::sign(['sub' => $id], 'another-secret-another-secret-12345', 3600);
        $this->assertSame(401, $this->call('GET', '/auth/me', null, ['authorization' => "Bearer $forged"])[0]);
        $expired = Jwt::sign(['sub' => $id], self::SECRET, 60, time() - 7200);
        $this->assertSame(401, $this->call('GET', '/auth/me', null, ['authorization' => "Bearer $expired"])[0]);
        $noneAlg = rtrim(strtr(base64_encode('{"alg":"none"}'), '+/', '-_'), '=') . '.' . rtrim(strtr(base64_encode(json_encode(['sub' => $id, 'exp' => time() + 99])), '+/', '-_'), '=') . '.x';
        $this->assertSame(401, $this->call('GET', '/auth/me', null, ['authorization' => "Bearer $noneAlg"])[0]);
    }

    public function testAuthIsCheckedBeforeTheBodyIsLooked(): void
    {
        [$status] = $this->call('POST', '/products', ['junk' => true]);
        $this->assertSame(401, $status);
    }

    public function testAnUnexpectedFailureIs500WithoutLeakingDetails(): void
    {
        $h = $this->login();
        self::$db->pdo()->exec('SET FOREIGN_KEY_CHECKS=0');
        self::$db->pdo()->exec('ALTER TABLE products RENAME TO products_gone');
        try {
            [$status, $body] = $this->call('GET', '/products', null, $h);
        } finally {
            self::$db->pdo()->exec('ALTER TABLE products_gone RENAME TO products');
            self::$db->pdo()->exec('SET FOREIGN_KEY_CHECKS=1');
        }
        $this->assertSame(500, $status);
        $this->assertSame(['error' => 'INTERNAL_ERROR'], $body);
        $this->assertCount(1, $this->reported);
    }

    public function testAnUnexpectedFailureIsAppendedToTheErrorLogFile(): void
    {
        $file = sys_get_temp_dir() . '/pos-api-error-' . bin2hex(random_bytes(4)) . '.log';
        $app = new App(self::$db, self::SECRET, 12, null, null, $file);
        [, $b] = $this->call('POST', '/auth/login', ['identifier' => 'o@shop.pk', 'password' => 'Str0ngPass!']);
        $headers = ['authorization' => 'Bearer ' . $b['token']];
        self::$db->pdo()->exec('SET FOREIGN_KEY_CHECKS=0');
        self::$db->pdo()->exec('ALTER TABLE products RENAME TO products_gone');
        try {
            $res = $app->handle(new Request('GET', '/products', $headers));
        } finally {
            self::$db->pdo()->exec('ALTER TABLE products_gone RENAME TO products');
            self::$db->pdo()->exec('SET FOREIGN_KEY_CHECKS=1');
        }
        $this->assertSame(500, $res->status);
        $log = (string) @file_get_contents($file);
        @unlink($file);
        $this->assertStringContainsString('PDOException', $log);
        $this->assertStringContainsString('GET /products', $log);
        $this->assertStringNotContainsString('Bearer', $log);
    }

    public function testQueryStringIsValidated(): void
    {
        $h = $this->login();
        $this->assertSame(400, $this->call('GET', '/products', null, $h, null, ['status' => 'BROKEN'])[0]);
        $this->assertSame(200, $this->call('GET', '/products', null, $h, null, ['status' => 'LOW', 'search' => 'tea'])[0]);
    }

    public function testRequestReadsAuthorizationInAnyCaseAndFromRedirectHeader(): void
    {
        $r = new Request('GET', '/', ['authorization' => 'bearer tok123']);
        $this->assertSame('tok123', $r->bearerToken());
        $this->assertNull((new Request('GET', '/'))->bearerToken());
        $this->assertSame('x', (new Request('GET', '/', ['content-type' => 'x']))->header('Content-Type'));
    }
}
