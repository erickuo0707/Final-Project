/* 霧港館的第六個人｜3D 版（v3）的 3D 世界
 * 只負責「看得見、走得到、點得到」：六個房間的建模、燈光、第一人稱移動與點選。
 * 每個可互動物件對應 v2 的一個熱區 id；點到物件就呼叫 game.js 傳進來的動作，案件判定完全沿用 v2。
 */
import * as THREE from "../v2/fx3d/vendor/three.module.min.js";

const $ = (id) => document.getElementById(id);
const A = (p) => "../" + p;
const TAU = Math.PI * 2;
const coarse = matchMedia("(pointer: coarse)").matches;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------------------------------------------------------- 渲染器
const stage = $("stage");
const renderer = new THREE.WebGLRenderer({ antialias: !coarse, powerPreference: "high-performance" });
const maxPR = Math.min(devicePixelRatio || 1, 2), minPR = Math.min(maxPR, coarse ? .75 : 1);
let curPR = maxPR; renderer.setPixelRatio(curPR);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.5;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.domElement.className = "world-canvas";
stage.prepend(renderer.domElement);

const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 80);
const scene = new THREE.Scene();
const raycaster = new THREE.Raycaster();
const pmrem = new THREE.PMREMGenerator(renderer);

// ---------------------------------------------------------------- 後製：泛光、色差、暗角、底片顆粒、色調映射
// 場景先畫到浮點緩衝，再經過亮部擷取＋兩層模糊做泛光，最後合成時做 ACES 色調映射與鏡頭效果
const PP_ON = !new URLSearchParams(location.search).has("nopp");
const fx = { bloom: .45, ca: 0, vignette: .35, grain: .004, exposure: 2.7, red: 0, shake: 0, flash: 0 }; // 演出時會動態調整
const rtScene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: coarse ? 0 : 4 });
const rtHalf = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
const rtQuarter = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
const ppCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), ppScene = new THREE.Scene();
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false; ppScene.add(quad);
const VS = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }";
const brightMat = new THREE.ShaderMaterial({ vertexShader: VS, uniforms: { t: { value: null } },
  fragmentShader: "uniform sampler2D t; varying vec2 vUv; void main(){ vec3 c = texture2D(t, vUv).rgb; float l = dot(c, vec3(.2126,.7152,.0722)); gl_FragColor = vec4(c * smoothstep(.55, 1.6, l), 1.); }" });
const blurMat = new THREE.ShaderMaterial({ vertexShader: VS, uniforms: { t: { value: null }, dir: { value: new THREE.Vector2() } },
  fragmentShader: `uniform sampler2D t; uniform vec2 dir; varying vec2 vUv;
  void main(){ vec3 c = texture2D(t, vUv).rgb * .227;
    c += (texture2D(t, vUv + dir * 1.38).rgb + texture2D(t, vUv - dir * 1.38).rgb) * .316;
    c += (texture2D(t, vUv + dir * 3.23).rgb + texture2D(t, vUv - dir * 3.23).rgb) * .07;
    gl_FragColor = vec4(c, 1.); }` });
const compMat = new THREE.ShaderMaterial({ vertexShader: VS,
  uniforms: { tScene: { value: null }, tB1: { value: null }, tB2: { value: null }, res: { value: new THREE.Vector2() }, time: { value: 0 },
    bloom: { value: 0 }, ca: { value: 0 }, vignette: { value: 0 }, grain: { value: 0 }, exposure: { value: 1 }, red: { value: 0 }, flash: { value: 0 } },
  fragmentShader: `uniform sampler2D tScene, tB1, tB2; uniform vec2 res; uniform float time, bloom, ca, vignette, grain, exposure, red, flash; varying vec2 vUv;
  vec3 RRT(vec3 v){ vec3 a = v*(v+.0245786)-.000090537; vec3 b = v*(.983729*v+.4329510)+.238081; return a/b; }
  vec3 aces(vec3 c){ const mat3 I = mat3(vec3(.59719,.07600,.02840),vec3(.35458,.90834,.13383),vec3(.04823,.01566,.83777));
    const mat3 O = mat3(vec3(1.60475,-.10208,-.00327),vec3(-.53108,1.10813,-.07276),vec3(-.07367,-.00605,1.07602));
    c *= 1. / .6; c = O * RRT(I * c); return clamp(c, 0., 1.); }
  vec3 srgb(vec3 c){ return mix(c * 12.92, pow(c, vec3(1. / 2.4)) * 1.055 - .055, step(vec3(.0031308), c)); }
  float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main(){
    vec2 d = vUv - .5; float r = length(d);
    vec2 off = d * r * ca * 6.;
    vec3 c = vec3(texture2D(tScene, vUv + off).r, texture2D(tScene, vUv).g, texture2D(tScene, vUv - off).b);
    c += (texture2D(tB1, vUv).rgb * .7 + texture2D(tB2, vUv).rgb * .9) * bloom;
    c = aces(c * exposure);
    c = mix(c, c * vec3(1.25, .55, .5), red);
    c += flash;
    c *= mix(1., smoothstep(.85, .2, r), vignette);
    c += (hash(vUv * res + fract(floor(time * 24.) * .137)) - .5) * grain;
    gl_FragColor = vec4(srgb(clamp(c, 0., 1.)), 1.); }` });
function pass(mat, target) { quad.material = mat; renderer.setRenderTarget(target); renderer.render(ppScene, ppCam); }
function renderFrame(time) {
  if (!PP_ON) { renderer.setRenderTarget(null); renderer.render(scene, camera); return; }
  renderer.setRenderTarget(rtScene); renderer.render(scene, camera);
  brightMat.uniforms.t.value = rtScene.texture; pass(brightMat, rtHalf[0]);
  const hw = rtHalf[0].width, hh = rtHalf[0].height, qw = rtQuarter[0].width, qh = rtQuarter[0].height;
  blurMat.uniforms.t.value = rtHalf[0].texture; blurMat.uniforms.dir.value.set(1 / hw, 0); pass(blurMat, rtHalf[1]);
  blurMat.uniforms.t.value = rtHalf[1].texture; blurMat.uniforms.dir.value.set(0, 1 / hh); pass(blurMat, rtHalf[0]);
  blurMat.uniforms.t.value = rtHalf[0].texture; blurMat.uniforms.dir.value.set(1 / qw, 0); pass(blurMat, rtQuarter[1]);
  blurMat.uniforms.t.value = rtQuarter[1].texture; blurMat.uniforms.dir.value.set(0, 1 / qh); pass(blurMat, rtQuarter[0]);
  const u = compMat.uniforms;
  u.tScene.value = rtScene.texture; u.tB1.value = rtHalf[0].texture; u.tB2.value = rtQuarter[0].texture;
  u.time.value = time; u.bloom.value = fx.bloom; u.ca.value = fx.ca; u.vignette.value = fx.vignette; u.grain.value = fx.grain;
  u.exposure.value = fx.exposure; u.red.value = fx.red; u.flash.value = fx.flash;
  pass(compMat, null);
}
if (PP_ON) renderer.toneMapping = THREE.NoToneMapping; // 色調映射改在合成時做

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h, false);
  const pr = renderer.getPixelRatio(), W = Math.max(1, Math.floor(w * pr)), H = Math.max(1, Math.floor(h * pr));
  rtScene.setSize(W, H); rtHalf.forEach((t) => t.setSize(W >> 1, H >> 1)); rtQuarter.forEach((t) => t.setSize(W >> 2, H >> 2));
  compMat.uniforms.res.value.set(W, H);
  camera.aspect = w / h;
  camera.fov = w / h < 1 ? 82 : 68; // 直立手機視野放寬
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);

// ---------------------------------------------------------------- 材質（程式即時繪製）
const texCache = new Map();
function canvasTex(key, w, h, draw, repeat = [1, 1]) {
  const k = key + repeat.join("x");
  if (texCache.has(k)) return texCache.get(k);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texCache.set(k, t);
  return t;
}
const loader = new THREE.TextureLoader();
function imgTex(path) {
  if (texCache.has(path)) return texCache.get(path);
  const t = loader.load(A(path));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texCache.set(path, t);
  return t;
}
const rnd = (a, b) => a + Math.random() * (b - a);
function speckle(g, w, h, n, alpha, light = false) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = light ? `rgba(255,255,255,${rnd(0, alpha)})` : `rgba(0,0,0,${rnd(0, alpha)})`;
    g.fillRect(rnd(0, w), rnd(0, h), rnd(1, 3), rnd(1, 3));
  }
}
const T = {
  marble: (base = "#1b1d22", vein = "rgba(190,190,200,.10)") => canvasTex("marble" + base, 512, 512, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { g.fillStyle = `rgba(255,255,255,${rnd(0, .035)})`; g.fillRect(i * 128, j * 128, 128, 128); }
    g.strokeStyle = vein;
    for (let i = 0; i < 22; i++) { g.lineWidth = rnd(.5, 2.2); g.beginPath(); let x = rnd(0, w), y = rnd(0, h); g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += rnd(-90, 90); y += rnd(-90, 90); g.quadraticCurveTo(x + rnd(-40, 40), y + rnd(-40, 40), x, y); } g.stroke(); }
    g.strokeStyle = "rgba(0,0,0,.55)"; g.lineWidth = 2;
    for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, h); g.moveTo(0, i * 128); g.lineTo(w, i * 128); g.stroke(); }
  }, [3, 3]),
  planks: (base = "#3a2618") => canvasTex("planks" + base, 512, 512, (g, w, h) => {
    for (let r = 0; r < 8; r++) {
      const c = new THREE.Color(base).offsetHSL(0, rnd(-.03, .03), rnd(-.05, .05));
      g.fillStyle = "#" + c.getHexString(); g.fillRect(0, r * 64, w, 64);
      g.strokeStyle = "rgba(0,0,0,.22)";
      for (let k = 0; k < 14; k++) { g.lineWidth = rnd(.5, 1.5); g.beginPath(); const y = r * 64 + rnd(4, 60); g.moveTo(0, y); g.bezierCurveTo(w * .3, y + rnd(-6, 6), w * .6, y + rnd(-6, 6), w, y); g.stroke(); }
      g.fillStyle = "rgba(0,0,0,.6)"; g.fillRect(0, r * 64, w, 2);
      const cut = rnd(80, 440); g.fillRect(cut, r * 64, 2, 64);
    }
  }, [4, 4]),
  plaster: (base = "#2a3038", stripe = true) => canvasTex("plaster" + base + stripe, 512, 512, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    if (stripe) for (let x = 0; x < w; x += 32) { g.fillStyle = "rgba(255,255,255,.025)"; g.fillRect(x, 0, 14, h); }
    speckle(g, w, h, 5000, .08); speckle(g, w, h, 1500, .04, true);
  }, [3, 1]),
  concrete: (base = "#3a3d40") => canvasTex("concrete" + base, 512, 512, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) { const r = rnd(20, 90); const gr = g.createRadialGradient(rnd(0, w), rnd(0, h), 0, rnd(0, w), rnd(0, h), r); gr.addColorStop(0, `rgba(0,0,0,${rnd(0, .12)})`); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, w, h); }
    speckle(g, w, h, 6000, .12);
    g.strokeStyle = "rgba(0,0,0,.4)"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, 256); g.lineTo(w, 256); g.moveTo(256, 0); g.lineTo(256, h); g.stroke();
  }, [3, 3]),
  metal: (base = "#5d6266") => canvasTex("metal" + base, 256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y++) { g.fillStyle = `rgba(255,255,255,${rnd(0, .05)})`; g.fillRect(0, y, w, 1); }
  }),
  corrugated: () => canvasTex("corrugated", 256, 256, (g, w, h) => {
    for (let y = 0; y < h; y += 16) { const gr = g.createLinearGradient(0, y, 0, y + 16); gr.addColorStop(0, "#4b5054"); gr.addColorStop(.5, "#777d82"); gr.addColorStop(1, "#33373a"); g.fillStyle = gr; g.fillRect(0, y, w, 16); }
    speckle(g, w, h, 1200, .15);
  }, [1, 3]),
  wood: (base = "#4a2c1a") => canvasTex("wood" + base, 256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(0,0,0,.25)";
    for (let k = 0; k < 30; k++) { g.lineWidth = rnd(.5, 1.6); g.beginPath(); const y = rnd(0, h); g.moveTo(0, y); g.bezierCurveTo(w * .3, y + rnd(-8, 8), w * .7, y + rnd(-8, 8), w, y); g.stroke(); }
  }),
  glint: () => canvasTex("glint", 128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, "rgba(255,240,200,1)"); gr.addColorStop(.25, "rgba(255,210,140,.55)"); gr.addColorStop(1, "rgba(255,200,120,0)");
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(255,245,220,.9)"; g.lineWidth = 2; g.beginPath(); g.moveTo(64, 8); g.lineTo(64, 120); g.moveTo(8, 64); g.lineTo(120, 64); g.stroke();
  }),
  mote: () => canvasTex("mote", 32, 32, (g) => {
    const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, "rgba(255,235,200,.9)"); gr.addColorStop(1, "rgba(255,235,200,0)"); g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
  }),
  // 門洞：沒有真的開洞，用往內延伸的暗色漸層＋階梯線條，看起來像通往別處
  doorway: (kind) => canvasTex("doorway" + kind, 256, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, "#07080a"); gr.addColorStop(1, "#15171b"); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    const vg = g.createRadialGradient(w / 2, h * .55, 10, w / 2, h * .55, w * .7); vg.addColorStop(0, "rgba(40,48,58,.6)"); vg.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = vg; g.fillRect(0, 0, w, h);
    if (kind === "up" || kind === "down") {
      for (let i = 0; i < 9; i++) {
        const t = i / 9, y = kind === "up" ? h - t * h * .55 : h * .45 + t * h * .55, inset = (kind === "up" ? t : 1 - t) * w * .28;
        g.fillStyle = `rgba(120,130,140,${.22 - t * .15})`; g.fillRect(inset, y - 4, w - inset * 2, 4);
      }
    } else {
      g.strokeStyle = "rgba(90,100,110,.25)"; g.lineWidth = 2;
      g.beginPath(); g.moveTo(0, h); g.lineTo(w * .32, h * .62); g.moveTo(w, h); g.lineTo(w * .68, h * .62); g.moveTo(w * .32, h * .62); g.lineTo(w * .68, h * .62); g.stroke();
    }
  }),
  sign: (text, bg = "#0c0f0c", fg = "#e9dcc6", w = 512, h = 128) => canvasTex("sign" + text + bg + fg, w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(255,255,255,.18)"; g.lineWidth = 4; g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = fg; g.font = `600 ${Math.round(h * .42)}px "Noto Serif TC", "Songti TC", serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, w / 2, h / 2 + 2);
  }),
  paper: (seed, lines = 14, title = "") => canvasTex("paper" + seed, 256, 340, (g, w, h) => {
    g.fillStyle = "#ddd3bd"; g.fillRect(0, 0, w, h); speckle(g, w, h, 900, .06);
    g.fillStyle = "#3a2e24"; g.font = "bold 20px serif"; if (title) g.fillText(title, 18, 34);
    for (let i = 0; i < lines; i++) { g.fillStyle = `rgba(40,30,25,${rnd(.35, .6)})`; g.fillRect(18, 52 + i * 19, rnd(120, 215), 3); }
    g.strokeStyle = "rgba(150,30,30,.6)"; g.lineWidth = 2; g.strokeRect(150, 280, 80, 40);
  }),
  brass: () => canvasTex("brass", 256, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, "#8a6a2a"); gr.addColorStop(.5, "#d3ad5c"); gr.addColorStop(1, "#6e5220"); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(60,40,10,.6)"; g.lineWidth = 3;
    for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(rnd(30, 226), rnd(30, 226), rnd(14, 40), 0, TAU); g.stroke(); }
  }),
  panel: () => canvasTex("alarmpanel", 256, 384, (g, w, h) => {
    g.fillStyle = "#2b2f33"; g.fillRect(0, 0, w, h); speckle(g, w, h, 500, .2);
    const cols = ["#d23b2f", "#e2b33a", "#3fbf5a"];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 6; c++) { g.fillStyle = cols[(r * 7 + c * 3) % 3]; g.beginPath(); g.arc(40 + c * 36, 50 + r * 30, 7, 0, TAU); g.fill(); }
    g.fillStyle = "#94c6a4"; g.fillRect(48, 310, 160, 40); g.fillStyle = "#162018"; g.font = "bold 22px monospace"; g.fillText("ZONE A B C", 56, 338);
  }),
};
const M = (opts) => new THREE.MeshStandardMaterial({ roughness: .8, metalness: 0, ...opts });

// ---------------------------------------------------------------- 建模小工具
function box(w, h, d, mat, x = 0, y = 0, z = 0, parent) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.castShadow = m.receiveShadow = true;
  parent && parent.add(m);
  return m;
}
function plane(w, h, mat, parent) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); m.receiveShadow = true; parent && parent.add(m); return m; }
function cyl(rt, rb, h, mat, seg = 16, parent) { const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat); m.castShadow = m.receiveShadow = true; parent && parent.add(m); return m; }
// 掛在牆上的東西：wall = "n" | "s" | "e" | "w"，along = 沿牆位置，y = 高度
function onWall(obj, room, wall, along, y, gap = 0.02) {
  const { W, D } = room;
  if (wall === "n") { obj.position.set(along, y, -D / 2 + gap); obj.rotation.y = 0; }
  if (wall === "s") { obj.position.set(along, y, D / 2 - gap); obj.rotation.y = Math.PI; }
  if (wall === "e") { obj.position.set(W / 2 - gap, y, along); obj.rotation.y = -Math.PI / 2; }
  if (wall === "w") { obj.position.set(-W / 2 + gap, y, along); obj.rotation.y = Math.PI / 2; }
  return obj;
}
function frame(w, h, tex, frameMat, depth = .08, border = .12) {
  const g = new THREE.Group();
  const canvasMat = M({ map: tex, roughness: .55 });
  const art = plane(w, h, canvasMat, g); art.position.z = depth / 2 + .002;
  const fm = frameMat || M({ map: T.brass(), metalness: .7, roughness: .35 });
  box(w + border * 2, border, depth, fm, 0, h / 2 + border / 2, 0, g);
  box(w + border * 2, border, depth, fm, 0, -h / 2 - border / 2, 0, g);
  box(border, h, depth, fm, -w / 2 - border / 2, 0, 0, g);
  box(border, h, depth, fm, w / 2 + border / 2, 0, 0, g);
  return g;
}
// 會轉開的門片：樞軸在門框左側，轉場時往內打開
function doorLeaf(w, h, mat) {
  const pivot = new THREE.Group(); pivot.name = "leaf"; pivot.position.set(-w / 2, 0, .03);
  box(w, h, .05, mat, w / 2, h / 2, 0, pivot);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(.035, 10, 8), M({ color: 0xc9a560, metalness: .9, roughness: .25 })); knob.position.set(w - .12, h * .48, .05); pivot.add(knob);
  return pivot;
}
// 門洞／拱門／樓梯口：門框＋暗色門洞＋上方標示
function doorway(kind, w, h, label, { arch = false, frameMat, signBg, signFg } = {}) {
  const g = new THREE.Group();
  const hole = plane(w, h, M({ map: T.doorway(kind), roughness: 1 }), g); hole.position.y = h / 2;
  const fm = frameMat || M({ map: T.wood("#2a1a12"), roughness: .6 });
  box(.16, h + .08, .14, fm, -w / 2 - .08, h / 2, .02, g);
  box(.16, h + .08, .14, fm, w / 2 + .08, h / 2, .02, g);
  if (arch) {
    const a = new THREE.Mesh(new THREE.TorusGeometry(w / 2 + .08, .08, 8, 24, Math.PI), fm); a.position.set(0, h, .02); a.castShadow = true; g.add(a);
    const fill = new THREE.Mesh(new THREE.CircleGeometry(w / 2, 24, 0, Math.PI), M({ map: T.doorway(kind), roughness: 1 })); fill.position.set(0, h, .001); g.add(fill);
  } else box(w + .32, .16, .14, fm, 0, h + .08, .02, g);
  if (label) {
    const s = plane(1.3, .32, M({ map: T.sign(label, signBg, signFg), emissive: 0xffffff, emissiveIntensity: .25, emissiveMap: T.sign(label, signBg, signFg) }), g);
    s.position.set(0, h + (arch ? w / 2 + .35 : .42), .03);
  }
  return g;
}

