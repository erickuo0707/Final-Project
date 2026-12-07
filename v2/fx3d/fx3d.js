/**
 * FX3D — Three.js + GLSL Shader 2.5D 場景轉場與劇情演出模組（中式懸疑風）
 * 支援：FX3D.walk / FX3D.burn / FX3D.objection / FX3D.reveal
 *
 * 載入後自動掛載於 window.FX3D，亦支援 ES Module import。
 * 僅使用本機 ./vendor/three.module.min.js（無 CDN 依賴）。
 */
import * as THREE from "./vendor/three.module.min.js";

const TEX_BASE = new URL("../../assets/v2/fx/tex/", import.meta.url).href;
const STORY_BASE = new URL("../../assets/v2/fx/story/", import.meta.url).href;

const MAX_DPR = 1.5;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const easeInOutCubic = (t) => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const easeOutBack = (t) => {
  const x = clamp01(t) - 1;
  const c1 = 1.55;
  const c3 = c1 + 1;
  return 1 + c3 * x * x * x + c1 * x * x;
};

function prefersReducedMotion() {
  try {
    return !!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  } catch {
    return false;
  }
}

let _webglCapable = null;
function hasWebGL() {
  if (_webglCapable !== null) return _webglCapable;
  try {
    const c = document.createElement("canvas");
    const gl =
      c.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ||
      c.getContext("webgl", { failIfMajorPerformanceCaveat: false }) ||
      c.getContext("experimental-webgl");
    _webglCapable = !!gl;
    if (gl && gl.getExtension) {
      gl.getExtension("WEBGL_lose_context")?.loseContext?.();
    }
  } catch {
    _webglCapable = false;
  }
  return _webglCapable;
}

export function isSupported() {
  return !prefersReducedMotion() && hasWebGL();
}

/**
 * 建立全螢幕 overlay WebGL 環境與統一釋放器
 */
// target（選填）：只蓋住某個元素的範圍（例如遊戲舞台），不給就蓋滿整個視窗
function createOverlayContext(target = null) {
  const box = () => (target ? target.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
  const canvas = document.createElement("canvas");
  canvas.className = "fx3d-canvas";
  const place = () => {
    const b = box();
    canvas.style.cssText = `position:fixed;left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px;z-index:25;pointer-events:none;display:block;`;
  };
  place();
  document.body.appendChild(canvas);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: false,
      depth: true,
      stencil: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
  } catch (err) {
    canvas.remove();
    console.warn("[FX3D] WebGLRenderer 初始化失敗：", err);
    return null;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  renderer.setPixelRatio(dpr);
  renderer.setSize(box().width, box().height, false);
  renderer.setClearColor(0x000000, 0);

  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const resizeCbs = new Set();
  let rafId = 0;
  let disposed = false;

  const onResize = () => {
    if (disposed) return;
    place();
    const { width: w, height: h } = box();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));
    renderer.setSize(w, h, false);
    for (const fn of resizeCbs) fn(w, h);
  };
  window.addEventListener("resize", onResize, { passive: true });

  const trackGeo = (g) => (geometries.add(g), g);
  const trackMat = (m) => (materials.add(m), m);
  const trackTex = (t) => (textures.add(t), t);

  const loadTexture = (url, { repeat = false, fallbackColor = null } = {}) =>
    new Promise((resolve) => {
      if (!url) {
        if (fallbackColor) {
          resolve(makeSolidTexture(fallbackColor));
        } else {
          resolve(null);
        }
        return;
      }
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (disposed) {
          resolve(null);
          return;
        }
        const tex = new THREE.Texture(img);
        tex.needsUpdate = true;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
        tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
        tex.colorSpace = THREE.NoColorSpace;
        tex.userData.aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
        resolve(trackTex(tex));
      };
      img.onerror = () => {
        console.warn("[FX3D] 貼圖載入失敗：", url);
        resolve(fallbackColor ? makeSolidTexture(fallbackColor) : null);
      };
      img.src = url;
    });

  const makeSolidTexture = ([r, g, b, a = 255]) => {
    const data = new Uint8Array([r, g, b, a]);
    const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.NoColorSpace;
    tex.userData.aspect = 16 / 9;
    return trackTex(tex);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    window.removeEventListener("resize", onResize);
    resizeCbs.clear();
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
    geometries.clear();
    materials.clear();
    textures.clear();
    try {
      renderer.renderLists?.dispose?.();
      renderer.dispose();
    } catch {
      /* ignore */
    }
    canvas.remove();
  };

  const runLoop = (durationMs, renderFrame) =>
    new Promise((resolve) => {
      canvas.dataset.fx3dState = "playing";
      const dur = Math.max(16, Number(durationMs) || 1000);
      const t0 = performance.now();
      // 立刻繪製首幀 p=0，避免等待下一幀才開始顯示
      renderFrame(0, 0);
      const step = (now) => {
        if (disposed) {
          resolve();
          return;
        }
        const elapsed = now - t0;
        const p = clamp01(elapsed / dur);
        renderFrame(p, elapsed / 1000);
        if (p < 1) {
          rafId = requestAnimationFrame(step);
        } else {
          // 最後一格已繪製完成，立刻釋放 WebGL 資源並 resolve
          dispose();
          resolve();
        }
      };
      rafId = requestAnimationFrame(step);
    });

  return {
    canvas,
    box,
    renderer,
    trackGeo,
    trackMat,
    trackTex,
    loadTexture,
    makeSolidTexture,
    onResize: (fn) => resizeCbs.add(fn),
    runLoop,
    dispose,
    get isDisposed() {
      return disposed;
    },
  };
}

/* ============================================================================
 * 共用 GLSL 片段：精準 object-fit: cover UV
 * ========================================================================== */
const GLSL_COVER_UV = /* glsl */ `
vec2 coverUv(vec2 uv, float viewAspect, float imgAspect) {
  vec2 s = viewAspect > imgAspect
    ? vec2(1.0, imgAspect / viewAspect)
    : vec2(viewAspect / imgAspect, 1.0);
  return (uv - 0.5) * s + 0.5;
}
`;

