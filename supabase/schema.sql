-- OPTIMUS '27 backend for Supabase.
-- Paste this whole file into the Supabase dashboard: SQL Editor > New query > Run. It is safe to run again.
--
-- Security model: the website (anon key) can only READ rows the signed-in person owns. Every write goes
-- through the functions below, which re-check everything on the server (name, team size, event limits,
-- "one place per person per event", who may scan). Nothing here depends on a password in the site.

create extension if not exists pgcrypto with schema extensions;

/* ------------------------------ staff ------------------------------ */
-- Who may scan QR codes or open the admin panel. Matched on the verified Google e-mail.
--   admin       everything
--   coordinator may scan the events listed in event_ids (and mark gate entry)
--   gate        may mark gate entry
create table if not exists public.staff (
  email     text primary key check (email = lower(email)),
  role      text not null check (role in ('admin', 'coordinator', 'gate')),
  event_ids text[] not null default '{}'
);
-- The first admins, only on a fresh database. After that admins are added and removed from the admin panel,
-- so running this file again does not bring back an admin who was removed.
insert into public.staff (email, role)
select e, 'admin' from unnest(array['srsanthosh7117@gmail.com', 'work.sanjai26@gmail.com']) e
where not exists (select 1 from public.staff where role = 'admin')
on conflict (email) do nothing;

/* ------------------------------ events ----------------------------- */
-- Keep in step with src/schedule.ts. day: 0 = Feb 5, 1 = Feb 6.
create table if not exists public.events (
  id    text primary key,
  title text not null,
  kind  text not null check (kind in ('hackathon', 'presentation', 'workshop', 'nontech')),
  day   int  not null check (day in (0, 1)),
  code  text unique          -- short code for the event, carried inside each participant's QR
);
alter table public.events add column if not exists code text unique;
insert into public.events (id, title, kind, day, code) values
  ('hackathon',        'Bumblebee Hackathon',   'hackathon',    0, 'HK'),
  ('paper',            'Paper Presentation',    'presentation', 1, 'PA'),
  ('project',          'Project Presentation',  'presentation', 1, 'PJ'),
  ('poster',           'Poster Presentation',   'presentation', 0, 'PO'),
  ('presentation-4',   'Pitch Presentation',    'presentation', 0, 'PI'),
  ('workshop-core',    'AugmentX Workshop',     'workshop',     0, 'W1'),
  ('workshop-track-2', 'CyberMotion Workshop',  'workshop',     1, 'W2'),
  ('photography',      'Photography',           'nontech',      0, 'PH'),
  ('quiz-fun',         'IPL Auction',           'nontech',      0, 'IP'),
  ('gaming',           'Gaming Arena',          'nontech',      1, 'GM')
on conflict (id) do update set title = excluded.title, kind = excluded.kind, day = excluded.day, code = excluded.code;
-- Workshop Track 3 was dropped (one workshop per day). Remove it with its bookings, scans and coordinator rights.
do $$ begin
  if exists (select 1 from public.events where id = 'workshop-track-3') then
    delete from public.attendance where event_id = 'workshop-track-3';
    delete from public.bookings where event_id = 'workshop-track-3';
    update public.staff set event_ids = array_remove(event_ids, 'workshop-track-3') where 'workshop-track-3' = any (event_ids);
    if to_regclass('public.feedback') is not null then
      update public.feedback set best_event = null where best_event = 'workshop-track-3';
    end if;
    delete from public.events where id = 'workshop-track-3';
  end if;
end $$;

/* ---------------------------- participants ------------------------- */
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  optimus_id text not null unique,
  name       text not null,
  email      text not null,
  phone      text not null,
  college    text not null,
  created_at timestamptz not null default now()
);
-- New Optimus IDs are random 4-digit numbers (see issue_optimus_id). IDs issued earlier in the 5-digit form keep working.

create table if not exists public.registrations (
  id         uuid primary key default gen_random_uuid(),
  pass       text not null check (pass in ('hackathon', 'oneday', 'twoday', 'exclusive')),
  day        int,
  team_name  text,
  leader_id  uuid not null references public.profiles (user_id),
  amount     int not null,
  created_at timestamptz not null default now()
);

-- One row per person per registration. unique (user_id, grp) is the "one team per person per event" rule:
-- a person is in at most one hackathon team and holds at most one fest pass.
create table if not exists public.registration_members (
  registration_id uuid not null references public.registrations (id) on delete cascade,
  user_id         uuid not null references public.profiles (user_id),
  grp             text not null check (grp in ('hackathon', 'fest')),
  primary key (registration_id, user_id),
  unique (user_id, grp)
);

