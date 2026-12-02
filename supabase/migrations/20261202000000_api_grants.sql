-- Newer Supabase projects don't hand table rights to the API roles
-- automatically. Grant them explicitly: row-level security, not these grants,
-- is what limits each user to their own rows.
grant usage on schema public to authenticated;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- Put back the narrower rights the access rules set.
revoke insert, update, delete on public.profiles from authenticated;
grant update (display_name) on public.profiles to authenticated;
revoke insert, update, delete on public.portal_clients, public.portal_cards,
  public.portal_attachments, public.portal_retainer_usage from authenticated;

-- Signed-out visitors get nothing, whatever the project defaults are.
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon;
