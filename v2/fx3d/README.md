# FX3D — Three.js + GLSL 動畫模組

本模組為「霧港館的第六個人（v2）」提供紙嫁衣式中式懸疑風格的 2.5D 場景轉場與劇情演出動畫，採用純本機 Three.js ES Module 與單趟自訂 GLSL Shader，不依賴任何外部 CDN。

---

## 目錄結構

```text
v2/fx3d/
├── fx3d.js          # 主模組（ES Module，載入後同時掛載 window.FX3D）
├── demo.html        # 獨立測試頁（含 4 支動畫與 5 種移動方向按鈕）
├── README.md        # 本說明文件
└── vendor/
    ├── three.module.min.js   # Three.js v0.176.0 官方 minified ESM
    ├── three.core.min.js     # three.module.min.js 相對路徑依賴
    └── LICENSE               # Three.js MIT 授權條款
```

---

## 快速接入

### 方式一：在 `v2/index.html` 載入並使用全域 `window.FX3D`

```html
<script type="module" src="./fx3d/fx3d.js"></script>
```

載入完成後，其他腳本可直接呼叫 `window.FX3D`：

```js
// 切換場景前先啟動轉場，背景圖可同步切換為目標場景
await window.FX3D?.walk({
  from: "../assets/scene_museum.jpg",
  to: "../assets/scene_curator_office.jpg",
  fromDepth: "../assets/v2/fx/scene_museum_depth.png",
  toDepth: "../assets/v2/fx/scene_curator_office_depth.png",
  dir: "right",
  duration: 900,
});
```

### 方式二：在 ES Module 中直接 import

```js
import FX3D, { walk, burn, objection, reveal, isSupported } from "./fx3d/fx3d.js";
```

> **靜態伺服器需求**：因使用原生 ES Module 與 WebGL 貼圖載入，請透過本機或部署後的 HTTP(S) 伺服器開啟（不可直接以 `file://` 開啟）。

---

## API 參考

所有動畫函式皆回傳 `Promise<void>`，播完後自動移除全螢幕 `<canvas>` 並釋放全部 WebGL 資源才 resolve。  
若裝置不支援 WebGL，或系統啟用 `prefers-reduced-motion: reduce`，則**不建立 canvas、不播放動畫，直接 resolve**。

### 1. `FX3D.walk(options)` — 2.5D 深度位移場景轉場

以高密度細分平面搭配灰階深度圖（白近黑遠）產生視差位移與霧氣淡化，支援五種方向；末幀嚴格定格於正面無變形的 `object-fit: cover` 目標場景，避免結束瞬間跳格。

| 參數 | 型別 | 預設值 | 說明 |
| --- | --- | --- | --- |
| `from` | `string` | （選填，缺省時回退 `to`） | 離開的場景圖路徑 |
| `to` | `string` | **必填** | 抵達的場景圖路徑 |
| `fromDepth` | `string` | （選填） | `from` 對應深度圖（白近黑遠）；未提供時使用中性平面深度 |
| `toDepth` | `string` | （選填） | `to` 對應深度圖（白近黑遠）；未提供時使用中性平面深度 |
| `dir` | `"forward" \| "left" \| "right" \| "up" \| "down"` | `"forward"` | 移動方向：`forward` 推進走入、`left`/`right` 橫移轉身相鄰房間、`up`/`down` 上下樓層 |
| `duration` | `number` | `900` | 動畫總時長（毫秒） |

**建議接法（無縫換景）**：
```js
const walkPromise = window.FX3D.walk({
  from: prevSceneUrl,
  to: nextSceneUrl,
  fromDepth: prevDepthUrl,
  toDepth: nextDepthUrl,
  dir: "forward",
  duration: 900,
});
// 在 overlay 蓋住畫面期間更新底層場景圖，確保 resolve 移除 canvas 時零閃爍
sceneImgEl.src = nextSceneUrl;
await walkPromise;
```

---

### 2. `FX3D.burn(options)` — 宣紙燃燒轉場

從隨機（或指定）起火點向外擴散灼燒舊場景，結合 `paper_fiber.png`、`noise_cloud.png` 與 `burn_gradient.png` 呈現「焦黑 → 深紅 → 橘紅 → 金黃」火舌邊緣，並伴隨火星粒子飄散，顯露目標場景。

| 參數 | 型別 | 預設值 | 說明 |
| --- | --- | --- | --- |
| `from` | `string` | （選填） | 被燒毀的舊場景圖路徑 |
| `to` | `string` | **必填** | 燃燒後顯露的新場景圖路徑 |
| `duration` | `number` | `1200` | 動畫總時長（毫秒） |
| `origin` | `[number, number] \| null` | `null`（隨機） | 選填，正規化 UV 起火點 `[x, y]`（範圍 `0..1`） |

```js
await window.FX3D.burn({
  from: "../assets/scene_museum.jpg",
  to: "../assets/scene_restoration.jpg",
  duration: 1200,
});
```

---

### 3. `FX3D.objection(options)` — 法庭「異議！」演出

