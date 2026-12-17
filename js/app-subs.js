// ── SUBS RENDER ───────────────────────────────────────────────
function renderSubs() {
  const container = document.getElementById('subsList');
  if (!container) return;
  // TV: helt egen layout (kun subs + preview + vMix-link-felter). Kampdag-grenen nedenfor er URØRT.
  if (typeof projektType !== 'undefined' && projektType === 'tv') return renderSubsTV();
  container.innerHTML = '';

  // Top-bar: Ryd alt — nulstiller navn/titel/side for ALLE subs + vMix Calls (i TV ryddes vMix Call-link også).
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;justify-content:flex-end;margin-bottom:14px;';
  bar.innerHTML = '<button class="btn" id="subsClearAll" style="background:#2a1010;border:1px solid #4a2020;color:#ef4444;">✕ Ryd alt</button>';
  bar.querySelector('#subsClearAll').addEventListener('click', clearAllSubs);
  container.appendChild(bar);

  const grid = document.createElement('div');
  grid.className = 'subs-grid';

  // Sektion: SUBS (venstre)
  const sec1 = document.createElement('div');
  sec1.className = 'subs-section';
  sec1.innerHTML = '<div class="subs-section-title" style="color:var(--blue)">Subs</div>';
  subs.forEach((_, i) => sec1.appendChild(buildSubRow(i)));
  grid.appendChild(sec1);

  // Sektion: VMIX CALLS (højre)
  const sec2 = document.createElement('div');
  sec2.className = 'subs-section';
  sec2.innerHTML = '<div class="subs-section-title" style="color:#a855f7">vMix Calls</div>';
  vmixCalls.forEach((_, i) => sec2.appendChild(buildVmixCallRow(i)));
  grid.appendChild(sec2);

  container.appendChild(grid);
}

function rerenderSub(i) {
  const old = document.getElementById('sub-' + i);
  if (old) old.replaceWith(buildSubRow(i));
}

// Nulstil ALLE subs + vMix Calls (navn/titel/side). Bulk-PATCH pr. tabel (uden slot-filter = alle rækker
// for projektet). vMix Call-links (kampdag-synkede) bevares. Realtime-UPDATE synker andre åbne paneler.
async function clearAllSubs() {
  const isTv = (typeof projektType !== 'undefined' && projektType === 'tv');
  // TV: det ryddede lægges i papirkurven FØR rydningen. Kampdag: tekst og logik uændret.
  if (isTv) {
    if (!confirm('Ryd ALLE subs og vMix Call-links?\n\nDe lægges i papirkurven i 7 dage.')) return;
    // En sub på skærmen → stop (den ville ellers blive tømt on air). Tjekkes EFTER bekræftelsen, lige før rydningen
    // (en anden kan sætte en sub på, mens spørgsmålet står åbent). Kampdag: uændret.
    if (typeof _vaernSlet === 'function' && !(await _vaernSlet('sub', null))) return;
    if (typeof _pkLaegSubsAlle === 'function' && !(await _pkLaegSubsAlle())) return;
  } else if (!confirm('Ryd ALLE subs og vMix Calls?\n\nNavn, titel og side nulstilles for alle. Dette kan ikke fortrydes.')) return;
  // TV-projekter har INGEN kampdag-tilknytning → ryd også vMix Call-linkene. De ligger i TV's egne nøgler
  // (tv_vmc_N, _tvVmcClearAll) — vmix_calls røres ikke i TV. (Kun kampdag beholder link'et, da det dér er synket til
  // kampens vMix Call.)
  const vmcBody = { navn: '', titel: '', side: 'venstre' };   // kun Kampdag (uændret)
  // TV: "Som skrevet" nulstilles også (tom plads = VERSALER igen). Kampdag: body uændret.
  const subBody = isTv ? { navn: '', titel: '', side: 'venstre', navn_fri: false, titel_fri: false } : { navn: '', titel: '', side: 'venstre' };
  try {
    await Promise.all([
      sbPatch('subs?projekt_id=eq.' + aktivProjektId, subBody),
      isTv ? _tvVmcClearAll() : sbPatch('vmix_calls?projekt_id=eq.' + aktivProjektId, vmcBody),
    ]);
    subs.forEach(s => { s.navn = ''; s.titel = ''; s.side = 'venstre'; s.editMode = false; if (isTv) { s.navn_fri = false; s.titel_fri = false; } });
    if (!isTv) vmixCalls.forEach(c => { c.navn = ''; c.titel = ''; c.side = 'venstre'; c.editMode = false; });
    renderSubs();
    toast('Alle subs og vMix Calls ryddet', 'ok');
  } catch { toast('Fejl ved rydning', 'err'); }
}

function rerenderVmixCall(i) {
  const old = document.getElementById('vcall-' + i);
  if (old) old.replaceWith(buildVmixCallRow(i));
}

// "Som skrevet"-flueben (navn_fri/titel_fri) findes KUN i TV-projekter — Kampdag er uændret.
function _subFriTV() { return typeof projektType !== 'undefined' && projektType === 'tv'; }

