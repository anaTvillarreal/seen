// Seen · shared simulation + drawing core (extracted from the Seen Simulator).
// Globals: S (sim state), opts, preset, SESSION, step(), load(), draw helpers.
let SESSION={preset:'alongside', epoch:0, paused:true, pausedAt:0, overrides:[], env:'day', enc:'seen', sndIn:true, sndOut:false};
function wizForce(t){ const o=SESSION.overrides||[]; let v=null; for(const e of o){ if(e.t<=t+1e-6) v=(e.level===undefined||e.level===-1)?null:e.level; } return v; }
// ---------- constants ----------
const LEVELS = ['Baseline','Aware','Caution','Urgent','Failsafe'];
const LANE = {bikeL:-3.6, bikeR:-2.1, carR:1.6, parkR:3.4, walkL:-6.5, walkR:6.5};
const SIDE_STREET = {y0:46, y1:54};
// Intersections along the main street (dir -1 left only, 1 right only, 0 both). The first is the scripted left turn.
const INTERS = [{y0:46,y1:54,dir:-1},{y0:150,y1:158,dir:0},{y0:262,y1:270,dir:1},{y0:380,y1:388,dir:0},{y0:505,y1:513,dir:-1},{y0:630,y1:638,dir:0},{y0:760,y1:768,dir:1},{y0:890,y1:898,dir:0},{y0:1010,y1:1018,dir:0}];
const atInter = (y, side, m) => INTERS.some(I => (side===0 || I.dir===0 || I.dir===side) && y > I.y0-(m||0) && y < I.y1+(m||0));
// Participant-drives world: a finite city grid of two-way streets (GRID.N × GRID.N, GRID.B m apart). There are no dead ends:
// every street stops at the outermost street, which runs round the city like a ring road, with buildings behind it.
// At the end of a street the car follows the bend by itself (no turn needed from the driver). Each street, seen from the driver
// (lateral l measured from the centre of the driver's lane, to the right of travel):
// parking | bike lane | oncoming lane | centre line | your lane | bike lane | parking. Every junction allows left and right.
const LV = {ego:1.6, road:[-8.8,5.6], centre:-1.6, oncoming:-3.2, split:-1.6, bike:[1.6,3.4], bikeX:2.5, parkX:4.5, walkL:-10.6, walkR:7.4, walk:5.6,
  bikes:[[1.6,3.4],[-6.6,-4.8]], solid:[1.6,3.4,-4.8,-6.6], parks:[[4.5,1],[-7.7,-1]]};
const GRID = {N:7, B:110, EXT:8};   // EXT: how far the asphalt runs past the outermost junction (just its kerb)
const PHYS = []; for(let k=0;k<GRID.N;k++){ PHYS.push({t:'v',k,d:1}); PHYS.push({t:'h',k,d:1}); }
const ROADS = PHYS;
const AVE = ['Via Dante','Via Torino','Corso Magenta','Via Brera','Corso Garibaldi','Via Manzoni','Corso Venezia'], STR = ['Via Meravigli','Via Orefici','Via Cordusio','Via Broletto','Via Pontaccio','Via Solferino','Via Moscova'];
const roadName = R => R ? (R.t==='v'?AVE:STR)[R.k%7] : 'Via Dante';
const liveWorld = () => true;   // scripted scenarios and participant driving share the same city
const roadF = R => R.t==='v'?[0,R.d]:[R.d,0], roadR = R => R.t==='v'?[R.d,0]:[0,-R.d];
const roadO = R => { const r=roadR(R); return R.t==='v'?[R.k*GRID.B+r[0]*LV.ego, r[1]*LV.ego]:[r[0]*LV.ego, R.k*GRID.B+r[1]*LV.ego]; };
function toRoad(R,x,y){ const f=roadF(R), r=roadR(R), o=roadO(R), dx=x-o[0], dy=y-o[1]; return {s:dx*f[0]+dy*f[1], l:dx*r[0]+dy*r[1]}; }
function fromRoad(R,s,l){ const f=roadF(R), r=roadR(R), o=roadO(R); return [o[0]+f[0]*s+r[0]*l, o[1]+f[1]*s+r[1]*l]; }
const headingOf = R => { const f=roadF(R); return Math.atan2(f[0],f[1]); };
const wrapA = a => Math.atan2(Math.sin(a),Math.cos(a));
const HALF = (LV.road[1]-LV.road[0])/2, SPAN = (GRID.N-1)*GRID.B;
const JCACHE = {};
// junctions along road R (any direction), sorted by s: cross road index, s of its centre line, and its band along R
function junctionsOf(R){ const key=R.t+R.k+R.d; if(JCACHE[key]) return JCACHE[key];
  return JCACHE[key]=PHYS.filter(Q=>Q.t!==R.t).map(Q=>{ const p=Q.t==='h'?[R.k*GRID.B,Q.k*GRID.B]:[Q.k*GRID.B,R.k*GRID.B]; const s0=toRoad(R,p[0],p[1]).s; return {Q, s:s0, band:[s0-HALF,s0+HALF]}; }).sort((a,b)=>a.s-b.s); }
const roadEnd = R => R.d>0 ? SPAN+GRID.EXT : GRID.EXT;          // s of the dead-end wall ahead
const roadStart = R => R.d>0 ? -GRID.EXT : -(SPAN+GRID.EXT);
function nextJunctionOn(R,s,min){ return junctionsOf(R).find(J=>J.band[0]>s+(min||0)) || null; }
function inJunctionOn(R,s,m){ return junctionsOf(R).some(J=>s>J.band[0]-(m||0) && s<J.band[1]+(m||0)); }
// the road you are on after turning dir (+1 right, −1 left) from R into cross road Q
function turnRoad(R,Q,dir){ const r=roadR(R), want=[r[0]*dir,r[1]*dir], f=roadF({t:Q.t,k:Q.k,d:1}); return {t:Q.t,k:Q.k,d:(want[0]*f[0]+want[1]*f[1])>0?1:-1}; }
// Live driving (participant on the wheel). The windscreen computer fills LIVEIN; LIVEHOST makes it record events for the other screens.
window.LIVEIN = {on:false, gas:0, brake:0, wheel:0, sig:null};
// scripted runs steer through the same turn logic as the participant; CTRL is whichever input is active
const SCRIPTIN = {on:false, gas:0, brake:0, wheel:0, sig:null}; let CTRL = LIVEIN;
let EVQ = [], EVN = 0, LIVEHOST = false;
function evq(o){ if(!LIVEHOST) return; o.n=++EVN; EVQ.push(o); if(EVQ.length>30) EVQ.shift(); }
const CAR_L = 4.4, CAR_W = 1.85;

// ---------- state ----------
let S, keys = {}, opts = {enc:'seen', env:'night', sndIn:false, sndOut:false, auto:true, paused:false}, preset = 'alongside';
function pushLog(html){ evq({k:'log', h:html, t:S?+S.t.toFixed(2):0}); if(window.onSeenLog) window.onSeenLog(html, S?S.t:0); }
let SILENT=false;

function freshState(){
  return {t:0, car:{x:-0.2,y:0,v:5.5,theta:0,steer:0,brake:false,gas:false,sig:null,blink:0,vHist:[]},
          users:[], failsafe:null, msgHold:0, lastSlowSound:-9, lastLevel:0, pedalPush:false, events:[]};
}

// Scripted scenarios, on the same street as participant driving: parking · bike lane · oncoming | your lane · bike lane · parking.
// The car starts on avenue 2 northbound, 48 m before a junction; the cyclist rides in the bike lane on the RIGHT, so the
// turn scenarios are RIGHT turns across the bike lane (the "right hook").
const SC_ROAD = {t:'v',k:2,d:1}, SC_S0 = 172;
function scStart(s,v){ const c=s.car, R=SC_ROAD; c.road=R; const p=fromRoad(R,SC_S0,0); c.x=p[0]; c.y=p[1]; c.theta=headingOf(R); c.v=v; }
function scPos(s,ds,l){ return fromRoad(s.car.road, toRoad(s.car.road,s.car.x,s.car.y).s+ds, l); }
function scCyc(s,ds,v,l){ const f=roadF(s.car.road), q=scPos(s,ds,l===undefined?LV.bikeX:l); return addUserAt(s,'cyclist',q[0],q[1],f[0]*v,f[1]*v,{vmax:Math.max(v,0.1)}); }
function scPed(s,ds,l,vl,state){ const r=roadR(s.car.road), q=scPos(s,ds,l); return addUserAt(s,'pedestrian',q[0],q[1],r[0]*vl,r[1]*vl,{state:state||'walking', walk:Math.abs(l-LV.walkL)+0.5}); }
const toJ = s => 220 - toRoad(s.car.road,s.car.x,s.car.y).s;      // metres to the junction centre ahead
const PRESETS = {
  alongside:{ init(s){ scStart(s,5.4); scCyc(s,-9,6.3); }, script(s){ return {}; } },
  turnNo:{ init(s){ scStart(s,5.4); scCyc(s,-22,6.2); },
    script(s){ const o={}; if(s.t>2.2 && !s._turned) o.sig='R'; if(!s._turned && toJ(s)<40 && s.car.v>3.6) o.coast=true; if(toJ(s)<23 && !s.car.turn && Math.abs(wrapA(s.car.theta))<0.2) o.steer=1; if(s.car.road!==SC_ROAD) s._turned=true; return o; } },
  turnYes:{ init(s){ scStart(s,5.4); scCyc(s,-22,6.2); },
    script(s){ const o={}, c=s.car; if(!s._turned) o.sig='R'; if(c.road!==SC_ROAD){ s._turned=true; o.gas=c.v<4; return o; }
      const cyc=s.users.find(u=>u.kind==='cyclist');
      if(cyc && cyc.level>=2 && cyc.levelSince>0.9 && !s._yielded) s._braking=true;
      if(s._braking){ o.brake=true; o.hold=true; const r=cyc?rel(c,cyc):{ry:99}; if(r.ry>6){ s._braking=false; s._yielded=true; } }
      else { if(s._yielded) o.gas=c.v<4; else if(toJ(s)<40 && c.v>3.6) o.coast=true; if(toJ(s)<23 && !c.turn) o.steer=1; }
      return o; } },
  pedOut:{ init(s){ scStart(s,8.3); s.spawnPed={at:2.0, ahead:17, speed:1.5}; }, script(s){ return {}; } },
  pedYield:{ init(s){ scStart(s,7.5); scPed(s,42,LV.road[1]+0.8,0,'waiting'); },
    script(s){ const o={}, c=s.car; const p=s.users.find(u=>u.kind==='pedestrian'); if(!p) return o; const r=rel(c,p), pl=toRoad(c.road,p.x,p.y).l;
      if(p.state==='walking' && pl<-2.4){ o.gas = c.v<7; return o; }
      if(p.state==='walking'){ o.brake=true; o.hold=true; return o; }
      if(p.state==='waiting' && r.ry>0 && r.ry<30){ const need = c.v*c.v/(2*Math.max(r.ry-4,0.5)); if(need>0.9) o.brake=true; else o.coast=true; }
      return o; } },
  both:{ init(s){ scStart(s,6.0); scCyc(s,-8,6.6); s.spawnPed={at:3.0, ahead:19, speed:1.5}; }, script(s){ return {}; } },
  carBike:{ init(s){ scStart(s,5.4); scCyc(s,-11,6.6); const f=roadF(s.car.road), q=scPos(s,-26,LV.oncoming); addUserAt(s,'car',q[0],q[1],f[0]*8.6,f[1]*8.6,{vmax:8.6}); }, script(s){ return {}; } },
  explore:{ init(s){ scStart(s,0); scCyc(s,-3.6,0); }, script(s){ return {}; } },
  free:{ init(s){ const R={t:'v',k:2,d:1}; s.car.road=R; const p=fromRoad(R,128,0); s.car.x=p[0]; s.car.y=p[1]; s.car.theta=headingOf(R); s.car.v=0; }, script(s){ return {}; } },
};

function addCyclist(s, dy, v, x, vmax){ s.users.push({id:'C'+(s.uid=(s.uid||0)+1), kind:'cyclist', x:x===undefined?-2.85:x, y:s.car.y+dy, vx:0, vy:v, vmax:vmax||Math.max(6.6,v), level:0, shown:0, levelSince:0, ledFade:0}); }
let forcedLevel=1;
function addCar(s, dy, v){ s.users.push({id:'V'+(s.uid=(s.uid||0)+1), kind:'car', x:2.55, y:s.car.y+dy, vx:0, vy:v, level:0, shown:0, levelSince:0, ledFade:0}); }
function addPed(s, y, x, vx, state){ s.users.push({id:'P'+(s.uid=(s.uid||0)+1), kind:'pedestrian', x, y, vx, vy:0, state:state||'walking', level:0, shown:0, levelSince:0, ledFade:0}); }

function load(name){ preset = name; S = freshState(); PRESETS[name].init(S); panelAnim={icon:0, crit:0, speedX:0.5}; EVQ=[]; LIVEIN.sig=null; Object.assign(SCRIPTIN,{gas:0,brake:0,wheel:0,sig:null}); }

// ---------- wizard spawns: road users placed relative to the car ----------
function rng(seed){ let x=(seed>>>0)||1; return ()=>{ x^=x<<13; x>>>=0; x^=x>>>17; x^=x<<5; x>>>=0; return x/4294967296; }; }
const SPAWN_NAMES = {cycBehindL:'Cyclist from behind, left', cycAheadL:'Slow cyclist ahead, left', cycBehindR:'Cyclist from behind, right', pedR:'Pedestrian crosses from the right', pedL:'Pedestrian crosses from the left', pedRand:'Random pedestrian', pedCornerL:'Pedestrian at the next left corner', pedCornerR:'Pedestrian at the next right corner', clear:'Road users cleared'};
function applySpawns(s){ const sp=(typeof SESSION!=='undefined'&&SESSION.spawns)||[]; s.spIx=s.spIx||0; while(s.spIx<sp.length && (LIVEIN.on || sp[s.spIx].t<=s.t+1e-6)){ doSpawn(s, sp[s.spIx]); s.spIx++; } }
function addUserAt(s,kind,x,y,vx,vy,extra){ const id=(kind==='cyclist'?'C':kind==='car'?'V':'P')+(s.uid=(s.uid||0)+1);
  s.users.push(Object.assign({id, kind, x, y, vx, vy, level:0, shown:0, levelSince:0, ledFade:0}, extra||{})); return s.users[s.users.length-1]; }
function doSpawn(s,e){ const c=s.car, v=c.v, R=rng(e.seed||7), clamp=(a,lo,hi)=>Math.max(lo,Math.min(hi,a)), LW=liveWorld()&&c.road;
  if(e.type==='clear'){ s.users=[]; s.failsafe=null; pushLog('Wizard: road users cleared'); return; }
  if(LW ? !!c.turn : (Math.abs(c.theta)>0.5 || c.turn)){ pushLog('Wizard: wait until the car is driving straight to add road users'); return; }
  const ahead = clamp(v*2.8+6, 12, 32), fromBehind = clamp(v+1.6, 6, 8.5), slow = clamp(v*0.55,3.2,5);
  if(LW){ const Rd=c.road, p=toRoad(Rd,c.x,c.y), f=roadF(Rd), r=roadR(Rd), at=(ds,l)=>fromRoad(Rd,p.s+ds,l);
    const cyc=(ds,l,sp)=>{ const q=at(ds,l); addUserAt(s,'cyclist',q[0],q[1],f[0]*sp,f[1]*sp,{vmax:sp}); };
    // how far ahead to put a crossing pedestrian: they reach your lane a little before you get there (k<1 → a bit earlier),
    // never closer than 22 m so they are always in view ahead, and never inside a junction (no kerb there)
    const pedAhead=(fromRight,sp,k)=>{ const walkTo=fromRight?LV.walkR:-LV.walkL, eta=walkTo/sp; let d=clamp(Math.max(v,2)*eta*(k||0.85)+8,22,80);
      const J=junctionsOf(Rd).find(J=>p.s+d>J.band[0]-3 && p.s+d<J.band[1]+3); if(J) d=J.band[1]+3-p.s; return d; };
    const ped=(ds,fromRight,sp)=>{ const q=at(ds,fromRight?LV.walkR:LV.walkL), k=fromRight?-1:1; addUserAt(s,'pedestrian',q[0],q[1],r[0]*k*sp,r[1]*k*sp,{state:'walking',walk:LV.walkR-LV.walkL}); };
    switch(e.type){
      case 'cycBikeBehind': cyc(-14,LV.bikeX,fromBehind); break;
      case 'cycSplitBehind': cyc(-14,LV.split,fromBehind); break;
      case 'cycBikeAhead': cyc(18,LV.bikeX,slow); break;
      case 'cycSplitAhead': cyc(18,LV.split,slow); break;
      case 'pedR': ped(pedAhead(true,1.5),true,1.5); break;
      case 'pedL': ped(pedAhead(false,1.5),false,1.5); break;
      case 'pedRand': { const right=R()<0.5, run=R()<0.3, sp=run?2.6:1.1+R()*0.7, d=pedAhead(right,sp,0.7+R()*0.4); ped(d,right,sp); pushLog(`Wizard: random pedestrian, ${right?'right':'left'}, ${Math.round(d)} m ahead${run?', running':''}`); return; }
      case 'pedCornerL': case 'pedCornerR': { const sd=e.type==='pedCornerL'?-1:1, J=nextJunctionOn(Rd,p.s,18);
        if(!J){ pushLog('Wizard: no corner far enough ahead (the street ends)'); return; }
        const q=fromRoad(Rd,J.band[0]-1.2,sd<0?LV.walkL+0.6:LV.walkR-0.6);
        addUserAt(s,'pedestrian',q[0],q[1],0,0,{state:'corner',go:[f[0]*1.3,f[1]*1.3],walk:J.band[1]-J.band[0]+2.4,cornerS:J.band[0],cornerRoad:Rd});
        pushLog(`Wizard: pedestrian waiting at the ${sd<0?'left':'right'} corner, ${Math.round(J.band[0]-p.s)} m ahead`); return; }
      default: return; }
    pushLog('Wizard: '+(SPAWN_NAMES[e.type]||e.type)); return; }
  const PX = {pedR:2.6, pedL:-6.2, cornerL:-5.2, cornerR:5.2};
  switch(e.type){
    case 'cycBehindL': addCyclist(s,-12,Math.max(6.6,v+2.2)); break;
    case 'cycAheadL': addCyclist(s,16,slow,-2.85,slow); break;
    case 'cycBehindR': addCyclist(s,-12,Math.max(6.4,v+2),1.3); break;
    case 'pedR': addPed(s,c.y+ahead,PX.pedR,-1.5,'walking'); break;
    case 'pedL': addPed(s,c.y+ahead,PX.pedL,1.5,'walking'); break;
    case 'pedRand': { const right=R()<0.5, run=R()<0.3, sp=run?2.6:1.1+R()*0.7, d=clamp(v*(2.0+R()*2.2)+5+R()*6,10,38); addPed(s,c.y+d,right?PX.pedR:PX.pedL,right?-sp:sp,'walking'); pushLog(`Wizard: random pedestrian, ${right?'right':'left'}, ${Math.round(d)} m ahead${run?', running':''}`); return; }
    case 'pedCornerL': case 'pedCornerR': { const sd=e.type==='pedCornerL'?-1:1; const I=INTERS.find(I=>(I.dir===0||I.dir===sd) && I.y0>c.y+8);
      if(!I){ pushLog('Wizard: no corner ahead on that side'); return; }
      addPed(s,I.y0-1.4,sd<0?PX.cornerL:PX.cornerR,0,'corner'); const u=s.users[s.users.length-1]; u.endY=I.y1+1.4; break; }
    default: return; }
  pushLog('Wizard: '+(SPAWN_NAMES[e.type]||e.type)); }
const SPAWN_NAMES2 = {cycBikeBehind:'Cyclist from behind, bike lane', cycSplitBehind:'Cyclist from behind, on the centre line', cycBikeAhead:'Slow cyclist ahead, bike lane', cycSplitAhead:'Slow cyclist ahead, on the centre line'};
Object.assign(SPAWN_NAMES, SPAWN_NAMES2);

// ---------- live steering on the grid: the car keeps its lane; turning the wheel just before a junction commits the turn ----------
// The arc ends exactly on the cross road's axis (its ego lane), so the turn is one continuous motion in world space.
function planTurn(c,dir,maxAhead){ const Rd=c.road; if(!Rd) return null; const p=toRoad(Rd,c.x,c.y), Rr=dir<0?9:6;
  for(const J of junctionsOf(Rd)){ const to=turnRoad(Rd,J.Q,dir), laneS=toRoad(Rd,...fromRoad(to,0,0)).s;
    if(laneS-p.s<Rr+0.3) continue; if(laneS-p.s>maxAhead) return null;
    const jPt=fromRoad(Rd,J.s,-LV.ego), sj=toRoad(to,jPt[0],jPt[1]).s, blocked=roadEnd(to)-sj<HALF+4;   // that way is outside the city
    return {dir, J, laneS, R:Rr, phase:'approach', from:Rd, to, th0:headingOf(Rd), blocked}; }
  return null; }
// at the end of a street (the ring road ahead), the car follows the bend: the driver's chosen side, else the route side, else right
function autoBend(s,c){ const p=toRoad(c.road,c.x,c.y); if(roadEnd(c.road)-p.s>HALF+40) return null;
  const pref=(CTRL.wheel<-0.1||CTRL.sig==='L')?-1:(CTRL.wheel>0.1||CTRL.sig==='R')?1:((typeof SESSION!=='undefined'&&SESSION.route==='L')?-1:1);
  for(const dir of [pref,-pref]){ const P=planTurn(c,dir,22); if(P && !P.blocked && P.J.s>roadEnd(c.road)-HALF-12) return P; }
  return null; }
