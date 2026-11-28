<?php
declare(strict_types=1);

namespace App;

final class ConfigException extends \RuntimeException
{
    /** @param list<string> $problems */
    public function __construct(public readonly array $problems)
    {
        // Names the setting only, never its value: logs must not leak passwords or secrets.
        parent::__construct('Bad configuration: ' . implode('; ', $problems));
    }
}

final class Config
{
    private const MIN_SECRET_LENGTH = 32;

    private function __construct(
        public readonly string $dbHost,
        public readonly int $dbPort,
        public readonly string $dbName,
        public readonly string $dbUser,
        public readonly string $dbPass,
        public readonly string $jwtSecret,
        public readonly int $tokenHours,
        /** Extra browser origins (besides the API's own) allowed to call it, e.g. a separately-hosted admin panel. */
        public readonly array $allowedOrigins = [],
    ) {
    }

    /**
     * Settings come from environment variables, or (shared hosting often has none) from a config.php file
     * that returns an array with the same names. An environment variable wins over the file.
     *
     * @param array<string, string|false|null> $env
     */
    public static function load(array $env, ?string $file = null): self
    {
        $fromFile = [];
        if ($file !== null && is_file($file)) {
            $loaded = require $file;
            $fromFile = is_array($loaded) ? $loaded : [];
        }
        $get = static function (string $key) use ($env, $fromFile): ?string {
            $v = $env[$key] ?? null;
            if ($v === null || $v === false || $v === '') {
                $v = $fromFile[$key] ?? null;
            }
            return $v === null || $v === false || $v === '' ? null : (string) $v;
        };

        $problems = [];
        $name = $get('DB_NAME');
        $user = $get('DB_USER');
        if ($name === null) {
            $problems[] = 'DB_NAME is missing';
        }
        if ($user === null) {
            $problems[] = 'DB_USER is missing';
        }
        $portText = $get('DB_PORT') ?? '3306';
        if (!ctype_digit($portText) || (int) $portText < 1 || (int) $portText > 65535) {
            $problems[] = 'DB_PORT must be a whole number from 1 to 65535';
        }
        $hoursText = $get('TOKEN_HOURS') ?? '12';
        if (!ctype_digit($hoursText) || (int) $hoursText < 1 || (int) $hoursText > 720) {
            $problems[] = 'TOKEN_HOURS must be a whole number from 1 to 720';
        }
        $secret = $get('JWT_SECRET') ?? '';
        if (strlen($secret) < self::MIN_SECRET_LENGTH) {
            $problems[] = 'JWT_SECRET must be at least ' . self::MIN_SECRET_LENGTH . ' characters';
        }
        if ($problems !== []) {
            throw new ConfigException($problems);
        }
        $allowedOrigins = array_values(array_filter(array_map('trim', explode(',', $get('ALLOWED_ORIGINS') ?? ''))));
        return new self($get('DB_HOST') ?? 'localhost', (int) $portText, (string) $name, (string) $user, $get('DB_PASS') ?? '', $secret, (int) $hoursText, $allowedOrigins);
    }
}