// ── Betjening som i afviklingen (alle projekter): klik = markér (orange kant) · dobbeltklik = åbn rettelse ·
//    dobbeltklik igen = luk (gemmer automatisk hvis noget er ændret). GEM gemmer og lader feltet stå åbent.
//    Fælles hjælpere (wireSelectable/wireDblEdit) i app-utils.js; subs + vMix Calls deler én markering.
function _subRowDbl(row, obj, openBuf, isDirty, save, rerender) {
  wireDblEdit(row, {
    isOpen: () => !!obj.editMode,
    open: () => {
      obj.buf = openBuf(); obj.editMode = true; rerender();
      const f = document.querySelector('#' + row.id + ' .navn-input'); if (f) f.focus();
    },
    isDirty,
    save,                                  // gem-funktionen lukker rettelsen
    close: () => { obj.editMode = false; rerender(); }
  });
}

// Rettelse i SUBS ser ud som afviklingens rettefelt: navnelinjen (det gemte) øverst, derunder felterne
// side om side (hvert "som skrevet"-flueben UNDER sit felt, kun TV) og nederst RYD + GEM.
// Navnelinjen (nr · navn/titel · side) — bruges både i visning og øverst i rettelsen.
function _subHeadHTML(num, navn, titel, side) {
  const has = navn || titel;
  return `<span class="sub-num">${num}</span>
      <span class="sub-text ${has ? '' : 'empty'}">${has
        ? `<span class="sub-navn">${esc(navn)}</span><span class="sub-titel">${esc(titel)}</span>` : '—'}</span>
      ${sideTagHTML(side)}`;
}

function buildSubRow(i) {
  const s   = subs[i];
  const row = document.createElement('div');
  row.id        = 'sub-' + i;
  row.className = 'sub-row';

  if (s.editMode) {
    row.classList.add('editing');
    const tv = _subFriTV();
    row.innerHTML = `
      ${_subHeadHTML(i + 1, s.navn, s.titel, s.side)}
      <div class="afv-item-edit sub-edit">
        <div class="afv-edit-row">
          <div class="afv-edit-col">
            <input class="form-input navn-input" id="sn-${i}" value="${esc(s.buf.navn)}" placeholder="Navn">
            ${tv ? friCbHTML(`id="snf-${i}"`, s.buf.navn_fri, 'Som skrevet', 'Vis navnet præcis som skrevet (ellers VERSALER)') : ''}
          </div>
          <div class="afv-edit-col">
            <input class="form-input titel-input" id="st-${i}" value="${esc(s.buf.titel)}" placeholder="Titel">
            ${tv ? friCbHTML(`id="stf-${i}"`, s.buf.titel_fri, 'Som skrevet', 'Vis titlen præcis som skrevet (ellers VERSALER)') : ''}
          </div>
          ${sideSelectHTML(`id="ss-${i}"`, s.buf.side)}
        </div>
        <div class="afv-edit-bar sub-edit-bar">
          <button class="btn-sm reset" id="sr-${i}">RYD</button>
          <button class="btn-sm save"  id="sg-${i}" title="Gem (dobbeltklik på rækken lukker og gemmer også)">GEM</button>
        </div>
      </div>`;
    row.querySelector('#sn-' + i).addEventListener('input',  e => { s.buf.navn  = e.target.value; });
    row.querySelector('#st-' + i).addEventListener('input',  e => { s.buf.titel = e.target.value; });
    row.querySelector('#ss-' + i).addEventListener('change', e => { s.buf.side  = e.target.value; });
    if (_subFriTV()) {
      row.querySelector('#snf-' + i).addEventListener('change', e => { s.buf.navn_fri  = e.target.checked; });
      row.querySelector('#stf-' + i).addEventListener('change', e => { s.buf.titel_fri = e.target.checked; });
    }
    titleCaseInput(row.querySelector('#sn-' + i), s.buf, 'navn');
    // Titlen får IKKE automatisk stort forbogstav i hvert ord (alle projekter) — den gemmes som skrevet.
    row.querySelector('#sg-' + i).addEventListener('click',  () => saveSubRow(i, true));   // GEM: bliv åben
    row.querySelector('#sr-' + i).addEventListener('click',  () => {
      s.buf.navn = ''; s.buf.titel = '';
      row.querySelector('#sn-' + i).value = '';
      row.querySelector('#st-' + i).value = '';
      // TV: RYD nulstiller også "Som skrevet" (tom plads = VERSALER igen).
      if (_subFriTV()) {
        s.buf.navn_fri = false; s.buf.titel_fri = false;
        row.querySelector('#snf-' + i).checked = false;
        row.querySelector('#stf-' + i).checked = false;
      }
    });
  } else {
    if (!(s.navn || s.titel)) row.classList.add('no-data');
    row.innerHTML = _subHeadHTML(i + 1, s.navn, s.titel, s.side);
  }
  wireSelectable(row, 'subs', row.id);
  _subRowDbl(row, s,
    () => ({ navn: s.navn, titel: s.titel, side: s.side || 'venstre', navn_fri: !!s.navn_fri, titel_fri: !!s.titel_fri }),
    () => {
      const b = s.buf || {};
      return (b.navn || '') !== (s.navn || '') || (b.titel || '') !== (s.titel || '')
        || (b.side || 'venstre') !== (s.side || 'venstre')
        || (_subFriTV() && (!!b.navn_fri !== !!s.navn_fri || !!b.titel_fri !== !!s.titel_fri));
    },
    () => saveSubRow(i),
    () => rerenderSub(i));
  return row;
}

