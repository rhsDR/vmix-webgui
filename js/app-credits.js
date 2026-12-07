// Preview af projektets EGEN credit-grafik (custom, fx credits_band) i preview-modalen — samme
// injektion som afviklingens PRW: __API_ORIGIN/__PROJEKT_ID + fonts + runAnimationIN, og __IS_PREVIEW=false
// så grafikken henter projektets RIGTIGE credits (ikke demo). Bruges til TV-projekter.
async function _crLoadCustomPreview(url, frame) {
  const origin = window.location.origin;
  let html = '';
  try { html = await fetch(url, { cache: 'no-store' }).then(r => r.text()); }
  catch { frame.removeAttribute('srcdoc'); frame.src = url; return; }
  const _ffCss = (Array.isArray(fontLib) ? fontLib : [])
    .map(x => (typeof _fontFaceCss === 'function') ? _fontFaceCss(x) : '').filter(Boolean).join('');
  const boot = `window.__PROJEKT_ID=${JSON.stringify(aktivProjektId || '')};window.__API_ORIGIN=${JSON.stringify(origin)};window.__IS_PREVIEW=false;`;
  const runJs = `window.addEventListener('load',function(){setTimeout(function(){try{window.runAnimationIN&&window.runAnimationIN();}catch(e){}},300);});`;
  const inject = `<link rel="stylesheet" href="${origin}/fonts.css"><style>${_ffCss}</style><script>${boot}${runJs}<\/script>`;
  const doc = html.replace(/(<html[^>]*>)/i, '$1' + inject);
  frame.removeAttribute('src');
  frame.srcdoc = doc.includes('__PROJEKT_ID') ? doc : inject + html;
}

/* ── CREDITS-PLAN ── FÆLLES for SuperShowets credits_band.html og vmix-webgui js/app-credits.js: ret BEGGE steder
   (en test tjekker, at de er ens).
   Plan for et credits-rul i tre kolonner (tider i ms fra tekst-fasens start):
   · rækkefølge efter orden, og ved samme nummer Venstre før Højre;
   · løbende fordeling: næste kreditering går til den kolonne, der bliver ledig først (beregnet ved normalt tempo,
     så fordelingen er den samme uanset tid). Én kreditering står i midten, to i venstre og højre;
   · PRÆCIS tid: for lidt tid → skrivning, sletning og pauser skaleres ned i samme forhold; tid til overs →
     længere pauser. Pausen beregnes pr. kolonne, så alle tre holder deres sidste kreditering til samme øjeblik
     og slettes samtidig (ingen kolonne står tom). */
var CR_TYPE_MS = 75, CR_ERASE_MS = 19, CR_HOLD_MS = 1000, CR_STAGGER_MS = 120;
var CR_INTRO_MS = 600, CR_OUTRO_MS = 1100, CR_LOGO_MS = 4000;
function _crTexts(c) {
  return {
    role: String((c && c.titel) || '').toUpperCase(),
    names: String((c && c.navne) || '').split(/\n/).map(function (s) { return s.trim(); }).filter(Boolean).join('\n').toUpperCase()
  };
}
function _crPlan(credits, availMs) {
  var list = (credits || []).map(function (c, i) { return { c: c || {}, i: i }; }).sort(function (a, b) {
    return ((Number(a.c.orden) || 0) - (Number(b.c.orden) || 0))
      || ((a.c.side === 'H' ? 1 : 0) - (b.c.side === 'H' ? 1 : 0)) || (a.i - b.i);
  }).map(function (x) { return _crTexts(x.c); });
  var cols = [[], [], []], free = [0, CR_STAGGER_MS, 2 * CR_STAGGER_MS], last = [null, null, null];
  list.forEach(function (t, n) {
    var ci = 0;
    if (list.length === 1) ci = 1;
    else if (list.length === 2) ci = n ? 2 : 0;
    else for (var k = 1; k < 3; k++) if (free[k] < free[ci]) ci = k;
    var it = { role: t.role, names: t.names,
               erase: last[ci] ? (last[ci].names.length + last[ci].role.length + 1) * CR_ERASE_MS : 0,
               roleMs: t.role.length * CR_TYPE_MS, namesMs: t.names.length * CR_TYPE_MS };
    cols[ci].push(it);
    free[ci] += it.erase + it.roleMs + it.namesMs + CR_HOLD_MS;
    last[ci] = t;
  });
  var fin = last.map(function (t) { return t ? (t.names.length + t.role.length + 1) * CR_ERASE_MS : 0; });
  var finMax = Math.max(fin[0], fin[1], fin[2]), normal = 0;
  for (var j = 0; j < 3; j++) if (cols[j].length) normal = Math.max(normal, free[j] + finMax);
  var avail = Math.max(0, Number(availMs) || 0);
  var c = normal > 0 ? Math.min(1, avail / normal) : 1;
  var holdEnd = avail - finMax * c;
  var out = cols.map(function (items, ci) {
    if (!items.length) return null;
    var at = ci * CR_STAGGER_MS * c, work = 0;
    items.forEach(function (it) { work += it.erase + it.roleMs + it.namesMs; });
    var hold = Math.max(0, (holdEnd - at - work * c) / items.length), steps = [];
    items.forEach(function (it) {
      var st = { eraseAt: at, eraseMs: it.erase * c, typeAt: at + it.erase * c,
                 roleMs: it.roleMs * c, namesMs: it.namesMs * c, role: it.role, names: it.names };
      at = st.typeAt + st.roleMs + st.namesMs + hold;
      st.holdUntil = at;
      steps.push(st);
    });
    return { steps: steps, hold: hold, finalEraseAt: holdEnd, finalEraseMs: fin[ci] * c };
  });
  return { cols: out, scale: c, normalMs: normal, endMs: avail, count: list.length };
}
/* ── /CREDITS-PLAN ── */

