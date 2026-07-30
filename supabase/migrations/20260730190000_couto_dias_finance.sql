create schema if not exists private;

create table if not exists public.couto_dias_families (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  owner_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.couto_dias_family_members (
  family_id uuid not null references public.couto_dias_families(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (family_id, user_id)
);

create table if not exists public.couto_dias_finance_entries (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.couto_dias_families(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete restrict default auth.uid(),
  kind text not null check (kind in ('income', 'fixed', 'daily', 'installment', 'investment', 'reserve')),
  name text not null check (char_length(name) between 1 and 120),
  category text not null check (char_length(category) between 1 and 60),
  amount numeric(14,2) not null check (amount > 0 and amount <= 999999999999.99),
  month date not null check (month = date_trunc('month', month)::date),
  due_day smallint check (due_day between 1 and 31),
  paid boolean not null default false,
  recurring boolean not null default false,
  installment_current smallint,
  installment_total smallint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint valid_installments check (
    (installment_current is null and installment_total is null)
    or (
      installment_current between 1 and installment_total
      and installment_total between 1 and 360
    )
  )
);

create index if not exists couto_dias_members_user_idx
  on public.couto_dias_family_members (user_id, family_id);
create index if not exists couto_dias_entries_family_month_idx
  on public.couto_dias_finance_entries (family_id, month);
create index if not exists couto_dias_entries_pending_idx
  on public.couto_dias_finance_entries (family_id, paid, month);

create or replace function private.couto_dias_is_member(target_family_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.couto_dias_family_members
    where family_id = target_family_id
      and user_id = (select auth.uid())
  );
$$;

create or replace function private.couto_dias_is_admin(target_family_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.couto_dias_family_members
    where family_id = target_family_id
      and user_id = (select auth.uid())
      and role in ('owner', 'admin')
  );
$$;

create or replace function private.couto_dias_is_owner(target_family_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.couto_dias_families
    where id = target_family_id
      and owner_id = (select auth.uid())
  );
$$;

create or replace function private.couto_dias_add_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.couto_dias_family_members (family_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (family_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists couto_dias_family_owner_membership on public.couto_dias_families;
create trigger couto_dias_family_owner_membership
after insert on public.couto_dias_families
for each row execute function private.couto_dias_add_owner_membership();

create or replace function public.couto_dias_bootstrap_family()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  existing_family_id uuid;
  created_family_id uuid;
begin
  if current_user_id is null then
    raise exception 'authentication required';
  end if;

  select family_id into existing_family_id
  from public.couto_dias_family_members
  where user_id = current_user_id
  order by created_at
  limit 1;

  if existing_family_id is not null then
    return existing_family_id;
  end if;

  insert into public.couto_dias_families (name, owner_id)
  values ('Família Couto Dias', current_user_id)
  returning id into created_family_id;

  return created_family_id;
end;
$$;

create or replace function private.couto_dias_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists couto_dias_families_updated_at on public.couto_dias_families;
create trigger couto_dias_families_updated_at
before update on public.couto_dias_families
for each row execute function private.couto_dias_set_updated_at();

drop trigger if exists couto_dias_entries_updated_at on public.couto_dias_finance_entries;
create trigger couto_dias_entries_updated_at
before update on public.couto_dias_finance_entries
for each row execute function private.couto_dias_set_updated_at();

alter table public.couto_dias_families enable row level security;
alter table public.couto_dias_family_members enable row level security;
alter table public.couto_dias_finance_entries enable row level security;

drop policy if exists "couto_dias_families_select" on public.couto_dias_families;
create policy "couto_dias_families_select"
on public.couto_dias_families for select
to authenticated
using (private.couto_dias_is_member(id));

drop policy if exists "couto_dias_families_insert" on public.couto_dias_families;
create policy "couto_dias_families_insert"
on public.couto_dias_families for insert
to authenticated
with check ((select auth.uid()) = owner_id);

drop policy if exists "couto_dias_families_update" on public.couto_dias_families;
create policy "couto_dias_families_update"
on public.couto_dias_families for update
to authenticated
using (private.couto_dias_is_owner(id))
with check (private.couto_dias_is_owner(id));

drop policy if exists "couto_dias_members_select" on public.couto_dias_family_members;
create policy "couto_dias_members_select"
on public.couto_dias_family_members for select
to authenticated
using (private.couto_dias_is_member(family_id));

drop policy if exists "couto_dias_members_insert" on public.couto_dias_family_members;
create policy "couto_dias_members_insert"
on public.couto_dias_family_members for insert
to authenticated
with check (private.couto_dias_is_admin(family_id));

drop policy if exists "couto_dias_members_update" on public.couto_dias_family_members;
create policy "couto_dias_members_update"
on public.couto_dias_family_members for update
to authenticated
using (private.couto_dias_is_owner(family_id))
with check (private.couto_dias_is_owner(family_id));

drop policy if exists "couto_dias_members_delete" on public.couto_dias_family_members;
create policy "couto_dias_members_delete"
on public.couto_dias_family_members for delete
to authenticated
using (
  private.couto_dias_is_owner(family_id)
  and role <> 'owner'
);

drop policy if exists "couto_dias_entries_select" on public.couto_dias_finance_entries;
create policy "couto_dias_entries_select"
on public.couto_dias_finance_entries for select
to authenticated
using (private.couto_dias_is_member(family_id));

drop policy if exists "couto_dias_entries_insert" on public.couto_dias_finance_entries;
create policy "couto_dias_entries_insert"
on public.couto_dias_finance_entries for insert
to authenticated
with check (
  private.couto_dias_is_member(family_id)
  and created_by = (select auth.uid())
);

drop policy if exists "couto_dias_entries_update" on public.couto_dias_finance_entries;
create policy "couto_dias_entries_update"
on public.couto_dias_finance_entries for update
to authenticated
using (
  private.couto_dias_is_admin(family_id)
  or created_by = (select auth.uid())
)
with check (
  private.couto_dias_is_member(family_id)
  and (
    private.couto_dias_is_admin(family_id)
    or created_by = (select auth.uid())
  )
);

drop policy if exists "couto_dias_entries_delete" on public.couto_dias_finance_entries;
create policy "couto_dias_entries_delete"
on public.couto_dias_finance_entries for delete
to authenticated
using (
  private.couto_dias_is_admin(family_id)
  or created_by = (select auth.uid())
);

revoke all on table public.couto_dias_families from anon;
revoke all on table public.couto_dias_family_members from anon;
revoke all on table public.couto_dias_finance_entries from anon;
revoke all on function public.couto_dias_bootstrap_family() from public, anon;
revoke all on schema private from public, anon;

grant usage on schema private to authenticated;
grant select, insert, update on table public.couto_dias_families to authenticated;
grant select, insert, update, delete on table public.couto_dias_family_members to authenticated;
grant select, insert, update, delete on table public.couto_dias_finance_entries to authenticated;
grant execute on function public.couto_dias_bootstrap_family() to authenticated;
grant execute on function private.couto_dias_is_member(uuid) to authenticated;
grant execute on function private.couto_dias_is_admin(uuid) to authenticated;
grant execute on function private.couto_dias_is_owner(uuid) to authenticated;
