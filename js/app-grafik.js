
async function loadKunstomGrafik() {
  if (!aktivProjektId) return;
  try {
    customGrafik = await sbGet('projekt_grafik?projekt_id=eq.' + aktivProjektId + '&order=sort_order');
    _afvSrcOk.grafik = true;
  } catch (e) {
    // Behold den forrige liste og STOP her: en tom fallback ville få afviklingen til at rydde rundown'en og
    // lag-rækkefølgen nedenfor til at smide alle custom-lag ud (og gemme det ved næste ændring).
    _afvSrcOk.grafik = false;
    console.error('[loadKunstomGrafik] kunne ikke hente projektets grafikker:', e);
    if (typeof projektType !== 'undefined' && projektType === 'tv') toast('Kunne ikke hente grafikker — afviklingen er ikke ændret. Genindlæs siden.', 'err');
    return;
  }
  customGrafik.forEach(g => BROADCAST_TRIGGER_KEYS.add(g.trigger_key));
  const validCustomIds = new Set(customGrafik.map(g => 'custom-' + g.id.slice(0, 8)));
  // Fjern udgaaede custom-IDs fra begge lister
  overlayLagOrder = overlayLagOrder.filter(id => !id.startsWith('custom-') || validCustomIds.has(id));
  tickerLagOrder  = tickerLagOrder.filter(id => !id.startsWith('custom-') || validCustomIds.has(id));
  // Tilfoej nye custom-IDs til overlayLagOrder hvis de ikke er i hverken main eller ticker
  customGrafik.forEach(g => {
    const shortId = 'custom-' + g.id.slice(0, 8);
    if (!overlayLagOrder.includes(shortId) && !tickerLagOrder.includes(shortId))
      overlayLagOrder.push(shortId);
  });
}

async function loadMakroer() {
  if (!aktivProjektId) return;
  try {
    makroer = await sbGet('projekt_makroer?projekt_id=eq.' + aktivProjektId + '&order=sort_order');
  } catch { makroer = []; }
}

// ── AFVIKLING-GRUPPER (KUN TV) ────────────────────────────────────────────────
// Samlet grafik-rundown i grupper, gemt som JSON-blob i settings.afvikling_grupper (som info_bokse).
// KUN TV bruger den; kampdag rører den ALDRIG (load no-opper for kampdag → ingen DB-læsning/skrivning).
let afviklingGrupper = [];
// Rundown-UI-state (transient, kun TV, gemmes ikke i DB — overlever re-render via id/ref):
// Rettelse i afviklingen (dobbeltklik): item-id → rettebuffer {ref,type,mode,origMode,c,orig}. Hvor itemet ligger
// (hovedliste/gruppe), slås op ved gem (_afvItemLoc). Intet gemmes før GEM (eller når feltet lukkes med dobbeltklik).
let _afvEdit = new Map();
// Item-id'er, hvis rettelse er ved at blive gemt: et ekstra dobbeltklik/GEM imens starter ikke et gem mere.
const _afvSaving = new Set();
// PRW-knappen i afviklingen: hvilken række (item-id) og hvilken side der vises i PREVIEW nu ('' = ingen).
let _afvPrvKey = '', _afvPrvPage = 0;
let _afvSel = null;               // { grpId, itemId } ANKER-item (sidst klikket; Shift-interval, numpad-fyr, Ctrl+C)
let _afvMultiSel = new Set();     // itemId'er i markeringen (kilde til .selected highlight; flyt/slet flere samlet)
let _afvAnchorId = null;          // fast ende af et interval (Shift-klik / Shift+pil); fokus = _afvSel.itemId
let _afvDragIds = null;           // transient: ordnede ids ved start af et multi-træk
let _afvSelGrp = null;            // id på markeret GRUPPE (klik på gruppe-header) → Ctrl+C kopierer hele gruppen
let _afvClip = null;              // kopieret: {kind:'item',ref,mode} ELLER {kind:'group',navn,items:[{ref,mode}]}
let _afvLastGrp = null;           // seneste gruppe brugeren rørte (mål for Ctrl+V af en grafik)
let _afvSortables = [];           // aktive SortableJS-instanser (destrueres ved re-wire)
let _afvKeyBound = false;         // document-keydown (copy/paste/delete) bindes kun én gang
// GRAFIKKER-listen: en redigerbar, persisteret liste af grafik-enheder (settings.afvikling_pulje), ligesom en
// gruppe. Samme grafik MÅ optræde flere gange (dubletter, hver med egen id + køremåde). Fyrbar direkte.
let afviklingPulje = [];          // [{id, ref, mode}]
let _afvNeedMigrate = false;      // true hvis afvikling_pulje-nøglen manglede → seed fra gammel palet ved 1. render
let _afvMigModes = {};            // (midlertidig) gamle pulje-køremåder til migration
let _afvMigHidden = new Set();    // (midlertidig) gamle "trukket ud"-refs til migration
// Load-sikring: rundown'en må kun synkes (ryd døde refs / tilføj nye / gem) når ALLE kilder er hentet uden fejl.
// Ellers kan én netværksfejl ved load (→ tom pool) slette den gemte rundown i DB hos alle operatører.
// Sættes af loadKunstomGrafik, loadAfviklingGrupper, loadInfoBokse (app-info.js) og init (subs, app-init.js).
var _afvSrcOk = { grafik: false, grupper: false, info: false, subs: false };
// TV: også listen over sub-pladser (tv_subs) skal være hentet — afviklingen tæller kun de pladser (_tvAfviklingPool), så en
// fejlet hentning (reserven 1–15) ellers kunne slette sub 16+ fra afviklingen hos alle.
function _afvSourcesReady() {
  const tvSubsOk = typeof projektType === 'undefined' || projektType !== 'tv' || (typeof _tvSubsOk !== 'undefined' && _tvSubsOk);
  return _afvSrcOk.grafik && _afvSrcOk.grupper && _afvSrcOk.info && _afvSrcOk.subs && tvSubsOk;
}
// Blokér skriv af rundown'en hvis den ikke er indlæst korrekt — ellers overskriver vi DB med en tom fallback.
function _afvCanSave() {
  if (_afvSrcOk.grupper) return true;
  console.warn('[afvikling] gem blokeret: rundown ikke indlæst korrekt');
  toast('Afviklingen er ikke indlæst korrekt — genindlæs siden, før du ændrer den.', 'err');
  return false;
}
// Returnerer true, når listen er gemt (false ved fejl eller blokeret gem) — så en kalder ikke melder "gemt" forkert.
async function saveAfviklingPulje() {
  if (!_afvCanSave()) return false;
  try { await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'afvikling_pulje', value: JSON.stringify(afviklingPulje) }); return true; }
  catch { toast('Fejl ved gem', 'err'); return false; }
}
// Sørg for at hver UDFYLDT grafik er repræsenteret mindst ét sted (GRAFIKKER eller en gruppe): fjern døde refs
// fra GRAFIKKER (grafik tømt) OG fra grupperne (slettet grafik forsvinder automatisk — ingen manuel Delete),
// og tilføj refs der ikke er nogen steder (ny udfyldt grafik → dukker op i GRAFIKKER).
// Returnerer true hvis GRAFIKKER-listen ændrede sig. Grupper gemmes internt (fire-and-forget) hvis de ændres.
// Dubletter i GRAFIKKER bevares.
// alle = puljen med tomme (_tvAfviklingPool(true)): en sub/info-boks, der stadig FINDES, men er tømt, bliver stående i
// sine grupper (nedtonet) — kun slettede fjernes derfra. GRAFIKKER indeholder stadig kun udfyldte.
function _afvSyncPulje(pool, alle) {
  if (!_afvSourcesReady()) return false;   // en kilde fejlede/er ikke hentet → rør intet
  const findes = alle || pool;
  // Sikkerhedsnet: tom pool mens der står grafik i listerne = sandsynligvis ufuldstændig load → rør intet.
  if (!findes.length && (afviklingPulje.length || (afviklingGrupper || []).some(g => (g.items || []).length))) return false;
  const poolRefs = new Set(pool.map(p => p.ref));
  const findesRefs = new Set(findes.map(p => p.ref));
  const before = afviklingPulje.length;
  afviklingPulje = afviklingPulje.filter(it => poolRefs.has(it.ref));   // drop døde refs fra GRAFIKKER
  // Drop også døde refs fra grupperne, så en slettet/tømt grafik bare forsvinder fra afviklingen.
  let _grpChanged = false;
  (afviklingGrupper || []).forEach(g => {
    if (!Array.isArray(g.items)) return;
    const n = g.items.length;
    g.items = g.items.filter(it => findesRefs.has(it.ref));
    if (g.items.length !== n) _grpChanged = true;
  });
  if (_grpChanged) saveAfviklingGrupper();
  const present = new Set(afviklingPulje.map(it => it.ref));
  (afviklingGrupper || []).forEach(g => (g.items || []).forEach(it => present.add(it.ref)));
  pool.forEach(p => { if (!present.has(p.ref)) { afviklingPulje.push({ id: crypto.randomUUID(), ref: p.ref, mode: '' }); present.add(p.ref); } });
  return afviklingPulje.length !== before;
}
async function loadAfviklingGrupper() {
  if (!aktivProjektId) return;
  if (typeof projektType !== 'undefined' && projektType !== 'tv') return;   // kampdag: rør den aldrig
  _afvNeedMigrate = false; _afvMigModes = {}; _afvMigHidden = new Set();
  try {
    const rows = await sbGet('settings?select=key,value&key=in.(afvikling_grupper,afvikling_pulje,afvikling_pulje_modes,afvikling_pulje_hidden)&projekt_id=eq.' + aktivProjektId);
    const grpRow = rows.find(r => r.key === 'afvikling_grupper');
    const plRow  = rows.find(r => r.key === 'afvikling_pulje');
    const v = grpRow && grpRow.value ? JSON.parse(grpRow.value) : [];
    afviklingGrupper = Array.isArray(v) ? v : [];
    if (plRow && plRow.value) {
      try { const pl = JSON.parse(plRow.value); afviklingPulje = Array.isArray(pl) ? pl.filter(it => it && it.ref).map(it => ({ id: it.id || crypto.randomUUID(), ref: it.ref, mode: it.mode || '' })) : []; } catch { afviklingPulje = []; }
    } else {
      // Migration fra den gamle AFLEDTE palet (afvikling_pulje_modes + afvikling_pulje_hidden). Pool-data er måske
      // ikke loadet endnu her → udskyd selve seedingen til 1. render (_tvAfviklingHTML), hvor pool er klar.
      afviklingPulje = []; _afvNeedMigrate = true;
      try { const r = rows.find(x => x.key === 'afvikling_pulje_modes'); const o = r && r.value ? JSON.parse(r.value) : {}; if (o && typeof o === 'object' && !Array.isArray(o)) _afvMigModes = o; } catch {}
      try { const r = rows.find(x => x.key === 'afvikling_pulje_hidden'); const a = r && r.value ? JSON.parse(r.value) : []; if (Array.isArray(a)) _afvMigHidden = new Set(a); } catch {}
    }
    _afvSrcOk.grupper = true;
  } catch (e) {
    // Behold det vi har i hukommelsen; gem er blokeret (_afvCanSave) så en tom fallback aldrig skrives til DB.
    _afvSrcOk.grupper = false; _afvNeedMigrate = false;
    console.error('[loadAfviklingGrupper] kunne ikke hente afviklingen:', e);
    toast('Kunne ikke hente afviklingen — genindlæs siden.', 'err');
    return;
  }
  if (!afviklingGrupper.length) afviklingGrupper = [{ id: crypto.randomUUID(), navn: 'Afvikling', sort_order: 0, items: [] }];
}
// Returnerer true, når grupperne er gemt (false ved fejl eller blokeret gem).
async function saveAfviklingGrupper(okMsg) {
  if (!_afvCanSave()) return false;
  try {
    await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'afvikling_grupper', value: JSON.stringify(afviklingGrupper) });
    if (okMsg) toast(okMsg, 'ok');
    return true;
  } catch { toast('Fejl ved gem', 'err'); return false; }
}

async function loadAfviklingslister() {
  if (!aktivProjektId) return;
  try {
    afviklingslister = await sbGet('projekt_afviklingslister?projekt_id=eq.' + aktivProjektId + '&order=sort_order');
  } catch { afviklingslister = []; }
  // Sikr mindst én liste findes (fx nyt projekt uden migrering)
  if (!afviklingslister.length) {
    try {
      const id = crypto.randomUUID();
      await sbPost('projekt_afviklingslister', { id, projekt_id: aktivProjektId, navn: 'Afvikling 1', sort_order: 0 });
      afviklingslister = [{ id, projekt_id: aktivProjektId, navn: 'Afvikling 1', sort_order: 0 }];
    } catch {}
  }
  // Vælg aktiv liste: gemt valg pr. browser (localStorage — så flere operatører
  // på samme projekt ikke overskriver hinandens valg), ellers første liste.
  if (!aktivListeId || !afviklingslister.some(l => l.id === aktivListeId)) {
    let saved = null;
    try { saved = localStorage.getItem('vmix_aktivliste_' + aktivProjektId); } catch {}
    aktivListeId = (saved && afviklingslister.some(l => l.id === saved)) ? saved : (afviklingslister[0]?.id || null);
  }
}

function _setAktivListe(id) {
  aktivListeId = id;
  try { localStorage.setItem('vmix_aktivliste_' + aktivProjektId, id); } catch {}
  renderGrafik();
}

async function createAfviklingsliste() {
  const navn = (prompt('Navn på ny afviklingsliste:') || '').trim();
  if (!navn) return;
  const id = crypto.randomUUID();
  const sort_order = afviklingslister.length ? Math.max(...afviklingslister.map(l => l.sort_order || 0)) + 1 : 0;
  try {
    await sbPost('projekt_afviklingslister', { id, projekt_id: aktivProjektId, navn, sort_order });
    await loadAfviklingslister();
    await _setAktivListe(id);
    toast('Liste oprettet', 'ok');
  } catch { toast('Kunne ikke oprette liste — er migrationen kørt i Supabase?', 'err'); }
}

async function renameAktivListe() {
  const l = afviklingslister.find(x => x.id === aktivListeId);
  if (!l) return;
  const navn = (prompt('Nyt navn til listen:', l.navn) || '').trim();
  if (!navn || navn === l.navn) return;
  try {
    await sbPatch('projekt_afviklingslister?id=eq.' + aktivListeId, { navn });
    await loadAfviklingslister();
    renderGrafik();
    toast('Liste omdøbt', 'ok');
  } catch { toast('Kunne ikke omdøbe', 'err'); }
}

async function deleteAktivListe() {
  if (afviklingslister.length <= 1) { toast('Kan ikke slette den sidste liste', 'err'); return; }
  const l = afviklingslister.find(x => x.id === aktivListeId);
  if (!l) return;
  const fallback = afviklingslister.find(x => x.id !== aktivListeId);
  const antal = makroer.filter(m => m.liste_id === aktivListeId).length;
  if (!confirm(`Slet listen "${l.navn}"?` + (antal ? `\n${antal} makro(er) flyttes til "${fallback.navn}".` : ''))) return;
  try {
    if (antal) await sbPatch('projekt_makroer?liste_id=eq.' + aktivListeId, { liste_id: fallback.id });
    await sbDelete('projekt_afviklingslister?id=eq.' + aktivListeId);
    aktivListeId = fallback.id;
    await Promise.all([loadAfviklingslister(), loadMakroer()]);
    await _setAktivListe(fallback.id);
    toast('Liste slettet', 'ok');
  } catch { toast('Kunne ikke slette', 'err'); }
}

async function _fireOneHandling(h, slotOverride) {
  if (h.key === 'lt_trigger') {
    const raw = slotOverride || (h.value === 'vmixcall' ? 'v' + (h.slot || '') : (h.slot || ''));
    const isVmix = raw.startsWith('v');
    const slotNum = isVmix ? raw.slice(1) : raw;
    const triggerVal = isVmix ? 'vmixcall' : (raw ? 'in' : h.value);
    if (slotNum) {
      await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_slot', value: slotNum });
      grafiktState['lt_slot'] = slotNum;
    }
    await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_trigger', value: triggerVal, slot: slotNum || undefined });
    grafiktState['lt_trigger'] = triggerVal;
    return;
  }
  if (h.key === 'komm_alle') {
    // Samme betydning som ALLE PÅ/AF-knapperne og serverens komm_alle (api/trigger): sæt OGSÅ master-kontakten
    // (komm_master). Før satte makroen kun boksene → master blev stående 'off', så en kamp der kom ON AIR
    // igen fik ikke sin kommentator-boks tilbage (syncKommBoks er gatet af _kommPaaMode).
    const kommKeys = KOMM_BOKSE.map(k => k.triggerKey);
    if (h.value === 'out') {
      _kommPaaMode = false;
      kommKeys.forEach(k => { grafiktState[k] = 'out'; });
      await Promise.all([
        sbUpsert('settings', { projekt_id: aktivProjektId, key: 'komm_master', value: 'off' }),
        ...kommKeys.map(k => sbUpsert('settings', { projekt_id: aktivProjektId, key: k, value: 'out' }))
      ]);
    } else {
      _kommPaaMode = true;
      let activeSlots = [];
      try {
        const rows = await sbGet('kampe?projekt_id=eq.' + aktivProjektId + '&on_air=eq.true&select=slot');
        activeSlots = rows.map(r => r.slot).filter(s => s >= 1 && s <= 6);
      } catch {}
      const onKeys = activeSlots.map(s => `Komm_score_K-${s}`);
      onKeys.forEach(k => { grafiktState[k] = 'in'; });
      await Promise.all([
        sbUpsert('settings', { projekt_id: aktivProjektId, key: 'komm_master', value: 'on' }),
        ...onKeys.map(k => sbUpsert('settings', { projekt_id: aktivProjektId, key: k, value: 'in' }))
      ]);
    }
    return;
  }
  // TV sub-grafik: sæt active_sub FØR trigger (parallel til kampdag's lt_slot) så grafikken henter
  // /api/vmix og viser den valgte sub. slotOverride (valgt ved afvikling) vinder over makroens faste
  // plads; er ingen af dem sat, trigges blot grafikken (viser nuværende active_sub). 'out' springer
  // active_sub over.
  if (_isTvSubTrigger(h.key)) {
    const eff = slotOverride || h.slot || '';
    if (h.value !== 'out' && eff) {
      await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'active_sub', value: String(eff) });
      grafiktState['active_sub'] = String(eff);
      if (typeof activeSubSlot !== 'undefined') activeSubSlot = parseInt(eff) || 0;
    }
    // Send pladsen MED triggeren (som info-trinnet og det enkelte IN-klik) → broadcast bærer slot, så
    // master kalder runAnimationIN(slot) og de-dupper på værdi+plads. Uden slot ser master value='in'+
    // slot='' hver gang og springer efterfølgende subs over → viser samme sub hele makroen igennem.
    await sbUpsert('settings', { projekt_id: aktivProjektId, key: h.key, value: h.value, slot: (h.value !== 'out' && eff) ? String(eff) : undefined });
    grafiktState[h.key] = h.value;
    return;
  }
  // TV info-grafik: send boks-nummeret MED triggeren (slot) → master kalder runAnimationIN(slot) → viser
  // netop den boks. slotOverride (valgt ved afvikling) vinder; 'out' sender ingen slot.
  if (_isTvInfoTrigger(h.key)) {
    // value 'step' = ét-tryks-afvikling: beregn næste trin (off→side1→…→ud) ud fra panelets tilstand
    // og fyr det. slotOverride/h.slot angiver BOKSEN (sider walkes automatisk).
    if (h.value === 'step') {
      const trigLive = (grafiktState[h.key] || 'out') !== 'out';
      const [curBox, curPageRaw] = String(grafiktState['_info_slot'] || '').split('.');
      const curPage = parseInt(curPageRaw || '1', 10) || 1;
      // Boks: valgt plads (dropdown/makro) vinder; ellers fortsæt den boks der kører (eller sidst kørte).
      // Afviklings-dropdownen nulstilles ved re-render efter hvert tryk, så uden dette fallback ville 2.
      // tryk have tom plads → intet ske. (Panel-step-knappen genberegner selv og var derfor upåvirket.)
      let box = String(slotOverride || h.slot || '').split('.')[0];
      if (!box) box = String(curBox || '');
      if (!box) return;
      const boxLive = trigLive && String(curBox) === String(box);
      const bb = (typeof infoBokse !== 'undefined' ? infoBokse : []).find((b, i) => b && String(b.nr || i + 1) === String(parseInt(box)));   // fast nummer
      const _sider = (bb && Array.isArray(bb.sider) && bb.sider.length) ? bb.sider : [(bb && bb.indhold) || ''];
      const total = _sider.filter((s, i) => i === 0 || (s || '').trim()).length;
      let val, slot;
      if (!boxLive) { val = 'in'; slot = String(box); }
      else if (curPage < total) { val = 'in'; slot = `${box}.${curPage + 1}`; }
      else { val = 'out'; slot = ''; }
      _setInfoLive(val === 'in' ? slot : '');   // delt state (panel + Companion)
      grafiktState[h.key] = val;
      await sbUpsert('settings', { projekt_id: aktivProjektId, key: h.key, value: val, slot: (val === 'in' && slot) ? slot : undefined });
      return;
    }
    const eff = slotOverride || h.slot || '';
    _setInfoLive(h.value !== 'out' ? eff : '');  // delt state (panel + Companion)
    await sbUpsert('settings', { projekt_id: aktivProjektId, key: h.key, value: h.value, slot: (h.value !== 'out' && eff) ? String(eff) : undefined });
    grafiktState[h.key] = h.value;
    return;
  }
  // Credits IN i en makro (KUN TV — credit-grafik findes kun dér): starttid til nedtællingen.
  if (h.value === 'in' && typeof _crIsCreditTrig === 'function' && _crIsCreditTrig(h.key))
    _crMarkStart(h.key, (grafiktState[h.key] || 'out') !== 'out');
  _ahMark(h.key, h.value);   // egen grafik med auto-skjul (fx konfetti): nedtælling i afviklingen
  await sbUpsert('settings', { projekt_id: aktivProjektId, key: h.key, value: h.value });
  grafiktState[h.key] = h.value;
}

async function fireMakro(id, slotOverride = '') {
  const m = makroer.find(x => x.id === id);
  if (!m || !m.handlinger?.length) return;
  try {
    // Gruppér handlinger: wait/alle_af er separatorer — øvrige kører simultant med Promise.all
    const groups = [];
    let cur = [];
    for (const h of m.handlinger) {
      if (h.key === 'wait' || h.key === 'alle_af') {
        if (cur.length) { groups.push(cur); cur = []; }
        groups.push([h]);
      } else { cur.push(h); }
    }
    if (cur.length) groups.push(cur);

    for (const grp of groups) {
      const h0 = grp[0];
      if (h0.key === 'wait') {
        await new Promise(r => setTimeout(r, parseFloat(h0.value) * 1000));
        continue;
      }
      if (h0.key === 'alle_af') {
        const allKeys = [...OVERLAY_GRAPHICS.map(og => og.triggerKey).filter(Boolean), 'score_breaking_trigger'];
        const customKeys = customGrafik.map(g => g.trigger_key);
        OVERLAY_GRAPHICS.forEach(og => { grafiktState[og.triggerKey] = 'out'; });
        grafiktState['score_breaking_trigger'] = 'out';
        customKeys.forEach(k => { grafiktState[k] = 'out'; });
        grafiktState['lt_slot'] = '';
        await Promise.all([
          ...allKeys.map(key => sbUpsert('settings', { projekt_id: aktivProjektId, key, value: 'out' })),
          ...customKeys.map(key => sbUpsert('settings', { projekt_id: aktivProjektId, key, value: 'out' })),
          sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_slot', value: '' }),
        ]);
        continue;
      }
      // Kør alle trin i gruppen simultant
      await Promise.all(grp.map(h => _fireOneHandling(h, slotOverride)));
    }
    renderGrafik();
    toast(m.label + ' kørt', 'ok');
  } catch { toast('Fejl ved makro', 'err'); }
}

async function refreshGrafiktState() {
  const customKeys = customGrafik.map(g => g.trigger_key);
  // Selvafsluttende custom-grafik (credits/auto-skjul) står stadig 'in' i DB efter den er færdig. Vis den som af,
  // medmindre panelet selv ved at den kører lige nu (grafiktState 'in' fra denne session — slukkes af 'grafik_done').
  const _selfEnd = new Set((customGrafik || []).filter(g => g.kategori === 'credit' || (g.auto_hide_seconds || 0) > 0).map(g => g.trigger_key));
  const kommKeys = KOMM_BOKSE.map(k => k.triggerKey);
  const infoKeys = (infoBokse || []).map(b => 'info_' + b.id);
  // KUN TV: credits-starttiden (nedtælling) — og et credits-rul, der stadig kører efter tiden, vises som live
  // (panelet genindlæst midt i rullet), selv om det ikke er sat IN fra denne session.
  const _crTv = typeof projektType !== 'undefined' && projektType === 'tv' && typeof _crStillRolling === 'function';
  // KUN TV: afstemningernes navne/procenter/trin (settings 'afst:<trigger_key>').
  const _afstKeys = (typeof projektType !== 'undefined' && projektType === 'tv')
    ? (customGrafik || []).filter(g => g.kategori === 'afstemning').map(g => 'afst:' + g.trigger_key) : [];
  // KUN TV: vinder-subbernes overskrift + navn (settings 'vind:<trigger_key>').
  const _vindKeys = (typeof projektType !== 'undefined' && projektType === 'tv')
    ? (customGrafik || []).filter(g => g.kategori === 'vinder').map(g => 'vind:' + g.trigger_key) : [];
  const keys = [...OVERLAY_GRAPHICS.map(g => g.triggerKey).filter(Boolean), ...customKeys, ...kommKeys, ...infoKeys, 'lt_slot', 'score_breaking_trigger', 'overlay_lag_order', 'ticker_lag_order', 'lineup_slots', 'grafik_overlay_map', 'info_live', ...(_crTv ? ['credits_start'] : []), ..._afstKeys, ..._vindKeys].join(',');
  try {
    const rows = await sbGet('settings?select=key,value&key=in.(' + keys + ')&projekt_id=eq.' + aktivProjektId);
    if (_crTv) { const _csr = rows.find(r => r.key === 'credits_start'); if (_csr) _crSetStartFromDb(_csr.value); }
    rows.forEach(r => {
      if (r.key === 'ticker_lag_order') {
        tickerLagOrder = r.value ? r.value.split(',').map(s => s.trim()).filter(Boolean) : [...DEFAULT_TICKER_SUB_ORDER];
        DEFAULT_TICKER_SUB_ORDER.forEach(id => { if (!tickerLagOrder.includes(id)) tickerLagOrder.push(id); });
      } else if (r.key === 'overlay_lag_order') {
        if (r.value) overlayLagOrder = r.value.split(',').map(s => s.trim()).filter(Boolean);
      } else if (r.key === 'lineup_slots') {
        try { lineupSlots = JSON.parse(r.value); } catch { lineupSlots = {}; }
      } else if (r.key === 'grafik_overlay_map') {
        try { grafikOverlayMap = JSON.parse(r.value); } catch { grafikOverlayMap = {}; }
      } else if (r.key === 'info_live') {
        // Delt info-afviklings-state: afspejl hvilken boks.side der kører, så panel-step viser rigtigt trin.
        grafiktState['_info_slot'] = r.value || '';
      } else if (r.key === 'credits_start') {
        // (TV-nedtælling — læst ovenfor)
      } else if (r.key.indexOf('afst:') === 0) {
        _afstSetFraDb(r.key.slice(5), r.value);   // afstemning (KUN TV — nøglen hentes kun der)
      } else if (r.key.indexOf('vind:') === 0) {
        _vindSetFraDb(r.key.slice(5), r.value);   // vinder (KUN TV — nøglen hentes kun der)
      } else if (r.value === 'in' && _selfEnd.has(r.key) && grafiktState[r.key] !== 'in' && !(_crTv && _crStillRolling(r.key))) {
        grafiktState[r.key] = 'out';
      } else {
        grafiktState[r.key] = r.value;
      }
    });
    // Synk custom-grafik ind i lag-ordenen (overlay_lag_order er lige reloadet fra DB)
    const _valid = new Set((customGrafik || []).map(g => 'custom-' + g.id.slice(0, 8)));
    overlayLagOrder = overlayLagOrder.filter(id => !id.startsWith('custom-') || _valid.has(id));
    tickerLagOrder  = tickerLagOrder.filter(id => !id.startsWith('custom-') || _valid.has(id));
    (customGrafik || []).forEach(g => {
      const sid = 'custom-' + g.id.slice(0, 8);
      if (!overlayLagOrder.includes(sid) && !tickerLagOrder.includes(sid)) overlayLagOrder.push(sid);
    });
    // Engangs-flad-gøring af lag-ordenen (idempotent — se _migrateLagOrderToFlat)
    if (typeof _migrateLagOrderToFlat === 'function') _migrateLagOrderToFlat();
  } catch {}
  renderGrafik();
}

// Delt info-afviklings-state: hvilken "boks.side" kører nu. Skrives som settings.info_live så BÅDE
// panelet og Companion (/api/trigger value=step) deler ÉN sandhed og ikke kommer ud af sync. slot=''
// = info er af. Kun relevant for TV-info; kampdag rører den aldrig.
function _setInfoLive(slot) {
  grafiktState['_info_slot'] = String(slot || '');
  sbUpsert('settings', { projekt_id: aktivProjektId, key: 'info_live', value: String(slot || '') }).catch(() => {});
}