function liveSteer(s,dt){ const c=s.car, w=CTRL.wheel||0, ease=k=>Math.min(1,dt*k); if(!c.road) return;
  const T=c.turn;
  if(!T || T.phase==='approach'){ const p=toRoad(c.road,c.x,c.y);
    // automatic indicator: steering toward a side switches it on; it goes off after the turn, or 1.5 s after the wheel is centred
    if(s.sigBlock && Math.abs(w)<0.1) s.sigBlock=false;   // after a turn, wait for the wheel to come back before signalling again
    if(Math.abs(w)>0.18 && !s.sigBlock){ const sd=w<0?'L':'R'; if(CTRL.sig!==sd){ CTRL.sig=sd; s.autoSig=true; } s.sigHold=s.t; }
    else if(s.autoSig && !T && s.t-(s.sigHold||0)>1.5){ CTRL.sig=null; s.autoSig=false; }
    if(!T && Math.abs(w)<=0.22){ const P=autoBend(s,c);
      if(P){ const vc=Object.assign({},c,{turn:P,v:Math.max(c.v,3)}); let hit=null;
        s.users.forEach(u=>{ if(u.kind==='car'||hit) return; const tt=predictHitLive(vc,u,4); if(tt!==null && tt<3.5) hit=u; });
        if(!hit){ c.turn=P; CTRL.sig=P.dir<0?'L':'R'; s.autoSig=true; s.sigHold=s.t; pushLog(`End of the street: the car follows the bend ${P.dir<0?'left':'right'} into ${roadName(P.to)}`); }
        else s.turnBlock={t:s.t, dir:P.dir, id:hit.id}; } }
    if(!T && !c.turn && Math.abs(w)>0.22){ const dir=w<0?-1:1, P=planTurn(c,dir,22);
      if(P && !P.blocked){ const vc=Object.assign({},c,{turn:P,v:Math.max(c.v,3)}); let hit=null;
        s.users.forEach(u=>{ if(u.kind==='car'||hit) return; const tt=predictHitLive(vc,u,4); if(tt!==null && tt<3.5) hit=u; });
        if(hit){ if(!s.turnBlock || s.t-s.turnBlock.t>2.6) pushLog(`Seen holds the lane: turn blocked, <b>${hit.kind}</b> crossing`); s.turnBlock={t:s.t, dir, id:hit.id}; }
        else { c.turn=P; pushLog(`Driver turns <b>${dir<0?'left':'right'}</b> into ${roadName(P.to)}${c.sig===(dir<0?'L':'R')?'':' (no indicator)'}`); } }
    }
    const tgt=headingOf(c.road)+Math.max(-0.12,Math.min(0.12,-0.15*p.l)); c.theta+=wrapA(tgt-c.theta)*ease(3);
    c.steer = Math.abs(w)>0.15 ? Math.max(-1,Math.min(1,w*1.6)) : 0;
    // turn hold: until the wheels actually start turning, Seen cancels a turn that would cut across a tracked road user
    if(c.turn && c.turn.phase==='approach'){ const vc=Object.assign({},c,{v:Math.max(c.v,3)}); let hit=null;
      s.users.forEach(u=>{ if(u.kind==='car'||hit) return; const tt=predictHitLive(vc,u,4); if(tt!==null && tt<3.5) hit=u; });
      if(hit){ pushLog(`Seen holds the lane: turn blocked, <b>${hit.kind}</b> crossing`); s.turnBlock={t:s.t, dir:c.turn.dir, id:hit.id}; c.turn=null; } }
    if(c.turn && p.s>=c.turn.laneS-c.turn.R) c.turn.phase='arc';
    return; }
  c.steer=T.dir; c.theta += T.dir*c.v/T.R*dt;
  if(Math.abs(wrapA(c.theta-T.th0))>=Math.PI/2){ c.theta=headingOf(T.to); c.road=T.to; c.turn=null; CTRL.sig=null; s.autoSig=false; s.sigBlock=true; pushLog('Now on <b>'+roadName(c.road)+'</b>'); } }
// distance left before the road ends at the edge of the grid (null while turning)
function roadLeft(c){ if(!c.road||c.turn) return null; return roadEnd(c.road)-2-toRoad(c.road,c.x,c.y).s-CAR_L/2; }

// ambient traffic: oncoming cars in the opposite lane (participant-drives world, host only)
function liveTraffic(s,dt){ const c=s.car; if(!c.road) return;
  if(s.nextCar===undefined) s.nextCar=s.t+4;
  if(s.t>=s.nextCar && !c.turn){ s.nextCar=s.t+6+Math.random()*9;
    const p=toRoad(c.road,c.x,c.y), f=roadF(c.road), ds=75+Math.random()*25, sp=8+Math.random()*3;
    if(p.s+ds<roadEnd(c.road)-12 && !inJunctionOn(c.road,p.s+ds,4)){ const q=fromRoad(c.road,p.s+ds,LV.oncoming);
      if(!s.users.some(u=>u.kind==='car'&&Math.hypot(u.x-q[0],u.y-q[1])<16)) addUserAt(s,'car',q[0],q[1],-f[0]*sp,-f[1]*sp,{vmax:sp,hd:[-f[0],-f[1]]}); } }
  s.users.forEach(u=>{ if(u.kind!=='car') return; const sp=Math.hypot(u.vx||0,u.vy||0), hd=u.hd||(sp>0.01?[u.vx/sp,u.vy/sp]:[0,1]);
    // brake for anything (the participant's car, other cars, people) in front of it, in its lane
    let stop=false; const look=(x,y,len)=>{ const dx=x-u.x, dy=y-u.y, along=dx*hd[0]+dy*hd[1], lat=Math.abs(dx*hd[1]-dy*hd[0]); return along>0 && along<len && lat<1.8; };
    if(look(c.x,c.y,14)) stop=true; s.users.forEach(o=>{ if(o!==u && look(o.x,o.y,o.kind==='car'?11:9)) stop=true; });
    const nv=stop?Math.max(0,sp-7*dt):Math.min(u.vmax||9,sp+2*dt); u.vx=hd[0]*nv; u.vy=hd[1]*nv; u.hd=hd; });
  s.users = s.users.filter(u=>{ if(Math.hypot(u.x-c.x,u.y-c.y)>230) return false; if(u.kind==='car'){ const r=rel(c,u); if(r.ry<-70) return false; } return true; }); }

// ---------- geometry ----------
function rel(car,u){ const dx=u.x-car.x, dy=u.y-car.y, c=Math.cos(car.theta), s=Math.sin(car.theta);
  return {rx: dx*c - dy*s, ry: dx*s + dy*c}; }
function relVel(car,u){ const c=Math.cos(car.theta), s=Math.sin(car.theta);
  const vx=u.vx - Math.sin(car.theta)*car.v, vy=u.vy - Math.cos(car.theta)*car.v; return {vrx: vx*c - vy*s, vry: vx*s + vy*c}; }

// ---------- relevance ----------
function reacting(s, side){
  const c=s.car; const h=c.vHist; const slowing = h.length>10 && (h[0]-c.v) > 0.5;
  const steerAway = side && ((side==='L' && c.steer>0) || (side==='R' && c.steer<0));
  return c.brake || slowing || steerAway;
}
function evalUser(s,u){
  if(u.kind==='car'){ const r=rel(s.car,u); return {r, side:r.rx<0?'L':'R', inPath:false, react:false, target:0, why:'', bsd: Math.abs(r.rx)>1 && Math.abs(r.rx)<4.6 && r.ry>-9 && r.ry<1.8}; }
  const c=s.car, r=rel(c,u), side = r.rx<0?'L':'R';
  const info={r, side, inPath:false, react:false, target:0, why:''};
  if(u.kind==='cyclist'){
    const inZone = Math.abs(r.rx)<3.8 && r.ry>-8 && r.ry<5;
    const approaching = Math.abs(r.rx)<3.8 && r.ry>-16 && r.ry<=-8;
    const turningToward = (side==='L' && c.theta<-0.06) || (side==='R' && c.theta>0.06);
    const intent = c.sig===side || (side==='L'?c.steer<0:c.steer>0) || turningToward;
    info.inPath = intent; info.react = reacting(s, side);
    if(inZone){ info.target=1; info.why='alongside'; }
    if((inZone||approaching) && intent){ info.target=2; info.why='your next move crosses them'; }
    if(info.target===2 && !info.react){
      const close = Math.abs(r.ry)<4.5 && Math.abs(r.rx)<3.2;
      if((u.level>=2 && u.levelSince>2.2 && close) || (turningToward && Math.abs(c.theta)>0.25 && close)){ info.target=3; info.why='collision risk, no reaction'; }
    }
    if(info.react && info.target>=2){ info.target=1; info.why='driver is reacting'; }
    // failsafe: predicted overlap within 1 s
    const vr=relVel(c,u); for(let k=0;k<=10;k++){ const tt=k*0.1, px=r.rx+vr.vrx*tt, py=r.ry+vr.vry*tt;
      if(Math.abs(px)<CAR_W/2+0.45 && Math.abs(py)<CAR_L/2+0.5 && c.v>0.6 && Math.abs(c.theta)>0.08){ info.fail=true; break; } }
  } else {
    const vr=relVel(c,u);
    if(r.ry>-2 && r.ry<34){
      const ttc = Math.max(r.ry-CAR_L/2,0)/Math.max(c.v,0.3);
      const pred = r.rx + vr.vrx*Math.min(ttc,4);
      info.inPath = Math.abs(r.rx)<1.6 || (Math.abs(pred)<1.8 && u.state!=='waiting') || (u.state==='waiting' && Math.abs(r.rx)<3.6);
      info.react = reacting(s,null); info.ttc=ttc;
      if(Math.abs(r.rx)<6) { info.target=1; info.why='near the road'; }
      if(info.inPath){
        if(ttc<5.5){ info.target=2; info.why='in your path'; }
        if(ttc<2.6){ info.target=3; info.why='in your path, close'; }
        const stopDist = c.v*c.v/(2*6);
        if(info.react && stopDist < r.ry-CAR_L/2-1){ info.target=Math.min(info.target,1); info.why='driver is stopping'; }
        if(ttc<1.25 && c.v>1 && Math.abs(r.rx)<1.9 && !(c.brake && stopDist<r.ry-CAR_L/2)) info.fail=true;
      }
    }
  }
  if(s.car.road && u.kind==='cyclist') return evalCyclistLive(s,u);
  if(s.car.road && u.kind!=='car'){ const tt=predictHitLive(s.car,u,4);
    if(tt!==null){ info.inPath=true;
      if(!info.react){ if(tt<2.6 && info.target<3){ info.target=3; info.why=c.turn?'your turn crosses their path':'on a collision course'; } else if(tt<4 && info.target<2){ info.target=2; info.why=c.turn?'your turn crosses their path':'in your path'; } }
      if(tt<1.0 && c.v>1) info.fail=true; } }
  return info;
}
// Participant drives: a cyclist is only "Aware" (subtle) while close by. Seen escalates only when the driver's next move
// can actually meet them: a committed turn, or an indicator / wheel toward a cross street whose path crosses theirs.
function evalCyclistLive(s,u){ const c=s.car, r=rel(c,u), side=r.rx<0?'L':'R';
  const info={r, side, inPath:false, react:reacting(s,side), target:0, why:''};
  if(Math.abs(r.rx)<4.2 && r.ry>-9 && r.ry<7){ info.target=1; info.why='nearby'; }
  let tt=null, committed=!!c.turn;
  if(committed) tt=predictHitLive(c,u,5);
  else { const want = c.sig==='L'?-1 : c.sig==='R'?1 : (Math.abs(CTRL.wheel)>0.15?Math.sign(CTRL.wheel):0);
    if(want){ const T=planTurn(c,want,60); if(T && !T.blocked) tt=predictHitLive(Object.assign({},c,{turn:T,v:Math.max(c.v,3)}),u,6); } }
  if(tt!==null){ info.inPath=true; info.why = committed ? 'your turn crosses their path' : 'your planned turn crosses their path';
    if(!info.react){ info.target = (committed && tt<2.6) ? 3 : 2; } else { info.target=Math.max(info.target,1); info.why='driver is reacting'; }
    if(committed && tt<1.0 && c.v>1) info.fail=true; }
  // the driver is steering into a turn Seen is holding because of this rider: Urgent
  if(!committed && s.turnBlock && s.turnBlock.id===u.id && s.t-s.turnBlock.t<0.6 && !info.react){ info.inPath=true; info.target=3; info.why='turn held, cyclist alongside'; }
  return info; }
// Live driving: follow the car's planned path (lane, or the committed turn) and the road user's motion; time of first overlap, or null.
function predictHitLive(c,u,H){ if(c.v<0.5) return null; const T=c.turn, v=c.v, dt=0.1; let x=c.x,y=c.y,th=c.theta,ph=T?T.phase:null;
  for(let tt=dt; tt<=H+1e-6; tt+=dt){
    if(T){ if(ph==='approach' && toRoad(T.from,x,y).s>=T.laneS-T.R) ph='arc';
      if(ph==='arc'){ th+=T.dir*v/T.R*dt; if(Math.abs(wrapA(th-T.th0))>=Math.PI/2){ th=T.th0+T.dir*Math.PI/2; ph='out'; } } }
    x+=Math.sin(th)*v*dt; y+=Math.cos(th)*v*dt;
    const px=u.x+(u.vx||0)*tt, py=u.y+(u.vy||0)*tt, dx=px-x, dy=py-y, cs=Math.cos(th), sn=Math.sin(th);
    if(Math.abs(dx*cs-dy*sn)<CAR_W/2+0.35 && Math.abs(dx*sn+dy*cs)<CAR_L/2+0.35) return +tt.toFixed(1); }
  return null; }

// ---------- simulation step ----------
function step(dt){
  const s=S, c=s.car; s.t+=dt;
  // inputs
  const LIVE = LIVEIN.on;
  let inp = {sig:keys.sigToggle, steer:(keys.left?-1:0)+(keys.right?1:0), gas:!!keys.up, brake:!!keys.down};
  CTRL = LIVE ? LIVEIN : SCRIPTIN;
  if(LIVE){ inp = {sig:LIVEIN.sig||null, steer:0, gas:LIVEIN.gas>0.08, brake:LIVEIN.brake>0.08}; }
  else if(opts.auto){ const o=PRESETS[preset].script(s)||{}; if(o.sig!==undefined) SCRIPTIN.sig=o.sig; SCRIPTIN.wheel=(o.steer||0)*0.5;
    inp.sig=c.road?SCRIPTIN.sig:(o.sig!==undefined?o.sig:null); inp.steer=o.steer||0; inp.gas=!!o.gas; inp.brake=!!o.brake; inp.coast=!!o.coast; inp.hold=!!o.hold; }
  c.sig = inp.sig||null; c.steer=inp.steer; c.brake=inp.brake; c.gas=inp.gas;
  if(preset==='explore'){ const wf=wizForce(s.t); const n=(wf===null||wf===undefined)?forcedLevel:wf, cyc=s.users[0]; c.v=0; c.vHist=[0];
    s.users.forEach(u=>{ u.info=evalUser(s,u); u.info.why='level explorer'; u.level=Math.min(n,3); u.ledFade += ((n>=1?1:0)-u.ledFade)*Math.min(1,dt*5); });
    s.failsafe = n===4 ? (s.failsafe||{u:cyc,t:0}) : null; s.top=n; s.primary = n>0?cyc:null; s.pedalPush = n===2||n===3;
    if(n!==s.lastLevel){ pushLog(`Level → <b>${LEVELS[n]}</b>`); if(n===3) sound('urgent',-1); if(n===4) sound('fail'); s.lastLevel=n; }
    c.blink+=dt; return; }

  applySpawns(s);
  if(LIVE) liveTraffic(s,dt);
  // spawn scripted pedestrian
  if(s.spawnPed && s.t>=s.spawnPed.at){ if(c.road) scPed(s,s.spawnPed.ahead,LV.parkX,-s.spawnPed.speed,'walking'); else addPed(s, c.y+s.spawnPed.ahead, 2.6, -s.spawnPed.speed, 'walking'); pushLog('Pedestrian steps out from between parked cars'); s.spawnPed=null; }

  // relevance
  let top=0, primary=null;
  const infos = s.users.map(u=>{ const i=evalUser(s,u); u.info=i; return i; });
  let fail=null;
  s.users.forEach((u,ix)=>{ const i=infos[ix];
    if(i.fail && !fail) fail=u;
    // hysteresis: up immediately, down after 0.7 s
    if(i.target>u.level){ u.level=i.target; u.levelSince=0; u.downT=0; }
    else if(i.target<u.level){ u.downT=(u.downT||0)+dt; if(u.downT>0.7){ u.level=i.target; u.levelSince=0; u.downT=0; } else u.levelSince+=dt; }
    else { u.levelSince+=dt; u.downT=0; }
    u.ledFade += ((u.level>=1?1:0) - u.ledFade)*Math.min(1,dt*5);
    if(u.level>top){ top=u.level; primary=u; }
  });
  const ov=wizForce(s.t);
  if(ov!==null && ov!==undefined){ const cands=s.users.filter(u=>u.kind!=='car'&&u.info); let near=null, nd=1e9; cands.forEach(u=>{ const d=Math.hypot(u.info.r.rx,u.info.r.ry); if(d<nd){ nd=d; near=u; } });
    const n=Math.min(ov,3); cands.forEach(u=>{ if(u.level!==n){ u.level=n; u.levelSince=0; } u.ledFade += ((n>=1?1:0)-u.ledFade)*Math.min(1,dt*5); });
    top = cands.length? n : 0; primary = (cands.length && n>0)? near : null; fail = (ov===4)? near : null; if(ov!==4 && s.failsafe) s.failsafe=null; }
  if(fail && !s.failsafe){ s.failsafe={u:fail, t:0}; pushLog(`<b>Emergency braking</b>: ${fail.kind}`); sound('fail'); }
  if(s.failsafe){ s.failsafe.t+=dt; if(c.v<0.05 && s.failsafe.t>2.8) { s.failsafe=null; s.msgHold=0; } }
  const shownTop = s.failsafe?4:top;
  if(shownTop!==s.lastLevel){ if(shownTop>0 && shownTop<4) pushLog(`Level → <b>${LEVELS[shownTop]}</b>${primary?` · ${primary.kind}${primary.info.why?', '+primary.info.why:''}`:''}`); else if(shownTop===0) pushLog('Level → Baseline'); if(shownTop===3) sound('urgent', primary&&primary.kind!=='pedestrian' ? (primary.info.r.rx<0?-1:1) : 0); s.lastLevel=shownTop; }
  s.primary = s.failsafe ? s.failsafe.u : primary; s.top=shownTop;

  // longitudinal dynamics
  s.pedalPush = (c.gas && top>=2 && !s.failsafe);
  let a = 0;
  if(LIVE){ a = s.failsafe ? -7.5 : LIVEIN.gas*(s.pedalPush?0.9:3.0) - LIVEIN.brake*8 - 0.12 - 0.006*c.v*c.v;
  }
  else if(s.failsafe) a = -7.5;
  else if(c.brake) a = (inp.hold?-2.5:-4.5);
  else if(c.gas) a = s.pedalPush ? 0.8 : 2.2;
  else if(inp.coast) a = -0.6;
  if(c.road){ const left=roadLeft(c); if(left!==null && left < c.v*c.v/(2*4)+1){ a=Math.min(a, left<0.3?-12:-c.v*c.v/(2*Math.max(left,0.3))); if(!s.endLogged){ s.endLogged=true; pushLog('End of the street: the car stopped (the bend was held for a road user). Steer left or right to continue'); } } else s.endLogged=false; }
  if(inp.hold && c.v<0.3) { c.v=0; a=0; }
  c.v = Math.max(0, Math.min(14, c.v + a*dt));
  c.vHist.push(c.v); if(c.vHist.length>40) c.vHist.shift();
  // steering
  if(c.road){ liveSteer(s,dt); c.x += Math.sin(c.theta)*c.v*dt; c.y += Math.cos(c.theta)*c.v*dt; }
  else {
  const rate = 0.75*Math.min(c.v/4,1);
  c.theta += c.steer*rate*dt;
  if(!c.steer && Math.abs(c.theta)<0.3) c.theta*= (1-Math.min(1,dt*1.5));
  c.x += Math.sin(c.theta)*c.v*dt; c.y += Math.cos(c.theta)*c.v*dt;
  // keep car in lane softly when straight
  if(!c.steer && Math.abs(c.theta)<0.05 && c.y< SIDE_STREET.y0-1) c.x += (-0.2-c.x)*dt*0.6;
  }

  // road users
  s.users.forEach(u=>{
    if(u.kind==='pedestrian'){
      if(u.state==='waiting'){ const r=rel(c,u); if(c.v<0.4 && r.ry>0 && r.ry<14){ u.state='walking'; if(c.road){ const rr=roadR(c.road); u.vx=-rr[0]*1.4; u.vy=-rr[1]*1.4; } else u.vx=-1.4; pushLog('Pedestrian starts crossing'); } }
      if(u.state==='corner'){ const dd=(u.cornerRoad&&c.road&&c.road.t===u.cornerRoad.t&&c.road.k===u.cornerRoad.k&&c.road.d===u.cornerRoad.d)? u.cornerS-toRoad(c.road,c.x,c.y).s : Math.hypot(u.x-c.x,u.y-c.y);
        if(dd<Math.max(10,Math.max(c.v,3)*4) || dd<0){ u.state='walking'; if(u.go){ u.vx=u.go[0]; u.vy=u.go[1]; } else u.vy=1.3; pushLog('Pedestrian starts crossing at the corner'); } }
      if(u.walk!==undefined && u.state==='walking'){ u.walk-=Math.hypot(u.vx,u.vy)*dt; if(u.walk<=0){ u.vx=0; u.vy=0; u.state='done'; } }
      if(!c.road){ if(u.x<-7 && u.vx<0){ u.vx=0; } if(u.x>7 && u.vx>0){ u.vx=0; } } if(u.endY!==undefined && u.y>=u.endY){ u.vy=0; }
    }
    if(u.kind==='cyclist'){ // cyclist slows if car blocks them
      if(c.road){ const sp=Math.hypot(u.vx,u.vy); if(sp>0.01) u.hd=[u.vx/sp,u.vy/sp]; const hd=u.hd||[0,1];
        const dx=c.x-u.x, dy=c.y-u.y, along=dx*hd[0]+dy*hd[1], lat=Math.abs(dx*hd[1]-dy*hd[0]); const nv=(lat<1.3 && along>0 && along<4.8)?Math.max(0,sp-6*dt):Math.min(sp+1.2*dt,u.vmax||6.6); u.vx=hd[0]*nv; u.vy=hd[1]*nv; }
      else { const ahead=c.y-u.y; if(Math.abs(c.x-u.x)<2.1 && ahead>0 && ahead<4.8) u.vy=Math.max(0,u.vy-6*dt); else u.vy=Math.min(u.vy+1.2*dt,u.vmax||6.6); }
    }
    u.x+=u.vx*dt; u.y+=u.vy*dt;
  });

  // outside sound: car slowing to let a pedestrian pass (non-emergency)
  const ped=s.users.find(u=>u.kind==='pedestrian' && u.info && u.info.inPath);
  if(ped && !s.failsafe && c.v>0.5 && c.vHist.length>10 && c.vHist[0]-c.v>0.6 && s.t-s.lastSlowSound>4){ s.lastSlowSound=s.t; sound('slow'); pushLog(opts.sndOut?'Outside sound: "slowing down"':'Outside sound cue (turn on Sound · Outside to hear it)'); }

  c.blink += dt;
}