-- The events a person is booked into (a team's members each get the hackathon).
create table if not exists public.bookings (
  registration_id uuid not null references public.registrations (id) on delete cascade,
  user_id         uuid not null references public.profiles (user_id),
  event_id        text not null references public.events (id),
  primary key (user_id, event_id)
);

/* ----------------------------- attendance -------------------------- */
create table if not exists public.attendance (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (user_id),
  kind       text not null check (kind in ('entry', 'event')),
  event_id   text references public.events (id),
  day        int  not null check (day in (0, 1)),
  scanned_by text not null,
  manual     boolean not null default false,
  scanned_at timestamptz not null default now(),
  voided_at  timestamptz,
  voided_by  text,
  check ((kind = 'entry' and event_id is null) or (kind = 'event' and event_id is not null))
);
-- Two workshops only: drop the old third track, unless someone already booked or attended it.
delete from public.events e where e.id = 'workshop-track-3'
  and not exists (select 1 from public.bookings b where b.event_id = e.id)
  and not exists (select 1 from public.attendance a where a.event_id = e.id);
-- A scan counts once; an undone (voided) scan no longer blocks a new one.
create unique index if not exists attendance_once
  on public.attendance (user_id, kind, coalesce(event_id, ''), day) where voided_at is null;

/* ------------------------- content and settings -------------------- */
create table if not exists public.announcements (
  id         uuid primary key default gen_random_uuid(),
  message    text not null,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.event_overrides (
  id   text primary key,
  data jsonb not null
);
-- Never readable from the website (RLS on, no policy).
create table if not exists public.settings (key text primary key, value text not null);
insert into public.settings values ('require_gate', 'false') on conflict (key) do nothing;
-- When participants can claim certificates: after the fest, Feb 7, 2027, 12:00 AM India time.
insert into public.settings values ('certificates_open_at', '2027-02-07 00:00:00+05:30') on conflict (key) do nothing;
-- The super admin: always an admin with every permission, and nobody can remove or downgrade them.
-- To hand it to someone else, change this value in the Supabase table editor (settings, key 'super_admin').
insert into public.settings values ('super_admin', 'work.sanjai26@gmail.com') on conflict (key) do nothing;
insert into public.staff (email, role) select lower(value), 'admin' from public.settings where key = 'super_admin'
on conflict (email) do update set role = 'admin', event_ids = '{}';
create table if not exists public.app_secrets (name text primary key, value text not null);
insert into public.app_secrets values ('qr_key', encode(extensions.gen_random_bytes(32), 'hex')) on conflict (name) do nothing;

/* ----------------------- attendance-portal access ------------------- */
-- Participants an admin has allowed to use the attendance portal (/#scan), granted by Optimus ID from
-- the admin panel. They may mark gate entry and every event, and can never open the admin panel.
create table if not exists public.scanner_access (
  user_id    uuid primary key references public.profiles (user_id) on delete cascade,
  granted_by text not null,
  granted_at timestamptz not null default now()
);

/* --------------------------- helper functions ---------------------- */
create or replace function public.jwt_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

create or replace function public.is_scanner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.scanner_access where user_id = auth.uid())
$$;

create or replace function public.is_super_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.jwt_email() <> '' and exists (select 1 from public.settings where key = 'super_admin' and lower(value) = public.jwt_email())
$$;

-- An account with attendance-portal access is never an admin, even if it is on the staff list as one.
-- The super admin is always an admin.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_super_admin()
      or (exists (select 1 from public.staff where email = public.jwt_email() and role = 'admin') and not public.is_scanner())
$$;

-- Who may scan, as a staff row: the staff list first, then attendance-portal access (role 'scanner',
-- every event). Null when the signed-in person may not scan.
create or replace function public.current_staff() returns public.staff
language plpgsql stable security definer set search_path = public as $$
declare v public.staff;
begin
  if auth.uid() is null then return null; end if;
  if public.is_super_admin() then
    return row(public.jwt_email(), 'admin', '{}'::text[])::public.staff;
  end if;
  if public.is_scanner() then
    return row(public.jwt_email(), 'scanner', '{}'::text[])::public.staff;
  end if;
  select * into v from public.staff where email = public.jwt_email();
  if found then return v; end if;
  return null;
end $$;

create or replace function public.norm_name(p text) returns text
language sql immutable as $$ select regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g') $$;

/* ------------------------- row level security ---------------------- */
alter table public.staff                enable row level security;
alter table public.events               enable row level security;
alter table public.profiles             enable row level security;
alter table public.registrations        enable row level security;
alter table public.registration_members enable row level security;
alter table public.bookings             enable row level security;
alter table public.attendance           enable row level security;
alter table public.announcements        enable row level security;
alter table public.event_overrides      enable row level security;
alter table public.settings             enable row level security;
alter table public.app_secrets          enable row level security;
alter table public.scanner_access       enable row level security;

drop policy if exists staff_read          on public.staff;
drop policy if exists staff_admin         on public.staff;
drop policy if exists events_read         on public.events;
drop policy if exists profiles_read       on public.profiles;
drop policy if exists registrations_read  on public.registrations;
drop policy if exists members_read        on public.registration_members;
drop policy if exists bookings_read       on public.bookings;
drop policy if exists attendance_read     on public.attendance;
drop policy if exists announcements_read  on public.announcements;
drop policy if exists announcements_admin on public.announcements;
drop policy if exists overrides_read      on public.event_overrides;
drop policy if exists overrides_admin     on public.event_overrides;

create policy staff_read  on public.staff for select to authenticated using (email = public.jwt_email() or public.is_admin());
create policy staff_admin on public.staff for all    to authenticated using (public.is_admin()) with check (public.is_admin());
create policy events_read on public.events for select to anon, authenticated using (true);

create policy profiles_read      on public.profiles             for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy members_read       on public.registration_members for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy registrations_read on public.registrations        for select to authenticated using (
  public.is_admin() or exists (select 1 from public.registration_members m where m.registration_id = registrations.id and m.user_id = auth.uid())
);
create policy bookings_read      on public.bookings             for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy attendance_read    on public.attendance           for select to authenticated using (user_id = auth.uid() or public.is_admin());

create policy announcements_read  on public.announcements   for select to anon, authenticated using (true);
create policy announcements_admin on public.announcements   for all    to authenticated using (public.is_admin()) with check (public.is_admin());
create policy overrides_read      on public.event_overrides for select to anon, authenticated using (true);
-- Admins edit the site's content; the overall coordinators (row 'site:coordinators') only the super admin.
create policy overrides_admin     on public.event_overrides for all    to authenticated
  using (public.is_admin() and (id <> 'site:coordinators' or public.is_super_admin()))
  with check (public.is_admin() and (id <> 'site:coordinators' or public.is_super_admin()));

-- The website can never write these directly; only the functions below (which run as the owner) can.
revoke insert, update, delete, truncate on
  public.events, public.profiles, public.registrations, public.registration_members, public.bookings, public.attendance
  from anon, authenticated;
revoke all on public.settings, public.app_secrets, public.scanner_access from anon, authenticated;
revoke all on public.staff from anon;

-- Newer Supabase projects no longer grant table access to the website's roles automatically, so say it
-- here. These only open the door; the row-level-security policies above decide which rows are visible.
grant usage on schema public to anon, authenticated;
grant select on public.events, public.announcements, public.event_overrides to anon;
grant select on
  public.events, public.profiles, public.registrations, public.registration_members,
  public.bookings, public.attendance, public.staff, public.announcements, public.event_overrides
to authenticated;
grant insert, update, delete on public.announcements, public.event_overrides, public.staff to authenticated;

/* ---------------------------- Optimus IDs --------------------------- */
create or replace function public.issue_optimus_id(p_name text, p_phone text, p_college text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := auth.uid();
  v_p public.profiles;
  v_name text := public.norm_name(p_name);
  v_phone text := btrim(coalesce(p_phone, ''));
  v_college text := public.norm_name(p_college);
  v_new text;
begin
  if v_uid is null then raise exception 'Please sign in with Google first.'; end if;
  select * into v_p from public.profiles where user_id = v_uid;
  if not found then
    if v_name !~ '^[A-Z][A-Z .''-]*$' or length(v_name) > 80 then
      raise exception 'Name must be in CAPITAL LETTERS only (for example: JOSEPH VIJAY).';
    end if;
    -- a mobile number: 10 digits, or 12 with the 91 country code (spaces, dashes and + are ignored)
    if length(v_phone) > 20 or regexp_replace(v_phone, '[^0-9]', '', 'g') !~ '^(91)?[0-9]{10}$' then
      raise exception 'Please enter a valid 10-digit mobile number.';
    end if;
    if length(v_college) < 2 or length(v_college) > 120 then raise exception 'Please enter your college name.'; end if;
    -- A random number from 1001 to 9999 that no current participant holds. A number is free again only
    -- once its participant is deleted. One ID is issued at a time (the lock), so two people signing up
    -- together can never get the same number.
    perform pg_advisory_xact_lock(hashtext('optimus27.issue_id'));
    select 'OPT27-' || n into v_new
      from generate_series(1001, 9999) n
      where not exists (select 1 from public.profiles where optimus_id = 'OPT27-' || n)
      order by random() limit 1;
    if v_new is null then raise exception 'All Optimus IDs are taken. Please contact the organisers.'; end if;
    insert into public.profiles (user_id, optimus_id, name, email, phone, college)
    values (v_uid, v_new, v_name, public.jwt_email(), v_phone, v_college)
    returning * into v_p;
  end if;
  return jsonb_build_object('optimus_id', v_p.optimus_id, 'name', v_p.name, 'email', v_p.email,
                            'phone', v_p.phone, 'college', v_p.college, 'created_at', v_p.created_at);
end $$;

/* ------------------------- team and registration -------------------- */
-- Teammate check for the form. A wrong name and an unknown ID give the same answer, so nobody can probe IDs.
create or replace function public.check_members(p_pass text, p_members jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := auth.uid();
  v_me text;
  v_out jsonb := '[]'::jsonb;
  v_seen text[];
  m jsonb; v_id text; v_nm text; v_p public.profiles; v_res text;
begin
  if v_uid is null then raise exception 'Please sign in with Google first.'; end if;
  select optimus_id into v_me from public.profiles where user_id = v_uid;
  if v_me is null then raise exception 'Get your Optimus ID first.'; end if;
  if p_pass <> 'hackathon' then return '[]'::jsonb; end if;
  if jsonb_typeof(p_members) <> 'array' or jsonb_array_length(p_members) > 3 then raise exception 'A hackathon team has 3 or 4 members.'; end if;
  v_seen := array[v_me];
  for m in select * from jsonb_array_elements(p_members) loop
    v_id := upper(btrim(coalesce(m ->> 'id', '')));
    v_nm := public.norm_name(m ->> 'name');
    if v_id !~ '^OPT27-[0-9]{4,5}$' then
      v_res := 'bad-format';
    elsif v_id = any (v_seen) then
      v_res := 'duplicate';
    else
      v_seen := v_seen || v_id;
      select * into v_p from public.profiles where optimus_id = v_id and name = v_nm;
      if not found then v_res := 'name-mismatch';
      elsif exists (select 1 from public.registration_members where user_id = v_p.user_id and grp = 'hackathon') then v_res := 'busy';
      else v_res := 'ok';
      end if;
    end if;
    v_out := v_out || to_jsonb(v_res);
  end loop;
  return v_out;
end $$;

-- Creates a registration (and the bookings under it) for the signed-in person and any teammates.
create or replace function public.submit_registration(p_pass text, p_day int, p_team_name text, p_members jsonb, p_events text[])
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := auth.uid();
  v_me public.profiles;
  v_price int; v_grp text; v_team text; v_day int;
  v_ids uuid[]; v_seen text[]; v_events text[]; v_limit int; v_bad text; v_n int;
  v_reg uuid; v_amount int;
  m jsonb; v_id text; v_nm text; v_p public.profiles;
begin
  if v_uid is null then raise exception 'Please sign in with Google first.'; end if;
  if coalesce((select value = 'on' from public.settings where key = 'registrations_closed'), false) and not public.is_admin() then
    raise exception 'Registrations are closed.';
  end if;
  select * into v_me from public.profiles where user_id = v_uid;
  if not found then raise exception 'Get your Optimus ID first.'; end if;

  v_price := case p_pass when 'hackathon' then 499 when 'oneday' then 299 when 'twoday' then 399 when 'exclusive' then 499 end;
  if v_price is null then raise exception 'Unknown pass.'; end if;
  v_grp := case when p_pass = 'hackathon' then 'hackathon' else 'fest' end;
  if exists (select 1 from public.registration_members where user_id = v_uid and grp = v_grp) then
    raise exception '%', case when v_grp = 'hackathon' then 'You are already in a team for the hackathon.' else 'You already hold a fest pass.' end;
  end if;

  v_ids := array[v_uid];
  v_seen := array[v_me.optimus_id];

  if p_pass = 'hackathon' then
    v_team := btrim(coalesce(p_team_name, ''));
    if length(v_team) < 2 or length(v_team) > 40 then raise exception 'Enter a team name (2 to 40 characters).'; end if;
    if p_members is null or jsonb_typeof(p_members) <> 'array' or jsonb_array_length(p_members) not between 2 and 3 then
      raise exception 'A hackathon team has 3 or 4 members.';
    end if;
    v_n := 1;
    for m in select * from jsonb_array_elements(p_members) loop
      v_n := v_n + 1;
      v_id := upper(btrim(coalesce(m ->> 'id', '')));
      v_nm := public.norm_name(m ->> 'name');
      if v_id !~ '^OPT27-[0-9]{4,5}$' then raise exception 'Member %: enter a valid Optimus ID.', v_n; end if;
      if v_id = any (v_seen) then raise exception 'Member %: this Optimus ID is already in the team.', v_n; end if;
      select * into v_p from public.profiles where optimus_id = v_id and name = v_nm;
      if not found then raise exception 'Member %: the ID and name do not match a registered participant.', v_n; end if;
      if exists (select 1 from public.registration_members where user_id = v_p.user_id and grp = 'hackathon') then
        raise exception 'Member %: already in a team for the hackathon.', v_n;
      end if;
      v_seen := v_seen || v_id;
      v_ids := v_ids || v_p.user_id;
    end loop;
    v_events := array['hackathon'];
    v_day := null;
  else
    if p_members is not null and jsonb_typeof(p_members) = 'array' and jsonb_array_length(p_members) > 0 then
      raise exception 'Only the hackathon is a team pass.';
    end if;
    v_team := null;
    v_day := case when p_pass = 'oneday' then p_day end;
    if p_pass = 'exclusive' then
      select array_agg(id order by id) into v_events from public.events where kind <> 'hackathon';
    else
      select coalesce(array_agg(distinct e), '{}') into v_events from unnest(coalesce(p_events, '{}')) e;
      if cardinality(v_events) = 0 then raise exception 'Pick the events you will attend.'; end if;
      if exists (select 1 from unnest(v_events) e where not exists (select 1 from public.events x where x.id = e and x.kind <> 'hackathon')) then
        raise exception 'One of the chosen events is not available on this pass.';
      end if;
      if p_pass = 'oneday' then
        if p_day is null or p_day not in (0, 1) then raise exception 'Choose your day.'; end if;
        if exists (select 1 from public.events where id = any (v_events) and day <> p_day) then
          raise exception 'Pick only events that happen on your chosen day.';
        end if;
        v_limit := 1;
      else
        v_limit := 2;
      end if;
      select kind into v_bad from public.events where id = any (v_events) group by kind having count(*) > v_limit limit 1;
      if found then
        raise exception 'This pass allows at most % % event(s).', v_limit, case v_bad when 'nontech' then 'non-technical' else v_bad end;
      end if;
      -- Two-day pass: its two of each kind are one on each day (one presentation and one non-technical event on Feb 5,
      -- one of each on Feb 6), so no two events of the same kind on the same day.
      if p_pass = 'twoday' then
        select kind into v_bad from public.events where id = any (v_events) group by kind, day having count(*) > 1 limit 1;
        if found then
          raise exception 'The two-day pass allows one % event on each day.', case v_bad when 'nontech' then 'non-technical' else v_bad end;
        end if;
      end if;
    end if;
  end if;

  v_amount := v_price * cardinality(v_ids);
  begin
    insert into public.registrations (pass, day, team_name, leader_id, amount)
    values (p_pass, v_day, v_team, v_uid, v_amount) returning id into v_reg;
    insert into public.registration_members (registration_id, user_id, grp) select v_reg, u, v_grp from unnest(v_ids) u;
    insert into public.bookings (registration_id, user_id, event_id) select v_reg, u, e from unnest(v_ids) u cross join unnest(v_events) e;
  exception when unique_violation then
    raise exception 'Someone in this registration is already booked for one of these events.';
  end;
  return jsonb_build_object('id', v_reg, 'amount', v_amount);
end $$;

create or replace function public.admin_delete_registration(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  delete from public.registrations where id = p_id;   -- members and bookings go with it, freeing their places
  return jsonb_build_object('ok', true);
end $$;

/* ----------------------- attendance-portal access ------------------- */
-- What the signed-in person may open. The admin panel and scanner use it to decide what to show.
create or replace function public.my_access() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v public.staff := public.current_staff();
begin
  return jsonb_build_object(
    'admin', public.is_admin(),
    'super', public.is_super_admin(),
    'scanner', public.is_scanner() and not public.is_super_admin(),
    'role', v.role,
    'event_ids', to_jsonb(coalesce(v.event_ids, '{}'::text[]))
  );
end $$;

create or replace function public.admin_list_scanners() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('optimus_id', p.optimus_id, 'name', p.name, 'email', p.email, 'college', p.college,
                                        'granted_by', s.granted_by, 'granted_at', s.granted_at) order by s.granted_at desc)
    from public.scanner_access s join public.profiles p on p.user_id = s.user_id), '[]'::jsonb);
end $$;

create or replace function public.admin_grant_scanner(p_optimus_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id text := upper(btrim(coalesce(p_optimus_id, ''))); v_p public.profiles;
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  if v_id !~ '^OPT27-[0-9]{4,5}$' then raise exception 'Enter a valid Optimus ID (for example OPT27-4821).'; end if;
  select * into v_p from public.profiles where optimus_id = v_id;
  if not found then raise exception 'No participant with this Optimus ID.'; end if;
  if v_p.user_id = auth.uid() or exists (select 1 from public.staff where email = lower(v_p.email) and role = 'admin')
     or exists (select 1 from public.settings where key = 'super_admin' and lower(value) = lower(v_p.email)) then
    raise exception 'This Optimus ID belongs to an admin. Admins cannot be given attendance-portal access.';
  end if;
  if exists (select 1 from public.scanner_access where user_id = v_p.user_id) then
    raise exception '% already has attendance-portal access.', v_id;
  end if;
  insert into public.scanner_access (user_id, granted_by) values (v_p.user_id, public.jwt_email());
  return jsonb_build_object('optimus_id', v_p.optimus_id, 'name', v_p.name);
end $$;

create or replace function public.admin_revoke_scanner(p_optimus_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  delete from public.scanner_access s using public.profiles p
    where p.user_id = s.user_id and p.optimus_id = upper(btrim(coalesce(p_optimus_id, '')));
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'This Optimus ID does not have attendance-portal access.'; end if;
  return jsonb_build_object('ok', true);
end $$;

/* ------------------------------- admins ----------------------------- */
-- Admins are rows in staff with role 'admin', matched on the Google e-mail. They can be added by Optimus ID
-- (the e-mail of that participant's Google account) or by Google e-mail directly.
create or replace function public.admin_list_admins() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('email', s.email, 'optimus_id', p.optimus_id, 'name', p.name,
                                        'me', s.email = public.jwt_email(),
                                        'super', s.email = (select lower(value) from public.settings where key = 'super_admin'))
                      order by s.email = (select lower(value) from public.settings where key = 'super_admin') desc, s.email)
    from public.staff s left join lateral (
      select optimus_id, name from public.profiles where lower(email) = s.email order by created_at limit 1
    ) p on true
    where s.role = 'admin'), '[]'::jsonb);
end $$;

create or replace function public.admin_add_admin(p_who text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_in text := btrim(coalesce(p_who, '')); v_email text; v_p public.profiles;
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  if upper(v_in) ~ '^OPT27-[0-9]{4,5}$' then
    select * into v_p from public.profiles where optimus_id = upper(v_in);
    if not found then raise exception 'No participant with this Optimus ID.'; end if;
    v_email := lower(v_p.email);
  elsif v_in ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    v_email := lower(v_in);
    select * into v_p from public.profiles where lower(email) = v_email order by created_at limit 1;
  else
    raise exception 'Enter an Optimus ID (OPT27-4821) or a Google e-mail.';
  end if;
  if exists (select 1 from public.staff where email = v_email and role = 'admin') then
    raise exception '% is already an admin.', v_email;
  end if;
  if v_p.user_id is not null and exists (select 1 from public.scanner_access where user_id = v_p.user_id) then
    raise exception 'This person has attendance-portal access. Remove it first: one account cannot have both.';
  end if;
  insert into public.staff (email, role) values (v_email, 'admin')
    on conflict (email) do update set role = 'admin';
  return jsonb_build_object('email', v_email, 'optimus_id', v_p.optimus_id, 'name', v_p.name);
end $$;

create or replace function public.admin_remove_admin(p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  if exists (select 1 from public.settings where key = 'super_admin' and lower(value) = v_email) then
    raise exception 'The super admin cannot be removed.';
  end if;
  if v_email = public.jwt_email() then raise exception 'You cannot remove yourself. Ask another admin to do it.'; end if;
  if not exists (select 1 from public.staff where email = v_email and role = 'admin') then
    raise exception '% is not an admin.', v_email;
  end if;
  delete from public.staff where email = v_email and role = 'admin';
  return jsonb_build_object('ok', true);
end $$;

/* ---------------------------- certificates -------------------------- */
-- One certificate design per event, uploaded in the admin panel (Certificates tab): an image, plus where the
-- name, event and Optimus ID are printed on it. Read through certificate_template(event), changed only by admins
-- through the functions below. An event with no design uses the built-in OPTIMUS '27 certificate.
create table if not exists public.certificate_templates (
  event_id   text primary key references public.events (id) on delete cascade,
  image      text not null,
  layout     jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.certificate_templates enable row level security;
revoke all on public.certificate_templates from anon, authenticated;

-- Earlier versions kept a single template for every event. Copy it to each event that has none, then retire it.
drop function if exists public.certificate_template();
drop function if exists public.admin_save_certificate_template(text, jsonb);
drop function if exists public.admin_delete_certificate_template();
do $$ begin
  if to_regclass('public.certificate_template') is not null then
    insert into public.certificate_templates (event_id, image, layout, updated_by, updated_at)
    select e.id, t.image, t.layout, t.updated_by, t.updated_at from public.certificate_template t cross join public.events e
    on conflict (event_id) do nothing;
    drop table public.certificate_template;
  end if;
end $$;

create or replace function public.certificate_template(p_event_id text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('event_id', event_id, 'image', image, 'layout', layout, 'updated_at', updated_at)
  from public.certificate_templates where event_id = p_event_id
$$;

-- Which events have a design (no images, so the admin panel's overview loads quickly).
create or replace function public.admin_certificate_templates() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('event_id', event_id, 'updated_at', updated_at, 'updated_by', updated_by) order by event_id)
                   from public.certificate_templates), '[]'::jsonb);
end $$;

create or replace function public.admin_save_certificate_template(p_event_id text, p_image text, p_layout jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  if not exists (select 1 from public.events where id = p_event_id) then raise exception 'Unknown event.'; end if;
  if coalesce(p_image, '') !~ '^data:image/(png|jpeg|webp);base64,' then raise exception 'Upload a PNG, JPG or WebP image.'; end if;
  if length(p_image) > 6000000 then raise exception 'The template image is too large. Use a smaller image (under about 4 MB).'; end if;
  if p_layout is null or jsonb_typeof(p_layout) <> 'object' then raise exception 'Missing text positions.'; end if;
  insert into public.certificate_templates (event_id, image, layout, updated_by, updated_at)
  values (p_event_id, p_image, p_layout, public.jwt_email(), now())
  on conflict (event_id) do update set image = excluded.image, layout = excluded.layout,
                                       updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_delete_certificate_template(p_event_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  delete from public.certificate_templates where event_id = p_event_id;
  return jsonb_build_object('ok', true);
end $$;

-- A valid Optimus ID and a capital-letter name that belong to the same participant. Returns that participant.
-- Used by certificates / feedback (cert_participant, below) and the accommodation survey.
create or replace function public.match_participant(p_optimus_id text, p_name text) returns public.profiles
language plpgsql stable security definer set search_path = public as $$
declare
  v_id text := upper(btrim(coalesce(p_optimus_id, '')));
  v_nm text := public.norm_name(p_name);
  v_p public.profiles;
begin
  if v_id !~ '^OPT27-[0-9]{4,5}$' then raise exception 'Enter a valid Optimus ID (for example OPT27-4821).'; end if;
  if v_nm = '' then raise exception 'Enter your full name in capital letters.'; end if;
  if v_nm !~ '^[A-Z][A-Z .''-]*$' then raise exception 'Name must be in CAPITAL LETTERS only (for example: JOSEPH VIJAY).'; end if;
  select * into v_p from public.profiles where optimus_id = v_id and name = v_nm;
  if not found then
    raise exception 'This Optimus ID and name do not belong to the same participant. Check both (name exactly as registered) and try again.';
  end if;
  return v_p;
end $$;

-- Checks a certificate / feedback request: open yet, then the ID and name (match_participant).
create or replace function public.cert_participant(p_optimus_id text, p_name text) returns public.profiles
language plpgsql stable security definer set search_path = public as $$
begin
  -- Closed until the fest is over (settings 'certificates_open_at'); admins may try it any time.
  if now() < coalesce((select value::timestamptz from public.settings where key = 'certificates_open_at'), '2027-02-07 00:00:00+05:30')
     and not public.is_admin() then
    raise exception 'Certificates open after the fest, on Feb 7, 2027.';
  end if;
  return public.match_participant(p_optimus_id, p_name);
end $$;

-- The passes a participant holds, and the events those passes give a certificate for:
--   exclusive         every event except the hackathon
--   hackathon         the hackathon only
--   one-day, two-day  exactly the events they chose
-- (A person can hold a hackathon pass and a fest pass; they get both sets.)
create or replace function public.cert_passes(p_user uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct r.pass order by r.pass), '{}')
  from public.registration_members m join public.registrations r on r.id = m.registration_id
  where m.user_id = p_user
$$;
create or replace function public.cert_events(p_user uuid) returns setof public.events
language sql stable security definer set search_path = public as $$
  select e.* from public.events e
  where (e.kind = 'hackathon' and 'hackathon' = any (public.cert_passes(p_user)))
     or (e.kind <> 'hackathon' and 'exclusive' = any (public.cert_passes(p_user)))
     or e.id in (select b.event_id from public.bookings b join public.registrations r on r.id = b.registration_id
                 where b.user_id = p_user and r.pass in ('oneday', 'twoday'))
$$;

/* ------------------------------ feedback ---------------------------- */
-- Participants fill in the feedback form before they get their certificates. One answer per participant,
-- with a copy of the details checked at the time (ID, name, passes, events). Admins read it in the panel.
create table if not exists public.feedback (
  user_id     uuid primary key references public.profiles (user_id) on delete cascade,
  optimus_id  text not null,
  name        text not null,
  passes      text[] not null default '{}',
  events      text[] not null default '{}',
  rating      int not null check (rating between 1 and 5),
  best_event  text references public.events (id),
  liked       text not null default '',
  improve     text not null default '',
  recommend   text not null check (recommend in ('yes', 'maybe', 'no')),
  created_at  timestamptz not null default now()
);
alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;

-- Claiming certificates: the Optimus ID and full name are checked (cert_participant), then the events of the
-- passes they hold are listed, but only once they have sent the feedback form (feedback_done).
create or replace function public.claim_certificates(p_optimus_id text, p_name text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_p public.profiles := public.cert_participant(p_optimus_id, p_name);
  v_done boolean := exists (select 1 from public.feedback where user_id = v_p.user_id);
  v_events jsonb := '[]'::jsonb;
begin
  if v_done then
    select coalesce(jsonb_agg(jsonb_build_object('event_id', e.id, 'title', e.title, 'day', e.day) order by e.day, e.id), '[]'::jsonb)
      into v_events from public.cert_events(v_p.user_id) e;
  end if;
  return jsonb_build_object('optimus_id', v_p.optimus_id, 'name', v_p.name, 'passes', to_jsonb(public.cert_passes(v_p.user_id)),
                            'feedback_done', v_done, 'events', v_events);
end $$;

-- The feedback form. Checks the same details as claim_certificates and that the participant holds a pass,
-- requires every answer, saves the answers (the first answer stands) and returns the certificate claim.
create or replace function public.submit_feedback(
  p_optimus_id text, p_name text, p_rating int, p_best_event text, p_liked text, p_improve text, p_recommend text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_p public.profiles := public.cert_participant(p_optimus_id, p_name);
  v_passes text[] := public.cert_passes(v_p.user_id);
  v_events text[];
begin
  if cardinality(v_passes) = 0 then raise exception 'This Optimus ID has no registered pass, so there is no certificate.'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'Rate the fest from 1 to 5 stars.'; end if;
  if coalesce(p_recommend, '') not in ('yes', 'maybe', 'no') then raise exception 'Say whether you would recommend OPTIMUS to a friend.'; end if;
  -- Every question is required.
  if btrim(coalesce(p_best_event, '')) = '' then raise exception 'Pick your favourite event.'; end if;
  if btrim(coalesce(p_liked, '')) = '' then raise exception 'Tell us what you liked most.'; end if;
  if btrim(coalesce(p_improve, '')) = '' then raise exception 'Tell us what we can do better.'; end if;
  if length(coalesce(p_liked, '')) > 1000 or length(coalesce(p_improve, '')) > 1000 then raise exception 'Keep each answer under 1000 characters.'; end if;
  select coalesce(array_agg(e.id order by e.day, e.id), '{}') into v_events from public.cert_events(v_p.user_id) e;
  if not exists (select 1 from public.events where id = p_best_event) then
    raise exception 'Pick your favourite event from the list.';
  end if;
  insert into public.feedback (user_id, optimus_id, name, passes, events, rating, best_event, liked, improve, recommend)
  values (v_p.user_id, v_p.optimus_id, v_p.name, v_passes, v_events, p_rating, nullif(p_best_event, ''),
          btrim(coalesce(p_liked, '')), btrim(coalesce(p_improve, '')), p_recommend)
  on conflict (user_id) do nothing;
  return public.claim_certificates(p_optimus_id, p_name);
end $$;

create or replace function public.admin_list_feedback() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'optimus_id', f.optimus_id, 'name', f.name, 'email', p.email, 'college', p.college,
      'passes', to_jsonb(f.passes), 'events', to_jsonb(f.events), 'rating', f.rating, 'best_event', f.best_event,
      'liked', f.liked, 'improve', f.improve, 'recommend', f.recommend, 'created_at', f.created_at
    ) order by f.created_at desc)
    from public.feedback f join public.profiles p on p.user_id = f.user_id), '[]'::jsonb);
end $$;

/* --------------------------------- QR ------------------------------- */
-- One QR per person for the whole fest: gate entry on both days and every event of their pass. It never expires,
-- so it does not change (only if their registration changes), works offline and from a screenshot. It is plain
-- text a phone camera can read: the pass, Optimus ID, name, college, passes and events, then a signature over all
-- of it, so nothing in it can be edited or forged. No phone number or e-mail is inside. The scanner always reads
-- the person's current registration from the database. Older QRs ('OPTIMUS27|id|expiry|codes|signature') still
-- scan; those with a real expiry time still expire.
create or replace function public.qr_token() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_p public.profiles;
  v_key text;
  v_passes text;
  v_events text;
  v_body text;
begin
  select * into v_p from public.profiles where user_id = auth.uid();
  if v_p.user_id is null then raise exception 'Get your Optimus ID first.'; end if;
  select string_agg(case r.pass when 'hackathon' then 'HACKATHON PASS' when 'exclusive' then 'EXCLUSIVE PASS'
                                when 'twoday' then 'TWO-DAY PASS' else 'ONE-DAY PASS (' || case r.day when 1 then 'FEB 6' else 'FEB 5' end || ')' end,
                    ', ' order by r.pass)
    into v_passes
    from public.registration_members m join public.registrations r on r.id = m.registration_id where m.user_id = v_p.user_id;
  select string_agg(e.title, ', ' order by e.day, e.id) into v_events from public.cert_events(v_p.user_id) e;
  select value into v_key from public.app_secrets where name = 'qr_key';
  v_body := 'OPTIMUS ''27 PASS' || chr(10) || 'ID: ' || v_p.optimus_id || chr(10) || 'NAME: ' || v_p.name || chr(10) ||
            'COLLEGE: ' || v_p.college || chr(10) || 'PASS: ' || coalesce(v_passes, 'NOT REGISTERED YET') || chr(10) ||
            'EVENTS: ' || coalesce(v_events, '-');
  return v_body || chr(10) || 'SIG: ' || substr(encode(extensions.hmac(v_body, v_key, 'sha256'), 'hex'), 1, 20);
end $$;

-- Internal: turns a scanned QR (or a typed ID, the manual fallback) into a profile.
create or replace function public._resolve(p_code text, out o_profile public.profiles, out o_manual boolean)
language plpgsql security definer set search_path = public, extensions as $$
declare v_parts text[]; v_key text; v_exp bigint; v_id text; v_at int; v_body text;
begin
  p_code := btrim(replace(coalesce(p_code, ''), chr(13), ''));
  if p_code like 'OPTIMUS ''27 PASS%' then
    -- the readable pass: everything before the SIG line is signed
    v_at := position(chr(10) || 'SIG: ' in p_code);
    if v_at = 0 then raise exception 'Unreadable QR code.'; end if;
    v_body := substr(p_code, 1, v_at - 1);
    select value into v_key from public.app_secrets where name = 'qr_key';
    if substr(encode(extensions.hmac(v_body, v_key, 'sha256'), 'hex'), 1, 20) <> btrim(substr(p_code, v_at + 6)) then
      raise exception 'This QR code is not valid.';
    end if;
    v_id := substring(v_body from chr(10) || 'ID: (OPT27-[0-9]{4,5})');
    if v_id is null then raise exception 'Unreadable QR code.'; end if;
    o_manual := false;
  elsif p_code like 'OPTIMUS27|%' then
    v_parts := string_to_array(p_code, '|');
    if array_length(v_parts, 1) <> 5 then raise exception 'Unreadable QR code.'; end if;
    select value into v_key from public.app_secrets where name = 'qr_key';
    if substr(encode(extensions.hmac(v_parts[2] || '|' || v_parts[3] || '|' || v_parts[4], v_key, 'sha256'), 'hex'), 1, 20) <> v_parts[5] then
      raise exception 'This QR code is not valid.';
    end if;
    begin v_exp := v_parts[3]::bigint; exception when others then raise exception 'Unreadable QR code.'; end;
    if v_exp <> 0 and v_exp < extract(epoch from now())::bigint then
      raise exception 'This QR has expired. Ask the participant to reopen My Pass.';
    end if;
    v_id := v_parts[2];
    o_manual := false;
  elsif upper(p_code) ~ '^OPT27-[0-9]{4,5}$' then
    v_id := upper(p_code);
    o_manual := true;
  else
    raise exception 'Unreadable QR code.';
  end if;
  select * into o_profile from public.profiles where optimus_id = v_id;
  if not found then raise exception 'No participant with this Optimus ID.'; end if;
end $$;

/* ------------------------------ scanning ---------------------------- */
drop function if exists public.scan(text, text, text, int);
-- p_manual: leave null to detect it (a typed Optimus ID counts as manual). The scanner passes false when the
-- ID came from a real QR scan that the coordinator then confirmed with YES.
create or replace function public.scan(p_code text, p_mode text, p_event_id text default null, p_day int default 0, p_manual boolean default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_staff public.staff;
  v_prof public.profiles; v_manual boolean; v_res record;
  v_ev public.events;
  v_base jsonb; v_id uuid; v_at timestamptz;
  v_has_entry boolean; v_require boolean;
begin
  if auth.uid() is null then raise exception 'Please sign in with Google first.'; end if;
  v_staff := public.current_staff();
  if v_staff.email is null then raise exception 'You are not on the staff list. Ask an admin to add your Google account.'; end if;
  if p_mode not in ('entry', 'event') then raise exception 'Unknown scan type.'; end if;
  if p_day is null or p_day not in (0, 1) then raise exception 'Choose the day.'; end if;

  if p_mode = 'event' then
    select * into v_ev from public.events where id = p_event_id;
    if not found then raise exception 'Unknown event.'; end if;
    if v_staff.role not in ('admin', 'scanner') and not (v_staff.role = 'coordinator' and p_event_id = any (v_staff.event_ids)) then
      raise exception 'You are not assigned to this event.';
    end if;
  end if;

  select * into v_res from public._resolve(p_code);
  v_prof := v_res.o_profile;
  v_manual := coalesce(p_manual, v_res.o_manual);
  v_base := jsonb_build_object('optimus_id', v_prof.optimus_id, 'name', v_prof.name, 'college', v_prof.college,
                               'manual', v_manual, 'day', p_day);

  if p_mode = 'entry' then
    select scanned_at into v_at from public.attendance
      where user_id = v_prof.user_id and kind = 'entry' and day = p_day and voided_at is null;
    if found then return v_base || jsonb_build_object('status', 'already', 'at', v_at); end if;
    begin
      insert into public.attendance (user_id, kind, day, scanned_by, manual)
      values (v_prof.user_id, 'entry', p_day, v_staff.email, v_manual) returning id, scanned_at into v_id, v_at;
    exception when unique_violation then
      return v_base || jsonb_build_object('status', 'already');
    end;
    return v_base || jsonb_build_object('status', 'marked', 'at', v_at, 'attendance_id', v_id);
  end if;

  v_base := v_base || jsonb_build_object('event_id', v_ev.id, 'event_title', v_ev.title);
  if not exists (select 1 from public.bookings where user_id = v_prof.user_id and event_id = v_ev.id) then
    return v_base || jsonb_build_object('status', 'not-registered', 'registered',
      (select coalesce(jsonb_agg(e.title order by e.day, e.id), '[]'::jsonb)
         from public.bookings b join public.events e on e.id = b.event_id where b.user_id = v_prof.user_id));
  end if;
  if v_ev.day <> p_day then
    return v_base || jsonb_build_object('status', 'wrong-day', 'event_day', v_ev.day);
  end if;

  select exists (select 1 from public.attendance where user_id = v_prof.user_id and kind = 'entry' and day = p_day and voided_at is null)
    into v_has_entry;
  select value = 'true' into v_require from public.settings where key = 'require_gate';
  if not v_has_entry and coalesce(v_require, false) then
    return v_base || jsonb_build_object('status', 'no-gate-entry');
  end if;

  select scanned_at into v_at from public.attendance
    where user_id = v_prof.user_id and kind = 'event' and event_id = v_ev.id and day = p_day and voided_at is null;
  if found then return v_base || jsonb_build_object('status', 'already', 'at', v_at); end if;
  begin
    insert into public.attendance (user_id, kind, event_id, day, scanned_by, manual)
    values (v_prof.user_id, 'event', v_ev.id, p_day, v_staff.email, v_manual) returning id, scanned_at into v_id, v_at;
  exception when unique_violation then
    return v_base || jsonb_build_object('status', 'already');
  end;
  return v_base || jsonb_build_object('status', 'marked', 'at', v_at, 'attendance_id', v_id,
    'warnings', case when v_has_entry then '[]'::jsonb else '["no-gate-entry"]'::jsonb end);
end $$;

-- Undo a mistaken scan. The row is kept (voided), so there is a record of it.
create or replace function public.undo_scan(p_attendance_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_staff public.staff; v_a public.attendance;
begin
  v_staff := public.current_staff();
  if v_staff.email is null then raise exception 'You are not on the staff list.'; end if;
  select * into v_a from public.attendance where id = p_attendance_id and voided_at is null;
  if not found then raise exception 'That scan was already undone.'; end if;
  if v_staff.role <> 'admin' and v_a.scanned_by <> v_staff.email
     and not (v_staff.role = 'coordinator' and v_a.event_id = any (v_staff.event_ids)) then
    raise exception 'You cannot undo this scan.';
  end if;
  update public.attendance set voided_at = now(), voided_by = v_staff.email where id = p_attendance_id;
  return jsonb_build_object('ok', true);
end $$;

-- Step one of a scan: who is this, and what are they booked for? Nothing is recorded; the coordinator
-- looks at the answer and then presses YES (scan, above) or NO (unmark_attendance, below).
create or replace function public.lookup_participant(p_code text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_staff public.staff; v_res record; v_prof public.profiles;
begin
  if auth.uid() is null then raise exception 'Please sign in with Google first.'; end if;
  v_staff := public.current_staff();
  if v_staff.email is null then raise exception 'You are not on the staff list. Ask an admin to add your Google account.'; end if;
  select * into v_res from public._resolve(p_code);
  v_prof := v_res.o_profile;
  return jsonb_build_object(
    'optimus_id', v_prof.optimus_id, 'name', v_prof.name, 'college', v_prof.college, 'manual', v_res.o_manual,
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('event_id', e.id, 'title', e.title, 'day', e.day, 'attended', exists (
          select 1 from public.attendance a
          where a.user_id = b.user_id and a.kind = 'event' and a.event_id = b.event_id and a.voided_at is null)) order by e.day, e.id)
      from public.bookings b join public.events e on e.id = b.event_id where b.user_id = v_prof.user_id), '[]'::jsonb),
    'entry_days', coalesce((
      select jsonb_agg(day order by day) from public.attendance
      where user_id = v_prof.user_id and kind = 'entry' and voided_at is null), '[]'::jsonb)
  );
end $$;

-- The NO button: takes back a recorded scan (or does nothing if there was none). The row is kept, voided.
create or replace function public.unmark_attendance(p_optimus_id text, p_mode text, p_event_id text default null, p_day int default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_staff public.staff; v_uid uuid; v_n int;
begin
  v_staff := public.current_staff();
  if v_staff.email is null then raise exception 'You are not on the staff list.'; end if;
  if p_mode not in ('entry', 'event') then raise exception 'Unknown scan type.'; end if;
  if p_mode = 'event' and v_staff.role not in ('admin', 'scanner') and not (v_staff.role = 'coordinator' and p_event_id = any (v_staff.event_ids)) then
    raise exception 'You are not assigned to this event.';
  end if;
  select user_id into v_uid from public.profiles where optimus_id = upper(btrim(coalesce(p_optimus_id, '')));
  if v_uid is null then raise exception 'No participant with this Optimus ID.'; end if;
  update public.attendance set voided_at = now(), voided_by = v_staff.email
    where user_id = v_uid and kind = p_mode and day = p_day and voided_at is null
      and ((p_mode = 'entry' and event_id is null) or (p_mode = 'event' and event_id = p_event_id));
  get diagnostics v_n = row_count;
  return jsonb_build_object('status', case when v_n > 0 then 'unmarked' else 'none' end);
end $$;

/* ------------------------------ My Pass ----------------------------- */
create or replace function public.my_pass() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Please sign in with Google first.'; end if;
  return jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('event_id', b.event_id, 'day', e.day, 'attended', exists (
          select 1 from public.attendance a
          where a.user_id = b.user_id and a.kind = 'event' and a.event_id = b.event_id and a.voided_at is null)) order by e.day, e.id)
      from public.bookings b join public.events e on e.id = b.event_id where b.user_id = v_uid), '[]'::jsonb),
    'entry_days', coalesce((
      select jsonb_agg(day order by day) from public.attendance where user_id = v_uid and kind = 'entry' and voided_at is null), '[]'::jsonb),
    'passes', coalesce((
      select jsonb_agg(jsonb_build_object('pass', r.pass, 'day', r.day, 'team_name', r.team_name))
      from public.registration_members m join public.registrations r on r.id = m.registration_id where m.user_id = v_uid), '[]'::jsonb)
  );
