// ── PAPIRKURV (KUN TV) ────────────────────────────────────────────────────────────────────────────
// Slettede blokke i CREDITS, INFO og SUBS lægges i tabellen papirkurv (de seneste 7 dage, fælles for alle operatører)
// og kan gendannes — subs og info-bokse tilbage på deres pladser i AFVIKLING. Kampdag har ingen papirkurv: alle
// indgange er TV-gated (_pkTv), og Kampdags sletninger er uændrede.
// Tabellen har ingen anon-adgang → al trafik til den går med login (_pkFetch). sbGet læser som anon og kan IKKE bruges.
// Ingen realtime og ingen polling: listen hentes kun, når den åbnes, og efter Gendan.

const PK_DAGE = 7;
const PK_TYPER = { credit: ['credit'], info: ['info', 'info_alle'], subs: ['sub', 'subs_alle'] };
// UI-tilstand pr. fane (overlever gentegning af fanen): åben/lukket, hentede rækker, fejl og udfoldede "vis".
// tabt = rækker, der blev taget ud til gendannelse, men hverken kunne gendannes eller lægges tilbage (netudfald) —
// de holdes her og lægges tilbage ved næste hentning, så intet går tabt, så længe panelet er åbent.
const _pk = { aaben: {}, rows: {}, fejl: {}, vis: new Set(), travl: false, tabt: [] };

function _pkTv() { return typeof projektType !== 'undefined' && projektType === 'tv'; }
const _pkFlertal = (n, ental, flertal) => n + ' ' + (n === 1 ? ental : flertal);
function _pkGraense() { return new Date(Date.now() - PK_DAGE * 864e5).toISOString(); }
function _pkFaneFor(type) { return type === 'credit' ? 'credit' : (type === 'info' || type === 'info_alle') ? 'info' : 'subs'; }
const _pkKlon = x => JSON.parse(JSON.stringify(x));

// ── Netværk ──────────────────────────────────────────────────────────────────────────────────────
async function _pkFetch(path, opts) {
  opts = opts || {};
  const method = opts.method || 'GET';
  const res = await fetch(SB_URL + '/rest/v1/' + path, { method, headers: await sbWriteHeaders(opts.headers || {}), body: opts.body });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + method + ' ' + path.split('?')[0]);
  const txt = await res.text().catch(() => '');
  return txt ? JSON.parse(txt) : null;
}
async function _pkMig() { try { const s = await getSession(); return (s && s.user && s.user.email) || ''; } catch { return ''; } }

// Læg i papirkurven. Kaldes FØR selve sletningen. false = papirkurven kunne ikke nås, og brugeren valgte ikke at slette.
async function _pkLaeg(type, titel, data) {
  try {
    await _pkFetch('papirkurv', { method: 'POST', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ projekt_id: aktivProjektId, type, titel: titel || '', data, slettet_af: await _pkMig() }) });
    const fane = _pkFaneFor(type);
    if (_pk.aaben[fane]) _pkHent(fane);   // listen står åben → vis den nye post (ellers ingen trafik)
    return true;
  } catch (e) {
    console.error('[papirkurv] kunne ikke lægge i papirkurven:', e);
    return confirm('Papirkurven kan ikke nås — slet alligevel (kan ikke fortrydes)?');
  }
}
// Tag rækken ud af papirkurven (DELETE med svar). null = en anden har allerede gendannet den.
async function _pkTag(id) {
  const rows = await _pkFetch('papirkurv?id=eq.' + encodeURIComponent(id), { method: 'DELETE', headers: { Prefer: 'return=representation' } });
  return (Array.isArray(rows) && rows[0]) || null;
}
// Læg en udtaget række tilbage (samme id og tid). To forsøg; lykkes det ikke, holdes rækken i _pk.tabt.
async function _pkTilbage(row) {
  for (let forsoeg = 0; forsoeg < 2; forsoeg++) {
    try { await _pkFetch('papirkurv', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(row) }); return true; }
    catch (e) {
      if (/HTTP 409/.test(String(e && e.message))) return true;   // findes allerede (lagt tilbage i et tidligere forsøg)
      if (forsoeg === 0) await new Promise(r => setTimeout(r, 800));
      else console.error('[papirkurv] kunne ikke lægge rækken tilbage — holdes i panelet:', e, JSON.stringify(row));
    }
  }
  return false;
}
async function _pkTilbageTabte() {
  if (!_pk.tabt.length) return;   // intet at gøre (eller et andet forsøg er i gang) — browserens kopi røres ikke
  const tabte = _pk.tabt.splice(0);
  for (const row of tabte) if (!(await _pkTilbage(row))) _pk.tabt.push(row);
  if (_pk.tabt.length) _pkPlanlaegTilbage(); else { _pkTabtForsoeg = 0; _pkGemTabt(); }
}
// Tabte rækker gemmes også i browseren (overlever genindlæsning/lukning af panelet) og prøves lagt tilbage hvert 10. s
// og ved "online" — KUN mens der er en tabt række (ingen trafik i normal drift).
const _pkTabtNoegle = () => 'pk_tabt_' + aktivProjektId;
function _pkGemTabt() {
  try { if (_pk.tabt.length) localStorage.setItem(_pkTabtNoegle(), JSON.stringify(_pk.tabt)); else localStorage.removeItem(_pkTabtNoegle()); } catch {}
}
let _pkTabtTimer = null, _pkTabtForsoeg = 0;
function _pkPlanlaegTilbage() {
  _pkGemTabt();
  // Højst 60 forsøg (~10 min) i træk; derefter ved næste åbning af papirkurven (eller "online"/genindlæsning).
  if (!_pk.tabt.length || _pkTabtTimer || _pkTabtForsoeg >= 60) return;
  _pkTabtTimer = setTimeout(() => { _pkTabtTimer = null; _pkTabtForsoeg++; _pkTilbageTabte(); }, 10000);
}
(function _pkGenoptagTabte() {
  try {
    const v = JSON.parse(localStorage.getItem(_pkTabtNoegle()) || '[]');
    if (Array.isArray(v)) v.forEach(r => { if (r && r.id && !_pk.tabt.some(x => x.id === r.id)) _pk.tabt.push(r); });
  } catch {}
  if (_pk.tabt.length) _pkPlanlaegTilbage();
  try { addEventListener('online', () => { if (_pk.tabt.length) _pkTilbageTabte(); }); } catch {}
})();
// Flere settings-nøgler i ÉT bulk-upsert (sbUpsert kan kun én række). Blokken lægges først af kalderen.
async function _pkSettings(rows) {
  if (!rows.length) return;
  await _pkFetch('settings', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows.map(r => ({ projekt_id: aktivProjektId, key: r.key, value: r.value }))) });
}
function _pkSt(keys) { return sbGet('settings?select=key,value&key=in.(' + keys.join(',') + ')&projekt_id=eq.' + aktivProjektId); }

