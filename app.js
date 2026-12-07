/* KatsuCurri — tracciatore di corsa (PWA, solo lato client) */
(function () {
  'use strict';

  var LS_KEY = 'katsucurri.v1';
  var LS_ACTIVE = 'katsucurri.active';
  var DEFAULTS = { targetPace: 360, voice: true, wake: true, theme: 'auto', runs: [] };

  var S = load();
  var nav = null;      // corsa in corso
  var pending = null;  // risultato da salvare
  var tick = null;
  var lastSplitCount = 0;

  /* ---------- storage ---------- */
  function load() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return JSON.parse(JSON.stringify(DEFAULTS));
      var d = JSON.parse(raw);
      var out = JSON.parse(JSON.stringify(DEFAULTS));
      ['targetPace', 'voice', 'wake', 'theme'].forEach(function (k) { if (d[k] !== undefined) out[k] = d[k]; });
      out.runs = Array.isArray(d.runs) ? d.runs : [];
      return out;
    } catch (e) { return JSON.parse(JSON.stringify(DEFAULTS)); }
  }
  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(S)); } catch (e) { toast('Spazio locale esaurito'); }
  }

  /* ---------- formattazione ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
  }
  function fmtPace(spk) {
    if (!isFinite(spk) || spk <= 0 || spk > 1800) return "--'--\"";
    var m = Math.floor(spk / 60), s = Math.round(spk % 60);
    if (s === 60) { m++; s = 0; }
    return m + "'" + pad(s) + '"';
  }
  function fmtPaceShort(spk) {
    if (!isFinite(spk) || spk <= 0) return '—';
    var m = Math.floor(spk / 60), s = Math.round(spk % 60);
    if (s === 60) { m++; s = 0; }
    return m + "'" + pad(s) + '"';
  }
  function parsePace(str) {
    if (!str) return null;
    var m = String(str).trim().replace(/[’'"\s]/g, ':').match(/^(\d{1,2}):?(\d{1,2})?$/);
    if (!m) return null;
    var min = parseInt(m[1], 10), sec = m[2] ? parseInt(m[2], 10) : 0;
    if (sec > 59) return null;
    var v = min * 60 + sec;
    return v >= 120 && v <= 1200 ? v : null;
  }
  function fmtKm(m) { return (m / 1000).toFixed(2).replace('.', ','); }
  function fmtDelta(sec) {
    if (!isFinite(sec)) return '—';
    var s = Math.round(sec);
    if (Math.abs(s) < 2) return 'in linea';
    return (s < 0 ? '−' : '+') + (Math.abs(s) >= 60
      ? Math.floor(Math.abs(s) / 60) + "'" + pad(Math.abs(s) % 60) + '"'
      : Math.abs(s) + '″');
  }
  function speakPace(spk) {
    var m = Math.floor(spk / 60), s = Math.round(spk % 60);
    var out = m + (m === 1 ? ' minuto' : ' minuti');
    if (s > 0) out += ' e ' + s + (s === 1 ? ' secondo' : ' secondi');
    return out;
  }
  function fmtDate(ts) {
    var d = new Date(ts);
    var giorni = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
    var mesi = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
    return giorni[d.getDay()] + ' ' + d.getDate() + ' ' + mesi[d.getMonth()] + ' · ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /* ---------- util ---------- */
  function $(id) { return document.getElementById(id); }
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function haversine(a, b) {
    var R = 6371000, toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad, dLon = (b.lon - a.lon) * toRad;
    var la1 = a.lat * toRad, la2 = b.lat * toRad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function vibrate(p) { if (navigator.vibrate) { try { navigator.vibrate(p); } catch (e) {} } }

  /* ---------- tema ---------- */
  function applyTheme() {
    var t = S.theme;
    if (t === 'auto') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    var meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#0f1318' : '#f7f5f1');
    document.querySelectorAll('#themeSeg button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-theme-opt') === S.theme);
    });
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { if (S.theme === 'auto') applyTheme(); });

  /* ---------- navigazione ---------- */
  function show(name) {
    document.querySelectorAll('.screen').forEach(function (s) { s.classList.remove('active'); });
    var el = $('screen-' + name); if (el) el.classList.add('active');
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('on', t.getAttribute('data-go') === name); });
    document.body.classList.toggle('running', name === 'run');
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('.tab').forEach(function (b) {
    b.addEventListener('click', function () {
      if (nav && nav.live) { if (!confirm('Corsa in corso. Vuoi uscire dalla schermata? La registrazione continua.')) return; }
      var g = b.getAttribute('data-go');
      show(g);
      if (g === 'home') renderHome();
      if (g === 'history') renderHistory();
      if (g === 'settings') renderSettings();
    });
  });

  /* ---------- HOME ---------- */
  function renderHome() {
    $('homeTarget').textContent = fmtPaceShort(S.targetPace);
    $('homeTargetFinish').textContent = fmtTime(S.targetPace * 10);
    $('runTarget').textContent = fmtPaceShort(S.targetPace);

    var runs = S.runs.slice().sort(function (a, b) { return b.start - a.start; });
    var km = runs.reduce(function (s, r) { return s + r.distance; }, 0) / 1000;
    var best = Math.min.apply(null, runs.map(function (r) { return r.avgPace; }).filter(function (x) { return x > 0; }));
    $('homeCount').textContent = runs.length;
    $('homeKm').textContent = km.toFixed(1).replace('.', ',') + ' km';
    $('homeBest').textContent = runs.length ? fmtPaceShort(best) : '—';

    var box = $('homeRecent');
    if (!runs.length) {
      box.innerHTML = '<div class="empty">Nessuna corsa ancora. Il primo giro è il più bello.</div>';
    } else {
      box.innerHTML = runs.slice(0, 3).map(function (r) {
        return '<div class="runitem" data-id="' + r.id + '">' +
          '<div class="d"><div class="t">' + fmtKm(r.distance) + ' km · ' + fmtPaceShort(r.avgPace) + '</div>' +
          '<div class="m">' + fmtDate(r.start) + ' · ' + fmtTime(r.duration) + '</div></div>' +
          '<span class="chev">›</span></div>';
      }).join('');
      box.querySelectorAll('.runitem').forEach(function (el) {
        el.addEventListener('click', function () { openRun(el.getAttribute('data-id')); });
      });
    }
    renderRecover();
  }

  function renderRecover() {
    var banner = $('recoverBanner');
    var raw = localStorage.getItem(LS_ACTIVE);
    if (!raw) { banner.style.display = 'none'; return; }
    var a; try { a = JSON.parse(raw); } catch (e) { banner.style.display = 'none'; return; }
    if (!a || !a.points || !a.points.length) { banner.style.display = 'none'; return; }
    banner.style.display = 'block';
    banner.className = 'banner';
    banner.innerHTML = '<div><b>Corsa non conclusa</b><br><span style="font-size:12.5px;color:var(--dim)">' +
      fmtDate(a.start) + ' · ' + fmtKm(a.distance) + ' km</span></div>' +
      '<div style="display:flex;gap:6px;flex:none"><button class="btn sm primary" id="recResume">Riprendi</button>' +
      '<button class="btn sm ghost" id="recDiscard">Scarta</button></div>';
    $('recResume').onclick = function () { resumeRun(a); };
    $('recDiscard').onclick = function () { localStorage.removeItem(LS_ACTIVE); renderRecover(); toast('Corsa scartata'); };
  }

  /* ---------- CORSA ---------- */
  function newNav() {
    return {
      live: false, paused: false, start: Date.now(), pauseStart: 0,
      elapsedBefore: 0, points: [], distance: 0, splits: [],
      last: null, watchId: null, wakeLock: null, lastSave: 0
    };
  }

  // secondi trascorsi, pause escluse
  function elapsed() {
    if (!nav) return 0;
    if (nav.paused) return nav.elapsedBefore;
    return nav.elapsedBefore + (Date.now() - nav.resumeAt) / 1000;
  }

  function startRun() {
    if (!navigator.geolocation) { toast('Questo browser non espone il GPS'); return; }
    if (!window.isSecureContext) { toast('Il GPS richiede HTTPS'); }
    nav = newNav();
    nav.resumeAt = Date.now();
    lastSplitCount = 0;
    show('run');
    resetRunUI();
    requestWake();
    nav.watchId = navigator.geolocation.watchPosition(onPos, onPosError, {
      enableHighAccuracy: true, maximumAge: 0, timeout: 20000
    });
    nav.live = true;
    tick = setInterval(onTick, 250);
    say('Corsa avviata. Passo target ' + speakPace(S.targetPace) + ' al chilometro.');
    vibrate(60);
  }

  function resetRunUI() {
    $('runTime').textContent = '0:00';
    $('runDistance').textContent = '0,00';
    $('runPace').textContent = "--'--\"";
    $('runAvg').textContent = "--'--\"";
    $('runDelta').textContent = '—';
    $('runDelta').className = 'delta';
    $('runProj').textContent = '—';
    $('runSplits').innerHTML = '<div class="empty" id="runSplitsEmpty">Il primo split al chilometro 1.</div>';
    $('pauseBtn').textContent = 'Pausa';
    $('gpsDot').className = 'dot warn';
    $('gpsText').textContent = 'GPS in avvio…';
  }

  function onPosError(err) {
    var dot = $('gpsDot'), txt = $('gpsText');
    if (!nav || !nav.live) return;
    dot.className = 'dot err';
    if (err.code === 1) txt.textContent = 'GPS negato: consenti la posizione';
    else if (err.code === 3) txt.textContent = 'GPS lento, cerco segnale…';
    else txt.textContent = 'GPS non disponibile';
  }

  function onPos(p) {
    if (!nav || !nav.live || nav.paused) return;
    var acc = p.coords.accuracy || 999;
    var cur = { lat: p.coords.latitude, lon: p.coords.longitude, t: p.timestamp || Date.now(), acc: acc };

    var dot = $('gpsDot'), txt = $('gpsText');
    if (acc <= 12) { dot.className = 'dot ok'; txt.textContent = 'GPS ottimo · ±' + Math.round(acc) + ' m'; }
    else if (acc <= 30) { dot.className = 'dot warn'; txt.textContent = 'GPS buono · ±' + Math.round(acc) + ' m'; }
    else { dot.className = 'dot err'; txt.textContent = 'Segnale debole · ±' + Math.round(acc) + ' m'; }

    if (acc > 35) return; // punto inutilizzabile

    var prev = nav.last;
    if (prev) {
      var d = haversine(prev, cur);
      var dt = Math.max(0.001, (cur.t - prev.t) / 1000);
      var speed = d / dt;
      // scarta i salti improbabili (oltre 8 m/s su tratte lunghe) e i micro-spostamenti da fermo
      if (d > 250 || (d > 30 && speed > 8)) return;
      if (d < 1.2) { nav.last = { lat: cur.lat, lon: cur.lon, t: cur.t }; return; }
      nav.distance += d;
      checkSplits(cur.t);
    }
    nav.last = cur;
    nav.points.push([+cur.lat.toFixed(6), +cur.lon.toFixed(6), Math.round(cur.t / 1000), Math.round(acc)]);
    if (Date.now() - nav.lastSave > 5000) persistActive();
  }

  function checkSplits(ts) {
    var kmIndex = nav.splits.length + 1;
    while (nav.distance >= kmIndex * 1000) {
      var prevDist = nav.splits.length ? nav.splits.length * 1000 : 0;
      // stima del tempo al passaggio esatto del km
      var el = elapsed();
      var frac = (kmIndex * 1000 - prevDist) / Math.max(1, nav.distance - prevDist);
      var prevElapsed = nav.splits.length ? nav.splits.reduce(function (s, x) { return s + x.sec; }, 0) : 0;
      var exact = prevElapsed + (el - prevElapsed) * frac;
      var sec = exact - prevElapsed;
      nav.splits.push({ km: kmIndex, sec: Math.round(sec), pace: sec });
      announceSplit(kmIndex, sec);
      kmIndex++;
    }
  }

  function announceSplit(km, sec) {
    var deltas = sec - S.targetPace;
    var txt = 'Chilometro ' + km + '. ' + speakPace(sec) + ' al chilometro. ';
    if (Math.abs(deltas) < 5) txt += 'In linea col target.';
    else if (deltas < 0) txt += 'Sei ' + speakPace(-deltas) + ' sotto il target.';
    else txt += 'Sei ' + speakPace(deltas) + ' sopra il target.';
    say(txt);
    vibrate([40, 60, 40]);
  }

  function currentPace() {
    if (!nav || nav.points.length < 3) return NaN;
    var now = Date.now();
    var win = nav.points.filter(function (p) { return p[2] * 1000 > now - 30000; });
    if (win.length < 2) win = nav.points.slice(-6);
    if (win.length < 2) return NaN;
    var d = 0;
    for (var i = 1; i < win.length; i++) {
      d += haversine({ lat: win[i - 1][0], lon: win[i - 1][1] }, { lat: win[i][0], lon: win[i][1] });
    }
    var dt = (win[win.length - 1][2] - win[0][2]);
    if (dt < 3 || d < 1) return NaN;
    return dt / (d / 1000);
  }

  function onTick() {
    if (!nav || !nav.live) return;
    var el = elapsed();
    $('runTime').textContent = fmtTime(el);
    $('runDistance').textContent = fmtKm(nav.distance);
    var cur = currentPace();
    $('runPace').textContent = fmtPace(cur);
    var avg = nav.distance > 60 ? el / (nav.distance / 1000) : NaN;
    $('runAvg').textContent = fmtPace(avg);
    if (isFinite(avg)) {
      var d = avg - S.targetPace;
      var el2 = $('runDelta');
      el2.textContent = fmtDelta(d);
      el2.className = 'delta ' + (Math.abs(d) < 5 ? '' : d < 0 ? 'good' : 'bad');
      $('runProj').textContent = fmtTime(avg * 10);
    }
    if (nav.splits.length && nav.splits.length !== lastSplitCount) {
      lastSplitCount = nav.splits.length;
      renderLiveSplits();
    }
  }

  function renderLiveSplits() {
    var box = $('runSplits');
    if (!nav.splits.length) { box.innerHTML = '<div class="empty">Il primo split al chilometro 1.</div>'; return; }
    var wOf = barWidth(nav.splits.map(function (s) { return s.sec; }));
    box.innerHTML = nav.splits.slice(-9).map(function (s) {
      var w = wOf(s.sec);
      var cls = Math.abs(s.sec - S.targetPace) < 5 ? '' : s.sec < S.targetPace ? 'good' : 'bad';
      return '<div class="split"><b>' + s.km + ' km</b><div class="bar"><i class="' + cls + '" style="width:' + w + '%"></i></div>' +
        '<span class="p">' + fmtPaceShort(s.sec) + '</span></div>';
    }).join('');
    box.scrollTop = box.scrollHeight;
  }

  function togglePause() {
    if (!nav || !nav.live) return;
    if (!nav.paused) {
      nav.elapsedBefore = elapsed();
      nav.paused = true;
      if (nav.watchId !== null) { navigator.geolocation.clearWatch(nav.watchId); nav.watchId = null; }
      $('pauseBtn').textContent = 'Riprendi';
      toast('In pausa'); persistActive();
    } else {
      nav.paused = false;
      nav.resumeAt = Date.now();
      nav.last = null;
      nav.watchId = navigator.geolocation.watchPosition(onPos, onPosError, {
        enableHighAccuracy: true, maximumAge: 0, timeout: 20000
      });
      $('pauseBtn').textContent = 'Pausa';
      toast('Ripreso');
    }
  }

  function stopRun() {
    if (!nav) return;
    if (!confirm('Terminare e salvare la corsa?')) return;
    nav.elapsedBefore = elapsed();
    nav.live = false;
    if (nav.watchId !== null) { try { navigator.geolocation.clearWatch(nav.watchId); } catch (e) {} }
    clearInterval(tick); tick = null;
    releaseWake();
    localStorage.removeItem(LS_ACTIVE);

    var duration = nav.elapsedBefore;
    var avg = nav.distance > 30 ? duration / (nav.distance / 1000) : 0;
    pending = {
      id: 'r' + Date.now(),
      start: nav.start,
      end: Date.now(),
      duration: Math.round(duration),
      distance: Math.round(nav.distance),
      avgPace: avg,
      targetPace: S.targetPace,
      splits: nav.splits,
      track: nav.points,
      note: ''
    };
    renderResult();
    show('result');
  }

  function persistActive() {
    if (!nav || !nav.live) return;
    try {
      localStorage.setItem(LS_ACTIVE, JSON.stringify({
        start: nav.start, points: nav.points, distance: nav.distance,
        splits: nav.splits, elapsedBefore: elapsed(), paused: nav.paused,
        resumeAt: nav.resumeAt, last: nav.last
      }));
      nav.lastSave = Date.now();
    } catch (e) {}
  }

  function resumeRun(a) {
    nav = newNav();
    nav.start = a.start; nav.points = a.points || []; nav.distance = a.distance || 0;
    nav.splits = a.splits || []; nav.elapsedBefore = a.elapsedBefore || 0;
    nav.paused = false; nav.resumeAt = Date.now(); nav.last = a.last || null;
    localStorage.removeItem(LS_ACTIVE);
    show('run'); resetRunUI();
    renderLiveSplits();
    lastSplitCount = nav.splits.length;
    nav.watchId = navigator.geolocation.watchPosition(onPos, onPosError, {
      enableHighAccuracy: true, maximumAge: 0, timeout: 20000
    });
    nav.live = true; tick = setInterval(onTick, 250); requestWake();
    toast('Corsa ripresa');
  }

  /* ---------- wake lock ---------- */
  function requestWake() {
    if (!S.wake || !('wakeLock' in navigator)) return;
    navigator.wakeLock.request('screen').then(function (l) {
      if (nav) nav.wakeLock = l;
    }).catch(function () {});
  }
  function releaseWake() {
    if (nav && nav.wakeLock) { try { nav.wakeLock.release(); } catch (e) {} nav.wakeLock = null; }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && nav && nav.live && !nav.paused) requestWake();
  });

  /* ---------- voce ---------- */
  function say(txt) {
    if (!S.voice || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(txt);
      u.lang = 'it-IT'; u.rate = 1.02; u.pitch = 1;
      var v = (speechSynthesis.getVoices() || []).filter(function (x) { return /it[-_]IT/i.test(x.lang); })[0];
      if (v) u.voice = v;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  /* ---------- RISULTATO ---------- */
  function renderResult() {
    if (!pending) return;
    var r = pending;
    $('resDistance').textContent = fmtKm(r.distance);
    $('resTime').textContent = fmtTime(r.duration);
    $('resPace').textContent = r.avgPace ? fmtPaceShort(r.avgPace) : '—';
    var d = r.avgPace ? r.avgPace - S.targetPace : NaN;
    var de = $('resDelta');
    de.textContent = isFinite(d) ? fmtDelta(d) : '—';
    de.className = 'delta ' + (!isFinite(d) || Math.abs(d) < 5 ? '' : d < 0 ? 'good' : 'bad');

    if (r.distance >= 800 && r.duration > 0) {
      var pred = r.duration * Math.pow(10000 / r.distance, 1.06);
      $('resRiegel').textContent = fmtTime(pred);
      $('resRiegelNote').innerHTML = 'Passo ' + fmtPaceShort(pred / 10) + '<br><span style="font-size:11.5px">su ' + fmtKm(r.distance) + ' km a ' + fmtPaceShort(r.avgPace) + '</span>';
    } else {
      $('resRiegel').textContent = '—';
      $('resRiegelNote').textContent = 'Servono almeno 800 m per una stima sensata.';
    }
    $('resSplits').innerHTML = r.splits.length ? splitMarkup(r.splits) : '<div class="empty">Nessuno split registrato.</div>';
    $('resNote').value = '';
  }

  // scala le barre degli split su una finestra stretta attorno ai valori reali
  function barWidth(vals) {
    var lo = Math.min.apply(null, vals.concat([S.targetPace])) - 12;
    var hi = Math.max.apply(null, vals.concat([S.targetPace])) + 12;
    if (hi - lo < 24) { lo -= 12; hi += 12; }
    return function (v) { return Math.max(18, Math.min(100, 20 + ((v - lo) / (hi - lo)) * 80)); };
  }

  function splitMarkup(splits) {
    var wOf = barWidth(splits.map(function (s) { return s.sec; }));
    return splits.map(function (s) {
      var w = wOf(s.sec);
      var cls = Math.abs(s.sec - S.targetPace) < 5 ? '' : s.sec < S.targetPace ? 'good' : 'bad';
      return '<div class="split"><b>' + s.km + '</b><div class="bar"><i class="' + cls + '" style="width:' + w + '%"></i></div>' +
        '<span class="p">' + fmtPaceShort(s.sec) + '</span></div>';
    }).join('');
  }

  function saveRun() {
    if (!pending) return;
    pending.note = $('resNote').value.trim();
    // alleggerisce il tracciato: un punto ogni ~4 s
    var thin = [], lastT = 0;
    pending.track.forEach(function (p) { if (p[2] - lastT >= 4) { thin.push(p); lastT = p[2]; } });
    if (pending.track.length && thin[thin.length - 1] !== pending.track[pending.track.length - 1]) thin.push(pending.track[pending.track.length - 1]);
    pending.track = thin;
    S.runs.push(pending);
    save();
    pending = null; nav = null;
    toast('Corsa salvata');
    show('home'); renderHome();
  }

  /* ---------- ARCHIVIO ---------- */
  var chartRange = 10;
  function renderHistory() {
    var runs = S.runs.slice().sort(function (a, b) { return b.start - a.start; });
    var km = runs.reduce(function (s, r) { return s + r.distance; }, 0) / 1000;
    var withPace = runs.filter(function (r) { return r.avgPace > 0; });
    $('hCount').textContent = runs.length;
    $('hKm').textContent = km.toFixed(1).replace('.', ',');
    $('hBest').textContent = withPace.length ? fmtPaceShort(Math.min.apply(null, withPace.map(function (r) { return r.avgPace; }))) : '—';

    var list = $('historyList');
    if (!runs.length) {
      list.innerHTML = '<div class="empty">Archivio vuoto. Corri la prima volta e torna qui.</div>';
    } else {
      list.innerHTML = runs.map(function (r) {
        var d = r.avgPace ? r.avgPace - (r.targetPace || S.targetPace) : NaN;
        return '<div class="runitem" data-id="' + r.id + '"><div class="d">' +
          '<div class="t">' + fmtKm(r.distance) + ' km · ' + fmtPaceShort(r.avgPace) + '</div>' +
          '<div class="m">' + fmtDate(r.start) + ' · ' + fmtTime(r.duration) +
          (isFinite(d) && Math.abs(d) >= 5 ? ' · <span style="color:' + (d < 0 ? 'var(--good)' : 'var(--bad)') + '">' + fmtDelta(d) + '</span>' : '') +
          '</div></div><span class="chev">›</span></div>';
      }).join('');
      list.querySelectorAll('.runitem').forEach(function (el) {
        el.addEventListener('click', function () { openRun(el.getAttribute('data-id')); });
      });
    }
    renderChart();
  }

  function renderChart() {
    var wrap = $('chartWrap');
    var runs = S.runs.slice().sort(function (a, b) { return a.start - b.start; })
      .filter(function (r) { return r.avgPace > 0; });
    if (chartRange) runs = runs.slice(-chartRange);
    if (runs.length < 2) {
      wrap.innerHTML = '<div class="empty">Servono almeno 2 corse per il grafico.</div>';
      return;
    }
    var w = 320, h = 150, pad = 26;
    var paces = runs.map(function (r) { return r.avgPace; });
    var lo = Math.min.apply(null, paces.concat([S.targetPace])) - 15;
    var hi = Math.max.apply(null, paces.concat([S.targetPace])) + 15;
    var x = function (i) { return pad + (i * (w - pad * 2)) / (runs.length - 1); };
    var y = function (p) { return h - pad - ((hi - p) / (hi - lo)) * (h - pad * 2); };
    var pts = runs.map(function (r, i) { return x(i).toFixed(1) + ',' + y(r.avgPace).toFixed(1); }).join(' ');
    var ty = y(S.targetPace).toFixed(1);
    var svg = '<svg class="chartsvg" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">' +
      '<line x1="0" y1="' + ty + '" x2="' + w + '" y2="' + ty + '" stroke="var(--accent)" stroke-width="1" stroke-dasharray="4 4" opacity=".7"/>' +
      '<polyline points="' + pts + '" fill="none" stroke="var(--txt)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
      runs.map(function (r, i) {
        var c = r.avgPace <= S.targetPace ? 'var(--good)' : 'var(--bad)';
        return '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(r.avgPace).toFixed(1) + '" r="3.6" fill="' + c + '"/>';
      }).join('') +
      '</svg>' +
      '<div style="display:flex;justify-content:space-between;font-size:11px;color:var(--dim);margin-top:6px">' +
      '<span>' + fmtDate(runs[0].start).split(' · ')[0] + '</span>' +
      '<span>linea tratteggiata = target ' + fmtPaceShort(S.targetPace) + '</span>' +
      '<span>' + fmtDate(runs[runs.length - 1].start).split(' · ')[0] + '</span></div>';
    wrap.innerHTML = svg;
  }

  document.querySelectorAll('[data-range]').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('[data-range]').forEach(function (x) { x.classList.remove('on'); });
      b.classList.add('on');
      chartRange = parseInt(b.getAttribute('data-range'), 10);
      renderChart();
    });
  });

  /* ---------- dettaglio corsa ---------- */
  function openRun(id) {
    var r = S.runs.filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    var d = r.avgPace ? r.avgPace - (r.targetPace || S.targetPace) : NaN;
    var body = '<h3>' + fmtKm(r.distance) + ' km · ' + fmtPaceShort(r.avgPace) + '</h3>' +
      '<div class="hint">' + fmtDate(r.start) + '</div><div class="divider"></div>' +
      '<div class="grid3">' +
      '<div class="stat"><div class="v mono">' + fmtTime(r.duration) + '</div><div class="k">Tempo</div></div>' +
      '<div class="stat"><div class="v mono" style="color:' + (!isFinite(d) ? '' : d < 0 ? 'var(--good)' : 'var(--bad)') + '">' + fmtDelta(d) + '</div><div class="k">vs target</div></div>' +
      '<div class="stat"><div class="v mono">' + fmtPaceShort(r.splits && r.splits.length ? Math.min.apply(null, r.splits.map(function (s) { return s.sec; })) : 0) + '</div><div class="k">Split migliore</div></div>' +
      '</div><div class="divider"></div>' +
      (r.splits && r.splits.length ? splitMarkup(r.splits) : '<div class="empty">Nessuno split.</div>') +
      (r.note ? '<div class="divider"></div><div class="hint" style="color:var(--txt)">' + escapeHtml(r.note) + '</div>' : '') +
      '<div class="divider"></div>' +
      '<div class="grid2"><button class="btn sm ghost" id="exGpx">GPX</button>' +
      '<button class="btn sm ghost" id="exRunCsv">CSV</button></div>' +
      '<div style="height:8px"></div>' +
      '<button class="btn sm danger" id="delRun" style="width:100%">Elimina corsa</button>' +
      '<div style="height:8px"></div>' +
      '<button class="btn sm ghost" id="closeDlg" style="width:100%">Chiudi</button>';
    var dlg = $('detailDlg');
    $('detailBody').innerHTML = body;
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    $('closeDlg').onclick = function () { dlg.close ? dlg.close() : dlg.removeAttribute('open'); };
    $('exGpx').onclick = function () { download(gpxFor(r), 'KatsuCurri ' + dateSlug(r.start) + '.gpx', 'application/gpx+xml'); };
    $('exRunCsv').onclick = function () { download(csvFor([r]), 'KatsuCurri ' + dateSlug(r.start) + '.csv', 'text/csv'); };
    $('delRun').onclick = function () {
      if (!confirm('Eliminare questa corsa?')) return;
      S.runs = S.runs.filter(function (x) { return x.id !== r.id; });
      save(); dlg.close ? dlg.close() : dlg.removeAttribute('open');
      renderHistory(); toast('Corsa eliminata');
    };
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function dateSlug(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function download(text, name, mime) {
    var blob = new Blob([text], { type: mime + ';charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  function iso(ts) { return new Date(ts).toISOString(); }
  function gpxFor(r) {
    var pts = (r.track || []).map(function (p) {
      return '<trkpt lat="' + p[0] + '" lon="' + p[1] + '"><time>' + iso(p[2] * 1000) + '</time></trkpt>';
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<gpx version="1.1" creator="KatsuCurri" xmlns="http://www.topografix.com/GPX/1/1">\n' +
      '<trk><name>' + dateSlug(r.start) + ' · ' + fmtKm(r.distance) + ' km</name><type>running</type><trkseg>' + pts + '</trkseg></trk>\n</gpx>';
  }
  function csvFor(runs) {
    var rows = [['data', 'distanza_km', 'durata_s', 'passo_medio_s_km', 'passo_target_s_km', 'split_km', 'split_s']];
    runs.forEach(function (r) {
      if (!r.splits || !r.splits.length) rows.push([iso(r.start), (r.distance / 1000).toFixed(2), r.duration, Math.round(r.avgPace), r.targetPace || S.targetPace, '', '']);
      else r.splits.forEach(function (s) {
        rows.push([iso(r.start), (r.distance / 1000).toFixed(2), r.duration, Math.round(r.avgPace), r.targetPace || S.targetPace, s.km, s.sec]);
      });
    });
    return rows.map(function (x) { return x.join(','); }).join('\n');
  }

  /* ---------- impostazioni ---------- */
  function renderSettings() {
    var t = $('setTarget');
    t.value = fmtPaceShort(S.targetPace);
    $('setFinish').textContent = fmtTime(S.targetPace * 10);
    $('swVoice').classList.toggle('on', S.voice);
    $('swWake').classList.toggle('on', S.wake);
    document.querySelectorAll('#themeSeg button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-theme-opt') === S.theme);
    });
    $('setRuns').textContent = S.runs.length;
    var bytes = new Blob([JSON.stringify(S)]).size;
    $('setSize').textContent = bytes > 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.round(bytes / 1024) + ' kB';
  }

  $('setTarget').addEventListener('change', function () {
    var v = parsePace(this.value);
    if (!v) { toast('Formato non valido, usa per esempio 6:00'); this.value = fmtPaceShort(S.targetPace); return; }
    S.targetPace = v; save(); this.value = fmtPaceShort(v);
    $('setFinish').textContent = fmtTime(v * 10);
    renderHome(); renderSettings(); toast('Target aggiornato: ' + fmtPaceShort(v) + '/km');
  });
  $('swVoice').addEventListener('click', function () {
    S.voice = !S.voice; save(); this.classList.toggle('on', S.voice);
    if (S.voice) say('Annunci vocali attivi.');
  });
  $('swWake').addEventListener('click', function () { S.wake = !S.wake; save(); this.classList.toggle('on', S.wake); });
  document.querySelectorAll('#themeSeg button').forEach(function (b) {
    b.addEventListener('click', function () { S.theme = b.getAttribute('data-theme-opt'); save(); applyTheme(); });
  });
  $('themeBtn').addEventListener('click', function () {
    var cur = document.documentElement.getAttribute('data-theme');
    S.theme = cur === 'dark' ? 'light' : 'dark'; save(); applyTheme();
  });

  $('exportCsv').addEventListener('click', function () {
    if (!S.runs.length) { toast('Nessuna corsa da esportare'); return; }
    download(csvFor(S.runs.slice().sort(function (a, b) { return a.start - b.start; })), 'KatsuCurri Archivio.csv', 'text/csv');
  });
  $('exportJson').addEventListener('click', function () {
    download(JSON.stringify({ app: 'KatsuCurri', version: 1, exported: new Date().toISOString(), settings: { targetPace: S.targetPace, voice: S.voice, wake: S.wake, theme: S.theme }, runs: S.runs }, null, 2),
      'KatsuCurri Backup.json', 'application/json');
  });
  $('importBtn').addEventListener('click', function () { $('importFile').click(); });
  $('importFile').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return;
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var d = JSON.parse(fr.result);
        var runs = Array.isArray(d) ? d : d.runs;
        if (!Array.isArray(runs)) throw 0;
        var known = {}; S.runs.forEach(function (r) { known[r.id] = 1; });
        var added = 0;
        runs.forEach(function (r) { if (r && r.id && !known[r.id]) { S.runs.push(r); added++; } });
        save(); renderSettings(); renderHistory();
        toast(added ? added + ' corse importate' : 'Nessuna corsa nuova');
      } catch (err) { toast('File non valido'); }
      e.target.value = '';
    };
    fr.readAsText(f);
  });
  $('clearBtn').addEventListener('click', function () {
    if (!confirm('Cancellare tutte le corse salvate? L\'operazione non si annulla.')) return;
    S.runs = []; save(); renderSettings(); renderHistory(); renderHome(); toast('Archivio cancellato');
  });

  /* ---------- pulsanti corsa ---------- */
  $('startBtn').addEventListener('click', startRun);
  $('pauseBtn').addEventListener('click', togglePause);
  $('stopBtn').addEventListener('click', stopRun);
  $('saveBtn').addEventListener('click', saveRun);
  $('discardBtn').addEventListener('click', function () {
    if (!confirm('Scartare questa corsa?')) return;
    pending = null; nav = null; show('home'); renderHome();
  });

  // evita la chiusura accidentale durante una corsa
  window.addEventListener('beforeunload', function (e) {
    if (nav && nav.live) { persistActive(); e.preventDefault(); e.returnValue = ''; }
  });

  /* ---------- avvio ---------- */
  applyTheme();
  renderHome();
  renderSettings();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('./sw.js').catch(function () {});
  }
  if (window.speechSynthesis) { try { speechSynthesis.getVoices(); } catch (e) {} }
})();
