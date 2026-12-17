// ── INFO (flere info-bokse) ───────────────────────────────────
// En liste af info-bokse, hver med overskrift + indhold + output (Ingen/Master/Secondary/
// Fullscreen). Gemmes som JSON i settings.info_bokse (pr. projekt) — ingen ny tabel.
// Tekst redigeres i INFO-fanen; OUTPUT vælges UDELUKKENDE under GRAFIK SETUP (INFO-BOKSE).
// Hver boks rider med i sit valgte overlay-vindue; flere på samme overlay stables.
// Vis/skjul styres i vMix. Fanen er kun synlig i Projekt 2 (gating i app-init.js).

// output-mål (overlay-vindue): hoved=Master, komm=Secondary, overlay-3=Fullscreen.
// Ingen på/af i panelet — boksen ligger altid på et overlay, og vMix styrer vis/skjul.
const INFO_OUTPUTS = [['hoved', 'Master'], ['komm', 'Secondary'], ['overlay-3', 'Fullscreen']];
const INFO_OUTPUT_IDS = INFO_OUTPUTS.map(o => o[0]);
// Maks tegn i info-indhold ≈ 3 linjer i grafikken (boksen er ~1100px bred ved 26px versaler).
const INFO_INDHOLD_MAX = 195;

// ── Faste info-numre (feltet nr) ──
// Hver boks har et fast nummer (som subs): STEP, Companion "Info N", makroer og info-grafikken slår boksen op på nr.
// En sletning efterlader et hul (ingen andre skifter nummer); en ny boks tager laveste ledige nummer.
// Overgang: bokse uden nr får deres plads (i+1), så intet ændrer sig den første dag. Listen holdes sorteret efter nr.
const _infoNrGyldig = n => Number.isInteger(n) && n >= 1;
function _infoNrOk(list) {
  const set = new Set();
  return (list || []).every(b => b && _infoNrGyldig(b.nr) && !set.has(b.nr) && set.add(b.nr));
}
// Laveste ledige nummer, der ikke er brugt (og ikke står i `undtag`, fx nummeret på skærmen).
function _infoLavesteNr(brugt, undtag) {
  let n = 1; while (brugt.has(n) || (undtag != null && n === undtag)) n++;
  return n;
}
// Giv bokse uden (eller med dublet-) nummer et nummer og sortér efter nr. Returnerer true, hvis noget blev ændret.
function _infoNr(list) {
  if (!Array.isArray(list)) return false;
  let aendret = false;
  const brugt = new Set(), mangler = [];
  list.forEach((b, i) => {
    if (!b) return;
    if (_infoNrGyldig(b.nr) && !brugt.has(b.nr)) brugt.add(b.nr); else mangler.push([b, i]);
  });
  mangler.forEach(([b, i]) => {
    b.nr = !brugt.has(i + 1) ? i + 1 : _infoLavesteNr(brugt);
    brugt.add(b.nr); aendret = true;
  });
  const foer = list.map(b => b && b.id).join('|');
  list.sort((a, b) => ((a && a.nr) || 0) - ((b && b.nr) || 0));
  if (list.map(b => b && b.id).join('|') !== foer) aendret = true;
  return aendret;
}

async function loadInfoBokse() {
  try {
    const rows = await sbGet('settings?select=value&key=eq.info_bokse&projekt_id=eq.' + aktivProjektId);
    const v = rows[0] && rows[0].value ? JSON.parse(rows[0].value) : [];
    // Normalisér DATABASENS egen liste (gyldigt overlay — default Master — og faste numre; gamle data uden nr får deres
    // plads) og gem den én gang, hvis noget manglede. Ikke panelets liste: den kan indeholde en åben boks med ugemt
    // tekst, som ikke må udgives her.
    if (Array.isArray(v) && v.length) {
      let aendret = !_infoNrOk(v);
      v.forEach(b => { if (b && !INFO_OUTPUT_IDS.includes(b.output)) { b.output = 'hoved'; aendret = true; } });
      if (aendret) {
        _infoNr(v);
        try { await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'info_bokse', value: JSON.stringify(v.filter(Boolean).map(_infoClean)) }); } catch {}
      }
    }
    // Bokse, der står åbne for rettelse lokalt, beholdes med det skrevne. Ellers lukkede hvert faneskift
    // (INFO, AFVIKLING og GRAFIK SETUP genindlæser) dem og kasserede ugemte rettelser. Samme regel som realtime.
    infoBokse = _infoFletAabne(Array.isArray(v) ? v : []);
    if (typeof _afvSrcOk !== 'undefined') _afvSrcOk.info = true;   // afviklingen må synke (app-grafik.js)
    // Migrér gamle bokse (kun indhold) → sider-array (side 1 = indhold) — kun i hukommelsen.
    infoBokse.forEach(b => { if (b && (!Array.isArray(b.sider) || !b.sider.length)) b.sider = [b.indhold || '']; });
  } catch (e) {
    // Behold listen i hukommelsen (som grafikkerne og afviklingen): en netfejl ved faneskift må ikke tømme INFO og
    // smide åbne bokse med ugemt tekst væk. Afviklingen synker ikke info-refs, før en indlæsning er lykkedes.
    if (typeof _afvSrcOk !== 'undefined') _afvSrcOk.info = false;   // afviklingen rører ikke info-refs
    console.error('[loadInfoBokse] kunne ikke hente info-bokse:', e);
  }
}

