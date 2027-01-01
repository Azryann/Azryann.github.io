// Draws the brain and its neurons, and lets you zoom into a region.
// The words and connections are in content.js; how the neurons fire is in neurons.js.
import * as THREE from './vendor/three.module.min.js';
import { REGIONS } from './content.js';
import { Network, SLOW } from './neurons.js';

const $ = id => document.getElementById(id);
const gl = $('gl'), ink = $('ink'), pen = ink.getContext('2d');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, touch = matchMedia('(pointer: coarse)').matches;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const ramp = (a, b, t) => { t = clamp((t - a) / (b - a)); return t * t * (3 - 2 * t); };
const V3 = (...a) => new THREE.Vector3(...a);
const rad = Math.PI / 180, FOV = 30, TAN = Math.tan(FOV * rad / 2), DEEP = 2.6;
let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, spread = k => (rnd() - .5) * 2 * k;

/* ---------- state ---------- */
const S = {
  sel: -1, hover: -1, next: -1,     // region chosen, pointed at, waiting
  t: 0, goal: 0,                    // zoom: 0 whole brain, 1 inside a region, 2 close up
  az: -112 * rad, el: 10 * rad, dragAz: 0, dragEl: 0,
  pan: { x: 0, y: 0 }, grip: null, mm: 1, sheet: 0,
  node: null, over: null, act: REGIONS.map(() => 0),
};
let W = 1, H = 1, wide = true, area, whole, time = 0;

/* ---------- neurons with names ---------- */
const byId = {}, named = [], wires = [], LOOK = { field: 13, work: 9.5, idea: 5 };
const FOCUS = { research: [-34, 20, -46], college: [-48, -23, -8], clubs: [-46, 24, 33] };
for (const r of REGIONS) {
  r.focus = V3(...(r.focus || FOCUS[r.id] || [-40, 15, 0]));
  for (const n of r.nodes) { n.region = r; n.i = named.length; named.push(n); byId[n.id] = n; n.near = new Set(); n.ins = []; n.pos = V3(); n.r = LOOK[n.kind]; }
}
for (const a of named) for (const id of a.to || []) {
  const b = byId[id]; if (!b) { console.warn('content.js: no neuron called', id); continue; }
  const w = { a, b, from: a.i, to: b.i, weight: .09, delay: 18, bend: wires.length % 2 ? .07 : -.07 };
  wires.push(w); a.near.add(b); b.near.add(a); b.ins.push(w);
}
// Small inputs add up: about half of a neuron's ideas must arrive together to make it fire.
for (const n of named) { const s = n.ins.filter(w => w.a.kind === 'idea'), k = n.need = Math.ceil(s.length / 2); for (const w of s) w.weight = .074 / k + (k > 1 ? .004 : .02); }

/* ---------- drawing surface ---------- */
THREE.ColorManagement.enabled = false;
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(FOV, 1, .5, 2000);
let renderer = null, surface = null, cells = [], net = null, glow = null;
try { renderer = new THREE.WebGLRenderer({ canvas: gl, antialias: true }); renderer.outputColorSpace = THREE.LinearSRGBColorSpace; } catch { plain(); }

const TEX = 1024, state = new Float32Array(TEX * 2 * 4), sheet = new THREE.DataTexture(state, TEX, 2, THREE.RGBAFormat, THREE.FloatType);
const ground = V3(), black = V3(), blue = V3(), res = new THREE.Vector2();
const shared = { uGround: { value: ground }, uInk: { value: black }, uBlue: { value: blue }, uRes: { value: res }, uPx: { value: 1 }, uTex: { value: sheet }, uMid: { value: 400 } };
// Lines darken white paper, or lighten black paper, whatever order they are drawn in.
const pressed = [];
function press(m) { Object.assign(m, { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }); pressed.push(m); return m; }

function colours() {
  const probe = document.createElement('i'); document.body.append(probe);
  const read = (name, v) => { probe.style.color = `var(${name})`; const c = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number); v.set(c[0] / 255, c[1] / 255, c[2] / 255); };
  read('--ground', ground); read('--ink', black); read('--blue', blue); probe.remove();
  const eq = ground.x > .5 ? THREE.MinEquation : THREE.MaxEquation;
  for (const m of pressed) { m.blendEquation = eq; m.needsUpdate = true; }
  renderer?.setClearColor(new THREE.Color(ground.x, ground.y, ground.z), 1);
}

const skin = press(new THREE.ShaderMaterial({
  uniforms: { ...shared, uAct: { value: new THREE.Vector4() }, uFade: { value: 0 } },
  vertexShader: `
    attribute vec4 aW; attribute float aO; varying vec3 vN,vP; varying vec4 vW; varying float vO;
    void main(){ vW=aW; vO=aO; vN=normalMatrix*normal; vec4 p=modelViewMatrix*vec4(position,1.); vP=p.xyz; gl_Position=projectionMatrix*p; }`,
  fragmentShader: `
    uniform vec3 uGround,uInk,uBlue; uniform vec4 uAct; uniform float uFade;
    varying vec3 vN,vP; varying vec4 vW; varying float vO;
    void main(){
      // Pen lines of even width: one along every contour, a lighter one along the edge of each furrow.
      float nv=abs(dot(normalize(vN),normalize(vP))), px=nv/max(fwidth(nv),.0001), iso=abs(vO-.42)/max(fwidth(vO),.0001);
      float edge=(1.-smoothstep(1.1,2.3,px))*step(nv,.62), fold=1.-smoothstep(.5,1.3,iso);
      float on=clamp(dot(smoothstep(.35,.65,vW),uAct),0.,1.);
      float line=max(edge*.85,fold*.30)*mix(1.,.11,uFade);
      vec3 c=mix(uGround,uBlue,on*.07*(1.-uFade));
      gl_FragColor=vec4(mix(c,mix(uInk,uBlue,on),line),1.);
    }`,
}));