// Projektets grafikker i en kategori (trigger_key). customGrafik er kun hentet, hvis AFVIKLING/GRAFIK SETUP har været
// åben. streng = kast ved fejl (værnet må ikke tro, at intet er på skærmen, fordi listen ikke kunne hentes).
// udenAutoSkjul = spring grafikker med auto-skjul over: de står stadig 'in' i databasen, når de selv er gået ud.
async function _trigsForKategori(kat, streng, udenAutoSkjul) {
  const filt = gs => gs.filter(g => g.kategori === kat && !(udenAutoSkjul && Number(g.auto_hide_seconds) > 0)).map(g => g.trigger_key);
  if (typeof _afvSrcOk !== 'undefined' && _afvSrcOk.grafik && typeof customGrafik !== 'undefined') return filt(customGrafik);
  try { return filt(await sbGet('projekt_grafik?projekt_id=eq.' + aktivProjektId + '&kategori=eq.' + kat + '&select=trigger_key,kategori,auto_hide_seconds')); }
  catch (e) { if (streng) throw e; return []; }
}
const _pkSubTrigs = () => _trigsForKategori('sub');

// ── Værn: det, der er på skærmen (KUN TV) ─────────────────────────────────────────────────────────────
// Hvilken sub (kat 'sub') eller info-boks (kat 'info') er på skærmen LIGE NU — læst fra databasen ved handlingen, ikke
// panelets hukommelse. Sub: en sub-grafiks trigger ≠ 'out' + active_sub. Info: en info-grafiks trigger ≠ 'out' +
// boks-delen af info_live ("nr.side"). Grafikker med auto-skjul tæller ikke med (databasen siger 'in', også når de er
// gået ud). Giver nummeret eller null; kaster, hvis det ikke kan læses.
async function _paaSkaermen(kat) {
  if (!_pkTv()) return null;
  const trigs = await _trigsForKategori(kat, true, true);
  if (!trigs.length) return null;   // ingen grafik i kategorien → intet på skærmen (intet opslag)
  const noegle = kat === 'sub' ? 'active_sub' : 'info_live';
  const st = (await sbGet('settings?select=key,value&key=in.(' + trigs.concat([noegle]).map(encodeURIComponent).join(',') + ')&projekt_id=eq.' + aktivProjektId)) || [];
  const v = k => { const r = st.find(x => x.key === k); return r ? String(r.value || '') : ''; };
  if (!trigs.some(k => v(k) && v(k) !== 'out')) return null;
  return parseInt(v(noegle).split('.')[0], 10) || null;
}
// Lige før en sletning (efter brugerens bekræftelse): false (og en besked), hvis det, der slettes, er på skærmen.
// nr = null: "alle" (Ryd alt / Slet alle). Kan det ikke læses, spørges der.
async function _vaernSlet(kat, nr) {
  if (!_pkTv()) return true;
  let paa;
  try { paa = await _paaSkaermen(kat); }
  catch (e) {
    console.warn('[værn] kunne ikke læse, hvad der er på skærmen:', e);
    return confirm('Kan ikke se, om ' + (kat === 'sub' ? 'subben' : 'info-boksen') + ' er på skærmen — slet alligevel?');
  }
  if (paa == null || (nr != null && paa !== Number(nr))) return true;
  const navn = kat === 'sub' ? 'Sub' : 'Info';
  toast(nr == null ? (kat === 'sub' ? 'En sub' : 'En info-boks') + ' er på skærmen (' + navn + ' ' + paa + ') — tag den af først'
                   : navn + ' ' + paa + ' er på skærmen — tag den af først', 'err');
  return false;
}
// Nummeret på skærmen (til valg af nummer ved oprettelse/gendannelse). Kan det ikke læses: null (reglen uden værn).
async function _paaSkaermenNr(kat) { try { return await _paaSkaermen(kat); } catch { return null; } }