/* ============================================================================
 * 1. FX3D.walk({ from, to, fromDepth, toDepth, dir, duration = 900 })
 * 2.5D 高密度深度位移場景切換（forward / left / right / up / down）
 * 最後一格嚴格收斂至靜止、正面、object-fit: cover 的 to 圖片
 * ========================================================================== */
const WALK_VERT = /* glsl */ `
uniform sampler2D uDepth;
uniform float uDepthScale;
uniform float uViewAspect;
uniform float uImgAspect;
varying vec2 vUv;
varying float vDepth;
${GLSL_COVER_UV}

void main() {
  vUv = uv;
  vec2 cUv = coverUv(uv, uViewAspect, uImgAspect);
  float d = texture2D(uDepth, clamp(cUv, 0.002, 0.998)).r;
  vDepth = d;
  // 邊緣保護：靠近視口四邊逐漸降緩位移，避免 2.5D 傾斜或推進時露出黑邊
  float edgeX = smoothstep(0.0, 0.09, uv.x) * smoothstep(1.0, 0.91, uv.x);
  float edgeY = smoothstep(0.0, 0.09, uv.y) * smoothstep(1.0, 0.91, uv.y);
  float edgeKeep = mix(0.28, 1.0, edgeX * edgeY);

  vec3 pos = position;
  pos.z += (d - 0.48) * uDepthScale * edgeKeep;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const WALK_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
uniform sampler2D uNoise;
uniform float uViewAspect;
uniform float uImgAspect;
uniform float uOpacity;
uniform float uFogAmount;
uniform float uVignette;
uniform float uTime;
varying vec2 vUv;
varying float vDepth;
${GLSL_COVER_UV}

void main() {
  vec2 cUv = coverUv(vUv, uViewAspect, uImgAspect);
  vec3 col = texture2D(uMap, clamp(cUv, 0.001, 0.999)).rgb;

  // 中式懸疑深霧：遠處較濃，帶冷灰暗紅微光；uFogAmount==0 時完全不影響原色
  if (uFogAmount > 0.001) {
    float n1 = texture2D(uNoise, vUv * vec2(1.4, 1.1) + vec2(uTime * 0.09, -uTime * 0.03)).r;
    float n2 = texture2D(uNoise, vUv * vec2(2.6, 2.2) + vec2(-uTime * 0.06, uTime * 0.05)).r;
    float mist = mix(n1, n2, 0.45);
    float depthWeight = mix(0.55, 1.0, 1.0 - vDepth * 0.65);
    float fog = clamp(uFogAmount * depthWeight * (0.68 + 0.52 * mist), 0.0, 0.94);
    vec3 fogCol = mix(vec3(0.09, 0.075, 0.085), vec3(0.20, 0.14, 0.14), mist * 0.55);
    col = mix(col, fogCol, fog);
  }

  // 步伐暗角：uVignette==0 時完全歸零，確保末幀與原圖逐像素一致
  if (uVignette > 0.001) {
    vec2 p = vUv - 0.5;
    float v = smoothstep(0.28, 0.78, length(p));
    col *= 1.0 - v * uVignette * 0.48;
  }

  gl_FragColor = vec4(col, uOpacity);
}
`;