const CELL = {
  vertexShader: `
    attribute vec3 iCA,iA,iCB,iB; attribute vec3 iW; attribute vec4 iK;
    uniform vec2 uRes; uniform float uPx,uScale,uMid,uDepth; uniform sampler2D uTex;
    varying vec2 vP,vA,vB,vR; varying vec4 vK; varying vec3 vS; varying float vL;
    void main(){
      vec4 a=modelViewMatrix*vec4(iCA+iA*uScale,1.), b=modelViewMatrix*vec4(iCB+iB*uScale,1.);
      if(a.z>-1.||b.z>-1.){ gl_Position=vec4(2.,2.,2.,1.); return; }
      vec4 p=projectionMatrix*a, q=projectionMatrix*b;
      vA=p.xy/p.w*.5*uRes; vB=q.xy/q.w*.5*uRes;
      vS=texelFetch(uTex,ivec2(int(iK.y),iK.x>.5&&iK.x<1.5?1:0),0).xyz;
      float ra=iW.x*uScale*uPx/-a.z, rb=iW.y*uScale*uPx/-b.z, big=max(ra,rb);
      float thin=min(1.,big/.5); vR=max(vec2(ra,rb),vec2(.5));
      float deep=smoothstep(uMid-60.,uMid+75.,-.5*(a.z+b.z));
      vL=mix(.45,1.,thin)*mix(1.,.30,deep*uDepth);
      vec2 d=vB-vA; float l=length(d); d=l>.001?d/l:vec2(1.,0.);
      float e=max(vR.x,vR.y)*2.3+2.;
      vP=(position.x<0.?vA:vB)+d*position.x*e+vec2(-d.y,d.x)*position.y*e;
      vK=vec4(iK.x,iW.z,iK.z,iK.w); gl_Position=vec4(vP/uRes*2.,0.,1.);
    }`,
  fragmentShader: `
    uniform vec3 uGround,uInk,uBlue; uniform float uShow;
    varying vec2 vP,vA,vB,vR; varying vec4 vK; varying vec3 vS; varying float vL;
    void main(){
      vec2 ab=vB-vA; float h=clamp(dot(vP-vA,ab)/max(dot(ab,ab),.0001),0.,1.);
      float d=length(vP-vA-ab*h), r=mix(vR.x,vR.y,h), hot=vS.x, show=vS.y;
      if(vK.x>.5&&vK.x<1.5){                          // axon: wrapped in myelin, bare at the gaps
        float s=mix(vK.z,vK.w,h), f=vS.x, k=(s-f);
        hot=f<-1.?0.:exp(-k*k*380.)+step(s,f)*exp(k*9.)*.55; hot=clamp(hot,0.,1.);
        float gap=smoothstep(.34,.46,abs(fract(s*vK.y)-.5));
        r*=mix(1.,.38,gap*step(1.,vK.y)); r=max(r,.45)*(1.+hot*.9);
      }
      float cover=clamp(r-d+.5,0.,1.); if(cover<=0.) discard;
      vec3 c=mix(uInk,uBlue,clamp(hot*1.25,0.,1.));
      float strong=max(vL,hot*.9)*show*uShow;
      gl_FragColor=vec4(mix(uGround,c,cover*strong),1.);
    }`,
};
// Everything in a neuron is a capsule: two ends, each with its own width.
function Strokes() {
  const L = [], add = (ca, a, cb, b, ra, rb, kind, i, s0 = 0, s1 = 0, gaps = 0) => L.push([ca, a, cb, b, ra, rb, gaps, kind, i, s0, s1]);
  return { add, build(scale, depth) {
    const g = new THREE.InstancedBufferGeometry(), n = L.length;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const put = (name, k, f) => { const A = new Float32Array(n * k); L.forEach((l, i) => A.set(f(l), i * k)); g.setAttribute(name, new THREE.InstancedBufferAttribute(A, k)); };
    put('iCA', 3, l => l[0].toArray()); put('iA', 3, l => l[1].toArray()); put('iCB', 3, l => l[2].toArray()); put('iB', 3, l => l[3].toArray());
    put('iW', 3, l => [l[4], l[5], l[6]]); put('iK', 4, l => [l[7], l[8], l[9], l[10]]); g.instanceCount = n;
    const m = press(new THREE.ShaderMaterial({ ...CELL, uniforms: { ...shared, uScale: { value: scale }, uShow: { value: 1 }, uDepth: { value: depth } }, depthTest: false }));
    const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 3; return mesh;
  } };
}
// Soma and dendrites. r is the soma radius; up is where the long apical dendrite points.
function grow(out, c, r, up, side, out3, i, rich) {
  const O = V3();
  out.add(c, O, c, up.clone().multiplyScalar(r * 1.35), r, r * .42, 0, i);
  const arm = (from, dir, len, w, deep) => {
    let p = from, d = dir.clone();
    for (let k = 0; k < 2; k++) {
      d.addScaledVector(side, spread(.28)).addScaledVector(up, spread(.28)).addScaledVector(out3, spread(.18)).normalize();
      const q = p.clone().addScaledVector(d, len * r * (.8 + rnd() * .4)), w2 = w * .74; out.add(c, p, c, q, w * r, w2 * r, 0, i); p = q; w = w2;
    }
    if (deep > 0) for (const s of [-1, 1]) arm(p, d.clone().addScaledVector(side, s * (.35 + rnd() * .35) * (Math.abs(d.dot(side)) > .8 ? .2 : 1)).addScaledVector(up, s * (.35 + rnd() * .3) * (Math.abs(d.dot(up)) > .8 ? .1 : 1)), len * .8, w * .8, deep - 1);
  };
  arm(up.clone().multiplyScalar(r * 1.2), up.clone(), .98, .24, rich);
  const n = rich > 1 ? 6 : rich ? 5 : 4;
  for (let k = 0; k < n; k++) {
    const q = Math.PI * (.62 + 1.76 * (k + .5) / n) + spread(.16), d = side.clone().multiplyScalar(Math.sin(q)).addScaledVector(up, Math.cos(q)).addScaledVector(out3, spread(.35)).normalize();
    arm(d.clone().multiplyScalar(r * .7), d, .80, .20, rich - (rich > 1 ? 1 : 0));
  }
}
// An axon from one neuron to another, ending in three boutons.
function wire(out, w, k, A, B, ra, rb, thick, bend, gaps, n) {
  const dir = B.clone().sub(A), len = dir.length(); dir.normalize();
  const mid = A.clone().add(B).multiplyScalar(.5).add(bend), at = s => A.clone().multiplyScalar((1 - s) ** 2).addScaledVector(mid, 2 * s * (1 - s)).addScaledVector(B, s * s);
  const go = mid.clone().sub(A).normalize(), come = B.clone().sub(mid).normalize(), off = s => go.clone().multiplyScalar(ra * .9 * Math.max(0, 1 - s * 4)).addScaledVector(come, -rb * 3.1 * Math.max(0, s * 2.2 - 1.2));
  for (let j = 0; j < n; j++) { const s = j / n * .94, q = (j + 1) / n * .94; out.add(at(s), off(s), at(q), off(q), thick * (j ? 1 : 1.7), thick, 1, k, s, q, gaps); }
  const tip = at(.94), o = off(.94), across = V3().crossVectors(come, S.face || V3(0, 0, 1)).normalize();
  for (const e of [-1, 0, 1]) {
    const end = come.clone().multiplyScalar(-rb * (e ? 1.55 : 1.75)).addScaledVector(across, e * rb * 1.05);
    out.add(tip, o, B, end, thick * .7, thick * .6, 1, k, .94, 1, 0); out.add(B, end, B, end, thick * 1.9, thick * 1.9, 1, k, 1, 1, 0);
  }
  return len;
}

