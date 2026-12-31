/* v4：Blender 建模＋烘焙光影的房間。
 * 模型與貼圖在 Blender 製作，間接光事先用 Cycles 算好存成光照貼圖；遊戲端只負責反射、玻璃與會動的光。
 */
import * as THREE from "../v2/fx3d/vendor/three.module.min.js";
import { GLTFLoader } from "./vendor/GLTFLoader.js";
import { MeshoptDecoder } from "./vendor/meshopt_decoder.module.js";

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const loadGLB = (url, onP) => new Promise((ok, no) => loader.load(url, ok, onP, no));
const loadTex = (url) => new THREE.TextureLoader().loadAsync(url);
export const assets = {}; // 名稱 → gltf 場景 / 光照貼圖

export async function loadGallery(onProgress) {
  const part = {}; const tick = (k) => (e) => { if (e.total) { part[k] = e.loaded / e.total; onProgress?.(((part.g || 0) * 7 + (part.z || 0) * 2) / 9); } };
  const [room, zhou, A, B, meta] = await Promise.all([
    loadGLB("models/gallery.glb", tick("g")), loadGLB("models/zhou.glb", tick("z")),
    loadTex("models/gallery_lmA.webp"), loadTex("models/gallery_lmB.webp"), fetch("models/gallery_lm.json").then((r) => r.json()),
  ]);
  for (const t of [A, B]) lightTex(t);
  assets.gallery = { scene: room.scene, lm: { A, B }, range: meta.range }; assets.zhou = zhou.scene;
}

export async function loadRoom(id) {
  const [room, A, B, meta] = await Promise.all([loadGLB(`models/${id}.glb`), loadTex(`models/${id}_lmA.webp`), loadTex(`models/${id}_lmB.webp`), fetch(`models/${id}_lm.json`).then((r) => r.json())]);
  if (id === "courtroom") await loadChars();
  for (const t of [A, B]) lightTex(t);
  assets[id] = { scene: room.scene, lm: { A, B }, range: meta.range };
}
// 有骨架的角色：models/char_<id>.glb，內含 idle、walk 兩段動作
export const CHARS = ["curator", "guard", "cleaner"];
async function loadChars() { assets.chars = Object.fromEntries(await Promise.all(CHARS.map(async (id) => [id, await loadGLB(`models/char_${id}.glb`)]))); }
export function cloneRig(src) { // 複製帶骨架的模型：骨頭要重新對應到新的節點
  const copy = src.clone(), from = [], to = []; src.traverse((o) => from.push(o)); copy.traverse((o) => to.push(o));
  from.forEach((o, i) => { if (o.isSkinnedMesh) { const m = to[i]; m.material = o.material.clone(); m.bind(new THREE.Skeleton(o.skeleton.bones.map((b) => to[from.indexOf(b)]), o.skeleton.boneInverses), o.bindMatrix); } });
  return copy;
}
const lightTex = (t) => { t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.channel = 1; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; };

