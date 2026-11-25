<?php
declare(strict_types=1);

namespace App\Http;

/** Maps METHOD + path (with :params) to a handler. */
final class Router
{
    /** @var list<array{string, string, mixed}> */
    private array $routes = [];

    public function add(string $method, string $pattern, mixed $handler): void
    {
        $regex = '#^' . preg_replace('#:([A-Za-z_]+)#', '(?P<$1>[^/]+)', $pattern) . '$#';
        $this->routes[] = [$method, $regex, $handler];
    }

    /**
     * @return array{0: mixed, 1: array<string, string>}|'NOT_FOUND'|'METHOD_NOT_ALLOWED'
     */
    public function match(string $method, string $path): array|string
    {
        $path = '/' . trim($path, '/');
        $pathMatched = false;
        foreach ($this->routes as [$m, $regex, $handler]) {
            if (preg_match($regex, $path, $found) === 1) {
                $pathMatched = true;
                if ($m === $method) {
                    $params = array_filter($found, 'is_string', ARRAY_FILTER_USE_KEY);
                    return [$handler, $params];
                }
            }
        }
        return $pathMatched ? 'METHOD_NOT_ALLOWED' : 'NOT_FOUND';
    }
}
