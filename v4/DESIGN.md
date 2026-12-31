# v4：Blender 場景版（試作）

- 七個房間（B 展廳、中控區、器材室、裝卸區、修復室、策展人辦公室、法庭）都是 Blender 模型與烘焙光影；結局的舊畫室沿用 v3 的程式建模。
- 謎題、證物、法庭邏輯與 v3 相同；存檔鍵 `fogharbor_v4_save`，與 v2、v3 分開。
- `models/gallery.glb`：展廳模型（meshopt 壓縮、WebP 貼圖）；`gallery_lmA/B.webp`＋`gallery_lm.json`：Cycles 烘焙的光照貼圖與亮度範圍。
- 其他房間：`models/<房間>.glb`＋`<房間>_lmA/B.webp`＋`<房間>_lm.json`。先載展廳就能開始玩，其餘依遊玩順序在背景下載；還沒載完就走進去會顯示載入畫面。
- `blender_rooms.js`：載入模型、光照貼圖、房間校正反射、地板即時倒影（`?nomirror` 可關閉；手機預設關閉）。
- 人物：`models/zhou.glb` 由手繪立繪轉成的立體模型（輪廓充氣成形、正面投影原畫），轉換腳本在 Blender 端。
- 素材：Poly Haven（CC0）、MakeHuman 系統素材（CC0）、CMU 動作捕捉（過場動畫）。壁布圖樣自製。
- 法庭的林書妍、陳建中、王冠宇是有骨架的 3D 角色（`models/char_<id>.glb`，含 idle／walk 兩段動作），由 `world.js` 的 `rigPerson` 控制；其他人物仍是立繪。
