import { StatusPill, useStatuses } from '../statuses';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { Card, LaneId, Status } from '../types';
import {
  DONE,
  categoryLabel,
  totalUpdateMinutes,
} from '../types';
import { useCategories } from '../categories';
import { useClientList, useLookups } from '../lookups';
import { formatEstimate, formatMinutes, summarise } from '../cardText';
import { formatDayNumber, formatTime, todayKey } from '../dates';
import { startTimer, stopAndLogTimer, timerStore } from '../store/timerStore';

/** The client tags a card or project carries, as a row of coloured chips. */
export function ClientChips({ ids, compact }: { ids: string[]; compact?: boolean }) {
  const clients = useClientList(ids);
  if (clients.length === 0) return null;
  return (
    <>
      {clients.map((client) => (
        <span
          key={client.id}
          className={compact ? 'chip is-compact' : 'chip'}
          style={{ '--chip': client.colour } as React.CSSProperties}
          title={`Client: ${client.name}`}
        >
          {client.name}
        </span>
      ))}
    </>
  );
}

interface FaceProps {
  card: Card;
  dimmed?: boolean;
  dragging?: boolean;
}

/** The card itself: a coloured header strip over an inset body — the T. */
export const CardFace = memo(function CardFace({ card, dimmed, dragging }: FaceProps) {
  const categories = useCategories();
  const { projects, users, showDescription } = useLookups();
  const { excerpt, checked, total } = summarise(card.description);
  const estimate = formatEstimate(card.estimate);
  const loggedMins = totalUpdateMinutes(card.updates);
  const project = card.projectId ? projects[card.projectId] : undefined;
  const assignee = card.assigneeId ? users.find((u) => u.id === card.assigneeId) : undefined;
  const today = todayKey();
  const isOverdue = Boolean(card.dueDate && card.status !== DONE && card.dueDate < today);
  const isDueToday = Boolean(card.dueDate && card.status !== DONE && card.dueDate === today);

  const classes = ['tcard', `c-${card.colour}`, `s-${card.status}`];
  if (dimmed) classes.push('is-dimmed');
  if (dragging) classes.push('is-dragging');
  if (isOverdue) classes.push('is-overdue');

  return (
    <article className={classes.join(' ')}>
      <header className="tcard-head">
        <span className="tcard-cat">{categoryLabel(categories, card.colour)}</span>
        {card.publish && (
          <span className="tcard-flag" title="Published to your Microsoft 365 calendar" aria-label="On the calendar">
            ◈
          </span>
        )}
        {card.start != null && <span className="tcard-time">{formatTime(card.start)}</span>}
        {estimate && <span className="tcard-est">{estimate}</span>}
      </header>
      <div className="tcard-body">
        {project && <p className="tcard-project" title={`Project: ${project.title}`}>{project.title}</p>}
        <h3 className="tcard-title">{card.title || 'Untitled card'}</h3>
        {showDescription && excerpt && <p className="tcard-excerpt">{excerpt}</p>}
        <div className="tcard-meta">
          <StatusPill status={card.status} />
          {card.dueDate && (
            <span
              className={`pill p-due ${isOverdue ? 'is-overdue' : isDueToday ? 'is-due-today' : ''}`}
              title={`Due ${card.dueDate}`}
            >
              ⚑ {isOverdue ? `Overdue · ${formatDayNumber(card.dueDate)}` : isDueToday ? 'Due today' : `Due ${formatDayNumber(card.dueDate)}`}
            </span>
          )}
          {total > 0 && (
            <span className={checked === total ? 'pill p-tasks is-complete' : 'pill p-tasks'}>
              ☑ {checked}/{total}
            </span>
          )}
          {loggedMins > 0 && (
            <span className="pill p-logged" title={`${formatMinutes(loggedMins)} logged across ${card.updates.length} update${card.updates.length === 1 ? '' : 's'}`}>
              ⏱ {formatMinutes(loggedMins)}
            </span>
          )}
          {assignee && (
            <span className="pill p-assignee" title={`Assigned to ${assignee.name} (${assignee.email})`}>
              @{assignee.name.split(' ')[0]}
            </span>
          )}
          <ClientChips ids={card.clients} compact />
        </div>
      </div>
    </article>
  );
});

