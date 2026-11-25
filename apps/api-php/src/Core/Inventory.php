<?php
declare(strict_types=1);

namespace App\Core;

final class Inventory
{
    private const LOOSE_UNITS = ['KG', 'GRAM', 'LITRE', 'METRE'];

    public static function isLooseUnit(string $unit): bool
    {
        return in_array($unit, self::LOOSE_UNITS, true);
    }

    private static function round3(int|float $n): int|float
    {
        return Money::jsRound($n * 1000) / 1000;
    }

    /** On-hand stock = sum of all movements (in positive, out negative), to 3 decimals. @param list<int|float> $quantities */
    public static function stockOnHand(array $quantities): int|float
    {
        $total = 0;
        foreach ($quantities as $q) {
            $total += is_array($q) ? $q['quantity'] : $q;
        }
        return self::round3($total);
    }

    public static function stockStatus(int|float $onHand, int|float|null $reorderLevel = null): string
    {
        if ($onHand <= 0) {
            return 'OUT';
        }
        if ($reorderLevel !== null && $onHand <= $reorderLevel) {
            return 'LOW';
        }
        return 'OK';
    }

    /** @return array{profit: int, marginPercent: int|float} margin is a percentage of the selling price, one decimal */
    public static function unitProfit(int $costPrice, int $salePrice): array
    {
        $profit = $salePrice - $costPrice;
        $margin = $salePrice === 0 ? 0 : Money::jsRound($profit / $salePrice * 1000) / 10;
        return ['profit' => $profit, 'marginPercent' => $margin];
    }

    /**
     * How many more the customer may buy now. No limit means unlimited (INF).
     * @param array{quantity: int|float, period: string}|null $limit
     */
    public static function remainingAllowance(?array $limit, int|float $alreadyBoughtToday): int|float
    {
        if ($limit === null) {
            return INF;
        }
        if ($limit['period'] === 'PER_ORDER') {
            return $limit['quantity'];
        }
        return max(0, self::round3($limit['quantity'] - $alreadyBoughtToday));
    }

    /**
     * @param array<string, mixed> $in
     * @return array{valid: bool, errors: list<string>, warnings: list<string>}
     */
    public static function validateProduct(array $in): array
    {
        $errors = [];
        $warnings = [];
        $unit = (string) ($in['unit'] ?? '');
        $isPaisa = static fn (mixed $n): bool => Money::isWhole($n) && $n >= 0;
        $isQty = static fn (mixed $n): bool => Money::isFiniteNumber($n) && $n >= 0;

        if (trim((string) ($in['name'] ?? '')) === '') {
            $errors[] = 'NAME_REQUIRED';
        }
        if (array_key_exists('barcode', $in) && !preg_match('/^[0-9]{6,14}$/D', (string) $in['barcode'])) {
            $errors[] = 'BARCODE_INVALID';
        }
        if (!$isPaisa($in['costPrice'] ?? null)) {
            $errors[] = 'COST_INVALID';
        }
        if (!$isPaisa($in['salePrice'] ?? null)) {
            $errors[] = 'PRICE_INVALID';
        }
        if (array_key_exists('openingStock', $in)) {
            $stock = $in['openingStock'];
            if (!$isQty($stock) || (!self::isLooseUnit($unit) && !Money::isWhole($stock))) {
                $errors[] = 'STOCK_INVALID';
            }
        }
        if (array_key_exists('reorderLevel', $in) && !$isQty($in['reorderLevel'])) {
            $errors[] = 'REORDER_INVALID';
        }
        if (array_key_exists('purchaseLimit', $in)) {
            $limit = $in['purchaseLimit'];
            $periodOk = in_array($limit['period'] ?? null, ['PER_ORDER', 'PER_DAY'], true);
            $qty = $limit['quantity'] ?? null;
            $qtyOk = Money::isFiniteNumber($qty) && $qty > 0 && (self::isLooseUnit($unit) || Money::isWhole($qty));
            if (!$periodOk || !$qtyOk) {
                $errors[] = 'LIMIT_INVALID';
            }
        }
        if ($isPaisa($in['costPrice'] ?? null) && $isPaisa($in['salePrice'] ?? null) && $in['salePrice'] < $in['costPrice']) {
            $warnings[] = 'SALE_BELOW_COST';
        }
        return ['valid' => $errors === [], 'errors' => $errors, 'warnings' => $warnings];
    }
}
