// ── REALTIME ──────────────────────────────────────────────────
// sbClient defineret i js/auth.js

function applyKampRow(row) {
  if (row.projekt_id !== aktivProjektId) return;
  const i = row.slot - 1;
  if (i < 0 || i > 5) return;
  if (kampe[i].editMode || kampe[i].savePending) return;
  const prev = kampe[i];
  const data = {
    hold1Lang:   row.hold1_lang   || '', hold1Kort: row.hold1_kort || '',
    hold1Score:  row.hold1_score  || 0,  hold2Score: row.hold2_score || 0,
    hold2Kort:   row.hold2_kort   || '', hold2Lang: row.hold2_lang || '',
    kommentator: row.kommentator  || '', lokation: row.lokation || '',
    vmixcall:    row.vmixcall     || '', onAir: row.on_air === true,
    enetpulseId: row.enetpulse_id || null
  };
  const merged = { ...prev, ...data, editMode: false, collapsed: prev.collapsed, buf: prev.buf };
  if (prev.onAirPending) merged.onAir = prev.onAir;
  if (!data.enetpulseId && prev.enetpulseId) {
    merged.hold1PartFk = null;
    merged.hold2PartFk = null;
    merged.starttime = '';
  }
  const enetChanged = prev.enetpulseId !== data.enetpulseId;
  kampe[i] = merged;
  // On-air ændret fra et ANDET panel: vis/skjul komm-boks via master.
  // Lokale toggles håndteres i toggleOnAir — dér er prev.onAir allerede opdateret
  // optimistisk, så transitionen ikke kan ses her (data.onAir === prev.onAir).
  if (data.onAir !== prev.onAir) syncKommBoks(row.slot, data.onAir);
  rerender(i);
  if (enetChanged) fetchLiveMatches();
}

function applySubRow(row) {
  if (row.projekt_id !== aktivProjektId) return;
  const i = row.slot - 1;
  if (i < 0) return;                                   // intet øvre loft (TV kan have ubegrænsede pladser)
  while (subs.length <= i) subs.push(makeSub());       // pad for høje pladser fra en anden operatør (TV)
  if (subs[i].editMode || subs[i].savePending) return;
  subs[i] = { ...subs[i], navn: row.navn || '', titel: row.titel || '', side: row.side || 'venstre',
              navn_fri: !!row.navn_fri, titel_fri: !!row.titel_fri };   // "Som skrevet" (TV); false i Kampdag
  rerenderSub(i);
  if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
}

function applyVmixCallRow(row) {
  if (row.projekt_id !== aktivProjektId) return;
  const i = row.slot - 1;
  if (i < 0 || i > 7) return;
  if (vmixCalls[i].editMode || vmixCalls[i].savePending) return;
  vmixCalls[i] = { ...vmixCalls[i], navn: row.navn || '', titel: row.titel || '', link: row.link || '', side: row.side || 'venstre' };
  // TV: vMix Calls er rå link-felter i SUBS-fanen (ikke subs). Opdater kun link-feltet additivt; kampdag-
  // grenen nedenfor røres ikke (og kører aldrig i TV pga. early return).
  if (typeof projektType !== 'undefined' && projektType === 'tv') {
    if (typeof rerenderVmixLinkTV === 'function') rerenderVmixLinkTV(i);
    return;
  }
  rerenderVmixCall(i);
  if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
}

function applyTickerRow(row) {
  if (row.projekt_id !== aktivProjektId) return;
  const i = row.slot - 1;
  if (i < 0 || i > 19) return;
  if (tickers[i].editMode || tickers[i].savePending) {
    // Åben rettelse (eller gem i gang): tekstfelterne røres ikke — men ON AIR/BREAKING skal altid vise sandheden,
    // for en anden operatør kan tænde/slukke tickeren, mens den står åben her. Knapperne skiftes på stedet.
    const t = tickers[i];
    if (!t.onAirPending)    t.onAir    = row.on_air === true;
    if (!t.breakingPending) t.breaking = row.breaking === true;
    if (typeof _tickerSyncHeader === 'function') _tickerSyncHeader(i);
    return;
  }
  const prev = tickers[i];
  const merged = { ...prev, overskrift: row.overskrift || '', tekst: row.tekst || '',
    onAir: row.on_air === true, breaking: row.breaking === true };
  if (prev.onAirPending)    merged.onAir    = prev.onAir;
  if (prev.breakingPending) merged.breaking = prev.breaking;
  tickers[i] = merged;
  rerenderTicker(i);
}

