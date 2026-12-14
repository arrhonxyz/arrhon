// The hero subject: a forged shackle (white marble bow, black iron pin + chain) with a seam of ember light on the bow.
// Lazy-loaded after first paint on desktop only. 30 fps cap, paused off-screen and in hidden tabs.
// Idle: slow sway + breathing seam. On "arrhon:slash" (the demo's slash, or the board's) the pin slides out, the bow
// swings open and ember sparks fall. ?still=1 keeps the drawing buffer so scripts/stills.mjs can save a still.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const EMBER = 0xff5a1f;
const FRAME_MS = 1000 / 30;

function marbleTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const g = c.getContext("2d");
  g.fillStyle = "#dcd8d1";
  g.fillRect(0, 0, 512, 512);
  let s = 11;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 90; i++) {
    g.strokeStyle = `rgba(${40 + r() * 40},${40 + r() * 40},${44 + r() * 40},${0.08 + r() * 0.3})`;
    g.lineWidth = 0.4 + r() * (i < 12 ? 3.2 : 1.2);
    g.beginPath();
    let x = r() * 512, y = r() * 512;
    g.moveTo(x, y);
    for (let k = 0; k < 6; k++) { const nx = x + (r() - 0.3) * 160, ny = y + (r() - 0.5) * 120; g.quadraticCurveTo((x + nx) / 2 + (r() - 0.5) * 60, (y + ny) / 2 + (r() - 0.5) * 60, nx, ny); x = nx; y = ny; }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 1);
  return t;
}

function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,170,120,1)");
  grad.addColorStop(0.35, "rgba(255,90,31,.55)");
  grad.addColorStop(1, "rgba(255,90,31,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function bowCurve(halfW = 0.62, legBottom = -0.86, legTop = 0.18) {
  const path = new THREE.CurvePath();
  path.add(new THREE.LineCurve3(new THREE.Vector3(-halfW, legBottom, 0), new THREE.Vector3(-halfW, legTop, 0)));
  const arc = new THREE.EllipseCurve(0, legTop, halfW, halfW * 1.05, Math.PI, 0, true);
  const pts = arc.getPoints(48).map((p) => new THREE.Vector3(p.x, p.y, 0));
  path.add(new THREE.CatmullRomCurve3(pts));
  path.add(new THREE.LineCurve3(new THREE.Vector3(halfW, legTop, 0), new THREE.Vector3(halfW, legBottom, 0)));
  return path;
}

