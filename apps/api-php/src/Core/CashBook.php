<?php
declare(strict_types=1);

namespace App\Core;

/**
 * Cash book (rozana ka hisaab) and daily closing: pure rules. Must stay identical to packages/core/src/cashbook.ts
 * (tests/golden/core.json proves it). See that file for the reasoning behind each rule.
 */
final class CashBook
{
    public const METHODS = ['CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER'];

    private static function isPaisa(mixed $n): bool
    {
        return Money::isWhole($n) && $n >= 0;
    }

    /** @param list<array<string, mixed>> $rows */
    private static function check(array $rows): void
    {
        foreach ($rows as $r) {
            if (!in_array($r['method'] ?? null, self::METHODS, true)) {
                throw new \InvalidArgumentException('unknown payment method');
            }
            if (!self::isPaisa($r['amount'] ?? null)) {
                throw new \InvalidArgumentException('amount must be whole paisa, 0 or more');
            }
        }
    }

    /** @param list<array<string, mixed>> $rows */
    private static function sum(array $rows): int
    {
        return (int) array_sum(array_map(static fn (array $r) => $r['amount'], $rows));
    }

    /**
     * @param array<string, mixed> $day
     * @return array<string, mixed>
     */
    public static function summarize(mixed $openingCash, array $day): array
    {
        if (!self::isPaisa($openingCash)) {
            throw new \InvalidArgumentException('openingCash must be whole paisa, 0 or more');
        }
        foreach (['cashIn', 'cashOut'] as $k) {
            if (!self::isPaisa($day[$k] ?? null)) {
                throw new \InvalidArgumentException("$k must be whole paisa, 0 or more");
            }
        }
        $groups = ['salePayments', 'saleRefunds', 'customerPayments', 'supplierPayments', 'supplierRefunds', 'expenses'];
        foreach ($groups as $g) {
            self::check($day[$g]);
        }

        $byMethod = [];
        foreach (self::METHODS as $m) {
            $byMethod[$m] = ['in' => 0, 'out' => 0, 'net' => 0];
        }
        foreach ([...$day['salePayments'], ...$day['customerPayments'], ...$day['supplierRefunds']] as $r) {
            $byMethod[$r['method']]['in'] += $r['amount'];
        }
        foreach ([...$day['saleRefunds'], ...$day['supplierPayments'], ...$day['expenses']] as $r) {
            $byMethod[$r['method']]['out'] += $r['amount'];
        }
        $byMethod['CASH']['in'] += $day['cashIn'];
        $byMethod['CASH']['out'] += $day['cashOut'];
        foreach (self::METHODS as $m) {
            $byMethod[$m]['net'] = $byMethod[$m]['in'] - $byMethod[$m]['out'];
        }

        return [
            'byMethod' => $byMethod,
            'totals' => [
                'sales' => self::sum($day['salePayments']),
                'saleRefunds' => self::sum($day['saleRefunds']),
                'customerPayments' => self::sum($day['customerPayments']),
                'supplierPayments' => self::sum($day['supplierPayments']),
                'supplierRefunds' => self::sum($day['supplierRefunds']),
                'expenses' => self::sum($day['expenses']),
                'ownerIn' => (int) $day['cashIn'],
                'ownerOut' => (int) $day['cashOut'],
            ],
            'openingCash' => (int) $openingCash,
            'cashIn' => $byMethod['CASH']['in'],
            'cashOut' => $byMethod['CASH']['out'],
            'expectedCash' => (int) $openingCash + $byMethod['CASH']['net'],
        ];
    }

    /** @return array<string, mixed> */
    public static function close(mixed $expectedCash, mixed $countedCash): array
    {
        if (!Money::isWhole($expectedCash)) {
            throw new \InvalidArgumentException('expectedCash must be whole paisa');
        }
        if (!self::isPaisa($countedCash)) {
            throw new \InvalidArgumentException('countedCash must be whole paisa, 0 or more');
        }
        $variance = (int) $countedCash - (int) $expectedCash;
        return [
            'expectedCash' => (int) $expectedCash,
            'countedCash' => (int) $countedCash,
            'variance' => $variance,
            'status' => $variance === 0 ? 'BALANCED' : ($variance < 0 ? 'SHORT' : 'OVER'),
        ];
    }
}