async function loadBrain() {
  const { VERTS, TRIS, SCALE, DATA, CELLS } = await import('./brain-mesh.js');
  const raw = atob(DATA), b = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) b[i] = raw.charCodeAt(i);
  const q = new Int16Array(b.buffer, 0, VERTS * 3), pos = new Float32Array(VERTS * 3);
  for (let i = 0; i < pos.length; i++) pos[i] = q[i] / SCALE;
  let o = VERTS * 6;
  const w = new Uint8Array(b.buffer, o, VERTS * 4); o += VERTS * 4;
  const ao = new Uint8Array(b.buffer, o, VERTS); o += VERTS; o += o % 2;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aW', new THREE.BufferAttribute(w, 4, true));
  g.setAttribute('aO', new THREE.BufferAttribute(ao, 1, true));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(b.buffer, o, TRIS * 3), 1));
  g.computeVertexNormals(); g.computeBoundingSphere();
  const shell = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false })); shell.renderOrder = 0;
  surface = new THREE.Mesh(g, skin); surface.renderOrder = 1; scene.add(shell, surface);

  // Unnamed neurons fill the rest of the brain and talk to their neighbours.
  for (let i = 0; i < CELLS.length; i += 6) {
    const c = { i: named.length + cells.length, pos: V3(CELLS[i] / 10, CELLS[i + 1] / 10, CELLS[i + 2] / 10), up: V3(CELLS[i + 3], CELLS[i + 4], CELLS[i + 5]).normalize(), part: -1 };
    let bd = 1e9, bi = 0; for (let v = 0; v < VERTS; v += 2) { const d = (pos[v * 3] - c.pos.x) ** 2 + (pos[v * 3 + 1] - c.pos.y) ** 2 + (pos[v * 3 + 2] - c.pos.z) ** 2; if (d < bd) bd = d, bi = v; }
    for (let k = 0; k < 4; k++) if (w[bi * 4 + k] > 128) c.part = k;
    cells.push(c);
  }
  const out = Strokes();
  for (const c of cells) {
    const side = V3(rnd() - .5, rnd() - .5, rnd() - .5).cross(c.up).normalize(), o3 = c.up.clone().cross(side);
    grow(out, c.pos, .72 + rnd() * .3, c.up, side, o3, c.i, 1);
    const near = cells.filter(x => x !== c).map(x => [x.pos.distanceTo(c.pos), x]).filter(x => x[0] < 26).sort((a, b) => a[0] - b[0]).slice(1, 3);
    for (const [d, x] of near) {
      const k = wires.length; wires.push({ from: c.i, to: x.i, weight: .05, delay: d * .8 + 4, loose: true });
      wire(out, null, k, c.pos, x.pos, 1, 1, .085, V3(spread(3), spread(3), spread(3)), 0, 7);
    }
  }
  glow = out.build(1, 1); scene.add(glow);
  net = new Network(named.length + cells.length, wires);
  net.onFire = i => { lit[i] = 1; };
  net.onStep = () => { if (S.node && ++tick % 4 === 0) { trace[head = (head + 1) % trace.length] = net.v[S.node.i]; } };
  for (let i = 0; i < 40; i++) net.run(1);
  arrange(); colours(); gl.classList.add('on');
}
const lit = new Float32Array(TEX), trace = new Float32Array(900).fill(-65); let head = 0, tick = 0;

