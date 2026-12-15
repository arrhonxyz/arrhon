// One persistent WebGL scene for the top of the home page (three.js, fixed canvas over the sections):
//   page 0  the glitch head as a 3D point cloud with a real depth of field (per-point circle of confusion around the
//           focus plane) plus foreground/background dust bokeh, camera parallax on the pointer, glitch row bursts.
//   0 -> 1  scroll morph: the head's own points stream into the sphere slot, then the sphere video takes over.
//   1 -> 2  the sphere video hands off to a liquid filament sphere that travels into the centre of "Four steps",
//           turning from ink lines on cream to light lines on black and getting more liquid on the way.
// Driven by scroll progress values set from GSAP ScrollTrigger (page-home.js). Renders only while the top three
// sections are on screen; idles at 30 fps when nothing moves.
import * as THREE from "three";

const SNOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1./6.,1./3.);const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  float n_=.142857142857;vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.*x_);
  vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.+1.;vec4 s1=floor(b1)*2.+1.;vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);m=m*m;
  return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const CAM_Z = 10;          // camera distance to the focus plane (z = 0)
const FOV = 35;
const INK = new THREE.Color("#161616");

// ---------- head point cloud -------------------------------------------------------------------------------------
function sampleHead(img, cols) {
  const rows = Math.round(cols * img.naturalHeight / img.naturalWidth);
  const c = document.createElement("canvas");
  c.width = cols; c.height = rows;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(img, 0, 0, cols, rows);
  const d = x.getImageData(0, 0, cols, rows).data;
  const head = [], sph = [], col = [], rnd = [], uvs = [];
  const aspect = cols / rows;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const k = (j * cols + i) * 4, r = d[k] / 255, g = d[k + 1] / 255, b = d[k + 2] / 255;
    const lum = r * .3 + g * .59 + b * .11;
    if (lum < .06) continue;
    const u = (i + .5) / cols, v = (j + .5) / rows;
    // depth: face plane in focus, shoulder (bottom left) towards the camera, crown and hair falling back
    const face = Math.max(0, 1 - Math.hypot(u - .6, v - .42) * 1.7);
    const near = Math.max(0, (v - .58) / .42) * Math.max(0, (.75 - u) / .75);
    const far = Math.max(0, (.32 - v) / .32);
    const z = (lum - .45) * .22 + face * .32 + near * .3 - far * .25 + (Math.random() - .5) * .03;
    head.push((u - .5) * aspect, .5 - v, z);
    // sphere target: uniform on the unit sphere
    const th = Math.random() * Math.PI * 2, zz = Math.random() * 2 - 1, s = Math.sqrt(1 - zz * zz);
    sph.push(s * Math.cos(th), zz, s * Math.sin(th));
    col.push(r, g, b);
    const edge = Math.min(1, Math.min(u, 1 - u) / .1) * Math.min(1, Math.min(v, 1 - v) / .07);
    rnd.push(Math.random(), j / rows, Math.min(1, .25 + lum * 2.2), Math.random());
    uvs.push(u, v);
  }
  return { head, sph, col, rnd, uvs, rows };
}