// ---------------------------------------------------------------- 著色器補丁
// 1) 反射圖依房間大小校正，倒影才會貼在正確的牆面  2) 光照貼圖已含漫射，環境圖只負責反光  3) 暗處的反光壓低
const IBL = THREE.ShaderChunk.envmap_physical_pars_fragment;
function boxProject(src) {
  return src.replace("vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );", `
      vec3 wp = cameraPosition + ( vec4( - vViewPosition, 0. ) * viewMatrix ).xyz;
      if ( all( greaterThan( wp, uBoxMin - .1 ) ) && all( lessThan( wp, uBoxMax + .1 ) ) ) {
        vec3 a = ( uBoxMax - wp ) / reflectVec, b = ( uBoxMin - wp ) / reflectVec, m = max( a, b );
        reflectVec = normalize( wp + reflectVec * max( .01, min( min( m.x, m.y ), m.z ) ) - uBoxC );
      }
      vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );`);
}
export function patch(mat, box, { baked = false, mirror = null } = {}) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uBoxMin = { value: box.min }; sh.uniforms.uBoxMax = { value: box.max }; sh.uniforms.uBoxC = { value: box.center };
    let f = sh.fragmentShader.replace("#include <envmap_physical_pars_fragment>", boxProject(IBL));
    let maps = THREE.ShaderChunk.lights_fragment_maps;
    if (baked) {
      maps = maps.replace("iblIrradiance += getIBLIrradiance( geometryNormal );", "");
      maps += `
      float lmL = dot( lightMapIrradiance, vec3( .3333 ) );
      radiance *= mix( clamp( .25 + lmL * .6, .25, 1. ), clamp( .62 + lmL * .5, .62, 1.5 ), metalnessFactor );`;
    }
    if (mirror) {
      sh.uniforms.tMirror = mirror.tex; sh.uniforms.uMRes = mirror.res; sh.uniforms.uMOn = mirror.on;
      maps += `
      if ( uMOn > .5 ) {
        vec2 suv = gl_FragCoord.xy / uMRes;
        vec3 nW = inverseTransformDirection( normal, viewMatrix );
        suv.y = 1. - suv.y; suv += nW.xz * vec2( .05, .05 );
        float bl = ( .0012 + material.roughness * .011 ) * ( 1. + 2. / max( 1., vViewPosition.z ) );
        vec3 acc = vec3( 0. ); float ws = 0.;
        for ( int i = 0; i < 13; i ++ ) {
          float fi = float( i ), r = sqrt( fi / 13. ), an = fi * 2.39996;
          float w = 1. - r * .6; acc += min( texture2D( tMirror, suv + vec2( cos( an ), sin( an ) * 1.7 ) * r * bl ).rgb, vec3( 6. ) ) * w; ws += w;
        }
        radiance = acc / ws * 1.5;
      }`;
    }
    f = f.replace("#include <lights_fragment_maps>", maps);
    f = f.replace("#include <common>", `#include <common>
uniform vec3 uBoxMin, uBoxMax, uBoxC;${mirror ? "\nuniform sampler2D tMirror; uniform vec2 uMRes; uniform float uMOn;" : ""}`);
    sh.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => `v4_${baked}_${!!mirror}`;
  return mat;
}

// ---------------------------------------------------------------- 地板即時倒影
export function makeMirror(quality) {
  const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType });
  const cam = new THREE.PerspectiveCamera(), u = { tex: { value: rt.texture }, res: { value: new THREE.Vector2(1, 1) }, on: { value: 0 } };
  const clip = new THREE.Vector4(), q = new THREE.Vector4(), plane = new THREE.Plane(), M = new THREE.Matrix4().makeScale(1, -1, 1);
  return { ...u, floor: null, hide: [],
    render(renderer, scene, camera, W, H) {
      if (!quality || !this.floor) { u.on.value = 0; return; }
      const w = Math.max(2, Math.round(W * quality)), h = Math.max(2, Math.round(H * quality)); if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
      u.res.value.set(W, H);
      cam.fov = camera.fov; cam.aspect = camera.aspect; cam.near = camera.near; cam.far = camera.far; cam.updateProjectionMatrix();
      camera.updateMatrixWorld(); cam.matrixAutoUpdate = false;
      // 以 y=0 鏡射相機；再左右翻正讓三角形方向一致
      cam.matrix.copy(camera.matrixWorld).premultiply(M).multiply(new THREE.Matrix4().makeScale(1, -1, 1)); cam.matrixWorld.copy(cam.matrix); cam.matrixWorldInverse.copy(cam.matrix).invert();
      // 斜切近平面：地板以下的東西不進倒影
      plane.set(new THREE.Vector3(0, 1, 0), -.004).applyMatrix4(cam.matrixWorldInverse); clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      const p = cam.projectionMatrix, e = p.elements;
      q.x = (Math.sign(clip.x) + e[8]) / e[0]; q.y = (Math.sign(clip.y) + e[9]) / e[5]; q.z = -1; q.w = (1 + e[10]) / e[14];
      clip.multiplyScalar(2 / clip.dot(q)); e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w; cam.projectionMatrixInverse.copy(p).invert();
      const vis = this.hide.map((o) => o.visible); this.hide.forEach((o) => (o.visible = false)); u.on.value = 0;
      cam.matrixWorldAutoUpdate = false; renderer.setRenderTarget(rt); renderer.render(scene, cam); renderer.setRenderTarget(null);
      this.hide.forEach((o, i) => (o.visible = vis[i])); u.on.value = 1;
    } };
}