/* ---------- placing the named neurons ---------- */
for (const n of named) {
  const el = n.el = document.createElement('button'); el.textContent = n.label; el.className = n.kind;
  el.onclick = () => { openNode(n); net?.stimulate(n.i); };
  el.onpointerenter = el.onfocus = () => { S.over = n; }; el.onpointerleave = el.onblur = () => { S.over = null; };
  $('labels').append(el);
}
function basis(az, el) {
  const d = V3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)), right = V3(0, 1, 0).cross(d).normalize();
  return { d, right, up: d.clone().cross(right) };
}
function layout(r) {
  const N = r.nodes, n = N.length, ix = new Map(N.map((a, i) => [a, i]));
  let sum = 0; for (const a of N) {
    const t = document.createRange(); t.selectNodeContents(a.el); a.tw = t.getBoundingClientRect().width + 6;   // the words, without the slack
    a.bw = Math.max(a.tw, a.r * 5) + 10; a.bh = a.r * 4.9 + a.el.offsetHeight + 8; sum += a.bw * a.bh; }
  // A crowded graph gets a larger sheet of paper; zooming further in reads the small print.
  const s = r.s = Math.max(1, Math.sqrt(sum / (.50 * area.w * area.h))), w = area.w * s, h = area.h * s;
  const E = []; for (const a of N) for (const b of a.near) if (ix.has(b) && ix.get(a) < ix.get(b)) E.push([ix.get(a), ix.get(b)]);
  const K = .80 / Math.sqrt(n), tries = n > 40 ? 14 : n > 15 ? 30 : 60; let best = null, sd = 7;
  const rn = () => (sd = sd * 16807 % 2147483647) / 2147483647;
  for (let k = 0; k < tries; k++) {
    const P = N.map((a, i) => { const q = i * 2.4 + rn() * 6.3, d = ({ field: .16, work: .28, idea: .42 })[a.kind] * (.6 + rn() * .6); return { x: Math.cos(q) * d * w, y: Math.sin(q) * d * h }; });
    for (let it = 0; it < 300; it++) {
      const heat = .12 * (1 - it / 300) ** 1.5 + .002, F = P.map(p => ({ x: -p.x / w * .8, y: -p.y / h * .8 }));
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const dx = (P[i].x - P[j].x) / w || .001, dy = (P[i].y - P[j].y) / h || .001, f = K * K / (dx * dx + dy * dy + 1e-5);
        F[i].x += dx * f; F[i].y += dy * f; F[j].x -= dx * f; F[j].y -= dy * f;
      }
      for (const [a, b] of E) { const dx = (P[b].x - P[a].x) / w, dy = (P[b].y - P[a].y) / h, f = Math.hypot(dx, dy) / K * 1.25; F[a].x += dx * f; F[a].y += dy * f; F[b].x -= dx * f; F[b].y -= dy * f; }
      P.forEach((p, i) => { const m = Math.hypot(F[i].x, F[i].y) || 1, c = Math.min(m * .25, heat) / m; p.x += F[i].x * c * w; p.y += F[i].y * c * h; });
      if (it > 120) for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const ox = (N[i].bw + N[j].bw) / 2 - Math.abs(P[i].x - P[j].x), oy = (N[i].bh + N[j].bh) / 2 - Math.abs(P[i].y - P[j].y);
          if (ox > 0 && oy > 0) { if (ox < oy) { const q = P[i].x < P[j].x ? -ox / 2 : ox / 2; P[i].x += q; P[j].x -= q; } else { const q = P[i].y < P[j].y ? -oy / 2 : oy / 2; P[i].y += q; P[j].y -= q; } }
        }
        P[i].x = clamp(P[i].x, -(w - N[i].bw) / 2, (w - N[i].bw) / 2); P[i].y = clamp(P[i].y, -(h - N[i].bh) / 2, (h - N[i].bh) / 2);
      }
    }
    const score = judge(N, E, P); if (!best || score < best.score) best = { score, P };
  }
  const { d, right, up } = basis(r.view[0] * rad, r.view[1] * rad), mm = r.mm = r.size / Math.max(w, h);
  r.near = mm * s * H / (2 * TAN); r.w = w * mm; r.h = h * mm; Object.assign(r, { d, right, up });
  N.forEach((a, i) => { const p = best.P[i], y = p.y - a.bh / 2 + a.r * 3.2; a.pos.copy(r.focus).addScaledVector(right, p.x * mm).addScaledVector(up, -y * mm).addScaledVector(d, Math.sin(i * 2.4) * 2.2); });
}
function judge(N, E, P) {
  let s = 0; const Q = P.map((p, i) => ({ x: p.x, y: p.y - N[i].bh / 2 + N[i].r * 3.2 })), side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) if (Math.abs(P[i].x - P[j].x) < (N[i].bw + N[j].bw) / 2 - 3 && Math.abs(P[i].y - P[j].y) < (N[i].bh + N[j].bh) / 2 - 3) s += 60;
  E.forEach(([a, b], i) => {
    const A = Q[a], B = Q[b]; s += Math.hypot(A.x - B.x, A.y - B.y) / 300;
    for (let j = i + 1; j < E.length; j++) { const [c, e] = E[j]; if (c === a || c === b || e === a || e === b) continue; if (side(A, B, Q[c]) * side(A, B, Q[e]) < 0 && side(Q[c], Q[e], A) * side(Q[c], Q[e], B) < 0) s += 8; }
    for (let m = 0; m < N.length; m++) if (m !== a && m !== b) for (let q = .15; q < 1; q += .14) if (Math.abs(mix(A.x, B.x, q) - P[m].x) < N[m].bw / 2 - 6 && Math.abs(mix(A.y, B.y, q) - P[m].y) < N[m].bh / 2 - 4) { s += 6; break; }
  });
  return s;
}
function arrange() {
  REGIONS.forEach(layout);
  if (!net) return;
  for (const m of arrange.old || []) { scene.remove(m); m.geometry.dispose(); pressed.splice(pressed.indexOf(m.material), 1); m.material.dispose(); }
  arrange.old = [];
  const far = Strokes();
  for (const r of REGIONS) {
    const out = Strokes(), mm = r.mm; seed = 101; S.face = r.d;
    for (const n of r.nodes) { const tilt = spread(.5), up = r.up.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(r.right, Math.sin(tilt)), side = r.right.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(r.up, -Math.sin(tilt)); grow(out, n.pos, n.r * mm, up, side, r.d, n.i, n.kind === 'idea' ? 0 : n.kind === 'work' ? 1 : 2); }
    wires.forEach((w, k) => {
      if (!w.a || w.a.region !== r) return;
      const A = w.a.pos, B = w.b.pos, v = B.clone().sub(A), L = v.length(), home = w.b.region === r;
      const bend = home ? v.clone().cross(r.d).multiplyScalar(w.bend) : V3(-14, 10, 0);
      wire(home ? out : far, w, k, A, B, w.a.r * mm, w.b.r * w.b.region.mm, home ? .95 * mm : .05, bend, home ? Math.max(3, Math.round(L / mm / 26)) : 0, home ? 14 : 30);
      w.delay = home ? 15 + 7 * clamp(L / r.size * 2) : 26;
    });
    r.mesh = out.build(1, 0); arrange.old.push(r.mesh); scene.add(r.mesh);
  }
  arrange.far = far.build(1, 0); arrange.old.push(arrange.far); scene.add(arrange.far); colours();
}
function resize() {
  W = innerWidth; H = innerHeight; wide = W >= 900; const dpr = Math.min(devicePixelRatio || 1, 2);
  if (renderer) { renderer.setPixelRatio(dpr); renderer.setSize(W, H, false); }
  ink.width = W * dpr; ink.height = H * dpr; pen.setTransform(dpr, 0, 0, dpr, 0, 0);
  cam.aspect = W / H; res.set(W, H); shared.uPx.value = H / (2 * TAN);
  const left = wide ? $('panel').getBoundingClientRect().right + 30 : 8, top = wide ? 18 : 90, bottom = wide ? 18 : 74;
  area = { x: left, y: top, w: W - left - (wide ? 18 : 8), h: H - top - bottom };
  const bx = wide ? { x: left, y: 30, w: W - left - 30, h: H - 76 } : { x: 8, y: 138, w: W - 16, h: H - 138 - 164 };
  whole = { cx: bx.x + bx.w / 2, cy: bx.y + bx.h / 2, far: 90 / TAN / Math.min(bx.w / H, bx.h / H) };
  arrange();
}

