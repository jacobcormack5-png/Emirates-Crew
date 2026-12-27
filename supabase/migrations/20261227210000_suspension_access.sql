begin;
alter table public.disciplinary_actions add column if not exists starts_on date, add column if not exists ends_on date;
alter table public.disciplinary_actions add constraint suspension_dates check (case when action_type='suspension' then starts_on is not null and ends_on is not null and ends_on>=starts_on else starts_on is null and ends_on is null end) not valid;
alter table public.crew_profiles add column if not exists discord_suspended boolean not null default false, add column if not exists access_checked_at timestamptz;
revoke update on public.crew_profiles from authenticated;
grant update(rp_name) on public.crew_profiles to authenticated;
create or replace function public.crew_access() returns text language sql stable security definer set search_path='' as $$
select case when exists(select 1 from public.disciplinary_actions where user_id=auth.uid() and active and action_type='suspension' and (now() at time zone 'Europe/London')::date between starts_on and ends_on) then 'suspended'
when exists(select 1 from public.crew_profiles where id=auth.uid() and discord_suspended) then 'suspended'
when exists(select 1 from public.crew_profiles where id=auth.uid() and access_checked_at>now()-interval '2 minutes') then 'allowed' else 'unverified' end
$$;
revoke all on function public.crew_access() from public,anon;
grant execute on function public.crew_access() to authenticated;
do $$ declare t text; begin
foreach t in array array['crew_profiles','flights','flight_allocations','flight_claims','disciplinary_actions','loa_requests','portal_roles','crew_documents','crew_vacancies'] loop
execute format('create policy crew_access_gate on public.%I as restrictive for all to authenticated using ((select public.crew_access()) = ''allowed'') with check ((select public.crew_access()) = ''allowed'')',t);
end loop; end $$;
create or replace function private.check_assignment_access() returns trigger language plpgsql set search_path='' as $$
begin if auth.role()='authenticated' and public.crew_access()<>'allowed' then raise exception 'Access denied' using errcode='42501'; end if; return new; end $$;
create trigger check_assignment_access before update of portal_role_id on public.crew_profiles for each row execute function private.check_assignment_access();
notify pgrst,'reload schema';
commit;
