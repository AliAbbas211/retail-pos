<?php
declare(strict_types=1);

namespace App\Core;

/**
 * Pure bill calculation. Order: line gross -> item discount -> bill discount -> loyalty redeemed -> loyalty earned.
 * Must stay identical to packages/core/src/sale.ts (tests/golden/core.json proves it).
 */
final class Sale
{
    /** @param array<string, mixed> $item */
    private static function validateItem(array $item): void
    {
        $unit = Money::assertPaisa($item['unitPrice'] ?? null, 'unitPrice');
        $cost = Money::assertPaisa($item['costPrice'] ?? null, 'costPrice');
        if ($unit < 0 || $cost < 0) {
            throw new \InvalidArgumentException('prices must not be negative');
        }
        $q = $item['quantity'] ?? null;
        if (!Money::isFiniteNumber($q) || $q <= 0) {
            throw new \InvalidArgumentException('quantity must be greater than 0');
        }
    }

    /**
     * @param array<string, mixed> $input items, optional billDiscount, optional loyalty (present even when empty)
     * @return array<string, mixed>
     */
    public static function calculate(array $input): array
    {
        $items = $input['items'] ?? [];
        if ($items === []) {
            throw new \InvalidArgumentException('a sale needs at least one item');
        }

        $warnings = [];
        $lines = [];
        foreach ($items as $item) {
            self::validateItem($item);
            $gross = Money::jsRound($item['unitPrice'] * $item['quantity']);
            $d = Discount::apply($gross, $item['discount'] ?? null);
            $cost = Money::jsRound($item['costPrice'] * $item['quantity']);
            if ($d['net'] < $cost) {
                $warnings[] = ['code' => 'LINE_BELOW_COST', 'productId' => $item['productId']];
            }
            $lines[] = [
                'productId' => $item['productId'],
                'name' => $item['name'],
                'quantity' => $item['quantity'],
                'unitPrice' => (int) $item['unitPrice'],
                'gross' => $gross,
                'discountAmount' => $d['discountAmount'],
                'net' => $d['net'],
                'cost' => $cost,
            ];
        }

        $subtotal = array_sum(array_column($lines, 'gross'));
        $itemDiscountTotal = array_sum(array_column($lines, 'discountAmount'));
        $afterItemDiscount = array_sum(array_column($lines, 'net'));

        $bill = Discount::apply($afterItemDiscount, $input['billDiscount'] ?? null);

        $hasLoyalty = array_key_exists('loyalty', $input);
        $loyalty = $hasLoyalty ? (array) $input['loyalty'] : [];
        $config = $loyalty['config'] ?? Loyalty::defaultConfig();
        $requested = $loyalty['redeemPoints'] ?? 0;
        $balance = $loyalty['balance'] ?? 0;
        $redeemed = $requested > 0 ? min($requested, Loyalty::maxRedeemablePoints($balance, $bill['net'], $config)) : 0;
        $redeemedAmount = Loyalty::pointsToValue($redeemed, $config);

        $netTotal = $bill['net'] - $redeemedAmount;
        $costTotal = array_sum(array_column($lines, 'cost'));
        $profit = $netTotal - $costTotal;
        if ($netTotal < $costTotal) {
            $warnings[] = ['code' => 'BILL_BELOW_COST'];
        }

        $earned = $hasLoyalty ? Loyalty::earnedPoints($netTotal, $config, $loyalty['period'] ?? null) : 0;

        return [
            'lines' => $lines,
            'subtotal' => $subtotal,
            'itemDiscountTotal' => $itemDiscountTotal,
            'afterItemDiscount' => $afterItemDiscount,
            'billDiscount' => $bill['discountAmount'],
            'loyaltyRedeemed' => $redeemed,
            'loyaltyRedeemedAmount' => $redeemedAmount,
            'netTotal' => $netTotal,
            'costTotal' => $costTotal,
            'profit' => $profit,
            'loyaltyEarned' => $earned,
            'warnings' => $warnings,
        ];
    }
}