/* ---------- choosing and zooming ---------- */
const nav = $('nav'), ASK = touch ? 'Pick a part, then pinch to zoom in.' : 'Pick a part, then scroll to zoom in.'; $('hint').textContent = ASK;
REGIONS.forEach((r, i) => {
  const b = r.btn = document.createElement('button'), em = document.createElement('i'); r.word = document.createElement('span');
  r.word.textContent = r.name; em.textContent = r.anatomy; b.append(r.word, em); b.setAttribute('aria-pressed', false); nav.append(b);
  b.onclick = () => S.goal > .5 ? jump(i) : S.sel === i ? zoomTo(1) : choose(i);
  b.onpointerenter = () => { S.hover = i; }; b.onpointerleave = () => { S.hover = -1; };
});
function choose(i) {
  S.sel = i; S.dragAz = S.dragEl = 0; S.pan.x = S.pan.y = 0; openNode(null); const r = REGIONS[i];
  REGIONS.forEach((q, k) => q.btn.setAttribute('aria-pressed', k === i)); $('open').hidden = !r;
  $('hint').textContent = r ? (touch ? 'Pinch to look inside.' : 'Scroll to look inside.') : ASK;
  if (r) { $('title').textContent = r.name; $('anat').textContent = r.anatomy; $('note').textContent = r.note; }
  if (calm) turn(1);
}
function zoomTo(g) { S.goal = clamp(g, 0, 2); if (calm) S.t = S.goal; }
function jump(i) { if (i === S.sel) return zoomTo(1); openNode(null); if (calm) { choose(i); zoomTo(1); } else { S.next = i; S.goal = .1; } }
$('open').onclick = () => zoomTo(1); $('back').onclick = () => { openNode(null); zoomTo(0); };

