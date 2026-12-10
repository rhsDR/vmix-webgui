-- Papirkurv for slettede blokke i CREDITS, INFO og SUBS (kun TV-projekter).
--
-- Slettede blokke (et credit-kort, en info-boks, en sub, "Slet alle" i INFO og "Ryd alt" i SUBS) lægges her FØR
-- de slettes og kan gendannes fra panelet i 7 dage — subs og info-bokse tilbage på deres pladser i AFVIKLING.
-- Fælles for alle operatører. Panelet rydder poster over 7 dage, når papirkurven åbnes.
--
-- Adgang: KUN indloggede (authenticated). Anon (overlays, /api/vmix) har ingen adgang og intet behov.
-- Nye tabeller får ikke automatisk Data API-adgang (fra okt 2026) → GRANT står her.
-- Ikke i realtime: listen hentes kun, når den åbnes (ingen trafik i normal drift).
--
-- Kør i Supabase SQL Editor (projekt rxzxdcweqpbnvfkpnnrn) FØR push. Idempotent.

create table if not exists public.papirkurv (
  id          uuid primary key default gen_random_uuid(),
  projekt_id  uuid not null references public.projekter(id) on delete cascade,
  type        text not null check (type in ('credit', 'info', 'info_alle', 'sub', 'subs_alle')),
  titel       text not null default '',
  data        jsonb not null,
  slettet_af  text,
  slettet_at  timestamptz not null default now()
);

create index if not exists papirkurv_projekt_tid_idx on public.papirkurv (projekt_id, slettet_at desc);

-- ── RLS: indloggede må læse, lægge i og tage ud; anon intet ───────────────────────────────────
alter table public.papirkurv enable row level security;
drop policy if exists "papirkurv_auth_all" on public.papirkurv;
create policy "papirkurv_auth_all" on public.papirkurv
  for all to authenticated using (true) with check (true);

-- ── GRANT (ingen anon) ─────────────────────────────────────────────────────────────────────────
grant select, insert, delete on public.papirkurv to authenticated;
grant select, insert, update, delete on public.papirkurv to service_role;

notify pgrst, 'reload schema';
