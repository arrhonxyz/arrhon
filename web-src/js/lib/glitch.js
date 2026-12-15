// Hero head: WebGL glitch (slice shifts, RGB split, scanlines, bursts) with a depth of field
// (face sharp, shoulder and edges defocused, bokeh motes in front and behind that parallax with the pointer).
// Raw WebGL1, 30 fps cap, paused when hidden or scrolled away. The <img> stays as the fallback.

const VERT = `attribute vec2 p; varying vec2 v; void main(){ v = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;

const FRAG = `precision mediump float;
varying vec2 v;
uniform sampler2D uTex;
uniform vec2 uRes;
uniform vec4 uRect;
uniform float uTime, uBurst;
uniform vec2 uMouse;
float h1(float n){ return fract(sin(n * 91.345) * 47453.5453); }
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

vec3 tap(vec2 px){
  vec2 uv = (px - uRect.xy) / uRect.zw;
  if (uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1.) return vec3(0.);
  return texture2D(uTex, uv).rgb;
}
// 8-tap disc blur around px
vec3 soft(vec2 px, float r){
  if (r < .6) return tap(px);
  vec3 c = tap(px) * 2.;
  c += tap(px + vec2( r, 0.)) + tap(px + vec2(-r, 0.));
  c += tap(px + vec2(0.,  r)) + tap(px + vec2(0., -r));
  float d = r * .7071;
  c += tap(px + vec2( d,  d)) + tap(px + vec2(-d,  d));
  c += tap(px + vec2( d, -d)) + tap(px + vec2(-d, -d));
  return c / 10.;
}

void main(){
  vec2 px = vec2(v.x, 1. - v.y) * uRes;
  vec2 par = uMouse * vec2(10., 6.);                 // head parallax (mid depth)
  vec2 hp = px - par;
  vec2 uv = (hp - uRect.xy) / uRect.zw;

  // depth of field: focus plane on the face, shoulder (bottom left) is the nearest and the softest
  float dFace = distance(uv, vec2(.6, .42));
  float near = smoothstep(.55, 1.05, uv.y) * smoothstep(.75, .1, uv.x);
  float blur = (smoothstep(.2, .7, dFace) * 5. + near * 9.) * (uRes.x / 1440.);

  // glitch: 64 horizontal bands, a few shift every tick, many during a burst
  float band = floor(px.y / (uRes.y / 64.));
  float tick = floor(uTime * 12.);
  float on = step(.93 - uBurst * .45, h2(vec2(band, tick)));
  float shift = (h2(vec2(band * 1.7, tick + 3.)) - .5) * (40. + uBurst * 220.) * on * (uRes.x / 1440.);
  float block = step(.985 - uBurst * .2, h2(vec2(floor(px.x / 48.), floor(px.y / 22.) + tick)));
  shift += block * (h1(tick + band) - .5) * 60.;
  float split = (1.5 + uBurst * 9. + on * 4.) * (uRes.x / 1440.);

  vec2 q = hp + vec2(shift, 0.);
  vec3 col;
  col.r = soft(q + vec2(split, 0.), blur).r;
  col.g = soft(q, blur).g;
  col.b = soft(q - vec2(split, 0.), blur).b;
  col *= .9 + .1 * sin(px.y * 1.7 + uTime * 30.);    // scanlines
  col += on * .04 * vec3(.4, .9, 1.);

  // bokeh: 18 motes, back ones small and drifting slowly, front ones large and soft
  for (int i = 0; i < 18; i++){
    float fi = float(i);
    float depth = h1(fi + 4.);                          // 0 = far, 1 = near
    vec2 base = vec2(h1(fi + 1.), h1(fi + 2.));
    base.x = .35 + base.x * .7;
    vec2 drift = vec2(sin(uTime * .05 * (1. + fi * .13) + fi), cos(uTime * .04 * (1. + fi * .09) + fi * 2.)) * .03;
    vec2 c = (base + drift) * uRes + uMouse * mix(-4., 34., depth) * (uRes.x / 1440.);
    float r = mix(3., 46., depth * depth) * (uRes.x / 1440.);
    float d = length(px - c);
    float disc = smoothstep(r, r * .82, d);
    float rim = smoothstep(r * .7, r, d) * disc;
    vec3 tint = mix(vec3(.35, .75, 1.), vec3(1., .45, .8), h1(fi + 9.));
    tint = mix(tint, vec3(1.), .35);
    col += tint * (disc * .05 + rim * .08) * mix(1., .55, depth);
  }

  // vignette into the page black
  float vig = smoothstep(1.25, .35, length((v - vec2(.62, .5)) * vec2(1.25, 1.)));
  gl_FragColor = vec4(col * vig, 1.);
}`;

function shader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
  return s;
}

export function mountGlitch(canvas, img, hero) {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" });
  if (!gl) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl, gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, shader(gl, gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);

  const u = (n) => gl.getUniformLocation(prog, n);
  const U = { res: u("uRes"), rect: u("uRect"), time: u("uTime"), burst: u("uBurst"), mouse: u("uMouse") };

  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  let rect = [0, 0, 1, 1];
  function resize() {
    const r = hero.getBoundingClientRect();
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    const ir = img.getBoundingClientRect();
    rect = [(ir.left - r.left) * dpr, (ir.top - r.top) * dpr, ir.width * dpr, ir.height * dpr];
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  hero.addEventListener("pointermove", (e) => {
    const r = hero.getBoundingClientRect();
    mouse.tx = ((e.clientX - r.left) / r.width - .5) * 2;
    mouse.ty = ((e.clientY - r.top) / r.height - .5) * 2;
  }, { passive: true });

  let burst = 0, nextBurst = 1.5;
  img.closest("figure")?.addEventListener("pointerenter", () => { burst = 1; });

  let visible = true, raf = 0, last = 0;
  const t0 = performance.now();
  function frame(now) {
    raf = 0;
    if (!visible || document.hidden) return;
    raf = requestAnimationFrame(frame);
    if (now - last < 33) return;                      // 30 fps cap
    const dt = Math.min((now - last) / 1000, .1);
    last = now;
    const t = (now - t0) / 1000;
    if (t > nextBurst) { burst = .55 + Math.random() * .45; nextBurst = t + 2 + Math.random() * 3.5; }
    burst = Math.max(0, burst - dt * 3.2);
    mouse.x += (mouse.tx - mouse.x) * .06;
    mouse.y += (mouse.ty - mouse.y) * .06;
    gl.uniform2f(U.res, canvas.width, canvas.height);
    gl.uniform4f(U.rect, rect[0], rect[1], rect[2], rect[3]);
    gl.uniform1f(U.time, t);
    gl.uniform1f(U.burst, burst);
    gl.uniform2f(U.mouse, mouse.x, mouse.y);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  const start = () => { if (!raf) raf = requestAnimationFrame(frame); };

  new IntersectionObserver(([e]) => { visible = e.isIntersecting; start(); }).observe(hero);
  document.addEventListener("visibilitychange", start);
  addEventListener("resize", () => { resize(); start(); }, { passive: true });
  resize();
  start();
  hero.classList.add("gl-on");
  return { resize };
}
