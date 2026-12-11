// 場景 Shader 特效：深度視差、霧氣、燈光閃爍與光束浮塵、玻璃反光、玻璃人影。
// 有素材的場景才啟用；WebGL 或素材載入失敗、或使用者偏好減少動態時，維持原本的 2D 圖。
(() => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || new URLSearchParams(location.search).has("nofx")) return; // ?nofx：關閉特效（自動化測試用）
  // 每個場景的素材：assets/v2/fx/scene_<key>_depth.png（必要）、_light_mask.png（必要）、_screen_mask.png（選用：玻璃或螢幕）
  // 某場景缺素材時，該場景維持原本 2D 圖。
  const CONF = {
    // lamp：飛蛾繞的燈（圖上 0–1 座標）；wind：霧飄動速度；rain：窗戶外下雨與閃電
    // layers：改用分層視差（scene_<key>_layer_base.webp＋_layers.webp＋_layer_depth.png），載入失敗時退回深度圖視差
    gallery:        { key: "museum",         screen: "scene_museum_glass_mask.png", fog: .28, fogCol: [.42, .46, .52], sheen: 1, ghost: 1, lamp: [.5, .1], layers: 1 },
    security:       { key: "security_wall",  fog: .14, fogCol: [.30, .38, .40], scan: 1, lamp: [.5, .1] },
    basement:       { key: "basement",       fog: .40, fogCol: [.34, .38, .36], lamp: [.755, .36], wind: [.008, .004] },
    loading_dock:   { key: "loading_dock",   fog: .34, fogCol: [.36, .42, .46], lamp: [.29, .34], wind: [-.09, .006] },
    restoration:    { key: "restoration",    fog: .18, fogCol: [.46, .42, .36], sheen: 1, lamp: [.5, .14] },
    curator_office: { key: "curator_office", fog: .16, fogCol: [.40, .34, .30], lamp: [.414, .55], rain: 1 },
  };
  const BASE = "../assets/v2/fx/";
  const GHOST = BASE + "ghost_silhouette.png";
  const TEX = BASE + "tex/";

  const VERT = `attribute vec2 p; varying vec2 vUv;
void main() { vUv = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }`;

  const FRAG = `precision mediump float;
varying vec2 vUv;
uniform sampler2D uImg, uDepth, uScreen, uLight, uGhost, uPack, uScratch, uDirt;
uniform vec2 uRes, uMouse;
uniform float uTime, uGhostA, uDim, uFog, uSheen, uScan, uIA, uEnter, uHand, uTorch, uUV, uRain, uBolt;
uniform vec2 uLamp, uWind, uCursor;
uniform vec3 uFogCol;
// 人影放在畫作玻璃內偏右（玻璃區 u .3772–.6243, v .3138–.6094）
const vec2 G0 = vec2(.515, .318), GS = vec2(.093, .288);
// 人影圖集：左 400px 是人影，右上 256×256 是玻璃手印（圖集 656×700）
const float AW = 400. / 656.;
// 手印貼在玻璃左下
const vec2 H0 = vec2(.405, .47), HS = vec2(.06, .1075);

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= .5; } return v; }

#ifdef LAYERS
// 分層視差：uLayers 是 4 層 RGBA 由上而下直排（L2 展牆、L3 畫作、L4 光束、L5 圍欄），每層有自己的固定深度
uniform sampler2D uLayers;
uniform float uLayered;
vec4 layerAt(vec2 uv, float ld, float i, out vec2 lq) {
  lq = clamp(uv - uMouse * (ld - .45) * .02, .001, .999);
  return texture2D(uLayers, vec2(lq.x, (i + clamp(lq.y, .002, .998)) * .25));
}
#endif

void main() {
  // object-fit: cover，並略微放大，讓視差位移不露出邊緣
  float ca = uRes.x / uRes.y;
  float IA = uIA;
  vec2 s = ca > IA ? vec2(1., IA / ca) : vec2(ca / IA, 1.);
  vec2 uv = (vUv - .5) * s * .985 + .5;

  // 深度視差：近的動得多、遠的動得少（兩次取樣減少邊緣撕裂）
  float d = texture2D(uDepth, uv).r;
  vec2 off = uMouse * (d - .45) * .02;
  d = texture2D(uDepth, uv - off).r;
  off = uMouse * (d - .45) * .02;
  vec2 q = clamp(uv - off, .001, .999);

  vec3 col = texture2D(uImg, q).rgb;
  float light = texture2D(uLight, q).r;
  vec2 qp = q; // 畫作上的效果（玻璃反光、人影、手印）跟著畫作那層移動
  float occ = 0.; // 前景圍欄擋住畫作玻璃的程度
#ifdef LAYERS
  if (uLayered > 0.) {
    vec2 lq; vec4 lc;
    lc = layerAt(uv, .41, 0., lq); col = mix(col, lc.rgb, lc.a); d = mix(d, .41, lc.a);
    lc = layerAt(uv, .44, 1., lq); col = mix(col, lc.rgb, lc.a); d = mix(d, .44, lc.a); qp = lq;
    lc = layerAt(uv, .47, 2., lq); col = mix(col, lc.rgb, lc.a);
    lc = layerAt(uv, .72, 3., lq); col = mix(col, lc.rgb, lc.a); d = mix(d, .72, lc.a); occ = lc.a;
  }
#endif
  float glass = texture2D(uScreen, qp).r * (1. - occ);

  // 燈光：電壓不穩的小閃爍；人影出現時整體轉暗（「燈光轉暗，第六個人又出現了」）
  float flick = 1. - .3 * smoothstep(.78, 1., noise(vec2(uTime * 5., 3.))) - .12 * uDim;
  col *= mix(1. - .3 * uDim, flick, light * .8);
  col += vec3(1., .8, .55) * light * .09 * flick;

  // 光束裡的浮塵
  vec2 dp = q * vec2(IA, 1.) * 90. + vec2(uTime * .8, -uTime * 2.);
  vec2 cell = floor(dp);
  float mote = step(.985, hash(cell)) * smoothstep(.35, 0., length(fract(dp) - .5));
  col += vec3(1., .9, .7) * mote * light * .55 * flick;

  // 霧：遠處與地面較濃，緩慢飄動
  float f = fbm(q * vec2(3., 5.) + uWind * uTime);
  float fog = (1. - d) * uFog * f + smoothstep(.65, 1., q.y) * uFog * .35 * f;
  col = mix(col, uFogCol, fog);

  // 玻璃：斜向掃過的反光
  float band = abs(fract((q.x + q.y * .7) * 1.4 - uTime * .045) - .5);
  col += glass * smoothstep(.04, 0., band) * .07 * uSheen;

  // 螢幕：掃描線、雜訊與亮度抖動
  if (uScan > 0.) {
    float sl = .5 + .5 * sin(q.y * 900. - uTime * 30.);
    float nz = hash(floor(q * vec2(400., 220.)) + floor(uTime * 24.));
    col = mix(col, col * (.82 + .25 * sl) + vec3(.05, .09, .07) * nz, glass * uScan);
    col += glass * uScan * vec3(.02, .05, .03) * (.6 + .4 * sin(uTime * 3.));
  }

  // 玻璃裡的人影：輕微水波扭曲、淡入淡出
  vec2 g = (qp - G0) / GS;
  g.x += sin(g.y * 18. + uTime * 2.) * .012 * uGhostA;
  if (uGhostA > 0. && g.x > 0. && g.x < 1. && g.y > 0. && g.y < 1.) {
    vec4 gc = texture2D(uGhost, vec2(g.x * AW, g.y));
    col += gc.rgb * gc.a * glass * uGhostA * .42;
  }

  // 辦公室拱窗：窗外斜雨，偶爾打雷閃電
  if (uRain > 0.) {
    vec2 wd = (q - vec2(.843, .3255)) / vec2(.0945, .169);
    float win = step(.7485, q.x) * step(q.x, .9375) * step(q.y, .716) * (q.y > .3255 ? step(.156, q.y) : step(dot(wd, wd), 1.));
    vec2 rp = vec2(q.x * 160. + q.y * 18., q.y * 9. - uTime * 6.);
    float drop = step(.93, hash(vec2(floor(rp.x), floor(rp.y)))) * smoothstep(.0, .5, fract(rp.y)) * (1. - fract(rp.y));
    col += win * (vec3(.55, .62, .7) * drop * .35 + vec3(.75, .82, 1.) * uBolt * .9);
    col += vec3(.5, .55, .7) * uBolt * .12 * (1. - d);
  }

  // 飛蛾：三隻繞著燈亂飛的小黑影
  for (int i = 0; i < 3; i++) {
    float fi = float(i), tt = uTime * (1.3 + fi * .4) + fi * 2.1;
    vec2 mp = uLamp + vec2(cos(tt) * (.035 + .01 * sin(tt * 2.7)), sin(tt * 1.3) * .03 + .012 * sin(tt * 3.1)) * vec2(1., IA);
    vec2 dm = (q - mp) * vec2(IA, 1.);
    float flap = .55 + .45 * abs(sin(uTime * 38. + fi));
    float body = smoothstep(.0075, .004, length(dm * vec2(1. / flap, 1.5)));
    col = mix(col, vec3(.05, .04, .03), body * .85);
  }

  // 人影離開後，玻璃上留下一枚霧氣手印
  vec2 hp = (qp - H0) / HS;
  if (uHand > 0. && hp.x > 0. && hp.x < 1. && hp.y > 0. && hp.y < 1.) {
    vec4 hc = texture2D(uGhost, vec2(AW + hp.x * (1. - AW), hp.y * 256. / 700.));
    col = mix(col, col + vec3(.5, .56, .6) * .45, hc.a * glass * uHand);
  }

  // 手電筒：選了手電筒（或紫外線燈）時，四周變暗，只有游標附近的光圈看得清楚
  if (uTorch > 0.) {
    vec2 dc = (q - uCursor) * vec2(IA, 1.);
    float r = length(dc);
    float spot = smoothstep(.2, .05, r) * mix(.7, 1., d);
    float ring = smoothstep(.012, 0., abs(r - .17)) * .15;
    vec3 tint = mix(vec3(1., .9, .72), vec3(.62, .45, 1.), uUV);
    col = mix(col, col * (.22 + spot * 1.15) * mix(vec3(1.), tint, spot) + tint * ring * .25, uTorch);
  }

  // 強光附近的鏡頭髒污
  col += vec3(1., .85, .65) * texture2D(uDirt, q).r * light * .22 * flick;

  // 底片顆粒與偶爾閃過的刮痕
  vec2 gp = vUv * uRes / 512. + vec2(hash(vec2(floor(uTime * 18.))), hash(vec2(floor(uTime * 18.) + 7.)));
  col += (texture2D(uPack, gp).g - .5) * .07;
  float gate = step(.72, noise(vec2(uTime * 1.3, 9.)));
  float sc = texture2D(uScratch, vec2(vUv.x * .6 + floor(uTime * 10.) * .37, vUv.y * .25 + uTime * 3.)).r;
  col += sc * .045 * gate;

  // 進場：畫面從墨暈裡暈開（約 1.4 秒）
  if (uEnter < 1.6) {
    float m = texture2D(uPack, clamp((vUv - .5) * vec2(.9, .9 * uRes.y / uRes.x * 1.6) + .5, 0., 1.)).r;
    float th = 1. - uEnter / 1.2;
    float vis = smoothstep(th, th + .12, m + .02);
    col = mix(vec3(.025, .018, .015), col, vis);
  }

  gl_FragColor = vec4(col, 1.);
}`;

  const stage = document.getElementById("stage");
  const img = document.getElementById("scene-img");
  if (!stage || !img) return;
  const cv = document.createElement("canvas");
  cv.className = "scene-img fx-canvas"; // 沿用 scene-img 的濾鏡與走路動畫
  cv.style.display = "none";
  const gl = cv.getContext("webgl", { antialias: false, alpha: false });
  if (!gl) return;
  let contextLost = false;
  cv.addEventListener("webglcontextlost", () => {
    contextLost = true;
    cv.style.display = "none";
    document.body.classList.remove("fx-on");
  });

  function shader(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  // 分層視差多用 1 張貼圖（第 9 張）；顯示卡不夠時整個退回深度圖視差
  const LAYERS_OK = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) >= 9;
  let prog;
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, (LAYERS_OK ? "#define LAYERS\n" : "") + FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) { console.warn("[fx] shader 無法使用，維持 2D", e); return; }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = (n) => gl.getUniformLocation(prog, n);
  const u = {}; ["uRes", "uMouse", "uTime", "uGhostA", "uDim", "uFog", "uSheen", "uScan", "uIA", "uFogCol", "uEnter", "uHand", "uTorch", "uUV", "uRain", "uBolt", "uLamp", "uWind", "uCursor", "uLayered"].forEach((n) => (u[n] = U(n)));
  if (LAYERS_OK) gl.uniform1i(U("uLayers"), 8);
  const SLOTS = ["uImg", "uDepth", "uScreen", "uLight", "uGhost", "uPack", "uScratch", "uDirt"];
  SLOTS.forEach((n, i) => gl.uniform1i(U(n), i));

  function tex(src, repeat) {
    bound = null;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE]])
      gl.texParameteri(gl.TEXTURE_2D, p, v);
    return t;
  }
  const blank = document.createElement("canvas"); blank.width = blank.height = 1; // 全黑：沒有螢幕／人影的場景用
  blank.getContext("2d").fillRect(0, 0, 1, 1);
  const clear = document.createElement("canvas"); clear.width = clear.height = 1; // 全透明：沒有分層的場景用
  let clearTex = null;
  const load = (src) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });

  // 延遲載入場景貼圖，僅保留目前與最近使用的 2 個場景，避免走遍場景後占用過多 GPU 記憶體。
  const cache = Object.create(null);
  const sceneLru = [];
  const MAX_CACHED_SCENES = 3;
  function touchScene(id) {
    const i = sceneLru.indexOf(id);
    if (i >= 0) sceneLru.splice(i, 1);
    sceneLru.push(id);
  }
  function trimSceneCache() {
    while (sceneLru.length > MAX_CACHED_SCENES) {
      const oldId = sceneLru.shift();
      const old = cache[oldId];
      if (old?.t) old.t.forEach((texture) => gl.deleteTexture(texture));
      if (old?.lt) gl.deleteTexture(old.lt);
      delete cache[oldId];
    }
  }
  function sceneTex(id) {
    if (id in cache) {
      if (cache[id]?.t) touchScene(id);
      return cache[id];
    }
    const c = CONF[id], img0 = window.__v2?.SCENES?.[id]?.image;
    if (!c || !img0) return (cache[id] = null);
    cache[id] = undefined; // undefined 表示這個場景的貼圖仍在載入中
    const set = (layered) => Promise.all([
      load(layered ? `${BASE}scene_${c.key}_layer_base.webp` : "../" + img0),
      load(`${BASE}scene_${c.key}_${layered ? "layer_depth" : "depth"}.png`),
      c.screen !== undefined || c.scan || c.sheen ? load(BASE + (c.screen || `scene_${c.key}_screen_mask.png`)).catch(() => blank) : blank,
      load(`${BASE}scene_${c.key}_light_mask.png`),
      c.ghost ? Promise.all([load(GHOST), load(TEX + "ghost_handprint.png")]).then(([g, hd]) => {
        const a = document.createElement("canvas"); a.width = 656; a.height = 700;
        const x = a.getContext("2d"); x.drawImage(g, 0, 0, 400, 700); x.drawImage(hd, 400, 0, 256, 256); return a;
      }) : blank,
      layered ? load(`${BASE}scene_${c.key}_layers.webp`) : null,
    ]);
    const layered = !!(c.layers && LAYERS_OK);
    (layered ? set(true).catch(() => set(false)) : set(false)).then((ims) => {
      const lt = ims.pop();
      cache[id] = { ia: ims[0].width / ims[0].height, t: ims.map((im) => tex(im)), lt: lt ? tex(lt) : null };
      touchScene(id);
      trimSceneCache();
    }).catch(() => { cache[id] = null; });
    return undefined;
  }
  // 共用貼圖（5–7 號）：R=墨暈、G=底片顆粒、B=雲霧 合成一張 512×512；刮痕；鏡頭髒污
  Promise.all(["ink_bleed.png", "film_grain.png", "noise_cloud.png", "film_scratches.png", "lens_dirt.png"].map((f) => load(TEX + f))).then(([ink, grain, cloud, scratch, dirt]) => {
    const chan = (im, tile) => { const c = document.createElement("canvas"); c.width = c.height = 512; const x = c.getContext("2d");
      if (tile) for (let i = 0; i < 512; i += im.width) for (let j = 0; j < 512; j += im.height) x.drawImage(im, i, j); else x.drawImage(im, 0, 0, 512, 512);
      return x.getImageData(0, 0, 512, 512).data; };
    const r = chan(ink), g = chan(grain, true), b = chan(cloud, true);
    const pack = document.createElement("canvas"); pack.width = pack.height = 512;
    const px = pack.getContext("2d"), out = px.createImageData(512, 512);
    for (let i = 0; i < out.data.length; i += 4) { out.data[i] = r[i]; out.data[i + 1] = g[i]; out.data[i + 2] = b[i]; out.data[i + 3] = 255; }
    px.putImageData(out, 0, 0);
    shared = [tex(pack, true), tex(scratch, true), tex(dirt)];
    img.after(cv);
    scheduleFrame();
  }).catch((e) => console.warn("[fx] 共用貼圖載入失敗，維持 2D", e));
  let shared = null;

  // 滑鼠／手指位置（-1..1），平滑追隨；沒有輸入時緩慢漂移
  const target = { x: 0, y: 0 }, cur = { x: 0, y: 0 };
  const cursor = { x: .5, y: .5 }; // 游標在 canvas 上的位置（0–1）
  stage.addEventListener("pointermove", (e) => {
    const r = stage.getBoundingClientRect();
    target.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    target.y = ((e.clientY - r.top) / r.height) * 2 - 1;
    const c = cv.getBoundingClientRect();
    if (c.width) { cursor.x = (e.clientX - c.left) / c.width; cursor.y = (e.clientY - c.top) / c.height; }
  });
  let torch = 0, bolt = 0, nextBolt = 6;

  // 人影週期（只在 B 展廳）：每 18 秒浮現一次（淡入 2.5s、停留 3s、淡出 2.5s），首次在進場 6 秒後
  const CYCLE = 18, START = 6;
  const ghostAt = (t) => {
    const c = (t - START) % CYCLE;
    if (t < START || c > 8) return 0;
    return c < 2.5 ? c / 2.5 : c < 5.5 ? 1 : 1 - (c - 5.5) / 2.5;
  };

  // 人影淡出後留下手印，停留一陣再消失
  const handAt = (t) => {
    if (t < START) return 0;
    const c = (t - START) % CYCLE;
    return c < 7.5 ? 0 : c < 9.5 ? (c - 7.5) / 2 : c < 14 ? 1 : c < 16 ? 1 - (c - 14) / 2 : 0;
  };
  const FORCE_GHOST = new URLSearchParams(location.search).has("ghost"); // 展示／除錯用：?ghost 讓人影常駐
  let enteredAt = null, lastScene = null;
  const overlay = document.getElementById("overlay");
  let frameId = 0, lastFrame = 0, bound = null;
  const touchDisplay = matchMedia("(pointer: coarse)");
  const shouldPause = () =>
    contextLost || document.visibilityState === "hidden" ||
    (overlay && !overlay.classList.contains("hidden"));
  function scheduleFrame() {
    if (!frameId && shared && !shouldPause()) frameId = requestAnimationFrame(frame);
  }
  const resumeFrame = () => scheduleFrame();
  document.addEventListener("visibilitychange", resumeFrame);
  if (overlay) {
    new MutationObserver(resumeFrame).observe(overlay, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }
  function frame(ms) {
    frameId = 0;
    if (shouldPause()) return;
    if (touchDisplay.matches && ms - lastFrame < 30) { scheduleFrame(); return; }
    lastFrame = ms;
    // 標題畫面時，把 canvas 移進標題層，背景直接用 B 展廳（含玻璃人影）
    const ts = document.getElementById("title-screen");
    const titleUp = ts && !ts.classList.contains("hidden");
    const id = titleUp ? "gallery" : window.__v2?.state?.scene;
    if (titleUp && cv.parentNode !== ts) { ts.prepend(cv); ts.classList.add("fx-title"); }
    if (!titleUp && cv.parentNode === ts) { img.after(cv); ts.classList.remove("fx-title"); }
    const st = id ? sceneTex(id) : null;
    const on = !!st;
    document.body.classList.toggle("fx-on", on && !titleUp);
    cv.style.display = on ? "block" : "none";
    if (!on) { enteredAt = null; scheduleFrame(); return; }
    const t = ms / 1000;
    const key = (titleUp ? "title:" : "") + id;
    if (key !== lastScene || enteredAt === null) {
      enteredAt = titleUp || window.__fxSkipInk ? t - 1.6 : t;
      lastScene = key; window.__fxSkipInk = false;
      torch = 0; bolt = 0; nextBolt = 6;
    }
    const c = CONF[id];
    const dpr = Math.min(devicePixelRatio || 1, touchDisplay.matches ? 1.2 : 1.5);
    const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
    if (bound !== st) {
      st.t.concat(shared).forEach((tx, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tx); });
      if (LAYERS_OK) { gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, st.lt || (clearTex ||= tex(clear))); }
      bound = st;
    }
    cur.x += (target.x + Math.sin(t * .31) * .25 - cur.x) * .06;
    cur.y += (target.y + Math.cos(t * .23) * .15 - cur.y) * .06;
    const ga = c.ghost ? (FORCE_GHOST ? 1 : ghostAt(t - enteredAt)) : 0;
    gl.uniform2f(u.uRes, w, h);
    gl.uniform2f(u.uMouse, cur.x, cur.y);
    gl.uniform1f(u.uTime, t);
    gl.uniform1f(u.uGhostA, ga);
    gl.uniform1f(u.uDim, ga);
    gl.uniform1f(u.uFog, c.fog);
    gl.uniform3fv(u.uFogCol, c.fogCol);
    gl.uniform1f(u.uSheen, c.sheen || 0);
    gl.uniform1f(u.uScan, c.scan || 0);
    gl.uniform1f(u.uIA, st.ia);
    if (LAYERS_OK) gl.uniform1f(u.uLayered, st.lt ? 1 : 0);
    // 游標從 canvas 座標換成圖上座標（與 shader 的 cover 計算相同）
    const ca = w / h, sx = ca > st.ia ? 1 : ca / st.ia, sy = ca > st.ia ? st.ia / ca : 1;
    gl.uniform2f(u.uCursor, (cursor.x - .5) * sx * .985 + .5, (cursor.y - .5) * sy * .985 + .5);
    const sel = !titleUp && window.__v2?.state?.selected;
    torch += ((sel === "flashlight" || sel === "uvlight" ? 1 : 0) - torch) * .12;
    gl.uniform1f(u.uTorch, torch);
    gl.uniform1f(u.uUV, sel === "uvlight" ? 1 : 0);
    gl.uniform2fv(u.uLamp, c.lamp || [-1, -1]);
    gl.uniform2fv(u.uWind, c.wind || [.025, .01]);
    gl.uniform1f(u.uRain, c.rain ? 1 : 0);
    // 閃電：每 9–20 秒一次，兩段閃光
    const since = t - enteredAt;
    if (c.rain && since > nextBolt) { bolt = 1; nextBolt = since + 9 + Math.random() * 11; setTimeout(() => (bolt = .8), 160); }
    bolt *= .9;
    gl.uniform1f(u.uBolt, c.rain ? bolt : 0);
    gl.uniform1f(u.uEnter, t - enteredAt);
    gl.uniform1f(u.uHand, c.ghost ? (FORCE_GHOST ? 1 : handAt(t - enteredAt)) : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    scheduleFrame();
  }
})();

// 背景載入 Three.js 動畫模組（約 700KB），不擋開場；?nofx 或減少動態時不載
(() => {
  if (new URLSearchParams(location.search).has("nofx") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const go = () => import("./fx3d/fx3d.js").catch((e) => console.warn("[fx3d] 載入失敗，使用 CSS 動畫", e));
  if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: 2500 }); else setTimeout(go, 1200);
})();