async function refreshInfo() { await loadInfoBokse(); renderInfo(); }

// Flet en frisk liste (DB/realtime) med de lokale bokse: en boks, der står åben for rettelse, beholdes lokalt
// (med det skrevne). Mangler den i den friske liste (fx et nyt kort, hvis første gem fejlede, eller slettet af en
// anden), beholdes den KUN, hvis den har ugemte ændringer — ugemt arbejde smides aldrig væk.
function _infoFletAabne(remote) {
  const lokale = new Map((Array.isArray(infoBokse) ? infoBokse : []).filter(b => b && b.editMode).map(b => [b.id, b]));
  const ud = remote.map(rb => (rb && lokale.get(rb.id)) || rb);
  lokale.forEach((lb, id) => { if (_infoDirty.has(id) && !ud.some(b => b && b.id === id)) ud.push(lb); });
  _infoNr(ud);   // faste numre + sorteret efter nr (også for lister fra realtime og papirkurven)
  return ud;
}

async function saveInfoBokse(okMsg) {
  // Side 1 spejles altid til box.indhold, så afviklings-preview og /api/vmix (som læser indhold) matcher.
  infoBokse.forEach(b => { if (Array.isArray(b.sider) && b.sider.length) b.indhold = b.sider[0] || ''; });
  // Fler-bruger-flet (kun hvis JEG har ændret noget): byg ud fra den NYESTE DB-tilstand, læg mine
  // ændrede/tilføjede bokse ovenpå og fjern mine slettede — så en anden operatørs samtidige ændring
  // på ANDRE bokse (fx en overskrift) ikke overskrives af mit gem.
  if (_infoDirty.size || _infoDeleted.size) {
    try {
      const rows = await sbGet('settings?select=value&key=eq.info_bokse&projekt_id=eq.' + aktivProjektId);
      const remote = rows[0] && rows[0].value ? JSON.parse(rows[0].value) : [];
      if (Array.isArray(remote)) {
        const mine = new Map(infoBokse.map(b => [b.id, b]));
        const out = [];
        const seen = new Set();
        remote.forEach(rb => {
          if (!rb || !rb.id || seen.has(rb.id)) return;
          seen.add(rb.id);
          if (_infoDeleted.has(rb.id)) return;                                 // jeg har slettet den
          if (_infoDirty.has(rb.id) && mine.has(rb.id)) { out.push(mine.get(rb.id)); return; } // min version vinder
          out.push(rb);                                                        // andres/urørt → behold remote
        });
        infoBokse.forEach(b => { if (!seen.has(b.id) && !_infoDeleted.has(b.id)) out.push(b); }); // mine nye bokse (sidst)
        infoBokse = out;
      }
    } catch {}
  }
  // Faste numre + sorteret efter nr. Har en anden tilføjet en boks med samme nummer imens (to "＋ Tilføj" samtidig),
  // beholder den andens boks nummeret (den står først), og min nye får det næste ledige — aldrig to med samme nummer.
  _infoNr(infoBokse);
  await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'info_bokse', value: JSON.stringify(infoBokse.map(_infoClean)) });
  _infoDirty.clear(); _infoDeleted.clear();
  if (okMsg) toast(okMsg, 'ok');
}

