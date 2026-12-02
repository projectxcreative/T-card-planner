/**
 * The address bar, as the app reads and writes it. Pure functions only, so it
 * can be tested without a browser.
 *
 *   /week  /day  /month           ?date=YYYY-MM-DD when not today's
 *   /projects  /projects/<id>
 *   /clients   /clients/<id>      a client's board
 *   /billing
 *   /settings                     the settings dialog, over the week
 *   ?card=<id>                    on any of them: that card open
 *
 * `/` is the week, as it always was.
 */

export type RouteView = 'week' | 'day' | 'month' | 'projects' | 'clients' | 'billing';

export interface Route {
  view: RouteView;
  settings: boolean;
  /** The client whose board is open (Clients view only). */
  clientId: string | null;
  /** The project that is open (Projects view only). */
  projectId: string | null;
  cardId: string | null;
  /** Only set when the view isn't showing the current day/week/month. */
  date: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CALENDAR = new Set<RouteView>(['week', 'day', 'month']);
const VIEWS = new Set<RouteView>(['week', 'day', 'month', 'projects', 'clients', 'billing']);

const segment = (raw: string | undefined): string | null => {
  if (!raw) return null;
  try {
    const value = decodeURIComponent(raw).trim();
    return value || null;
  } catch {
    return null;
  }
};

export function parseRoute(pathname: string, search: string): Route {
  const parts = pathname.split('/').filter(Boolean);
  const query = new URLSearchParams(search);
  const head = (parts[0] ?? 'week').toLowerCase();

  const route: Route = {
    view: 'week',
    settings: false,
    clientId: null,
    projectId: null,
    cardId: segment(query.get('card') ?? undefined),
    date: null,
  };

  if (head === 'settings') {
    route.settings = true;
  } else if (VIEWS.has(head as RouteView)) {
    route.view = head as RouteView;
    if (route.view === 'clients') route.clientId = segment(parts[1]);
    if (route.view === 'projects') route.projectId = segment(parts[1]);
  }

  const date = query.get('date');
  if (CALENDAR.has(route.view) && date && DATE.test(date)) route.date = date;
  return route;
}

export function routePath(route: Route): string {
  let path: string;
  if (route.settings) path = '/settings';
  else if (route.view === 'clients' && route.clientId) path = `/clients/${encodeURIComponent(route.clientId)}`;
  else if (route.view === 'projects' && route.projectId) path = `/projects/${encodeURIComponent(route.projectId)}`;
  else path = `/${route.view}`;

  const query = new URLSearchParams();
  if (!route.settings && route.date && CALENDAR.has(route.view)) query.set('date', route.date);
  if (route.cardId) query.set('card', route.cardId);
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

/** The client a portal login should be looking at, given the URL's choice and
 *  the clients they may see. Never one outside `allowed`. */
export function portalClient(requested: string | null, allowed: string[]): string | null {
  if (requested && allowed.includes(requested)) return requested;
  return allowed[0] ?? null;
}
