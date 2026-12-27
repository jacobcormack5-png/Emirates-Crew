begin;
do $$ begin
  if to_regtype('public.loa_status') is null then
    create type public.loa_status as enum ('pending','approved','denied','withdrawn');
  end if;
end $$;
create table if not exists public.loa_requests (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.crew_profiles(id) on delete cascade,
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  reason text not null check (length(trim(reason)) > 0),
  status public.loa_status not null default 'pending',
  reviewed_by uuid references public.crew_profiles(id),
  review_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);


alter table public.loa_requests enable row level security;
create index if not exists loa_user_idx on public.loa_requests(user_id, created_at desc);
revoke all on public.loa_requests from anon, authenticated, public;
grant select, insert(user_id,starts_on,ends_on,reason), update(status,reviewed_by,review_note,reviewed_at) on public.loa_requests to authenticated;
grant usage on sequence public.loa_requests_id_seq to authenticated;
drop policy if exists loa_read on public.loa_requests;
drop policy if exists loa_submit on public.loa_requests;
drop policy if exists loa_withdraw on public.loa_requests;
drop policy if exists loa_review on public.loa_requests;
create policy loa_read on public.loa_requests for select to authenticated using
(user_id=auth.uid() or private.has_portal_role('{operations,admin}') or private.has_portal_permission('Review absences'));
create policy loa_submit on public.loa_requests for insert to authenticated with check
(user_id=auth.uid() and status='pending');
create policy loa_withdraw on public.loa_requests for update to authenticated using
(user_id=auth.uid() and status='pending') with check
(user_id=auth.uid() and status='withdrawn' and reviewed_by is null and reviewed_at is null and review_note is null);
create policy loa_review on public.loa_requests for update to authenticated using
(status='pending' and user_id<>auth.uid() and (private.has_portal_role('{operations,admin}') or private.has_portal_permission('Review absences')))
with check (status in ('approved','denied') and reviewed_by=auth.uid() and reviewed_at is not null and user_id<>auth.uid());
drop trigger if exists loa_submitted_bot_event on public.loa_requests;
drop trigger if exists loa_reviewed_bot_event on public.loa_requests;
create trigger loa_submitted_bot_event after insert on public.loa_requests for each row execute function public.queue_portal_event();
create trigger loa_reviewed_bot_event after update of status on public.loa_requests for each row
  when (old.status = 'pending' and new.status in ('approved','denied')) execute function public.queue_portal_event();
alter table public.portal_roles drop constraint if exists portal_roles_permissions_valid;
alter table public.portal_roles
  add constraint portal_roles_permissions_valid check (
    permissions <@ array[
      'View allocations',
      'Submit absence',
      'View records',
      'View documentation',
      'View vacancies', 'Create vacancies',
      'Claim flights',
      'Schedule flights',
      'Review absences',
      'Manage discipline'
    ]::text[]
  );


create table if not exists public.crew_vacancies (
 id bigint generated always as identity primary key,
 title text not null check(length(trim(title)) between 1 and 100),
 description text not null check(length(trim(description)) between 1 and 3000),
 created_by uuid default auth.uid() references public.crew_profiles(id) on delete set null,
 created_at timestamptz not null default now(),
 closed boolean not null default false
);
alter table public.crew_vacancies enable row level security;
revoke all on public.crew_vacancies from public, anon, authenticated;
grant select, insert(title,description), update(closed) on public.crew_vacancies to authenticated;
grant usage on sequence public.crew_vacancies_id_seq to authenticated;
drop policy if exists vacancy_read on public.crew_vacancies;
drop policy if exists vacancy_publish on public.crew_vacancies;
drop policy if exists vacancy_close on public.crew_vacancies;
create policy vacancy_read on public.crew_vacancies for select to authenticated using
(private.has_portal_role('{operations,admin}') or private.has_portal_permission('Create vacancies') or (not closed and private.has_portal_permission('View vacancies')));
create policy vacancy_publish on public.crew_vacancies for insert to authenticated with check
(created_by=auth.uid() and (private.has_portal_role('{operations,admin}') or private.has_portal_permission('Create vacancies')));
create policy vacancy_close on public.crew_vacancies for update to authenticated using
(not closed and (private.has_portal_role('{operations,admin}') or private.has_portal_permission('Create vacancies'))) with check (closed);
notify pgrst, 'reload schema';
commit;
