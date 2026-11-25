<?php
declare(strict_types=1);

namespace Tests\Support;

/**
 * A throwaway MariaDB (MySQL-compatible) for the tests, started once per PHPUnit run and removed at the end.
 * Set TEST_DB_PORT (and optionally TEST_DB_HOST/USER/PASS) to use a server that is already running instead.
 */
final class MariaDbServer
{
    /** @var array{host: string, port: int, user: string, pass: string}|null */
    private static ?array $params = null;
    /** @var resource|null */
    private static $process = null;
    private static string $dir = '';

    /** @return array{host: string, port: int, user: string, pass: string} */
    public static function params(): array
    {
        if (self::$params !== null) {
            return self::$params;
        }
        $port = getenv('TEST_DB_PORT');
        if ($port !== false && $port !== '') {
            return self::$params = [
                'host' => getenv('TEST_DB_HOST') ?: '127.0.0.1',
                'port' => (int) $port,
                'user' => getenv('TEST_DB_USER') ?: 'root',
                'pass' => getenv('TEST_DB_PASS') ?: '',
            ];
        }
        return self::$params = self::start();
    }

    /** @return array{host: string, port: int, user: string, pass: string} */
    private static function start(): array
    {
        $asRoot = function_exists('posix_geteuid') ? posix_geteuid() === 0 : false;
        self::$dir = sys_get_temp_dir() . '/retail-pos-mysql-' . bin2hex(random_bytes(4));
        mkdir(self::$dir, 0700);
        $runAs = '';
        if ($asRoot) {
            // MariaDB refuses to run as root, so the data folder and the server belong to the `mysql` user.
            exec('chown mysql:mysql ' . escapeshellarg(self::$dir));
            $runAs = 'setpriv --reuid=mysql --regid=mysql --clear-groups ';
        }
        $data = self::$dir . '/data';
        exec(sprintf('mariadb-install-db --no-defaults --datadir=%s --auth-root-authentication-method=normal --skip-test-db %s >/dev/null 2>&1', escapeshellarg($data), $asRoot ? '--user=mysql' : ''), $out, $code);
        if ($code !== 0) {
            throw new \RuntimeException('mariadb-install-db failed; install mariadb-server or set TEST_DB_PORT');
        }

        $sock = self::$dir . '/sock';
        $port = self::freePort();
        $cmd = sprintf(
            '%smariadbd --no-defaults --datadir=%s --socket=%s --port=%d --bind-address=127.0.0.1 --pid-file=%s --skip-name-resolve --innodb-flush-log-at-trx-commit=0 --innodb-buffer-pool-size=64M --max-connections=200 --character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci',
            $runAs,
            escapeshellarg($data),
            escapeshellarg($sock),
            $port,
            escapeshellarg(self::$dir . '/pid'),
        );
        self::$process = proc_open($cmd, [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
        register_shutdown_function([self::class, 'stop']);

        for ($i = 0; $i < 240; $i++) {
            try {
                new \PDO("mysql:host=127.0.0.1;port=$port", 'root', '');
                return ['host' => '127.0.0.1', 'port' => $port, 'user' => 'root', 'pass' => ''];
            } catch (\PDOException) {
                usleep(250_000);
            }
        }
        throw new \RuntimeException('MariaDB did not start in 60 seconds');
    }

    public static function stop(): void
    {
        if (self::$process !== null) {
            $status = proc_get_status(self::$process);
            if ($status['running']) {
                posix_kill($status['pid'], SIGTERM);
                for ($i = 0; $i < 40 && proc_get_status(self::$process)['running']; $i++) {
                    usleep(250_000);
                }
            }
            proc_close(self::$process);
            self::$process = null;
        }
        if (self::$dir !== '' && is_dir(self::$dir)) {
            exec('rm -rf ' . escapeshellarg(self::$dir));
            self::$dir = '';
        }
    }

    private static function freePort(): int
    {
        $s = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
        $name = stream_socket_get_name($s, false);
        fclose($s);
        return (int) substr((string) strrchr((string) $name, ':'), 1);
    }
}
