// Seen · one renderer per physical screen, all driven by the same simulation (core.js) and session (sync.js).
const SESSION_DEFAULT = {preset:'alongside', epoch:0, paused:true, pausedAt:0, overrides:[], spawns:[], drive:'script', route:'L', env:'day', enc:'seen', icons:'on', cluster:'2d', sndIn:true, sndOut:false, fov:90, rev:0};
const arr = o => Array.isArray(o) ? o : (o ? Object.values(o) : []);
const isLive = () => SESSION.drive === 'live';

// ---------- session → simulation ----------
let simKey = null;
function applySession(st){
  SESSION = Object.assign({}, SESSION_DEFAULT, st || {});
  SESSION.overrides = arr(SESSION.overrides); SESSION.spawns = arr(SESSION.spawns);
  opts.env = SESSION.env; opts.enc = SESSION.enc; opts.icons = SESSION.icons || 'on'; opts.cluster = SESSION.cluster || '2d';
}
function simTarget(){ return SESSION.paused ? (SESSION.pausedAt || 0) : Math.max(0, (Sync.now() - SESSION.epoch) / 1000); }
// Scripted: every screen replays the same deterministic run. Live: the windscreen computer simulates with the
// wheel inputs and broadcasts; every other screen follows that broadcast (live.js).
function advanceSim(){
  const live = isLive(), host = live && !!window.__seenLiveHost;
  LIVEIN.on = host; LIVEHOST = host;
  if (live && !host) { followLive(); return; }
  if (host) { applyRemoteFlips(); readInputs(); autoFixPedals(1 / 60); hostAdvance(); return; }
  const target = simTarget();
  const key = live ? [SESSION.preset, SESSION.epoch, SESSION.rev, 'live'].join('|')
                   : [SESSION.preset, SESSION.epoch, SESSION.paused, SESSION.pausedAt, JSON.stringify(SESSION.overrides), JSON.stringify(SESSION.spawns), SESSION.rev].join('|');
  if (key !== simKey || !S || S.t > target + 0.05) { const changed = key !== simKey; simKey = key; opts.auto = true; load(SESSION.preset); if (changed && window.onSeenReset) window.onSeenReset(); }
  SILENT = (target - S.t) > 0.4; let n = 0;
  while (S.t + 1/120 < target && n < 4000) { step(1/60); n++; }
  SILENT = false;
  if (host) maybePublish();
}

// Participant drives: the windscreen computer runs on its own clock. The drive starts when the driver presses
// the accelerator; the wizard can pause, and Restart / a new scenario resets it.
let hostT = 0, hostAcc = 0;
function hostAdvance(){
  const key = [SESSION.preset, SESSION.epoch, SESSION.rev, 'live'].join('|'), now = performance.now();
  if (key !== simKey || !S) { simKey = key; opts.auto = true; load(SESSION.preset); S.started = false; hostAcc = 0; if (window.onSeenReset) window.onSeenReset(); }
  let dt = Math.min(0.1, (now - (hostT || now)) / 1000); hostT = now;
  if (SESSION.paused) dt = 0;
  else if (!S.started) { if (LIVEIN.gas > 0.12) { S.started = true; pushLog('Driver pressed the accelerator · drive started'); } else dt = 0; }
  hostAcc += dt; let n = 0; while (hostAcc >= 1/60 && n < 10) { step(1/60); hostAcc -= 1/60; n++; } if (n >= 10) hostAcc = 0;
  maybePublish();
}

