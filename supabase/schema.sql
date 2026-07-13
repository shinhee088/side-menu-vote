-- combo_photos table
create table if not exists combo_photos (
  id uuid primary key default gen_random_uuid(),
  meeting_id text not null,
  participant_id uuid not null,
  custom_combo_id uuid,
  storage_path text not null,
  original_name text,
  mime_type text,
  size_bytes integer,
  consent_for_post boolean not null default false,
  team_name text,
  created_at timestamptz default now()
);

alter table combo_photos add column if not exists team_name text;

alter table combo_photos enable row level security;

-- anon key is used by both participants and the admin screen (no Supabase Auth in this app)
create policy "combo_photos anon insert" on combo_photos
  for insert to anon
  with check (true);

create policy "combo_photos anon select" on combo_photos
  for select to anon
  using (true);

create policy "combo_photos anon delete" on combo_photos
  for delete to anon
  using (true);

-- private storage bucket for combo photos (no public read; access via signed URL only)
insert into storage.buckets (id, name, public)
values ('combo-photos', 'combo-photos', false)
on conflict (id) do nothing;

create policy "combo-photos anon insert" on storage.objects
  for insert to anon
  with check (bucket_id = 'combo-photos');

create policy "combo-photos anon select" on storage.objects
  for select to anon
  using (bucket_id = 'combo-photos');

create policy "combo-photos anon delete" on storage.objects
  for delete to anon
  using (bucket_id = 'combo-photos');

-- meeting_status: single source of truth for result reveal state, shared across devices
create table if not exists meeting_status (
  meeting_id text primary key,
  result_open boolean not null default false,
  updated_at timestamptz default now()
);

alter table meeting_status enable row level security;

create policy "meeting_status anon select" on meeting_status
  for select to anon
  using (true);

create policy "meeting_status anon insert" on meeting_status
  for insert to anon
  with check (true);

create policy "meeting_status anon update" on meeting_status
  for update to anon
  using (true)
  with check (true);

-- meeting_configs: admin-editable settings for the next session
create table if not exists meeting_configs (
  meeting_id text primary key,
  meeting_title text,
  session_title text,
  date_text text,
  time_text text,
  location text,
  description text,
  single_menus jsonb,
  seasoning_options jsonb,
  known_combos jsonb,
  is_active boolean default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

alter table meeting_configs enable row level security;

create policy "meeting_configs anon select" on meeting_configs
  for select to anon
  using (true);

create policy "meeting_configs anon insert" on meeting_configs
  for insert to anon
  with check (true);

create policy "meeting_configs anon update" on meeting_configs
  for update to anon
  using (true)
  with check (true);
