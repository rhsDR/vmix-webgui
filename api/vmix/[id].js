import { SB_URL, SB_ANON } from '../_supabase.js';
const HEADERS = {
  'apikey': SB_ANON,
  'Authorization': 'Bearer ' + SB_ANON
};


async function sbGet(path) {
  const res = await fetch(SB_URL + '/rest/v1/' + path, { headers: HEADERS });
  if (!res.ok) throw new Error('Supabase fejl: ' + res.status);
  return res.json();
}

// ASCII-sikker JSON: ethvert tegn > U+007F skrives som \uXXXX, så body'en bliver REN ASCII (identiske
// bytes i BÅDE latin1 og UTF-8). Så overlever æøå uanset hvordan klienten tolker charset:
//  - Companion / UTF-8-læsere: fik "V\xE6rter" = "V<fejl>rter" før (latin1-byte 0xE6 er ugyldig UTF-8);
//    nu står der "Værter" i rene ASCII-bytes, og JSON-parseren opløser æ -> æ.
//  - Vores egen grafik: TextDecoder('iso-8859-1') af ren ASCII giver den SAMME streng -> JSON.parse
//    opløser æ -> æ. Uændret adfærd — grafikken skal IKKE røres.
//  Bonus: tegn over U+00FF (fx en-dash) overlever nu korrekt; latin1 truncerede dem til forkerte tegn før.
//  Implementeret som en char-code-loop (ikke regex) så KILDEKODEN her er ren ASCII og ikke kan blive
//  ødelagt af editor/git.
function asciiJson(obj) {
  const s = JSON.stringify(obj);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    out += code > 0x7f ? '\\u' + code.toString(16).padStart(4, '0') : s[i];
  }
  return out;
}

// Credits-nedtælling (KUN TV): unix-ms for hvornår et kørende credits-rul er slut (slut-logoet er væk), ellers 0.
// settings.credits_start = {t: unix-ms ved IN, key: credit-grafikkens trigger, sek: rullets samlede tid} skrives af
// panelet/trigger-API'et; rullet varer PRÆCIS sek (10-600 s) fra IN — også selv om den samlede tid rettes
// undervejs (ældre starttider uden sek: den gemte tid). 0, hvis triggeren ikke er 'in' (OUT / intet rul).
function creditsSlut(settingsRaw, sek) {
  const row = (settingsRaw || []).find(r => r.key === 'credits_start');
  let cs = null;
  try { cs = row && row.value ? JSON.parse(row.value) : null; } catch { cs = null; }
  if (!cs || !cs.key || !(Number(cs.t) > 0)) return 0;
  const trig = (settingsRaw || []).find(r => r.key === cs.key);
  if (!trig || trig.value !== 'in') return 0;
  const T = Math.min(600, Math.max(10, Number(cs.sek) || Number(sek) || 30));
  return Math.round(Number(cs.t) + T * 1000);
}
// Samme tidspunkt som "HH:MM:SS" i dansk tid (24 t), afrundet til hele sekunder — til Companion:
// timeDiff($(internal:time_hms), credits_slut_hms) = sekunder tilbage.
// Info-boksenes faste numre — SAMME regel som panelet (_infoNr i js/app-info.js): et gyldigt, unikt nr beholdes;
// mangler det (gamle data) eller er det en dublet, bruges pladsen (i+1), hvis den er ledig, ellers laveste ledige.
function infoNumre(arr) {
  const brugt = new Set(), ud = new Array(arr.length);
  arr.forEach((b, i) => { const n = b && b.nr; if (Number.isInteger(n) && n >= 1 && !brugt.has(n)) { brugt.add(n); ud[i] = n; } });
  arr.forEach((b, i) => {
    if (ud[i]) return;
    let n = i + 1; if (brugt.has(n)) { n = 1; while (brugt.has(n)) n++; }
    brugt.add(n); ud[i] = n;
  });
  return ud;
}

function hmsCph(ms) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Copenhagen', hour: '2-digit', minute: '2-digit',
    second: '2-digit', hourCycle: 'h23' }).format(new Date(Math.round(ms / 1000) * 1000));
}

