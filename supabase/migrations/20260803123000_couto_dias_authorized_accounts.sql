create table if not exists private.couto_dias_allowed_accounts (
  email text primary key check (email = lower(trim(email))),
  role text not null check (role in ('owner', 'admin')),
  created_at timestamptz not null default now()
);

alter table private.couto_dias_allowed_accounts enable row level security;

insert into private.couto_dias_allowed_accounts (email, role)
values
  ('rafael.diased@gmail.com', 'owner'),
  ('clarafcr@gmail.com', 'admin')
on conflict (email) do update set role = excluded.role;

create or replace function public.couto_dias_bootstrap_family()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  current_user_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  allowed_role text;
  existing_family_id uuid;
  shared_family_id uuid;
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

  select role into allowed_role
  from private.couto_dias_allowed_accounts
  where email = current_user_email;

  if allowed_role is null then
    raise exception 'account not authorized for this household';
  end if;

  select id into shared_family_id
  from public.couto_dias_families
  order by created_at
  limit 1;

  if shared_family_id is null then
    insert into public.couto_dias_families (name, owner_id)
    values ('Família Couto Dias', current_user_id)
    returning id into created_family_id;

    return created_family_id;
  end if;

  insert into public.couto_dias_family_members (family_id, user_id, role)
  values (
    shared_family_id,
    current_user_id,
    case when allowed_role = 'owner' then 'admin' else allowed_role end
  )
  on conflict (family_id, user_id) do nothing;

  return shared_family_id;
end;
$$;

revoke all on table private.couto_dias_allowed_accounts from public, anon, authenticated;
revoke all on function public.couto_dias_bootstrap_family() from public, anon;
grant execute on function public.couto_dias_bootstrap_family() to authenticated;