// ── Afstemning (KUN TV): 6 deltagere med procent, afsløres trin for trin ──────────────────────────────────────
// Data pr. grafik i settings 'afst:<trigger_key>' = {titel, d:[{navn,pct}×6], trin}. trin = det sidst viste trin
// (0 = navnene, k = deltager k's bar) — så IN efter OUT fortsætter, hvor den slap. Trin + data sendes til grafikken
// i broadcast'ens slot ("afst|<trin>|<data>"), så overlayet ikke skal hente noget.
const AFST_MAX = 6;
let afstemData = {};   // trigger_key → {titel, d, trin}
function _afstTom() { return { titel: 'Afstemning', d: Array.from({ length: AFST_MAX }, () => ({ navn: '', pct: '' })), trin: 0 }; }
function _afstNorm(v) {
  const t = _afstTom();
  if (!v || typeof v !== 'object') return t;
  if (typeof v.titel === 'string') t.titel = v.titel;
  (Array.isArray(v.d) ? v.d : []).slice(0, AFST_MAX).forEach((r, i) => {
    t.d[i] = { navn: String((r && r.navn) || ''), pct: (r && r.pct != null) ? String(r.pct) : '' };
  });
  t.trin = Math.max(0, parseInt(v.trin, 10) || 0);
  return t;
}
function _afstData(trig) { if (!afstemData[trig]) afstemData[trig] = _afstTom(); return afstemData[trig]; }
function _afstSetFraDb(trig, value) { let v = null; try { v = JSON.parse(value || 'null'); } catch (e) {} afstemData[trig] = _afstNorm(v); }
function _afstDeltagere(a) { return (a.d || []).filter(r => (r.navn || '').trim()); }
function _afstN(a) { return _afstDeltagere(a).length; }
// Sidste trin: én pr. deltager + sorteringen (top 3 op / bund 3 ned), når der er mindst 2 deltagere.
function _afstSidste(a) { const n = _afstN(a); return n >= 2 ? n + 1 : n; }
// Procent som tal (komma eller punktum; tomt/ugyldigt = 0) og i alt — der må højst fordeles 100 %.
function _afstPct(x) { const v = parseFloat(String(x == null ? '' : x).replace(',', '.')); return isFinite(v) && v > 0 ? v : 0; }
function _afstSum(d) { return Math.round((d || []).reduce((s, r) => s + _afstPct(r && r.pct), 0) * 10) / 10; }
function _afstFmt(v) { v = Math.round(v * 10) / 10; return Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ','); }
function _afstRestTxt(d) { return 'Tilbage: ' + _afstFmt(Math.max(0, 100 - _afstSum(d))) + ' %'; }
function _afstSlot(a, trin) {
  const d = _afstDeltagere(a).map(r => [r.navn.trim(), r.pct]);
  return 'afst|' + Math.max(0, Math.min(trin, _afstSidste(a))) + '|' + encodeURIComponent(JSON.stringify({ t: a.titel || '', d }));
}
async function _afstGem(trig) {
  const a = _afstData(trig);
  await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'afst:' + trig, value: JSON.stringify(a) });
}
// > IN / Numpad +: ude → kom på med det gemte trin (fortsætter); inde → næste trin (efter sidste: intet).
async function _afstFire(p) {
  const a = _afstData(p.trig), n = _afstSidste(a);
  let trin = Math.min(a.trin || 0, n);
  if (_afvItemLive(p)) { if (trin >= n) return; trin++; }
  a.trin = trin;
  await _fireRaw({ ...p, slot: _afstSlot(a, trin) }, false);
  _debouncedRenderGrafik();
  try { await _afstGem(p.trig); } catch (e) { toast('Fejl ved gem af afstemningens trin', 'err'); }
}

// ── Vinder (KUN TV): guld-sub med overskrift + navn ───────────────────────────────────────────────────────────
// Data pr. grafik i settings 'vind:<trigger_key>' = {o, n}. Teksten sendes til grafikken i broadcast'ens slot
// ("vind|<data>"), så overlayet ikke skal hente noget — samme vej som afstemningen.
let vinderData = {};   // trigger_key → {o, n}
function _vindTom() { return { o: 'Vinder', n: '' }; }
function _vindNorm(v) {
  const t = _vindTom();
  if (!v || typeof v !== 'object') return t;
  if (typeof v.o === 'string') t.o = v.o;
  if (typeof v.n === 'string') t.n = v.n;
  return t;
}
function _vindData(trig) { if (!vinderData[trig]) vinderData[trig] = _vindTom(); return vinderData[trig]; }
function _vindSetFraDb(trig, value) { let v = null; try { v = JSON.parse(value || 'null'); } catch (e) {} vinderData[trig] = _vindNorm(v); }
function _vindSlot(v) { return 'vind|' + encodeURIComponent(JSON.stringify({ o: ((v && v.o) || '').trim(), n: ((v && v.n) || '').trim() })); }
// PRW: rettebufferen (c), mens blokken er åben — ellers det gemte.
function _vindPrvSlot(p, c) { return _vindSlot(c && ('o' in c) ? c : _vindData(p.trig)); }
async function _vindGem(trig) {
  await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'vind:' + trig, value: JSON.stringify(_vindData(trig)) });
}

// ── Nedtælling for egne grafikker med auto-skjul (KUN TV), fx konfetti ────────────────────────────────────────
// Rækken i AFVIKLING viser den samlede tid ("Grafik · 0:30") og tæller ned, mens grafikken kører — som credits.
// Intet skrives i databasen: hvert panel noterer selv starttiden, når grafikken går IN (eget tryk, makro, eller
// Companion/andet panel via realtime). Felterne opdateres af credits' fælles ticker (_crUpdateTimers, app-credits.js).
const _ahStart = {};   // trigger_key → starttid (ms)
function _ahSek(trig) {
  if (typeof projektType === 'undefined' || projektType !== 'tv') return 0;
  const g = (customGrafik || []).find(x => x.trigger_key === trig);
  if (!g || ['credit', 'sub', 'info'].includes(g.kategori)) return 0;
  return g.auto_hide_seconds > 0 ? Number(g.auto_hide_seconds) : 0;
}
// IN: ny starttid — men ikke, hvis den allerede kører (et ekstra IN genstarter ikke grafikken; overlayet ignorerer
// det, indtil auto-skjul har nulstillet det efter sek + 0,25 s). OUT: ryd.
function _ahMark(key, value) {
  const sek = _ahSek(key); if (!sek) return;
  if (value === 'out') { delete _ahStart[key]; return; }
  if (value !== 'in') return;
  const s = _ahStart[key];
  if (!s || Date.now() - s > sek * 1000 + 250) _ahStart[key] = Date.now();
}
function _ahTimerHTML(trig) {
  return `<span class="afv-cr-tid" data-ah-trig="${esc(trig)}">${_crFmt(_ahSek(trig))}</span>`;
}
// Opdatér afviklingens tids-felter for disse grafikker (kaldes af _crUpdateTimers). Returnerer true, hvis én kører.
function _ahUpdate() {
  let anyLive = false;
  document.querySelectorAll('.afv-cr-tid[data-ah-trig]').forEach(el => {
    const trig = el.dataset.ahTrig, sek = _ahSek(trig);
    const live = sek > 0 && (grafiktState[trig] || 'out') !== 'out';
    if (!live) delete _ahStart[trig];
    else if (!_ahStart[trig]) _ahStart[trig] = Date.now();   // IN kom, mens rækken ikke var tegnet
    const rem = live ? _ahStart[trig] + sek * 1000 - Date.now() : null;
    el.classList.toggle('live', live);
    el.classList.toggle('slut', live && rem <= 10000);
    el.textContent = _crFmt(Math.ceil((live ? Math.max(0, rem) : sek * 1000) / 1000));
    if (!live) return;
    anyLive = true;
    // Intet "færdig" fra overlayet 3 s efter 0:00 (fx uden vMix): vis den som AF, som grafik_done ville.
    if (rem < -3000) {
      grafiktState[trig] = 'out'; delete _ahStart[trig];
      if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
    }
  });
  return anyLive;
}

async function setGrafiktTrigger(triggerKey, value) {
  _ahMark(triggerKey, value);
  grafiktState[triggerKey] = value;
  // Info-OUT (den generiske OUT-knap) skal også nulstille den delte side-state.
  if (value === 'out' && _isTvInfoTrigger(triggerKey)) _setInfoLive('');
  _debouncedRenderGrafik();
  try {
    await sbUpsert('settings', { projekt_id: aktivProjektId, key: triggerKey, value });
  } catch { toast('Fejl ved trigger', 'err'); }
}

// Vis/skjul komm-boks for en kamp-slot ud fra on-air, gatet af master-kontakten.
// Kaldes fra toggleOnAir og saveKamp (NULSTIL) (lokal handling) og applyKampRow (ændring fra andet panel).
// On air → vis KUN hvis master (KOMM PÅ) er på. Off air → send ALTID OUT: grafiktState hentes først når
// GRAFIK-fanen åbnes, så efter F5 tror panelet fejlagtigt at boksen er af og sendte aldrig OUT → boksen
// blev stående. Ekstra OUT er ufarligt (secondary ignorerer OUT til en skjult boks).
function syncKommBoks(slot, onAir) {
  const boks = KOMM_BOKSE.find(k => k.slot === slot);
  if (!boks) return;
  const cur = grafiktState[boks.triggerKey] || 'out';
  if (onAir) {
    if (_kommPaaMode && cur === 'out') setGrafiktTrigger(boks.triggerKey, 'in');
  } else {
    setGrafiktTrigger(boks.triggerKey, 'out');
  }
}

async function setBuiltinGrafikTarget(grafId, target) {
  grafikOverlayMap = { ...grafikOverlayMap, [grafId]: target };
  try {
    await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'grafik_overlay_map', value: JSON.stringify(grafikOverlayMap) });
    toast('Overlay-vindue opdateret', 'ok');
  } catch { toast('Fejl ved gem', 'err'); }
  renderGrafikOps();
}

async function saveOverlayLagOrder() {
  try {
    await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'overlay_lag_order', value: overlayLagOrder.join(',') });
  } catch { toast('Fejl ved lag-gem', 'err'); }
}


// ── GRAFIK TAB ────────────────────────────────────────────────
async function fetchLineupDataForGrafik() {
  const enetIds = kampe.filter(k => k.enetpulseId).map(k => k.enetpulseId);
  if (!enetIds.length) return;
  try {
    const data = await apiFetch('/api/enetpulse?ids=' + enetIds.join(',')).then(r => r.json());
    (data.matches || []).forEach(m => {
      if (!m.id || m.error) return;
      const k = kampe.find(k2 => String(k2.enetpulseId) === String(m.id));
      if (k) {
        if (k.hold1Lang) m.home = k.hold1Lang;
        if (k.hold2Lang) m.away = k.hold2Lang;
      }
      liveMatchData.set(String(m.id), m);
    });
  } catch {}
  renderGrafik();
}

