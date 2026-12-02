-- Custom statuses, edited in Settings.
--
-- A card's status used to be one of four fixed values (an enum). Now the list
-- lives in its own table, so staff can rename, recolour, reorder, add and
-- remove statuses, and every view (the board, client tables, the client
-- portal and public links) reads the same list.
--
-- Two ids stay special and can't be removed, only renamed or recoloured:
--   'todo'  the status a new card starts with, and where cards go when their
--           status is removed;
--   'done'  the one that means finished (it sets completed_at, and finished
--           cards drop out of planned hours and the calendar feed).

/* ---------- the list ---------- */

create table public.statuses (
  id text primary key default public.new_id(),
  label text not null default '' check (char_length(label) <= 40),
  colour text not null check (colour ~ '^#[0-9a-fA-F]{6}$'),
  sort_order integer not null default 0
);

insert into public.statuses (id, label, colour, sort_order) values
  ('todo', 'To do', '#64748b', 0),
  ('doing', 'In progress', '#2179c8', 1),
  ('blocked', 'Blocked', '#d2402c', 2),
  ('done', 'Done', '#5f8f22', 3);

create function public.keep_fixed_statuses()
returns trigger language plpgsql as $$
begin
  if old.id in ('todo', 'done') then
    raise exception 'the % status cannot be removed', old.id using errcode = '42501';
  end if;
  return old;
end;
$$;

create trigger statuses_keep_fixed before delete on public.statuses
  for each row execute function public.keep_fixed_statuses();

alter table public.statuses enable row level security;
create policy staff_all on public.statuses for all to authenticated
  using (public.is_staff()) with check (public.is_staff());
grant select, insert, update, delete on public.statuses to authenticated;
revoke all on public.statuses from anon;

/* ---------- cards point at the list ---------- */

-- The portal view reads cards.status, so it has to go while the column
-- changes type, and comes back below exactly as it was.
drop view public.portal_cards;

alter table public.cards alter column status drop default;
alter table public.cards alter column status type text using status::text;
alter table public.cards alter column status set default 'todo';
-- Removing a status moves its cards to 'todo' rather than failing. The app
-- moves them first to whichever status staff picked; this is the safety net.
alter table public.cards add constraint cards_status_fkey
  foreign key (status) references public.statuses (id) on update cascade on delete set default;

/* ---------- the portal ---------- */

create view public.portal_cards as
select
  c.id,
  c.client_id,
  c.title,
  c.description,
  c.status,
  case c.status
    when 'todo' then 'planned'
    when 'blocked' then 'waiting_on_you'
    when 'done' then 'done'
    else 'in_progress'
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

-- Names and colours only: nothing private in a list of statuses, so any
-- signed-in client can read it.
create view public.portal_statuses as
select s.id, s.label, s.colour, s.sort_order
from public.statuses s;

revoke all on public.portal_cards, public.portal_statuses from anon, authenticated;
grant select on public.portal_cards, public.portal_statuses to authenticated;

drop type public.card_status;

/* ---------- public links ---------- */

create or replace function public.public_board(token text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  b public.client_boards;
  result jsonb;
begin
  if token is null or char_length(token) < 32 then return null; end if;
  select * into b from public.client_boards
  where public_token = token and public_mode <> 'off';
  if not found then return null; end if;

  select jsonb_build_object(
    'mode', b.public_mode,
    'client', (select jsonb_build_object('id', c.id, 'name', c.name, 'colour', c.colour)
               from public.clients c where c.id = b.client_id and not c.archived),
    'board', jsonb_build_object('group_by', b.group_by, 'column_order', b.column_order, 'hidden', b.hidden),
    'statuses', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label, 'colour', s.colour) order by s.sort_order)
      from public.statuses s), '[]'::jsonb),
    'columns', coalesce((
      select jsonb_agg(jsonb_build_object('id', col.id, 'name', col.name, 'type', col.type, 'options', col.options)
                       order by col.sort_order)
      from public.client_columns col
      where col.client_id = b.client_id and not col.internal), '[]'::jsonb),
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', k.id, 'title', k.title, 'status', k.status, 'due_date', k.due_date,
        'project_title', p.title, 'board_position', k.board_position, 'updated_at', k.updated_at))
      from public.cards k
      left join public.projects p on p.id = k.project_id
      where k.client_id = b.client_id and k.client_visible), '[]'::jsonb),
    'values', coalesce((
      select jsonb_agg(jsonb_build_object('card_id', v.card_id, 'column_id', v.column_id, 'value', v.value))
      from public.card_field_values v
      join public.cards k on k.id = v.card_id
      join public.client_columns col on col.id = v.column_id
      where k.client_id = b.client_id and k.client_visible
        and col.client_id = b.client_id and not col.internal), '[]'::jsonb)
  ) into result;

  -- An archived client's link shows nothing.
  if result -> 'client' is null or result -> 'client' = 'null'::jsonb then return null; end if;
  return result;