// ---------------------------------------------------------------- 房間共通：地板、天花、四面牆、踢腳板
function shell(room, { floor, wall, ceil, wainscot, H }) {
  const g = new THREE.Group();
  const { W, D } = room;
  // 貼圖底色偏暗，材質顏色放大讓牆地在燈光下有層次
  floor.color.multiplyScalar(2.4); wall.color.multiplyScalar(2.6); ceil.color.multiplyScalar(2); if (wainscot) wainscot.color.multiplyScalar(2.2);
  const f = plane(W, D, floor, g); f.rotation.x = -Math.PI / 2; f.name = "floor";
  const c = plane(W, D, ceil, g); c.rotation.x = Math.PI / 2; c.position.y = H;
  const walls = [["n", W], ["s", W], ["e", D], ["w", D]];
  for (const [side, len] of walls) {
    const m = plane(len, H, wall.clone(), g);
    m.material.map = wall.map?.clone(); if (m.material.map) { m.material.map.repeat.set(len / 3, H / 3); m.material.map.needsUpdate = true; }
    onWall(m, room, side, 0, H / 2, 0);
    if (wainscot) { const ws = box(len, 1.0, .04, wainscot, 0, 0, 0, g); onWall(ws, room, side, 0, .5, .02); }
    const base = box(len, .12, .05, M({ color: 0x0d0c0b }), 0, 0, 0, g); onWall(base, room, side, 0, .06, .025);
  }
  return g;
}
// 漂浮灰塵（加色小點，在光線附近緩慢飄動）
function dust(n, cx, cz, rx, rz, y0, y1) {
  const geo = new THREE.BufferGeometry(), p = new Float32Array(n * 3), seed = new Float32Array(n);
  for (let i = 0; i < n; i++) { p[i * 3] = cx + rnd(-rx, rx); p[i * 3 + 1] = rnd(y0, y1); p[i * 3 + 2] = cz + rnd(-rz, rz); seed[i] = Math.random() * 100; }
  geo.setAttribute("position", new THREE.BufferAttribute(p, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: .02, map: T.mote(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: .55 }));
  pts.userData.tick = (t) => {
    const a = geo.attributes.position.array;
    for (let i = 0; i < n; i++) { a[i * 3 + 1] += Math.sin(t * .3 + seed[i]) * .0006 - .0002; a[i * 3] += Math.cos(t * .2 + seed[i]) * .0005; if (a[i * 3 + 1] < y0) a[i * 3 + 1] = y1; }
    geo.attributes.position.needsUpdate = true;
  };
  return pts;
}
function spot(color, intensity, pos, target, angle = .5, penumbra = .6, shadow = false) {
  const s = new THREE.SpotLight(color, intensity, 0, angle, penumbra, 2);
  s.position.set(...pos); s.target.position.set(...target);
  if (shadow) { s.castShadow = true; s.shadow.mapSize.set(1024, 1024); s.shadow.bias = -.0004; }
  return s;
}
function point(color, intensity, pos, dist = 0) { const p = new THREE.PointLight(color, intensity, dist, 2); p.position.set(...pos); return p; }
// 可撿的道具：小模型＋上方閃光
function glinting(obj) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: T.glint(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffd9a0 }));
  s.scale.set(.32, .32, 1); s.position.y = .16; s.raycast = () => {};
  obj.add(s); obj.userData.glint = s;
  // 小道具加一個看不見、比較大的點擊範圍
  const hit = new THREE.Mesh(new THREE.SphereGeometry(.2, 8, 6), new THREE.MeshBasicMaterial({ visible: false })); obj.add(hit);
  return obj;
}

// ---------------------------------------------------------------- 路人角色（程式建模的人物）
// look：外觀設定；回傳的 group 帶 tick(t)：呼吸、玩家靠近時轉頭看玩家
function person(look) {
  const g = new THREE.Group(), skin = M({ color: 0xc89a7a, roughness: .7 });
  const coat = M({ color: look.coat, roughness: .85 }), pants = M({ color: look.pants, roughness: .9 }), shoe = M({ color: 0x141210, roughness: .6 });
  for (const x of [-.11, .11]) { const leg = cyl(.075, .065, .82, pants, 10, g); leg.position.set(x, .41, 0); const sh = box(.13, .08, .26, shoe, x, .04, .04, g); }
  const torso = new THREE.Group(); torso.position.y = .82; g.add(torso);
  const body = cyl(.2, .25, .72 * look.h, coat, 14, torso); body.position.y = .36 * look.h;
  if (look.vest) { const v = cyl(.215, .255, .5, M({ color: look.vest, roughness: .6, emissive: look.vest, emissiveIntensity: .15 }), 14, torso); v.position.y = .42; }
  for (const x of [-.27, .27]) { const arm = cyl(.06, .055, .62, coat, 8, torso); arm.position.set(x, .38, 0); arm.rotation.z = x > 0 ? -.08 : .08; const hand = new THREE.Mesh(new THREE.SphereGeometry(.055, 8, 6), skin); hand.position.set(x * 1.05, .05, 0); torso.add(hand); }
  const neck = cyl(.06, .07, .1, skin, 8, torso); neck.position.y = .76 * look.h;
  const head = new THREE.Group(); head.position.y = .76 * look.h + .17; torso.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(.13, 18, 14), skin); skull.scale.set(1, 1.12, 1.02); skull.castShadow = true; head.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(.137, 18, 12, 0, TAU, 0, Math.PI * .55), M({ color: look.hair, roughness: .95 })); hair.position.y = .02; hair.rotation.x = -.25; head.add(hair);
  for (const x of [-.045, .045]) { const eye = new THREE.Mesh(new THREE.SphereGeometry(.014, 6, 4), M({ color: 0x1a1210 })); eye.position.set(x, .01, .118); head.add(eye); }
  if (look.glasses) { const gl = new THREE.Mesh(new THREE.TorusGeometry(.03, .005, 6, 14), M({ color: 0x8a7a5a, metalness: .8 })); for (const x of [-.045, .045]) { const c = gl.clone(); c.position.set(x, .012, .125); head.add(c); } }
  if (look.cap) { const cap = cyl(.14, .14, .08, M({ color: look.cap }), 16, head); cap.position.y = .09; const brim = box(.2, .015, .12, M({ color: look.cap }), 0, .06, .13, head); }
  if (look.cane) { const c = cyl(.015, .015, .9, M({ color: 0x3a2414 }), 6, g); c.position.set(.33, .45, .12); c.rotation.z = -.08; }
  let phone = null;
  if (look.phone) { phone = new THREE.Group(); box(.07, .13, .01, M({ color: 0x111111 }), 0, 0, 0, phone); const scr = plane(.06, .11, M({ color: 0x000000, emissive: 0x9fd0ff, emissiveIntensity: 1.4 }), phone); scr.position.z = .006; phone.position.set(.12, .6, .2); phone.rotation.x = -.6; torso.add(phone); }
  // 有手繪全身立繪（assets/v2/npc_<id>_full.png）就換成會轉向玩家的紙片立牌，否則維持程式建模的人物
  let card = null;
  if (look.art) new THREE.TextureLoader().load(A(look.art), (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    const h = 1.72 * (look.h || 1), w = h * tex.image.width / tex.image.height;
    card = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, alphaTest: .45, side: THREE.DoubleSide, roughness: .9 }));
    card.position.y = h / 2; card.castShadow = true; card.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: .45 });
    g.children.forEach((c) => { if (c !== card) c.visible = false; });
    g.add(card);
    const hit = new THREE.Mesh(new THREE.CylinderGeometry(.35, .35, h, 8), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = h / 2; g.add(hit);
  }, undefined, () => {});
  g.userData.tick = (t, px, pz) => {
    if (card) { // 立牌：微微呼吸、永遠轉向玩家
      const wp = g.getWorldPosition(new THREE.Vector3());
      card.rotation.y = Math.atan2(camera.position.x - wp.x, camera.position.z - wp.z) - g.rotation.y; // 立牌永遠面向鏡頭（過場、法庭定格時也不會變成側面的薄片）
      card.scale.y = 1 + Math.sin(t * 1.6) * .006;
      return;
    }
    torso.scale.y = 1 + Math.sin(t * 1.6) * .006;
    const wp = g.getWorldPosition(new THREE.Vector3()), dx = px - wp.x, dz = pz - wp.z, near = Math.hypot(dx, dz) < 5;
    const want = near ? Math.max(-.9, Math.min(.9, Math.atan2(dx, dz) - g.rotation.y)) : Math.sin(t * .3) * .25;
    head.rotation.y += (Math.atan2(Math.sin(want), Math.cos(want)) - head.rotation.y) * .06;
    head.rotation.x = near ? 0 : (look.phone ? .35 : 0);
  };
  return g;
}

