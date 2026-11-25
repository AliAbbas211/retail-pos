<?php
declare(strict_types=1);

namespace Tests\Unit;

use App\Http\Router;
use PHPUnit\Framework\TestCase;

final class RouterTest extends TestCase
{
    public function testMatchesExactAndParameterPaths(): void
    {
        $r = new Router();
        $r->add('GET', '/products', 'list');
        $r->add('GET', '/products/:id', 'one');
        $r->add('POST', '/products/:id/stock-in', 'stockIn');

        $this->assertSame(['list', []], $r->match('GET', '/products'));
        $this->assertSame(['one', ['id' => 'abc-1']], $r->match('GET', '/products/abc-1'));
        $this->assertSame(['stockIn', ['id' => 'p9']], $r->match('POST', '/products/p9/stock-in'));
    }

    public function testATrailingSlashIsIgnored(): void
    {
        $r = new Router();
        $r->add('GET', '/health', 'h');
        $this->assertSame(['h', []], $r->match('GET', '/health/'));
    }

    public function testUnknownPathIsNotFoundAndWrongMethodIsMethodNotAllowed(): void
    {
        $r = new Router();
        $r->add('GET', '/products', 'list');
        $this->assertSame('NOT_FOUND', $r->match('GET', '/nothing'));
        $this->assertSame('METHOD_NOT_ALLOWED', $r->match('DELETE', '/products'));
    }

    public function testAParameterDoesNotSwallowSlashes(): void
    {
        $r = new Router();
        $r->add('GET', '/products/:id', 'one');
        $this->assertSame('NOT_FOUND', $r->match('GET', '/products/a/b'));
    }
}
