-- ============================================================================
-- PATOS — esquema completo para Supabase
-- Pega TODO este archivo en:  Supabase → SQL Editor → New query → Run
-- Es idempotente: puedes ejecutarlo más de una vez sin romper nada.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ----------------------------------------------------------------------------
-- 1. Perfiles
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 24),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- ----------------------------------------------------------------------------
-- 2. Administradores (tabla privada: sin políticas = invisible vía API)
-- ----------------------------------------------------------------------------
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.admins enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid());
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

create or replace function public.am_i_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin();
$$;

revoke all on function public.am_i_admin() from public;
grant execute on function public.am_i_admin() to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Visitas (IP + datos técnicos de cada acceso)
-- ----------------------------------------------------------------------------
create table if not exists public.visits (
  id bigserial primary key,
  ip text,
  country text,
  country_code text,
  region text,
  city text,
  isp text,
  lat double precision,
  lon double precision,
  ip_source text,
  user_agent text,
  platform text,
  language text,
  timezone text,
  screen text,
  referrer text,
  page text,
  user_id uuid references auth.users(id) on delete set null,
  nickname text,
  is_guest boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.visits enable row level security;

-- Cualquiera (invitado o con cuenta) puede insertar una visita.
drop policy if exists "visits_insert_public" on public.visits;
create policy "visits_insert_public" on public.visits
  for insert to anon, authenticated with check (true);

-- Solo el administrador puede leerlas.
drop policy if exists "visits_select_admin" on public.visits;
create policy "visits_select_admin" on public.visits
  for select to authenticated using (public.is_admin());

create index if not exists visits_created_at_idx on public.visits (created_at desc);
create index if not exists visits_ip_idx on public.visits (ip);

-- ----------------------------------------------------------------------------
-- 4. Puntajes del minijuego
-- ----------------------------------------------------------------------------
create table if not exists public.scores (
  id bigserial primary key,
  nickname text not null check (char_length(nickname) between 1 and 24),
  score integer not null check (score >= 0 and score <= 1000000),
  hits integer not null default 0 check (hits >= 0),
  shots integer not null default 0 check (shots >= 0),
  accuracy integer not null default 0 check (accuracy between 0 and 100),
  level integer not null default 1 check (level between 1 and 99),
  user_id uuid references auth.users(id) on delete set null,
  is_guest boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.scores enable row level security;

drop policy if exists "scores_insert_public" on public.scores;
create policy "scores_insert_public" on public.scores
  for insert to anon, authenticated with check (true);

drop policy if exists "scores_select_public" on public.scores;
create policy "scores_select_public" on public.scores
  for select to anon, authenticated using (true);

create index if not exists scores_score_idx on public.scores (score desc);

-- ----------------------------------------------------------------------------
-- 5. Perfil automático al registrarse
-- ----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, nickname)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'nickname', ''), split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 6. Cuenta de administrador
--    IMPORTANTE: este archivo es público. La contraseña real NO va en el repo.
--    Antes de ejecutar, reemplaza 'CAMBIA-ESTA-CONTRASEÑA' por la contraseña
--    que te entregaron por privado (o crea el usuario en Authentication → Users
--    y salta este bloque; luego ejecuta el insert de public.admins de abajo).
--    Ojo: assets/js/config.js -> DEMO_ADMIN es solo para modo local y NO es
--    la contraseña real de Supabase.
-- ----------------------------------------------------------------------------
do $$
declare
  admin_email text := 'admin@patos.app';
  admin_pass  text := 'CAMBIA-ESTA-CONTRASEÑA';
  uid uuid;
begin
  -- Si no se reemplazó el marcador, no se crea un admin con contraseña conocida.
  if admin_pass = 'CAMBIA-ESTA-CONTRASEÑA' then
    raise notice 'Admin no creado: reemplaza CAMBIA-ESTA-CONTRASEÑA por la contraseña real y vuelve a ejecutar.';
    return;
  end if;

  select id into uid from auth.users where email = admin_email limit 1;

  if uid is null then
    uid := gen_random_uuid();

    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, created_at, updated_at,
      raw_app_meta_data, raw_user_meta_data,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) values (
      '00000000-0000-0000-0000-000000000000',
      uid,
      'authenticated',
      'authenticated',
      admin_email,
      extensions.crypt(admin_pass, extensions.gen_salt('bf')),
      now(),
      now(),
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"nickname":"admin"}'::jsonb,
      '', '', '', ''
    );

    insert into auth.identities (
      id, provider_id, user_id, identity_data, provider,
      last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(),
      uid,
      uid,
      jsonb_build_object('sub', uid::text, 'email', admin_email),
      'email',
      now(),
      now(),
      now()
    );

    insert into public.profiles (id, nickname)
    values (uid, 'admin')
    on conflict (id) do nothing;
  end if;

  insert into public.admins (user_id)
  values (uid)
  on conflict do nothing;
end $$;

-- ----------------------------------------------------------------------------
-- 7. Comprobación rápida (opcional)
-- ----------------------------------------------------------------------------
-- select public.is_admin();           -- false sin sesión
-- select id, email from auth.users;   -- debe existir admin@patos.app
-- select * from public.admins;        -- debe existir 1 fila