end $$;

/* ------------------------------ gallery ----------------------------- */
-- Photos for the site's gallery, uploaded from the admin panel (Gallery tab). Each photo is kept twice: a small
-- preview (thumb, shown in the grid) and a large version (image, loaded only when a visitor opens it), both
-- shrunk in the browser before upload. The site shows the gallery only when there is at least one photo.
create table if not exists public.gallery_photos (
  id         uuid primary key default gen_random_uuid(),
  thumb      text not null,
  image      text not null,
  caption    text not null default '',
  tag        text not null default '',
  sort       int  not null default 0,
  created_by text,
  created_at timestamptz not null default now()
);
alter table public.gallery_photos enable row level security;
revoke all on public.gallery_photos from anon, authenticated;

-- The grid: previews and captions, in the admin's order. No large images here.
create or replace function public.gallery_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'thumb', thumb, 'caption', caption, 'tag', tag) order by sort, created_at), '[]'::jsonb)
  from public.gallery_photos
$$;

-- One photo at full size, when a visitor opens it.
create or replace function public.gallery_photo(p_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select image from public.gallery_photos where id = p_id
$$;

create or replace function public.admin_gallery_add(p_thumb text, p_image text, p_caption text, p_tag text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  if coalesce(p_thumb, '') !~ '^data:image/(webp|jpeg|png);base64,' or coalesce(p_image, '') !~ '^data:image/(webp|jpeg|png);base64,' then
    raise exception 'Upload a JPG, PNG or WebP photo.';
  end if;
  if length(p_thumb) > 300000 or length(p_image) > 2500000 then raise exception 'That photo is too large. Try a smaller one.'; end if;
  if (select count(*) from public.gallery_photos) >= 80 then raise exception 'The gallery is full (80 photos). Remove some first.'; end if;
  insert into public.gallery_photos (thumb, image, caption, tag, sort, created_by)
  values (p_thumb, p_image, left(btrim(coalesce(p_caption, '')), 80), left(btrim(coalesce(p_tag, '')), 30),
          coalesce((select max(sort) + 1 from public.gallery_photos), 0), public.jwt_email())
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.admin_gallery_update(p_id uuid, p_caption text, p_tag text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  update public.gallery_photos set caption = left(btrim(coalesce(p_caption, '')), 80), tag = left(btrim(coalesce(p_tag, '')), 30) where id = p_id;
  if not found then raise exception 'That photo is no longer in the gallery.'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- New order: the ids in the order they should appear.
create or replace function public.admin_gallery_reorder(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  update public.gallery_photos g set sort = o.n - 1
  from unnest(p_ids) with ordinality as o(id, n) where g.id = o.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_gallery_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  delete from public.gallery_photos where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

/* ------------------------- accommodation survey ------------------------ */
-- The Food & Stay page asks every participant whether they need accommodation, with their Optimus ID and name
-- (no sign-in). One answer per participant; sending it again changes it. Rooms are for one night only, Feb 5
-- (between the fest days); if yes, a men's or women's room. Admins see the answers and the totals in the panel.
create table if not exists public.stay_survey (
  user_id    uuid primary key references public.profiles (user_id) on delete cascade,
  need       boolean not null,
  nights     text[] not null default '{}',
  room       text check (room in ('men', 'women')),
  updated_at timestamptz not null default now()
);
alter table public.stay_survey enable row level security;
revoke all on public.stay_survey from anon, authenticated;

create or replace function public.submit_stay_survey(p_optimus_id text, p_name text, p_need boolean, p_nights text[], p_room text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_p public.profiles := public.match_participant(p_optimus_id, p_name);
  v_nights text[];
begin
  if p_need is null then raise exception 'Say whether you need accommodation.'; end if;
  if p_need then
    v_nights := array['feb5'];   -- the only night with rooms (p_nights is no longer used)
    if coalesce(p_room, '') not in ('men', 'women') then raise exception 'Pick a men''s or women''s room.'; end if;
  end if;
  insert into public.stay_survey (user_id, need, nights, room, updated_at)
  values (v_p.user_id, p_need, case when p_need then v_nights else '{}' end, case when p_need then p_room end, now())
  on conflict (user_id) do update set need = excluded.need, nights = excluded.nights, room = excluded.room, updated_at = now();
  return public.stay_answer(p_optimus_id, p_name);
end $$;

-- A participant's saved answer (null when they have not answered yet), to show it again on the page.
create or replace function public.stay_answer(p_optimus_id text, p_name text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_p public.profiles := public.match_participant(p_optimus_id, p_name);
  v_s public.stay_survey;
begin
  select * into v_s from public.stay_survey where user_id = v_p.user_id;
  return jsonb_build_object('optimus_id', v_p.optimus_id, 'name', v_p.name,
    'answer', case when v_s.user_id is null then null
                   else jsonb_build_object('need', v_s.need, 'nights', to_jsonb(v_s.nights), 'room', v_s.room, 'updated_at', v_s.updated_at) end);
end $$;

create or replace function public.admin_list_stay() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'optimus_id', p.optimus_id, 'name', p.name, 'phone', p.phone, 'email', p.email, 'college', p.college,
      'need', s.need, 'nights', to_jsonb(s.nights), 'room', s.room, 'passes', to_jsonb(public.cert_passes(p.user_id)),
      'updated_at', s.updated_at
    ) order by s.need desc, s.updated_at desc)
    from public.stay_survey s join public.profiles p on p.user_id = s.user_id), '[]'::jsonb);
end $$;

/* ---------------------------- food survey ----------------------------- */
-- Counts who will take the hackathon food token (₹100, paid at the hackathon venue): the Food & Stay page asks
-- with the participant's Optimus ID and name (no sign-in). Only for counting; one answer per participant, sending
-- it again changes it. Admins see the answers and the totals.
create table if not exists public.food_survey (
  user_id    uuid primary key references public.profiles (user_id) on delete cascade,
  need       boolean not null,
  updated_at timestamptz not null default now()
);
alter table public.food_survey enable row level security;
revoke all on public.food_survey from anon, authenticated;

create or replace function public.food_answer(p_optimus_id text, p_name text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_p public.profiles := public.match_participant(p_optimus_id, p_name);
  v_f public.food_survey;
begin
  select * into v_f from public.food_survey where user_id = v_p.user_id;
  return jsonb_build_object('optimus_id', v_p.optimus_id, 'name', v_p.name,
    'answer', case when v_f.user_id is null then null else jsonb_build_object('need', v_f.need, 'updated_at', v_f.updated_at) end);
end $$;

create or replace function public.submit_food_survey(p_optimus_id text, p_name text, p_need boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_p public.profiles := public.match_participant(p_optimus_id, p_name);
begin
  if p_need is null then raise exception 'Say whether you will take the food token.'; end if;
  insert into public.food_survey (user_id, need, updated_at) values (v_p.user_id, p_need, now())
  on conflict (user_id) do update set need = excluded.need, updated_at = now();
  return public.food_answer(p_optimus_id, p_name);
end $$;

create or replace function public.admin_list_food() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'optimus_id', p.optimus_id, 'name', p.name, 'phone', p.phone, 'email', p.email, 'college', p.college,
      'need', f.need, 'passes', to_jsonb(public.cert_passes(p.user_id)), 'updated_at', f.updated_at
    ) order by f.need desc, f.updated_at desc)
    from public.food_survey f join public.profiles p on p.user_id = f.user_id), '[]'::jsonb);
