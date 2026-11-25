<?php
declare(strict_types=1);

namespace App\Core;

/**
 * Online customer order (customer ordering app -> store picks it up as a real sale).
 * Must stay identical to packages/core/src/order.ts (tests/golden/core.json proves it).
 */
final class Order
{
    private const TRANSITIONS = [
        'PENDING' => ['ACCEPTED', 'REJECTED', 'CANCELLED'],
        'ACCEPTED' => ['READY', 'CANCELLED'],
        'READY' => ['COMPLETED', 'CANCELLED'],
        'REJECTED' => [],
        'COMPLETED' => [],
        'CANCELLED' => [],
    ];

    /** @param array<string, mixed> $item */
    private static function validateItem(array $item): void
    {
        $unit = Money::assertPaisa($item['unitPrice'] ?? null, 'unitPrice');
        if ($unit < 0) {
            throw new \InvalidArgumentException('unitPrice must not be negative');
        }
        $q = $item['quantity'] ?? null;
        if (!Money::isFiniteNumber($q) || $q <= 0) {
            throw new \InvalidArgumentException('quantity must be greater than 0');
        }
    }

    /**
     * @param list<array<string, mixed>> $items
     * @return array{lines: list<array<string, mixed>>, itemCount: int|float, subtotal: int}
     */
    public static function calculate(array $items): array
    {
        if ($items === []) {
            throw new \InvalidArgumentException('an order needs at least one item');
        }

        $lines = [];
        foreach ($items as $item) {
            self::validateItem($item);
            $lines[] = [
                'productId' => $item['productId'],
                'name' => $item['name'],
                'unitPrice' => (int) $item['unitPrice'],
                'quantity' => $item['quantity'],
                'lineTotal' => Money::jsRound($item['unitPrice'] * $item['quantity']),
            ];
        }

        return [
            'lines' => $lines,
            'itemCount' => array_sum(array_column($lines, 'quantity')),
            'subtotal' => array_sum(array_column($lines, 'lineTotal')),
        ];
    }

    /**
     * Re-checks each requested quantity against the item's purchase limit (the same
     * `Inventory::remainingAllowance()` the in-store cashier flow uses).
     * @param list<array<string, mixed>> $items
     * @param list<array<string, mixed>> $contexts productId, optional limit, alreadyBoughtToday
     * @return array{valid: bool, errors: list<array<string, mixed>>}
     */
    public static function validateLimits(array $items, array $contexts): array
    {
        $byProduct = [];
        foreach ($contexts as $c) {
            $byProduct[$c['productId']] = $c;
        }

        $errors = [];
        foreach ($items as $item) {
            $q = $item['quantity'] ?? null;
            if (!Money::isFiniteNumber($q) || $q <= 0) {
                $errors[] = ['code' => 'QUANTITY_INVALID', 'productId' => $item['productId']];
                continue;
            }
            $ctx = $byProduct[$item['productId']] ?? null;
            $allowed = Inventory::remainingAllowance($ctx['limit'] ?? null, $ctx['alreadyBoughtToday'] ?? 0);
            if ($item['quantity'] > $allowed) {
                $errors[] = ['code' => 'PURCHASE_LIMIT_EXCEEDED', 'productId' => $item['productId'], 'allowed' => $allowed];
            }
        }

        return ['valid' => $errors === [], 'errors' => $errors];
    }

    public static function canTransition(string $from, string $to): bool
    {
        return in_array($to, self::TRANSITIONS[$from] ?? [], true);
    }
}