// ---------- audio ----------
let actx=null;
function ensureAudio(){ if(!actx){ try{ actx=new (window.AudioContext||window.webkitAudioContext)(); }catch(e){ actx=null; } } if(actx&&actx.state==='suspended') actx.resume(); }
function tone(f,dur,when,type,vol,pan){ if(!actx) return; const o=actx.createOscillator(), g=actx.createGain(); o.type=type||'sine'; o.frequency.value=f; const t0=actx.currentTime+(when||0);
  g.gain.setValueAtTime(0,t0); g.gain.linearRampToValueAtTime(vol||0.12,t0+0.02); g.gain.exponentialRampToValueAtTime(0.0001,t0+dur); let out=g; if(pan && actx.createStereoPanner){ const sp=actx.createStereoPanner(); sp.pan.value=pan; g.connect(sp); out=sp; } o.connect(g); out.connect(actx.destination); o.start(t0); o.stop(t0+dur+0.05); }
function sound(kind,pan){ if(SILENT) return; evq({k:'snd', s:kind, p:pan||0, t:S?+S.t.toFixed(2):0});
  if(kind==='urgent' && opts.sndIn){ tone(1046,0.18,0,'sine',0.14,pan*0.9); tone(1318,0.22,0.16,'sine',0.14,pan*0.9); }
  if(kind==='fail' && opts.sndIn){ tone(330,0.3,0,'triangle',0.16); tone(247,0.5,0.28,'triangle',0.16); }
  if(kind==='slow' && opts.sndOut){ tone(523,0.35,0,'sine',0.12); tone(392,0.5,0.3,'sine',0.12); }
}

// ---------- drawing helpers ----------
function fit(cv){ const r=cv.isConnected?cv.getBoundingClientRect():{width:+(cv.dataset.w||cv.width),height:+(cv.dataset.h||cv.height)}, d=Math.min(2,window.devicePixelRatio||1); const w=Math.round(r.width*d), h=Math.round(r.height*d);
  if(cv.width!==w||cv.height!==h){ cv.width=w; cv.height=h; } const ctx=cv.getContext('2d'); ctx.setTransform(d,0,0,d,0,0); ctx.clearRect(0,0,r.width,r.height); return {ctx,w:r.width,h:r.height}; }
function rr(ctx,x,y,w,h,r){ r=Math.min(r,w/2,h/2); ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }
const SEEN='#B44BFF', SEEN_HI='#E2B5FF', FONT='"Manrope",system-ui,sans-serif';
const ENV = {
  day:  {sky:['#8E99A8','#B9C1CB'], road:'#545862', trees:'#33402F', bg:['#3B3E46','#1E2026'], car:['#E2E3E7','#A2A4AB'], glow:5,  ledA:0.55, ghost:0.45},
  night:{sky:['#11131B','#1C1F2A'], road:'#16171D', trees:'#07080A', bg:['#1C1D25','#0B0B10'], car:['#BDBEC4','#62636B'], glow:22, ledA:1,    ghost:0.55},
  rain: {sky:['#3A414C','#59616C'], road:'#262930', trees:'#151A17', bg:['#2A2D35','#121318'], car:['#C9CACF','#7A7C83'], glow:13, ledA:0.8,  ghost:0.5},
};
function glowLine(ctx, pts, alpha, width){ const e=ENV[opts.env]; if(alpha<0.02) return; ctx.save(); ctx.globalAlpha=alpha*e.ledA; ctx.lineCap='round'; ctx.lineJoin='round';
  ctx.strokeStyle=SEEN; ctx.lineWidth=width||4; ctx.shadowColor=SEEN; ctx.shadowBlur=e.glow; path(ctx,pts); ctx.stroke();
  ctx.shadowBlur=0; ctx.strokeStyle=SEEN_HI; ctx.lineWidth=Math.max(1,(width||4)*0.35); path(ctx,pts); ctx.stroke(); ctx.restore(); }
