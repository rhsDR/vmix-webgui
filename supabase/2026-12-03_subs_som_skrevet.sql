-- "Som skrevet" pr. felt på subs (TV): navn_fri / titel_fri.
--
-- Hvorfor: SuperShowets grafikker viser al tekst med VERSALER (text-transform:uppercase). Med et flueben
-- "Som skrevet" ved Navn/Titel kan et felt vises præcis som det er skrevet. Default false → alle
-- eksisterende subs (også Kampdag) er uændrede og vises med versaler som før.
-- Info-bokse kræver ingen SQL (flagene ligger i settings.info_bokse-JSON'en).
-- Tabellen findes i forvejen → ingen GRANT nødvendig. Kan køres flere gange (if not exists).
--
-- Køres i Supabase SQL Editor FØR panelet pushes (ellers fejler TV-sub-gem, fordi kolonnerne mangler).

alter table public.subs
  add column if not exists navn_fri  boolean not null default false,
  add column if not exists titel_fri boolean not null default false;

-- Verificér:
-- select slot, navn, navn_fri, titel_fri from public.subs order by slot limit 3;
