import type { IncomingHttpHeaders } from 'node:http';

/** D-5: browsers send Sec-Fetch-Site; when it's missing, Origin must match APP_ORIGIN. */
export function isSameOriginRequest(headers: IncomingHttpHeaders, appOrigin: string): boolean {
  const expected = new URL(appOrigin).origin;
  const site = headers['sec-fetch-site'];
  const origin = headers.origin;
  if (typeof site === 'string')
    return site === 'same-origin' && (origin === undefined || origin === expected);
  return origin === expected;
}