const HEAD_VS = /* glsl */ `
attribute vec3 aHead; attribute vec3 aSphere; attribute vec3 aColor; attribute vec4 aRand; attribute vec2 aUV;
uniform vec3 uHeadPos; uniform float uHeadH; uniform vec3 uSpherePos; uniform float uSphereR;
uniform float uMorph, uTime, uGlitch, uCell, uPR, uYaw, uPitch;
varying vec3 vColor; varying float vAlpha; varying float vBlur; varying float vE;
float hash(float n){ return fract(sin(n) * 43758.5453); }
void main(){
  float e = smoothstep(aRand.x * .35, aRand.x * .35 + .65, uMorph);
  // head position with a little yaw/pitch from the pointer (rotates the cloud in depth)
  vec3 h = aHead * uHeadH;
  float cy = cos(uYaw), sy = sin(uYaw), cp = cos(uPitch), sp = sin(uPitch);
  h = vec3(cy * h.x + sy * h.z, h.y, -sy * h.x + cy * h.z);
  h = vec3(h.x, cp * h.y - sp * h.z, sp * h.y + cp * h.z);
  // glitch: whole rows jump sideways for a frame or two, tinted like a broken scanline
  float tick = floor(uTime * 12.);
  float on = step(.985 - uGlitch * .35, hash(aRand.y * 911. + tick)) * (1. - e);
  h.x += (hash(aRand.y * 37. + tick * 3.1) - .5) * .07 * uHeadH * on;
  // the cropped edges of the art (shoulder bottom/left, frame borders) dissolve into drifting particles instead of a cut
  float kB = smoothstep(.6, 1., aUV.y), kL = smoothstep(.32, 0., aUV.x);
  float kE = smoothstep(.9, 1., aUV.x) + smoothstep(.08, 0., aUV.y);
  float k = clamp(max(max(kB, kL), kE), 0., 1.);
  float drift = fract(uTime * (.03 + aRand.w * .05) + aRand.x);
  h += vec3((.06 - .1 * aRand.w) * k, -.04 * k - .16 * k * k * drift, (aRand.x - .5) * .3 * k) * uHeadH * (.35 + k);
  float dissolve = 1. - k * mix(.55, 1., drift) * step(aRand.w, .2 + .8 * (1. - k));
  vec3 head = uHeadPos + h;
  // sphere: slow spin
  float a = uTime * .25;
  vec3 s = aSphere;
  s = vec3(cos(a) * s.x + sin(a) * s.z, s.y, -sin(a) * s.x + cos(a) * s.z);
  vec3 sphere = uSpherePos + s * uSphereR;
  // curved flight with a sideways swirl, strongest mid-way
  vec3 p = mix(head, sphere, e);
  p.x += sin(aRand.w * 6.2831 + uTime * .6) * .9 * sin(3.14159 * e) * uHeadH * .25;
  p.z += (aRand.w - .5) * .8 * sin(3.14159 * e);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  // depth of field: circle of confusion grows with distance from the focus plane
  // no depth of field: every point stays sharp, depth reads through perspective and rotation only
  vBlur = 0.;
  gl_PointSize = uCell * uPR * (${CAM_Z.toFixed(1)} / -mv.z);
  vAlpha = aRand.z * mix(1., clamp(dissolve, 0., 1.) * (1. - smoothstep(.25, 1., k) * .92), 1. - e);
  vColor = mix(aColor, vec3(.42, .9, 1.), on * .35);
  vE = e;
  vAlpha *= 1. - smoothstep(.9, 1., uMorph);
}`;

const HEAD_FS = /* glsl */ `
uniform vec2 uCream;
varying vec3 vColor; varying float vAlpha; varying float vBlur; varying float vE;
void main(){
  float d = length(gl_PointCoord - .5);
  float soft = clamp(.08 + vBlur * .12, .08, .5);
  float a = smoothstep(.5, .5 - soft, d) * vAlpha;
  if (a < .004) discard;
  // over the cream page the same pixels read as ink, over the dark stage they keep their colour
  float cream = step(uCream.x, gl_FragCoord.y) * step(gl_FragCoord.y, uCream.y);
  vec3 col = mix(vColor, vec3(${INK.r.toFixed(3)}, ${INK.g.toFixed(3)}, ${INK.b.toFixed(3)}), cream * (.75 + .25 * vE));
  gl_FragColor = vec4(col, a * mix(1., 1.25, cream));
}`;