// ── Afviklingens placeringer ─────────────────────────────────────────────────────────────────────
// Afviklingen fra databasen. null = nøglen findes ikke (afviklingen aldrig åbnet) → den skrives ikke.
function _pkAfv(st) {
  const hent = key => {
    const r = (st || []).find(x => x.key === key); if (!r) return null;
    try { const v = JSON.parse(r.value || '[]'); return Array.isArray(v) ? v : null; } catch { return null; }
  };
  const pulje = hent('afvikling_pulje');
  return { grupper: hent('afvikling_grupper'), pulje: pulje ? pulje.filter(it => it && it.ref) : null };
}
// Hver forekomst af blokkens ref'er: liste, gruppe, plads, item og naboernes item-id (foer/efter).
function _pkPlaceringer(grupper, pulje, hit) {
  const ud = [];
  const tag = (liste, grpId, items) => (items || []).forEach((it, i) => {
    if (!it || !hit(String(it.ref || ''))) return;
    ud.push({ liste, grpId, index: i, item: _pkKlon(it),
      foer: i > 0 && items[i - 1] ? items[i - 1].id : null, efter: items[i + 1] ? items[i + 1].id : null });
  });
  (grupper || []).forEach(g => tag('gruppe', g.id, g.items));
  tag('pulje', null, pulje);
  return ud;
}
// Sæt placeringerne ind igen (ren funktion). Efter foer, ellers før efter, ellers på index. Gruppen væk → GRAFIKKER.
// Et item-id, der findes, springes over. Kopier af ref'en i GRAFIKKER med fremmed id (lagt der automatisk, mens blokken
// var væk) fjernes — kun når mindst én af vores placeringer står, så den eneste forekomst aldrig forsvinder.
function _pkIndsaet(grupper, pulje, placeringer, refMap) {
  const G = grupper ? _pkKlon(grupper) : null, P = pulje ? _pkKlon(pulje) : null;
  const map = refMap || (r => r);
  const findes = id => (P || []).some(it => it && it.id === id) || (G || []).some(g => g && (g.items || []).some(it => it && it.id === id));
  let gAendret = false, pAendret = false;
  const staar = new Set(), vores = new Set();
  (placeringer || []).forEach(pl => {
    const item = Object.assign({}, pl.item, { ref: map(String(pl.item.ref)) });
    vores.add(item.id);
    if (findes(item.id)) { staar.add(item.ref); return; }
    let liste = null, iGruppe = false;
    if (pl.liste === 'gruppe' && G) {
      const g = G.find(x => x && x.id === pl.grpId);
      if (g) { if (!Array.isArray(g.items)) g.items = []; liste = g.items; iGruppe = true; }
    }
    const flyttet = !liste && pl.liste === 'gruppe';    // gruppen er væk → nederst i GRAFIKKER (dens plads gælder ikke her)
    if (!liste) liste = P;
    if (!liste) return;
    let pos = flyttet ? liste.length : -1;
    if (pos < 0 && pl.foer) { const i = liste.findIndex(it => it && it.id === pl.foer); if (i >= 0) pos = i + 1; }
    if (pos < 0 && pl.efter) { const i = liste.findIndex(it => it && it.id === pl.efter); if (i >= 0) pos = i; }
    if (pos < 0) pos = Math.min(pl.index || 0, liste.length);
    liste.splice(pos, 0, item);
    if (iGruppe) gAendret = true; else pAendret = true;
    staar.add(item.ref);
  });
  if (P) {
    const n = P.length;
    for (let i = P.length - 1; i >= 0; i--) if (P[i] && staar.has(P[i].ref) && !vores.has(P[i].id)) P.splice(i, 1);
    if (P.length !== n) pAendret = true;
  }
  return { grupper: G, pulje: P, gAendret, pAendret };
}
function _pkAfvRaekker(res) {
  const r = [];
  if (res.gAendret && res.grupper) r.push({ key: 'afvikling_grupper', value: JSON.stringify(res.grupper) });
  if (res.pAendret && res.pulje) r.push({ key: 'afvikling_pulje', value: JSON.stringify(res.pulje) });
  return r;
}
// Panelets egen afvikling følger det skrevne (ellers kunne et senere gem fra hukommelsen skrive det gamle tilbage).
function _pkAfvLokalt(res) {
  if (typeof _afvSrcOk === 'undefined' || !_afvSrcOk.grupper) return;   // ikke hentet → hentes ved faneskift
  if (res.gAendret && res.grupper) afviklingGrupper = res.grupper;
  if (res.pAendret && res.pulje) afviklingPulje = res.pulje.map(it => ({ id: it.id || crypto.randomUUID(), ref: it.ref, mode: it.mode || '' }));
  if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
}
const _pkSlotAf = ref => ref.slice(ref.lastIndexOf(':') + 1);

