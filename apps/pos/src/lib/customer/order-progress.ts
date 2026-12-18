/** Maps an order's status onto a simple 4-step visual tracker (Placed -> Accepted -> Ready ->
 * Completed) for the order detail screen -- a lightweight "real-time tracking" feel (no GPS, no
 * live location: just where the order sits in the shop's own workflow, which the shop can update
 * the instant staff change its status). Pure and DOM-free so it's easy to unit test. */

export type OrderStatus = 'PENDING' | 'ACCEPTED' | 'READY' | 'COMPLETED' | 'REJECTED' | 'CANCELLED';

export type ProgressStepKey = 'PLACED' | 'ACCEPTED' | 'READY' | 'COMPLETED';

export interface ProgressStep {
  key: ProgressStepKey;
  state: 'done' | 'current' | 'upcoming';
}

const HAPPY_PATH: ReadonlyArray<ProgressStepKey> = ['PLACED', 'ACCEPTED', 'READY', 'COMPLETED'];

const CURRENT_INDEX: Record<'PENDING' | 'ACCEPTED' | 'READY' | 'COMPLETED', number> = {
  PENDING: 0,
  ACCEPTED: 1,
  READY: 2,
  COMPLETED: 3,
};

/** Returns the 4-step tracker for a normal-flow order, or undefined for REJECTED/CANCELLED -- those
 * left the happy path, so the screen shows a plain status banner instead of a tracker for them. */
export function orderProgressSteps(status: OrderStatus): ProgressStep[] | undefined {
  if (status === 'REJECTED' || status === 'CANCELLED') return undefined;
  const currentIndex = CURRENT_INDEX[status];
  // COMPLETED is the end of the happy path, not a step still "in progress" -- show every step done.
  return HAPPY_PATH.map((key, i) => ({
    key,
    state: i < currentIndex || status === 'COMPLETED' ? 'done' : i === currentIndex ? 'current' : 'upcoming',
  }));
}
