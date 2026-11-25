<?php
declare(strict_types=1);

// Shared start-up of the command-line scripts: autoloader, settings, database.
use App\Config;
use App\Db\Database;

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
$root = dirname(__DIR__);
require $root . '/src/autoload.php';

function boot_db(string $root): Database
{
    try {
        return Database::fromConfig(Config::load($_ENV + $_SERVER + getenv(), $root . '/config.php'));
    } catch (\App\ConfigException $e) {
        fwrite(STDERR, $e->getMessage() . "\n");
        exit(2);
    }
}
