-- LEGACY VERSION: retained for existing installations.
-- For new installations use schema-v2.sql; for existing data use migrations/2026-12-17-expand-workspace.sql.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create table if not exists public.workspaces (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 100),
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table if not exists public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null check (email = lower(trim(email)) and position('@' in email) > 1),
  role text not null check (role in ('owner', 'member')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);

create table if not exists public.charges (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  customer text not null check (char_length(trim(customer)) between 1 and 70),
  description text not null default '' check (char_length(description) <= 90),
  amount numeric(12, 2) not null check (amount > 0),
  due_date date not null,
  paid_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists charges_workspace_due_date_idx
  on public.charges (workspace_id, due_date);
create index if not exists workspace_invites_email_idx
  on public.workspace_invites (lower(email));

create or replace function private.is_workspace_member(target_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members m
    where m.workspace_id = target_workspace
      and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_workspace_owner(target_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members m
    where m.workspace_id = target_workspace
      and m.user_id = (select auth.uid())
      and m.role = 'owner'
  );
$$;

revoke all on function private.is_workspace_member(uuid) from public, anon;
revoke all on function private.is_workspace_owner(uuid) from public, anon;
grant execute on function private.is_workspace_member(uuid) to authenticated;
grant execute on function private.is_workspace_owner(uuid) to authenticated;

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.charges enable row level security;

revoke all on public.workspaces, public.workspace_members, public.workspace_invites, public.charges from public, anon, authenticated;
grant select on public.workspaces, public.workspace_members to authenticated;
grant select, insert, delete on public.workspace_invites to authenticated;
grant select, insert, update, delete on public.charges to authenticated;

drop policy if exists "Members can read their workspace" on public.workspaces;
create policy "Members can read their workspace"
  on public.workspaces for select to authenticated
  using ((select private.is_workspace_member(id)));

drop policy if exists "Members can read workspace membership" on public.workspace_members;
create policy "Members can read workspace membership"
  on public.workspace_members for select to authenticated
  using ((select private.is_workspace_member(workspace_id)));

drop policy if exists "Owners can read invitations" on public.workspace_invites;
create policy "Owners can read invitations"
  on public.workspace_invites for select to authenticated
  using ((select private.is_workspace_owner(workspace_id)));

drop policy if exists "Owners can create member invitations" on public.workspace_invites;
create policy "Owners can create member invitations"
  on public.workspace_invites for insert to authenticated
  with check (
    role = 'member'
    and created_by = (select auth.uid())
    and (select private.is_workspace_owner(workspace_id))
  );

drop policy if exists "Owners can revoke invitations" on public.workspace_invites;
create policy "Owners can revoke invitations"
  on public.workspace_invites for delete to authenticated
  using ((select private.is_workspace_owner(workspace_id)));

drop policy if exists "Members can read workspace charges" on public.charges;
create policy "Members can read workspace charges"
  on public.charges for select to authenticated
  using ((select private.is_workspace_member(workspace_id)));

drop policy if exists "Members can create workspace charges" on public.charges;
create policy "Members can create workspace charges"
  on public.charges for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (select private.is_workspace_member(workspace_id))
  );

drop policy if exists "Members can update workspace charges" on public.charges;
create policy "Members can update workspace charges"
  on public.charges for update to authenticated
  using ((select private.is_workspace_member(workspace_id)))
  with check ((select private.is_workspace_member(workspace_id)));

drop policy if exists "Members can delete workspace charges" on public.charges;
create policy "Members can delete workspace charges"
  on public.charges for delete to authenticated
  using ((select private.is_workspace_member(workspace_id)));

create or replace function public.accept_workspace_invite()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  current_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  invitation public.workspace_invites%rowtype;
begin
  if current_user_id is null or current_email = '' then
    return false;
  end if;

  if exists (
    select 1
    from public.workspace_members m
    where m.user_id = current_user_id
  ) then
    return true;
  end if;

  select i.*
    into invitation
    from public.workspace_invites i
    where i.email = current_email
    order by i.created_at
    limit 1
    for update;

  if not found then
    return false;
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
    values (invitation.workspace_id, current_user_id, invitation.role)
    on conflict (workspace_id, user_id) do nothing;

  delete from public.workspace_invites
    where id = invitation.id;

  return true;
end;
$$;

revoke all on function public.accept_workspace_invite() from public, anon;
grant execute on function public.accept_workspace_invite() to authenticated;

insert into public.workspaces (id, name)
values ('a1111111-1111-4111-8111-111111111111', 'Meu negócio')
on conflict (id) do nothing;

-- Troque o e-mail abaixo pelo e-mail do proprietário antes de executar esta parte.
insert into public.workspace_invites (workspace_id, email, role)
values ('a1111111-1111-4111-8111-111111111111', lower('owner@example.com'), 'owner')
on conflict (workspace_id, email) do update set role = 'owner';