// ---------------------------------------------------------------- 場景擺設（純裝飾，不能互動；會擋路的有加碰撞）
const PM = {};
const pm = (key, opts) => PM[key] || (PM[key] = M(opts));
// 折線路線：pos(s) 回傳 [x, z, 前進方向 x, 前進方向 z]；at[i] 是第 i 個轉折點在路線上的距離
function route(pts) {
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const len = at[at.length - 1];
  return { pts, at, len, pos(s) {
    s = Math.max(0, Math.min(len, s));
    let i = 1; while (i < at.length - 1 && s > at[i]) i++;
    const a = pts[i - 1], b = pts[i], seg = at[i] - at[i - 1] || 1, k = (s - at[i - 1]) / seg;
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, (b[0] - a[0]) / seg, (b[1] - a[1]) / seg];
  } };
}
function grp(g, x, z, ry = 0, y = 0) { const o = new THREE.Group(); o.position.set(x, y, z); o.rotation.y = ry; g.add(o); return o; }
const prop = {
  plant(g, x, z, s = 1) {
    const o = grp(g, x, z); o.scale.setScalar(s);
    cyl(.22, .16, .4, pm("pot", { color: 0x5a3a2a, roughness: .8 }), 14, o).position.y = .2;
    cyl(.2, .2, .03, pm("soil", { color: 0x1a120c }), 14, o).position.y = .39;
    const leaf = pm("leaf", { color: 0x3a6a34, roughness: .6, side: THREE.DoubleSide });
    // 寬葉片：壓扁的橢球，從盆中心往外斜伸
    const leafGeo = new THREE.SphereGeometry(1, 10, 8);
    for (let i = 0; i < 14; i++) {
      const a = i * 2.39996, tilt = .35 + (i % 4) * .14, len = .3 + (i % 3) * .07;
      const l = new THREE.Mesh(leafGeo, leaf); l.scale.set(.09, len, .018);
      const pivot = new THREE.Group(); pivot.position.y = .4; pivot.rotation.y = a; o.add(pivot);
      l.position.set(0, len * .9, 0); const arm = new THREE.Group(); arm.rotation.x = tilt; arm.add(l); pivot.add(arm); l.castShadow = true;
    }
    return o;
  },
  chair(g, x, z, ry = 0, mat = pm("chairwood", { map: T.wood("#4a2c1a"), roughness: .6 })) {
    const o = grp(g, x, z, ry);
    box(.46, .05, .44, mat, 0, .46, 0, o); box(.46, .5, .05, mat, 0, .72, -.2, o);
    for (const [a, b] of [[-.2, -.18], [.2, -.18], [-.2, .18], [.2, .18]]) box(.04, .46, .04, mat, a, .23, b, o);
    return o;
  },
  officeChair(g, x, z, ry = 0) {
    const o = grp(g, x, z, ry), blk = pm("blk", { color: 0x141414, roughness: .6 }), met = pm("chrome", { color: 0x888888, metalness: .8, roughness: .3 });
    box(.5, .08, .48, blk, 0, .48, 0, o); box(.48, .55, .07, blk, 0, .8, -.22, o);
    cyl(.025, .025, .4, met, 8, o).position.y = .26;
    for (let i = 0; i < 5; i++) { const a = i * TAU / 5, leg = box(.3, .03, .04, met, Math.cos(a) * .15, .05, Math.sin(a) * .15, o); leg.rotation.y = -a; }
    return o;
  },
  cabinet(g, x, z, ry = 0, w = .5, h = 1.3, d = .6, color = 0x4a4f55) {
    const o = grp(g, x, z, ry), m = pm("cab" + color, { color, metalness: .5, roughness: .45 }), dark = pm("cabline", { color: 0x15171a });
    box(w, h, d, m, 0, h / 2, 0, o);
    const n = Math.max(2, Math.round(h / .33));
    for (let i = 0; i < n; i++) { const y = (i + .5) * h / n; box(w * .92, .012, .01, dark, 0, y + h / n / 2 - .01, d / 2 + .005, o); box(.14, .025, .03, pm("chrome", { color: 0x888888, metalness: .8, roughness: .3 }), 0, y + .05, d / 2 + .015, o); }
    return o;
  },
  crate(g, x, z, s = .6, ry = 0, y = 0) { const o = grp(g, x, z, ry, y); box(s, s, s, pm("crate", { map: T.wood("#7a5a34"), roughness: .85 }), 0, s / 2, 0, o); box(s * 1.02, .05, s * 1.02, pm("crateband", { color: 0x4a3420 }), 0, s * .8, 0, o); return o; },
  carton(g, x, z, w = .5, h = .4, d = .4, ry = 0, y = 0) { const o = grp(g, x, z, ry, y); box(w, h, d, pm("carton", { color: 0x9a7a52, roughness: .95 }), 0, h / 2, 0, o); box(w * 1.01, .02, .08, pm("tape", { color: 0xb8a070, roughness: .6 }), 0, h + .005, 0, o); return o; },
  barrel(g, x, z, color = 0x2a4a6a) { const o = grp(g, x, z); const m = pm("barrel" + color, { color, metalness: .4, roughness: .5 }); cyl(.3, .3, .9, m, 18, o).position.y = .45; for (const y of [.2, .7]) cyl(.31, .31, .04, pm("ring", { color: 0x222222, metalness: .6 }), 18, o).position.y = y; return o; },
  stanchion(g, x, z) { const o = grp(g, x, z), b = pm("brass2", { map: T.brass(), metalness: .85, roughness: .3 }); cyl(.15, .17, .04, b, 16, o).position.y = .02; cyl(.025, .025, .95, b, 10, o).position.y = .5; const k = new THREE.Mesh(new THREE.SphereGeometry(.045, 10, 8), b); k.position.y = .99; o.add(k); return o; },
  rope(g, a, b, y = .9) { const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); const r = cyl(.02, .02, L, pm("rope", { color: 0x7a1414, roughness: .8 }), 8, g); r.position.set((a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2); r.rotation.order = "YXZ"; r.rotation.y = Math.atan2(dx, dz); r.rotation.x = Math.PI / 2; return r; },
  extinguisher(g, x, y, z, ry = 0) { const o = grp(g, x, z, ry, y); cyl(.08, .08, .5, pm("red", { color: 0xb01818, roughness: .4 }), 14, o).position.y = .25; cyl(.03, .04, .08, pm("blk", { color: 0x141414 }), 8, o).position.y = .54; const h = box(.18, .03, .03, pm("blk", { color: 0x141414 }), .06, .58, 0, o); box(.2, .26, .01, pm("extsign", { map: T.sign("滅火器", "#b01818", "#ffffff", 256, 256) }), 0, .9, -.07, o); return o; },
  sign(g, text, x, y, z, ry = 0, w = .6, h = .2, bg = "#0a3a1a", fg = "#7dff9a") { const s = plane(w, h, M({ map: T.sign(text, bg, fg, 512, 160), emissive: 0xffffff, emissiveMap: T.sign(text, bg, fg, 512, 160), emissiveIntensity: .6 }), g); s.position.set(x, y, z); s.rotation.y = ry; return s; },
  clock(g, x, y, z, ry = 0) {
    const o = grp(g, x, z, ry, y), face = new THREE.Mesh(new THREE.CircleGeometry(.22, 32), pm("clockface", { color: 0xe8e0cc, roughness: .6 })); face.position.z = .02; o.add(face);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(.22, .025, 8, 32), pm("blk", { color: 0x141414 })); o.add(rim);
    const hand = (len, a, w) => { const m = box(w, len, .005, pm("blk", { color: 0x141414 }), Math.sin(a) * len / 2, Math.cos(a) * len / 2, .03, o); m.rotation.z = -a; };
    hand(.13, -1.2, .015); hand(.18, 2.4, .01); // 指著 18:4x
    return o;
  },
  cone(g, x, z) { const o = grp(g, x, z); box(.36, .03, .36, pm("coneb", { color: 0x111111 }), 0, .015, 0, o); const c = new THREE.Mesh(new THREE.ConeGeometry(.15, .55, 14), pm("cone", { color: 0xe86a14, roughness: .5 })); c.position.y = .3; c.castShadow = true; o.add(c); cyl(.1, .115, .07, pm("conew", { color: 0xeeeeee }), 14, o).position.y = .33; return o; },
  pallet(g, x, z, ry = 0) { const o = grp(g, x, z, ry), m = pm("pallet", { map: T.wood("#8a6a40"), roughness: .9 }); for (let i = 0; i < 5; i++) box(1.2, .03, .14, m, 0, .13, -.4 + i * .2, o); for (const zz of [-.45, 0, .45]) box(1.2, .1, .1, m, 0, .05, zz, o); return o; },
  shelf(g, x, z, ry = 0, w = 1.8, h = 2, d = .45, seed = 1) {
    const o = grp(g, x, z, ry), met = pm("shelfmet", { color: 0x5a5f64, metalness: .6, roughness: .5 });
    for (const sx of [-w / 2, w / 2]) for (const sz of [-d / 2, d / 2]) box(.04, h, .04, met, sx, h / 2, sz, o);
    for (let i = 0; i < 4; i++) {
      const y = .1 + i * (h - .2) / 3; box(w, .03, d, met, 0, y, 0, o);
      let cx = -w / 2 + .1;
      while (cx < w / 2 - .3) { const bw = .25 + ((seed * 7 + i * 3 + cx * 10) % 3) * .08, bh = .18 + ((seed + i + cx * 5) % 2) * .08; if ((seed + i * 2 + Math.round(cx * 10)) % 4 !== 0) box(bw, bh, d * .8, pm("carton", { color: 0x9a7a52, roughness: .95 }), cx + bw / 2, y + .015 + bh / 2, 0, o); cx += bw + .05; }
    }
    return o;
  },
  bin(g, x, z) { const o = grp(g, x, z); cyl(.17, .14, .42, pm("bin", { color: 0x3a3e42, metalness: .5, roughness: .5 }), 14, o).position.y = .21; return o; },
  bucket(g, x, z) { const o = grp(g, x, z); cyl(.16, .13, .3, pm("yellow", { color: 0xd8a818, roughness: .5 }), 14, o).position.y = .15; const mop = cyl(.015, .015, 1.3, pm("mop", { color: 0x8a6a40 }), 6, o); mop.position.set(.05, .7, 0); mop.rotation.z = .2; return o; },
  rug(g, x, z, w, d, color = 0x5a1a14, ry = 0) { const r = plane(w, d, M({ color, roughness: 1 }), g); r.rotation.set(-Math.PI / 2, 0, ry); r.position.set(x, .006, z); const b = plane(w - .2, d - .2, M({ color: 0x8a6a2a, roughness: 1, transparent: true, opacity: .25 }), g); b.rotation.copy(r.rotation); b.position.set(x, .008, z); return r; },
  pipe(g, x0, z0, x1, z1, y, r = .06, color = 0x4a4e52) { const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz); const p = cyl(r, r, L, pm("pipe" + color, { color, metalness: .6, roughness: .45 }), 10, g); p.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); p.rotation.order = "YXZ"; p.rotation.y = Math.atan2(dx, dz); p.rotation.x = Math.PI / 2; return p; },
  bust(g, x, z) {
    const o = grp(g, x, z), st = pm("plinth", { color: 0x5a5650, roughness: .6 }), marble = pm("bustmarble", { map: T.marble("#d8d2c6", "rgba(120,110,100,.18)"), roughness: .35 });
    box(.5, 1.1, .5, st, 0, .55, 0, o); box(.56, .05, .56, st, 0, 1.12, 0, o);
    // 半身像：用旋轉曲線做出底座、胸肩、脖子與頭
    const prof = [[0, 0], [.13, 0], [.14, .03], [.1, .06], [.09, .1], [.2, .16], [.24, .26], [.22, .34], [.12, .4], [.06, .43], [.055, .5], [.09, .54], [.105, .62], [.1, .7], [.07, .76], [0, .78]].map(([a, b]) => new THREE.Vector2(a, b));
    const bust = new THREE.Mesh(new THREE.LatheGeometry(prof, 28), marble); bust.position.y = 1.145; bust.scale.set(1, 1, .75); bust.castShadow = true; o.add(bust);
    return o;
  },
  flag(g, x, z, color) { const o = grp(g, x, z), b = pm("brass2", { map: T.brass(), metalness: .85, roughness: .3 }); cyl(.2, .22, .06, b, 14, o).position.y = .03; cyl(.025, .025, 2.6, b, 8, o).position.y = 1.3; const f = box(.04, 1.1, .7, M({ color, roughness: .9 }), 0, 2.0, .36, o); return o; },
  armchair(g, x, z, ry = 0) { const o = grp(g, x, z, ry), m = pm("leather", { color: 0x4a1a12, roughness: .55 }); box(.8, .4, .75, m, 0, .3, 0, o); box(.8, .6, .15, m, 0, .75, -.3, o); for (const sx of [-.36, .36]) box(.12, .3, .7, m, sx, .6, .02, o); return o; },
  globe(g, x, z) { const o = grp(g, x, z), w = pm("chairwood", { map: T.wood("#4a2c1a") }); cyl(.04, .04, .7, w, 8, o).position.y = .35; cyl(.2, .22, .04, w, 14, o).position.y = .02; const s = new THREE.Mesh(new THREE.SphereGeometry(.22, 20, 14), M({ color: 0x8a7a4a, roughness: .6 })); s.position.y = .95; s.castShadow = true; o.add(s); const ring = new THREE.Mesh(new THREE.TorusGeometry(.25, .012, 6, 32), pm("brass2", { map: T.brass(), metalness: .85 })); ring.position.y = .95; ring.rotation.y = Math.PI / 2; o.add(ring); return o; },
  wallFrame(g, room, wall, along, y, w, h, art = "v3/tex/deco1.jpg") { const f = frame(w, h, imgTex(art), M({ map: T.wood("#3a2414") }), .04, .05); onWall(f, room, wall, along, y, .04); g.add(f); return f; },
  cooler(g, x, z, ry = 0) { const o = grp(g, x, z, ry); box(.32, 1, .32, pm("white", { color: 0xd8d8d4, roughness: .5 }), 0, .5, 0, o); cyl(.14, .14, .4, M({ color: 0x6aa0d0, transparent: true, opacity: .55, roughness: .1 }), 14, o).position.y = 1.2; return o; },
};
const ob = (r, x0, z0, x1, z1) => r.obs.push([x0, z0, x1, z1]);
const PROPS = {
  gallery(r) {
    const g = r.group;
    // 畫作前的紅絨繩欄杆
    const posts = [[-2.2, -3.3], [-.75, -3.3], [.75, -3.3], [2.2, -3.3]];
    posts.forEach(([x, z]) => prop.stanchion(g, x, z));
    for (let i = 0; i < 3; i++) prop.rope(g, posts[i], posts[i + 1], .88);
    prop.plant(g, 5.3, 4.3); prop.plant(g, -5.3, -4.3); prop.plant(g, 5.3, -4.3, .9);
    ob(r, 4.9, 3.9, 5.7, 4.7); ob(r, -5.7, -4.7, -4.9, -3.9); ob(r, 4.9, -4.7, 5.7, -3.9);
    prop.bust(g, -2.6, 1.6); ob(r, -2.9, 1.3, -2.3, 1.9);
    prop.extinguisher(g, 5.93, .35, 3.9, -Math.PI / 2);
    prop.sign(g, "EXIT  →", 5.95, 3.4, 2.2, -Math.PI / 2, .7, .22);
    prop.clock(g, -5.96, 3.6, -1.4, Math.PI / 2);
    // 南牆：三幅館藏小畫＋說明牌與長椅
    [[-3.4, "v3/tex/deco2.jpg"], [0, "v3/tex/deco3.jpg"], [3.4, "v3/tex/deco1.jpg"]].forEach(([at, art]) => {
      const f = frame(1.1, .8, imgTex(art), null, .05, .08); onWall(f, r.room, "s", at, 2.2, .04); g.add(f);
      const plq = plane(.32, .14, M({ map: T.sign("館藏", "#e8e0cc", "#3a2a1a", 256, 112) }), g); plq.position.set(at + .78, 1.5, r.room.D / 2 - .03); plq.rotation.y = Math.PI;
      const sl = spot(0xffe2b8, 14, [at, 4.6, r.room.D / 2 - 1.4], [at, 2.2, r.room.D / 2], .35, .6); g.add(sl, sl.target);
    });
  },
  security(r) {
    const g = r.group;
    prop.officeChair(g, -2.6, -2.5, Math.PI + .3);
    prop.cabinet(g, 4.15, -2.6, -Math.PI / 2, .5, 1.3, .6); prop.cabinet(g, 4.15, -1.9, -Math.PI / 2, .5, 1.3, .6, 0x3a4048); ob(r, 3.8, -2.95, 4.5, -1.55);
    prop.cooler(g, 4.2, 3.4, -Math.PI / 2); ob(r, 3.95, 3.15, 4.45, 3.65);
    prop.bin(g, -.9, -3.5);
    prop.plant(g, -4.1, 3.4, .8); ob(r, -4.45, 3.05, -3.75, 3.75);
    prop.clock(g, 1.6, 2.5, 3.97, Math.PI);
    prop.extinguisher(g, -4.43, .35, -2.0, Math.PI / 2);
    prop.wallFrame(g, r.room, "s", 3.2, 1.8, .9, .6, "v3/tex/deco3.jpg");
  },
  basement(r) {
    const g = r.group;
    prop.shelf(g, 2.4, 3.65, Math.PI, 2.2, 2.2, .5, 3); ob(r, 1.2, 3.35, 3.6, 4);
    prop.crate(g, -4.3, -3.3, .7); prop.crate(g, -3.55, -3.4, .55, .3); prop.crate(g, -4.25, -3.3, .5, .4, .7); ob(r, -4.75, -3.85, -3.2, -2.85);
    prop.bucket(g, .4, -3.5);
    prop.barrel(g, 4.35, -3.3, 0x3a5a3a); prop.barrel(g, 4.4, -2.6, 0x5a3a2a); ob(r, 4, -3.7, 4.8, -2.2);
    prop.pipe(g, -5, -3.7, 5, -3.7, 2.75, .07); prop.pipe(g, -5, -3.5, 5, -3.5, 2.6, .045, 0x7a5a3a); prop.pipe(g, 4.7, -3.8, 4.7, 3.8, 2.7, .06);
    prop.sign(g, "B1  器材室", -3.6, 2.2, -3.97, 0, .9, .26, "#1a1a1a", "#d8d2c4");
  },
  loading_dock(r) {
    const g = r.group;
    prop.pallet(g, 3.9, 3.9); prop.carton(g, 3.6, 3.7, .6, .45, .5, 0, .15); prop.carton(g, 4.2, 4.05, .5, .4, .45, .2, .15); prop.carton(g, 3.85, 3.85, .45, .35, .4, -.2, .6); ob(r, 3.2, 3.2, 4.6, 4.6);
    prop.pallet(g, -1.4, 4.1, .1); prop.crate(g, -1.6, 4.1, .55, 0, .15); prop.crate(g, -1.0, 4.05, .5, .3, .15); ob(r, -2.1, 3.5, -.7, 4.7);
    prop.cone(g, -.5, -3.9); prop.cone(g, 3.7, -3.9); prop.cone(g, 3.3, -4.3);
    prop.barrel(g, 5.35, 4.3); prop.barrel(g, 5.35, 3.6, 0x8a2a1a); ob(r, 5, 3.25, 5.7, 4.65);
    for (const x of [-.2, 3.4]) { const s = box(.12, .01, 2.8, pm("stripe", { color: 0xd8b018, roughness: .7 }), x, .006, -3.4, g); s.receiveShadow = true; }
    prop.extinguisher(g, -5.93, .35, -1.2, Math.PI / 2);
    prop.sign(g, "裝卸區  LOADING DOCK", -2.2, 3.6, -4.97, 0, 1.8, .32, "#1a1a1a", "#e8c030");
    // 東牆貨架、西側補光，讓空曠的倉庫有層次
    prop.shelf(g, 5.65, -.2, -Math.PI / 2, 2.4, 2.4, .6, 5); ob(r, 5.3, -1.45, 6, 1.05);
    g.add(point(0xffe0b0, 10, [-4, 3.6, 0], 9), point(0xcfe0ff, 8, [3, 3.8, 3], 9));
    prop.cooler(g, -5.6, 3.9, Math.PI / 2); ob(r, -5.85, 3.65, -5.35, 4.15);
    prop.clock(g, -5.95, 3.2, -2.2, Math.PI / 2);
  },
  restoration(r) {
    const g = r.group;
    prop.chair(g, 1.5, -1.6, -.6, pm("stool", { map: T.wood("#5a3a22") }));
    prop.cabinet(g, 3.7, -2.9, -Math.PI / 2, .5, 1.1, .55, 0x6a6a62); ob(r, 3.4, -3.3, 4, -2.5);
    for (let i = 0; i < 5; i++) { const c = cyl(.08, .08, .14, pm("can" + i, { color: [0x8a2a1a, 0x2a4a7a, 0xd8b25a, 0x2a5a3a, 0xe8e0d0][i], metalness: .4, roughness: .4 }), 12, g); c.position.set(3.55 + (i % 2) * .2, 1.18, -3.05 + Math.floor(i / 2) * .2); }
    prop.carton(g, 3.0, 2.8, .6, .3, .5); ob(r, 2.65, 2.5, 3.35, 3.1);
    prop.plant(g, -3.6, 3.1, .8);
    prop.clock(g, 0, 2.5, 3.47, Math.PI);
    prop.sign(g, "修復中  請勿觸碰", 1.6, 2.3, -3.47, 0, 1.2, .26, "#3a1010", "#f0d0c0");
    prop.wallFrame(g, r.room, "s", -1.6, 1.7, .9, .65, "v3/tex/deco3.jpg");
    prop.shelf(g, 1.4, 3.2, Math.PI, 1.6, 1.8, .4, 9); ob(r, .55, 2.95, 2.25, 3.5);
  },
  curator_office(r) {
    const g = r.group;
    prop.rug(g, 0, -.6, 3.2, 2.2);
    prop.chair(g, 0, -.05, Math.PI, pm("leatherchair", { color: 0x3a1410, roughness: .5 }));
    prop.armchair(g, 2.5, 1.9, Math.PI + .6); ob(r, 2.05, 1.45, 2.95, 2.35);
    prop.globe(g, 2.7, -2.3); ob(r, 2.45, -2.55, 2.95, -2.05);
    prop.plant(g, 1.95, -2.35, .8);
    prop.clock(g, -1.2, 2.5, 2.97, Math.PI);
    prop.wallFrame(g, r.room, "s", 1.0, 1.7, .8, 1.0, "v3/tex/deco2.jpg");
    prop.bin(g, -1.4, -.4);
  },
  courtroom(r) {
    const g = r.group;
    prop.flag(g, -4.6, -6.3, 0x1a2a6a); prop.flag(g, 4.6, -6.3, 0x6a1a1a);
    prop.clock(g, 3.2, 4.4, 6.97, Math.PI);
    // 書記官席
    const clerk = grp(g, 2.6, -3.2, -.3), wood = pm("clerk", { map: T.wood("#4a2814"), roughness: .5 });
    box(1.4, .78, .6, wood, 0, .39, 0, clerk); box(.4, .25, .3, pm("blk", { color: 0x141414 }), -.3, .9, 0, clerk); prop.chair(g, 2.75, -2.6, Math.PI - .3);
    ob(r, 1.8, -3.6, 3.4, -2.8);
    // 桌上的水壺、檯燈
    for (const x of [-2.6, 2.6]) { const jug = cyl(.06, .07, .22, M({ color: 0xbfd8e8, transparent: true, opacity: .55, roughness: .1 }), 12, g); jug.position.set(x + .7, .95, 1.1); if (x < 0) { prop.chair(g, x - .4, 1.8, Math.PI); prop.chair(g, x + .4, 1.8, Math.PI); } } // 檢方席後面站著檢察官，不放椅子
    prop.plant(g, -5.5, 6.4); prop.plant(g, 5.5, 6.4); ob(r, -5.9, 6, -5.1, 6.8); ob(r, 5.1, 6, 5.9, 6.8);
  },
};
PROPS.courtroom_dawn = (r) => PROPS.courtroom(r);