function renderGrafik() {
  const container = document.getElementById('grafikList');
  if (!container) return;
  // TV-projekter får en isoleret afviklings-menu (custom-grafik + info-bokse), så kampdag-
  // logikken nedenfor forbliver urørt.
  if (typeof projektType !== 'undefined' && projektType === 'tv') { renderGrafikTV(container); return; }

  const origin = window.location.origin;
  const pid    = aktivProjektId;

  // Find aktivt grafik-objekt
  let g = OVERLAY_GRAPHICS.find(x => x.id === grafiktActiveSubTab);
  const isCustomEmbedTab = grafiktActiveSubTab.startsWith('custom-');
  if (!g && grafiktActiveSubTab !== 'afvikling' && !isCustomEmbedTab) { grafiktActiveSubTab = OVERLAY_GRAPHICS[0].id; g = OVERLAY_GRAPHICS[0]; }
  const isAfvikling = grafiktActiveSubTab === 'afvikling';
  const customEmbedActive = (customGrafik || []).find(x => 'custom-' + x.trigger_key === grafiktActiveSubTab && x.overlay_mode === 'embed');
  if (isCustomEmbedTab && !customEmbedActive) { grafiktActiveSubTab = OVERLAY_GRAPHICS[0].id; g = OVERLAY_GRAPHICS[0]; }

  // ── SUB-TABS ────────────────────────────────────────────────────
  const embedCustomTabs = (customGrafik || []).filter(cg => cg.overlay_mode === 'embed').map(cg => {
    const isActive = grafiktActiveSubTab === 'custom-' + cg.trigger_key;
    const isLive = (grafiktState[cg.trigger_key] || 'out') !== 'out';
    const dot = isLive ? `<span class="grafik-v2-onair"></span>` : '';
    return `<button class="grafik-v2-tab${isActive ? ' active' : ''}" data-gtab="custom-${cg.trigger_key}" style="--tab-color:${cg.color || '#888'}">${esc(cg.label.toUpperCase())}${dot}</button>`;
  }).join('');
  const subTabsHTML = OVERLAY_GRAPHICS.filter(og => !og.subOf).map(og => {
    const isActive = og.id === grafiktActiveSubTab;
    let isOnAir;
    if (og.type === 'lineup') {
      isOnAir = (grafiktState[og.triggerKey] || 'out') !== 'out' || lineupOnAirMatchId !== null;
    } else if (og.type === 'ticker') {
      // dot hvis ticker ELLER breaking ELLER score ELLER custom-i-ticker er live
      const customTickerLive = tickerLagOrder.some(id => {
        if (!id.startsWith('custom-')) return false;
        const cg = customGrafik.find(g => 'custom-' + g.id.slice(0, 8) === id);
        return cg && (grafiktState[cg.trigger_key] || 'out') !== 'out';
      });
      isOnAir = (grafiktState[og.triggerKey] || 'out') !== 'out' ||
                (grafiktState['breaking_trigger'] || 'out') !== 'out' ||
                (grafiktState['score_trigger'] || 'out') !== 'out' ||
                (grafiktState['live_boks_trigger'] || 'out') !== 'out' ||
                customTickerLive;
    } else {
      isOnAir = og.triggerKey ? (grafiktState[og.triggerKey] || 'out') !== 'out' : false;
    }
    const dot = isOnAir ? `<span class="grafik-v2-onair"></span>` : '';
    return `<button class="grafik-v2-tab${isActive ? ' active' : ''}" data-gtab="${og.id}" style="--tab-color:${og.color}">${og.label.toUpperCase()}${dot}</button>`;
  }).join('') + embedCustomTabs + `<button class="grafik-v2-tab${isAfvikling ? ' active' : ''}" data-gtab="afvikling" style="--tab-color:#ff8c00">AFVIKLING</button>`;

  // ── AKTIVT TAB INDHOLD ──────────────────────────────────────────
  const val    = g ? grafiktState[g.triggerKey] || 'out' : 'out';
  const isLive = val !== 'out';

  const liveBadge = isLive
    ? `<span class="credits-live-badge visible" style="font-size:10px;gap:4px;"><span class="credits-live-dot"></span>${
        g.type === 'lineup' ? (val === 'home' ? 'HJEM' : 'UDE') : 'LIVE'
      }</span>`
    : '';

  const overlayUrl       = g ? `${origin}/${g.file}?p=${pid}` : '';
  const combinedUrl      = `${origin}/master.html?p=${pid}`;
  const previewIframeUrl = g ? `${origin}/${g.file}?p=${pid}&preview=1` : '';

  let contentHTML = '';

  if (g && g.type === 'lt') {
    const activeLtSlot = grafiktState['lt_slot'] || '';
    const activeLtTrig = grafiktState['lt_trigger'] || 'out';
    const ltSubMode    = activeLtTrig === 'in' || activeLtTrig === 'update';
    const ltVmixMode   = activeLtTrig === 'vmixcall';
    const subRows = subs.map((s, i) => {
      if (!s.navn && !s.titel) return '';
      const slot     = i + 1;
      const slotAct  = ltSubMode && String(activeLtSlot) === String(slot);
      const subMakro = makroer.find(m =>
        m.handlinger?.some(h => h.key === 'lt_trigger' && String(h.slot) === String(slot))
      );
      const makroBtn = subMakro
        ? `<button class="${(subMakro.handlinger || []).some(h => h.key !== 'wait' && h.key !== 'alle_af' && h.value !== 'out') ? 'grafik-btn-in' : 'grafik-btn-out'} makro-sub-fire-btn" data-makro-id="${subMakro.id}"
             title="${esc(subMakro.label)}">▶</button>`
        : `<button class="grafik-btn-prw makro-sub-add-btn" data-slot="${slot}"
             title="Opret makro for denne sub">＋</button>`;
      return `<div class="grafik-block" style="--g-color:${g.color}">
        <span class="grafik-block-num">${slot}</span>
        <div class="grafik-block-info">
          <span class="grafik-block-name${!s.navn ? ' muted' : ''}">${s.navn || '—'}</span>
          ${s.titel ? `<span class="grafik-block-sub">${s.titel}</span>` : ''}
        </div>
        <div class="grafik-block-actions">
          ${makroBtn}
          <button class="grafik-btn-prw${grafiktActivePrvKey === 'lt-'+slot ? ' active' : ''}" data-prv-type="lt" data-prv-slot="${slot}" data-prv-id="lt-${slot}">PRW</button>
          <button class="grafik-btn-out" data-trig="${g.triggerKey}" data-val="out"${!slotAct ? ' disabled' : ''}>&lt; OUT</button>
          <button class="grafik-btn-in${slotAct ? ' on' : ''} grafik-lt-paa" data-slot="${slot}">&gt; IN</button>
        </div>
      </div>`;
    }).filter(Boolean).join('');
    const vmixRows = vmixCalls.map((c, i) => {
      if (!c.navn) return '';
      const slot    = i + 1;
      const vmixAct = ltVmixMode && String(activeLtSlot) === String(slot);
      return `<div class="grafik-block" style="--g-color:#a855f7">
        <span class="grafik-block-num">${slot}</span>
        <div class="grafik-block-info">
          <span class="grafik-block-name">${esc(c.navn) || '—'}</span>
          ${c.titel ? `<span class="grafik-block-sub">${esc(c.titel)}</span>` : ''}
        </div>
        <div class="grafik-block-actions">
          <button class="grafik-btn-prw${grafiktActivePrvKey === 'vmc-'+slot ? ' active' : ''}" data-prv-type="vmixcall" data-prv-slot="${slot}" data-prv-id="vmc-${slot}">PRW</button>
          <button class="grafik-btn-out grafik-vmix-out-btn" data-idx="${i}"${!vmixAct ? ' disabled' : ''}>&lt; OUT</button>
          <button class="grafik-btn-in${vmixAct ? ' on' : ''} grafik-vmix-call-btn" data-idx="${i}">&gt; IN</button>
        </div>
      </div>`;
    }).filter(Boolean).join('');

    const vmixSection = vmixRows
      ? `<div class="grafik-section-head">VMIX CALLS</div>${vmixRows}`
      : '';

    contentHTML = (subRows || `<div class="grafik-v2-empty">Ingen subs — udfyld i SUBS-fanen</div>`) + vmixSection;

  } else if (g && g.type === 'ticker') {
    const breakingVal       = grafiktState['breaking_trigger'] || 'out';
    const breakingLive      = breakingVal !== 'out';
    const breakingScoreLive = (grafiktState['score_breaking_trigger'] || 'out') !== 'out';
    const scoreVal     = grafiktState['score_trigger'] || 'out';
    const scoreLive    = scoreVal !== 'out';
    const liveBoksVal  = grafiktState['live_boks_trigger'] || 'out';
    const liveBoksLive = liveBoksVal !== 'out';
    contentHTML = `
      <div class="grafik-block" style="--g-color:${g.color}">
        <div class="grafik-block-info">
          <span class="grafik-block-name">TICKER</span>
          <span class="grafik-block-sub"${isLive ? ` style="color:var(--g-color)"` : ''}>${isLive ? '● LIVE' : 'IKKE AKTIV'}</span>
        </div>
        <div class="grafik-block-actions">
          <button class="grafik-btn-prw${grafiktActivePrvKey === g.id ? ' active' : ''}" data-prv-type="simple" data-prv-key="${g.triggerKey}" data-prv-id="${g.id}">PRW</button>
          <button class="grafik-btn-out" data-trig="${g.triggerKey}" data-val="out"${!isLive ? ' disabled' : ''}>&lt; OUT</button>
          <button class="grafik-btn-in${isLive ? ' on' : ''}" data-trig="${g.triggerKey}" data-val="in">&gt; IN</button>
        </div>
      </div>
      <div class="grafik-section-head">BREAKING TICKER</div>
      <div class="grafik-block" style="--g-color:#ff4444">
        <div class="grafik-block-info">
          <span class="grafik-block-name">BREAKING TICKER</span>
          <span class="grafik-block-sub"${breakingLive ? ' style="color:#ff4444"' : ''}>${breakingLive ? '● LIVE' : 'IKKE AKTIV'}</span>
        </div>
        <div class="grafik-block-actions">
          <button class="grafik-btn-prw${grafiktActivePrvKey === 'ticker-breaking' ? ' active' : ''}" data-prv-type="simple" data-prv-key="breaking_trigger" data-prv-id="ticker-breaking" data-prv-url="${origin}/Graphics/Ticker/Ticker_breaking_gsap.html?p=${pid}&preview=1">PRW</button>
          <button class="grafik-btn-out" data-trig="breaking_trigger" data-val="out"${!breakingLive ? ' disabled' : ''}>&lt; OUT</button>
          <button class="grafik-btn-in${breakingLive ? ' on' : ''}" data-trig="breaking_trigger" data-val="in">&gt; IN</button>
        </div>
      </div>
      <div class="grafik-section-head">BREAKING STILLINGS BOKS</div>
      <div class="grafik-block" style="--g-color:#ff4444">
        <div class="grafik-block-info">
          <span class="grafik-block-name">BREAKING STILLINGS BOKS</span>
          <span class="grafik-block-sub"${breakingScoreLive ? ' style="color:#ff4444"' : ''}>${breakingScoreLive ? '● LIVE' : 'IKKE AKTIV'}</span>
        </div>
        <div class="grafik-block-actions">
          <button class="grafik-btn-prw${grafiktActivePrvKey === 'score-breaking' ? ' active' : ''}" data-prv-type="simple" data-prv-key="score_breaking_trigger" data-prv-id="score-breaking" data-prv-url="${origin}/Graphics/Stillings_boks/Stillings_boks_BREAKING_MASTER.html?p=${pid}&preview=1">PRW</button>
          <button class="grafik-btn-out" data-trig="score_breaking_trigger" data-val="out"${!breakingScoreLive ? ' disabled' : ''}>&lt; OUT</button>
          <button class="grafik-btn-in${breakingScoreLive ? ' on' : ''}" data-trig="score_breaking_trigger" data-val="in">&gt; IN</button>
        </div>
      </div>
      <div class="grafik-section-head">STILLINGS BOKS</div>
      <div class="grafik-block" style="--g-color:#44cc88">
        <div class="grafik-block-info">
          <span class="grafik-block-name">STILLINGS BOKS</span>
          <span class="grafik-block-sub"${scoreLive ? ' style="color:#44cc88"' : ''}>${scoreLive ? '● LIVE' : 'IKKE AKTIV'}</span>
        </div>
        <div class="grafik-block-actions">
          <button class="grafik-btn-prw${grafiktActivePrvKey === 'score' ? ' active' : ''}" data-prv-type="simple" data-prv-key="score_trigger" data-prv-id="score" data-prv-url="${origin}/Graphics/Stillings_boks/Stillings_boks_uden_live_boks_gsap.html?p=${pid}&preview=1">PRW</button>
          <button class="grafik-btn-out" data-trig="score_trigger" data-val="out"${!scoreLive ? ' disabled' : ''}>&lt; OUT</button>
          <button class="grafik-btn-in${scoreLive ? ' on' : ''}" data-trig="score_trigger" data-val="in">&gt; IN</button>
        </div>
      </div>
      <div class="grafik-section-head">LIVE BOKS</div>
      <div class="grafik-block" style="--g-color:#ff2244">
        <div class="grafik-block-info">
          <span class="grafik-block-name">LIVE BOKS</span>
          <span class="grafik-block-sub"${liveBoksLive ? ' style="color:#ff2244"' : ''}>${liveBoksLive ? '● LIVE' : 'IKKE AKTIV'}</span>
        </div>
        <div class="grafik-block-actions">
          <button class="grafik-btn-prw${grafiktActivePrvKey === 'live-boks' ? ' active' : ''}" data-prv-type="simple" data-prv-key="live_boks_trigger" data-prv-id="live-boks">PRW</button>
          <button class="grafik-btn-out" data-trig="live_boks_trigger" data-val="out"${!liveBoksLive ? ' disabled' : ''}>&lt; OUT</button>
          <button class="grafik-btn-in${liveBoksLive ? ' on' : ''}" data-trig="live_boks_trigger" data-val="in">&gt; IN</button>
        </div>
      </div>`;

  } else if (g && g.type === 'simple') {
    contentHTML = `
      <div class="grafik-block" style="--g-color:${g.color}">
        <div class="grafik-block-info">
          <span class="grafik-block-name">${g.label.toUpperCase()}</span>
          <span class="grafik-block-sub"${isLive ? ` style="color:var(--g-color)"` : ''}>${isLive ? '● LIVE' : 'IKKE AKTIV'}</span>
        </div>
        <div class="grafik-block-actions">
          <button class="grafik-btn-prw${grafiktActivePrvKey === g.id ? ' active' : ''}" data-prv-type="simple" data-prv-key="${g.triggerKey}" data-prv-id="${g.id}">PRW</button>
          <button class="grafik-btn-out" data-trig="${g.triggerKey}" data-val="out"${!isLive ? ' disabled' : ''}>&lt; OUT</button>
          <button class="grafik-btn-in${isLive ? ' on' : ''}" data-trig="${g.triggerKey}" data-val="in">&gt; IN</button>
        </div>
      </div>`;

  } else if (g && g.type === 'credits') {
    contentHTML = `
      <div class="grafik-block" style="--g-color:${g.color}">
        <div class="grafik-block-info">
          <span class="grafik-block-name">CREDITS</span>
          <span class="grafik-block-sub"${isLive ? ` style="color:var(--g-color)"` : ''}>${isLive ? '● LIVE' : 'IKKE AKTIV'}</span>
        </div>
        <div class="grafik-block-actions">
          <button class="grafik-btn-prw${grafiktActivePrvKey === g.id ? ' active' : ''}" data-prv-type="credits" data-prv-key="${g.triggerKey}" data-prv-id="${g.id}">PRW</button>
          <button class="grafik-btn-out" data-trig="${g.triggerKey}" data-val="out"${!isLive ? ' disabled' : ''}>&lt; OUT</button>
          <button class="grafik-btn-in${isLive ? ' on' : ''}" data-trig="${g.triggerKey}" data-val="in">&gt; IN</button>
        </div>
      </div>`;

  } else if (g && g.type === 'lineup') {
    const isOnAir   = isLive || lineupOnAirMatchId !== null;
    const dashKampe = kampe.filter(k => k.enetpulseId);
    let matchRows;
    if (!dashKampe.length) {
      matchRows = `<div class="grafik-v2-empty">Ingen kampe i Dashboard — tilføj i KAMPE-fanen</div>`;
    } else {
      matchRows = dashKampe.map(k => {
        const matchId    = String(k.enetpulseId);
        const slot       = String(kampe.indexOf(k) + 1);
        const isActive   = String(lineupOnAirMatchId) === matchId;
        const homeActive = isActive && val === 'home';
        const awayActive = isActive && val === 'away';
        const hjemNavn   = k.hold1Lang || k.hold1Kort || '—';
        const udeNavn    = k.hold2Lang || k.hold2Kort || '—';
        const prvHjemId  = `lu-${matchId}-home`;
        const prvUdeId   = `lu-${matchId}-away`;
        const prvUrl     = `${origin}/fullscreen.html?p=${pid}`;
        return `<div class="grafik-block${isActive ? ' active' : ''}" style="--g-color:${g.color}">
          <div class="grafik-block-info">
            <span class="grafik-block-name">${esc(hjemNavn)} <span class="muted">vs</span> ${esc(udeNavn)}</span>
            ${isActive ? `<span class="grafik-block-sub" style="color:var(--g-color)">● ${homeActive ? 'HJEM' : 'UDE'}</span>` : ''}
          </div>
          <div class="grafik-block-actions">
            <button class="grafik-btn-prw${grafiktActivePrvKey === prvHjemId ? ' active' : ''}"
              data-prv-type="lineup" data-prv-side="home" data-prv-matchid="${matchId}" data-prv-slot="${slot}"
              data-prv-id="${prvHjemId}" data-prv-url="${prvUrl}&preview=home">H PRW</button>
            <button class="grafik-btn-prw${grafiktActivePrvKey === prvUdeId ? ' active' : ''}"
              data-prv-type="lineup" data-prv-side="away" data-prv-matchid="${matchId}" data-prv-slot="${slot}"
              data-prv-id="${prvUdeId}" data-prv-url="${prvUrl}&preview=away">U PRW</button>
            <button class="grafik-btn-out grafik-lu-off-btn"${!isOnAir ? ' disabled' : ''}>&lt; OUT</button>
            <button class="grafik-btn-in${homeActive ? ' on' : ''} grafik-lu-btn" data-matchid="${matchId}" data-side="home">HJEM</button>
            <button class="grafik-btn-in${awayActive ? ' on' : ''} grafik-lu-btn" data-matchid="${matchId}" data-side="away">UDE</button>
          </div>
        </div>`;
      }).join('');
    }
    contentHTML = matchRows;

  } else if (g && g.type === 'komm') {
    const anyOn     = KOMM_BOKSE.some(k => (grafiktState[k.triggerKey] || 'out') !== 'out');
    const anyActive = KOMM_BOKSE.some(k => kampe[k.slot - 1]?.onAir === true);
    const rows = KOMM_BOKSE.map(k => {
      const kamp     = kampe[k.slot - 1];
      const isOn     = (grafiktState[k.triggerKey] || 'out') !== 'out';
      const isActive = kamp?.onAir === true;
      const matchTxt = (kamp && kamp.hold1Kort && kamp.hold2Kort)
        ? esc(kamp.hold1Kort) + ' vs ' + esc(kamp.hold2Kort)
        : '—';
      const kommUrl = `${origin}/secondary.html?p=${pid}`;
      return `<div class="grafik-block${isOn ? ' active' : ''}" style="--g-color:${g.color};opacity:${isActive ? 1 : 0.4}">
        <div class="grafik-block-info">
          <span class="grafik-block-name">K-${k.slot} &nbsp; ${matchTxt}</span>
          ${isOn     ? `<span class="grafik-block-sub" style="color:var(--g-color)">● LIVE</span>`
           : isActive ? `<span class="grafik-block-sub" style="color:#555">ON AIR</span>` : ''}
        </div>
        <div class="grafik-block-actions">
          <button class="copy-btn icon-btn" data-copy="${kommUrl}" title="Kopiér overlay URL">⎘</button>
        </div>
      </div>`;
    }).join('');
    contentHTML = `${rows}
      <div class="grafik-block-actions" style="margin-top:8px;justify-content:flex-end;gap:8px;">
        <button class="grafik-btn-out komm-alle-af-btn"${!anyOn ? ' disabled' : ''}>&lt; ALLE AF</button>
        <button class="grafik-btn-in komm-alle-paa-btn"${!anyActive ? ' disabled' : ''}>▶ ALLE PÅ</button>
      </div>`;
  }

  if (customEmbedActive) {
    const cg = customEmbedActive;
    const cgLive = (grafiktState[cg.trigger_key] || 'out') === 'in';
    contentHTML = `
      <div class="grafik-block" style="--g-color:${cg.color || '#888'}">
        <div class="grafik-block-info">
          <span class="grafik-block-name">${esc(cg.label)}</span>
          <span class="grafik-block-sub">Indlejret · ${esc(cg.trigger_key)}</span>
        </div>
        <div class="grafik-block-actions">
          <button class="grafik-btn-out" data-trig="${esc(cg.trigger_key)}" data-val="out"${!cgLive ? ' disabled' : ''}>&lt; AF</button>
          <button class="grafik-btn-in" data-trig="${esc(cg.trigger_key)}" data-val="in"${cgLive ? ' disabled' : ''}>▶ PÅ</button>
        </div>
      </div>`;
  }

  if (isAfvikling) {
    // Fald tilbage til ALLE makroer hvis lister ikke findes endnu (migration ikke kørt),
    // og vis altid makroer uden liste_id (så intet forsvinder). Efter migrering har alle en liste.
    const listeMakroer = afviklingslister.length
      ? makroer.filter(m => m.liste_id === aktivListeId || !m.liste_id)
      : makroer;
    const makroRows = listeMakroer.length
      ? listeMakroer.map(m => {
          const summary = (m.handlinger || []).map(h => {
            if (h.key === 'wait') return `⏱ ${h.value}s`;
            if (h.key === 'alle_af') return '■ ALLE AF';
            if (h.key === 'lt_trigger' && h.slot) {
              const s = subs[parseInt(h.slot) - 1];
              return `Sub${s?.navn ? ': ' + s.navn : ' ' + h.slot}: ${h.value === 'in' ? 'PÅ' : 'AF'}`;
            }
            return `${_makroKeyLabel(h.key)}: ${h.value === 'in' ? 'PÅ' : h.value === 'step' ? 'STEP ▶' : 'AF'}`;
          }).join(' · ');
          const ltOnStep = (m.handlinger || []).find(h => h.key === 'lt_trigger' && h.value !== 'out');
          let slotPickerHTML = '';
          if (ltOnStep) {
            const encodedSlot = ltOnStep.value === 'vmixcall' ? 'v' + (ltOnStep.slot || '') : (ltOnStep.slot || '');
            const opts = _buildLtSlotOpts(encodedSlot);
            if ((opts.match(/<option/g) || []).length > 1) {
              slotPickerHTML = `<select class="afv-slot-sel" style="background:#15243a;border:1px solid #3b82f6;color:#fff;padding:5px 10px;border-radius:5px;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 0 0 2px rgba(59,130,246,0.2);">${opts}</select>`;
            }
          }
          const fireOn = (m.handlinger || []).some(h => h.key !== 'wait' && h.key !== 'alle_af' && h.value !== 'out');
          return `<div class="grafik-block afv-makro-row" draggable="true" data-makro-id="${m.id}" style="--g-color:${m.farve || '#4a9eff'}">
            <span class="afv-drag-handle" style="color:#555;font-size:18px;user-select:none;flex-shrink:0;cursor:grab;padding:0 6px 0 2px;">⠿</span>
            <div class="grafik-block-info">
              <span class="grafik-block-name">${esc(m.label.toUpperCase())}</span>
            </div>
            <div class="grafik-block-actions">
              <button class="grafik-btn-prw afv-edit-btn" data-id="${m.id}" title="Redigér">✎</button>
              ${slotPickerHTML}
              <button class="${fireOn ? 'grafik-btn-in' : 'grafik-btn-out'} afv-fire-btn" data-id="${m.id}">${fireOn ? '&gt; IN' : '&lt; OUT'}</button>
            </div>
          </div>`;
        }).join('')
      : `<div class="grafik-v2-empty">Ingen makroer i denne liste — opret en via ＋ Tilføj</div>`;
    // Liste-baren vises ALTID (så "＋ Ny liste" altid er tilgængelig). Uden lister
    // (fx migration ikke kørt endnu) er vælgeren tom/deaktiveret, men opret virker.
    const hasLister = afviklingslister.length > 0;
    const listeOpts = hasLister
      ? afviklingslister.map(l => `<option value="${l.id}"${l.id === aktivListeId ? ' selected' : ''}>${esc(l.navn)}</option>`).join('')
      : `<option value="">(ingen lister endnu)</option>`;
    const listeBar = `
      <div class="afv-liste-bar">
        <select id="afv-liste-sel" class="afv-liste-sel" title="Vælg afviklingsliste"${hasLister ? '' : ' disabled'}>${listeOpts}</select>
        <button class="grafik-btn-prw" id="afv-liste-ny" title="Ny liste">＋ Ny liste</button>
        ${hasLister ? `<button class="grafik-btn-prw" id="afv-liste-omdoeb" title="Omdøb liste">✎ Omdøb</button>
        <button class="grafik-btn-prw" id="afv-liste-slet" title="Slet liste">🗑 Slet</button>` : ''}
      </div>`;
    contentHTML = `${listeBar}
      <div class="grafik-section-head" style="display:flex;align-items:center;justify-content:space-between;margin:10px 0 6px;">
        MAKROER
        <button class="grafik-btn-prw" style="padding:3px 8px;font-size:10px;border-radius:4px;" onclick="openMakroModal()">＋ Tilføj</button>
      </div>
      <div id="afv-makro-list">${makroRows}</div>`;
  }

  // ── HØJRE PANEL: PREVIEW ─────────────────────────────────────────
  const prvSrc = (!isAfvikling && !customEmbedActive && grafiktActivePrvKey)
    ? (g && g.type === 'vmixcalls' ? combinedUrl : previewIframeUrl)
    : 'about:blank';
  const previewHTML = `
    <div>
      <div class="grafik-companion-head" style="margin-bottom:6px;">PREVIEW</div>
      <div class="grafik-preview-box">
        <iframe class="grafik-preview-iframe" src="${prvSrc}"></iframe>
      </div>
      <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;">
        <button class="grafik-btn-out" id="grafik-prw-out-btn" style="flex:1;font-size:10px;">&lt; PRW UD</button>
        <button class="btn btn-cancel btn-sm" style="flex:1;font-size:10px;min-width:0;" data-copy="${previewIframeUrl}">Kopiér preview URL ⎘</button>
        <button class="btn btn-cancel btn-sm" style="flex:1;font-size:10px;min-width:0;" data-copy="${combinedUrl}">vMix overlay URL ⎘</button>
      </div>
    </div>
    <div>
      <div class="grafik-companion-head" style="margin-bottom:6px;">ON AIR</div>
      <div class="grafik-preview-box">
        <iframe class="grafik-onair-iframe" src="${combinedUrl}"></iframe>
      </div>
    </div>
    <div style="margin-top:10px;">
      <div class="grafik-companion-head" style="margin-bottom:6px;">KOMM OVERLAY</div>
      <div class="grafik-preview-box">
        <iframe class="grafik-onair-iframe" src="${origin}/secondary.html?p=${pid}"></iframe>
      </div>
      <div style="display:flex;gap:6px;margin-top:6px;align-items:center;">
        <span class="grafik-companion-url" style="flex:1;font-size:10px;color:#555;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
          title="${origin}/secondary.html?p=${pid}">${origin}/secondary.html?p=${pid}</span>
        <button class="copy-btn icon-btn" data-copy="${origin}/secondary.html?p=${pid}">⎘</button>
      </div>
      <div style="display:flex;gap:6px;margin-top:6px;">
        <button class="grafik-btn-out komm-alle-af-btn" style="flex:1">&lt; AF</button>
        <button class="grafik-btn-in komm-alle-paa-btn" style="flex:1">▶ PÅ</button>
      </div>
    </div>`;

  // ── HØJRE PANEL: COMPANION URLS ──────────────────────────────────
  let companionRows = '';
  if (!isAfvikling && g && g.type === 'lt') {
    const slotRows = subs.map((s, i) => {
      const slot = i + 1;
      const url  = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=lt_trigger&value=in&slot=${slot}`;
      return `<div class="grafik-companion-row">
        <span class="grafik-companion-lbl">Sub ${slot}</span>
        <span class="grafik-companion-url" title="${url}">${url}</span>
        <button class="copy-btn icon-btn" data-copy="${url}">⎘</button>
      </div>`;
    }).join('');
    const vmixRows = vmixCalls.map((c, i) => {
      const slot = i + 1;
      const url  = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=lt_trigger&value=vmixcall&slot=${slot}`;
      return `<div class="grafik-companion-row">
        <span class="grafik-companion-lbl" style="color:#a855f7">VMC ${slot}</span>
        <span class="grafik-companion-url" title="${url}">${url}</span>
        <button class="copy-btn icon-btn" data-copy="${url}">⎘</button>
      </div>`;
    }).join('');
    const afUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=lt_trigger&value=out`;
    const afRow = `<div class="grafik-companion-row">
      <span class="grafik-companion-lbl">AF</span>
      <span class="grafik-companion-url" title="${afUrl}">${afUrl}</span>
      <button class="copy-btn icon-btn" data-copy="${afUrl}">⎘</button>
    </div>`;
    const vmixHead = vmixRows ? `<div class="grafik-companion-subhead">VMIX CALLS</div>` : '';
    companionRows = (slotRows ? `<div class="grafik-companion-subhead">SUBS</div>${slotRows}` : '') +
                   vmixHead + vmixRows + afRow;
  } else if (!isAfvikling && g && g.type === 'credits') {
    const paUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=credits_trigger&value=in`;
    const afUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=credits_trigger&value=out`;
    companionRows = `
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl">PÅ</span>
        <span class="grafik-companion-url" title="${paUrl}">${paUrl}</span>
        <button class="copy-btn icon-btn" data-copy="${paUrl}">⎘</button>
      </div>
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl">AF</span>
        <span class="grafik-companion-url" title="${afUrl}">${afUrl}</span>
        <button class="copy-btn icon-btn" data-copy="${afUrl}">⎘</button>
      </div>`;
  } else if (!isAfvikling && g && g.type === 'lineup') {
    const afUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=lineup_trigger&value=out`;
    const lineupKampe = kampe.filter(k => k.enetpulseId);
    if (!lineupKampe.length) {
      companionRows = `<div style="color:#666;font-size:11px;padding:4px 0">Ingen kampe med Enetpulse ID</div>`;
    } else {
      const kampRows = lineupKampe.map(k => {
        const slot    = kampe.indexOf(k) + 1;
        const hjemUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=lineup_trigger&value=home&slot=${slot}`;
        const udeUrl  = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=lineup_trigger&value=away&slot=${slot}`;
        const label   = k.hold1Kort && k.hold2Kort ? `${esc(k.hold1Kort)} vs ${esc(k.hold2Kort)}` : `Kamp ${slot}`;
        return `
        <div style="font-size:10px;color:#666;margin-top:6px;padding-top:6px;border-top:1px solid #222">${label}</div>
        <div class="grafik-companion-row">
          <span class="grafik-companion-lbl">HJEM</span>
          <span class="grafik-companion-url" title="${hjemUrl}">${hjemUrl}</span>
          <button class="copy-btn icon-btn" data-copy="${hjemUrl}">⎘</button>
        </div>
        <div class="grafik-companion-row">
          <span class="grafik-companion-lbl">UDE</span>
          <span class="grafik-companion-url" title="${udeUrl}">${udeUrl}</span>
          <button class="copy-btn icon-btn" data-copy="${udeUrl}">⎘</button>
        </div>`;
      }).join('');
      companionRows = kampRows + `
      <div style="font-size:10px;color:#666;margin-top:6px;padding-top:6px;border-top:1px solid #222">Sluk Opstilling</div>
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl">AF</span>
        <span class="grafik-companion-url" title="${afUrl}">${afUrl}</span>
        <button class="copy-btn icon-btn" data-copy="${afUrl}">⎘</button>
      </div>`;
    }
  } else if (!isAfvikling && g && g.type === 'ticker') {
    const tPaUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=${g.triggerKey}&value=in`;
    const tAfUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=${g.triggerKey}&value=out`;
    const bPaUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=breaking_trigger&value=in`;
    const bAfUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=breaking_trigger&value=out`;
    const sPaUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=score_trigger&value=in`;
    const sAfUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=score_trigger&value=out`;
    const lPaUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=live_boks_trigger&value=in`;
    const lAfUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=live_boks_trigger&value=out`;
    companionRows = `
      <div class="grafik-companion-row"><span class="grafik-companion-lbl" style="color:#aa66ff">T PÅ</span><span class="grafik-companion-url" title="${tPaUrl}">${tPaUrl}</span><button class="copy-btn icon-btn" data-copy="${tPaUrl}">⎘</button></div>
      <div class="grafik-companion-row"><span class="grafik-companion-lbl" style="color:#aa66ff">T AF</span><span class="grafik-companion-url" title="${tAfUrl}">${tAfUrl}</span><button class="copy-btn icon-btn" data-copy="${tAfUrl}">⎘</button></div>
      <div class="grafik-companion-row"><span class="grafik-companion-lbl" style="color:#ff4444">B PÅ</span><span class="grafik-companion-url" title="${bPaUrl}">${bPaUrl}</span><button class="copy-btn icon-btn" data-copy="${bPaUrl}">⎘</button></div>
      <div class="grafik-companion-row"><span class="grafik-companion-lbl" style="color:#ff4444">B AF</span><span class="grafik-companion-url" title="${bAfUrl}">${bAfUrl}</span><button class="copy-btn icon-btn" data-copy="${bAfUrl}">⎘</button></div>
      <div class="grafik-companion-row"><span class="grafik-companion-lbl" style="color:#44cc88">S PÅ</span><span class="grafik-companion-url" title="${sPaUrl}">${sPaUrl}</span><button class="copy-btn icon-btn" data-copy="${sPaUrl}">⎘</button></div>
      <div class="grafik-companion-row"><span class="grafik-companion-lbl" style="color:#44cc88">S AF</span><span class="grafik-companion-url" title="${sAfUrl}">${sAfUrl}</span><button class="copy-btn icon-btn" data-copy="${sAfUrl}">⎘</button></div>
      <div class="grafik-companion-row"><span class="grafik-companion-lbl" style="color:#ff2244">L PÅ</span><span class="grafik-companion-url" title="${lPaUrl}">${lPaUrl}</span><button class="copy-btn icon-btn" data-copy="${lPaUrl}">⎘</button></div>
      <div class="grafik-companion-row"><span class="grafik-companion-lbl" style="color:#ff2244">L AF</span><span class="grafik-companion-url" title="${lAfUrl}">${lAfUrl}</span><button class="copy-btn icon-btn" data-copy="${lAfUrl}">⎘</button></div>`;
  } else if (!isAfvikling && g && g.type === 'komm') {
    const paUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=komm_alle&value=in`;
    const afUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=komm_alle&value=out`;
    companionRows = `
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl">ALLE PÅ</span>
        <span class="grafik-companion-url" title="${paUrl}">${paUrl}</span>
        <button class="copy-btn icon-btn" data-copy="${paUrl}">⎘</button>
      </div>
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl">ALLE AF</span>
        <span class="grafik-companion-url" title="${afUrl}">${afUrl}</span>
        <button class="copy-btn icon-btn" data-copy="${afUrl}">⎘</button>
      </div>`;
  } else if (!isAfvikling && g) {
    const paUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=${g.triggerKey}&value=in`;
    const afUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=${g.triggerKey}&value=out`;
    companionRows = `
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl">PÅ</span>
        <span class="grafik-companion-url" title="${paUrl}">${paUrl}</span>
        <button class="copy-btn icon-btn" data-copy="${paUrl}">⎘</button>
      </div>
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl">AF</span>
        <span class="grafik-companion-url" title="${afUrl}">${afUrl}</span>
        <button class="copy-btn icon-btn" data-copy="${afUrl}">⎘</button>
      </div>`;
  } else if (customEmbedActive) {
    const paUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=${encodeURIComponent(customEmbedActive.trigger_key)}&value=in`;
    const afUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=${encodeURIComponent(customEmbedActive.trigger_key)}&value=out`;
    companionRows = `
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl">PÅ</span>
        <span class="grafik-companion-url" title="${paUrl}">${paUrl}</span>
        <button class="copy-btn icon-btn" data-copy="${paUrl}">⎘</button>
      </div>
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl">AF</span>
        <span class="grafik-companion-url" title="${afUrl}">${afUrl}</span>
        <button class="copy-btn icon-btn" data-copy="${afUrl}">⎘</button>
      </div>`;
  }
  if (customGrafik.length) {
    const customCompanionRows = customGrafik.map(cg => {
      const paUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=${encodeURIComponent(cg.trigger_key)}&value=in`;
      const afUrl = `${origin}/api/trigger/${pid}?token=${_companionToken}&key=${encodeURIComponent(cg.trigger_key)}&value=out`;
      return `
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl" style="color:${cg.color || '#888'}">${esc(cg.label.toUpperCase())}</span>
        <span class="grafik-companion-url" style="color:#888;font-size:9px;">PÅ / AF</span>
      </div>
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl">PÅ</span>
        <span class="grafik-companion-url" title="${paUrl}">${paUrl}</span>
        <button class="copy-btn icon-btn" data-copy="${paUrl}">⎘</button>
      </div>
      <div class="grafik-companion-row">
        <span class="grafik-companion-lbl">AF</span>
        <span class="grafik-companion-url" title="${afUrl}">${afUrl}</span>
        <button class="copy-btn icon-btn" data-copy="${afUrl}">⎘</button>
      </div>`;
    }).join('');
    companionRows += `<div class="grafik-companion-subhead" style="margin-top:${companionRows ? '10px' : '0'}">EGNE GRAFIK</div>${customCompanionRows}`;
  }
  if (makroer.length) {
    const makroCompanionRows = makroer.map(m => {
      const hasLt = (m.handlinger || []).some(h => h.key === 'lt_trigger');
      const url = hasLt
        ? `${origin}/api/trigger/${pid}?token=${_companionToken}&macro=${m.id}&slot=`
        : `${origin}/api/trigger/${pid}?token=${_companionToken}&macro=${m.id}`;
      return `<div class="grafik-companion-row">
        <span class="grafik-companion-lbl" style="color:${m.farve || '#4a9eff'}">${esc(m.label.toUpperCase())}</span>
        <span class="grafik-companion-url" title="${url}">${url}</span>
        <button class="copy-btn icon-btn" data-copy="${url}">⎘</button>
      </div>`;
    }).join('');
    companionRows += `<div class="grafik-companion-subhead" style="margin-top:${companionRows ? '10px' : '0'}">MAKROER</div>${makroCompanionRows}`;
  }

  const companionHTML = `
    <details class="grafik-lag-details"${grafiktCompanionOpen ? ' open' : ''} id="grafik-companion-details">
      <summary class="grafik-lag-summary">▸ COMPANION (HTTP POST)</summary>
      <div class="grafik-companion-section" style="border:none;padding:0;margin-top:8px;">
        ${companionRows}
      </div>
    </details>`;

  // LAG-RÆKKEFØLGE er flyttet til OVERLAY-KOMPONISTEN (GRAFIK OPS) — lag-orden ét sted.
  const lagHTML = '';

  // ── RENDER ───────────────────────────────────────────────────────
  const existingWrap = container.querySelector('.grafik-v2-wrap');
  if (!existingWrap) {
    // Første render: byg hele shell inkl. iframes
    container.innerHTML = `
      <div class="grafik-v2-wrap">
        <div class="grafik-v2-left">
          <div class="grafik-v2-subtabs">${subTabsHTML}<button class="grafik-alle-af-btn" id="grafik-alle-af">■ ALLE AF</button></div>
          <div class="grafik-v2-content">${contentHTML}</div>
        </div>
        <div class="grafik-v2-right">
          ${previewHTML}
          ${companionHTML}
          ${lagHTML}
        </div>
      </div>`;
  } else {
    // Efterfølgende render: opdater kun venstre panel og companion — bevar iframes
    existingWrap.querySelector('.grafik-v2-subtabs').innerHTML =
      subTabsHTML + `<button class="grafik-alle-af-btn" id="grafik-alle-af">■ ALLE AF</button>`;
    existingWrap.querySelector('.grafik-v2-content').innerHTML = contentHTML;
    const companionEl = existingWrap.querySelector('#grafik-companion-details');
    if (companionEl) {
      companionEl.innerHTML = `
        <summary class="grafik-lag-summary">▸ COMPANION (HTTP POST)</summary>
        <div class="grafik-companion-section" style="border:none;padding:0;margin-top:8px;">${companionRows}</div>`;
      if (grafiktCompanionOpen) companionEl.open = true;
    }
  }

  // ── EVENT LISTENERS ──────────────────────────────────────────────
  container.querySelectorAll('.grafik-v2-tab').forEach(btn =>
    btn.addEventListener('click', () => {
      grafiktActiveSubTab = btn.dataset.gtab;
      renderGrafik(); // grafiktActivePrvKey/-Url bevares — iframes reloades ikke
    }));

  const alleAfBtn = container.querySelector('#grafik-alle-af');
  if (alleAfBtn) alleAfBtn.addEventListener('click', async () => {
    const allKeys = [...OVERLAY_GRAPHICS.map(og => og.triggerKey).filter(Boolean), 'score_breaking_trigger'];
    const customKeys = customGrafik.map(g => g.trigger_key);
    OVERLAY_GRAPHICS.forEach(og => { if (og.triggerKey) grafiktState[og.triggerKey] = 'out'; });
    grafiktState['score_breaking_trigger'] = 'out';
    customKeys.forEach(k => { grafiktState[k] = 'out'; });
    grafiktState['lt_slot'] = '';
    renderGrafik();
    try {
      await Promise.all([
        ...allKeys.map(key => sbUpsert('settings', { projekt_id: aktivProjektId, key, value: 'out' })),
        ...customKeys.map(key => sbUpsert('settings', { projekt_id: aktivProjektId, key, value: 'out' })),
        sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_slot', value: '' }),
      ]);
    } catch { toast('Fejl ved ALLE AF', 'err'); }
  });

  container.querySelectorAll('[data-prv-type]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const type = btn.dataset.prvType;
      try {
        if (type === 'lt') {
          await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_slot_prv',    value: btn.dataset.prvSlot });
          await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_trigger_prv', value: 'in' });
        } else if (type === 'vmixcall') {
          // vmixcall bruger lower-third med vmixcall-trigger til preview
          await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_slot_prv',    value: btn.dataset.prvSlot });
          await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_trigger_prv', value: 'vmixcall' });
        } else if (type === 'lineup') {
          // Gem slot-data til lineup_data så preview-iframe henter korrekt opstilling
          const slot = btn.dataset.prvSlot;
          const side = btn.dataset.prvSide;
          const slotData = lineupSlots[slot]?.[side];
          if (slotData) {
            await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lineup_data', value: JSON.stringify(slotData) });
          }
        } else {
          await sbUpsert('settings', { projekt_id: aktivProjektId, key: btn.dataset.prvKey + '_prv', value: 'in' });
        }
        grafiktActivePrvKey = btn.dataset.prvId;
        grafiktActivePrvUrl = btn.dataset.prvUrl || previewIframeUrl;
        container.querySelectorAll('[data-prv-type]').forEach(b =>
          b.classList.toggle('active', b.dataset.prvId === grafiktActivePrvKey));
        const prvIframe = container.querySelector('.grafik-preview-iframe');
        if (prvIframe) prvIframe.src = grafiktActivePrvUrl;
      } catch { toast('Fejl ved PRW', 'err'); }
    });
  });

  // PRW UD ligger i preview-panelet, som BEVARES mellem renders → bind kun én gang. Før fik knappen en ny
  // handler ved hver render (hver trigger-ændring), og hver handler kaldte selv renderGrafik() → efter et langt
  // show sendte ét klik hundredvis af skrivninger, og antallet fordobledes pr. klik.
  const prwOutBtn = container.querySelector('#grafik-prw-out-btn');
  if (prwOutBtn && !prwOutBtn.dataset.bound) {
   prwOutBtn.dataset.bound = '1';
   prwOutBtn.addEventListener('click', async () => {
    // Handleren lever på tværs af renders → slå den aktive grafik op NU (afledes kun af grafiktActiveSubTab).
    const g = OVERLAY_GRAPHICS.find(x => x.id === grafiktActiveSubTab);
    try {
      if (grafiktActivePrvKey.startsWith('custom-')) {
        const cId = grafiktActivePrvKey.slice(7);
        const cg  = customGrafik.find(x => x.id === cId);
        if (cg) await sbUpsert('settings', { projekt_id: aktivProjektId, key: cg.trigger_key + '_prv', value: 'out' });
      } else if (g && g.type === 'lt') {
        await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_trigger_prv', value: 'out' });
      } else if (g && g.type !== 'vmixcalls') {
        await sbUpsert('settings', { projekt_id: aktivProjektId, key: g.triggerKey + '_prv', value: 'out' });
      }
    } catch { toast('Fejl ved PRW UD', 'err'); }
    grafiktActivePrvKey = '';
    grafiktActivePrvUrl = '';
    const prvIframe = container.querySelector('.grafik-preview-iframe');
    if (prvIframe) { prvIframe.removeAttribute('srcdoc'); prvIframe.src = 'about:blank'; }
    renderGrafik();
   });
  }

  container.querySelectorAll('.grafik-vmix-call-btn').forEach(btn =>
    btn.addEventListener('click', async () => {
      const idx  = +btn.dataset.idx;
      const slot = idx + 1;
      const c    = vmixCalls[idx];
      grafiktState['lt_slot']    = String(slot);
      grafiktState['lt_trigger'] = 'vmixcall';
      renderGrafik();
      try {
        await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_slot',    value: String(slot) });
        await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_trigger', value: 'vmixcall', slot: String(slot) });
      } catch { toast('Fejl ved vmixcall trigger', 'err'); }
      if (c?.link) fetch(c.link, { mode: 'no-cors' }).catch(() => {});
    }));

  container.querySelectorAll('.grafik-vmix-out-btn').forEach(btn =>
    btn.addEventListener('click', async () => {
      grafiktState['lt_slot']    = '';
      grafiktState['lt_trigger'] = 'out';
      renderGrafik();
      try {
        await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_trigger', value: 'out' });
      } catch { toast('Fejl ved vmixcall AF', 'err'); }
    }));

  container.querySelectorAll('[data-copy]').forEach(btn =>
    btn.addEventListener('click', () => copyText(btn.dataset.copy)));

  container.querySelectorAll('[data-trig]').forEach(btn =>
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      setGrafiktTrigger(btn.dataset.trig, btn.dataset.val);
    }));

  container.querySelectorAll('.komm-alle-paa-btn').forEach(btn => {
    if (btn.dataset.bound) return; btn.dataset.bound = '1';
    btn.addEventListener('click', async () => {
      _kommPaaMode = true;
      const targets = KOMM_BOKSE.filter(k => kampe[k.slot - 1]?.onAir === true);
      targets.forEach(k => { grafiktState[k.triggerKey] = 'in'; });
      renderGrafik();
      // Gem master-tilstanden så "grafik på" overlever reload og holder når kampe kommer/går
      await Promise.all([
        sbUpsert('settings', { projekt_id: aktivProjektId, key: 'komm_master', value: 'on' }),
        ...targets.map(k => sbUpsert('settings', { projekt_id: aktivProjektId, key: k.triggerKey, value: 'in' }))
      ]).catch(() => toast('Fejl ved Komm PÅ', 'err'));
    });
  });
  container.querySelectorAll('.komm-alle-af-btn').forEach(btn => {
    if (btn.dataset.bound) return; btn.dataset.bound = '1';
    btn.addEventListener('click', async () => {
      _kommPaaMode = false;
      KOMM_BOKSE.forEach(k => { grafiktState[k.triggerKey] = 'out'; });
      renderGrafik();
      await Promise.all([
        sbUpsert('settings', { projekt_id: aktivProjektId, key: 'komm_master', value: 'off' }),
        ...KOMM_BOKSE.map(k => sbUpsert('settings', { projekt_id: aktivProjektId, key: k.triggerKey, value: 'out' }))
      ]).catch(() => toast('Fejl ved Komm AF', 'err'));
    });
  });

  container.querySelectorAll('.grafik-lu-btn').forEach(btn =>
    btn.addEventListener('click', () => sendLineupSide(btn.dataset.matchid, btn.dataset.side)));

  container.querySelectorAll('.grafik-lu-off-btn').forEach(btn =>
    btn.addEventListener('click', () => { if (!btn.disabled) sendLineupOff(); }));

  container.querySelectorAll('.grafik-lt-paa').forEach(btn =>
    btn.addEventListener('click', async () => {
      const slot        = btn.dataset.slot;
      const currentSlot = grafiktState['lt_slot'] || '';
      const currentVal  = grafiktState['lt_trigger'] || 'out';
      const isAlreadyOn = currentVal !== 'out' && currentSlot !== '';
      // Skift kun tekst (update) hvis en sub allerede er on air — ellers fuld IN
      const triggerVal  = isAlreadyOn ? 'update' : 'in';
      grafiktState['lt_slot']    = slot;
      grafiktState['lt_trigger'] = triggerVal;
      renderGrafik();
      try {
        await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_slot',    value: slot });
        await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'lt_trigger', value: triggerVal, slot });
      } catch { toast('Fejl ved lower third trigger', 'err'); }
    }));

  container.querySelectorAll('.makro-sub-fire-btn').forEach(btn =>
    btn.addEventListener('click', () => fireMakro(btn.dataset.makroId)));

  container.querySelectorAll('.makro-sub-add-btn').forEach(btn =>
    btn.addEventListener('click', () => openMakroModal(null,
      [{ key: 'lt_trigger', value: 'in', slot: btn.dataset.slot }])));

  const companionDetails = container.querySelector('#grafik-companion-details');
  if (companionDetails && !companionDetails.dataset.bound) {   // persistent element → bind kun én gang
    companionDetails.dataset.bound = '1';
    companionDetails.addEventListener('toggle', () => { grafiktCompanionOpen = companionDetails.open; });
  }

  // EGNE GRAFIK + MAKROER (alle faner)
  const leftPanel = container.querySelector('.grafik-v2-left');
  if (leftPanel) renderEgneGrafik(leftPanel);
  if (leftPanel) renderMakroer(leftPanel);

  // ── AFVIKLING DnD ────────────────────────────────────────────────
  if (isAfvikling) {
    const listeSel = container.querySelector('#afv-liste-sel');
    if (listeSel) listeSel.addEventListener('change', e => _setAktivListe(e.target.value));
    const nyBtn = container.querySelector('#afv-liste-ny');
    if (nyBtn) nyBtn.addEventListener('click', createAfviklingsliste);
    const omdBtn = container.querySelector('#afv-liste-omdoeb');
    if (omdBtn) omdBtn.addEventListener('click', renameAktivListe);
    const sletBtn = container.querySelector('#afv-liste-slet');
    if (sletBtn) sletBtn.addEventListener('click', deleteAktivListe);

    container.querySelectorAll('.afv-fire-btn').forEach(btn =>
      btn.addEventListener('click', () => {
        const row = btn.closest('.afv-makro-row');
        const slotSel = row?.querySelector('.afv-slot-sel');
        fireMakro(btn.dataset.id, slotSel?.value || '');
      }));
    container.querySelectorAll('.afv-edit-btn').forEach(btn =>
      btn.addEventListener('click', () => openMakroModal(btn.dataset.id)));

    const afvList = container.querySelector('#afv-makro-list');
    if (afvList && !afvList.dataset.dndInit) {
      afvList.dataset.dndInit = '1';
      let dragSrc = null;
      let dropped = false;
      afvList.addEventListener('dragstart', e => {
        dragSrc = e.target.closest('.afv-makro-row');
        if (!dragSrc) return;
        dropped = false;
        e.dataTransfer.effectAllowed = 'move';
        setTimeout(() => dragSrc.classList.add('dragging'), 0);
      });
      function _afvClearIndicators() {
        afvList.querySelectorAll('.drag-over-top,.drag-over-bottom').forEach(r => {
          r.classList.remove('drag-over-top', 'drag-over-bottom');
        });
      }
      afvList.addEventListener('dragover', e => {
        e.preventDefault();
        const row = e.target.closest('.afv-makro-row');
        _afvClearIndicators();
        if (row && row !== dragSrc) {
          const rect = row.getBoundingClientRect();
          row.classList.add(e.clientY < rect.top + rect.height / 2 ? 'drag-over-top' : 'drag-over-bottom');
        }
      });
      afvList.addEventListener('dragleave', e => {
        if (!afvList.contains(e.relatedTarget)) _afvClearIndicators();
      });
      afvList.addEventListener('drop', e => {
        e.preventDefault();
        const target = e.target.closest('.afv-makro-row');
        _afvClearIndicators();
        if (!target || !dragSrc || target === dragSrc) return;
        const rect = target.getBoundingClientRect();
        afvList.insertBefore(dragSrc, e.clientY < rect.top + rect.height / 2 ? target : target.nextSibling);
        dropped = true;
      });
      afvList.addEventListener('dragend', async () => {
        dragSrc?.classList.remove('dragging');
        _afvClearIndicators();
        dragSrc = null;
        if (!dropped) return;
        dropped = false;
        const rows = [...afvList.querySelectorAll('.afv-makro-row')];
        try {
          await Promise.all(rows.map((row, idx) =>
            sbPatch('projekt_makroer?id=eq.' + row.dataset.makroId, { sort_order: idx })
          ));
          await loadMakroer();
        } catch { toast('Fejl ved gem af rækkefølge', 'err'); }
      });
    }
  }
}

// ── TV-AFVIKLING (isoleret fra kampdag renderGrafik) ─────────────────────────
// TV-projekternes topfane AFVIKLING (renderGrafikTV): rundownen (hovedlisten + grupper) med PRW / < OUT / > IN
// pr. blok, PREVIEW + ON AIR i højre side. Kun projektets egne grafikker. Makroer og Companion-links ligger
// under GRAFIK SETUP. Info-bokse: tekst i INFO, output i GRAFIK SETUP.
// Preview-rammens indlæsning. _prvGen = løbenummer pr. indlæsning: en hentning, som en nyere har overhalet,
// kasseres (ellers kunne en langsom, ældre hentning vinde), og rammen tæller kun som "indlæst", når dens
// __PRV_GEN matcher (ikke et gammelt dokument, der er ved at blive udskiftet). _prvLoading = en hentning er i gang.
let _prvGen = 0, _prvLoading = false;
function _prvWarm(f, url) {
  try {
    const w = f && f.contentWindow;
    return !!(w && !_prvLoading && f.dataset.prvLoaded === url && f.dataset.prvGen
      && String(w.__PRV_GEN) === f.dataset.prvGen && typeof w.runAnimationIN === 'function');
  } catch (e) { return false; }   // fx direkte src (andet origin) → aldrig "indlæst"
}

// PRW i TV-afviklingen: custom-grafik ligger på Supabase (andet origin), så vi kan ikke kalde ind i
// iframen. Hent HTML'en, injicér samme harness som on-air/agent-preview (fonts + __API_ORIGIN/
// __PROJEKT_ID) og auto-kald runAnimationIN — ellers sidder grafikken bare skjult (intet sker).
// __IS_PREVIEW=false → viser RIGTIGT projektdata (grafikken falder selv tilbage til demo hvis tom).
// msg (valgfri) = vmixData-besked med panelets nyeste data (_afvPrvMsg) — sendes ind lige før runAnimationIN, så
// preview ikke viser den (evt. 5 s CDN-cachede) tekst, grafikken selv hentede ved indlæsning.
async function _tvLoadPreview(url, container, mode, slot, msg) {
  const f = (container || document).querySelector('.grafik-preview-iframe');
  if (!f || !url) return;
  // PRW UD på en preview der ALLEREDE viser samme grafik: genindlæs IKKE — spil kun ud-animationen
  // direkte (srcdoc = samme origin). Ellers reloader iframen (grafikken forsvinder brat), spiller ind
  // og så ud = "går af → kommer på → går af". Direkte OUT giver en ren ud-animation.
  if (mode === 'out' && f.dataset.prvLoaded === url) {
    ++_prvGen; _prvLoading = false;   // en evt. igangværende indlæsning (ind) droppes
    try {
      const w = f.contentWindow;
      if (w && w.__PRV_BOOTED === false) w.__PRV_SKIP = true;   // har endnu ikke spillet ind → spil slet ikke ind
      else if (w && w.runAnimationOUT) w.runAnimationOUT();
    } catch (e) {}
    return;
  }
  const gen = ++_prvGen; _prvLoading = true;
  const origin = window.location.origin;
  const pid = aktivProjektId;
  let html = '';
  try { html = await fetch(url + (url.indexOf('?') > -1 ? '&' : '?') + '_cb=' + Date.now(), { cache: 'no-store' }).then(r => r.text()); }
  catch {   // fallback: direkte (uden auto-afspil) — kun hvis ingen nyere indlæsning er startet imens
    if (gen === _prvGen) { _prvLoading = false; f.removeAttribute('srcdoc'); f.src = url; delete f.dataset.prvGen; }
    return;
  }
  if (gen !== _prvGen) return;   // en nyere indlæsning (eller PRW UD) er startet imens → den vinder
  _prvLoading = false;
  const _ffCss = (typeof fontLib !== 'undefined' ? (fontLib || []) : [])
    .map(x => (typeof _fontFaceCss === 'function') ? _fontFaceCss(x) : '').filter(Boolean).join('');
  // slot sendes med, så preview viser NETOP rækkens sub/info (ikke demo/aktiv). Delay (600ms) giver
  // prefetch'en tid til at hente den rigtige data fra /api/vmix før runAnimationIN = FAKTISK indhold.
  const _slotJs = JSON.stringify(slot || '');
  // Data-beskeden lægges i boot-scriptet (< escapes, så tekst med "</script>" ikke bryder scriptet) og sendes
  // SYNKRONT ind (dispatchEvent) lige før runAnimationIN → grafikkens cache har den nyeste tekst.
  const _msgJs = JSON.stringify(msg || null).replace(/</g, '\\u003c');
  // __PRV_SLOT/__PRV_MSG læses FØRST når opstarten afspiller (600 ms efter load): vælges en anden blok imens,
  // opdaterer panelet blot de to (se _tvLoadPreviewStep) → den SENEST valgte vises, og der spilles ikke to gange.
  // __PRV_SKIP = PRW UD inden afspilning → spil slet ikke ind.
  const _boot = `window.__PROJEKT_ID=${JSON.stringify(pid || '')};window.__API_ORIGIN=${JSON.stringify(origin)};window.__IS_PREVIEW=false;`
    + `window.__PRV_MSG=${_msgJs};window.__PRV_GEN=${gen};window.__PRV_SLOT=${_slotJs};window.__PRV_BOOTED=false;window.__PRV_SKIP=false;`;
  const _pushJs = `try{if(window.__PRV_MSG)window.dispatchEvent(new MessageEvent('message',{data:window.__PRV_MSG}));}catch(e){}`;
  // mode 'out' (kold — intet indlæst endnu): vis en REN ud-animation. Grafikkens indhold skjules mens
  // den bygger ind (visibility:hidden beholder layout/måling), afsløres så fuldt PÅ og spiller ud →
  // ingen synlig ind-animation, ingen off→on→off. mode null (PRW): spil blot ind som normalt.
  const _runJs = mode === 'out'
    ? `document.documentElement.style.visibility='hidden';`
      + `window.addEventListener('load',function(){setTimeout(function(){window.__PRV_BOOTED=true;` + _pushJs
      + `try{window.runAnimationIN&&window.runAnimationIN(window.__PRV_SLOT);}catch(e){}`
      + `setTimeout(function(){document.documentElement.style.visibility='';`
      + `setTimeout(function(){try{window.runAnimationOUT&&window.runAnimationOUT();}catch(e){}},200);`
      + `},900);},600);});`
    : `window.addEventListener('load',function(){setTimeout(function(){window.__PRV_BOOTED=true;if(window.__PRV_SKIP)return;` + _pushJs
      + `try{window.runAnimationIN&&window.runAnimationIN(window.__PRV_SLOT);}catch(e){}},600);});`;
  const inject = `<link rel="stylesheet" href="${origin}/fonts.css"><style>${_ffCss}</style>`
    + `<script>${_boot}${_runJs}<\/script>`;
  // Funktion som erstatning: inject indeholder brugertekst (__PRV_MSG), og "$1"/"$&" i en tekst må ikke tolkes.
  const doc = html.replace(/(<html[^>]*>)/i, m => m + inject);
  f.removeAttribute('src');
  f.srcdoc = doc.includes('__PROJEKT_ID') ? doc : inject + html;
  f.dataset.prvLoaded = url; // husk hvilken grafik der er indlæst → PRW UD kan spille ren ud-animation
  f.dataset.prvGen = String(gen);
}

// Glat preview-step: er info-grafikken ALLEREDE indlæst i preview-iframen (persisterer på tværs af
// re-render) → kald dens runAnimationIN(slot)/runAnimationOUT() direkte (tekst-skift uden reload, som
// on-air). Ellers kold-indlæs via _tvLoadPreview. msg = frisk data (se _afvPrvMsg), sendes ind før runAnimationIN.
function _tvLoadPreviewStep(url, container, mode, slot, msg) {
  const f = (container || document).querySelector('.grafik-preview-iframe');
  // Kun "indlæst", når det er DENNE indlæsnings dokument, og grafikkens funktioner findes (_prvWarm). Midt i en
  // indlæsning (fx hurtig ↑/↓ i afviklingen) startes en ny — den nyeste vinder.
  if (_prvWarm(f, url)) {
    try {
      const w = f.contentWindow;
      if (w.__PRV_BOOTED === false) {
        // Indlæst, men opstarten har endnu ikke spillet sin første plads (venter 600 ms): skift blot HVAD den
        // skal vise — så spilles den senest valgte, og kun én gang.
        if (mode === 'out') w.__PRV_SKIP = true;
        else { w.__PRV_SLOT = String(slot || ''); w.__PRV_SKIP = false; if (msg) w.__PRV_MSG = w.JSON.parse(JSON.stringify(msg)); }
        return;
      }
      if (mode === 'out') { if (w.runAnimationOUT) w.runAnimationOUT(); }
      else { _prvDispatch(f, msg); if (w.runAnimationIN) w.runAnimationIN(String(slot || '')); }
    } catch (e) {}
    return;
  }
  _tvLoadPreview(url, container, mode, slot, msg);
}
// Send en vmixData-besked SYNKRONT ind i preview-rammen (srcdoc = samme origin) — så den ligger i grafikkens
// cache, før runAnimationIN kaldes. JSON-kopi: grafikken får sine egne objekter (ingen deling med panelet).
// __PRV_MSG opdateres også, så opstartens afspilning (hvis den ikke er sket endnu) bruger den nyeste tekst.
function _prvDispatch(f, msg) {
  if (!f || !msg) return;
  try {
    const w = f.contentWindow;
    const data = w.JSON.parse(JSON.stringify(msg));
    w.__PRV_MSG = data;
    w.dispatchEvent(new w.MessageEvent('message', { data }));
  } catch (e) {}
}

// TV: projektets egne (indlejrede) grafikker som rækker {cat,trig,name,color,prv}. Bruges af ALLE AF og Companion.
function _tvCustomRows() {
  const pid = aktivProjektId;
  const VALID_CAT = new Set(['sub', 'info', 'ticker', 'credit', 'custom', 'afstemning', 'vinder']);
  return (customGrafik || []).filter(cg => cg.overlay_mode === 'embed').map(cg => ({
    cat: VALID_CAT.has(cg.kategori) ? cg.kategori : 'custom',
    trig: cg.trigger_key, name: cg.label,
    color: cg.color || '#888888', prv: cg.file_url + '?p=' + encodeURIComponent(pid) + '&preview=1'
  }));
}

// COMPANION (HTTP POST) — links til hver sub, hver info-boks, hver egen grafik og hver makro.
// Vises under GRAFIK SETUP → COMPANION (TV). /api/trigger kører både enkelt-keys og hele makroer (?macro=).
function _tvCompanionHTML() {
  const origin = window.location.origin, pid = aktivProjektId;
  const allItems = _tvCustomRows();
  const catItems = cat => allItems.filter(r => r.cat === cat);
  if (!_companionToken) return '<div style="color:#999;font-size:14px;padding:4px 0">Henter token… genindlæs panelet hvis links mangler.</div>';
  const T = qs => `${origin}/api/trigger/${pid}?token=${_companionToken}&${qs}`;
  const row = (lbl, url, color) => `<div class="grafik-companion-row">
      <span class="grafik-companion-lbl"${color ? ` style="color:${color}"` : ''}>${esc(lbl)}</span>
      <span class="grafik-companion-url" title="${url}">${url}</span>
      <button class="copy-btn icon-btn" data-copy="${url}">⎘</button>
    </div>`;
  let html = '';
  // SUBS — ét PÅ-link pr. aktiv sub-plads + ét SUB AF (kræver en sub-grafik).
  const subGfx = catItems('sub')[0];
  if (subGfx) {
    const _subArr = (typeof subs !== 'undefined' ? subs : []);
    const _tvSubsList = (typeof tvSubs !== 'undefined' && tvSubs.length) ? tvSubs.slice().sort((a, b) => a - b) : Array.from({ length: 15 }, (_, i) => i + 1);
    html += '<div class="grafik-companion-subhead">SUBS</div>';
    for (const s of _tvSubsList) {
      const nv = (_subArr[s - 1] && (_subArr[s - 1].navn || '').trim()) ? ': ' + _subArr[s - 1].navn : '';
      html += row('Sub ' + s + nv, T(`key=${encodeURIComponent(subGfx.trig)}&value=in&slot=${s}`), subGfx.color);
    }
    html += row('SUB AF', T(`key=${encodeURIComponent(subGfx.trig)}&value=out`), subGfx.color);
  }
  // INFO — ét step-link pr. udfyldt boks (side 1 → 2 → … → ud) + ét INFO AF.
  const infoGfx = catItems('info')[0];
  if (infoGfx) {
    const bokse = (typeof infoBokse !== 'undefined' ? infoBokse : [])
      .map((b, i) => ({ slot: b.nr || i + 1, overskrift: b.overskrift || '', indhold: b.indhold || '' }))   // fast nummer
      .filter(b => b.overskrift.trim() || b.indhold.trim());
    if (bokse.length) {
      html += `<div class="grafik-companion-subhead" style="margin-top:${html ? '10px' : '0'}">INFO</div>`;
      html += bokse.map(b => row('Info ' + b.slot + (b.overskrift ? ': ' + b.overskrift : '') + ' ▶',
        T(`key=${encodeURIComponent(infoGfx.trig)}&value=step&slot=${b.slot}`), infoGfx.color)).join('');
      html += row('INFO AF', T(`key=${encodeURIComponent(infoGfx.trig)}&value=out`), infoGfx.color);
    }
  }
  // EGNE GRAFIK — øvrige grafikker PÅ/AF.
  const egne = allItems.filter(it => it.cat !== 'sub' && it.cat !== 'info');
  if (egne.length) {
    html += `<div class="grafik-companion-subhead" style="margin-top:${html ? '10px' : '0'}">EGNE GRAFIK</div>`;
    html += egne.map(it => row(it.name.toUpperCase() + ' PÅ', T(`key=${encodeURIComponent(it.trig)}&value=in`), it.color)
                         + row(it.name.toUpperCase() + ' AF', T(`key=${encodeURIComponent(it.trig)}&value=out`), it.color)).join('');
  }
  // MAKROER — hele makroen via ?macro=; sub/info-IN-trin uden fast plads får &slot= (udfyld i Companion).
  if ((typeof makroer !== 'undefined' ? makroer : []).length) {
    html += `<div class="grafik-companion-subhead" style="margin-top:${html ? '10px' : '0'}">MAKROER</div>`;
    html += makroer.map(m => {
      const hasSlot = (m.handlinger || []).some(h => (_isTvSubTrigger(h.key) || _isTvInfoTrigger(h.key)) && h.value !== 'out');
      return row(m.label.toUpperCase(), hasSlot ? T(`macro=${m.id}&slot=`) : T(`macro=${m.id}`), m.farve || '#4a9eff');
    }).join('');
  }
  return html || '<div style="color:#999;font-size:14px;padding:4px 0">Ingen grafik/makroer at trigge endnu.</div>';
}

// GRAFIK SETUP → MAKROER / COMPANION (kun TV). Tegnes når underfanen åbnes, og igen ved hver renderGrafik
// mens GRAFIK SETUP er åben (fx efter oprettet/rettet/slettet makro).
function renderTvMakroerSetup() {
  const el = document.getElementById('tvMakroerSetup');
  if (!el || typeof projektType === 'undefined' || projektType !== 'tv') return;
  el.innerHTML = _tvMacroerHTML();
  _wireTvMacroer(el);
}
function renderTvCompanionSetup() {
  const el = document.getElementById('tvCompanionSetup');
  if (!el || typeof projektType === 'undefined' || projektType !== 'tv') return;
  el.innerHTML = `<div class="grafik-section-head" style="margin:2px 0 8px;">COMPANION (HTTP POST)</div>
    <div class="grafik-companion-section" style="border:none;padding:0;">${_tvCompanionHTML()}</div>`;
  el.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => copyText(b.dataset.copy)));
}
function _renderTvSetupPanes() {
  if (!document.getElementById('tab-grafik-ops')?.classList.contains('active')) return;
  renderTvMakroerSetup();
  renderTvCompanionSetup();
}

// TV: topfanen AFVIKLING (tidl. GRAFIK) viser rundownen direkte — ingen underfaner. Højre side: PREVIEW +
// ON AIR-vinduer. Makroer og Companion-links ligger under GRAFIK SETUP. Kampdag bruger renderGrafik (urørt).
function renderGrafikTV(container) {
  container = container || document.getElementById('grafikList');
  if (!container) return;
  const origin = window.location.origin;
  const pid = aktivProjektId;
  grafiktActiveSubTab = 'afvikling';   // tastatur-afviklingen kræver denne værdi
  const allItems = _tvCustomRows();

  const contentHTML = _tvAfviklingHTML();

  const onairBlock = (title, url) => `
    <div style="margin-top:10px;">
      <div class="grafik-companion-head" style="margin-bottom:6px;">${title}</div>
      <div class="grafik-preview-box"><iframe class="grafik-onair-iframe" src="${url}"></iframe></div>
      <div style="display:flex;gap:6px;margin-top:6px;align-items:center;">
        <span class="grafik-companion-url" style="flex:1;font-size:10px;color:#555;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${url}">${url}</span>
        <button class="copy-btn icon-btn" data-copy="${url}">⎘</button>
      </div>
    </div>`;

  const prvUrl = grafiktActivePrvUrl || 'about:blank';
  const rightHTML = `
    <div>
      <div class="grafik-companion-head" style="margin-bottom:6px;">PREVIEW</div>
      <div class="grafik-preview-box"><iframe class="grafik-preview-iframe" src="${prvUrl}"></iframe></div>
    </div>
    ${onairBlock('ON AIR — MASTER', origin + '/master.html?p=' + pid)}
    ${onairBlock('ON AIR — SECONDARY', origin + '/secondary.html?p=' + pid)}
    ${onairBlock('ON AIR — FULLSCREEN', origin + '/fullscreen.html?p=' + pid)}`;

  // Rettefelt i afviklingen: husk hvilket felt der har fokus (+ markørposition), så en re-render (IN/OUT,
  // realtime) ikke smider markøren ud, mens man skriver. Teksten selv ligger i _afvEdit-bufferen.
  const _ae = document.activeElement;
  const _afvFoc = (_ae && _ae.dataset && _ae.dataset.afvField && _ae.closest('.afv-item'))
    ? { id: _ae.closest('.afv-item').dataset.itemId, f: _ae.dataset.afvField, s: _ae.selectionStart, e: _ae.selectionEnd }
    : null;

  const barHTML = `<button class="grafik-alle-af-btn" id="grafik-alle-af">■ ALLE AF</button>`;
  const existingWrap = container.querySelector('.grafik-v2-wrap');
  if (!existingWrap) {
    container.innerHTML = `
      <div class="grafik-v2-wrap">
        <div class="grafik-v2-left">
          <div class="grafik-v2-subtabs">${barHTML}</div>
          <div class="grafik-v2-content">${contentHTML}</div>
        </div>
        <div class="grafik-v2-right">${rightHTML}</div>
      </div>`;
  } else {
    // Højre side (PREVIEW/ON AIR-iframes) bevares mellem renders.
    existingWrap.querySelector('.grafik-v2-subtabs').innerHTML = barHTML;
    existingWrap.querySelector('.grafik-v2-content').innerHTML = contentHTML;
  }

  // ── Wiring ──
  const alleAf = container.querySelector('#grafik-alle-af');
  if (alleAf) alleAf.addEventListener('click', async () => {
    const keys = [...new Set(allItems.map(x => x.trig))];
    keys.forEach(k => { grafiktState[k] = 'out'; });
    renderGrafikTV(container);
    try { await Promise.all(keys.map(k => sbUpsert('settings', { projekt_id: aktivProjektId, key: k, value: 'out' }))); }
    catch { toast('Fejl ved ALLE AF', 'err'); }
  });

  container.querySelectorAll('[data-copy]').forEach(btn => {
    if (btn.dataset.bound) return; btn.dataset.bound = '1';   // højre panel persisterer -> undgå dobbelt-listeners
    btn.addEventListener('click', () => copyText(btn.dataset.copy));
  });

  _wireTvAfvikling(container);
  if (typeof _crTickStart === 'function') _crTickStart();   // credit-tid/nedtælling straks (og ticker, hvis den kører)
  if (_afvFoc) {
    const _el = [...container.querySelectorAll('.afv-item')].find(x => x.dataset.itemId === _afvFoc.id);
    const _inp = _el && [..._el.querySelectorAll('[data-afv-field]')].find(x => x.dataset.afvField === _afvFoc.f);
    if (_inp) { _inp.focus(); try { if (_afvFoc.s != null) _inp.setSelectionRange(_afvFoc.s, _afvFoc.e); } catch (e) {} }
  }
  _afvPrvSync(container);  // den viste blok rettet et andet sted → PREVIEW får den nye tekst
  _renderTvSetupPanes();   // GRAFIK SETUP åben → MAKROER/COMPANION følger med (fx efter ny makro)
}

// Type-label til afvikling-items.
function _afvTypeLabel(t) {
  return { sub: 'Sub', info: 'Info', credit: 'Credit', ticker: 'Ticker', custom: 'Grafik', afstemning: 'Afstemning', vinder: 'Vinder' }[t] || 'Grafik';
}
const _AFV_CAT_COLOR = { sub: '#4a9eff', info: '#00b894', ticker: '#aa66ff', credit: '#84cc16', custom: '#888888', afstemning: '#FFD233', vinder: '#D4AF37' };

// Puljen af UDFYLDTE grafik-enheder i projektet (til Afvikling-rundownen): hver udfyldt sub-plads, hver
// udfyldt info-boks, og hver credit/ticker/custom-grafik. ref = trig+':'+slot (unik id i gruppe-items).
// medTomme = true: også subs/info-bokse, der FINDES, men er tomme ({…, tom: true}) — de bliver stående (nedtonet) i
// afviklingens grupper og kan udfyldes med dobbeltklik, men kan ikke fyres og kommer ikke i GRAFIKKER.
function _tvAfviklingPool(medTomme) {
  const pool = [];
  const _pid = (typeof aktivProjektId !== 'undefined' ? aktivProjektId : '');
  (customGrafik || []).filter(g => g.overlay_mode === 'embed').forEach(g => {
    const cat = ['sub', 'info', 'ticker', 'credit', 'custom', 'afstemning', 'vinder'].includes(g.kategori) ? g.kategori : 'custom';
    // Credit tvinges limegrøn (uanset grafikkens egen g.color) — tydeligt forskellig fra info's teal og vMix' lilla.
    const color = (cat === 'credit') ? '#84cc16' : (g.color || _AFV_CAT_COLOR[cat] || '#888888');
    const prv = (g.file_url || '') + '?p=' + encodeURIComponent(_pid) + '&preview=1';   // preview-URL (PRW / auto-preview)
    if (cat === 'sub') {
      // Kun pladser, der findes i SUBS (tv_subs). En slettet plads kan stadig have tekst i hukommelsen hos andre
      // operatører (realtime får ikke DELETE af subs) eller have en række, der blev stående — den må ikke tælle med,
      // ellers lægger afviklingen den tilbage i GRAFIKKER (og to paneler kan skrive frem og tilbage).
      const _aktive = new Set(typeof tvSubs !== 'undefined' ? tvSubs : []);
      (typeof subs !== 'undefined' ? subs : []).forEach((s, i) => {
        if (!_aktive.has(i + 1)) return;
        if ((s.navn || '').trim() || (s.titel || '').trim())
          pool.push({ ref: g.trigger_key + ':' + (i + 1), trig: g.trigger_key, slot: String(i + 1), type: 'sub', label: s.navn || ('Sub ' + (i + 1)), titel: s.titel || '', color, prv });
        else if (medTomme)
          pool.push({ ref: g.trigger_key + ':' + (i + 1), trig: g.trigger_key, slot: String(i + 1), type: 'sub', label: 'Sub ' + (i + 1), titel: '', color, prv, tom: true });
      });
    } else if (cat === 'info') {
      (typeof infoBokse !== 'undefined' ? infoBokse : []).forEach((b, i) => {
        const fyldt = (b.overskrift || '').trim() || (b.indhold || '').trim() || (Array.isArray(b.sider) && b.sider.some(x => (x || '').trim()));
        if (fyldt)
          // ref = STABIL boks.id (så gruppe-items ikke skrider når info-bokse slettes/omrokeres);
          // slot = boksens FASTE nummer (nr) — til fyring, STEP og Companion.
          // pages = antal sider efter INFO-fanens regel (side 1 + øvrige ikke-tomme sider) → side-trin på IN/PRW.
          pool.push({ ref: g.trigger_key + ':' + (b.id || (i + 1)), trig: g.trigger_key, slot: String(b.nr || i + 1), type: 'info', label: b.overskrift || ('Info ' + (b.nr || i + 1)), indhold: (b.indhold || '').trim() || ((Array.isArray(b.sider) ? b.sider : []).map(x => (x || '').trim()).find(Boolean) || ''), color, prv,
            boxId: String(b.id || (i + 1)),
            pages: ((Array.isArray(b.sider) && b.sider.length) ? b.sider : [b.indhold || '']).filter((x, j) => j === 0 || (x || '').trim()).length });
        else if (medTomme)
          pool.push({ ref: g.trigger_key + ':' + (b.id || (i + 1)), trig: g.trigger_key, slot: String(b.nr || i + 1), type: 'info', label: 'Info ' + (b.nr || i + 1), indhold: '', color, prv,
            boxId: String(b.id || (i + 1)), pages: 1, tom: true });
      });
    } else if (cat === 'afstemning') {
      // Trin: navnene (1) + én pr. udfyldt deltager + sorteringen. Data i afstemData (settings 'afst:<trigger_key>').
      const _a = _afstData(g.trigger_key);
      pool.push({ ref: g.trigger_key + ':', trig: g.trigger_key, slot: '', type: cat, label: g.label, color, prv,
        pages: 1 + _afstSidste(_a), deltagere: _afstN(_a) });
    } else if (cat === 'vinder') {
      // Én side: overskrift + navn (settings 'vind:<trigger_key>'). Navnet står som rækkens undertekst.
      pool.push({ ref: g.trigger_key + ':', trig: g.trigger_key, slot: '', type: cat, label: g.label, color, prv,
        navn: _vindData(g.trigger_key).n || '' });
    } else {
      pool.push({ ref: g.trigger_key + ':', trig: g.trigger_key, slot: '', type: cat, label: g.label, color, prv });
    }
  });
  return pool;
}

// Er en pool-enhed ON AIR nu? (sub: aktiv plads matcher; info: live boks matcher; øvrige: trig live.)
function _afvItemLive(p) {
  if (!p) return false;
  const trigLive = (grafiktState[p.trig] || 'out') !== 'out';
  if (!trigLive) return false;
  if (p.type === 'sub') return String(typeof activeSubSlot !== 'undefined' ? activeSubSlot : '') === String(p.slot);
  if (p.type === 'info') return String(grafiktState['_info_slot'] || '').split('.')[0] === String(p.slot);
  return true;
}

// Makroer der matcher en grafik-enhed (samme trigger_key, ikke-'out', og enten samme plads eller fri plads).
function _afvMatchingMakroer(item) {
  return (makroer || []).filter(m => (m.handlinger || []).some(h =>
    h.key === item.trig && h.value !== 'out' &&
    (!item.slot || !h.slot || String(h.slot) === String(item.slot))
  ));
}

// GRAFIK SETUP → MAKROER (kun TV): makroerne — opret/rediger/slet/KØR + drag-omorden.
function _tvMacroerHTML() {
  const rows = (makroer || []).length
    ? makroer.map(m => {
        const summary = (m.handlinger || []).map(h => {
          if (h.key === 'wait') return `⏱ ${h.value}s`;
          if (h.key === 'alle_af') return '■ ALLE AF';
          return `${_makroKeyLabel(h.key)}: ${h.value === 'in' ? 'PÅ' : h.value === 'step' ? 'STEP ▶' : 'AF'}`;
        }).join(' · ');
        const fireOn = (m.handlinger || []).some(h => h.key !== 'wait' && h.key !== 'alle_af' && h.value !== 'out');
        return `<div class="grafik-block mac-row" draggable="true" data-makro-id="${m.id}" style="--g-color:${m.farve || '#4a9eff'}">
          <span class="afv-drag-handle" style="color:#555;font-size:18px;user-select:none;flex-shrink:0;cursor:grab;padding:0 6px 0 2px;">⠿</span>
          <div class="grafik-block-info">
            <span class="grafik-block-name">${esc(m.label.toUpperCase())}</span>
            ${summary ? `<span class="grafik-block-sub" style="color:#666">${esc(summary)}</span>` : ''}
          </div>
          <div class="grafik-block-actions">
            <button class="grafik-btn-prw mac-edit-btn" data-id="${m.id}" title="Redigér">✎</button>
            <button class="grafik-btn-prw mac-del-btn" data-id="${m.id}" title="Slet" style="color:#c44">✕</button>
            <button class="${fireOn ? 'grafik-btn-in' : 'grafik-btn-out'} mac-fire-btn" data-id="${m.id}">▶ KØR</button>
          </div>
        </div>`;
      }).join('')
    : `<div class="grafik-v2-empty">Ingen makroer endnu — klik ＋ Tilføj for at bygge en.</div>`;
  return `
    <div class="grafik-section-head" style="display:flex;align-items:center;justify-content:space-between;margin:2px 0 8px;">
      MAKROER
      <button class="grafik-btn-prw" style="padding:4px 10px;font-size:11px;border-radius:4px;" onclick="openMakroModal()">＋ Tilføj</button>
    </div>
    <div id="mac-list">${rows}</div>`;
}

// AFVIKLING-fanen: samlet grafik-rundown. ØVERST hovedlisten (internt "GRAFIKKER"/afviklingPulje) — en
// redigerbar LISTE (dubletter tilladt) over udfyldte grafikker, fyrbare direkte. Nedenunder GRUPPER
// (kollapsbare). Items trækkes (SortableJS) mellem lister og omrokeres; KOPIÉR laver dubletter, TRÆK flytter.
// Samme grafik kan stå flere steder. DOBBELTKLIK åbner rettefeltet (tekst + køremåde); PRW/IN/OUT er altid synlige.
function _tvAfviklingHTML() {
  const pool = _tvAfviklingPool();
  const poolByRef = {}; pool.forEach(p => { poolByRef[p.ref] = p; });
  const alle = _tvAfviklingPool(true);   // + tomme (kun til grupperne)
  const alleByRef = {}; alle.forEach(p => { alleByRef[p.ref] = p; });
  const grupper = (afviklingGrupper || []).slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));

  // Migration (1. render efter opgradering): byg GRAFIKKER-listen fra den gamle afledte palet, så udseendet
  // bevares (refs der IKKE var trukket-skjult), og persistér. Pool er klar her.
  if (_afvNeedMigrate && _afvSourcesReady()) {   // migrér kun fra en KOMPLET pool (ellers gemmes en tom liste)
    _afvNeedMigrate = false;
    const asg = new Set(); grupper.forEach(g => (g.items || []).forEach(it => asg.add(it.ref)));
    afviklingPulje = pool.filter(p => !(_afvMigHidden.has(p.ref) && asg.has(p.ref)))
                         .map(p => ({ id: crypto.randomUUID(), ref: p.ref, mode: _afvMigModes[p.ref] || '' }));
    _afvMigModes = {}; _afvMigHidden = new Set();
    saveAfviklingPulje();
  }
  // GRAFIKKER er nu en EKSPLICIT liste (dubletter tilladt). Hold den synk med udfyldte grafikker: nye dukker op,
  // tømte forsvinder. Fire-and-forget gem hvis noget ændrede sig (ingen re-render → in-memory er allerede korrekt).
  if (_afvSyncPulje(pool, alle)) saveAfviklingPulje();
  const puljeItems = afviklingPulje.map(it => ({ it, p: poolByRef[it.ref] })).filter(x => x.p);

  // Fælles række-builder (bruges af både hovedlisten og grupper). key = item.id (unik, også i puljen nu).
  // PRW / < OUT / > IN står altid yderst til højre; rettefeltet (dobbeltklik) foldes ud under navnelinjen.
  const _rowHTML = (p, ctx) => {
    const key = ctx.key;
    const sel = _afvMultiSel.has(key) ? ' selected' : '';
    const dataAttr = ctx.pulje ? 'data-pulje="1"' : ('data-grp="' + ctx.grpId + '"');
    if (!p) {
      return `<div class="afv-item afv-item-missing${sel}" data-item-id="${key}" data-ref="${esc(ctx.ref)}" ${dataAttr} style="--g-color:#444">
        <span class="afv-drag-handle">⠿</span>
        <div class="grafik-block-info"><span class="grafik-block-name muted">(grafik findes ikke længere)</span>
          <span class="grafik-block-sub afv-item-sub">Tryk Delete for at fjerne den</span></div>
      </div>`;
    }
    const macros = _afvMatchingMakroer(p);
    const ed = _afvEdit.get(key);   // rettebuffer, hvis rækken er åben for rettelse (dobbeltklik)
    let mode = (ed ? ed.mode : ctx.mode) || (macros[0] ? macros[0].id : 'raw');
    if (mode !== 'raw' && !macros.some(m => m.id === mode)) mode = macros[0] ? macros[0].id : 'raw';
    const modeOpts = macros.map(m => `<option value="${m.id}"${mode === m.id ? ' selected' : ''}>Makro: ${esc(m.label)}</option>`).join('')
      + `<option value="raw"${mode === 'raw' ? ' selected' : ''}>Rå ${esc(_afvTypeLabel(p.type))}</option>`;
    const isLive = _afvItemLive(p);
    const live = isLive ? ' afv-live' : '';
    const pages = p.pages || 1;
    // Undertekst: sub → titlen; info → første 15 tegn af indholdet; øvrige → type-label (uden pladsnr.).
    // Info med flere sider: "· N sider" bagefter, så man kan se hvor mange trin grafikken har.
    const _subTxt = p.type === 'sub'  ? (p.titel || '')
                  : p.type === 'info' ? ((p.indhold || '').slice(0, 15) + ((p.indhold || '').length > 15 ? '…' : ''))
                  : (p.type === 'vinder' && p.navn) ? p.navn
                  : _afvTypeLabel(p.type);
    const _pagesTxt = p.type === 'afstemning' ? ` · ${p.deltagere || 0} ${p.deltagere === 1 ? 'deltager' : 'deltagere'}` : (pages > 1 ? ` · ${pages} sider` : '');
    // Credit: samlet tid — og nedtælling, mens rullet kører (opdateres af _crUpdateTimers, app-credits.js).
    const _crTid = (p.type === 'credit' && typeof _crTimerHTML === 'function') ? ' · ' + _crTimerHTML(p.trig) : '';
    // Egen grafik med auto-skjul (fx konfetti): samlet tid — og nedtælling, mens den kører (_ahUpdate).
    const _ahTid = (p.type !== 'credit' && p.type !== 'sub' && p.type !== 'info' && _ahSek(p.trig) > 0) ? ' · ' + _ahTimerHTML(p.trig) : '';
    // PRW-knappen viser NÆSTE trin i PREVIEW: PRW IN → (PRW 2/3 → …) → PRW OUT.
    const prvOn = _afvPrvKey === key;
    const _fix = _afvBtnFix;
    // IN-knappen for info med flere sider viser næste trin ON AIR: > IN → 2/3 → 3/3 (sidste = færdig).
    let inLbl = '&gt; IN', inDone = false;
    if (p.type === 'info' && pages > 1 && isLive) {
      const lp = _afvLivePage(p);
      inDone = lp >= pages;
      inLbl = `${Math.min(lp + 1, pages)}/${pages}`;   // kort ("2/3") → smallere end "> IN" → samme knapbredde
    }
    // Afstemning on air: næste deltager ("1/6" … "6/6"); efter sidste er IN færdig (< OUT tager af).
    if (p.type === 'afstemning' && isLive) {
      const n = pages - 1, trin = Math.min(_afstData(p.trig).trin || 0, n);
      inDone = trin >= n;
      if (n > 0) inLbl = `${Math.min(trin + 1, n)}/${n}`;   // uden deltagere: "> IN" (deaktiveret), ikke "0/0"
    }
    // Rettefelt (dobbeltklik): sub = navn/titel/side · info = overskrift + sider · øvrige = kun køremåde.
    // Flueben "som skrevet" (ellers VERSALER i grafikken). Skriver til bufferen som de øvrige felter.
    const _friCb = (f, on, lbl, tip) => friCbHTML(`data-afv-field="${f}"`, on, lbl, tip);
    let editHTML = '';
    if (ed) {
      const c = ed.c;
      let fields = '';
      if (ed.type === 'sub') {
        // Hvert "som skrevet"-flueben står direkte UNDER det felt, det virker på.
        fields = `<div class="afv-edit-row">
          <div class="afv-edit-col">
            <input class="form-input" data-afv-field="navn" value="${esc(c.navn)}" placeholder="Navn">
            ${_friCb('navn_fri', c.navn_fri, 'Som skrevet', 'Vis navnet præcis som skrevet (ellers VERSALER)')}
          </div>
          <div class="afv-edit-col">
            <input class="form-input" data-afv-field="titel" value="${esc(c.titel)}" placeholder="Titel">
            ${_friCb('titel_fri', c.titel_fri, 'Som skrevet', 'Vis titlen præcis som skrevet (ellers VERSALER)')}
          </div>
          ${sideSelectHTML('data-afv-field="side"', c.side)}
        </div>`;
      } else if (ed.type === 'info') {
        const flere = c.sider.length > 1;
        // Overskriftens flueben under overskriften; indholdets under siderne (gælder alle sider).
        fields = `<input class="form-input" data-afv-field="overskrift" value="${esc(c.overskrift)}" placeholder="Overskrift">`
          + _friCb('overskrift_fri', c.overskrift_fri, 'Som skrevet', 'Vis overskriften præcis som skrevet (ellers VERSALER)')
          + c.sider.map((s, i) => `<div class="afv-edit-side">
              ${flere ? `<span class="afv-edit-sidelbl">SIDE ${i + 1}</span>` : ''}
              <div class="afv-edit-ta">
                <div class="info-ta-wrap"><textarea class="form-input" rows="2" data-afv-field="sidetekst:${i}" placeholder="${i ? 'Side ' + (i + 1) : 'Indhold'}">${esc(s)}</textarea></div>
                <div class="info-char-count afv-char-count"></div>
              </div>
              ${i > 0 ? `<button class="btn info-side-del afv-edit-sidedel" data-side="${i}" title="Fjern side">✕</button>` : ''}
            </div>`).join('')
          + _friCb('indhold_fri', c.indhold_fri, flere ? 'Som skrevet (alle sider)' : 'Som skrevet', 'Vis indholdet (alle sider) præcis som skrevet (ellers VERSALER)')
          + (c.sider.length < (typeof INFO_MAX_SIDER !== 'undefined' ? INFO_MAX_SIDER : 5)
            ? `<button class="btn info-side-add afv-edit-sideadd">＋ Tilføj side</button>` : '');
      } else if (ed.type === 'afstemning') {
        // Titel + 6 deltagere (navn + procent). Tomme navne vises ikke i grafikken.
        fields = `<input class="form-input" data-afv-field="titel" value="${esc(c.titel)}" placeholder="Titel">`
          + c.d.map((r, i) => `<div class="afv-edit-row afv-afst-row">
              <span class="afv-edit-sidelbl">${i + 1}</span>
              <input class="form-input afv-afst-navn" data-afv-field="navn:${i}" value="${esc(r.navn)}" placeholder="Navn">
              <input class="form-input afv-afst-pct" data-afv-field="pct:${i}" value="${esc(r.pct)}" placeholder="%" inputmode="decimal">
              <span class="afv-afst-pctlbl">%</span>
            </div>`).join('')
          // Sidste række: "Tilbage" under navnene og "Ryd procenter" under procentfelterne (højrestillet som dem).
          + `<div class="afv-edit-row afv-afst-row afv-afst-bund">
              <span class="afv-edit-sidelbl"></span>
              <div class="afv-afst-rest">${_afstRestTxt(c.d)}</div>
              <button class="btn info-side-add afv-afst-ryd" title="Tøm alle procentfelter (gemmes først med GEM)">Ryd procenter</button>
              <span class="afv-afst-pctlbl" aria-hidden="true" style="visibility:hidden">%</span>
            </div>`;
      } else if (ed.type === 'vinder') {
        fields = `<input class="form-input" data-afv-field="o" value="${esc(c.o)}" placeholder="Overskrift">`
          + `<input class="form-input" data-afv-field="n" value="${esc(c.n)}" placeholder="Navn">`;
      }
      editHTML = `<div class="afv-item-edit">
        ${fields}
        <div class="afv-edit-bar">
          <select class="afv-item-mode" title="Køremåde">${modeOpts}</select>
          <button class="grafik-btn-prw afv-item-copy" title="Kopiér grafik (bliver i hovedlisten — indsæt i en gruppe)">⧉</button>
          <button class="btn-sm save afv-edit-save" title="Gem rettelsen (dobbeltklik på blokken lukker og gemmer også)">GEM</button>
        </div>
      </div>`;
    }
    // Tom blok: kan ikke sættes på (ingen PRW/IN), men kan altid tages AF (< OUT) — fx en sub, der blev gemt tom,
    // mens den var på skærmen.
    if (p.tom) return `<div class="afv-item afv-item-tom${ed ? ' editing' : ''}${sel}${live}" data-item-id="${key}" data-ref="${esc(p.ref)}" ${dataAttr} style="--g-color:${p.color}" title="${ed ? 'Dobbeltklik for at lukke (gemmer ændringer)' : 'Dobbeltklik for at udfylde'}">
      <span class="afv-drag-handle">⠿</span>
      <div class="grafik-block-info"><span class="grafik-block-name">${esc(p.label)} (tom)</span></div>
      <div class="afv-item-main"><button class="grafik-btn-out afv-item-out" title="Sluk grafikken">&lt; OUT</button></div>
      ${editHTML}
    </div>`;
    return `<div class="afv-item${ed ? ' editing' : ''}${sel}${live}" data-item-id="${key}" data-ref="${esc(p.ref)}" ${dataAttr} style="--g-color:${p.color}" title="${ed ? 'Dobbeltklik for at lukke (gemmer ændringer)' : 'Dobbeltklik for at rette grafikken'}">
      <span class="afv-drag-handle">⠿</span>
      <div class="grafik-block-info">
        <span class="grafik-block-name">${esc(p.label)}</span>
        ${(_subTxt || _pagesTxt) ? `<span class="grafik-block-sub afv-item-sub">${esc(_subTxt)}${_pagesTxt}${_crTid}${_ahTid}</span>` : ''}
      </div>
      <div class="afv-item-main">
        ${p.type === 'afstemning' ? `<button class="grafik-btn-prw afv-afst-forfra" style="margin-right:8px;" title="Forfra: næste IN viser navnene igen (on air: straks tilbage til navnene)">↺</button>` : ''}
        <button class="grafik-btn-prw afv-item-prw-step${prvOn ? ' active' : ''}" style="margin-right:8px;" title="Preview: ét tryk = næste trin (PRW IN → … → PRW OUT)">${_afvPrwBtnHTML(key, pages)}</button>
        <button class="grafik-btn-out afv-item-out" title="Sluk grafikken">&lt; OUT</button>
        <button class="grafik-btn-in afv-item-fire"${inDone ? ' disabled' : ''} title="${pages > 1 ? 'Ét tryk = næste side on air' : 'Kør valgt måde'}">${_fix('&gt; IN', inLbl)}</button>
      </div>
      ${editHTML}
    </div>`;
  };

  const puljeRows = puljeItems.length
    ? puljeItems.map(x => _rowHTML(x.p, { key: x.it.id, ref: x.it.ref, mode: x.it.mode, pulje: true })).join('')
    : '<div class="grafik-v2-empty" style="margin:0;">Ingen udfyldte grafikker endnu — udfyld subs/info eller opret grafik.</div>';

  const grpHTML = grupper.map((grp, gi) => {
    const items = grp.items || [];
    const collapsed = !!grp.collapsed;
    const itemRows = items.length
      ? items.map(it => _rowHTML(poolByRef[it.ref] || alleByRef[it.ref], { key: it.id, ref: it.ref, mode: it.mode, grpId: grp.id, pulje: false })).join('')
      : `<div class="grafik-v2-empty afv-grp-empty" style="margin:4px 0;">Tom gruppe — træk grafik hertil fra puljen.</div>`;
    return `<div class="afv-grp${collapsed ? ' collapsed' : ''}" data-grp-id="${grp.id}">
      <div class="afv-grp-head${_afvSelGrp === grp.id ? ' afv-grp-selected' : ''}" data-grp="${grp.id}" title="Klik = markér gruppen · træk for at flytte gruppen op/ned">
        <button class="afv-grp-collapse" data-grp="${grp.id}" title="${collapsed ? 'Fold ud' : 'Fold sammen'}">${collapsed ? '▸' : '▾'}</button>
        <span class="afv-grp-navn">${esc(grp.navn)}</span>
        <span class="afv-grp-count">${items.length}</span>
        <div class="afv-grp-tools">
          ${_afvClip && _afvClip.kind === 'item' ? `<button class="grafik-btn-prw afv-grp-paste" data-grp="${grp.id}" title="Indsæt kopieret grafik her">📋 Indsæt</button>` : ''}
          <button class="grafik-btn-prw afv-grp-copy" data-grp="${grp.id}" title="Kopiér hele gruppen">⧉</button>
          <button class="grafik-btn-prw afv-grp-rename" data-grp="${grp.id}" title="Omdøb gruppe">✎</button>
          <button class="grafik-btn-prw afv-grp-del" data-grp="${grp.id}" title="Slet gruppe" style="color:#c44">🗑</button>
        </div>
      </div>
      <div class="afv-item-list" data-grp="${grp.id}"${collapsed ? ' style="display:none"' : ''}>${itemRows}</div>
    </div>`;
  }).join('');

  return `
    <div style="display:flex;justify-content:flex-end;margin:2px 0 8px;">
      <button class="grafik-btn-prw afv-grp-ny" style="padding:4px 10px;font-size:11px;border-radius:4px;">＋ Ny gruppe</button>
    </div>
    <div class="afv-pulje">
      <div class="afv-item-list afv-pulje-list" id="afv-pulje">${puljeRows}</div>
    </div>
    <div id="afv-grupper">${grpHTML || '<div class="grafik-v2-empty">Ingen grupper endnu.</div>'}</div>`;
}

// Generisk drag-omorden for en liste (genbruges af Macroer + Afvikling-items). onReorder(rows) kaldes med
// rækkerne i ny DOM-rækkefølge når et drop er sket. parentElement-tjek holder nestede lister adskilt.
function _wireDragReorder(listEl, rowSel, onReorder) {
  if (!listEl || listEl.dataset.dndInit) return;
  listEl.dataset.dndInit = '1';
  let dragSrc = null, dropped = false;
  const _clr = () => listEl.querySelectorAll('.drag-over-top,.drag-over-bottom').forEach(r => r.classList.remove('drag-over-top', 'drag-over-bottom'));
  listEl.addEventListener('dragstart', e => {
    dragSrc = e.target.closest(rowSel);
    if (!dragSrc || dragSrc.parentElement !== listEl) { dragSrc = null; return; }
    dropped = false; e.dataTransfer.effectAllowed = 'move';
    setTimeout(() => dragSrc && dragSrc.classList.add('dragging'), 0);
  });
  listEl.addEventListener('dragover', e => {
    if (!dragSrc) return;
    e.preventDefault(); const row = e.target.closest(rowSel); _clr();
    if (row && row !== dragSrc && row.parentElement === listEl) { const rect = row.getBoundingClientRect(); row.classList.add(e.clientY < rect.top + rect.height / 2 ? 'drag-over-top' : 'drag-over-bottom'); }
  });
  listEl.addEventListener('dragleave', e => { if (!listEl.contains(e.relatedTarget)) _clr(); });
  listEl.addEventListener('drop', e => {
    if (!dragSrc) return;
    e.preventDefault(); const target = e.target.closest(rowSel); _clr();
    if (!target || target === dragSrc || target.parentElement !== listEl) return;
    const rect = target.getBoundingClientRect();
    listEl.insertBefore(dragSrc, e.clientY < rect.top + rect.height / 2 ? target : target.nextSibling);
    dropped = true;
  });
  listEl.addEventListener('dragend', async () => {
    dragSrc && dragSrc.classList.remove('dragging'); _clr(); dragSrc = null;
    if (!dropped) return; dropped = false;
    try { await onReorder([...listEl.querySelectorAll(rowSel)]); } catch { toast('Fejl ved gem af rækkefølge', 'err'); }
  });
}

function _wireTvMacroer(container) {
  container.querySelectorAll('.mac-fire-btn').forEach(btn => btn.addEventListener('click', () => fireMakro(btn.dataset.id)));
  container.querySelectorAll('.mac-edit-btn').forEach(btn => btn.addEventListener('click', () => openMakroModal(btn.dataset.id)));
  container.querySelectorAll('.mac-del-btn').forEach(btn => btn.addEventListener('click', () => deleteMakro(btn.dataset.id)));
  _wireDragReorder(container.querySelector('#mac-list'), '.mac-row', async rows => {
    await Promise.all(rows.map((row, idx) => sbPatch('projekt_makroer?id=eq.' + row.dataset.makroId, { sort_order: idx })));
    await loadMakroer();
    renderGrafik();   // afvikling (køremåde-valg) + GRAFIK SETUP → MAKROER/COMPANION følger med
  });
}

// ── Afvikling-gruppe-CRUD (TV) ──
function _afvFindGrp(id) { return (afviklingGrupper || []).find(g => g.id === id); }
async function _afvAddGruppe() {
  const navn = (prompt('Navn på ny gruppe:', 'Gruppe ' + ((afviklingGrupper || []).length + 1)) || '').trim();
  if (!navn) return;
  const sort_order = afviklingGrupper.length ? Math.max(...afviklingGrupper.map(g => g.sort_order || 0)) + 1 : 0;
  afviklingGrupper.push({ id: crypto.randomUUID(), navn, sort_order, items: [] });
  await saveAfviklingGrupper('Gruppe oprettet'); renderGrafik();
}
async function _afvRenameGrp(id) {
  const g = _afvFindGrp(id); if (!g) return;
  const navn = (prompt('Nyt navn:', g.navn) || '').trim();
  if (!navn || navn === g.navn) return;
  g.navn = navn; await saveAfviklingGrupper('Omdøbt'); renderGrafik();
}
async function _afvDelGrp(id) {
  const g = _afvFindGrp(id); if (!g) return;
  if (!confirm(`Slet gruppen "${g.navn}"?`)) return;
  afviklingGrupper = afviklingGrupper.filter(x => x.id !== id);
  await saveAfviklingGrupper('Gruppe slettet');
  renderGrafik();   // _afvSyncPulje ved render bringer evt. hjemløse grafikker tilbage i GRAFIKKER
}
// Kopiér en HEL gruppe → ny gruppe "… (kopi)" lige under kilden, items klonet med egne id'er (samme ref+mode).
async function _afvCopyGroup(id) {
  const src = _afvFindGrp(id); if (!src) return;
  const dup = {
    id: crypto.randomUUID(),
    navn: (src.navn || 'Gruppe') + ' (kopi)',
    sort_order: 0, collapsed: false,
    items: (src.items || []).map(it => ({ id: crypto.randomUUID(), ref: it.ref, mode: it.mode || '' }))
  };
  const sorted = (afviklingGrupper || []).slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const i = sorted.findIndex(x => x.id === id);
  sorted.splice(i < 0 ? sorted.length : i + 1, 0, dup);
  sorted.forEach((g, idx) => { g.sort_order = idx; });
  afviklingGrupper = sorted;
  await saveAfviklingGrupper('Gruppe kopieret'); renderGrafik();
}
// Gruppe-rækkefølge læst fra DOM efter et gruppe-drag (SortableJS på #afv-grupper).
async function _afvReorderGroupsFromDom(container) {
  const order = [...container.querySelectorAll('#afv-grupper > .afv-grp')].map(el => el.dataset.grpId);
  const pos = {}; order.forEach((id, i) => { pos[id] = i; });
  (afviklingGrupper || []).forEach(g => { if (pos[g.id] != null) g.sort_order = pos[g.id]; });
  await saveAfviklingGrupper(); renderGrafik();
}
async function _afvToggleCollapse(id) {
  const g = _afvFindGrp(id); if (!g) return;
  g.collapsed = !g.collapsed;
  await saveAfviklingGrupper(); renderGrafik();
}
// Resolvér {p, mode} fra et .afv-item-element (gruppe eller pulje). Modul-niveau, så BÅDE klik-handlere og
// den én-gang-bundne tastatur-afvikling kan bruge den mod den levende DOM.
// medTomme = true: også tomme blokke (rettefeltet). Standard: kun udfyldte — så en tom blok aldrig kan fyres.
function _afvCtxFromEl(el, medTomme) {
  if (!el) return null;
  const ref = el.dataset.ref; if (!ref) return null;
  const p = _tvAfviklingPool(medTomme).find(x => x.ref === ref); if (!p) return null;
  let rawMode;
  if (el.dataset.pulje === '1') { const it = afviklingPulje.find(x => x.id === el.dataset.itemId); rawMode = it ? (it.mode || '') : ''; }
  else { const g = _afvFindGrp(el.dataset.grp); const it = g && (g.items || []).find(x => x.id === el.dataset.itemId); rawMode = it ? (it.mode || '') : ''; }
  const macros = _afvMatchingMakroer(p);
  let mode = rawMode || (macros[0] ? macros[0].id : 'raw');
  if (mode !== 'raw' && !macros.some(m => m.id === mode)) mode = macros[0] ? macros[0].id : 'raw';
  return { p, mode };
}

// Fast knapbredde: en usynlig "bredeste tekst" stables under den aktuelle (CSS grid) → knappen skifter aldrig størrelse.
function _afvBtnFix(widest, cur) {
  return `<span class="afv-btn-fix"><span aria-hidden="true">${widest}</span><span>${cur}</span></span>`;
}
// PRW-knappens indhold: NÆSTE trin i PREVIEW — PRW IN → (PRW 2/3 → …) → PRW OUT.
function _afvPrwBtnHTML(key, pages) {
  const on = _afvPrvKey === key;
  const lbl = !on ? 'PRW IN' : (_afvPrvPage < pages ? `PRW ${_afvPrvPage + 1}/${pages}` : 'PRW OUT');
  return _afvBtnFix('PRW OUT', lbl);
}
// Opdatér KUN PRW-knapperne på stedet (tekst + active) — ingen fuld re-render, så et dobbeltklik på samme
// blok stadig rammer det samme element.
function _afvUpdatePrwBtns(container) {
  const pool = _tvAfviklingPool();
  (container || document).querySelectorAll('.afv-item').forEach(el => {
    const b = el.querySelector('.afv-item-prw-step'); if (!b) return;
    const p = pool.find(x => x.ref === el.dataset.ref);
    b.innerHTML = _afvPrwBtnHTML(el.dataset.itemId, (p && p.pages) || 1);
    b.classList.toggle('active', _afvPrvKey === el.dataset.itemId);
  });
}
// Den MARKEREDE blok vises automatisk i PREVIEW (klik eller ↑/↓). Debounce, så en holdt pil ikke henter
// grafikken igen og igen. Samme grafikfil allerede indlæst → runAnimationIN(slot) direkte (hurtigt tekst-skift);
// ellers indlæses den, og ind-animationen spiller. PRW-knappen tager den ud / bladrer i info-sider som før.
let _afvAutoPrvT = null;
function _afvAutoPreview(el, container) {
  clearTimeout(_afvAutoPrvT);
  const key = el && el.dataset.itemId;
  _afvAutoPrvT = setTimeout(() => {
    // Find blokken på id NU: et dobbeltklik tegner den forfra i mellemtiden (det gamle element er så væk).
    const cur = key && [...(container || document).querySelectorAll('.afv-item')].find(x => x.dataset.itemId === key);
    if (!cur || cur.classList.contains('afv-item-missing')) return;
    if (_afvPrvKey === key) return;            // vises allerede
    const r = _afvCtxFromEl(cur); if (!r || !r.p.prv) return;
    _afvPrvKey = key; _afvPrvPage = 1;
    const ed = _afvEdit.get(key);
    const msg = _afvPrvMsg(r.p, ed && ed.c);
    _afvPrvSig = _afvSigOf(r.p, msg);
    _tvLoadPreviewStep(r.p.prv, container, null, r.p.type === 'afstemning' ? _afstPrvSlot(r.p, 1, ed && ed.c)
      : r.p.type === 'vinder' ? _vindPrvSlot(r.p, ed && ed.c) : r.p.slot, msg);
    _afvUpdatePrwBtns(container);
  }, 150);
}

// Signatur af det, PREVIEW viser (sub: hele beskeden · info: kun den viste boks + dens plads) — så
// _afvPrvSync kun sender, når den viste bloks data faktisk har ændret sig.
let _afvPrvSig = '';
function _afvSigOf(p, msg) {
  if (!p || !msg) return '';
  if (msg.kind === 'info') return JSON.stringify((msg.bokse || [])[(parseInt(p.slot, 10) || 1) - 1] || null) + '#' + p.slot;
  return JSON.stringify(msg);
}
// Den viste blok er rettet et andet sted (SUBS/INFO-fanen, en anden operatør, eget gem): send den nye tekst til
// PREVIEW (sub: teksten skifter på stedet · info: blødt tekstskift). Kaldes sidst i renderGrafikTV. Er rammen
// midt i en indlæsning, prøves igen ved næste tegning (signaturen gemmes kun, når der faktisk er sendt).
function _afvPrvSync(container) {
  if (!_afvPrvKey) return;
  const el = [...container.querySelectorAll('.afv-item')].find(x => x.dataset.itemId === _afvPrvKey);
  const r = el && _afvCtxFromEl(el); if (!r || !r.p.prv) return;
  const ed = _afvEdit.get(_afvPrvKey);
  const msg = _afvPrvMsg(r.p, ed && ed.c); if (!msg) return;
  const sig = _afvSigOf(r.p, msg);
  if (sig === _afvPrvSig) return;
  const f = container.querySelector('.grafik-preview-iframe');
  if (!_prvWarm(f, r.p.prv)) return;
  _afvPrvSig = sig;
  if (r.p.type === 'sub') { _prvDispatch(f, msg); return; }
  if (r.p.type === 'afstemning') { _tvLoadPreviewStep(r.p.prv, container, null, _afstPrvSlot(r.p, _afvPrvPage, ed && ed.c), null); return; }
  if (r.p.type === 'vinder') { _tvLoadPreviewStep(r.p.prv, container, null, _vindPrvSlot(r.p, ed && ed.c), null); return; }
  const n = (ed && ed.c && ed.c.sider) ? ed.c.sider.length : (r.p.pages || 1);
  _tvLoadPreviewStep(r.p.prv, container, null, r.p.slot + '.' + Math.min(Math.max(1, _afvPrvPage || 1), n), msg);
}

// PREVIEW-data: samme vmixData-besked som master.html sender til on-air-grafikken. Preview-rammen henter selv
// kun data én gang (ved indlæsning) — uden beskeden viste den gammel tekst efter rettelser (SUBS/INFO/
// afviklingen) og intet for nye subs. c = rettebuffer (live preview mens man retter); ellers panelets data.
// PRW-slot for en afstemning: side 1 = navnene (trin 0), side k = deltager k-1. c = rettebuffer (live).
function _afstPrvSlot(p, page, c) {
  return _afstSlot(c && c.d ? { titel: c.titel, d: c.d } : _afstData(p.trig), Math.max(1, page || 1) - 1);
}
function _afvPrvMsg(p, c) {
  if (!p) return null;
  // Afstemning: data rider i slot'et — beskeden bruges kun til at mærke, at den viste afstemning er rettet.
  if (p.type === 'afstemning') return { type: 'vmixData', kind: 'afstemning', data: (c && c.d) ? { titel: c.titel, d: c.d } : _afstData(p.trig) };
  // Vinder: ligeså — teksten rider i slot'et; beskeden mærker kun, at den viste vinder er rettet.
  if (p.type === 'vinder') { const v = (c && ('o' in c)) ? c : _vindData(p.trig); return { type: 'vmixData', kind: 'vinder', data: { o: v.o || '', n: v.n || '' } }; }
  if (p.type === 'sub') {
    const d = c || _afvContentOf(p);
    return { type: 'vmixData', kind: 'sub', slot: String(p.slot), navn: d.navn || '', titel: d.titel || '',
             side: d.side || 'venstre', navn_fri: !!d.navn_fri, titel_fri: !!d.titel_fri };
  }
  if (p.type === 'info') {
    const box = c ? _afvInfoBox(p) : null;
    const bokse = (typeof infoBokse !== 'undefined' ? infoBokse : []).map((b, i) => {
      const s = (box && b === box)
        ? { overskrift: c.overskrift, sider: c.sider, indhold: c.sider[0] || '', overskrift_fri: c.overskrift_fri, indhold_fri: c.indhold_fri }
        : b;
      return { nr: b.nr || i + 1, overskrift: s.overskrift || '', indhold: s.indhold || '',   // fast nummer (grafikken slår op på nr)
               sider: (Array.isArray(s.sider) && s.sider.length) ? s.sider.slice() : [s.indhold || ''],
               overskrift_fri: !!s.overskrift_fri, indhold_fri: !!s.indhold_fri };
    });
    return { type: 'vmixData', kind: 'info', bokse };
  }
  return null;   // øvrige grafikker har ingen panel-data at sende
}

// Live preview mens man retter (som i SUBS-fanen): rettebufferen sendes til PREVIEW (debounce).
// Sub: grafikken skifter teksten på stedet (ingen ny ind-animation). Info: samme bløde tekstskift som
// side-trinene — og den side, man skriver i, vises (page 0 = behold den viste side).
let _afvLivePrvT = null;
function _afvLivePreview(key, container, page) {
  clearTimeout(_afvLivePrvT);
  _afvLivePrvT = setTimeout(() => {
    const ed = _afvEdit.get(key); if (!ed) return;
    const p = _tvAfviklingPool(true).find(x => x.ref === ed.ref); if (!p || !p.prv) return;   // også en tom, der udfyldes
    const msg = _afvPrvMsg(p, ed.c); if (!msg) return;
    const f = (container || document).querySelector('.grafik-preview-iframe');
    const warm = _prvWarm(f, p.prv);
    if (p.type === 'info') {
      const n = (ed.c.sider || []).length || 1;
      _afvPrvPage = Math.min(Math.max(1, page || (_afvPrvKey === key ? _afvPrvPage : 1) || 1), n);
    }
    _afvPrvSig = _afvSigOf(p, msg);
    if (p.type === 'afstemning') {   // vis den viste side (trin) med de rettede navne/procenter
      if (_afvPrvKey !== key) { _afvPrvKey = key; _afvPrvPage = 1; }
      _afvPrvPage = Math.min(Math.max(1, _afvPrvPage || 1), 1 + _afstSidste({ d: ed.c.d }));
      _tvLoadPreviewStep(p.prv, container, null, _afstPrvSlot(p, _afvPrvPage, ed.c), null);
      _afvUpdatePrwBtns(container);
      return;
    }
    if (p.type === 'vinder') {       // vis den rettede overskrift/navn (teksten skiftes på stedet)
      if (_afvPrvKey !== key) { _afvPrvKey = key; _afvPrvPage = 1; }
      _tvLoadPreviewStep(p.prv, container, null, _vindPrvSlot(p, ed.c), null);
      _afvUpdatePrwBtns(container);
      return;
    }
    if (_afvPrvKey === key && warm) {
      if (p.type === 'sub') _prvDispatch(f, msg);                                               // teksten skifter på stedet
      else _tvLoadPreviewStep(p.prv, container, null, p.slot + '.' + _afvPrvPage, msg);   // blødt tekstskift
    } else {
      if (p.type !== 'info') _afvPrvPage = 1;
      _afvPrvKey = key;
      _tvLoadPreviewStep(p.prv, container, null, p.type === 'info' ? p.slot + '.' + _afvPrvPage : p.slot, msg);
    }
    _afvUpdatePrwBtns(container);
  }, 150);
}

// Hvilken side af en info-række er ON AIR nu (1, 2, …) — 0 hvis rækkens boks ikke er on air.
// _info_slot er "boks" (side 1) eller "boks.side" (fx "2.3").
function _afvLivePage(p) {
  if (!p || p.type !== 'info' || !_afvItemLive(p)) return 0;
  const [bx, pg] = String(grafiktState['_info_slot'] || '').split('.');
  return String(bx) === String(p.slot) ? (parseInt(pg || '1', 10) || 1) : 0;
}

// > IN (klik og Numpad +). Info med flere sider, der allerede er on air: gå til næste side — samme vej som
// INFO-fanens trin-knap (_setInfoLive + trigger med "boks.side"). Sidste side: intet (< OUT tager af).
// Ellers som før: rå trigger eller den valgte makro.
function _afvFireIn(r) {
  const p = r.p, pages = p.pages || 1;
  if (p.type === 'afstemning') return _afstFire(p);   // trin for trin (navne → deltager 1 → …)
  // Vinder: teksten rider med i slot'et. Står den allerede inde, sendes den igen (ufarligt: grafikken skifter kun,
  // hvis teksten er ny) — så et nyt tryk også genopretter teksten efter en genindlæsning af overlayet.
  if (p.type === 'vinder') return _fireRaw({ ...p, slot: _vindSlot(_vindData(p.trig)) }, false);
  if (p.type === 'info' && pages > 1 && _afvItemLive(p)) {
    const lp = _afvLivePage(p);
    if (lp >= pages) return;
    _fireRaw({ ...p, slot: p.slot + '.' + (lp + 1) }, false);   // info-IN med "boks.side"
    return;
  }
  if (r.mode === 'raw') _fireRaw(p, false); else fireMakro(r.mode, p.slot || '');
}

// ── Rettelse i afviklingen (dobbeltklik) ──
// Indholdet ligger i subs / infoBokse (ikke i afviklings-itemet) → kopier af samme grafik deler det.
function _afvInfoBox(p) {
  return (typeof infoBokse !== 'undefined' ? infoBokse : []).find((b, i) => String(b.id || (i + 1)) === String(p.boxId)) || null;
}
function _afvContentOf(p) {
  if (p.type === 'sub') {
    const s = (typeof subs !== 'undefined' ? subs : [])[(parseInt(p.slot, 10) || 0) - 1] || {};
    return { navn: s.navn || '', titel: s.titel || '', side: s.side || 'venstre', navn_fri: !!s.navn_fri, titel_fri: !!s.titel_fri };
  }
  if (p.type === 'info') {
    const b = _afvInfoBox(p);
    const sider = b ? ((Array.isArray(b.sider) && b.sider.length) ? b.sider.slice() : [b.indhold || '']) : [''];
    return { overskrift: b ? (b.overskrift || '') : '', sider,
             overskrift_fri: !!(b && b.overskrift_fri), indhold_fri: !!(b && b.indhold_fri) };
  }
  if (p.type === 'afstemning') {
    const a = _afstData(p.trig);
    return { titel: a.titel || '', d: a.d.map(r => ({ navn: r.navn || '', pct: r.pct == null ? '' : String(r.pct) })) };
  }
  if (p.type === 'vinder') { const v = _vindData(p.trig); return { o: v.o || '', n: v.n || '' }; }
  return {};   // credits/øvrige: kun køremåde kan rettes her (indhold rettes i egne faner)
}
function _afvEditOpen(el) {
  const r = _afvCtxFromEl(el, true); if (!r) return false;   // også en tom blok (dobbeltklik udfylder den)
  const c = _afvContentOf(r.p);
  _afvEdit.set(el.dataset.itemId, {
    ref: r.p.ref, type: r.p.type,
    mode: r.mode, origMode: r.mode, c: JSON.parse(JSON.stringify(c)), orig: JSON.stringify(c)
  });
  return true;
}
// Hvor ligger itemet NU — hovedlisten eller en gruppe? Slås op ved gem, for blokken kan være trukket et
// andet sted hen, mens rettefeltet var åbent (item-id'et følger med, når den flyttes).
function _afvItemLoc(itemId) {
  if ((afviklingPulje || []).some(x => x.id === itemId)) return { pulje: true };
  const g = (afviklingGrupper || []).find(gr => (gr.items || []).some(x => x.id === itemId));
  return g ? { grpId: g.id } : null;
}
const _afvEditDirty = b => JSON.stringify(b.c) !== b.orig;
// GEM: tekst → subs/info-bokse via de eksisterende gem-veje (samme realtime → on-air-grafikken opdateres);
// køremåde → kun denne kopi. Feltet forbliver åbent; dobbeltklik lukker. Returnerer false, hvis gem fejlede
// (så lukker dobbeltklik IKKE, og rettelsen bevares) — eller hvis et gem af samme felt allerede er i gang.
async function _afvEditSave(key, container) {
  if (_afvSaving.has(key)) return false;   // ekstra dobbeltklik/GEM, mens der gemmes → det igangværende gem afgør
  _afvSaving.add(key);
  try { return await _afvEditSaveNu(key, container); }
  finally { _afvSaving.delete(key); }
}
async function _afvEditSaveNu(key, container) {
  const b = _afvEdit.get(key); if (!b) return true;
  const p = _tvAfviklingPool(true).find(x => x.ref === b.ref);   // også en tom blok, der udfyldes
  let saved = false;
  if (p && _afvEditDirty(b)) {
    try {
      if (b.type === 'sub') {
        const i = (parseInt(p.slot, 10) || 0) - 1;
        const s = subs[i];
        if (s) {
          s.buf = { navn: b.c.navn, titel: b.c.titel, side: b.c.side || 'venstre', navn_fri: !!b.c.navn_fri, titel_fri: !!b.c.titel_fri };
          if (!(await saveSubRow(i))) return false;   // saveSubRow viser selv fejl-toast
          saved = true;
        }
      } else if (b.type === 'info') {
        const box = _afvInfoBox(p);
        if (box) {
          // Det, der stod før — rulles tilbage hertil, hvis gem fejler (som SUBS). Ellers stod den ugemte tekst i
          // hukommelsen (rækkens navn, INFO) som om den var gemt. Rettefeltet beholder det skrevne.
          const _prev = { overskrift: box.overskrift, sider: box.sider, indhold: box.indhold,
                          overskrift_fri: box.overskrift_fri, indhold_fri: box.indhold_fri };
          const _varDirty = !!box.id && _infoDirty.has(box.id);
          box.overskrift = b.c.overskrift;
          box.sider = b.c.sider.slice();
          box.indhold = box.sider[0] || '';
          box.overskrift_fri = !!b.c.overskrift_fri;
          box.indhold_fri = !!b.c.indhold_fri;
          if (box.id) _infoDirty.add(box.id);
          try { await saveInfoBokse('Gemt ✓'); }
          catch (e) { Object.assign(box, _prev); if (box.id && !_varDirty) _infoDirty.delete(box.id); throw e; }
          if (typeof renderInfo === 'function') renderInfo();
          saved = true;
        }
      } else if (b.type === 'afstemning') {
        // Navne/procenter/titel gemmes i settings 'afst:<trig>'; trinet bevares. Fejl → det gamle tilbage.
        if (_afstSum(b.c.d) > 100) { toast('Over 100 % i alt — ret procenterne', 'err'); return false; }
        const a = _afstData(p.trig), _prev = JSON.parse(JSON.stringify(a));
        a.titel = b.c.titel;
        a.d = b.c.d.map(r => ({ navn: r.navn || '', pct: r.pct == null ? '' : String(r.pct).trim() }));
        a.trin = Math.min(a.trin || 0, _afstSidste(a));
        try { await _afstGem(p.trig); }
        catch (e) { afstemData[p.trig] = _prev; throw e; }
        // On air: vis de rettede navne/procenter straks (samme trin).
        if (_afvItemLive(p)) _fireRaw({ ...p, slot: _afstSlot(a, a.trin) }, false);
        saved = true;
      } else if (b.type === 'vinder') {
        // Overskrift + navn gemmes i settings 'vind:<trig>'. Fejl → det gamle tilbage. On air: ny tekst straks.
        const _prev = { ..._vindData(p.trig) };
        vinderData[p.trig] = { o: b.c.o || '', n: b.c.n || '' };
        try { await _vindGem(p.trig); }
        catch (e) { vinderData[p.trig] = _prev; throw e; }
        if (_afvItemLive(p)) _fireRaw({ ...p, slot: _vindSlot(vinderData[p.trig]) }, false);
        saved = true;
      }
    } catch (e) { console.error('[afvikling] fejl ved gem af rettelse:', e); toast('Fejl ved gem', 'err'); return false; }
    if (saved) {
      b.orig = JSON.stringify(b.c);
      // Andre kopier af samme grafik, der står åbne: vis det gemte (medmindre de selv har ugemte ændringer).
      _afvEdit.forEach((o, k) => {
        if (k !== key && o.ref === b.ref && !_afvEditDirty(o)) { o.c = JSON.parse(JSON.stringify(b.c)); o.orig = b.orig; }
      });
    }
  }
  if (b.mode !== b.origMode) {
    // Køremåden (kun denne kopi). Fejler gemmet, er den rullet tilbage, og feltet bliver åbent med valget — før stod
    // der "Gemt ✓" oven i fejlbeskeden, og panelet kørte med en køremåde, der ikke var gemt.
    const loc = _afvItemLoc(key);
    if (loc) {
      const ok = loc.pulje ? await _afvSetPuljeItemMode(key, b.mode) : await _afvSetItemMode(loc.grpId, key, b.mode);
      if (!ok) { if (saved) renderGrafikTV(container); return false; }
      if (!saved) toast('Gemt ✓', 'ok');
    }
    b.origMode = b.mode;
  }
  renderGrafikTV(container);
  return true;
}
// Alle .afv-item-id'er i visuel (dokument-)rækkefølge: GRAFIKKER først, så grupper. Bruges til Shift-interval
// og multi-træk-rækkefølge.
function _afvOrderedItemIds(cont) {
  return [...cont.querySelectorAll('.afv-item')].map(n => n.dataset.itemId).filter(Boolean);
}
// Pil op/ned: flyt fokus (_afvSel) gennem ALLE .afv-item i dokument-rækkefølge. `extend` (Shift) = udvid
// intervallet fra ankeret (_afvAnchorId) i stedet for enkelt-markering.
function _afvNav(dir, extend) {
  const cont = document.getElementById('grafikList'); if (!cont) return;
  const items = [...cont.querySelectorAll('.afv-item')]; if (!items.length) return;
  let focus = _afvSel ? items.findIndex(el => el.dataset.itemId === _afvSel.itemId) : -1;
  const newIdx = (focus < 0) ? (dir > 0 ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, focus + dir));
  const el = items[newIdx]; if (!el) return;
  _afvSel = { grpId: el.dataset.grp || '', itemId: el.dataset.itemId, pulje: el.dataset.pulje === '1', ref: el.dataset.ref };
  _afvSelGrp = null;
  if (!_afvSel.pulje) _afvLastGrp = el.dataset.grp || _afvLastGrp;
  if (extend && _afvAnchorId != null) {
    // Udvid interval [anker .. nyt fokus].
    const order = items.map(n => n.dataset.itemId);
    const a = order.indexOf(_afvAnchorId);
    if (a >= 0) { const lo = Math.min(a, newIdx), hi = Math.max(a, newIdx); _afvMultiSel = new Set(order.slice(lo, hi + 1)); }
    else { _afvMultiSel = new Set([el.dataset.itemId]); _afvAnchorId = el.dataset.itemId; }
  } else {
    _afvMultiSel = new Set([el.dataset.itemId]); _afvAnchorId = el.dataset.itemId;   // enkelt-markering → nyt anker
  }
  cont.querySelectorAll('.afv-item').forEach(x => x.classList.toggle('selected', _afvMultiSel.has(x.dataset.itemId)));
  cont.querySelectorAll('.afv-grp-head.afv-grp-selected').forEach(x => x.classList.remove('afv-grp-selected'));
  el.scrollIntoView({ block: 'nearest' });
  _afvAutoPreview(el, cont);   // markeret blok → vises i preview
}
// Numpad +/−: fyr den valgte grafik IN/OUT (makro vs rå respekteres).
function _afvFireSel(out) {
  if (!_afvSel) return;
  const cont = document.getElementById('grafikList'); if (!cont) return;
  const el = [...cont.querySelectorAll('.afv-item')].find(x => x.dataset.itemId === _afvSel.itemId);
  const r = _afvCtxFromEl(el, !!out); if (!r) return;   // Numpad − virker også på en tom blok; Numpad + aldrig
  if (out) _fireRaw(r.p, true);
  else _afvFireIn(r);   // samme vej som > IN-knappen (inkl. side-trin for info)
  renderGrafik();   // straks-highlight
  const selEl = document.querySelector('#grafikList .afv-item.selected');
  if (selEl) selEl.scrollIntoView({ block: 'nearest' });   // behold valgte i syne efter re-render
}
// Kopiér markeret GRAFIK til klippebordet ({kind:'item',ref,mode}). Virker for både gruppe- og pulje-items.
// Indsættes senere i en gruppe (Ctrl+V / 📋) → samme grafik kan optræde flere steder.
function _afvCopySel() {
  if (!_afvSel) { toast('Markér en grafik først (klik på den)', 'err'); return; }
  let ref, mode;
  if (_afvSel.pulje) {
    const it = afviklingPulje.find(x => x.id === _afvSel.itemId);
    if (!it) { toast('Markér en grafik først', 'err'); return; }
    ref = it.ref; mode = it.mode || '';
  } else {
    const g = _afvFindGrp(_afvSel.grpId);
    const it = g && (g.items || []).find(x => x.id === _afvSel.itemId);
    if (!it) { toast('Markér en grafik først', 'err'); return; }
    ref = it.ref; mode = it.mode || '';
  }
  if (!ref) return;
  _afvClip = { kind: 'item', ref, mode };
  toast('Grafik kopieret — indsæt med Ctrl+V (i hovedlisten eller en gruppe)', 'ok');
  renderGrafik();   // vis 📋 Indsæt-knapperne
}
// Kopiér hele den markerede GRUPPE til klippebordet ({kind:'group',navn,items}). Indsættes med Ctrl+V som ny gruppe.
function _afvCopyGroupToClip(grpId) {
  const g = _afvFindGrp(grpId); if (!g) { toast('Markér en gruppe først', 'err'); return; }
  _afvClip = { kind: 'group', navn: g.navn || 'Gruppe', items: (g.items || []).map(it => ({ ref: it.ref, mode: it.mode || '' })) };
  toast('Gruppe kopieret — indsæt med Ctrl+V', 'ok');
}
// Indsæt en kopieret GRAFIK i en bestemt gruppe (📋-knap eller Ctrl+V-fallback).
async function _afvPasteInto(grpId) {
  if (!_afvClip || _afvClip.kind !== 'item') return;
  const g = _afvFindGrp(grpId); if (!g) return;
  g.items = g.items || [];
  g.items.push({ id: crypto.randomUUID(), ref: _afvClip.ref, mode: _afvClip.mode || '' });   // dublet = egen id
  _afvLastGrp = grpId;
  await saveAfviklingGrupper('Indsat'); renderGrafik();
}
// Indsæt en kopieret GRAFIK i GRAFIKKER-listen (dublet — bliver uden for en gruppe).
async function _afvPasteIntoPulje() {
  if (!_afvClip || _afvClip.kind !== 'item') return;
  // En tom blok (eller en slettet grafik) kan ikke ligge i GRAFIKKER — synken ville fjerne den igen med det samme.
  if (!_tvAfviklingPool().some(p => p.ref === _afvClip.ref)) { toast('En tom blok kan kun ligge i en gruppe', 'err'); return; }
  afviklingPulje.push({ id: crypto.randomUUID(), ref: _afvClip.ref, mode: _afvClip.mode || '' });
  if (await saveAfviklingPulje()) toast('Indsat i hovedlisten', 'ok');   // ved fejl står "Fejl ved gem"
  renderGrafik();
}
// Ctrl+V: indsæt det kopierede — en GRAFIK i GRAFIKKER eller en gruppe, eller en hel GRUPPE som ny gruppe.
async function _afvPasteClip() {
  if (!_afvClip) { toast('Intet kopieret endnu (Ctrl+C eller ⧉ først)', 'err'); return; }
  if (_afvClip.kind === 'group') {
    const dup = {
      id: crypto.randomUUID(), navn: _afvClip.navn + ' (kopi)', sort_order: 0, collapsed: false,
      items: (_afvClip.items || []).map(it => ({ id: crypto.randomUUID(), ref: it.ref, mode: it.mode || '' }))
    };
    const sorted = (afviklingGrupper || []).slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    const i = _afvSelGrp ? sorted.findIndex(x => x.id === _afvSelGrp) : -1;
    sorted.splice(i < 0 ? sorted.length : i + 1, 0, dup);
    sorted.forEach((g, idx) => { g.sort_order = idx; });
    afviklingGrupper = sorted;
    await saveAfviklingGrupper('Gruppe indsat'); renderGrafik();
    return;
  }
  // kind: 'item' → indsæt hvor brugeren er: markeret GRAFIKKER-grafik → GRAFIKKER-listen; ellers en målgruppe
  // (sidst rørte → markeret grafiks gruppe → første gruppe); findes ingen gruppe → GRAFIKKER.
  if (_afvSel && _afvSel.pulje) { await _afvPasteIntoPulje(); return; }
  const groups = (afviklingGrupper || []);
  const target = (_afvLastGrp && _afvFindGrp(_afvLastGrp)) ? _afvLastGrp
               : (_afvSel && _afvSel.grpId && _afvFindGrp(_afvSel.grpId)) ? _afvSel.grpId
               : (groups.length ? groups.slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))[0].id : null);
  if (target) await _afvPasteInto(target);
  else await _afvPasteIntoPulje();
}
// Fjern det/de markerede items (Delete): gruppe-items fjernes altid; GRAFIKKER-dubletter fjernes, men den
// SIDSTE forekomst af en ref i GRAFIKKER beskyttes hvis refen ikke også ligger i en gruppe (altid tilgængelig).
// Virker for både enkelt-markering (_afvSel) og multi-markering (_afvMultiSel).
async function _afvRemoveSel() {
  const ids = (_afvMultiSel && _afvMultiSel.size > 1) ? [..._afvMultiSel]
            : (_afvSel && _afvSel.itemId) ? [_afvSel.itemId] : [];
  if (!ids.length) return;
  const idSet = new Set(ids);
  // 1) Grupper: fjern markerede gruppe-items.
  let grpChanged = false;
  (afviklingGrupper || []).forEach(g => {
    const b = (g.items || []).length;
    g.items = (g.items || []).filter(it => !idSet.has(it.id));
    if ((g.items || []).length !== b) grpChanged = true;
  });
  // 2) assigned EFTER gruppe-sletning (så en ref der kun lå i en nu-slettet gruppe ikke tæller som assigned).
  const assigned = new Set();
  (afviklingGrupper || []).forEach(g => (g.items || []).forEach(it => assigned.add(it.ref)));
  // 3) GRAFIKKER: fjern markerede, men behold sidste forekomst af en ref der ikke er i en gruppe.
  const byRef = {}; afviklingPulje.forEach(it => { (byRef[it.ref] = byRef[it.ref] || []).push(it); });
  const keep = new Set();
  Object.keys(byRef).forEach(ref => {
    const arr = byRef[ref]; const del = arr.filter(it => idSet.has(it.id));
    if (del.length && del.length === arr.length && !assigned.has(ref)) keep.add(del[del.length - 1].id);
  });
  const pb = afviklingPulje.length;
  afviklingPulje = afviklingPulje.filter(it => !(idSet.has(it.id) && !keep.has(it.id)));
  const puljeChanged = afviklingPulje.length !== pb;
  if (!grpChanged && !puljeChanged) {
    toast('Grafikken er altid tilgængelig i hovedlisten — tøm selve subben/boksen hvis den ikke skal bruges', 'err'); return;
  }
  _afvSel = null; _afvMultiSel = new Set(); _afvAnchorId = null;
  if (puljeChanged) await saveAfviklingPulje();
  if (grpChanged) await saveAfviklingGrupper();
  renderGrafik();
}
// Multi-træk: saml alle markerede rækker sammenhængende omkring den trukne (evt.item) i målisten
// (evt.item.parentNode), i _afvDragIds-rækkefølge. Ankeret beholder sin drop-plads; øvrige (også dem fra andre
// lister) flyttes ind ved ankeret. _afvRebuildFromDom læser bagefter DOM og persisterer.
function _afvGatherSelected(evt, container, ids) {
  if (!ids || !ids.length || !container) return;
  const anchor = evt.item, parent = anchor.parentNode; if (!parent) return;
  const esc = id => (window.CSS && CSS.escape) ? CSS.escape(id) : id;
  const nodes = ids.map(id => container.querySelector('.afv-item[data-item-id="' + esc(id) + '"]')).filter(Boolean);
  const k = nodes.indexOf(anchor); if (k < 0) return;
  for (let i = 0; i < k; i++) parent.insertBefore(nodes[i], anchor);                      // før ankeret, i rækkefølge
  let prev = anchor;
  for (let i = k + 1; i < nodes.length; i++) { parent.insertBefore(nodes[i], prev.nextSibling); prev = nodes[i]; }   // efter ankeret
}
// ── Træk ned i en LUKKET gruppe ──
// En lukket gruppes liste er skjult, så SortableJS kan ikke slippe noget i den. Mens der trækkes, følger panelet selv
// markøren: står den over en lukket gruppe, markeres gruppen (.afv-drop-maal), og slippes blokken dér, flyttes den
// (eller de markerede) i data til nederst i gruppen, som forbliver lukket. SortableJS flytter intet i det tilfælde, så
// intet på skærmen rykker sig under trækket. Virker med browserens træk (dragover) og SortableJS' fallback (mus/touch).
let _afvLukketMaal = null, _afvTraekLyt = null;
function _afvMarkerLukket(container, x, y) {
  let maal = null;
  if (x != null && y != null) container.querySelectorAll('.afv-grp.collapsed').forEach(g => {
    const r = g.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) maal = g.dataset.grpId;
  });
  _afvLukketMaal = maal;
  container.querySelectorAll('.afv-grp.collapsed').forEach(g => g.classList.toggle('afv-drop-maal', g.dataset.grpId === maal));
  container.classList.toggle('afv-lukket-aktiv', !!maal);   // skjul SortableJS' pladsholder, mens en lukket gruppe er målet
}
function _afvTraekStart(container) {
  _afvTraekSlut(container);
  _afvTraekLyt = e => {
    const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || e;
    if (t && t.clientX != null) _afvMarkerLukket(container, t.clientX, t.clientY);
  };
  ['dragover', 'pointermove', 'mousemove', 'touchmove'].forEach(n => document.addEventListener(n, _afvTraekLyt, { passive: true }));
}
// Stop sporingen; giver id'et på den lukkede gruppe, blokken slippes i (eller null).
function _afvTraekSlut(container) {
  if (_afvTraekLyt) ['dragover', 'pointermove', 'mousemove', 'touchmove'].forEach(n => document.removeEventListener(n, _afvTraekLyt, { passive: true }));
  _afvTraekLyt = null;
  const maal = _afvLukketMaal; _afvLukketMaal = null;
  if (container) {
    container.querySelectorAll('.afv-grp.afv-drop-maal').forEach(g => g.classList.remove('afv-drop-maal'));
    container.classList.remove('afv-lukket-aktiv');
  }
  return maal;
}
// Flyt items (id'er, i rækkefølge) fra GRAFIKKER/grupperne til NEDERST i gruppen grpId — i data (ikke fra skærmen).
async function _afvFlytTilGruppe(ids, grpId) {
  const g = _afvFindGrp(grpId); if (!g) return;
  const flyt = [];
  (ids || []).forEach(id => {
    const i = afviklingPulje.findIndex(x => x.id === id);
    if (i >= 0) { flyt.push(afviklingPulje.splice(i, 1)[0]); return; }
    (afviklingGrupper || []).some(gr => {
      const j = (gr.items || []).findIndex(x => x.id === id);
      if (j >= 0) { flyt.push(gr.items.splice(j, 1)[0]); return true; }
      return false;
    });
  });
  if (!flyt.length) { renderGrafik(); return; }
  if (!Array.isArray(g.items)) g.items = [];
  g.items.push(...flyt);
  await saveAfviklingPulje(); await saveAfviklingGrupper(); renderGrafik();
}
// Genopbyg BÅDE GRAFIKKER-listen OG grupperne ud fra DOM efter et SortableJS-drop (flyt/omrokér mellem lister).
// Et item identificeres på sit data-item-id (bevar mode); et nyt (ukendt id) får nyt id. Dubletter bevares.
async function _afvRebuildFromDom(container) {
  const oldById = {}, oldGrp = {};
  afviklingPulje.forEach(it => { oldById[it.id] = it; });
  (afviklingGrupper || []).forEach(g => (g.items || []).forEach((it, i) => { oldById[it.id] = it; oldGrp[it.id] = { grpId: g.id, index: i }; }));
  const readList = listEl => {
    const arr = [];
    listEl.querySelectorAll(':scope > .afv-item').forEach(node => {
      const ref = node.dataset.ref; if (!ref) return;
      const iid = node.dataset.itemId; const old = iid && oldById[iid];
      const it = old ? { id: iid, ref: old.ref, mode: old.mode || '' } : { id: crypto.randomUUID(), ref, mode: '' };
      if (node.classList && node.classList.contains('afv-item-tom')) it._tom = true;
      arr.push(it);
    });
    return arr;
  };
  const puljeEl = container.querySelector('#afv-pulje');
  // En TOM blok kan ikke ligge i GRAFIKKER (synken fjerner den derfra igen, og så var den væk fra afviklingen) —
  // er den trukket derop (fx med i et multi-træk), bliver den på sin gamle plads i gruppen.
  const tilbage = [];
  if (puljeEl) afviklingPulje = readList(puljeEl).filter(it => !(it._tom && oldGrp[it.id] && tilbage.push(it)));
  const byGrp = {};
  container.querySelectorAll('.afv-item-list[data-grp]').forEach(listEl => { byGrp[listEl.dataset.grp] = readList(listEl); });
  tilbage.forEach(it => { const o = oldGrp[it.id], arr = byGrp[o.grpId]; if (arr) arr.splice(Math.min(o.index, arr.length), 0, it); });
  if (tilbage.length) toast('En tom blok kan kun ligge i en gruppe', 'err');
  const ren = arr => arr.map(({ id, ref, mode }) => ({ id, ref, mode }));
  afviklingPulje = ren(afviklingPulje);
  (afviklingGrupper || []).forEach(g => { if (byGrp[g.id]) g.items = ren(byGrp[g.id]); });
  await saveAfviklingPulje(); await saveAfviklingGrupper(); renderGrafik();
}
// Køremåde for én kopi — kaldes fra _afvEditSave (som selv re-renderer). Returnerer false, hvis gem fejlede; så er
// køremåden rullet tilbage (hukommelsen = databasen, så > IN / Numpad + kører med den gemte).
async function _afvSetItemMode(grpId, itemId, mode) {
  const g = _afvFindGrp(grpId); if (!g) return true;
  const it = (g.items || []).find(x => x.id === itemId); if (!it) return true;
  const prev = it.mode; it.mode = mode;
  if (await saveAfviklingGrupper()) return true;
  it.mode = prev; return false;
}
async function _afvSetPuljeItemMode(itemId, mode) {
  const it = afviklingPulje.find(x => x.id === itemId); if (!it) return true;
  const prev = it.mode; it.mode = mode;
  if (await saveAfviklingPulje()) return true;
  it.mode = prev; return false;
}

// Fyr en grafik-enhed RÅT (type-passende), parallelt til de eksisterende afviklings-handlere.
async function _fireRaw(p, out) {
  const trig = p.trig, slot = p.slot || '';
  try {
    if (p.type === 'sub') {
      // active_sub skrives IKKE-blokerende (fire-and-forget): pladsen rider med i trig-broadcast'en, så
      // grafikken fyrer STRAKS med den rigtige sub. active_sub bruges kun til /api/vmix + Companion + fallback,
      // så vi venter ikke på den (sparer ~én netværks-rundtur pr. sub-IN).
      if (!out && slot) {
        activeSubSlot = parseInt(slot) || 0; grafiktState['active_sub'] = String(slot);
        sbUpsert('settings', { projekt_id: aktivProjektId, key: 'active_sub', value: String(slot) }).catch(() => {});
      }
      grafiktState[trig] = out ? 'out' : 'in';
      await sbUpsert('settings', { projekt_id: aktivProjektId, key: trig, value: out ? 'out' : 'in', slot: (!out && slot) ? slot : undefined });
    } else if (p.type === 'info') {
      _setInfoLive(out ? '' : slot);
      grafiktState[trig] = out ? 'out' : 'in';
      await sbUpsert('settings', { projekt_id: aktivProjektId, key: trig, value: out ? 'out' : 'in', slot: (!out && slot) ? slot : undefined });
    } else {
      const _varLive = (grafiktState[trig] || 'out') !== 'out';
      grafiktState[trig] = out ? 'out' : 'in';
      _ahMark(trig, out ? 'out' : 'in');   // egen grafik med auto-skjul (fx konfetti): nedtælling i afviklingen
      // Credits IN: starttid til nedtællingen (afvikling + Companion) — rullet varer præcis den samlede tid.
      if (!out && p.type === 'credit' && typeof _crMarkStart === 'function') _crMarkStart(trig, _varLive);
      // Afstemning: trin + data rider med i broadcast'ens slot (KUN TV-afstemning; øvrige uden slot som før).
      await sbUpsert('settings', { projekt_id: aktivProjektId, key: trig, value: out ? 'out' : 'in',
        slot: (!out && (p.type === 'afstemning' || p.type === 'vinder') && slot) ? slot : undefined });
    }
  } catch { toast('Fejl ved afvikling', 'err'); }
}

function _wireTvAfvikling(container) {
  // Ryd gamle SortableJS-instanser (DOM er netop genskabt → de peger på løsrevne noder).
  _afvSortables.forEach(s => { try { s.destroy(); } catch (e) {} });
  _afvSortables = [];

  // ── Gruppe-værktøjer ──
  const nyBtn = container.querySelector('.afv-grp-ny');
  if (nyBtn) nyBtn.addEventListener('click', _afvAddGruppe);
  container.querySelectorAll('.afv-grp-collapse').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); _afvToggleCollapse(b.dataset.grp); }));
  container.querySelectorAll('.afv-grp-rename').forEach(b => b.addEventListener('click', () => _afvRenameGrp(b.dataset.grp)));
  container.querySelectorAll('.afv-grp-del').forEach(b => b.addEventListener('click', () => _afvDelGrp(b.dataset.grp)));
  container.querySelectorAll('.afv-grp-copy').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); _afvCopyGroup(b.dataset.grp); }));
  container.querySelectorAll('.afv-grp-paste').forEach(b => b.addEventListener('click', () => _afvPasteInto(b.dataset.grp)));
  // Klik på en gruppe-header (ikke en knap) = markér GRUPPEN (mål for Ctrl+V + Ctrl+C kopierer hele gruppen).
  container.querySelectorAll('.afv-grp-head').forEach(h => h.addEventListener('click', e => {
    if (e.target.closest('button')) return;
    _afvLastGrp = h.dataset.grp; _afvSelGrp = h.dataset.grp; _afvSel = null; _afvMultiSel = new Set(); _afvAnchorId = null;
    container.querySelectorAll('.afv-item.selected').forEach(x => x.classList.remove('selected'));
    container.querySelectorAll('.afv-grp-head.afv-grp-selected').forEach(x => x.classList.remove('afv-grp-selected'));
    h.classList.add('afv-grp-selected');
  }));

  // ── Item: køremåde + fyring + preview (kontekst læses fra .afv-item via modul-funktionen _afvCtxFromEl,
  //    så samme resolver bruges af klik OG den én-gang-bundne tastatur-afvikling) ──
  // Køremåde ligger i rettefeltet → skriv kun til bufferen; gemmes ved GEM (eller luk med dobbeltklik).
  container.querySelectorAll('.afv-item-mode').forEach(sel => sel.addEventListener('change', () => {
    const el = sel.closest('.afv-item'); if (!el) return;
    const ed = _afvEdit.get(el.dataset.itemId); if (ed) ed.mode = sel.value;
  }));
  container.querySelectorAll('.afv-item-fire').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const r = _afvCtxFromEl(b.closest('.afv-item')); if (!r) return;
    _afvFireIn(r);
    renderGrafikTV(container);   // on-air-highlight straks (grafiktState sat synkront før evt. await)
  }));
  container.querySelectorAll('.afv-item-out').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const r = _afvCtxFromEl(b.closest('.afv-item'), true); if (!r) return;   // OUT virker også på en tom blok
    _fireRaw(r.p, true);
    renderGrafikTV(container);
  }));
  // PRW (fast knap): ét tryk = næste trin i PREVIEW. PRW IN → (info: SIDE 2/3 → …) → PRW OUT → forfra.
  // Uafhængig af on air. PRW i en anden række overtager preview-vinduet.
  container.querySelectorAll('.afv-item-prw-step').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const el = b.closest('.afv-item');
    const r = _afvCtxFromEl(el); if (!r) return;
    const key = el.dataset.itemId, p = r.p, pages = p.pages || 1;
    const ed = _afvEdit.get(key);
    const msg = _afvPrvMsg(p, ed && ed.c);   // nyeste tekst (rettebufferen, hvis blokken er åben)
    const afst = p.type === 'afstemning';
    if (_afvPrvKey !== key) {
      _afvPrvKey = key; _afvPrvPage = 1; _afvPrvSig = _afvSigOf(p, msg);
      _tvLoadPreview(p.prv, container, null, afst ? _afstPrvSlot(p, 1, ed && ed.c)
        : p.type === 'vinder' ? _vindPrvSlot(p, ed && ed.c) : p.slot, msg);
    } else if (_afvPrvPage < pages) {
      _afvPrvPage++; _afvPrvSig = _afvSigOf(p, msg);
      _tvLoadPreviewStep(p.prv, container, null, afst ? _afstPrvSlot(p, _afvPrvPage, ed && ed.c) : p.slot + '.' + _afvPrvPage, msg);   // glat sideskift, ingen genindlæsning
    } else {
      _afvPrvKey = ''; _afvPrvPage = 0; _afvPrvSig = '';
      _tvLoadPreview(p.prv, container, 'out', p.slot);   // ren ud-animation
    }
    renderGrafikTV(container);
  }));

  // ── Rettefelt (dobbeltklik): felter skriver kun til bufferen; GEM gemmer ──
  container.querySelectorAll('.afv-item-edit [data-afv-field]').forEach(inp => {
    const el = inp.closest('.afv-item');
    const ed = el && _afvEdit.get(el.dataset.itemId); if (!ed) return;
    const f = inp.dataset.afvField;
    const isCb = inp.type === 'checkbox';
    const set = () => {
      if (isCb) ed.c[f] = inp.checked;
      else if (f.indexOf('sidetekst:') === 0) ed.c.sider[parseInt(f.split(':')[1], 10)] = inp.value;
      else if (f.indexOf('navn:') === 0) ed.c.d[parseInt(f.split(':')[1], 10)].navn = inp.value;   // afstemning
      else if (f.indexOf('pct:') === 0) {                                                          // afstemning
        // Højst 100 % i alt: skrives der mere, sættes feltet til det, der er tilbage.
        const i = parseInt(f.split(':')[1], 10);
        const andre = _afstSum(ed.c.d.filter((r, j) => j !== i));
        if (andre + _afstPct(inp.value) > 100.00001) inp.value = _afstFmt(Math.max(0, 100 - andre));
        ed.c.d[i].pct = inp.value;
        const rest = el.querySelector('.afv-afst-rest'); if (rest) rest.textContent = _afstRestTxt(ed.c.d);
      }
      else ed.c[f] = inp.value;
    };
    // Hvert felt skriver til bufferen og opdaterer PREVIEW (live, som SUBS-fanen). Info-side i → vis side i+1.
    const pg = f.indexOf('sidetekst:') === 0 ? parseInt(f.split(':')[1], 10) + 1 : 0;
    inp.addEventListener((inp.tagName === 'SELECT' || isCb) ? 'change' : 'input', () => { set(); _afvLivePreview(el.dataset.itemId, container, pg); });
    if (ed.type === 'sub' && f === 'navn') titleCaseInput(inp, ed.c, f);   // som i SUBS-fanen (titlen: som skrevet)
    // Info-sider: "N tegn tilbage" (rødt over grænsen) + auto-højde — samme funktion som INFO-fanen.
    if (f.indexOf('sidetekst:') === 0 && typeof _infoRenderOverlay === 'function') {
      _infoRenderOverlay(inp);
      inp.addEventListener('input', () => _infoRenderOverlay(inp));
    }
  });
  container.querySelectorAll('.afv-edit-save').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const el = b.closest('.afv-item'); if (el) _afvEditSave(el.dataset.itemId, container);
  }));
  // Afstemning: ↺ Forfra — næste IN viser navnene igen (trin 0); er den on air, går den straks tilbage til navnene.
  container.querySelectorAll('.afv-afst-forfra').forEach(b => b.addEventListener('click', async e => {
    e.stopPropagation();
    const el = b.closest('.afv-item'); const r = el && _afvCtxFromEl(el); if (!r || r.p.type !== 'afstemning') return;
    const a = _afstData(r.p.trig);
    a.trin = 0;
    if (_afvItemLive(r.p)) await _fireRaw({ ...r.p, slot: _afstSlot(a, 0) }, false);
    try { await _afstGem(r.p.trig); toast('Afstemningen starter forfra', 'ok'); } catch (err) { toast('Fejl ved gem', 'err'); }
    renderGrafikTV(container);
  }));
  // Afstemning: Ryd procenter — tømmer alle procentfelter i rettefeltet (navnene bliver); GEM gemmer som ellers.
  container.querySelectorAll('.afv-afst-ryd').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const el = b.closest('.afv-item'); const ed = el && _afvEdit.get(el.dataset.itemId); if (!ed || !ed.c.d) return;
    ed.c.d.forEach(r => { r.pct = ''; });
    const key = el.dataset.itemId;
    renderGrafikTV(container);
    _afvLivePreview(key, container, 0);
  }));
  container.querySelectorAll('.afv-edit-sideadd').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const el = b.closest('.afv-item'); const ed = el && _afvEdit.get(el.dataset.itemId); if (!ed) return;
    ed.c.sider.push('');
    renderGrafikTV(container);
  }));
  container.querySelectorAll('.afv-edit-sidedel').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const el = b.closest('.afv-item'); const ed = el && _afvEdit.get(el.dataset.itemId); if (!ed) return;
    const i = parseInt(b.dataset.side, 10);
    if (i > 0) ed.c.sider.splice(i, 1);
    renderGrafikTV(container);
  }));
  // Kopiér grafik (⧉): markér den klikkede grafik og kopiér — virker for både pulje- og gruppe-items.
  container.querySelectorAll('.afv-item-copy').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const el = b.closest('.afv-item'); if (!el) return;
    const pulje = el.dataset.pulje === '1';
    _afvSel = { grpId: el.dataset.grp || '', itemId: el.dataset.itemId, pulje, ref: el.dataset.ref };
    _afvMultiSel = new Set([el.dataset.itemId]); _afvAnchorId = el.dataset.itemId; _afvSelGrp = null;
    _afvCopySel();
  }));

  // ── Item: markér (enkeltklik) + åbn/luk rettelse (dobbeltklik) ──
  container.querySelectorAll('.afv-item').forEach(el => {
    el.addEventListener('click', e => {
      if (e.target.closest('button, select, input, textarea, label, .afv-item-edit, .afv-drag-handle')) return;
      const id = el.dataset.itemId;
      const pulje = el.dataset.pulje === '1';
      const mk = { grpId: el.dataset.grp || '', itemId: id, pulje, ref: el.dataset.ref };
      _afvSelGrp = null;   // grafik valgt → ryd gruppe-markering
      const anchorId = (_afvAnchorId != null) ? _afvAnchorId : (_afvSel && _afvSel.itemId);
      if (e.shiftKey && anchorId != null) {
        // Shift: interval [anker .. dette] i visuel rækkefølge (erstatter markeringen). Ankeret bevares.
        const order = _afvOrderedItemIds(container);
        const a = order.indexOf(anchorId), b = order.indexOf(id);
        if (a >= 0 && b >= 0) { const lo = Math.min(a, b), hi = Math.max(a, b); _afvMultiSel = new Set(order.slice(lo, hi + 1)); }
        else { _afvMultiSel = new Set([id]); _afvAnchorId = id; }
        _afvSel = mk;   // fokus flytter til klikket
      } else if (e.ctrlKey || e.metaKey) {
        // Ctrl/⌘: toggle i markeringen; nyt anker på det klikkede.
        if (_afvMultiSel.has(id)) {
          _afvMultiSel.delete(id);
          if (_afvSel && _afvSel.itemId === id) {
            const firstEl = [...container.querySelectorAll('.afv-item')].find(n => _afvMultiSel.has(n.dataset.itemId));
            _afvSel = firstEl ? { grpId: firstEl.dataset.grp || '', itemId: firstEl.dataset.itemId, pulje: firstEl.dataset.pulje === '1', ref: firstEl.dataset.ref } : null;
          }
          _afvAnchorId = _afvSel ? _afvSel.itemId : null;
        } else { _afvMultiSel.add(id); _afvSel = mk; _afvAnchorId = id; }
      } else {
        // Alm. klik: enkelt-markering → nyt anker.
        _afvMultiSel = new Set([id]); _afvSel = mk; _afvAnchorId = id;
      }
      if (!pulje && _afvSel && _afvSel.itemId === id) _afvLastGrp = el.dataset.grp || _afvLastGrp;
      container.querySelectorAll('.afv-item').forEach(x => x.classList.toggle('selected', _afvMultiSel.has(x.dataset.itemId)));
      container.querySelectorAll('.afv-grp-head.afv-grp-selected').forEach(x => x.classList.remove('afv-grp-selected'));
      if (_afvMultiSel.has(id)) _afvAutoPreview(el, container);   // markeret blok → vises i preview
    });
    // Dobbeltklik: lukket → åbn rettelse · åben → gem automatisk (hvis noget er ændret) og luk.
    el.addEventListener('dblclick', async e => {
      if (e.target.closest('button, select, input, textarea, .afv-item-edit, .afv-drag-handle')) return;
      if (el.classList.contains('afv-item-missing')) return;
      const key = el.dataset.itemId;
      const ed = _afvEdit.get(key);
      if (ed) {
        // Gem (hvis ændret) og luk. Fejler gem, bliver feltet åbent, så rettelsen ikke går tabt.
        if ((_afvEditDirty(ed) || ed.mode !== ed.origMode) && !(await _afvEditSave(key, container))) return;
        _afvEdit.delete(key);
      } else if (!_afvEditOpen(el)) return;
      renderGrafikTV(container);
      if (!ed) {   // nyåbnet: sæt markøren i første felt
        const ny = [...container.querySelectorAll('.afv-item')].find(x => x.dataset.itemId === key);
        const f = ny && ny.querySelector('.afv-item-edit input, .afv-item-edit textarea');
        if (f) f.focus();
      }
    });
  });

  // ── Drag-and-drop (SortableJS): pulje + alle gruppelister deler gruppe 'afv' → fri flytning/klon-fri ──
  const mkSort = el => {
    if (!el || typeof Sortable === 'undefined') return;
    _afvSortables.push(Sortable.create(el, {
      group: 'afv', animation: 150, handle: '.afv-drag-handle', draggable: '.afv-item',
      ghostClass: 'afv-drag-ghost', fallbackOnBody: true, swapThreshold: 0.65,
      // En tom blok kan kun ligge i en gruppe — den kan ikke slippes i GRAFIKKER (hovedlisten).
      onMove: evt => !(evt.to && evt.to.id === 'afv-pulje' && evt.dragged && evt.dragged.classList.contains('afv-item-tom')),
      onStart: evt => {
        _afvTraekStart(container);   // følg markøren: en LUKKET gruppe kan også tage imod (se _afvTraekStart)
        const id = evt.item.dataset.itemId;
        if (_afvMultiSel.has(id) && _afvMultiSel.size > 1) {
          _afvDragIds = _afvOrderedItemIds(container).filter(x => _afvMultiSel.has(x));   // multi-træk
        } else {
          _afvDragIds = null;
          if (!_afvMultiSel.has(id)) {   // træk af en UMARKERET grafik = enkelt-flyt (ryd markering til den ene)
            _afvMultiSel = new Set([id]); _afvAnchorId = id;
            _afvSel = { grpId: evt.item.dataset.grp || '', itemId: id, pulje: evt.item.dataset.pulje === '1', ref: evt.item.dataset.ref };
          }
        }
      },
      onEnd: evt => {
        // Sluppet over en LUKKET gruppe → blokken (eller de markerede) nederst i den gruppe; skærmen tegnes ud fra data.
        const lukket = _afvTraekSlut(container);
        if (lukket) {
          const ids = _afvDragIds || [evt.item.dataset.itemId]; _afvDragIds = null;
          _afvFlytTilGruppe(ids, lukket);
          return;
        }
        const noMove = (evt.from === evt.to && evt.oldIndex === evt.newIndex);
        if (_afvDragIds) {                                   // multi-træk
          const ids = _afvDragIds; _afvDragIds = null;
          if (noMove) return;                                // droppet på plads → rør intet
          _afvGatherSelected(evt, container, ids); _afvRebuildFromDom(container); return;
        }
        if (noMove) return;                                  // intet flyttet
        _afvRebuildFromDom(container);   // GRAFIKKER er nu en rigtig liste → også omrokering i puljen persisteres
      }
    }));
  };
  mkSort(container.querySelector('#afv-pulje'));
  container.querySelectorAll('.afv-item-list[data-grp]').forEach(mkSort);

  // Gruppe-omrokering: separat SortableJS på gruppe-containeren (egen group-navn 'afv-grp' → blandes ikke
  // med item-dragget 'afv'). Træk i gruppe-headeren; knapper/select starter ikke drag.
  const grpCont = container.querySelector('#afv-grupper');
  if (grpCont && typeof Sortable !== 'undefined') {
    _afvSortables.push(Sortable.create(grpCont, {
      group: 'afv-grp', animation: 150, handle: '.afv-grp-head', draggable: '.afv-grp',
      filter: 'button, select', preventOnFilter: false, ghostClass: 'afv-drag-ghost',
      onEnd: evt => { if (evt.oldIndex === evt.newIndex) return; _afvReorderGroupsFromDom(container); }
    }));
  }

  // ── Tastatur (bindes kun én gang på document): pil = navigér · Numpad +/− = on air/af · Delete = fjern
  //    gruppe-item · Ctrl+C/V = kopiér/indsæt ──
  if (!_afvKeyBound) {
    _afvKeyBound = true;
    document.addEventListener('keydown', e => {
      if (!document.getElementById('tab-grafik')?.classList.contains('active')) return;
      if (typeof grafiktActiveSubTab === 'undefined' || grafiktActiveSubTab !== 'afvikling') return;
      const ae = document.activeElement;
      if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;   // skriv-felt → rør ikke
      // Navigering (pil op/ned) — gennem ALLE grafikker (pulje + grupper) i visuel rækkefølge.
      if (e.key === 'ArrowDown') { e.preventDefault(); _afvNav(1, e.shiftKey); return; }
      if (e.key === 'ArrowUp')   { e.preventDefault(); _afvNav(-1, e.shiftKey); return; }
      // Afvikling: Numpad + = valgte grafik on air, Numpad − = af (også alm. +/−).
      // Holdes Ctrl/⌘/Alt, er +/− browser-zoom (Ctrl ±) — det må ALDRIG sætte grafik on/off air.
      const _mod = e.ctrlKey || e.metaKey || e.altKey;
      if (!_mod && (e.code === 'NumpadAdd'      || e.key === '+')) { e.preventDefault(); _afvFireSel(false); return; }
      if (!_mod && (e.code === 'NumpadSubtract' || e.key === '-')) { e.preventDefault(); _afvFireSel(true);  return; }
      // Kun Delete fjerner (Backspace trykkes for let ved et uheld og fjernede poster uden bekræftelse).
      if (e.key === 'Delete') {
        // Fjern markeret: GRAFIKKER-dublet eller gruppe-item (_afvRemoveSel beskytter eneste forekomst).
        if (_afvSel && _afvSel.itemId) { e.preventDefault(); _afvRemoveSel(); }
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'c') { e.preventDefault(); if (_afvSelGrp) _afvCopyGroupToClip(_afvSelGrp); else _afvCopySel(); }
      else if (k === 'v') { e.preventDefault(); _afvPasteClip(); }
    });
  }
}

function renderEgneGrafik(leftPanel) {
  let wrap = leftPanel.querySelector('.egne-grafik-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'egne-grafik-wrap';
    leftPanel.appendChild(wrap);
  }

  let html = `
    <details class="grafik-collapse"${egneGrafikOpen ? ' open' : ''} style="margin-top:12px;display:block;">
      <summary class="grafik-section-head" style="display:flex;align-items:center;justify-content:space-between;cursor:pointer;list-style:none;-webkit-appearance:none;">▸ EGNE GRAFIK</summary>
      <button class="grafik-btn-prw" style="padding:3px 8px;font-size:10px;border-radius:4px;float:right;margin-top:-22px;position:relative;z-index:1;"
        onclick="openEgneGrafikModal()">＋ Tilføj</button>`;

  if (!customGrafik.length) {
    html += `<div class="grafik-v2-empty">Ingen egne grafik — klik ＋ Tilføj for at uploade en fil</div>`;
  } else {
    customGrafik.forEach(g => {
      const isLive = (grafiktState[g.trigger_key] || 'out') !== 'out';
      const prvActive = grafiktActivePrvKey === 'custom-' + g.id;
      html += `
      <div class="grafik-block" style="--g-color:${g.color || '#888888'}">
        <div class="grafik-block-info">
          <span class="grafik-block-name">${esc(g.label.toUpperCase())}</span>
          <span class="grafik-block-sub"${isLive ? ` style="color:var(--g-color)"` : ''}>${isLive ? '● LIVE' : esc(g.trigger_key)}</span>
        </div>
        <div class="grafik-block-actions">
          <button class="grafik-btn-prw${prvActive ? ' active' : ''}"
            data-prv-type="custom"
            data-prv-key="${esc(g.trigger_key)}"
            data-prv-id="custom-${g.id}"
            data-custom-file-url="${esc(g.file_url)}">PRW</button>
          <button class="grafik-btn-out" data-trig="${esc(g.trigger_key)}" data-val="out"${!isLive ? ' disabled' : ''}>&lt; OUT</button>
          <button class="grafik-btn-in${isLive ? ' on' : ''}" data-trig="${esc(g.trigger_key)}" data-val="in">&gt; IN</button>
          <button style="background:none;border:none;color:var(--muted);cursor:pointer;font-size:14px;padding:4px 6px;"
            title="Slet" onclick="deleteEgneGrafik(this)"
            data-custom-id="${g.id}"
            data-custom-path="${esc(g.file_path)}">🗑</button>
        </div>
      </div>`;
    });
  }

  html += `</details>`;
  wrap.innerHTML = html;
  wrap.querySelector('details')?.addEventListener('toggle', e => { egneGrafikOpen = e.target.open; });

  // IN/OUT knapper
  wrap.querySelectorAll('[data-trig]').forEach(btn =>
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      setGrafiktTrigger(btn.dataset.trig, btn.dataset.val);
    }));

  // Custom PRW knapper
  wrap.querySelectorAll('[data-prv-type="custom"]').forEach(btn =>
    btn.addEventListener('click', async () => {
      try {
        await sbUpsert('settings', { projekt_id: aktivProjektId, key: btn.dataset.prvKey + '_prv', value: 'in' });
        const fileUrl = btn.dataset.customFileUrl;
        const htmlContent = await fetch(fileUrl).then(r => r.text());
        const inject = `<script>window.__PROJEKT_ID=${JSON.stringify(aktivProjektId)};window.__API_ORIGIN=${JSON.stringify(location.origin)};window.__IS_PREVIEW=true;<\/script>`;
        const content = htmlContent.replace(/(<html[^>]*>)/i, '$1' + inject);
        grafiktActivePrvKey = btn.dataset.prvId;
        grafiktActivePrvUrl = '';
        document.querySelectorAll('[data-prv-type]').forEach(b =>
          b.classList.toggle('active', b.dataset.prvId === grafiktActivePrvKey));
        const prvIframe = document.querySelector('.grafik-preview-iframe');
        if (prvIframe) {
          const blob = new Blob([content], { type: 'text/html' });
          prvIframe.src = URL.createObjectURL(blob);
        }
      } catch { toast('Fejl ved PRW', 'err'); }
    }));
}

function _makroKeyOptions(selectedKey) {
  const builtIn = [
    { key: 'ticker_ovl_trigger',  label: 'Ticker' },
    { key: 'breaking_trigger',       label: 'Breaking Ticker' },
    { key: 'score_breaking_trigger', label: 'Breaking Stillings Boks' },
    { key: 'score_trigger',          label: 'Stillings Boks' },
    { key: 'live_boks_trigger',   label: 'Live Boks' },
    { key: 'lt_trigger',          label: 'SUB' },
    { key: 'lineup_trigger',      label: 'Opstilling' },
    { key: 'credits_trigger',     label: 'Credits' },
    { key: 'komm_alle',           label: 'Komm Boks ALLE' },
    { key: 'wait',                label: '⏱ Pause/vent' },
    { key: 'alle_af',             label: '■ ALLE AF' },
  ];
  const generisk = builtIn.filter(b => b.key === 'wait' || b.key === 'alle_af');
  const kampBuiltIn = builtIn.filter(b => b.key !== 'wait' && b.key !== 'alle_af');
  // Kun projektets GRAFIKKER (ikke de enkelte info-bokse) — ligesom sub viser sub-grafikken, ikke hver plads.
  // Info-boks VÆLGES via boks-vælgeren på info-grafik-handlingen (_tvInfoSlotOpts), ikke som egne nøgler.
  const projektGrafik = customGrafik.map(g => ({ key: g.trigger_key, label: g.label }));
  // TV-projekter: kun projektets EGNE grafikker + generiske handlinger (ikke kampdag-built-ins).
  const isTv = typeof projektType !== 'undefined' && projektType === 'tv';
  const all = isTv ? [...projektGrafik, ...generisk] : [...kampBuiltIn, ...generisk, ...projektGrafik];
  return all.map(o =>
    `<option value="${esc(o.key)}"${o.key === selectedKey ? ' selected' : ''}>${esc(o.label)}</option>`
  ).join('');
}

// Standard-handling når en ny makro/makro-række oprettes — TV bruger projektets egen grafik (ikke kampdag-ticker).
function _defaultMakroKey() {
  if (typeof projektType !== 'undefined' && projektType === 'tv') {
    return (customGrafik[0] && customGrafik[0].trigger_key) || 'wait';
  }
  return 'ticker_ovl_trigger';
}

// Er key en TV-sub-grafiks trigger? (custom-grafik i kategori 'sub'). Så kan makroen få en sub-plads-vælger
// ligesom kampdag's lt_slot, og fireMakro sætter active_sub før den trigger grafikken.
function _isTvSubTrigger(key) {
  return typeof projektType !== 'undefined' && projektType === 'tv'
    && (customGrafik || []).some(g => g.trigger_key === key && g.kategori === 'sub');
}

// <option>-liste over udfyldte subs (til makro-sub-plads-vælgeren).
// Første option = "→ Vælg ved afvikling" (value='') som i kampdag: ingen fast plads — operatøren
// vælger sub i afviklingsfanen når makroen køres.
function _tvSubSlotOpts(selected) {
  const filled = (typeof subs !== 'undefined' ? subs : [])
    .map((s, i) => ({ slot: i + 1, disp: 'Sub ' + (i + 1), navn: s.navn || '', titel: s.titel || '' }))
    .filter(s => s.navn.trim() || s.titel.trim());
  // KUN subs (plads 1-15). vMix Calls er ikke subs i TV længere.
  const head = `<option value="">→ Vælg ved afvikling</option>`;
  return head + filled.map(s => `<option value="${s.slot}"${String(selected) === String(s.slot) ? ' selected' : ''}>${s.disp}${s.navn ? ': ' + esc(s.navn) : ''}</option>`).join('');
}

// Er key en TV-info-grafiks trigger? (custom-grafik i kategori 'info'). Så får makro-handlingen en
// boks-vælger (hvilken info-boks grafikken skal vise), og fireMakro sender boks-nummeret med triggeren.
function _isTvInfoTrigger(key) {
  return typeof projektType !== 'undefined' && projektType === 'tv'
    && (customGrafik || []).some(g => g.trigger_key === key && g.kategori === 'info');
}

// <option>-liste over udfyldte info-bokse — ÉN option pr. BOKS (ikke pr. side). Step-afviklingen walker
// selv siderne, så side 2/3 vælges ikke her. value = boks-nummeret.
function _tvInfoSlotOpts(selected) {
  const bokse = (typeof infoBokse !== 'undefined' ? infoBokse : [])
    .map((b, i) => ({ slot: b.nr || i + 1, overskrift: b.overskrift || '',   // fast nummer
      sider: (Array.isArray(b.sider) && b.sider.length) ? b.sider : [b.indhold || ''] }))
    .filter(b => b.overskrift.trim() || b.sider.some(s => (s || '').trim()));
  const opts = [`<option value="">→ Vælg ved afvikling</option>`];
  bokse.forEach(b => {
    const lbl = `Boks ${b.slot}${b.overskrift ? ': ' + esc(b.overskrift) : ''}`;
    opts.push(`<option value="${b.slot}"${String(selected) === String(b.slot) ? ' selected' : ''}>${lbl}</option>`);
  });
  return opts.join('');
}

function renderMakroer(leftPanel) {
  let wrap = leftPanel.querySelector('.makroer-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'makroer-wrap';
    leftPanel.appendChild(wrap);
  }

  let html = `
    <details class="grafik-collapse"${makroerPanelOpen ? ' open' : ''} style="margin-top:8px;display:block;">
      <summary class="grafik-section-head" style="display:flex;align-items:center;justify-content:space-between;cursor:pointer;list-style:none;-webkit-appearance:none;">▸ MAKROER</summary>
      <button class="grafik-btn-prw" style="padding:3px 8px;font-size:10px;border-radius:4px;float:right;margin-top:-22px;position:relative;z-index:1;"
        onclick="openMakroModal()">＋ Tilføj</button>`;

  const listeMakroer = afviklingslister.length
    ? makroer.filter(m => m.liste_id === aktivListeId || !m.liste_id)
    : makroer;
  if (!listeMakroer.length) {
    html += `<div class="grafik-v2-empty">Ingen makroer i denne liste — klik ＋ Tilføj</div>`;
  } else {
    listeMakroer.forEach(m => {
      const _grps = [], _cur = [];
      for (const h of m.handlinger || []) {
        if (h.key === 'wait' || h.key === 'alle_af') {
          if (_cur.length) { _grps.push({ type: 'batch', steps: [..._cur] }); _cur.length = 0; }
          _grps.push({ type: 'single', step: h });
        } else { _cur.push(h); }
      }
      if (_cur.length) _grps.push({ type: 'batch', steps: _cur });
      const summary = _grps.map(g => {
        if (g.type === 'single') {
          const h = g.step;
          if (h.key === 'wait') return `⏱ ${h.value}s`;
          if (h.key === 'alle_af') return '■ ALLE AF';
          if (h.key === 'lineup_trigger') {
            const side = h.value === 'home' ? 'Hjemme' : h.value === 'away' ? 'Ude' : 'AF';
            return h.value === 'out' ? 'Opstilling: AF' : `Opstilling K${h.slot || '?'}: ${side}`;
          }
          return `${_makroKeyLabel(h.key)}: ${h.value === 'in' ? 'PÅ' : h.value === 'step' ? 'STEP ▶' : 'AF'}`;
        }
        const labels = g.steps.map(h => {
          if (h.key === 'lt_trigger' && h.slot) {
            const s = subs[parseInt(h.slot) - 1];
            const navn = s?.navn ? ': ' + s.navn : ' ' + h.slot;
            return `Sub${navn}: ${h.value === 'in' ? 'PÅ' : 'AF'}`;
          }
          if (h.key === 'lineup_trigger') {
            const side = h.value === 'home' ? 'Hjemme' : h.value === 'away' ? 'Ude' : 'AF';
            return h.value === 'out' ? 'Opstilling: AF' : `Opstilling K${h.slot || '?'}: ${side}`;
          }
          return `${_makroKeyLabel(h.key)}: ${h.value === 'in' ? 'PÅ' : h.value === 'step' ? 'STEP ▶' : 'AF'}`;
        });
        return g.steps.length > 1 ? `[${labels.join(' + ')}]` : labels[0];
      }).join(' · ');
      const fireOn = (m.handlinger || []).some(h => h.key !== 'wait' && h.key !== 'alle_af' && h.value !== 'out');
      html += `
      <div class="grafik-block" style="--g-color:${m.farve || '#4a9eff'}">
        <div class="grafik-block-info">
          <span class="grafik-block-name">${esc(m.label.toUpperCase())}</span>
          ${summary ? `<span class="grafik-block-sub" style="color:#666">${esc(summary)}</span>` : ''}
        </div>
        <div class="grafik-block-actions">
          <button class="grafik-btn-prw" title="Redigér"
            onclick="openMakroModal('${m.id}')">✎</button>
          <button class="grafik-btn-prw" title="Slet" style="color:#c44"
            onclick="deleteMakro('${m.id}')">✕</button>
          <button class="${fireOn ? 'grafik-btn-in' : 'grafik-btn-out'}"
            onclick="fireMakro('${m.id}')">▶ KØR</button>
        </div>
      </div>`;
    });
  }

  html += `</details>`;
  wrap.innerHTML = html;
  wrap.querySelector('details')?.addEventListener('toggle', e => { makroerPanelOpen = e.target.open; });
}

function _makroKeyLabel(key) {
  const map = {
    ticker_ovl_trigger: 'Ticker',
    breaking_trigger:   'Breaking',
    score_trigger:      'Stillings',
    live_boks_trigger:  'Live Boks',
    lt_trigger:         'SUB',
    lineup_trigger:     'Opstilling',
    credits_trigger:    'Credits',
    komm_alle:          'Komm Boks',
  };
  if (map[key]) return map[key];
  const cg = customGrafik.find(g => g.trigger_key === key);
  if (cg) return cg.label;
  if (key.indexOf('info_') === 0) {
    const ib = (infoBokse || []).find(b => 'info_' + b.id === key);
    if (ib) return 'Info: ' + (ib.overskrift || 'boks');
  }
  return key;
}

function openMakroModal(id, prefillHandlinger) {
  const modal = document.getElementById('makro-modal');
  if (!modal) return;
  const m = id ? makroer.find(x => x.id === id) : null;
  document.getElementById('makro-modal-id').value = id || '';
  document.getElementById('makro-label-inp').value = m ? m.label : '';
  document.getElementById('makro-color-inp').value = m ? (m.farve || '#4a9eff') : '#4a9eff';
  const listeSel = document.getElementById('makro-liste-sel');
  if (listeSel) {
    listeSel.innerHTML = afviklingslister.map(l => `<option value="${l.id}">${esc(l.navn)}</option>`).join('');
    listeSel.value = (m && m.liste_id) ? m.liste_id : (aktivListeId || (afviklingslister[0]?.id || ''));
  }
  // TV bruger ikke navngivne lister (afvikling sker i grupper) → skjul LISTE-rækken. Kampdag uændret:
  // select'en udfyldes stadig, så saveMakro gemmer et gyldigt liste_id (default-listen) i begge tilfælde.
  const listeRow = document.getElementById('makro-liste-row');
  if (listeRow) listeRow.style.display = (typeof projektType !== 'undefined' && projektType === 'tv') ? 'none' : '';
  const list = document.getElementById('makro-handlinger-list');
  list.innerHTML = '';
  const src = m?.handlinger?.length ? m.handlinger
            : prefillHandlinger?.length ? prefillHandlinger
            : [{ key: _defaultMakroKey(), value: 'in' }];
  src.forEach(h => _addMakroHandlingRow(h.key, h.value, h.slot || ''));
  _updateMakroGrouping();
  const listEl = document.getElementById('makro-handlinger-list');
  if (listEl) delete listEl.dataset.dndInit;
  _initMakroHandlingDragDrop();
  modal.style.display = 'flex';
}

function _closeMakroModal() {
  const modal = document.getElementById('makro-modal');
  if (modal) modal.style.display = 'none';
}

function _addMakroHandling() {
  _addMakroHandlingRow(_defaultMakroKey(), 'in');
  _updateMakroGrouping();
}

function _buildLineupKampOpts(selectedSlot) {
  const opts = kampe.map((k, i) => {
    if (!k.enetpulseId) return '';
    const slot = i + 1;
    const label = 'Kamp ' + slot + (k.hold1Kort && k.hold2Kort ? ': ' + esc(k.hold1Kort) + ' vs ' + esc(k.hold2Kort) : '');
    return `<option value="${slot}"${String(selectedSlot) === String(slot) ? ' selected' : ''}>${label}</option>`;
  }).filter(Boolean);
  if (!opts.length) return `<option value="">Ingen kampe med Enetpulse</option>`;
  return opts.join('');
}

function _buildLtSlotOpts(encodedSlot) {
  // encodedSlot: '1'-'15' for subs, 'v1'-'v8' for vmixcalls, '' for none
  const subOpts = subs.map((s, i) => {
    const n = i + 1;
    if (!s.navn && !s.titel) return '';
    return `<option value="${n}"${encodedSlot === String(n) ? ' selected' : ''}>Sub ${n}${s.navn ? ': ' + esc(s.navn) : ''}</option>`;
  }).filter(Boolean);
  const vmixOpts = vmixCalls.map((v, i) => {
    const n = i + 1;
    if (!v.navn && !v.titel) return '';
    return `<option value="v${n}"${encodedSlot === `v${n}` ? ' selected' : ''}>VMIX ${n}${v.navn ? ': ' + esc(v.navn) : ''}</option>`;
  }).filter(Boolean);
  return [
    `<option value="">→ Vælg ved afvikling</option>`,
    ...subOpts,
    ...(vmixOpts.length ? [`<option disabled style="color:#444;font-size:10px;"> ── VMIX CALLS ──</option>`, ...vmixOpts] : [])
  ].join('');
}

function _addMakroHandlingRow(key, value, slot, afterRow) {
  const list = document.getElementById('makro-handlinger-list');
  if (!list) return;
  const isLt      = key === 'lt_trigger';
  const isLineup  = key === 'lineup_trigger';
  const isWait    = key === 'wait';
  const isAlleAf  = key === 'alle_af';
  const isSub     = _isTvSubTrigger(key);
  const isInfo    = _isTvInfoTrigger(key);
  const encodedSlot = (key === 'lt_trigger' && value === 'vmixcall') ? 'v' + slot : slot;
  const slotOpts = isLt ? _buildLtSlotOpts(encodedSlot) : isLineup ? _buildLineupKampOpts(slot) : isSub ? _tvSubSlotOpts(slot) : isInfo ? _tvInfoSlotOpts(slot) : '';
  const valOpts = isLineup
    ? `<option value="home"${value === 'home' ? ' selected' : ''}>Hjemme</option>
       <option value="away"${value === 'away' ? ' selected' : ''}>Ude</option>
       <option value="out"${value === 'out' ? ' selected' : ''}>AF</option>`
    : isInfo
    ? `<option value="in"${value === 'in' ? ' selected' : ''}>PÅ</option>
       <option value="out"${value === 'out' ? ' selected' : ''}>AF</option>
       <option value="step"${value === 'step' ? ' selected' : ''}>STEP ▶</option>`
    : `<option value="in"${(value === 'in' || value === 'vmixcall') ? ' selected' : ''}>PÅ</option>
       <option value="out"${value === 'out' ? ' selected' : ''}>AF</option>`;
  const row = document.createElement('div');
  row.className = 'makro-handling-row';
  row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:#1a1a1a;border:1px solid #2a2a2a;border-radius:8px;padding:9px 11px;';
  row.innerHTML = `
    <span class="makro-drag-handle" draggable="true" style="color:#555;font-size:18px;user-select:none;flex-shrink:0;cursor:grab;padding:0 2px;">⠿</span>
    <select class="makro-key-sel" style="flex:1;min-width:0;background:#111;border:1px solid #333;color:#ddd;padding:8px;border-radius:6px;font-size:13px;">
      ${_makroKeyOptions(key)}
    </select>
    <select class="makro-val-sel" style="width:82px;flex-shrink:0;background:#111;border:1px solid #333;color:#ddd;padding:8px;border-radius:6px;font-size:13px;display:${(isWait || isAlleAf) ? 'none' : 'block'};">
      ${valOpts}
    </select>
    <span class="makro-wait-group" style="display:${isWait ? 'inline-flex' : 'none'};align-items:center;flex-shrink:0;">
      <button class="makro-wait-dec" type="button" title="Mindre" style="background:#242424;border:1px solid #333;color:#ddd;cursor:pointer;font-size:22px;line-height:1;width:38px;height:38px;border-radius:6px 0 0 6px;">−</button>
      <input class="makro-wait-inp" type="number" min="0.1" step="0.1" placeholder="sek" value="${isWait ? esc(value) : ''}"
        style="width:58px;height:38px;text-align:center;background:#111;border-top:1px solid #333;border-bottom:1px solid #333;border-left:none;border-right:none;color:#ddd;padding:0 2px;font-size:15px;box-sizing:border-box;">
      <button class="makro-wait-inc" type="button" title="Mere" style="background:#242424;border:1px solid #333;color:#ddd;cursor:pointer;font-size:22px;line-height:1;width:38px;height:38px;border-radius:0 6px 6px 0;">+</button>
      <span style="font-size:12px;color:#888;margin-left:7px;">sek</span>
    </span>
    <button class="makro-delete-btn"
      style="background:none;border:none;color:#888;cursor:pointer;font-size:20px;padding:2px 6px;flex-shrink:0;">✕</button>
    <button class="makro-combine-btn" title="Tilføj til gruppe (kører samtidigt)"
      style="background:none;border:none;color:#4a9eff88;cursor:pointer;font-size:20px;padding:2px 6px;flex-shrink:0;display:none;">⊕</button>
    <select class="makro-slot-sel" style="flex:1 0 calc(100% - 22px);min-width:0;background:#111;border:1px solid #333;color:#ddd;padding:8px;border-radius:6px;font-size:13px;display:${(isLt || isLineup || isSub || isInfo) ? 'block' : 'none'};">
      ${slotOpts}
    </select>`;
  row.querySelector('.makro-key-sel').addEventListener('change', function() {
    const lt      = this.value === 'lt_trigger';
    const lineup  = this.value === 'lineup_trigger';
    const wait    = this.value === 'wait';
    const alleAf  = this.value === 'alle_af';
    const sub     = _isTvSubTrigger(this.value);
    const info    = _isTvInfoTrigger(this.value);
    const valSel  = row.querySelector('.makro-val-sel');
    const slotSel = row.querySelector('.makro-slot-sel');
    slotSel.style.display = (lt || lineup || sub || info) ? 'block' : 'none';
    slotSel.style.flex    = (lt || lineup || sub || info) ? '1 0 calc(100% - 22px)' : '';
    valSel.style.display  = (wait || alleAf) ? 'none' : 'block';
    row.querySelector('.makro-wait-group').style.display = wait ? 'inline-flex' : 'none';
    if (lt)     slotSel.innerHTML = _buildLtSlotOpts('');
    if (lineup) slotSel.innerHTML = _buildLineupKampOpts('');
    if (sub)    slotSel.innerHTML = _tvSubSlotOpts('');
    if (info)   slotSel.innerHTML = _tvInfoSlotOpts('');
    if (lineup) {
      valSel.innerHTML = `<option value="home">Hjemme</option><option value="away">Ude</option><option value="out">AF</option>`;
    } else if (info) {
      valSel.innerHTML = `<option value="in">PÅ</option><option value="out">AF</option><option value="step">STEP ▶</option>`;
    } else if (!wait && !alleAf) {
      valSel.innerHTML = `<option value="in">PÅ</option><option value="out">AF</option>`;
    }
    _updateMakroGrouping();
  });
  const _waitInp = row.querySelector('.makro-wait-inp');
  const _stepWait = d => {
    let v = parseFloat(_waitInp.value);
    if (!(v > 0)) v = 0.5;
    v = Math.max(0.1, Math.round((v + d) * 10) / 10);
    _waitInp.value = v;
  };
  row.querySelector('.makro-wait-dec').addEventListener('click', () => _stepWait(-0.1));
  row.querySelector('.makro-wait-inc').addEventListener('click', () => _stepWait(0.1));
  row.querySelector('.makro-delete-btn').addEventListener('click', function() {
    row.remove();
    _updateMakroGrouping();
  });
  row.querySelector('.makro-combine-btn').addEventListener('click', function() {
    _addMakroHandlingRow(_defaultMakroKey(), 'in', '', row);
    _updateMakroGrouping();
  });
  if (afterRow) afterRow.after(row);
  else list.appendChild(row);
}

function _initMakroHandlingDragDrop() {
  const list = document.getElementById('makro-handlinger-list');
  if (!list || list.dataset.dndInit) return;
  list.dataset.dndInit = '1';
  let dragSrc = null;

  list.addEventListener('dragstart', e => {
    if (!e.target.classList.contains('makro-drag-handle')) return;
    dragSrc = e.target.closest('.makro-handling-row');
    e.dataTransfer.effectAllowed = 'move';
    setTimeout(() => dragSrc?.classList.add('dragging'), 0);
  });
  list.addEventListener('dragend', () => {
    dragSrc?.classList.remove('dragging');
    list.querySelectorAll('.drag-over').forEach(r => r.classList.remove('drag-over'));
    dragSrc = null;
  });
  list.addEventListener('dragover', e => {
    e.preventDefault();
    const row = e.target.closest('.makro-handling-row');
    list.querySelectorAll('.drag-over').forEach(r => r.classList.remove('drag-over'));
    if (row && row !== dragSrc) row.classList.add('drag-over');
  });
  list.addEventListener('drop', e => {
    e.preventDefault();
    const target = e.target.closest('.makro-handling-row');
    if (!target || !dragSrc || target === dragSrc) return;
    target.classList.remove('drag-over');
    const rect = target.getBoundingClientRect();
    list.insertBefore(dragSrc, e.clientY < rect.top + rect.height / 2 ? target : target.nextSibling);
    _updateMakroGrouping();
  });
}

function _updateMakroGrouping() {
  const list = document.getElementById('makro-handlinger-list');
  if (!list) return;
  const rows = Array.from(list.querySelectorAll('.makro-handling-row'));
  const groups = [];
  let cur = [];
  rows.forEach(row => {
    const key = row.querySelector('.makro-key-sel')?.value;
    if (key === 'wait' || key === 'alle_af') {
      if (cur.length) { groups.push(cur); cur = []; }
      groups.push([row]);
    } else { cur.push(row); }
  });
  if (cur.length) groups.push(cur);
  groups.forEach(grp => {
    const key0 = grp[0]?.querySelector('.makro-key-sel')?.value;
    const isSep = key0 === 'wait' || key0 === 'alle_af';
    const isMulti = !isSep && grp.length > 1;
    grp.forEach(row => {
      const cb = row.querySelector('.makro-combine-btn');
      if (isSep) {
        row.style.borderLeft = '2px solid #333';
        row.style.opacity = '0.7';
        if (cb) cb.style.display = 'none';
      } else {
        row.style.borderLeft = isMulti ? '2px solid #4a9eff66' : '2px solid #252525';
        row.style.opacity = '1';
        if (cb) cb.style.display = isMulti ? 'inline' : 'none';
      }
    });
  });
}

// Grænse for server-kørte makroer (Companion via /api/trigger). Skal matche
// MAX_MACRO_WAIT_MS i api/trigger/[id].js. Panelets ▶ KØR er browser-kørt og
// har ingen timeout — derfor advarer vi kun, vi blokerer ikke gemning.
const MAKRO_MAX_WAIT_MS = 25000;

async function _confirmMakroModal() {
  const id    = document.getElementById('makro-modal-id').value;
  const label = document.getElementById('makro-label-inp').value.trim();
  const farve = document.getElementById('makro-color-inp').value;
  if (!label) { toast('Navn mangler', 'err'); return; }

  const handlinger = Array.from(document.querySelectorAll('#makro-handlinger-list .makro-handling-row')).map(row => {
    const key = row.querySelector('.makro-key-sel').value;
    if (key === 'wait') {
      const sek = parseFloat(row.querySelector('.makro-wait-inp').value) || 1;
      return { key: 'wait', value: String(sek) };
    }
    const valSel = row.querySelector('.makro-val-sel').value;
    const slotSel = row.querySelector('.makro-slot-sel');
    const rawSlot = (slotSel && slotSel.style.display !== 'none') ? slotSel.value : '';
    if (key === 'lt_trigger') {
      if (valSel === 'out') return { key: 'lt_trigger', value: 'out' };
      if (rawSlot.startsWith('v')) return { key: 'lt_trigger', value: 'vmixcall', slot: rawSlot.slice(1) };
      return { key: 'lt_trigger', value: 'in', slot: rawSlot };
    }
    if (key === 'lineup_trigger') {
      return { key: 'lineup_trigger', value: valSel, slot: rawSlot };
    }
    const h = { key, value: valSel };
    if (rawSlot) h.slot = rawSlot;
    return h;
  });

  const sort_order = id
    ? (makroer.find(x => x.id === id)?.sort_order ?? 0)
    : (makroer.length ? Math.max(...makroer.map(x => x.sort_order || 0)) + 1 : 0);

  const liste_id = document.getElementById('makro-liste-sel')?.value || aktivListeId || null;
  const body = { projekt_id: aktivProjektId, label, farve, handlinger, sort_order, liste_id };
  if (id) body.id = id;

  try {
    await sbUpsert('projekt_makroer', body);
    _closeMakroModal();
    await loadMakroer();
    renderGrafik();
    // Advar hvis makroens samlede ventetid gør den for lang til Companion. Den
    // virker stadig fint fra panelets ▶ KØR (browser-kørt, ingen timeout).
    const totalWaitMs = handlinger
      .filter(h => h.key === 'wait')
      .reduce((sum, h) => sum + Math.max(0, (parseFloat(h.value) || 0) * 1000), 0);
    if (totalWaitMs > MAKRO_MAX_WAIT_MS) {
      toast(`Makro gemt, men ${Math.round(totalWaitMs / 1000)}s ventetid er for langt til Companion (maks ${MAKRO_MAX_WAIT_MS / 1000}s) – kør den fra panelet`, 'err');
    } else {
      toast('Makro gemt', 'ok');
    }
  } catch { toast('Fejl ved gem af makro', 'err'); }
}

async function deleteMakro(id) {
  if (!confirm('Slet denne makro?')) return;
  try {
    await sbDelete('projekt_makroer?id=eq.' + id);
    makroer = makroer.filter(m => m.id !== id);
    renderGrafik();
    toast('Makro slettet', 'ok');
  } catch { toast('Fejl ved slet', 'err'); }
}