export function mountHero(host) {
  const still = new URLSearchParams(location.search).has("still");
  const canvas = document.createElement("canvas");
  host.append(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance", preserveDrawingBuffer: still });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.78;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  camera.position.set(0, 0.05, 6.2);

  const marble = new THREE.MeshPhysicalMaterial({ map: marbleTexture(), color: 0xd6d2cb, roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.25, sheen: 0.2 });
  const iron = new THREE.MeshPhysicalMaterial({ color: 0x1a1a1c, metalness: 1, roughness: 0.38, clearcoat: 0.4 });
  const seamMat = new THREE.MeshBasicMaterial({ color: EMBER, toneMapped: false });

  const rig = new THREE.Group();
  const bow = new THREE.Group(); // pivots around the left eye when it swings open
  const curve = bowCurve();
  bow.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 220, 0.17, 40, false), marble));
  // ember seam: a thin glowing line on the front face of the bow + soft additive glow sprites along it
  const seamCurve = bowCurve(0.62, -0.62, 0.18);
  const seam = new THREE.Mesh(new THREE.TubeGeometry(seamCurve, 220, 0.018, 8, false), seamMat);
  seam.position.z = 0.158;
  bow.add(seam);
  const glowTex = glowTexture();
  const glows = [];
  for (let i = 0; i <= 16; i++) {
    const p = seamCurve.getPointAt(i / 16);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: EMBER, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.45 }));
    sp.position.set(p.x, p.y, 0.2);
    sp.scale.setScalar(0.34);
    bow.add(sp);
    glows.push(sp);
  }
  // eyes at the leg ends, the pin goes through them along x
  for (const x of [-0.62, 0.62]) {
    const eye = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.085, 24, 48), marble);
    eye.position.set(x, -0.95, 0);
    eye.rotation.y = Math.PI / 2;
    bow.add(eye);
  }
  const pivot = new THREE.Group();
  pivot.position.set(-0.62, -0.95, 0);
  bow.position.set(0.62, 0.95, 0);
  pivot.add(bow);
  rig.add(pivot);

  const pin = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 1.86, 32), iron);
  shaft.rotation.z = Math.PI / 2;
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.1, 40), iron);
  head.rotation.z = Math.PI / 2;
  head.position.x = -0.92;
  const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.14, 6), iron);
  nut.rotation.z = Math.PI / 2;
  nut.position.x = 0.88;
  pin.add(shaft, head, nut);
  pin.position.y = -0.95;
  rig.add(pin);

  const chain = new THREE.Group();
  const linkGeo = new THREE.TorusGeometry(0.15, 0.045, 16, 40);
  for (let i = 0; i < 3; i++) {
    const link = new THREE.Mesh(linkGeo, iron);
    link.scale.set(1, 1.55, 1);
    link.position.y = -1.18 - i * 0.36;
    link.rotation.y = i % 2 ? Math.PI / 2 : 0;
    chain.add(link);
  }
  rig.add(chain);
  rig.position.y = 0.52;
  rig.scale.setScalar(0.92);
  rig.rotation.set(0.12, -0.42, 0.05);
  scene.add(rig);

  const key = new THREE.DirectionalLight(0xfff4e8, 1.7);
  key.position.set(-3, 4, 5);
  const rim = new THREE.PointLight(EMBER, 14, 8, 1.6);
  rim.position.set(1.8, 0.2, -1.6);
  const fill = new THREE.DirectionalLight(0xdfe6ff, 0.5);
  fill.position.set(3, -2, 3);
  scene.add(key, rim, fill);

  // sparks for the slash
  const N = 260;
  const sparkGeo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * 3), vel = new Float32Array(N * 3);
  sparkGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ color: EMBER, size: 0.045, map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  sparks.visible = false;
  rig.add(sparks);

  function resize() {
    const r = host.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width)), hgt = Math.max(1, Math.round(r.height));
    renderer.setSize(w, hgt, false);
    camera.aspect = w / hgt;
    camera.updateProjectionMatrix();
  }
  resize();
  new ResizeObserver(resize).observe(host);

  let px = 0, py = 0;
  if (matchMedia("(pointer: fine)").matches) {
    addEventListener("pointermove", (e) => { px = e.clientX / innerWidth - 0.5; py = e.clientY / innerHeight - 0.5; }, { passive: true });
  }

  let slashAt = -1;
  document.addEventListener("arrhon:slash", () => {
    slashAt = performance.now();
    sparks.visible = true;
    for (let i = 0; i < N; i++) {
      const p = seamCurve.getPointAt(Math.random());
      pos.set([p.x, p.y + 0.95 - 0.95, 0.2], i * 3);
      vel.set([(Math.random() - 0.5) * 2.2, Math.random() * 1.6, (Math.random() - 0.2) * 1.4], i * 3);
    }
    sparkGeo.attributes.position.needsUpdate = true;
    host.closest("section")?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  });

  const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
  let visible = true, last = 0, raf = 0, first = true;
  const t0 = performance.now();
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!visible || now - last < FRAME_MS) return;
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    const t = (now - t0) / 1000;
    rig.rotation.y += ((-0.42 + Math.sin(t * 0.35) * 0.3 + px * 0.5) - rig.rotation.y) * 0.06;
    rig.rotation.x += ((0.12 + py * 0.25) - rig.rotation.x) * 0.06;
    const breath = 0.5 + 0.5 * Math.sin(t * 1.6);
    glows.forEach((g, i) => (g.material.opacity = 0.28 + 0.32 * breath * (0.7 + 0.3 * Math.sin(t * 3 + i))));
    rim.intensity = 10 + 8 * breath;

    if (slashAt > 0) {
      const s = (now - slashAt) / 1000;
      pin.position.x = 1.6 * ease(s / 0.5);
      pivot.rotation.z = 0.9 * ease((s - 0.3) / 0.7) * (s < 4 ? 1 : 1 - ease((s - 4) / 1));
      pin.position.x *= s < 4 ? 1 : 1 - ease((s - 4) / 1);
      const p = sparkGeo.attributes.position.array;
      for (let i = 0; i < N; i++) {
        vel[i * 3 + 1] -= 3.2 * dt;
        p[i * 3] += vel[i * 3] * dt; p[i * 3 + 1] += vel[i * 3 + 1] * dt; p[i * 3 + 2] += vel[i * 3 + 2] * dt;
      }
      sparkGeo.attributes.position.needsUpdate = true;
      sparks.material.opacity = Math.max(0, 1 - s / 2.2);
      seamMat.color.setHex(s < 3.5 ? 0xffd2b8 : EMBER);
      if (s > 5.2) { slashAt = -1; sparks.visible = false; pin.position.x = 0; pivot.rotation.z = 0; }
    }
    renderer.render(scene, camera);
    if (first) { first = false; document.documentElement.classList.add("gl-on"); }
  }
  new IntersectionObserver(([e]) => (visible = e.isIntersecting && !document.hidden)).observe(host);
  document.addEventListener("visibilitychange", () => (visible = !document.hidden));
  raf = requestAnimationFrame(frame);
  window.__arrhonStill = () => canvas.toDataURL("image/webp", 0.92);
  return () => cancelAnimationFrame(raf);
}
