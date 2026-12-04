// ── CLOCK ─────────────────────────────────────────────────────
function tickClock() {
  const d   = new Date();
  const pad = n => String(n).padStart(2, '0');
  document.getElementById('clock').textContent =
    `${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
}
setInterval(tickClock, 1000);
tickClock();

// ── MUSIK ─────────────────────────────────────────────────────
const sange = ['sang1.mp3', 'sang2.mp3', 'sang3.mp3', 'sang4.mp3'];
const audio = new Audio();
let spillerNu = false;

function tilfældigSang() {
  return sange[Math.floor(Math.random() * sange.length)];
}

document.getElementById('playBtn').addEventListener('click', () => {
  if (spillerNu) {
    audio.pause();
    audio.currentTime = 0;
    spillerNu = false;
    document.getElementById('playBtn').textContent = '▶';
  } else {
    audio.src = tilfældigSang();
    audio.play();
    spillerNu = true;
    document.getElementById('playBtn').textContent = '⏹';
  }
});

audio.addEventListener('ended', () => {
  spillerNu = false;
  document.getElementById('playBtn').textContent = '▶';
});


// ── TOAST ─────────────────────────────────────────────────────
let toastTimer;
function toast(msg, type = '') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show ' + type;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
}

// ── CLIPBOARD ─────────────────────────────────────────────────
async function copyText(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast('Kopieret!', 'ok');
  } catch {
    toast('Kopiering fejlede', 'err');
  }
}

// ── FLASH SAVED ───────────────────────────────────────────────
function flashSaved(el, color = 'blue') {
  if (!el) return;
  const cls = 'flash-saved-' + color;
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

// ── TITLE CASE ────────────────────────────────────────────────
function toTitleCase(str) {
  return str.split(' ').map(w => w ? w[0].toUpperCase() + w.slice(1) : w).join(' ');
}
function titleCaseInput(el, buf, key) {
  el.addEventListener('blur', () => {
    const val = toTitleCase(el.value);
    el.value  = val;
    buf[key]  = val;
  });
}


// ── HTML ESCAPE ───────────────────────────────────────────────
function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ── FÆLLES RETTE-BETJENING (SUBS · INFO · TICKER · CREDITS) ───
// Som i afviklingen: klik = markér (orange kant) · dobbeltklik = åbn rettelse · dobbeltklik igen = gem (hvis
// noget er ændret) og luk. Klik/dobbeltklik i felter, knapper og labels ignoreres, så man kan skrive og
// markere tekst som normalt. CSS: [data-sel-group].selected (app.css).
const DBL_IGN = 'input, select, textarea, button, label';
const _selIds = {};   // gruppe → id på det markerede element (overlever re-render)
function wireSelectable(el, group, id) {
  el.dataset.selGroup = group;
  el.dataset.selId = id;
  if (_selIds[group] === id) el.classList.add('selected');
  el.addEventListener('click', e => {
    if (e.target.closest(DBL_IGN)) return;
    _selIds[group] = id;
    // Markér ud fra id (ikke selve elementet): en anden klik-handler kan netop have tegnet det forfra
    // (fx tickerens fold-klik på overskriftslinjen).
    document.querySelectorAll('[data-sel-group="' + group + '"]').forEach(x => x.classList.toggle('selected', x.dataset.selId === id));
  });
}
// o = { isOpen(), open(), isDirty(), save(), close(), ignore? } — save() skal selv lukke rettelsen (og lade
// den stå åben, hvis gem fejler). ignore = ekstra selector, hvor dobbeltklik ikke gør noget (fx en header).
function wireDblEdit(el, o) {
  el.title = o.isOpen() ? 'Dobbeltklik for at lukke (gemmer ændringer)' : 'Dobbeltklik for at rette';
  let busy = false;   // et ekstra dobbeltklik, mens gem kører, starter ikke et gem mere
  el.addEventListener('dblclick', async e => {
    if (busy) return;
    if (e.target.closest(DBL_IGN)) return;
    if (o.ignore && e.target.closest(o.ignore)) return;
    if (!o.isOpen()) { o.open(); return; }
    if (o.isDirty()) { busy = true; try { await o.save(); } finally { busy = false; } }
    else o.close();
  });
}

// "Som skrevet"-flueben (TV): vis feltet præcis som skrevet i grafikken (ellers VERSALER).
// attrs = attributter til selve checkboksen (id="…" / data-…="…").
function friCbHTML(attrs, on, label, tip) {
  return `<label class="sub-fri" title="${esc(tip)}"><input type="checkbox" ${attrs}${on ? ' checked' : ''}> ${label || 'Som skrevet'}</label>`;
}
// Sub-side: vælger (rettelse) og mærke (visning) — hvilken side grafikken vises i.
function sideSelectHTML(attrs, side) {
  const h = (side || 'venstre') === 'hojre';
  return `<select class="form-input afv-edit-sidevalg" ${attrs} title="Hvilken side grafikken vises i">
            <option value="venstre"${h ? '' : ' selected'}>Venstre side</option>
            <option value="hojre"${h ? ' selected' : ''}>Højre side</option>
          </select>`;
}
function sideTagHTML(side) {
  return `<span class="sub-side-tag" title="Side">${(side || 'venstre') === 'hojre' ? 'HØJRE' : 'VENSTRE'}</span>`;
}