function path(ctx,pts){ ctx.beginPath(); pts.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1])); }
function glyph(ctx,cx,cy,s,kind,col){ ctx.save(); ctx.strokeStyle=col; ctx.fillStyle=col; ctx.lineWidth=Math.max(1.6,s*0.13); ctx.lineCap='round'; ctx.lineJoin='round';
  if(kind==='pedestrian'){
    ctx.beginPath(); ctx.arc(cx+s*0.08,cy-s*0.78,s*0.17,0,7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(cx+s*0.02,cy-s*0.5); ctx.lineTo(cx-s*0.08,cy+s*0.1); ctx.lineTo(cx-s*0.42,cy+s*0.78); ctx.moveTo(cx-s*0.08,cy+s*0.1); ctx.lineTo(cx+s*0.12,cy+s*0.42); ctx.lineTo(cx+s*0.2,cy+s*0.8);
    ctx.moveTo(cx+s*0.02,cy-s*0.45); ctx.lineTo(cx-s*0.32,cy-s*0.12); ctx.moveTo(cx+s*0.0,cy-s*0.42); ctx.lineTo(cx+s*0.3,cy-s*0.05); ctx.stroke();
  } else {
    const wr=s*0.36; ctx.beginPath(); ctx.arc(cx-s*0.56,cy+s*0.3,wr,0,7); ctx.stroke(); ctx.beginPath(); ctx.arc(cx+s*0.56,cy+s*0.3,wr,0,7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx-s*0.56,cy+s*0.3); ctx.lineTo(cx-s*0.18,cy-s*0.28); ctx.lineTo(cx+s*0.36,cy-s*0.28); ctx.lineTo(cx+s*0.56,cy+s*0.3);
    ctx.moveTo(cx-s*0.56,cy+s*0.3); ctx.lineTo(cx+s*0.02,cy+s*0.3); ctx.lineTo(cx+s*0.36,cy-s*0.28); ctx.moveTo(cx-s*0.18,cy-s*0.28); ctx.lineTo(cx+s*0.02,cy+s*0.3);
    ctx.moveTo(cx-s*0.3,cy-s*0.42); ctx.lineTo(cx-s*0.06,cy-s*0.42); ctx.moveTo(cx+s*0.36,cy-s*0.28); ctx.lineTo(cx+s*0.3,cy-s*0.5); ctx.lineTo(cx+s*0.46,cy-s*0.52); ctx.stroke();
  }
  ctx.restore(); }
function rider(ctx,x,yBase,hgt,kind,alpha,blur,col,dir){ // soft ghost figure (cyclist or walker) standing on yBase; dir -1 faces left
  ctx.save(); if(dir===-1){ ctx.translate(x,0); ctx.scale(-1,1); ctx.translate(-x,0); } ctx.globalAlpha=alpha; if(blur) ctx.filter=`blur(${blur}px)`; ctx.fillStyle=col||'#E9E7EE'; ctx.strokeStyle=col||'#E9E7EE'; ctx.lineCap='round';
  if(kind==='pedestrian'){ ctx.lineWidth=hgt*0.11; ctx.beginPath(); ctx.arc(x,yBase-hgt*0.9,hgt*0.08,0,7); ctx.fill(); ctx.beginPath(); ctx.moveTo(x,yBase-hgt*0.78); ctx.lineTo(x,yBase-hgt*0.4); ctx.lineTo(x-hgt*0.1,yBase); ctx.moveTo(x,yBase-hgt*0.4); ctx.lineTo(x+hgt*0.1,yBase); ctx.stroke(); }
  else { const wr=hgt*0.2; ctx.lineWidth=hgt*0.035; ctx.beginPath(); ctx.arc(x-hgt*0.28,yBase-wr,wr,0,7); ctx.stroke(); ctx.beginPath(); ctx.arc(x+hgt*0.3,yBase-wr,wr,0,7); ctx.stroke();
    ctx.lineWidth=hgt*0.1; ctx.beginPath(); ctx.moveTo(x-hgt*0.02,yBase-hgt*0.45); ctx.lineTo(x+hgt*0.12,yBase-hgt*0.8); ctx.lineTo(x+hgt*0.26,yBase-hgt*0.58); ctx.stroke();
    ctx.beginPath(); ctx.arc(x+hgt*0.15,yBase-hgt*0.93,hgt*0.08,0,7); ctx.fill(); ctx.lineWidth=hgt*0.07; ctx.beginPath(); ctx.moveTo(x-hgt*0.02,yBase-hgt*0.45); ctx.lineTo(x+hgt*0.08,yBase-hgt*0.22); ctx.stroke(); }
  ctx.restore(); }

// side lights: which side / front strips are lit (detection only)
function stripAlpha(){ const a={L:0,R:0,F:0,gL:0,gR:0,gF:0,hot:{L:[],R:[],F:[]}}; const fs=!!S.failsafe;
  S.users.forEach(u=>{ if(!u.info||u.ledFade<0.02||u.kind==='car') return; const r=u.info.r; const lv=Math.max(1,Math.min(3,u.level||1)); const len=[0,0.3,0.6,1][lv]; const la=fs?0:u.ledFade;
    if(r.ry>CAR_L/2-0.3 && Math.abs(r.rx)<4.5){ a.F=Math.max(a.F,la); a.gF=Math.max(a.gF,u.ledFade); a.hot.F.push({p:Math.max(-1,Math.min(1,r.rx/2.5)),a:la,ga:u.ledFade,len,kind:u.kind}); }
    else { const sd=r.rx<0?'L':'R'; a[sd]=Math.max(a[sd],la); a['g'+sd]=Math.max(a['g'+sd],u.ledFade); a.hot[sd].push({p:Math.max(-1,Math.min(1,r.ry/(CAR_L/2))),a:la,ga:u.ledFade,len,kind:u.kind,ry:r.ry}); } });
  return a; }
function segOn(lo,hi,center,len){ const span=(hi-lo)*len, half=span/2; const c=Math.max(lo+half,Math.min(hi-half,center)); return [c-half,c+half]; }

// level state shown to people (0 Baseline … 4 Failsafe)
function conceptState(){ const P=S.primary, top=S.top;
  const who = P ? (P.kind==='pedestrian' ? 'the pedestrian ahead' : `the cyclist on the ${P.info.r.rx<0?'left':'right'}`) : '';
  const sideW = P && P.kind!=='pedestrian' ? (P.info.r.rx<0?'left':'right') : 'front';
  if(S.failsafe){ return {n:4, label:'! · Failsafe', desc:`Existing emergency braking, with a reason: "Braking · ${S.failsafe.u.kind==='pedestrian'?'pedestrian crossing':'cyclist alongside'}". Outside, the brake lights take over.`}; }
  if(top>=3 && P) return {n:3, label:'3 · Urgent', desc:`Visual + haptic + sound for ${who}: full mirror outline with a fast sweep, the panel edge sweeps to the ${sideW}, a chime from the ${sideW}.`};
  if(top===2 && P) return {n:2, label:'2 · Caution', desc:`Visual + haptic for ${who}: the mirror light grows and sweeps, the panel names them, and the accelerator pushes back.`};
  if(top===1 && P) return {n:1, label:'1 · Aware', desc:`A soft directional cue for ${who}: panel icon, a small steady mirror light, and a short exterior light so they know they're detected.`};
  return {n:0, label:'0 · Baseline', desc:'Nothing relevant. Seen stays quiet.'}; }

// ---------- top view ----------
const topCv=document.getElementById('top');
function drawTop(){
  const {ctx,w,h}=fit(topCv), c=S.car; const t=S.t;
  const ppm = w/15, camX = Math.abs(c.x)>4 ? c.x : 0, camY=c.y;
  const X = x => w/2 + (x-camX)*ppm, Y = y => h*0.64 - (y-camY)*ppm;
  ctx.fillStyle='#0B0B10'; ctx.fillRect(0,0,w,h);
  const TOPROT = liveWorld() && c.road; if(TOPROT){ ctx.save(); ctx.translate(X(c.x),Y(c.y)); ctx.rotate(-c.theta); ctx.translate(-X(c.x),-Y(c.y)); }
  if(TOPROT){ drawTopLive(ctx,w,h,X,Y,ppm); } else {
  ctx.fillStyle='#16161D'; ctx.fillRect(X(LANE.walkL),0,(LANE.walkR-LANE.walkL)*ppm,h);
  ctx.fillStyle='#1E1E27'; ctx.fillRect(X(LANE.bikeL),0,(LANE.parkR-LANE.bikeL)*ppm,h);
  INTERS.forEach(I=>{ if(Y(I.y0)<-20||Y(I.y1)>h+20) return; ctx.fillStyle='#1E1E27';
    if(I.dir<=0) ctx.fillRect(0,Y(I.y1),Math.max(0,X(LANE.bikeL)),(I.y1-I.y0)*ppm);
    if(I.dir>=0) ctx.fillRect(X(LANE.parkR),Y(I.y1),Math.max(0,w-X(LANE.parkR)),(I.y1-I.y0)*ppm); });
  ctx.fillStyle='#18251F'; ctx.fillRect(X(LANE.bikeL),0,(LANE.bikeR-LANE.bikeL)*ppm,h);
  ctx.strokeStyle='rgba(255,255,255,.22)'; ctx.lineWidth=1.2; ctx.beginPath(); ctx.moveTo(X(LANE.bikeR),0); ctx.lineTo(X(LANE.bikeR),h); ctx.stroke();
  ctx.setLineDash([ppm*1.5,ppm*1.5]); ctx.lineDashOffset=-(camY*ppm)%(ppm*3); ctx.beginPath(); ctx.moveTo(X(LANE.carR),0); ctx.lineTo(X(LANE.carR),h); ctx.stroke(); ctx.setLineDash([]);
  if(preset==='pedYield'){ ctx.fillStyle='rgba(255,255,255,.28)'; for(let x=LANE.bikeL; x<LANE.parkR; x+=0.9) ctx.fillRect(X(x),Y(43.5),0.5*ppm,3*ppm); }
  for(let y=Math.floor((camY-20)/12)*12; y<camY+30; y+=12) glyph(ctx,X(-2.85),Y(y),ppm*0.32,'cyclist','rgba(255,255,255,.18)');
  if(preset!=='carBike') for(let y=Math.floor((camY-25)/6.5)*6.5; y<camY+30; y+=6.5){ if(Math.abs(y-43)<4 && preset==='pedYield') continue; if(atInter(y,1,3)) continue; carTop(ctx,X(2.55),Y(y),0,ppm,false); }
  }
  if(opts.env==='rain'){ ctx.strokeStyle='rgba(200,215,235,.12)'; ctx.lineWidth=1; for(let i=0;i<70;i++){ const rx=(i*97.13+t*40)%w, ry=(i*53.7+t*260)%h; ctx.beginPath(); ctx.moveTo(rx,ry); ctx.lineTo(rx-2,ry+9); ctx.stroke(); } }
  if(opts.env==='day'){ ctx.fillStyle='rgba(255,255,255,.05)'; ctx.fillRect(0,0,w,h); }
  // road users
  S.users.forEach(u=>{ const ux=X(u.x), uy=Y(u.y), lv=(S.failsafe&&S.failsafe.u===u)?4:u.level;
    if(u.kind==='car'){ const uth=Math.atan2(u.vx||0,u.vy||1); ctx.save(); ctx.translate(ux,uy); ctx.rotate(uth); ctx.translate(-ux,-uy); carTop(ctx,ux,uy,0,ppm,false); ctx.fillStyle='#5A5F6E'; rr(ctx,ux-CAR_W/2*ppm,uy-CAR_L/2*ppm,CAR_W*ppm,CAR_L*ppm,CAR_W*ppm*0.3); ctx.fill(); ctx.fillStyle='#262833'; rr(ctx,ux-CAR_W*0.4*ppm,uy-CAR_L*0.24*ppm,CAR_W*0.8*ppm,CAR_L*0.42*ppm,6); ctx.fill();
      if(u.info&&u.info.bsd){ const txt='Blind-spot light'; ctx.font=`600 10px ${FONT}`; const tw=ctx.measureText(txt).width+12; const bx=ux-CAR_W/2*ppm-6-tw; ctx.fillStyle='#FFB020'; rr(ctx,bx,uy-9,tw,18,9); ctx.fill(); ctx.fillStyle='#1A1206'; ctx.textAlign='left'; ctx.fillText(txt,bx+6,uy+3.5); } ctx.restore(); return; }
    ctx.fillStyle=lv>=3?'#2A0F40':'#24242E'; ctx.beginPath(); ctx.arc(ux,uy,0.62*ppm,0,7); ctx.fill();
    ctx.strokeStyle=lv>=2?SEEN:'rgba(255,255,255,.35)'; ctx.lineWidth=lv>=3?2.5:1.2; ctx.stroke();
    glyph(ctx,ux,uy,0.42*ppm,u.kind,'#F2F2F6');
    if(lv>0){ const txt=LEVELS[lv]; ctx.font=`600 10px ${FONT}`; const tw=ctx.measureText(txt).width+12; const bx=u.kind==='pedestrian'?ux-tw-0.8*ppm:ux+0.8*ppm;
      ctx.fillStyle=lv>=2?SEEN:'#2C2C38'; rr(ctx,bx,uy-9,tw,18,9); ctx.fill(); ctx.fillStyle='#fff'; ctx.textAlign='left'; ctx.fillText(txt,bx+6,uy+3.5); }
  });
  // ego car + strips
  const A=stripAlpha();
  ctx.save(); ctx.translate(X(c.x),Y(c.y)); ctx.rotate(c.theta); carTop(ctx,0,0,0,ppm,true);
  const hw=CAR_W/2*ppm+1.5, hl=CAR_L/2*ppm;
  if(c.sig && Math.floor(c.blink*2.4)%2===0){ ctx.fillStyle='#FFB020'; const sx=(c.sig==='L'?-1:1)*(hw-3); ctx.fillRect(sx-2.5,-hl+2,5,5); ctx.fillRect(sx-2.5,hl-7,5,5); }
  ['L','R'].forEach(sd=>A.hot[sd].forEach(hs=>{ const x=(sd==='L'?-1:1)*hw; const [y0,y1]=segOn(-hl*0.75,hl*0.7,-hs.p*hl*0.7,hs.len); glowLine(ctx,[[x,y0],[x,y1]],hs.a*0.9,3); }));
  A.hot.F.forEach(hs=>{ const [x0,x1]=segOn(-hw*0.75,hw*0.75,hs.p*hw*0.75,hs.len); glowLine(ctx,[[x0,-hl-1.5],[x1,-hl-1.5]],hs.a*0.9,3); });
  if(S.failsafe){ ctx.save(); ctx.fillStyle='#FF3B30'; ctx.shadowColor='#FF3B30'; ctx.shadowBlur=14; ctx.fillRect(-hw*0.8,hl-3,hw*1.6,4); ctx.restore(); }
  ctx.restore();
  if(S.t-S.lastSlowSound<1.6 && opts.sndOut){ ctx.fillStyle='#F2F2F6'; ctx.font=`600 12px ${FONT}`; ctx.textAlign='center'; ctx.fillText('♪ slowing down', X(c.x), Y(c.y+CAR_L/2+1.4)); }
  if(TOPROT) ctx.restore();
}
function drawTopLive(ctx,w,h,X,Y,ppm){ const c=S.car, rad=Math.hypot(w,h)/ppm;
  const quad=(R,s0,s1,l0,l1,col)=>{ const pts=[fromRoad(R,s0,l0),fromRoad(R,s1,l0),fromRoad(R,s1,l1),fromRoad(R,s0,l1)]; ctx.fillStyle=col; ctx.beginPath(); pts.forEach((p,i)=>i?ctx.lineTo(X(p[0]),Y(p[1])):ctx.moveTo(X(p[0]),Y(p[1]))); ctx.closePath(); ctx.fill(); };
  const line=(R,s0,s1,l,dash)=>{ const a=fromRoad(R,s0,l), b=fromRoad(R,s1,l); ctx.strokeStyle='rgba(255,255,255,.22)'; ctx.lineWidth=1.2; ctx.setLineDash(dash?[ppm*1.5,ppm*1.5]:[]); ctx.beginPath(); ctx.moveTo(X(a[0]),Y(a[1])); ctx.lineTo(X(b[0]),Y(b[1])); ctx.stroke(); ctx.setLineDash([]); };
  const near=PHYS.filter(R=>Math.abs(toRoad(R,c.x,c.y).l)<rad+14);
  near.forEach(R=>{ const p=toRoad(R,c.x,c.y), s0=Math.max(roadStart(R),p.s-rad), s1=Math.min(roadEnd(R),p.s+rad); if(s1<=s0) return;
    quad(R,s0,s1,LV.road[0]-LV.walk,LV.road[1]+LV.walk,'#16161D'); quad(R,s0,s1,LV.road[0],LV.road[1],'#1E1E27'); });
  near.forEach(R=>{ const p=toRoad(R,c.x,c.y), js=junctionsOf(R), cuts=[[0,roadStart(R)],...js.map(J=>J.band),[roadEnd(R),0]];
    for(let i=0;i<cuts.length-1;i++){ const a=Math.max(cuts[i][1],p.s-rad), b=Math.min(cuts[i+1][0],p.s+rad); if(b<=a) continue;
      LV.bikes.forEach(([l0,l1])=>{ quad(R,a,b,l0,l1,'#18251F'); line(R,a,b,l0); line(R,a,b,l1); }); line(R,a,b,LV.centre,true);
      LV.parks.forEach(([l,dir])=>{ for(let s=cuts[i][1]+5; s<cuts[i+1][0]-4; s+=6.5){ if(s<p.s-rad||s>p.s+rad) continue; const q=fromRoad(R,s,l); carTop(ctx,X(q[0]),Y(q[1]),headingOf(R)+(dir<0?Math.PI:0),ppm,false); } }); }
    // dead-end walls
    [roadStart(R),roadEnd(R)].forEach(se=>{ if(Math.abs(se-p.s)>rad) return; quad(R,se-(se>p.s?0:8),se+(se>p.s?8:0),LV.road[0]-LV.walk,LV.road[1]+LV.walk,'#3A3440'); }); }); }
function carTop(ctx,x,y,th,ppm,ego){ ctx.save(); ctx.translate(x,y); ctx.rotate(th); const w=CAR_W*ppm,l=CAR_L*ppm;
  if(ego){ const g=ctx.createLinearGradient(-w/2,0,w/2,0); g.addColorStop(0,'#8E9098'); g.addColorStop(0.5,'#E4E5EA'); g.addColorStop(1,'#8E9098'); ctx.fillStyle=g; }
  else ctx.fillStyle='#2B2B35';
  rr(ctx,-w/2,-l/2,w,l,w*0.3); ctx.fill();
  ctx.fillStyle=ego?'#1A1B22':'#202029'; rr(ctx,-w*0.4,-l*0.24,w*0.8,l*0.42,w*0.18); ctx.fill();
  if(ego){ ctx.fillStyle='rgba(255,255,255,.18)'; rr(ctx,-w*0.36,-l*0.22,w*0.72,l*0.1,4); ctx.fill(); ctx.fillStyle='#E5322D'; ctx.fillRect(-w*0.38,l/2-2.5,w*0.76,2); }
  ctx.restore(); }

// ---------- instrument panel ----------
const panelCv=document.getElementById('panel')||(()=>{ const c=document.createElement('canvas'); c.width=1080; c.height=453; c.dataset.w=540; c.dataset.h=226.5; return c; })(); let panelAnim={icon:0, crit:0, speedX:0.5};
// Instrument panel · design "03_Aware": speed + limit (left), gear + turn arrows (top), car in a field of dots
// that light up toward each detected road user and animate with the risk level, navigation + charge (right).
const PANEL_W=2576, PANEL_H=1080, MONO='"JetBrains Mono","SF Mono",ui-monospace,Menlo,monospace';
const PDOTS=(()=>{ const out=[], cx=1258, cy=590, rings=7; for(let i=0;i<rings;i++){ const r=205+i*21; const n=Math.round(2*Math.PI*r/25); for(let k=0;k<n;k++){ const a=k/n*Math.PI*2+(i%2)*Math.PI/n; out.push({i,a,x:cx+Math.sin(a)*r,y:cy-Math.cos(a)*r}); } } return {list:out,cx,cy,rings}; })();
// ---------- instrument cluster · "Instrument cluster" v3 (team artifact) ----------
// Geometry in cqw like the source (1 cqw = 1% of the bezel width = 25.76 units); positions in % of the screen.
// Dot field: 7 rings (r = .28 … .46 of the field, 58 dots per unit circumference). Every road user is a soft gaussian
// "hot spot" on the rings: relevant cyclists/pedestrians colour it by level (1 purple · 2 amber · 3 red, blinking),
// anything not relevant (and cars) stays white. Slowing down = arcs ahead + 50 sign; turn hold = lane-assist lines.
const BZW=PANEL_W*0.93, CQ=BZW/100, BZ={x:(PANEL_W-BZW)/2,y:(PANEL_H-BZW*807/1950)/2,w:BZW,h:BZW*807/1950};   // inset so the bezel's outer glow shows
const SCR={x:BZ.x+2*CQ,y:BZ.y+2*CQ,w:BZ.w-4*CQ,h:BZ.h-4*CQ}, SP=(px,py)=>[SCR.x+px*SCR.w, SCR.y+py*SCR.h];
const DOTF={c:SP(.504,.5), w:.27*SCR.w, rings:[]}; for(let i=0;i<7;i++){ const r=.28+i*.03; DOTF.rings.push({r,n:Math.round(r*2*Math.PI*58)}); }
const CPAL={1:[[0,150,125,190],[.5,150,70,235],[1,214,110,255],[1.35,244,200,255]], 2:[[0,150,125,190],[.5,235,160,30],[1,255,205,50],[1.35,255,240,160]],
  3:[[0,150,125,190],[.5,225,40,45],[1,255,55,55],[1.35,255,150,130]], w:[[0,150,125,190],[1,240,240,245],[1.35,250,250,255]]};
const CARIMG=new Image(); CARIMG.src='img/car-top.png';
const HL_PATHS=['M22.9414 0.0224609C27.8655 0.262274 33.1416 2.00888 36.5342 5.72559C38.3573 7.72289 39.4253 10.2152 39.2646 12.9443C39.1002 15.741 37.5885 18.2388 35.5225 20.0723C31.5401 23.6057 25.8188 25.0159 20.5879 24.7588C19.2656 24.6937 18.0464 24.2968 17.1445 23.2891C16.8992 23.0129 16.6957 22.7022 16.542 22.3662C16.3652 21.9774 16.1854 21.3208 16.0713 20.8955C15.5758 19.0474 15.274 17.1528 15.1719 15.2422C15.1402 14.1531 15.1407 13.9068 15.1406 13.0449C15.2652 9.78935 15.821 6.83446 17.0117 3.78613C17.3853 2.82984 17.6988 1.92201 18.4805 1.23242C19.8389 0.0342373 21.2353 -0.0606359 22.9414 0.0224609ZM22.5947 2.29492C21.8286 2.26663 21.1305 2.21318 20.5273 2.77832C20.0445 3.23065 19.7987 3.9868 19.5625 4.59961C18.4556 7.47331 17.9851 10.1485 17.8604 13.2031L17.8594 13.3711C17.8586 13.9442 17.8711 14.5173 17.8975 15.0898L17.8906 15.2139C17.9939 16.6064 18.2596 19.1836 18.792 20.4736C18.9349 20.8209 19.1357 21.1408 19.3857 21.4209C19.9539 22.067 20.7588 22.4564 21.6182 22.501C22.4736 22.5485 23.4755 22.4577 24.3447 22.3623C29.5392 21.7919 36.1422 18.6571 36.5859 12.7471C36.7381 10.721 35.7676 8.58092 34.3975 7.0957C31.4332 3.88239 26.8665 2.46096 22.5947 2.29492Z',
 'M11.0249 18.7689C11.2884 18.7517 11.5328 18.8014 11.7632 18.9334C12.0504 19.1009 12.2589 19.3762 12.3424 19.6981C12.4293 20.0239 12.3809 20.3713 12.2082 20.6613C12.0686 20.8982 11.9328 20.9976 11.6883 21.1256C11.011 21.4797 10.3013 21.8086 9.61277 22.1419L5.49315 24.1318L3.00065 25.3375C2.60888 25.5277 1.82802 25.9331 1.43871 26.0377C1.10427 26.0454 0.812694 26.0163 0.531306 25.8125C0.257222 25.6152 0.0728924 25.3169 0.0190083 24.9837C-0.087471 24.3203 0.263297 23.8805 0.823219 23.6077C1.37559 23.3386 1.92766 23.0683 2.4812 22.8013L5.56744 21.3115L8.73135 19.7825C9.1898 19.5609 10.5794 18.8373 11.0249 18.7689Z',
 'M10.8914 7.56435C11.1975 7.53305 11.4246 7.53771 11.7109 7.68724C12.0058 7.84196 12.2272 8.1073 12.3266 8.42511C12.4304 8.76182 12.3903 9.12643 12.216 9.43261C12.0806 9.66828 11.9233 9.78848 11.684 9.91331C11.0229 10.2582 10.3268 10.58 9.65427 10.9041L5.73227 12.8005L3.0493 14.0985C2.69503 14.2703 1.87235 14.6938 1.52649 14.7954C1.24044 14.8472 0.966692 14.819 0.702549 14.691C0.38756 14.5348 0.151895 14.2547 0.0522581 13.9175C-0.119674 13.343 0.144315 12.7446 0.67263 12.4718C1.35376 12.1203 2.04471 11.7938 2.73532 11.4609L6.65898 9.56745L9.34622 8.26656C9.75287 8.06983 10.4942 7.6851 10.8914 7.56435Z',
 'M10.9182 1.88757C11.2057 1.8548 11.4613 1.88192 11.7216 2.01887C12.0123 2.17531 12.2301 2.43957 12.3281 2.75484C12.4325 3.09379 12.3895 3.46101 12.2097 3.76667C12.0824 3.98733 11.9288 4.11391 11.7053 4.23042C11.0494 4.57238 10.3597 4.89388 9.69366 5.21568L5.75831 7.11577L3.15617 8.37529C2.72043 8.58724 1.89704 9.02021 1.47343 9.13308C1.19489 9.17435 0.898192 9.13053 0.650435 8.9941C0.361836 8.8338 0.147404 8.56696 0.0529227 8.25065C-0.125453 7.63476 0.159433 7.05562 0.721564 6.77375C1.44381 6.41159 2.17122 6.06411 2.89868 5.7126L7.03392 3.71318L9.48555 2.52927C9.83488 2.36074 10.5801 1.97435 10.9182 1.88757Z',
 'M9.83865 13.5689C10.6261 13.2181 11.1548 12.7732 11.9766 13.4102L12.1102 13.5501L12.2247 13.7266C12.2647 13.807 12.3184 13.8889 12.316 13.9742L12.3605 14.0491L12.3942 14.2878C12.3873 14.4087 12.3801 14.5207 12.3683 14.6413L12.247 14.9384L12.1686 15.0633C12.033 15.2388 11.8742 15.3732 11.6754 15.472C11.0432 15.7865 10.4045 16.0906 9.76832 16.3972L6.04507 18.196L3.15444 19.5934C2.64408 19.8401 2.10594 20.115 1.57996 20.324C1.36485 20.3992 1.12213 20.3746 0.906716 20.313C-0.0349668 20.0997 -0.322216 18.6391 0.494853 18.1377C1.19574 17.7074 2.10791 17.3122 2.85489 16.9517L7.84313 14.5456L8.00153 14.4603L8.21531 14.3624L8.34521 14.3004L9.27943 13.8478L9.41749 13.7834L9.65278 13.6677C9.71093 13.6413 9.78114 13.5999 9.83865 13.5689Z'];
let HL2D=null, ARC2D=null, SIG2D=null;
const sstep=(a,b,x)=>{ x=Math.max(0,Math.min(1,(x-a)/(b-a))); return x*x*(3-2*x); };
function cpal(st,m){ let i=1; while(i<st.length-1&&m>st[i][0]) i++; const a=st[i-1], b=st[i], f=Math.max(0,Math.min(1,(m-a[0])/(b[0]-a[0]))); return [a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f,a[3]+(b[3]-a[3])*f]; }
function ellRect(ctx,x,y,w,h,rx,ry){ ctx.beginPath(); ctx.moveTo(x+rx,y); ctx.lineTo(x+w-rx,y); ctx.ellipse(x+w-rx,y+ry,rx,ry,0,-Math.PI/2,0); ctx.lineTo(x+w,y+h-ry); ctx.ellipse(x+w-rx,y+h-ry,rx,ry,0,0,Math.PI/2);
  ctx.lineTo(x+rx,y+h); ctx.ellipse(x+rx,y+h-ry,rx,ry,0,Math.PI/2,Math.PI); ctx.lineTo(x,y+ry); ctx.ellipse(x+rx,y+ry,rx,ry,0,Math.PI,Math.PI*1.5); ctx.closePath(); }
// icons from the cluster reference (24×24 viewBox, stroked)
function badgeIcon(ctx,kind){ const circ=(x,y,r,f)=>{ ctx.beginPath(); ctx.arc(x,y,r,0,6.283); f?ctx.fill():ctx.stroke(); };
  if(kind==='cyclist'){ circ(5.5,16.5,3.4); circ(18.5,16.5,3.4); ctx.stroke(new Path2D('M5.5 16.5L9.5 11H15M9.5 11L12 16.5L15 11L18.5 16.5M5.5 16.5H12')); ctx.stroke(new Path2D('M9.5 10.5L11.8 7L15.2 9.6')); circ(12.6,4.2,1.5,true); }
  else if(kind==='pedestrian'){ circ(12.5,4.5,1.7,true); ctx.stroke(new Path2D('M12.3 8L11.5 14M12.2 9L9.2 12M12.2 9L15 12.2M11.5 14L8.8 20M11.5 14L14.5 17L14 20.5')); }
  else { ctx.stroke(new Path2D('M3.5 15.5V12.3L6.3 8.8H14.8L18.7 12H20.5V15.5Z')); circ(7.5,16.2,1.9); circ(16.5,16.2,1.9); } }
function drawPanel(){ if(opts.cluster==='3d' && typeof drawPanelV4==='function') return drawPanelV4();
  const {ctx,w,h}=fit(panelCv), c=S.car, t=S.t, fs=S.failsafe, A=panelAnim;
  if(!HL2D){ HL2D=HL_PATHS.map(d=>new Path2D(d)); ARC2D=[new Path2D('M116.079 63.8583C116.079 37.1874 90.8771 15.5664 59.7893 15.5664C28.7016 15.5664 3.5 37.1874 3.5 63.8583'), new Path2D('M116.079 30.0453C106.44 13.2194 84.8626 1.5 59.7899 1.5C34.7172 1.5 13.1396 13.2194 3.5011 30.0453')];
    SIG2D={L:new Path2D('M25 5H12V1L1 10l11 9v-4h13z'), R:new Path2D('M1 5h13V1l11 9-11 9v-4H1z')}; }
  ctx.clearRect(0,0,w,h); const k=Math.min(w/PANEL_W,h/PANEL_H); ctx.save(); ctx.translate((w-PANEL_W*k)/2,(h-PANEL_H*k)/2); ctx.scale(k,k);
  const FONTI='"Inter","Helvetica Neue",Arial,sans-serif';
  // ---- bezel + screen ----
  ctx.fillStyle='#0b0713'; ctx.fillRect(0,0,PANEL_W,PANEL_H);
  // bezel: purple outer glow (0 0 6cqw rgba(160,60,255,.35)), 0.3cqw ring #2b2338, inner glow along the bottom (inset 0 -.4cqw 1cqw rgba(190,90,255,.5))
  ctx.save(); ellRect(ctx,BZ.x,BZ.y,BZ.w,BZ.h,9*CQ,6*CQ); ctx.shadowColor='rgba(160,60,255,.35)'; ctx.shadowBlur=6*CQ; ctx.fillStyle='#050308'; ctx.fill(); ctx.fill(); ctx.restore();
  ellRect(ctx,BZ.x-0.15*CQ,BZ.y-0.15*CQ,BZ.w+0.3*CQ,BZ.h+0.3*CQ,9.15*CQ,6.15*CQ); ctx.strokeStyle='#2b2338'; ctx.lineWidth=0.3*CQ; ctx.stroke();
  ctx.save(); ellRect(ctx,BZ.x,BZ.y,BZ.w,BZ.h,9*CQ,6*CQ); ctx.clip(); ctx.beginPath(); ctx.rect(BZ.x-4*CQ,BZ.y-4*CQ,BZ.w+8*CQ,BZ.h+8*CQ); ellRect(ctx,BZ.x,BZ.y,BZ.w,BZ.h,9*CQ,6*CQ);
  ctx.shadowColor='rgba(190,90,255,.5)'; ctx.shadowBlur=1*CQ; ctx.shadowOffsetY=-0.4*CQ; ctx.fillStyle='#000'; ctx.fill('evenodd'); ctx.restore();
  ctx.save(); ellRect(ctx,SCR.x,SCR.y,SCR.w,SCR.h,8*CQ,5*CQ); ctx.clip();
  ctx.save(); ctx.translate(SCR.x+SCR.w/2,SCR.y+SCR.h/2); ctx.scale(1,SCR.h/SCR.w); const bg=ctx.createRadialGradient(0,0,0,0,0,SCR.w*0.62);
  bg.addColorStop(0,'#1d1233'); bg.addColorStop(0.55,'#120a20'); bg.addColorStop(1,'#0a0614'); ctx.fillStyle=bg; ctx.fillRect(-SCR.w,-SCR.w,SCR.w*2,SCR.w*2); ctx.restore();
  // side panels
  ctx.fillStyle='rgba(10,6,18,.7)'; const py0=SCR.y+.14*SCR.h, ph=.66*SCR.h, pw=.12*SCR.w;
  [[SCR.x+.02*SCR.w,[[.6,0],[1,.15],[1,.85],[.6,1],[0,.5]]],[SCR.x+SCR.w-.02*SCR.w-pw,[[.4,0],[0,.15],[0,.85],[.4,1],[1,.5]]]].forEach(([x0,pts])=>{ ctx.beginPath(); pts.forEach(([a,b],i)=>i?ctx.lineTo(x0+a*pw,py0+b*ph):ctx.moveTo(x0+a*pw,py0+b*ph)); ctx.closePath(); ctx.fill(); });
  // ---- mode animations (slowing down = automatic braking; lane assist = turn hold) ----
  const slow=!!fs, tb=S.turnBlock, lane=!!(tb && t-tb.t<2.6), dir=lane?(tb.dir<0?-1:1):(A.dir||-1); A.dir=dir;
  const ease=x=>1-Math.pow(1-x,3); if(slow&&!A.slowOn) A.t0=t; if(lane&&!A.laneOn) A.t1=t; A.slowOn=slow; A.laneOn=lane;
  const pulse=(t0,P)=>{ const u=((t-(t0||0))%P)/P; return u<.3?ease(u/.3):Math.pow(1-(u-.3)/.7,2); };
  A.K=(A.K||0)+((lane?pulse(A.t1,3.6):0)-(A.K||0))*(lane?.25:.08); A.Ks=(A.Ks||0)+((slow?pulse(A.t0,2):0)-(A.Ks||0))*(slow?.25:.08);
  A.sl=(A.sl||0)+((slow?1:0)-(A.sl||0))*0.08;
  // ---- dot field ----
  if(!A.u) A.u={};
  const objs=[], blink=.3+.7*(.5+.5*Math.sin(t*7.5));
  S.users.forEach(u=>{ if(!u.info||!u.info.r) return; const r=u.info.r, d=Math.hypot(r.rx,r.ry), ang=Math.atan2(r.rx,r.ry), isCar=u.kind==='car';
    const relevant=(fs&&fs.u===u) || (!isCar && u.info.inPath) || (u.level||0)>=2, L=(fs&&fs.u===u)?3:Math.max(1,Math.min(3,u.level||1));
    const st=A.u[u.id]||(A.u[u.id]={e:0}); st.e+=((1-sstep(5,32,d))-st.e)*0.12; if(st.e<0.01) return;
    const R=isCar?.37:.31; st.a=(st.a||0)+(((relevant&&L>=2)?1:0)-(st.a||0))*.15; if(relevant&&L>=2) st.L=L;
    objs.push({x:Math.sin(ang)*R, y:-Math.cos(ang)*R, s:isCar?.26:.15, pk:isCar?1:1.35, e:st.e*(relevant&&L===3?blink:1), p:relevant?CPAL[L]:CPAL.w, kind:u.kind, eb:st.e, st}); });
  const W=DOTF.w, dr0=W*.0042; let glow=false;
  DOTF.rings.forEach(R=>{ for(let j=0;j<R.n;j++){ const a=j/R.n*6.2832, px=Math.cos(a)*R.r, py=Math.sin(a)*R.r; let m=0, pp=null;
      for(const o of objs){ const dx=px-o.x, dy=py-o.y, v=o.e*o.pk*Math.exp(-(dx*dx+dy*dy)/(2*o.s*o.s)); if(v>m){ m=v; pp=o.p; } }
      let col=[150,125,190], al=.42, sz=1; if(m>=.01&&pp){ col=cpal(pp,m); al=Math.min(1,.42+.58*m); sz=1+.8*sstep(.72,1,m)+.6*sstep(1,1.35,m); }
      if(sz>1.02){ const gc=pp[pp.length-2]; ctx.shadowColor=`rgba(${gc[1]},${gc[2]},${gc[3]},.85)`; ctx.shadowBlur=W*.015; glow=true; } else if(glow){ ctx.shadowBlur=0; glow=false; }
      ctx.beginPath(); ctx.arc(DOTF.c[0]+px*W, DOTF.c[1]+py*W, dr0*sz, 0, 6.283); ctx.fillStyle=`rgba(${col[0]|0},${col[1]|0},${col[2]|0},${al.toFixed(2)})`; ctx.fill(); } });
  ctx.shadowBlur=0;
  // ---- car (nudged by lane assist) ----
  const cw=5.2*CQ, chh=CARIMG.naturalWidth?cw*CARIMG.naturalHeight/CARIMG.naturalWidth:cw*190/101, ccx=DOTF.c[0]+dir*A.K*.3*CQ;
  ctx.save(); ctx.shadowColor='rgba(0,0,0,.8)'; ctx.shadowBlur=1.2*CQ; if(CARIMG.complete&&CARIMG.naturalWidth) ctx.drawImage(CARIMG,ccx-cw/2,DOTF.c[1]-chh/2,cw,chh); ctx.restore();
  // ---- Danger / Imminent: a badge with the road user's icon on its spot (3.3cqw; yellow at Danger, red blinking at Imminent) ----
  if(opts.icons!=='off') objs.forEach(o=>{ const a=o.eb*o.st.a*(o.st.L===3?.55+.45*(blink-.3)/.7:1); if(a<.01) return; const L=o.st.L||2, bx=DOTF.c[0]+o.x*W, by=DOTF.c[1]+o.y*W, br=3.3*CQ/2;
    ctx.save(); ctx.globalAlpha=Math.min(1,a);
    ctx.shadowColor=L===3?'rgba(255,55,55,.75)':'rgba(255,205,50,.7)'; ctx.shadowBlur=1.2*CQ;
    ctx.beginPath(); ctx.arc(bx,by,br+.22*CQ,0,6.283); ctx.fillStyle=L===3?'#ff9c9c':'#ffe58f'; ctx.fill(); ctx.shadowBlur=0;
    ctx.beginPath(); ctx.arc(bx,by,br,0,6.283); ctx.fillStyle=L===3?'#ff3737':'#ffcd32'; ctx.fill();
    const sc=(br*2*.7)/24; ctx.translate(bx-12*sc,by-12*sc); ctx.scale(sc,sc); const col=L===3?'#fff':'#2a1c00';
    ctx.strokeStyle=col; ctx.fillStyle=col; ctx.lineWidth=1.7; ctx.lineCap='round'; ctx.lineJoin='round'; badgeIcon(ctx,o.kind); ctx.restore(); });
  // ---- slowing down: arcs ahead ----
  const ao=slow?.3+.7*A.Ks:A.Ks; if(ao>0.01){ const aw=6.15*CQ, sc=aw/120, ac=SP(.504,.376); ctx.save(); ctx.globalAlpha=ao; ctx.translate(ac[0]-aw/2, ac[1]-64*sc/2-(1-A.Ks)*1.4*CQ); ctx.scale(sc,sc);
    ctx.shadowColor='rgba(255,72,66,.5)'; ctx.shadowBlur=.3*CQ; [[ARC2D[0],7,15.6,106],[ARC2D[1],3,1.5,89]].forEach(([pth,lw,gy,gr])=>{ const g=ctx.createRadialGradient(59.8,gy,0,59.8,gy,gr*0.75); g.addColorStop(0,'#FF4842'); g.addColorStop(1,'rgba(255,72,66,0)'); ctx.strokeStyle=g; ctx.lineWidth=lw; ctx.stroke(pth); }); ctx.restore(); }
  // ---- lane assist lines (turn hold), on the side of the blocked turn ----
  const lop=lane?.3+.7*A.K:A.K; if(lop>0.01){ const lh=8*CQ, cy=SCR.y+.5*SCR.h; ctx.save(); ctx.globalAlpha=lop; ctx.shadowColor='rgba(255,165,48,.55)'; ctx.shadowBlur=.3*CQ;
    const g=ctx.createLinearGradient(0,cy-lh/2,0,cy+lh/2); g.addColorStop(0,'rgba(255,165,48,0)'); g.addColorStop(.28,'#ffa530'); g.addColorStop(.72,'#ffa530'); g.addColorStop(1,'rgba(255,165,48,0)'); ctx.fillStyle=g;
    (dir<0?[[-3.7,.14],[-3.03,.22]]:[[2.67,.22],[3.33,.14]]).forEach(([xo,lw])=>{ const x=DOTF.c[0]+xo*CQ; rr(ctx,x-lw*CQ/2,cy-lh/2,lw*CQ,lh,CQ); ctx.fill(); }); ctx.restore(); }
  // ---- top row: headlights + indicators ----
  if(opts.env==='night'||opts.env==='rain'){ const hw=2.1*CQ, sc=hw/40, hc=SP(.306,.12); ctx.save(); ctx.translate(hc[0]-hw/2,hc[1]-27*sc/2); ctx.scale(sc,sc); ctx.fillStyle='#73FF00'; ctx.shadowColor='#5dff2a'; ctx.shadowBlur=.5*CQ/sc; HL2D.forEach(p=>ctx.fill(p)); ctx.restore(); }
  const on=Math.floor(c.blink/0.4)%2===0;
  [['L',.395],['R',.604]].forEach(([sd,px])=>{ const sw=2.6*CQ, sc=sw/26, q=SP(px,.12), lit=c.sig===sd&&on; ctx.save(); ctx.translate(q[0]-sw/2,q[1]-20*sc/2); ctx.scale(sc,sc); ctx.lineJoin='round'; ctx.lineWidth=2.2;
    if(lit){ ctx.fillStyle='rgba(93,255,42,.25)'; ctx.fill(SIG2D[sd]); ctx.strokeStyle='#5dff2a'; ctx.shadowColor='#5dff2a'; ctx.shadowBlur=.6*CQ/sc; } else ctx.strokeStyle='#4d4858'; ctx.stroke(SIG2D[sd]); ctx.restore(); });
  // ---- speed (moves down when the 50 sign appears) ----
  const kmh=Math.round(c.v*3.6), sp=SP(.167,.51+.017*A.sl); ctx.textAlign='center'; ctx.textBaseline='middle';
  ctx.fillStyle='#d4d2d8'; ctx.font=`500 ${6.3*CQ}px ${FONTI}`; ctx.fillText(kmh,sp[0],sp[1]-0.55*CQ*2); ctx.fillStyle='#a6a2b0'; ctx.font=`400 ${1.5*CQ}px ${FONTI}`; ctx.fillText('km/h',sp[0],sp[1]+3.35*CQ);
  if(A.sl>0.02){ const lc=SP(.167,.393), sc2=.4+.6*Math.min(1,A.sl*1.15), rr2=1.75*CQ/2*sc2; ctx.save(); ctx.globalAlpha=Math.min(1,A.sl*1.4); ctx.fillStyle='#fff'; ctx.beginPath(); ctx.arc(lc[0],lc[1],rr2*17.5/20,0,7); ctx.fill();
    ctx.strokeStyle='#e0342c'; ctx.lineWidth=rr2*5/20; ctx.stroke(); ctx.fillStyle='#1a1a1a'; ctx.font=`700 ${rr2*16/20}px Arial,sans-serif`; ctx.fillText('50',lc[0],lc[1]+rr2*0.06); ctx.restore(); }
  // ---- battery ----
  const bat=Math.round(78-(t/60)*0.5), bp=SP(.816,.51); ctx.font=`500 ${6.3*CQ}px ${FONTI}`; const nw=ctx.measureText(bat).width; ctx.font=`400 ${2*CQ}px ${FONTI}`; const pw2=ctx.measureText('%').width;
  ctx.textAlign='left'; ctx.fillStyle='#d4d2d8'; ctx.font=`500 ${6.3*CQ}px ${FONTI}`; const x0=bp[0]-(nw+pw2+.2*CQ)/2; ctx.fillText(bat,x0,bp[1]-1.1*CQ);
  ctx.fillStyle='#6f6a7a'; ctx.font=`400 ${2*CQ}px ${FONTI}`; ctx.fillText('%',x0+nw+.2*CQ,bp[1]-0.2*CQ);
  ctx.textAlign='center'; ctx.fillStyle='#a6a2b0'; ctx.font=`400 ${1.5*CQ}px ${FONTI}`; ctx.fillText(Math.round(215*(bat/78))+'km',bp[0],bp[1]+3.35*CQ);
  // ---- bottom: clock, gears, temperature ----
  const now=new Date(), cl=SP(.16,.94), gp=SP(.504,.94), tp=SP(.88,.94); ctx.font=`400 ${1.7*CQ}px ${FONTI}`; ctx.fillStyle='#fff'; ctx.fillText(String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0'),cl[0],cl[1]);
  ctx.fillStyle='#cfcdd4'; ctx.fillText(opts.env==='rain'?'14°C':opts.env==='night'?'16°C':'22°C',tp[0],tp[1]);
  ctx.font=`600 ${1.7*CQ}px ${FONTI}`; ['P','N','R','D'].forEach((g,i)=>{ const x=gp[0]+(i-1.5)*2.05*CQ; if(g==='D'){ ctx.fillStyle='#c24dff'; ctx.shadowColor='#c24dff'; ctx.shadowBlur=CQ; } else { ctx.fillStyle='#8a8496'; ctx.shadowBlur=0; } ctx.fillText(g,x,gp[1]); }); ctx.shadowBlur=0;
  ctx.restore();   // screen clip
  ctx.textBaseline='alphabetic'; ctx.restore();
}
// dark glossy car seen from above, nose up (design units: 1 = 120 × 230 px)
function topCar(ctx,cx,cy,s){ ctx.save(); ctx.translate(cx,cy); ctx.scale(s,s);
  const body=()=>{ ctx.beginPath(); ctx.moveTo(0,-112); ctx.bezierCurveTo(40,-112,56,-96,57,-66); ctx.lineTo(60,-30); ctx.bezierCurveTo(62,20,60,70,54,96); ctx.bezierCurveTo(48,114,20,118,0,118); ctx.bezierCurveTo(-20,118,-48,114,-54,96); ctx.bezierCurveTo(-60,70,-62,20,-60,-30); ctx.lineTo(-57,-66); ctx.bezierCurveTo(-56,-96,-40,-112,0,-112); ctx.closePath(); };
  ctx.shadowColor='rgba(0,0,0,.7)'; ctx.shadowBlur=30; ctx.shadowOffsetY=10; body(); const g=ctx.createLinearGradient(-60,0,60,0); g.addColorStop(0,'#3A3A42'); g.addColorStop(0.18,'#121216'); g.addColorStop(0.5,'#1E1E24'); g.addColorStop(0.82,'#121216'); g.addColorStop(1,'#3A3A42'); ctx.fillStyle=g; ctx.fill(); ctx.shadowColor='transparent';
  ctx.strokeStyle='rgba(255,255,255,.28)'; ctx.lineWidth=2; ctx.stroke();
  // mirrors
  ctx.fillStyle='#1A1A1F'; [[-1],[1]].forEach(([d])=>{ ctx.beginPath(); ctx.ellipse(d*64,-36,10,6,d*0.3,0,7); ctx.fill(); ctx.strokeStyle='rgba(255,255,255,.3)'; ctx.stroke(); });
  // glass: windscreen, roof, rear window
  const glass=ctx.createLinearGradient(0,-80,0,90); glass.addColorStop(0,'#2C2C36'); glass.addColorStop(0.5,'#0A0A0E'); glass.addColorStop(1,'#26262E'); ctx.fillStyle=glass;
  ctx.beginPath(); ctx.moveTo(-44,-50); ctx.bezierCurveTo(-30,-66,30,-66,44,-50); ctx.lineTo(42,52); ctx.bezierCurveTo(30,62,-30,62,-42,52); ctx.closePath(); ctx.fill();
  ctx.strokeStyle='rgba(255,255,255,.22)'; ctx.lineWidth=1.5; ctx.beginPath(); ctx.moveTo(-40,-22); ctx.bezierCurveTo(-20,-30,20,-30,40,-22); ctx.moveTo(-39,34); ctx.bezierCurveTo(-20,40,20,40,39,34); ctx.stroke();
  ctx.fillStyle='rgba(255,255,255,.08)'; ctx.beginPath(); ctx.moveTo(-34,-48); ctx.bezierCurveTo(-20,-58,6,-58,14,-52); ctx.lineTo(-30,-30); ctx.closePath(); ctx.fill();
  // tail lights
  ctx.save(); ctx.shadowColor='#FF2A2A'; ctx.shadowBlur=22; ctx.strokeStyle='#FF3A3A'; ctx.lineWidth=6; ctx.lineCap='round'; ctx.beginPath(); ctx.moveTo(-46,104); ctx.bezierCurveTo(-24,114,24,114,46,104); ctx.stroke(); ctx.restore();
  ctx.restore(); }
function carOutline(ctx,cx,cy,s){ ctx.save(); ctx.translate(cx,cy); ctx.scale(s,s); ctx.strokeStyle='#E8E9EC'; ctx.lineWidth=5; ctx.lineJoin='round';
  ctx.beginPath(); ctx.roundRect(-62,-128,124,256,[48,48,40,40]); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-52,-60); ctx.quadraticCurveTo(0,-82,52,-60); ctx.lineTo(44,66); ctx.quadraticCurveTo(0,80,-44,66); ctx.closePath(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-40,74); ctx.lineTo(-40,104); ctx.moveTo(40,74); ctx.lineTo(40,104); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-62,-48); ctx.lineTo(-74,-40); ctx.lineTo(-62,-34); ctx.moveTo(62,-48); ctx.lineTo(74,-40); ctx.lineTo(62,-34); ctx.stroke(); ctx.restore(); }