function buildVmixCallRow(i) {
  const c    = vmixCalls[i];
  const row  = document.createElement('div');
  row.id     = 'vcall-' + i;

  // Tjek om kamp 1-6 bruger denne slot (kun relevant i kampdag-projekter)
  const kampBruger = projektType === 'kampdag' && i < 6 && kampe[i] && kampe[i].hold1Lang;
  row.className = 'sub-row vmix-call-row'
    + (kampBruger && !c.editMode ? ' grayed' : '')
    + (!kampBruger && !c.editMode && !c.navn && !c.titel ? ' no-data' : '')
    + (c.collapsed && !c.editMode ? ' collapsed' : '');

  // Collapsed: vis kun nummer + navn som én linje
  if (c.collapsed && !c.editMode) {
    const hasData = c.navn || c.titel;
    row.innerHTML = `
      <span class="sub-num">${i + 1}</span>
      <span class="sub-text" style="flex:1">${hasData
        ? `<span class="sub-navn">${esc(c.navn)}</span>`
        : '<span style="color:#333">—</span>'}</span>
      <button class="icon-btn vmix-col-btn" id="vccol-${i}" title="Fold ud"><i class="collapse-arrow" style="transform:rotate(180deg)">▴</i></button>`;
    row.querySelector('#vccol-' + i).addEventListener('click', () => {
      c.collapsed = false; rerenderVmixCall(i);
    });
    wireSelectable(row, 'subs', row.id);
    if (!kampBruger) _vcRowDbl(row, i);
    return row;
  }

  if (c.editMode) {
    row.classList.add('editing');
    row.innerHTML = `
      ${_subHeadHTML(i + 1, c.navn, c.titel, c.side)}
      <div class="afv-item-edit sub-edit">
        <div class="afv-edit-row">
          <div class="afv-edit-col"><input class="form-input navn-input" id="vcn-${i}" value="${esc(c.buf.navn)}" placeholder="Navn"></div>
          <div class="afv-edit-col"><input class="form-input titel-input" id="vct-${i}" value="${esc(c.buf.titel)}" placeholder="Titel"></div>
          ${sideSelectHTML(`id="vcs-${i}"`, c.buf.side)}
        </div>
        <div class="afv-edit-row">
          <input class="form-input" id="vcl-${i}" value="${esc(c.buf.link)}" placeholder="vMix Call Link">
          <button class="copy-btn icon-btn" id="vccp-${i}" title="Kopiér link">⎘</button>
        </div>
        <div class="afv-edit-bar sub-edit-bar">
          <button class="btn-sm reset" id="vcr-${i}">RYD</button>
          <button class="btn-sm save"  id="vcg-${i}" title="Gem (dobbeltklik på rækken lukker og gemmer også)">GEM</button>
        </div>
      </div>`;
    row.querySelector('#vcn-'  + i).addEventListener('input', e => { c.buf.navn  = e.target.value; });
    row.querySelector('#vct-'  + i).addEventListener('input', e => { c.buf.titel = e.target.value; });
    titleCaseInput(row.querySelector('#vcn-' + i), c.buf, 'navn');
    // vMix Call-titel: intet automatisk stort forbogstav (som sub-titler).
    row.querySelector('#vcl-'  + i).addEventListener('input', e => { c.buf.link  = e.target.value; });
    row.querySelector('#vcs-'  + i).addEventListener('change', e => { c.buf.side = e.target.value; });
    row.querySelector('#vccp-' + i).addEventListener('click', () => copyText(row.querySelector('#vcl-' + i).value));
    row.querySelector('#vcg-'  + i).addEventListener('click', () => saveVmixCallRow(i, true));   // GEM: bliv åben
    row.querySelector('#vcr-'  + i).addEventListener('click', () => {
      c.buf.navn = ''; c.buf.titel = ''; c.buf.link = '';
      row.querySelector('#vcn-' + i).value = '';
      row.querySelector('#vct-' + i).value = '';
      row.querySelector('#vcl-' + i).value = '';
    });
  } else {
    const hasData = c.navn || c.titel;
    row.innerHTML = `
      <span class="sub-num">${i + 1}</span>
      ${kampBruger
        ? `<span class="sub-uses-kamp">BRUGES AF KAMP ${i + 1}</span>`
        : `<span class="sub-text ${hasData ? '' : 'empty'}">${hasData
            ? `<span class="sub-navn">${esc(c.navn)}</span><span class="sub-titel">${esc(c.titel)}</span><span class="sub-link-row"><span class="sub-link" title="${esc(c.link)}">${esc(c.link) || ''}</span><button class="copy-btn icon-btn" id="vccp2-${i}" title="Kopiér link">⎘</button></span>`
            : '—'}</span>`}
      ${!kampBruger ? sideTagHTML(c.side) : ''}
      <button class="icon-btn vmix-col-btn" id="vccol-${i}" title="Fold ind"><i class="collapse-arrow">▴</i></button>`;
    const colBtn = row.querySelector('#vccol-' + i);
    if (colBtn) colBtn.addEventListener('click', () => { c.collapsed = true; rerenderVmixCall(i); });

    if (!kampBruger) {
      const cpBtn = row.querySelector('#vccp2-' + i);
      if (cpBtn) cpBtn.addEventListener('click', () => copyText(c.link));
    }
  }
  wireSelectable(row, 'subs', row.id);
  if (!kampBruger || c.editMode) _vcRowDbl(row, i);
  return row;
}
function _vcRowDbl(row, i) {
  const c = vmixCalls[i];
  _subRowDbl(row, c,
    () => ({ navn: c.navn, titel: c.titel, link: c.link, side: c.side || 'venstre' }),
    () => {
      const b = c.buf || {};
      return (b.navn || '') !== (c.navn || '') || (b.titel || '') !== (c.titel || '')
        || (b.link || '') !== (c.link || '') || (b.side || 'venstre') !== (c.side || 'venstre');
    },
    () => saveVmixCallRow(i),
    () => rerenderVmixCall(i));
}

