-- Fresh-install schema for ContaCerta. Do not run against production without a reviewed backup.
create extension if not exists pgcrypto;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create table if not exists public.workspaces (
  id uuid primary key,
  name text not null check (char_length(trim(name)) between 1 and 100),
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

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  email text check (email is null or (email = lower(trim(email)) and char_length(email) <= 254)),
  phone text check (phone is null or char_length(phone) <= 30),
  archived_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (workspace_id, id)
);

create table if not exists public.charges (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_id uuid not null,
  description text not null check (char_length(trim(description)) between 1 and 90),
  amount numeric(12, 2) not null check (amount > 0),
  due_date date not null,
  paid_at timestamptz,
  archived_at timestamptz,
  legacy_source_id text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, client_id)
    references public.clients(workspace_id, id)
    on delete restrict
);

create table if not exists public.payment_history (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  charge_id uuid not null,
  event_type text not null check (event_type in ('payment_received', 'payment_reversed')),
  amount numeric(12, 2) not null check (amount > 0),
  occurred_at timestamptz not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (workspace_id, charge_id)
    references public.charges(workspace_id, id)
    on delete restrict
);

create unique index if not exists charges_workspace_legacy_source_idx
  on public.charges (workspace_id, legacy_source_id)
  where legacy_source_id is not null;
create index if not exists charges_workspace_due_date_idx
  on public.charges (workspace_id, due_date)
  where archived_at is null;
create index if not exists clients_workspace_name_idx
  on public.clients (workspace_id, lower(name))
  where archived_at is null;
create index if not exists payment_history_workspace_occurred_idx
  on public.payment_history (workspace_id, occurred_at desc);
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

create or replace function private.guard_workspace_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
    or new.workspace_id is distinct from old.workspace_id
    or new.created_by is distinct from old.created_by then
    raise exception 'Record identity and workspace cannot be changed';
  end if;
  if tg_table_name = 'charges' then
    if old.paid_at is not null
      and (new.amount is distinct from old.amount or new.client_id is distinct from old.client_id) then
      raise exception 'Reopen a paid charge before changing its amount or client';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_workspace_identity() from public, anon;
grant execute on function private.guard_workspace_identity() to authenticated;

drop trigger if exists clients_guard_identity on public.clients;
create trigger clients_guard_identity
  before update on public.clients
  for each row execute function private.guard_workspace_identity();
drop trigger if exists charges_guard_identity on public.charges;
create trigger charges_guard_identity
  before update on public.charges
  for each row execute function private.guard_workspace_identity();

create or replace function private.log_charge_payment_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.paid_at is not distinct from new.paid_at then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.paid_at is not null then
    insert into public.payment_history (workspace_id, charge_id, event_type, amount, occurred_at, created_by)
    values (old.workspace_id, old.id, 'payment_reversed', old.amount, now(), coalesce((select auth.uid()), old.created_by));
  end if;

  if new.paid_at is not null then
    insert into public.payment_history (workspace_id, charge_id, event_type, amount, occurred_at, created_by)
    values (new.workspace_id, new.id, 'payment_received', new.amount, new.paid_at, coalesce((select auth.uid()), new.created_by));
  end if;
  return new;
end;
$$;

revoke all on function private.log_charge_payment_change() from public, anon;
grant execute on function private.log_charge_payment_change() to authenticated;

drop trigger if exists charges_log_payment_change on public.charges;
create trigger charges_log_payment_change
  after insert or update of paid_at on public.charges
  for each row execute function private.log_charge_payment_change();

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.clients enable row level security;
alter table public.charges enable row level security;
alter table public.payment_history enable row level security;

revoke all on public.workspaces, public.workspace_members, public.workspace_invites,
  public.clients, public.charges, public.payment_history from public, anon, authenticated;
grant select on public.workspaces, public.workspace_members to authenticated;
grant select, insert, delete on public.workspace_invites to authenticated;
grant select, insert, update on public.clients to authenticated;
grant select, insert, update on public.charges to authenticated;
grant select on public.payment_history to authenticated;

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

drop policy if exists "Members can read workspace clients" on public.clients;
create policy "Members can read workspace clients"
  on public.clients for select to authenticated
  using ((select private.is_workspace_member(workspace_id)));

drop policy if exists "Members can create workspace clients" on public.clients;
create policy "Members can create workspace clients"
  on public.clients for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (select private.is_workspace_member(workspace_id))
  );