// ---------- 3D helpers ----------
let rSize = [0, 0];
function update3D(){
  const st = st3(); if (!st) return null; const c = S.car;
  st.setEnv(opts.env); st.zebras.forEach(z => z.visible = (preset === 'pedYield'));
  const list = [];
  if (liveWorld()) { /* parked cars are part of the static grid */ }
  else if (preset !== 'carBike') for (let y = Math.floor((c.y - 20) / 6.5) * 6.5; y < c.y + 110; y += 6.5) { if (Math.abs(y - 43) < 4 && preset === 'pedYield') continue; if (atInter(y, 1, 3)) continue; list.push({x: 2.55, y}); }
  st.setParked(list);
  const cars = S.users.filter(u => u.kind === 'car'); const MC = [0x9aa0a8, 0x3c5a7a, 0x7a2c28, 0xd8d8dc, 0x4b4e58, 0x2e4a3a]; while (st.movers.length < cars.length) { const m = st.makeCar(MC[st.movers.length % MC.length]); st.scene.add(m); st.movers.push(m); }
  syncPeople(st);
  st.movers.forEach((m, i) => { const u = cars[i]; m.visible = !!u; if (u) { m.position.set(u.x, 0, -u.y); m.rotation.y = -Math.atan2(u.vx || 0, u.vy || 1); } });
  st.setFocus(c.x + Math.sin(c.theta) * 18, c.y + Math.cos(c.theta) * 18);
  if (st.night) st.night.update(c.x, c.y, c.theta);
  st.renderer.shadowMap.autoUpdate = false; st.renderer.shadowMap.needsUpdate = true;
  return st;
}
function renderInto(st, cam, W, H){
  const R = st.renderer, rSize = st._rs || (st._rs = [0, 0]);
  if (W > rSize[0] || H > rSize[1]) { rSize[0] = Math.max(W, rSize[0]); rSize[1] = Math.max(H, rSize[1]); R.setSize(rSize[0], rSize[1], false); }
  R.setScissorTest(true); R.setViewport(0, 0, W, H); R.setScissor(0, 0, W, H); if (st.post && st.post.on) st.post.render(cam, W, H); else R.render(st.scene, cam); R.setScissorTest(false);
  return {cv: R.domElement, sx: 0, sy: rSize[1] - H};
}
function renderMirror(side, W, H){
  const st = st3(); if (!st) return; const mc = mirCam[side], img = mirImg[side];
  if (img.width !== W || img.height !== H) { img.width = W; img.height = H; }
  mc.aspect = W / H; mc.fov = 30; mc.updateProjectionMatrix();
  const c = S.car, sd = side === 'L' ? -1 : 1; const [mx, my] = carPose(c, sd * 1.02, 0.55); const [tx, ty] = carPose(c, sd * 1.02 + sd * 0.22 * 20, 0.55 - 20);
  mc.position.set(mx, 1.05, -my); mc.lookAt(tx, 0.9, -ty);
  const r = renderInto(st, mc, W, H); const g = img.getContext('2d'); g.save(); g.translate(W, 0); g.scale(-1, 1); g.drawImage(r.cv, r.sx, r.sy, W, H, 0, 0, W, H); g.restore();
}

// ---------- windscreen (monitor) ----------
function drawWindscreen(cv, maxW){
  const {ctx, w, h} = fit(cv); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  const st = update3D();
  if (!st) { ctx.fillStyle = '#ddd'; ctx.font = `600 16px ${FONT}`; ctx.fillText('3D is not available on this device (WebGL is off).', 24, 40); return; }
  const W = Math.max(320, Math.min(cv.width, maxW || 1920)), H = Math.max(160, Math.round(W * h / w));
  const f = W / 2 / Math.tan((SESSION.fov || 90) * Math.PI / 360);
  st.setPinhole(W, H, f, W / 2, H * 0.44);
  const c = S.car, fx = Math.sin(c.theta), fy = Math.cos(c.theta);
  st.camera.position.set(c.x - fx * 0.2, 1.25, -(c.y - fy * 0.2)); st.camera.lookAt(c.x + fx * 10, 1.25, -(c.y + fy * 10));
  const r = renderInto(st, st.camera, W, H); ctx.drawImage(r.cv, r.sx, r.sy, W, H, 0, 0, w, h);
  if (liveWorld() && window.SEEN_ROLE === 'windscreen') { const left = roadLeft(S.car); if (left !== null && left < 3 && S.car.v < 0.5) { const bh = h * 0.08; ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillRect(0, h * 0.12, w, bh); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = `600 ${Math.round(bh * 0.42)}px ${FONT}`; ctx.fillText('Turn left or right to continue', w / 2, h * 0.12 + bh * 0.64); ctx.textAlign = 'left'; } }
  if (isLive() && !S.started && !SESSION.paused && window.SEEN_ROLE === 'windscreen') { ctx.fillStyle = 'rgba(0,0,0,.45)'; const bh = h * 0.09; ctx.fillRect(0, h * 0.78, w, bh); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = `600 ${Math.round(bh * 0.42)}px ${FONT}`; ctx.fillText('Press the accelerator to start', w / 2, h * 0.78 + bh * 0.64); ctx.textAlign = 'left'; }
  if (false) { ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, h * 0.4, w, h * 0.2); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = `700 ${Math.round(h * 0.06)}px ${FONT}`; ctx.fillText('End of route', w / 2, h * 0.5 + h * 0.02); ctx.textAlign = 'left'; }
  if (opts.env === 'rain') { ctx.fillStyle = 'rgba(225,235,250,.3)'; for (let i = 0; i < 140; i++) { const x = (i * 211.7) % w, y = (i * 97.3 + S.t * (25 + (i % 5) * 12) * (h / 600)) % h; ctx.beginPath(); ctx.arc(x, y, (2 + (i % 4)) * w / 1600, 0, 7); ctx.fill(); } }
}