export async function walk({
  from,
  to,
  fromDepth,
  toDepth,
  dir = "forward",
  duration = 900,
  target = null,
} = {}) {
  if (!isSupported() || !to) return;
  const ctx = createOverlayContext(target);
  if (!ctx) return;

  try {
    const [fromTex, toTex, fromDepTex, toDepTex, noiseTex] = await Promise.all([
      ctx.loadTexture(from || to, { fallbackColor: [12, 10, 10, 255] }),
      ctx.loadTexture(to, { fallbackColor: [12, 10, 10, 255] }),
      ctx.loadTexture(fromDepth, { fallbackColor: [128, 128, 128, 255] }),
      ctx.loadTexture(toDepth, { fallbackColor: [128, 128, 128, 255] }),
      ctx.loadTexture(TEX_BASE + "noise_cloud.png", {
        repeat: true,
        fallbackColor: [128, 128, 128, 255],
      }),
    ]);
    if (ctx.isDisposed || !toTex) {
      ctx.dispose();
      return;
    }

    const scene = new THREE.Scene();
    const fov = 42;
    const z0 = 2.0;
    const fovRad = THREE.MathUtils.degToRad(fov);

    const getViewMetrics = () => {
      const w = ctx.box().width;
      const h = Math.max(1, ctx.box().height);
      const aspect = w / h;
      const planeH = 2 * z0 * Math.tan(fovRad * 0.5);
      const planeW = planeH * aspect;
      return { w, h, aspect, planeW, planeH };
    };

    let m = getViewMetrics();
    const camera = new THREE.PerspectiveCamera(fov, m.aspect, 0.05, 40);
    camera.position.set(0, 0, z0);

    // 1x1 單位高密度網格，以 mesh.scale 精準縮放到視口尺寸，方便 resize 時即時對齊
    const geo = ctx.trackGeo(new THREE.PlaneGeometry(1, 1, 96, 54));

    const makeMat = (mapTex, depTex) =>
      ctx.trackMat(
        new THREE.ShaderMaterial({
          vertexShader: WALK_VERT,
          fragmentShader: WALK_FRAG,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          uniforms: {
            uMap: { value: mapTex },
            uDepth: { value: depTex },
            uNoise: { value: noiseTex },
            uDepthScale: { value: 0 },
            uViewAspect: { value: m.aspect },
            uImgAspect: { value: mapTex.userData.aspect || 16 / 9 },
            uOpacity: { value: 1 },
            uFogAmount: { value: 0 },
            uVignette: { value: 0 },
            uTime: { value: 0 },
          },
        })
      );

    const fromMat = makeMat(fromTex || toTex, fromDepTex);
    const toMat = makeMat(toTex, toDepTex);

    const fromMesh = new THREE.Mesh(geo, fromMat);
    const toMesh = new THREE.Mesh(geo, toMat);
    fromMesh.renderOrder = 1;
    toMesh.renderOrder = 2;
    scene.add(fromMesh, toMesh);

    const syncScale = () => {
      m = getViewMetrics();
      camera.aspect = m.aspect;
      camera.updateProjectionMatrix();
      fromMesh.scale.set(m.planeW, m.planeH, 1);
      toMesh.scale.set(m.planeW, m.planeH, 1);
      fromMat.uniforms.uViewAspect.value = m.aspect;
      toMat.uniforms.uViewAspect.value = m.aspect;
    };
    syncScale();
    ctx.onResize(syncScale);

    const mode = ["forward", "left", "right", "up", "down"].includes(dir)
      ? dir
      : "forward";

    ctx.renderer.setClearColor(0x090708, 1);

    await ctx.runLoop(duration, (p, timeSec) => {
      fromMat.uniforms.uTime.value = timeSec;
      toMat.uniforms.uTime.value = timeSec;

      // 末幀 p >= 1 強制完全歸零，確保與靜止正面 object-fit: cover 的 to 圖零誤差
      if (p >= 1) {
        fromMesh.visible = false;
        toMesh.visible = true;
        toMesh.position.set(0, 0, 0);
        toMesh.rotation.set(0, 0, 0);
        toMat.uniforms.uDepthScale.value = 0;
        toMat.uniforms.uOpacity.value = 1;
        toMat.uniforms.uFogAmount.value = 0;
        toMat.uniforms.uVignette.value = 0;
        camera.position.set(0, 0, z0);
        camera.rotation.set(0, 0, 0);
        camera.lookAt(0, 0, 0);
        ctx.renderer.render(scene, camera);
        return;
      }

      // 柔和的步伐晃動包絡（起點與終點皆平順歸零）
      const env = Math.sin(p * Math.PI);
      const e = easeInOutCubic(p);

      if (mode === "forward") {
        // 鏡頭往前推進穿過 from，中途濃霧包覆後淡入由遠往前停穩的 to
        const cross = clamp01((p - 0.34) / 0.34);
        const crossE = easeInOutCubic(cross);

        // 2 步自然行走起伏
        const stepBobY = Math.sin(p * Math.PI * 4) * 0.026 * env;
        const stepSwayX = Math.sin(p * Math.PI * 2) * 0.018 * env;
        const stepRoll = Math.sin(p * Math.PI * 2) * 0.014 * env;

        fromMesh.visible = crossE < 0.999;
        toMesh.visible = crossE > 0.001;

        // from 逐步拉近穿過鏡頭
        const fromZ = easeInOutCubic(clamp01(p / 0.72)) * 0.92;
        fromMesh.position.set(0, 0, fromZ);
        fromMesh.rotation.set(0, 0, 0);
        fromMat.uniforms.uDepthScale.value = 0.42 * Math.sin(clamp01(p / 0.78) * Math.PI);
        fromMat.uniforms.uOpacity.value = 1.0 - crossE;

        // to 從稍遠處平滑迎面停在 z=0，深度感隨停穩歸零
        const toPhase = clamp01((p - 0.32) / 0.68);
        const toEase = easeOutCubic(toPhase);
        toMesh.position.set(0, 0, -0.58 * (1 - toEase));
        toMesh.rotation.set(0, 0, 0);
        toMat.uniforms.uDepthScale.value = 0.34 * (1 - toEase) * Math.sin(toPhase * Math.PI * 0.85);
        toMat.uniforms.uOpacity.value = crossE;

        // 中途濃霧峰（t ≈ 0.48）
        const fogPeak = Math.pow(Math.sin(p * Math.PI), 1.45) * 0.86;
        fromMat.uniforms.uFogAmount.value = fogPeak;
        toMat.uniforms.uFogAmount.value = fogPeak * (1 - toEase * 0.92);
        fromMat.uniforms.uVignette.value = env * 0.85;
        toMat.uniforms.uVignette.value = (1 - toEase) * 0.75;

        camera.position.set(stepSwayX, stepBobY, z0 - 0.14 * env);
        camera.lookAt(stepSwayX * 0.25, stepBobY * 0.25, 0);
        camera.rotation.z += stepRoll;
      } else if (mode === "left" || mode === "right") {
        // 相鄰房間水平平移＋轉頭：to 接在 from 對應側，最後歸位至 (0,0,0)
        const sgn = mode === "right" ? 1 : -1;
        const gap = m.planeW * 1.015;
        const shift = e * gap;

        fromMesh.visible = p < 0.96;
        toMesh.visible = p > 0.02;

        // 兩片微微內折呈相鄰牆面轉角感，到終點完全攤平對齊鏡頭
        const foldAngle = 0.08 * env;
        fromMesh.position.set(-sgn * shift, 0, -0.06 * env);
        fromMesh.rotation.set(0, sgn * foldAngle, 0);

        toMesh.position.set(sgn * (gap - shift), 0, -0.06 * env);
        toMesh.rotation.set(0, -sgn * foldAngle * (1 - e), 0);

        const relief = 0.32 * env;
        fromMat.uniforms.uDepthScale.value = relief;
        toMat.uniforms.uDepthScale.value = relief * (1 - e);
        fromMat.uniforms.uOpacity.value = 1;
        toMat.uniforms.uOpacity.value = 1;

        // 經過房間門檻中段時微霧與暗角
        const seamFog = Math.pow(env, 1.7) * 0.56;
        fromMat.uniforms.uFogAmount.value = seamFog;
        toMat.uniforms.uFogAmount.value = seamFog;
        fromMat.uniforms.uVignette.value = env * 0.75;
        toMat.uniforms.uVignette.value = env * 0.75;

        const bobY = Math.sin(p * Math.PI * 3) * 0.02 * env;
        const headTurn = sgn * Math.sin(p * Math.PI) * 0.11;
        camera.position.set(0, bobY, z0 + 0.12 * env);
        camera.lookAt(headTurn, bobY * 0.3, 0);
      } else {
        // up / down：上下樓梯垂直移動＋仰俯傾斜＋三步踏階晃動
        const sgn = mode === "up" ? 1 : -1;
        const gapY = m.planeH * 1.015;
        const shiftY = e * gapY;

        fromMesh.visible = p < 0.96;
        toMesh.visible = p > 0.02;

        fromMesh.position.set(0, -sgn * shiftY, -0.05 * env);
        fromMesh.rotation.set(0, 0, 0);

        toMesh.position.set(0, sgn * (gapY - shiftY), -0.05 * env);
        toMesh.rotation.set(0, 0, 0);

        const relief = 0.34 * env;
        fromMat.uniforms.uDepthScale.value = relief;
        toMat.uniforms.uDepthScale.value = relief * (1 - e);
        fromMat.uniforms.uOpacity.value = 1;
        toMat.uniforms.uOpacity.value = 1;

        const stairFog = Math.pow(env, 1.55) * 0.68;
        fromMat.uniforms.uFogAmount.value = stairFog;
        toMat.uniforms.uFogAmount.value = stairFog;
        fromMat.uniforms.uVignette.value = env * 0.85;
        toMat.uniforms.uVignette.value = env * 0.85;

        // 樓梯 3 階步伐感（垂直輕頓＋微側晃＋仰俯看階梯）
        const stepBounce = Math.abs(Math.sin(p * Math.PI * 3)) * 0.032 * env;
        const swayX = Math.sin(p * Math.PI * 3) * 0.022 * env;
        const pitchTargetY = sgn * env * 0.14;
        camera.position.set(swayX, stepBounce, z0 + 0.14 * env);
        camera.lookAt(swayX * 0.3, pitchTargetY, 0);
        camera.rotation.z += Math.sin(p * Math.PI * 3) * 0.012 * env;
      }

      ctx.renderer.render(scene, camera);
    });
  } catch (err) {
    console.warn("[FX3D.walk] 異常：", err);
    ctx.dispose();
  }
}