// ---------- side mirrors ----------
const mirCv={L:document.getElementById('mirL'), R:document.getElementById('mirR')};
const TREES=[...Array(48)].map((_,i)=>0.5+0.5*Math.sin(i*1.7)*Math.cos(i*0.53)+0.3*Math.sin(i*3.1));
function drawMirror(side){
  const {ctx,w,h}=fit(mirCv[side]), e=ENV[opts.env], c=S.car, t=S.t;
  ctx.save(); if(side==='L'){ ctx.translate(w,0); ctx.scale(-1,1); } // draw as right-hand mirror, flip for left
  // housing (arm toward the car on the left of this frame)
  let g=ctx.createLinearGradient(w*0.05,0,w*0.95,h); g.addColorStop(0,'#3A3A44'); g.addColorStop(0.35,'#18181E'); g.addColorStop(1,'#060608');
  ctx.fillStyle=g; ctx.beginPath(); ctx.moveTo(w*0.1,h*0.42); ctx.bezierCurveTo(w*0.1,h*0.14,w*0.32,h*0.1,w*0.58,h*0.1); ctx.lineTo(w*0.8,h*0.1); ctx.quadraticCurveTo(w*0.95,h*0.1,w*0.95,h*0.28);
  ctx.lineTo(w*0.95,h*0.74); ctx.quadraticCurveTo(w*0.95,h*0.9,w*0.78,h*0.9); ctx.lineTo(w*0.36,h*0.9); ctx.bezierCurveTo(w*0.18,h*0.9,w*0.1,h*0.72,w*0.1,h*0.42); ctx.fill();
  ctx.strokeStyle='rgba(255,255,255,.12)'; ctx.lineWidth=1.5; ctx.beginPath(); ctx.moveTo(w*0.14,h*0.36); ctx.bezierCurveTo(w*0.16,h*0.17,w*0.34,h*0.14,w*0.56,h*0.14); ctx.stroke();
  // glass
  const gx=w*0.3, gy=h*0.17, gw=w*0.6, gh=h*0.66, gr=gh*0.22;
  const glassPath=()=>{ ctx.beginPath(); ctx.moveTo(gx+gr,gy); ctx.lineTo(gx+gw-gr*0.7,gy); ctx.quadraticCurveTo(gx+gw,gy,gx+gw,gy+gr*0.8); ctx.lineTo(gx+gw,gy+gh-gr*1.3); ctx.quadraticCurveTo(gx+gw,gy+gh,gx+gw-gr*1.3,gy+gh); ctx.lineTo(gx+gr*0.6,gy+gh); ctx.quadraticCurveTo(gx,gy+gh,gx,gy+gh-gr*0.6); ctx.lineTo(gx,gy+gr); ctx.quadraticCurveTo(gx,gy,gx+gr,gy); ctx.closePath(); };
  ctx.save(); glassPath(); ctx.clip();
  if(!mirror3D(ctx,side,gx,gy,gw,gh,side==='L')){
  const hor=gy+gh*0.48; g=ctx.createLinearGradient(0,gy,0,hor); g.addColorStop(0,e.sky[0]); g.addColorStop(1,e.sky[1]); ctx.fillStyle=g; ctx.fillRect(gx,gy,gw,gh);
  ctx.fillStyle=e.trees; ctx.beginPath(); ctx.moveTo(gx,hor); TREES.forEach((v,i)=>{ const xx=gx+gw*i/(TREES.length-1); ctx.lineTo(xx, hor-gh*(0.08+0.18*v*(i%2?1:0.7))); }); ctx.lineTo(gx+gw,hor); ctx.fill();
  ctx.fillStyle=e.road; ctx.fillRect(gx,hor,gw,gh);
  const vp=[gx+gw*0.25,hor]; ctx.fillStyle='rgba(255,255,255,.04)'; ctx.beginPath(); ctx.moveTo(vp[0],vp[1]); ctx.lineTo(gx+gw*1.1,gy+gh); ctx.lineTo(gx+gw*0.3,gy+gh); ctx.fill();
  ctx.strokeStyle='rgba(255,255,255,.25)'; ctx.lineWidth=1.2; ctx.setLineDash([6,8]); ctx.lineDashOffset=-(c.y*8)%14; ctx.beginPath(); ctx.moveTo(vp[0],vp[1]); ctx.lineTo(gx+gw*0.55,gy+gh); ctx.stroke(); ctx.setLineDash([]);
  // reflections of road users behind/alongside on this side
  S.users.forEach(u=>{ const r=rel(c,u); const sd=r.rx<0?'L':'R'; if(sd!==side || r.ry>2.5 || r.ry<-35) return; const back=Math.max(0.6,-r.ry+2.6), kk=Math.min(1,4/back);
    const px=vp[0]+(gx+gw*0.95-vp[0])*Math.min(1,kk*1.15), yb=hor+(gy+gh*1.05-hor)*kk; if(u.kind==='car') mirrorCar(ctx,px,yb,gh*0.5*kk+6); else rider(ctx,px,yb,gh*0.55*kk+5,u.kind,0.8,kk>0.6?1.8:0.8); });
  }
  if(opts.env==='rain'){ ctx.fillStyle='rgba(220,230,245,.22)'; for(let i=0;i<22;i++){ const x=gx+(i*37.3)%gw, y=gy+((i*53.1)+t*(8+i%4))%gh; ctx.beginPath(); ctx.arc(x,y,1+(i%3),0,7); ctx.fill(); } }
  g=ctx.createLinearGradient(gx,gy,gx+gw,gy+gh); g.addColorStop(0,'rgba(255,255,255,.08)'); g.addColorStop(0.5,'rgba(255,255,255,0)'); ctx.fillStyle=g; ctx.fillRect(gx,gy,gw,gh);
  ctx.restore();
  ctx.strokeStyle='rgba(0,0,0,.6)'; ctx.lineWidth=2; glassPath(); ctx.stroke();
  // Seen cue
  let best=null, bsd=false; S.users.forEach(u=>{ if(!u.info) return; const r=u.info.r; if(u.kind==='car'){ if(u.info.bsd && (r.rx<0?'L':'R')===side) bsd=true; return; } const sd=r.rx<0?'L':'R'; if(sd===side && r.ry<3 && (!best||u.level>best.level)) best=u; });
  let lv = best?best.level:0; if(S.failsafe && best && S.failsafe.u===best) lv=3;
  mirrorCue(ctx,lv,best?best.kind:'cyclist',{gx,gy,gw,gh,glassPath,radii:[gr,gr*0.75,gr*1.3,gr*0.6]},t,e);
  if(bsd) bsdIcon(ctx,gx+gw*0.84,gy+gh*0.18,gh*0.08,side==='L');
  // turn signal repeater (amber, standard)
  if(c.sig===side && Math.floor(c.blink*2.4)%2===0){ ctx.fillStyle='#FFB020'; ctx.shadowColor='#FFB020'; ctx.shadowBlur=8; rr(ctx,w*0.62,h*0.07,w*0.2,h*0.03,3); ctx.fill(); ctx.shadowBlur=0; }
  ctx.restore();
}
function bsdIcon(ctx,cx,cy,s,flip){ ctx.save(); ctx.translate(cx,cy); ctx.fillStyle='#FF9A0A'; ctx.shadowColor='#FF9A0A'; ctx.shadowBlur=opts.env==='day'?2:10; ctx.lineJoin='round'; ctx.strokeStyle='#FF9A0A'; ctx.lineWidth=s*0.18; ctx.beginPath(); ctx.moveTo(0,-s*0.95); ctx.lineTo(s*0.95,s*0.7); ctx.lineTo(-s*0.95,s*0.7); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore(); }
function mirrorCar(ctx,x,yb,hgt){ ctx.save(); const w=hgt*1.5; ctx.fillStyle=opts.env==='night'?'#3A3B44':'#4B4E58'; rr(ctx,x-w/2,yb-hgt*0.75,w,hgt*0.6,hgt*0.15); ctx.fill(); rr(ctx,x-w*0.33,yb-hgt,w*0.66,hgt*0.32,hgt*0.12); ctx.fill();
  ctx.fillStyle=opts.env==='day'?'#E9E9EC':'#FFF6D8'; ctx.shadowColor='#FFF6D8'; ctx.shadowBlur=opts.env==='day'?0:8; ctx.fillRect(x-w*0.42,yb-hgt*0.5,w*0.18,hgt*0.08); ctx.fillRect(x+w*0.24,yb-hgt*0.5,w*0.18,hgt*0.08); ctx.restore(); }
function roundPerim(G){ const x=G.gx,y=G.gy,w=G.gw,h=G.gh; const [a,b,c,d]=G.radii||[0,0,0,0]; const pts=[];
  const arc=(cx,cy,r,t0,t1)=>{ for(let i=0;i<=14;i++){ const t=t0+(t1-t0)*i/14; pts.push([cx+r*Math.cos(t),cy+r*Math.sin(t)]); } };
  pts.push([x+w,y+h/2]); arc(x+w-b,y+b,b,0,-Math.PI/2); arc(x+a,y+a,a,-Math.PI/2,-Math.PI); arc(x+d,y+h-d,d,Math.PI,Math.PI/2); arc(x+w-c,y+h-c,c,Math.PI/2,0); pts.push([x+w,y+h/2]);
  const L=[0]; for(let i=1;i<pts.length;i++) L.push(L[i-1]+Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]));
  const N=240, tot=L[L.length-1], out=[]; let j=1; for(let i=0;i<N;i++){ const target=tot*i/N; while(j<L.length-1 && L[j]<target) j++; const seg=L[j]-L[j-1]||1, q=(target-L[j-1])/seg; out.push([pts[j-1][0]+(pts[j][0]-pts[j-1][0])*q, pts[j-1][1]+(pts[j][1]-pts[j-1][1])*q]); }
  return out; }