interface MenuPos {
  x: number;
  y: number;
}

/**
 * The right-click menu for a card: a shortcut to start the next card for the
 * same project, start/stop a work timer, and every status one click away
 * without opening the card.
 *
 * Rendered through a portal because a dragged ancestor carries a CSS
 * `transform`, which would otherwise become the containing block for this
 * menu's `position: fixed` and pin it to the card instead of the viewport.
 */
function CardMenu({
  card,
  pos,
  onClose,
  onNewFromProject,
  onSetStatus,
}: {
  card: Card;
  pos: MenuPos;
  onClose: () => void;
  onNewFromProject: () => void;
  onSetStatus: (status: Status) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { options: statusList } = useStatuses();
  const [placed, setPlaced] = useState(pos);
  const activeTimerCardId = timerStore.useStore((s) => s.cardId);
  const isTimingThis = activeTimerCardId === card.id;

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    // The board scrolls under the menu rather than the menu tracking it.
    document.addEventListener('scroll', onClose, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('scroll', onClose, true);
    };
  }, [onClose]);

  // A menu opened near an edge is nudged back onto the screen once its real
  // size is known, rather than being measured for up front.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPlaced({
      x: Math.min(pos.x, window.innerWidth - rect.width - 8),
      y: Math.min(pos.y, window.innerHeight - rect.height - 8),
    });
  }, [pos]);

  return createPortal(
    <div
      ref={ref}
      className="cardmenu"
      role="menu"
      style={{ left: placed.x, top: placed.y }}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        role="menuitem"
        className="cardmenu-item"
        onClick={() => {
          if (isTimingThis) {
            stopAndLogTimer();
          } else {
            startTimer(card.id);
          }
          onClose();
        }}
      >
        {isTimingThis ? '■ Stop & log timer' : '▶ Start timer on card'}
      </button>

      <button
        type="button"
        role="menuitem"
        className="cardmenu-item"
        disabled={!card.projectId}
        title={card.projectId ? undefined : "This card isn't on a project"}
        onClick={() => {
          onNewFromProject();
          onClose();
        }}
      >
        New card from this project
      </button>

      <div className="cardmenu-sep" role="separator" />
      <span className="cardmenu-label">Status</span>
      {statusList.map(({ id: status, label }) => (
        <button
          key={status}
          type="button"
          role="menuitemradio"
          aria-checked={card.status === status}
          className={card.status === status ? 'cardmenu-item is-on' : 'cardmenu-item'}
          onClick={() => {
            onSetStatus(status);
            onClose();
          }}
        >
          <span className={`cardmenu-dot p-${status}`} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

interface SortableProps {
  card: Card;
  lane: LaneId;
  dimmed?: boolean;
  /** The server can't be reached: dragging and the right-click menu are off,
   *  but the card still opens — offline is for editing, not for looking. */
  locked?: boolean;
  onOpen: (id: string) => void;
  /** Start a fresh card carrying this one's project and clients. */
  onNewFromProject: (id: string) => void;
  onPatch: (id: string, patch: Partial<Card>) => void;
}

export default function SortableCard({ card, lane, dimmed, locked, onOpen, onNewFromProject, onPatch }: SortableProps) {
  const { label: statusName } = useStatuses();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: 'card', lane },
    disabled: locked,
  });
  const [menu, setMenu] = useState<MenuPos | null>(null);

  return (
    <div
      ref={setNodeRef}
      className="tcard-slot"
      style={{ transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.35 : 1 }}
      {...attributes}
      {...listeners}
      role="button"
      tabIndex={0}
      aria-label={`${card.title || 'Untitled card'} — ${statusName(card.status)}`}
      onClick={() => onOpen(card.id)}
      onKeyDown={(event) => {
        // Space and arrows belong to dnd-kit's keyboard sensor; Enter opens.
        if (event.key === 'Enter') {
          event.preventDefault();
          onOpen(card.id);
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (!locked) setMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <CardFace card={card} dimmed={dimmed} />
      {menu && (
        <CardMenu
          card={card}
          pos={menu}
          onClose={() => setMenu(null)}
          onNewFromProject={() => onNewFromProject(card.id)}
          onSetStatus={(status) => onPatch(card.id, { status })}
        />
      )}
    </div>
  );
}