async function saveSubRow(i, keepOpen) {
  const s = subs[i];
  // Det, der står i databasen nu — hukommelsen rulles tilbage hertil, hvis gem fejler.
  const _prev = { navn: s.navn, titel: s.titel, side: s.side, navn_fri: s.navn_fri, titel_fri: s.titel_fri };
  s.navn  = s.buf.navn;
  s.titel = s.buf.titel;
  s.side  = s.buf.side || 'venstre';
  // "Som skrevet" (kun TV): sendes KUN med i TV, så Kampdags gem er uændret.
  const _fri = _subFriTV();
  if (_fri) { s.navn_fri = !!s.buf.navn_fri; s.titel_fri = !!s.buf.titel_fri; }
  const _body = { navn: s.navn, titel: s.titel, side: s.side };
  if (_fri) { _body.navn_fri = s.navn_fri; _body.titel_fri = s.titel_fri; }
  s.editMode = !!keepOpen;   // GEM-knappen: feltet bliver stående åbent; dobbeltklik/afvikling: luk
  s.savePending = true;
  rerenderSub(i);
  try {
    // PATCH (kampdag-identisk) med INSERT-fallback: pladser 1-15 er seedet og nye TV-pladser oprettes som tom
    // række i _tvAddSub, så PATCH rammer normalt en eksisterende række. MEN en TV-plads tilføjet FØR INSERT-
    // fixen har ingen række → PATCH rammer 0 rækker og gemmer intet. Derfor: ser vi 0 opdaterede rækker,
    // INSERT'er vi pladsen (self-healing). Kampdag (1-15 findes altid) rammer altid >0 → aldrig INSERT.
    // (sbUpsert kan IKKE bruges: den stripper slot fra body — lavet til settings — så subs ville gemmes uden plads.)
    const _patched = await sbPatch('subs?projekt_id=eq.' + aktivProjektId + '&slot=eq.' + (i + 1), _body, true);
    if (Array.isArray(_patched) && _patched.length === 0) {
      await sbPost('subs', { projekt_id: aktivProjektId, slot: i + 1, ..._body });
    }
    toast('Gemt ✓', 'ok');
    flashSaved(document.getElementById('sub-' + i), 'blue');
    return true;   // afviklingens rettefelt lukker kun ved true (ellers bevares rettelsen)
  } catch (e) {
    console.error('[saveSubRow] fejl ved gem af sub plads ' + (i + 1) + ':', e); toast('Fejl ved gem', 'err');
    // Gem fejlede: hukommelsen rulles tilbage til databasen, og rettelsen står åben (bufferen beholder det
    // skrevne) — så GEM/dobbeltklik prøver igen, og intet går tabt. (Før så feltet "gemt" ud.)
    Object.assign(s, _prev); s.editMode = true; s.savePending = false; rerenderSub(i);
    return false;
  }
  finally { s.savePending = false; }
}

async function saveVmixCallRow(i, keepOpen) {
  const c = vmixCalls[i];
  const _prev = { navn: c.navn, titel: c.titel, link: c.link, side: c.side };   // rulles tilbage hertil ved gem-fejl
  let _gemt = false;
  c.navn  = c.buf.navn;
  c.titel = c.buf.titel;
  c.link  = c.buf.link;
  c.side  = c.buf.side || 'venstre';
  c.editMode = !!keepOpen;   // GEM-knappen: feltet bliver stående åbent; dobbeltklik: luk
  c.savePending = true;
  rerenderVmixCall(i);
  try {
    await sbPatch('vmix_calls?projekt_id=eq.' + aktivProjektId + '&slot=eq.' + (i + 1), { navn: c.navn, titel: c.titel, link: c.link, side: c.side });
    _gemt = true;
    toast('Gemt ✓', 'ok');
    flashSaved(document.getElementById('vcall-' + i), 'purple');
    // Synk link til kamp slot
    // KUN kampdag synker vMix Call-link til kampen. TV-projekter må aldrig røre kampe-tabellen → TV og
    // kampdag virker uafhængigt af hinanden.
    if (projektType === 'kampdag' && i < 6 && kampe[i]) {
      kampe[i].vmixcall     = c.link;
      kampe[i].buf.vmixcall = c.link;
      await sbPatch('kampe?projekt_id=eq.' + aktivProjektId + '&slot=eq.' + (i + 1), { vmixcall: c.link });
      rerender(i);
    }
  } catch {
    toast('Fejl ved gem', 'err');
    // Selve vMix Call-gemmet fejlede (ikke kun kamp-synken bagefter): rul tilbage og lad rettelsen stå åben.
    if (!_gemt) { Object.assign(c, _prev); c.editMode = true; c.savePending = false; rerenderVmixCall(i); }
  }
  finally { c.savePending = false; }
}

