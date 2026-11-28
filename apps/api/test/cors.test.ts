import { describe, expect, it } from 'vitest';
import { corsOriginFor } from '../src/cors';

describe('corsOriginFor', () => {
  it('allows nothing when the request has no Origin header (not a browser cross-origin call)', () => {
    expect(corsOriginFor({ requestOrigin: undefined, requestHost: 'shop.pk', allowedOrigins: [] })).toBeUndefined();
  });

  it('reflects an origin that is explicitly allow-listed, even on a different host', () => {
    expect(
      corsOriginFor({
        requestOrigin: 'https://admin.elsewhere.com',
        requestHost: 'api.shop.pk',
        allowedOrigins: ['https://admin.elsewhere.com'],
      }),
    ).toBe('https://admin.elsewhere.com');
  });

  it('reflects a same-origin call by default, with no configuration needed (the common Hostinger shared-domain setup)', () => {
    expect(
      corsOriginFor({ requestOrigin: 'https://shop.pk', requestHost: 'shop.pk', allowedOrigins: [] }),
    ).toBe('https://shop.pk');
  });

  it('refuses an origin that is neither allow-listed nor same-origin', () => {
    expect(
      corsOriginFor({ requestOrigin: 'https://evil.example', requestHost: 'shop.pk', allowedOrigins: [] }),
    ).toBeUndefined();
  });

  it('refuses a malformed Origin header instead of throwing', () => {
    expect(corsOriginFor({ requestOrigin: 'not a url', requestHost: 'shop.pk', allowedOrigins: [] })).toBeUndefined();
  });
});
