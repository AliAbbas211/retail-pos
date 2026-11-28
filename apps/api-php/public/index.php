<?php
declare(strict_types=1);

/**
 * Entry point: every request lands here (see .htaccess).
 * The program files may sit next to this folder (development) or in ../../pos-api (shared hosting,
 * outside the public web folder, which is safer).
 */

use App\Config;
use App\ConfigException;
use App\Db\Database;
use App\Http\App;
use App\Http\Cors;
use App\Http\Request;
use App\Http\Response;

$root = null;
foreach ([getenv('POS_APP_ROOT') ?: null, dirname(__DIR__), dirname(__DIR__, 2) . '/pos-api'] as $candidate) {
    if ($candidate !== null && is_file($candidate . '/src/autoload.php')) {
        $root = $candidate;
        break;
    }
}
if ($root === null) {
    error_log('[pos-api] program files not found (expected ../pos-api or POS_APP_ROOT)');
    http_response_code(500);
    header('Content-Type: application/json');
    echo '{"error":"SERVER_NOT_CONFIGURED"}';
    exit;
}
require $root . '/src/autoload.php';

$requestOrigin = $_SERVER['HTTP_ORIGIN'] ?? null;
$requestHost = $_SERVER['HTTP_HOST'] ?? null;

/**
 * Browsers (the web admin / customer app) call from another address; the API itself is protected
 * by tokens, not by cookies. Reflects same-origin calls by default (the common Hostinger setup
 * where the admin panel and API share one domain); ALLOWED_ORIGINS in config.php/env adds any
 * domain hosted elsewhere. See src/Http/Cors.php.
 */
$sendCorsHeaders = static function (array $allowedOrigins) use ($requestOrigin, $requestHost): void {
    $origin = Cors::originFor($allowedOrigins, $requestOrigin, $requestHost);
    if ($origin !== null) {
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Vary: Origin');
    }
    header('Access-Control-Allow-Headers: Authorization, Content-Type');
    header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
    header('X-Content-Type-Options: nosniff');
};

try {
    $config = Config::load($_ENV + $_SERVER + getenv(), $root . '/config.php');
} catch (ConfigException $e) {
    error_log('[pos-api] ' . $e->getMessage());
    $sendCorsHeaders([]);
    (new Response(500, ['error' => 'SERVER_NOT_CONFIGURED']))->send();
    exit;
}

$sendCorsHeaders($config->allowedOrigins);
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$app = new App(Database::fromConfig($config), $config->jwtSecret, $config->tokenHours);
$app->handle(Request::fromGlobals())->send();
