function tickerKlarTilOnAir(i) {
  const t = tickers[i];
  return t.overskrift && t.tekst;
}

// ── TICKER RENDER ─────────────────────────────────────────────
function renderTickers() {
  const list = document.getElementById('tickerList');
  if (!list) return;
  list.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'ticker-list';
  tickers.forEach((_, i) => wrap.appendChild(buildTickerBlock(i)));
  list.appendChild(wrap);
}

function rerenderTicker(i) {
  const old = document.getElementById('ticker-' + i);
  if (old) old.replaceWith(buildTickerBlock(i));
}

function buildTickerBlock(i) {
  const t = tickers[i];
  const block = document.createElement('div');
  block.id = 'ticker-' + i;
  block.className = 'ticker-block'
    + (t.onAir && t.breaking ? ' on-air-breaking' : '')
    + (t.onAir && !t.breaking ? ' on-air' : '')
    + (t.collapsed ? ' collapsed' : '');

  block.innerHTML = `
    <div class="ticker-header" id="ticker-hdr-${i}" title="">
      <div class="ticker-header-left">
        <button class="on-air-btn ${t.onAir ? 'active' : ''}" id="toa-${i}" ${!tickerKlarTilOnAir(i) ? 'disabled' : ''}>ON AIR</button>
        <button class="breaking-btn ${t.breaking ? 'active' : ''}" id="tbr-${i}" ${!tickerKlarTilOnAir(i) ? 'disabled' : ''}>BREAKING</button>
      </div>
      <div class="ticker-header-center">
        <span class="ticker-num">TICKER ${i + 1}</span>
      </div>
      <div class="ticker-header-right">
        <button class="icon-btn" id="tcol-${i}" title="Fold ind/ud">
          <i class="collapse-arrow">▴</i>
        </button>
      </div>
    </div>
    <div class="ticker-body" id="ticker-body-${i}"></div>
  `;

  const body = block.querySelector('#ticker-body-' + i);
  body.appendChild(t.editMode ? buildTickerEdit(i) : buildTickerNormal(i));

  block.querySelector('#toa-' + i).addEventListener('click', e => { e.stopPropagation(); toggleTickerOnAir(i); });
  block.querySelector('#tbr-' + i).addEventListener('click', e => { e.stopPropagation(); toggleTickerBreaking(i); });

  block.querySelector('#ticker-hdr-' + i).addEventListener('click', e => {
    if (!e.target.closest('button')) toggleTickerCollapse(i);
  });
  block.querySelector('#tcol-' + i).addEventListener('click', e => { e.stopPropagation(); toggleTickerCollapse(i); });

  // Betjening som SUBS/INFO (app-utils.js): klik = markér · dobbeltklik = ret · dobbeltklik igen = gem (hvis
  // ændret) og luk. Klik på overskriftslinjen folder stadig ind/ud — derfor virker dobbeltklik ikke dér (og den har
  // title="", så blokkens "Dobbeltklik for at rette" ikke vises over den).
  wireSelectable(block, 'ticker', block.id);
  wireDblEdit(block, {
    ignore: '.ticker-header',
    isOpen: () => !!t.editMode,
    open: () => {
      enterTickerEdit(i);
      const f = document.getElementById('tov-' + i); if (f) f.focus();
    },
    isDirty: () => (t.buf.overskrift || '').toUpperCase() !== (t.overskrift || '') || (t.buf.tekst || '') !== (t.tekst || ''),
    save: () => saveTickerRow(i),
    close: () => { t.editMode = false; rerenderTicker(i); }
  });

  return block;
}

function buildTickerNormal(i) {
  const t = tickers[i];
  const div = document.createElement('div');
  div.className = 'ticker-normal';
  div.innerHTML = `
    <div class="ticker-overskrift">${esc(t.overskrift) || '<span style="color:#333">—</span>'}</div>
    <div class="ticker-tekst">${esc(t.tekst) || ''}</div>
  `;
  return div;
}

function buildTickerEdit(i) {
  const t = tickers[i];
  const div = document.createElement('div');
  div.innerHTML = `
    <div class="edit-grid" style="margin-bottom:10px;">
      <div class="form-group span2">
        <label class="form-label">Overskrift</label>
        <input class="form-input" id="tov-${i}" value="${esc(t.buf.overskrift)}" placeholder="Overskrift">
      </div>
      <div class="form-group span2">
        <label class="form-label">Tekst</label>
        <input class="form-input" id="ttx-${i}" value="${esc(t.buf.tekst)}" placeholder="Ticker tekst">
      </div>
    </div>
    <div class="edit-actions">
      <button class="btn btn-reset"  id="tnul-${i}">RYD</button>
      <button class="btn btn-save"   id="tgem-${i}" title="Gem (dobbeltklik på tickeren lukker og gemmer også)">💾 GEM</button>
    </div>
  `;

  div.querySelector('#tov-' + i).addEventListener('input', e => { t.buf.overskrift = e.target.value; });
  div.querySelector('#ttx-' + i).addEventListener('input', e => { t.buf.tekst      = e.target.value; });
  div.querySelector('#tov-' + i).addEventListener('blur',  e => {
    const val = e.target.value.toUpperCase();
    e.target.value   = val;
    t.buf.overskrift = val;
  });

  div.querySelector('#tgem-' + i).addEventListener('click', () => saveTickerRow(i, true));   // GEM: bliv åben
  div.querySelector('#tnul-' + i).addEventListener('click', () => {
    t.buf.overskrift = ''; t.buf.tekst = '';
    div.querySelector('#tov-' + i).value = '';
    div.querySelector('#ttx-' + i).value = '';
  });

  return div;
}