// Serialisér KUN de persistente felter — editMode (og øvrige transiente) må IKKE gemmes i DB.
// (Bruges også af papirkurven, så en gendannet boks har præcis samme felter.)
function _infoClean(b) {
  return {
    id: b.id, nr: b.nr, overskrift: b.overskrift || '', indhold: b.indhold || '',
    overskrift_fri: !!b.overskrift_fri, indhold_fri: !!b.indhold_fri,   // "Som skrevet" (ellers VERSALER)
    sider: (Array.isArray(b.sider) && b.sider.length) ? b.sider : [b.indhold || ''], output: b.output || 'hoved'
  };
}

// ── INFO-fanen (kun tekst — INGEN output her) ──
// Maks antal sider pr. info-boks (side 1 + ekstra "side 2/3…" til overløbs-tekst).
const INFO_MAX_SIDER = 5;

// Fler-bruger: spor hvilke bokse DENNE bruger har ændret/tilføjet (_infoDirty) eller slettet
// (_infoDeleted) siden sidste gem. Ved GEM flettes KUN disse oven på den nyeste DB-tilstand, så vi
// publicerer egne ændringer uden at overskrive en anden operatørs samtidige ændringer på andre bokse.
const _infoDirty = new Set();
const _infoDeleted = new Set();

// Opdaterer backdrop (overløb rødt) + auto-højde + tegntæller for ét side-felt.
// INFO_INDHOLD_MAX er en BLØD grænse: alt kan skrives, men det der er over farves rødt.
function _infoRenderOverlay(ta) {
  const wrap = ta.parentElement;
  const bd = wrap && wrap.querySelector('.info-ta-backdrop');
  const val = ta.value;
  const max = INFO_INDHOLD_MAX;
  if (bd) {
    const normal = val.slice(0, max), ovf = val.slice(max);
    bd.innerHTML = esc(normal) + (ovf ? '<span class="ovf">' + esc(ovf) + '</span>' : '') + '​';
  }
  // Auto-højde så al tekst (også den røde) er synlig uden intern scroll.
  ta.style.height = 'auto';
  const h = Math.max(54, ta.scrollHeight);
  ta.style.height = h + 'px';
  if (bd) bd.style.height = h + 'px';
  const countEl = wrap && wrap.nextElementSibling && wrap.nextElementSibling.classList.contains('info-char-count')
    ? wrap.nextElementSibling : null;
  if (countEl) {
    const rest = max - val.length;
    if (rest >= 0) { countEl.textContent = rest + ' tegn tilbage'; countEl.style.color = rest <= 15 ? '#ef4444' : '#888'; }
    else { countEl.textContent = (-rest) + ' tegn for meget'; countEl.style.color = '#ef4444'; }
  }
}

// Blok vises i DISPLAY-mode som standard; dobbeltklik → edit-mode (som subs). editMode er transient (gemmes ikke).
function _infoBoxCard(b, idx) {
  return b.editMode ? _infoBoxEdit(b, idx) : _infoBoxDisplay(b, idx);
}

// DISPLAY-mode: overskrift + FULDT indhold for ALLE sider (ikke afkortet) + skraldespand (slet blok).
// Rettelse åbnes med dobbeltklik.
function _infoBoxDisplay(b, idx) {
  const sider = (Array.isArray(b.sider) && b.sider.length) ? b.sider : [b.indhold || ''];
  const vis = sider.map((s, i) => ({ n: i + 1, text: s || '' })).filter(p => p.n === 1 || p.text.trim());
  const fler = vis.length > 1;
  // Hver side som sin egen under-blok inde i hoved-blokken.
  const indholdHTML = vis.map(p => `
    <div style="background:#191919;border:1px solid #343434;border-radius:8px;padding:10px 14px;margin-top:8px;">
      ${fler ? `<div style="font-size:12px;font-weight:700;color:#a0a0a0;letter-spacing:.5px;margin-bottom:4px;">SIDE ${p.n}</div>` : ''}
      <div style="font-size:16px;line-height:1.55;color:#e4e4e4;white-space:pre-wrap;word-break:break-word;">${p.text.trim() ? esc(p.text) : '<span style="color:#666;">(tom)</span>'}</div>
    </div>`).join('');
  return `
    <div class="ticker-block" style="margin-bottom:14px;" data-box="${b.id}">
      <div class="ticker-body" style="display:block;">
        <div style="position:relative;text-align:center;padding:0 56px;margin-bottom:6px;">
          <span class="ticker-num" style="vertical-align:middle;">INFO ${b.nr || idx + 1}</span>
          <span style="font-size:19px;font-weight:700;color:${b.overskrift ? '#f3f3f3' : '#777'};margin-left:10px;vertical-align:middle;">${esc(b.overskrift || '(uden overskrift)')}</span>
          <div style="position:absolute;top:-2px;right:0;display:flex;gap:2px;">
            <button class="icon-btn" data-act="del" title="Slet">🗑</button>
          </div>
        </div>
        ${indholdHTML}
      </div>
    </div>`;
}