function openNode(n) {
  S.node = n; const c = $('card'); c.hidden = !n; document.body.classList.toggle('reading', !!n); c.textContent = ''; if (!n) return; trace.fill(net ? net.v[n.i] : -65);
  const add = (tag, cls, txt, to = c) => { if (!txt) return; const e = document.createElement(tag); if (cls) e.className = cls; e.textContent = txt; to.append(e); return e; };
  const list = a => new Intl.ListFormat('en').format(a.map(m => m.label));
  add('h3', '', n.title || n.label); add('span', 'badge', n.badge); add('p', 'meta', n.meta); add('p', '', n.text);
  if (n.links) { const g = document.createElement('div'); g.className = 'go'; c.append(g); for (const [t, u] of n.links) add('a', '', t, g).href = u; }
  const to = wires.filter(w => w.a === n).map(w => w.b), from = n.ins.map(w => w.a);
  if (to.length) add('p', 'near', 'Sends to ' + list(to) + '.');
  if (from.length && from.length < 7) add('p', 'near', 'Hears from ' + list(from) + '.'); else if (from.length) add('p', 'near', `Hears from ${from.length} other neurons.`);
  if (net) {
    const box = document.createElement('div'); box.id = 'trace'; c.append(box); box.append(S.scope = document.createElement('canvas'));
    add('p', '', 'Voltage across this neuron’s membrane.' + (n.need > 1 ? ` It fires when about ${n.need} of its ideas arrive together.` : ''), box);
    const f = add('button', 'btn', 'Fire', box); f.style.justifySelf = 'start'; f.onclick = () => net.stimulate(n.i);
  }
  const x = add('button', '', '×'); x.id = 'shut'; x.setAttribute('aria-label', 'Close'); x.onclick = () => openNode(null); c.scrollTop = 0;
}

/* ---------- pointer, wheel, touch, keys ---------- */
const ray = new THREE.Raycaster(), p2 = new THREE.Vector2();
function regionAt(x, y) {
  if (!surface) return -1;
  p2.set(x / W * 2 - 1, 1 - y / H * 2); ray.setFromCamera(p2, cam); const hit = ray.intersectObject(surface)[0]; if (!hit) return -1;
  const w = surface.geometry.attributes.aW, f = hit.face.a, v = [w.getX(f), w.getY(f), w.getZ(f), w.getW(f)], m = Math.max(...v), i = REGIONS.findIndex(r => r.part === v.indexOf(m));
  return m > .4 && i >= 0 ? i : -2;
}
function nearest(x, y) { const i = regionAt(x, y); if (i >= 0) return i; let b = 0, bd = 1e9; REGIONS.forEach((r, k) => { const s = project(r.focus), d = Math.hypot(s.x - x, s.y - y); if (d < bd) bd = d, b = k; }); return b; }
function nudge(by, x, y) {
  if (by > 0 && S.sel < 0) choose(nearest(x, y)); if (S.sel < 0 || S.next >= 0) return;
  S.grip = { x: x - area.x - area.w / 2, y: y - area.y - area.h / 2 };
  if (calm) return zoomTo(S.goal < 1 ? (by > 0 ? 1 : 0) : S.goal + by < 1 && S.goal === 1 ? 0 : Math.max(1, S.goal + by));
  S.goal = clamp(S.goal + by, 0, 2);
}
addEventListener('wheel', e => {
  if (e.target.closest?.('#card') && $('card').scrollHeight > $('card').clientHeight + 2) return; e.preventDefault();
  nudge(-clamp(e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 300 : 1), -160, 160) * (e.ctrlKey ? .006 : .0013), e.clientX, e.clientY);
}, { passive: false });
const fingers = new Map(); let moved = 0, gap = 0, lastMove = null;
const down = e => { if (e.target === gl) gl.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size === 1) moved = 0; gap = 0; gl.classList.add('drag'); };
const slide = e => {
  const f = fingers.get(e.pointerId); if (!f) { lastMove = [e.clientX, e.clientY]; return; }
  const dx = e.clientX - f[0], dy = e.clientY - f[1]; f[0] = e.clientX; f[1] = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
  if (fingers.size === 2) { const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (gap) nudge(Math.log(d / gap) * 1.15, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); gap = d; moved = 99; return; }
  if (S.t > .6) { S.pan.x -= dx * S.mm; S.pan.y += dy * S.mm; return; }
  S.dragAz -= dx * .0062; S.dragEl = clamp(S.dragEl + dy * .0062, -1.2, 1.2);
};
const lift = e => {
  if (!fingers.delete(e.pointerId)) return; gap = 0; if (!fingers.size) gl.classList.remove('drag');
  if (e.type === 'pointerup' && moved < 8 && e.target === gl) {
    if (S.t > .5) { // the neuron itself can be clicked, not only its name
      let b = null, bd = 30; for (const n of REGIONS[S.sel].nodes) { const d = Math.hypot(n.sx - e.clientX, n.sy - e.clientY); if (d < bd) bd = d, b = n; }
      openNode(b); if (b) net?.stimulate(b.i); return;
    }
    const i = regionAt(e.clientX, e.clientY); if (i >= 0) i === S.sel ? zoomTo(1) : choose(i); else if (i === -1) choose(-1);
  }
};
for (const on of [gl, $('labels')]) { on.addEventListener('pointerdown', down); on.addEventListener('pointermove', slide); on.addEventListener('pointerup', lift); on.addEventListener('pointercancel', lift); }
gl.addEventListener('pointerleave', () => { lastMove = null; S.hover = -1; gl.classList.remove('hit'); });
addEventListener('keydown', e => {
  if (e.key === 'Escape') S.node ? openNode(null) : S.goal > .5 ? zoomTo(0) : choose(-1);
  else if (e.key === '+' || e.key === '=') { if (S.sel < 0) choose(0); zoomTo(S.goal < 1 ? 1 : S.goal + .34); }
  else if (e.key === '-') zoomTo(S.goal > 1.01 ? Math.max(1, S.goal - .34) : 0);
});
function fromHash() { const i = REGIONS.findIndex(r => '#' + r.id === location.hash); if (i >= 0) { choose(i); turn(1); zoomTo(1); } }
addEventListener('hashchange', fromHash);

