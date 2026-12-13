import { useCallback, useMemo, useState } from 'react';
import { copyColumns, emptyBoard, type RowPatch, type TableRow } from '../../clientTable';
import { useLookups } from '../../lookups';
import { useStatuses } from '../../statuses';
import { newCard, newProject, uid } from '../../store';
import { dispatchBoardAction, useBoard } from '../../store/boardStore';
import { usingSupabase } from '../../backend/supabase';
import { BACKLOG, isClosedStage, type Card, type Client, type ClientBoard, type LaneId } from '../../types';
import ClientTable, { Popover } from './ClientTable';
import SharePanel from './SharePanel';

interface Props {
  client: Client;
  cards: { card: Card; lane: LaneId }[];
  presenting: boolean;
  onPresent: (on: boolean) => void;
  onOpenCard: (id: string) => void;
  locked?: boolean;
}

/** The client a card is shared with: its first client, or its project's. */
function ownerOf(card: Card, clients: Record<string, Client>, projectClient: string | null): string | null {
  return card.clients.find((id) => clients[id]) ?? (projectClient && clients[projectClient] ? projectClient : null);
}

/** The client table as staff use it: editable, with sharing and the
 *  "client view" switch. */
export default function StaffClientTable({ client, cards, presenting, onPresent, onOpenCard, locked }: Props) {
  const { clients, projects, users, categoryOrder, clientOrder } = useLookups();
  const saved = useBoard((b) => b.clientBoards?.[client.id]);
  const boards = useBoard((b) => b.clientBoards);
  const { options: statuses } = useStatuses();
  const board = saved ?? emptyBoard();
  const tableBoard = useMemo(() => ({ ...board, statuses }), [board, statuses]);
  // Widths are saved with the board, so the client sees the same. Widths
  // from before that, kept on this device, are carried over on first use.
  const legacyKey = `tcard-planner.table.widths.${client.id}`;
  const legacy = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem(legacyKey) ?? '{}') ?? {};
    } catch {
      return {};
    }
  }, [legacyKey]);
  const widths = useMemo(() => ({ ...legacy, ...(board.widths ?? {}) }), [legacy, board.widths]);
  const setWidth = useCallback(
    (id: string, width: number) => {
      const next: Record<string, number> = { ...widths };
      if (width > 0) next[id] = width;
      else delete next[id];
      dispatchBoardAction({ type: 'clientBoard', clientId: client.id, board: { ...board, widths: next } });
      try {
        localStorage.removeItem(legacyKey);
      } catch {
        // private mode
      }
    },
    [widths, board, client.id, legacyKey],
  );
  const [pop, setPop] = useState<{ kind: 'share' | 'copy'; anchor: HTMLElement } | null>(null);

  const rows: TableRow[] = useMemo(
    () =>
      cards.map(({ card }) => {
        const project = card.projectId ? projects[card.projectId] : undefined;
        return {
          id: card.id,
          title: card.title,
          status: card.status,
          dueDate: card.dueDate,
          assigneeId: card.assigneeId ?? null,
          estimate: card.estimate,
          projectTitle: project?.title ?? '',
          projectId: project ? project.id : null,
          clientVisible: card.clientVisible === true,
          shareable: ownerOf(card, clients, project?.clientId ?? null) === client.id,
          fields: card.fields ?? {},
          position: card.boardPosition ?? 0,
          createdAt: card.createdAt,
        };
      }),
    [cards, projects, clients, client.id],
  );

  const setBoard = useCallback(
    // The status list rides along for the table to draw; it isn't the board's to save.
    ({ statuses: _statuses, ...next }: ClientBoard & { statuses?: unknown }) =>
      dispatchBoardAction({ type: 'clientBoard', clientId: client.id, board: next }),
    [client.id],
  );
  const patchRow = useCallback(
    (id: string, patch: RowPatch) => {
      // A card moved between projects keeps this client, even if it only
      // belonged to them through its old project.
      let full: Partial<Card> = patch;
      if ('projectId' in patch) {
        const card = cards.find((c) => c.card.id === id)?.card;
        if (card && !card.clients.includes(client.id)) full = { ...patch, clients: [...card.clients, client.id] };
      }
      dispatchBoardAction({ type: 'update', id, patch: full });
    },
    [cards, client.id],
  );
  const addRow = useCallback(
    (patch: RowPatch, projectId: string | null) => {
      const project = projectId ? projects[projectId] : undefined;
      const card = newCard('', {
        colour: project?.colour ?? categoryOrder[0] ?? 'slate',
        clients: [client.id],
        ...(project ? { projectId: project.id } : {}),
        ...patch,
      });
      dispatchBoardAction({ type: 'add', lane: BACKLOG, card });
    },
    [client.id, categoryOrder, projects],
  );
  // The client's open projects, so one with no tasks yet still has a section.
  const clientProjects = useMemo(
    () =>
      Object.values(projects)
        .filter((p) => p.clientId === client.id && !p.archived && !isClosedStage(p.stage))
        .map((p) => ({ id: p.id, title: p.title })),
    [projects, client.id],
  );
  const addProject = useCallback(
    (title: string) =>
      dispatchBoardAction({
        type: 'addProject',
        project: newProject(title, { clientId: client.id, stage: 'active', colour: categoryOrder[0] ?? 'blue' }),
      }),
    [client.id, categoryOrder],
  );

  const otherBoards = clientOrder.filter((id) => id !== client.id && (boards?.[id]?.columns.length ?? 0) > 0);
  const people = users.map((u) => ({ id: u.id, name: u.name || u.email || 'Team member', colour: u.colour }));

  const actions = (
    <>
      {!presenting && board.columns.length === 0 && otherBoards.length > 0 && (
        <button type="button" className="ghost" onClick={(e) => setPop({ kind: 'copy', anchor: e.currentTarget })}>
          Copy columns from…
        </button>
      )}
      {!presenting && usingSupabase && (
        <button type="button" className="ghost" onClick={(e) => setPop({ kind: 'share', anchor: e.currentTarget })}>
          Share
        </button>
      )}
      <button
        type="button"
        className={presenting ? 'ghost ct-presenting' : 'ghost'}
        aria-pressed={presenting}
        title="Show the table as your client sees it: no internal columns, only cards you've shared"
        onClick={() => onPresent(!presenting)}
      >
        {presenting ? 'Exit client view' : 'Client view'}
      </button>
    </>
  );

  return (
    <div inert={locked || undefined}>
      <ClientTable
        rows={rows}
        board={tableBoard}
        sortKey={`tcard-planner.table.sort.${client.id}`}
        presenting={presenting}
        readOnly={locked}
        people={people}
        onBoard={setBoard}
        onRow={patchRow}
        onAdd={addRow}
        projects={clientProjects}
        onAddProject={locked ? undefined : addProject}
        onOpen={onOpenCard}
        actions={actions}
        widths={widths}
        onWidth={locked ? undefined : setWidth}
      />
      {pop?.kind === 'share' && (
        <Popover anchor={pop.anchor} onClose={() => setPop(null)} width={320}>
          <SharePanel clientId={client.id} clientName={client.name} board={board} onBoard={setBoard} />
        </Popover>
      )}
      {pop?.kind === 'copy' && (
        <Popover anchor={pop.anchor} onClose={() => setPop(null)} width={240}>
          <h4 className="ct-pop-title">Copy columns from</h4>
          {otherBoards.map((id) => (
            <button
              key={id}
              type="button"
              className="ct-menu-item"
              onClick={() => {
                setBoard(copyColumns(boards![id], uid));
                setPop(null);
              }}
            >
              {clients[id]?.name}
              <small>{boards![id].columns.length} columns</small>
            </button>
          ))}
        </Popover>
      )}
    </div>
  );
}
