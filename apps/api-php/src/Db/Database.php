<?php
declare(strict_types=1);

namespace App\Db;

use App\Config;

/**
 * One MySQL/MariaDB connection with: UTC times, real prepared statements, unique-rule errors with the rule's
 * name, and transactions that join when nested and are retried when MySQL reports a deadlock.
 */
final class Database
{
    /** Errors that usually pass in a moment: cannot connect, server gone, connection lost, too many connections. */
    private const TEMPORARY_CONNECT_ERRORS = [2002, 2006, 2013, 1040, 1203];
    /** Seconds to wait before each new try (5 tries in all, about 3 seconds at most). */
    private const RETRY_WAITS = [0.15, 0.4, 0.9, 1.5];

    private ?\PDO $pdo = null;
    private int $depth = 0;
    /** @var \Closure(string, string, string, array<int, mixed>): \PDO */
    private readonly \Closure $connector;
    /** @var \Closure(float): void */
    private readonly \Closure $sleep;

    /**
     * @param \Closure(string, string, string, array<int, mixed>): \PDO|null $connector replaceable in tests
     * @param \Closure(float): void|null $sleep replaceable in tests
     */
    public function __construct(
        private readonly string $host,
        private readonly int $port,
        private readonly string $name,
        private readonly string $user,
        private readonly string $pass,
        ?\Closure $connector = null,
        ?\Closure $sleep = null,
    ) {
        $this->connector = $connector ?? static fn (string $dsn, string $u, string $p, array $o): \PDO => new \PDO($dsn, $u, $p, $o);
        $this->sleep = $sleep ?? static function (float $seconds): void {
            usleep((int) round($seconds * 1_000_000));
        };
    }

    public static function fromConfig(Config $c): self
    {
        return new self($c->dbHost, $c->dbPort, $c->dbName, $c->dbUser, $c->dbPass);
    }

    public function pdo(): \PDO
    {
        if ($this->pdo === null) {
            $dsn = sprintf('mysql:host=%s;port=%d;', $this->host, $this->port)
                . ($this->name === '' ? '' : sprintf('dbname=%s;', $this->name)) . 'charset=utf8mb4';
            $options = [
                \PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION,
                \PDO::ATTR_DEFAULT_FETCH_MODE => \PDO::FETCH_ASSOC,
                // Real prepared statements keep BIGINT as int and stop multi-statement injection.
                \PDO::ATTR_EMULATE_PREPARES => false,
                \PDO::ATTR_STRINGIFY_FETCHES => false,
            ];
            $this->pdo = $this->connectWithRetry($dsn, $options);
            $this->pdo->exec("SET time_zone = '+00:00', sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION,ERROR_FOR_DIVISION_BY_ZERO'");
        }
        return $this->pdo;
    }

    /**
     * Shared hosting can refuse a brand-new connection for a moment (e.g. "2002 Operation not permitted" when many
     * requests arrive together). Wait a little and try again; any other error (wrong password...) is shown at once.
     *
     * @param array<int, mixed> $options
     */
    private function connectWithRetry(string $dsn, array $options): \PDO
    {
        for ($try = 0;; $try++) {
            try {
                return ($this->connector)($dsn, $this->user, $this->pass, $options);
            } catch (\PDOException $e) {
                $number = is_int($e->getCode()) ? $e->getCode() : (preg_match('/\[(\d{4})\]/', $e->getMessage(), $m) === 1 ? (int) $m[1] : 0);
                $temporary = in_array($number, self::TEMPORARY_CONNECT_ERRORS, true);
                if (!$temporary || !isset(self::RETRY_WAITS[$try])) {
                    throw $e;
                }
                ($this->sleep)(self::RETRY_WAITS[$try]);
            }
        }
    }

    /** @param list<mixed> $params */
    public function run(string $sql, array $params = []): \PDOStatement
    {
        try {
            $stmt = $this->pdo()->prepare($sql);
            $stmt->execute($params);
            return $stmt;
        } catch (\PDOException $e) {
            if (($e->errorInfo[1] ?? null) === 1062) {
                throw new UniqueViolation(self::constraintName($e->getMessage()), $e);
            }
            throw $e;
        }
    }

    /** @param list<mixed> $params @return list<array<string, mixed>> */
    public function all(string $sql, array $params = []): array
    {
        return $this->run($sql, $params)->fetchAll();
    }

    /** @param list<mixed> $params @return array<string, mixed>|null */
    public function one(string $sql, array $params = []): ?array
    {
        $row = $this->run($sql, $params)->fetch();
        return $row === false ? null : $row;
    }

    /** First column of the first row, or null. @param list<mixed> $params */
    public function value(string $sql, array $params = []): mixed
    {
        $row = $this->run($sql, $params)->fetch(\PDO::FETCH_NUM);
        return $row === false ? null : $row[0];
    }

    public function inTransaction(): bool
    {
        return $this->depth > 0;
    }

    /**
     * Everything inside succeeds together or is undone together. Called inside another transaction it simply joins it.
     * On a deadlock MySQL cancels one of the two; the whole closure is run again (so it must be safe to repeat).
     *
     * @template T
     * @param callable(self): T $fn
     * @return T
     */
    public function transaction(callable $fn, int $attempts = 3): mixed
    {
        if ($this->depth > 0) {
            return $fn($this);
        }
        for ($try = 1;; $try++) {
            $pdo = $this->pdo();
            $pdo->beginTransaction();
            $this->depth = 1;
            try {
                $result = $fn($this);
                $pdo->commit();
                return $result;
            } catch (\Throwable $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                if ($try < $attempts && self::isDeadlock($e)) {
                    usleep(random_int(5_000, 40_000));
                    continue;
                }
                throw $e;
            } finally {
                $this->depth = 0;
            }
        }
    }

    public function close(): void
    {
        $this->pdo = null;
    }

    private static function isDeadlock(\Throwable $e): bool
    {
        return $e instanceof \PDOException && ($e->errorInfo[1] ?? null) === 1213;
    }

    /** MariaDB says `for key 'users_identifier_uq'`, MySQL 8 says `for key 'users.users_identifier_uq'`. */
    private static function constraintName(string $message): string
    {
        return preg_match("/for key '(?:[^'.]*\\.)?([^']+)'/", $message, $m) === 1 ? $m[1] : 'unknown';
    }
}