/* ============================================================================
 * 2. FX3D.burn({ from, to, duration = 1200 })
 * 宣紙燃燒翻頁：隨機起火點、paper_fiber + noise_cloud 燒邊、burn_gradient 焦紅金焰、火星粒子
 * ========================================================================== */
const BURN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BURN_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform sampler2D uPaper;
uniform sampler2D uNoise;
uniform sampler2D uBurnGrad;
uniform vec2 uOrigin;
uniform float uProgress;
uniform float uTime;
uniform float uViewAspect;
uniform float uFromAspect;
uniform float uToAspect;
varying vec2 vUv;
${GLSL_COVER_UV}

void main() {
  vec2 uvFrom = coverUv(vUv, uViewAspect, uFromAspect);
  vec2 uvTo   = coverUv(vUv, uViewAspect, uToAspect);

  vec3 colFrom = texture2D(uFrom, clamp(uvFrom, 0.001, 0.999)).rgb;
  vec3 colTo   = texture2D(uTo,   clamp(uvTo,   0.001, 0.999)).rgb;

  // 末幀保證純淨顯示 to
  if (uProgress >= 0.999) {
    gl_FragColor = vec4(colTo, 1.0);
    return;
  }

  // 以縱橫比校正的起火徑向距離，確保燒孔接近自然圓而非被寬螢幕拉扁
  vec2 dVec = (vUv - uOrigin) * vec2(uViewAspect, 1.0);
  float maxR = length(vec2(max(uOrigin.x, 1.0 - uOrigin.x) * uViewAspect, max(uOrigin.y, 1.0 - uOrigin.y)));
  float rad = length(dVec) / max(0.001, maxR);

  // 宣紙纖維 + 雲霧 fBm 交織出不規則燒蝕前緣
  float paper = texture2D(uPaper, vUv * vec2(uViewAspect * 1.15, 1.15)).r;
  float n1    = texture2D(uNoise, vUv * vec2(uViewAspect * 0.9, 0.9) + vec2(0.0, -uTime * 0.08)).r;
  float n2    = texture2D(uNoise, vUv * vec2(uViewAspect * 2.3, 2.3) + vec2(uTime * 0.05, -uTime * 0.14)).r;
  float organic = (n1 * 0.52 + n2 * 0.26 + paper * 0.22) - 0.5;

  float field = rad + organic * 0.34;
  // 燒緣推進：從 -0.18 掃到 1.38，確保起點完全未燒、終點完整燒穿四角
  float front = mix(-0.18, 1.38, uProgress);
  float delta = field - front;

  float bandW = 0.115;

  // 燒邊前方的宣紙烘焦暗暈
  float scorch = smoothstep(bandW * 2.2, bandW * 0.45, delta) * step(0.0, delta);
  vec3 scorchedFrom = colFrom * mix(1.0, 0.42, scorch * 0.85) + vec3(0.06, 0.02, 0.005) * paper * scorch;

  // 燒開透明轉場遮罩
  float revealMask = 1.0 - smoothstep(-0.015, 0.015, delta);
  vec3 baseCol = mix(scorchedFrom, colTo, revealMask);

  // 焦黑 → 深紅 → 橘紅 → 金黃 → 亮白（對齊 burn_gradient.png）
  if (delta > -0.022 && delta < bandW) {
    float t = clamp((delta + 0.022) / (bandW + 0.022), 0.0, 1.0);
    // 左（已燒近緣）最熾熱金白，右（未燒側）漸轉橘紅→深紅→焦黑
    float gradU = clamp(1.0 - t, 0.0, 1.0);
    vec3 flameCol = texture2D(uBurnGrad, vec2(gradU, 0.5)).rgb;

    float flicker = 0.82 + 0.36 * sin(uTime * 26.0 + n2 * 14.0 + paper * 8.0);
    float charMask = smoothstep(bandW, bandW * 0.42, delta) * smoothstep(-0.02, 0.01, delta);
    float emberGlow = smoothstep(bandW * 0.82, 0.0, abs(delta - 0.012)) * flicker;

    // 焦炭邊壓暗底圖，再疊熾熱火線
    baseCol = mix(baseCol, baseCol * 0.18, charMask * 0.88);
    baseCol += flameCol * emberGlow * 1.45;
  }

  gl_FragColor = vec4(baseCol, 1.0);
}
`;

const EMBER_VERT = /* glsl */ `
attribute vec3 aSeed; // x: angle, y: radiusScale, z: speed/phase
uniform vec2 uOrigin;
uniform float uProgress;
uniform float uTime;
uniform float uViewAspect;
uniform float uDpr;
varying float vAlpha;
varying float vHeat;

