// Seen · exterior simulator sync. The laptop (controls) publishes; the projector page (?mode=present) follows.
// Firebase Realtime Database when js/config.js has a config (rooms/{room}/ext/cfg and rooms/{room}/ext/live),
// otherwise BroadcastChannel, which connects windows on the same computer (e.g. laptop + projector as a 2nd screen).
window.ExtSync = (function(){
  const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const q = new URLSearchParams(location.search);
  const room = (q.get('room') || 'booth').replace(/[^a-z0-9_-]/gi, '').toLowerCase() || 'booth';
  const present = q.get('mode') === 'present';
  let fb = null, bc = null, mode = 'connecting', cfg = null, live = null, liveAt = 0, cfgN = 0;
  const statusCbs = [];
  const setMode = m => { mode = m; statusCbs.forEach(cb => cb(m)); };
  async function connect(){
    const c = window.SEEN_FIREBASE;
    if (c && c.databaseURL) {
      try {
        const app = await import(FB + 'firebase-app.js'), d = await import(FB + 'firebase-database.js');
        const a = app.initializeApp(c, 'seen-ext'), db = d.getDatabase(a); fb = {d, db};
        d.onValue(d.ref(db, '.info/connected'), s => setMode(s.val() ? 'online' : 'offline'));
        if (present) {
          d.onValue(d.ref(db, `rooms/${room}/ext/cfg`), s => { cfg = s.val(); cfgN++; });
          d.onValue(d.ref(db, `rooms/${room}/ext/live`), s => { live = s.val(); liveAt = performance.now(); });
        }
        return;
      } catch (e) { console.warn('Firebase unavailable, using this-computer mode', e); }
    }
    bc = new BroadcastChannel('seen-ext-' + room);
    bc.onmessage = e => { const m = e.data || {}; if (!present) { if (m.type === 'hello') lastCfgJson = ''; return; }
      if (m.type === 'cfg') { cfg = m.v; cfgN++; } if (m.type === 'live') { live = m.v; liveAt = performance.now(); } };
    setMode('local'); if (present) bc.postMessage({type: 'hello'});
  }
  let lastCfgJson = '', lastCfgAt = 0, lastLiveAt = 0;
  function publish(getCfg, getLive){
    const now = performance.now();
    if (now - lastLiveAt > 66) { lastLiveAt = now; const v = getLive();
      if (fb) fb.d.set(fb.d.ref(fb.db, `rooms/${room}/ext/live`), v); else if (bc) bc.postMessage({type: 'live', v}); }
    if (now - lastCfgAt > 250) { lastCfgAt = now; const v = getCfg(), j = JSON.stringify(v);
      if (j !== lastCfgJson) { lastCfgJson = j;
        if (fb) fb.d.set(fb.d.ref(fb.db, `rooms/${room}/ext/cfg`), v); else if (bc) bc.postMessage({type: 'cfg', v}); } }
  }
  connect();
  return { room, present, publish, onStatus: cb => { statusCbs.push(cb); cb(mode); },
    get mode(){ return mode; }, get cfg(){ return cfg; }, get cfgN(){ return cfgN; }, get live(){ return live; }, get liveAt(){ return liveAt; } };
})();