/* ---------- activity ---------- */
let volley = .6;
function excite(dt) {
  const r = REGIONS[S.sel];
  for (const c of cells) if (rnd() < dt * (r && c.part === r.part && S.t < .6 ? .55 : .10)) net.stimulate(c.i);
  if ((volley -= dt) > 0) return; volley = r ? 1.5 : .8;
  // A thought: several ideas behind one paper or subject fire almost together.
  const pool = (r || REGIONS[rnd() * REGIONS.length | 0]).nodes.filter(n => n.kind !== 'idea'), n = pool[rnd() * pool.length | 0];
  const src = n.ins.map(w => w.a).filter(a => a.kind === 'idea');
  if (src.length) for (const a of src) { if (rnd() < .85) net.stimulate(a.i); } else if (n.kind === 'work') net.stimulate(n.i);
}
const focusOn = r => { const n = S.over && r?.nodes.includes(S.over) ? S.over : S.node; return n && (n === S.over || n.sx > area.x - 20 && n.sx < W && n.sy > 0 && n.sy < H) ? n : null; };
function sense(dt, r, shown) {
  const f = focusOn(r), n = named.length, k = Math.exp(-dt / .38);
  for (let i = 0; i < net.v.length; i++) {
    lit[i] *= k; const o = i * 4; state[o] = Math.max(lit[i], clamp((net.v[i] + 62) / 22) * .55);
    const want = i < n && f && shown > .3 ? (named[i] === f || f.near.has(named[i]) ? 1 : .16) : 1; state[o + 1] += (want - (state[o + 1] || 1)) * Math.min(1, dt * 9) || 0; if (!state[o + 1]) state[o + 1] = 1;
  }
  wires.forEach((w, i) => {
    const o = (TEX + i) * 4, p = (net.time - w.start) / w.delay; state[o] = p < 1.5 ? p * 1.02 : -9;
    state[o + 1] = !w.loose && f && shown > .3 ? (w.a === f || w.b === f ? 1 : .12) : w.loose ? .42 : .82;
  });
  sheet.needsUpdate = true;
}