// ───────────────────────────────────────────────────────────────────────────
// TV-LAYOUT (KUN projektType==='tv'). Kampdag bruger renderSubs ovenfor uændret.
// Kun subs (ingen vMix-Calls-som-subs) + live preview-vindue + 8 rå vMix Call-link-felter.
// Alt herunder er additivt og kaldes ALDRIG i kampdag.
// ───────────────────────────────────────────────────────────────────────────

// Dynamiske subs (TV): tvSubs = liste af AKTIVE plads-numre (ubegrænset). Gemt i settings.tv_subs.
// Pladserne er slot-STABILE: slet = hul, tilføj = laveste frie nummer (genbrug). Kampdag rører den ALDRIG.
// Default [1..15] så SUBS-fanen ikke flasher tom før loadTvSubs henter den rigtige liste.
let tvSubs = Array.from({ length: 15 }, (_, i) => i + 1);
// TV's 8 vMix Call-links ligger i EGNE nøgler (settings.tv_vmc_1 … tv_vmc_8) — ikke i vmix_calls-tabellen. Master sender
// alle vmix_calls-ændringer videre til sub-grafikken som plads 16–23 (Kampdags regel: vMix Call k = sub 15+k), så et
// TV-link i tabellen kunne tømme TV's egen sub 16–23, også on air. Kampdag bruger stadig vmix_calls uændret.
// null = nøglen findes ikke endnu (SQL'en ikke kørt) → feltet viser tabellens link, så intet står tomt.
let tvVmcLinks = Array(8).fill(null);
// true, når tv_subs er hentet (også "ingen række" = standard 1–15). Afviklingen synker først da (_afvSourcesReady).
let _tvSubsOk = false;
const _TV_VMC_KEYS = Array.from({ length: 8 }, (_, i) => 'tv_vmc_' + (i + 1));
function _tvVmcLink(i) {
  const v = tvVmcLinks[i];
  return v != null ? v : ((vmixCalls[i] && vmixCalls[i].link) || '');
}
function _ensureSubsPadded() {
  const maxSlot = Math.max(15, ...(tvSubs.length ? tvSubs : [15]));
  while (subs.length < maxSlot) subs.push(makeSub());
}
async function loadTvSubs() {
  if (typeof projektType === 'undefined' || projektType !== 'tv') return;   // KUN TV
  try {
    // tv_subs + TV's vMix Call-links (tv_vmc_1…8) i ÉN forespørgsel (lige så mange som før).
    const rows = (await sbGet('settings?select=key,value&key=in.(tv_subs,' + _TV_VMC_KEYS.join(',') + ')&projekt_id=eq.' + aktivProjektId)) || [];
    tvVmcLinks = _TV_VMC_KEYS.map(k => { const r = rows.find(x => x.key === k); return r ? (r.value || '') : null; });
    const r = rows.find(x => x.key === 'tv_subs');
    const v = r && r.value ? JSON.parse(r.value) : null;
    tvSubs = (Array.isArray(v) && v.length) ? v.filter(n => Number.isInteger(n) && n >= 1) : Array.from({ length: 15 }, (_, i) => i + 1);
    _tvSubsOk = true;
  } catch {
    // Hentningen fejlede: behold den sidst kendte liste (realtime holder den frisk). Kun hvis den aldrig er hentet,
    // bruges standarden 1–15 — og så synker afviklingen ikke (_tvSubsOk false), så intet slettes fra den.
    if (!_tvSubsOk) tvSubs = Array.from({ length: 15 }, (_, i) => i + 1);
  }
  _ensureSubsPadded();
}
async function saveTvSubs(okMsg) {
  try {
    await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'tv_subs', value: JSON.stringify(tvSubs) });
    if (okMsg) toast(okMsg, 'ok');
  } catch { toast('Fejl ved gem', 'err'); }
}
async function _tvAddSub() {
  // Laveste frie nummer (genbrug huller), intet loft — men aldrig nummeret på skærmen.
  const paa = typeof _paaSkaermenNr === 'function' ? await _paaSkaermenNr('sub') : null;
  let slot = 1; const used = new Set(tvSubs);
  while (used.has(slot) || slot === paa) slot++;
  tvSubs.push(slot);
  _ensureSubsPadded();
  // Opret en tom række for den nye plads, så saveSubRow's PATCH rammer en eksisterende række ved første gem.
  // Add rammer altid en FRI plads (ikke i tvSubs) → den har ingen række → ingen dublet.
  try { await sbPost('subs', { projekt_id: aktivProjektId, slot: slot, navn: '', titel: '', side: 'venstre' }); }
  catch (e) { console.error('[_tvAddSub] INSERT fejl for plads ' + slot + ':', e); toast('Kunne ikke oprette sub ' + slot + ' i databasen', 'err'); }
  await saveTvSubs();
  // Åbn den nye sub direkte i edit-mode (frisk buffer) + fokus i navnefeltet, så man kan skrive med det samme.
  const _ns = subs[slot - 1];
  if (_ns) {
    _ns.navn_fri = false; _ns.titel_fri = false;   // ny række i DB har false → hukommelsen matcher
    _ns.buf = { navn: _ns.navn || '', titel: _ns.titel || '', side: _ns.side || 'venstre', navn_fri: false, titel_fri: false };
    _ns.editMode = true;
  }
  renderSubsTV();
  const _inp = document.getElementById('sn-' + (slot - 1));
  if (_inp) _inp.focus();
}
async function _tvDeleteSub(slot) {
  const s = subs[slot - 1];
  const hasData = s && ((s.navn || '').trim() || (s.titel || '').trim());
  if (hasData && !confirm('Slet sub ' + slot + '?')) return;
  // Det, der er på skærmen, kan ikke slettes (ellers kunne nummeret gå videre til en anden sub on air). Tjekkes efter
  // bekræftelsen, lige før sletningen (en anden kan sætte den på, mens spørgsmålet står åbent).
  if (typeof _vaernSlet === 'function' && !(await _vaernSlet('sub', slot))) return;
  // Papirkurven får en udfyldt sub FØR den slettes (tom sub: intet at gendanne). Kan den ikke nås, og brugeren
  // fortryder, sker intet.
  // Den AKTUELLE version af subben (realtime kan have erstattet objektet med en andens rettelse, mens spørgsmålet stod åbent).
  if (hasData && typeof _pkLaegSub === 'function' && !(await _pkLaegSub(slot, subs[slot - 1] || s))) return;
  tvSubs = tvSubs.filter(n => n !== slot);
  // Det AKTUELLE objekt ryddes (realtime kan have erstattet det, mens papirkurven blev skrevet) — ellers kunne en ny
  // sub på samme plads åbne med den gamle tekst.
  const sNu = subs[slot - 1];
  if (sNu) { sNu.navn = ''; sNu.titel = ''; sNu.side = 'venstre'; sNu.navn_fri = false; sNu.titel_fri = false; sNu.editMode = false; if (sNu.buf) { sNu.buf.navn = ''; sNu.buf.titel = ''; } }
  await saveTvSubs();
  try { await sbDelete('subs?projekt_id=eq.' + aktivProjektId + '&slot=eq.' + slot); } catch {}
  renderSubsTV();
}

