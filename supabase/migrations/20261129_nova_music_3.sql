-- NOVA MUSIC 3.0 — charts, follows and lyrics
-- Run this migration in Supabase SQL Editor before enabling the new features.

create index if not exists nova_song_events_type_created_idx
  on public.nova_song_events (event_type, created_at desc);
create index if not exists nova_song_events_song_type_idx
  on public.nova_song_events (song_id, event_type);

create table if not exists public.nova_artist_follows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  artist_name text not null,
  created_at timestamptz not null default now(),
  constraint nova_artist_follows_unique unique (user_id, artist_name)
);
create index if not exists nova_artist_follows_artist_idx
  on public.nova_artist_follows (lower(artist_name));

alter table public.nova_artist_follows enable row level security;
drop policy if exists "Members read own artist follows" on public.nova_artist_follows;
create policy "Members read own artist follows" on public.nova_artist_follows
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists "Members follow artists" on public.nova_artist_follows;
create policy "Members follow artists" on public.nova_artist_follows
  for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "Members unfollow artists" on public.nova_artist_follows;
create policy "Members unfollow artists" on public.nova_artist_follows
  for delete to authenticated using (auth.uid() = user_id);

create table if not exists public.nova_song_lyrics (
  song_id uuid primary key references public.songs(id) on delete cascade,
  lyrics text not null default '',
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.nova_song_lyrics enable row level security;
drop policy if exists "Approved members read song lyrics" on public.nova_song_lyrics;
create policy "Approved members read song lyrics" on public.nova_song_lyrics
  for select to authenticated using (true);
drop policy if exists "Admins manage song lyrics" on public.nova_song_lyrics;
create policy "Admins manage song lyrics" on public.nova_song_lyrics
  for all to authenticated
  using (exists (select 1 from public.artist_admins aa where aa.user_id = auth.uid()))
  with check (exists (select 1 from public.artist_admins aa where aa.user_id = auth.uid()));

-- This view exposes aggregate play counts only; it never exposes member IDs.
create or replace view public.nova_public_charts as
select
  s.id as song_id,
  s.title,
  s.artist,
  s.album,
  count(*) filter (where e.event_type = 'play')::bigint as plays_all_time,
  count(e.id) filter (where e.event_type = 'play' and e.created_at >= now() - interval '7 days')::bigint as plays_7d,
  count(e.id) filter (where e.event_type = 'play' and e.created_at >= now() - interval '30 days')::bigint as plays_30d
from public.songs s
left join public.nova_song_events e on e.song_id = s.id
where s.is_published = true
group by s.id, s.title, s.artist, s.album;

grant select on public.nova_public_charts to anon, authenticated;

-- Notify every follower when an artist publishes a new song.
create or replace function public.nova_notify_artist_followers()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(new.is_published, true) then
    insert into public.nova_notifications (user_id, title, body, song_id, created_at)
    select f.user_id,
      'Nueva canción de ' || coalesce(nullif(trim(new.artist), ''), 'un artista que sigues'),
      coalesce(nullif(trim(new.title), ''), 'Hay una nueva canción disponible'),
      new.id,
      now()
    from public.nova_artist_follows f
    where lower(trim(f.artist_name)) = lower(trim(coalesce(new.artist, '')))
    on conflict do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists nova_notify_artist_followers_after_publish on public.songs;
create trigger nova_notify_artist_followers_after_publish
after insert or update of is_published on public.songs
for each row execute function public.nova_notify_artist_followers();
