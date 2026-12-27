begin;
alter table public.portal_roles drop constraint if exists portal_roles_permissions_valid;
alter table public.portal_roles add constraint portal_roles_permissions_valid check(permissions <@ array['View allocations','Submit absence','View records','View documentation','View vacancies','Create vacancies','Claim flights','Schedule flights','Review absences','Manage discipline','Manage documents']::text[]);
create table if not exists public.crew_documents(
 id bigint generated always as identity primary key,
 title text not null check(length(trim(title)) between 1 and 150),
 body text not null default '' check(length(body)<=50000),
 link text not null default '' check(link='' or link ~ '^https://[^[:space:]]+$'),
 check(trim(body)<>'' or link<>''),
 created_by uuid default auth.uid() references public.crew_profiles(id) on delete set null,
 updated_at timestamptz not null default now()
);
alter table public.crew_documents enable row level security;
revoke all on public.crew_documents from public,anon,authenticated;
grant select,insert(title,body,link),update(title,body,link,updated_at) on public.crew_documents to authenticated;
grant usage on sequence public.crew_documents_id_seq to authenticated;
drop policy if exists docs_read on public.crew_documents;
drop policy if exists docs_write on public.crew_documents;
drop policy if exists docs_edit on public.crew_documents;
create policy docs_read on public.crew_documents for select to authenticated using(private.has_portal_role('{operations,admin}') or private.has_portal_permission('Manage documents') or private.has_portal_permission('View documentation'));
create policy docs_write on public.crew_documents for insert to authenticated with check(private.has_portal_role('{operations,admin}') or private.has_portal_permission('Manage documents'));
create policy docs_edit on public.crew_documents for update to authenticated using(private.has_portal_role('{operations,admin}') or private.has_portal_permission('Manage documents'));
notify pgrst,'reload schema';
commit;