// ── Samlet tid + nedtælling (KUN TV) ──────────────────────────
// TV-credits-grafikken (credits_band) varer PRÆCIS den samlede tid fra IN, til slut-logoet er væk (credits_speed i
// sekunder, 0:10-10:00). Tiden skrives i et felt (m:ss); infolinjen viser, om navnene skal skrives hurtigere end
// normalt (samme plan som grafikken, _crPlan ovenfor). Mens rullet kører, tæller afviklingen ned mod slut — fra
// starttiden i settings.credits_start (skrives ved IN af panel, makro og Companion).
const CR_FETCH_MS = 300;   // skøn: grafikkens hentning af credits ved IN (går fra tiden til tekst)
let _crTidDraft = null;    // skrevet, men ugemt tid (overlever en gentegning af fanen)
let _crTick = null;        // nedtællings-ticker (kører kun, mens en credit er live)
let _crLocalMarkAt = 0;    // hvornår DETTE panel sidst satte credits IN (dets starttid vinder over en ældre DB-læsning)

// "30" = 30 sek · "0:30" / "0.30" / "0,30" = 0 min 30 sek · "1:05" = 65 sek. Sekunderne efter skilletegnet skal
// have TO cifre ("1:5"/"1,5" er tvetydigt — 1:05 eller halvandet minut? — og afvises). Gyldigt: 0:10-10:00.
function _crParseTid(str) {
  const s = String(str == null ? '' : str).trim();
  let sek;
  if (/^\d{1,3}$/.test(s)) sek = parseInt(s, 10);
  else {
    const m = s.match(/^(\d{1,2})[:.,](\d{2})$/);
    if (!m || parseInt(m[2], 10) > 59) return null;
    sek = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  }
  return (sek >= 10 && sek <= 600) ? sek : null;
}
function _crFmt(sek) {
  const s = Math.max(0, Math.round(Number(sek) || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
const _crClampSek = s => Math.min(600, Math.max(10, Number(s) || 30));   // som grafikken: 10-600 s (standard 30)
// settings.credits_start = {t: unix-ms ved IN, key: credit-triggeren, sek: rullets samlede tid}. sek gemmes, fordi et
// rul beholder sin tid, selv om den samlede tid rettes undervejs (ændringen gælder fra næste IN).
function _crParseStart(v) {
  try {
    const o = v ? JSON.parse(v) : null;
    if (!o || !o.key || !(Number(o.t) > 0)) return null;
    return { t: Number(o.t), key: String(o.key), sek: Number(o.sek) > 0 ? Number(o.sek) : 0 };
  } catch { return null; }
}
// Den gemte samlede tid (ms) — den, det NÆSTE rul får.
function _crTotalMs() { return _crClampSek(creditsData.speed) * 1000; }
// Det KØRENDE ruls samlede tid (ms): dets egen tid fra starten (ældre starttider uden sek: den gemte).
function _crRollMs() { return creditsStart && creditsStart.sek > 0 ? _crClampSek(creditsStart.sek) * 1000 : _crTotalMs(); }

// Skøn til CREDITS-fanen: kan navnene skrives i normalt tempo på tiden? (Nye, ugemte kort tæller ikke med.)
function _crEstimate(sek) {
  const total = _crClampSek(sek) * 1000;
  const fixed = CR_INTRO_MS + CR_OUTRO_MS + CR_LOGO_MS + CR_FETCH_MS;
  const p = _crPlan((creditsData.items || []).filter(it => !it.isNew), total - fixed);
  return { scale: p.scale, normalTotalMs: p.normalMs + fixed, count: p.count };
}
// unsaved: tiden i feltet er skrevet, men IKKE gemt (det gemte gælder stadig — også i afviklingen).
function _crInfoHTML(sek, unsaved) {
  let html = `Varer præcis <b>${_crFmt(_crClampSek(sek))}</b> fra IN, til slut-logoet er væk`;
  if (unsaved) html += ` — <span class="credits-tid-warn">ikke gemt (tryk GEM)</span>`;
  const est = _crEstimate(sek);
  if (!est.count) return html;
  html += ` · Normalt tempo: ca. ${_crFmt(est.normalTotalMs / 1000)}`;
  if (est.scale < 0.995) {
    const x = (1 / est.scale).toFixed(1).replace('.', ',');
    html += ` — <span class="credits-tid-warn">navnene skrives ${x}× hurtigere${est.scale < 0.5 ? ' (svært at læse)' : ''}</span>`;
  }
  return html;
}

// TV: tidsfeltet i CREDITS-fanen. Skriv → infolinjen følger med (ugyldig tid = rød kant, ugemt = "ikke gemt");
// Enter/GEM gemmer; Esc fortryder. Fejler gem, står det skrevne der stadig (og den gamle tid gælder).
function _crWireTidBar(bar) {
  const inp = bar.querySelector('#creditsTid');
  // Felterne slås op, når de bruges: fanen kan være tegnet om (realtime), mens der gemmes.
  const $inp = () => document.getElementById('creditsTid') || inp;
  const refresh = () => {
    const el = $inp(), info = document.getElementById('creditsTidInfo') || bar.querySelector('#creditsTidInfo');
    if (!el || !info) return;
    const v = _crParseTid(el.value);
    el.classList.toggle('invalid', v == null);
    info.innerHTML = _crInfoHTML(v != null ? v : creditsData.speed, v != null && v !== _crClampSek(creditsData.speed));
  };
  const save = async () => {
    const sek = _crParseTid($inp().value);
    if (sek == null) { refresh(); toast('Skriv en tid mellem 0:10 og 10:00 — fx 0:30, 1:05 eller 45', 'err'); return; }
    const prev = creditsData.speed;
    creditsData.speed = sek;
    try {
      await sbUpsert('settings', { projekt_id: aktivProjektId, key: 'credits_speed', value: String(sek) });
      _crTidDraft = null;
      $inp().value = _crFmt(sek);
      toast('Samlet tid gemt ✓ (' + _crFmt(sek) + ')', 'ok');
    } catch { creditsData.speed = prev; toast('Fejl ved gem', 'err'); }
    refresh();
    _crUpdateTimers();
  };
  // Skrevet tid = den gemte → ingen kladde (ellers kunne en senere ændring fra en anden stå som "ikke gemt" her).
  inp.addEventListener('input', () => {
    _crTidDraft = _crParseTid(inp.value) === _crClampSek(creditsData.speed) ? null : inp.value;
    refresh();
  });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); save(); }
    else if (e.key === 'Escape') { _crTidDraft = null; inp.value = _crFmt(_crClampSek(creditsData.speed)); refresh(); }
  });
  bar.querySelector('#saveSpeedBtn').addEventListener('click', save);
  refresh();
}