/* ---------- each frame ---------- */
const look = V3(), tmp = V3();
function project(v) { tmp.copy(v).project(cam); return { x: (tmp.x + 1) / 2 * W, y: (1 - tmp.y) / 2 * H }; }
function turn(k) {
  const r = REGIONS[S.sel]; let az, el;
  if (r) { const free = 1 - ramp(.2, .7, S.t); az = r.view[0] * rad + S.dragAz * free + (calm ? 0 : Math.sin(time * .3) * .04 * (1 - ramp(1, 1.2, S.t))); el = r.view[1] * rad + S.dragEl * free; }
  else { if (!calm && !fingers.size && k < .5) S.dragAz += .0009; az = -112 * rad + S.dragAz; el = 10 * rad + S.dragEl; }
  let d = (az - S.az) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
  S.az += d * k; S.el += (clamp(el, -1.2, 1.35) - S.el) * k;
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(.05, (now - (frame.last ?? now)) / 1000); frame.last = now; time += calm ? 0 : dt; const ease = s => 1 - Math.exp(-dt * s);
  if (S.next >= 0 && S.t < .22) { const i = S.next; S.next = -1; choose(i); S.goal = 1; }
  if (!fingers.size && S.next < 0 && S.goal > .3 && S.goal < 1) S.goal = Math.min(1, S.goal + dt * .6);
  S.t += (S.goal - S.t) * ease(S.next >= 0 ? 7 : 4.5); turn(ease(4));
  if (lastMove && S.t < .3 && !fingers.size) { const i = regionAt(...lastMove); S.hover = i; gl.classList.toggle('hit', i >= 0); lastMove = null; }
  const inside = S.t > .42; if (document.body.classList.contains('zoomed') !== inside) { document.body.classList.toggle('zoomed', inside); gl.classList.remove('hit'); if (!inside) openNode(null); }

  // camera
  const r = REGIONS[S.sel], z = ramp(0, 1, S.t), close = r ? 1 + clamp(S.t - 1) * (DEEP * r.s - 1) : 1;
  const dist = r ? Math.exp(mix(Math.log(whole.far), Math.log(r.near), z)) / close : whole.far, mm = 2 * dist * TAN / H;
  if (S.grip && S.t > 1) { S.pan.x += S.grip.x * (S.mm - mm); S.pan.y -= S.grip.y * (S.mm - mm); } S.mm = mm;
  look.set(0, -4, 0);
  if (r) {
    const mx = r.w / 2 * (1 - .8 / close), my = r.h / 2 * (1 - .8 / close); S.pan.x = clamp(S.pan.x, -mx, mx); S.pan.y = clamp(S.pan.y, -my, my);
    look.lerp(r.focus, ramp(0, .8, S.t)).addScaledVector(r.right, S.pan.x * z).addScaledVector(r.up, S.pan.y * z);
  }
  const { d } = basis(S.az, S.el); cam.position.copy(look).addScaledVector(d, dist); cam.lookAt(look);
  const cx = mix(whole.cx, area.x + area.w / 2, z), cy = mix(whole.cy, area.y + area.h / 2, z);
  const under = !wide && S.node ? Math.max(0, S.node.sy + S.sheet - (H - $('card').offsetHeight - 70)) : 0; S.sheet += (under - S.sheet) * ease(6);
  cam.setViewOffset(W, H, W / 2 - cx, H / 2 - cy + S.sheet, W, H); cam.updateMatrixWorld();

  // light and signals
  REGIONS.forEach((q, i) => { const want = i === S.sel ? 1 : i === S.hover && S.t < .3 ? .6 : 0; S.act[i] += (want - S.act[i]) * ease(5); });
  const shown = ramp(.45, .85, S.t);
  if (net) {
    if (!calm) { excite(dt); net.run(dt * 1000 / SLOW); } else net.run(dt * 1000 / SLOW);
    sense(dt, r, shown);
    const a = skin.uniforms.uAct.value.set(0, 0, 0, 0); REGIONS.forEach((q, i) => a.setComponent(q.part, S.act[i])); skin.uniforms.uFade.value = ramp(.3, .85, S.t); shared.uMid.value = dist;
    glow.material.uniforms.uShow.value = mix(1, .09, ramp(.25, .8, S.t)); glow.material.uniforms.uScale.value = mix(1, .7, z);
    for (const q of REGIONS) { q.mesh.material.uniforms.uScale.value = q === r ? mix(1.55, 1, ramp(.1, .9, S.t)) : 1.55; q.mesh.material.uniforms.uShow.value = q === r ? 1 : mix(.9, .1, shown); }
    arrange.far.material.uniforms.uShow.value = mix(.7, .35, shown);
    renderer.render(scene, cam);
  }
  draw(r, shown);
}
function draw(r, shown) {
  pen.clearRect(0, 0, W, H);
  const li = S.hover >= 0 ? S.hover : S.sel, q = REGIONS[li], la = (1 - ramp(.05, .3, S.t)) * (q ? S.act[li] : 0), css = v => `rgb(${v.toArray().map(x => x * 255 | 0)})`;
  if (q && wide && la > .02) {
    const b = q.word.getBoundingClientRect(), s = project(q.focus), y = b.top + b.height / 2 + 1, x = Math.max(b.right + 30, area.x - 20);
    pen.globalAlpha = Math.min(1, la * 1.2); pen.strokeStyle = css(blue); pen.lineWidth = 1.5; pen.beginPath(); pen.moveTo(b.right + 12, y); pen.lineTo(x, y); pen.lineTo(s.x, s.y); pen.stroke(); pen.globalAlpha = 1;
  }
  if (S.node && S.scope) plot(S.scope, css);
  for (const n of named) if (n.region !== r || shown < .6) { if (n.seen) { n.seen = false; n.el.classList.remove('see'); } }
  if (!r) return;
  for (const n of r.nodes) { const s = project(n.pos); n.sx = s.x; n.sy = s.y; }
  if (shown < .6) return;
  // Names appear where there is room, the important ones first.
  const f = focusOn(r), rank = n => (n === f ? 100 : f?.near.has(n) ? 50 : 0) + (n.kind === 'field' ? 20 : n.kind === 'work' ? 10 : 0) + n.near.size, put = [], zoom = 1 / (S.mm / r.mm);
  for (const n of [...r.nodes].sort((a, b) => rank(b) - rank(a))) {
    const w = n.tw, h = n.el.offsetHeight, y = n.sy + Math.max(7, n.r * 1.7 * zoom), x = n.sx > -20 && n.sx < W + 20 ? clamp(n.sx, w / 2 + 4, W - w / 2 - 4) : n.sx, e = n.seen ? 4 : 0;
    const free = x > area.x - 30 && x < W && y > 0 && y < H && !put.some(p => Math.abs(p.x - x) < (p.w + w) / 2 - e && Math.abs(p.y + p.h / 2 - y - h / 2) < (p.h + h) / 2 - e);
    if (free) put.push({ x, y, w, h }); if (free !== !!n.seen) { n.seen = free; n.el.classList.toggle('see', free); }
    n.el.classList.toggle('off', !!f && n !== f && !f.near.has(n)); n.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translateX(-50%)`;
  }
}
// The live voltage of the open neuron, drawn like an oscilloscope.
function plot(c, css) {
  const dpr = Math.min(devicePixelRatio || 1, 2), w = c.clientWidth, h = c.clientHeight; if (!w) return; if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; }
  const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h); const y = v => mix(h - 5, 7, (v + 80) / 125), L = 54;
  x.font = '14px "Alegreya Sans",sans-serif'; x.textBaseline = 'middle'; x.fillStyle = getComputedStyle(c.parentNode.querySelector('p')).color; x.strokeStyle = css(blue.clone().lerp(ground, .7)); x.lineWidth = 1;
  for (const v of [40, -65]) { x.fillText(v === 40 ? '+40 mV' : '−65 mV', 0, clamp(y(v), 9, h - 9)); x.beginPath(); x.moveTo(L, y(v)); x.lineTo(w, y(v)); x.stroke(); }
  x.strokeStyle = css(blue); x.lineWidth = 2; x.lineJoin = 'round'; x.beginPath(); const n = trace.length; for (let i = 0; i < n; i++) { const v = trace[(head + 1 + i) % n], px = L + (w - L) * i / (n - 1); i ? x.lineTo(px, y(v)) : x.moveTo(px, y(v)); } x.stroke();
}
// Without WebGL there is no brain to draw, so list the same things in words.
function plain() {
  const box = $('flat'); box.hidden = false; gl.hidden = true;
  for (const r of REGIONS) { const h = document.createElement('h2'), u = document.createElement('ul'); h.textContent = r.name; box.append(h, u); for (const n of r.nodes) if (n.kind !== 'idea' || r.id === 'college') { const li = document.createElement('li'); li.textContent = [n.title || n.label, n.meta].filter(Boolean).join('. '); for (const [t, l] of n.links || []) { const a = document.createElement('a'); a.href = l; a.textContent = t; li.append(' ', a); } u.append(li); } }
}

/* ---------- start ---------- */
await document.fonts?.ready; resize();
let wait; addEventListener('resize', () => { clearTimeout(wait); wait = setTimeout(resize, 120); });
const theme = () => { if (renderer) colours(); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme); new MutationObserver(theme).observe(document.documentElement, { attributeFilter: ['data-theme'] });
if (renderer) { fromHash(); requestAnimationFrame(frame); await loadBrain(); }
