<?php
declare(strict_types=1);

// Creates or updates the tables. Safe to run again after every upload.   php bin/migrate.php
require __DIR__ . '/_boot.php';

$applied = \App\Db\Migrator::run(boot_db($root), $root . '/migrations');
fwrite(STDOUT, $applied === [] ? "Database already up to date.\n" : 'Applied: ' . implode(', ', $applied) . "\n");