function renderSubsTV() {
  const container = document.getElementById('subsList');
  if (!container) return;
  container.innerHTML = '';

  // Top-bar: Papirkurv + Ryd alt (genbruger clearAllSubs — den håndterer allerede TV korrekt)
  const _pkOk = typeof _pkKnapHTML === 'function';
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-bottom:14px;';
  bar.innerHTML = (_pkOk ? _pkKnapHTML('subs') : '')
    + '<button class="btn" id="subsClearAll" style="background:#2a1010;border:1px solid #4a2020;color:#ef4444;">✕ Ryd alt</button>';
  bar.querySelector('#subsClearAll').addEventListener('click', clearAllSubs);
  container.appendChild(bar);
  if (_pkOk) { container.insertAdjacentHTML('beforeend', _pkListeHTML('subs')); _pkBind(container, 'subs'); }

  const grid = document.createElement('div');
  grid.className = 'subs-tv';

  // Venstre kolonne: KUN subs
  const main = document.createElement('div');
  main.className = 'subs-tv-main';

  // Subs-sektion — GENBRUGER buildSubRow (navn/titel/side + "som skrevet"; dobbeltklik åbner/lukker, RYD + GEM)
  const secSubs = document.createElement('div');
  secSubs.className = 'subs-section';
  secSubs.innerHTML = '<div class="subs-section-title" style="color:var(--blue)">Subs</div>';
  const subsList = document.createElement('div');
  subsList.id = 'subsTvList';
  // Vis KUN de aktive pladser (tvSubs), sorteret. Hver buildSubRow(slot-1) pakkes i en wrap med en ✕ slet,
  // så rerenderSub (ved edit) kun udskifter selve rækken — slet-knappen bliver stående. buildSubRow er URØRT.
  _ensureSubsPadded();
  (tvSubs || []).slice().sort((a, b) => a - b).forEach(slot => {
    const wrap = document.createElement('div');
    wrap.className = 'sub-tv-wrap';
    wrap.appendChild(buildSubRow(slot - 1));
    const del = document.createElement('button');
    del.className = 'icon-btn sub-tv-del';
    del.title = 'Slet sub ' + slot;
    del.textContent = '🗑';
    del.addEventListener('click', () => _tvDeleteSub(slot));
    wrap.appendChild(del);
    subsList.appendChild(wrap);
  });
  secSubs.appendChild(subsList);
  const addBtn = document.createElement('button');
  addBtn.className = 'btn sub-tv-add';
  addBtn.textContent = '＋ Tilføj sub';
  addBtn.addEventListener('click', _tvAddSub);
  secSubs.appendChild(addBtn);
  main.appendChild(secSubs);

  grid.appendChild(main);

  // Højre kolonne: preview-vindue + vMix Call-links UNDER preview
  const prev = document.createElement('div');
  prev.className = 'subs-tv-preview';
  prev.innerHTML =
    '<div class="subs-section-title" style="color:#9aa5b5">Preview</div>'
    + '<div class="subs-tv-preview-box"><iframe id="subPreviewFrame" class="subs-tv-preview-iframe"></iframe></div>'
    + '<div class="subs-tv-preview-hint">Klik en sub for at se den — dobbeltklik for at rette (preview opdateres mens du skriver).</div>';

  // vMix Call-links-sektion — 8 faste felter (kun link + kopiér), under preview
  const secLinks = document.createElement('div');
  secLinks.className = 'subs-section';
  secLinks.style.marginTop = '24px';
  secLinks.innerHTML = '<div class="subs-section-title" style="color:#a855f7">vMix Call-links</div>';
  const linksWrap = document.createElement('div');
  linksWrap.id = 'vlinksList';
  vmixCalls.forEach((_, i) => linksWrap.appendChild(buildVmixLinkRow(i)));
  secLinks.appendChild(linksWrap);
  prev.appendChild(secLinks);

  grid.appendChild(prev);

  container.appendChild(grid);

  // Live preview via container-delegation (rører IKKE buildSubRow):
  //  • klik på en sub-række → vis den (gemt data, eller buffer hvis i edit-mode)
  //  • skriv i edit-felterne → opdater preview (debounced) — kun postMessage, ingen gen-animation
  const _idxFromEvent = e => {
    const r = e.target.closest('.sub-row'); if (!r) return null;
    const n = parseInt(String(r.id).replace('sub-', ''), 10);
    return isNaN(n) ? null : n;
  };
  subsList.addEventListener('click', e => {
    const i = _idxFromEvent(e); if (i == null) return;
    const s = subs[i]; const d = (s.editMode && s.buf) ? s.buf : s;
    _subPreviewShow(i + 1, { navn: d.navn, titel: d.titel, side: d.side || 'venstre', navn_fri: d.navn_fri, titel_fri: d.titel_fri });
  });
  let _prvDebT = null;
  subsList.addEventListener('input', e => {
    const i = _idxFromEvent(e); if (i == null) return;
    clearTimeout(_prvDebT);
    _prvDebT = setTimeout(() => {
      const s = subs[i]; const d = s.buf || s;
      _subPreviewShow(i + 1, { navn: d.navn, titel: d.titel, side: d.side || 'venstre', navn_fri: d.navn_fri, titel_fri: d.titel_fri });
    }, 150);
  });
  // Flueben "som skrevet" ændrer også preview med det samme.
  subsList.addEventListener('change', e => {
    if (!e.target.matches('input[type=checkbox]')) return;
    const i = _idxFromEvent(e); if (i == null) return;
    const s = subs[i]; const d = s.buf || s;
    _subPreviewShow(i + 1, { navn: d.navn, titel: d.titel, side: d.side || 'venstre', navn_fri: d.navn_fri, titel_fri: d.titel_fri });
  });
}

