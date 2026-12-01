// Seen · exterior simulator sync. The laptop (controls) publishes; the projector page (?mode=present) follows.
// Two channels at once:
//  · direct (BroadcastChannel) between windows on the SAME computer: no network, every frame, no lag. Always on.
//  · Firebase (rooms/{room}/ext/cfg + /live, ~15 Hz) for a projector driven by a different computer.
// The projection uses the direct channel whenever it is receiving on it, and Firebase only otherwise.
// Add &sync=local to the URL to skip Firebase entirely.
window.ExtSync = (function(){
  const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const q = new URLSearchParams(location.search);
  const room = (q.get('room') || 'booth').replace(/[^a-z0-9_-]/gi, '').toLowerCase() || 'booth';
  const present = q.get('mode') === 'present', localOnly = q.get('sync') === 'local';
  let fb = null, bc = null, fbMode = 'off', cfg = null, live = null, liveAt = 0, cfgN = 0, bcAt = 0, via = '';
  const statusCbs = []; const emit = () => statusCbs.forEach(cb => cb(api.mode));
  // direct channel, always
  try { bc = new BroadcastChannel('seen-ext-' + room);
    bc.onmessage = e => { const m = e.data || {};
      if (!present) { if (m.type === 'hello') lastCfgJson = ''; return; }
      bcAt = performance.now();
      if (m.type === 'cfg') { cfg = m.v; cfgN++; } if (m.type === 'live') { live = m.v; liveAt = bcAt; via = 'direct'; } };
    if (present) bc.postMessage({type: 'hello'});
  } catch (_) { bc = null; }
  const directFresh = () => performance.now() - bcAt < 600;
  async function connectFirebase(){
    const c = window.SEEN_FIREBASE; if (localOnly || !c || !c.databaseURL) { emit(); return; }
    try {
      const app = await import(FB + 'firebase-app.js'), d = await import(FB + 'firebase-database.js');
      const a = app.initializeApp(c, 'seen-ext'), db = d.getDatabase(a); fb = {d, db};
      d.onValue(d.ref(db, '.info/connected'), s => { fbMode = s.val() ? 'online' : 'offline'; emit(); });
      if (present) {
        d.onValue(d.ref(db, `rooms/${room}/ext/cfg`), s => { if (directFresh()) return; cfg = s.val(); cfgN++; });
        d.onValue(d.ref(db, `rooms/${room}/ext/live`), s => { if (directFresh()) return; live = s.val(); liveAt = performance.now(); via = 'firebase'; });
      }
    } catch (e) { console.warn('Firebase unavailable; same-computer sync only', e); fbMode = 'off'; emit(); }
  }
  let lastCfgJson = '', lastFbCfg = '', lastCfgAt = 0, lastFbLive = 0;
  function publish(getCfg, getLive){
    const now = performance.now(), v = getLive();
    if (bc) bc.postMessage({type: 'live', v});                                   // every frame, same computer
    if (fb && now - lastFbLive > 66) { lastFbLive = now; fb.d.set(fb.d.ref(fb.db, `rooms/${room}/ext/live`), v); }
    if (now - lastCfgAt > 250) { lastCfgAt = now; const c = getCfg(), j = JSON.stringify(c);
      if (j !== lastCfgJson) { lastCfgJson = j; if (bc) bc.postMessage({type: 'cfg', v: c}); }
      if (fb && j !== lastFbCfg) { lastFbCfg = j; fb.d.set(fb.d.ref(fb.db, `rooms/${room}/ext/cfg`), c); } }
  }
  connectFirebase();
  setInterval(emit, 1000);
  const api = { room, present, publish, onStatus: cb => { statusCbs.push(cb); cb(api.mode); },
    get mode(){ if (present && directFresh()) return 'direct'; if (fbMode === 'online') return present ? 'online' : 'online + same computer'; return bc ? 'same computer only' : fbMode; },
    get via(){ return via; }, get cfg(){ return cfg; }, get cfgN(){ return cfgN; }, get live(){ return live; }, get liveAt(){ return liveAt; } };
  return api;
})();
