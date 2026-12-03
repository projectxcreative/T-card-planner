-- Client table layout the client sees too: column widths, which built-in
-- columns (Status, Due date, Project) the client is shown, and an icon for
-- the client next to their name.
--
-- Both live on client_boards, so staff set them once and the client's portal
-- and public links follow. Custom columns already have their own internal
-- flag; client_hidden is for the built-in ones, which have no row of their
-- own. Hiding a column from the client is a layout choice, not a secret:
-- the built-in values were already shared with the client.

alter table public.client_boards
  add column column_widths jsonb not null default '{}'::jsonb
    check (jsonb_typeof(column_widths) = 'object'),
  add column client_hidden jsonb not null default '[]'::jsonb
    check (jsonb_typeof(client_hidden) = 'array');

-- An emoji, or a small logo as a data: URL (the app shrinks it to 128px).
alter table public.clients
  add column icon text check (
    icon is null
    or char_length(icon) <= 16
    or (icon ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' and char_length(icon) <= 200000)
  );

/* ---------- the portal ---------- */

create or replace view public.portal_clients as
select c.id, c.name, c.colour, c.retainer_hours, c.icon
from public.clients c
where not c.archived
  and (public.is_client_member(c.id) or public.is_staff());


-- Same columns as before, with the two new ones on the end.
create or replace view public.portal_client_boards as
select b.client_id, b.group_by, b.column_order, b.hidden, b.column_widths, b.client_hidden
from public.client_boards b
where public.is_client_member(b.client_id) or public.is_staff();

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
    'client', (select jsonb_build_object('id', c.id, 'name', c.name, 'colour', c.colour, 'icon', c.icon)
               from public.clients c where c.id = b.client_id and not c.archived),
    'board', jsonb_build_object('group_by', b.group_by, 'column_order', b.column_order, 'hidden', b.hidden,
                                'column_widths', b.column_widths, 'client_hidden', b.client_hidden),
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

revoke all on function public.public_board(text) from public;
grant execute on function public.public_board(text) to anon, authenticated;