// ---------- shared drawing in cockpit-photo units (2576 × 1288) ----------
const MGEOM = {L: {gx: 28, gy: 391, gw: 172, gh: 164, real: [62, 20, 26, 46]}, R: {gx: 2377, gy: 393, gw: 172, gh: 162, real: [20, 62, 46, 26]}}, CUER = [20, 62, 46, 26];
function Gof(ctx, sd){ const m = MGEOM[sd]; return {gx: m.gx, gy: m.gy, gw: m.gw, gh: m.gh, radii: CUER,
  glassPath: () => { ctx.beginPath(); ctx.roundRect(m.gx, m.gy, m.gw, m.gh, m.real); }, cuePath: () => { ctx.beginPath(); ctx.roundRect(m.gx, m.gy, m.gw, m.gh, CUER); }}; }
function cropDraw(cv, R, fn){
  const {ctx, w, h} = fit(cv); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  const sc = Math.min(w / R.w, h / R.h), ox = (w - R.w * sc) / 2, oy = (h - R.h * sc) / 2;
  ctx.save(); ctx.translate(ox, oy); ctx.scale(sc, sc); ctx.beginPath(); ctx.rect(0, 0, R.w, R.h); ctx.clip(); ctx.translate(-R.x, -R.y); fn(ctx, sc); ctx.restore();
  return {sc, ox, oy};
}
function drawNav(ctx){ const c = S.car;
  ctx.save(); ctx.translate(1078, 522); ctx.scale(384 / 376, 177 / 180); ctx.translate(-1092, -526);
  ctx.save(); rr(ctx, 1092, 526, 376, 180, 12); ctx.clip(); ctx.fillStyle = '#12141A'; ctx.fillRect(1092, 526, 376, 180);
  ctx.fillStyle = '#F2F2F6'; ctx.font = `700 34px ${FONT}`; ctx.textAlign = 'left';
  const turned = c.theta < -0.8, dist = turned ? '400 m' : Math.max(0, Math.round((SIDE_STREET.y0 - c.y) / 10) * 10) + ' m';
  ctx.fillText((turned ? '↑ ' : '↰ ') + dist, 1116, 580);
  ctx.fillStyle = '#A9A9B6'; ctx.font = `500 22px ${FONT}`; ctx.fillText(turned ? 'Corso Magenta' : 'Via Dante', 1118, 612);
  ctx.strokeStyle = '#5B6070'; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(1300, 690); ctx.lineTo(1300, 620); ctx.lineTo(turned ? 1300 : 1250, turned ? 560 : 600); ctx.stroke();
  ctx.strokeStyle = SEEN_HI; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(1300, 690); ctx.lineTo(1300, 650); ctx.stroke(); ctx.fillStyle = SEEN_HI; ctx.beginPath(); ctx.arc(1300, 690, 7, 0, 7); ctx.fill();
  ctx.fillStyle = '#F2F2F6'; ctx.font = `600 18px ${FONT}`; ctx.textAlign = 'right'; ctx.fillText('8:30', 1452, 550); ctx.restore(); ctx.restore(); }
function drawCluster(ctx){ ctx.save(); ctx.beginPath(); ctx.roundRect(698, 554, 307, 131, 24); ctx.clip(); ctx.fillStyle = '#050507'; ctx.fillRect(698, 554, 307, 131);
  const ar = (panelCv.width / panelCv.height) || 2.385; let pw = 307, ph = pw / ar; if (ph > 131) { ph = 131; pw = ph * ar; } try { ctx.drawImage(panelCv, 698 + (307 - pw) / 2, 554 + (131 - ph) / 2, pw, ph); } catch (_) {} ctx.restore(); }

// ---------- dashboard (cluster + centre screen in the real dash) ----------
const DASH = {wide: {x: 400, y: 455, w: 1790, h: 360}, tight: {x: 640, y: 492, w: 860, h: 250}};
function drawDashboard(cv, crop){ drawPanel();
  cropDraw(cv, DASH[crop] || DASH.wide, ctx => { const ck = cockpitImg(); if (ck) ctx.drawImage(ck, 0, 0, 2576, 1288); drawNav(ctx); drawCluster(ctx); }); }

