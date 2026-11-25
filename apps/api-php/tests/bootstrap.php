<?php
declare(strict_types=1);

// No Composer needed on the server or here: a tiny autoloader maps App\ to src/ and Tests\ to tests/.
spl_autoload_register(static function (string $class): void {
    $maps = ['App\\' => __DIR__ . '/../src/', 'Tests\\' => __DIR__ . '/'];
    foreach ($maps as $prefix => $dir) {
        if (str_starts_with($class, $prefix)) {
            $file = $dir . str_replace('\\', '/', substr($class, strlen($prefix))) . '.php';
            if (is_file($file)) {
                require $file;
            }
        }
    }
});
