/* 霧港館的第六個人｜3D 版（v3）的 3D 世界
 * 只負責「看得見、走得到、點得到」：六個房間的建模、燈光、第一人稱移動與點選。
 * 每個可互動物件對應 v2 的一個熱區 id；點到物件就呼叫 game.js 傳進來的動作，案件判定完全沿用 v2。
 */
import * as THREE from "../v2/fx3d/vendor/three.module.min.js";
import { assets, loadGallery, loadRoom, cloneRig, assemble, makeMirror, patch, lampProxies } from "./blender_rooms.js";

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
    bloom: { value: 0 }, ca: { value: 0 }, vignette: { value: 0 }, grain: { value: 0 }, exposure: { value: 1 }, red: { value: 0 }, flash: { value: 0 }, agx: { value: 0 } },
  fragmentShader: `uniform sampler2D tScene, tB1, tB2; uniform vec2 res; uniform float time, bloom, ca, vignette, grain, exposure, red, flash, agx; varying vec2 vUv;
  vec3 RRT(vec3 v){ vec3 a = v*(v+.0245786)-.000090537; vec3 b = v*(.983729*v+.4329510)+.238081; return a/b; }
  vec3 aces(vec3 c){ const mat3 I = mat3(vec3(.59719,.07600,.02840),vec3(.35458,.90834,.13383),vec3(.04823,.01566,.83777));
    const mat3 O = mat3(vec3(1.60475,-.10208,-.00327),vec3(-.53108,1.10813,-.07276),vec3(-.07367,-.00605,1.07602));
    c *= 1. / .6; c = O * RRT(I * c); return clamp(c, 0., 1.); }
  // AgX：亮部不死白、暗部不死黑，接近電影底片
  vec3 agxMap(vec3 c){
    const mat3 I = mat3(vec3(.856627153315983,.137318972929847,.11189821299995),vec3(.0951212405381588,.761241990602591,.0767994186031903),vec3(.0482516061458583,.101439036467562,.811302368396859));
    const mat3 O = mat3(vec3(1.1271005818144368,-.1413297634984383,-.14132976349843826),vec3(-.11060664309660323,1.157823702216272,-.11060664309660294),vec3(-.016493938717834573,-.016493938717834257,1.2519364065950405));
    const mat3 to = mat3(vec3(.6274,.0691,.0164),vec3(.3293,.9195,.0880),vec3(.0433,.0113,.8956)), from = mat3(vec3(1.6605,-.1246,-.0182),vec3(-.5876,1.1329,-.1006),vec3(-.0728,-.0083,1.1187));
    c = I * (to * c); c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0., 1.);
    vec3 x2 = c*c, x4 = x2*x2; c = 15.5*x4*x2 - 40.14*x4*c + 31.96*x4 - 6.868*x2*c + .4298*x2 + .1191*c - .00232;
    float l = dot(c, vec3(.2126,.7152,.0722)); c = pow(max(c, 0.), vec3(1.22)); c = l + (c - l) * 1.0; // 中高反差
    c = O * c; c = pow(max(c, 0.), vec3(2.2)); return clamp(from * c, 0., 1.); }
  vec3 srgb(vec3 c){ return mix(c * 12.92, pow(c, vec3(1. / 2.4)) * 1.055 - .055, step(vec3(.0031308), c)); }
  float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main(){
    vec2 d = vUv - .5; float r = length(d);
    vec2 off = d * r * ca * 6.;
    vec3 c = vec3(texture2D(tScene, vUv + off).r, texture2D(tScene, vUv).g, texture2D(tScene, vUv - off).b);
    c += (texture2D(tB1, vUv).rgb * .7 + texture2D(tB2, vUv).rgb * .9) * bloom;
    c = agx > .5 ? agxMap(c * exposure) : aces(c * exposure);
    c = mix(c, c * vec3(1.25, .55, .5), red);
    c += flash;
    c *= mix(1., smoothstep(.85, .2, r), vignette);
    c += (hash(vUv * res + fract(floor(time * 24.) * .137)) - .5) * grain;
    gl_FragColor = vec4(srgb(clamp(c, 0., 1.)), 1.); }` });
function pass(mat, target) { quad.material = mat; renderer.setRenderTarget(target); renderer.render(ppScene, ppCam); }
const mirror = makeMirror(coarse || new URLSearchParams(location.search).has("nomirror") ? 0 : .6); // 展廳地板倒影
function renderFrame(time) {
  if (current?.mirrored) mirror.render(renderer, scene, camera, PP_ON ? rtScene.width : renderer.domElement.width, PP_ON ? rtScene.height : renderer.domElement.height);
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
  u.exposure.value = fx.exposure; u.red.value = fx.red; u.flash.value = fx.flash; u.agx.value = fx.agx || 0;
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
    card = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, alphaTest: .45, side: THREE.DoubleSide, roughness: .9, emissive: look.glow ? 0xffffff : 0, emissiveMap: look.glow ? tex : null, emissiveIntensity: look.glow || 0 }));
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

// ---------------------------------------------------------------- 手繪角色的立體模型（Blender 由原畫輪廓充氣成形，正面投影原畫）
const box3 = (g, w, h, d, m) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.receiveShadow = true; g.add(o); return o; };
function reliefPerson(src, box) {
  const g = new THREE.Group(), body = new THREE.Group(); body.add(src); g.add(body);
  src.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true; const m = o.material; m.map.anisotropy = 8;
    m.emissive.setHex(0xffffff); m.emissiveMap = m.map; m.emissiveIntensity = .1; m.roughness = .8; m.metalness = 0; patch(m, box); m.envMapIntensity = .7;
  });
  const hitM = new THREE.Mesh(new THREE.CylinderGeometry(.35, .35, 1.7, 8), new THREE.MeshBasicMaterial({ visible: false })); hitM.position.y = .85; g.add(hitM);
  let yaw = null;
  g.userData.tick = (t) => {
    const w = Math.atan2(camera.position.x - g.position.x, camera.position.z - g.position.z) - g.rotation.y; // 正面朝向玩家，側面沒有畫
    yaw = yaw === null ? w : yaw + Math.atan2(Math.sin(w - yaw), Math.cos(w - yaw)) * .12;
    body.rotation.set(0, yaw + Math.sin(t * .55) * .025, Math.sin(t * .7) * .006); body.scale.set(1, 1 + Math.sin(t * 1.6) * .003, 1 + Math.sin(t * 1.6) * .012);
  };
  return g;
}