// ── Sletning: læg i papirkurven (kaldes FØR sletningen; false = brugeren fortrød) ─────────────────────
async function _pkLaegCredit(item) {
  if (!_pkTv() || item.isNew) return true;
  if (!(item.titel || '').trim() && !(item.navne || '').trim()) return true;
  const side = (creditsData.items || []).filter(i => i.side === item.side && !i.isNew).sort((a, b) => a.orden - b.orden);
  const i = side.indexOf(item);
  return _pkLaeg('credit', item.titel || '', { side: item.side, orden: item.orden, titel: item.titel || '', navne: item.navne || '',
    foer: i > 0 ? side[i - 1].row : null, efter: i >= 0 && side[i + 1] ? side[i + 1].row : null });
}
function _pkInfoFyldt(b) {
  return !!(b && ((b.overskrift || '').trim() || (b.indhold || '').trim() || (Array.isArray(b.sider) && b.sider.some(x => (x || '').trim()))));
}
async function _pkLaegInfo(box) {
  if (!_pkTv() || !_pkInfoFyldt(box)) return true;
  // Boksens faste nummer følger med i boksen (_infoClean); afviklingens placeringer følger boks-id'et.
  let placeringer = [];
  try {
    const { grupper, pulje } = _pkAfv(await _pkSt(['afvikling_grupper', 'afvikling_pulje']));
    placeringer = _pkPlaceringer(grupper, pulje, ref => _pkSlotAf(ref) === String(box.id));
  } catch (e) { console.warn('[papirkurv] afvikling ikke hentet — boksen gemmes uden placeringer', e); }
  return _pkLaeg('info', box.overskrift || '', { box: _infoClean(box), placeringer });
}
// liste = præcis de bokse, der slettes (kalderens øjebliksbillede) — ellers panelets nuværende liste.
async function _pkLaegInfoAlle(liste) {
  if (!_pkTv()) return true;
  const bokse = (liste || infoBokse || []).filter(Boolean);
  if (!bokse.length) return true;
  const ids = new Set(bokse.map(b => String(b.id)));
  let placeringer = [];
  try {
    const { grupper, pulje } = _pkAfv(await _pkSt(['afvikling_grupper', 'afvikling_pulje']));
    placeringer = _pkPlaceringer(grupper, pulje, ref => ids.has(_pkSlotAf(ref)));
  } catch (e) { console.warn('[papirkurv] afvikling ikke hentet — boksene gemmes uden placeringer', e); }
  return _pkLaeg('info_alle', 'Slet alle · ' + _pkFlertal(bokse.length, 'info-boks', 'info-bokse'),
    { bokse: bokse.map(_infoClean), placeringer });
}
async function _pkSubPlaceringer(slots) {
  try {
    const [st, trigs] = await Promise.all([_pkSt(['afvikling_grupper', 'afvikling_pulje']), _pkSubTrigs()]);
    const refs = new Set(); slots.forEach(s => trigs.forEach(t => refs.add(t + ':' + s)));
    const { grupper, pulje } = _pkAfv(st);
    return _pkPlaceringer(grupper, pulje, ref => refs.has(ref));
  } catch (e) { console.warn('[papirkurv] afvikling ikke hentet — gemmes uden placeringer', e); return []; }
}
const _pkSubData = s => ({ navn: s.navn || '', titel: s.titel || '', side: s.side || 'venstre', navn_fri: !!s.navn_fri, titel_fri: !!s.titel_fri });
async function _pkLaegSub(slot, s) {
  if (!_pkTv() || !s || !((s.navn || '').trim() || (s.titel || '').trim())) return true;
  const d = Object.assign({ slot }, _pkSubData(s), { placeringer: await _pkSubPlaceringer([slot]) });
  return _pkLaeg('sub', 'Sub ' + slot + (d.navn ? ' · ' + d.navn : ''), d);
}
async function _pkLaegSubsAlle() {
  if (!_pkTv()) return true;
  // "Ryd alt" rydder ALLE sub-rækker i databasen → brug databasens pladsliste og rækker (panelets kan være forældet).
  // Kan databasen ikke nås, bruges det, panelet viser.
  let kilde, aktive;
  try {
    const [r, st] = await Promise.all([sbGet('subs?projekt_id=eq.' + aktivProjektId + '&select=slot,navn,titel,side,navn_fri,titel_fri&order=slot.asc'),
      _pkSt(['tv_subs'])]);
    kilde = r; aktive = new Set(_pkTvListe(st));
  } catch {
    kilde = subs.map((s, i) => Object.assign({ slot: i + 1 }, s));
    aktive = new Set(typeof tvSubs !== 'undefined' ? tvSubs : []);
  }
  const liste = (kilde || []).filter(r => aktive.has(r.slot) && ((r.navn || '').trim() || (r.titel || '').trim()))
    .map(r => Object.assign({ slot: r.slot }, _pkSubData(r)));
  const links = (typeof _tvVmcLink === 'function' ? [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ n: i + 1, link: _tvVmcLink(i) })) : []).filter(l => l.link);
  if (!liste.length && !links.length) return true;
  const placeringer = await _pkSubPlaceringer(liste.map(s => s.slot));
  const titel = 'Ryd alt · ' + _pkFlertal(liste.length, 'sub', 'subs')
    + (links.length ? ' + ' + _pkFlertal(links.length, 'vMix Call-link', 'vMix Call-links') : '');
  return _pkLaeg('subs_alle', titel, { subs: liste, links, placeringer });
}