// EDIT-mode: overskrift + side-felter + tilføj side + RYD / GEM (dobbeltklik lukker og gemmer).
function _infoBoxEdit(b, idx) {
  const sider = (Array.isArray(b.sider) && b.sider.length) ? b.sider : [b.indhold || ''];
  const flerSider = sider.length > 1;
  const siderHTML = sider.map((s, i) => `
    <div class="info-side" data-side="${i}" style="margin-top:${i ? 8 : 0}px;">
      ${flerSider ? `<div style="display:flex;align-items:center;gap:8px;margin-bottom:3px;">
        <span style="font-size:11px;font-weight:600;color:#9a9a9a;letter-spacing:.5px;">SIDE ${i + 1}</span>
        ${i > 0 ? `<button class="btn info-side-del" data-side-del="${i}" title="Fjern side">✕</button>` : ''}
      </div>` : ''}
      <div class="info-ta-wrap">
        <div class="info-ta-backdrop" aria-hidden="true"></div>
        <textarea class="form-input info-ta" data-side-ta="${i}" rows="3" placeholder="${i ? 'Side ' + (i + 1) + ' (overløbs-tekst)' : 'Indhold'}">${esc(s)}</textarea>
      </div>
      <div class="info-char-count" data-side-count="${i}" style="font-size:11px;color:#a5a5a5;text-align:right;margin-top:3px;letter-spacing:.5px;">${INFO_INDHOLD_MAX - (s || '').length} tegn tilbage</div>
    </div>`).join('');
  const addSideBtn = sider.length < INFO_MAX_SIDER
    ? `<button class="btn info-side-add" data-side-add>＋ Tilføj side</button>` : '';
  return `
    <div class="ticker-block" style="margin-bottom:14px;" data-box="${b.id}">
      <div class="ticker-body" style="display:block;">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;">
          <span class="ticker-num">INFO ${b.nr || idx + 1}</span>
        </div>
        <div class="edit-grid" style="margin-bottom:6px;">
          <div class="form-group span2">
            <div class="form-label" style="display:flex;align-items:center;">Overskrift
              ${friCbHTML('data-fri="overskrift_fri"', b.overskrift_fri, 'Som skrevet', 'Vis overskriften præcis som skrevet (ellers VERSALER)')}</div>
            <input class="form-input" data-field="overskrift" value="${esc(b.overskrift || '')}" placeholder="Overskrift">
          </div>
          <div class="form-group span2">
            <div class="form-label" style="display:flex;align-items:center;">Indhold
              ${friCbHTML('data-fri="indhold_fri"', b.indhold_fri, 'Som skrevet', 'Vis indholdet (alle sider) præcis som skrevet (ellers VERSALER)')}</div>
            ${siderHTML}
            ${addSideBtn}
          </div>
        </div>
        <div class="sub-actions sub-edit-bar" style="margin-top:10px;">
          <button class="btn-sm reset"  data-act="ryd" title="Ryd denne bloks indhold (nulstil til 1 side)">RYD</button>
          <button class="btn-sm save"   data-act="gem" title="Gem (dobbeltklik på boksen lukker og gemmer også)">GEM</button>
        </div>
      </div>
    </div>`;
}

