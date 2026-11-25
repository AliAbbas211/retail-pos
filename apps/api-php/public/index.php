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

// Browsers (the web admin) call from another address; the API itself is protected by tokens, not by cookies.
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Authorization, Content-Type');
header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
header('X-Content-Type-Options: nosniff');
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

try {
    $config = Config::load($_ENV + $_SERVER + getenv(), $root . '/config.php');
} catch (ConfigException $e) {
    error_log('[pos-api] ' . $e->getMessage());
    (new Response(500, ['error' => 'SERVER_NOT_CONFIGURED']))->send();
    exit;
}

$app = new App(Database::fromConfig($config), $config->jwtSecret, $config->tokenHours);
$app->handle(Request::fromGlobals())->send();
