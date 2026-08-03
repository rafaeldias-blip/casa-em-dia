alter function public.couto_dias_bootstrap_family()
rename to couto_dias_bootstrap_family_unchecked;

revoke all on function public.couto_dias_bootstrap_family_unchecked()
from public, anon, authenticated;

create or replace function public.couto_dias_requires_password_setup()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is null
    or not exists (
      select 1
      from auth.users
      where id = auth.uid()
        and nullif(encrypted_password, '') is not null
    );
$$;

create function public.couto_dias_bootstrap_family()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.couto_dias_requires_password_setup() then
    raise exception 'password setup required';
  end if;

  return public.couto_dias_bootstrap_family_unchecked();
end;
$$;

revoke all on function public.couto_dias_requires_password_setup() from public, anon;
revoke all on function public.couto_dias_bootstrap_family() from public, anon;
grant execute on function public.couto_dias_requires_password_setup() to authenticated;
grant execute on function public.couto_dias_bootstrap_family() to authenticated;
