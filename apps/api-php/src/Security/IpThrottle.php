<?php
declare(strict_types=1);

namespace App\Security;

use App\Db\Database;
use App\Domain\DomainError;
use App\Support\Iso;

/**
 * Brute-force protection across *accounts*, keyed by the caller's IP instead of one identifier/phone.
 * Per-account lockout (AuthService, CustomerAuthService) stops someone hammering one account, but
 * does nothing about an attacker spraying many different identifiers from the same IP -- this closes
 * that gap. Shared by staff login and customer login; a higher threshold than the per-account one
 * because one IP (a shop's shared wifi, a NAT) legitimately carries many real users' attempts.
 */
final class IpThrottle
{
    private const MAX_FAILED_ATTEMPTS = 20;
    private const LOCK_MINUTES = 15;

    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(private readonly Database $db, private readonly \Closure $now)
    {
    }

    /** Call before even looking up the account. @throws DomainError('TOO_MANY_ATTEMPTS') */
    public function assertNotLocked(string $ip): void
    {
        $row = $this->db->one('SELECT locked_until FROM ip_login_attempts WHERE ip = ?', [$ip]);
        if ($row !== null && $row['locked_until'] !== null && new \DateTimeImmutable(Iso::fromDb($row['locked_until'])) > ($this->now)()) {
            throw new DomainError('TOO_MANY_ATTEMPTS');
        }
    }

    /** Call after a failed login attempt (wrong password, unknown identifier -- anything that didn't succeed). */
    public function recordFailure(string $ip): void
    {
        $now = ($this->now)();
        $row = $this->db->one('SELECT failed_attempts FROM ip_login_attempts WHERE ip = ?', [$ip]);
        $failed = ($row['failed_attempts'] ?? 0) + 1;
        $lockedUntil = $failed >= self::MAX_FAILED_ATTEMPTS ? Iso::toDb($now->modify('+' . self::LOCK_MINUTES . ' minutes')) : null;
        $attempts = $lockedUntil !== null ? 0 : $failed;

        if ($row === null) {
            $this->db->run('INSERT INTO ip_login_attempts (ip, failed_attempts, locked_until, updated_at) VALUES (?, ?, ?, ?)', [$ip, $attempts, $lockedUntil, Iso::toDb($now)]);
        } else {
            $this->db->run('UPDATE ip_login_attempts SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE ip = ?', [$attempts, $lockedUntil, Iso::toDb($now), $ip]);
        }
    }

    /** Call after a successful login, so a real user typing their password right doesn't stay counted. */
    public function recordSuccess(string $ip): void
    {
        $this->db->run('UPDATE ip_login_attempts SET failed_attempts = 0, locked_until = NULL WHERE ip = ?', [$ip]);
    }
}
