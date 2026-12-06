// 2F B 展廳 Shader 特效（試點）：深度視差、霧氣、燈光閃爍與光束浮塵、玻璃反光、玻璃人影。
// 只在 gallery 場景啟用；WebGL 或素材載入失敗、或使用者偏好減少動態時，維持原本的 2D 圖。
(() => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const SCENE = "gallery";
  const FILES = {
    uImg: "../assets/scene_museum.jpg",
    uDepth: "../assets/v2/fx/scene_museum_depth.png",
    uGlass: "../assets/v2/fx/scene_museum_glass_mask.png",
    uLight: "../assets/v2/fx/scene_museum_light_mask.png",
    uGhost: "../assets/v2/fx/ghost_silhouette.png",
  };

  const VERT = `attribute vec2 p; varying vec2 vUv;
void main() { vUv = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }`;

  const FRAG = `precision mediump float;
varying vec2 vUv;
uniform sampler2D uImg, uDepth, uGlass, uLight, uGhost;
uniform vec2 uRes, uMouse;
uniform float uTime, uGhostA, uDim;
const float IA = 1376. / 768.;
// 人影放在畫作玻璃內偏右（玻璃區 u .3772–.6243, v .3138–.6094）
const vec2 G0 = vec2(.515, .318), GS = vec2(.093, .288);

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= .5; } return v; }

void main() {
  // object-fit: cover，並略微放大，讓視差位移不露出邊緣
  float ca = uRes.x / uRes.y;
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
  float glass = texture2D(uGlass, q).r;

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
  float fog = (1. - d) * .28 * f + smoothstep(.65, 1., q.y) * .1 * f;
  col = mix(col, vec3(.42, .46, .52), fog);

  // 玻璃：斜向掃過的反光
  float band = abs(fract((q.x + q.y * .7) * 1.4 - uTime * .045) - .5);
  col += glass * smoothstep(.04, 0., band) * .07;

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
  const u = { res: U("uRes"), mouse: U("uMouse"), time: U("uTime"), ghost: U("uGhostA"), dim: U("uDim") };

  const load = (src) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
  Promise.all(Object.entries(FILES).map(([k, src]) => load(src).then((im) => [k, im]))).then((list) => {
    list.forEach(([name, im], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
      for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
        gl.texParameteri(gl.TEXTURE_2D, p, v);
      gl.uniform1i(U(name), unit);
    });
    img.after(cv);
    requestAnimationFrame(frame);
  }).catch((e) => console.warn("[fx] 素材載入失敗，維持 2D", e));

  // 滑鼠／手指位置（-1..1），平滑追隨；沒有輸入時緩慢漂移
  const target = { x: 0, y: 0 }, cur = { x: 0, y: 0 };
  stage.addEventListener("pointermove", (e) => {
    const r = stage.getBoundingClientRect();
    target.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    target.y = ((e.clientY - r.top) / r.height) * 2 - 1;
  });

  // 人影週期：每 18 秒浮現一次（淡入 2.5s、停留 3s、淡出 2.5s），首次在進場 6 秒後
  const CYCLE = 18, START = 6;
  const ghostAt = (t) => {
    const c = (t - START) % CYCLE;
    if (t < START || c > 8) return 0;
    return c < 2.5 ? c / 2.5 : c < 5.5 ? 1 : 1 - (c - 5.5) / 2.5;
  };

  const FORCE_GHOST = new URLSearchParams(location.search).has("ghost"); // 展示／除錯用：?ghost 讓人影常駐
  let enteredAt = null;
  function frame(ms) {
    requestAnimationFrame(frame);
    const on = window.__v2?.state?.scene === SCENE;
    document.body.classList.toggle("fx-on", on);
    cv.style.display = on ? "block" : "none";
    if (!on) { enteredAt = null; return; }
    const t = ms / 1000;
    if (enteredAt === null) enteredAt = t;
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
    cur.x += (target.x + Math.sin(t * .31) * .25 - cur.x) * .06;
    cur.y += (target.y + Math.cos(t * .23) * .15 - cur.y) * .06;
    const ga = FORCE_GHOST ? 1 : ghostAt(t - enteredAt);
    gl.uniform2f(u.res, w, h);
    gl.uniform2f(u.mouse, cur.x, cur.y);
    gl.uniform1f(u.time, t);
    gl.uniform1f(u.ghost, ga);
    gl.uniform1f(u.dim, ga);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
})();