void main() {
  float maxR = length(vec2(max(uOrigin.x, 1.0 - uOrigin.x) * uViewAspect, max(uOrigin.y, 1.0 - uOrigin.y)));
  float front = mix(-0.12, 1.30, uProgress);
  // 火星沿燃燒前緣誕生並向上飄散
  float localLife = fract(uProgress * (1.5 + aSeed.z * 1.4) + aSeed.z);
  float r = max(0.0, (front - 0.02 + (aSeed.y - 0.5) * 0.14)) * maxR;
  vec2 posUv = uOrigin + vec2(cos(aSeed.x) * r / uViewAspect, sin(aSeed.x) * r);
  posUv.y += localLife * (0.08 + aSeed.y * 0.09);
  posUv.x += sin(uTime * 6.0 + aSeed.z * 20.0) * 0.012 * localLife;

  vec2 ndc = posUv * 2.0 - 1.0;
  gl_Position = vec4(ndc, 0.0, 1.0);

  float env = smoothstep(0.03, 0.16, uProgress) * smoothstep(0.96, 0.72, uProgress);
  float sparkFade = sin(localLife * 3.14159);
  vAlpha = env * sparkFade * (0.55 + 0.45 * sin(uTime * 24.0 + aSeed.x * 7.0));
  vHeat = 1.0 - localLife * 0.65;
  gl_PointSize = (2.6 + aSeed.y * 4.4) * uDpr * (0.6 + 0.5 * sparkFade);
}
`;

const EMBER_FRAG = /* glsl */ `
precision highp float;
varying float vAlpha;
varying float vHeat;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float r = length(p);
  if (r > 0.5) discard;
  float soft = smoothstep(0.5, 0.04, r);
  vec3 col = mix(vec3(0.92, 0.24, 0.06), vec3(1.0, 0.86, 0.38), vHeat);
  gl_FragColor = vec4(col, soft * vAlpha);
}
`;

export async function burn({ from, to, duration = 1200, origin = null } = {}) {
  if (!isSupported() || !to) return;
  const ctx = createOverlayContext();
  if (!ctx) return;

  try {
    const [fromTex, toTex, paperTex, noiseTex, gradTex] = await Promise.all([
      ctx.loadTexture(from || to, { fallbackColor: [18, 12, 10, 255] }),
      ctx.loadTexture(to, { fallbackColor: [12, 10, 10, 255] }),
      ctx.loadTexture(TEX_BASE + "paper_fiber.png", {
        repeat: true,
        fallbackColor: [128, 128, 128, 255],
      }),
      ctx.loadTexture(TEX_BASE + "noise_cloud.png", {
        repeat: true,
        fallbackColor: [128, 128, 128, 255],
      }),
      ctx.loadTexture(TEX_BASE + "burn_gradient.png", {
        repeat: false,
        fallbackColor: [255, 120, 30, 255],
      }),
    ]);
    if (ctx.isDisposed || !toTex) {
      ctx.dispose();
      return;
    }

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const ox = Array.isArray(origin) ? origin[0] : 0.25 + Math.random() * 0.5;
    const oy = Array.isArray(origin) ? origin[1] : 0.25 + Math.random() * 0.5;

    const quadGeo = ctx.trackGeo(new THREE.PlaneGeometry(2, 2));
    const burnMat = ctx.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: BURN_VERT,
        fragmentShader: BURN_FRAG,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uFrom: { value: fromTex || toTex },
          uTo: { value: toTex },
          uPaper: { value: paperTex },
          uNoise: { value: noiseTex },
          uBurnGrad: { value: gradTex },
          uOrigin: { value: new THREE.Vector2(ox, oy) },
          uProgress: { value: 0 },
          uTime: { value: 0 },
          uViewAspect: { value: window.innerWidth / Math.max(1, window.innerHeight) },
          uFromAspect: { value: (fromTex || toTex).userData.aspect || 16 / 9 },
          uToAspect: { value: toTex.userData.aspect || 16 / 9 },
        },
      })
    );
    const quad = new THREE.Mesh(quadGeo, burnMat);
    scene.add(quad);

    // 少量溫熱火星粒子
    const COUNT = 88;
    const pGeo = ctx.trackGeo(new THREE.BufferGeometry());
    const pos = new Float32Array(COUNT * 3);
    const seeds = new Float32Array(COUNT * 3);
    for (let i = 0; i < COUNT; i++) {
      seeds[i * 3 + 0] = Math.random() * Math.PI * 2;
      seeds[i * 3 + 1] = Math.random();
      seeds[i * 3 + 2] = Math.random();
    }
    pGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    pGeo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 3));
    const emberMat = ctx.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: EMBER_VERT,
        fragmentShader: EMBER_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uOrigin: { value: new THREE.Vector2(ox, oy) },
          uProgress: { value: 0 },
          uTime: { value: 0 },
          uViewAspect: { value: window.innerWidth / Math.max(1, window.innerHeight) },
          uDpr: { value: Math.min(window.devicePixelRatio || 1, MAX_DPR) },
        },
      })
    );
    const embers = new THREE.Points(pGeo, emberMat);
    embers.frustumCulled = false;
    scene.add(embers);

    ctx.onResize((w, h) => {
      const a = w / Math.max(1, h);
      burnMat.uniforms.uViewAspect.value = a;
      emberMat.uniforms.uViewAspect.value = a;
      emberMat.uniforms.uDpr.value = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    });

    await ctx.runLoop(duration, (p, timeSec) => {
      const ep = easeInOutCubic(p);
      burnMat.uniforms.uProgress.value = p >= 1 ? 1 : ep;
      burnMat.uniforms.uTime.value = timeSec;
      emberMat.uniforms.uProgress.value = ep;
      emberMat.uniforms.uTime.value = timeSec;
      embers.visible = p < 0.98;
      ctx.renderer.render(scene, camera);
    });
  } catch (err) {
    console.warn("[FX3D.burn] 異常：", err);
    ctx.dispose();
  }
}

/* ============================================================================
 * 3. FX3D.objection({ text = "異議！", duration = 1100 })
 * 透明背景：飛白毛筆橫刷展開＋白字深紅描邊大字＋扭曲震波＋鏡頭震動
 * ========================================================================== */
const BRUSH_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const BRUSH_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uBrush;
uniform sampler2D uPaper;
uniform sampler2D uNoise;
uniform float uSweep;
uniform float uAlpha;
uniform float uTime;
varying vec2 vUv;

void main() {
  vec4 b = texture2D(uBrush, vUv);
  if (b.a < 0.01) discard;

  // 飛白橫掃展開：毛筆自左向右拉開，尾端帶乾筆絲紋飛白
  float fiber = texture2D(uPaper, vUv * vec2(2.4, 1.2)).r;
  float n = texture2D(uNoise, vUv * vec2(3.0, 1.6) + vec2(-uTime * 0.2, 0.0)).r;
  float dryEdge = (fiber * 0.62 + n * 0.38 - 0.5) * 0.24;
  float sweepMask = 1.0 - smoothstep(uSweep - 0.14, uSweep + 0.04, vUv.x + dryEdge);

  // 筆觸核心帶深硃砂暗紅層次與微弱金紅張力光
  float pulse = 0.94 + 0.08 * sin(uTime * 18.0);
  vec3 col = b.rgb * vec3(1.06, 0.92, 0.90) * pulse;
  float a = b.a * sweepMask * uAlpha;
  if (a < 0.005) discard;
  gl_FragColor = vec4(col, a);
}
`;

