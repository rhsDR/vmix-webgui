-- TV-projekternes vMix Call-links får egne nøgler: settings.tv_vmc_1 … tv_vmc_8.
--
-- Baggrund: Master-overlayet sender ALLE ændringer i vmix_calls videre til sub-grafikken som plads 16–23
-- (Kampdags regel: vMix Call k = sub 15+k). I TV er plads 16+ rigtige subs, så et rettet vMix Call-link i et
-- TV-projekt kunne tømme TV's egen sub 16–23 — også on air. /api/vmix havde allerede TV-spærren; nu gemmer
-- panelet TV's links i settings i stedet, så vmix_calls (og dermed Master) slet ikke røres fra TV.
-- Kampdag er uændret og bruger stadig vmix_calls.
--
-- Denne fil KOPIERER de nuværende links, kun hvor nøglen ikke findes endnu (kan køres flere gange).
-- vmix_calls-rækkerne bliver liggende urørt som backup. Ingen tabeller oprettes (ingen GRANT nødvendig).
--
-- Kør i Supabase SQL Editor (projekt rxzxdcweqpbnvfkpnnrn) FØR push.
-- Forvent "Success" — i SuperShowet (Projekt 2) kopieres 3 links (vMix Call 1–3).

insert into public.settings (projekt_id, key, value)
select vc.projekt_id, 'tv_vmc_' || vc.slot, vc.link
from public.vmix_calls vc
join public.projekter p on p.id = vc.projekt_id
where p.type = 'tv'
  and vc.slot between 1 and 8
  and coalesce(vc.link, '') <> ''
  and not exists (
    select 1 from public.settings s
    where s.projekt_id = vc.projekt_id and s.key = 'tv_vmc_' || vc.slot
  );
