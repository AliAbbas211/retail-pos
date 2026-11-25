<?php
// Copy to config.php and fill in. config.php must NOT be committed or shared.
// Hostinger: hPanel -> Databases -> MySQL Databases shows the database name, user and password.
return [
    'DB_HOST' => 'localhost',
    'DB_NAME' => 'u123456789_pos',
    'DB_USER' => 'u123456789_pos',
    'DB_PASS' => 'change-me',
    // At least 32 random characters, e.g. from: php -r "echo bin2hex(random_bytes(32));"
    'JWT_SECRET' => 'change-me-to-a-long-random-text-of-32-or-more-characters',
    'TOKEN_HOURS' => '12',
];