// ---------- dust bokeh --------------------------------------------------------------------------------------------
const DUST_VS = /* glsl */ `
attribute vec4 aRand;
uniform float uTime, uPR, uFade;
varying float vAlpha; varying float vBlur; varying vec3 vColor;
void main(){
  vec3 p = position;
  p.x += sin(uTime * .05 * (1. + aRand.x) + aRand.y * 6.28) * .6;
  p.y += mod(uTime * .06 * (.4 + aRand.z) + aRand.w * 8., 8.) - 4.;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  float coc = abs(-mv.z - ${CAM_Z.toFixed(1)});
  vBlur = coc;
  gl_PointSize = min(2. * uPR * (1. + coc * 4.) * (${CAM_Z.toFixed(1)} / -mv.z), 110.);
  vAlpha = (.34 / (1. + coc * coc * .4)) * uFade * (.35 + .65 * aRand.z);
  vColor = mix(vec3(1.), mix(vec3(.5, .85, 1.), vec3(1., .55, .85), aRand.x), .55);
}`;
const DUST_FS = /* glsl */ `
varying float vAlpha; varying float vBlur; varying vec3 vColor;
void main(){
  float d = length(gl_PointCoord - .5);
  float soft = clamp(.1 + vBlur * .05, .1, .45);
  float a = smoothstep(.5, .5 - soft, d) * vAlpha * (.75 + .25 * smoothstep(.3, .48, d));
  if (a < .003) discard;
  gl_FragColor = vec4(vColor, a);
}`;

// ---------- liquid filament sphere ------------------------------------------------------------------------------
const LIQ_VS = /* glsl */ `
uniform float uTime, uLiquid;
varying vec3 vField; varying vec3 vN; varying vec3 vView;
${SNOISE}
void main(){
  vec3 p = position;
  float n = snoise(p * 1.4 + vec3(0., 0., uTime * .22)) + .4 * snoise(p * 3. - uTime * .17);
  vec3 q = p + normal * n * uLiquid;
  vField = p * (1. + uLiquid * .6) + n * uLiquid * .8;
  vec4 mv = modelViewMatrix * vec4(q, 1.);
  vView = -mv.xyz;
  vN = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mv;
}`;
const LIQ_FS = /* glsl */ `
uniform float uTime, uAlpha;
uniform vec2 uCream;
uniform vec4 uMask;
varying vec3 vField; varying vec3 vN; varying vec3 vView;
${SNOISE}
void main(){
  float f = snoise(vField * 1.9 + vec3(0., uTime * .11, 0.)) + .45 * snoise(vField * 4.2 - uTime * .08);
  float k = f * 6.;
  float w = fwidth(k) * 1.2;
  float dl = min(fract(k), 1. - fract(k));
  float line = 1. - smoothstep(0., w, dl);
  float fres = pow(1. - abs(dot(normalize(vView), normalize(vN))), 2.2);
  float side = gl_FrontFacing ? 1. : .4;
  float a = (line * (.55 + .45 * fres) + fres * .22) * side * uAlpha;
  vec3 light = mix(vec3(1.), mix(vec3(.55, .88, 1.), vec3(1., .62, .9), smoothstep(-.4, .6, f)), fres * .8);
  float cream = smoothstep(uCream.x - 2., uCream.x + 2., gl_FragCoord.y) * (1. - smoothstep(uCream.y - 2., uCream.y + 2., gl_FragCoord.y));
  vec3 col = mix(light, vec3(${INK.r.toFixed(3)}, ${INK.g.toFixed(3)}, ${INK.b.toFixed(3)}), cream);
  a *= mix(1., 1.15, cream);
  // the heading sits in front: the sphere passes behind its text box
  vec2 fc = gl_FragCoord.xy;
  float inX = smoothstep(uMask.x - 40., uMask.x, fc.x) * (1. - smoothstep(uMask.z, uMask.z + 40., fc.x));
  float inY = smoothstep(uMask.y - 28., uMask.y, fc.y) * (1. - smoothstep(uMask.w, uMask.w + 28., fc.y));
  a *= 1. - inX * inY;
  if (a < .004) discard;
  gl_FragColor = vec4(col, a);
}`;

