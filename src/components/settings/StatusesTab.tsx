import { useState } from 'react';
import { DEFAULT_STATUSES, DONE, FIXED_STATUSES, STATUS_LABEL_MAX, TODO, statusLabel } from '../../types';
import { useBoard, useBoardActions } from '../../store/boardStore';

/** The statuses a card can have: one list for the whole planner, used by the
 *  board, the card panel, every client table, the client portal and public
 *  links. */
export default function StatusesTab() {
  const statuses = useBoard((b) => b.statuses);
  const order = useBoard((b) => b.statusOrder);
  const counts = useBoard((b) => {
    const c: Record<string, number> = {};
    for (const card of Object.values(b.cards)) c[card.status] = (c[card.status] ?? 0) + 1;
    return c;
  });
  const { patchStatus, addStatus, moveStatus, deleteStatus, resetStatuses } = useBoardActions();
  const [draft, setDraft] = useState('');
  /** The status being removed, and where its cards go. */
  const [removing, setRemoving] = useState<{ id: string; moveTo: string } | null>(null);

  const add = () => {
    const label = draft.trim().slice(0, STATUS_LABEL_MAX);
    if (!label) return;
    addStatus(label);
    setDraft('');
  };

  return (
    <section className="settings-section">
      <div className="settings-head">
        <h3 className="settings-title">Statuses</h3>
        <button type="button" className="ghost" onClick={resetStatuses} title="Put the built-in names and colours back">
          Reset built-in
        </button>
      </div>
      <p className="settings-note">
        One list for everything: the board, cards, client tables, and what clients see on their portal and public
        links. Rename, recolour, reorder, add or remove them. “{statusLabel(statuses, TODO)}” is where new cards start
        and “{statusLabel(statuses, DONE)}” means finished, so those two can be renamed but not removed.
      </p>

      <ul className="cat-list status-list">
        {order.map((id, i) => {
          const status = statuses[id];
          if (!status) return null;
          const used = counts[id] ?? 0;
          const name = statusLabel(statuses, id);
          const fixed = FIXED_STATUSES.includes(id);
          const isRemoving = removing?.id === id;
          return (
            <li key={id} className="cat-row status-row">
              <input
                type="color"
                className="cat-colour"
                value={status.colour}
                aria-label={`Colour for ${name}`}
                onChange={(e) => patchStatus(id, { colour: e.target.value })}
              />
              <input
                type="text"
                className="cat-label"
                value={status.label}
                maxLength={STATUS_LABEL_MAX}
                placeholder={DEFAULT_STATUSES[id]?.label ?? 'Status'}
                aria-label={`Name for the ${name} status`}
                onChange={(e) => patchStatus(id, { label: e.target.value.slice(0, STATUS_LABEL_MAX) })}
                onBlur={(e) => {
                  if (!e.target.value.trim()) patchStatus(id, { label: DEFAULT_STATUSES[id]?.label ?? 'Status' });
                }}
              />
              {fixed && <span className="status-tag">{id === TODO ? 'New cards' : 'Finished'}</span>}
              <span className="cat-count" title={`${used} card${used === 1 ? '' : 's'} with this status`}>
                {used}
              </span>
              <span className="status-move">
                <button
                  type="button"
                  className="ghost icon"
                  disabled={i === 0}
                  aria-label={`Move ${name} up`}
                  title="Move up"
                  onClick={() => moveStatus(id, i - 1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="ghost icon"
                  disabled={i === order.length - 1}
                  aria-label={`Move ${name} down`}
                  title="Move down"
                  onClick={() => moveStatus(id, i + 1)}
                >
                  ↓
                </button>
              </span>
              <button
                type="button"
                className="ghost danger cat-remove"
                disabled={fixed}
                title={fixed ? `“${name}” can be renamed but not removed` : `Remove ${name}`}
                aria-label={`Remove ${name}`}
                onClick={() => {
                  if (used === 0) {
                    if (window.confirm(`Remove the status “${name}”?`)) deleteStatus(id, TODO);
                  } else setRemoving(isRemoving ? null : { id, moveTo: TODO });
                }}
              >
                ✕
              </button>
              {isRemoving && removing && (
                <div className="status-remove">
                  <span>
                    Move its {used} card{used === 1 ? '' : 's'} to
                  </span>
                  <select
                    className="ct-text"
                    value={removing.moveTo}
                    aria-label="Move its cards to"
                    onChange={(e) => setRemoving({ id, moveTo: e.target.value })}
                  >
                    {order
                      .filter((x) => x !== id && statuses[x])
                      .map((x) => (
                        <option key={x} value={x}>
                          {statusLabel(statuses, x)}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    className="ghost danger"
                    onClick={() => {
                      deleteStatus(id, removing.moveTo);
                      setRemoving(null);
                    }}
                  >
                    Remove “{name}”
                  </button>
                  <button type="button" className="ghost" onClick={() => setRemoving(null)}>
                    Cancel
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="settings-actions">
        <input
          className="cat-label"
          value={draft}
          maxLength={STATUS_LABEL_MAX}
          placeholder="Add a status, e.g. With client for approval"
          aria-label="New status name"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="ghost" onClick={add} disabled={!draft.trim()}>
          Add
        </button>
      </div>
    </section>
  );
}
