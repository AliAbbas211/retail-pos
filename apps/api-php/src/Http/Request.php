<?php
declare(strict_types=1);

namespace App\Http;

/** What the web server received, reduced to what the API needs. Header names are lower case. */
final class Request
{
    /**
     * @param array<string, string> $headers
     * @param array<string, mixed> $query
     */
    public function __construct(
        public readonly string $method,
        public readonly string $path,
        public readonly array $headers = [],
        public readonly array $query = [],
        public readonly string $rawBody = '',
        public readonly string $ip = 'unknown',
    ) {
    }

    public function header(string $name): ?string
    {
        return $this->headers[strtolower($name)] ?? null;
    }

    /** The token after "Bearer ", or null. */
    public function bearerToken(): ?string
    {
        $h = $this->header('authorization');
        if ($h !== null && preg_match('/^Bearer\s+(\S+)$/i', $h, $m) === 1) {
            return $m[1];
        }
        return null;
    }

    /** Builds the request from PHP's globals (Apache / PHP built-in server). */
    public static function fromGlobals(): self
    {
        $headers = [];
        foreach ($_SERVER as $k => $v) {
            if (is_string($v) && str_starts_with($k, 'HTTP_')) {
                $headers[strtolower(str_replace('_', '-', substr($k, 5)))] = $v;
            }
        }
        // Some Apache setups hand the header over under another name.
        $headers['authorization'] ??= $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? ($_SERVER['PHP_AUTH_DIGEST'] ?? null);
        if (isset($_SERVER['CONTENT_TYPE'])) {
            $headers['content-type'] = (string) $_SERVER['CONTENT_TYPE'];
        }
        $headers = array_filter($headers, 'is_string');

        $path = (string) parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
        $script = (string) ($_SERVER['SCRIPT_NAME'] ?? '');
        // Installed in a folder (e.g. https://shop.pk/api/...): drop the folder from the path.
        if (basename($script) === 'index.php') {
            $base = rtrim(str_replace('\\', '/', dirname($script)), '/');
            if ($base !== '' && ($path === $base || str_starts_with($path, $base . '/'))) {
                $path = substr($path, strlen($base)) ?: '/';
            }
        }
        $path = rawurldecode($path);
        if (str_starts_with($path, '/index.php')) {
            $path = substr($path, strlen('/index.php')) ?: '/';
        }

        // Hostinger/shared hosting may sit behind a proxy that sets X-Forwarded-For; fall back to
        // REMOTE_ADDR. First entry only (the client), since later entries are proxy-added and
        // trivially spoofable anyway -- this is a throttle key, not an authorization decision.
        $forwarded = $headers['x-forwarded-for'] ?? null;
        $ip = $forwarded !== null ? trim(explode(',', $forwarded)[0]) : (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown');

        return new self((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'), $path, $headers, $_GET, (string) file_get_contents('php://input'), $ip !== '' ? $ip : 'unknown');
    }
}