// ── Gendannelse ──────────────────────────────────────────────────────────────────────────────────
function _pkInfoListe(st) {
  const r = (st || []).find(x => x.key === 'info_bokse');
  try { const v = r && r.value ? JSON.parse(r.value) : []; return Array.isArray(v) ? v.filter(b => b && b.id) : []; } catch { return []; }
}
// Boksens gamle nummer: dens faste nr — ældre poster (før faste numre) har intet nr, så bruges dens plads i den gamle
// rækkefølge (orden). null = ukendt.
function _pkInfoGammelNr(d, b) {
  if (b && _infoNrGyldig(b.nr)) return b.nr;
  const k = (d.orden || []).indexOf(b && b.id);
  return k >= 0 ? k + 1 : null;
}
function _pkInfoLokalt(ny, gendannet) {
  // En gendannet boks må ikke stå som "slettet" i panelets ventende gem (hvis selve sletningen fejlede) — ellers ville
  // næste GEM slette den igen. Kun de gendannede: andre bokses ventende sletninger røres ikke.
  if (typeof _infoDeleted !== 'undefined') gendannet.forEach(id => _infoDeleted.delete(id));
  infoBokse = _infoFletAabne(ny.map(b => Object.assign({}, b)));
  if (typeof renderInfo === 'function' && document.getElementById('tab-info')?.classList.contains('active')) renderInfo();
}
// Gendan med faste numre: hver boks får sit gamle nummer, hvis det er ledigt og ikke på skærmen — ellers laveste
// ledige. Ingen andre bokse skifter nummer. Afviklingens placeringer følger boks-id'et.
// Først dem, der kan få deres gamle nummer; så resten (så en flyttet boks aldrig tager en andens gamle nummer).
function _pkInfoTildel(d, mangler, remote, paa) {
  const brugt = new Set(remote.map(b => b.nr));
  const t = mangler.map(b => ({ b, gammel: _pkInfoGammelNr(d, b) }));
  t.forEach(x => { if (x.gammel && !brugt.has(x.gammel) && x.gammel !== paa) { x.nr = x.gammel; brugt.add(x.nr); } });
  t.forEach(x => { if (!x.nr) { x.nr = _infoLavesteNr(brugt, paa); brugt.add(x.nr); } });
  return t.map(x => ({ boks: Object.assign({}, x.b, { nr: x.nr }), nyt: x.nr !== x.gammel }));
}
async function _pkGendanInfoNr(row, bokse) {
  const d = row.data;
  const [st, paa] = await Promise.all([_pkSt(['info_bokse', 'afvikling_grupper', 'afvikling_pulje']), _paaSkaermenNr('info')]);
  const remote = _pkInfoListe(st);
  _infoNr(remote);   // gamle data uden numre: samme numre som panelet giver dem
  const findes = new Set(remote.map(b => b.id));
  const tildelt = _pkInfoTildel(d, bokse.filter(b => b && !findes.has(b.id)), remote, paa);
  let ny = null;
  if (tildelt.length) { ny = remote.concat(tildelt.map(x => x.boks)); _infoNr(ny); }
  const { grupper, pulje } = _pkAfv(st);
  const afv = _pkIndsaet(grupper, pulje, d.placeringer, null);
  await _pkSettings((ny ? [{ key: 'info_bokse', value: JSON.stringify(ny) }] : []).concat(_pkAfvRaekker(afv)));
  _pkInfoLokalt(ny || remote, bokse.map(b => b && b.id));   // også "findes allerede": en ventende lokal sletning annulleres
  _pkAfvLokalt(afv);
  return { ny, tildelt };
}
async function _pkGendanInfo(row) {
  const { ny, tildelt } = await _pkGendanInfoNr(row, [row.data.box]);
  if (!ny) return 'Findes allerede';
  return tildelt[0].nyt ? 'Gendannet som info ' + tildelt[0].boks.nr : 'Gendannet';
}
async function _pkGendanInfoAlle(row) {
  const { ny, tildelt } = await _pkGendanInfoNr(row, row.data.bokse || []);
  if (!ny) return 'Findes allerede';
  const flyttet = tildelt.filter(x => x.nyt).length;
  return flyttet ? 'Gendannet — ' + _pkFlertal(flyttet, 'info-boks', 'info-bokse') + ' fik nyt nummer' : 'Gendannet';
}
async function _pkGendanCredit(row) {
  const d = row.data;
  const kort = (await sbGet('credits?select=id,side,orden,titel,navne&projekt_id=eq.' + aktivProjektId + '&side=eq.' + encodeURIComponent(d.side)))
    .sort((a, b) => a.orden - b.orden);
  if (kort.some(k => (k.titel || '') === (d.titel || '') && (k.navne || '') === (d.navne || ''))) { await refreshCredits(); return 'Findes allerede'; }
  let idx = -1;
  if (d.foer != null) { const i = kort.findIndex(k => String(k.id) === String(d.foer)); if (i >= 0) idx = i + 1; }
  if (idx < 0 && d.efter != null) { const i = kort.findIndex(k => String(k.id) === String(d.efter)); if (i >= 0) idx = i; }
  if (idx < 0) idx = kort.filter(k => k.orden < d.orden).length;
  const prev = kort[idx - 1], next = kort[idx];
  let orden = Number(d.orden);
  if (!((!prev || prev.orden < orden) && (!next || orden < next.orden))) {
    // Den gamle orden passer ikke (kortene er flyttet imens) → nummerér siden som reorderCredits.
    await Promise.all(kort.map((k, j) => { const n = j < idx ? j + 1 : j + 2; return k.orden !== n ? sbPatch('credits?id=eq.' + k.id, { orden: n }) : null; }));
    orden = idx + 1;
  }
  await sbPost('credits', { side: d.side, orden, titel: d.titel || '', navne: d.navne || '', projekt_id: aktivProjektId });
  await refreshCredits();
  return 'Gendannet';
}
function _pkTvListe(st) {
  const r = (st || []).find(x => x.key === 'tv_subs');
  try { const v = r && r.value ? JSON.parse(r.value) : null; if (Array.isArray(v) && v.length) return v.filter(n => Number.isInteger(n) && n >= 1); } catch {}
  return Array.from({ length: 15 }, (_, i) => i + 1);
}
function _pkFyldt(raekker, slot) { const x = raekker.find(r => r.slot === slot); return !!(x && ((x.navn || '').trim() || (x.titel || '').trim())); }
function _pkSamme(raekker, slot, s) { const x = raekker.find(r => r.slot === slot); return !!(x && (x.navn || '') === (s.navn || '') && (x.titel || '') === (s.titel || '')); }
// Sub-rækken skrives som i saveSubRow: PATCH, og POST hvis ingen række blev ramt (sbUpsert fjerner slot).
async function _pkSkrivSub(slot, s) {
  const body = _pkSubData(s);
  const hit = await sbPatch('subs?projekt_id=eq.' + aktivProjektId + '&slot=eq.' + slot, body, true);
  if (Array.isArray(hit) && hit.length === 0) await sbPost('subs', Object.assign({ projekt_id: aktivProjektId, slot }, body));
  return body;
}
function _pkSubsLokalt(liste, skrevet) {
  tvSubs = liste.slice();
  _ensureSubsPadded();
  skrevet.forEach(({ slot, body }) => { const L = subs[slot - 1]; if (L && !L.editMode && !L.savePending) Object.assign(L, body); });
  if (typeof renderSubs === 'function' && document.getElementById('tab-subs')?.classList.contains('active')) renderSubs();
}
async function _pkGendanSub(row) {
  const d = row.data;
  const [st, raekker, paa] = await Promise.all([_pkSt(['tv_subs', 'afvikling_grupper', 'afvikling_pulje']),
    sbGet('subs?projekt_id=eq.' + aktivProjektId + '&select=slot,navn,titel'), _paaSkaermenNr('sub')]);
  const liste = _pkTvListe(st);
  // Gamle nummer, hvis det er ledigt og ikke på skærmen — ellers laveste ledige (aldrig nummeret på skærmen).
  const ledig = s => s !== paa && (!liste.includes(s) || !_pkFyldt(raekker, s) || _pkSamme(raekker, s, d));
  let plads = d.slot;
  if (!ledig(plads)) { plads = 1; while (!ledig(plads)) plads++; }
  const body = await _pkSkrivSub(plads, d);
  // Placeringerne er kun denne subs ref'er ("trig:plads") → ny plads = skift tallet efter sidste kolon.
  const refMap = plads === d.slot ? null : ref => ref.slice(0, ref.lastIndexOf(':') + 1) + plads;
  const { grupper, pulje } = _pkAfv(st);
  const afv = _pkIndsaet(grupper, pulje, d.placeringer, refMap);
  const nyListe = liste.includes(plads) ? liste : liste.concat([plads]);
  await _pkSettings((nyListe !== liste ? [{ key: 'tv_subs', value: JSON.stringify(nyListe) }] : []).concat(_pkAfvRaekker(afv)));
  _pkSubsLokalt(nyListe, [{ slot: plads, body }]);
  _pkAfvLokalt(afv);
  return plads === d.slot ? 'Gendannet' : 'Gendannet som sub ' + plads;
}
async function _pkGendanSubsAlle(row) {
  const d = row.data;
  const [st, raekker, paa] = await Promise.all([_pkSt(['tv_subs', ..._TV_VMC_KEYS, 'afvikling_grupper', 'afvikling_pulje']),
    sbGet('subs?projekt_id=eq.' + aktivProjektId + '&select=slot,navn,titel'), _paaSkaermenNr('sub')]);
  const liste = _pkTvListe(st);
  // Hver sub tilbage på sit nummer, hvis det er tomt (og ikke på skærmen). Er det udfyldt igen, får indholdet laveste
  // ledige nummer i stedet, så intet går tabt — dem på eget nummer vælges først, så ingen tager en andens.
  const valgt = [], flyt = [];
  (d.subs || []).forEach(s => ((s.slot === paa || (liste.includes(s.slot) && _pkFyldt(raekker, s.slot) && !_pkSamme(raekker, s.slot, s))) ? flyt : valgt).push(s));
  const reserveret = new Set(valgt.map(s => s.slot));
  const fri = n => n !== paa && !reserveret.has(n) && (!liste.includes(n) || !_pkFyldt(raekker, n));
  const flyttet = flyt.map(s => { let n = 1; while (!fri(n)) n++; reserveret.add(n); return Object.assign({}, s, { slot: n }); });
  const skrevet = await Promise.all(valgt.concat(flyttet).map(async s => ({ slot: s.slot, body: await _pkSkrivSub(s.slot, s) })));
  // Links kun, hvor feltet stadig er tomt (mangler nøglen, gælder tabellens link som i SUBS-fanen).
  const linkRaekker = (d.links || []).filter(l => {
    const r = st.find(x => x.key === _TV_VMC_KEYS[l.n - 1]);
    return !(r ? (r.value || '') : ((vmixCalls[l.n - 1] && vmixCalls[l.n - 1].link) || ''));
  }).map(l => ({ key: _TV_VMC_KEYS[l.n - 1], value: l.link }));
  const nyListe = liste.concat(valgt.concat(flyttet).map(s => s.slot).filter(s => !liste.includes(s)));
  const gendannet = new Set(valgt.map(s => String(s.slot)));
  const { grupper, pulje } = _pkAfv(st);
  const afv = _pkIndsaet(grupper, pulje, (d.placeringer || []).filter(p => gendannet.has(_pkSlotAf(String(p.item.ref)))), null);
  await _pkSettings(linkRaekker.concat(nyListe.length !== liste.length ? [{ key: 'tv_subs', value: JSON.stringify(nyListe) }] : [], _pkAfvRaekker(afv)));
  linkRaekker.forEach(r => { tvVmcLinks[_TV_VMC_KEYS.indexOf(r.key)] = r.value; });
  _pkSubsLokalt(nyListe, skrevet);
  _pkAfvLokalt(afv);
  // De flyttede kommer nederst i GRAFIKKER (deres gruppeplads bruges af det nye indhold).
  return flyttet.length ? 'Gendannet — ' + _pkFlertal(flyttet.length, 'sub', 'subs') + ' fik nyt nummer' : 'Gendannet';
}
const _PK_GENDAN = { credit: _pkGendanCredit, info: _pkGendanInfo, info_alle: _pkGendanInfoAlle, sub: _pkGendanSub, subs_alle: _pkGendanSubsAlle };