end;
$$;

create or replace function public.public_board_update(token text, card text, patch jsonb)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  b public.client_boards;
  k public.cards;
  col public.client_columns;
  key text;
  val jsonb;
  new_status text;
begin
  if token is null or char_length(token) < 32 then
    raise exception 'this link does not allow changes' using errcode = '42501';
  end if;
  select * into b from public.client_boards
  where public_token = token and public_mode = 'edit';
  if not found then
    raise exception 'this link does not allow changes' using errcode = '42501';
  end if;
  select * into k from public.cards
  where id = card and client_id = b.client_id and client_visible;
  if not found then
    raise exception 'no such item on this board' using errcode = '42501';
  end if;
  if jsonb_typeof(patch) <> 'object' then
    raise exception 'bad change' using errcode = '22023';
  end if;

  for key in select jsonb_object_keys(patch) loop
    if key not in ('status', 'due_date', 'fields') then
      raise exception 'cannot change %', key using errcode = '42501';
    end if;
  end loop;

  if patch ? 'status' then
    new_status := patch ->> 'status';
    if new_status is null or not exists (select 1 from public.statuses where id = new_status) then
      raise exception 'not one of the statuses' using errcode = '22023';
    end if;
    update public.cards set
      status = new_status,
      completed_at = case
        when new_status = 'done' and k.status <> 'done' then now()
        when new_status <> 'done' then null
        else completed_at end
    where id = k.id;
  end if;

  if patch ? 'due_date' then
    update public.cards set due_date = nullif(patch ->> 'due_date', '')::date where id = k.id;
  end if;

  if patch ? 'fields' then
    if jsonb_typeof(patch -> 'fields') <> 'object' then
      raise exception 'bad change' using errcode = '22023';
    end if;
    for key, val in select * from jsonb_each(patch -> 'fields') loop
      select * into col from public.client_columns
      where id = key and client_id = b.client_id and not internal;
      if not found then
        raise exception 'cannot change that column' using errcode = '42501';
      end if;
      if val is null or val = 'null'::jsonb or val = '""'::jsonb then
        delete from public.card_field_values where card_id = k.id and column_id = col.id;
        continue;
      end if;
      if col.type = 'label' and not exists (
        select 1 from jsonb_array_elements(col.options) o where o ->> 'id' = val #>> '{}'
      ) then
        raise exception 'not one of the labels' using errcode = '22023';
      end if;
      if (col.type = 'number' and jsonb_typeof(val) <> 'number')
        or (col.type = 'check' and jsonb_typeof(val) <> 'boolean')
        or (col.type in ('label', 'text', 'date', 'link', 'person') and jsonb_typeof(val) <> 'string')
        or (jsonb_typeof(val) = 'string' and char_length(val #>> '{}') > 2000) then
        raise exception 'wrong kind of value' using errcode = '22023';
      end if;
      insert into public.card_field_values (card_id, column_id, value)
      values (k.id, col.id, val)
      on conflict (card_id, column_id) do update set value = excluded.value;
    end loop;
  end if;
end;
$$;

revoke all on function public.public_board(text) from public;
revoke all on function public.public_board_update(text, text, jsonb) from public;
grant execute on function public.public_board(text) to anon, authenticated;
grant execute on function public.public_board_update(text, text, jsonb) to anon, authenticated;
revoke all on function public.keep_fixed_statuses() from public, anon;

/* ---------- live updates ---------- */

alter publication supabase_realtime add table public.statuses;
