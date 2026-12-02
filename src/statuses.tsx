import { createContext, useContext, useLayoutEffect, useMemo } from 'react';
import { forDarkTheme } from './colour';
import {
  DEFAULT_STATUS_ORDER,
  defaultStatuses,
  statusLabel,
  type Status,
  type Statuses,
} from './types';

/** The board's status list, as the views need it. Edited in Settings. */
export interface StatusList {
  statuses: Statuses;
  order: string[];
}

export interface StatusOption {
  id: Status;
  label: string;
  colour: string;
}

const StatusesContext = createContext<StatusList>({ statuses: defaultStatuses(), order: [...DEFAULT_STATUS_ORDER] });

export const StatusesProvider = StatusesContext.Provider;

/** The statuses in order, with their names. */
export function statusOptions(list: StatusList): StatusOption[] {
  return list.order
    .filter((id) => list.statuses[id])
    .map((id) => ({ id, label: statusLabel(list.statuses, id), colour: list.statuses[id].colour }));
}

export function useStatuses() {
  const list = useContext(StatusesContext);
  return useMemo(
    () => ({
      options: statusOptions(list),
      label: (id: Status) => statusLabel(list.statuses, id),
      colour: (id: Status) => list.statuses[id]?.colour ?? '#64748b',
    }),
    [list],
  );
}

const STYLE_ID = 'status-colours';

/** Each status gets its pill, menu dot and selected-button colours, written
 *  per id so the rest of the CSS can go on naming `.p-<status>`. */
export function statusCss(statuses: Statuses): string {
  const ids = Object.keys(statuses).filter((id) => /^[A-Za-z0-9_-]+$/.test(id));
  const vars = (theme: 'light' | 'dark') =>
    ids
      .map((id) => {
        const chosen = statuses[id].colour;
        return `  --st-${id}: ${theme === 'dark' ? forDarkTheme(chosen) : chosen};`;
      })
      .join('\n');
  const rules = ids
    .map(
      (id) =>
        `.p-${id} { color: var(--st-${id}); border-color: var(--st-${id}); background: color-mix(in srgb, var(--st-${id}) 12%, var(--surface)); }\n` +
        `.cardmenu-dot.p-${id} { background: var(--st-${id}); }\n.seg.is-on.p-${id} { background: var(--st-${id}); color: var(--head-ink); }`,
    )
    .join('\n');
  return `:root {\n${vars('light')}\n}\n\n:root[data-theme='dark'] {\n${vars('dark')}\n}\n\n${rules}\n`;
}

export function useStatusColours(statuses: Statuses): void {
  useLayoutEffect(() => {
    let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = statusCss(statuses);
  }, [statuses]);
}

/** A status's name in its own colour. */
export function StatusPill({ status }: { status: Status }) {
  const { label } = useStatuses();
  return <span className={`pill p-${status}`}>{label(status)}</span>;
}