// ---------------------------------------------------------------- 六個房間
// 每個房間回傳：group、可互動物件 hs（id → Object3D）、障礙物 obs（[x0,z0,x1,z1]）、spawn（從哪個房間來 → 站位）
const ROOMS = {
  gallery() {
    const room = { W: 12, D: 10, H: 5 };
    const g = shell(room, { H: room.H, floor: M({ map: T.marble("#17191d"), roughness: .28, metalness: .1 }), wall: M({ map: T.plaster("#222a33"), roughness: .9 }), ceil: M({ color: 0x0c0e12 }), wainscot: M({ map: T.wood("#1d150f"), roughness: .7 }) });
    const hs = {}, obs = [], ticks = [];
    // 主畫作《海霧港灣》＋玻璃
    const painting = frame(3.4, 2.3, imgTex("v3/tex/painting.jpg"), null, .12, .2);
    onWall(painting, room, "n", 0, 2.35, .06); g.add(painting); hs.painting = painting;
    const glass = plane(3.4, 2.3, new THREE.MeshPhysicalMaterial({ color: 0x8899aa, transparent: true, opacity: .08, roughness: .05, metalness: .2 }), painting); glass.position.z = .09; glass.raycast = () => {};
    // 玻璃裡的第六個人（每 18 秒浮現一次）
    const ghost = plane(.75, 1.3, new THREE.MeshBasicMaterial({ map: imgTex("assets/v2/fx/ghost_silhouette.png"), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }), painting);
    ghost.position.set(.55, -.1, .1); ghost.raycast = () => {};
    // 紅龍柱
    const brass = M({ map: T.brass(), metalness: .8, roughness: .3 }), velvet = M({ color: 0x6b0f16, roughness: .9 });
    for (const x of [-1.9, 1.9]) { const p = cyl(.05, .07, 1, brass, 12, g); p.position.set(x, .5, -3.7); const b = cyl(.17, .2, .05, brass, 16, g); b.position.set(x, .025, -3.7); }
    const rope = new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(-1.9, .95, -3.7), new THREE.Vector3(0, .55, -3.7), new THREE.Vector3(1.9, .95, -3.7)), 20, .035, 8), velvet);
    rope.castShadow = true; g.add(rope);
    obs.push([-2.1, -5, 2.1, -3.5]);
    // 軌道燈與感應器
    const track = box(6, .06, .08, M({ color: 0x111111, metalness: .6, roughness: .4 }), 0, 4.75, -3.2, g);
    const sensor = new THREE.Group();
    box(.28, .16, .16, M({ color: 0x2a2a2a, metalness: .5 }), 0, 0, 0, sensor);
    const led = box(.04, .04, .02, M({ color: 0xff2020, emissive: 0xff2020, emissiveIntensity: 2 }), .08, -.02, .09, sensor);
    for (const x of [-.6, .6]) { const lamp = cyl(.07, .1, .28, M({ color: 0x1a1a1a, metalness: .6 }), 12, sensor); lamp.position.set(x, -.05, 0); lamp.rotation.x = .6; }
    sensor.position.set(0, 4.55, -3.2); g.add(sensor); hs.sensor = sensor;
    // 長椅＋底下的鑰匙串
    const bench = new THREE.Group();
    const bw = M({ map: T.wood("#2d1b10"), roughness: .6 });
    box(2.2, .08, .5, bw, 0, .45, 0, bench); for (const x of [-.95, .95]) box(.08, .45, .45, M({ color: 0x111111, metalness: .5 }), x, .22, 0, bench);
    bench.position.set(2.2, 0, -.6); g.add(bench); obs.push([1.05, -.9, 3.35, -.3]);
    const keys = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(.06, .012, 8, 24), M({ color: 0xd8b25a, metalness: .9, roughness: .25 })); ring.rotation.x = Math.PI / 2; keys.add(ring);
    for (let i = 0; i < 3; i++) { const k = box(.025, .006, .1, M({ color: 0xc9c9c9, metalness: .9, roughness: .3 }), Math.cos(i * 1.4) * .07, 0, Math.sin(i * 1.4) * .07 + .05, keys); k.rotation.y = i * .7; }
    keys.position.set(2.7, .02, -.22); g.add(glinting(keys)); hs.keyring = keys; // 長椅前緣，露出一點反光
    // 東牆：讀卡機＋往樓下的拱門；西牆：通往辦公室的迴廊
    const reader = new THREE.Group();
    box(.16, .24, .05, M({ color: 0x222222, metalness: .4 }), 0, 0, 0, reader);
    box(.1, .05, .01, M({ color: 0x103018, emissive: 0x22ff66, emissiveIntensity: 1.2 }), 0, .06, .03, reader);
    onWall(reader, room, "e", .6, 1.35, .03); g.add(reader); hs.reader = reader;
    const toSec = doorway("down", 1.8, 2.9, "樓梯 ↓ 1F 中控區", { arch: true });
    onWall(toSec, room, "e", 2.2, 0, .01); g.add(toSec); hs.toSecurity = toSec;
    const toOff = doorway("corridor", 2, 3, "← 策展人辦公室", { arch: true });
    onWall(toOff, room, "w", .5, 0, .01); g.add(toOff); hs.toOffice = toOff;
    // 兩側的小幅畫作與展示櫃（裝飾）
    [["w", -3, "deco1"], ["w", 3, "deco2"], ["e", -2.6, "deco3"]].forEach(([wall, at, t]) => { const f = frame(1.1, 1.3, imgTex(`v3/tex/${t}.jpg`), null, .06, .09); onWall(f, room, wall, at, 2.1, .04); g.add(f); });
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xaabbcc, transparent: true, opacity: .15, roughness: .05 });
    for (const [x, z] of [[-4.6, -1.5], [4.4, -3.4]]) {
      box(.9, .9, .9, M({ color: 0x15171a }), x, .45, z, g); box(.86, .7, .86, glassMat, x, 1.25, z, g);
      const rim = M({ color: 0x1c1c1e, metalness: .5, roughness: .5 });
      for (const [dx, dz] of [[-.43, -.43], [.43, -.43], [-.43, .43], [.43, .43]]) box(.025, .7, .025, rim, x + dx, 1.25, z + dz, g);
      box(.9, .03, .9, rim, x, 1.61, z, g);
      const vprof = [[0, 0], [.06, 0], [.07, .02], [.05, .06], [.09, .14], [.11, .2], [.09, .28], [.045, .33], [.04, .37], [.06, .4], [.055, .41]].map(([a, b]) => new THREE.Vector2(a, b));
      const vase = new THREE.Mesh(new THREE.LatheGeometry(vprof, 24), M({ color: 0x2a4a6a, roughness: .25, metalness: .1 })); vase.position.set(x, .9, z); vase.castShadow = true; g.add(vase);
      const vlight = point(0xfff0d8, .7, [x, 1.45, z], 1.2); g.add(vlight);
      obs.push([x - .5, z - .5, x + .5, z + .5]);
    }
    // 燈光：畫作上方暖色投射燈（帶陰影）＋冷色環境光
    const key = spot(0xffd9a6, 70, [0, 4.6, -2.2], [0, 2.3, -5], .42, .55, true); g.add(key, key.target);
    g.add(new THREE.HemisphereLight(0x4a5a78, 0x0b0908, .55));
    for (const x of [-4, 4]) { const s = spot(0xc8d4ff, 34, [x, 4.6, 0], [x * 1.2, 1.5, -5], .6, .8); g.add(s, s.target); }
    for (const [x, z, tx, tz] of [[-3.5, 1, -6, 1], [3.5, 1, 6, -1], [0, 2, 0, 5]]) { const w = spot(0xaebde0, 22, [x, 4.7, z], [tx, 1.2, tz], .8, 1); g.add(w, w.target); } // 牆面洗牆燈
    const side = spot(0x9ab4ff, 0, [5.5, 3.2, -1], [0, 2.3, -5], .35, .7); g.add(side, side.target); // 18:42 的側光
    const motes = dust(160, 0, -3.6, 1.6, 1, .5, 4.4); g.add(motes);
    // 周伯：展廳西南角
    const zhou = person({ coat: 0x5a5650, pants: 0x2a2826, hair: 0xd8d4cc, h: .95, glasses: true, cane: true, art: "assets/v2/npc_zhou_full.png" });
    zhou.position.set(-4.2, 0, 3.1); zhou.rotation.y = 2.4; g.add(zhou); hs.npcZhou = zhou; obs.push([-4.55, 2.75, -3.85, 3.45]);
    g.add(point(0xffd9a6, 7, [-3.5, 2.7, 2.5], 5));
    ticks.push((t) => zhou.userData.tick(t, player.x, player.z));
    ticks.push((t) => {
      motes.userData.tick(t);
      const c = (t - 10) % 40; let a = t < 10 || c > 8 ? 0 : c < 2.5 ? c / 2.5 : c < 5.5 ? 1 : 1 - (c - 5.5) / 2.5;
      if (cut) a = cut.ghost; // 過場動畫自己控制人影
      ghost.material.opacity = a * .55; side.intensity = a * 26; key.intensity = 70 - a * 30;
      ghostEvent(a);
      ghost.position.x = .55;
    });
    return { room, group: g, hs, obs, ticks, fog: [0x07090d, .03], exposure: 3.6, spawn: { default: [0, 3.4, 0], security: [4.6, 2.2, .6], curator_office: [-4.6, .5, -.7] } };
  },

  security() {
    const room = { W: 9, D: 8, H: 3.2 };
    const g = shell(room, { H: room.H, floor: M({ map: T.marble("#1a1c1f", "rgba(160,160,170,.06)"), roughness: .4 }), wall: M({ map: T.plaster("#27302f"), roughness: .9 }), ceil: M({ color: 0x0e1112 }), wainscot: M({ map: T.wood("#1a1310") }) });
    const hs = {}, obs = [], ticks = [];
    // 北牆：巡邏平面圖
    const map = frame(2.4, 1.5, imgTex("v3/tex/patrol_map.jpg"), M({ color: 0x2b1b14, roughness: .6 }), .05, .07);
    onWall(map, room, "n", 0, 1.75, .03); g.add(map); hs.board = map;
    map.traverse((m) => { if (m.material?.map) { m.material = m.material.clone(); m.material.color.setScalar(.62); m.material.roughness = .8; } }); // 投射燈下不要白成一片
    // 左：監控主機桌（兩台螢幕播放監視器畫面）＋抽屜
    const desk = new THREE.Group(), dm = M({ map: T.wood("#2a1c14"), roughness: .55 });
    box(2.4, .06, .9, dm, 0, .76, 0, desk); box(.9, .72, .85, dm, -.7, .38, 0, desk);
    for (const x of [.95]) box(.06, .74, .85, dm, x, .37, 0, desk);
    desk.position.set(-2.7, 0, -3.5); g.add(desk); obs.push([-3.95, -4, -1.45, -3]);
    const drawer = box(.84, .22, .04, M({ map: T.wood("#3a2619") }), 0, 0, 0); drawer.position.set(-3.4, .6, -3.06); g.add(drawer);
    box(.18, .03, .03, M({ color: 0xc9a560, metalness: .9 }), 0, 0, .03, drawer); hs.drawer = drawer;
    const cctv = imgTex("assets/v2/fx/story/cctv_frames.png"); cctv.repeat.set(.25, 1);
    const term = new THREE.Group();
    for (const [x, off] of [[-.55, 0], [.55, .5]]) {
      const tx = cctv.clone(); tx.offset.x = off * .5; tx.needsUpdate = true;
      box(.95, .6, .06, M({ color: 0x111111 }), x, 1.18, 0, term);
      const scr = plane(.87, .52, M({ map: tx, emissive: 0xffffff, emissiveMap: tx, emissiveIntensity: .9, roughness: .3 }), term); scr.position.set(x, 1.18, .032);
      box(.08, .3, .08, M({ color: 0x111111 }), x, .92, -.05, term);
    }
    box(.7, .03, .22, M({ color: 0x1a1a1a }), 0, .8, .3, term);
    term.position.set(-2.7, 0, -3.6); g.add(term); hs.terminal = term;
    const screenGlow = point(0x9fc4b0, 2.2, [-2.7, 1.3, -3], 4); g.add(screenGlow);
    // 右：牆嵌警報分區面板
    const alarm = new THREE.Group();
    box(.75, 1.1, .1, M({ color: 0x1b1d20, metalness: .5 }), 0, 0, 0, alarm);
    const face = plane(.66, 1.0, M({ map: T.panel(), emissive: 0xffffff, emissiveMap: T.panel(), emissiveIntensity: .45 }), alarm); face.position.z = .052;
    onWall(alarm, room, "n", 2.7, 1.55, .04); g.add(alarm); hs.alarm = alarm;
    // 出口：西牆鐵門、南牆樓梯往下、東牆拱門樓梯往上
    const steel = M({ map: T.metal("#4b5257"), metalness: .7, roughness: .45 });
    const toDock = doorway("door", 1.3, 2.3, "← 西側裝卸區", { frameMat: steel });
    toDock.add(doorLeaf(1.26, 2.26, steel));
    onWall(toDock, room, "w", .2, 0, .02); g.add(toDock); hs.toDock = toDock;
    const toB1 = doorway("down", 1.5, 2.4, "樓梯 ↓ B1 器材室"); onWall(toB1, room, "s", -1.6, 0, .01); g.add(toB1); hs.toB1 = toB1;
    const toGal = doorway("up", 1.6, 2.6, "樓梯 ↑ 2F 展廳", { arch: true }); onWall(toGal, room, "e", .3, 0, .01); g.add(toGal); hs.toGallery = toGal;
    // 椅子與咖啡杯（裝飾）
    const chair = new THREE.Group(); box(.5, .06, .5, M({ color: 0x1b1b1b }), 0, .48, 0, chair); box(.5, .55, .06, M({ color: 0x1b1b1b }), 0, .78, .25, chair); cyl(.03, .03, .45, M({ color: 0x333333, metalness: .7 }), 8, chair).position.y = .23;
    chair.position.set(-2.4, 0, -2.5); chair.rotation.y = .4; g.add(chair);
    // 燈光：天花板日光燈（微閃）＋警報面板旁的紅光
    const tube = box(1.6, .05, .12, M({ color: 0xffffff, emissive: 0xdfeaff, emissiveIntensity: .6 }), 0, 3.15, -1, g);
    const fl = point(0xdfe8ff, 9, [0, 2.9, -1], 9); g.add(fl);
    const key = spot(0xfff0d0, 13, [0, 3.1, -1.8], [0, 1.7, -4], .55, .6, true); g.add(key, key.target);
    g.add(new THREE.HemisphereLight(0x50605c, 0x0a0908, .5), point(0xff3a2a, 1.2, [2.7, 1.5, -3.6], 3));
    ticks.push((t) => { const f = Math.sin(t * 37) > .985 ? .8 : 1; fl.intensity = 9 * f; tube.material.emissiveIntensity = .6 * f; });
    return { room, group: g, hs, obs, ticks, fog: [0x0a0e0e, .05], spawn: { default: [0, 2.6, 0], gallery: [3.4, .3, .8], basement: [-1.6, 2.9, 0], loading_dock: [-3.4, .2, -.6] } };
  },

  basement() {
    const room = { W: 10, D: 8, H: 3 };
    const g = shell(room, { H: room.H, floor: M({ map: T.concrete("#2f3234"), roughness: .95 }), wall: M({ map: T.concrete("#3a3e3f"), roughness: .95 }), ceil: M({ color: 0x15171a }) });
    const hs = {}, obs = [], ticks = [];
    // 管線
    const pipe = M({ color: 0x3c4448, metalness: .6, roughness: .5 });
    for (const [z, r] of [[-3.6, .09], [-3.2, .06]]) { const p = cyl(r, r, 10, pipe, 12, g); p.rotation.z = Math.PI / 2; p.position.set(0, 2.75, z); }
    // 工作桌：手電筒、鉛筆、勤務簿＋桌燈
    const table = new THREE.Group(), tm = M({ map: T.wood("#4b3524"), roughness: .7 });
    box(2.4, .06, 1, tm, 0, .9, 0, table); for (const [x, z] of [[-1.1, -.42], [1.1, -.42], [-1.1, .42], [1.1, .42]]) box(.06, .9, .06, M({ color: 0x222222, metalness: .5 }), x, .45, z, table);
    table.position.set(1.8, 0, -1.6); g.add(table); obs.push([.55, -2.15, 3.05, -1.05]);
    const lb = new THREE.Group();
    box(.36, .03, .48, M({ color: 0x3b2a1c }), 0, 0, 0, lb); const pg = plane(.32, .44, M({ map: T.paper("logbook", 16, "勤務簿") }), lb); pg.rotation.x = -Math.PI / 2; pg.position.y = .017;
    lb.position.set(1.9, .95, -1.6); lb.rotation.y = -.2; g.add(lb); hs.logbook = lb;
    const fl = new THREE.Group(); const body = cyl(.035, .035, .26, M({ color: 0x1e1e1e, metalness: .6, roughness: .4 }), 12, fl); body.rotation.z = Math.PI / 2;
    const headL = cyl(.05, .036, .07, M({ color: 0xb0b0b0, metalness: .9, roughness: .2 }), 12, fl); headL.rotation.z = Math.PI / 2; headL.position.x = .16;
    fl.position.set(1.0, .97, -1.4); fl.rotation.y = .5; g.add(glinting(fl)); hs.flashlight = fl;
    const pc = new THREE.Group(); const pb = cyl(.008, .008, .18, M({ color: 0xd8a62b }), 6, pc); pb.rotation.z = Math.PI / 2; const tip = cyl(0, .008, .03, M({ color: 0xe7caa0 }), 6, pc); tip.rotation.z = -Math.PI / 2; tip.position.x = .105;
    pc.position.set(2.6, .94, -1.35); pc.rotation.y = -.3; g.add(glinting(pc)); hs.pencil = pc;
    const lamp = new THREE.Group(); cyl(.08, .1, .03, M({ color: 0x222222 }), 12, lamp).position.y = .015; const arm = cyl(.012, .012, .45, M({ color: 0x333333, metalness: .6 }), 6, lamp); arm.position.set(0, .22, 0); arm.rotation.z = .3;
    const shade = cyl(.05, .13, .12, M({ color: 0x2a3a2a, metalness: .3, side: THREE.DoubleSide }), 16, lamp); shade.position.set(-.1, .45, 0); shade.rotation.z = .5;
    lamp.position.set(2.8, .93, -1.85); g.add(lamp);
    const warm = spot(0xffc27a, 22, [2.65, 1.36, -1.85], [1.8, .9, -1.6], .7, .5, true); g.add(warm, warm.target);
    // 清潔推車
    const cart = new THREE.Group(), yel = M({ color: 0xb08a1e, roughness: .6 }), blu = M({ color: 0x1f3b58, roughness: .7 });
    box(1, .05, .55, blu, 0, .25, 0, cart); box(1, .05, .55, blu, 0, .85, 0, cart);
    for (const [x, z] of [[-.48, -.25], [.48, -.25], [-.48, .25], [.48, .25]]) box(.04, .85, .04, M({ color: 0x777777, metalness: .7 }), x, .45, z, cart);
    const bucket = cyl(.2, .17, .3, yel, 16, cart); bucket.position.set(-.2, .43, 0);
    const mop = cyl(.015, .015, 1.5, M({ color: 0x8a6a3a }), 6, cart); mop.position.set(.3, 1.05, -.1); mop.rotation.z = -.15;
    for (const [x, c] of [[.15, 0x3f7fd0], [.3, 0x52a35c]]) { const b = cyl(.04, .04, .2, M({ color: c, roughness: .4 }), 10, cart); b.position.set(x, .98, .12); }
    cart.position.set(-3, 0, -1.6); g.add(cart); hs.cart = cart; obs.push([-3.6, -2, -2.4, -1.2]);
    // 出口：北牆 EXIT 樓梯往上；東牆走廊往修復室
    const toSec = doorway("up", 1.4, 2.3, "EXIT ↑ 1F", { signBg: "#0b3a1a", signFg: "#9cffb5" }); onWall(toSec, room, "n", -1.2, 0, .01); g.add(toSec); hs.toSecurity = toSec;
    g.add(point(0x40ff80, 1.5, [-1.2, 2.6, -3.6], 3));
    const toRes = doorway("corridor", 1.5, 2.4, "走廊 → 修復室 R-07"); onWall(toRes, room, "e", .8, 0, .01); g.add(toRes); hs.toRestoration = toRes;
    // 紙箱堆
    for (const [x, z, s] of [[-4.2, 2.6, .7], [-3.6, 3.2, .55], [-4.3, 3.3, .5]]) { box(s, s * .8, s, M({ color: 0x6b5236, roughness: 1 }), x, s * .4, z, g); }
    obs.push([-4.6, 2.2, -3.2, 3.6]);
    g.add(new THREE.HemisphereLight(0x3a4440, 0x080706, .45));
    const bulb = point(0xffe0b0, 6, [-.5, 2.6, .5], 8); g.add(bulb);
    const bulbMesh = new THREE.Mesh(new THREE.SphereGeometry(.07, 12, 8), M({ color: 0xffffff, emissive: 0xffd9a0, emissiveIntensity: 2 })); bulbMesh.position.set(-.5, 2.62, .5); g.add(bulbMesh);
    cyl(.005, .005, .38, M({ color: 0x111111 }), 4, g).position.set(-.5, 2.81, .5);
    const motes = dust(120, 1.9, -1.7, 1.3, .7, .9, 2.4); g.add(motes);
    ticks.push((t) => { motes.userData.tick(t); const f = Math.sin(t * 23) > .985 || Math.sin(t * 3.1) > .995 ? .65 : 1; bulb.intensity = 6 * f; bulbMesh.material.emissiveIntensity = 2 * f; });
    return { room, group: g, hs, obs, ticks, fog: [0x0b0d0c, .05], exposure: 3.6, spawn: { default: [0, 2.6, 0], security: [-1.2, -2.6, -1.9], restoration: [3.6, .8, .64] } };
  },

  loading_dock() {
    const room = { W: 12, D: 10, H: 5 };
    const g = shell(room, { H: room.H, floor: M({ map: T.concrete("#2c2f31"), roughness: .9 }), wall: M({ map: T.concrete("#2f3538"), roughness: .95 }), ceil: M({ color: 0x101315 }) });
    const hs = {}, obs = [], ticks = [];
    // 鐵捲門
    const sh = new THREE.Group();
    const curtain = plane(5, 3.6, M({ map: T.corrugated(), metalness: .6, roughness: .5 }), sh); curtain.position.y = 1.8;
    box(5.3, .45, .45, M({ color: 0x3a3f43, metalness: .5 }), 0, 3.8, .2, sh);
    for (const x of [-2.6, 2.6]) box(.12, 3.6, .12, M({ color: 0x2a2e31, metalness: .5 }), x, 1.8, .06, sh);
    onWall(sh, room, "n", 1.6, 0, .03); g.add(sh); hs.shutter = sh;
    // 推車上的恆溫箱
    const crate = new THREE.Group(), cw = M({ map: T.wood("#6a3a22"), roughness: .7 }), steel = M({ map: T.metal("#8a9095"), metalness: .8, roughness: .35 });
    box(1.7, .08, 1.1, steel, 0, .25, 0, crate);
    for (const [x, z] of [[-.75, -.45], [.75, -.45], [-.75, .45], [.75, .45]]) { const w = cyl(.08, .08, .05, M({ color: 0x111111 }), 12, crate); w.rotation.x = Math.PI / 2; w.position.set(x, .1, z); }
    box(1.55, 1.05, .95, cw, 0, .82, 0, crate);
    for (const x of [-.78, -.26, .26, .78]) box(.05, 1.07, .97, steel, x, .82, 0, crate);
    const gauge = cyl(.07, .07, .03, M({ color: 0xdddddd, emissive: 0x333333 }), 16, crate); gauge.rotation.x = Math.PI / 2; gauge.position.set(.5, 1.12, .49);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(.35, .025, 6, 16, Math.PI), steel); handle.position.set(1.05, .65, 0); handle.rotation.set(0, Math.PI / 2, Math.PI / 2); crate.add(handle);
    crate.position.set(2.4, 0, -2.6); g.add(crate); hs.crate = crate; obs.push([1.45, -3.2, 3.45, -2]);
    // 阿德：站在恆溫箱前滑手機
    const de = person({ coat: 0x1f2c44, pants: 0x2b2b30, hair: 0x1a1410, h: 1.05, vest: 0xd46a1a, cap: 0x2a3a5a, phone: true, art: "assets/v2/npc_de_full.png" });
    de.position.set(1.3, 0, -1.55); de.rotation.y = .5; g.add(de); hs.npcDe = de;
    const deBlock = [.95, -1.9, 1.65, -1.2]; obs.push(deBlock);
    g.add(point(0xffc98a, 3, [1.6, 2.4, -.8], 4.5));
    // 被說服後（deCrate）走到旁邊，讓出恆溫箱
    ticks.push((t, dt) => {
      de.userData.tick(t, player.x, player.z);
      if (window.__v2?.state?.flags?.deCrate) {
        const tx = 4.4, tz = -1.3, dx = tx - de.position.x, dz = tz - de.position.z, d = Math.hypot(dx, dz);
        if (d > .03) { const st = Math.min(d, (dt || .016) * 1.6); de.position.x += dx / d * st; de.position.z += dz / d * st; de.rotation.y += (Math.atan2(dx, dz) - de.rotation.y) * .1; de.position.y = Math.abs(Math.sin(t * 8)) * .02; }
        else de.position.y = 0;
        deBlock.splice(0, 4, de.position.x - .35, de.position.z - .35, de.position.x + .35, de.position.z + .35);
      }
    });
    // 作業台＋出庫單
    const bench = new THREE.Group(), bm = M({ map: T.metal("#6b7175"), metalness: .6, roughness: .5 });
    box(2, .06, .9, bm, 0, .88, 0, bench); for (const [x, z] of [[-.95, -.4], [.95, -.4], [-.95, .4], [.95, .4]]) box(.05, .88, .05, bm, x, .44, z, bench);
    bench.position.set(-2.6, 0, -2.3); g.add(bench); obs.push([-3.65, -2.8, -1.55, -1.8]);
    const clip = new THREE.Group(); box(.3, .015, .42, M({ color: 0x6a4a2c }), 0, 0, 0, clip);
    const sheet = plane(.27, .37, M({ map: T.paper("manifest", 12, "出庫單") }), clip); sheet.rotation.x = -Math.PI / 2; sheet.position.y = .01;
    clip.position.set(-2.5, .92, -2.25); clip.rotation.y = .25; g.add(clip); hs.manifest = clip;
    // 鐵門 → 中控區
    const st = M({ map: T.metal("#4b5257"), metalness: .7, roughness: .45 });
    const toSec = doorway("door", 1.3, 2.3, "中控區 →", { frameMat: st }); toSec.add(doorLeaf(1.26, 2.26, st));
    onWall(toSec, room, "w", 1.5, 0, .02); g.add(toSec); hs.toSecurity = toSec;
    // 棧板與箱子、天車桁架
    for (const [x, z] of [[-4.6, -3.8], [-3.6, -4.1], [5, 2.5]]) { box(.9, .7, .8, M({ map: T.wood("#5a4128"), roughness: 1 }), x, .35, z, g); obs.push([x - .5, z - .45, x + .5, z + .45]); }
    const truss = M({ color: 0x2a2e30, metalness: .6 });
    box(10, .15, .15, truss, 0, 4.4, -2.5, g); box(10, .15, .15, truss, 0, 4.4, -1.6, g);
    // 燈光：作業台上方吊燈（擺動）＋門縫冷光
    const pend = new THREE.Group(); cyl(.005, .005, 1.6, M({ color: 0x111111 }), 4, pend).position.y = .8;
    const shade = cyl(.08, .34, .2, M({ color: 0x2b2d2f, metalness: .5, side: THREE.DoubleSide }), 20, pend);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(.06, 10, 8), M({ emissive: 0xffd9a0, emissiveIntensity: 3 })); bulb.position.y = -.08; pend.add(bulb);
    pend.position.set(-2.6, 3.0, -2.3); g.add(pend);
    const pl = spot(0xffc98a, 45, [-2.6, 2.9, -2.3], [-2.6, 0, -2.3], .75, .5, true); g.add(pl, pl.target);
    const gap = spot(0x9fb8d0, 10, [1.6, .2, -4.6], [1.6, 0, 0], .9, 1); g.add(new THREE.HemisphereLight(0x3c4a54, 0x090807, .5), gap, gap.target);
    for (const [x, z] of [[2, -3], [3.5, 1.5], [-2, 2.5]]) { const c = spot(0xcfd8e0, 26, [x, 4.6, z], [x, 0, z - .5], .9, 1); g.add(c, c.target); } // 天車下的工作燈
    const shL = spot(0xd0dae4, 30, [1.6, 4.5, -1.5], [1.6, 1.8, -5], .7, .8); g.add(shL, shL.target); // 照亮鐵捲門
    for (const x of [-1, 4.4]) g.add(point(0xffa040, .6, [x, .15, -4.8], 2));
    const motes = dust(150, -2.6, -2.3, 1.2, 1.2, .3, 2.9); g.add(motes);
    ticks.push((t) => { motes.userData.tick(t); pend.rotation.z = Math.sin(t * .7) * .03; });
    return { room, group: g, hs, obs, ticks, fog: [0x0b0f12, .04], exposure: 3.4, spawn: { default: [-4.6, 1.5, -.8], security: [-4.6, 1.5, -.8] } };
  },

  restoration() {
    const room = { W: 8, D: 7, H: 3.2 };
    const g = shell(room, { H: room.H, floor: M({ map: T.marble("#151719", "rgba(150,150,160,.05)"), roughness: .35 }), wall: M({ map: T.plaster("#1f2629"), roughness: .9 }), ceil: M({ color: 0x0c0e10 }) });
    const hs = {}, obs = [], ticks = [];
    // 畫架與 R-07 仿作
    const easel = new THREE.Group(), ew = M({ map: T.wood("#5a3a22"), roughness: .7 });
    for (const x of [-.5, .5]) { const l = box(.06, 2, .06, ew, x, 1, 0, easel); l.rotation.z = x > 0 ? -.08 : .08; }
    const back = box(.06, 2, .06, ew, 0, .95, -.45, easel); back.rotation.x = -.25;
    box(1.3, .05, .14, ew, 0, .85, .05, easel);
    const canvas = frame(1.5, 1.0, imgTex("v3/tex/painting.jpg"), M({ color: 0x3a2a1a }), .04, .04); canvas.position.set(0, 1.4, .02); canvas.rotation.x = -.06; easel.add(canvas);
    const lbl = plane(.32, .1, M({ map: T.sign("R-07", "#e8e0cc", "#3a2a1a", 256, 80) }), easel); lbl.position.set(.62, .98, .09);
    easel.position.set(0, 0, -2.4); g.add(easel); hs.easel = easel; obs.push([-1.05, -3.1, 1.05, -1.95]);
    // 架上的紫外線燈管（發紫光）
    const tube = new THREE.Group(); const tb = cyl(.025, .025, .6, M({ color: 0x8a5cff, emissive: 0x7a3cff, emissiveIntensity: 2.2 }), 12, tube); tb.rotation.z = Math.PI / 2;
    tube.position.set(-.1, .9, -2.28); g.add(glinting(tube)); hs.uvtube = tube;
    const uvGlow = point(0x8a50ff, 1.5, [-.1, 1, -2.1], 2.5); g.add(uvGlow);
    // 東牆：紫外線底片燈箱
    const lightbox = new THREE.Group();
    box(1.3, 1.05, .1, M({ color: 0x1c1c1c }), 0, 0, 0, lightbox);
    const lbs = plane(1.2, .95, M({ map: imgTex("v3/tex/lightbox.jpg"), emissive: 0xffffff, emissiveMap: imgTex("v3/tex/lightbox.jpg"), emissiveIntensity: .8 }), lightbox); lbs.position.z = .052;
    onWall(lightbox, room, "e", -1, 1.6, .05); g.add(lightbox); hs.films = lightbox;
    g.add(point(0xfff4dc, 2.5, [3.3, 1.6, -1], 4));
    // 西側：顏料作業台
    const bench = new THREE.Group(), bm = M({ map: T.wood("#4a3020"), roughness: .65 });
    box(1, .06, 2.2, bm, 0, .88, 0, bench); for (const [x, z] of [[-.45, -1], [.45, -1], [-.45, 1], [.45, 1]]) box(.05, .88, .05, bm, x, .44, z, bench);
    const jarCols = [0x8a2a2a, 0x2a5a8a, 0x3a7a3a, 0xb08a2a, 0x6a3a8a, 0x9a9a9a];
    jarCols.forEach((c, i) => { const j = cyl(.06, .06, .14, new THREE.MeshPhysicalMaterial({ color: c, roughness: .2, transmission: .3, transparent: true, opacity: .85 }), 12, bench); j.position.set(-.2 + (i % 2) * .3, .98, -.8 + i * .3); });
    for (let i = 0; i < 6; i++) { const b = cyl(.006, .006, .3, M({ color: 0x8a6a3a }), 5, bench); b.position.set(.25, 1.05, .6 + i * .04); b.rotation.z = .2; }
    bench.position.set(-3.2, 0, -1); g.add(bench); hs.bench = bench; obs.push([-3.75, -2.15, -2.65, .15]);
    // 靠牆的空畫框（裝飾）
    // 靠牆待修的畫布：背面朝外，看得到麻布與木框的十字撐條
    const linen = T.plaster("#7d6f58", false), bar = M({ map: T.wood("#6a4a2a"), roughness: .8 });
    for (let i = 0; i < 4; i++) { const w = .8 + i * .1, h = 1 + i * .08, f = frame(w, h, linen, bar, .04, .06); box(w, .05, .03, bar, 0, 0, .03, f); box(.05, h, .03, bar, 0, 0, .03, f); f.position.set(3.6 - i * .05, .6, 1.8 - i * .45); f.rotation.set(-.15, -Math.PI / 2, 0); g.add(f); }
    obs.push([3.2, .2, 4, 2.4]);
    // 出口：西牆門回器材室
    const toB = doorway("corridor", 1.3, 2.3, "← 器材室"); onWall(toB, room, "w", 1.8, 0, .01); g.add(toB); hs.toBasement = toB;
    // 燈光：畫架上方工作燈
    const work = spot(0xffd6a0, 40, [0, 3, -1.2], [0, 1.4, -2.4], .5, .5, true); g.add(work, work.target);
    g.add(new THREE.HemisphereLight(0x56646c, 0x14100c, 1.1), point(0xffe2b8, 6, [-2.6, 2.6, -.4], 6), point(0xc8d4e0, 5, [2.4, 2.6, 1.4], 6));
    ticks.push((t) => { uvGlow.intensity = 1.5 + Math.sin(t * 9) * .2; tb.material.emissiveIntensity = 2.2 + Math.sin(t * 9) * .3; });
    return { room, group: g, hs, obs, ticks, fog: [0x090b0d, .045], exposure: 3.4, spawn: { default: [-2.8, 1.8, -.75], basement: [-2.8, 1.8, -.75] } };
  },

  // ---- 法庭（開庭後可在裡面走動）：北側法官席、中央證人席、西南辯方席、東南檢方席、西牆證人等候席、南側旁聽席
  courtroom(dawn = false) {
    const room = { W: 12, D: 14, H: 6 };
    const g = shell(room, { H: room.H, floor: M({ map: T.planks("#3a2414"), roughness: .5 }), wall: M({ map: T.plaster("#2b2620"), roughness: .9 }), ceil: M({ color: 0x15110d }), wainscot: M({ map: T.wood("#2a170c") }) });
    const hs = {}, obs = [], ticks = [], figs = {};
    const wood = M({ map: T.wood("#5a3018"), roughness: .45 }), dark = M({ map: T.wood("#2c170b"), roughness: .5 }), br = M({ map: T.brass(), metalness: .85, roughness: .3 });
    // 法官席
    box(8, .5, 2.8, dark, 0, .25, -5.6, g); box(2.4, .45, 1.2, dark, 0, .72, -6.0, g); // 審判長站的高台
    const bench = new THREE.Group();
    box(5.4, 1.3, .9, wood, 0, .65, 0, bench); box(5.6, .08, 1.15, dark, 0, 1.34, -.08, bench);
    const plate = plane(1.2, .3, M({ map: T.sign("審 判 長", "#24140a", "#d8b25a", 512, 128) }), bench); plate.position.set(0, .95, .46);
    bench.position.set(0, .5, -4.55); g.add(bench); hs.judge = bench; obs.push([-4, -7, 4, -4.05]);
    const gavel = new THREE.Group(); cyl(.05, .05, .18, dark, 10, gavel).rotation.z = Math.PI / 2; cyl(.012, .012, .3, dark, 6, gavel).position.set(0, 0, .15); gavel.children[1].rotation.x = Math.PI / 2;
    gavel.position.set(.8, 1.92, -4.6); g.add(gavel);
    // 牆上院徽、紅色帷幕
    const crest = new THREE.Mesh(new THREE.CircleGeometry(.8, 48), M({ map: T.sign("法", "#3a1e10", "#e0c070", 512, 512), metalness: .3, roughness: .5 }));
    crest.position.set(0, 4.3, -6.96); g.add(crest);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(.82, .05, 10, 48), br); rim.position.copy(crest.position); g.add(rim);
    for (const x of [-3.2, 3.2]) { const c = box(1.6, 5.2, .12, M({ color: 0x4a0c0c, roughness: .95 }), x, 2.9, -6.9, g); }
    // 審判長
    const judge = person({ coat: 0x0e0e10, pants: 0x0e0e10, hair: 0x9a9a9a, h: 1.05, glasses: true, art: "assets/v2/judge_full.png" });
    judge.position.set(0, .95, -5.75); g.add(judge); figs.judge = judge; hs.judgeFig = judge;
    // 證人席
    const stand = new THREE.Group();
    box(1.5, .18, 1.3, dark, 0, .09, 0, stand); box(1.5, .9, .08, wood, 0, .54, .6, stand);
    for (const x of [-.71, .71]) box(.08, .9, 1.3, wood, x, .54, 0, stand);
    box(1.6, .06, .2, dark, 0, 1.0, .6, stand);
    stand.position.set(0, 0, -1.6); g.add(stand); obs.push([-.85, -2.35, .85, -.85]);
    const STAND = [0, -1.75];
    const WALK_CORNER = [-1.4, -2.8], WALK_BACK = [0, -2.8]; // 證人席後方的走道：只能從這裡上下證人席
    // 辯方席、檢方席
    const desk = (x, label) => {
      const d = new THREE.Group();
      box(2, .08, 1, wood, 0, .8, 0, d); box(2, .76, .06, dark, 0, .4, -.47, d);
      for (const sx of [-.96, .96]) box(.08, .76, 1, dark, sx, .4, 0, d);
      const p = plane(.9, .22, M({ map: T.sign(label, "#24140a", "#d8b25a", 512, 128) }), d); p.position.set(0, .55, -.51); p.rotation.y = Math.PI;
      d.position.set(x, 0, .9); g.add(d); obs.push([x - 1.05, .38, x + 1.05, 1.42]); return d;
    };
    const defense = desk(-2.6, "辯 方"); desk(2.6, "檢 方");
    for (let i = 0; i < 4; i++) { const p = plane(.28, .38, M({ map: T.paper("court" + i, 12, i === 3 ? "卷宗" : "") }), defense); p.rotation.x = -Math.PI / 2; p.rotation.z = (i - 1.5) * .25; p.position.set(-.55 + i * .3, .845 + i * .002, .05); }
    const fileBox = box(.36, .12, .26, M({ color: 0x5a1414, roughness: .7 }), .65, .9, -.1, defense);
    hs.defense = defense;
    // 證人等候席（西牆）
    const wb = new THREE.Group(); box(.55, .08, 3.6, dark, 0, .45, 0, wb); box(.08, .7, 3.6, dark, -.24, .8, 0, wb);
    for (const z of [-1.6, 1.6]) box(.5, .45, .08, dark, 0, .22, z, wb);
    wb.position.set(-5.5, 0, -1.9); g.add(wb); obs.push([-6, -3.8, -5.1, 0]);
    const SEATS = { curator: [-4.75, -3.1], guard: [-4.75, -1.9], cleaner: [-4.75, -0.7] };
    const looks = {
      curator: { coat: 0x34373c, pants: 0x25262a, hair: 0x0c0c0e, h: .98 },
      guard: { coat: 0x1b2742, pants: 0x18203a, hair: 0x6a6a6a, h: 1.03 },
      cleaner: { coat: 0x646a72, pants: 0x4a4e55, hair: 0x2e2015, h: 1.0 },
    };
    for (const [id, [x, z]] of Object.entries(SEATS)) {
      const f = person({ ...looks[id], art: `assets/v2/witness_${id}_full.png` });
      f.position.set(x, 0, z); f.rotation.y = Math.PI / 2; f.userData.home = [x, z, Math.PI / 2]; f.userData.path = null;
      // 固定路線：座位 → 西北轉角 → 證人席正後方 → 站上證人席。s＝沿路線走了多遠，goal＝目標（0 回座位、route.len 上證人席）
      f.userData.route = route([[x, z], WALK_CORNER, WALK_BACK, STAND]); f.userData.s = 0; f.userData.goal = 0;
      g.add(f); figs[id] = f; hs["w_" + id] = f;
    }
    // 檢察官韓立：站在檢方席後
    const pros = person({ coat: 0x2a2236, pants: 0x1a1622, hair: 0x141012, h: 1.02, art: "assets/v2/prosecutor_full.png" });
    pros.position.set(2.6, 0, 1.95); pros.rotation.y = Math.PI; g.add(pros); figs.prosecutor = pros; hs.prosecutorFig = pros; obs.push([2.25, 1.6, 2.95, 2.3]);
    // 旁聽席與欄杆
    for (const z of [4.5, 5.7]) for (const x of [-3.1, 3.1]) { box(4, .08, .5, dark, x, .45, z, g); box(4, .6, .06, dark, x, .78, z + .25, g); obs.push([x - 2.05, z - .35, x + 2.05, z + .35]); }
    for (const x of [-3.7, 3.7]) { box(4.6, .06, .08, wood, x, 1, 3.5, g); for (let i = -2; i <= 2; i++) cyl(.03, .03, 1, wood, 6, g).position.set(x + i * 1.1, .5, 3.5); obs.push([x - 2.3, 3.4, x + 2.3, 3.6]); }
    // 南牆門：回美術館
    const door = doorway("corridor", 1.8, 2.8, "← 回到美術館"); onWall(door, room, "s", 0, 0, .01); g.add(door); hs.toMuseum = door;
    // 東牆高窗：夜裡是港口的冷光；結局的清晨換成斜射的暖陽
    for (const z of [-3.5, 0, 3.5]) {
      const w = plane(1.4, 2.8, M({ color: 0x000000, emissive: dawn ? 0xffc890 : 0x6a88b0, emissiveIntensity: dawn ? 1.6 : 1.1 }), g);
      w.position.set(room.W / 2 - .03, 3.6, z); w.rotation.y = -Math.PI / 2;
      for (const dz of [-.74, .74]) box(.12, 2.95, .08, dark, room.W / 2 - .08, 3.6, z + dz, g);
      for (const dy of [-1.44, 1.44]) box(.12, .08, 1.56, dark, room.W / 2 - .08, 3.6 + dy, z, g);
      box(.12, .06, 1.4, dark, room.W / 2 - .08, 3.6, z, g); box(.12, 2.8, .06, dark, room.W / 2 - .08, 3.6, z, g);
    }
    // 燈光
    g.add(new THREE.HemisphereLight(dawn ? 0x8a7a68 : 0x4a5468, 0x140e0a, dawn ? .9 : .7));
    for (const [x, z] of [[-3, -1], [3, -1], [0, 3.5]]) { g.add(point(0xffd9a6, 9, [x, 4.8, z], 9)); const ch = cyl(.35, .15, .3, br, 12, g); ch.position.set(x, 5.2, z); const bulb = new THREE.Mesh(new THREE.SphereGeometry(.12, 10, 8), M({ color: 0xffe0b0, emissive: 0xffd9a0, emissiveIntensity: 2 })); bulb.position.set(x, 4.95, z); g.add(bulb); }
    const js = spot(0xffe6c0, 45, [0, 5.6, -2], [0, 1.6, -5.4], .45, .5, true); g.add(js, js.target);
    const ss = spot(0xfff0d8, 40, [1.5, 5.6, 1.2], [0, 1.2, -1.75], .38, .5, true); g.add(ss, ss.target);
    if (dawn) {
      const sun = spot(0xffb070, 140, [9, 5.5, 1], [-2, 0, -1], .5, .7, true); g.add(sun, sun.target);
      const motes = dust(200, 1, 0, 4, 5, .5, 5); g.add(motes); ticks.push((t) => motes.userData.tick(t));
    }
    // 證人走動：被傳喚的人走到證人席，其他人回座；AI 標出的情緒會變成動作與頭上的符號
    // 上一位證人退到轉角、走回自己的座位方向之後，下一位才離座，兩人不會在證人席後方的走道擠在一起
    ticks.push((t, dt) => {
      const ws = Object.values(figs).filter((f) => f.userData.route);
      for (const [id, f] of Object.entries(figs)) {
        f.userData.tick(t, player.x, player.z);
        const u = f.userData;
        if (u.route && !cut) {
          const R = u.route;
          const want = u.goal > u.s ? 1 : u.goal < u.s ? -1 : 0;
          let next = u.s;
          if (want) {
            const step = reduced ? Infinity : (dt || .016) * 2.3;
            next = want > 0 ? Math.min(u.goal, u.s + step) : Math.max(u.goal, u.s - step);
            // 上一位還沒走回自己座位附近（離轉角超過 2 公尺）之前，下一位留在原地等
            if (want > 0 && ws.some((o) => o !== f && o.userData.s > Math.max(0, o.userData.route.at[1] - 2))) next = u.s;
          }
          const moving = Math.abs(next - u.s) > 1e-4;
          u.s = next;
          const [x, z, hx, hz] = R.pos(u.s);
          const base = Math.abs(x) < .7 && z < -.95 && z > -2.3 ? .18 : 0; // 站上證人席的踏台
          f.position.set(x, base + (moving ? Math.abs(Math.sin(t * 8)) * .025 : 0), z);
          f.rotation.y = moving ? Math.atan2(hx * want, hz * want) : u.s >= R.len - .01 ? 0 : u.s <= .01 ? u.home[2] : f.rotation.y;
          u.eo = [0, 0]; // 位置每格重算，情緒的位移從零開始加
        }
        applyEmote(f);
      }
    });
    const r = { room, group: g, hs, obs, ticks, figs, STAND, fog: [0x0c0a08, dawn ? .02 : .03], exposure: dawn ? 2.6 : 3.0,
      spawn: { default: [-2.6, 2.4, -.5], gallery: [-2.6, 2.4, -.5] } };
    return r;
  },
  courtroom_dawn() { return ROOMS.courtroom(true); },
  // ---- 尾聲：林月琴的舊畫室（只在結局出現）
  studio() {
    const room = { W: 6, D: 6, H: 3.4 };
    const g = shell(room, { H: room.H, floor: M({ map: T.planks("#4a3420"), roughness: .7 }), wall: M({ map: T.plaster("#4a443a", false), roughness: .95 }), ceil: M({ color: 0x2a241c }) });
    const hs = {}, obs = [], ticks = [];
    const wood = M({ map: T.wood("#6a4a2a"), roughness: .8 });
    // 畫架上的原作，清漆下的女子在晨光裡淡淡浮現
    const easel = new THREE.Group();
    for (const x of [-.45, .45]) { const l = box(.06, 2, .06, wood, x, 1, 0, easel); l.rotation.z = x > 0 ? -.08 : .08; }
    box(1.2, .05, .14, wood, 0, .85, .05, easel);
    const art = frame(1.4, .95, imgTex("v3/tex/painting.jpg"), M({ color: 0x3a2a1a }), .04, .05); art.position.set(0, 1.38, .03); art.rotation.x = -.06; easel.add(art);
    const lady = plane(.5, .85, new THREE.MeshBasicMaterial({ map: imgTex("assets/v2/fx/ghost_silhouette.png"), transparent: true, opacity: .14, depthWrite: false, blending: THREE.AdditiveBlending }), art); lady.position.set(.42, -.05, .03);
    const cloth = box(1.5, .5, .04, M({ color: 0xcfc6b4, roughness: 1 }), 0, .62, .12, easel); cloth.rotation.x = .25;
    easel.position.set(.3, 0, -1.6); easel.rotation.y = -.15; g.add(easel); hs.easel = easel; obs.push([-.6, -2.2, 1.2, -1]);
    // 工作桌、顏料、舊照片
    const tbl = new THREE.Group(); box(1.4, .06, .7, wood, 0, .78, 0, tbl); for (const [x, z] of [[-.65, -.3], [.65, -.3], [-.65, .3], [.65, .3]]) box(.05, .78, .05, wood, x, .39, z, tbl);
    const cols = [0x8a2a1a, 0x2a4a7a, 0xd8b25a, 0x2a5a3a, 0xe8e0d0];
    cols.forEach((c, i) => { const tube = cyl(.025, .025, .14, M({ color: c, roughness: .5 }), 8, tbl); tube.rotation.z = Math.PI / 2; tube.position.set(-.5 + i * .12, .83, .1); });
    const photo = frame(.22, .3, T.paper("photo", 0, ""), M({ color: 0x2a1a0a }), .02, .03); photo.position.set(.45, .95, -.2); photo.rotation.x = -.3; tbl.add(photo);
    tbl.position.set(-1.9, 0, -1.5); tbl.rotation.y = .4; g.add(tbl); obs.push([-2.8, -2.1, -1, -.9]);
    // 斜屋頂天窗的晨光
    const win = plane(1.6, 1.2, M({ color: 0x000000, emissive: 0xffd2a0, emissiveIntensity: 1.8 }), g); win.position.set(1.6, 2.6, -room.D / 2 + .03);
    const sun = spot(0xffc488, 90, [1.8, 3.3, -2.6], [.3, .6, -1.4], .55, .8, true); g.add(sun, sun.target);
    g.add(new THREE.HemisphereLight(0x8a7a66, 0x1a140e, 1.0), point(0xffd9b0, 4, [-1.5, 2.6, 1], 6));
    const motes = dust(180, .8, -1.6, 1.4, 1.2, .4, 3); g.add(motes); ticks.push((t) => motes.userData.tick(t));
    return { room, group: g, hs, obs, ticks, fog: [0x14100c, .04], exposure: 2.6, spawn: { default: [0, 2, 0] } };
  },
  curator_office() {
    const room = { W: 7, D: 6, H: 3.2 };
    const g = shell(room, { H: room.H, floor: M({ map: T.planks("#2e1d12"), roughness: .55 }), wall: M({ map: T.plaster("#1f2a2c"), roughness: .9 }), ceil: M({ color: 0x0d1011 }), wainscot: M({ map: T.wood("#21160e") }) });
    const hs = {}, obs = [], ticks = [];
    // 北牆書櫃（插畫貼圖）
    const shelf = frame(4.2, 2.6, imgTex("v3/tex/bookshelf.jpg"), M({ map: T.wood("#2a1a10") }), .3, .12);
    onWall(shelf, room, "n", -.8, 1.4, .16); g.add(shelf); obs.push([-3.1, -3, 1.5, -2.6]);
    // 書桌＋木匣＋目錄＋綠色檯燈
    const desk = new THREE.Group(), dm = M({ map: T.wood("#3a1e10"), roughness: .45 });
    box(2, .07, 1, dm, 0, .76, 0, desk); box(.6, .72, .95, dm, -.68, .37, 0, desk); box(.6, .72, .95, dm, .68, .37, 0, desk);
    desk.position.set(0, 0, -.9); g.add(desk); obs.push([-1.05, -1.45, 1.05, -.35]);
    const bx = new THREE.Group(), bw = M({ map: T.wood("#5a2e18"), roughness: .5 }), br = M({ map: T.brass(), metalness: .85, roughness: .3 });
    box(.42, .2, .3, bw, 0, .1, 0, bx); box(.44, .06, .32, br, 0, .23, 0, bx); box(.08, .08, .02, br, 0, .12, .16, bx);
    for (const [x, z] of [[-.2, -.14], [.2, -.14], [-.2, .14], [.2, .14]]) box(.04, .22, .04, br, x, .11, z, bx);
    bx.position.set(.4, .8, -1); bx.rotation.y = -.25; g.add(bx); hs.box = bx;
    const cat = new THREE.Group(); for (let i = 0; i < 3; i++) { const p = plane(.3, .4, M({ map: T.paper("catalog" + i, 13, i === 2 ? "拍賣目錄" : "") }), cat); p.rotation.x = -Math.PI / 2; p.rotation.z = (i - 1) * .12; p.position.y = i * .004; }
    cat.position.set(-.35, .8, -.8); g.add(cat); hs.catalog = cat;
    const lamp = new THREE.Group(); cyl(.09, .11, .03, br, 16, lamp).position.y = .015; cyl(.012, .012, .35, br, 6, lamp).position.y = .19;
    const sh = new THREE.Mesh(new THREE.CylinderGeometry(.06, .16, .1, 16, 1, true, 0, Math.PI), M({ color: 0x0f6a2a, emissive: 0x0a5a20, emissiveIntensity: .6, side: THREE.DoubleSide })); sh.position.set(0, .38, 0); sh.rotation.x = -Math.PI / 2; lamp.add(sh);
    lamp.position.set(-.75, .8, -1.2); g.add(lamp);
    const dl = spot(0xffd9a0, 18, [-.75, 1.15, -1.1], [-.2, .8, -.9], .9, .6, true); g.add(dl, dl.target);
    // 東牆拱窗：窗外港口夜景＋雨
    const win = new THREE.Group();
    const view = plane(1.8, 2.6, M({ map: imgTex("v3/tex/window_view.jpg"), emissive: 0xffffff, emissiveMap: imgTex("v3/tex/window_view.jpg"), emissiveIntensity: .55 }), win); view.position.y = 1.7;
    const sill = box(2.1, .08, .3, M({ map: T.wood("#2a1a10") }), 0, .38, .12, win);
    win.position.set(room.W / 2 - .02, 0, -.3); win.rotation.y = -Math.PI / 2; g.add(win); hs.window = win;
    // 雨：貼在玻璃上的捲動貼圖，只蓋窗格範圍，不會穿過窗台或室內
    const rainTex = canvasTex("rain", 256, 256, (x, w, h) => { x.strokeStyle = "rgba(190,210,230,.55)"; x.lineWidth = 1.2; for (let i = 0; i < 90; i++) { const px = Math.random() * w, py = Math.random() * h, l = 10 + Math.random() * 18; x.beginPath(); x.moveTo(px, py); x.lineTo(px - l * .18, py + l); x.stroke(); } }, [2, 2]);
    rainTex.wrapS = rainTex.wrapT = THREE.RepeatWrapping;
    const rain = plane(1.62, 1.55, new THREE.MeshBasicMaterial({ map: rainTex, transparent: true, opacity: .5, depthWrite: false }), win); rain.position.set(0, 1.27, .012);
    const sky = point(0xb8cdf0, 0, [2.6, 2, -.3], 8); g.add(sky);
    // 出口：西牆門回展廳
    const toG = doorway("corridor", 1.2, 2.3, "← B 展廳"); onWall(toG, room, "w", 1.6, 0, .01); g.add(toG); hs.toGallery = toG;
    g.add(new THREE.HemisphereLight(0x5a6670, 0x16110c, 1.0), point(0x8fa8c8, 5, [2.8, 1.8, -.3], 6), point(0xffd9a8, 7, [-1.8, 2.7, 1.2], 7), point(0xffe6c4, 4, [0.6, 2.8, -2.2], 5));
    let nextBolt = 8, bolt = 0;
    ticks.push((t, dt) => {
      rainTex.offset.y = (t * 1.6) % 1; rainTex.offset.x = (t * .29) % 1;
      if (t > nextBolt) { bolt = 1; nextBolt = t + rnd(9, 20); }
      bolt *= .9; sky.intensity = bolt * 60; view.material.emissiveIntensity = .55 + bolt * 1.6;
    });
    return { room, group: g, hs, obs, ticks, fog: [0x090c0e, .04], exposure: 2.6, spawn: { default: [-2.6, 1.6, -.9], gallery: [-2.6, 1.6, -.9] } };
  },
};

