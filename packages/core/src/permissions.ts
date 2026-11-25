export type Role = 'OWNER' | 'MANAGER' | 'CASHIER';

export const PERMISSIONS = [
  'products.view',
  'products.manage',
  'stock.adjust',
  'sales.create',
  'sales.refund',
  'purchases.manage',
  'cashbook.manage',
  'discount.give',
  'reports.view',
  'users.manage',
  'settings.manage',
  'orders.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const BY_ROLE: Record<Role, readonly Permission[]> = {
  OWNER: PERMISSIONS,
  MANAGER: ['products.view', 'products.manage', 'stock.adjust', 'sales.create', 'sales.refund', 'purchases.manage', 'cashbook.manage', 'discount.give', 'reports.view', 'orders.manage'],
  CASHIER: ['products.view', 'sales.create', 'discount.give'],
};

export function permissionsFor(role: Role): Permission[] {
  return [...(BY_ROLE[role] ?? [])];
}

export function can(role: Role, permission: Permission): boolean {
  return (BY_ROLE[role] ?? []).includes(permission);
}
