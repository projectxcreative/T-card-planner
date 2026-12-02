# Client table view (Monday-style)

Approved by Ben on 2026-12-02 from the clickable mockup
(https://claude.ai/artifact/Kq5rPn33LqacbyaWArtVEc).

## Why
Ben runs client calls in Monday.com: one client's work as table rows, grouped
by subject area or by month, so both sides see where everything stands. He
wants that inside the planner, on the same cards, and wants clients to be able
to open their own board themselves.

## What
- **Clients page, Table tab** (next to the existing Summary). Rows are the
  client's cards; the columns are built-ins plus custom columns.
- **Built-in columns:** Status, Due date, Owner, Estimate (internal), Project,
  Client can see (internal; the card's `client_visible`).
- **Custom columns, per client:** coloured labels, text, number, date,
  checkbox, person (staff member), link. Each can be marked internal.
  "Copy columns from another client" for quick setup.
- **Group by** a column: any coloured-labels column, Month (from due date),
  Status, or None. Dragging a row into another group sets that value.
  Groups collapse. Group footers show a status bar and number totals.
- **Rearrange:** drag rows (order stored per card as `board_position`), drag
  column headings, hide/show columns.
- **Client view** toggle: hides internal columns, unshared rows and the client
  list, for screen-sharing on calls.
- **Client list** on the left collapses to a single icon; remembered per device.
- **Share:** list who has access, invite by email (existing `invite-user`
  function, role client), remove access.
- **Client sign-in:** a client login sees a read-only version of the same
  table for their own client(s): shared cards only, non-internal columns only.

## Non-goals (for now)
Clients editing or commenting; per-viewer column layouts; touch drag on phones.

## Approaches
1. *Chosen:* custom columns and values in new tables keyed by client, exposed
   to clients only through new `portal_*` views (same isolation as today).
2. A JSON blob of custom fields on each card: simpler, but can't hide internal
   columns from clients at the database level.
3. Separate "board items" independent of cards: duplicates work Ben already
   tracks on cards.

## Data
- `client_boards (client_id pk, group_by, column_order jsonb, hidden jsonb)`
- `client_columns (id, client_id, name, type, options jsonb, internal, sort_order)`
- `card_field_values (card_id, column_id, value jsonb)`
- `cards.board_position double precision`
- Views: `portal_client_boards`, `portal_client_columns` (not internal),
  `portal_card_field_values` (shared cards, non-internal columns of that
  card's own client); `portal_cards` gains `board_position`.
- `client_access(cid)`: staff-only list of a client's logins with email.
- Ownership split: this work owns the client-facing UI; the rebuild thread
  owns auth, invites and access rules.
