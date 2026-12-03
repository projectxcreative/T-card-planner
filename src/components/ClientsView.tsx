import { StatusPill } from '../statuses';
import { useMemo, useState } from 'react';
import type { Card, Client, LaneId, Project } from '../types';
import {
  BACKLOG,
  CLIENT_NAME_MAX,
  STAGE_GROUP,
  STAGE_LABELS,
  chargeableExpenses,
  formatMoney,
  projectTotal,
} from '../types';
import { formatEstimate } from '../cardText';
import StaffClientTable from './clientTable/StaffClientTable';
import { ClientBadge, ClientIconPicker } from './ClientIcon';

const LIST_KEY = 'tcard-planner.clients.listCollapsed';
const TAB_KEY = 'tcard-planner.clients.tab';

const readPref = (key: string, fallback: string) => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};
const writePref = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode: the choice just isn't remembered
  }
};

const PeopleIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5" />
    <circle cx="17" cy="9" r="2.4" />
    <path d="M16.5 14c2.3.2 3.9 1.8 4.5 4.5" />
  </svg>
);

export interface ClientTotals {
  value: number;
  projects: number;
  cards: number;
  done: number;
  planned: number;
  logged: number;
}

interface Props {
  clients: Client[];
  totals: (clientId: string) => ClientTotals;
  projectsOf: (clientId: string) => Project[];
  /** Cards tagged with the client, plus every card on their projects. */
  cardsOf: (clientId: string) => { card: Card; lane: LaneId }[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onCreate: (name: string) => void;
  onPatch: (id: string, patch: Partial<Client>) => void;
  onDelete: (id: string) => void;
  onOpenCard: (id: string) => void;
  /** Jump to the Projects view with this project open. */
  onOpenProject: (id: string) => void;
  onMoveCard: (id: string, lane: LaneId) => void;
  /** The server can't be reached: creating, editing and deleting are paused. */
  locked?: boolean;
}

export default function ClientsView(props: Props) {
  const { clients, totals, projectsOf, cardsOf, selected, onSelect, onCreate, onPatch, onDelete, onOpenCard, onOpenProject, onMoveCard, locked } = props;
  const [draft, setDraft] = useState('');
  const [listShut, setListShut] = useState(() => readPref(LIST_KEY, '0') === '1');
  const [tab, setTab] = useState<'table' | 'summary'>(() => (readPref(TAB_KEY, 'table') === 'summary' ? 'summary' : 'table'));
  const [presenting, setPresenting] = useState(false);
  const toggleList = () => {
    setListShut((v) => {
      writePref(LIST_KEY, v ? '0' : '1');
      return !v;
    });
  };
  const pickTab = (next: 'table' | 'summary') => {
    setTab(next);
    writePref(TAB_KEY, next);
    if (next === 'summary') setPresenting(false);
  };

  const active = selected ? clients.find((client) => client.id === selected) ?? null : null;
  const projects = useMemo(() => (active ? projectsOf(active.id) : []), [active, projectsOf]);
  const cards = useMemo(() => (active ? cardsOf(active.id) : []), [active, cardsOf]);
  const sums = active ? totals(active.id) : null;
  const book = clients.reduce((sum, client) => sum + totals(client.id).value, 0);

  const create = () => {
    const name = draft.trim();
    if (!name) return;
    onCreate(name.slice(0, CLIENT_NAME_MAX));
    setDraft('');
  };

  return (
    <div className={`split${tab === 'table' && active ? ' is-table' : ''}${listShut || presenting ? ' is-list-shut' : ''}`}>
      {presenting ? null : listShut ? (
        <aside className="split-list is-rail">
          <button type="button" className="ghost icon" onClick={toggleList} title="Show clients" aria-label="Show the client list">
            <PeopleIcon />
          </button>
        </aside>
      ) : (
      <aside className="split-list">
        <header className="split-list-head">
          <h2 className="split-heading">Clients</h2>
          <span className="split-total" title="Value of every open project across all clients">
            {formatMoney(book)}
          </span>
          <button type="button" className="ghost icon split-collapse" onClick={toggleList} title="Collapse" aria-label="Collapse the client list">
            «
          </button>
        </header>

        <div className="split-new">
          <input
            className="lane-add-input"
            value={draft}
            placeholder="New client, then Enter"
            maxLength={CLIENT_NAME_MAX}
            disabled={locked}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                create();
              }
            }}
          />
        </div>

        <ul className="split-items">
          {clients.length === 0 && <li className="split-empty">No clients yet.</li>}
          {clients.map((client) => {
            const own = totals(client.id);
            return (
              <li key={client.id}>
                <button
                  type="button"
                  className={client.id === selected ? 'split-item is-on' : 'split-item'}
                  style={{ '--c': client.colour } as React.CSSProperties}
                  onClick={() => onSelect(client.id)}
                >
                  <span className="split-item-title">
                    {client.icon && <ClientBadge colour={client.colour} icon={client.icon} size={18} />}
                    {client.name}
                  </span>
                  <span className="split-item-meta">
                    {formatMoney(own.value)} · {own.cards} card{own.cards === 1 ? '' : 's'}
                    {own.logged > 0 ? ` · ${formatEstimate(own.logged)} logged` : ''}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>
      )}

      <section className="split-detail">
        {!active || !sums ? (
          <div className="split-blank">
            <h3>Pick a client</h3>
            <p>
              A client gathers everything you are doing for one customer: the projects tagged with them, what those
              are worth, and every card on them. Tag a card or a project from its own panel — a client here is the
              view of that work, not a second place to file it.
            </p>
          </div>
        ) : (
          <>
            <header className="split-detail-head" inert={locked || undefined}>
              <ClientIconPicker
                name={active.name}
                colour={active.colour}
                icon={active.icon}
                onChange={(patch) => onPatch(active.id, patch)}
              />
              <input
                className="drawer-title"
                value={active.name}
                maxLength={CLIENT_NAME_MAX}
                placeholder="Client name"
                onChange={(event) => onPatch(active.id, { name: event.target.value.slice(0, CLIENT_NAME_MAX) })}
                onBlur={(event) => {
                  // An unnamed chip on a card would be a coloured blank.
                  if (!event.target.value.trim()) onPatch(active.id, { name: active.name || 'Client' });
                }}
              />
              <div className="drawer-head-actions">
                <div className="ct-tabs" role="tablist" aria-label="View">
                  <button type="button" role="tab" aria-selected={tab === 'summary'} className={tab === 'summary' ? 'is-on' : ''} onClick={() => pickTab('summary')}>
                    Summary
                  </button>
                  <button type="button" role="tab" aria-selected={tab === 'table'} className={tab === 'table' ? 'is-on' : ''} onClick={() => pickTab('table')}>
                    Table
                  </button>
                </div>
                {!presenting && (
                <button
                  type="button"
                  className="ghost danger"
                  onClick={() => {
                    const tagged = sums.projects + sums.cards;
                    const warning = tagged > 0 ? ` The tag comes off ${sums.cards} card${sums.cards === 1 ? '' : 's'} and ${sums.projects} project${sums.projects === 1 ? '' : 's'}; the work itself stays.` : '';
                    if (window.confirm(`Remove the client “${active.name}”?${warning}`)) {
                      onDelete(active.id);
                      onSelect(null);
                    }
                  }}
                >
                  Delete
                </button>
                )}
              </div>
            </header>

            {tab === 'table' ? (
              <div className="split-detail-body">
                <StaffClientTable
                  client={active}
                  cards={cards}
                  presenting={presenting}
                  onPresent={setPresenting}
                  onOpenCard={onOpenCard}
                  locked={locked}
                />
              </div>
            ) : (
            <div className="split-detail-body">
              <ul className="totals">
                <li>
                  <span className="totals-label" title="Their open projects, lost ones excluded">Value</span>
                  <span className="totals-value">{formatMoney(sums.value)}</span>
                </li>
                <li>
                  <span className="totals-label">Projects</span>
                  <span className="totals-value">{sums.projects}</span>
                </li>
                <li>
                  <span className="totals-label">Cards</span>
                  <span className="totals-value">
                    {sums.cards}
                    {sums.done > 0 && <small> · {sums.done} done</small>}
                  </span>
                </li>
                <li>
                  <span className="totals-label">Still to do</span>
                  <span className="totals-value">{formatEstimate(sums.planned) || '—'}</span>
                </li>
                <li>
                  <span className="totals-label">Logged</span>
                  <span className="totals-value is-done">{formatEstimate(sums.logged) || '—'}</span>
                </li>
              </ul>

              <div className="field">
                <span className="field-label">Projects · {projects.length}</span>
                <ul className="split-cards">
                  {projects.length === 0 && <li className="split-empty">No projects tagged with this client.</li>}
                  {projects.map((project) => (
                    <li key={project.id} className={`split-card c-${project.colour}`}>
                      <button type="button" className="split-card-open" onClick={() => onOpenProject(project.id)}>
                        <span className="split-card-title">{project.title || 'Untitled project'}</span>
                        <span className={`stage s-stage-${STAGE_GROUP[project.stage]}`}>{STAGE_LABELS[project.stage]}</span>
                        {project.archived && <span className="pill">Archived</span>}
                        {/* The same figure the projects list shows: value plus
                            anything chargeable, so a client's projects add up
                            to the total above them. */}
                        <span
                          className="split-card-est"
                          title={
                            chargeableExpenses(project) > 0
                              ? `${formatMoney(project.value)} value plus ${formatMoney(chargeableExpenses(project))} chargeable to the client`
                              : undefined
                          }
                        >
                          {formatMoney(projectTotal(project))}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="field">
                <span className="field-label">
                  Cards · {cards.length}
                  {sums.done > 0 ? ` · ${sums.done} done` : ''}
                </span>
                <p className="field-note">
                  Cards tagged with this client, and every card on their projects.
                </p>
                <ul className="split-cards">
                  {cards.length === 0 && <li className="split-empty">Nothing on the board for this client yet.</li>}
                  {cards.map(({ card, lane }) => (
                    <li key={card.id} className={`split-card c-${card.colour} s-${card.status}`}>
                      <button type="button" className="split-card-open" onClick={() => onOpenCard(card.id)}>
                        <span className="split-card-title">{card.title || 'Untitled card'}</span>
                        <StatusPill status={card.status} />
                        {card.estimate > 0 && <span className="split-card-est">{formatEstimate(card.estimate)}</span>}
                      </button>
                      <input
                        type="date"
                        className="split-card-day"
                        value={lane === BACKLOG ? '' : lane}
                        disabled={locked}
                        title={lane === BACKLOG ? 'In the backlog' : 'The day this card sits on'}
                        onChange={(event) => onMoveCard(card.id, event.target.value || BACKLOG)}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