function buildVmixLinkRow(i) {
  const row = document.createElement('div');
  row.className = 'subs-tv-link-row';
  row.innerHTML = `
    <span class="subs-tv-link-num">vMix Call ${i + 1}</span>
    <input class="form-input subs-tv-link-input" id="vlink-${i}" value="${esc(_tvVmcLink(i))}" placeholder="Indsæt vMix Call-link">
    <button class="copy-btn icon-btn" id="vlinkcp-${i}" title="Kopiér link">⎘</button>`;
  const inp = row.querySelector('#vlink-' + i);
  inp.addEventListener('change', () => saveVmixLinkTV(i, inp.value));
  inp.addEventListener('blur',   () => saveVmixLinkTV(i, inp.value));
  row.querySelector('#vlinkcp-' + i).addEventListener('click', () => copyText(inp.value));
  return row;
}

// Realtime: opdater ét link-felt (uden at afbryde aktiv indtastning). Kaldes KUN i TV fra app-realtime.
function rerenderVmixLinkTV(i) {
  const inp = document.getElementById('vlink-' + i);
  if (!inp || inp === document.activeElement) return;
  inp.value = _tvVmcLink(i);
}

// Gem KUN link-feltet — i TV's egen nøgle (tv_vmc_N), én nøgle pr. link, så to operatører ikke overskriver hinandens
// links. Rører ALDRIG vmix_calls eller kampe-tabellen → fuldt kampdag-isoleret, og Master får intet "sub 16–23".
async function saveVmixLinkTV(i, url) {
  url = (url || '').trim();
  if (_tvVmcLink(i) === url) return;
  const prev = tvVmcLinks[i];
  tvVmcLinks[i] = url;
  try {
    await sbUpsert('settings', { projekt_id: aktivProjektId, key: _TV_VMC_KEYS[i], value: url });
    toast('Link gemt ✓', 'ok');
  } catch { tvVmcLinks[i] = prev; toast('Fejl ved gem', 'err'); }   // feltet beholder det skrevne → prøver igen
}

