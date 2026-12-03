import { useState } from 'react';
import { CLIENT_BUILTINS, LABEL_PALETTE, allColumns, clientSees, setClientSees, type ColumnDef } from '../../clientTable';
import { uid } from '../../store';
import {
  TABLE_COLUMN_NAME_MAX,
  TABLE_COLUMN_TYPES,
  TABLE_COLUMN_TYPE_LABELS,
  type ClientBoard,
  type LabelOption,
  type TableColumn,
  type TableColumnType,
} from '../../types';

interface Props {
  board: ClientBoard;
  /** The column being edited, or null to add one. */
  col: ColumnDef | null;
  onBoard: (board: ClientBoard) => void;
  onDone: () => void;
}

const starterOptions = (): LabelOption[] =>
  ['Option 1', 'Option 2', 'Option 3'].map((label, i) => ({ id: uid(), label, colour: LABEL_PALETTE[i] }));

/** Add a custom column, or change one: its name, labels and whether the
 *  client can see it. Built-in columns can only be hidden. */
export default function ColumnEditor({ board, col, onBoard, onDone }: Props) {
  const existing = col && !col.builtin ? board.columns.find((c) => c.id === col.id) ?? null : null;
  const [name, setName] = useState(existing?.name ?? '');
  const [type, setType] = useState<TableColumnType>(existing?.type ?? 'label');
  const [options, setOptions] = useState<LabelOption[]>(existing?.options ?? starterOptions());
  const [internal, setInternal] = useState(existing?.internal ?? false);
  const [confirming, setConfirming] = useState(false);

  if (col?.builtin) {
    return (
      <div className="ct-editor">
        <h4 className="ct-pop-title">{col.name}</h4>
        <p className="ct-note">
          A built-in column, filled from the card itself.
          {CLIENT_BUILTINS.includes(col.id) ? '' : ' Your client never sees it.'}
        </p>
        {CLIENT_BUILTINS.includes(col.id) && (
          <label className="ct-check-row">
            <input
              type="checkbox"
              checked={clientSees(board, col)}
              onChange={(e) => onBoard({ ...board, ...setClientSees(board, col, e.target.checked) })}
            />
            Client can see this column
          </label>
        )}
        <button
          type="button"
          className="ghost"
          onClick={() => {
            onBoard({ ...board, hidden: [...board.hidden, col.id] });
            onDone();
          }}
        >
          Hide column
        </button>
      </div>
    );
  }

  const save = () => {
    const column: TableColumn = {
      id: existing?.id ?? uid(),
      name: name.trim().slice(0, TABLE_COLUMN_NAME_MAX) || TABLE_COLUMN_TYPE_LABELS[type],
      type,
      options: type === 'label' ? options.filter((o) => o.label.trim() || options.length === 1) : [],
      internal,
    };
    if (existing) {
      onBoard({ ...board, columns: board.columns.map((c) => (c.id === column.id ? column : c)) });
    } else {
      // A new column goes after Status and any other custom columns, where
      // it's most likely wanted; it can be dragged anywhere from there.
      const current = allColumns(board).map((c) => c.id);
      const custom = new Set(board.columns.map((c) => c.id));
      let at = current.indexOf('status') + 1;
      current.forEach((id, i) => {
        if (custom.has(id)) at = Math.max(at, i + 1);
      });
      const order = [...current.slice(0, at), column.id, ...current.slice(at)];
      const grouped = type === 'label' && board.columns.every((c) => c.type !== 'label');
      onBoard({
        ...board,
        columns: [...board.columns, column],
        order,
        // The first set of labels is very likely what the table should be
        // grouped by: that's the point of making one.
        ...(grouped ? { groupBy: column.id } : {}),
      });
    }
    onDone();
  };

  const remove = () => {
    if (!existing) return;
    onBoard({
      ...board,
      columns: board.columns.filter((c) => c.id !== existing.id),
      order: board.order.filter((id) => id !== existing.id),
      hidden: board.hidden.filter((id) => id !== existing.id),
      groupBy: board.groupBy === existing.id ? 'status' : board.groupBy,
    });
    onDone();
  };

  return (
    <form
      className="ct-editor"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <h4 className="ct-pop-title">{existing ? 'Edit column' : 'New column'}</h4>
      <label className="ct-field">
        Name
        <input
          className="ct-text"
          value={name}
          maxLength={TABLE_COLUMN_NAME_MAX}
          placeholder="e.g. Subject area"
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
      </label>

      {!existing && (
        <div className="ct-types" role="radiogroup" aria-label="Type">
          {TABLE_COLUMN_TYPES.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={t === type} className={t === type ? 'is-on' : ''} onClick={() => setType(t)}>
              {TABLE_COLUMN_TYPE_LABELS[t]}
            </button>
          ))}
        </div>
      )}

      {type === 'label' && (
        <div className="ct-options">
          <span className="ct-field-label">Labels</span>
          {options.map((o, i) => (
            <div key={o.id} className="ct-option">
              <input
                type="color"
                value={o.colour}
                aria-label={`Colour for ${o.label || 'label'}`}
                onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, colour: e.target.value } : x)))}
              />
              <input
                className="ct-text"
                value={o.label}
                maxLength={40}
                aria-label="Label"
                onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
              />
              <button
                type="button"
                className="ghost icon"
                aria-label={`Remove ${o.label}`}
                onClick={() => setOptions(options.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            className="ct-linkish"
            onClick={() => setOptions([...options, { id: uid(), label: '', colour: LABEL_PALETTE[options.length % LABEL_PALETTE.length] }])}
          >
            + Add label
          </button>
        </div>
      )}

      <label className="ct-check-row">
        <input type="checkbox" checked={!internal} onChange={(e) => setInternal(!e.target.checked)} />
        Client can see this column
      </label>

      <div className="ct-editor-actions">
        <button type="submit" className="ghost accent">
          {existing ? 'Save' : 'Add column'}
        </button>
        {existing && (
          <button
            type="button"
            className="ghost"
            onClick={() => {
              onBoard({ ...board, hidden: [...board.hidden, existing.id] });
              onDone();
            }}
          >
            Hide
          </button>
        )}
        {existing &&
          (confirming ? (
            <button type="button" className="ghost danger" onClick={remove}>
              Delete it and its values
            </button>
          ) : (
            <button type="button" className="ghost danger" onClick={() => setConfirming(true)}>
              Delete
            </button>
          ))}
      </div>
    </form>
  );
}