end $$;

/* --------------------------- site switches ---------------------------- */
-- Two switches in the admin panel: maintenance mode (visitors see a "come back tomorrow" screen while the team works
-- on the site at night; the admin panel and the scanner keep working) and closing registrations (the site says so
-- and submit_registration refuses new ones). Stored in settings as 'on' / 'off'; everyone can read them.
create or replace function public.site_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'maintenance', coalesce((select value = 'on' from public.settings where key = 'maintenance'), false),
    'registrations_open', not coalesce((select value = 'on' from public.settings where key = 'registrations_closed'), false))
$$;

create or replace function public.admin_set_site_flag(p_flag text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed.'; end if;
  if coalesce(p_flag, '') not in ('maintenance', 'registrations_closed') then raise exception 'Unknown setting.'; end if;
  insert into public.settings (key, value) values (p_flag, case when p_on then 'on' else 'off' end)
  on conflict (key) do update set value = excluded.value;
  return public.site_status();
end $$;

/* ------------------------------ permissions ------------------------- */
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.issue_optimus_id(text, text, text),
  public.check_members(text, jsonb),
  public.submit_registration(text, int, text, jsonb, text[]),
  public.admin_delete_registration(uuid),
  public.qr_token(),
  public.scan(text, text, text, int, boolean),
  public.lookup_participant(text),
  public.unmark_attendance(text, text, text, int),
  public.undo_scan(uuid),
  public.my_pass(),
  public.my_access(),
  public.admin_list_scanners(),
  public.admin_grant_scanner(text),
  public.admin_revoke_scanner(text),
  public.admin_list_admins(),
  public.admin_add_admin(text),
  public.admin_remove_admin(text),
  public.jwt_email(),
  public.is_admin(),
  public.is_scanner(),
  public.is_super_admin(),
  public.norm_name(text),
  public.certificate_template(text),
  public.claim_certificates(text, text),
  public.submit_feedback(text, text, int, text, text, text, text),
  public.admin_certificate_templates(),
  public.admin_save_certificate_template(text, text, jsonb),
  public.admin_delete_certificate_template(text),
  public.admin_list_feedback(),
  public.gallery_list(),
  public.gallery_photo(uuid),
  public.admin_gallery_add(text, text, text, text),
  public.admin_gallery_update(uuid, text, text),
  public.admin_gallery_reorder(uuid[]),
  public.admin_gallery_delete(uuid),
  public.submit_stay_survey(text, text, boolean, text[], text),
  public.stay_answer(text, text),
  public.admin_list_stay(),
  public.submit_food_survey(text, text, boolean),
  public.food_answer(text, text),
  public.admin_list_food(),
  public.site_status(),
  public.admin_set_site_flag(text, boolean)
to authenticated;
-- The gallery is public.
grant execute on function public.gallery_list(), public.gallery_photo(uuid) to anon;
-- Feedback and certificates use an Optimus ID and name, without signing in.
grant execute on function
  public.certificate_template(text),
  public.claim_certificates(text, text),
  public.submit_feedback(text, text, int, text, text, text, text),
  public.submit_stay_survey(text, text, boolean, text[], text),
  public.stay_answer(text, text),
  public.submit_food_survey(text, text, boolean),
  public.food_answer(text, text),
  public.site_status()
to anon;