const SHOCK_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const SHOCK_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uNoise;
uniform float uRadius;
uniform float uAlpha;
uniform float uViewAspect;
uniform float uTime;
varying vec2 vUv;

void main() {
  if (uAlpha <= 0.002) discard;
  vec2 p = (vUv - 0.5) * vec2(uViewAspect, 1.0);
  float dist = length(p);
  float ang = atan(p.y, p.x);

  // 扭曲震波環（以雜訊微擾半徑，呈暗紅金邊氣浪）
  float warp = (texture2D(uNoise, vec2(ang * 0.35 + 0.5, uRadius * 1.4 - uTime * 0.2)).r - 0.5) * 0.06;
  float r = dist + warp;

  float ringOuter = exp(-pow((r - uRadius) / 0.036, 2.0));
  float ringInner = exp(-pow((r - (uRadius - 0.055)) / 0.022, 2.0)) * 0.45;
  float wave = clamp(ringOuter + ringInner, 0.0, 1.0);

  // 中央衝擊暗紅暈（柔和不擋底層畫面）
  float burst = exp(-pow(dist / max(0.08, uRadius * 0.85), 2.0)) * 0.28 * (1.0 - smoothstep(0.0, 0.65, uRadius));

  vec3 col = mix(vec3(0.68, 0.08, 0.11), vec3(0.95, 0.72, 0.36), ringOuter * 0.55);
  float a = clamp(wave * 0.78 + burst, 0.0, 0.88) * uAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(col, a);
}
`;

function makeCalligraphyTextTexture(text) {
  const cw = 1280;
  const ch = 420;
  const c = document.createElement("canvas");
  c.width = cw;
  c.height = ch;
  const g = c.getContext("2d");

  const label = String(text || "異議！");
  // 依字數自動微調字級，確保長短台詞皆氣勢飽滿不超出毛筆區
  const baseSize = label.length <= 3 ? 210 : label.length <= 5 ? 164 : 122;
  g.font = `900 ${baseSize}px "Noto Serif TC", "Source Han Serif TC", "PMingLiU", "Songti TC", Georgia, serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  g.miterLimit = 2;

  const cx = cw * 0.5;
  const cy = ch * 0.52;

  // 外層濃墨陰影
  g.save();
  g.shadowColor = "rgba(18, 2, 4, 0.92)";
  g.shadowBlur = 22;
  g.shadowOffsetX = 0;
  g.shadowOffsetY = 8;
  g.lineWidth = Math.round(baseSize * 0.14);
  g.strokeStyle = "#4d060b";
  g.strokeText(label, cx, cy);
  g.restore();

  // 深紅粗描邊
  g.lineWidth = Math.round(baseSize * 0.095);
  g.strokeStyle = "#8c0d16";
  g.strokeText(label, cx, cy);

  // 微暖白主字填充
  const grad = g.createLinearGradient(0, cy - baseSize * 0.5, 0, cy + baseSize * 0.5);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(0.7, "#fbf3e4");
  grad.addColorStop(1, "#e8d5b8");
  g.fillStyle = grad;
  g.fillText(label, cx, cy);

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

