<?php
declare(strict_types=1);

namespace App\Domain\Settings;

use App\Core\Loyalty;
use App\Core\Money;
use App\Db\Database;
use App\Domain\DomainError;

final class SettingsService
{
    public function __construct(private readonly Database $db)
    {
    }

    /** The shop's loyalty rules (the agreed defaults until the owner changes them). @return array<string, mixed> */
    public function getLoyalty(string $branchId): array
    {
        return $this->loadLoyalty($branchId) ?? Loyalty::defaultConfig();
    }

    /** @return array<string, mixed>|null */
    public function loadLoyalty(string $branchId): ?array
    {
        $r = $this->db->one('SELECT * FROM loyalty_settings WHERE branch_id = ?', [$branchId]);
        if ($r === null) {
            return null;
        }
        return [
            'enabled' => (int) $r['enabled'] === 1,
            'mode' => $r['mode'],
            'minBillAmount' => (int) $r['min_bill_amount'],
            'unitAmount' => (int) $r['unit_amount'],
            'pointsPerUnit' => (int) $r['points_per_unit'],
            'redeemValuePerPoint' => (int) $r['redeem_value_per_point'],
        ];
    }

    /** @param array<string, mixed> $config @return array<string, mixed> */
    public function setLoyalty(string $branchId, array $config): array
    {
        $whole = static fn (mixed $n): bool => Money::isWhole($n) && $n >= 0;
        $errors = [];
        if (!is_bool($config['enabled'] ?? null)) {
            $errors[] = 'ENABLED_INVALID';
        }
        if (!in_array($config['mode'] ?? null, ['PER_BILL', 'MONTHLY'], true)) {
            $errors[] = 'MODE_INVALID';
        }
        if (!$whole($config['minBillAmount'] ?? null)) {
            $errors[] = 'MIN_BILL_INVALID';
        }
        if (!$whole($config['unitAmount'] ?? null) || (int) $config['unitAmount'] === 0) {
            $errors[] = 'UNIT_AMOUNT_INVALID';
        }
        if (!$whole($config['pointsPerUnit'] ?? null)) {
            $errors[] = 'POINTS_PER_UNIT_INVALID';
        }
        if (!$whole($config['redeemValuePerPoint'] ?? null)) {
            $errors[] = 'REDEEM_VALUE_INVALID';
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }

        $clean = [
            'enabled' => $config['enabled'],
            'mode' => $config['mode'],
            'minBillAmount' => (int) $config['minBillAmount'],
            'unitAmount' => (int) $config['unitAmount'],
            'pointsPerUnit' => (int) $config['pointsPerUnit'],
            'redeemValuePerPoint' => (int) $config['redeemValuePerPoint'],
        ];
        $this->db->run(
            'INSERT INTO loyalty_settings (branch_id, enabled, mode, min_bill_amount, unit_amount, points_per_unit, redeem_value_per_point) VALUES (?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), mode = VALUES(mode), min_bill_amount = VALUES(min_bill_amount), unit_amount = VALUES(unit_amount), points_per_unit = VALUES(points_per_unit), redeem_value_per_point = VALUES(redeem_value_per_point)',
            [$branchId, $clean['enabled'] ? 1 : 0, $clean['mode'], $clean['minBillAmount'], $clean['unitAmount'], $clean['pointsPerUnit'], $clean['redeemValuePerPoint']],
        );
        return $clean;
    }
}