於透明背景疊層（`z-index: 25`）上播放：朱紅毛筆橫刷（`objection_brush.png` 搭配飛白掃刷 shader）→ 粗白字深紅描邊書法文字撞擊放大 → 畫面中心向外擴散的徑向扭曲震波與鏡頭阻尼震動 → 淡出收尾。

| 參數 | 型別 | 預設值 | 說明 |
| --- | --- | --- | --- |
| `text` | `string` | `"異議！"` | 顯示文字（如 `"異議！"`、`"等等！"`、`"看招！"`） |
| `duration` | `number` | `1100` | 動畫總時長（毫秒） |

```js
await window.FX3D.objection({ text: "異議！", duration: 1100 });
```

---

### 4. `FX3D.reveal(options)` — 結局插畫墨暈揭幕

以濃墨宣紙為底，透過 `ink_bleed.png` 讓結局插畫自畫面中央如水墨般自然暈染展開，伴隨暗金墨緣與淡淡上升的金色塵埃（`dust_sprite.png`），最終定格在完整清晰的結局插畫。

| 參數 | 型別 | 預設值 | 說明 |
| --- | --- | --- | --- |
| `src` | `string` | **必填** | 結局插畫路徑（如 `../assets/v2/ending_studio.png` 或 `../assets/v2/ending_dawn.png`） |
| `duration` | `number` | `1600` | 動畫總時長（毫秒） |

```js
const p = window.FX3D.reveal({
  src: "../assets/v2/ending_studio.png",
  duration: 1600,
});
endingImgEl.src = "../assets/v2/ending_studio.png";
await p;
```

---

### 5. `FX3D.isSupported()` — 環境支援檢查

回傳 `boolean`：同時滿足「支援 WebGL」且「未啟用 `prefers-reduced-motion: reduce`」時為 `true`。

---

## 素材路徑說明

- **內建通用貼圖**：模組內部以 `import.meta.url` 自動解析 `../../assets/v2/fx/tex/`（`noise_cloud.png`、`paper_fiber.png`、`burn_gradient.png`、`ink_bleed.png`、`dust_sprite.png`）與 `../../assets/v2/fx/story/`（`objection_brush.png`），無論從 `v2/index.html` 或 `v2/fx3d/demo.html` 載入皆可正確定位。
- **呼叫端傳入路徑**：`from`、`to`、`fromDepth`、`toDepth`、`src` 皆相對於**目前頁面 URL**（在 `v2/index.html` 中使用 `../assets/...`，在 `v2/fx3d/demo.html` 中使用 `../../assets/...`）。
- 若單一貼圖暫時載入失敗，模組會回退至安全純色貼圖，不會拋出未捕獲例外或卡死 Promise。

---

## 效能與相容性設計

- **全螢幕疊層樣式**：建立 `<canvas class="fx3d-canvas">`，套用 `position:fixed; inset:0; width:100vw; height:100vh; z-index:25; pointer-events:none;`。
- **手機效能最佳化**：
  - `renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))`，避免高 DPR 裝置過度填充像素。
  - 全部 4 支動畫皆採**單趟直接渲染**（無額外離屏後處理 RenderTarget 鏈），目標維持 60fps。
  - `antialias: false`、`stencil: false`，降低行動 GPU 記憶體與頻寬消耗。
- **零記憶體洩漏**：每次動畫結束（含異常中斷）皆自動取消 `requestAnimationFrame`、解除 `resize` 監聽，逐一呼叫所有 `geometry.dispose()`、`material.dispose()`、`texture.dispose()`、`renderer.dispose()`，並從 DOM 移除 `<canvas>`。
- **無障礙與降級**：偵測到 `prefers-reduced-motion: reduce` 或無可用 WebGL context 時立即 resolve，不阻斷遊戲流程。

---

## 本機測試方式

在專案根目錄啟動任一靜態伺服器：

```bash
python3 -m http.server 8000
```

開啟瀏覽器前往 `http://localhost:8000/v2/fx3d/demo.html`，即可測試所有動畫、切換移動方向，並即時觀察畫面上方的 `activeCanvas` 計數（播完必歸零）。

### 實測環境與瀏覽器支援

| 瀏覽器 / 環境 | 測試狀態 | 備註 |
| --- | --- | --- |
| **Google Chrome `158.0.8127.36`**（Linux Headless / ANGLE SwiftShader WebGL，viewport `1280×720`、`dpr=1.5`） | 已完成自動化與畫面實測 | 全部 4 支動畫（含 `walk` 5 方向）0 console error、0 請求失敗、結束後殘留 canvas 數為 `0`；`prefers-reduced-motion: reduce` 驗證 2ms 內直接 resolve 且不建立 canvas；`walk` 末幀與 `object-fit: cover` 底圖逐像素對齊 |
| **Chrome / Edge（Desktop & Android，WebGL 1/2）** | 相容設計 | 使用標準 ES Module 與 GLSL ES 1.00，無實驗性擴充 |
| **Safari（macOS & iOS 15+）/ Firefox** | 相容設計 | 僅使用標準 Three.js `ShaderMaterial`（`precision highp float`）與 `CanvasTexture`，建議實機確認書法字型回退表現 |
