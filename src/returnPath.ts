/**
 * Where to go after signing in. The emailed link always comes back to the
 * site's root (that is the only address Supabase is set to allow), so the page
 * someone was trying to open is kept on this device and restored once the
 * sign-in lands. The link only works on the device that asked for it anyway.
 */
const KEY = 'tcard-planner.returnTo';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function rememberReturnPath(): void {
  const path = window.location.pathname + window.location.search;
  try {
    if (path === '/' || path === '') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {
    // private mode: they land on the week instead
  }
}

/** Puts the remembered page in the address bar, once, if they've just landed
 *  on the root. Call before the app reads the URL. */
export function restoreReturnPath(): void {
  let saved: { path?: unknown; at?: unknown } | null = null;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    localStorage.removeItem(KEY);
    saved = JSON.parse(raw);
  } catch {
    return;
  }
  if (!saved || typeof saved.path !== 'string' || typeof saved.at !== 'number') return;
  if (Date.now() - saved.at > MAX_AGE_MS) return;
  // Only same-site paths: never let a stored value point the app elsewhere.
  if (!saved.path.startsWith('/') || saved.path.startsWith('//')) return;
  if (window.location.pathname !== '/') return;
  window.history.replaceState(window.history.state, '', saved.path);
}
