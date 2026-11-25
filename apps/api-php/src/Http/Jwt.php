<?php
declare(strict_types=1);

namespace App\Http;

/** Minimal HS256 JSON Web Token (no Composer package needed on shared hosting). */
final class Jwt
{
    private static function b64(string $raw): string
    {
        return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    }

    private static function unb64(string $text): string|false
    {
        return base64_decode(strtr($text, '-_', '+/'), true);
    }

    /** @param array<string, mixed> $claims */
    public static function sign(array $claims, string $secret, int $ttlSeconds, ?int $now = null): string
    {
        $now ??= time();
        $header = self::b64(json_encode(['alg' => 'HS256', 'typ' => 'JWT'], JSON_THROW_ON_ERROR));
        $payload = self::b64(json_encode($claims + ['iat' => $now, 'exp' => $now + $ttlSeconds], JSON_THROW_ON_ERROR));
        return "$header.$payload." . self::b64(hash_hmac('sha256', "$header.$payload", $secret, true));
    }

    /**
     * Returns the claims, or null for anything wrong: bad shape, other algorithm, bad signature, expired.
     * @return array<string, mixed>|null
     */
    public static function verify(string $token, string $secret, ?int $now = null): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 3 || $parts[0] === '' || $parts[1] === '' || $parts[2] === '') {
            return null;
        }
        [$header, $payload, $signature] = $parts;
        $head = json_decode((string) self::unb64($header), true);
        if (!is_array($head) || ($head['alg'] ?? null) !== 'HS256') {
            return null;
        }
        $expected = self::b64(hash_hmac('sha256', "$header.$payload", $secret, true));
        if (!hash_equals($expected, $signature)) {
            return null;
        }
        $claims = json_decode((string) self::unb64($payload), true);
        if (!is_array($claims) || !isset($claims['exp']) || !is_int($claims['exp'])) {
            return null;
        }
        return ($now ?? time()) < $claims['exp'] ? $claims : null;
    }
}