// ---------- instrument cluster (the Seen instrument panel, full screen) ----------
function drawClusterScreen(cv){
  const r = cv.getBoundingClientRect(); const ar = opts.cluster === '3d' ? 1950 / 807 : PANEL_W / PANEL_H; let pw = r.width, ph = pw / ar; if (ph > r.height) { ph = r.height; pw = ph * ar; }
  panelCv.dataset.w = Math.max(200, Math.round(pw)); panelCv.dataset.h = Math.max(84, Math.round(ph));
  drawPanel();
  const {ctx, w, h} = fit(cv); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(panelCv, (w - pw) / 2, (h - ph) / 2, pw, ph);
}

// ---------- side mirror (housing photo + live glass + Seen cue) ----------
const MREG = {L: {x: 4, y: 369, w: 295, h: 205}, R: {x: 2277, y: 369, w: 295, h: 205}};   // tight crop around the mirror housing, shaped like the booth iPads (2360 × 1640)
function drawMirrorScreen(cv, side, maxW){
  const e = ENV[opts.env], R = MREG[side];
  const sc0 = Math.min(cv.width / R.w, cv.height / R.h); const W = Math.max(160, Math.min(maxW || 900, Math.round(MGEOM[side].gw * sc0))), H = Math.round(W * MGEOM[side].gh / MGEOM[side].gw);
  if (update3D()) renderMirror(side, W, H);
  cropDraw(cv, R, ctx => {
    const g = ctx.createLinearGradient(0, R.y, 0, R.y + R.h); g.addColorStop(0, e.sky[1]); g.addColorStop(0.55, e.trees); g.addColorStop(1, e.road); ctx.fillStyle = g; ctx.fillRect(R.x, R.y, R.w, R.h);
    const G = Gof(ctx, side); povMirror(ctx, side, G, e, S.t, 'content');
    const ck = cockpitImg(); if (ck) ctx.drawImage(ck, 0, 0, 2576, 1288);
    povMirror(ctx, side, G, e, S.t, 'cue'); });
}

// ---------- display page boot ----------
function bootDisplay(role, draw){
  const q = new URLSearchParams(location.search); const room = q.get('room') || 'booth';
  window.SEEN_ROLE = role; if (role === 'windscreen') window.__seenLiveHost = true;
  const badge = document.getElementById('badge'), tap = document.getElementById('tap');
  const setup = document.getElementById('padbtn'); if (setup) setup.addEventListener('click', e => { e.stopPropagation(); startWheelSetup(); }); const chk = document.getElementById('padchk'); if (chk) chk.addEventListener('click', e => { e.stopPropagation(); startWheelSetup(true); });
  if (role === 'windscreen') addEventListener('keydown', e => { if (e.code === 'KeyW' && e.shiftKey) startWheelSetup(); if (e.code === 'KeyC' && e.shiftKey) startWheelSetup(true); });
  Sync.connect(room).then(() => Sync.presence(role));
  Sync.onState(st => { applySession(st); });
  let conn = 'connecting';
  const setBadge = () => { if (!badge) return; let t = `${role} · room ${room} · ${conn === 'local' ? 'this computer only' : conn}`;
    if (role === 'windscreen' && isLive()) t += PAD.name ? ` · wheel: ${PAD.name}${!PAD.map ? ' (not set up · Shift+W)' : PAD.old ? ' (run the setup again · Shift+W)' : ''}` : ' · no wheel found · keyboard';
    else if (isLive()) t += Sync.live && Sync.live.k === liveKey() ? ' · following the wheel' : ' · waiting for the windscreen';
    badge.textContent = t; badge.dataset.mode = conn; };
  Sync.onStatus(m => { conn = m; setBadge(); }); setInterval(setBadge, 1000);
  let audioOK = false;
  tap.addEventListener('click', async () => {
    if (role === 'dashboard') { ensureAudio(); audioOK = true; }
    try { await document.documentElement.requestFullscreen(); } catch (_) {}
    try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch (_) {}
    tap.hidden = true; setTimeout(() => badge && badge.classList.add('fade'), 4000);
  });
  addEventListener('dblclick', e => { if (e.target.closest && e.target.closest('#padsetup')) return; tap.hidden = false; badge && badge.classList.remove('fade'); });
  function frame(){ opts.sndIn = audioOK && SESSION.sndIn; opts.sndOut = audioOK && SESSION.sndOut;
    advanceSim(); draw(); requestAnimationFrame(frame); }
  applySession(null); requestAnimationFrame(frame);
}
