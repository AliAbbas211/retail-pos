export type PushPlatform = 'ios' | 'android' | 'web';

/** One customer device's push token (Expo push token for the native app). A customer can have
 * several (phone + tablet, or a reinstall that got a new token) -- all of them get notified. */
export interface PushTokenRecord {
  id: string;
  branchId: string;
  customerId: string;
  token: string;
  platform: PushPlatform;
  createdAt: string;
  updatedAt: string;
}

export interface PushTokenRepository {
  /** Same token re-registering (reinstall, re-login on the same device) just updates which
   * customer it belongs to now, rather than piling up duplicate rows. */
  upsert(rec: PushTokenRecord): Promise<void>;
  listByCustomer(branchId: string, customerId: string): Promise<PushTokenRecord[]>;
}