// ── Genopretning efter netudfald ──────────────────────────────
// supabase-js genforbinder selv, men ændringer der skete MENS forbindelsen var nede, kommer aldrig som events.
// Kanalens status bruges derfor til (1) en offline-bjælke i panelet (kun panelet — aldrig on air) og (2) at hente
// data igen, når forbindelsen er tilbage. Genhentningen bruger de samme række-appliers som realtime, så rækker
// man er i gang med at redigere (editMode/savePending) ikke overskrives.
let _dbSubscribedOnce = false;
let _offlineTimer = null;

function _setOfflineBanner(show) {
  let el = document.getElementById('offlineBanner');
  if (show && !el) {
    el = document.createElement('div');
    el.id = 'offlineBanner';
    el.className = 'offline-banner';
    el.textContent = 'Forbindelse tabt — genopretter… Panelet viser måske ikke det aktuelle, og tryk når måske ikke frem.';
    document.body.appendChild(el);
  }
  if (el) el.style.display = show ? '' : 'none';
}

function _onDbChannelStatus(status) {
  if (status === 'SUBSCRIBED') {
    clearTimeout(_offlineTimer); _offlineTimer = null;
    _setOfflineBanner(false);
    if (_dbSubscribedOnce) _resyncAfterReconnect();   // første gang = normal start; senere = genforbundet
    _dbSubscribedOnce = true;
  } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
    // Vis først bjælken efter 2 s, så et kort blink ikke får den til at blinke.
    if (!_offlineTimer) _offlineTimer = setTimeout(() => { _offlineTimer = null; _setOfflineBanner(true); }, 2000);
  }
}

async function _resyncAfterReconnect() {
  if (!aktivProjektId) return;
  const isTv = typeof projektType !== 'undefined' && projektType === 'tv';
  const pf = 'projekt_id=eq.' + aktivProjektId;
  try {
    const [kampeRows, subsRows, vcRows, tkRows, stRows] = await Promise.all([
      sbGet('kampe?' + pf + '&order=slot.asc'),
      sbGet('subs?' + pf + '&order=slot.asc'),
      sbGet('vmix_calls?' + pf + '&order=slot.asc'),
      sbGet('tickers?' + pf + '&order=slot.asc'),
      sbGet('settings?' + pf + '&key=in.(active_sub,komm_master)&select=key,value'),
    ]);
    (kampeRows || []).forEach(applyKampRow);       // kalder også syncKommBoks hvis en kamp skiftede on air
    (subsRows  || []).forEach(applySubRow);
    (vcRows    || []).forEach(applyVmixCallRow);
    (tkRows    || []).forEach(applyTickerRow);
    (stRows    || []).forEach(r => {
      if (r.key === 'active_sub') { activeSubSlot = parseInt(r.value) || 0; subs.forEach((_, i) => rerenderSub(i)); }
      else if (r.key === 'komm_master') _kommPaaMode = (r.value === 'on');
    });
  } catch (e) { console.error('[genopretning] kunne ikke hente rækker igen:', e); }
  try { await refreshCredits(); } catch (e) { console.error('[genopretning] credits:', e); }
  try { await refreshGrafiktState(); } catch (e) { console.error('[genopretning] grafik-tilstand:', e); }   // renderer selv
  if (isTv) {
    try {
      await loadTvSubs();
      const _ae = document.activeElement;
      const _editingSub = _ae && document.getElementById('subsTvList')?.contains(_ae);
      if (!_editingSub && document.getElementById('tab-subs')?.classList.contains('active')) renderSubs();
    } catch (e) { console.error('[genopretning] subs:', e); }
    try { await loadAfviklingGrupper(); } catch (e) { console.error('[genopretning] afvikling:', e); }
    // Åbne bokse (og deres ugemte tekst) bevares af loadInfoBokse (_infoFletAabne) → spring kun over, mens man skriver
    // i INFO (samme regel som realtime). Før blev andres ændringer fra udfaldet ikke hentet, hvis en boks stod åben.
    const _ae2 = document.activeElement;
    const _editingInfo = _ae2 && document.getElementById('infoList')?.contains(_ae2);
    if (!_editingInfo) {
      try { await loadInfoBokse(); if (document.getElementById('tab-info')?.classList.contains('active')) renderInfo(); }
      catch (e) { console.error('[genopretning] info:', e); }
    }
    if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
  }
}

