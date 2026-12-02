-- Client table view: a Monday-style table of one client's cards, with
-- custom columns per client.
--
-- Same rule as everywhere else: the tables are staff-only, and a client reads
-- only the portal_* views, which hand over shared cards and non-internal
-- columns for the clients they belong to.

/* ---------- tables ---------- */

-- How a client's table is laid out: what it is grouped by, the order of its
-- columns (built-in ids and custom column ids together) and which are hidden.
create table public.client_boards (
  client_id text primary key references public.clients (id) on delete cascade,
  group_by text not null default 'status',
  column_order jsonb not null default '[]'::jsonb,
  hidden jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.client_columns (
  id text primary key default public.new_id(),
  client_id text not null references public.clients (id) on delete cascade,
  name text not null default '' check (char_length(name) <= 60),
  type text not null check (type in ('label', 'text', 'number', 'date', 'check', 'person', 'link')),
  -- For 'label' columns: [{ "id": "...", "label": "...", "colour": "#rrggbb" }]
  options jsonb not null default '[]'::jsonb,
  -- Internal columns are never shown to the client.
  internal boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create index client_columns_client_idx on public.client_columns (client_id);

create table public.card_field_values (
  card_id text not null references public.cards (id) on delete cascade,
  column_id text not null references public.client_columns (id) on delete cascade,
  value jsonb not null,
  primary key (card_id, column_id)
);
create index card_field_values_column_idx on public.card_field_values (column_id);

-- A card's place in its client's table. Fractional, like position.
alter table public.cards add column board_position double precision not null default 0;

create trigger client_boards_touch before update on public.client_boards
  for each row execute function public.touch_updated_at();

/* ---------- access ---------- */

alter table public.client_boards enable row level security;
alter table public.client_columns enable row level security;
alter table public.card_field_values enable row level security;

create policy staff_all on public.client_boards for all to authenticated
  using (public.is_staff()) with check (public.is_staff());
create policy staff_all on public.client_columns for all to authenticated
  using (public.is_staff()) with check (public.is_staff());
create policy staff_all on public.card_field_values for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

grant select, insert, update, delete on public.client_boards, public.client_columns,
  public.card_field_values to authenticated;
revoke all on public.client_boards, public.client_columns, public.card_field_values from anon;

/* ---------- the portal ---------- */

-- Same columns as before, plus board_position on the end.
create or replace view public.portal_cards as
select
  c.id,
  c.client_id,
  c.title,
  c.description,
  c.status,
  case c.status
    when 'todo' then 'planned'
    when 'doing' then 'in_progress'
    when 'blocked' then 'waiting_on_you'
    when 'done' then 'done'
  end as portal_column,
  case when c.lane = 'backlog' then null else c.lane::date end as scheduled_for,
  c.due_date,
  c.position,
  c.completed_at,
  c.updated_at,
  p.id as project_id,
  p.title as project_title,
  p.stage as project_stage,
  c.board_position
from public.cards c
left join public.projects p on p.id = c.project_id
where c.client_visible
  and (public.is_client_member(c.client_id) or public.is_staff());

create view public.portal_client_boards as
select b.client_id, b.group_by, b.column_order, b.hidden
from public.client_boards b
where public.is_client_member(b.client_id) or public.is_staff();

create view public.portal_client_columns as
select col.id, col.client_id, col.name, col.type, col.options, col.sort_order
from public.client_columns col
where not col.internal
  and (public.is_client_member(col.client_id) or public.is_staff());

-- A value shows only on a shared card, in a non-internal column that belongs
-- to that card's own client.
create view public.portal_card_field_values as
select v.card_id, v.column_id, v.value
from public.card_field_values v
join public.cards c on c.id = v.card_id
join public.client_columns col on col.id = v.column_id
where c.client_visible
  and not col.internal
  and col.client_id = c.client_id
  and (public.is_client_member(c.client_id) or public.is_staff());

revoke all on public.portal_cards, public.portal_client_boards, public.portal_client_columns,
  public.portal_card_field_values from anon, authenticated;
grant select on public.portal_cards, public.portal_client_boards, public.portal_client_columns,
  public.portal_card_field_values to authenticated;

/* ---------- who can see a client's board ---------- */

-- Staff only: the logins that belong to a client, with their email, so the
-- Share list can show who has access. Emails live in auth.users, which the
-- API can't read directly.
create or replace function public.client_access(cid text)
returns table (user_id uuid, email text, display_name text, added_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then
    raise exception 'only staff can see who has access' using errcode = '42501';
  end if;
  return query
    select m.user_id, u.email::text, coalesce(p.display_name, ''), m.created_at
    from public.client_members m
    join auth.users u on u.id = m.user_id
    left join public.profiles p on p.id = m.user_id
    where m.client_id = cid
    order by m.created_at;
end;
$$;
revoke all on function public.client_access(text) from public, anon;
grant execute on function public.client_access(text) to authenticated;

/* ---------- live updates between staff devices ---------- */

alter publication supabase_realtime add table
  public.client_boards, public.client_columns, public.card_field_values;