// ---------- mount -----------------------------------------------------------------------------------------------
export function mountScene({ canvas, img, anchors, state }) {
  const mobile = matchMedia("(max-width: 760px)").matches;
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: "high-performance" });
  const pr = Math.min(devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(pr);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, .1, 60);
  camera.position.set(0, 0, CAM_Z);

  // head points
  const s = sampleHead(img, mobile ? 130 : 210);
  const hg = new THREE.BufferGeometry();
  hg.setAttribute("position", new THREE.Float32BufferAttribute(s.head, 3)); // bounds only
  hg.setAttribute("aHead", new THREE.Float32BufferAttribute(s.head, 3));
  hg.setAttribute("aSphere", new THREE.Float32BufferAttribute(s.sph, 3));
  hg.setAttribute("aColor", new THREE.Float32BufferAttribute(s.col, 3));
  hg.setAttribute("aRand", new THREE.Float32BufferAttribute(s.rnd, 4));
  hg.setAttribute("aUV", new THREE.Float32BufferAttribute(s.uvs, 2));
  const hu = {
    uHeadPos: { value: new THREE.Vector3() }, uHeadH: { value: 4 }, uSpherePos: { value: new THREE.Vector3() },
    uSphereR: { value: 1 }, uMorph: { value: 0 }, uTime: { value: 0 }, uGlitch: { value: 0 }, uCell: { value: 3 },
    uPR: { value: pr }, uYaw: { value: 0 }, uPitch: { value: 0 }, uCream: { value: new THREE.Vector2() },
  };
  const headPts = new THREE.Points(hg, new THREE.ShaderMaterial({ uniforms: hu, vertexShader: HEAD_VS, fragmentShader: HEAD_FS, transparent: true, depthWrite: false }));
  headPts.frustumCulled = false;
  scene.add(headPts);

  // dust
  const N = mobile ? 70 : 170, dp = [], dr = [];
  for (let i = 0; i < N; i++) {
    dp.push((Math.random() - .5) * 16, (Math.random() - .5) * 8, -9 + Math.random() * 15.5);
    dr.push(Math.random(), Math.random(), Math.random(), Math.random());
  }
  const dg = new THREE.BufferGeometry();
  dg.setAttribute("position", new THREE.Float32BufferAttribute(dp, 3));
  dg.setAttribute("aRand", new THREE.Float32BufferAttribute(dr, 4));
  const du = { uTime: { value: 0 }, uPR: { value: pr }, uFade: { value: 1 } };
  const dust = new THREE.Points(dg, new THREE.ShaderMaterial({ uniforms: du, vertexShader: DUST_VS, fragmentShader: DUST_FS, transparent: true, depthWrite: false }));
  dust.frustumCulled = false;
  // dust bokeh removed (owner: no depth of field on page 0)

  // liquid sphere
  const lu = { uTime: { value: 0 }, uLiquid: { value: .03 }, uAlpha: { value: 0 }, uCream: hu.uCream, uMask: { value: new THREE.Vector4(-1, -1, -1, -1) } };
  const liquid = new THREE.Mesh(new THREE.IcosahedronGeometry(1, mobile ? 24 : 40),
    new THREE.ShaderMaterial({ uniforms: lu, vertexShader: LIQ_VS, fragmentShader: LIQ_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  scene.add(liquid);

  // screen px -> world units on the focus plane
  let upp = 1;
  const toWorld = (r, out) => out.set((r.left + r.width / 2 - innerWidth / 2) * upp, -(r.top + r.height / 2 - innerHeight / 2) * upp, 0);
  function resize() {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    upp = (2 * Math.tan((FOV * Math.PI / 180) / 2) * CAM_Z) / innerHeight;
  }
  resize();
  addEventListener("resize", resize, { passive: true });

  // pointer: camera parallax (real depth: near dust slides, the face barely moves) + a little cloud yaw
  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  if (matchMedia("(pointer: fine)").matches) addEventListener("pointermove", (e) => { ptr.tx = e.clientX / innerWidth - .5; ptr.ty = e.clientY / innerHeight - .5; }, { passive: true });

  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();
  const ease = (t) => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  let glitch = 0, nextGlitch = 1.2, last = 0, raf = 0;
  const t0 = performance.now();

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!state.active || document.hidden) return;
    const moving = state.dirty || Math.abs(ptr.tx - ptr.x) + Math.abs(ptr.ty - ptr.y) > .002;
    if (!moving && now - last < 33) return;      // idle: 30 fps
    state.dirty = false;
    const dt = Math.min((now - last) / 1000, .1);
    last = now;
    const t = (now - t0) / 1000;

    ptr.x += (ptr.tx - ptr.x) * .06; ptr.y += (ptr.ty - ptr.y) * .06;
    camera.position.set(ptr.x * .5, -ptr.y * .3, CAM_Z);
    camera.lookAt(camera.position.x * .15, camera.position.y * .15, 0);

    if (t > nextGlitch) { glitch = .6 + Math.random() * .4; nextGlitch = t + 1.8 + Math.random() * 3.2; }
    glitch = Math.max(0, glitch - dt * 2.6);

    const hr = anchors.head.getBoundingClientRect();
    const sr = anchors.sphere.getBoundingClientRect();
    const cr = anchors.core.getBoundingClientRect();
    const stepsTop = anchors.steps.getBoundingClientRect().top;
    const pr2 = anchors.problem.getBoundingClientRect();
    // cream band in framebuffer pixels (y up): from the top of page 1 down to where page 2 covers it
    hu.uCream.value.set((innerHeight - Math.min(pr2.bottom, stepsTop)) * pr, (innerHeight - pr2.top) * pr);
    const tr = anchors.title.getBoundingClientRect();
    lu.uMask.value.set(tr.left * pr, (innerHeight - tr.bottom) * pr, tr.right * pr, (innerHeight - tr.top) * pr);

    toWorld(hr, hu.uHeadPos.value);
    hu.uHeadH.value = hr.height * upp;
    hu.uCell.value = (hr.height / s.rows) * 1.45;
    toWorld(sr, hu.uSpherePos.value);
    hu.uSphereR.value = sr.width * .36 * upp;
    hu.uMorph.value = state.morph;
    hu.uTime.value = t; hu.uGlitch.value = glitch;
    hu.uYaw.value = ptr.x * .22 + Math.sin(t * .3) * .05; hu.uPitch.value = ptr.y * .12 + Math.sin(t * .23) * .02;
    headPts.visible = state.morph < .999;

    du.uTime.value = t;
    du.uFade.value = 1 - smooth(0, .35, state.morph);
    dust.visible = du.uFade.value > .01;

    // liquid sphere: from the sphere slot (page 1) into the core slot (page 2)
    const p = ease(state.travel);
    toWorld(sr, tmpA); toWorld(cr, tmpB);
    // curved path: drop down the left side first, then sweep into the centre (keeps clear of the title)
    const ctrlX = Math.min(tmpA.x, tmpB.x) - (innerWidth * .08) * upp, ctrlY = tmpB.y + (tmpA.y - tmpB.y) * .15;
    const q = 1 - p;
    liquid.position.set(q * q * tmpA.x + 2 * q * p * ctrlX + p * p * tmpB.x, q * q * tmpA.y + 2 * q * p * ctrlY + p * p * tmpB.y, 0);
    const r0 = sr.width * .36 * upp, r1 = cr.width * .46 * upp;
    liquid.scale.setScalar((r0 + (r1 - r0) * p) * (1 - .38 * Math.sin(Math.PI * p)));
    liquid.rotation.y = t * (.12 + p * .25) + ptr.x * .6;
    liquid.rotation.x = Math.sin(t * .2) * .15 + ptr.y * .4;
    lu.uTime.value = t;
    lu.uLiquid.value = .03 + p * .3;
    lu.uAlpha.value = smooth(0, .1, state.travel) * (1 - state.leave) * (state.morph >= .98 ? 1 : 0);
    liquid.visible = lu.uAlpha.value > .005;
    anchors.video.style.opacity = String(smooth(.85, 1, state.morph) * (1 - smooth(0, .1, state.travel)));

    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);
  document.documentElement.classList.add("gl-on");
  return { destroy: () => { cancelAnimationFrame(raf); renderer.dispose(); } };
}