// Seen mirror cue (POSTERS · SLIDES component "Group 115"): a C of dots along the top, outer and bottom edge of the glass,
// open on the car side. Dots light purple from the lower outer edge outward as the road user gets closer (prox 0…1);
// the lower arm fills faster than the upper one. Aware = soft purple, Caution = full purple, Urgent = full + pulse.
const MDOTS = 46;
// Mirror glass outlines traced from img/cockpit.webp (cockpit units), 180 points clockwise from the inner side.
const MGLASS = {"L":[[193.7,501.3],[193.1,504.0],[192.6,506.8],[192.1,509.6],[191.5,512.3],[191.2,515.0],[190.6,517.8],[190.4,520.5],[189.8,523.2],[189.3,526.0],[188.7,528.7],[188.3,531.6],[187.7,534.5],[187.2,537.4],[186.5,540.3],[185.6,543.1],[184.6,545.9],[183.0,548.3],[181.2,550.6],[179.2,552.8],[177.0,554.8],[174.3,556.2],[171.5,557.4],[168.5,558.4],[165.2,558.8],[161.9,559.0],[158.7,559.3],[155.5,559.3],[152.4,559.2],[149.6,559.2],[146.7,559.0],[143.9,558.7],[141.2,558.4],[138.7,558.2],[136.2,558.0],[134.0,558.1],[131.8,558.1],[129.5,557.9],[127.4,557.5],[125.2,557.2],[123.1,557.0],[121.1,556.7],[119.1,556.7],[117.1,556.8],[115.2,556.5],[113.3,556.1],[111.4,556.0],[109.5,555.7],[107.6,555.2],[105.7,554.9],[103.8,554.8],[101.9,554.4],[100.0,554.1],[98.1,553.8],[96.2,553.5],[94.3,553.2],[92.3,553.0],[90.3,552.6],[88.3,552.4],[86.1,552.2],[84.1,551.6],[82.0,551.1],[79.7,550.8],[77.5,550.3],[75.2,549.9],[72.7,549.4],[70.2,548.9],[67.9,548.1],[65.4,547.3],[62.9,546.5],[60.6,545.4],[58.3,544.1],[56.0,542.8],[53.5,541.5],[51.4,539.8],[48.9,538.3],[46.8,536.6],[44.8,534.6],[42.9,532.5],[41.2,530.4],[39.9,528.0],[38.4,525.6],[37.1,523.1],[35.9,520.5],[34.5,518.0],[33.4,515.3],[32.4,512.6],[31.4,509.8],[30.6,507.0],[30.0,504.1],[29.1,501.3],[28.4,498.3],[27.8,495.2],[27.0,492.1],[26.3,489.0],[25.5,485.7],[24.9,482.4],[24.5,479.1],[24.2,475.7],[24.0,472.2],[24.1,468.7],[24.1,465.1],[24.0,461.4],[23.9,457.6],[24.1,453.7],[24.3,449.8],[25.0,446.1],[26.2,442.6],[28.0,439.4],[30.2,436.5],[32.8,433.8],[35.4,431.2],[38.3,428.9],[41.1,426.5],[44.0,424.3],[46.9,422.3],[50.0,420.4],[53.0,418.4],[56.1,416.6],[59.3,415.0],[62.5,413.4],[65.7,411.9],[69.0,410.5],[72.2,409.0],[75.4,407.5],[78.6,406.0],[81.8,404.4],[85.1,403.0],[88.4,401.7],[91.8,400.4],[95.3,399.3],[98.8,398.3],[102.3,397.2],[106.0,396.2],[109.6,395.1],[113.3,394.1],[117.1,393.0],[120.9,392.2],[124.9,391.4],[128.9,390.8],[132.9,390.1],[137.1,389.5],[141.4,388.8],[145.8,388.4],[150.2,387.9],[154.8,387.6],[159.5,387.3],[164.1,387.4],[169.0,387.4],[174.0,387.4],[179.1,387.6],[183.9,388.4],[188.6,389.7],[192.9,391.7],[196.6,394.5],[199.6,398.2],[201.8,402.7],[203.0,407.9],[203.8,413.4],[203.7,419.5],[203.1,425.5],[202.6,431.1],[202.1,436.4],[201.5,441.5],[201.1,446.2],[200.8,450.5],[200.5,454.7],[200.0,458.8],[199.5,462.8],[198.8,466.5],[198.3,470.2],[197.9,473.7],[197.5,477.1],[197.0,480.3],[196.8,483.5],[196.2,486.6],[195.7,489.6],[195.1,492.6],[194.6,495.5],[194.1,498.5]],"R":[[2547.9,498.2],[2547.0,501.2],[2546.2,504.2],[2545.2,507.1],[2544.3,510.0],[2543.1,512.8],[2541.9,515.6],[2540.6,518.2],[2539.2,520.9],[2537.8,523.4],[2536.5,526.0],[2535.1,528.5],[2533.5,530.9],[2531.9,533.2],[2529.9,535.3],[2527.5,537.1],[2525.3,538.9],[2523.0,540.6],[2520.5,542.1],[2518.1,543.5],[2515.6,544.7],[2513.0,545.8],[2510.3,546.6],[2507.7,547.5],[2505.0,548.0],[2502.5,548.8],[2500.0,549.4],[2497.5,549.8],[2495.2,550.3],[2492.9,550.9],[2490.6,551.1],[2488.3,551.3],[2486.3,552.0],[2484.0,552.1],[2481.9,552.3],[2479.8,552.6],[2477.9,553.1],[2475.8,553.4],[2473.8,553.6],[2471.9,553.9],[2469.9,554.2],[2467.9,554.4],[2465.9,554.6],[2463.9,554.9],[2462.0,555.2],[2460.0,555.7],[2458.0,556.0],[2455.9,556.2],[2453.8,556.4],[2451.8,556.7],[2449.6,556.8],[2447.5,556.9],[2445.2,557.1],[2442.9,557.4],[2440.6,557.7],[2438.2,557.9],[2435.8,558.1],[2433.3,558.0],[2430.8,558.0],[2428.0,558.2],[2425.0,558.5],[2422.0,558.8],[2418.7,559.1],[2415.4,559.4],[2412.2,559.1],[2409.1,558.6],[2406.1,557.9],[2403.3,556.8],[2400.8,555.3],[2398.4,553.6],[2396.3,551.6],[2394.5,549.4],[2393.0,546.9],[2391.8,544.3],[2390.7,541.5],[2390.0,538.7],[2389.1,535.9],[2388.6,533.1],[2388.0,530.3],[2387.5,527.5],[2386.7,524.9],[2386.2,522.2],[2385.7,519.5],[2385.4,516.8],[2384.7,514.2],[2384.5,511.5],[2384.2,508.9],[2383.8,506.2],[2383.3,503.6],[2383.1,500.9],[2382.8,498.2],[2382.4,495.5],[2382.0,492.7],[2381.7,489.9],[2381.4,487.1],[2380.9,484.2],[2380.7,481.3],[2380.2,478.2],[2379.8,475.1],[2379.0,471.8],[2378.4,468.4],[2377.6,464.8],[2377.1,461.1],[2376.5,457.3],[2375.9,453.3],[2375.4,449.2],[2375.1,445.0],[2374.6,440.4],[2374.1,435.5],[2373.8,430.5],[2373.6,425.3],[2373.3,419.8],[2373.6,414.5],[2374.5,409.4],[2375.9,404.6],[2378.1,400.5],[2381.2,397.3],[2384.8,394.8],[2388.8,392.8],[2393.2,391.6],[2397.8,390.8],[2402.4,390.3],[2407.0,390.1],[2411.7,390.0],[2416.1,390.0],[2420.5,390.2],[2424.8,390.4],[2429.0,390.7],[2433.2,391.1],[2437.3,391.7],[2441.2,392.2],[2445.1,392.6],[2448.9,393.2],[2452.6,393.7],[2456.3,394.6],[2459.9,395.2],[2463.5,396.0],[2467.0,397.0],[2470.5,398.0],[2473.9,398.7],[2477.3,399.6],[2480.7,400.7],[2484.0,401.7],[2487.3,402.7],[2490.6,404.1],[2493.7,405.5],[2496.9,406.7],[2500.1,408.1],[2503.3,409.4],[2506.6,410.6],[2509.7,412.1],[2512.9,413.7],[2516.0,415.3],[2519.1,417.0],[2522.1,418.8],[2525.2,420.6],[2528.2,422.5],[2531.3,424.5],[2534.2,426.5],[2537.1,428.8],[2539.8,431.3],[2542.2,434.0],[2544.3,436.9],[2546.2,440.0],[2547.7,443.4],[2549.2,446.7],[2550.3,450.2],[2551.3,453.6],[2552.1,457.2],[2552.6,460.7],[2552.6,464.4],[2552.6,468.0],[2552.3,471.6],[2551.8,475.2],[2551.3,478.7],[2551.0,482.0],[2550.5,485.4],[2549.8,488.7],[2549.3,491.9],[2548.6,495.1]]};
const GCACHE = {};
// light path along the real glass edge, inset slightly, open on the straight inner (car-side) edge;
// ordered inner-top end → top → outer edge → bottom → inner-bottom end
function glassC(side, inset){ const key=side+(inset||6); if(GCACHE[key]) return GCACHE[key]; const P=MGLASS[side], n=P.length;
  const cx=P.reduce((a,p)=>a+p[0],0)/n, cy=P.reduce((a,p)=>a+p[1],0)/n;
  const keep=P.map(p=>{ let a=Math.atan2(p[1]-cy,p[0]-cx)*180/Math.PI; if(side==='R') a=180-a; a=((a+540)%360)-180; return !(a>-44&&a<34); });
  let g=keep.findIndex((k,i)=>k && !keep[(i-1+n)%n]); const seq=[]; for(let i=0;i<n;i++){ const j=(g+i)%n; if(!keep[j]) break; seq.push(P[j]); }
  if(side==='L') seq.reverse();
  return GCACHE[key]=seq.map(p=>{ const dx=p[0]-cx, dy=p[1]-cy, d=Math.hypot(dx,dy)||1, k=1-(inset||6)/d; return [cx+dx*k, cy+dy*k]; }); }
// The light path hugs the glass: the glass outline (its real corner radii), inset a little, minus the straight inner
// (car-side) edge. Ordered from the inner-top end, over the top, down the outer edge, along the bottom, to the inner-bottom end.
function mirrorC(G,insetK){ const inset=Math.min(G.gw,G.gh)*(insetK==null?0.035:insetK);
  const Gi={gx:G.gx+inset, gy:G.gy+inset, gw:G.gw-2*inset, gh:G.gh-2*inset, radii:(G.radii||[0,0,0,0]).map(r=>Math.max(2,r-inset))};
  const per=roundPerim(Gi), [ra,,,rd]=Gi.radii, onInner=q=>q[0]<Gi.gx+0.6 && q[1]>Gi.gy+ra*0.9 && q[1]<Gi.gy+Gi.gh-rd*0.9;
  let s0=per.findIndex(onInner), s1=s0; if(s0<0) return per; while(s1+1<per.length && onInner(per[s1+1])) s1++;
  return per.slice(s1+1).concat(per.slice(0,s0)).reverse(); }
// pattern 1 · dot path: dots light purple from the lower outer edge outward as the road user gets closer (prox 0…1)
function mirrorDots(ctx,lv,G,t,e,prox,Cp){
  const C=Cp||mirrorC(G), n=C.length, r=Math.max(2.2,G.gw*0.02);
  const L=Math.min(lv,3), on=lv>0 ? Math.max(0.06,Math.min(1,prox)) : 0;
  const a0=0.45-0.37*on, a1=0.45+0.55*on;
  const pulse = L>=3 ? 0.55+0.45*Math.abs(Math.sin(t*Math.PI*3)) : 1, strong=L>=2;
  ctx.save();
  for(let i=0;i<MDOTS;i++){ const u=i/(MDOTS-1), q=C[Math.min(n-1,Math.round(u*(n-1)))];
    const lit = lv>0 && u>=a0-1e-6 && u<=a1+1e-6;
    if(!lit){ ctx.globalAlpha=0.28*e.ledA+0.1; ctx.fillStyle='#F4F2F8'; ctx.beginPath(); ctx.arc(q[0],q[1],r,0,7); ctx.fill(); continue; }
    ctx.globalAlpha=(strong?1:0.6)*pulse; ctx.shadowColor=SEEN; ctx.shadowBlur=(strong?e.glow*0.7+4:e.glow*0.4+2);
    ctx.fillStyle=SEEN; ctx.beginPath(); ctx.arc(q[0],q[1],r*(strong?1.12:1),0,7); ctx.fill();
    ctx.shadowBlur=0; ctx.fillStyle=strong?'#F0D6FF':SEEN_HI; ctx.beginPath(); ctx.arc(q[0],q[1],r*0.5,0,7); ctx.fill(); }
  ctx.restore(); }
// pattern 2 · light line: one continuous line along the same path. Aware = thin, soft lavender; Caution = solid bold purple; Urgent = bold + pulse
function mirrorLine(ctx,lv,G,t,e,Cp){ if(lv<=0) return; const C=Cp||mirrorC(G), L=Math.min(lv,3), strong=L>=2, pulse=L>=3?0.55+0.45*Math.abs(Math.sin(t*Math.PI*3)):1;
  const path=()=>{ ctx.beginPath(); C.forEach((q,i)=>i?ctx.lineTo(q[0],q[1]):ctx.moveTo(q[0],q[1])); };
  ctx.save(); ctx.lineCap='round'; ctx.lineJoin='round';
  if(strong){ ctx.globalAlpha=pulse*e.ledA; ctx.strokeStyle=SEEN; ctx.shadowColor=SEEN; ctx.shadowBlur=e.glow*0.8+5; ctx.lineWidth=G.gw*0.042; path(); ctx.stroke();
    ctx.shadowBlur=0; ctx.globalAlpha=0.35*pulse*e.ledA; ctx.strokeStyle='#E9CCFF'; ctx.lineWidth=G.gw*0.009; path(); ctx.stroke(); }
  else { ctx.globalAlpha=0.55*e.ledA+0.2; ctx.strokeStyle='rgba(185,130,255,.85)'; ctx.shadowColor='rgba(180,75,255,.7)'; ctx.shadowBlur=e.glow*0.4+3; ctx.lineWidth=G.gw*0.018; path(); ctx.stroke();
    ctx.shadowBlur=0; ctx.strokeStyle='rgba(236,226,255,.55)'; ctx.lineWidth=G.gw*0.007; path(); ctx.stroke(); }
  ctx.restore(); }
function mirrorCue(ctx,lv,kind,G,t,e,prox){
  if(opts.enc==='seen'){ mirrorDots(ctx,lv,G,t,e,prox===undefined?1:prox); return; }
  if(opts.enc==='line'){ mirrorLine(ctx,lv,G,t,e); return; }
  if(lv<=0) return; const L=Math.min(lv,3);
  const per=roundPerim(G);
  const n=per.length, seg=(a,b,width,alpha)=>{ const pts=[]; for(let i=Math.round(a*n);i<=Math.round(b*n);i++) pts.push(per[(i%n+n)%n]); glowLine(ctx,pts,alpha??1,width||5); };
  if(opts.enc==='seen'){
    const hl=(a,b)=>{ const pts=[]; for(let i=Math.round(a*n);i<=Math.round(b*n);i++) pts.push(per[(i%n+n)%n]); ctx.save(); ctx.globalAlpha=e.ledA; ctx.strokeStyle='#F6E8FF'; ctx.lineWidth=3; ctx.lineCap='round'; ctx.shadowColor=SEEN_HI; ctx.shadowBlur=e.glow; path(ctx,pts); ctx.stroke(); ctx.restore(); };
    if(L===1){ if(kind==='cyclist') seg(-0.03,0.03,2.5,0.45); else seg(-0.05,0.05,4); return; }
    if(L===2){ seg(-0.25,0.25,5); const p=0.25*(1-((t/1.6)%1)); hl(-p-0.035,-p+0.035); hl(p-0.035,p+0.035); return; }
    seg(0,1,6); const p=0.5*(1-((t/0.7)%1)); hl(-p-0.05,-p+0.05); hl(p-0.05,p+0.05); return; }
  if(opts.enc==='concept'){
    if(L<3) return;
    ctx.save(); ctx.lineJoin='round'; ctx.strokeStyle=SEEN; ctx.lineWidth=7; ctx.shadowColor=SEEN; ctx.shadowBlur=e.glow+6; ctx.globalAlpha=e.ledA; G.glassPath(); ctx.stroke();
    ctx.shadowBlur=0; ctx.lineWidth=2; ctx.strokeStyle=SEEN_HI; G.glassPath(); ctx.stroke();
    // movement: bright band sweeps from the car side (left of frame) to the outer edge
    const p=(t*0.9)%1, bx=G.gx+G.gw*(p*1.3-0.15); const gr=ctx.createLinearGradient(bx-G.gw*0.15,0,bx+G.gw*0.15,0); gr.addColorStop(0,'rgba(255,255,255,0)'); gr.addColorStop(0.5,'rgba(250,236,255,.95)'); gr.addColorStop(1,'rgba(255,255,255,0)');
    ctx.strokeStyle=gr; ctx.lineWidth=3.5; G.glassPath(); ctx.stroke(); ctx.restore(); return; }
  if(opts.enc==='extent'){ if(L===1) seg(-0.06,0.06); if(L===2) seg(-0.25,0.25); if(L===3) seg(0,1); }
  if(opts.enc==='motion'){ if(L===1) seg(-0.05,0.05); if(L===2){ const p=(t/1.6)%1; seg(-0.27+0.44*p,-0.17+0.44*p); } if(L===3){ for(let k=0;k<3;k++){ const p=((t/0.7)+k/3)%1; seg(p-0.06,p+0.06); } } }
  if(opts.enc==='icon'){ const ox=G.gx+G.gw*0.8, oy=G.gy+G.gh*0.26; ctx.save(); ctx.shadowColor=SEEN; ctx.shadowBlur=e.glow*0.6; ctx.globalAlpha=e.ledA;
    if(L===1){ ctx.fillStyle=SEEN; ctx.beginPath(); ctx.arc(ox,oy,4,0,7); ctx.fill(); }
    else { const s=L===2?G.gh*0.1:G.gh*0.16, cx=L===3?G.gx+G.gw/2:ox, cy=L===3?G.gy+G.gh/2:oy+3; ctx.fillStyle='rgba(20,8,32,.7)'; ctx.beginPath(); ctx.arc(cx,cy,s*1.6,0,7); ctx.fill(); glyph(ctx,cx,cy,s,kind,SEEN_HI); if(L===3){ ctx.strokeStyle=SEEN; ctx.lineWidth=3; ctx.beginPath(); ctx.arc(cx,cy,s*1.6,0,7); ctx.stroke(); } }
    ctx.restore(); }
}