export default async function handler(req, res) {
  const { id } = req.query;
  if (!id) return res.status(400).json({ error: 'projekt id mangler' });

  try {
    const pid = encodeURIComponent(id);

    const [projektRaw, kampeRaw, subsRaw, vmixCallsRaw, tickersRaw, creditsRaw, settingsRaw] = await Promise.all([
      sbGet('projekter?id=eq.' + pid + '&select=navn,type,undertitel,aktiv&limit=1'),
      sbGet('kampe?projekt_id=eq.' + pid + '&select=slot,hold1_lang,hold1_kort,hold1_score,hold2_score,hold2_kort,hold2_lang,kommentator,lokation,vmixcall,on_air,last_card_type,last_card_player,last_card_min,last_card_team_kort,status_short,status_elapsed&order=slot.asc'),
      sbGet('subs?projekt_id=eq.' + pid + '&select=slot,navn,titel,side,navn_fri,titel_fri&order=slot.asc'),
      sbGet('vmix_calls?projekt_id=eq.' + pid + '&select=slot,navn,titel,link,side&order=slot.asc'),
      sbGet('tickers?projekt_id=eq.' + pid + '&select=slot,overskrift,tekst,on_air,breaking&order=slot.asc'),
      sbGet('credits?projekt_id=eq.' + pid + '&select=side,orden,titel,navne&order=orden.asc'),
      sbGet('settings?projekt_id=eq.' + pid + '&select=key,value')
    ]);

    if (!projektRaw[0]) return res.status(404).json({ error: 'Projekt ikke fundet' });
    const projekt = projektRaw[0];

    if (projekt.aktiv === false) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Content-Type', 'application/json; charset=iso-8859-1');
      return res.status(200).end(Buffer.from(asciiJson([{ aktiv: false }]), 'latin1'));
    }

    // Byg ticker-strenge — kun ON AIR
    const tickerSep  = ' &nbsp; &bull; &nbsp; ';
    const tickerTail = ' &nbsp; &bull; &nbsp; ';
    const tickerBreaking = tickersRaw
      .filter(r => r.on_air && r.breaking && (r.overskrift || r.tekst))
      .map(r => r.overskrift ? `<b>${r.overskrift.toUpperCase() || ''}</b>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;${r.tekst || ''}` : r.tekst || '')
      .join(tickerSep);
    const tickerNormal = tickersRaw
      .filter(r => r.on_air && !r.breaking && (r.overskrift || r.tekst))
      .map(r => r.overskrift ? `<b>${r.overskrift.toUpperCase() || ''}</b>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;${r.tekst || ''}` : r.tekst || '')
      .join(tickerSep);

    const addTail = s => s ? s + tickerTail : s;

    // Individuelle ticker-felter (til Sheets)
    const tickers = {};
    tickersRaw.forEach(r => {
      tickers[`T${r.slot}_ov`]  = r.overskrift || '';
      tickers[`T${r.slot}_txt`] = r.tekst      || '';
      tickers[`T${r.slot}_air`] = r.on_air     || false;
      tickers[`T${r.slot}_brk`] = r.breaking   || false;
    });

    // Aktiv sub
    const activeSubRow = settingsRaw.find(r => r.key === 'active_sub');
    const activeSubSlot = activeSubRow ? parseInt(activeSubRow.value) || 0 : 0;
    // KUN kampdag bruger plads >15 som en vMix Call. I TV er plads >15 en almindelig sub → slå altid op i subs.
    const activeSubData = (projekt.type === 'kampdag' && activeSubSlot > 15)
      ? vmixCallsRaw.find(r => r.slot === activeSubSlot - 15)
      : subsRaw.find(r => r.slot === activeSubSlot);

    // Byg subs som navngivne objekter S1_n, S1_t osv.
    const subs = {};
    subsRaw.forEach(r => {
      subs[`S${r.slot}_n`] = r.navn  || '';
      subs[`S${r.slot}_t`] = r.titel || '';
      subs[`S${r.slot}_side`] = r.side || 'venstre';
      // "Som skrevet" (TV): true = vis feltet som skrevet, ellers VERSALER. Kun med når sat (Kampdag: aldrig).
      if (r.navn_fri)  subs[`S${r.slot}_nfri`] = true;
      if (r.titel_fri) subs[`S${r.slot}_tfri`] = true;
    });
    // KUN kampdag: vMix Calls eksponeres OGSÅ som subs (VMC1 → S16 … VMC8 → S23). I TV er plads 16+ rigtige
    // subs → gaten undgår at tomme vMix-Call-felter overskriver TV-subs 16-23. VMC{n}-felterne bevares nedenfor.
    if (projekt.type === 'kampdag') vmixCallsRaw.forEach(r => {
      const combo = 15 + r.slot;
      subs[`S${combo}_n`] = r.navn  || '';
      subs[`S${combo}_t`] = r.titel || '';
      subs[`S${combo}_side`] = r.side || 'venstre';
    });

    // Byg vmix calls som navngivne objekter VMC1_n osv.
    const vmixCalls = {};
    vmixCallsRaw.forEach(r => {
      vmixCalls[`VMC${r.slot}_n`] = r.navn  || '';
      vmixCalls[`VMC${r.slot}_t`] = r.titel || '';
      vmixCalls[`VMC${r.slot}_l`] = r.link  || '';
    });
    // TV gemmer sine links i egne nøgler (settings.tv_vmc_N), ikke i vmix_calls (som Master læser som sub 16–23).
    // Findes nøglen ikke endnu, gælder tabellens link ovenfor. Kampdag: uændret.
    if (projekt.type === 'tv') settingsRaw.forEach(s => {
      const m = /^tv_vmc_([1-8])$/.exec(s.key || '');
      if (m) vmixCalls[`VMC${m[1]}_l`] = s.value || '';
    });

    const json = {
      projekt: {
        navn:      projekt.navn,
        undertitel: projekt.undertitel || ''
      },
      ticker_breaking: addTail(tickerBreaking),
      ticker_normal:   addTail(tickerNormal),
      sub_aktiv_slot:  activeSubSlot,
      sub_aktiv_n:     activeSubData ? (activeSubData.navn  || '') : '',
      sub_aktiv_t:     activeSubData ? (activeSubData.titel || '') : '',
      sub_aktiv_nfri:  !!(activeSubData && activeSubData.navn_fri),
      sub_aktiv_tfri:  !!(activeSubData && activeSubData.titel_fri),
      ...subs,
      ...vmixCalls,
      ...tickers
    };

    // Kampe — kun kampdag
    if (projekt.type === 'kampdag') {
      kampeRaw
        .filter(r => r.hold1_lang || r.hold2_lang)
        .forEach(r => {
          const s = r.slot;
          const h1 = r.hold1_kort || r.hold1_lang || '';
          const h2 = r.hold2_kort || r.hold2_lang || '';
          json[`K${s}_h1_L`]  = r.hold1_lang  || '';
          json[`K${s}_h1_K`]  = r.hold1_kort  || '';
          json[`K${s}_h1_S`]  = r.hold1_score || 0;
          json[`K${s}_h2_S`]  = r.hold2_score || 0;
          json[`K${s}_h2_K`]  = r.hold2_kort  || '';
          json[`K${s}_h2_L`]  = r.hold2_lang  || '';
          json[`K${s}_kom`]   = r.kommentator || '';
          json[`K${s}_lok`]   = r.lokation    || '';
          json[`K${s}_vmc`]   = r.vmixcall    || '';
          json[`K${s}_oA`]       = r.on_air             || false;
          json[`K${s}_samf`]     = r.on_air && h1 && h2 ? `${h1} ${r.hold1_score || 0} - ${r.hold2_score || 0} ${h2}` : '';
          json[`K${s}_card_t`]   = r.last_card_type      || '';
          json[`K${s}_card_p`]   = r.last_card_player     || '';
          json[`K${s}_card_min`] = r.last_card_min        || '';
          json[`K${s}_card_tm`]  = r.last_card_team_kort  || '';
          json[`K${s}_status`]   = r.status_short         || '';
          json[`K${s}_elapsed`]  = r.status_elapsed       ?? 0;
        });
    }

    // Credits (rulletekster) + info-bokse — så (agent-)grafik kan hente dem fra samme API.
    json.credits = (creditsRaw || []).map(r => ({ side: r.side, orden: r.orden, titel: r.titel || '', navne: r.navne || '' }));
    // Samlet varighed (sek) fra credits_speed — TV-credits-grafik bruger den som mål for start→slut-tiden.
    const _crSpdRow = settingsRaw.find(r => r.key === 'credits_speed');
    json.credits_sek = _crSpdRow ? (parseFloat(_crSpdRow.value) || 30) : 30;
    // KUN TV: hvornår et kørende credits-rul er slut (fx en Companion-knap, der tæller ned). Kampdag: uændret svar.
    if (projekt.type === 'tv') {
      json.credits_slut = creditsSlut(settingsRaw, json.credits_sek);
      json.credits_slut_hms = json.credits_slut ? hmsCph(json.credits_slut) : '';
    }
    const _infoRow = settingsRaw.find(r => r.key === 'info_bokse');
    let _infoArr = [];
    try { _infoArr = _infoRow && _infoRow.value ? JSON.parse(_infoRow.value) : []; } catch {}
    const _tvInfo = projekt.type === 'tv';
    const _infoNumre = infoNumre(Array.isArray(_infoArr) ? _infoArr : []);
    json.info = Array.isArray(_infoArr)
      ? _infoArr.map((b, i) => Object.assign(
          // KUN TV: boksens faste nummer (info-grafikken og Companion slår op på det). Kampdag: uændret svar.
          _tvInfo ? { nr: _infoNumre[i] } : {},
          { overskrift: b.overskrift || '', indhold: b.indhold || '',
          overskrift_fri: !!b.overskrift_fri, indhold_fri: !!b.indhold_fri,
          sider: (Array.isArray(b.sider) && b.sider.length) ? b.sider : [b.indhold || ''], output: b.output || '' }))
      : [];
    // KUN TV: overskriften pr. fast nummer (I{nr}_o), så en Companion-knap kan vise navnet for sit nummer — som S{n}_n.
    if (_tvInfo) json.info.forEach(b => { json[`I${b.nr}_o`] = b.overskrift; });

    // CDN-cache (Vercel) pr. projekt: Companion poller hvert 5. sek + grafik-loads deler ét DB-svar i
    // stedet for 7 queries pr. kald. SWR serverer cache straks og fornyer i baggrunden. Live-opdatering
    // til panel/master/grafik går via realtime+postMessage (ikke dette endpoint), så de mærker ikke de ~5s.
    res.setHeader('Cache-Control', 'public, s-maxage=5, stale-while-revalidate=30');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json; charset=iso-8859-1');
    const buf = Buffer.from(asciiJson([json]), 'latin1');
    return res.status(200).end(buf);

  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
