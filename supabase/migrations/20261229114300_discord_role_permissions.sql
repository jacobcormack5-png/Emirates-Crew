begin;
-- Only the authenticated Emirates Core service writes the verified Discord snowflakes.
-- NULL means the legacy profile has not yet been synced by the new bot.
alter table public.crew_profiles add column if not exists discord_role_ids text[];
revoke update on public.crew_profiles from authenticated, anon;
grant update(rp_name) on public.crew_profiles to authenticated;

-- Preserve admin access. Until the first verified sync, existing manual assignments
-- work as a transitional fallback. Once synced, only Discord role IDs grant permissions.
create or replace function private.has_portal_permission(required_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.crew_profiles p
    where p.id = (select auth.uid())
      and (
        p.portal_role = 'admin'
        or exists (
          select 1 from public.portal_roles r
          where required_permission = any(r.permissions)
            and (
              (p.discord_role_ids is not null and r.discord_role_id = any(p.discord_role_ids))
              or (p.discord_role_ids is null and r.id = p.portal_role_id)
            )
        )
      )
  );
$$;
revoke all on function private.has_portal_permission(text) from public, anon;
grant execute on function private.has_portal_permission(text) to authenticated;

-- Staff assigned the corresponding Discord permission must be able to complete
-- the management actions shown by the portal, not just see their navigation item.
drop policy if exists profiles_read_self_or_staff on public.crew_profiles;
create policy profiles_read_self_or_staff on public.crew_profiles for select to authenticated
using (
  id = (select auth.uid())
  or private.has_portal_role(array['operations','discipline','admin']::public.portal_role[])
  or private.has_portal_permission('Schedule flights')
  or private.has_portal_permission('Review absences')
  or private.has_portal_permission('Manage discipline')
);
drop policy if exists discipline_read on public.disciplinary_actions;
create policy discipline_read on public.disciplinary_actions for select to authenticated
using (user_id = (select auth.uid()) or private.has_portal_role('{discipline,admin}') or private.has_portal_permission('Manage discipline'));
drop policy if exists discipline_insert on public.disciplinary_actions;
create policy discipline_insert on public.disciplinary_actions for insert to authenticated
with check (private.has_portal_role('{discipline,admin}') or private.has_portal_permission('Manage discipline'));
drop policy if exists discipline_update on public.disciplinary_actions;
create policy discipline_update on public.disciplinary_actions for update to authenticated
using (private.has_portal_role('{discipline,admin}') or private.has_portal_permission('Manage discipline'))
with check (private.has_portal_role('{discipline,admin}') or private.has_portal_permission('Manage discipline'));
drop policy if exists discipline_delete on public.disciplinary_actions;
create policy discipline_delete on public.disciplinary_actions for delete to authenticated
using (private.has_portal_role('{discipline,admin}') or private.has_portal_permission('Manage discipline'));

-- Crew roles are no longer assigned from the browser.
revoke execute on function public.assign_portal_role(uuid, bigint) from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