// Er key en credit-grafiks trigger (kategori 'credit' — findes kun i TV)?
function _crIsCreditTrig(key) {
  return (typeof customGrafik !== 'undefined' ? customGrafik : []).some(g => g.trigger_key === key && g.kategori === 'credit');
}
// Credits sat IN fra dette panel (afvikling, tastatur, makro): starttiden gemmes lokalt med det samme og deles via
// settings.credits_start (andre paneler + /api/vmix → Companion). Kun TV. Et nyt IN af samme credits inden for
// 1,5 s, mens de kører (dobbeltklik), flytter ikke starttiden — grafikken ignorerer også det andet IN (ekko-værn).
// wasLive: var credits ON AIR lige før dette IN? (Efter OUT genstarter grafikken altid → ny starttid.)
function _crMarkStart(trig, wasLive) {
  if (typeof projektType === 'undefined' || projektType !== 'tv' || !trig) return;
  const now = Date.now();
  if (!(wasLive && creditsStart && creditsStart.key === trig && now - creditsStart.t >= 0 && now - creditsStart.t < 1500)) {
    creditsStart = { t: now, key: trig, sek: _crClampSek(creditsData.speed) };
    _crLocalMarkAt = now;
    sbUpsert('settings', { projekt_id: aktivProjektId, key: 'credits_start', value: JSON.stringify(creditsStart) }).catch(() => {});
  }
  _crTickStart();
}
// Starttid læst fra databasen (indlæsning/genindlæsning): et netop sat IN fra dette panel vinder (dets gem kan
// stadig være undervejs).
function _crSetStartFromDb(v) {
  if (Date.now() - _crLocalMarkAt < 3000) return;
  creditsStart = _crParseStart(v);
}
// Resttid (ms) for credit-triggeren trig — null, hvis den ikke kører (ikke live, eller ingen starttid for den).
function _crRemainingMs(trig) {
  if (!creditsStart || creditsStart.key !== trig) return null;
  if ((grafiktState[trig] || 'out') === 'out') return null;
  return creditsStart.t + _crRollMs() - Date.now();
}
// Kører rullet stadig efter tiden? (Panelet genindlæst midt i rullet → credits vises stadig som live.)
function _crStillRolling(trig) {
  return !!(creditsStart && creditsStart.key === trig && Date.now() < creditsStart.t + _crRollMs());
}
// Tids-feltet i afviklingens credit-række (udfyldes af _crUpdateTimers lige efter tegning).
function _crTimerHTML(trig) {
  return `<span class="afv-cr-tid" data-cr-trig="${esc(trig)}">${_crFmt(_crTotalMs() / 1000)}</span>`;
}
// Opdatér afviklingens tids-felter: samlet tid — eller resttiden, mens rullet kører (orange de sidste 10 sek).
// Returnerer true, hvis en credit kører (så tickeren skal fortsætte).
function _crUpdateTimers() {
  let anyLive = false;
  document.querySelectorAll('.afv-cr-tid[data-cr-trig]').forEach(el => {
    const trig = el.dataset.crTrig;
    const rem = _crRemainingMs(trig);
    const live = rem != null;
    el.classList.toggle('live', live);
    el.classList.toggle('slut', live && rem <= 10000);
    el.textContent = _crFmt(Math.ceil((live ? Math.max(0, rem) : _crTotalMs()) / 1000));
    if (!live) return;
    anyLive = true;
    // Intet "færdig" fra overlayet 3 sek efter 0:00 (fx uden vMix): vis credits som af, som grafik_done ville.
    if (rem < -3000) {
      grafiktState[trig] = 'out';
      if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
    }
  });
  return anyLive;
}
function _crTickStart() {
  if (!_crUpdateTimers() || _crTick) return;
  _crTick = setInterval(() => { if (!_crUpdateTimers()) { clearInterval(_crTick); _crTick = null; } }, 250);
}

