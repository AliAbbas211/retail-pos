export type FulfillmentMethod = 'DELIVERY' | 'PICKUP';

/**
 * The order API has no dedicated delivery/pickup field (adding one means a schema change and a
 * migration on the live production database, which isn't something to risk without a lot more
 * runway) -- so the customer's choice rides in the free-text `note` the order already carries,
 * which staff already read on the Orders screen. Keeps the feature fully working for both sides
 * today without touching the database. `label` is the already-translated "Delivery"/"Pickup" text.
 */
export function buildOrderNote(label: string, note: string): string {
  const trimmed = note.trim();
  return trimmed ? `${label}: ${trimmed}` : label;
}