function renderInfo() {
  const list = document.getElementById('infoList');
  if (!list) return;
  const cards = infoBokse.map(_infoBoxCard).join('');
  // Papirkurven (kun TV) står altid yderst til højre — også når der ingen bokse er (så "Slet alle" kan gendannes).
  const _pkOk = typeof _pkKnapHTML === 'function';
  list.innerHTML = `
    <div class="credits-speed-bar">
      <button class="btn btn-save" id="infoAdd">＋ Tilføj info-boks</button>
      ${infoBokse.length ? '<button class="btn" id="infoDelAll" style="background:#2a1010;border:1px solid #4a2020;color:#ef4444;margin-left:auto;">✕ Slet alle</button>' : ''}
      ${_pkOk ? _pkKnapHTML('info', infoBokse.length ? '' : 'margin-left:auto;') : ''}
    </div>
    ${_pkOk ? _pkListeHTML('info') : ''}
    <div id="infoCards" style="margin-top:14px;">${cards || '<div style="color:#a5a5a5;font-size:13px;padding:12px 0;">Ingen info-bokse endnu. Klik “＋ Tilføj info-boks”.</div>'}</div>`;
  if (_pkOk) _pkBind(list, 'info');

  list.querySelector('#infoAdd').addEventListener('click', addInfoBox);
  list.querySelector('#infoDelAll')?.addEventListener('click', deleteAllInfoBokse);
  list.querySelectorAll('[data-box]').forEach(card => {
    const id = card.dataset.box;
    const box = infoBokse.find(b => b.id === id);
    if (!box) return;

    // Betjening som i afviklingen (fælles hjælpere i app-utils.js): klik = markér (orange kant) · dobbeltklik =
    // åbn rettelse · dobbeltklik igen = luk (gemmer automatisk, hvis noget er ændret; fejler gem, bliver boksen
    // åben). GEM gemmer og lader boksen stå åben.
    wireSelectable(card, 'info', id);
    wireDblEdit(card, {
      isOpen: () => !!box.editMode,
      open: () => {
        box.editMode = true; renderInfo();
        const f = [...document.querySelectorAll('#infoList [data-box]')].find(x => x.dataset.box === id);
        const inp = f && f.querySelector('[data-field="overskrift"]'); if (inp) inp.focus();
      },
      isDirty: () => _infoDirty.has(id),
      save: async () => {
        try { await saveInfoBokse('Gemt ✓'); box.editMode = false; } catch { toast('Fejl ved gem', 'err'); }
        renderInfo();
      },
      close: () => { box.editMode = false; renderInfo(); }
    });

    // DISPLAY-mode: skraldespand → slet blok (rettelse åbnes med dobbeltklik).
    if (!box.editMode) {
      card.querySelector('[data-act="del"]').addEventListener('click', async () => {
        if (!confirm('Slet denne info-boks?')) return;
        // Det, der er på skærmen, kan ikke slettes (ellers kunne nummeret gå videre til en anden boks on air). Tjekkes
        // efter bekræftelsen, lige før sletningen (en anden kan sætte den på, mens spørgsmålet står åbent).
        if (typeof _vaernSlet === 'function' && !(await _vaernSlet('info', box.nr || (infoBokse.indexOf(box) + 1)))) return;
        // Papirkurven (TV) får boksen FØR den slettes; kan den ikke nås, og brugeren fortryder, sker intet. Den AKTUELLE
        // version (realtime kan have erstattet objektet med en andens rettelse, mens spørgsmålet stod åbent).
        if (typeof _pkLaegInfo === 'function' && !(await _pkLaegInfo(infoBokse.find(b => b && b.id === id) || box))) return;
        _infoDeleted.add(id); _infoDirty.delete(id);
        infoBokse = infoBokse.filter(b => b.id !== id);
        try { await saveInfoBokse('Slettet'); } catch { toast('Fejl ved slet', 'err'); }
        renderInfo();
      });
      return;
    }

    // EDIT-mode. Side 1 spejles til box.indhold (afviklings-preview + /api/vmix). Tilføj/fjern side og
    // RYD ændrer KUN hukommelsen — gemmes ved GEM, eller når boksen lukkes med dobbeltklik.
    card.querySelector('[data-field="overskrift"]').addEventListener('input', e => { box.overskrift = e.target.value; _infoDirty.add(box.id); });
    // "Som skrevet" (ellers VERSALER i grafikken): overskrift_fri / indhold_fri — gemmes ved GEM.
    card.querySelectorAll('[data-fri]').forEach(cb => cb.addEventListener('change', () => { box[cb.dataset.fri] = cb.checked; _infoDirty.add(box.id); }));
    if (!Array.isArray(box.sider) || !box.sider.length) box.sider = [box.indhold || ''];
    card.querySelectorAll('[data-side-ta]').forEach(ta => {
      const i = parseInt(ta.dataset.sideTa, 10);
      _infoRenderOverlay(ta); // overløbs-farve + auto-højde + tæller
      ta.addEventListener('input', () => {
        box.sider[i] = ta.value;
        if (i === 0) box.indhold = ta.value;
        _infoDirty.add(box.id);
        _infoRenderOverlay(ta);
      });
    });
    card.querySelector('[data-side-add]')?.addEventListener('click', () => {
      if (!Array.isArray(box.sider)) box.sider = [box.indhold || ''];
      if (box.sider.length >= INFO_MAX_SIDER) return;
      box.sider.push(''); _infoDirty.add(box.id); renderInfo();
    });
    card.querySelectorAll('[data-side-del]').forEach(btn => btn.addEventListener('click', () => {
      const i = parseInt(btn.dataset.sideDel, 10);
      box.sider.splice(i, 1);
      if (!box.sider.length) box.sider = [''];
      box.indhold = box.sider[0] || '';
      _infoDirty.add(box.id); renderInfo();
    }));
    card.querySelector('[data-act="ryd"]').addEventListener('click', () => {
      box.overskrift = ''; box.sider = ['']; box.indhold = '';
      box.overskrift_fri = false; box.indhold_fri = false;   // RYD nulstiller også "Som skrevet" (VERSALER igen)
      _infoDirty.add(box.id); renderInfo(); // bliver i edit-mode, felter ryddet
    });
    card.querySelector('[data-act="gem"]').addEventListener('click', async () => {
      // GEM: boksen bliver stående åben (luk med dobbeltklik).
      try { await saveInfoBokse('Gemt ✓'); } catch { toast('Fejl ved gem', 'err'); }
      renderInfo();
    });
  });
}

