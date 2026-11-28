<?php
declare(strict_types=1);

namespace Tests\Unit;

use App\Http\Cors;
use PHPUnit\Framework\TestCase;

/** Port of apps/api/test/cors.test.ts — same CORS origin logic on PHP/MySQL. */
final class CorsTest extends TestCase
{
    public function testAllowsNothingWhenTheRequestHasNoOriginHeader(): void
    {
        $this->assertNull(Cors::originFor([], null, 'shop.pk'));
    }

    public function testReflectsAnOriginThatIsExplicitlyAllowListedEvenOnADifferentHost(): void
    {
        $this->assertSame(
            'https://admin.elsewhere.com',
            Cors::originFor(['https://admin.elsewhere.com'], 'https://admin.elsewhere.com', 'api.shop.pk'),
        );
    }

    public function testReflectsASameOriginCallByDefaultWithNoConfigurationNeeded(): void
    {
        $this->assertSame('https://shop.pk', Cors::originFor([], 'https://shop.pk', 'shop.pk'));
    }

    public function testRefusesAnOriginThatIsNeitherAllowListedNorSameOrigin(): void
    {
        $this->assertNull(Cors::originFor([], 'https://evil.example', 'shop.pk'));
    }

    public function testRefusesAMalformedOriginHeaderInsteadOfThrowing(): void
    {
        $this->assertNull(Cors::originFor([], 'not a url', 'shop.pk'));
    }
}