// ---------------------------------------------------------------- 玩家與互動
const player = { x: 0, z: 0, yaw: 0, pitch: -.05, eye: 1.6, vx: 0, vz: 0 };
let current = null, roomId = null, built = {}, active = new Map(), hovered = null, busy = false, autoWalk = null, onDone = null, lastActivated = null;
const keys = new Set();
const label = document.createElement("div"); label.className = "world-label hidden"; stage.append(label);
const reticle = document.createElement("div"); reticle.className = "reticle"; stage.append(reticle); // 畫面中央的準星：滑到可互動物件時會變成圓環
const joy = document.createElement("div"); joy.className = "joystick" + (coarse ? "" : " hidden"); joy.innerHTML = "<i></i>"; stage.append(joy);
const help = document.createElement("div"); help.className = "world-help";
help.textContent = coarse ? "拖曳轉頭・左下搖桿移動・點物件調查" : "拖曳轉頭・WASD／方向鍵移動・點地板走過去・點物件調查";
stage.append(help);

function collide(x, z) {
  const { W, D } = current.room, m = .35;
  x = Math.max(-W / 2 + m, Math.min(W / 2 - m, x)); z = Math.max(-D / 2 + m, Math.min(D / 2 - m, z));
  for (const [x0, z0, x1, z1] of current.obs) {
    if (x > x0 - m && x < x1 + m && z > z0 - m && z < z1 + m) {
      const dx = Math.min(x - (x0 - m), (x1 + m) - x), dz = Math.min(z - (z0 - m), (z1 + m) - z);
      if (dx < dz) x = x - (x0 - m) < (x1 + m) - x ? x0 - m : x1 + m; else z = z - (z0 - m) < (z1 + m) - z ? z0 - m : z1 + m;
    }
  }
  return [x, z];
}
function worldPos(obj) { return obj.getWorldPosition(new THREE.Vector3()); }