async function _pkGendan(id, fane) {
  if (_pk.travl) return;
  _pk.travl = true;
  try {
    const kopi = (_pk.rows[fane] || []).find(r => r.id === id) || null;   // listens kopi af rækken
    let row;
    try { row = await _pkTag(id); }
    catch (e) {
      // Uvist, om serveren nåede at tage rækken (svaret kom ikke frem): læg listens kopi tilbage. Findes rækken stadig,
      // afviser databasen dobbelten (409 = intet sker); ellers er den tilbage i papirkurven.
      console.error('[papirkurv]', e);
      if (kopi) { _pk.tabt.push(kopi); _pkPlanlaegTilbage(); }
      toast('Kunne ikke gendanne', 'err'); return;
    }
    if (!row) { toast('Allerede gendannet', 'ok'); return; }
    try { toast(await _PK_GENDAN[row.type](row), 'ok'); }
    catch (e) {
      console.error('[papirkurv] gendannelse fejlede:', e);
      if (await _pkTilbage(row)) toast('Kunne ikke gendanne — ligger stadig i papirkurven', 'err');
      else {
        _pk.tabt.push(row); _pkPlanlaegTilbage();   // gemmes i browseren og lægges tilbage, når forbindelsen er der
        toast('Kunne ikke gendanne — prøv igen, når forbindelsen er tilbage', 'err');
      }
    }
  } finally {
    _pk.travl = false;
    await _pkHent(fane);
  }
}
// Faste numre: intet placeringsvalg — hver blok kommer tilbage på sit gamle nummer (ellers laveste ledige).
async function _pkKlikGendan(id, fane) {
  if (_pk.travl) return;
  if (!(_pk.rows[fane] || []).some(r => r.id === id)) return;
  return _pkGendan(id, fane);
}