// "Ryd alt" (TV): de udfyldte links sættes til '' i egne nøgler (vmix_calls røres ikke).
async function _tvVmcClearAll() {
  const idx = _TV_VMC_KEYS.map((_, i) => i).filter(i => _tvVmcLink(i));
  await Promise.all(idx.map(i => sbUpsert('settings', { projekt_id: aktivProjektId, key: _TV_VMC_KEYS[i], value: '' })));
  idx.forEach(i => { tvVmcLinks[i] = ''; });
}

// Projektets sub-grafik (kategori 'sub') → file_url til preview. SUBS er default-fane i TV (før grafik-
// fanen er åbnet, så customGrafik kan være tom) → fald tilbage til en direkte sbGet.
async function _subGrafikUrl() {
  const g = (typeof customGrafik !== 'undefined' ? customGrafik : []).find(x => x.kategori === 'sub');
  if (g) return g.file_url;
  try {
    const rows = await sbGet('projekt_grafik?projekt_id=eq.' + aktivProjektId + '&kategori=eq.sub&limit=1&select=file_url');
    return (rows && rows[0]) ? rows[0].file_url : '';
  } catch { return ''; }
}

// Preview-state (lokal til SUBS-fanen).
let _subPrvUrl = '';
let _subPrvLoaded = false;
let _subPrvActiveSlot = null;
let _subPrvPending = null;

// Vis en sub i preview-iframen. Skift til en anden sub → runAnimationIN; samme sub (skriv) → kun
// postMessage (live tekst-skift). 100% LOKAL (postMessage til egen iframe) — rører ALDRIG active_sub
// eller den live sub-grafik på air. __IS_PREVIEW=true → grafikken henter IKKE /api/vmix (ingen race
// med min buffer); cachen fyldes udelukkende af det jeg pusher.
async function _subPreviewShow(slot, data) {
  const f = document.getElementById('subPreviewFrame');
  if (!f) return;
  const url = await _subGrafikUrl();
  if (!url) return;
  data = data || {};
  const msg = { type: 'vmixData', kind: 'sub', slot: String(slot),
    navn: data.navn || '', titel: data.titel || '', side: data.side || 'venstre',
    navn_fri: !!data.navn_fri, titel_fri: !!data.titel_fri };

  // "Indlæst" hører til SELVE iframen: SUBS-fanen tegnes forfra ved faneskift (ny, tom iframe), og så skal
  // grafikken indlæses igen — ellers sendes der kun beskeder til en tom ramme, og preview viser intet.
  if (_subPrvLoaded && _subPrvUrl === url && f.dataset.prvUrl === url && f.contentWindow) {
    try { f.contentWindow.postMessage(msg, '*'); } catch {}
    if (_subPrvActiveSlot !== String(slot)) {
      _subPrvActiveSlot = String(slot);
      try { f.contentWindow.runAnimationIN && f.contentWindow.runAnimationIN(String(slot)); } catch {}
    }
    return;
  }

  // Indlæs grafikken ÉN gang; postMessage + IN sker i onload.
  _subPrvPending = { slot: String(slot), msg };
  const origin = window.location.origin, pid = aktivProjektId;
  let html = '';
  try { html = await fetch(url, { cache: 'no-store' }).then(r => r.text()); } catch { return; }
  const _ffCss = (typeof fontLib !== 'undefined' ? (fontLib || []) : [])
    .map(x => (typeof _fontFaceCss === 'function') ? _fontFaceCss(x) : '').filter(Boolean).join('');
  const boot = `window.__PROJEKT_ID=${JSON.stringify(pid || '')};window.__API_ORIGIN=${JSON.stringify(origin)};window.__IS_PREVIEW=true;`;
  const inject = `<link rel="stylesheet" href="${origin}/fonts.css"><style>${_ffCss}</style><script>${boot}<\/script>`;
  const doc = html.replace(/(<html[^>]*>)/i, '$1' + inject);
  f.onload = function () {
    _subPrvLoaded = true; _subPrvUrl = url; _subPrvActiveSlot = null;
    f.dataset.prvUrl = url;
    const p = _subPrvPending; _subPrvPending = null;
    if (!p || !f.contentWindow) return;
    try { f.contentWindow.postMessage(p.msg, '*'); } catch {}
    _subPrvActiveSlot = p.slot;
    setTimeout(() => { try { f.contentWindow && f.contentWindow.runAnimationIN && f.contentWindow.runAnimationIN(p.slot); } catch {} }, 250);
  };
  f.removeAttribute('src');
  f.srcdoc = doc.includes('__PROJEKT_ID') ? doc : inject + html;
}