function setHover(obj) {
  if (hovered === obj) return;
  if (hovered) tint(hovered, 0);
  hovered = obj;
  if (obj) tint(obj, 1);
  renderer.domElement.style.cursor = obj ? "pointer" : "grab";
  reticle.classList.toggle("on", !!obj);
}
function tint(obj, on) {
  obj.traverse((m) => {
    if (!m.isMesh || !m.material || !m.material.emissive) return;
    if (!m.userData.baseEmissive) m.userData.baseEmissive = { c: m.material.emissive.clone(), i: m.material.emissiveIntensity };
    if (on) { m.material.emissive.setHex(0x6a4a20); m.material.emissiveIntensity = Math.max(.6, m.userData.baseEmissive.i); }
    else { m.material.emissive.copy(m.userData.baseEmissive.c); m.material.emissiveIntensity = m.userData.baseEmissive.i; }
  });
}
function pick(clientX, clientY) {
  const r = renderer.domElement.getBoundingClientRect();
  const v = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(v, camera);
  // 先判定可互動物件（不會被前面的裝飾擋住，比較好點），沒點到才看是不是地板
  const targets = [...active.keys()].filter((o) => o.visible);
  for (const h of raycaster.intersectObjects(targets, true)) {
    let o = h.object; while (o && !active.has(o)) o = o.parent;
    if (o) return { obj: o, point: h.point, dist: h.distance };
  }
  const f = raycaster.intersectObject(current.group.getObjectByName("floor"), false)[0];
  return f ? { floor: true, point: f.point } : null;
}
function showLabel(text, x, y) {
  label.textContent = text; label.classList.remove("hidden");
  const r = stage.getBoundingClientRect();
  label.style.left = `${Math.min(Math.max(x - r.left, 70), r.width - 70)}px`; label.style.top = `${y - r.top - 34}px`;
}
// 點物件：太遠就先走到它前面、轉身面向它，再執行動作
function activate(obj) {
  let info = active.get(obj); if (!info) return;
  lastActivated = obj;
  const run = info.act;
  info = { ...info, act: () => { const wasItem = !!obj.userData.glint && obj.visible; run(); if (wasItem) requestAnimationFrame(() => { if (!obj.visible) flyToBag(obj); }); } };
  const p = worldPos(obj), dx = p.x - player.x, dz = p.z - player.z, d = Math.hypot(dx, dz);
  const face = () => { player.yaw = Math.atan2(-(p.x - player.x), -(p.z - player.z)); player.pitch = Math.max(-.6, Math.min(.3, Math.atan2(p.y - player.eye, Math.hypot(p.x - player.x, p.z - player.z) || 1))); };
  if (d <= 2.2) { face(); return info.act(); }
  const stand = collide(p.x - (dx / d) * 1.5, p.z - (dz / d) * 1.5);
  autoWalk = { x: stand[0], z: stand[1], then: () => { face(); info.act(); } };
}

