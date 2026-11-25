<?php
declare(strict_types=1);

namespace Tests\Unit;

use App\Http\Jwt;
use PHPUnit\Framework\TestCase;

final class JwtTest extends TestCase
{
    private const SECRET = 'test-secret-test-secret-test-secret';

    public function testSignedTokenVerifiesAndCarriesTheClaims(): void
    {
        $token = Jwt::sign(['sub' => 'u1', 'role' => 'OWNER'], self::SECRET, 3600, 1_000);
        $claims = Jwt::verify($token, self::SECRET, 1_500);
        $this->assertSame('u1', $claims['sub']);
        $this->assertSame(1_000, $claims['iat']);
        $this->assertSame(4_600, $claims['exp']);
    }

    public function testAnExpiredTokenIsRefused(): void
    {
        $token = Jwt::sign(['sub' => 'u1'], self::SECRET, 3600, 1_000);
        $this->assertNull(Jwt::verify($token, self::SECRET, 4_600));
        $this->assertNotNull(Jwt::verify($token, self::SECRET, 4_599));
    }

    public function testATokenSignedWithAnotherSecretOrChangedByHandIsRefused(): void
    {
        $token = Jwt::sign(['sub' => 'u1', 'role' => 'CASHIER'], self::SECRET, 3600, 1_000);
        $this->assertNull(Jwt::verify($token, 'another-secret-another-secret-12345', 1_001));

        [$h, $p, $s] = explode('.', $token);
        $forged = rtrim(strtr(base64_encode(json_encode(['sub' => 'u1', 'role' => 'OWNER', 'iat' => 1_000, 'exp' => 99_999])), '+/', '-_'), '=');
        $this->assertNull(Jwt::verify("$h.$forged.$s", self::SECRET, 1_001));
    }

    public function testGarbageIsRefusedWithoutAnError(): void
    {
        foreach (['', 'abc', 'a.b', 'a.b.c', 'abc.def.ghi', '...'] as $bad) {
            $this->assertNull(Jwt::verify($bad, self::SECRET, 1_001), "'$bad'");
        }
    }

    public function testTheNoneAlgorithmTrickIsRefused(): void
    {
        $b64 = static fn (array $a): string => rtrim(strtr(base64_encode(json_encode($a)), '+/', '-_'), '=');
        $token = $b64(['alg' => 'none', 'typ' => 'JWT']) . '.' . $b64(['sub' => 'u1', 'exp' => 99_999]) . '.';
        $this->assertNull(Jwt::verify($token, self::SECRET, 1_001));
    }
}