drop policy if exists "Members can update workspace clients" on public.clients;
create policy "Members can update workspace clients"
  on public.clients for update to authenticated
  using ((select private.is_workspace_member(workspace_id)))
  with check ((select private.is_workspace_member(workspace_id)));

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

drop policy if exists "Members can read workspace payment history" on public.payment_history;
create policy "Members can read workspace payment history"
  on public.payment_history for select to authenticated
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
  verified_email boolean;
  invitation public.workspace_invites%rowtype;
begin
  if current_user_id is null or current_email = '' then
    return false;
  end if;

  select exists (
    select 1 from auth.users u
    where u.id = current_user_id
      and lower(u.email) = current_email
      and u.email_confirmed_at is not null
  ) into verified_email;
  if not verified_email then
    return false;
  end if;

  if exists (
    select 1 from public.workspace_members m
    where m.user_id = current_user_id
  ) then
    return true;
  end if;

  select i.* into invitation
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
  delete from public.workspace_invites where id = invitation.id;
  return true;
end;
$$;

revoke all on function public.accept_workspace_invite() from public, anon;
grant execute on function public.accept_workspace_invite() to authenticated;

create or replace function public.import_legacy_charges(target_workspace uuid, payload jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  source_id text;
  customer_name text;
  charge_description text;
  charge_amount numeric(12, 2);
  charge_due_date date;
  charge_paid_at timestamptz;
  client_uuid uuid;
  inserted_charge uuid;
  imported_count integer := 0;
  current_user_id uuid := (select auth.uid());
begin
  if current_user_id is null or not (select private.is_workspace_member(target_workspace)) then
    raise exception 'Workspace access denied' using errcode = '42501';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'array' or jsonb_array_length(payload) > 1000 then
    raise exception 'Import must contain at most 1000 legacy charges';
  end if;

  for item in select value from jsonb_array_elements(payload)
  loop
    if jsonb_typeof(item) <> 'object' then
      raise exception 'Invalid legacy charge';
    end if;
    source_id := nullif(btrim(item ->> 'id'), '');
    customer_name := nullif(btrim(item ->> 'customer'), '');
    charge_description := coalesce(nullif(btrim(item ->> 'description'), ''), 'Cobrança');
    if source_id is null or length(source_id) > 120
      or customer_name is null or length(customer_name) > 100
      or length(charge_description) > 90 then
      raise exception 'Invalid legacy charge fields';
    end if;

    charge_amount := (item ->> 'amount')::numeric;
    charge_due_date := (item ->> 'dueDate')::date;
    if charge_amount <= 0 or charge_due_date is null then
      raise exception 'Invalid legacy charge amount or due date';
    end if;
    if item ->> 'status' = 'paid' then
      charge_paid_at := coalesce(nullif(item ->> 'paidAt', '')::timestamptz, now());
    else
      charge_paid_at := null;
    end if;

    if exists (
      select 1 from public.charges c
      where c.workspace_id = target_workspace and c.legacy_source_id = source_id
    ) then
      continue;
    end if;

    insert into public.clients (workspace_id, name, created_by)
      values (target_workspace, customer_name, current_user_id)
      returning id into client_uuid;
    insert into public.charges (
      workspace_id, client_id, description, amount, due_date, paid_at,
      legacy_source_id, created_by
    ) values (
      target_workspace, client_uuid, charge_description, charge_amount, charge_due_date,
      charge_paid_at, source_id, current_user_id
    )
    on conflict (workspace_id, legacy_source_id) where legacy_source_id is not null
    do nothing
    returning id into inserted_charge;
    if inserted_charge is not null then
      imported_count := imported_count + 1;
    else
      delete from public.clients where id = client_uuid;
    end if;
    inserted_charge := null;
  end loop;
  return imported_count;
end;
$$;

revoke all on function public.import_legacy_charges(uuid, jsonb) from public, anon;
grant execute on function public.import_legacy_charges(uuid, jsonb) to authenticated;

insert into public.workspaces (id, name)
values ('a1111111-1111-4111-8111-111111111111', 'Meu negócio')
on conflict (id) do nothing;

-- Troque pelo e-mail verificado do proprietário antes de executar esta parte.
insert into public.workspace_invites (workspace_id, email, role)
values ('a1111111-1111-4111-8111-111111111111', lower('owner@example.com'), 'owner')
on conflict (workspace_id, email) do update set role = 'owner';