// ---------------------------------------------------------------- 把 GLB 拆成「靜態場景＋可互動物件」
const GLOSSY = new Set(["floor", "terraz", "parquet", "planks"]); // 會倒映的亮面地板
export function assemble(a, box, mirror) {
  const group = new THREE.Group(), hs = {}, baked = [], glow = {}; let mirrored = false;
  const root = a.scene; root.updateMatrixWorld(true);
  const meshes = []; root.traverse((o) => { if (o.isMesh) meshes.push(o); });
  for (const src of meshes) {
    let n = src; while (n && !/^(A|B|N)__/.test(n.name)) n = n.parent;
    const [atlas, key] = n.name.split("__"), m = new THREE.Mesh(src.geometry, src.material.clone()); m.matrixAutoUpdate = false; m.matrix.copy(src.matrixWorld); m.matrixWorldNeedsUpdate = true;
    const mat = m.material, nm = mat.name; m.name = nm;
    if (nm === "card") { mat.color.setRGB(.5, .47, .42); patch(mat, box); group.add(m); continue; } // 小說明牌太薄，不用光照貼圖
    if (atlas !== "N") {
      mat.lightMap = a.lm[atlas]; mat.lightMapIntensity = Math.PI * a.range[atlas]; mat.userData.lm0 = mat.lightMapIntensity; baked.push(mat);
      if (nm.includes("leaves")) { mat.side = THREE.DoubleSide; mat.alphaTest = .4; mat.transparent = false; }
      if (nm === "velvet") mat.side = THREE.DoubleSide; // 布幔兩面都看得到
      if (/glass/.test(nm)) { mat.transparent = false; mat.opacity = 1; mat.roughness = .15; }
      if (GLOSSY.has(nm) && atlas === "A") { patch(mat, box, { baked: true, mirror }); mirrored = true; mirror.floor = m; mirror.hide.push(m); mat.envMapIntensity = 1; }
      else patch(mat, box, { baked: true });
      if (mat.map) mat.map.anisotropy = 8; if (mat.normalMap) mat.normalMap.anisotropy = 4;
    } else if (nm === "glass") {
      m.material = patch(new THREE.MeshStandardMaterial({ name: "glass", color: 0x0a0e12, roughness: .03, metalness: 0, transparent: true, opacity: .16, depthWrite: false, envMapIntensity: 2.2 }), box); m.renderOrder = 5;
    } else glow[nm] = mat;
    if (key === "static") group.add(m); else (hs[key.slice(3)] ||= new THREE.Group()).add(m);
  }
  for (const g of Object.values(hs)) { // 樞軸移到物件中心，走近、面向、撿起動畫才會對準
    const c = new THREE.Box3(); g.children.forEach((m) => { m.geometry.computeBoundingBox(); c.union(m.geometry.boundingBox.clone().applyMatrix4(m.matrix)); });
    const p = c.getCenter(new THREE.Vector3()); g.position.copy(p); g.children.forEach((m) => { m.matrix.premultiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)); }); group.add(g);
  }
  return { group, hs, baked, glow, mirrored };
}

// 拍反射圖時才出現的燈具光源：烘焙燈光本身看不見，金屬與玻璃卻需要反射到它們
export function lampProxies(list) {
  const g = new THREE.Group(); g.visible = false; g.name = "probe-lamps";
  for (const { p, s, c, e } of list) { const m = new THREE.Mesh(new THREE.BoxGeometry(...s), new THREE.MeshBasicMaterial({ color: new THREE.Color(...c).multiplyScalar(e) })); m.position.set(...p); m.raycast = () => {}; g.add(m); }
  return g;
}