function updateCreditsSendBtn() {
  const badge = document.getElementById('creditsTriggerBadge');
  if (!badge) return;
  if (creditsTriggerActive) {
    badge.classList.add('visible');
  } else {
    badge.classList.remove('visible');
  }
}

function initCreditsFromData(data) {
  creditsData.speed = data.speed || 30;
  creditsData.items = (data.items || []).map(d => ({
    ...d, editMode: false, isNew: false, buf: { titel: d.titel, navne: d.navne }
  }));
  if (data.start !== undefined) _crSetStartFromDb(data.start);   // TV: kørende credits-rul (nedtælling)
}

// Returnerer true, når listen blev hentet (false ved fx netfejl — så vises den lokale liste uændret).
async function refreshCredits() {
  let ok = false;
  try {
    const pid = aktivProjektId;
    const [creditsRaw, settingsRaw] = await Promise.all([
      sbGet('credits?select=*&projekt_id=eq.' + pid),
      sbGet('settings?select=*&projekt_id=eq.' + pid)
    ]);
    const speedRow   = settingsRaw.find(r => r.key === 'credits_speed');
    const triggerRow = settingsRaw.find(r => r.key === 'credits_trigger');
    const lagRow     = settingsRaw.find(r => r.key === 'overlay_lag_order');
    const startRow   = settingsRaw.find(r => r.key === 'credits_start');   // TV: kørende credits-rul (nedtælling)
    creditsTriggerActive = triggerRow ? triggerRow.value === 'in' : false;
    if (lagRow && lagRow.value) {
      overlayLagOrder = lagRow.value.split(',').map(s => s.trim()).filter(Boolean);
    } else {
      overlayLagOrder = [...DEFAULT_LAG_ORDER];
    }
    const data = {
      items: creditsRaw.map(r => ({ row: r.id, side: r.side, orden: r.orden, titel: r.titel || '', navne: r.navne || '' })),
      speed: speedRow ? parseFloat(speedRow.value) : 30,
      start: startRow ? (startRow.value || '') : ''
    };
    // Bevar åbne rettelser: egne gem og andres ændringer (realtime → refreshCredits) må ikke lukke et kort,
    // man er i gang med at rette (før forsvandt rettelsen — og et nyt, ikke-gemt kort).
    const open = (creditsData.items || []).filter(it => it.editMode);
    initCreditsFromData(data);
    open.forEach(o => {
      if (o.isNew) { creditsData.items.push(o); return; }
      const it = creditsData.items.find(x => String(x.row) === String(o.row));
      if (it) { it.editMode = true; it.buf = o.buf; }
    });
    // GEM (bliv åben): genåbn det netop gemte kort. Et nyt kort findes på indhold (POST returnerer ikke id).
    if (_crReopen) {
      const k = _crReopen; _crReopen = null;
      const it = k.row != null
        ? creditsData.items.find(x => String(x.row) === String(k.row))
        : creditsData.items.slice().reverse().find(x => x.side === k.side && Number(x.orden) === Number(k.orden) && x.titel === k.titel && x.navne === k.navne);
      if (it) { it.editMode = true; it.buf = { titel: it.titel, navne: it.navne }; }
    }
    ok = true;
  } catch { /* stille */ }
  renderCredits();
  _crTickStart();   // afviklingens credit-tid følger med (ny samlet tid / starttid) — og nedtællingen kører, hvis live
  return ok;
}
let _crReopen = null;   // {row} / {side,orden,titel,navne}: kort der skal genåbnes efter GEM (saveCreditItem)

