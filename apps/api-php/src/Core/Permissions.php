<?php
declare(strict_types=1);

namespace App\Core;

final class Permissions
{
    public const ALL = ['products.view', 'products.manage', 'stock.adjust', 'sales.create', 'sales.refund', 'purchases.manage', 'cashbook.manage', 'discount.give', 'reports.view', 'users.manage', 'settings.manage', 'orders.manage'];

    private const BY_ROLE = [
        'OWNER' => self::ALL,
        'MANAGER' => ['products.view', 'products.manage', 'stock.adjust', 'sales.create', 'sales.refund', 'purchases.manage', 'cashbook.manage', 'discount.give', 'reports.view', 'orders.manage'],
        'CASHIER' => ['products.view', 'sales.create', 'discount.give'],
    ];

    /** @return list<string> */
    public static function forRole(string $role): array
    {
        return self::BY_ROLE[$role] ?? [];
    }

    public static function can(string $role, string $permission): bool
    {
        return in_array($permission, self::forRole($role), true);
    }
}