sbClient.channel('db-changes')
  .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'kampe' },
      p => applyKampRow(p.new))
  .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'subs' },
      p => applySubRow(p.new))
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'subs' },
      p => applySubRow(p.new))   // TV: nye høje sub-pladser (16+) oprettes ved INSERT. Kampdag inserter aldrig subs.
  .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'vmix_calls' },
      p => applyVmixCallRow(p.new))
  .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tickers' },
      p => applyTickerRow(p.new))
  .on('postgres_changes', { event: '*', schema: 'public', table: 'credits' },
      p => {
        // Kun eget projekt. (DELETE-payloads kan mangle projekt_id → så genindlæser vi for en sikkerheds skyld.)
        const r = (p && (p.new && p.new.projekt_id ? p.new : p.old)) || {};
        if (r.projekt_id && r.projekt_id !== aktivProjektId) return;
        refreshCredits();
      })
  .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' },
      p => {
        if (!p.new) return; // DELETE – ignorer
        // Kanalen modtager ALLE projekters settings. Uden dette filter ændrede et andet projekts triggere
        // (credits/lineup/active_sub/overlay_lag_order/komm_master/grafiktState) dette panels state.
        if (p.new.projekt_id !== aktivProjektId) return;
        if (p.new.key === 'credits_trigger') {
          creditsTriggerActive = p.new.value === 'in';
          updateCreditsSendBtn();
        } else if (p.new.key === 'lineup_trigger') {
          if (p.new.value === 'out') { lineupOnAirMatchId = null; updateLineupOnAirBars(); }
        } else if (p.new.key === 'active_sub') {
          activeSubSlot = parseInt(p.new.value) || 0;
          subs.forEach((_, i) => rerenderSub(i));
        } else if (p.new.key === 'overlay_lag_order') {
          const raw = p.new.value || '';
          overlayLagOrder = raw ? raw.split(',').map(s => s.trim()).filter(Boolean) : [...DEFAULT_LAG_ORDER];
          if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
          if (document.getElementById('tab-grafik-ops')?.classList.contains('active')) _debouncedRenderGrafikOps();
        } else if (p.new.key === 'credits_speed') {
          refreshCredits();
        } else if (p.new.key === 'komm_master') {
          _kommPaaMode = (p.new.value === 'on'); // hold master i sync på tværs af faner/paneler
        } else if (p.new.key === 'info_live') {
          // Delt info-afviklings-state (hvilken boks.side kører). Når Companion eller en anden operatør
          // stepper, følger panelets step-knap med her. Kun eget projekt.
          if (p.new.projekt_id === aktivProjektId) {
            grafiktState['_info_slot'] = p.new.value || '';
            if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
          }
        } else if (p.new.key === 'tv_subs') {
          // Dynamiske subs (KUN TV): synk aktive sub-pladser mellem operatører. Kampdag skriver den aldrig.
          if (p.new.projekt_id === aktivProjektId && typeof projektType !== 'undefined' && projektType === 'tv') {
            try {
              const v = JSON.parse(p.new.value || '[]');
              if (Array.isArray(v)) { tvSubs = v.filter(n => Number.isInteger(n) && n >= 1); if (typeof _tvSubsOk !== 'undefined') _tvSubsOk = true; }
            } catch {}
            if (typeof _ensureSubsPadded === 'function') _ensureSubsPadded();
            // AFVIKLING tæller kun pladserne i tv_subs → en slettet sub forsvinder også her med det samme.
            if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
            // Spring DOM-renderen over hvis brugeren er midt i at redigere en sub (fx lige efter ＋ Tilføj sub,
            // hvor ekkoet af mit eget tv_subs-gem ellers ville rive det fokuserede input væk). Data er synket ovenfor.
            const _ae = document.activeElement;
            const _editingSub = _ae && document.getElementById('subsTvList')?.contains(_ae);
            if (!_editingSub && document.getElementById('tab-subs')?.classList.contains('active') && typeof renderSubs === 'function') renderSubs();
          }
        } else if (/^tv_vmc_[1-8]$/.test(p.new.key)) {
          // TV's vMix Call-links (egne nøgler, KUN TV — se app-subs.js): opdatér feltet hos de andre operatører.
          if (typeof projektType !== 'undefined' && projektType === 'tv' && typeof tvVmcLinks !== 'undefined') {
            const i = parseInt(p.new.key.slice(7), 10) - 1;
            tvVmcLinks[i] = p.new.value || '';
            if (typeof rerenderVmixLinkTV === 'function') rerenderVmixLinkTV(i);
          }
        } else if (typeof p.new.key === 'string' && p.new.key.indexOf('afst:') === 0) {
          // Afstemning (KUN TV): navne/procenter/trin rettet i et andet panel → opdatér rækken. Kampdag skriver den aldrig.
          if (p.new.projekt_id === aktivProjektId && typeof projektType !== 'undefined' && projektType === 'tv' && typeof _afstSetFraDb === 'function') {
            _afstSetFraDb(p.new.key.slice(5), p.new.value);
            if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
          }
        } else if (typeof p.new.key === 'string' && p.new.key.indexOf('vind:') === 0) {
          // Vinder (KUN TV): overskrift/navn rettet i et andet panel → opdatér rækken. Kampdag skriver den aldrig.
          if (p.new.projekt_id === aktivProjektId && typeof projektType !== 'undefined' && projektType === 'tv' && typeof _vindSetFraDb === 'function') {
            _vindSetFraDb(p.new.key.slice(5), p.new.value);
            if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
          }
        } else if (p.new.key === 'afvikling_grupper') {
          // GRAFIK → Afvikling-grupper (KUN TV). Synk på tværs af operatører. Kampdag skriver den aldrig.
          if (p.new.projekt_id === aktivProjektId && typeof projektType !== 'undefined' && projektType === 'tv') {
            try { const v = JSON.parse(p.new.value || '[]'); if (Array.isArray(v)) afviklingGrupper = v; } catch {}
            if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
          }
        } else if (p.new.key === 'afvikling_pulje') {
          // GRAFIKKER-listen (KUN TV). Eksplicit, orderbar liste m. dubletter. Synk på tværs af operatører.
          if (p.new.projekt_id === aktivProjektId && typeof projektType !== 'undefined' && projektType === 'tv' && typeof afviklingPulje !== 'undefined') {
            try { const v = JSON.parse(p.new.value || '[]'); if (Array.isArray(v)) { afviklingPulje = v.filter(it => it && it.ref).map(it => ({ id: it.id || crypto.randomUUID(), ref: it.ref, mode: it.mode || '' })); if (typeof _afvNeedMigrate !== 'undefined') _afvNeedMigrate = false; } } catch {}
            if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
          }
        } else if (p.new.key === 'credits_start') {
          // Credits-nedtælling (KUN TV): et nyt rul er sat IN (her, i et andet panel, i en makro eller fra Companion)
          // → alle paneler tæller ned mod samme slut. Kampdag skriver den aldrig.
          if (typeof projektType !== 'undefined' && projektType === 'tv' && typeof _crParseStart === 'function') {
            creditsStart = _crParseStart(p.new.value);
            _crTickStart();
          }
        } else if (p.new.key === 'info_bokse') {
          // INFO synker på tværs af stationer: parse direkte fra event-payload (ingen DB-genhentning).
          // Spring over hvis den lokale operatør er midt i at redigere en info-boks (undgå at rive input væk).
          if (p.new.projekt_id === aktivProjektId) {
            const _ae = document.activeElement;
            const _editingInfo = _ae && document.getElementById('infoList')?.contains(_ae);
            if (!_editingInfo) {
              try {
                const v = JSON.parse(p.new.value || '[]');
                if (Array.isArray(v)) {
                  // Bevar transient edit-state pr. id: editMode gemmes ALDRIG i DB (strippes i saveInfoBokse),
                  // så et ekko af mit EGET gem (fx ved ＋ Tilføj info-boks) ville ellers rive en netop åbnet
                  // boks ud af edit-mode (flash edit→display) og kaste endnu-ugemte input væk. Behold derfor
                  // hele den lokale boks hvis den står i edit-mode; ellers tag remote-versionen.
                  // (Fælles regel med faneskift: _infoFletAabne i app-info.js — ugemt arbejde smides aldrig væk.)
                  infoBokse = _infoFletAabne(v);
                } else infoBokse = [];
              } catch {}
              if (typeof renderInfo === 'function' && document.getElementById('tab-info')?.classList.contains('active')) renderInfo();
              // Afviklingen (GRAFIK → INFO) skal også opdatere live hos andre brugere — som subs gør —
              // så en tilføjet/ændret info-boks straks optræder i rækken.
              if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
              if (document.getElementById('tab-grafik-ops')?.classList.contains('active')) _debouncedRenderGrafikOps();
            }
          }
        }
        // Opdater grafik-tab hvis det er åbent og en trigger-key, lt_slot eller score_breaking_trigger ændrer sig
        if (OVERLAY_GRAPHICS.some(g => g.triggerKey === p.new.key) || p.new.key === 'lt_slot' || p.new.key === 'score_breaking_trigger' || customGrafik.some(g => g.trigger_key === p.new.key) || KOMM_BOKSE.some(k => k.triggerKey === p.new.key) || BROADCAST_TRIGGER_KEYS.has(p.new.key)) {
          if (typeof _ahMark === 'function') _ahMark(p.new.key, p.new.value);   // IN fra Companion/andet panel: start nedtællingen
          grafiktState[p.new.key] = p.new.value;
          if (document.getElementById('tab-grafik')?.classList.contains('active')) _debouncedRenderGrafik();
          if (document.getElementById('tab-grafik-ops')?.classList.contains('active')) _debouncedRenderGrafikOps();
        }
      })
  .subscribe(_onDbChannelStatus);

