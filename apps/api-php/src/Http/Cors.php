<?php
declare(strict_types=1);

namespace App\Http;

/**
 * What `Access-Control-Allow-Origin` to send back, or none at all. Bearer-token auth means wide-open
 * CORS isn't a CSRF risk, but a browser still needs an explicit header to read the response across
 * origins, so an unconfigured deployment (admin panel + API on the same domain, the common Hostinger
 * shared-hosting setup) is served by just reflecting same-origin calls; a deployment that splits the
 * admin/customer apps onto another domain adds it to ALLOWED_ORIGINS. Mirrors apps/api/src/cors.ts.
 */
final class Cors
{
    /** @param list<string> $allowedOrigins */
    public static function originFor(array $allowedOrigins, ?string $requestOrigin, ?string $requestHost): ?string
    {
        if ($requestOrigin === null || $requestOrigin === '') {
            return null;
        }
        if (in_array($requestOrigin, $allowedOrigins, true)) {
            return $requestOrigin;
        }
        $originHost = parse_url($requestOrigin, PHP_URL_HOST);
        if ($originHost === false || $originHost === null) {
            return null;
        }
        return $requestHost !== null && $originHost === $requestHost ? $requestOrigin : null;
    }
}
