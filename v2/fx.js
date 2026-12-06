// 場景 Shader 特效：深度視差、霧氣、燈光閃爍與光束浮塵、玻璃反光、玻璃人影。
// 有素材的場景才啟用；WebGL 或素材載入失敗、或使用者偏好減少動態時，維持原本的 2D 圖。
(() => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // 每個場景的素材：assets/v2/fx/scene_<key>_depth.png（必要）、_light_mask.png（必要）、_screen_mask.png（選用：玻璃或螢幕）
  // 某場景缺素材時，該場景維持原本 2D 圖。
  const CONF = {
    gallery:        { key: "museum",         screen: "scene_museum_glass_mask.png", fog: .28, fogCol: [.42, .46, .52], sheen: 1, ghost: 1 },
    security:       { key: "security",       fog: .14, fogCol: [.30, .38, .40], scan: 1 },
    basement:       { key: "basement",       fog: .40, fogCol: [.34, .38, .36] },
    loading_dock:   { key: "loading_dock",   fog: .30, fogCol: [.36, .42, .46] },
    restoration:    { key: "restoration",    fog: .18, fogCol: [.46, .42, .36], sheen: 1 },
    curator_office: { key: "curator_office", fog: .16, fogCol: [.40, .34, .30], scan: 1 },
  };
  const BASE = "../assets/v2/fx/";
  const GHOST = BASE + "ghost_silhouette.png";

  const VERT = `attribute vec2 p; varying vec2 vUv;
void main() { vUv = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }`;

  const FRAG = `precision mediump float;
varying vec2 vUv;
uniform sampler2D uImg, uDepth, uScreen, uLight, uGhost;
uniform vec2 uRes, uMouse;
uniform float uTime, uGhostA, uDim, uFog, uSheen, uScan, uIA;
uniform vec3 uFogCol;
// 人影放在畫作玻璃內偏右（玻璃區 u .3772–.6243, v .3138–.6094）
const vec2 G0 = vec2(.515, .318), GS = vec2(.093, .288);

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= .5; } return v; }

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
  float glass = texture2D(uScreen, q).r;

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
  float f = fbm(q * vec2(3., 5.) + vec2(uTime * .025, uTime * .01));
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
  vec2 g = (q - G0) / GS;
  g.x += sin(g.y * 18. + uTime * 2.) * .012 * uGhostA;
  if (uGhostA > 0. && g.x > 0. && g.x < 1. && g.y > 0. && g.y < 1.) {
    vec4 gc = texture2D(uGhost, g);
    col += gc.rgb * gc.a * glass * uGhostA * .42;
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

  function shader(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  let prog;
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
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
  const u = {}; ["uRes", "uMouse", "uTime", "uGhostA", "uDim", "uFog", "uSheen", "uScan", "uIA", "uFogCol"].forEach((n) => (u[n] = U(n)));
  const SLOTS = ["uImg", "uDepth", "uScreen", "uLight", "uGhost"];
  SLOTS.forEach((n, i) => gl.uniform1i(U(n), i));

  function tex(src) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
      gl.texParameteri(gl.TEXTURE_2D, p, v);
    return t;
  }
  const blank = document.createElement("canvas"); blank.width = blank.height = 1; // 全黑：沒有螢幕／人影的場景用
  blank.getContext("2d").fillRect(0, 0, 1, 1);
  const load = (src) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });

  // 場景素材第一次進入時才載入；失敗就記為 null，之後都用 2D
  const cache = {};
  function sceneTex(id) {
    if (id in cache) return cache[id];
    const c = CONF[id], img0 = window.__v2?.SCENES?.[id]?.image;
    cache[id] = undefined;
    if (!c || !img0) return (cache[id] = null);
    Promise.all([
      load("../" + img0), load(`${BASE}scene_${c.key}_depth.png`),
      c.screen !== undefined || c.scan || c.sheen ? load(BASE + (c.screen || `scene_${c.key}_screen_mask.png`)).catch(() => blank) : blank,
      load(`${BASE}scene_${c.key}_light_mask.png`),
      c.ghost ? load(GHOST) : blank,
    ]).then((ims) => { cache[id] = { ia: ims[0].width / ims[0].height, t: ims.map(tex) }; })
      .catch(() => { cache[id] = null; });
    return undefined;
  }
  img.after(cv);
  requestAnimationFrame(frame);

  // 滑鼠／手指位置（-1..1），平滑追隨；沒有輸入時緩慢漂移
  const target = { x: 0, y: 0 }, cur = { x: 0, y: 0 };
  stage.addEventListener("pointermove", (e) => {
    const r = stage.getBoundingClientRect();
    target.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    target.y = ((e.clientY - r.top) / r.height) * 2 - 1;
  });

  // 人影週期（只在 B 展廳）：每 18 秒浮現一次（淡入 2.5s、停留 3s、淡出 2.5s），首次在進場 6 秒後
  const CYCLE = 18, START = 6;
  const ghostAt = (t) => {
    const c = (t - START) % CYCLE;
    if (t < START || c > 8) return 0;
    return c < 2.5 ? c / 2.5 : c < 5.5 ? 1 : 1 - (c - 5.5) / 2.5;
  };

  const FORCE_GHOST = new URLSearchParams(location.search).has("ghost"); // 展示／除錯用：?ghost 讓人影常駐
  let enteredAt = null, lastScene = null;
  function frame(ms) {
    requestAnimationFrame(frame);
    const id = window.__v2?.state?.scene;
    const st = id ? sceneTex(id) : null;
    const on = !!st;
    document.body.classList.toggle("fx-on", on);
    cv.style.display = on ? "block" : "none";
    if (!on) { enteredAt = null; return; }
    const t = ms / 1000;
    if (id !== lastScene || enteredAt === null) { enteredAt = t; lastScene = id; }
    const c = CONF[id];
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
    st.t.forEach((tx, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tx); });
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
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
})();
