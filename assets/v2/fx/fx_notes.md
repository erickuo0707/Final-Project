# `v2` 全場景 Three.js + Shader 特效素材說明（`assets/v2/fx/`）

本資料夾存放 6 個美術館場景之深度圖、光源遮罩、螢幕／玻璃反光遮罩與 2F B 展廳專用女子倒影剪影。所有全畫面圖皆與對應 `assets/scene_*.jpg` 同為 `1376 × 768`、逐像素對齊。

---

## 1. 共通產生方式

- **深度圖（`scene_<key>_depth.png`，`1376 × 768` 灰階 `L`）**
  - 使用本機 Python（`torch` CPU + `transformers`）執行 **`depth-anything/Depth-Anything-V2-Small-hf`** 單目深度估計模型（非生圖模型）。
  - 推論結果以 `bicubic` 雙三次插值還原至 `1376 × 768`，確認 **白＝近、黑＝遠**（前景地板／桌面均值皆高於遠景牆面／走廊），再以 `0.5%`–`99.5%` 分位數正規化至 `0..255`，最後套用 **`2.0px` 高斯模糊**消除邊緣鋸齒。
- **光源與光錐遮罩（`scene_<key>_light_mask.png`，`1376 × 768` 灰階 `L`）**
  - 使用 Python（`numpy`、`Pillow`），依各場景實際燈具像素位置建立幾何有向光錐與光源高光核（中心最白、向外與向下平滑衰減），並以原圖受光區亮度微微調變，最後套用 **`1.8px` 高斯柔化**，供 Shader 驅動電壓微閃與光束浮塵。
- **玻璃／螢幕遮罩（`scene_<key>_glass_mask.png` / `scene_<key>_screen_mask.png`，`1376 × 768` 灰階 `L`）**
  - 依原圖螢幕／玻璃實際四邊形頂點像素掃描繪製純白遮罩，套用 **`3.0px` 高斯羽化**，供 Shader 做斜向反光或 CRT 掃描線／雜訊。
- **女子倒影剪影（`ghost_silhouette.png`，`400 × 700` `RGBA`）**
  - 以專案既有 AI 生成之 1940 年代旗袍女子參考圖為輪廓底稿，經 Python 進行去五官化、柔化邊緣、淡青白色（`RGB 172–245, 222–254, 232–255`）調色與下緣霧化消散（最高透明度約 `70%`），搭配 `scene_museum_glass_mask.png` 使用。

---

## 2. 各場景遮罩清單與像素座標（基準 `1376 × 768`）

> 座標採左上原點 `(x, y)` 與寬高 `(w × h)`；正規化 UV 以 `u = x / 1376`、`v = y / 768`（左上原點，對應 `v2/fx.js` 之 `vUv`）。

### (1) 2F B 展廳 — `museum`（← `assets/scene_museum.jpg`）
- 檔案：`scene_museum_depth.png`、`scene_museum_glass_mask.png`、`scene_museum_light_mask.png`、`ghost_silhouette.png`

| 區域 | 對應檔案 | 左上 `(x, y)` | 寬 × 高 | 正規化 UV `(u, v)` |
| --- | --- | --- | --- | --- |
| 《海霧港灣》內框玻璃／畫布 | `scene_museum_glass_mask.png` | `(519, 241)` | `340 × 227` | `u: 0.3772..0.6243`, `v: 0.3138..0.6094` |
| 中央投射燈頭 | `scene_museum_light_mask.png` | `(673, 52)` | `30 × 22`（中心 `688, 63`） | `u: 0.5000`, `v: 0.0820` |
| 中央投射光錐 | `scene_museum_light_mask.png` | `(440, 52)` | `496 × 458` | `u: 0.3198..0.6802`, `v: 0.0677..0.6641` |
| 左右天花板軌道燈頭（6 顆） | `scene_museum_light_mask.png` | 中心 `(180,90)` `(301,172)` `(362,209)` `(1203,90)` `(1081,174)` `(1058,185)` | 各約 `16–26 × 14–20` | — |
| 女子倒影剪影有效區 | `ghost_silhouette.png`（`400 × 700`） | `(62, 40)` | `276 × 456`（下緣平滑淡出為 0） | 建議疊於畫作玻璃區內 |

### (2) 1F 保全中控區 — `security`（← `assets/scene_security.jpg`）
- 檔案：`scene_security_depth.png`、`scene_security_light_mask.png`、`scene_security_screen_mask.png`