export async function objection({ text = "異議！", duration = 1100 } = {}) {
  if (!isSupported()) return;
  const ctx = createOverlayContext();
  if (!ctx) return;

  try {
    const [brushTex, paperTex, noiseTex] = await Promise.all([
      ctx.loadTexture(STORY_BASE + "objection_brush.png", {
        fallbackColor: [165, 22, 26, 255],
      }),
      ctx.loadTexture(TEX_BASE + "paper_fiber.png", {
        repeat: true,
        fallbackColor: [128, 128, 128, 255],
      }),
      ctx.loadTexture(TEX_BASE + "noise_cloud.png", {
        repeat: true,
        fallbackColor: [128, 128, 128, 255],
      }),
    ]);
    if (ctx.isDisposed) {
      ctx.dispose();
      return;
    }

    const textTex = ctx.trackTex(makeCalligraphyTextTexture(text));

    const scene = new THREE.Scene();
    const getAspect = () => window.innerWidth / Math.max(1, window.innerHeight);
    let aspect = getAspect();
    const camera = new THREE.OrthographicCamera(-aspect, aspect, 1, -1, 0.1, 10);
    camera.position.set(0, 0, 3);

    // 1. 扭曲震波環（背景全透明）
    const shockGeo = ctx.trackGeo(new THREE.PlaneGeometry(2, 2));
    const shockMat = ctx.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: SHOCK_VERT,
        fragmentShader: SHOCK_FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uNoise: { value: noiseTex },
          uRadius: { value: 0 },
          uAlpha: { value: 0 },
          uViewAspect: { value: aspect },
          uTime: { value: 0 },
        },
      })
    );
    const shockMesh = new THREE.Mesh(shockGeo, shockMat);
    shockMesh.renderOrder = 1;
    scene.add(shockMesh);

    // 2. 粗獷紅色毛筆橫刷（1200x400 -> 3:1）
    const brushGeo = ctx.trackGeo(new THREE.PlaneGeometry(1, 1 / 3));
    const brushMat = ctx.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: BRUSH_VERT,
        fragmentShader: BRUSH_FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uBrush: { value: brushTex },
          uPaper: { value: paperTex },
          uNoise: { value: noiseTex },
          uSweep: { value: 0 },
          uAlpha: { value: 1 },
          uTime: { value: 0 },
        },
      })
    );
    const brushMesh = new THREE.Mesh(brushGeo, brushMat);
    brushMesh.renderOrder = 2;
    scene.add(brushMesh);

    // 3. 「異議！」大字（1280x420）
    const textGeo = ctx.trackGeo(new THREE.PlaneGeometry(1, 420 / 1280));
    const textMat = ctx.trackMat(
      new THREE.MeshBasicMaterial({
        map: textTex,
        transparent: true,
        opacity: 0,
        depthTest: false,
        depthWrite: false,
      })
    );
    const textMesh = new THREE.Mesh(textGeo, textMat);
    textMesh.renderOrder = 3;
    scene.add(textMesh);

    const syncLayout = () => {
      aspect = getAspect();
      camera.left = -aspect;
      camera.right = aspect;
      camera.updateProjectionMatrix();
      shockMat.uniforms.uViewAspect.value = aspect;
    };
    syncLayout();
    ctx.onResize(syncLayout);

    // 保持背景完全透明（alpha = 0）
    ctx.renderer.setClearColor(0x000000, 0);

    await ctx.runLoop(duration, (p, timeSec) => {
      const baseW = Math.min(aspect * 1.72, 2.35);

      // 整體淡出（最後 26%）
      const fadeOut = 1 - easeInOutCubic(clamp01((p - 0.74) / 0.26));

      // 筆刷自左衝出（0..24%）
      const sweepP = easeOutCubic(clamp01(p / 0.24));
      brushMat.uniforms.uSweep.value = sweepP * 1.18;
      brushMat.uniforms.uAlpha.value = fadeOut;
      brushMat.uniforms.uTime.value = timeSec;
      const brushScale = baseW * (0.94 + 0.06 * sweepP);
      brushMesh.scale.set(brushScale, brushScale, 1);

      // 文字重擊切入（10%..26%）
      const textIn = clamp01((p - 0.10) / 0.16);
      const textEase = easeOutBack(textIn);
      const punchScale = baseW * 0.82 * (1.72 - 0.72 * textEase);
      textMesh.scale.set(punchScale, punchScale, 1);
      textMat.opacity = clamp01(textIn * 1.8) * fadeOut;

      // 扭曲震波（12%..64%）
      const waveP = clamp01((p - 0.12) / 0.52);
      shockMat.uniforms.uRadius.value = easeOutCubic(waveP) * Math.max(aspect, 1.0) * 1.15;
      shockMat.uniforms.uAlpha.value =
        waveP > 0 && waveP < 1 ? Math.sin(waveP * Math.PI) * 0.95 * fadeOut : 0;
      shockMat.uniforms.uTime.value = timeSec;

      // 鏡頭撞擊震動（12%..48% 指數衰減）
      let sx = 0;
      let sy = 0;
      let rot = 0;
      if (p > 0.11 && p < 0.55) {
        const sp = (p - 0.11) / 0.44;
        const decay = Math.exp(-sp * 5.8);
        sx = Math.sin(sp * 46.0) * 0.055 * decay;
        sy = Math.cos(sp * 58.0) * 0.042 * decay;
        rot = Math.sin(sp * 38.0) * 0.022 * decay;
      }
      camera.position.set(sx, sy, 3);
      camera.rotation.z = rot;

      ctx.renderer.render(scene, camera);
    });
  } catch (err) {
    console.warn("[FX3D.objection] 異常：", err);
    ctx.dispose();
  }
}

/* ============================================================================
 * 4. FX3D.reveal({ src, duration = 1600 })
 * 結局圖墨暈揭幕（ink_bleed + paper_fiber + 金色上升塵埃，末幀停在完整清晰圖）
 * ========================================================================== */
const REVEAL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const REVEAL_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSrc;
uniform sampler2D uInk;
uniform sampler2D uPaper;
uniform sampler2D uNoise;
uniform float uProgress;
uniform float uTime;
uniform float uViewAspect;
uniform float uImgAspect;
varying vec2 vUv;
${GLSL_COVER_UV}

void main() {
  vec2 cUv = coverUv(vUv, uViewAspect, uImgAspect);
  vec3 imgCol = texture2D(uSrc, clamp(cUv, 0.001, 0.999)).rgb;

  if (uProgress >= 0.999) {
    gl_FragColor = vec4(imgCol, 1.0);
    return;
  }

  // 以縱橫比置中取樣 ink_bleed，讓墨暈從畫面中央自然向外擴散
  vec2 inkUv = (vUv - 0.5) * vec2(min(1.0, uViewAspect / 1.35), 1.0) * 0.92 + 0.5;
  float ink = texture2D(uInk, clamp(inkUv, 0.0, 1.0)).r;
  float paper = texture2D(uPaper, vUv * vec2(uViewAspect * 1.1, 1.1)).r;
  float cloud = texture2D(uNoise, vUv * vec2(uViewAspect * 0.85, 0.85) + vec2(uTime * 0.03, -uTime * 0.04)).r;

  // 由中心向外滲開的水墨場：中心高、外圍低，搭配宣紙纖維碎裂邊緣
  float rad = length((vUv - 0.5) * vec2(uViewAspect * 0.78, 1.0));
  float bleedField = ink * 0.74 + (1.0 - clamp(rad * 1.12, 0.0, 1.0)) * 0.26 + (paper * 0.55 + cloud * 0.45 - 0.5) * 0.24;

  // 擴散門檻：1.08 -> -0.24，前 88% 優雅勻速暈開，最後 12% 沉靜定格於完整清晰原圖
  float revealP = clamp(uProgress / 0.88, 0.0, 1.0);
  float threshold = mix(1.08, -0.24, revealP);
  float mask = smoothstep(threshold - 0.08, threshold + 0.09, bleedField);

  // 未揭幕底色：濃墨帶微弱舊宣紙纖維感
  vec3 inkBase = mix(vec3(0.032, 0.022, 0.025), vec3(0.085, 0.062, 0.052), paper * 0.65);

  // 墨暈邊緣：淡淡暗金＋濕墨浸潤光暈（最後平滑消退）
  float edgeBand = mask * (1.0 - mask) * 4.0 * (1.0 - smoothstep(0.80, 0.96, uProgress));
  vec3 goldInkRim = mix(vec3(0.32, 0.06, 0.07), vec3(0.84, 0.64, 0.30), paper * 0.65 + 0.35);

  vec3 col = mix(inkBase, imgCol, mask);
  col += goldInkRim * edgeBand * 0.55;

  gl_FragColor = vec4(col, 1.0);
}
`;

const GOLD_DUST_VERT = /* glsl */ `
attribute vec3 aSeed; // x: startX, y: startY, z: speed/phase
uniform float uProgress;
uniform float uTime;
uniform float uDpr;
varying float vAlpha;