// ---------- exterior ----------
const extCv=document.getElementById('ext'), extCap=document.getElementById('extCap');
function drawExterior(){
  const {ctx,w,h}=fit(extCv), e=ENV[opts.env], c=S.car, t=S.t; const A=stripAlpha();
  let g=ctx.createLinearGradient(0,0,0,h); g.addColorStop(0,e.bg[0]); g.addColorStop(1,e.bg[1]); ctx.fillStyle=g; rr(ctx,0,0,w,h,24); ctx.fill();
  ctx.save(); rr(ctx,0,0,w,h,24); ctx.clip();
  const front = A.gF>0.05 && A.gF>=Math.max(A.gL,A.gR);
  const side = front ? 'F' : (A.gR>A.gL ? 'R' : 'L');
  extCap.textContent = front ? 'Exterior light (vehicle front)' : `Exterior light (vehicle side · ${side==='L'?'left':'right'})`;
  const ground=h*0.88; ctx.fillStyle='rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(w/2,ground,w*0.42,h*0.04,0,0,7); ctx.fill();
  if(opts.env==='rain'){ ctx.strokeStyle='rgba(210,220,240,.18)'; ctx.lineWidth=1; for(let i=0;i<50;i++){ const x=(i*61.3+t*30)%w, y=(i*37.1+t*220)%h; ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x-2,y+9); ctx.stroke(); } }
  if(front) drawCarFront(ctx,w,h,ground,A,e,t); else drawCarSide(ctx,w,h,ground,side,A,e,t);
  ctx.restore();
}
function drawCarSide(ctx,w,h,ground,side,A,e,t){
  const cw=w*0.84, ch=h*0.66, x0=(w-cw)/2; const P=(u,v)=>[x0+u*cw, ground - v*ch];
  ctx.save(); if(side==='L'){ ctx.translate(w,0); ctx.scale(-1,1); } // canonical: front to the right (right side view); flip for left
  let g=ctx.createLinearGradient(0,ground-ch,0,ground); g.addColorStop(0,e.car[0]); g.addColorStop(0.55,e.car[1]); g.addColorStop(1,'#3B3C42'); ctx.fillStyle=g;
  ctx.beginPath(); ctx.moveTo(...P(0.02,0.16)); ctx.lineTo(...P(0.0,0.5)); ctx.quadraticCurveTo(...P(0.0,0.66),...P(0.06,0.72)); ctx.lineTo(...P(0.13,0.8)); ctx.quadraticCurveTo(...P(0.22,0.98),...P(0.36,0.98)); ctx.lineTo(...P(0.6,0.96));
  ctx.quadraticCurveTo(...P(0.68,0.95),...P(0.76,0.7)); ctx.quadraticCurveTo(...P(0.9,0.62),...P(0.98,0.55)); ctx.quadraticCurveTo(...P(1.01,0.45),...P(0.99,0.26)); ctx.lineTo(...P(0.97,0.14)); ctx.lineTo(...P(0.02,0.14)); ctx.closePath(); ctx.fill();
  // windows
  g=ctx.createLinearGradient(0,ground-ch,0,ground-ch*0.6); g.addColorStop(0,'#2A2C33'); g.addColorStop(1,'#0D0E12'); ctx.fillStyle=g;
  ctx.beginPath(); ctx.moveTo(...P(0.12,0.76)); ctx.quadraticCurveTo(...P(0.22,0.93),...P(0.36,0.92)); ctx.lineTo(...P(0.6,0.91)); ctx.quadraticCurveTo(...P(0.66,0.9),...P(0.72,0.72)); ctx.lineTo(...P(0.12,0.74)); ctx.closePath(); ctx.fill();
  ctx.strokeStyle=e.car[1]; ctx.lineWidth=4; ctx.beginPath(); ctx.moveTo(...P(0.43,0.92)); ctx.lineTo(...P(0.42,0.73)); ctx.stroke();
  ctx.strokeStyle='rgba(0,0,0,.25)'; ctx.lineWidth=1.2; ctx.beginPath(); ctx.moveTo(...P(0.42,0.72)); ctx.lineTo(...P(0.4,0.2)); ctx.moveTo(...P(0.72,0.7)); ctx.lineTo(...P(0.7,0.22)); ctx.stroke();
  // highlight
  ctx.strokeStyle='rgba(255,255,255,.35)'; ctx.lineWidth=1.5; ctx.beginPath(); ctx.moveTo(...P(0.08,0.74)); ctx.lineTo(...P(0.75,0.71)); ctx.quadraticCurveTo(...P(0.9,0.63),...P(0.97,0.56)); ctx.stroke();
  // wheels
  [0.19,0.81].forEach(u=>{ const [wx,wy]=P(u,0.0); const r=ch*0.24; ctx.fillStyle='rgba(10,10,12,.9)'; ctx.beginPath(); ctx.arc(wx,wy-r*0.98,r*1.18,Math.PI,0); ctx.fill(); ctx.fillStyle='#0B0B0D'; ctx.beginPath(); ctx.arc(wx,wy-r,r,0,7); ctx.fill();
    const rg=ctx.createRadialGradient(wx,wy-r,r*0.1,wx,wy-r,r*0.72); rg.addColorStop(0,'#6E7078'); rg.addColorStop(1,'#2A2B30'); ctx.fillStyle=rg; ctx.beginPath(); ctx.arc(wx,wy-r,r*0.68,0,7); ctx.fill(); });
  // tail light + head light
  ctx.fillStyle='#E5322D'; ctx.shadowColor='#E5322D'; ctx.shadowBlur=opts.env==='day'?2:10; ctx.beginPath(); ctx.moveTo(...P(0.005,0.6)); ctx.lineTo(...P(0.09,0.62)); ctx.lineTo(...P(0.09,0.6)); ctx.lineTo(...P(0.005,0.575)); ctx.fill(); ctx.shadowBlur=0;
  ctx.fillStyle='#F2F2F6'; ctx.beginPath(); ctx.moveTo(...P(0.93,0.56)); ctx.lineTo(...P(0.99,0.5)); ctx.lineTo(...P(0.99,0.48)); ctx.lineTo(...P(0.93,0.53)); ctx.fill();
  // Seen side light: shoulder line along the full side, brighter next to the road user
  const a=A[side]; const lineA=P(0.07,0.53), lineB=P(0.95,0.5);
  ctx.strokeStyle='rgba(0,0,0,.35)'; ctx.lineWidth=3; ctx.beginPath(); ctx.moveTo(...lineA); ctx.lineTo(...lineB); ctx.stroke();
  A.hot[side].forEach(hs=>{ const [u0,u1]=segOn(0.07,0.95,0.51+hs.p*0.4,hs.len); glowLine(ctx,[P(u0,0.53-0.03*(u0-0.07)/0.88),P(u1,0.53-0.03*(u1-0.07)/0.88)],hs.a*0.9,3.5); });
  if(S.failsafe){ ctx.save(); ctx.fillStyle='#FF3B30'; ctx.shadowColor='#FF3B30'; ctx.shadowBlur=24; ctx.beginPath(); ctx.moveTo(...P(0.0,0.62)); ctx.lineTo(...P(0.1,0.64)); ctx.lineTo(...P(0.1,0.58)); ctx.lineTo(...P(0.0,0.56)); ctx.fill(); ctx.restore(); }
  A.hot[side].forEach(hs=>{ const u=0.51+hs.p*0.4; const [hx,hy]=P(u,0.515); const rg=ctx.createRadialGradient(hx,hy,1,hx,hy,cw*0.08); rg.addColorStop(0,`rgba(226,181,255,${0.5*hs.a*e.ledA})`); rg.addColorStop(1,'rgba(180,75,255,0)'); ctx.fillStyle=rg; ctx.beginPath(); ctx.arc(hx,hy,cw*0.12,0,7); ctx.fill(); });
  ctx.restore();
  // ghost road user in front of the car (drawn unflipped)
  A.hot[side].forEach(hs=>{ let u=0.51+hs.p*0.4; if(side==='L') u=1-u; const gx=x0+u*cw; rider(ctx,gx,ground+h*0.02,ch*1.05,hs.kind,e.ghost*hs.ga,3,undefined,side==='L'?-1:1); });
}
function drawCarFront(ctx,w,h,ground,A,e,t){
  const cw=h*1.15, ch=h*0.62, cx=w/2; const P=(u,v)=>[cx+u*cw/2, ground-v*ch];
  let g=ctx.createLinearGradient(0,ground-ch,0,ground); g.addColorStop(0,e.car[0]); g.addColorStop(0.6,e.car[1]); g.addColorStop(1,'#3B3C42'); ctx.fillStyle=g;
  ctx.beginPath(); ctx.moveTo(...P(-0.98,0.12)); ctx.lineTo(...P(-1,0.45)); ctx.quadraticCurveTo(...P(-0.98,0.6),...P(-0.82,0.64)); ctx.lineTo(...P(-0.62,0.96)); ctx.lineTo(...P(0.62,0.96)); ctx.lineTo(...P(0.82,0.64)); ctx.quadraticCurveTo(...P(0.98,0.6),...P(1,0.45)); ctx.lineTo(...P(0.98,0.12)); ctx.closePath(); ctx.fill();
  g=ctx.createLinearGradient(0,ground-ch,0,ground-ch*0.62); g.addColorStop(0,'#2A2C33'); g.addColorStop(1,'#0D0E12'); ctx.fillStyle=g; ctx.beginPath(); ctx.moveTo(...P(-0.74,0.66)); ctx.lineTo(...P(-0.56,0.92)); ctx.lineTo(...P(0.56,0.92)); ctx.lineTo(...P(0.74,0.66)); ctx.closePath(); ctx.fill();
  ctx.fillStyle='#0B0B0D'; [-0.78,0.78].forEach(u=>{ const [x,y]=P(u,0.02); ctx.fillRect(x-cw*0.06,y-ch*0.16,cw*0.12,ch*0.17); });
  ctx.fillStyle='#1A1B20'; ctx.beginPath(); ctx.moveTo(...P(-0.5,0.3)); ctx.lineTo(...P(0.5,0.3)); ctx.lineTo(...P(0.42,0.18)); ctx.lineTo(...P(-0.42,0.18)); ctx.fill();
  ctx.fillStyle='#F2F2F6'; [-1,1].forEach(s=>{ ctx.beginPath(); ctx.moveTo(...P(s*0.92,0.5)); ctx.lineTo(...P(s*0.62,0.52)); ctx.lineTo(...P(s*0.62,0.49)); ctx.lineTo(...P(s*0.92,0.46)); ctx.fill(); });
  const L1=P(-0.6,0.535), L2=P(0.6,0.535); ctx.strokeStyle='rgba(0,0,0,.35)'; ctx.lineWidth=3; ctx.beginPath(); ctx.moveTo(...L1); ctx.lineTo(...L2); ctx.stroke(); A.hot.F.forEach(hs=>{ const [q0,q1]=segOn(-0.6,0.6,hs.p*0.55,hs.len); glowLine(ctx,[P(q0,0.535),P(q1,0.535)],hs.a*0.9,3.5); });
  A.hot.F.forEach(hs=>{ const [hx,hy]=P(hs.p*0.55,0.535); const rg=ctx.createRadialGradient(hx,hy,1,hx,hy,cw*0.18); rg.addColorStop(0,`rgba(226,181,255,${0.5*hs.a*e.ledA})`); rg.addColorStop(1,'rgba(180,75,255,0)'); ctx.fillStyle=rg; ctx.beginPath(); ctx.arc(hx,hy,cw*0.18,0,7); ctx.fill();
    rider(ctx, cx+ (hs.p>=0?1:-1)*cw*0.62 + hs.p*cw*0.2, ground+h*0.02, ch*0.95, hs.kind, e.ghost*hs.ga, 3); });
}

// ---------- driver POV (line-art cabin over the street) ----------
const povCv=document.getElementById('pov'); let povWheel=0;
// ---------- 3D street (Three.js) with 2D fallback ----------
let ST=null, ST_fail=false; const STS={}; const mirImg={L:document.createElement('canvas'),R:document.createElement('canvas')}; const mirCam={};
function st3(){ const mode=liveWorld()?'live':'script'; if(STS[mode]!==undefined){ ST=STS[mode]; return ST; }
  try{ if(!window.SeenStreet3D) throw 0;
    const layout = mode==='live' ? null
      : {road:[LANE.bikeL,LANE.parkR], bike:[LANE.bikeL,LANE.bikeR], solid:[LANE.bikeR], dash:[LANE.carR], buildL:-10.5, buildR:10.5, y0:-60, y1:1100, sides:INTERS.map(I=>({y0:I.y0,y1:I.y1,dir:I.dir,len:110})), zebra:[{y0:43.5,y1:46.5}]};
    const st=mode==='live' ? SeenStreet3D.createGrid({env:opts.env, grid:GRID, roads:PHYS, lane:LV}) : SeenStreet3D.create({env:opts.env, layout}); st.movers=[]; st.people={};
    ['L','R'].forEach(k=>{ if(!mirCam[k]){ mirImg[k].width=300; mirImg[k].height=250; mirCam[k]=new st.T.PerspectiveCamera(30,300/250,0.3,300); } });
    STS[mode]=st; }catch(e){ console.warn(e); STS[mode]=null; ST_fail=true; }
  ST=STS[mode]; return ST; }
// 3D cyclists / pedestrians for every road user, animated by distance travelled
function syncPeople(st){ const seen={};
  S.users.forEach(u=>{ if(u.kind==='car') return; seen[u.id]=1; let M=st.people[u.id];
    if(!M){ M=st.makePerson3D(u.kind, parseInt(String(u.id).replace(/\D/g,''))||1); M.dist=0; M.lx=u.x; M.ly=u.y; st.scene.add(M.g); st.people[u.id]=M; }
    const dx=u.x-M.lx, dy=u.y-M.ly, d=Math.hypot(dx,dy); if(d<3) M.dist+=d; M.lx=u.x; M.ly=u.y;
    const sp=Math.hypot(u.vx||0,u.vy||0); if(sp>0.15) M.head=Math.atan2(u.vx||0,u.vy||0); else if(M.head===undefined) M.head=(u.kind==='pedestrian'&&u.state==='waiting')?-Math.PI/2:(u.kind==='pedestrian'&&u.state==='corner'&&u.go?Math.atan2(u.go[0],u.go[1]):0);
    M.g.position.set(u.x,0,-u.y); M.g.rotation.y=-M.head; st.posePerson3D(M,M.dist,sp>0.15); M.g.visible=true; });
  Object.keys(st.people).forEach(id=>{ if(!seen[id]){ st.scene.remove(st.people[id].g); delete st.people[id]; } }); }
function carPose(c,lx,ly){ const sn=Math.sin(c.theta), cs=Math.cos(c.theta); return [c.x+lx*cs+ly*sn, c.y-lx*sn+ly*cs]; }
function render3D(pw){ const st=st3(); if(!st) return null; const c=S.car;
  st.setEnv(opts.env); st.zebras.forEach(z=>z.visible=(preset==='pedYield'));
  // parked cars near the ego car, moving cars from the scenario
  const list=[]; if(preset!=='carBike') for(let y=Math.floor((c.y-20)/6.5)*6.5; y<c.y+110; y+=6.5){ if(Math.abs(y-43)<4 && preset==='pedYield') continue; if(y>SIDE_STREET.y0-3 && y<SIDE_STREET.y1+3 && false) continue; list.push({x:2.55,y}); } st.setParked(list);
  const cars=S.users.filter(u=>u.kind==='car'); while(st.movers.length<cars.length){ const m=st.makeCar(0x4b4e58); st.scene.add(m); st.movers.push(m); }
  st.movers.forEach((m,i)=>{ const u=cars[i]; m.visible=!!u; if(u){ m.position.set(u.x,0,-u.y); m.rotation.y=-Math.atan2(u.vx||0,u.vy||1); } });
  const f=[Math.sin(c.theta),Math.cos(c.theta)]; st.setFocus(c.x+f[0]*18,c.y+f[1]*18);
  const rw=Math.max(400,Math.min(1800,pw)), rh=Math.round(rw/2); st.setSize(rw,rh); const R=st.renderer, cam=st.camera;
  R.shadowMap.autoUpdate=false; R.shadowMap.needsUpdate=true;
  // side mirrors first, into the bottom-left corner, copied out
  R.setScissorTest(true);
  ['L','R'].forEach(side=>{ const mc=mirCam[side], sd=side==='L'?-1:1; const [mx,my]=carPose(c,sd*1.02,0.55); const [tx,ty]=carPose(c,sd*1.02+sd*0.22*20,0.55-20);
    mc.position.set(mx,1.05,-my); mc.lookAt(tx,0.9,-ty); R.setViewport(0,0,300,250); R.setScissor(0,0,300,250); R.render(st.scene,mc);
    const g=mirImg[side].getContext('2d'); g.save(); g.translate(300,0); g.scale(-1,1); g.drawImage(R.domElement,0,rh-250,300,250,0,0,300,250); g.restore(); });
  R.setScissorTest(false); R.setViewport(0,0,rw,rh);
  const k=rw/2576; st.setPinhole(rw,rh,980*k,1290*k,318*k); cam.position.set(c.x,1.25,-c.y); cam.lookAt(c.x+f[0],1.25,-(c.y+f[1]));
  return st.render(); }
// draw the 3D mirror image (already mirrored) into a rect, plus riders behind on that side
function mirror3D(ctx,side,x,y,w,h,flipped){ if(!ST) return false; const img=mirImg[side], mc=mirCam[side]; const IW=img.width, IH=img.height, sc=Math.max(w/IW,h/IH), dw=IW*sc, dh=IH*sc, ox=x+(w-dw)/2, oy=y+(h-dh)/2;
  ctx.save(); if(flipped){ ctx.translate(2*x+w,0); ctx.scale(-1,1); } ctx.drawImage(img,ox,oy,dw,dh);
  const c=S.car, V=ST.T.Vector3; const items=[];
  if(!ST.people) S.users.forEach(u=>{ if(u.kind==='car') return; const r=rel(c,u); if(r.ry>2.5||r.ry<-45) return; const b=new V(u.x,0,-u.y).project(mc), tp=new V(u.x,1.9,-u.y).project(mc); if(b.z>1||b.z<-1) return;
    const px=ox+(1-(b.x+1)/2)*dw, py=oy+(1-b.y)/2*dh, hp=Math.abs(((1-tp.y)/2*dh)-((1-b.y)/2*dh)); items.push({d:-r.ry,f:()=>rider(ctx,px,py,hp,u.kind,0.9,hp>40?1:0.5,opts.env==='night'?'#E2E0EA':'#2A2A30')}); });
  items.sort((a,b)=>b.d-a.d).forEach(i=>i.f()); ctx.restore(); return true; }

