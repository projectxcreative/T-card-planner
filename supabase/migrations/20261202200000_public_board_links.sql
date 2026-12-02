-- Public links to a client's board.
--
-- Staff can give a client's table a secret link that works without signing
-- in, either to look at ('view') or to change a few things ('edit'). The
-- link is a long random token kept on client_boards; turning it off or
-- making a new one stops the old link working.
--
-- Signed-out visitors still get nothing from the tables or views. All they
-- can do is call the two functions below, which check the token on every
-- call and hand over or accept only what a client could see anyway: shared
-- cards, and columns that aren't internal.

alter table public.client_boards
  add column public_token text unique check (public_token is null or char_length(public_token) >= 32),
  add column public_mode text not null default 'off' check (public_mode in ('off', 'view', 'edit'));

/* ---------- reading a board by its link ---------- */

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

/* ---------- changing a board by its link ---------- */

-- patch: { "status"?: text, "due_date"?: "YYYY-MM-DD" | null,
--          "fields"?: { "<column id>": value | null } }
-- Only on an 'edit' link, only for a card shared with that link's client,
-- and only columns of that client that aren't internal.
create or replace function public.public_board_update(token text, card text, patch jsonb)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  b public.client_boards;
  k public.cards;
  col public.client_columns;
  key text;
  val jsonb;
  new_status public.card_status;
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
    new_status := (patch ->> 'status')::public.card_status;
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
