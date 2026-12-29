begin;

-- Keep the existing capability names and add explicit bidding permissions.
alter table public.portal_roles drop constraint if exists portal_roles_permissions_valid;
alter table public.portal_roles add constraint portal_roles_permissions_valid check (
  permissions <@ array['View allocations','Submit absence','View records','View documentation',
    'View vacancies','Create vacancies','Manage documents','Claim flights','Schedule flights',
    'Review absences','Manage discipline','View debug dashboard','Submit flight bids','Manage flight bids']::text[]
);
-- Preserve the ability of existing crew and dispatchers to perform the equivalent workflow.
update public.portal_roles set permissions = array_append(permissions,'Submit flight bids')
where 'View allocations' = any(permissions) and not ('Submit flight bids' = any(permissions));
update public.portal_roles set permissions = array_append(permissions,'Manage flight bids')
where permissions && array['Claim flights','Schedule flights']::text[] and not ('Manage flight bids' = any(permissions));

create table public.flight_bids (
  id bigint generated always as identity primary key,
  flight_id bigint not null references public.flights(id) on delete cascade,
  user_id uuid not null references public.crew_profiles(id) on delete cascade,
  duty_role text not null,
  status text not null default 'pending' check (status in ('pending','accepted','declined','withdrawn')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.crew_profiles(id) on delete set null,
  unique(flight_id,user_id,duty_role)
);
create index flight_bids_flight_status_idx on public.flight_bids(flight_id,status);
alter table public.flight_bids enable row level security;
revoke all on public.flight_bids from public, anon, authenticated;
-- Clients can no longer bypass bids by inserting or deleting allocations directly.
revoke insert, update, delete on public.flight_allocations from public, anon, authenticated;
revoke insert(flight_id,user_id,duty_group,duty_role,slot_number) on public.flight_allocations from authenticated;
drop policy if exists allocations_join on public.flight_allocations;
drop policy if exists allocations_leave on public.flight_allocations;
drop policy if exists flight_claims_create on public.flight_claims;
create policy flight_claims_create on public.flight_claims for insert to authenticated with check (
  claimed_by = (select auth.uid())
  and private.has_portal_permission('Claim flights')
  and private.has_portal_permission('Manage flight bids')
  and exists (select 1 from public.flights f where f.id=flight_id and f.status in ('scheduled','boarding'))
);

create function private.flight_bid_capacity(role_name text) returns integer
language sql immutable set search_path='' as $$
  select case role_name
    when 'Flight Supervisor' then 2
    when 'Cabin Services Manager' then 1
    when 'Turnaround Coordinator' then 1
    when 'Safety Coordinator' then 1
    when 'Flight Deck Supervisor' then 1
    when 'Duty Manager' then 1
    when 'Captain' then 1
    when 'First Officer' then 1
    when 'Cabin Services' then 6
    when 'Airside Operations' then 3
    when 'Personal Assistant' then 2
    when 'Customer Assistance' then 4
    else 0 end
$$;
revoke all on function private.flight_bid_capacity(text) from public,anon,authenticated;

-- A single transaction controls review and placement, including capacity and claim checks.
create function private.flight_bid_action(fid bigint, operation text, requested_role text, bid_id bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  claimant uuid;
  can_submit boolean;
  can_manage boolean;
  can_view boolean;
  selected public.flight_bids;
  capacity integer;
  free_slot smallint;
  duty_group_name text;
  flight_status text;
  result jsonb;
begin
  if uid is null or public.crew_access() is distinct from 'allowed' then
    raise exception 'Crew access required' using errcode='42501';
  end if;
  if operation is null or operation not in ('list','submit','withdraw','accept','decline','unassign') then
    raise exception 'Invalid bid action';
  end if;
  can_view := private.has_portal_permission('View allocations');
  can_submit := can_view and private.has_portal_permission('Submit flight bids');
  can_manage := private.has_portal_permission('Manage flight bids');

  if operation = 'list' then
    select status into flight_status from public.flights where id=fid;
    select claimed_by into claimant from public.flight_claims where flight_id=fid;
  else
    -- Serialise all assignment changes with attendance completion and flight cancellation.
    select status into flight_status from public.flights where id=fid for update;
    select claimed_by into claimant from public.flight_claims where flight_id=fid for update;
  end if;
  if flight_status is null then raise exception 'Flight not found'; end if;
  can_manage := can_manage and claimant is not distinct from uid;
  if not can_view and not can_manage then raise exception 'Flight bidding access required' using errcode='42501'; end if;
  if operation <> 'list' and flight_status not in ('scheduled','boarding') then raise exception 'Flight is closed'; end if;

  if operation = 'submit' then
    if not can_submit then raise exception 'Submit flight bids permission required' using errcode='42501'; end if;
    if private.flight_bid_capacity(requested_role)=0 then raise exception 'Invalid duty role'; end if;
    if exists(select 1 from public.flight_allocations where flight_id=fid and user_id=uid) then raise exception 'You already have an allocation'; end if;
    insert into public.flight_bids(flight_id,user_id,duty_role) values(fid,uid,requested_role)
    on conflict(flight_id,user_id,duty_role) do update set status='pending',created_at=now(),reviewed_at=null,reviewed_by=null
    where public.flight_bids.status='withdrawn';
  elsif operation = 'withdraw' then
    -- Let crew withdraw their own pending request even if submission permission changed.
    update public.flight_bids set status='withdrawn',reviewed_at=now(),reviewed_by=uid
      where id=bid_id and flight_id=fid and user_id=uid and status='pending';
    if not found then raise exception 'Only your pending bid can be withdrawn'; end if;
  elsif operation in ('accept','decline','unassign') then
    if not can_manage then raise exception 'Only the dispatcher who claimed this flight can manage bids' using errcode='42501'; end if;
    select * into selected from public.flight_bids where id=bid_id and flight_id=fid for update;
    if not found then raise exception 'Bid not found'; end if;
    if operation = 'unassign' then
      if selected.status<>'accepted' then raise exception 'Bid is not allocated'; end if;
      delete from public.flight_allocations where flight_id=fid and user_id=selected.user_id and duty_role=selected.duty_role;
      if not found then raise exception 'Allocation no longer exists'; end if;
      update public.flight_bids set status='pending',reviewed_at=null,reviewed_by=null where id=bid_id;
    else
      if selected.status<>'pending' then raise exception 'Bid already reviewed'; end if;
      if operation='accept' then
        if exists(select 1 from public.flight_allocations where flight_id=fid and user_id=selected.user_id) then raise exception 'Crew member already has an allocation'; end if;
        if exists(select 1 from public.crew_profiles p where p.id=selected.user_id and p.discord_suspended)
          or exists(select 1 from public.disciplinary_actions d where d.user_id=selected.user_id and d.active and d.action_type='suspension'
            and (now() at time zone 'Europe/London')::date between d.starts_on and d.ends_on) then raise exception 'Crew member is suspended'; end if;
        capacity := private.flight_bid_capacity(selected.duty_role);
        select min(s)::smallint into free_slot from generate_series(1,capacity) s
          where not exists(select 1 from public.flight_allocations a where a.flight_id=fid and a.duty_role=selected.duty_role and a.slot_number=s);
        if free_slot is null then raise exception 'This duty is fully allocated'; end if;
        duty_group_name := case when selected.duty_role in ('Flight Supervisor','Cabin Services Manager','Turnaround Coordinator','Safety Coordinator','Flight Deck Supervisor','Duty Manager')
          then 'Supervisory Duties' else 'Departmental Duties' end;
        insert into public.flight_allocations(flight_id,user_id,duty_group,duty_role,slot_number)
          values(fid,selected.user_id,duty_group_name,selected.duty_role,free_slot);
        update public.flight_bids set status='accepted',reviewed_by=uid,reviewed_at=now() where id=bid_id;
        update public.flight_bids set status='declined',reviewed_by=uid,reviewed_at=now()
          where flight_id=fid and user_id=selected.user_id and id<>bid_id and status='pending';
      else
        update public.flight_bids set status='declined',reviewed_by=uid,reviewed_at=now() where id=bid_id;
      end if;
    end if;
  end if;

  select jsonb_build_object(
    'claimant', claimant,
    'can_manage', can_manage,
    'can_submit', can_submit,
    'status', flight_status,
    'bids', coalesce((select jsonb_agg(jsonb_build_object(
      'id',b.id,'user_id',b.user_id,'name',p.rp_name,'duty_role',b.duty_role,'status',b.status,'created_at',b.created_at
    ) order by b.created_at,b.id) from public.flight_bids b join public.crew_profiles p on p.id=b.user_id
      where b.flight_id=fid and (b.user_id=uid or can_manage)), '[]'::jsonb),
    'allocations', coalesce((select jsonb_agg(jsonb_build_object(
      'duty_role',a.duty_role,'slot_number',a.slot_number,'mine',a.user_id=uid
    ) order by a.duty_role,a.slot_number) from public.flight_allocations a where a.flight_id=fid), '[]'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function private.flight_bid_action(bigint,text,text,bigint) from public,anon;
grant execute on function private.flight_bid_action(bigint,text,text,bigint) to authenticated;

-- The exposed RPC is an invoker wrapper; authorization resides in the private function.
create function public.flight_bid_action(fid bigint, operation text default 'list', requested_role text default null, bid_id bigint default null)
returns jsonb language sql security invoker set search_path='' as $$
  select private.flight_bid_action(fid,operation,requested_role,bid_id)
$$;
revoke all on function public.flight_bid_action(bigint,text,text,bigint) from public,anon;
grant execute on function public.flight_bid_action(bigint,text,text,bigint) to authenticated;
notify pgrst,'reload schema';
commit;
