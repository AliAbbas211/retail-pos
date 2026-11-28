/**
 * What `Access-Control-Allow-Origin` to send back, or none at all. Bearer-token auth means wide-open
 * CORS isn't a CSRF risk, but a browser still needs an explicit header to read the response across
 * origins, so an unconfigured deployment (admin panel + API on the same domain, the common Hostinger
 * shared-hosting setup) is served by just reflecting same-origin calls; a deployment that splits the
 * admin/customer apps onto another domain adds it to `allowedOrigins`.
 */
export function corsOriginFor(opts: {
  requestOrigin: string | undefined;
  requestHost: string | undefined;
  allowedOrigins: string[];
}): string | undefined {
  const { requestOrigin, requestHost, allowedOrigins } = opts;
  if (!requestOrigin) return undefined;
  if (allowedOrigins.includes(requestOrigin)) return requestOrigin;

  let originHost: string;
  try {
    originHost = new URL(requestOrigin).host;
  } catch {
    return undefined;
  }
  return requestHost && originHost === requestHost ? requestOrigin : undefined;
}
