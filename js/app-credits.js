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
    creditsTriggerActive = triggerRow ? triggerRow.value === 'in' : false;
    if (lagRow && lagRow.value) {
      overlayLagOrder = lagRow.value.split(',').map(s => s.trim()).filter(Boolean);
    } else {
      overlayLagOrder = [...DEFAULT_LAG_ORDER];
    }
    const data = {
      items: creditsRaw.map(r => ({ row: r.id, side: r.side, orden: r.orden, titel: r.titel || '', navne: r.navne || '' })),
      speed: speedRow ? parseFloat(speedRow.value) : 30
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
  return ok;
}
let _crReopen = null;   // {row} / {side,orden,titel,navne}: kort der skal genåbnes efter GEM (saveCreditItem)

function renderCredits() {
  const container = document.getElementById('creditsList');
  if (!container) return;
  // Husk feltet man skriver i (og markøren): en gentegning (realtime fra andre, eget GEM) må ikke smide den ud.
  const _ae = document.activeElement;
  const _foc = (_ae && /^cr[tn]-/.test(_ae.id || '') && container.contains(_ae))
    ? { id: _ae.id, s: _ae.selectionStart, e: _ae.selectionEnd } : null;
  container.innerHTML = '';

  // Speed bar
  const speedBar = document.createElement('div');
  speedBar.className = 'credits-speed-bar';
  // TV-projekter: credits-grafikken (credits_band) er en 3-kol typewriter → slideren styrer her den
  // SAMLEDE varighed (start→slut, ca.). Kampdag: slideren er scroll-hastighed som hidtil.
  const _crIsTv = (typeof projektType !== 'undefined' && projektType === 'tv');
  const _crLabel = _crIsTv ? 'Samlet tid' : 'Hastighed';
  const _crMin = _crIsTv ? 5 : 10;
  const _crMax = _crIsTv ? 60 : 30;
  const _crStep = 1; // 1-sekunds-interval (både TV "samlet tid" og kampdag-hastighed)
  const _crSuffix = _crIsTv ? ' sek (ca.)' : ' sek';
  speedBar.innerHTML = `
    <span class="credits-speed-label">${_crLabel}</span>
    <input type="range" class="speed-slider" id="speedSlider" min="${_crMin}" max="${_crMax}" step="${_crStep}" value="${creditsData.speed}">
    <span class="credits-speed-val" id="speedVal">${creditsData.speed}${_crSuffix}</span>
    <button class="btn btn-save" id="saveSpeedBtn">GEM</button>
    <button class="btn btn-cancel" id="previewBtn" style="margin-left:auto;">▶ PREVIEW</button>
    <span class="credits-live-badge" id="creditsTriggerBadge"><span class="credits-live-dot"></span>LIVE</span>
    <div style="display:flex;align-items:center;gap:6px;background:#0d0d0d;border:1px solid #2e2e2e;border-radius:6px;padding:5px 10px;max-width:320px;overflow:hidden;">
      <span style="font-size:12px;color:#888;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;">https://vmix-control.vercel.app/credits.html?p=${aktivProjektId}</span>
      <button class="copy-btn icon-btn" id="creditsUrlCopy" title="Kopiér link">⎘</button>
    </div>`;
  container.appendChild(speedBar);
  updateCreditsSendBtn();
  speedBar.querySelector('#speedSlider').addEventListener('input', e => {
    creditsData.speed = parseInt(e.target.value);
    document.getElementById('speedVal').textContent = creditsData.speed + _crSuffix;
  });
  speedBar.querySelector('#saveSpeedBtn').addEventListener('click', async () => {
    try {
      await sbPatch('settings?projekt_id=eq.' + aktivProjektId + '&key=eq.credits_speed', { value: creditsData.speed.toString() });
      toast((_crIsTv ? 'Samlet tid gemt ✓' : 'Hastighed gemt ✓'), 'ok');
    } catch { toast('Fejl ved gem', 'err'); }
  });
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
