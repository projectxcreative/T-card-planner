import { useLayoutEffect } from 'react';
import { parseRoute, routePath, type Route } from '../route';
import { startOfMonth, startOfWeek, todayKey } from '../dates';
import { uiStore, type UIState } from '../store/uiStore';

/** The route the current screen should have in the address bar. */
export function routeOf(state: UIState): Route {
  const today = todayKey();
  const { view, focus } = state;
  const elsewhere =
    (view === 'day' && focus !== today) ||
    (view === 'week' && startOfWeek(focus) !== startOfWeek(today)) ||
    (view === 'month' && startOfMonth(focus) !== startOfMonth(today));
  return {
    view,
    settings: state.showSettings,
    clientId: view === 'clients' ? state.openClientId : null,
    projectId: view === 'projects' ? state.openProjectId : null,
    cardId: state.openCardId,
    date: elsewhere ? focus : null,
  };
}

function applyRoute(route: Route): void {
  if (route.settings) {
    // Settings opens over whatever is underneath; don't move that.
    uiStore.setState({ showSettings: true, openCardId: route.cardId });
    return;
  }
  const patch: Partial<UIState> = { view: route.view, showSettings: false, openCardId: route.cardId };
  if (route.view === 'week' || route.view === 'day' || route.view === 'month') patch.focus = route.date ?? todayKey();
  if (route.view === 'clients') patch.openClientId = route.clientId;
  if (route.view === 'projects') patch.openProjectId = route.projectId;
  uiStore.setState(patch);
}

const here = () => window.location.pathname + window.location.search;

/** A sign-in coming back (Microsoft 365 puts a code in the query string): leave
 *  the URL for that code to clean up after itself. */
const signingIn = () => {
  const query = new URLSearchParams(window.location.search);
  return query.has('code') || query.has('error');
};

/**
 * Keeps the address bar and the screen in step: each view, client board and
 * project gets its own URL (so it can be bookmarked or shared), and back and
 * forward move between them.
 */
export function useUrlSync(): void {
  useLayoutEffect(() => {
    // Layout effect: the screen matches a deep link before the first paint.
    applyRoute(parseRoute(window.location.pathname, window.location.search));
    let last = routeOf(uiStore.getState());
    const canonical = routePath(last);
    if (canonical !== here() && !signingIn()) window.history.replaceState(window.history.state, '', canonical);

    let popping = false;
    const onStore = () => {
      if (popping || signingIn()) return;
      const next = routeOf(uiStore.getState());
      const path = routePath(next);
      if (path === here()) {
        last = next;
        return;
      }
      // Stepping through days or weeks shouldn't fill the back button.
      const onlyDate = routePath({ ...last, date: next.date }) === path;
      if (onlyDate) window.history.replaceState(window.history.state, '', path);
      else window.history.pushState(null, '', path);
      last = next;
    };
    const onPop = () => {
      popping = true;
      try {
        applyRoute(parseRoute(window.location.pathname, window.location.search));
      } finally {
        popping = false;
      }
      last = routeOf(uiStore.getState());
      const path = routePath(last);
      if (path !== here()) window.history.replaceState(window.history.state, '', path);
    };

    const unsubscribe = uiStore.subscribe(onStore);
    window.addEventListener('popstate', onPop);
    return () => {
      unsubscribe();
      window.removeEventListener('popstate', onPop);
    };
  }, []);
}