// ── Visning: liste under knappen ─────────────────────────────────────────────────────────────────
async function _pkHent(fane) {
  _pk.fejl[fane] = false;
  if (_pk.tabt.length) await _pkTilbageTabte();   // rækker fra en gendannelse, der fejlede under et netudfald
  try {
    const g = encodeURIComponent(_pkGraense());
    _pkFetch('papirkurv?projekt_id=eq.' + aktivProjektId + '&slettet_at=lt.' + g, { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
      .catch(() => {});   // rydder poster over 7 dage (stille)
    _pk.rows[fane] = (await _pkFetch('papirkurv?projekt_id=eq.' + aktivProjektId + '&type=in.(' + PK_TYPER[fane].join(',') + ')&slettet_at=gte.' + g + '&order=slettet_at.desc&limit=200&select=*')) || [];
  } catch (e) { console.error('[papirkurv] kunne ikke hente:', e); _pk.fejl[fane] = true; _pk.rows[fane] = []; }
  _pkRender(fane);
}
function _pkToggle(fane) {
  _pk.aaben[fane] = !_pk.aaben[fane];
  if (_pk.aaben[fane]) { _pk.rows[fane] = null; _pkHent(fane); }
  _pkRender(fane);
}
function _pkKnapHTML(fane, stil) {
  if (!_pkTv()) return '';
  return `<button class="btn btn-cancel" data-pk-knap="${fane}"${stil ? ` style="${stil}"` : ''}>🗑 Papirkurv ${_pk.aaben[fane] ? '▴' : '▾'}</button>`;
}
function _pkListeHTML(fane) {
  if (!_pkTv()) return '';
  return `<div class="pk-liste" data-pk-liste="${fane}"${_pk.aaben[fane] ? '' : ' style="display:none"'}>${_pk.aaben[fane] ? _pkIndhold(fane) : ''}</div>`;
}
function _pkRender(fane) {
  document.querySelectorAll('[data-pk-knap="' + fane + '"]').forEach(b => { b.textContent = '🗑 Papirkurv ' + (_pk.aaben[fane] ? '▴' : '▾'); });
  document.querySelectorAll('[data-pk-liste="' + fane + '"]').forEach(el => {
    el.style.display = _pk.aaben[fane] ? '' : 'none';
    el.innerHTML = _pk.aaben[fane] ? _pkIndhold(fane) : '';
  });
}
// Klik i papirkurven (delegeret på fanens faste container, så det overlever gentegning). Bindes én gang pr. container.
function _pkBind(container, fane) {
  if (!container || container.__pkBound) return;
  container.__pkBound = true;
  container.addEventListener('click', e => {
    const t = e.target && e.target.closest ? e.target.closest('[data-pk-knap],[data-pk-gendan],[data-pk-vis]') : null;
    if (!t) return;
    // Slip fokus: INFO-realtime springer opdateringer over, mens fokus står i #infoList (antaget "man skriver") — en
    // knap, der beholdt fokus efter klik (Chrome/Edge), ville ellers stoppe andres ændringer i at blive vist.
    if (typeof t.blur === 'function') t.blur();
    if (t.dataset.pkKnap) _pkToggle(fane);
    else if (t.dataset.pkGendan) _pkKlikGendan(t.dataset.pkGendan, fane);
    else if (t.dataset.pkVis) { const id = t.dataset.pkVis; if (_pk.vis.has(id)) _pk.vis.delete(id); else _pk.vis.add(id); _pkRender(fane); }
  });
}

function _pkIndhold(fane) {
  const hoved = `<div class="credits-speed-label pk-hoved">Papirkurv — slettet de seneste ${PK_DAGE} dage</div>`;
  if (_pk.fejl[fane]) return hoved + '<div class="pk-tom">Kunne ikke hente papirkurven</div>';
  const rows = _pk.rows[fane];
  if (!rows) return hoved + '<div class="pk-tom">Henter …</div>';
  if (!rows.length) return hoved + '<div class="pk-tom">Papirkurven er tom</div>';
  return hoved + rows.map(_pkPostHTML).join('');
}
function _pkHvem(email) { const s = String(email || ''); return s ? s.split('@')[0] : 'ukendt'; }
function _pkTid(iso) {
  const d = new Date(iso); if (isNaN(d)) return '';
  const kl = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const dag = x => x.toDateString();
  if (dag(d) === dag(new Date())) return 'i dag ' + kl;
  if (dag(d) === dag(new Date(Date.now() - 864e5))) return 'i går ' + kl;
  return d.getDate() + '. ' + ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'][d.getMonth()] + ' ' + kl;
}
function _pkPostHTML(r) {
  const id = esc(r.id);
  return `<div class="pk-post">
    <div class="pk-kort">${_pkKortHTML(r)}</div>
    <div class="pk-meta"><span>slettet af ${esc(_pkHvem(r.slettet_af))} · ${esc(_pkTid(r.slettet_at))}</span>
      <button class="btn btn-save" data-pk-gendan="${id}">↺ Gendan</button></div>
  </div>`;
}
const _pkNavne = t => String(t || '').split(/[\n,]/).map(n => n.trim()).filter(Boolean);
function _pkInfoKort(b) {
  const sider = (Array.isArray(b.sider) && b.sider.length) ? b.sider : [b.indhold || ''];
  const n = sider.filter((s, i) => i === 0 || (s || '').trim()).length;
  const tekst = String(sider[0] || '').trim();
  return `<div class="ticker-block pk-dim"><div class="pk-info">
    <span class="pk-info-titel">${esc(b.overskrift || '(uden overskrift)')}</span>
    <span class="pk-info-tekst">${esc(tekst.length > 90 ? tekst.slice(0, 90) + '…' : tekst)}${n > 1 ? ' · ' + n + ' sider' : ''}</span>
  </div></div>`;
}
function _pkKortHTML(r) {
  const d = r.data || {};
  const vis = _pk.vis.has(r.id);
  const visKnap = `<button class="btn btn-cancel" data-pk-vis="${esc(r.id)}">${vis ? 'Skjul' : 'Vis'}</button>`;
  if (r.type === 'credit') return `<div class="credit-card pk-dim"><div class="credit-card-titel">${esc(d.titel || '')}</div>
    <div class="credit-card-navne">${_pkNavne(d.navne).map(esc).join('<br>')}</div></div>`;
  if (r.type === 'info') return _pkInfoKort(d.box || {});
  if (r.type === 'sub') return `<div class="sub-row pk-dim">${_subHeadHTML(d.slot, d.navn, d.titel, d.side)}</div>`;
  if (r.type === 'info_alle') return `<div class="pk-samlet"><span>${esc(r.titel || 'Slet alle')}</span>${visKnap}</div>`
    + (vis ? (d.bokse || []).map(_pkInfoKort).join('') : '');
  if (r.type === 'subs_alle') return `<div class="pk-samlet"><span>${esc(r.titel || 'Ryd alt')}</span>${visKnap}</div>`
    + (vis ? (d.subs || []).map(s => `<div class="sub-row pk-dim">${_subHeadHTML(s.slot, s.navn, s.titel, s.side)}</div>`).join('')
      + (d.links || []).map(l => `<div class="pk-link pk-dim">vMix Call ${l.n} · ${esc(l.link)}</div>`).join('') : '');
  return '';
}