function renderCredits() {
  const container = document.getElementById('creditsList');
  if (!container) return;
  // Husk feltet man skriver i (og markøren): en gentegning (realtime fra andre, eget GEM) må ikke smide den ud.
  const _ae = document.activeElement;
  const _foc = (_ae && /^(cr[tn]-|creditsTid$)/.test(_ae.id || '') && container.contains(_ae))
    ? { id: _ae.id, s: _ae.selectionStart, e: _ae.selectionEnd } : null;
  container.innerHTML = '';

  // Speed bar
  const speedBar = document.createElement('div');
  speedBar.className = 'credits-speed-bar';
  // TV-projekter: credits-grafikken (credits_band) varer PRÆCIS den samlede tid (fra IN, til slut-logoet er væk) →
  // tiden SKRIVES i et felt (m:ss) med en infolinje om tempoet (_crWireTidBar). Kampdag: skyderen er scroll-
  // hastighed som hidtil (uændret).
  const _crIsTv = (typeof projektType !== 'undefined' && projektType === 'tv');
  const _crUrlBox = `
    <div style="display:flex;align-items:center;gap:6px;background:#0d0d0d;border:1px solid #2e2e2e;border-radius:6px;padding:5px 10px;max-width:320px;overflow:hidden;">
      <span style="font-size:12px;color:#888;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;">https://vmix-control.vercel.app/credits.html?p=${aktivProjektId}</span>
      <button class="copy-btn icon-btn" id="creditsUrlCopy" title="Kopiér link">⎘</button>
    </div>`;
  speedBar.innerHTML = _crIsTv ? `
    <span class="credits-speed-label">Samlet tid</span>
    <input class="form-input credits-tid-input" id="creditsTid" value="${esc(_crTidDraft != null ? _crTidDraft : _crFmt(_crClampSek(creditsData.speed)))}" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="m:ss" title="Samlet tid fra IN, til slut-logoet er væk — fx 0:30, 1:05 eller 45 (sek). 0:10 til 10:00. Enter gemmer, Esc fortryder.">
    <button class="btn btn-save" id="saveSpeedBtn">GEM</button>
    <button class="btn btn-cancel" id="previewBtn" style="margin-left:auto;">▶ PREVIEW</button>
    <span class="credits-live-badge" id="creditsTriggerBadge"><span class="credits-live-dot"></span>LIVE</span>${_crUrlBox}
    <div class="credits-tid-info" id="creditsTidInfo"></div>` : `
    <span class="credits-speed-label">Hastighed</span>
    <input type="range" class="speed-slider" id="speedSlider" min="10" max="30" step="1" value="${creditsData.speed}">
    <span class="credits-speed-val" id="speedVal">${creditsData.speed} sek</span>
    <button class="btn btn-save" id="saveSpeedBtn">GEM</button>
    <button class="btn btn-cancel" id="previewBtn" style="margin-left:auto;">▶ PREVIEW</button>
    <span class="credits-live-badge" id="creditsTriggerBadge"><span class="credits-live-dot"></span>LIVE</span>${_crUrlBox}`;
  container.appendChild(speedBar);
  updateCreditsSendBtn();
  if (_crIsTv) _crWireTidBar(speedBar);
  else {
    speedBar.querySelector('#speedSlider').addEventListener('input', e => {
      creditsData.speed = parseInt(e.target.value);
      document.getElementById('speedVal').textContent = creditsData.speed + ' sek';
    });
    speedBar.querySelector('#saveSpeedBtn').addEventListener('click', async () => {
      try {
        await sbPatch('settings?projekt_id=eq.' + aktivProjektId + '&key=eq.credits_speed', { value: creditsData.speed.toString() });
        toast('Hastighed gemt ✓', 'ok');
      } catch { toast('Fejl ved gem', 'err'); }
    });
  }
  speedBar.querySelector('#creditsUrlCopy').addEventListener('click', () => copyText('https://vmix-control.vercel.app/credits.html?p=' + aktivProjektId));
  speedBar.querySelector('#previewBtn').addEventListener('click', async () => {
    const modal = document.getElementById('previewModal');
    const frame = document.getElementById('previewFrame');
    modal.style.display = 'flex';
    requestAnimationFrame(() => {
      const inner = modal.querySelector('.preview-modal-inner');
      const scale = inner.offsetWidth / 1920;
      frame.style.cssText = `width:1920px;height:1080px;border:none;transform:scale(${scale});transform-origin:top left;`;
    });
    // TV-projekter: vis projektets EGEN credit-grafik (credits_band), ikke den indbyggede kampdag-credit.
    if (_crIsTv) {
      try {
        const rows = await sbGet('projekt_grafik?projekt_id=eq.' + aktivProjektId + '&kategori=eq.credit&select=file_url&order=sort_order.asc&limit=1');
        const url = rows[0] && rows[0].file_url;
        if (url) { await _crLoadCustomPreview(url, frame); return; }
      } catch {}
      // ingen credit-grafik fundet → fald tilbage til built-in nedenfor
    }
    frame.removeAttribute('srcdoc');
    frame.src = 'credits.html?preview=1&p=' + aktivProjektId + '&t=' + Date.now();
  });

  // Two columns
  const cols = document.createElement('div');
  cols.className = 'credits-cols';

  function buildCol(side, label) {
    const items = creditsData.items.filter(i => i.side === side).sort((a, b) => a.orden - b.orden);
    const col = document.createElement('div');
    col.dataset.side = side;
    col.innerHTML = `<div class="credits-col-header">${label}</div>`;
    items.forEach(item => col.appendChild(buildCreditCard(item, side)));
    const addBtn = document.createElement('button');
    addBtn.className = 'credit-add-btn';
    addBtn.textContent = '+ TILFØJ SEKTION';
    addBtn.addEventListener('click', () => addCreditItem(side));
    col.appendChild(addBtn);
    return col;
  }

  cols.appendChild(buildCol('V', 'Venstre kolonne'));
  cols.appendChild(buildCol('H', 'Højre kolonne'));
  container.appendChild(cols);
  if (_foc) {
    const el = document.getElementById(_foc.id);
    if (el) { el.focus(); try { el.setSelectionRange(_foc.s, _foc.e); } catch (e) {} }
  }
}

