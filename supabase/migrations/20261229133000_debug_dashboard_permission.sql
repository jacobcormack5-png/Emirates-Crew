begin;
alter table public.portal_roles drop constraint if exists portal_roles_permissions_valid;
alter table public.portal_roles add constraint portal_roles_permissions_valid check (
  permissions <@ array[
    'View allocations', 'Submit absence', 'View records', 'View documentation',
    'View vacancies', 'Create vacancies', 'Manage documents', 'Claim flights',
    'Schedule flights', 'Review absences', 'Manage discipline', 'View debug dashboard'
  ]::text[]
);
commit;