const BPAL={day:['#CFC7BA','#B9B1A5','#DAD5CC','#ADA79E','#C4BBAE'], night:['#2B2B35','#24242D','#31313B','#272730','#2E2D37'], rain:['#8E8D8C','#7F7E7E','#9A9896','#86837F','#93908C']};
const hash=n=>{ const x=Math.sin(n*127.1)*43758.5453; return x-Math.floor(x); };
function drawPov(){
  const {ctx,w}=fit(povCv), s=w/2576, e=ENV[opts.env], c=S.car, t=S.t;
  ctx.save(); ctx.scale(s,s);
  const CX=1290, HOR=318, F=980;
  const W2S=(x,y,z)=>{ const r=rel(c,{x,y}); if(r.ry<0.7) return null; return [CX+r.rx/r.ry*F, HOR+(1.25-(z||0))/r.ry*F]; };
  const poly=(pts,col,sub)=>{ const out=[]; sub=sub||14; for(let i=0;i<pts.length;i++){ const a=pts[i], b=pts[(i+1)%pts.length]; for(let k=0;k<sub;k++){ const q=k/sub; const p=W2S(a[0]+(b[0]-a[0])*q, a[1]+(b[1]-a[1])*q, (a[2]||0)+((b[2]||0)-(a[2]||0))*q); if(p) out.push(p); } }
    if(out.length<3) return; ctx.fillStyle=col; ctx.beginPath(); out.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1])); ctx.closePath(); ctx.fill(); };
  const img3d=render3D(povCv.width);
  if(img3d){ ctx.drawImage(img3d,0,0,2576,1288);
    const its=[]; S.users.forEach(u=>{ if(u.kind==='car') return; const r=rel(c,u); if(r.ry<0.8) return; its.push({d:r.ry,f:()=>{ const p=W2S(u.x,u.y,0); if(!p) return; rider(ctx,p[0],p[1],1.9/r.ry*F,u.kind,1,0,opts.env==='night'?'#D9D7E0':'#24242A'); }}); });
    its.sort((a,b)=>b.d-a.d).forEach(i=>i.f());
    if(opts.env==='rain'){ ctx.fillStyle='rgba(225,235,250,.35)'; for(let i=0;i<120;i++){ const x=(i*211.7)%2576, y=(i*97.3+t*(25+(i%5)*12))%700; ctx.beginPath(); ctx.arc(x,y,3+(i%4)*2,0,7); ctx.fill(); } }
  } else {
  // ---------- street scene (higher fidelity) ----------
  const env=opts.env, night=env==='night', rain=env==='rain';
  const quad=(pts,col)=>{ const q=pts.map(p=>W2S(p[0],p[1],p[2]||0)); if(q.some(v=>!v)) return false; ctx.fillStyle=col; ctx.beginPath(); q.forEach((v,i)=>i?ctx.lineTo(v[0],v[1]):ctx.moveTo(v[0],v[1])); ctx.closePath(); ctx.fill(); return true; };
  const haze=(d)=>Math.min(0.55,Math.max(0,(d-12)/170));
  // sky with horizon haze and soft clouds
  let g=ctx.createLinearGradient(0,0,0,HOR+40); g.addColorStop(0,e.sky[0]); g.addColorStop(0.75,e.sky[1]); g.addColorStop(1,night?'#2A2630':shade(e.sky[1],18)); ctx.fillStyle=g; ctx.fillRect(0,0,2576,HOR+40);
  if(!night){ ctx.save(); ctx.globalAlpha=rain?.35:.22; ctx.fillStyle='#FFFFFF'; ctx.filter='blur(18px)'; [[420,90,260,34],[980,60,320,30],[1720,110,280,36],[2240,70,240,28]].forEach(([x,y,rx,ry])=>{ ctx.beginPath(); ctx.ellipse(x,y,rx,ry,0,0,7); ctx.fill(); }); ctx.restore(); }
  else { g=ctx.createLinearGradient(0,HOR-140,0,HOR+20); g.addColorStop(0,'rgba(255,170,90,0)'); g.addColorStop(1,'rgba(255,170,90,.12)'); ctx.fillStyle=g; ctx.fillRect(0,HOR-140,2576,160); }
  // ground: sidewalks
  const walk = night?'#23232B':rain?'#5B5D63':'#AEA9A0'; ctx.fillStyle=walk; ctx.fillRect(0,HOR,2576,1347-HOR);
  const y0=c.y-6, y1=c.y+160;
  // road surface with darker wheel tracks
  poly([[LANE.bikeL,y0],[LANE.parkR,y0],[LANE.parkR,y1],[LANE.bikeL,y1]], e.road, 30);
  poly([[-60,SIDE_STREET.y0],[LANE.bikeL,SIDE_STREET.y0],[LANE.bikeL,SIDE_STREET.y1],[-60,SIDE_STREET.y1]], e.road, 20);
  const track=night?'rgba(0,0,0,.22)':'rgba(0,0,0,.08)'; [[-1.3,-0.7],[0.4,1.0]].forEach(([xa,xb])=>poly([[xa,y0],[xb,y0],[xb,y1],[xa,y1]],track,30));
  if(rain){ poly([[LANE.bikeL,y0],[LANE.parkR,y0],[LANE.parkR,y1],[LANE.bikeL,y1]],'rgba(170,185,210,.10)',30); }
  // bike lane
  poly([[LANE.bikeL,y0],[LANE.bikeR,y0],[LANE.bikeR,y1],[LANE.bikeL,y1]], night?'rgba(70,120,90,.25)':'rgba(90,150,110,.38)', 30);
  const lineCol = night?'rgba(230,230,235,.55)':'rgba(250,250,250,.9)';
  poly([[LANE.bikeR-0.06,y0],[LANE.bikeR+0.06,y0],[LANE.bikeR+0.06,y1],[LANE.bikeR-0.06,y1]], lineCol, 30);
  for(let y=Math.floor(y0/3)*3; y<y1; y+=3) poly([[LANE.carR-0.07,y],[LANE.carR+0.07,y],[LANE.carR+0.07,y+1.5],[LANE.carR-0.07,y+1.5]], lineCol, 3);
  for(let y=Math.ceil((c.y+6)/18)*18; y<c.y+80; y+=18){ const p=W2S((LANE.bikeL+LANE.bikeR)/2,y,0); if(!p) continue; const r=rel(c,{x:0,y}); const sz=0.55/r.ry*F; ctx.save(); ctx.translate(p[0],p[1]); ctx.scale(1,Math.min(1,1.25/r.ry*1.6)); ctx.globalAlpha=night?.45:.8; glyph(ctx,0,-sz*0.3,sz,'cyclist',lineCol); ctx.restore(); }
  if(preset==='pedYield') for(let x=LANE.bikeL; x<LANE.parkR; x+=0.9) poly([[x,43.5],[x+0.5,43.5],[x+0.5,46.5],[x,46.5]], lineCol, 4);
  // curbs + paving joints
  const curb=night?'#3A3A44':'#C9C4BA'; [[LANE.bikeL-0.22,LANE.bikeL],[LANE.parkR,LANE.parkR+0.22]].forEach(([xa,xb])=>poly([[xa,y0,0.02],[xb,y0,0.02],[xb,y1,0.02],[xa,y1,0.02]],curb,30));
  ctx.strokeStyle=night?'rgba(255,255,255,.04)':'rgba(0,0,0,.07)'; ctx.lineWidth=2;
  for(let y=Math.ceil((c.y+1)/1.6)*1.6; y<c.y+40; y+=1.6) [[-10.5,LANE.bikeL-0.22],[LANE.parkR+0.22,10.5]].forEach(([xa,xb])=>{ if(xa<0 && y>SIDE_STREET.y0 && y<SIDE_STREET.y1) return; const p1=W2S(xa,y,0), p2=W2S(xb,y,0); if(p1&&p2){ ctx.beginPath(); ctx.moveTo(...p1); ctx.lineTo(...p2); ctx.stroke(); } });
  // things that stand up, sorted far to near
  const items=[];
  const FAC={day:['#D9B98C','#C98E62','#E6D6B8','#B9775A','#D8C9A8','#C7A27A','#E2C49A'], rain:['#A89474','#9A7458','#B7AA92','#8E6250','#ADA28A','#A08562','#B49C7C'], night:['#3A332E','#3B2E2A','#3F3B36','#352A27','#3C3833','#3A3129','#403830']}[env];
  const SHUT=night?'#1E2620':'#4E6B4C';
  [-1,1].forEach(sd=>{ const bx=sd*10.5; for(let k=Math.floor((c.y-14)/14); k*14<c.y+160; k++){ const ya=k*14, yb=ya+14;
      if(sd<0 && yb>SIDE_STREET.y0-2 && ya<SIDE_STREET.y1+2) continue;
      const floors=4+Math.floor(hash(k*7+sd)*3), hgt=4.2+floors*3.1, col=FAC[Math.floor(hash(k*3+sd*5)*FAC.length)];
      const mid=rel(c,{x:bx,y:(ya+yb)/2}); if(mid.ry<-8) continue; const d=mid.ry;
      items.push({d:d+4, draw:()=>{
        // facade
        poly([[bx,ya,0],[bx,yb,0],[bx,yb,hgt],[bx,ya,hgt]], col, 6);
        // end wall + roof edge
        poly([[bx,ya,0],[bx+sd*12,ya,0],[bx+sd*12,ya,hgt],[bx,ya,hgt]], shade(col.length===7?col:'#888888',-28), 4);
        poly([[bx,ya,hgt-0.55],[bx,yb,hgt-0.55],[bx,yb,hgt],[bx,ya,hgt]], shade(col,24), 6);
        poly([[bx,ya,4.0],[bx,yb,4.0],[bx,yb,4.25],[bx,ya,4.25]], shade(col,-22), 6);
        if(d<120){
          // ground floor shops
          for(let u=0;u<3;u++){ const s0=ya+0.8+u*4.4, s1=s0+3.4; const glass=night?(hash(k*11+u+sd)>.4?'#E7B56E':'#16171C'):'#2A3038';
            quad([[bx,s0,0.2],[bx,s1,0.2],[bx,s1,3.1],[bx,s0,3.1]], glass);
            if(!night) quad([[bx,s0,0.2],[bx,s1,0.2],[bx,s1,3.1],[bx,s0,3.1]],'rgba(170,190,210,.18)');
            const aw=['#7A2E2A','#2E4A3A','#2F3A55','#6A5A3A'][Math.floor(hash(k*5+u*3+sd)*4)];
            quad([[bx,s0-0.1,3.15],[bx,s1+0.1,3.15],[bx-sd*0.9,s1+0.1,2.75],[bx-sd*0.9,s0-0.1,2.75]], night?shade(aw,-30):aw); }
          // upper floors: windows with shutters, every other building has balconies
          const bal=hash(k*13+sd)>.5;
          for(let f=0;f<floors;f++){ const z0=4.9+f*3.1, z1=z0+1.75; for(let wv=0;wv<4;wv++){ const w0=ya+1.2+wv*3.15, w1=w0+1.15;
            const lit=night&&hash(k*31+f*7+wv*3+sd)>.55;
            quad([[bx,w0,z0],[bx,w1,z0],[bx,w1,z1],[bx,w0,z1]], lit?'#F0BE78':(night?'#14161C':'#2B3139'));
            if(!lit && d<70){ quad([[bx,w0-0.42,z0],[bx,w0,z0],[bx,w0,z1],[bx,w0-0.42,z1]],SHUT); quad([[bx,w1,z0],[bx,w1+0.42,z0],[bx,w1+0.42,z1],[bx,w1,z1]],SHUT); }
            quad([[bx,w0-0.1,z1],[bx,w1+0.1,z1],[bx,w1+0.1,z1+0.22],[bx,w0-0.1,z1+0.22]], shade(col,20));
            if(bal&&f%2===0&&d<70) quad([[bx,w0-0.3,z0-0.1],[bx,w1+0.3,z0-0.1],[bx-sd*0.6,w1+0.3,z0-0.1],[bx-sd*0.6,w0-0.3,z0-0.1]], night?'#0E0F12':'#3A3B40'); } }
          // light falloff across the street side
          poly([[bx,ya,0],[bx,yb,0],[bx,yb,hgt],[bx,ya,hgt]], sd<0?'rgba(0,0,0,.06)':'rgba(255,240,220,.04)', 6);
        }
        const hz=haze(d); if(hz>0.01) poly([[bx,ya,0],[bx,yb,0],[bx,yb,hgt],[bx,ya,hgt]], night?`rgba(20,20,30,${hz})`:`rgba(205,212,222,${hz})`, 6);
      } }); } });
  // plane trees and street lamps on both sidewalks
  [-1,1].forEach(sd=>{ for(let y=Math.ceil((c.y-4)/9)*9; y<c.y+110; y+=9){ if(sd<0 && y>SIDE_STREET.y0-2 && y<SIDE_STREET.y1+2) continue; const tx=sd*8.2, r=rel(c,{x:tx,y}); if(r.ry<1.2) continue; const d=r.ry;
      items.push({d, draw:()=>{ const b=W2S(tx,y,0), t2=W2S(tx,y,3.0); if(!b||!t2) return; const sc=1/d*F;
        ctx.strokeStyle=night?'#15110E':'#5A4A3C'; ctx.lineWidth=Math.max(2,0.28*sc); ctx.beginPath(); ctx.moveTo(...b); ctx.lineTo(...t2); ctx.stroke();
        const cx=t2[0], cy=W2S(tx,y,4.6)[1], R=2.4*sc, base=night?'#0C110D':rain?'#2E3A2C':'#4C6A3E', hi=night?'#151C16':rain?'#3D4B39':'#6E8C52', hz=haze(d);
        ctx.fillStyle=base; [[0,0,1],[-.55,.15,.75],[.55,.2,.75],[0,-.45,.7]].forEach(([dx,dy,k])=>{ ctx.beginPath(); ctx.ellipse(cx+dx*R,cy+dy*R,R*k,R*k*.85,0,0,7); ctx.fill(); });
        ctx.fillStyle=hi; ctx.beginPath(); ctx.ellipse(cx-R*.25,cy-R*.35,R*.5,R*.4,0,0,7); ctx.fill();
        if(hz>0.01){ ctx.fillStyle=night?`rgba(20,20,30,${hz})`:`rgba(205,212,222,${hz})`; ctx.beginPath(); ctx.ellipse(cx,cy-R*.1,R*1.35,R*1.15,0,0,7); ctx.fill(); } } }); }
    for(let y=Math.ceil((c.y+2)/18)*18+4.5; y<c.y+120; y+=18){ const lx=sd*(sd<0?LANE.bikeL-0.6:LANE.parkR+0.6)*sd, r=rel(c,{x:lx,y}); if(r.ry<1.5) continue; const d=r.ry;
      items.push({d:d-0.1, draw:()=>{ const b=W2S(lx,y,0), t2=W2S(lx,y,6.2), arm=W2S(lx-sd*1.1,y,6.2); if(!b||!t2||!arm) return; const sc=1/d*F;
        ctx.strokeStyle=night?'#2A2A32':'#3B3D44'; ctx.lineWidth=Math.max(1.5,0.14*sc); ctx.beginPath(); ctx.moveTo(...b); ctx.lineTo(...t2); ctx.lineTo(...arm); ctx.stroke();
        ctx.fillStyle=night?'#FFE2A8':'#C9CCD2'; ctx.beginPath(); ctx.ellipse(arm[0],arm[1]+0.1*sc,0.35*sc,0.12*sc,0,0,7); ctx.fill();
        if(night||rain){ const gl=ctx.createRadialGradient(arm[0],arm[1],1,arm[0],arm[1],2.6*sc); gl.addColorStop(0,night?'rgba(255,210,140,.45)':'rgba(255,230,190,.18)'); gl.addColorStop(1,'rgba(255,210,140,0)'); ctx.fillStyle=gl; ctx.beginPath(); ctx.arc(arm[0],arm[1],2.6*sc,0,7); ctx.fill();
          const gp=W2S(lx-sd*1.1,y,0); if(gp){ const pg=ctx.createRadialGradient(gp[0],gp[1],1,gp[0],gp[1],2.2*sc); pg.addColorStop(0,'rgba(255,200,130,.18)'); pg.addColorStop(1,'rgba(255,200,130,0)'); ctx.fillStyle=pg; ctx.save(); ctx.translate(gp[0],gp[1]); ctx.scale(1,0.3); ctx.translate(-gp[0],-gp[1]); ctx.beginPath(); ctx.arc(gp[0],gp[1],2.2*sc,0,7); ctx.fill(); ctx.restore(); } } } }); } });
  if(preset!=='carBike') for(let y=Math.floor((c.y-10)/6.5)*6.5; y<c.y+70; y+=6.5){ if(Math.abs(y-43)<4 && preset==='pedYield') continue; const yy=y; const r=rel(c,{x:2.55,y:yy}); if(r.ry<5.5) continue;
    items.push({d:r.ry, draw:()=>parkedCar(yy, Math.floor(hash(Math.round(yy*3))*6), false) }); }
  S.users.forEach(u=>{ const r=rel(c,u); if(r.ry<0.8) return; if(u.kind==='car'){ if(r.ry<4) return; items.push({d:r.ry, draw:()=>parkedCar(u.y,2,true) }); return; } items.push({d:r.ry, draw:()=>{ const p=W2S(u.x,u.y,0); if(!p) return; const hp=1.9/r.ry*F;
    rider(ctx,p[0],p[1],hp,u.kind,1,0,opts.env==='night'?'#D9D7E0':'#24242A'); } }); });
  function parkedCar(yy,ci,lit){ const night=opts.env==='night'; const COLS=night?['#2E3036','#3A2224','#222A38','#55575E','#26272B','#2C3428']:['#6C6F78','#8A2E2A','#2F3B52','#C9CBD0','#3A3C40','#4E5E48']; const col=COLS[ci%6];
    const xs=1.65, xe=3.45, yr=yy-2.2, yf=yy+2.2;
    // side facing the road
    poly([[xs,yr,0.28],[xs,yf,0.28],[xs,yf-0.15,0.95],[xs,yr+0.1,0.95]], shade(col,-10), 6);
    poly([[xs+0.12,yr+0.6,0.95],[xs+0.12,yf-0.9,0.95],[xs+0.2,yf-1.3,1.42],[xs+0.2,yr+0.95,1.42]], shade(col,-4), 6);
    poly([[xs+0.13,yr+0.8,1.0],[xs+0.13,yf-1.0,1.0],[xs+0.2,yf-1.35,1.36],[xs+0.2,yr+1.05,1.36]], night?'#0D0E12':'#1E232B', 6);
    [yr+0.75,yf-0.75].forEach(wy=>{ const p=W2S(xs,wy,0.33), q=W2S(xs,wy+0.36,0.33); if(p&&q){ const R=Math.abs(q[0]-p[0])+Math.abs(q[1]-p[1]); const rr2=Math.max(2,(W2S(xs,wy,0.66)||p)[1]-p[1]); ctx.fillStyle='#0B0B0D'; ctx.beginPath(); ctx.ellipse(p[0],p[1],Math.max(2,R*0.9),Math.abs(rr2),0,0,7); ctx.fill(); } });
    // rear face
    poly([[xs,yr,0.28],[xe,yr,0.28],[xe,yr+0.1,0.95],[xs,yr+0.1,0.95]], col, 4);
    poly([[xs+0.12,yr+0.6,0.95],[xe-0.12,yr+0.6,0.95],[xe-0.2,yr+0.95,1.42],[xs+0.2,yr+0.95,1.42]], shade(col,8), 4);
    poly([[xs+0.25,yr+0.7,1.0],[xe-0.25,yr+0.7,1.0],[xe-0.3,yr+0.95,1.34],[xs+0.3,yr+0.95,1.34]], night?'#0D0E12':'#262B33', 4);
    poly([[xs,yr,0.22],[xe,yr,0.22],[xe,yr,0.42],[xs,yr,0.42]], '#1A1B1F', 4);
    const tl=W2S(xs+0.05,yr+0.05,0.82), tr=W2S(xe-0.05,yr+0.05,0.82); if(tl&&tr){ const sz=Math.max(2,(tr[0]-tl[0])*0.16); ctx.save(); ctx.fillStyle=lit?'#FF3B30':'#B0302C'; if(lit||night){ ctx.shadowColor='#FF3B30'; ctx.shadowBlur=night?14:6; } ctx.fillRect(tl[0],tl[1],sz,sz*0.45); ctx.fillRect(tr[0]-sz,tr[1],sz,sz*0.45); ctx.restore(); } }
  items.sort((a,b)=>b.d-a.d).forEach(i=>i.draw());
  if(night){ ctx.fillStyle='rgba(5,6,15,.18)'; ctx.fillRect(0,0,2576,700); }
  if(rain){ ctx.fillStyle='rgba(225,235,250,.35)'; for(let i=0;i<120;i++){ const x=(i*211.7)%2576, y=(i*97.3+t*(25+(i%5)*12))%700; ctx.beginPath(); ctx.arc(x,y,3+(i%4)*2,0,7); ctx.fill(); } }

  }
  // --- cabin: photo of the real cockpit; windscreen, side windows and mirror glass are cut out ---
  const ck=cockpitImg(); 
  // rear-view mirror content (shows through the cut-out glass)
  ctx.fillStyle=lin2(ctx,0,140,0,236,[[0,e.sky[1]],[0.5,e.trees],[0.52,e.road],[1,e.road]]); ctx.fillRect(1120,136,350,104);
  const MG={L:{gx:28,gy:391,gw:172,gh:164,real:[62,20,26,46]}, R:{gx:2377,gy:393,gw:172,gh:162,real:[20,62,46,26]}}, CUE=[20,62,46,26];
  const Gof=sd=>{ const m=MG[sd]; return {gx:m.gx,gy:m.gy,gw:m.gw,gh:m.gh,radii:CUE,glassPath:()=>{ ctx.beginPath(); ctx.roundRect(m.gx,m.gy,m.gw,m.gh,m.real); },cuePath:()=>{ ctx.beginPath(); ctx.roundRect(m.gx,m.gy,m.gw,m.gh,CUE); }}; };
  ['L','R'].forEach(sd=>povMirror(ctx,sd,Gof(sd),e,t,'content'));
  if(ck) ctx.drawImage(ck,0,0,2576,1288);
  ['L','R'].forEach(sd=>povMirror(ctx,sd,Gof(sd),e,t,'cue'));
  // centre screen: navigation only
  ctx.save(); ctx.translate(1078,522); ctx.scale(384/376,177/180); ctx.translate(-1092,-526);
  ctx.save(); rr(ctx,1092,526,376,180,12); ctx.clip(); ctx.fillStyle='#12141A'; ctx.fillRect(1092,526,376,180);
  ctx.fillStyle='#F2F2F6'; ctx.font=`700 34px ${FONT}`; ctx.textAlign='left';
  const dist=c.theta<-0.8?'400 m':Math.max(0,Math.round((SIDE_STREET.y0-c.y)/10)*10)+' m'; ctx.fillText((c.theta<-0.8?'↑ ':'↰ ')+dist,1116,580);
  ctx.fillStyle='#A9A9B6'; ctx.font=`500 22px ${FONT}`; ctx.fillText(c.theta<-0.8?'Corso Magenta':'Via Dante',1118,612);
  ctx.strokeStyle='#5B6070'; ctx.lineWidth=6; ctx.lineCap='round'; ctx.beginPath(); ctx.moveTo(1300,690); ctx.lineTo(1300,620); ctx.lineTo(c.theta<-0.8?1300:1250,c.theta<-0.8?560:600); ctx.stroke();
  ctx.strokeStyle=SEEN_HI; ctx.lineWidth=4; ctx.beginPath(); ctx.moveTo(1300,690); ctx.lineTo(1300,650); ctx.stroke(); ctx.fillStyle=SEEN_HI; ctx.beginPath(); ctx.arc(1300,690,7,0,7); ctx.fill();
  ctx.fillStyle='#F2F2F6'; ctx.font=`600 18px ${FONT}`; ctx.textAlign='right'; ctx.fillText('8:30',1452,550); ctx.restore(); ctx.restore();
  // instrument panel in the cluster screen
  ctx.save(); ctx.beginPath(); ctx.roundRect(698,554,307,131,24); ctx.clip(); ctx.fillStyle='#050507'; ctx.fillRect(698,554,307,131);
  const ph=131, pw=ph*2.05; try{ ctx.drawImage(panelCv, 698+(307-pw)/2, 554, pw, ph); }catch(_){} ctx.restore();
  ctx.restore();
}
const COCKPIT=new Image(); COCKPIT.src=(window.SEEN_BASE||'')+'img/cockpit.webp'; const ckCache={};
function cockpitImg(){ if(!COCKPIT.complete||!COCKPIT.naturalWidth) return null; const env=opts.env; if(ckCache[env]) return ckCache[env];
  const cv=document.createElement('canvas'); cv.width=COCKPIT.naturalWidth; cv.height=COCKPIT.naturalHeight; const g=cv.getContext('2d'); g.drawImage(COCKPIT,0,0);
  const tone=env==='night'?'rgba(4,6,14,.55)':env==='rain'?'rgba(4,6,14,.2)':null; if(tone){ g.globalCompositeOperation='source-atop'; g.fillStyle=tone; g.fillRect(0,0,cv.width,cv.height); }
  return (ckCache[env]=cv); }
function lin2(ctx,x0,y0,x1,y1,stops){ const gg=ctx.createLinearGradient(x0,y0,x1,y1); stops.forEach(([o,cc])=>gg.addColorStop(o,cc)); return gg; }
function povMirror(ctx,side,G,e,t,phase){
  const c=S.car; if(phase!=='cue' && ST){ ctx.save(); G.glassPath(); ctx.clip(); mirror3D(ctx,side,G.gx,G.gy,G.gw,G.gh,false); ctx.restore(); }
  else if(phase!=='cue'){ ctx.save(); G.glassPath(); ctx.clip();
  const hor=G.gy+G.gh*0.45; let g=ctx.createLinearGradient(0,G.gy,0,hor); g.addColorStop(0,e.sky[0]); g.addColorStop(1,e.sky[1]); ctx.fillStyle=g; ctx.fillRect(G.gx,G.gy,G.gw,G.gh);
  ctx.fillStyle=e.trees; ctx.beginPath(); ctx.moveTo(G.gx,hor); TREES.forEach((v,i)=>ctx.lineTo(G.gx+G.gw*i/(TREES.length-1), hor-G.gh*(0.06+0.16*v*(i%2?1:0.7)))); ctx.lineTo(G.gx+G.gw,hor); ctx.fill();
  ctx.fillStyle=e.road; ctx.fillRect(G.gx,hor,G.gw,G.gh);
  const outer = side==='L' ? G.gx+G.gw*0.05 : G.gx+G.gw*0.95, vpx = side==='L'? G.gx+G.gw*0.72 : G.gx+G.gw*0.28;
  ctx.strokeStyle='rgba(255,255,255,.4)'; ctx.lineWidth=2; ctx.setLineDash([10,12]); ctx.beginPath(); ctx.moveTo(vpx,hor); ctx.lineTo((vpx+outer)/2,G.gy+G.gh); ctx.stroke(); ctx.setLineDash([]);
  S.users.forEach(u=>{ const r=rel(c,u); const sd=r.rx<0?'L':'R'; if(sd!==side || r.ry>2.5 || r.ry<-35) return; const back=Math.max(0.6,-r.ry+2.6), kk=Math.min(1,4/back);
    const px=vpx+(outer-vpx)*Math.min(1,kk*1.1), yb=hor+(G.gy+G.gh*1.05-hor)*kk; if(u.kind==='car') mirrorCar(ctx,px,yb,G.gh*0.5*kk+8); else rider(ctx,px,yb,G.gh*0.55*kk+8,u.kind,0.9,1,opts.env==='night'?'#E2E0EA':'#2A2A30'); });
  ctx.restore(); if(!phase){ ctx.strokeStyle='#1B1B20'; ctx.lineWidth=3; G.glassPath(); ctx.stroke(); } }
  if(phase==='content') return; const Gc=G.cuePath?Object.assign({},G,{glassPath:G.cuePath}):G;
  let best=null, bsd=false; S.users.forEach(u=>{ if(!u.info) return; const r=u.info.r; if(u.kind==='car'){ if(u.info.bsd && (r.rx<0?'L':'R')===side) bsd=true; return; } const sd=r.rx<0?'L':'R'; if(sd===side && r.ry<3 && (!best||u.level>best.level)) best=u; });
  let lv = best?best.level:0; if(S.failsafe && best && S.failsafe.u===best) lv=3;
  // proximity 0…1 of the closest road user Seen is tracking on this side: ~30 m behind → alongside the door
  let prox=0; S.users.forEach(u=>{ if(!u.info||u.kind==='car'||(u.level||0)<1) return; const r=u.info.r; if((r.rx<0?'L':'R')!==side || r.ry>3) return; prox=Math.max(prox, Math.min(1,Math.max(0,(30+r.ry)/30))); });
  if(bsd) bsdIcon(ctx, side==='L'?G.gx+G.gw*0.2:G.gx+G.gw*0.8, G.gy+G.gh*0.36, G.gh*0.08, false);
  if(opts.enc==='seen'||opts.enc==='line'){ const C=glassC(side); if(opts.enc==='seen') mirrorDots(ctx,lv,G,t,e,prox,C); else mirrorLine(ctx,lv,G,t,e,C); }
  else if(side==='L'){ ctx.save(); ctx.translate(2*G.gx+G.gw,0); ctx.scale(-1,1); mirrorCue(ctx,lv,best?best.kind:'cyclist',Gc,t,e,prox); ctx.restore(); } else mirrorCue(ctx,lv,best?best.kind:'cyclist',Gc,t,e,prox);
  if(c.sig===side && Math.floor(c.blink*2.4)%2===0){ ctx.fillStyle='#FFB020'; ctx.shadowColor='#FFB020'; ctx.shadowBlur=10; rr(ctx, side==='L'?G.gx+10:G.gx+G.gw-70, G.gy-16, 60, 9, 4); ctx.fill(); ctx.shadowBlur=0; }
}
function shade(hex,amt){ const n=parseInt(hex.slice(1),16); const f=v=>Math.max(0,Math.min(255,v+amt)); return `rgb(${f(n>>16)},${f((n>>8)&255)},${f(n&255)})`; }
