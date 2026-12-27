begin;
create table public.attendance_logs(flight_id bigint primary key,code text not null,departure_at timestamptz not null,recorded_at timestamptz default now(),recorded_by uuid not null,roster jsonb not null);
alter table public.attendance_logs enable row level security;
revoke all on public.attendance_logs from public,anon,authenticated;
grant select on public.attendance_logs to authenticated;
create policy attendance_read on public.attendance_logs for select to authenticated using(public.crew_access()='allowed' and private.has_portal_permission('Schedule flights'));
revoke insert,update on public.flight_allocations from authenticated;
grant insert(flight_id,user_id,duty_group,duty_role,slot_number) on public.flight_allocations to authenticated;
create function private.open_allocation() returns trigger language plpgsql security definer set search_path='' as $$
begin
if tg_op='INSERT' then
 perform 1 from public.flights where id=new.flight_id and status in ('scheduled','boarding') for share;
 if not found then raise exception 'Flight is closed'; end if;
 return new;
end if;
if exists(select 1 from public.flights where id=old.flight_id and status='completed') then raise exception 'Attendance already saved'; end if;
return old;
end $$;
create trigger open_allocation before insert or delete on public.flight_allocations for each row execute function private.open_allocation();
create function public.flight_attendance(fid bigint, marks jsonb default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare f public.flights; rows_json jsonb;
begin
if public.crew_access()<>'allowed' or not private.has_portal_permission('Schedule flights') then raise exception 'Scheduling access required'; end if;
select * into f from public.flights where id=fid and status in ('scheduled','boarding') for update;
if not found then raise exception 'Flight already closed'; end if;
perform 1 from public.flight_allocations where flight_id=fid for update;
select coalesce(jsonb_agg(jsonb_build_object('id',a.id::text,'user_id',a.user_id,'name',p.rp_name,'username',p.discord_username,'role',a.duty_role,'present',marks->(a.id::text)) order by a.duty_group,a.duty_role,a.slot_number),'[]') into rows_json from public.flight_allocations a join public.crew_profiles p on p.id=a.user_id where a.flight_id=fid;
if marks is null then return rows_json; end if;
if jsonb_typeof(marks)<>'object' or (select count(*) from jsonb_object_keys(marks))<>jsonb_array_length(rows_json) or exists(select 1 from jsonb_array_elements(rows_json) r where jsonb_typeof(r->'present') is distinct from 'boolean') then raise exception 'Roster changed. Reopen attendance and mark each person.'; end if;
insert into public.attendance_logs(flight_id,code,departure_at,recorded_by,roster) values(fid,f.code,f.departure_at,auth.uid(),rows_json);
update public.flight_allocations set attended=(marks->>id::text)::boolean,paid_at=case when (marks->>id::text)::boolean then now() end where flight_id=fid;
update public.crew_profiles set total_pay=total_pay+20 where id in(select user_id from public.flight_allocations where flight_id=fid and attended);
update public.flights set status='completed',ended_at=now() where id=fid;
return rows_json;
end $$;
revoke all on function public.flight_attendance(bigint,jsonb) from public,anon;
grant execute on function public.flight_attendance(bigint,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