function toggleTickerCollapse(i) { tickers[i].collapsed = !tickers[i].collapsed; rerenderTicker(i); }

function toggleTickerOnAir(i) {
  if (!tickers[i].onAir && !tickerKlarTilOnAir(i)) return;
  const prevOnAir = tickers[i].onAir;
  tickers[i].onAir = !prevOnAir;
  tickers[i].onAirPending = true;
  rerenderTicker(i);
  sbPatch('tickers?projekt_id=eq.' + aktivProjektId + '&slot=eq.' + (i + 1), { on_air: tickers[i].onAir })
    .then(() => { tickers[i].onAirPending = false; })
    .catch(() => {
      // DB-skrivning fejlede: rul knappen tilbage så panelet ikke lyver
      tickers[i].onAir = prevOnAir;
      tickers[i].onAirPending = false;
      rerenderTicker(i);
      toast('Fejl ved ON AIR – ikke gemt', 'err');
    });
}

function toggleTickerBreaking(i) {
  if (!tickers[i].breaking && !tickerKlarTilOnAir(i)) return;
  const prevBreaking = tickers[i].breaking;
  tickers[i].breaking = !prevBreaking;
  tickers[i].breakingPending = true;
  rerenderTicker(i);
  sbPatch('tickers?projekt_id=eq.' + aktivProjektId + '&slot=eq.' + (i + 1), { breaking: tickers[i].breaking })
    .then(() => { tickers[i].breakingPending = false; })
    .catch(() => {
      // DB-skrivning fejlede: rul knappen tilbage så panelet ikke lyver
      tickers[i].breaking = prevBreaking;
      tickers[i].breakingPending = false;
      rerenderTicker(i);
      toast('Fejl ved BREAKING – ikke gemt', 'err');
    });
}

function enterTickerEdit(i) {
  const t = tickers[i];
  t.buf = { overskrift: t.overskrift, tekst: t.tekst };
  t.editMode = true;
  rerenderTicker(i);
}

// keepOpen (GEM-knappen): feltet bliver stående åbent. Dobbeltklik-luk: lukker — men fejler gem, åbnes feltet
// igen, så rettelsen ikke går tabt.
async function saveTickerRow(i, keepOpen) {
  const t = tickers[i];
  const _prev = { overskrift: t.overskrift, tekst: t.tekst };   // det i databasen — rulles tilbage hertil ved gem-fejl
  t.overskrift = (t.buf.overskrift || '').toUpperCase();
  t.tekst      = t.buf.tekst || '';
  t.buf        = { overskrift: t.overskrift, tekst: t.tekst };   // feltet viser den gemte (versal-)overskrift
  t.editMode   = !!keepOpen;
  t.savePending = true;
  rerenderTicker(i);
  try {
    await sbPatch('tickers?projekt_id=eq.' + aktivProjektId + '&slot=eq.' + (i + 1), { overskrift: t.overskrift, tekst: t.tekst });
    toast('Gemt ✓', 'ok');
    return true;
  } catch {
    toast('Fejl ved gem', 'err');
    // Gem fejlede: rul tilbage til databasen (så tickeren stadig er "ændret") og lad rettelsen stå åben med det
    // skrevne — GEM/dobbeltklik prøver igen. (Før så feltet "gemt" ud, og næste dobbeltklik lukkede bare.)
    Object.assign(t, _prev); t.editMode = true; t.savePending = false; rerenderTicker(i);
    return false;
  }
  finally { t.savePending = false; }
}

// ON AIR/BREAKING-knapperne + blokkens on-air-farve opdateres på stedet (ingen gentegning). Bruges, når en anden
// operatør skifter status, mens tickeren står åben for rettelse her (tekstfelterne må ikke rives væk).
function _tickerSyncHeader(i) {
  const t = tickers[i], block = document.getElementById('ticker-' + i);
  if (!t || !block) return;
  block.classList.toggle('on-air', !!(t.onAir && !t.breaking));
  block.classList.toggle('on-air-breaking', !!(t.onAir && t.breaking));
  const oa = block.querySelector('#toa-' + i), br = block.querySelector('#tbr-' + i);
  if (oa) oa.classList.toggle('active', !!t.onAir);
  if (br) br.classList.toggle('active', !!t.breaking);
}

