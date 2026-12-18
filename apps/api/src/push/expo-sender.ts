import type { PushMessage, PushSender } from './service';

/** Expo's push API accepts up to 100 messages per request. */
const CHUNK_SIZE = 100;

function chunk<T>(xs: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

/**
 * Sends through Expo's push service (https://exp.host) -- works for any Expo app regardless of
 * platform, no Firebase/APNs setup of our own needed. Never throws: a delivery problem for one or
 * all tokens must not break the order-status change that triggered the push (see PushService).
 */
export class ExpoPushSender implements PushSender {
  async send(tokens: string[], message: PushMessage): Promise<void> {
    for (const batch of chunk(tokens, CHUNK_SIZE)) {
      try {
        await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(batch.map((token) => ({ to: token, title: message.title, body: message.body, data: message.data ?? {} }))),
        });
      } catch {
        // Best-effort delivery; a network hiccup here is never the staff action's problem.
      }
    }
  }
}