// 拖曳轉頭／點擊
let drag = null;
renderer.domElement.addEventListener("pointerdown", (e) => {
  if (busy) return;
  drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, id: e.pointerId };
  renderer.domElement.setPointerCapture(e.pointerId);
  renderer.domElement.style.cursor = "grabbing";
});
renderer.domElement.addEventListener("pointermove", (e) => {
  if (drag && drag.id === e.pointerId) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) drag.moved = true;
    if (drag.moved) {
      const k = coarse ? .006 : .0042, now = performance.now(), dtE = Math.max(8, now - (motion.t || now - 16)) / 1000; motion.t = now;
      player.yaw += dx * k; player.pitch = Math.max(-1.1, Math.min(1.0, player.pitch + dy * k)); autoWalk = null;
      motion.lookYaw = Math.max(-4, Math.min(4, dx * k / dtE)) * .5; motion.lookPitch = Math.max(-3, Math.min(3, dy * k / dtE)) * .5; // 放開後順勢滑一下
    }
    return;
  }
  if (e.pointerType === "touch" || busy || !current) return;
  const hit = pick(e.clientX, e.clientY);
  if (hit && hit.obj) { setHover(hit.obj); showLabel(active.get(hit.obj).label, e.clientX, e.clientY); }
  else { setHover(null); label.classList.add("hidden"); }
});
renderer.domElement.addEventListener("pointerup", (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  const moved = drag.moved; drag = null;
  if (performance.now() - (motion.t || 0) > 60) { motion.lookYaw = 0; motion.lookPitch = 0; } // 停住才放開就不滑
  renderer.domElement.style.cursor = hovered ? "pointer" : "grab";
  if (moved || busy || !current) return;
  const hit = pick(e.clientX, e.clientY);
  if (!hit) return;
  if (hit.obj) {
    if (e.pointerType === "touch") { showLabel(active.get(hit.obj).label, e.clientX, e.clientY); setTimeout(() => label.classList.add("hidden"), 1400); }
    activate(hit.obj);
  } else if (hit.floor) { const [x, z] = collide(hit.point.x, hit.point.z); autoWalk = { x, z }; }
});
renderer.domElement.addEventListener("pointerleave", () => { if (!drag) { setHover(null); label.classList.add("hidden"); } });

// 鍵盤
const MOVE_KEYS = ["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"];
addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (!MOVE_KEYS.includes(k) || e.target.closest("input, textarea") || !$("overlay").classList.contains("hidden")) return;
  keys.add(k); autoWalk = null; e.preventDefault();
});
addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
addEventListener("blur", () => keys.clear());

// 手機搖桿
const stick = { x: 0, y: 0, id: null };
joy.addEventListener("pointerdown", (e) => { stick.id = e.pointerId; joy.setPointerCapture(e.pointerId); moveStick(e); autoWalk = null; });
joy.addEventListener("pointermove", (e) => { if (stick.id === e.pointerId) moveStick(e); });
const endStick = () => { stick.id = null; stick.x = stick.y = 0; joy.firstChild.style.transform = ""; };
joy.addEventListener("pointerup", endStick); joy.addEventListener("pointercancel", endStick);
function moveStick(e) {
  const r = joy.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let x = (e.clientX - cx) / (r.width / 2), y = (e.clientY - cy) / (r.height / 2); const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
  stick.x = x; stick.y = y; joy.firstChild.style.transform = `translate(${x * 30}px, ${y * 30}px)`;
}

// ---------------------------------------------------------------- 演出：運鏡、撿道具、鬼影、手電筒、腳步
const fxBase = { ...fx };
let cine = null;           // 目前的運鏡：{ from, to, t0, dur, ease, resolve }
let shake = 0, stepAcc = 0, ghostWas = 0;
const view = { x: 0, z: 0, yaw: 0, pitch: 0, bob: 0, phase: 0, snap: true }; // 鏡頭平滑：避免滑鼠事件、碰撞推擠造成畫面抖動
const ease = { inOut: (t) => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2, out: (t) => 1 - Math.pow(1 - t, 3), in: (t) => t * t * t };
const pose = () => ({ x: player.x, z: player.z, y: player.eye, yaw: player.yaw, pitch: player.pitch, fov: camera.fov });
// 新的運鏡會先結束舊的：舊的 Promise 以 false 結束（被取消），等待它的程式就不會卡住
function stopCine() { if (!cine) return; const r = cine.resolve; cine = null; camera.fov = baseFov(); camera.updateProjectionMatrix(); r(false); }
function runCine(from, to, dur, e = ease.inOut) { stopCine(); return new Promise((resolve) => { cine = { from, to, t0: performance.now(), dur, e, resolve }; }); }
// 鏡頭此刻真正的位置（運鏡做到一半被打斷時，從這裡接著走，不會跳鏡）
const camNow = () => ({ x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw: camera.rotation.y, pitch: camera.rotation.x, fov: camera.fov });
function lerpAngle(a, b, t) { const d = Math.atan2(Math.sin(b - a), Math.cos(b - a)); return a + d * t; }
function applyCine() {
  if (!cine) return false;
  const k = Math.min(1, (performance.now() - cine.t0) / cine.dur), t = cine.e(k), f = cine.from, g = cine.to;
  camera.position.set(f.x + (g.x - f.x) * t, f.y + (g.y - f.y) * t + (g.bob ? Math.sin(k * Math.PI * 4) * .012 : 0), f.z + (g.z - f.z) * t);
  camera.rotation.set(f.pitch + (g.pitch - f.pitch) * t, lerpAngle(f.yaw, g.yaw, t), (g.roll || 0) * Math.sin(k * Math.PI), "YXZ");
  camera.fov = f.fov + (g.fov - f.fov) * t; camera.updateProjectionMatrix();
  if (k >= 1) { const r = cine.resolve; cine = null; camera.fov = baseFov(); camera.updateProjectionMatrix(); r(true); }
  return true;
}
const baseFov = () => (camera.aspect < 1 ? 82 : 68);
// 離開房間：走向剛點的門，門片轉開，鏡頭穿過門洞
async function leave(dir) {
  const door = lastActivated;
  if (reduced || !door) return;
  const p = worldPos(door), here = pose();
  const yaw = Math.atan2(-(p.x - player.x), -(p.z - player.z));
  const leaf = door.getObjectByName("leaf");
  if (leaf) { const t0 = performance.now(); const open = () => { const k = Math.min(1, (performance.now() - t0) / 420); leaf.rotation.y = -ease.out(k) * 1.6; if (k < 1) requestAnimationFrame(open); }; open(); }
  const stairs = dir === "up" || dir === "down";
  const tx = p.x - Math.sin(yaw) * -.2, tz = p.z - Math.cos(yaw) * -.2; // 稍微穿過門框
  await runCine(here, { x: tx, z: tz, y: stairs ? (dir === "up" ? 2.1 : 1.1) : 1.55, yaw, pitch: stairs ? (dir === "up" ? .35 : -.4) : 0, fov: baseFov() - 8, bob: true }, stairs ? 900 : 750, ease.in);
  if (leaf) setTimeout(() => { leaf.rotation.y = 0; }, 300);
}
// 進入房間：從門口往內推到站位；第一次進來會有電影黑邊、房名字卡與緩慢環視
async function enter(dir, first, title) {
  if (reduced) return;
  const end = pose(), stairs = dir === "up" || dir === "down";
  const back = 1.3, sx = end.x + Math.sin(end.yaw) * back, sz = end.z + Math.cos(end.yaw) * back;
  const startY = stairs ? (dir === "up" ? 1.0 : 2.2) : end.y;
  if (first) {
    stage.classList.add("cinematic");
    titleCard.innerHTML = `<small>${title.split(" ")[0]}</small><b>${title.split(" ").slice(1).join(" ") || title}</b>`;
    titleCard.classList.remove("show"); void titleCard.offsetWidth; titleCard.classList.add("show");
    await runCine({ ...end, x: sx, z: sz, y: startY, yaw: end.yaw + .55, pitch: .18, fov: baseFov() + 6 }, { ...end, fov: baseFov(), bob: false }, 2600, ease.inOut);
    stage.classList.remove("cinematic");
  } else {
    await runCine({ ...end, x: sx, z: sz, y: startY, pitch: stairs ? (dir === "up" ? .25 : -.3) : end.pitch, fov: baseFov() - 6 }, { ...end, fov: baseFov(), bob: true }, stairs ? 800 : 650, ease.out);
  }
}
// 撿道具：複製一份往鏡頭下方飛、縮小並帶起光點，道具欄那格再跳一下（由 game.js 處理）
const flyers = [];
function flyToBag(obj) {
  if (reduced) return;
  const c = obj.clone(true); c.traverse((m) => { if (m.isSprite) m.visible = false; });
  obj.parent.add(c); c.position.copy(obj.position); c.quaternion.copy(obj.quaternion);
  const burst = sparks(worldPos(obj)); current.group.add(burst);
  flyers.push({ c, from: worldPos(obj), t0: performance.now(), burst, s0: c.scale.clone() });
}
function sparks(at) {
  const n = 40, geo = new THREE.BufferGeometry(), pos = new Float32Array(n * 3), vel = [];
  for (let i = 0; i < n; i++) { pos.set([at.x, at.y + .05, at.z], i * 3); vel.push(new THREE.Vector3(rnd(-1, 1), rnd(.5, 2), rnd(-1, 1)).multiplyScalar(.9)); }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: .06, map: T.mote(), color: 0xffd9a0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  pts.userData.vel = vel; pts.raycast = () => {};
  return pts;
}
function updateFlyers(dt) {
  for (let i = flyers.length - 1; i >= 0; i--) {
    const f = flyers[i], k = Math.min(1, (performance.now() - f.t0) / 700), e = ease.in(k);
    const target = new THREE.Vector3(0, -.45, -.7).applyQuaternion(camera.quaternion).add(camera.position);
    const p = f.from.clone().lerp(target, e); p.y += Math.sin(k * Math.PI) * .35;
    f.c.parent.worldToLocal(p); f.c.position.copy(p); f.c.rotation.y += dt * 8; f.c.scale.copy(f.s0).multiplyScalar(1 - e * .85);
    const a = f.burst.geometry.attributes.position.array;
    f.burst.userData.vel.forEach((v, j) => { v.y -= dt * 3; a[j * 3] += v.x * dt; a[j * 3 + 1] += v.y * dt; a[j * 3 + 2] += v.z * dt; });
    f.burst.geometry.attributes.position.needsUpdate = true; f.burst.material.opacity = 1 - k;
    if (k >= 1) { f.c.removeFromParent(); f.burst.removeFromParent(); flyers.splice(i, 1); }
  }
}
// 18:42 的人影：浮現時畫面泛紅、色差拉大、鏡頭微震，並通知 game.js 播心跳
function ghostEvent(a) {
  if (roomId !== "gallery") return;
  if (a > 0 && ghostWas === 0) window.dispatchEvent(new Event("world-ghost"));
  ghostWas = a;
  fx.red = a * .3; fx.ca = fxBase.ca + a * .002; fx.grain = fxBase.grain + a * .006;
}
// 手電筒：選了手電筒或紫外線燈時，房間變暗，光束跟著視線
const torch = new THREE.SpotLight(0xfff0d8, 0, 14, .38, .55, 1.6); torch.castShadow = false;
camera.add(torch, torch.target); torch.position.set(.15, -.2, 0); torch.target.position.set(0, -.1, -3); scene.add(camera);
let torchLevel = 0;
function updateTorch(dt) {
  const sel = cut ? (cut.torch ? "flashlight" : null) : window.__v2?.state?.selected, want = sel === "flashlight" || sel === "uvlight" ? 1 : 0;
  torchLevel += (want - torchLevel) * Math.min(1, dt * 5);
  torch.color.setHex(sel === "uvlight" ? 0x9a6cff : 0xfff0d8);
  torch.intensity = torchLevel * (cut ? 12 : 40) * (1 + Math.sin(performance.now() * .03) * .03);
  fx.exposure = fxBase.exposure * (1 - torchLevel * .15);
}
const titleCard = document.createElement("div"); titleCard.className = "cine-title"; stage.append(titleCard);
const bars = document.createElement("div"); bars.className = "letterbox"; bars.innerHTML = "<i></i><i></i>"; stage.append(bars);


