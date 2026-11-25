<?php
declare(strict_types=1);

namespace Tests\Unit;

use App\Http\Request;
use PHPUnit\Framework\TestCase;

final class RequestTest extends TestCase
{
    private array $server;
    private array $get;

    protected function setUp(): void
    {
        $this->server = $_SERVER;
        $this->get = $_GET;
    }

    protected function tearDown(): void
    {
        $_SERVER = $this->server;
        $_GET = $this->get;
    }

    private function from(string $uri, string $script = '/index.php', array $extra = []): Request
    {
        $_SERVER = ['REQUEST_METHOD' => 'POST', 'REQUEST_URI' => $uri, 'SCRIPT_NAME' => $script] + $extra;
        $_GET = [];
        parse_str((string) parse_url($uri, PHP_URL_QUERY), $_GET);
        return Request::fromGlobals();
    }

    public function testPathIsTakenWithoutTheQueryString(): void
    {
        $r = $this->from('/products?search=tea&status=LOW');
        $this->assertSame('/products', $r->path);
        $this->assertSame(['search' => 'tea', 'status' => 'LOW'], $r->query);
        $this->assertSame('POST', $r->method);
    }

    public function testInstalledInAFolderTheFolderIsDroppedFromThePath(): void
    {
        $this->assertSame('/products/5', $this->from('/api/products/5', '/api/index.php')->path);
        $this->assertSame('/', $this->from('/api', '/api/index.php')->path);
        $this->assertSame('/api-docs', $this->from('/api-docs', '/api/index.php')->path, 'a different folder that merely starts with the same letters is not stripped');
    }

    public function testDirectCallToIndexPhpWorks(): void
    {
        $this->assertSame('/health', $this->from('/index.php/health')->path);
    }

    public function testHeadersAndAuthorizationFallbacks(): void
    {
        $r = $this->from('/x', '/index.php', ['HTTP_AUTHORIZATION' => 'Bearer aaa', 'HTTP_X_THING' => 'y', 'CONTENT_TYPE' => 'application/json']);
        $this->assertSame('aaa', $r->bearerToken());
        $this->assertSame('y', $r->header('x-thing'));
        $this->assertSame('application/json', $r->header('Content-Type'));
        // Apache rewrite rules may rename it:
        $this->assertSame('bbb', $this->from('/x', '/index.php', ['REDIRECT_HTTP_AUTHORIZATION' => 'Bearer bbb'])->bearerToken());
    }

    public function testEncodedPathIsDecoded(): void
    {
        $this->assertSame('/customers/a b', $this->from('/customers/a%20b')->path);
    }
}
