alter table public.hub_user_presence
  add column if not exists device_label text not null default 'Unknown device';