| 區域 | 對應檔案 | 左上 `(x, y)` / 頂點 | 寬 × 高 | 正規化 UV `(u, v)` |
| --- | --- | --- | --- | --- |
| 左側 4 分割監視器螢幕（梯形） | `scene_security_screen_mask.png` | 頂點 `(61,417) (225,422) (226,563) (66,590)` | 外框 `165 × 173` | `u: 0.0443..0.1642`, `v: 0.5430..0.7682` |
| 右側主機終端機螢幕（梯形） | `scene_security_screen_mask.png` | 頂點 `(270,425) (403,428) (403,530) (272,549)` | 外框 `133 × 124` | `u: 0.1962..0.2929`, `v: 0.5534..0.7148` |
| 警報分區面板小型 LCD 顯示窗 | `scene_security_screen_mask.png` | `(1076, 345)` | `49 × 22` | `u: 0.7820..0.8176`, `v: 0.4492..0.4779` |
| 中央頂部投射燈與巡邏圖光錐 | `scene_security_light_mask.png` | `(473, 52)`（燈頭中心 `688, 63`） | `430 × 400` | `u: 0.3438..0.6563`, `v: 0.0677..0.5885` |
| 右牆警報面板發光 LED 陣列 | `scene_security_light_mask.png` | `(922, 306)` | `150 × 142` | `u: 0.6701..0.7791`, `v: 0.3984..0.5833` |
| 兩側軌道燈頭與右側拱門微光 | `scene_security_light_mask.png` | 軌道燈 `(180,90)` `(301,172)` `(1203,90)` `(1080,174)`；拱門 `(1236,285)` | 拱門光暈 `96 × 190` | — |

### (3) B1 地下器材室 — `basement`（← `assets/scene_basement.jpg`）
- 檔案：`scene_basement_depth.png`、`scene_basement_light_mask.png`（本場景無螢幕／大型反光玻璃，不產出 `screen_mask`）

| 區域 | 對應檔案 | 左上 `(x, y)` | 寬 × 高 | 正規化 UV `(u, v)` |
| --- | --- | --- | --- | --- |
| 工作桌檯燈燈頭與斜射光錐（涵蓋勤務簿受光區） | `scene_basement_light_mask.png` | `(750, 246)`（燈頭中心 `1042, 262`，朝左下約 `112°`） | `410 × 310` | `u: 0.5451..0.8430`, `v: 0.3203..0.7240` |
| 後方出口門頂燈與光錐 | `scene_basement_light_mask.png` | `(404, 158)`（燈頭中心 `532, 168`） | `256 × 300` | `u: 0.2936..0.4797`, `v: 0.2057..0.5964` |
| 門上 EXIT 燈箱 | `scene_basement_light_mask.png` | `(506, 198)` | `52 × 25` | `u: 0.3677..0.4055`, `v: 0.2578..0.2904` |

### (4) 1F 西側裝卸區 — `loading_dock`（← `assets/scene_loading_dock.jpg`）
- 檔案：`scene_loading_dock_depth.png`、`scene_loading_dock_light_mask.png`（無螢幕／玻璃反光需求，不產出 `screen_mask`）

| 區域 | 對應檔案 | 左上 `(x, y)` | 寬 × 高 | 正規化 UV `(u, v)` |
| --- | --- | --- | --- | --- |
| 作業台正上方工業吊燈與光錐 | `scene_loading_dock_light_mask.png` | `(189, 234)`（燈泡中心 `399, 248`） | `420 × 336` | `u: 0.1374..0.4426`, `v: 0.3047..0.7422` |
| 天花板桁架 4 盞投射燈與光束 | `scene_loading_dock_light_mask.png` | 燈頭中心 `(432,156)` `(592,129)` `(848,87)` `(1097,45)` | 光錐涵蓋 `y: 35..290` | — |
| 3 處地面暖色警示地燈 | `scene_loading_dock_light_mask.png` | 中心 `(93,623)` `(819,511)` `(1306,542)` | 各含光暈約 `80–110 × 60–70` | — |

### (5) B1 修復室 R-07 — `restoration`（← `assets/scene_restoration.jpg`）
- 檔案：`scene_restoration_depth.png`、`scene_restoration_light_mask.png`、`scene_restoration_screen_mask.png`

