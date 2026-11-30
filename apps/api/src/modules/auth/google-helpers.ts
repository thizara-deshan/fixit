const BASE = 'http://fixit.invalid';

/** SPEC §8.4: same-site relative paths only; anything else → null. */
export function safeNextPath(raw: string | undefined): string | null {
  if (raw === undefined || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null;
  try {
    const url = new URL(raw, BASE);
    return url.origin === BASE ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch {
    return null;
  }
}

/** D-3: Google's name → FullName rules (2–80 chars). */
export function googleFullName(name: string | null): string {
  const trimmed = (name ?? '').trim().slice(0, 80).trim();
  return trimmed.length >= 2 ? trimmed : 'Fixit user';
}