void main() {
  float rise = uTime * (0.065 + aSeed.z * 0.075);
  float x = aSeed.x + sin(uTime * (0.9 + aSeed.z) + aSeed.y * 12.0) * 0.035;
  float y = fract(aSeed.y + rise);

  vec2 ndc = vec2(x, y) * 2.0 - 1.0;
  gl_Position = vec4(ndc, 0.0, 1.0);

  // 隨揭幕淡入，接近定格時漸漸沉靜消散
  float env = smoothstep(0.06, 0.26, uProgress) * smoothstep(1.0, 0.78, uProgress);
  float twinkle = 0.55 + 0.45 * sin(uTime * 5.0 + aSeed.z * 25.0);
  float yFade = smoothstep(0.0, 0.15, y) * smoothstep(1.0, 0.82, y);
  vAlpha = env * twinkle * yFade * 0.78;
  gl_PointSize = (6.0 + aSeed.z * 11.0) * uDpr;
}
`;

const GOLD_DUST_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSprite;
varying float vAlpha;
void main() {
  vec4 sp = texture2D(uSprite, gl_PointCoord);
  if (sp.a < 0.01) discard;
  vec3 gold = vec3(0.96, 0.80, 0.44);
  gl_FragColor = vec4(sp.rgb * gold, sp.a * vAlpha);
}
`;

export async function reveal({ src, duration = 1600 } = {}) {
  if (!isSupported() || !src) return;
  const ctx = createOverlayContext();
  if (!ctx) return;

  try {
    const [srcTex, inkTex, paperTex, noiseTex, dustTex] = await Promise.all([
      ctx.loadTexture(src, { fallbackColor: [18, 14, 12, 255] }),
      ctx.loadTexture(TEX_BASE + "ink_bleed.png", {
        fallbackColor: [255, 255, 255, 255],
      }),
      ctx.loadTexture(TEX_BASE + "paper_fiber.png", {
        repeat: true,
        fallbackColor: [128, 128, 128, 255],
      }),
      ctx.loadTexture(TEX_BASE + "noise_cloud.png", {
        repeat: true,
        fallbackColor: [128, 128, 128, 255],
      }),
      ctx.loadTexture(TEX_BASE + "dust_sprite.png", {
        fallbackColor: [255, 240, 200, 255],
      }),
    ]);
    if (ctx.isDisposed || !srcTex) {
      ctx.dispose();
      return;
    }

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const quadGeo = ctx.trackGeo(new THREE.PlaneGeometry(2, 2));
    const revMat = ctx.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: REVEAL_VERT,
        fragmentShader: REVEAL_FRAG,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uSrc: { value: srcTex },
          uInk: { value: inkTex },
          uPaper: { value: paperTex },
          uNoise: { value: noiseTex },
          uProgress: { value: 0 },
          uTime: { value: 0 },
          uViewAspect: { value: window.innerWidth / Math.max(1, window.innerHeight) },
          uImgAspect: { value: srcTex.userData.aspect || 16 / 9 },
        },
      })
    );
    scene.add(new THREE.Mesh(quadGeo, revMat));

    // 淡淡金色上升塵埃粒子
    const COUNT = 64;
    const pGeo = ctx.trackGeo(new THREE.BufferGeometry());
    const pos = new Float32Array(COUNT * 3);
    const seeds = new Float32Array(COUNT * 3);
    for (let i = 0; i < COUNT; i++) {
      seeds[i * 3 + 0] = Math.random();
      seeds[i * 3 + 1] = Math.random();
      seeds[i * 3 + 2] = Math.random();
    }
    pGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    pGeo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 3));
    const dustMat = ctx.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: GOLD_DUST_VERT,
        fragmentShader: GOLD_DUST_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uSprite: { value: dustTex },
          uProgress: { value: 0 },
          uTime: { value: 0 },
          uDpr: { value: Math.min(window.devicePixelRatio || 1, MAX_DPR) },
        },
      })
    );
    const dustPts = new THREE.Points(pGeo, dustMat);
    dustPts.frustumCulled = false;
    scene.add(dustPts);

    ctx.onResize((w, h) => {
      revMat.uniforms.uViewAspect.value = w / Math.max(1, h);
      dustMat.uniforms.uDpr.value = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    });

    await ctx.runLoop(duration, (p, timeSec) => {
      revMat.uniforms.uProgress.value = p >= 1 ? 1 : easeInOutCubic(p);
      revMat.uniforms.uTime.value = timeSec;
      dustMat.uniforms.uProgress.value = p;
      dustMat.uniforms.uTime.value = timeSec;
      dustPts.visible = p < 0.99;
      ctx.renderer.render(scene, camera);
    });
  } catch (err) {
    console.warn("[FX3D.reveal] 異常：", err);
    ctx.dispose();
  }
}

export const FX3D = {
  version: "1.0.0",
  isSupported,
  walk,
  burn,
  objection,
  reveal,
};

if (typeof window !== "undefined") {
  window.FX3D = FX3D;
}

export default FX3D;