// ---------------------------------------------------------------- 有骨架的 3D 角色（站立呼吸、走路、轉頭看玩家）
const STRIDE = 1.25 / 1.1667; // 走路動作原本的速度（公尺／秒），用來讓腳步跟移動速度對上
function rigPerson(gltf, box) {
  const g = new THREE.Group(), body = cloneRig(gltf.scene), bones = {}, face = {}, jaws = []; g.add(body); g.userData.rigged = true;
  body.traverse((o) => {
    if (o.isBone) bones[o.name.replace(/\W/g, "")] = o;
    if (!o.isSkinnedMesh) return;
    o.castShadow = true; o.frustumCulled = false; o.raycast = () => {};
    const fx = /^(mouth|eyes)/.exec(o.name)?.[1], m = o.material; if (o.morphTargetInfluences?.length) jaws.push(o);
    if (fx) { face[fx] = o; o.visible = false; o.castShadow = false; o.renderOrder = 2; m.map = m.map.clone(); m.transparent = true; m.depthWrite = false; m.polygonOffset = true; m.polygonOffsetFactor = m.polygonOffsetUnits = -4; } // 嘴型、眨眼的薄片
    m.map.anisotropy = 8; m.metalness = 0; m.roughness = .8; m.emissive.setHex(0xffffff); m.emissiveMap = m.map; m.emissiveIntensity = .22; patch(m, box); m.envMapIntensity = .8;
  });
  const hit = new THREE.Mesh(new THREE.CylinderGeometry(.35, .35, 1.75, 8), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = .87; g.add(hit);
  const mixer = new THREE.AnimationMixer(body), act = (n) => { const a = mixer.clipAction(gltf.animations.find((c) => c.name.startsWith(n))); a.play(); return a; }, idle = act("idle"), walk = act("walk");
  idle.time = Math.random() * 4; walk.setEffectiveWeight(0);
  let t0 = null, w = 0, look = 0; const rest = {}, last = new THREE.Vector3(), q = new THREE.Quaternion(), pq = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
  const VIS = [0, 1, 2, 1, 3, 4, 0, 2, 1], OPEN = [.25, .6, 1, .5, .2]; // 微開、半開、張大、圓嘴、露齒
  let talk = null, jaw = 0, blinkT = null, said = "";
  g.userData.say = (text) => { if (text === said && talk) return; said = text; talk = text ? { text: [...text].slice(0, 90).join(""), t: -.15 } : null; };
  g.userData.tick = (t, px, pz) => {
    const dt = t0 === null ? .016 : Math.min(.1, Math.max(.001, t - t0)); if (t0 === null) last.copy(g.position); t0 = t;
    const v = Math.min(2.5, Math.hypot(g.position.x - last.x, g.position.z - last.z) / dt); last.copy(g.position);
    w += ((v > .15 ? 1 : 0) - w) * Math.min(1, dt * 8); walk.setEffectiveWeight(w); idle.setEffectiveWeight(1 - w); if (v > .15) walk.setEffectiveTimeScale(v / STRIDE);
    for (const n in rest) bones[n].quaternion.copy(rest[n]); // 先還原上一格的轉頭，否則會一直累加
    mixer.update(dt);
    // 眨眼：半閉→全閉→半閉
    if (blinkT === null || t > blinkT + .17) blinkT = t + rnd(2, 5.5); const bk = t - blinkT;
    if (face.eyes) { face.eyes.visible = bk >= 0; if (bk >= 0) face.eyes.material.map.offset.x = bk > .045 && bk < .12 ? .5 : 0; }
    // 說話：依台詞一個字一個嘴型，標點停頓；人還在走路就先等他站定
    let open = 0;
    if (talk && w < .4 && !g.userData.path?.length) {
      talk.t += dt; const i = Math.max(0, Math.floor(talk.t / .125)), ch = talk.text[i];
      if (ch === undefined) { talk = null; } else if (!/[\s，。、！？!?…—「」『』：；,.]/.test(ch) && !(talk.t % .125 > .1 && i % 3 === 2)) { const s = VIS[(ch.charCodeAt(0) * 7 + i * 3) % VIS.length]; open = OPEN[s]; if (face.mouth) { face.mouth.material.map.offset.x = s / 5; face.mouth.visible = true; } }
    }
    if (!open && face.mouth) face.mouth.visible = false;
    jaw += (open - jaw) * Math.min(1, dt * 22); for (const o of jaws) o.morphTargetInfluences[0] = jaw;
    const dx = px - g.position.x, dz = pz - g.position.z, a = Math.atan2(dx, dz) - g.rotation.y, d = Math.atan2(Math.sin(a), Math.cos(a)); // 頭轉向玩家，太後面就不硬轉
    look += ((w < .3 && Math.hypot(dx, dz) < 6 && Math.abs(d) < 1.9 ? Math.max(-.85, Math.min(.85, d)) : 0) - look) * Math.min(1, dt * 4);
    for (const n of ["neck01", "head"]) { const b = bones[n]; if (!b) continue; (rest[n] ||= new THREE.Quaternion()).copy(b.quaternion); b.parent.getWorldQuaternion(pq); q.setFromAxisAngle(UP, look * .5); b.quaternion.premultiply(q.premultiply(pq.clone().invert()).multiply(pq)); b.updateMatrixWorld(true); }
  };
  return g;
}

function grp(g, x, z, ry = 0, y = 0) { const o = new THREE.Group(); o.position.set(x, y, z); o.rotation.y = ry; g.add(o); return o; }

// ---------------------------------------------------------------- Blender 房間的共用骨架
const HIDDEN = new THREE.MeshBasicMaterial({ visible: false });
function bakedRoom(asset, { W, D, H, lamps = [], probeAt = [0, 1.6, 0], ...rest }) {
  const room = { W, D, H }, box = { min: new THREE.Vector3(-W / 2, 0, -D / 2), max: new THREE.Vector3(W / 2, H, D / 2), center: new THREE.Vector3(...probeAt) };
  const { group: g, hs, baked, glow, mirrored } = assemble(assets[asset], box, mirror), ticks = [], hideOnProbe = [];
  const floor = plane(W, D, HIDDEN, g); floor.rotation.x = -Math.PI / 2; floor.name = "floor"; // 點地板走路用
  const proxies = lampProxies(lamps); g.add(proxies);
  const door = (id, w, h, x, z, ry) => { const o = new THREE.Group(), m = plane(w, h, HIDDEN, o); m.position.y = h / 2; o.position.set(x, 0, z); o.rotation.y = ry; g.add(o); hs[id] = o; }; // 門：看不見的點擊面
  const print = (map, w, h, glowK = .12) => plane(w, h, patch(M({ map, roughness: .75, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: glowK }), box)); // 印刷面：紙張、標示
  const stick = (id, m, pos, rot = [0, 0, 0]) => { m.position.set(...pos); m.rotation.set(...rot); g.add(m); if (id) { g.updateMatrixWorld(true); hs[id].attach(m); } return m; };
  const sign = (text, x, y, z, ry, { w = .62, h = .2, bg = "#0f1418", fg = "#e2c48c", glowK = .35 } = {}) => { const o = grp(g, x, z, ry, y); box3(o, w, h, .015, patch(M({ color: 0x2a2e31, metalness: .8, roughness: .4 }), box)); const t = print(T.sign(text, bg, fg, 512, Math.round(512 * h / w)), w - .02, h - .02, glowK); t.position.z = .009; o.add(t); };
  const dim = (k) => { for (const m of baked) m.lightMapIntensity = m.userData.lm0 * k; }; // 整間燈光一起變化
  return { r: { room, group: g, hs, obs: [], ticks, box, mirrored, exposure: 1.75, bloom: .22, agx: 1, probe: probeAt, onProbe: (on) => { proxies.visible = on; for (const o of hideOnProbe) o.visible = !on; }, ...rest }, g, hs, ticks, box, baked, glow, door, print, stick, sign, dim, hideOnProbe };
}
const WARM = [1, .74, .47], COOL = [.86, .94, 1];

// ---------------------------------------------------------------- 六個房間
// 每個房間回傳：group、可互動物件 hs（id → Object3D）、障礙物 obs（[x0,z0,x1,z1]）、spawn（從哪個房間來 → 站位）
const ROOMS = {
  // B 展廳：Blender 模型＋烘焙光影（blender_rooms.js）
  gallery() {
    const room = { W: 12, D: 10, H: 5 }, box = { min: new THREE.Vector3(-6, 0, -5), max: new THREE.Vector3(6, 5, 5), center: new THREE.Vector3(0, 1.7, 0) };
    const { group: g, hs, baked, glow, mirrored } = assemble(assets.gallery, box, mirror), obs = [], ticks = [];
    const floor = plane(12, 10, new THREE.MeshBasicMaterial({ visible: false }), g); floor.rotation.x = -Math.PI / 2; floor.name = "floor"; // 點地板走路用
    const hit = (w, h, x, y, z, ry) => { const o = new THREE.Group(), m = plane(w, h, new THREE.MeshBasicMaterial({ visible: false }), o); m.position.y = y; o.position.set(x, 0, z); o.rotation.y = ry; g.add(o); return o; };
    hs.toSecurity = hit(1.8, 3.7, 5.95, 1.85, 2.2, -Math.PI / 2); hs.toOffice = hit(2, 3.8, -5.95, 1.9, .5, Math.PI / 2);
    glinting(hs.keyring); hs.keyring.userData.glint.position.y = .1;
    // 銅牌指標
    const plaque = (text, x, y, z, ry) => { const o = grp(g, x, z, ry, y); box3(o, .62, .2, .015, patch(M({ color: 0x9a7436, metalness: 1, roughness: .32 }), box)); const t = plane(.6, .18, patch(M({ map: T.sign(text, "#0f1418", "#e2c48c", 512, 154), roughness: .45, metalness: .2, emissive: 0xffffff, emissiveMap: T.sign(text, "#0f1418", "#e2c48c", 512, 154), emissiveIntensity: .22 }), box), o); t.position.z = .009; };
    plaque("樓梯 ↓ 1F 中控區", 5.955, 1.62, 3.74, -Math.PI / 2); plaque("← 策展人辦公室", -5.955, 1.62, -1.12, Math.PI / 2);
    // 玻璃裡的第六個人：逆光的側臉剪影
    const ghost = plane(1.044, 1.435, new THREE.MeshBasicMaterial({ map: imgTex("v4/tex/ghost_silhouette.png"), transparent: true, opacity: 0, depthWrite: false, toneMapped: false }), g);
    ghost.position.set(.42, 1.98, -4.93); ghost.castShadow = ghost.receiveShadow = false; ghost.raycast = () => {};
    const glass = plane(3.42, 2.32, patch(new THREE.MeshStandardMaterial({ color: 0x05070a, roughness: .04, transparent: true, opacity: .06, depthWrite: false, envMapIntensity: 1.4 }), box), g); glass.position.set(0, 2.35, -4.925); glass.raycast = () => {}; glass.renderOrder = 4;
    const side = spot(0x9ab4ff, 0, [5.5, 3.2, -1], [0, 2.3, -5], .35, .7); g.add(side, side.target); // 18:42 的側光
    const motes = dust(160, 0, -3.6, 1.6, 1, .5, 4.4); g.add(motes);
    // 周伯：手繪立體模型，站在西南角的投射燈下
    const zhou = reliefPerson(assets.zhou, box); zhou.position.set(-4.2, 0, 3.1); zhou.rotation.y = 2.4; g.add(zhou); hs.npcZhou = zhou;
    const zl = spot(0xffdcb4, 60, [-3.1, 4.6, 1.7], [-4.2, 1.0, 3.1], .34, .8, true); zl.shadow.camera.near = 1; zl.shadow.camera.far = 7; zl.shadow.radius = 5; g.add(zl, zl.target);
    const rim = spot(0x8fb0ff, 16, [-5.6, 3.4, 4.7], [-4.2, 1.3, 3.1], .4, .8); g.add(rim, rim.target);
    obs.push([-2.4, -5, 2.4, -3.12], [1.05, -.92, 3.35, -.28], [-5.08, -1.98, -4.12, -1.02], [3.92, -3.88, 4.88, -2.92], [-2.9, 1.3, -2.3, 1.9], [-4.55, 2.75, -3.85, 3.45], [4.9, 3.9, 5.7, 4.7], [-5.7, -4.7, -4.9, -3.9], [4.95, -4.8, 5.75, -4]);
    ticks.push((t) => zhou.userData.tick(t, player.x, player.z));
    const warm = [1, .74, .47], lamps = lampProxies([
      ...[-2.4, -1.2, -.42, .42, 1.2, 2.4].map((x) => ({ p: [x, 4.5, -3.35], s: [.14, .1, .14], c: warm, e: 60 })),
      ...[[-4.65, 4.72, 3], [-4.65, 4.72, -3], [4.65, 4.72, -2.6], [3.4, 4.72, 3.65], [0, 4.72, 3.65], [-3.4, 4.72, 3.65], [-2.6, 4.7, .2], [2.2, 4.7, .5]].map((p) => ({ p, s: [.16, .1, .16], c: warm, e: 55 })),
      { p: [0, 3.9, -4.6], s: [2.1, .05, .05], c: warm, e: 26 }, { p: [-7.3, 2.9, .5], s: [.4, .4, .4], c: warm, e: 14 }, { p: [7.2, 2.6, 2.2], s: [.4, .4, .4], c: warm, e: 12 },
    ]); g.add(lamps);
    let last = -1; const glow0 = Object.fromEntries(Object.entries(glow).map(([k, m]) => [k, m.emissiveIntensity]));
    ticks.push((t) => {
      motes.userData.tick(t);
      const c = (t - 10) % 40; let a = t < 10 || c > 8 ? 0 : c < 2.5 ? c / 2.5 : c < 5.5 ? 1 : 1 - (c - 5.5) / 2.5;
      if (cut) a = cut.ghost; // 過場動畫自己控制人影
      ghost.material.opacity = a * .9; side.intensity = a * 30; ghostEvent(a);
      if (a !== last) { last = a; for (const m of baked) m.lightMapIntensity = m.userData.lm0 * (1 - a * .45); for (const k of ["glow_warm", "glow_cool"]) if (glow[k]) glow[k].emissiveIntensity = glow0[k] * (1 - a * .6); } // 主燈變暗，換側光
    });
    return { room, group: g, hs, obs, ticks, box, mirrored, fog: [0x0a0d12, .006], exposure: 1.75, bloom: .2, agx: 1, probe: [0, 1.7, 0], onProbe: (on) => { ghost.visible = !on; zhou.visible = !on; lamps.visible = on; if (glow.skyglass) glow.skyglass.emissiveIntensity = on ? 4 : glow0.skyglass; }, spawn: { default: [0, 3.4, 0], security: [4.6, 2.2, .6], curator_office: [-4.6, .5, -.7] } };
  },

  // 1F 中控區
  security() {
    const k = bakedRoom("security", { W: 9, D: 8, H: 3.2, fog: [0x0a0e10, .006], lamps: [[-2.4, -2.2], [1.2, -1.6], [2.6, 1.6], [-2, 1.6]].map(([x, z]) => ({ p: [x, 3.08, z], s: [1.4, .04, .14], c: COOL, e: 9 })), spawn: { default: [0, 2.6, 0], gallery: [3.4, .3, .8], basement: [-1.6, 2.9, 0], loading_dock: [-3.4, .2, -.6] } });
    const { r, hs, ticks, door, print, stick, sign, dim, glow } = k;
    door("toDock", 1.3, 2.3, -4.44, .2, Math.PI / 2); door("toB1", 1.5, 2.4, -1.6, 3.96, Math.PI); door("toGallery", 1.6, 2.5, 4.46, .3, -Math.PI / 2);
    sign("← 西側裝卸區", -4.48, 2.62, .2, Math.PI / 2); sign("樓梯 ↓ B1 器材室", -1.6, 2.68, 3.98, Math.PI, { w: .8 }); sign("樓梯 ↑ 2F 展廳", 4.48, 2.78, .3, -Math.PI / 2, { w: .8 });
    stick("alarm", print(T.panel(), .68, 1.02, .55), [2.7, 1.55, -3.893]);
    r.obs.push([-3.95, -4, -1.45, -2.95], [-2.9, -2.8, -2.2, -2.1], [3.8, -2.95, 4.5, -1.2], [4, 3.2, 4.5, 3.65], [-4.45, 3.1, -3.65, 3.95], [-4.5, 1.1, -3.95, 2.85], [1.8, 2.75, 3.4, 3.25]);
    ticks.push((t) => { dim(Math.sin(t * 37) > .988 ? .9 : 1); if (glow.beacon) glow.beacon.emissiveIntensity = 2 + Math.sin(t * 4) * 1.6; }); // 日光燈微閃、警示燈慢慢呼吸
    return r;
  },

  // B1 器材室
  basement() {
    const k = bakedRoom("basement", { W: 10, D: 8, H: 3, fog: [0x0b0d0c, .012], exposure: 2.4, lamps: [[-.5, .5], [3.3, 1.6], [-3.4, .4]].map(([x, z]) => ({ p: [x, 2.56, z], s: [.2, .06, .2], c: WARM, e: 40 })), spawn: { default: [0, 2.6, 0], security: [-1.2, -2.6, -1.9], restoration: [3.6, .8, .64] } });
    const { r, g, hs, ticks, door, print, stick, sign, dim, glow } = k;
    door("toSecurity", 1.4, 2.3, -1.2, -3.96, 0); door("toRestoration", 1.5, 2.4, 4.96, .8, -Math.PI / 2);
    sign("EXIT ↑ 1F", -1.2, 2.62, -3.915, 0, { w: .6, h: .22, bg: "#0b3a1a", fg: "#9cffb5", glowK: 1.6 }); sign("走廊 → 修復室 R-07", 4.94, 2.62, .8, -Math.PI / 2, { w: .9 }); sign("B1  器材室", -3.6, 2.0, -3.985, 0, { w: .9, h: .26, bg: "#1a1a1a", fg: "#d8d2c4" });
    for (const s of [-1, 1]) stick("logbook", print(T.paper("logbook" + s, 13, s < 0 ? "勤務簿" : ""), .2, .32, .1), [1.9 + Math.cos(-.2) * s * .135, .9705, -1.6 + Math.sin(.2) * s * .135], [-Math.PI / 2, 0, -.2]);
    glinting(hs.flashlight); glinting(hs.pencil);
    r.obs.push([.55, -2.15, 3.05, -1.05], [1.05, -1, 1.55, -.5], [-3.7, -2.1, -2.1, -1.1], [-2.3, -1, -1.8, -.5], [-4.75, 2.2, -3.2, 3.75], [-4.85, -3.75, -3.4, -2.85], [4, -3.65, 4.8, -2.15], [.4, 3.25, 3.35, 4], [-1, 3.25, -.2, 4], [-4.95, -1.05, -4.1, -.15], [0, -4, .8, -3.2]);
    const motes = dust(40, 1.9, -1.7, 1.3, .7, .9, 2.4); g.add(motes); const g0 = glow.glow_warm?.emissiveIntensity || 0;
    ticks.push((t) => { motes.userData.tick(t); const f = Math.sin(t * 23) > .988 || Math.sin(t * 3.1) > .996 ? .78 : 1; dim(f); if (glow.glow_warm) glow.glow_warm.emissiveIntensity = g0 * f; });
    return r;
  },

  // 1F 西側裝卸區
  loading_dock() {
    const k = bakedRoom("loading_dock", { W: 12, D: 10, H: 5, fog: [0x0b0f12, .01], exposure: 2.4, lamps: [[-2.6, 2.9, -2.3], [2.2, 3.9, -2.6], [3.6, 3.9, 1.8], [-2.6, 3.9, 2.4]].map((p) => ({ p, s: [.4, .06, .4], c: WARM, e: 45 })), spawn: { default: [-4.6, 1.5, -.8], security: [-4.6, 1.5, -.8] } });
    const { r, g, hs, ticks, door, print, stick, sign } = k;
    door("toSecurity", 1.3, 2.3, -5.94, 1.5, Math.PI / 2); sign("中控區 →", -5.98, 2.6, 1.5, Math.PI / 2);
    sign("裝卸區  LOADING DOCK", -2.6, 3.45, -4.93, 0, { w: 1.9, h: .34, bg: "#101416", fg: "#e8c030" });
    stick("manifest", print(T.paper("manifest", 12, "出庫單"), .27, .35, .1), [-2.51, .9275, -2.21], [-Math.PI / 2, 0, .25]);
    r.obs.push([1.45, -3.2, 3.6, -2], [-3.65, -2.8, -1.55, -1.8], [-5.1, -4.3, -4.1, -3.35], [-4.1, -4.6, -3.1, -3.65], [4.5, 2.05, 5.5, 2.95], [3.2, 3.2, 4.6, 4.6], [-2.1, 3.5, -.7, 4.7], [5, 3.3, 5.8, 4.7], [5.3, -1.45, 6, 1.05], [1.3, 3.95, 2.7, 4.8], [.3, 4.05, .95, 4.85], [-6, -2.65, -5.55, -1.1], [-6, -.8, -5.05, .1], [-6, 3.5, -5.3, 4.3]);
    // 阿德：站在恆溫箱前滑手機
    const de = person({ coat: 0x1f2c44, pants: 0x2b2b30, hair: 0x1a1410, h: 1.05, vest: 0xd46a1a, cap: 0x2a3a5a, phone: true, glow: .28, art: "assets/v2/npc_de_full.png" });
    de.position.set(1.3, 0, -1.55); de.rotation.y = .5; g.add(de); hs.npcDe = de; k.hideOnProbe.push(de);
    const deBlock = [.95, -1.9, 1.65, -1.2]; r.obs.push(deBlock);
    const dl = spot(0xffd0a0, 26, [1.9, 4.2, .4], [1.3, .8, -1.55], .32, .9, true); g.add(dl, dl.target);
    // 被說服後（deCrate）走到旁邊，讓出恆溫箱
    ticks.push((t, dt) => {
      de.userData.tick(t, player.x, player.z);
      if (window.__v2?.state?.flags?.deCrate) {
        const tx = 4.4, tz = -1.3, dx = tx - de.position.x, dz = tz - de.position.z, d = Math.hypot(dx, dz);
        if (d > .03) { const st = Math.min(d, (dt || .016) * 1.6); de.position.x += dx / d * st; de.position.z += dz / d * st; de.rotation.y += (Math.atan2(dx, dz) - de.rotation.y) * .1; de.position.y = Math.abs(Math.sin(t * 8)) * .02; }
        else de.position.y = 0;
        deBlock.splice(0, 4, de.position.x - .35, de.position.z - .35, de.position.x + .35, de.position.z + .35); dl.target.position.set(de.position.x, .8, de.position.z);
      }
    });
    const motes = dust(50, -2.6, -2.3, 1.2, 1.2, .3, 2.9); g.add(motes); ticks.push((t) => motes.userData.tick(t));
    return r;
  },

  // B1 修復室 R-07
  restoration() {
    const k = bakedRoom("restoration", { W: 8, D: 7, H: 3.2, fog: [0x090b0d, .008], exposure: 2.15, lamps: [[-2, -1], [-.9, -1], [.9, -1], [2, -1], [-1.4, 1.6], [1.6, 1.6], [2.4, 1.3]].map(([x, z]) => ({ p: [x, 2.95, z], s: [.12, .1, .12], c: WARM, e: 45 })), spawn: { default: [-2.8, 1.8, -.75], basement: [-2.8, 1.8, -.75] } });
    const { r, g, hs, ticks, door, sign, stick, print, glow } = k;
    door("toBasement", 1.3, 2.3, -3.96, 1.8, Math.PI / 2); sign("← 器材室", -3.98, 2.6, 1.8, Math.PI / 2); sign("修復中  請勿觸碰", 1.9, 2.0, -3.485, 0, { w: 1.1, h: .26, bg: "#3a1010", fg: "#f0d0c0" });
    stick("easel", print(T.sign("R-07", "#e8e0cc", "#3a2a1a", 256, 80), .26, .08, .15), [.55, .90, -2.212]);
    glinting(hs.uvtube); const uv = point(0x7a45ff, .5, [-.1, 1.02, -2.1], 2); g.add(uv); const e0 = glow.uvglow?.emissiveIntensity || 0; if (glow.lbox) glow.lbox.emissiveIntensity *= .5;
    r.obs.push([-1.05, -3.1, 1.05, -1.95], [-3.8, -2.15, -2.7, .15], [1.2, -1.75, 1.7, -1.25], [-2.6, -.8, -2.1, -.3], [3.35, -3.25, 4, -1.95], [.55, 2.9, 2.25, 3.5], [3.15, .15, 4, 2.4], [2.65, 2.5, 3.35, 3.2], [-2, 2.75, -.8, 3.4], [-3.85, 2.7, -3.15, 3.45]);
    ticks.push((t) => { const f = 1 + Math.sin(t * 9) * .1; if (glow.uvglow) glow.uvglow.emissiveIntensity = e0 * f; uv.intensity = .5 * f; });
    return r;
  },

  // ---- 法庭（開庭後可在裡面走動）：北側法官席、中央證人席、西南辯方席、東南檢方席、西牆證人等候席、南側旁聽席
  courtroom(dawn = false) {
    const k = bakedRoom("courtroom", { W: 12, D: 14, H: 6, fog: [0x0c0a08, .006], exposure: dawn ? 1.9 : 1.8, probeAt: [0, 2.2, 1], lamps: [[-3, -1], [3, -1], [0, 3.5]].map(([x, z]) => ({ p: [x, 4.65, z], s: [.6, .2, .6], c: WARM, e: 16 })), spawn: { default: [-2.6, 2.4, -.5], gallery: [-2.6, 2.4, -.5] } });
    const { r, g, hs, ticks, door, print, stick, sign, glow, baked, hideOnProbe } = k, figs = {}, STAND = [0, -1.75];
    for (const m of baked) if (m.name === "mahog") m.color.setRGB(.62, 1.55, 2.3); // 木作偏紅，校成深胡桃木
    door("toMuseum", 1.8, 2.8, 0, 6.96, Math.PI); sign("← 回到美術館", 0, 3.2, 6.93, Math.PI, { w: .9 });
    stick("judge", print(T.sign("審 判 長", "#24140a", "#d8b25a", 512, 128), 1.14, .26, .3), [0, 1.45, -4.074]);
    const crest = new THREE.Mesh(new THREE.CircleGeometry(.56, 48), patch(M({ map: T.sign("法", "#3a1e10", "#e0c070", 512, 512), metalness: .3, roughness: .5, emissive: 0xffffff, emissiveMap: T.sign("法", "#3a1e10", "#e0c070", 512, 512), emissiveIntensity: .25 }), k.box)); crest.position.set(0, 4.32, -6.925); g.add(crest);
    stick("defense", print(T.sign("辯 方", "#24140a", "#d8b25a", 512, 128), .86, .2, .25), [-2.6, .56, .364], [0, Math.PI, 0]); stick(null, print(T.sign("檢 方", "#24140a", "#d8b25a", 512, 128), .86, .2, .25), [2.6, .56, .364], [0, Math.PI, 0]);
    for (let i = 0; i < 4; i++) stick("defense", print(T.paper("court" + i, 12, i === 3 ? "卷宗" : ""), .24, .33, .08), [-3.05 + i * .27, .846 + i * .002, .98], [-Math.PI / 2, 0, (i - 1.5) * .25]);
    r.obs.push([-4, -7, 4, -4.05], [-.85, -2.35, .85, -.85], [-3.65, .35, -1.55, 1.45], [-3.3, 1.5, -1.9, 2], [1.55, .35, 3.65, 1.45], [-6, -3.8, -5.1, 0], [2.25, 1.6, 2.95, 2.3], [1.8, -3.6, 3.4, -2.3], [-5.95, 5.9, -5, 6.9], [5, 5.9, 5.95, 6.9]);
    for (const z of [4.5, 5.7]) for (const x of [-3.1, 3.1]) r.obs.push([x - 2.05, z - .35, x + 2.05, z + .35]);
    for (const x of [-3.7, 3.7]) r.obs.push([x - 2.3, 3.4, x + 2.3, 3.6]);
    // 人物
    const add = (id, look, x, y, z, ry) => { const f = assets.chars?.[id] ? rigPerson(assets.chars[id], k.box) : person({ glow: .3, ...look }); f.position.set(x, y, z); f.rotation.y = ry; g.add(f); figs[id] = f; hideOnProbe.push(f); return f; };
    hs.judgeFig = add("judge", { coat: 0x0e0e10, pants: 0x0e0e10, hair: 0x9a9a9a, h: 1.05, glasses: true, art: "assets/v2/judge_full.png" }, 0, .95, -5.75, 0);
    const SEATS = { curator: [-4.75, -3.1], guard: [-4.75, -1.9], cleaner: [-4.75, -0.7] };
    const looks = {
      curator: { coat: 0x34373c, pants: 0x25262a, hair: 0x0c0c0e, h: .98 },
      guard: { coat: 0x1b2742, pants: 0x18203a, hair: 0x6a6a6a, h: 1.03 },
      cleaner: { coat: 0x646a72, pants: 0x4a4e55, hair: 0x2e2015, h: 1.0 },
    };
    for (const [id, [x, z]] of Object.entries(SEATS)) { const f = hs["w_" + id] = add(id, { ...looks[id], art: `assets/v2/witness_${id}_full.png` }, x, 0, z, Math.PI / 2); f.userData.home = [x, z, Math.PI / 2]; f.userData.path = null; }
    hs.prosecutorFig = add("prosecutor", { coat: 0x2a2236, pants: 0x1a1622, hair: 0x141012, h: 1.02, art: "assets/v2/prosecutor_full.png" }, 2.6, 0, 1.95, Math.PI);
    const js = spot(0xffe6c0, 22, [0, 5.6, -2], [0, 1.9, -5.75], .3, .7, true), ss = spot(0xfff0d8, 26, [1.5, 5.6, 1.2], [0, 1.2, -1.75], .24, .8, true); g.add(js, js.target, ss, ss.target);
    if (dawn) { // 結局的清晨：高窗換成斜射的暖陽
      if (glow.winglow) { glow.winglow.emissive.setRGB(1, .62, .32); glow.winglow.emissiveIntensity = 2.2; }
      for (const m of baked) m.color.multiply(new THREE.Color(1.12, 1, .86));
      const sun = spot(0xffb070, 150, [9, 5.5, 1], [-2, 0, -1], .5, .7, true); g.add(sun, sun.target);
      const motes = dust(200, 1, 0, 4, 5, .5, 5); g.add(motes); ticks.push((t) => motes.userData.tick(t));
    }
    // 證人走動：被傳喚的人走到證人席，其他人回座；AI 標出的情緒會變成動作與頭上的符號
    ticks.push((t, dt) => {
      for (const [id, f] of Object.entries(figs)) {
        f.userData.tick(t, player.x, player.z);
        applyEmote(f);
        const path = f.userData.path; if (!path || !path.length) continue;
        const tg = path[0], dx = tg[0] - f.position.x, dz = tg[1] - f.position.z, d = Math.hypot(dx, dz);
        const base = Math.abs(f.position.x) < .7 && f.position.z < -.95 && f.position.z > -2.3 ? .18 : 0; // 站上證人席的踏台
        if (d > .03) { const st = Math.min(d, (dt || .016) * (f.userData.rigged ? 1.45 : 1.9)); f.position.x += dx / d * st; f.position.z += dz / d * st; f.rotation.y = Math.atan2(dx, dz); f.position.y = base + (f.userData.rigged ? 0 : Math.abs(Math.sin(t * 8)) * .025); }
        else { f.position.y = base; path.shift(); if (!path.length) f.rotation.y = tg[2]; }
      }
    });
    return Object.assign(r, { figs, STAND });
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
  // 2F 策展人辦公室
  curator_office() {
    const k = bakedRoom("curator_office", { W: 7, D: 6, H: 3.2, fog: [0x090c0e, .006], exposure: 1.9, lamps: [{ p: [0, 2.45, -.4], s: [.5, .14, .5], c: WARM, e: 16 }, { p: [-.75, 1.1, -1.2], s: [.24, .03, .04], c: WARM, e: 12 }], spawn: { default: [-2.6, 1.6, -.9], gallery: [-2.6, 1.6, -.9] } });
    const { r, g, hs, ticks, door, print, stick, sign, glow } = k;
    door("toGallery", 1.2, 2.3, -3.46, 1.6, Math.PI / 2); sign("← B 展廳", -3.48, 2.62, 1.6, Math.PI / 2);
    stick("catalog", print(T.sign("拍賣目錄", "#5a1012", "#e8c878"), .24, .06, .1), [-.32, .8355, -.88], [-Math.PI / 2, 0, .12]);
    r.obs.push([-3.1, -3, 1.5, -2.55], [-1.05, -1.45, 1.05, -.35], [-.3, -.35, .3, .3], [2.1, 1.5, 3.05, 2.5], [1.15, 1.95, 1.95, 2.75], [-1.55, 2.5, -.85, 3], [-3.5, -1.2, -2.85, .05], [2.4, -2.65, 3.05, -2.05], [1.7, -2.8, 2.3, -2.15]);
    const rose = cyl(.46, .5, .05, patch(M({ color: 0xa89f8c, roughness: .9, emissive: 0x9a8468, emissiveIntensity: .3 }), k.box), 48, g); rose.position.set(0, 3.176, -.4); rose.castShadow = false; // 吊燈的石膏燈座
    // 雨：貼在玻璃上的捲動貼圖，只蓋窗格範圍；偶爾打雷
    const rainTex = canvasTex("rain", 256, 256, (x, w, h) => { x.strokeStyle = "rgba(190,210,230,.55)"; x.lineWidth = 1.2; for (let i = 0; i < 90; i++) { const px = Math.random() * w, py = Math.random() * h, l = 10 + Math.random() * 18; x.beginPath(); x.moveTo(px, py); x.lineTo(px - l * .18, py + l); x.stroke(); } }, [2, 2]);
    rainTex.wrapS = rainTex.wrapT = THREE.RepeatWrapping;
    const rain = plane(1.62, 1.55, new THREE.MeshBasicMaterial({ map: rainTex, transparent: true, opacity: .5, depthWrite: false }), g); rain.position.set(3.465, 1.98, -.3); rain.rotation.y = -Math.PI / 2; rain.raycast = () => {};
    const sky = point(0xb8cdf0, 0, [2.6, 2, -.3], 8), v0 = glow.wview?.emissiveIntensity || 0; g.add(sky);
    let nextBolt = 8, bolt = 0;
    ticks.push((t) => {
      rainTex.offset.y = (t * 1.6) % 1; rainTex.offset.x = (t * .29) % 1;
      if (t > nextBolt) { bolt = 1; nextBolt = t + rnd(9, 20); }
      bolt *= .9; sky.intensity = bolt * 26; if (glow.wview) glow.wview.emissiveIntensity = v0 + bolt * 2.4;
    });
    return r;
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
function runCine(from, to, dur, e = ease.inOut) { return new Promise((resolve) => { cine = { from, to, t0: performance.now(), dur, e, resolve }; }); }
function lerpAngle(a, b, t) { const d = Math.atan2(Math.sin(b - a), Math.cos(b - a)); return a + d * t; }
function applyCine() {
  if (!cine) return false;
  const k = Math.min(1, (performance.now() - cine.t0) / cine.dur), t = cine.e(k), f = cine.from, g = cine.to;
  camera.position.set(f.x + (g.x - f.x) * t, f.y + (g.y - f.y) * t + (g.bob ? Math.sin(k * Math.PI * 4) * .012 : 0), f.z + (g.z - f.z) * t);
  camera.rotation.set(f.pitch + (g.pitch - f.pitch) * t, lerpAngle(f.yaw, g.yaw, t), (g.roll || 0) * Math.sin(k * Math.PI), "YXZ");
  camera.fov = f.fov + (g.fov - f.fov) * t; camera.updateProjectionMatrix();
  if (k >= 1) { const r = cine.resolve; cine = null; camera.fov = baseFov(); camera.updateProjectionMatrix(); r(); }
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
// 讓證人開口說話（嘴型跟著台詞走）；其他人閉嘴
let lastSaid = "";
function courtSay(wid, text) {
  if (lastSaid === wid + text) return; lastSaid = wid + text;
  for (const [id, f] of Object.entries(built.courtroom?.figs || {})) f.userData.say?.(id === wid ? text : "");
}
function courtCall(wid) {
  const r = built.courtroom; if (!r) return;
  for (const [id, f] of Object.entries(r.figs)) {
    if (id === "judge" || id === "prosecutor") continue;
    const p = f.position, atStand = Math.abs(p.x - r.STAND[0]) < .3 && Math.abs(p.z - r.STAND[1]) < .3, h = f.userData.home;
    if (id === wid && !atStand) f.userData.path = [[-1.4, -2.8, 0], [0, -2.8, 0], [r.STAND[0], r.STAND[1], 0]];
    else if (id !== wid && (atStand || Math.hypot(p.x - h[0], p.z - h[1]) > .05)) f.userData.path = [[0, -2.8, 0], [-1.4, -2.8, 0], [h[0], h[1], h[2]]];
  }
}
const HOLDS = { ask: { pos: [.75, 1.7, .3], look: [.2, 1.55, -1.75] }, challenge: { pos: [-2.6, 1.8, 2.6], look: [0, 1.3, -1.9] }, verdict: { pos: [0, 1.7, 1.8], look: [0, 2.2, -5.3] } };
function courtView(kind) {
  if (!kind) {
    if (hold) { const from = hold; hold = null; runCine(from, pose(), 700, ease.inOut).then(() => { view.snap = true; }); }
    return;
  }
  const h = HOLDS[kind], to = camPose(h.pos, h.look, baseFov());
  const from = hold || { x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw: view.yaw, pitch: view.pitch, fov: camera.fov };
  hold = to; runCine(from, to, 900, ease.inOut);
}
async function punch(kind) {
  if (kind === "hit") { fx.flash = .45; if (hold && !reduced) { const h = hold; await runCine(h, { ...h, fov: h.fov - 12 }, 160, ease.out); await runCine({ ...h, fov: h.fov - 12 }, h, 520, ease.inOut); } }
  else fx.red = .35;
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
  if (cine) { cine = null; camera.fov = baseFov(); camera.updateProjectionMatrix(); }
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
// 把房間拍成反射圖；Blender 房間拍兩次，第二次金屬才有東西可以反射
function probe(r, sc) {
  if (!r.probe) return pmrem.fromScene(sc, .03, .1, 40).texture;
  const o = { size: 512, position: new THREE.Vector3(...r.probe) }; r.onProbe?.(true); mirror.on.value = 0;
  const first = pmrem.fromScene(sc, 0, .1, 40, o).texture; sc.environment = first; const t = pmrem.fromScene(sc, 0, .1, 40, o).texture; r.onProbe?.(false); return t;
}
function build(id) {
  if (!built[id]) {
    built[id] = ROOMS[id]();
    // 環境光統一加強，讓牆面與地板在暗色調中仍看得清楚
    built[id].group.traverse((o) => { if (o.isHemisphereLight) o.intensity *= 2.6; });
  }
  return built[id];
}
const BAKED = { security: "security", basement: "basement", loading_dock: "loading_dock", restoration: "restoration", curator_office: "curator_office", courtroom: "courtroom", courtroom_dawn: "courtroom" };
const loadingRoom = {}; let waiting = null;
const ensureRoom = (id) => loadingRoom[id] ||= loadRoom(id).catch((e) => { delete loadingRoom[id]; throw e; });
const maskEl = document.createElement("div"); maskEl.className = "room-mask hidden"; stage.append(maskEl);
function loadMask(on, text = "載入場景…") { maskEl.textContent = text; maskEl.classList.toggle("hidden", !on); }
window.WORLD = {
  // 換房間或刷新可互動物件。list：[{ id, label, act }]（只有目前看得到的熱區）。from：從哪個房間來（決定站位）
  show(id, list, from) {
    const need = BAKED[id];
    if (need && !assets[need]) { // 房間模型還在下載：蓋上載入畫面，載好再進去
      const first = !waiting; waiting = { id, list, from }; if (!first) return; loadMask(true); busy = true;
      ensureRoom(need).then(() => { const w = waiting; waiting = null; loadMask(false); busy = false; WORLD.show(w.id, w.list, w.from); }, () => { waiting = null; loadMask(true, "場景載入失敗，請重新整理"); }); return;
    }
    const r = build(id);
    if (roomId !== id) {
      if (current) scene.remove(current.group);
      current = r; roomId = id; scene.add(r.group);
      scene.fog = new THREE.FogExp2(r.fog[0], r.fog[1]); scene.background = new THREE.Color(r.fog[0]);
      fxBase.exposure = fx.exposure = r.exposure || 2.7; // 每個房間各自的亮度
      // 第一次進房間時，把房間本身拍成環景當反射圖：大理石地板、玻璃、黃銅就會映出燈光與畫作
      if (!r.env) { const fog = scene.fog; scene.fog = null; r.env = probe(r, scene); scene.fog = fog; }
      scene.environment = r.env; scene.environmentIntensity = r.probe ? 1 : .9; fx.bloom = r.bloom ?? .45; fx.agx = r.agx || 0;
      const sp = r.spawn[from] || r.spawn.default;
      Object.assign(player, { x: sp[0], z: sp[1], yaw: sp[2] ?? 0, pitch: -.05 }); view.snap = true;
      autoWalk = null; hold = null; Object.assign(motion, { vx: 0, vz: 0, turn: 0, lookYaw: 0, lookPitch: 0 }); setHover(null); label.classList.add("hidden");
      help.classList.remove("fade"); void help.offsetWidth; help.classList.add("fade");
    }
    active.clear();
    for (const [hid, obj] of Object.entries(r.hs)) obj.visible = false;
    for (const h of list) { const obj = r.hs[h.id]; if (!obj) { console.warn("[world] 沒有對應的 3D 物件：", id, h.id); continue; } obj.visible = true; active.set(obj, h); }
    // 牆上的門與畫框即使不可互動也要看得到（例如已撿走的道具才隱藏）
    for (const [hid, obj] of Object.entries(r.hs)) if (!obj.visible && !obj.userData.glint) obj.visible = true;
  },
  setBusy(v) { busy = v; if (v) { autoWalk = null; keys.clear(); } },
  leave, enter, cutscene, courtCall, courtSay, courtView, punch, emote,
  // 測試用：目前站位、可互動物件、把某個熱區物件投影到畫面座標
  debug: {
    get pr() { return curPR; },
    get player() { return { ...player }; }, get room() { return roomId; }, get walking() { return autoWalk && { x: autoWalk.x, z: autoWalk.z }; }, get busy() { return busy; },
    screenOf(hid) { const o = current?.hs[hid]; if (!o) return null; const p = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).project(camera), r = renderer.domElement.getBoundingClientRect(); return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height, front: p.z < 1 }; },
    activate(hid) { const o = current?.hs[hid]; if (o && active.has(o)) { lastActivated = o; active.get(o).act(); return true; } return false; },
    teleport(x, z, yaw = player.yaw, pitch = player.pitch) { Object.assign(player, { x, z, yaw, pitch }); view.snap = true; },
    render() { frame_(); },
    where(id) { const r = build(id); r.group.updateMatrixWorld(true); const out = { room: r.room, obs: r.obs.map((o) => o.map((v) => +v.toFixed(2))), spawn: r.spawn }; for (const [k, o] of Object.entries(r.hs)) { const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()); out[k] = [+c.x.toFixed(2), +c.y.toFixed(2), +c.z.toFixed(2)]; } return out; },
  },
};
resize();
// 先把 Blender 展廳載進來再開放開始
{
  const btns = [$("btn-start"), $("btn-continue")], bar = document.createElement("div"); bar.className = "load3d"; bar.innerHTML = "<i></i><span>載入場景…</span>"; btns[0].parentElement.after(bar); btns.forEach((b) => (b.disabled = true));
  try { await loadGallery((k) => { bar.firstChild.style.transform = `scaleX(${k})`; }); bar.remove(); btns.forEach((b) => (b.disabled = false)); }
  catch (e) { bar.lastChild.textContent = "場景載入失敗，請重新整理"; throw e; }
}
window.dispatchEvent(new Event("world-ready"));
// 預熱：閒置時先把還沒去過的房間建好、編譯著色器、拍好反射圖，第一次走進去就不會卡一下
(function prewarm() {
  const queue = ["security", "gallery", "basement", "loading_dock", "restoration", "curator_office", "courtroom"];
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
  function next() {
    const id = queue.find((q) => !built[q] || !built[q].env);
    if (!id) return;
    if (BAKED[id] && !assets[BAKED[id]]) return void ensureRoom(BAKED[id]).then(next, (e) => { console.warn("[world] 預載失敗", id, e); queue.splice(queue.indexOf(id), 1); setTimeout(next, 3000); }); // 依遊玩順序一間一間在背景下載
    if (!current || busy || cine || cut) return setTimeout(next, 1500);
    idle(() => {
      try {
        const r = build(id);
        if (r !== current && !r.env) {
          const tmp = new THREE.Scene(); tmp.add(r.group);
          r.env = probe(r, tmp);
          tmp.environment = r.env; renderer.compile(tmp, camera);
          tmp.remove(r.group);
        }
      } catch (e) { console.warn("[world] 預熱失敗", id, e); queue.splice(queue.indexOf(id), 1); }
      setTimeout(next, 1200);
    });
  }
  setTimeout(next, 4000);
})();