let dragSrc = null;

function buildCreditCard(item, side) {
  const card = document.createElement('div');
  card.className = 'credit-card';
  card.id = 'credit-' + item.row;
  // Træk kun i visning: i et åbent kort skal man kunne markere tekst (og på tablet rulle/markere) i felterne.
  card.draggable = !item.editMode;
  card.classList.toggle('editMode-active', !!item.editMode);
  card.dataset.row = item.row;
  card.dataset.side = side;

  card.addEventListener('dragstart', e => {
    if (item.editMode) return;   // fx tekst trukket i et felt i et åbent kort — ikke et kort-træk
    dragSrc = item.row;
    card.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });
  card.addEventListener('dragend', () => {
    card.classList.remove('dragging');
    document.querySelectorAll('.credit-card.drag-over').forEach(el => el.classList.remove('drag-over'));
  });
  card.addEventListener('dragover', e => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragSrc !== item.row) card.classList.add('drag-over');
  });
  card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
  card.addEventListener('drop', e => {
    e.preventDefault();
    card.classList.remove('drag-over');
    if (dragSrc === item.row) return;
    reorderCredits(dragSrc, item.row, side);
  });
  card.addEventListener('dragenter', e => { e.preventDefault(); });

  // Touch support (kun i visning — se draggable ovenfor)
  if (!item.editMode) {
    let touchStartY = 0;
    card.addEventListener('touchstart', e => {
      touchStartY = e.touches[0].clientY;
      dragSrc = item.row;
      card.classList.add('dragging');
    }, { passive: true });
    card.addEventListener('touchmove', e => { e.preventDefault(); }, { passive: false });
    card.addEventListener('touchend', e => {
      card.classList.remove('dragging');
      const touch = e.changedTouches[0];
      const el = document.elementFromPoint(touch.clientX, touch.clientY);
      const target = el && el.closest('.credit-card');
      if (target && target.dataset.row !== String(item.row)) {
        reorderCredits(item.row, target.dataset.row, target.dataset.side || side);
      }
    });
  }

  if (item.editMode) {
    card.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:8px;">
        <input class="form-input" id="crt-${item.row}" value="${esc(item.buf.titel)}" placeholder="Titel (f.eks. VÆRTER)">
        <textarea class="form-input" id="crn-${item.row}" placeholder="Ét navn per linje">${esc(item.buf.navne)}</textarea>
        <div style="display:flex;gap:8px;margin-top:2px;">
          <button class="btn btn-reset" id="crr-${item.row}">RYD</button>
          <button class="btn btn-save" id="crg-${item.row}" title="Gem (dobbeltklik på kortet lukker og gemmer også)">GEM</button>
        </div>
      </div>`;
    card.querySelector('#crt-' + item.row).addEventListener('input', e => { item.buf.titel = e.target.value; });
    card.querySelector('#crn-' + item.row).addEventListener('input', e => { item.buf.navne = e.target.value; });
    card.querySelector('#crg-' + item.row).addEventListener('click', () => saveCreditItem(item, true));   // GEM: bliv åben
    card.querySelector('#crr-' + item.row).addEventListener('click', () => {
      item.buf.titel = ''; item.buf.navne = '';
      card.querySelector('#crt-' + item.row).value = '';
      card.querySelector('#crn-' + item.row).value = '';
    });
    // Markøren i Titel KUN når kortet lige er åbnet — ikke ved hver gentegning (så hoppede den midt i skrivningen).
    if (item._focus) {
      item._focus = false;
      setTimeout(() => { const el = card.querySelector('#crt-' + item.row); if (el) el.focus(); }, 30);
    }
  } else {
    const navneLines = item.navne.split(/[\n,]/).map(n => n.trim()).filter(Boolean);
    card.innerHTML = `
      <div class="credit-card-header">
        <div class="credit-card-content">
          <div class="credit-card-titel">${esc(item.titel)}</div>
          <div class="credit-card-navne">${navneLines.map(esc).join('<br>')}</div>
        </div>
        <div class="credit-card-actions">
          <button class="icon-btn" id="crdel-${item.row}" title="Slet">🗑</button>
        </div>
      </div>`;
    card.querySelector('#crdel-' + item.row).addEventListener('click', () => deleteCreditItem(item));
  }
  // Betjening som SUBS/INFO (app-utils.js): klik = markér · dobbeltklik = ret · dobbeltklik igen = gem (hvis
  // ændret) og luk. Et nyt, tomt kort forsvinder, når det lukkes.
  wireSelectable(card, 'credits', String(item.row));
  wireDblEdit(card, {
    isOpen: () => !!item.editMode,
    open: () => { item.buf = { titel: item.titel, navne: item.navne }; item.editMode = true; item._focus = true; renderCredits(); },
    isDirty: () => (item.buf.titel || '') !== (item.titel || '') || (item.buf.navne || '') !== (item.navne || ''),
    save: () => saveCreditItem(item),
    close: () => {
      if (item.isNew) creditsData.items = creditsData.items.filter(i => i !== item);
      else item.editMode = false;
      renderCredits();
    }
  });
  return card;
}


async function reorderCredits(srcRow, targetRow, targetSide) {
  const srcItem = creditsData.items.find(i => String(i.row) === String(srcRow));
  if (!srcItem) return;

  // Opdater side hvis kortet flyttes til anden kolonne
  srcItem.side = targetSide;

  // Genberegn orden i target-kolonnen
  const targetItems = creditsData.items.filter(i => i.side === targetSide).sort((a, b) => a.orden - b.orden);
  const srcIdx    = targetItems.findIndex(i => String(i.row) === String(srcRow));
  const targetIdx = targetItems.findIndex(i => String(i.row) === String(targetRow));

  if (srcIdx !== -1) targetItems.splice(srcIdx, 1);
  const insertAt = targetItems.findIndex(i => String(i.row) === String(targetRow));
  targetItems.splice(insertAt === -1 ? targetItems.length : insertAt, 0, srcItem);

  const updates = targetItems.map((item, idx) => {
    item.orden = idx + 1;
    return sbPatch('credits?id=eq.' + item.row, { side: item.side, orden: item.orden });
  });

  // Genberegn orden i kilde-kolonnen hvis forskellig
  if (srcItem.side !== targetSide) {
    const srcSideItems = creditsData.items.filter(i => i.side !== targetSide).sort((a, b) => a.orden - b.orden);
    srcSideItems.forEach((item, idx) => {
      item.orden = idx + 1;
      updates.push(sbPatch('credits?id=eq.' + item.row, { orden: item.orden }));
    });
  }

  renderCredits();
  try {
    await Promise.all(updates);
  } catch { toast('Fejl ved rækkefølge', 'err'); }
}

function addCreditItem(side) {
  const sideItems = creditsData.items.filter(i => i.side === side);
  const maxOrden = sideItems.length > 0 ? Math.max(...sideItems.map(i => i.orden)) : 0;
  const tempRow = 'new' + (++creditNewCounter);
  creditsData.items.push({
    row: tempRow, isNew: true, side,
    orden: maxOrden + 1,
    titel: '', navne: '',
    editMode: true, _focus: true, buf: { titel: '', navne: '' }
  });
  renderCredits();
}

// keepOpen (GEM-knappen): kortet genåbnes efter genindlæsningen. Fejler gem, bliver kortet åbent (rettelsen
// bevares). Returnerer true/false.
async function saveCreditItem(item, keepOpen) {
  const _prev = { titel: item.titel, navne: item.navne };   // det i databasen — rulles tilbage hertil ved gem-fejl
  item.titel = item.buf.titel;
  item.navne = item.buf.navne;
  const wasNew = !item.row || String(item.row).startsWith('new');
  try {
    const creditBody = { side: item.side, orden: item.orden, titel: item.titel, navne: item.navne, projekt_id: aktivProjektId };
    if (wasNew) {
      await sbPost('credits', creditBody);
    } else {
      await sbPatch('credits?id=eq.' + item.row, creditBody);
    }
    toast('Gemt ✓', 'ok');
    item.editMode = false; item.isNew = false;   // listen genopbygges fra DB (refreshCredits)
    _crReopen = keepOpen
      ? (wasNew ? { side: item.side, orden: item.orden, titel: item.titel, navne: item.navne } : { row: item.row })
      : null;
    if (!(await refreshCredits())) {
      _crReopen = null;   // genåbnes ikke senere ved en tilfældig genindlæsning
      // Gemt, men listen kunne ikke hentes igen: et NYT kort har stadig sit midlertidige id, så et nyt GEM ville
      // oprette det to gange. Fjern det lokalt — det dukker op ved næste genindlæsning (realtime/genforbindelse).
      if (wasNew) { creditsData.items = creditsData.items.filter(i => i !== item); renderCredits(); }
    }
    return true;
  } catch {
    toast('Fejl ved gem', 'err');
    // Gem fejlede: rul tilbage (så kortet stadig er "ændret") og lad det stå åbent med det skrevne. Et nyt kort
    // forsvinder derfor ikke længere ved næste dobbeltklik — det prøver at gemme igen.
    Object.assign(item, _prev); item.editMode = true;
    renderCredits();
    return false;
  }
}

async function deleteCreditItem(item) {
  creditsData.items = creditsData.items.filter(i => i !== item);
  renderCredits();
  if (!item.isNew) {
    try {
      await sbDelete('credits?id=eq.' + item.row);
      await refreshCredits();
    } catch { toast('Fejl ved sletning', 'err'); }
  }
}