async function deleteAllInfoBokse() {
  if (!infoBokse.length) return;
  // Præcis de bokse, brugeren ser og bekræfter, slettes (og lægges i papirkurven) — en boks, en anden tilføjer, mens
  // spørgsmålet står åbent (realtime), røres ikke. Teksten (til papirkurven) tages dog fra den aktuelle version.
  const ids = new Set(infoBokse.filter(Boolean).map(b => b.id));
  // INFO findes kun i TV-projekter, så teksten nævner papirkurven.
  if (!confirm('Slet ALLE ' + ids.size + (ids.size === 1 ? ' info-boks' : ' info-bokse') + ' i dette projekt? De lægges i papirkurven i 7 dage.')) return;
  if (typeof _vaernSlet === 'function' && !(await _vaernSlet('info', null))) return;   // en boks på skærmen → stop
  const slettes = infoBokse.filter(b => b && ids.has(b.id)).map(b => _infoClean(b));
  if (typeof _pkLaegInfoAlle === 'function' && !(await _pkLaegInfoAlle(slettes))) return;
  const slet = new Set(slettes.map(b => b.id));
  slet.forEach(id => { _infoDeleted.add(id); _infoDirty.delete(id); });
  infoBokse = infoBokse.filter(b => b && !slet.has(b.id));
  try { await saveInfoBokse('Alle info-bokse slettet'); } catch { toast('Fejl ved slet', 'err'); }
  renderInfo();
}

async function addInfoBox() {
  const id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'b' + Date.now();
  // Laveste ledige nummer (huller fyldes), men aldrig nummeret på skærmen.
  const paa = typeof _paaSkaermenNr === 'function' ? await _paaSkaermenNr('info') : null;
  const nr = _infoLavesteNr(new Set(infoBokse.map(b => b && b.nr).filter(_infoNrGyldig)), paa);
  infoBokse.push({ id, nr, overskrift: '', indhold: '', sider: [''], output: 'hoved', editMode: true });
  _infoDirty.add(id);
  try { await saveInfoBokse(); } catch { toast('Fejl ved gem', 'err'); }
  renderInfo();
  // Boksen står på sin nummer-plads (ikke nødvendigvis nederst): rul den frem og sæt markøren i overskriften (som subs).
  const kort = [...document.querySelectorAll('#infoList [data-box]')].find(x => x.dataset.box === id);
  if (kort) {
    try { kort.scrollIntoView({ block: 'nearest' }); } catch {}
    const inp = kort.querySelector('[data-field="overskrift"]'); if (inp) inp.focus();
  }
}

// OUTPUT-valg fjernet (okt 2026): info vises nu via den indlejrede info-grafiks overlay_target + trigger
// (GRAFIK → INFO), ikke via per-boks output. `output`-feltet i data ignoreres (ingen migration nødvendig).
