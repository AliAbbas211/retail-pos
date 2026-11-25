<?php
declare(strict_types=1);

namespace App\Core;

/**
 * Loyalty points. Config keys: enabled, mode (PER_BILL | MONTHLY), minBillAmount, unitAmount,
 * pointsPerUnit, redeemValuePerPoint. Points = floor(spend / unitAmount) * pointsPerUnit.
 */
final class Loyalty
{
    /** @return array<string, mixed> */
    public static function defaultConfig(): array
    {
        return [
            'enabled' => true,
            'mode' => 'PER_BILL',
            'minBillAmount' => 1_000_000, // Rs 10,000
            'unitAmount' => 10_000,       // 1 point per Rs 100
            'pointsPerUnit' => 1,
            'redeemValuePerPoint' => 100, // 1 point = Rs 1
        ];
    }

    /** @param array<string, mixed>|null $config */
    private static function cfg(?array $config): array
    {
        return $config ?? self::defaultConfig();
    }

    /** Total points a period spend is entitled to (0 below the threshold). @param array<string, mixed>|null $config */
    public static function periodEntitlement(mixed $totalSpend, ?array $config = null): int
    {
        $c = self::cfg($config);
        $spend = Money::assertPaisa($totalSpend, 'spend');
        if ($spend < $c['minBillAmount']) {
            return 0;
        }
        return intdiv($spend, (int) $c['unitAmount']) * (int) $c['pointsPerUnit'];
    }

    /**
     * Points earned by one bill. PER_BILL ignores $period; MONTHLY uses it.
     * @param array<string, mixed>|null $config
     * @param array<string, mixed>|null $period ['spendBefore' => paisa, 'pointsEarnedInPeriod' => int]
     */
    public static function earnedPoints(mixed $payableTotal, ?array $config = null, ?array $period = null): int
    {
        $c = self::cfg($config);
        $payable = Money::assertPaisa($payableTotal, 'payable total');
        if ($payable < 0) {
            throw new \InvalidArgumentException('payable total must not be negative');
        }
        if (!$c['enabled']) {
            return 0;
        }
        if ($c['mode'] === 'PER_BILL') {
            return self::periodEntitlement($payable, $c);
        }
        $spendBefore = Money::assertPaisa($period['spendBefore'] ?? 0, 'spendBefore');
        $alreadyEarned = $period['pointsEarnedInPeriod'] ?? 0;
        return max(0, self::periodEntitlement($spendBefore + $payable, $c) - $alreadyEarned);
    }

    /** Signed correction for MONTHLY mode. @param array<string, mixed>|null $config */
    public static function reconcilePeriodPoints(mixed $periodSpend, int $pointsEarnedInPeriod, ?array $config = null): int
    {
        $c = self::cfg($config);
        if (!$c['enabled']) {
            return 0;
        }
        return self::periodEntitlement($periodSpend, $c) - $pointsEarnedInPeriod;
    }

    private static function assertPoints(mixed $points): int
    {
        if (!is_int($points) || $points < 0) {
            throw new \InvalidArgumentException('points must be a non-negative integer');
        }
        return $points;
    }

    /** @param array<string, mixed>|null $config */
    public static function pointsToValue(mixed $points, ?array $config = null): int
    {
        $p = self::assertPoints(Money::isWhole($points) ? (int) $points : $points);
        return $p * (int) self::cfg($config)['redeemValuePerPoint'];
    }

    /**
     * Most points a customer can spend on this bill: bounded by balance and by the bill total.
     * A redeem value of 0 means points are worth nothing, so only the balance limits it.
     * @param array<string, mixed>|null $config
     */
    public static function maxRedeemablePoints(int $balance, int $billTotal, ?array $config = null): int
    {
        $c = self::cfg($config);
        if (!$c['enabled'] || $billTotal <= 0 || $balance <= 0) {
            return 0;
        }
        if ((int) $c['redeemValuePerPoint'] === 0) {
            return $balance;
        }
        return min($balance, intdiv($billTotal, (int) $c['redeemValuePerPoint']));
    }

    /** Points to take back when part of a bill is refunded: proportional, rounded up, never more than earned. */
    public static function pointsToReverseOnReturn(int $earnedPoints, int $billNet, int $refundedAmount): int
    {
        if ($earnedPoints <= 0 || $billNet <= 0 || $refundedAmount <= 0) {
            return 0;
        }
        $refunded = min($refundedAmount, $billNet);
        $reversed = intdiv($earnedPoints * $refunded + $billNet - 1, $billNet);
        return min($earnedPoints, $reversed);
    }
}