// ---------------------------------------------------------------- 角色情緒（由 AI 回答附帶的情緒標籤觸發，只是表演）
const EMO_FX = { nervous: { sym: "💧", dur: 3 }, shaken: { sym: "‼", dur: 2.6 }, angry: { sym: "💢", dur: 2.4 }, sad: { sym: "…", dur: 3 }, calm: { sym: "", dur: 0 } };
function emoSprite(sym) {
  const tex = canvasTex("emo" + sym, 128, 128, (x, w, h) => { x.font = "88px 'Segoe UI Emoji','Apple Color Emoji','Noto Color Emoji',sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillStyle = "#fff4d8"; x.strokeStyle = "rgba(0,0,0,.6)"; x.lineWidth = 6; x.strokeText(sym, w / 2, h / 2 + 6); x.fillText(sym, w / 2, h / 2 + 6); });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(.32, .32, 1); s.raycast = () => {}; return s;
}
function emote(id, type) {
  const r = current?.figs ? current : built.courtroom; const f = r?.figs?.[id]; const fx0 = EMO_FX[type];
  if (!f || !fx0 || !fx0.dur || reduced) return;
  if (f.userData.emoS) f.userData.emoS.removeFromParent();
  const sp = emoSprite(fx0.sym); sp.position.set(.22, 1.95, 0); f.add(sp);
  f.userData.emote = { type, t0: performance.now(), dur: fx0.dur }; f.userData.emoS = sp;
}
function applyEmote(f) {
  const e = f.userData.emote, prev = f.userData.eo || [0, 0];
  let ox = 0, oz = 0, rz = 0, sy = 1;
  if (e) {
    const k = (performance.now() - e.t0) / 1000, fade = Math.max(0, 1 - k / e.dur), back = Math.sin(Math.min(1, k * 2.5) * Math.PI / 2) * fade;
    if (e.type === "nervous") ox = Math.sin(k * 38) * .012 * fade;
    if (e.type === "shaken") { oz = -.18 * back; rz = Math.sin(k * 26) * .03 * fade; }
    if (e.type === "angry") { oz = .1 * back; sy = 1 + .03 * fade * Math.abs(Math.sin(k * 7)); }
    if (e.type === "sad") sy = 1 - .035 * back;
    if (f.userData.emoS) { f.userData.emoS.position.y = 1.95 + Math.sin(k * 4) * .04; f.userData.emoS.material.opacity = Math.min(1, fade * 3); }
    if (fade <= 0) { f.userData.emote = null; f.userData.emoS?.removeFromParent(); f.userData.emoS = null; }
  }
  // 位移以「面向鏡頭」的方向計算，往後退就是遠離鏡頭
  const dx = camera.position.x - f.position.x, dz = camera.position.z - f.position.z, d = Math.hypot(dx, dz) || 1;
  const wx = dx / d * oz + (dz / d) * ox, wz = dz / d * oz - (dx / d) * ox;
  f.position.x += wx - prev[0]; f.position.z += wz - prev[1]; f.userData.eo = [wx, wz];
  f.rotation.z = rz; f.scale.y = sy;
}

// ---------------------------------------------------------------- 法庭：傳喚證人、鏡頭定格、異議的閃光
let hold = null;
// 證人席只能從後方開口進出，避免穿過欄杆
function courtCall(wid) {
  const r = built.courtroom; if (!r) return;
  for (const [id, f] of Object.entries(r.figs)) if (f.userData.route) f.userData.goal = id === wid ? f.userData.route.len : 0;
}
// react：出示證物後回到證人席，證人站在畫面上半部，下方留給反應與裁定的文字
const HOLDS = { ask: { pos: [.75, 1.7, .3], look: [.2, 1.55, -1.75] }, challenge: { pos: [-2.6, 1.8, 2.6], look: [0, 1.3, -1.9] }, verdict: { pos: [0, 1.7, 1.8], look: [0, 2.2, -5.3] },
  react: { pos: [-.35, 1.55, .75], look: [0, 1.2, -1.75] } };
// 同一個鏡位重複呼叫（重繪文字、看完證物回來、AI 回覆完成）時維持不動；換鏡位時從鏡頭目前的位置接著走
let holdKind = null, punchId = 0;
function courtView(kind) {
  if (!kind) {
    holdKind = null; punchId++;
    if (hold) { hold = null; runCine(camNow(), pose(), 700, ease.inOut).then(() => { view.snap = true; }); }
    return;
  }
  if (kind === holdKind && hold) return;
  const h = HOLDS[kind], to = camPose(h.pos, h.look, baseFov());
  holdKind = kind; punchId++; hold = to;
  if (reduced) { stopCine(); return; }
  runCine(camNow(), to, 900, ease.inOut);
}
// hit：最後一組矛盾的完整演出（閃光＋快速推鏡）；soft：一般的矛盾成立（淡淡的閃光）；miss：駁回（輕微泛紅）
// 推鏡途中換了鏡位就不再拉回原本的鏡位
async function punch(kind) {
  if (kind === "hit") {
    fx.flash = .45; if (!hold || reduced) return;
    const id = ++punchId, h = hold, zoom = { ...h, fov: h.fov - 12 };
    if (!(await runCine(camNow(), zoom, 160, ease.out)) || id !== punchId) return;
    await runCine(zoom, h, 520, ease.inOut);
  }
  else if (kind === "soft") fx.flash = .14;
  else fx.red = .14;
}

// ---------------------------------------------------------------- 過場動畫（序章、結局）
// shots：[{ room, cam: [[x,y,z],[x,y,z]], look: [[x,y,z],[x,y,z]] 或 [x,y,z], dur, fov, chapter, title, text, caption,
//          ghost: [起,迄], torch, actor: { from: [x,z], to: [x,z], at: 0~1 開始, until: 0~1 走到 }, move: { hid, by: [dx,dz] }, items: [hid] }]
let cut = null;
const cutUI = document.createElement("div"); cutUI.className = "cut-ui";
cutUI.innerHTML = `<div class="cut-fade"></div><div class="cut-sub"><p class="cut-chapter"></p><h2 class="cut-title"></h2><p class="cut-text"></p><p class="cut-caption"></p></div><button type="button" class="ghost-btn cut-skip">跳過 ▸▸</button>`;
stage.append(cutUI);
const $c = (sel) => cutUI.querySelector(sel);
function shadowFigure() {
  // 剪影：全黑、看不清臉的人，只有邊緣一點冷光
  const f = person({ coat: 0x0b0c10, pants: 0x07080a, hair: 0x040404, h: 1.02 });
  f.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.color.setHex(0x050608); o.material.emissive?.setHex(0x0c1420); o.material.emissiveIntensity = .6; o.castShadow = true; } });
  return f;
}
function aim(from, to) { const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2]; return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) }; }
function camPose(pos, look, fov) { return { x: pos[0], y: pos[1], z: pos[2], ...aim(pos, look), fov }; }
function setCutText(sh) {
  const sub = $c(".cut-sub"); sub.classList.remove("show"); void sub.offsetWidth;
  $c(".cut-chapter").textContent = sh.chapter || ""; $c(".cut-title").textContent = sh.title || "";
  $c(".cut-text").textContent = sh.text || ""; $c(".cut-caption").textContent = sh.caption || "";
  if (sh.chapter || sh.title || sh.text) sub.classList.add("show");
}
function updateCut(time, dt) {
  const sh = cut.shot; if (!sh) return;
  const k = Math.min(1, (performance.now() - cut.t0) / sh.dur);
  if (sh.ghost) cut.ghost = sh.ghost[0] + (sh.ghost[1] - sh.ghost[0]) * ease.inOut(Math.min(1, k * 1.6));
  const a = sh.actor, fig = cut.figure;
  if (a && fig) {
    const at = a.at ?? 0, until = a.until ?? 1, w = Math.max(0, Math.min(1, (k - at) / Math.max(.01, until - at)));
    const x = a.from[0] + (a.to[0] - a.from[0]) * ease.inOut(w), z = a.from[1] + (a.to[1] - a.from[1]) * ease.inOut(w);
    const moving = w > 0 && w < 1;
    fig.position.set(x, moving ? Math.abs(Math.sin(time * 7)) * .03 : 0, z);
    fig.rotation.y = a.face ?? Math.atan2(a.to[0] - a.from[0], a.to[1] - a.from[1]);
  }
  if (sh.move) { const o = cut.moveObj; if (o) { const w = ease.inOut(k); o.position.x = cut.moveFrom.x + sh.move.by[0] * w; o.position.z = cut.moveFrom.z + sh.move.by[1] * w; } }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function cutscene(shots) {
  if (cut) return;
  const fade = $c(".cut-fade"), skipP = new Promise((r) => { $c(".cut-skip").onclick = () => r("skip"); });
  cut = { ghost: 0, torch: false, shot: null, t0: 0, figure: null, skipped: false, moved: [] };
  skipP.then(() => { if (cut) cut.skipped = true; });
  busy = true; autoWalk = null; keys.clear(); setHover(null); label.classList.add("hidden");
  document.body.classList.add("in-cutscene"); stage.classList.add("cinematic"); cutUI.classList.add("on"); resize();
  fade.classList.add("on"); await Promise.race([sleep(500), skipP]);
  for (const sh of shots) {
    if (cut.skipped) break;
    if (roomId !== sh.room || !current) window.WORLD.show(sh.room, [], null);
    const r = current;
    for (const [hid, o] of Object.entries(r.hs)) { if (hid.startsWith("npc") || (sh.hide || []).includes(hid)) o.visible = false; if (o.userData.glint) { o.visible = (sh.items || []).includes(hid); o.userData.glint.visible = (sh.glint || []).includes(hid); } }
    if (cut.figure && cut.ownFigure) cut.figure.removeFromParent();
    cut.figure = null; cut.ownFigure = false;
    // 法庭鏡頭：沒被指定位置的證人一律先回等候席，避免和站上證人席的人重疊
    if (r.figs) for (const [id, f] of Object.entries(r.figs)) {
      const h = f.userData.home; if (!h || (sh.place || {})["w_" + id]) continue;
      cut.moved.push([f, f.position.clone(), f.rotation.y]); f.userData.path = null; f.position.set(h[0], 0, h[1]); f.rotation.y = h[2];
    }
    for (const [hid, [x, z, yaw]] of Object.entries(sh.place || {})) { const o = r.hs[hid]; cut.moved.push([o, o.position.clone(), o.rotation.y]); o.position.set(x, hid.startsWith("w_") && Math.abs(x) < .7 && z < -.95 && z > -2.3 ? .18 : 0, z); o.rotation.y = yaw; if (o.userData.path !== undefined) o.userData.path = null; }
    if (sh.actor) {
      if (sh.actor.hid) { const o = r.hs[sh.actor.hid]; cut.moved.push([o, o.position.clone(), o.rotation.y]); o.userData.path = null; cut.figure = o; }
      else { cut.figure = shadowFigure(); cut.ownFigure = true; r.group.add(cut.figure); }
      cut.figure.position.set(sh.actor.from[0], 0, sh.actor.from[1]);
    }
    cut.moveObj = null;
    if (sh.move) { const o = r.hs[sh.move.hid]; cut.moved.push([o, o.position.clone(), undefined]); cut.moveObj = o; cut.moveFrom = o.position.clone(); }
    cut.torch = !!sh.torch; cut.ghost = sh.ghost ? sh.ghost[0] : 0;
    const look = Array.isArray(sh.look[0]) ? sh.look : [sh.look, sh.look], fov = sh.fov || baseFov();
    const from = camPose(sh.cam[0], look[0], fov + 4), to = camPose(sh.cam[1], look[1], fov);
    Object.assign(player, { x: sh.cam[1][0], z: sh.cam[1][2] }); view.snap = true;
    cut.shot = sh; cut.t0 = performance.now(); setCutText(sh);
    const run = runCine(from, to, sh.dur, ease.inOut);
    applyCine(); fade.classList.remove("on");
    await Promise.race([run, skipP]);
    if (cut.skipped) break;
    fade.classList.add("on"); await Promise.race([sleep(600), skipP]);
  }
  // 收尾：清掉剪影、還原搬動過的物件，交回給遊戲
  fade.classList.add("on");
  stopCine(); hold = null; holdKind = null;
  if (cut.figure && cut.ownFigure) cut.figure.removeFromParent();
  for (const [o, p, ry] of cut.moved) { o.position.copy(p); if (ry !== undefined) o.rotation.y = ry; }
  for (const r of Object.values(built)) for (const o of Object.values(r.hs)) if (o.userData.glint) o.userData.glint.visible = true;
  $c(".cut-sub").classList.remove("show");
  cut = null; ghostWas = 0; fx.red = 0; fx.ca = fxBase.ca; fx.grain = fxBase.grain;
  roomId = null; // 讓遊戲重新載入房間與站位
  document.body.classList.remove("in-cutscene"); stage.classList.remove("cinematic"); resize();
  busy = false;
  setTimeout(() => { fade.classList.remove("on"); cutUI.classList.remove("on"); }, 350);
}

// ---------------------------------------------------------------- 每格更新
const clock = new THREE.Clock();
let paused = false;
const motion = { vx: 0, vz: 0, turn: 0, lookYaw: 0, lookPitch: 0, t: 0 };
const perf = { n: 0, sum: 0 };
function frame_(t) {
  const dt = Math.min(clock.getDelta(), .05), time = clock.elapsedTime;
  // 有視窗（謎題、卷宗、法庭）蓋住或分頁在背景時暫停，省電
  const ov = $("overlay"), covered = (!ov.classList.contains("hidden") && !ov.classList.contains("see3d")) || !$("title-screen").classList.contains("hidden") || document.hidden;
  if (!current || covered) { paused = true; perf.n = 0; perf.sum = 0; return; }
  // 自動降解析度：連續一秒平均低於約 45 fps 就把解析度調低一階，避免畫面一頓一頓（看起來像在抖）
  if (!cine) { perf.sum += dt; if (++perf.n >= 60) { const avg = perf.sum / perf.n; perf.n = 0; perf.sum = 0; if (avg > 1 / 45 && curPR > minPR) { curPR = Math.max(minPR, curPR - .25); renderer.setPixelRatio(curPR); resize(); } } }
  paused = false;
  let fwd = 0, side = 0, turn = 0;
  if (keys.has("w") || keys.has("arrowup")) fwd += 1;
  if (keys.has("s") || keys.has("arrowdown")) fwd -= 1;
  if (keys.has("a")) side -= 1;
  if (keys.has("d")) side += 1;
  if (keys.has("arrowleft")) turn += 1;
  if (keys.has("arrowright")) turn -= 1;
  fwd += -stick.y; side += stick.x;
  // 慣性：轉向與走路都有加減速，起步、停下比較自然
  motion.turn += ((busy ? 0 : turn * 1.8) - motion.turn) * Math.min(1, dt * 9);
  player.yaw += motion.turn * dt;
  if (!drag && (Math.abs(motion.lookYaw) > .002 || Math.abs(motion.lookPitch) > .002)) {
    player.yaw += motion.lookYaw * dt; player.pitch = Math.max(-1.1, Math.min(1.0, player.pitch + motion.lookPitch * dt));
    const k = Math.exp(-dt * 7); motion.lookYaw *= k; motion.lookPitch *= k;
  }
  const speed = 2.4;
  let mx = 0, mz = 0;
  const sn = Math.sin(player.yaw), cs = Math.cos(player.yaw);
  const tvx = busy ? 0 : (-sn * fwd + cs * side) * speed, tvz = busy ? 0 : (-cs * fwd - sn * side) * speed;
  const acc = Math.min(1, dt * ((fwd || side) ? 7 : 10));
  motion.vx += (tvx - motion.vx) * acc; motion.vz += (tvz - motion.vz) * acc;
  if (autoWalk && !fwd && !side) { motion.vx = motion.vz = 0; }
  if (!busy && (fwd || side || Math.hypot(motion.vx, motion.vz) > .05)) {
    mx = motion.vx * dt; mz = motion.vz * dt; if (fwd || side) autoWalk = null;
  } else if (!busy && autoWalk) {
    const dx = autoWalk.x - player.x, dz = autoWalk.z - player.z, d = Math.hypot(dx, dz);
    if (d < .08) { const then = autoWalk.then; autoWalk = null; then && then(); }
    else {
      const step = Math.min(d, speed * 1.1 * dt), ux = dx / d, uz = dz / d;
      // 擋路時沿著障礙物繞過去（固定往同一側轉，避免左右抖）
      const tryDir = (ang) => { const c = Math.cos(ang), sn = Math.sin(ang), vx = ux * c - uz * sn, vz = ux * sn + uz * c; const [nx, nz] = collide(player.x + vx * step, player.z + vz * step); return [nx - player.x, nz - player.z]; };
      let [ax, az] = tryDir(0);
      if (Math.hypot(ax, az) < step * .5) {
        if (!autoWalk.side) { const p1 = tryDir(1.1), p2 = tryDir(-1.1); autoWalk.side = Math.hypot(...p1) >= Math.hypot(...p2) ? 1 : -1; }
        for (const ang of [.6, 1.1, 1.57]) { const r2 = tryDir(ang * autoWalk.side); if (Math.hypot(...r2) > step * .5) { [ax, az] = r2; break; } }
      } else autoWalk.side = 0;
      mx = ax; mz = az;
      autoWalk.t = (autoWalk.t || 0) + dt; if (autoWalk.t > 7) { const then = autoWalk.then; autoWalk = null; then && then(); mx = mz = 0; }
      if (d > .4) { const target = Math.atan2(-dx, -dz); let diff = target - player.yaw; diff = Math.atan2(Math.sin(diff), Math.cos(diff)); player.yaw += diff * Math.min(1, dt * 4); } }
  }
  if (mx || mz) {
    const before = [player.x, player.z];
    [player.x, player.z] = collide(player.x + mx, player.z + mz);
    if (autoWalk && Math.hypot(player.x - before[0], player.z - before[1]) < 1e-4) { const then = autoWalk.then; autoWalk = null; then && then(); } // 被擋住就停在原地
  }
  const moved = Math.hypot(mx, mz);
  view.bob += (((moved && !reduced) ? 1 : 0) - view.bob) * Math.min(1, dt * 6); // 晃動幅度淡入淡出，不會突然跳
  view.phase += moved * 4.2; // 依走過的距離推進步伐，不看時鐘
  const bob = Math.sin(view.phase) * .01 * view.bob;
  if (mx || mz) { stepAcc += Math.hypot(mx, mz); if (stepAcc > .75) { stepAcc = 0; window.dispatchEvent(new Event("world-step")); } }
  if (!applyCine()) {
    if (view.snap) { Object.assign(view, { x: player.x, z: player.z, yaw: player.yaw, pitch: player.pitch, snap: false }); }
    const kp = 1 - Math.exp(-dt * 22), kr = 1 - Math.exp(-dt * 26);
    view.x += (player.x - view.x) * kp; view.z += (player.z - view.z) * kp;
    view.yaw = lerpAngle(view.yaw, player.yaw, kr); view.pitch += (player.pitch - view.pitch) * kr;
    if (hold) { camera.position.set(hold.x, hold.y, hold.z); camera.rotation.set(hold.pitch, hold.yaw, 0, "YXZ"); }
    else { camera.position.set(view.x, player.eye + bob, view.z); camera.rotation.set(view.pitch, view.yaw, 0, "YXZ"); }
  } else view.snap = true;
  if (!cut) { fx.flash = fx.flash > .002 ? fx.flash * Math.exp(-dt * 5) : 0; if (roomId !== "gallery") fx.red = fx.red > .002 ? fx.red * Math.exp(-dt * 3) : 0; }
  if (shake > .0005) { camera.position.y += Math.sin(time * 31) * shake; camera.rotation.z += Math.sin(time * 23) * shake; shake *= Math.exp(-dt * 6); }
  updateFlyers(dt); updateTorch(dt);
  for (const fn of current.ticks) fn(time, dt);
  if (cut) updateCut(time, dt);
  for (const o of active.keys()) if (o.userData.glint) { const g = o.userData.glint; const s = .26 + Math.sin(time * 3 + o.id) * .08; g.scale.set(s, s, 1); g.material.opacity = .6 + Math.sin(time * 3 + o.id) * .35; }
  renderFrame(time);
}
renderer.setAnimationLoop(frame_);

// ---------------------------------------------------------------- 給 game.js 用的介面
function build(id) {
  if (!built[id]) {
    built[id] = ROOMS[id]();
    try { PROPS[id]?.(built[id]); } catch (e) { console.warn("[world] 擺設失敗", id, e); }
    // 環境光統一加強，讓牆面與地板在暗色調中仍看得清楚
    built[id].group.traverse((o) => { if (o.isHemisphereLight) o.intensity *= 2.6; });
  }
  return built[id];
}
window.WORLD = {
  // 換房間或刷新可互動物件。list：[{ id, label, act }]（只有目前看得到的熱區）。from：從哪個房間來（決定站位）
  show(id, list, from) {
    const r = build(id);
    if (roomId !== id) {
      if (current) scene.remove(current.group);
      current = r; roomId = id; scene.add(r.group);
      scene.fog = new THREE.FogExp2(r.fog[0], r.fog[1]); scene.background = new THREE.Color(r.fog[0]);
      fxBase.exposure = fx.exposure = r.exposure || 2.7; // 每個房間各自的亮度
      // 第一次進房間時，把房間本身拍成環景當反射圖：大理石地板、玻璃、黃銅就會映出燈光與畫作
      if (!r.env) { const fog = scene.fog; scene.fog = null; r.env = pmrem.fromScene(scene, .03, .1, 40).texture; scene.fog = fog; }
      scene.environment = r.env; scene.environmentIntensity = .9;
      const sp = r.spawn[from] || r.spawn.default;
      Object.assign(player, { x: sp[0], z: sp[1], yaw: sp[2] ?? 0, pitch: -.05 }); view.snap = true;
      // 鏡頭直接放到站位：過場或結局頁之後回到法庭時，不會從上一個鏡頭的位置飛過來
      stopCine(); camera.position.set(player.x, player.eye, player.z); camera.rotation.set(player.pitch, player.yaw, 0, "YXZ");
      autoWalk = null; hold = null; holdKind = null; Object.assign(motion, { vx: 0, vz: 0, turn: 0, lookYaw: 0, lookPitch: 0 }); setHover(null); label.classList.add("hidden");
      help.classList.remove("fade"); void help.offsetWidth; help.classList.add("fade");
    }
    active.clear();
    for (const [hid, obj] of Object.entries(r.hs)) obj.visible = false;
    for (const h of list) { const obj = r.hs[h.id]; if (!obj) { console.warn("[world] 沒有對應的 3D 物件：", id, h.id); continue; } obj.visible = true; active.set(obj, h); }
    // 牆上的門與畫框即使不可互動也要看得到（例如已撿走的道具才隱藏）
    for (const [hid, obj] of Object.entries(r.hs)) if (!obj.visible && !obj.userData.glint) obj.visible = true;
  },
  setBusy(v) { busy = v; if (v) { autoWalk = null; keys.clear(); } },
  leave, enter, cutscene, courtCall, courtView, punch, emote,
  // 測試用：目前站位、可互動物件、把某個熱區物件投影到畫面座標
  debug: {
    get pr() { return curPR; },
    get player() { return { ...player }; },
    // 法庭：證人位置與路線進度、鏡頭此刻的位置、是否正在運鏡／定格
    get figs() { const r = built.courtroom; if (!r) return null; const o = {}; for (const [id, f] of Object.entries(r.figs)) o[id] = { x: f.position.x, z: f.position.z, s: f.userData.s ?? null, goal: f.userData.goal ?? null, len: f.userData.route?.len ?? null }; return o; },
    get cam() { return { ...camNow(), cine: !!cine, hold: holdKind }; }, get room() { return roomId; }, get walking() { return autoWalk && { x: autoWalk.x, z: autoWalk.z }; }, get busy() { return busy; },
    screenOf(hid) { const o = current?.hs[hid]; if (!o) return null; const p = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).project(camera), r = renderer.domElement.getBoundingClientRect(); return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height, front: p.z < 1 }; },
    activate(hid) { const o = current?.hs[hid]; if (o && active.has(o)) { lastActivated = o; active.get(o).act(); return true; } return false; },
    teleport(x, z, yaw = player.yaw, pitch = player.pitch) { Object.assign(player, { x, z, yaw, pitch }); view.snap = true; },
    render() { frame_(); },
    where(id) { const r = build(id); r.group.updateMatrixWorld(true); const out = { room: r.room, obs: r.obs.map((o) => o.map((v) => +v.toFixed(2))), spawn: r.spawn }; for (const [k, o] of Object.entries(r.hs)) { const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()); out[k] = [+c.x.toFixed(2), +c.y.toFixed(2), +c.z.toFixed(2)]; } return out; },
  },
};
resize();
window.dispatchEvent(new Event("world-ready"));
// 預熱：閒置時先把還沒去過的房間建好、編譯著色器、拍好反射圖，第一次走進去就不會卡一下
(function prewarm() {
  const queue = ["security", "gallery", "basement", "loading_dock", "restoration", "curator_office", "courtroom"];
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
  function next() {
    const id = queue.find((q) => !built[q] || !built[q].env);
    if (!id) return;
    if (!current || busy || cine || cut) return setTimeout(next, 1500);
    idle(() => {
      try {
        const r = build(id);
        if (r !== current && !r.env) {
          const tmp = new THREE.Scene(); tmp.add(r.group);
          r.env = pmrem.fromScene(tmp, .03, .1, 40).texture;
          tmp.environment = r.env; renderer.compile(tmp, camera);
          tmp.remove(r.group);
        }
      } catch (e) { console.warn("[world] 預熱失敗", id, e); queue.splice(queue.indexOf(id), 1); }
      setTimeout(next, 1200);
    });
  }
  setTimeout(next, 4000);
})();