| 區域 | 對應檔案 | 左上 `(x, y)` / 頂點 | 寬 × 高 | 正規化 UV `(u, v)` |
| --- | --- | --- | --- | --- |
| 右牆背光底片燈箱玻璃面（反光＋背光） | `scene_restoration_screen_mask.png` & `light_mask` | 頂點 `(1139,330) (1272,299) (1273,448) (1139,441)` | 外框 `134 × 149` | `u: 0.8278..0.9251`, `v: 0.3893..0.5833` |
| 左側工作台方形玻璃放大鏡 | `scene_restoration_screen_mask.png` | `(212, 600)` | `51 × 35` | `u: 0.1541..0.1911`, `v: 0.7813..0.8268` |
| 畫架上方暖色懸臂工作燈與光錐 | `scene_restoration_light_mask.png` | `(453, 74)`（燈泡中心 `688, 92`） | `470 × 350` | `u: 0.3292..0.6708`, `v: 0.0964..0.5521` |
| 畫布前方水平紫外線燈管與向下紫光區 | `scene_restoration_light_mask.png` | 燈管 `(676, 297)`–`(882, 315)`；照射光束 `(645, 300)` | 燈管 `206 × 18`；照射區 `270 × 182` | `u: 0.4913..0.6410`, `v: 0.3867..0.4102` |
| 兩側天花板軌道燈頭（4 顆） | `scene_restoration_light_mask.png` | 中心 `(180,90)` `(301,172)` `(1203,90)` `(1080,174)` | 各約 `20 × 16` | — |

### (6) 2F 策展人辦公室 — `curator_office`（← `assets/scene_curator_office.jpg`）
- 檔案：`scene_curator_office_depth.png`、`scene_curator_office_light_mask.png`
- **備註**：`assets/scene_curator_office.jpg` 原圖畫面中為綠色銀行家檯燈、翻開清冊、黃銅木匣與右側拱窗，**並無電腦螢幕**；配合 `v2/fx.js` 對 `curator_office` 設為 `scan: 1` 的行為，刻意不產出 `scene_curator_office_screen_mask.png`（程式會安全退回全黑 `blank`，避免在書本或窗戶上出現錯誤的 CRT 掃描線）。

| 區域 | 對應檔案 | 左上 `(x, y)` | 寬 × 高 | 正規化 UV `(u, v)` |
| --- | --- | --- | --- | --- |
| 桌上綠色銀行家檯燈罩、燈泡與向右下照射光錐 | `scene_curator_office_light_mask.png` | `(480, 372)`（燈源中心 `565, 412`，朝右下約 `62°`） | `400 × 290` | `u: 0.3488..0.6395`, `v: 0.4844..0.8620` |
| 天花板小型嵌燈與向下微弱光束 | `scene_curator_office_light_mask.png` | `(440, 28)`（燈頭中心 `509, 39`） | `140 × 180` | `u: 0.3198..0.4215`, `v: 0.0365..0.2708` |

---

## 3. 2F B 展廳分層視差（`museum`）

`v2/fx.js` 的 `gallery` 設定 `layers: 1` 時，改用以下 3 個檔案取代原圖與深度圖做視差；任一檔載入失敗，或顯示卡貼圖單元少於 9 個時，自動退回原本的深度圖視差。

| 檔案 | 內容 |
| --- | --- |
| `scene_museum_layer_base.webp` | L1 底圖（`1376 × 768`）：展廳背景，已移除中央展牆、畫作、光束與圍欄並補好後方 |
| `scene_museum_layers.webp` | L2 展牆、L3 畫作、L4 光束、L5 圍欄，4 層 RGBA 由上而下直排（`1376 × 3072`，每層 `1376 × 768`） |
| `scene_museum_layer_depth.png` | L1 用的深度圖：由 `scene_museum_depth.png` 去掉展牆／畫作／圍欄區域，再逐列水平內插補成遠景 |

- 產生方式：Antigravity 的 banana3-25d-parallax Skill（Nano Banana 3 拆層），以 ORB 特徵比對對齊到 `assets/scene_museum.jpg`（縮放約 1.025、位移約 3px），再用 LAB 色彩轉移把亮度與色調調回原圖。
- 各層固定深度（與深度圖同尺度，白＝近）：L2 `.41`、L3 `.44`、L4 `.47`、L5 `.72`。玻璃反光、人影與手印跟著 L3 畫作移動，被 L5 圍欄擋住的地方不顯示。
- L5 圍欄由 Nano Banana 重繪，柱子比原圖略高；原圖地面上的畫作倒影在 L1 中沒有保留。
