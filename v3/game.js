/* 霧港館的第六個人｜3D 版（v3）
 * 從 v2 複製：道具、機關、卷宗、法庭、結局的邏輯完全相同；
 * 差別只在場景改由 world.js 的 3D 房間呈現，v2 的每個熱區對應房間裡的一個 3D 物件。
 * 案件真相、證物、證詞、矛盾配對與結局一律讀取原版 window.GAME_DATA，由程式固定判定；
 * Gemini（/api/ask）只負責自由提問時的證人台詞。
 */
(() => {
  "use strict";
  const GD = window.GAME_DATA;
  const SAVE_KEY = "fogharbor_v3_save"; // 與 v2 分開存檔
  const asset = (p) => "../" + p;
  const $ = (id) => document.getElementById(id);
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const effectsOff = new URLSearchParams(location.search).has("nofx");
  const animateEffects = () => !effectsOff && !reducedMotion.matches;
  document.body.classList.toggle("no-fx", effectsOff);
  // Antigravity 生成的美術放在 assets/v2/；檔案存在才使用，不存在就退回純程式畫面
  const art = {};
  function loadArt(name, onOk) {
    const img = new Image();
    img.onload = () => { art[name] = img; onOk && onOk(img); };
    img.src = asset(`assets/v2/${name}.png`);
  }
  ["icon_stairs_up", "icon_stairs_down", "icon_door", "icon_look", "closeup_dock_door", "closeup_restoration_door", "closeup_ghost", "closeup_box_contents", "map_museum_cutaway", "ending_studio", "ending_dawn", "npc_zhou", "npc_de"].forEach((n) => loadArt(n)); // npc_*：路人角色立繪（有就用）
  loadArt("ui_slot", () => document.body.classList.add("has-slot-art"));
  loadArt("ui_band", () => document.body.classList.add("has-band-art"));
  const evidenceById = Object.fromEntries(GD.EVIDENCE.map((e) => [e.id, e]));

  // ---------------- 道具 ----------------
  const ITEMS = {
    keyring: { name: "保全的鑰匙串", icon: "🗝️", desc: "掛著三把鑰匙，標籤分別寫著「中控」「策展」「總務」。看起來是巡場時慌忙掉下的。" },
    flashlight: { name: "手電筒", icon: "🔦", desc: "器材室的工作手電筒，電量還很足。燈頭可以拆下更換燈管。" },
    pencil: { name: "鉛筆", icon: "✏️", desc: "一支削得很短的 2B 鉛筆。用側鋒輕塗，可以拓出紙上的壓痕。" },
    dockcard: { name: "裝卸區門禁卡", icon: "💳", desc: "保全中控抽屜裡的感應卡，背面貼著「1F 西側裝卸區」。" },
    restokey: { name: "R-07 鑰匙牌", icon: "🏷️", desc: "掛在空恆溫箱把手上的鑰匙牌：「修復室 R-07・借調用」。" },
    uvtube: { name: "紫外線燈管", icon: "🟪", desc: "從修復室畫架上拆下的短燈管，發出幽暗的紫光。單獨拿著照不遠，得裝在什麼東西上。" },
    uvlight: { name: "紫外線手電筒", icon: "🔮", desc: "把紫外線燈管裝進手電筒，就能貼近照射畫面，看見清漆底下的東西。" },
  };
  // 道具所有用途都用完就自動收起（回傳 true 代表已經派不上用場）
  const RETIRE = {
    keyring: () => flag("securityOpen") && flag("officeOpen"),
    pencil: () => hasEv("E4"),
    uvlight: () => hasEv("E5"),
    flashlight: () => hasEv("E5"),
    uvtube: () => hasEv("E5"),
  };
  const RECIPES = [{ a: "flashlight", b: "uvtube", out: "uvlight", text: "把紫外線燈管旋進手電筒的燈頭——一束幽紫的光照了出來。" }];

  // ---------------- 狀態 ----------------
  const fresh = () => ({
    scene: "gallery",
    inventory: [],
    selected: null,
    flags: {},
    evidence: [],
    scenesSeen: ["gallery"],
    phase: "explore",
    clues: [],
    wrong: 0,
    aiCalls: 0,
    chat: { curator: [], guard: [], cleaner: [] },
    npcChat: { zhou: [], de: [] }, // 3D 版新增路人角色的對話
    npcCalls: 0,
    aiUse: {},        // 其他 AI 功能各自用了幾次（檢察官、整理推理、結案報導）
    t0: Date.now(),   // 開始時間（結案報導用）
    hints: 0,
    report: null,
    ending: null,
  });
  let S = fresh();
  let soundOn = true;

  const save = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) { /* 無痕或停用儲存時略過 */ } };
  const load = () => { try { const raw = localStorage.getItem(SAVE_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; } };

  const has = (item) => S.inventory.includes(item);
  const flag = (f) => Boolean(S.flags[f]);
  const setFlag = (f) => { S.flags[f] = true; };
  const hasEv = (id) => S.evidence.includes(id);

  // ---------------- 音效（Web Audio，簡單合成） ----------------
  let actx = null;
  function tone(freq, dur = 0.15, type = "sine", vol = 0.08, delay = 0, pan = 0) {
    if (!soundOn) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === "suspended") actx.resume().catch(() => {});
      const t = actx.currentTime + delay;
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g);
      if (pan && actx.createStereoPanner) {
        const stereo = actx.createStereoPanner();
        stereo.pan.value = pan;
        g.connect(stereo); stereo.connect(actx.destination);
      } else g.connect(actx.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* 不支援時靜音 */ }
  }

  // ---------------- 背景音樂（即時合成，小音量） ----------------
  // 低音持續音＋微弱風聲＋零星的小調音樂盒音符，經過殘響；按「音效」可一起關掉
  const bgm = (() => {
    const VOL = 0.03; // 主音量（很小聲，約 -34 dB）
    let master = null, wet = null, noteTimer = null, on = false;
    function impulse(sec) { // 合成殘響：衰減雜訊
      const len = Math.floor(actx.sampleRate * sec), buf = actx.createBuffer(2, len, actx.sampleRate);
      for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
      return buf;
    }
    function build() {
      master = actx.createGain(); master.gain.value = 0; master.connect(actx.destination);
      const verb = actx.createConvolver(); verb.buffer = impulse(4);
      wet = actx.createGain(); wet.gain.value = 0.9; wet.connect(verb); verb.connect(master);
      // 低音：A1 與 E2 微微走音，低通濾波，濾波頻率緩慢起伏
      const lp = actx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 260; lp.Q.value = 3;
      const droneGain = actx.createGain(); droneGain.gain.value = 0.55;
      [[55, -6, "sawtooth"], [55, 5, "sawtooth"], [82.4, -3, "triangle"], [41.2, 0, "sine"]].forEach(([f, det, type]) => {
        const o = actx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det; o.connect(lp); o.start();
      });
      const lfo = actx.createOscillator(), lfoAmt = actx.createGain();
      lfo.frequency.value = 0.05; lfoAmt.gain.value = 120; lfo.connect(lfoAmt); lfoAmt.connect(lp.frequency); lfo.start();
      lp.connect(droneGain); droneGain.connect(master); droneGain.connect(wet);
      // 風聲：帶通雜訊，音量隨慢速 LFO 起伏
      const nb = actx.createBuffer(1, actx.sampleRate * 4, actx.sampleRate), nd = nb.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      const noise = actx.createBufferSource(); noise.buffer = nb; noise.loop = true;
      const bp = actx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 480; bp.Q.value = 0.8;
      const windGain = actx.createGain(); windGain.gain.value = 0.12;
      const wl = actx.createOscillator(), wla = actx.createGain(); wl.frequency.value = 0.08; wla.gain.value = 0.09;
      wl.connect(wla); wla.connect(windGain.gain); wl.start();
      noise.connect(bp); bp.connect(windGain); windGain.connect(master); windGain.connect(wet); noise.start();
    }
    // 音樂盒：A 小調加一個增四度（D#）製造不安感，間隔 4–9 秒
    const NOTES = [440, 523.25, 622.25, 659.25, 783.99, 880, 1046.5];
    function note() {
      if (!on) return;
      const t = actx.currentTime, f = NOTES[Math.floor(Math.random() * NOTES.length)];
      [[f, 0], ...(Math.random() < 0.35 ? [[f * (Math.random() < 0.5 ? 0.75 : 1.189), 0.45]] : [])].forEach(([freq, d]) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = "triangle"; o.frequency.value = freq;
        g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.16, t + d + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 2.4);
        o.connect(g); g.connect(wet); g.connect(master); o.start(t + d); o.stop(t + d + 2.5);
      });
      noteTimer = setTimeout(note, 4000 + Math.random() * 5000);
    }
    function start() {
      if (on || !soundOn) return;
      try {
        actx = actx || new (window.AudioContext || window.webkitAudioContext)();
        if (actx.state === "suspended") actx.resume().catch(() => {});
        if (!master) build();
        on = true;
        const t = actx.currentTime;
        master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(master.gain.value, t); master.gain.linearRampToValueAtTime(VOL, t + 5); // 5 秒淡入
        clearTimeout(noteTimer); noteTimer = setTimeout(note, 3000);
      } catch (e) { /* 不支援時靜音 */ }
    }
    function stop() {
      if (!on || !master) return;
      on = false; clearTimeout(noteTimer);
      const t = actx.currentTime;
      master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(master.gain.value, t); master.gain.linearRampToValueAtTime(0, t + 1.2);
    }
    // 切到別的分頁時暫停，回來再繼續
    document.addEventListener("visibilitychange", () => {
      if (!actx) return;
      if (document.hidden) actx.suspend().catch(() => {}); else if (soundOn) actx.resume().catch(() => {});
    });
    // 房間環境音：辦公室的雨、中控區的日光燈嗡聲、地下室的滴水、裝卸區的風、法庭的低語；換房間時交叉淡化
    const AMB = {};
    let ambNow = null, dripTimer = null;
    function noiseSrc() { const b = actx.createBuffer(1, actx.sampleRate * 3, actx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; const n = actx.createBufferSource(); n.buffer = b; n.loop = true; n.start(); return n; }
    function layer(kind) {
      if (AMB[kind]) return AMB[kind];
      const g = actx.createGain(); g.gain.value = 0; g.connect(master);
      if (kind === "rain") { const n = noiseSrc(), hp = actx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 1800; const lp = actx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 7000; n.connect(hp); hp.connect(lp); lp.connect(g); g.peak = .55; }
      if (kind === "hum") { [60, 120, 180].forEach((f, i) => { const o = actx.createOscillator(); o.frequency.value = f; const og = actx.createGain(); og.gain.value = [.35, .18, .06][i]; o.connect(og); og.connect(g); o.start(); }); g.peak = .22; }
      if (kind === "wind") { const n = noiseSrc(), bp = actx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 220; bp.Q.value = .6; n.connect(bp); bp.connect(g); g.peak = .6; }
      if (kind === "murmur") { const n = noiseSrc(), bp = actx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 420; bp.Q.value = 2.5; const inner = actx.createGain(); inner.gain.value = .6; const lfo = actx.createOscillator(), la = actx.createGain(); lfo.frequency.value = .7; la.gain.value = .35; lfo.connect(la); la.connect(inner.gain); lfo.start(); n.connect(bp); bp.connect(inner); inner.connect(g); g.peak = .3; }
      if (kind === "drip") { g.peak = 1; }
      return (AMB[kind] = g);
    }
    const ROOM_AMB = { curator_office: "rain", security: "hum", basement: "drip", restoration: "drip", loading_dock: "wind", courtroom: "murmur" };
    function drip() {
      if (ambNow !== "drip" || !on) return;
      const t = actx.currentTime, o = actx.createOscillator(), dg = actx.createGain(), f = 900 + Math.random() * 900;
      o.type = "sine"; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * .55, t + .12);
      dg.gain.setValueAtTime(0, t); dg.gain.linearRampToValueAtTime(.25, t + .005); dg.gain.exponentialRampToValueAtTime(.0001, t + .35);
      o.connect(dg); dg.connect(AMB.drip); dg.connect(wet); o.start(t); o.stop(t + .4);
      dripTimer = setTimeout(drip, 1200 + Math.random() * 3500);
    }
    function room(id) {
      if (!actx || !master) return;
      const kind = ROOM_AMB[id] || null;
      if (kind === ambNow) return;
      const t = actx.currentTime;
      for (const [k, g] of Object.entries(AMB)) { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(k === kind ? g.peak : 0, t + 1.5); }
      if (kind && !AMB[kind]) { const g = layer(kind); g.gain.linearRampToValueAtTime(g.peak, t + 1.5); }
      ambNow = kind; clearTimeout(dripTimer); if (kind === "drip") dripTimer = setTimeout(drip, 800);
    }
    return { start, stop, room };
  })();

  // 3D 版音效：開門的吱呀聲、腳步、18:42 心跳
  function creak() { tone(180, 0.35, "sawtooth", 0.012); tone(140, 0.4, "sawtooth", 0.01, 0.12); tone(95, 0.3, "triangle", 0.03, 0.3); }
  let stepSide = 0;
  window.addEventListener("world-step", () => { stepSide = -stepSide || 0.3; tone(stepSide > 0 ? 96 : 88, 0.07, "triangle", 0.03, 0, stepSide); });
  window.addEventListener("world-ghost", () => {
    for (let i = 0; i < 4; i++) { tone(58, 0.16, "sine", 0.12, i * 0.95); tone(50, 0.2, "sine", 0.09, i * 0.95 + 0.22); }
    tone(330, 2.6, "sine", 0.012, 0.3); tone(349, 2.6, "sine", 0.01, 0.3); // 不協和的高音嗡鳴
  });

  const sfx = {
    pick: () => { tone(660, 0.12, "triangle"); tone(990, 0.18, "triangle", 0.06, 0.08); },
    deny: () => tone(140, 0.25, "sawtooth", 0.05),
    unlock: () => { tone(392, 0.15, "square", 0.05); tone(523, 0.2, "square", 0.05, 0.1); tone(784, 0.35, "triangle", 0.06, 0.2); },
    evidence: () => { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, "triangle", 0.06, i * 0.09)); },
    objection: () => { tone(220, 0.12, "square", 0.08); tone(330, 0.3, "square", 0.08, 0.1); },
    step: () => tone(200, 0.08, "triangle", 0.04),
  };

  // ---------------- 場景與熱區 ----------------
  // x,y,w,h 皆為百分比；show(): 是否顯示；act(): 點擊行為
  const SCENES = {
    gallery: {
      name: "2F B 展廳",
      image: GD.SCENE_IMAGES?.museum || "assets/scene_museum.jpg",
      enter: () => { if (!flag("galleryIntro")) { setFlag("galleryIntro"); narrate("閉館後的 B 展廳。畫框裡是被調包的仿作，原畫不知去向。"); } },
      hotspots: [
        { id: "painting", x: 35, y: 26, w: 30, h: 38, label: "《海霧港灣》", act: actPainting },
        { id: "keyring", item: true, x: 70, y: 66, w: 10, h: 8, label: "長椅下的反光", show: () => !flag("tookKeyring"),
          act: () => take("keyring", "tookKeyring", "長椅底下有一串鑰匙。大概是保全 19:05 衝去通報時掉的。") },
        { id: "reader", x: 85, y: 46, w: 7, h: 14, label: "門禁讀卡機",
          act: () => narrate("讀卡機沒有被撬開的痕跡。閉館後要進來，只能刷合法的識別證——紀錄會傳到 1F 保全中控區。") },
        { id: "sensor", x: 45, y: 1, w: 10, h: 12, label: "軌道燈與感應器",
          act: () => narrate("夜間側光會以斜角打在畫框玻璃上。感應器沒有故障；若有人動過，紀錄只會留在中控台。") },
        { id: "toSecurity", x: 88, y: 32, w: 10, h: 40, label: "東側拱門 → 樓梯（1F 中控區）", exit: true, act: () => go("security") },
        { id: "toOffice", x: 0, y: 30, w: 8, h: 45, label: "西側迴廊 → 策展人辦公室", exit: true, act: actOfficeDoor },
        { id: "npcZhou", label: "周伯（退休館員）", act: () => talkNPC("zhou") },
      ],
    },
    security: {
      name: "1F 保全中控區",
      image: "assets/v2/scene_security_wall.webp",
      locked: () => !flag("securityOpen"),
      hotspots: [
        { id: "terminal", x: 3, y: 50, w: 27, h: 28, label: "門禁監控主機", act: actTerminal },
        { id: "alarm", x: 65, y: 41, w: 5.5, h: 17, label: "警報分區控制面板", act: () => (hasEv("E2") ? showEvidence("E2", true) : openAlarm()) },
        { id: "board", x: 36, y: 27, w: 29, h: 36, label: "巡邏平面圖",
          act: () => { setFlag("sawPatrol"); showPatrolMap(); } },
        { id: "drawer", x: 30, y: 78, w: 13, h: 18, label: "辦公桌抽屜", act: actDrawer },
        { id: "toDock", x: 0, y: 18, w: 6, h: 45, label: "鐵門 → 西側裝卸區", exit: true, act: actDockDoor },
        { id: "toB1", x: 44, y: 80, w: 20, h: 18, label: "樓梯 ↓ B1 器材室", exit: true, act: () => go("basement") },
        { id: "toGallery", x: 88, y: 30, w: 11, h: 45, label: "拱門 → 樓梯（2F 展廳）", exit: true, act: () => go("gallery") },
      ],
    },
    basement: {
      name: "B1 地下器材室",
      image: GD.SCENE_IMAGES?.basement || "assets/scene_basement.jpg",
      hotspots: [
        { id: "flashlight", item: true, x: 58, y: 52, w: 8, h: 6, label: "桌上的手電筒", show: () => !flag("tookFlashlight"),
          act: () => take("flashlight", "tookFlashlight", "拿起工作桌上的手電筒。") },
        { id: "pencil", item: true, x: 72, y: 60, w: 8, h: 5, label: "桌上的鉛筆", show: () => !flag("tookPencil"),
          act: () => take("pencil", "tookPencil", "一支削短的鉛筆。也許用得上。") },
        { id: "logbook", x: 60, y: 55, w: 18, h: 8, label: "清潔勤務簿", act: actLogbook },
        { id: "cart", x: 6, y: 50, w: 28, h: 40, label: "清潔推車",
          act: () => narrate("推車上的拖把與噴瓶擺得整整齊齊，和他「在 B1 整理清潔車」的說法相符——但推車證明不了他有沒有短暫離開。") },
        { id: "toRestoration", x: 88, y: 55, w: 11, h: 35, label: "走廊 → 修復室 R-07", exit: true, act: actRestorationDoor },
        { id: "toSecurity", x: 31, y: 28, w: 14, h: 32, label: "EXIT ↑ 1F 中控區", exit: true, act: () => go("security") },
      ],
    },
    loading_dock: {
      name: "1F 西側裝卸區",
      image: GD.SCENE_IMAGES?.loading_dock || "assets/scene_loading_dock.jpg",
      locked: () => !flag("dockOpen"),
      hotspots: [
        { id: "manifest", x: 20, y: 54, w: 15, h: 10, label: "作業台上的出庫單", act: actManifest },
        { id: "crate", x: 62, y: 50, w: 23, h: 26, label: "空的恆溫箱", act: actCrate },
        { id: "shutter", x: 60, y: 22, w: 33, h: 26, label: "鐵捲門",
          act: () => narrate("地上有平板推車的胎痕，一路通往鐵捲門。恆溫箱外觀都差不多，看不出裡面裝過什麼。") },
        { id: "toSecurity", x: 0, y: 35, w: 9, h: 50, label: "鐵門 → 保全中控區", exit: true, act: () => go("security") },
        { id: "npcDe", label: "阿德（物流司機）", act: () => talkNPC("de") },
      ],
    },
    restoration: {
      name: "B1 修復室 R-07",
      image: GD.SCENE_IMAGES?.restoration || "assets/scene_restoration.jpg",
      locked: () => !flag("restorationOpen"),
      hotspots: [
        { id: "uvtube", item: true, x: 48, y: 37, w: 18, h: 6, label: "畫架上的紫外線燈管", show: () => !flag("tookUvtube"),
          act: () => take("uvtube", "tookUvtube", "旋下畫架燈臂上的紫外線短燈管。它太短了，得裝在別的燈具上才能用。") },
        { id: "easel", x: 37, y: 30, w: 26, h: 30, label: "畫架上的 R-07 仿作",
          act: () => narrate("畫架上是另一張《海霧港灣》臨摹。修復編號：R-07。少了原作那種說不出的「人氣」。") },
        { id: "films", x: 82, y: 40, w: 13, h: 20, label: "紫外線底片燈箱",
          act: () => narrate("兩週前拍的紫外線底片。原作清漆下，似乎藏著一個女人的輪廓。要親眼確認，得拿紫外線去照展廳那幅畫框。") },
        { id: "bench", x: 0, y: 60, w: 32, h: 30, label: "顏料作業台",
          act: () => narrate("清漆溶劑與顏料。有人最近在這裡調過和《海霧港灣》一模一樣的灰藍色。") },
        { id: "toBasement", x: 0, y: 25, w: 8, h: 35, label: "← 回器材室", exit: true, act: () => go("basement") },
      ],
    },
    curator_office: {
      name: "2F 策展人辦公室",
      image: GD.SCENE_IMAGES?.curator_office || "assets/scene_curator_office.jpg",
      locked: () => !flag("officeOpen"),
      hotspots: [
        { id: "box", x: 55, y: 60, w: 17, h: 16, label: "黃銅雕花木匣", act: () => (flag("boxOpen") ? showBoxContents() : openDial()) },
        { id: "catalog", x: 39, y: 70, w: 17, h: 11, label: "拍賣目錄校對稿",
          act: () => narrate("《海霧港灣》作者欄只印著「沈景川」。頁邊有一行被劃掉的補註：「應補列共同創作者林月琴？——董事會否決」。") },
        { id: "window", x: 74, y: 15, w: 22, h: 60, label: "窗外的港口",
          act: () => narrate("窗外霧氣很重。從這裡看得到西側裝卸區的出口。") },
        { id: "toGallery", x: 0, y: 70, w: 15, h: 28, label: "← 回 B 展廳", exit: true, act: () => go("gallery") },
      ],
    },
  };
  const SCENE_ORDER = ["gallery", "security", "basement", "loading_dock", "restoration", "curator_office"];
  // 3D 法庭：開庭後可以走進來。點證人傳喚上證人席詢問、辯方席對質、法官席結案
  const isCourtReady = () => S.evidence.length === GD.EVIDENCE.length && flag("boxOpen");
  SCENES.courtroom = {
    name: "霧港地方法院 法庭",
    image: GD.SCENE_IMAGES?.courtroom || "assets/scene_courtroom.jpg",
    locked: () => !isCourtReady(),
    enter: () => { S.phase = "court"; if (!flag("courtIntro")) { setFlag("courtIntro"); narrate("審判長：「開庭。辯方，請傳喚證人。」（點西側等候席的證人開始詢問；辯方席整理證物、對質；法官席結案）", 6500); } },
    hotspots: [
      ...Object.entries(GD.WITNESSES).map(([id, w]) => ({ id: "w_" + id, label: `${w.name}（${w.role}）`, act: () => court("ask", id) })),
      { id: "defense", label: "辯方席：對質證言", act: () => court("challenge") },
      { id: "judge", label: "審判長：結案指認", act: () => court("verdict") },
      { id: "toMuseum", label: "← 回到美術館", exit: true, act: () => go(S.lastExplore && SCENES[S.lastExplore] ? S.lastExplore : "gallery", true) },
    ],
  };
  function enterCourt() {
    if (S.scene === "courtroom" || !window.WORLD?.courtView) return court("ask");
    S.lastExplore = S.scene; go("courtroom", true);
  }
  const FLOOR = { gallery: "2F", curator_office: "2F", security: "1F", loading_dock: "1F", basement: "B1", restoration: "B1" };

  // ---------------- 熱區行為 ----------------
  let lastTaken = null;
  function take(item, f, text) {
    if (flag(f)) return;
    setFlag(f); S.inventory.push(item); sfx.pick(); lastTaken = item;
    narrate(`獲得「${ITEMS[item].name}」。${text}`);
    render();
  }
  function useSelected(item) {
    // 用掉道具：只在真的派上用場時消耗
    S.inventory = S.inventory.filter((i) => i !== item);
    if (S.selected === item) S.selected = null;
  }
  function actPainting() {
    if (hasEv("E5")) return showEvidence("E5", true);
    if (S.selected === "uvlight") return openUV();
    if (S.selected && S.selected !== "flashlight") return deny(`「${ITEMS[S.selected].name}」在這裡派不上用場。`);
    inspectPainting();
  }
  function inspectPainting() {
    openOverlay(`<div class="puzzle frame-check">
      <p class="kicker">《海霧港灣》・畫框特寫</p>
      <h2 class="red-title">調整工作燈角度，避開玻璃反光</h2>
      <div class="frame-view" style="--paint-scene:url('${asset(SCENES.gallery.image)}')">
        <span class="frame-mark" id="frame-mark" aria-hidden="true">修復編號　R-07</span>
        <span class="frame-glare" aria-hidden="true"></span>
      </div>
      <label class="frame-control">照射角度 <input id="frame-angle" type="range" min="-60" max="60" value="0"></label>
      <p class="hint-line" id="frame-note" aria-live="polite">右下角像是貼著一張標籤。</p>${closeBtn()}</div>`, "wide");
    const view = $("overlay-box").querySelector(".frame-view"), angle = $("frame-angle");
    const label = $("frame-mark"), note = $("frame-note");
    function light() {
      const degrees = Number(angle.value);
      const clear = Math.abs(degrees) >= 37;
      view.style.setProperty("--glare-x", `${52 + degrees * 1.45}%`);
      view.style.setProperty("--glare-a", String(Math.max(0.22, 0.81 - Math.abs(degrees) / 105)));
      label.classList.toggle("legible", clear);
      label.setAttribute("aria-hidden", String(!clear));
      const message = clear ? "標籤寫著「R-07」。畫框裡是仿作。" : "右下角像是貼著一張標籤。";
      if (note.textContent !== message) note.textContent = message;
      if (clear && !flag("sawR07")) {
        setFlag("sawR07"); sfx.pick(); save();
      }
    }
    angle.addEventListener("input", light);
    light();
  }

  function actOfficeDoor() {
    if (flag("officeOpen")) return go("curator_office");
    if (!hasEv("E4")) return deny("通往策展人辦公室的門鎖著。現在沒有理由硬闖。");
    if (S.selected === "keyring" && !flag("zhouKey")) return deny("鑰匙串上有十幾把鑰匙，試了好幾把都不對。展廳裡的周伯也許認得。");
    if (S.selected === "keyring") {
      setFlag("officeOpen"); sfx.unlock();
      narrate("出庫單上是策展人的簽名。用鑰匙串上標著「策展」的那把，打開了辦公室的門。");
      return go("curator_office");
    }
    deny(has("keyring") ? "門鎖著。鑰匙串上好像有一把標著「策展」……（選取鑰匙串再點門）" : "門鎖著。");
  }
  function actDrawer() {
    if (!flag("terminalUnlocked")) return deny("抽屜是電子鎖，和門禁主機連動。主機還沒解鎖。");
    if (flag("tookDockcard")) return narrate("抽屜已經空了。");
    take("dockcard", "tookDockcard", "主機解鎖後，抽屜的電子鎖「喀」地彈開。");
  }
  function actDockDoor() {
    if (flag("dockOpen")) return go("loading_dock");
    if (S.selected === "dockcard") {
      setFlag("dockOpen"); useSelected("dockcard"); sfx.unlock();
      narrate("刷卡——鐵門的綠燈亮起。");
      return go("loading_dock");
    }
    closeup("closeup_dock_door", has("dockcard") ? "門旁有感應器。（選取門禁卡再點門）" : "厚重的鐵門，旁邊是刷卡感應器。", true);
  }
  function actLogbook() {
    if (!hasEv("E3")) { addEvidence("E3"); setFlag("knowCode"); narrate("勤務簿邊角的速寫旁，有一個時間被圈了好幾次。"); return; }
    showEvidence("E3", true);
  }
  function actRestorationDoor() {
    if (flag("restorationOpen")) return go("restoration");
    if (S.selected === "restokey") {
      setFlag("restorationOpen"); useSelected("restokey"); sfx.unlock();
      narrate("鑰匙牌上的編號和門牌一致：R-07。門開了。");
      return go("restoration");
    }
    closeup("closeup_restoration_door", has("restokey") ? "走廊盡頭是一扇標著「R-07」的門。（選取鑰匙牌再點門）" : "走廊盡頭的門標著「修復室 R-07」，上了鎖。", true);
  }
  function actManifest() {
    if (hasEv("E4")) return showEvidence("E4", true);
    if (S.selected === "pencil") return openRubbing();
    if (S.selected) return deny(`「${ITEMS[S.selected].name}」在這裡派不上用場。`);
    narrate("18:56 一只恆溫箱出館，簽核人是林書妍。正本的貨物欄和目的地都空白——但紙上好像有寫字留下的壓痕。");
  }
  function actCrate() {
    if (flag("tookRestokey")) return narrate("箱子是空的，內壁有固定畫框用的軟墊。");
    if (!flag("deCrate")) return deny("司機阿德擋在箱子前：「館方交代還沒驗完，別亂碰。」（跟他聊聊？）");
    take("restokey", "tookRestokey", "空恆溫箱的把手上掛著一個鑰匙牌：「修復室 R-07・借調用」。");
  }

  // ---------------- 移動 ----------------
  function go(id, viaMap = false) {
    const exitDirection = pendingDir;
    pendingDir = null;
    if (busy) return;
    const sc = SCENES[id];
    if (!sc) return;
    if (sc.locked && sc.locked()) {
      if (id === "security" && S.selected === "keyring") {
        setFlag("securityOpen"); sfx.unlock();
        narrate("用鑰匙串上標著「中控」的鑰匙，打開了保全中控區。");
      } else if (id === "security") {
        return closeup("closeup_stairs", has("keyring") ? "樓梯通往 1F 中控區，但中控區的門鎖著。（選取鑰匙串再點拱門）" : "樓梯通往樓下的保全中控區，門上了鎖。得先找到鑰匙。", true);
      } else {
        return deny("這裡還進不去。");
      }
    }
    const previous = S.scene;
    const floorChanged = FLOOR[id] !== FLOOR[previous];
    const floors = ["B1", "1F", "2F"];
    const ascending = floors.indexOf(FLOOR[id]) > floors.indexOf(FLOOR[previous]);
    const direction = viaMap ? "map" : floorChanged ? (ascending ? "up" : "down") : (exitDirection || "forward");
    const arrive = () => {
      arrivedFrom = previous !== id ? previous : null;
      S.scene = id;
      if (previous !== id) S.selected = null;
      if (!S.scenesSeen.includes(id)) S.scenesSeen.push(id);
      if (previous !== id) window.__fxSkipInk = true;
      render();
      sc.enter?.();
    };
    // 第一次以 3D 進入某個房間：電影黑邊＋房名字卡＋緩慢環視
    const first = !flag("seen3d_" + id); setFlag("seen3d_" + id);
    if (previous === id || !animateEffects() || !$("stage").animate) {
      arrive();
      if (first && animateEffects()) { busy = true; window.WORLD?.setBusy(true); Promise.resolve(window.WORLD?.enter("forward", true, sc.name)).finally(() => { busy = false; window.WORLD?.setBusy(false); }); }
      return;
    }
    return transitionScene(direction, arrive, first, sc.name).catch(() => {});
  }

  // ---------------- 介面：敘事字條 ----------------
  let narrTimer = null;
  function narrate(text, ms = 4200) {
    const el = $("narration");
    $("narration-text").textContent = text;
    el.classList.remove("hidden", "deny");
    void el.offsetWidth; el.classList.add("show");
    clearTimeout(narrTimer);
    narrTimer = setTimeout(() => el.classList.add("hidden"), ms + text.length * 40);
    save();
  }
  let pendingDir = null;
  const fx3d = () => (window.FX3D && window.FX3D.isSupported && window.FX3D.isSupported() ? window.FX3D : null);
  let busy = false;
  let arrivedFrom = null;
  // 3D 版轉場：黑幕淡入 → 換房間（站在對應的門口）→ 黑幕淡出；上下樓梯多兩聲腳步
  async function transitionScene(direction, arrive, first = false, name = "") {
    const veil = $("stage").querySelector(".walk-veil");
    const stairs = direction === "up" || direction === "down";
    busy = true; window.WORLD?.setBusy(true);
    try {
      // 1. 走向門口（門片轉開、鏡頭穿過門洞），最後一小段蓋上黑幕
      if (direction !== "map") { creak(); }
      const leaving = direction === "map" ? Promise.resolve() : Promise.resolve(window.WORLD?.leave(direction));
      const veilIn = new Promise((r) => setTimeout(r, direction === "map" ? 0 : stairs ? 520 : 420))
        .then(() => veil.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease-in", fill: "forwards" }).finished);
      [stairs ? 104 : 119, stairs ? 93 : 102, stairs ? 89 : 0, stairs ? 84 : 0].forEach((f, i) => f && tone(f, 0.12, "triangle", 0.045, 0.05 + i * 0.2));
      await Promise.all([leaving, veilIn]);
      // 2. 在黑幕下換房間
      arrive();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      // 3. 從門口往內推到站位（第一次來則是電影式環視），同時拉開黑幕
      const entering = Promise.resolve(window.WORLD?.enter(direction === "map" ? "forward" : direction, first, name));
      await Promise.all([entering, veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 480, easing: "ease-out", fill: "forwards" }).finished]);
    } finally {
      veil.getAnimations().forEach((a) => a.cancel());
      busy = false; window.WORLD?.setBusy(false);
    }
  }
  function deny(text) { sfx.deny(); narrate(text); $("narration").classList.add("deny"); }
  // 特寫：有美術圖就跳出特寫視窗，沒有就只顯示字條
  function closeup(name, text, isDeny = false) {
    if (!art[name]) return isDeny ? deny(text) : narrate(text);
    if (isDeny) sfx.deny();
    openOverlay(`<div class="closeup"><img src="${art[name].src}" alt=""/><p>${text}</p>${closeBtn()}</div>`, "wide");
  }

  // ---------------- 介面：場景 ----------------
  function retireItems() {
    const gone = S.inventory.filter((i) => RETIRE[i] && RETIRE[i]());
    if (!gone.length) return;
    S.inventory = S.inventory.filter((i) => !gone.includes(i));
    if (gone.includes(S.selected)) S.selected = null;
  }
  function render() {
    bgm.room(S.scene);
    retireItems();
    const sc = SCENES[S.scene];
    $("scene-title").textContent = sc.name;
    // 看得到的熱區交給 3D 世界；點到 3D 物件時跑和 v2 相同的動作
    const list = sc.hotspots.filter((h) => !h.show || h.show()).map((h) => ({
      id: h.id, label: h.label,
      act: () => { if (busy) return; if (h.exit) pendingDir = "forward"; h.act(); pendingDir = null; save(); },
    }));
    if (window.WORLD) window.WORLD.show(S.scene, list, arrivedFrom);
    else window.addEventListener("world-ready", () => window.WORLD.show(S.scene, list, arrivedFrom), { once: true });
    arrivedFrom = null;
    renderInventory();
    $("file-count").textContent = `${S.evidence.length}/${GD.EVIDENCE.length}`;
    // 五項證物齊全、而且打開過策展人辦公室的木匣（動機）才能開庭
    const courtReady = isCourtReady();
    $("btn-court").classList.toggle("hidden", !courtReady || S.scene === "courtroom");
    if (courtReady && !flag("courtReadyTold")) { setFlag("courtReadyTold"); setTimeout(() => narrate("證物和動機都齊了。左上角的「開庭」已經可以按了。", 5000), 400); }
    save();
  }
  function renderInventory() {
    const slots = $("slots");
    slots.innerHTML = "";
    const total = Math.max(6, S.inventory.length);
    for (let i = 0; i < total; i++) {
      const id = S.inventory[i];
      const b = document.createElement("button");
      b.className = "slot" + (id && S.selected === id ? " selected" : "") + (id ? "" : " empty") + (id && id === lastTaken ? " fresh" : "");
      if (id) {
        // 若 assets/v2/item_<id>.png 存在就顯示美術圖，否則退回 emoji
        b.innerHTML = `<img class="slot-img" src="${asset(`assets/v2/item_${id}.png`)}" alt="" onerror="this.remove()"/><span class="slot-icon">${ITEMS[id].icon}</span>`;
        b.setAttribute("aria-label", ITEMS[id].name);
        b.setAttribute("aria-pressed", String(S.selected === id));
        if (RECIPES.some(({ a, b: partner }) => (a === S.selected && partner === id) || (partner === S.selected && a === id))) {
          b.classList.add("can-combine");
          b.title = "可與目前道具組合";
        }
        b.addEventListener("click", () => onSlot(id));
      } else { b.disabled = true; }
      slots.appendChild(b);
    }
    if (lastTaken) setTimeout(() => { lastTaken = null; }, 50); // 「剛撿到」的跳動只播一次
    const lbl = $("item-label");
    if (S.selected) {
      const partner = RECIPES.find(({ a, b }) => (a === S.selected && has(b)) || (b === S.selected && has(a)));
      $("item-label-text").textContent = partner
        ? `已選 ${ITEMS[S.selected].name} · 點另一件發亮的道具組合`
        : `已選 ${ITEMS[S.selected].name}`;
      lbl.classList.remove("hidden");
    }
    else lbl.classList.add("hidden");
  }
  function onSlot(id) {
    if (busy) return;
    if (S.selected && S.selected !== id) {
      const r = RECIPES.find((x) => (x.a === S.selected && x.b === id) || (x.b === S.selected && x.a === id));
      if (r) {
        S.inventory = S.inventory.filter((i) => i !== r.a && i !== r.b);
        S.inventory.push(r.out); S.selected = r.out; sfx.unlock();
        narrate(`組合成「${ITEMS[r.out].name}」！${r.text}`);
        render();
        if (animateEffects() && r.out === "uvlight") showAssembly();
        return;
      }
      S.selected = id; sfx.step(); renderInventory(); save(); return;
    }
    if (S.selected === id) return inspectItem(id); // 再點一次：檢視道具
    S.selected = id; sfx.step(); renderInventory();
    if (!RECIPES.some(({ a, b }) => (a === id && has(b)) || (b === id && has(a)))) narrate("點場景使用道具，再點一次道具可查看。", 1500);
    save();
  }

  function showAssembly() {
    const part = (item, cls) => `<div class="${cls}"><img src="${asset(`assets/v2/item_${item}.png`)}" alt=""
      onerror="this.remove()"><span>${ITEMS[item].icon}</span></div>`;
    openOverlay(`<div class="puzzle"><h2 class="red-title">組合成紫外線手電筒</h2>
      <div class="assembly" aria-hidden="true">${part("flashlight", "assembly-body")}
        ${part("uvtube", "assembly-tube")}${part("uvlight", "assembly-result")}
        <i class="assembly-glow"></i></div>${closeBtn("收回道具欄")}</div>`, "small");
    const animation = $("overlay-box").querySelector(".assembly");
    setTimeout(() => { if (animation.isConnected) tone(178, 0.07, "triangle", 0.065); }, 410);
  }

  // ---------------- 覆蓋層 ----------------
  // 法庭介面開著時舞台撐滿整個視窗（道具欄藏起來）；高度變了要通知 3D 畫布重算
  function setCourtOpen(on) {
    if (document.body.classList.contains("court-open") === on) return;
    document.body.classList.toggle("court-open", on); window.dispatchEvent(new Event("resize"));
  }
  function openOverlay(html, cls = "") {
    $("overlay").classList.remove("see3d"); setCourtOpen(false);
    const box = $("overlay-box");
    box.className = "overlay-box " + cls;
    box.innerHTML = html;
    $("overlay").classList.remove("hidden");
    box.scrollTop = 0;
    box.scrollLeft = 0;
  }
  function closeOverlay() {
    const was3d = $("overlay").classList.contains("see3d");
    $("overlay").classList.add("hidden"); $("overlay").classList.remove("see3d"); $("overlay-box").innerHTML = ""; render();
    setCourtOpen(false);
    if (was3d) { react = null; window.WORLD?.courtView(null); window.WORLD?.setBusy(false); }
  }
  const closeBtn = (label = "返回") => `<button class="ghost-btn close-ov" data-close>${label}</button>`;
  $("overlay").addEventListener("click", (e) => { if (e.target.closest("[data-close]")) closeOverlay(); });

  function inspectItem(id) {
    const it = ITEMS[id];
    openOverlay(`<div class="inspect"><img class="inspect-img" src="${asset(`assets/v2/item_${id}.png`)}" alt="" onerror="this.remove()"/><div class="inspect-icon">${it.icon}</div><h2 class="red-title">${it.name}</h2><p>${it.desc}</p>${closeBtn()}</div>`, "small");
  }

  function addEvidence(id, showCard = true) {
    if (hasEv(id)) return;
    S.evidence.push(id); sfx.evidence();
    if (showCard) showEvidence(id, false);
    else render();
    // 證物齊了但還沒打開木匣：引導去辦公室（開庭提示由 render 在條件都滿足時才說）
    if (S.evidence.length === GD.EVIDENCE.length && !flag("boxOpen"))
      setTimeout(() => narrate("五項證物都收進卷宗了。但林書妍為什麼要這麼做？去她的辦公室找找動機，再開庭。", 6000), 400);
  }
  function showEvidence(id, again, back = null, backLabel = "返回") {
    const e = evidenceById[id];
    openOverlay(`<section class="evidence-card" aria-labelledby="evidence-title">
      <header class="patrol-header"><h2 id="evidence-title">${e.title}</h2>
        ${back ? `<button class="ghost-btn close-ov" id="evidence-back">${backLabel}</button>` : closeBtn(again ? "返回" : "繼續調查")}</header>
      <div class="evidence-reading">
        <img src="${asset(e.image)}" alt="" />
        <div><p class="evidence-state">${e.id}${again ? "" : " · 已收進卷宗"}</p>
          <p class="time">${e.time_hint}</p><p>${e.detail}</p></div>
      </div></section>`, "wide reading-overlay");
    if (back) $("evidence-back").addEventListener("click", back);
    if (!again) render();
  }

  // ---------------- 機關 1：門禁主機密碼鎖 ----------------
  function actTerminal() {
    if (hasEv("E1")) return showEvidence("E1", true);
    if (flag("terminalUnlocked")) return playCCTV();
    openKeypad();
  }
  function openKeypad() {
    let code = "";
    // 提示分段：平常只有便條；錯 3 次指出線索在哪；拿到勤務簿後錯 6 次才講明
    const hint = () => {
      const wrong = S.kpWrong || 0, note = "主機旁貼著保全的便條：「密碼＝那個怪談出現的時間，別再忘了。」";
      if (wrong >= 6 && flag("knowCode")) return `${note}<br>勤務簿寫著怪談出現在 <b>18:42</b>——時間碼不含冒號。`;
      if (wrong >= 3) return `${note}<br>${flag("knowCode") ? "翻翻卷宗裡的勤務簿，速寫旁邊記著那個時間。" : "怪談出現的時間……清潔員好像在 B1 的勤務簿裡記過。"}`;
      return note;
    };
    openOverlay(`
      <div class="puzzle keypad">
        <p class="kicker">門禁監控主機・已上鎖</p>
        <h2 class="red-title">輸入四位數時間碼</h2>
        <div class="kp-screen" id="kp-screen" aria-live="polite">_ _ _ _</div>
        <div class="kp-grid">${[1, 2, 3, 4, 5, 6, 7, 8, 9, "清除", 0, "確認"].map((k) => `<button class="kp-key" data-k="${k}">${k}</button>`).join("")}</div>
        <p class="hint-line" id="kp-hint">${hint()}</p>
        ${closeBtn()}
      </div>`, "small");
    const screen = $("kp-screen");
    let unlocked = false;
    const show = () => { screen.textContent = (code + "____").slice(0, 4).split("").join(" "); screen.classList.remove("err"); };
    $("overlay-box").querySelectorAll(".kp-key").forEach((b) => b.addEventListener("click", () => {
      if (unlocked) return;
      const k = b.dataset.k;
      tone(500 + (Number(k) || 0) * 20, 0.06, "square", 0.04);
      if (k === "清除") code = "";
      else if (k === "確認") {
        if (code === "1842") {
          unlocked = true; setFlag("terminalUnlocked"); save(); sfx.unlock();
          screen.textContent = "已解鎖"; screen.classList.add("ok");
          if (animateEffects()) setTimeout(() => { if (screen.isConnected) playCCTV(); }, 420);
          else playCCTV();
          return;
        }
        sfx.deny(); screen.textContent = "密碼錯誤"; screen.classList.add("err"); code = "";
        S.kpWrong = (S.kpWrong || 0) + 1; save(); $("kp-hint").innerHTML = hint(); return;
      } else if (code.length < 4) code += k;
      show();
    }));
  }

  // 主機解鎖後播放監控，玩家點選讀卡紀錄後取得 E1。
  // 紀錄內容只用 E1 已有的事實：18:42 林書妍本人刷卡進入 B 展廳、夜間側光亮起、玻璃浮出人影
  function playCCTV() {
    const startTime = 18 * 3600 + 41 * 60 + 55;
    const length = 20, speed = 2, keyFrame = 10.5;
    const entries = [
      [3, "CAM03", "入口偵測到移動"],
      [8, "ACS", "讀卡　2F B 展廳入口　持卡人：林書妍（策展人）　通過", true],
      [9, "LIGHT", "B 展廳夜間側光　開啟"],
      [11, "CAM03", "影像比對：與持卡人本人相符"],
      [12, "CAM02", "畫作玻璃出現反光人影（保全備註：第六個人？）"],
    ];
    const hms = (t) => [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
      .map((n) => String(n).padStart(2, "0")).join(":");
    openOverlay(`<div class="dvr"><p class="kicker">門禁監控主機・錄影回放</p>
      <div class="dvr-top">${closeBtn()}</div>
      <div class="dvr-grid">
        <div class="dvr-video"><div class="cctv-screen" id="cctv"><div class="cctv-film"></div><div class="cctv-noise"></div>
          <span class="cctv-hud tl"><i></i>REC　CAM 03　2F B 展廳入口</span>
          <span class="cctv-hud br" id="cctv-time"></span><span class="cctv-hud tr" id="cctv-mode"></span></div>
          <div class="dvr-bar"><div class="dvr-head" id="dvr-head"></div>${entries.map(([t, , , key]) => `<i class="${key ? "key" : ""}" style="left:${t / length * 100}%"></i>`).join("")}</div>
          <div class="dvr-ticks"><span>${hms(startTime)}</span><span>${hms(startTime + length)}</span></div>
          <button class="ghost-btn dvr-toggle" id="dvr-toggle" aria-pressed="false">暫停回放</button></div>
        <div class="dvr-log"><p class="dvr-log-title">門禁／感測紀錄　2026-11-08</p><ol id="dvr-log"></ol></div>
      </div>
      <p class="hint-line" id="dvr-hint">找到與進入展廳有關的紀錄，點選它收進卷宗。</p></div>`, "wide");
    const screen = $("cctv"), film = screen.querySelector(".cctv-film");
    const time = $("cctv-time"), mode = $("cctv-mode"), head = $("dvr-head");
    const log = $("dvr-log"), hint = $("dvr-hint"), toggle = $("dvr-toggle");
    const animated = animateEffects();
    let cursor = animated ? 0 : keyFrame;
    let last = performance.now(), holdUntil = 0, paused = !animated, highlighted = false;
    let lastSecond = -1, lastFrame = -1, shown = 0, playbackFrame = 0;
    function draw(recordThrough) {
      const second = Math.floor(cursor);
      const frame = Math.min(3, Math.floor(cursor / 5));
      if (frame !== lastFrame) {
        film.style.backgroundPosition = `${frame * 100 / 3}% 0`;
        lastFrame = frame;
      }
      if (second !== lastSecond) {
        time.textContent = `2026-11-08　${hms(startTime + second)}`;
        lastSecond = second;
      }
      head.style.left = `${cursor / length * 100}%`;
      const label = holdUntil ? "關鍵畫格" : paused ? "Ⅱ 定格" : `▶ ×${speed}`;
      if (mode.textContent !== label) mode.textContent = label;
      screen.classList.toggle("cctv-held", Boolean(holdUntil) || !animated);
      screen.classList.toggle("cctv-paused", Boolean(holdUntil) || paused);
      while (shown < entries.length && entries[shown][0] <= recordThrough) {
        const [at, source, message, key] = entries[shown++];
        const row = `<b>${hms(startTime + at)}</b><span>${source}</span><em>${message}</em>`;
        log.insertAdjacentHTML("beforeend", key
          ? `<li><button type="button" class="dvr-record" aria-label="${hms(startTime + at)} 讀卡紀錄，收進卷宗">${row}</button></li>`
          : `<li>${row}</li>`);
        if (animated) tone(1300, 0.03, "square", 0.012);
      }
    }
    function markRecord() {
      const record = log.querySelector(".dvr-record");
      record.classList.add("key-record");
      hint.textContent = "點選讀卡紀錄，收進卷宗。";
    }
    log.addEventListener("click", (event) => {
      if (!event.target.closest(".dvr-record")) return;
      addEvidence("E1");
      narrate("主機解鎖了。辦公桌抽屜傳來一聲電子鎖彈開的聲響。");
    });
    toggle.hidden = !animated;
    toggle.addEventListener("click", () => {
      paused = !paused;
      holdUntil = 0;
      toggle.textContent = paused ? "繼續回放" : "暫停回放";
      toggle.setAttribute("aria-pressed", String(paused));
      draw(cursor);
      cancelAnimationFrame(playbackFrame);
      if (!paused) { last = performance.now(); playbackFrame = requestAnimationFrame(tick); }
    });
    if (!animated) {
      draw(length); markRecord(); return;
    }
    function tick(now) {
      if (!screen.isConnected) return;
      const delta = Math.min(0.08, (now - last) / 1000) * speed;
      last = now;
      if (paused) return;
      if (now >= holdUntil) {
        holdUntil = 0;
        cursor = (cursor + delta) % length;
        if (!highlighted && cursor >= keyFrame) {
          cursor = keyFrame;
          holdUntil = now + 1400;
          highlighted = true;
          draw(cursor);
          markRecord();
        }
      }
      draw(cursor);
      playbackFrame = requestAnimationFrame(tick);
    }
    draw(0);
    playbackFrame = requestAnimationFrame(tick);
  }

  // ---------------- 機關 2：警報分區開關 ----------------
  function openAlarm() {
    const zones = [{ id: "A", name: "1F 西側裝卸區" }, { id: "B", name: "2F B 展廳" }, { id: "C", name: "B1 地下器材室" }];
    const on = new Set();
    openOverlay(`
      <div class="puzzle alarm">
        <p class="kicker">警報控制面板・分區診斷</p>
        <h2 class="red-title">只開啟案發區域，再按掃描</h2>
        <div class="zones">${zones.map((z) => `<button class="zone" data-z="${z.id}" aria-pressed="false"><span class="led"></span>${z.name}</button>`).join("")}</div>
        <button class="red-btn" id="scan">掃描紀錄</button>
        <div id="alarm-log" class="alarm-log"></div>
        ${closeBtn()}
      </div>`, "small");
    const box = $("overlay-box");
    box.querySelectorAll(".zone").forEach((b) => b.addEventListener("click", () => {
      const z = b.dataset.z; on.has(z) ? on.delete(z) : on.add(z);
      b.classList.toggle("on", on.has(z)); b.setAttribute("aria-pressed", String(on.has(z))); tone(300, 0.05, "square", 0.04);
    }));
    const scanButton = $("scan");
    scanButton.addEventListener("click", () => {
      const log = $("alarm-log");
      const valid = on.size === 1 && on.has("B");
      const empty = on.size === 0;
      if (!animateEffects()) return finishScan(log, valid, empty);
      const controls = box.querySelectorAll(".zone, #scan");
      controls.forEach((button) => { button.disabled = true; });
      log.innerHTML = '<p class="alarm-sweep" role="status">讀取警報紀錄…</p>';
      tone(245, 0.2, "triangle", 0.035);
      setTimeout(() => {
        if (!log.isConnected) return;
        controls.forEach((button) => { button.disabled = false; });
        finishScan(log, valid, empty);
      }, 420);
    });
    function finishScan(log, valid, empty) {
      if (valid) {
        log.innerHTML = `
          <div class="log-row">18:30　B 展廳感應器　NORMAL</div>
          <button class="log-row suspect" id="bypass-row">18:41–18:54　B 展廳感應器　<b>BYPASS（旁路）</b>　操作帳號：策展人管理帳號</button>
          <div class="log-row">18:54　B 展廳感應器　NORMAL</div>
          <p class="hint-line">點選可疑的紀錄。</p>`;
        $("bypass-row").addEventListener("click", () => addEvidence("E2"));
      } else {
        sfx.deny();
        log.innerHTML = `<p class="hint-line err">${empty ? "沒有開啟任何分區。" : "訊號混雜，只開啟案發的那一區試試。"}</p>`;
      }
    }
  }

  // ---------------- 機關 3：鉛筆拓印複寫壓痕 ----------------
  function openRubbing() {
    openOverlay(`<div class="puzzle rubbing">
      <p class="kicker">出庫單・正本</p>
      <h2 class="red-title">用鉛筆輕塗目的地欄</h2>
      <canvas id="rub" width="640" height="360"></canvas>
      <p class="hint-line" id="rub-hint">按住拖曳，在空白的「目的地」欄來回塗抹。</p>
      ${closeBtn()}</div>`, "wide");
    const cv = $("rub"), ctx = cv.getContext("2d");
    const W = cv.width, H = cv.height;
    function layer(options) {
      const canvas = document.createElement("canvas");
      canvas.width = W; canvas.height = H;
      return canvas.getContext("2d", options);
    }
    const paper = layer(), graphite = layer({ willReadFrequently: true }), shaded = layer();
    const brush = document.createElement("canvas");
    brush.width = 50; brush.height = 28;
    const grain = brush.getContext("2d");
    const field = { x: 170, y: 175, w: 420, h: 80 };
    const clue = "林月琴舊畫室", clueFont = "bold 46px 'Noto Serif TC', serif";
  
    paper.fillStyle = "#e9e2cf"; paper.fillRect(0, 0, W, H);
    for (let i = 0; i < 5200; i++) {
      paper.fillStyle = i % 3 ? "rgba(105,82,56,.09)" : "rgba(255,255,249,.4)";
      paper.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 4, 1);
    }
    paper.fillStyle = "#5a4a3a"; paper.font = "20px serif";
    paper.fillText("市立霧港美術館　出庫單（正本）", 30, 40);
    paper.fillText("時間：18:56　　品項：器材退庫（恆溫運輸箱）", 30, 90);
    paper.fillText("申請／簽核：林書妍", 30, 130);
    paper.fillText("目的地：", 60, 222);
    paper.fillText("貨物欄：（空白）", 30, 300);
    paper.strokeStyle = "#8a7a66"; paper.strokeRect(field.x, field.y, field.w, field.h);
  
    for (let i = 0; i < 1200; i++) {
      const x = Math.random() * 50, y = Math.random() * 28;
      const edge = 1 - Math.hypot((x - 25) / 25, (y - 14) / 14);
      if (edge <= 0) continue;
      grain.fillStyle = `rgba(48,46,44,${edge * 0.65})`;
      grain.fillRect(x, y, 1 + Math.random() * 4, 1);
    }
    graphite.beginPath(); graphite.rect(field.x, field.y, field.w, field.h); graphite.clip();
    function draw() {
      ctx.drawImage(paper.canvas, 0, 0);
      shaded.clearRect(0, 0, W, H);
      shaded.drawImage(graphite.canvas, 0, 0);
      shaded.save();
      shaded.font = clueFont; shaded.textBaseline = "middle";
      shaded.globalCompositeOperation = "source-atop";
      shaded.fillStyle = "rgba(49,40,33,.85)"; shaded.fillText(clue, 191, 215);
      shaded.globalCompositeOperation = "destination-out";
      shaded.fillStyle = "rgba(255,255,255,.88)"; shaded.fillText(clue, 190, 213);
      shaded.restore();
      ctx.drawImage(shaded.canvas, 0, 0);
    }
    function coverage() {
      const pixels = graphite.getImageData(field.x, field.y, field.w, field.h).data;
      let count = 0;
      for (let i = 3; i < pixels.length; i += 16) if (pixels[i] > 40) count++;
      return count / (pixels.length / 16);
    }
    let pointer = null, previous = null, frame = 0, done = false, lastSound = 0, progress = 0;
    function paint(event) {
      if (event.pointerId !== pointer || done) return;
      const rect = cv.getBoundingClientRect();
      const x = (event.clientX - rect.left) * W / rect.width;
      const y = (event.clientY - rect.top) * H / rect.height;
      if (x < 0 || y < 0 || x > W || y > H) { previous = null; return; }
      const [lastX, lastY] = previous || [x, y];
      const steps = Math.max(1, Math.ceil(Math.hypot(x - lastX, y - lastY) / 6));
      for (let i = 1; i <= steps; i++) {
        const ratio = i / steps;
        graphite.drawImage(brush, lastX + (x - lastX) * ratio - 25, lastY + (y - lastY) * ratio - 14);
      }
      previous = [x, y];
      const now = performance.now();
      if (x >= field.x && x <= field.x + field.w && y >= field.y && y <= field.y + field.h && now - lastSound > 125) {
        tone(1050 + Math.random() * 280, 0.045, "triangle", 0.009);
        lastSound = now;
      }
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (!cv.isConnected) return;
        draw();
        const percent = Math.min(100, Math.floor(coverage() / 0.55 * 100));
        if (percent < 100) {
          if (percent >= progress + 10) {
            progress = percent;
            $("rub-hint").textContent = `拓印進度 ${percent}%。繼續塗過尚未顯影的區域。`;
          }
          return;
        }
        done = true;
        $("rub-hint").textContent = `壓痕浮現了：目的地「${clue}」。`;
        if (animateEffects()) setTimeout(() => addEvidence("E4", cv.isConnected), 750);
        else addEvidence("E4");
      });
    }
    cv.addEventListener("pointerdown", (event) => {
      if (pointer !== null || done || event.button !== 0) return;
      pointer = event.pointerId;
      cv.setPointerCapture(pointer);
      paint(event);
    });
    cv.addEventListener("pointermove", paint);
    cv.addEventListener("lostpointercapture", (event) => {
      if (event.pointerId !== pointer) return;
      pointer = null; previous = null;
    });
    draw();
  }

  // ---------------- 機關 4：紫外線照畫 ----------------
  function openUV() {
    openOverlay(
      '<div class="puzzle uv">' +
        '<p class="kicker">《海霧港灣》・紫外線檢視</p>' +
        '<h2 class="red-title">緩慢移動光束，停留在有反應的位置</h2>' +
        '<canvas id="uv" width="800" height="450"></canvas>' +
        '<p class="hint-line" id="uv-hint">已發現 0 / 2</p>' +
        closeBtn() +
      '</div>', "wide");
    const cv = $("uv"); const ctx = cv.getContext("2d"); const W = cv.width, H = cv.height;
    const img = new Image(); img.src = asset(SCENES.gallery.image);
    const uvl = new Image(); uvl.src = asset("assets/v2/fx/story/uv_reveal_layer.png"); // 與場景圖逐像素對齊的螢光層
    // 生圖的署名是假字，載入後擦掉那一塊（x 770–850, y 420–456），改由程式寫上「林月琴」
    let uvClean = null;
    uvl.onload = () => {
      const o = document.createElement("canvas"); o.width = uvl.naturalWidth; o.height = uvl.naturalHeight;
      const x = o.getContext("2d"); x.drawImage(uvl, 0, 0);
      x.globalCompositeOperation = "destination-out"; x.filter = "blur(4px)"; x.fillRect(772, 420, 80, 38);
      uvClean = o;
    };
    // 只畫出畫框部分：來源圖中畫面約位於 37%–63% × 30%–60%
    const src = { x: 0.37, y: 0.3, w: 0.26, h: 0.3 };
    const targets = [
      { id: "figure", x: 0.64, y: 0.55, r: 0.1, found: false, foundAt: 0, t: 0 },
      { id: "sign", x: 0.82, y: 0.89, r: 0.08, found: false, foundAt: 0, t: 0 },
    ];
    const revealCanvas = document.createElement("canvas");
    revealCanvas.width = W; revealCanvas.height = H;
    const revealCtx = revealCanvas.getContext("2d");
    const inkCanvas = document.createElement("canvas");
    inkCanvas.width = W; inkCanvas.height = H;
    const inkCtx = inkCanvas.getContext("2d");
    let inkSource;
    let mx = -999, my = -999, last = performance.now(), finished = false;

    function hidden(c, alpha = 1) {
      if (uvClean) {
        c.save(); c.globalAlpha = alpha; c.globalCompositeOperation = "screen";
        c.drawImage(uvClean, uvClean.width * src.x, uvClean.height * src.y, uvClean.width * src.w, uvClean.height * src.h, 0, 0, W, H);
        c.restore();
        // 署名：楷書、螢光、微微暈開，像壓在清漆底下
        c.save(); c.globalAlpha = alpha * 0.9; c.globalCompositeOperation = "screen";
        c.font = Math.round(H * 0.075) + 'px "Kaiti TC", "BiauKai", "DFKai-SB", KaiTi, STKaiti, "Noto Serif TC", serif';
        c.textAlign = "center"; c.textBaseline = "middle";
        c.shadowColor = "rgba(150, 220, 255, 0.9)"; c.shadowBlur = 10; c.filter = "blur(0.6px)";
        c.fillStyle = "rgba(205, 225, 255, 0.85)"; c.fillText("林月琴", W * 0.82, H * 0.9);
        c.restore(); return;
      }
      if (art.closeup_ghost) {
        const g = art.closeup_ghost, h = H * 0.62, w = h * g.naturalWidth / g.naturalHeight;
        c.save(); c.globalAlpha = alpha * 0.9; c.globalCompositeOperation = "screen"; c.drawImage(g, W * 0.64 - w / 2, H * 0.55 - h * 0.45, w, h); c.restore();
        c.save(); c.globalAlpha = alpha; c.shadowColor = "rgba(190,140,255,0.9)"; c.shadowBlur = 12;
        c.fillStyle = "rgba(225,200,255,0.85)"; c.font = "italic bold 30px serif"; c.fillText("林月琴", W * 0.74, H * 0.92); c.restore();
        return;
      }
      // 美術素材未載入時的簡化輪廓
      c.save(); c.globalAlpha = alpha; c.filter = "blur(3px)"; c.shadowColor = "rgba(190,140,255,0.9)"; c.shadowBlur = 24;
      c.translate(W * 0.64, H * 0.55); c.fillStyle = "rgba(205,175,255,0.42)";
      c.beginPath(); c.ellipse(0, -70, 22, 27, 0, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.moveTo(-26, -40); c.quadraticCurveTo(-60, 60, -45, 120); c.lineTo(45, 120); c.quadraticCurveTo(60, 60, 26, -40); c.closePath(); c.fill();
      c.restore();
      c.save(); c.globalAlpha = alpha; c.shadowColor = "rgba(190,140,255,0.9)"; c.shadowBlur = 12;
      c.fillStyle = "rgba(225,200,255,0.85)"; c.font = "italic bold 30px serif"; c.fillText("林月琴", W * 0.74, H * 0.92);
      c.restore();
    }
    function revealAt(x, y, radius, alpha) {
      revealCtx.clearRect(0, 0, W, H);
      const source = uvClean || art.closeup_ghost || null;
      if (inkSource !== source) {
        inkSource = source;
        inkCtx.clearRect(0, 0, W, H);
        hidden(inkCtx);
      }
      revealCtx.drawImage(inkCanvas, 0, 0);
      revealCtx.save();
      revealCtx.globalCompositeOperation = "destination-in";
      const mask = revealCtx.createRadialGradient(x, y, 0, x, y, radius);
      mask.addColorStop(0, "rgba(255,255,255,0.98)");
      mask.addColorStop(0.66, "rgba(255,255,255,0.82)");
      mask.addColorStop(1, "rgba(255,255,255,0)");
      revealCtx.fillStyle = mask; revealCtx.fillRect(0, 0, W, H);
      revealCtx.restore();
      ctx.save(); ctx.globalCompositeOperation = "screen"; ctx.globalAlpha = alpha;
      ctx.drawImage(revealCanvas, 0, 0); ctx.restore();
    }
    function drawBeam() {
      if (mx < 0 || my < 0 || mx > W || my > H) return;
      ctx.save(); ctx.globalCompositeOperation = "screen";
      ctx.translate(mx, my); ctx.scale(1, 0.72);
      const halo = ctx.createRadialGradient(0, 0, 8, 0, 0, 150);
      halo.addColorStop(0, "rgba(183, 205, 255, 0.12)");
      halo.addColorStop(0.48, "rgba(129, 125, 220, 0.075)");
      halo.addColorStop(1, "rgba(95, 82, 165, 0)");
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(0, 0, 150, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    function drawFoundPulse(target, now) {
      const age = now - target.foundAt;
      if (!animateEffects() || !target.foundAt || age > 720) return;
      const p = age / 720;
      ctx.save(); ctx.strokeStyle = "rgba(205, 228, 255, " + (0.72 * (1 - p)) + ")";
      ctx.lineWidth = 2; ctx.beginPath();
      ctx.arc(target.x * W, target.y * H, 18 + p * 54, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    function frame(now) {
      if (!cv.isConnected || finished) return;
      const dt = Math.min(50, now - last); last = now;
      if (!img.complete) return requestAnimationFrame(frame);
      if (img.naturalWidth) ctx.drawImage(img, img.naturalWidth * src.x, img.naturalHeight * src.y, img.naturalWidth * src.w, img.naturalHeight * src.h, 0, 0, W, H);
      else { ctx.fillStyle = "#241d1a"; ctx.fillRect(0, 0, W, H); }
      ctx.fillStyle = "rgba(0,0,0,0.52)"; ctx.fillRect(0, 0, W, H);

      let active = null;
      for (const t of targets) {
        const d = Math.hypot(mx / W - t.x, (my / H - t.y) * (H / W));
        if (!t.found && d < t.r) {
          active = t; t.t = Math.min(800, t.t + dt);
          if (t.t >= 760) { t.found = true; t.foundAt = now; sfx.unlock(); }
        } else if (!t.found) {
          t.t = Math.max(0, t.t - dt * 0.55);
        }
      }

      drawBeam();
      if (mx >= 0 && my >= 0 && mx <= W && my <= H) {
        const progress = active ? Math.min(1, active.t / 760) : 0;
        revealAt(mx, my, 132, active ? 0.55 + progress * 0.4 : 0.6);
      }
      // 找到後只保留該線索周圍微弱的螢光殘影，不會整張圖一次曝光
      for (const t of targets) {
        if (t.found) {
          revealAt(t.x * W, t.y * H, t.id === "figure" ? 192 : 82, 0.2);
          drawFoundPulse(t, now);
        }
      }

      const n = targets.filter((t) => t.found).length;
      const hintEl = $("uv-hint");
      if (hintEl && !finished) {
        if (n < 2) {
          const message = "已發現 " + n + " / 2" + (n === 1 ? (targets[0].found ? "（還有一處，留意畫面角落）" : "（還有一處，慢慢掃過畫面）") : "");
          if (hintEl.textContent !== message) hintEl.textContent = message;
        } else {
          finished = true;
          hintEl.textContent = "清漆下藏著一名女子與署名「林月琴」。";
          if (animateEffects()) setTimeout(() => addEvidence("E5", cv.isConnected), 1200);
          else addEvidence("E5");
        }
      }
      requestAnimationFrame(frame);
    }
    const move = (e) => {
      const r = cv.getBoundingClientRect();
      mx = (e.clientX - r.left) * W / r.width; my = (e.clientY - r.top) * H / r.height;
    };
    cv.addEventListener("pointermove", move);
    cv.addEventListener("pointerdown", (event) => {
      move(event);
      if (event.pointerType !== "mouse") cv.setPointerCapture(event.pointerId);
    });
    cv.addEventListener("pointercancel", () => { mx = -999; my = -999; });
    cv.addEventListener("pointerleave", () => { mx = -999; my = -999; });
    requestAnimationFrame(frame);
  }

  // ---------------- 機關 5：黃銅三輪密碼匣 ----------------
  function openDial() {
    const sets = [["A", "B", "L", "R", "S"], "0123456789".split(""), "0123456789".split("")];
    const idx = [0, 0, 0];
    openOverlay(`
      <div class="puzzle dial">
        <p class="kicker">黃銅雕花木匣</p>
        <h2 class="red-title">轉動三個刻度</h2>
        <div class="brass-lock"><div class="dials">${[0, 1, 2].map((i) => `<div class="dial-col"><button data-d="${i},1" aria-label="第 ${i + 1} 輪向上">▲</button><div class="drum"><span id="drum${i}">${sets[i][0]}</span></div><button data-d="${i},-1" aria-label="第 ${i + 1} 輪向下">▼</button></div>`).join("")}</div>
          <div class="brass-bolts" aria-hidden="true"><i></i><i></i><i></i></div></div>
        <button class="red-btn" id="dial-try">拉開扣鎖</button>
        <p class="hint-line" id="dial-hint">${flag("sawR07") ? "這個字母加數字的格式……好像在哪裡看過。" : "一個字母、兩個數字。"}</p>
        ${closeBtn()}
      </div>`, "small");
    const box = $("overlay-box");
    box.querySelectorAll("[data-d]").forEach((b) => b.addEventListener("click", () => {
      const [i, d] = b.dataset.d.split(",").map(Number);
      idx[i] = (idx[i] + d + sets[i].length) % sets[i].length;
      const drum = $("drum" + i);
      drum.textContent = sets[i][idx[i]];
      if (animateEffects() && drum.animate) {
        drum.getAnimations().forEach((animation) => animation.cancel());
        drum.animate([{ transform: `translateY(${d * 18}px) rotateX(${d * 50}deg)`, opacity: 0.3 },
          { transform: "none", opacity: 1 }], { duration: 170, easing: "ease-out" });
      }
      tone(560 + i * 85, 0.045, "triangle", 0.05);
      tone(1800, 0.025, "square", 0.012);
    }));
    $("dial-try").addEventListener("click", () => {
      const code = idx.map((v, i) => sets[i][v]).join("");
      const lock = box.querySelector(".brass-lock");
      if (code !== "R07") {
        sfx.deny(); $("dial-hint").textContent = "扣鎖紋風不動。";
        if (animateEffects()) {
          lock.classList.remove("shake-x");
          void lock.offsetWidth;
          lock.classList.add("shake-x");
        }
        return;
      }
      setFlag("boxOpen"); render(); sfx.unlock();
      if (!animateEffects()) return showBoxContents();
      box.querySelectorAll("[data-d], #dial-try").forEach((button) => { button.disabled = true; });
      $("dial-hint").textContent = "鎖栓鬆開了。";
      lock.classList.add("brass-unlock");
      [0, 0.12, 0.24].forEach((delay) => tone(115, 0.085, "square", 0.025, delay));
      setTimeout(() => { if (lock.isConnected) showBoxContents(true); }, 590);
    });
  }
  function showBoxContents(opening = false) {
    const picture = art.closeup_box_contents;
    openOverlay(`<section class="box-contents" aria-labelledby="box-contents-title">
      <header class="patrol-header"><h2 id="box-contents-title">木匣裡的東西</h2>${closeBtn()}</header>
      <div class="box-contents-body">
        <div class="box-reveal${opening ? " opening" : ""}">
          ${picture ? `<img src="${picture.src}" alt="打開的木匣裡放著一份拍賣目錄和一塊地址牌。">` : '<div class="inspect-icon" aria-hidden="true">📜</div>'}
          ${opening ? '<div class="box-lid" aria-hidden="true"></div>' : ""}
        </div>
        <p>拍賣目錄上「作者：沈景川」被紅筆圈起。旁邊的地址牌寫著「林月琴舊畫室」。</p>
      </div>
    </section>`, "wide box-contents-overlay");
    $("overlay-box").querySelector("[data-close]").focus({ preventScroll: true });
  }
  function showPatrolMap() {
    // 位置是相對於平面圖圖片的百分比：三層樓由上到下，每層左右兩個房間，中間是樓梯
    const floors = [
      { floor: "2F", top: 18.3, rooms: ["B 展廳", "策展人辦公室"], detail: "保全在 19:05 才巡到 B 展廳。" },
      { floor: "1F", top: 41.8, rooms: ["保全中控區", "西側裝卸區"], detail: "你現在在這一層，平面圖就掛在保全中控區。", here: 0 },
      { floor: "B1", top: 64.8, rooms: ["器材室", "修復室 R-07"], detail: "清潔員王冠宇當晚在 B1 器材室當班。" },
    ];
    const H = 20.2;
    const labels = floors.map((f, i) => `
      <span class="pm-dim" data-f="${i}" style="top:${f.top - 1.5}%;height:${H + 3}%"></span>
      <span class="pm-floor" data-f="${i}" style="top:${f.top + H / 2}%">${f.floor}</span>
      ${f.rooms.map((r, k) => `<span class="pm-room${f.here === k ? " here" : ""}" data-f="${i}" style="top:${f.top + 1.6}%;left:${k ? 56.6 : 23.2}%">${r}${f.here === k ? "<i>你在這裡</i>" : ""}</span>`).join("")}`).join("");
    openOverlay(`<section class="patrol-map pm2" aria-labelledby="patrol-heading">
      <header class="patrol-header"><h2 id="patrol-heading">夜班巡邏平面圖</h2>${closeBtn()}</header>
      <div class="patrol-layout">
        <div class="patrol-plan">
          <div class="pm-canvas"><div class="pm-zoom">
            <img src="${asset("assets/v2/closeup_patrol_map.png")}" alt="由上到下依序是二樓、一樓和地下一樓。紅色虛線標出巡邏路線。">
            <span class="patrol-highlight" aria-hidden="true" style="top:${floors[0].top}%;height:${H}%"></span>
            <div class="pm-labels" aria-hidden="true">${labels}</div>
          </div></div>
        </div>
        <div class="patrol-notes">
          <div class="patrol-floors" role="group" aria-label="選擇樓層">
            ${floors.map(({ floor, rooms }, i) => `<button type="button" data-floor="${i}" aria-pressed="${i === 0}"><span>${floor}</span><b>${rooms.join("・")}</b></button>`).join("")}
          </div>
          <p class="patrol-detail" role="status">${floors[0].detail}</p>
          <p class="pm-legend"><i></i>紅色虛線：保全的巡邏路線</p>
        </div>
      </div>
    </section>`, "wide patrol-overlay");
    const box = $("overlay-box"), plan = box.querySelector(".patrol-plan");
    const img = plan.querySelector("img"), highlight = plan.querySelector(".patrol-highlight");
    const detail = box.querySelector(".patrol-detail"), buttons = box.querySelectorAll("[data-floor]");
    const hideImage = () => { plan.hidden = true; };
    img.addEventListener("error", hideImage, { once: true });
    if (img.complete && !img.naturalWidth) hideImage();
    const pickFloor = (i) => {
      buttons.forEach((other, k) => other.setAttribute("aria-pressed", String(k === i)));
      highlight.style.top = `${floors[i].top}%`;
      box.querySelectorAll(".pm-labels [data-f]").forEach((el) => el.classList.toggle("on", +el.dataset.f === i));
      detail.textContent = floors[i].detail; detail.classList.remove("flash"); void detail.offsetWidth; detail.classList.add("flash");
    };
    buttons.forEach((button, i) => button.addEventListener("click", () => { if (button.getAttribute("aria-pressed") !== "true") pickFloor(i); }));
    pickFloor(0);
    buttons[0].focus({ preventScroll: true });
  }

  // ---------------- 卷宗、地圖、提示 ----------------
  function openFile(view = "evidence") {
    const list = GD.EVIDENCE.filter((e) => hasEv(e.id)).map((e) =>
      `<li><button data-ev="${e.id}"><span class="ev-id">${e.id}</span><img class="ev-thumb" src="${asset(e.image)}" alt="" loading="lazy"/><span><b>${e.title}</b><small>${e.time_hint}</small></span><span aria-hidden="true">›</span></button></li>`).join("");
    const timeline = GD.CASE_TIMELINE.filter((entry) => entry.evidence === null || hasEv(entry.evidence))
      .map((entry) => `<li><b>${entry.time}</b><div>${entry.event}<small>${entry.detail}</small></div></li>`).join("");
    openOverlay(`<section class="file" aria-labelledby="file-heading">
      <header class="patrol-header"><h2 id="file-heading">卷宗 <small>${S.evidence.length}／${GD.EVIDENCE.length}</small></h2>${closeBtn()}</header>
      <div class="file-views" role="group" aria-label="卷宗分類">
        <button data-file-view="evidence" aria-pressed="${view === "evidence"}">證物</button>
        <button data-file-view="timeline" aria-pressed="${view === "timeline"}">時間軸</button>
        ${view === "evidence" && S.evidence.length >= 2 ? '<button id="compare-evidence">比對證物</button>' : ""}
      </div>
      ${view === "evidence" ? (list ? `<ul class="file-list">${list}</ul>` : '<p class="hint-line">取得證物後會顯示在這裡。</p>')
        : `<ul class="file-timeline">${timeline}</ul>`}
    </section>`, "wide reading-overlay");
    $("overlay-box").querySelectorAll("[data-file-view]").forEach((b) => b.addEventListener("click", () => {
      if (b.dataset.fileView === view) return;
      openFile(b.dataset.fileView);
      $("overlay-box").querySelector('[aria-pressed="true"]').focus();
    }));
    $("overlay-box").querySelectorAll("[data-ev]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.ev;
      showEvidence(id, true, () => {
        openFile();
        $("overlay-box").querySelector(`[data-ev="${id}"]`).focus();
      }, "返回卷宗");
    }));
    $("compare-evidence")?.addEventListener("click", showComparison);
  }
  function showComparison() {
    const evidence = GD.EVIDENCE.filter((entry) => hasEv(entry.id));
    if (evidence.length < 2) return openFile();
    const options = evidence.map((entry) => `<option value="${entry.id}">${entry.id}・${escapeHtml(entry.title)}</option>`).join("");
    openOverlay(`<div class="compare-desk">
      <h2 class="red-title">證物比對桌</h2>
      <div class="compare-grid">${["左邊證物", "右邊證物"].map((side, i) => `<div class="compare-sheet">
        <label>${side}<select id="compare-${i}">${options}</select></label>
        <article id="compare-card-${i}"></article></div>`).join("")}</div>
      <button class="ghost-btn close-ov" id="compare-back">返回卷宗</button>
    </div>`, "wide");
    const selectors = [$("compare-0"), $("compare-1")];
    const marked = new Set();
    selectors[1].selectedIndex = 1;
    function update() {
      selectors.forEach((select, i) => {
        const other = selectors[1 - i].value;
        for (const option of select.options) option.disabled = option.value === other;
        const entry = evidenceById[select.value];
        const card = $(`compare-card-${i}`);
        const on = marked.has(entry.id);
        card.innerHTML = `<img src="${asset(entry.image)}" alt="${escapeHtml(entry.title)}">
          <button class="compare-time" aria-pressed="${on}" title="標記或取消標記時間">${escapeHtml(entry.time_hint)}</button>
          <p>${escapeHtml(entry.detail)}</p>`;
        const button = card.querySelector(".compare-time");
        button.addEventListener("click", () => {
          if (marked.has(entry.id)) marked.delete(entry.id); else marked.add(entry.id);
          button.setAttribute("aria-pressed", String(marked.has(entry.id)));
        });
      });
    }
    selectors.forEach((select) => select.addEventListener("change", update));
    $("compare-back").addEventListener("click", openFile);
    update();
  }

  // 館內地圖：美術館剖面圖，2 欄 × 3 層，中間一道樓梯；去過的房間顯示實景縮圖、可點擊前往
  const MAP_LAYOUT = { "2F": ["gallery", "curator_office"], "1F": ["security", "loading_dock"], "B1": ["basement", "restoration"] };
  // 若 Antigravity 的剖面圖存在，各房間在圖上的位置（百分比）
  const MAP_ART_BOXES = {
    gallery: [10, 15, 36, 23], curator_office: [54, 15, 36, 23],
    security: [10, 42, 36, 23], loading_dock: [54, 42, 36, 23],
    basement: [10, 69, 36, 25], restoration: [54, 69, 36, 25],
  };
  function openMap() {
    const room = (id) => {
      const seen = S.scenesSeen.includes(id), here = S.scene === id;
      const sc = SCENES[id];
      return seen
        ? `<button class="map-room ${here ? "here" : ""}" data-go="${id}" style="background-image:url('${asset(sc.image)}')"><span class="map-name">${sc.name.replace(/^(2F|1F|B1) /, "")}</span>${here ? `<span class="map-pin">你在這裡</span>` : ""}</button>`
        : `<div class="map-room locked"><span class="map-name">？？？</span></div>`;
    };
    let body;
    if (art.map_museum_cutaway) {
      const spots = Object.entries(MAP_ART_BOXES).map(([id, [x, y, w, h]]) => {
        const seen = S.scenesSeen.includes(id), here = S.scene === id;
        return `<${seen ? "button" : "div"} ${seen ? `aria-label="${SCENES[id].name}${here ? "，目前位置" : ""}"` : ""} class="map-spot ${seen ? "" : "locked"} ${here ? "here" : ""}" ${seen ? `data-go="${id}"` : ""} style="left:${x}%;top:${y}%;width:${w}%;height:${h}%">
          <span class="map-name">${seen ? SCENES[id].name.replace(/^(2F|1F|B1) /, "") : "？？？"}</span>${here ? `<span class="map-pin">你在這裡</span>` : ""}</${seen ? "button" : "div"}>`;
      }).join("");
      body = `<div class="map-art"><img src="${art.map_museum_cutaway.src}" alt="由上到下為 2F、1F、B1 的美術館剖面圖"/>${spots}</div>`;
    } else {
      const floors = ["2F", "1F", "B1"].map((fl) => `<div class="map-floor-row"><span class="map-floor-label">${fl}</span>${room(MAP_LAYOUT[fl][0])}<div class="map-stair"></div>${room(MAP_LAYOUT[fl][1])}</div>`).join("");
      body = `<div class="map-building"><div class="map-roof"><span>市立霧港美術館</span></div>${floors}<div class="map-ground"></div></div>`;
    }
    openOverlay(`<div class="map"><h2 class="red-title">館內地圖</h2>${body}<p class="hint-line">目前在 ${SCENES[S.scene].name}。點選去過的房間即可前往。</p>${closeBtn()}</div>`, "wide");
    $("overlay-box").querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => { closeOverlay(); go(b.dataset.go, true); }));
  }
  function nextObjective() {
    if (!flag("tookKeyring")) return "B 展廳的長椅附近好像有東西在反光。";
    if (!flag("securityOpen")) return "樓下保全中控區鎖著。試試選取鑰匙串，再點東側拱門。";
    if (!hasEv("E2")) return "中控區的警報面板：只打開案發區域的分區再掃描。";
    if (!hasEv("E3")) return "去 B1 器材室看看清潔員的勤務簿。";
    if (!hasEv("E1")) return "門禁主機的密碼是四位數時間碼——勤務簿裡寫過一個時間。";
    if (!flag("tookDockcard")) return "主機解鎖後，中控區的抽屜好像打開了。";
    if (!flag("dockOpen")) return "用門禁卡打開中控區左側通往裝卸區的鐵門。";
    if (!hasEv("E4")) return has("pencil") || flag("tookPencil") ? "出庫單上有壓痕。選取鉛筆再點出庫單。" : "B1 器材室桌上有支鉛筆，可以拓出紙上的壓痕。";
    if (!flag("tookRestokey")) return flag("deCrate") ? "裝卸區的空恆溫箱上掛著什麼？" : "裝卸區的司機阿德擋著恆溫箱——跟他聊聊。";
    if (!flag("restorationOpen")) return "B1 走廊盡頭是修復室 R-07。";
    if (!flag("tookUvtube")) return "修復室畫架上有一根紫外線燈管。";
    if (!has("uvlight") && !hasEv("E5")) return "燈管太短了——試著把它和手電筒組合（選一個道具，再點另一個）。";
    if (!hasEv("E5")) return "帶著紫外線手電筒回 B 展廳，照照那幅畫。";
    if (!flag("officeOpen")) return flag("zhouKey") ? "出庫單上的簽名……用鑰匙串上綠色標籤那把，打開 B 展廳西側迴廊的辦公室。" : "鑰匙串上哪一把是辦公室的？問問 B 展廳角落的周伯。";
    if (!flag("boxOpen")) return "辦公桌上的黃銅木匣：一個字母、兩個數字。";
    return "證物和動機都齊了。點左上角「開庭」。";
  }

  // ---------------- 路人角色（3D 版新增） ----------------
  // 周伯、阿德都是今晚才出現在館裡的人，只知道館史、流程與傳聞，不是案發當晚的證人，也不會說出新的案件事實。
  // 線索是否解鎖由程式判斷（點建議問題，或自由提問裡出現關鍵詞）；Gemini 只負責用角色口吻回答。
  const NPCS = {
    zhou: {
      api: "npc_zhou", name: "周伯", role: "退休館員・志工", portrait: "npc_zhou",
      intro: "周伯拄著拐杖站在展廳角落。「這麼晚了，律師也來看鬼啊？」",
      quick: [
        { q: "你今晚怎麼會在這裡？", a: "我八點半才到，幫忙把明天預展的說明牌擺好。出事那會兒我在家吃飯，什麼都沒看到。" },
        { q: "玻璃裡的第六個人是怎麼回事？", a: "老館員都知道，這間展廳的側光每天 18:42 會自動亮起來保養。光一斜，老畫清漆底下的東西就浮出來了……我不信鬼，我信光。" },
        { q: "這串鑰匙你認得嗎？", need: () => has("keyring"), a: "保全那串啊。紅標籤那把開中控，綠標籤那把是策展人辦公室的，其他都是倉庫。", unlock: "zhouKey" },
        { q: "修復室平常在做什麼？", a: "修復師要看清漆底下，靠的是紫外線。燈管短，他們都把它旋進手電筒的燈頭裡用。" },
      ],
      topics: [{ keys: ["鑰匙", "辦公室", "策展", "綠", "哪一把"], need: () => has("keyring"), unlock: "zhouKey", line: "（周伯指了指鑰匙串上綠色標籤的那把：「這把，開辦公室的。」）" }],
      fallback: {
        default: ["館裡的事我知道一些，但出事那晚我不在，你得問問值班的人。", "這幅畫我看了三十年。玻璃裡那個影子，是光跟清漆搞的鬼，不是人。", "年輕人，別光聽怪談，去看紀錄。"],
        irrelevant: ["這跟案子沒什麼關係吧？明早拍賣目錄就要公開了。", "哈，這個我就不清楚了。我們談談這幅畫吧。"],
      },
    },
    de: {
      api: "npc_de", name: "阿德", role: "物流司機", portrait: "npc_de",
      intro: "阿德靠在恆溫箱旁滑手機，抬頭瞄了你一眼。「館方的人？我等很久了。」",
      quick: [
        { q: "你在這裡做什麼？", a: "九點來載明天預展要用的展示櫃，館方說要等。加班費誰付啊。" },
        { q: "那個恆溫箱可以讓我看看嗎？", a: "館方是交代別亂碰……算了，看你也不是來偷東西的。那箱子是空的，你自己看。", unlock: "deCrate" },
        { q: "出庫單是怎麼填的？", a: "一式兩聯，上面那聯寫完就撕走。很多人原子筆壓很用力，底下空白那張都印得出字，拿鉛筆側邊輕輕塗就看得到。" },
      ],
      topics: [{ keys: ["箱", "恆溫", "看看", "檢查", "讓開", "借過"], unlock: "deCrate", line: "（阿德往旁邊挪了一步：「箱子是空的啦，你自己看。」）" }],
      fallback: {
        default: ["我今晚才到，館裡之前發生什麼我不清楚。", "我只管載貨，單子上寫什麼就載什麼。", "出庫要簽核，簽核的人不是我們司機。"],
        irrelevant: ["這我哪知道，我只是來載貨的。", "老闆，我只想趕快下班。"],
      },
    },
  };
  let npcPending = false;
  function talkNPC(key) {
    const n = NPCS[key], log = S.npcChat[key] || (S.npcChat[key] = []);
    const left = Math.max(0, GD.MAX_AI_CALLS_PER_SESSION - (S.npcCalls || 0));
    const face = art[n.portrait] ? `<img src="${art[n.portrait].src}" alt=""/>` : `<span class="npc-initial">${n.name[0]}</span>`;
    const lines = (log.length ? log : [{ role: "assistant", text: n.intro }]).slice(-8)
      .map((m) => `<p class="npc-line ${m.role}">${m.role === "user" ? "你" : n.name}：${escapeHtml(m.text)}</p>`).join("");
    const quick = n.quick.filter((x) => !x.need || x.need()).map((x, i) => `<button class="quick npc-quick" data-nq="${n.quick.indexOf(x)}" ${npcPending ? "disabled" : ""}>${escapeHtml(x.q)}</button>`).join("");
    openOverlay(`<div class="npc-talk">
      <img class="npc-full" src="${asset(`assets/v2/${n.portrait}_full.png`)}" alt="" onerror="this.remove()"/>
      <div class="npc-head"><div class="npc-face">${face}</div><div><h2 class="red-title">${n.name}</h2><p class="kicker">${n.role}</p></div></div>
      <div class="npc-log" id="npc-log">${lines}${npcPending ? `<p class="npc-line assistant waiting">${n.name}正在想……</p>` : ""}</div>
      <div class="npc-quicks">${quick}</div>
      <form class="ask-form" id="npc-form"><input id="npc-input" maxlength="120" placeholder="自己問${n.name}……" autocomplete="off" ${npcPending ? "disabled" : ""}/><button class="red-btn" ${npcPending ? "disabled" : ""}>問</button></form>
      <p class="hint-line">自由提問由 AI 以角色口吻回答（剩 ${left} 次）；建議問題不花次數。</p>
      ${closeBtn("離開")}</div>`, "wide npc-overlay");
    const lg = $("npc-log"); lg.scrollTop = lg.scrollHeight;
    $("overlay-box").querySelectorAll("[data-nq]").forEach((b) => b.addEventListener("click", () => npcAsk(key, n.quick[+b.dataset.nq].q, n.quick[+b.dataset.nq])));
    $("npc-form").addEventListener("submit", (e) => { e.preventDefault(); const q = $("npc-input").value.trim(); if (q) npcAsk(key, q, null); });
    if (!coarseInput) $("npc-input").focus();
  }
  const coarseInput = matchMedia("(pointer: coarse)").matches;
  async function npcAsk(key, q, quick) {
    if (npcPending) return;
    const n = NPCS[key], log = S.npcChat[key];
    log.push({ role: "user", text: q });
    let reply = quick ? quick.a : null;
    if (!quick && (S.npcCalls || 0) < GD.MAX_AI_CALLS_PER_SESSION) {
      npcPending = true; talkNPC(key);
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ witnessId: n.api, question: q, sessionCallCount: S.npcCalls || 0, history: log.slice(-7, -1) }), signal: controller.signal });
        const r = await res.json();
        if (r.attempted) S.npcCalls = (S.npcCalls || 0) + 1;
        reply = r.reply;
      } catch (e) { /* 連線失敗改用固定台詞 */ } finally { clearTimeout(timer); npcPending = false; }
    }
    if (!reply) { const pool = n.fallback[GD.CASE_KEYWORDS.some((k) => q.includes(k)) || n.topics.some((t) => t.keys.some((k) => q.includes(k))) ? "default" : "irrelevant"]; reply = pool[Math.floor(Math.random() * pool.length)]; }
    log.push({ role: "assistant", text: reply });
    // 線索由程式判定：點了會解鎖的建議問題，或自由提問提到關鍵詞
    const hit = quick?.unlock ? { unlock: quick.unlock } : n.topics.find((t) => (!t.need || t.need()) && t.keys.some((k) => q.includes(k)));
    if (hit && !flag(hit.unlock)) {
      setFlag(hit.unlock);
      if (hit.line) log.push({ role: "assistant", text: hit.line });
      sfx.evidence();
      setTimeout(() => narrate(hit.unlock === "zhouKey" ? "知道了：鑰匙串上綠色標籤那把開策展人辦公室。" : "阿德讓開了，可以檢查恆溫箱。", 4500), 300);
    }
    save();
    if (!$("overlay").classList.contains("hidden") && $("overlay-box").querySelector(".npc-talk")) talkNPC(key);
  }

  // ---------------- 法庭（視覺小說式） ----------------
  // 版面：法庭背景＋中央證人大立繪＋底部舊紙對話框；左側切換證人，右側為提問或證物欄
  let courtTab = "ask", courtWitness = "cleaner", pick = { stmt: null }, verdictPick = { suspect: null, reason: null };
  let prosLine = null, reasonDraft = { state: "idle", text: "" };
  const EMO = { calm: "平靜", nervous: "緊張", angry: "不悅", sad: "低落", shaken: "動搖" };
  let courtLine = null; // 對話框目前顯示的那句 { who, text, tone }
  let pendingQuestion = null;
  // 出示證物後的演出：{ kind: hit｜final｜miss, step: 0 證人反應／1 審判長裁定, wid, stmt, ev, hit, hint, round }
  let react = null, courtRound = 0, prosSeq = 0;
  // 矛盾成立時並排顯示的兩段文字（只標出原本證言與證物裡已有的句子，不新增案件事實）
  const CONFLICT_VIEW = {
    "curator_office|E1": { say: "沒有再進入 B 展廳", field: "門禁紀錄", text: "18:42，林書妍的識別證刷入 B 展廳，入口影像核對為她本人" },
    "guard_alarm|E2": { say: "沒有被切成旁路", field: "警報狀態", text: "18:41 至 18:54 被切換為旁路模式" },
  };
  const markIn = (full, part) => {
    const i = part ? full.indexOf(part) : -1;
    return i < 0 ? escapeHtml(full) : `${escapeHtml(full.slice(0, i))}<mark>${escapeHtml(part)}</mark>${escapeHtml(full.slice(i + part.length))}`;
  };
  function court(tab = courtTab, witnessId = courtWitness, newClue = null) {
    if (tab !== "challenge") react = null;
    const previousScroll = tab === "challenge" ? $("overlay-box").querySelector(".court-challenge")?.scrollTop : null;
    S.phase = "court"; courtTab = tab; courtWitness = witnessId; save();
    if (tab === "verdict" && S.ending) return ending(0);
    const w = GD.WITNESSES[witnessId];
    const in3d = S.scene === "courtroom" && !!window.WORLD?.courtView;
    const tabs = [["ask", "詢問證人"], ["challenge", `對質 ${S.clues.length}/${GD.REQUIRED_CLUES.length}`], ["verdict", "結案"]]
      .map(([k, l]) => `<button class="court-tab ${tab === k ? "on" : ""}" data-tab="${k}" aria-current="${tab === k ? "page" : "false"}">${l}</button>`).join("");
    let side = "", line = courtLine, center = "";
    if (tab === "ask") {
      const disabled = pendingQuestion ? "disabled" : "";
      const quick = w.sample_questions.filter(([, req]) => !req || hasEv(req))
        .map(([q]) => `<button class="quick" data-q="${escapeHtml(q)}" ${disabled}>${escapeHtml(q)}</button>`).join("");
      side = `<div class="court-side">
        <form class="ask-form" id="ask-form"><input id="ask-input" maxlength="120" placeholder="自己問${w.name}……" autocomplete="off" ${disabled}/><button class="red-btn" ${disabled}>問</button></form>
        ${quick ? `<details class="quick-questions"><summary>快捷提問</summary>${quick}</details>` : ""}
        <button class="ghost-btn log-btn" id="log-btn">對話紀錄</button></div>`;
      if (pendingQuestion?.wid === witnessId) {
        line = { wid: witnessId, who: w.name, text: "證人正在思考…", tone: "waiting" };
      } else if (!line || line.wid !== witnessId || line.tone === "waiting") {
        const last = [...S.chat[witnessId]].reverse().find((m) => m.role === "assistant");
        line = { wid: witnessId, who: w.name, text: last ? last.text : `「${w.statement}」`, emotion: last?.emotion };
      }
      center = in3d ? "" : portraitStage(witnessId);
    }
    if (tab === "challenge") {
      if (!prosLine && !flag("prosIntro")) { setFlag("prosIntro"); prosecutorSays("open", {}); }
      if (!line || line.mode !== "challenge") {
        line = { mode: "challenge", who: "審判長", text: pick.stmt
          ? "請出示能推翻這段證言的證物。"
          : "先選一段證言，再出示能推翻它的證物。" };
      }
      center = react ? reactPanel() : challengeBoard(line, newClue);
    }
    if (tab === "verdict") {
      const ready = GD.REQUIRED_CLUES.every((c) => S.clues.includes(c));
      if (!ready) {
        line = { who: "審判長", text: `還不能結案：先在「對質」揭穿 ${GD.REQUIRED_CLUES.length} 組矛盾（目前 ${S.clues.length}）。` };
        center = `<button class="ghost-btn" data-tab="challenge">前往對質</button>`;
      } else {
        const sus = Object.entries(GD.WITNESSES).map(([id, x]) => `<button class="accuse ${verdictPick.suspect === id ? "on" : ""}" data-sus="${id}" aria-pressed="${verdictPick.suspect === id}"><img src="${asset(x.image)}" alt=""/><span>${x.name}</span></button>`).join("");
        const rs = Object.entries(GD.FINAL_REASONS).map(([id, t]) => `<button class="testimony ${verdictPick.reason === id ? "on" : ""}" data-r="${id}" aria-pressed="${verdictPick.reason === id}">${t}</button>`).join("");
        center = `<section><h2>指認嫌疑人</h2><div class="accuse-row">${sus}</div></section>`;
        const d = reasonDraft, chosen = verdictPick.reason ? GD.FINAL_REASONS[verdictPick.reason] : "";
        const confirmBox = d.state === "confirm" ? `<div class="reason-confirm" role="status"><p class="side-title">書記官整理</p><p>${escapeHtml(d.paraphrase)}</p>
            <p class="reason-match">最接近的論點：「${escapeHtml(GD.FINAL_REASONS[d.id])}」</p>
            <div class="reason-actions"><button class="red-btn" id="reason-yes">就是這個意思</button><button class="ghost-btn" id="reason-no">不是，重寫</button></div></div>`
          : d.state === "pending" ? `<p class="reason-wait" role="status">書記官正在整理你的推理……</p>`
          : d.state === "unclear" ? `<p class="reason-wait" role="status">書記官：「辯方的意思不太明確，能再具體一點嗎？例如你用了哪些證物、它們怎麼互相對得上。」</p>` : "";
        side = `<div class="court-side"><p class="side-title">用你自己的話說明證據鏈</p>
          ${verdictPick.reason ? `<div class="reason-chosen"><small>已採用的論點</small><p>${escapeHtml(chosen)}</p><button class="ghost-btn" id="reason-reset">重新說明</button></div>`
            : `<form id="reason-form"><textarea id="reason-input" maxlength="400" rows="4" placeholder="例如：我用了哪些證物、它們之間怎麼互相印證……" ${d.state === "pending" ? "disabled" : ""}>${escapeHtml(d.text || "")}</textarea>
              <button class="red-btn" ${d.state === "pending" ? "disabled" : ""}>整理我的推理</button></form>${confirmBox}`}
          <details class="reason-list"><summary>改用選項</summary>${rs}</details>
          <button class="red-btn" id="verdict-go" ${verdictPick.suspect && verdictPick.reason ? "" : "disabled"}>請審判長裁決</button></div>`;
        line = { who: "審判長", text: "辯方，請指出把《海霧港灣》移出館外的人，並說明你的證據鏈。" };
      }
    }
    const switcher = tab === "ask" ? `<div class="w-switch">${Object.entries(GD.WITNESSES).map(([id, x]) => `<button class="w-chip ${id === witnessId ? "on" : ""}" data-w="${id}" aria-pressed="${id === witnessId}"><span>${x.name}</span></button>`).join("")}</div>` : "";
    openOverlay(`
      <div class="court2 court-${tab}${react ? " court-react" : ""}${in3d ? " court-3d" : ""}" ${in3d ? "" : `style="background-image:url('${asset(GD.SCENE_IMAGES?.courtroom || "assets/scene_courtroom.jpg")}')"`}>
        <div class="court-top">${tabs}<button class="ghost-btn" data-close>${in3d ? "離開座位（在法庭走動）" : "回到現場"}</button></div>
        ${switcher}
        <div class="court-center">${center}</div>
        ${tab === "challenge" ? "" : `<div class="vn-dialog ${line.tone || ""}"><span class="vn-plate">${line.who}${line.emotion && EMO[line.emotion] ? `<small class="emo emo-${line.emotion}">${EMO[line.emotion]}</small>` : ""}</span><p ${line.tone === "waiting" ? 'role="status"' : ""}>${escapeHtml(line.text)}</p></div>`}
        ${side}
      </div>`, "full");
    courtLine = line.tone === "waiting" ? null : line;
    if (in3d) {
      $("overlay").classList.add("see3d"); setCourtOpen(true); window.WORLD.setBusy(true);
      window.WORLD.courtView(react ? "react" : tab);
      if (tab === "ask") window.WORLD.courtCall(witnessId);
      else if (react) window.WORLD.courtCall(react.wid);
      else if (tab === "challenge" && pick.stmt) window.WORLD.courtCall(GD.STATEMENTS[pick.stmt].witness_id);
    }
    bindCourt(tab, witnessId);
    if (tab === "challenge" && previousScroll != null) {
      $("overlay-box").querySelector(".court-challenge").scrollTop = newClue ? 0 : previousScroll;
    }
  }
  function challengeBoard(line, newClue) {
    const solved = Object.entries(GD.CORRECT_CHALLENGES).filter(([, hit]) => S.clues.includes(hit.clue_id));
    const total = GD.REQUIRED_CLUES.length;
    const complete = GD.REQUIRED_CLUES.every((id) => S.clues.includes(id));
    const selected = GD.STATEMENTS[pick.stmt];
    const step = complete ? "已找出所有矛盾" : selected ? "選擇要出示的證物" : "選擇一段證言";
    const instruction = complete ? "接下來，根據你找到的矛盾和證物提出最後指控。"
      : selected ? `找出能推翻${selected.witness_name}這段說法的證物。`
      : "點選一段你認為和證物不符的說法。";
    const reaction = line.tone === "hit" || line.tone === "miss" || line.tone === "notice"
      ? `<div class="challenge-reaction ${line.tone}" tabindex="-1" role="status">
          <b>${line.tone === "hit" ? "矛盾成立" : line.tone === "miss" ? "異議駁回" : "審判長"}</b>
          <p>${escapeHtml(line.text)}</p></div>` : "";
    let choices = "";
    if (!complete && !selected) {
      const statements = Object.entries(GD.STATEMENTS).filter(([id]) => !solved.some(([key]) => key.split("|")[0] === id));
      choices = `<div class="challenge-options" aria-label="尚未揭穿的證言">${statements.map(([id, st]) => `
        <button class="challenge-statement" data-s="${id}">
          <span class="statement-heading"><b>${escapeHtml(st.witness_name)}</b>
            <small>${escapeHtml(GD.WITNESSES[st.witness_id].role)}</small><span class="statement-select">選擇 ›</span></span>
          <span class="statement-text">「${escapeHtml(st.text)}」</span>
        </button>`).join("")}</div>`;
    } else if (!complete) {
      const rows = GD.EVIDENCE.filter((entry) => hasEv(entry.id)).map((entry) => `
        <li class="challenge-evidence-row">
          <span class="challenge-evidence-id">${entry.id}</span>
          <span class="challenge-evidence-text"><b>${escapeHtml(entry.title)}</b><small>${escapeHtml(entry.time_hint)}</small></span>
          <button class="challenge-preview" data-info="${entry.id}" aria-label="查看${escapeHtml(entry.title)}">查看</button>
          <button class="evidence-action" data-e="${entry.id}" aria-label="出示${escapeHtml(entry.title)}">出示</button>
        </li>`).join("");
      choices = `<div class="challenge-options">
        <div class="challenge-selection"><div><b>${escapeHtml(selected.witness_name)}</b>
          <p>「${escapeHtml(selected.text)}」</p></div>
          <button class="challenge-preview" id="change-statement">更換證言</button>
        </div>
        <ul class="challenge-evidence-list">${rows}</ul>
      </div>`;
    }
    const confirmed = solved.map(([key, hit]) => {
      const [statement, evidence] = key.split("|");
      const entry = evidenceById[evidence];
      return `<li class="confirmed-pair${hit.clue_id === newClue ? " pair-recent" : ""}">
        <div class="pair-names"><b>${escapeHtml(GD.STATEMENTS[statement].witness_name)}</b><i aria-hidden="true"></i>
          <span>${escapeHtml(entry.title)}</span><button class="challenge-preview" data-info="${evidence}" aria-label="查看${escapeHtml(entry.title)}">查看</button></div>
        <span class="pair-summary">${escapeHtml(hit.summary)}</span>
      </li>`;
    }).join("");
    return `<div class="challenge-board">
      <header class="challenge-heading">
        <div><p class="challenge-progress">已找出 ${S.clues.length}／${total} 組矛盾</p>
          <h2 id="challenge-step" tabindex="-1">${step}</h2><p>${instruction}</p></div>
        ${complete ? '<button class="red-btn" id="continue-verdict">前往結案</button>' : ""}
      </header>
      ${reaction}${prosLine ? `<div class="prosecutor-line${prosLine.pending ? " pending" : ""}"><b>檢察官 韓立</b><p>${escapeHtml(prosLine.text)}</p></div>` : ""}${choices}
      ${confirmed ? `<section class="challenge-confirmed" aria-labelledby="confirmed-heading"><h2 id="confirmed-heading">已成立的配對</h2><ul>${confirmed}</ul></section>` : ""}
    </div>`;
  }
  // 出示後：先看證人反應，再聽審判長裁定。畫面只留底部一塊，讓 3D 證人席露出來
  function reactPanel() {
    const r = react, st = GD.STATEMENTS[r.stmt], w = GD.WITNESSES[r.wid], e = evidenceById[r.ev];
    const pros = prosLine && prosLine.round === r.round
      ? `<div class="prosecutor-line react-pros${prosLine.pending ? " pending" : ""}"><b>檢察官 韓立</b><p>${escapeHtml(prosLine.text)}</p></div>` : "";
    const presented = `<p class="react-presented"><span class="react-tag">出示</span><b>${e.id}・${escapeHtml(e.title)}</b><span class="react-arrow" aria-hidden="true">→</span><span>${escapeHtml(st.witness_name)}的證言</span></p>`;
    if (r.kind === "miss") {
      return `<section class="react-panel miss" aria-labelledby="react-who">
        ${presented}
        <div class="react-line"><p class="react-who" id="react-who">審判長</p><p class="react-text" role="status">駁回。這份證物推翻不了這段證言。</p>
          ${r.hint ? `<p class="react-hint">${escapeHtml(r.hint)}</p>` : ""}</div>
        ${pros}
        <div class="react-actions"><button class="red-btn" id="react-retry">換一份證物</button><button class="ghost-btn" id="react-change">更換證言</button></div>
      </section>`;
    }
    if (r.step === 0) {
      return `<section class="react-panel hit${r.kind === "final" ? " final" : ""}" aria-labelledby="react-who">
        ${presented}
        <div class="react-line"><p class="react-who" id="react-who">${w.name}<small class="emo emo-shaken">動搖</small></p>
          <p class="react-text" role="status">${escapeHtml(r.hit.fallback_reaction)}</p></div>
        <div class="react-actions"><button class="red-btn" id="react-next">聽審判長裁定 ▸</button></div>
      </section>`;
    }
    const view = CONFLICT_VIEW[`${r.stmt}|${r.ev}`] || {};
    const complete = GD.REQUIRED_CLUES.every((id) => S.clues.includes(id));
    return `<section class="react-panel hit ruling${r.kind === "final" ? " final" : ""}" aria-labelledby="react-who">
      <div class="react-line"><p class="react-who" id="react-who">審判長</p>
        <p class="react-text" role="status">${r.kind === "final" ? "矛盾成立。辯方已指出兩組矛盾，本庭全部記入筆錄。" : "矛盾成立。本庭將這項矛盾記入筆錄。"}</p></div>
      <div class="conflict" aria-label="成立的理由">
        <div class="conflict-col"><p class="conflict-label">證言・${escapeHtml(st.witness_name)}</p><p class="conflict-text">「${markIn(st.text, view.say)}」</p></div>
        <div class="conflict-vs" aria-hidden="true">≠</div>
        <div class="conflict-col"><p class="conflict-label">${e.id}・${escapeHtml(e.title)}${view.field ? `｜${escapeHtml(view.field)}` : ""}</p>
          <p class="conflict-time">${escapeHtml(e.time_hint)}</p><p class="conflict-text">${view.text ? `<mark>${escapeHtml(view.text)}</mark>` : escapeHtml(e.detail)}</p></div>
      </div>
      <p class="conflict-sum">${escapeHtml(r.hit.summary)}</p>
      ${pros}
      <div class="react-actions">${complete ? '<button class="red-btn" id="react-verdict">前往結案</button><button class="ghost-btn" id="react-continue">回到對質</button>' : '<button class="red-btn" id="react-continue">繼續對質</button>'}</div>
    </section>`;
  }
  function portraitStage(wid) {
    const w = GD.WITNESSES[wid];
    return `<div class="stand"><img src="${asset(w.image)}" alt="${w.name}"/><span class="stand-name">${w.name}<small>${w.role}</small></span></div>`;
  }
  function bindCourt(tab, wid) {
    const box = $("overlay-box");
    box.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { courtLine = null; court(b.dataset.tab, wid); }));
    box.querySelectorAll("[data-w]").forEach((b) => b.addEventListener("click", () => { courtLine = null; court("ask", b.dataset.w); }));
    box.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => ask(wid, b.dataset.q, false)));
    $("ask-form")?.addEventListener("submit", (e) => { e.preventDefault(); const q = $("ask-input").value.trim(); if (q) ask(wid, q); });
    $("log-btn")?.addEventListener("click", () => showLog(wid));
    box.querySelectorAll("[data-s]").forEach((button) => button.addEventListener("click", () => {
      pick.stmt = button.dataset.s; courtLine = null;
      court("challenge");
      $("challenge-step").focus();
    }));
    $("change-statement")?.addEventListener("click", () => {
      pick.stmt = null; courtLine = null;
      court("challenge");
      $("challenge-step").focus();
    });
    $("continue-verdict")?.addEventListener("click", () => { courtLine = null; court("verdict", wid); });
    // 出示後的反應與裁定
    const reactTo = (fn) => () => { fn(); court("challenge"); (box.querySelector(".react-actions .red-btn") || $("challenge-step"))?.focus({ preventScroll: true }); };
    $("react-next")?.addEventListener("click", reactTo(() => { react.step = 1; }));
    $("react-continue")?.addEventListener("click", reactTo(() => { react = null; courtLine = null; }));
    $("react-retry")?.addEventListener("click", reactTo(() => { react = null; courtLine = null; }));
    $("react-change")?.addEventListener("click", reactTo(() => { react = null; pick.stmt = null; courtLine = null; }));
    $("react-verdict")?.addEventListener("click", () => { react = null; courtLine = null; court("verdict", wid); });
    box.querySelectorAll("[data-e]").forEach((b) => b.addEventListener("click", () => present(b.dataset.e)));
    box.querySelectorAll("[data-info]").forEach((b) => b.addEventListener("click", () => {
      const e = evidenceById[b.dataset.info];
      const board = box.querySelector(".challenge-board");
      const previewIndex = Array.from(board.querySelectorAll("[data-info]")).indexOf(b);
      const scroll = box.querySelector(".court-challenge").scrollTop;
      showEvidence(e.id, true, () => {
        court("challenge");
        const board = box.querySelector(".challenge-board");
        box.querySelector(".court-challenge").scrollTop = scroll;
        board.querySelectorAll("[data-info]")[previewIndex]?.focus({ preventScroll: true });
      }, "回到對質");
      $("evidence-back").focus();
    }));
    box.querySelectorAll("[data-sus]").forEach((b) => b.addEventListener("click", () => { verdictPick.suspect = b.dataset.sus; court("verdict"); }));
    $("reason-form")?.addEventListener("submit", (e) => { e.preventDefault(); const t = $("reason-input").value.trim(); if (t) interpretReason(t); });
    $("reason-yes")?.addEventListener("click", () => { verdictPick.reason = reasonDraft.id; verdictPick.reasonText = reasonDraft.text; reasonDraft = { state: "idle", text: "" }; court("verdict"); });
    $("reason-no")?.addEventListener("click", () => { reasonDraft = { state: "idle", text: reasonDraft.text }; court("verdict"); $("reason-input")?.focus(); });
    $("reason-reset")?.addEventListener("click", () => { verdictPick.reason = null; reasonDraft = { state: "idle", text: verdictPick.reasonText || "" }; court("verdict"); });
    box.querySelectorAll("[data-r]").forEach((b) => b.addEventListener("click", () => { verdictPick.reason = b.dataset.r; court("verdict"); }));
    $("verdict-go")?.addEventListener("click", () => {
      const ok = verdictPick.suspect === GD.CULPRIT_ID && verdictPick.reason === GD.CORRECT_REASON_ID;
      S.ending = { ok }; S.report = null; save(); ok ? sfx.evidence() : sfx.deny(); playEnding(ok);
    });
  }
  function showLog(wid) {
    const w = GD.WITNESSES[wid];
    const log = S.chat[wid].map((m) => `<p class="${m.role}">${m.role === "user" ? "你" : w.name}：${escapeHtml(m.text)}</p>`).join("") || "<p>還沒有對話。</p>";
    openOverlay(`<div class="log"><h2 class="red-title">與${w.name}的對話</h2><div class="vn-log">${log}</div><button class="ghost-btn close-ov" id="log-back">返回</button></div>`, "small");
    $("log-back").addEventListener("click", () => court("ask", wid));
  }
  async function ask(wid, q, freeText = true) {
    if (pendingQuestion) return;
    const chat = S.chat[wid];
    chat.push({ role: "user", text: q });
    let reply = null, emotion = null;
    const usesAI = freeText && S.aiCalls < GD.MAX_AI_CALLS_PER_SESSION;
    if (usesAI) {
      const controller = new AbortController();
      pendingQuestion = { wid };
      court("ask", wid);
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ witnessId: wid, question: q, sessionCallCount: S.aiCalls, history: chat.slice(-6, -1) }),
          signal: controller.signal });
        const result = await response.json();
        if (result.attempted) S.aiCalls++;
        reply = result.reply; emotion = result.emotion || null;
      } catch (error) {
        // 連線失敗時沿用既有的固定台詞。
      } finally {
        clearTimeout(timeout);
        pendingQuestion = null;
      }
    }
    const text = reply || fallbackReply(wid, q);
    if (!emotion) emotion = guessEmotion(wid, q);
    chat.push({ role: "assistant", text, emotion });
    save();
    if (S.scene === "courtroom") window.WORLD?.emote?.(wid, emotion);
    const box = $("overlay-box");
    if (!box.querySelector(".ask-form")) return;
    if (courtWitness === wid) courtLine = { wid, who: GD.WITNESSES[wid].name, text, emotion };
    court("ask", courtWitness);
  }
  function fallbackReply(wid, q) {
    const ql = q.toLowerCase();
    const pools = GD.FALLBACK_REPLIES[wid];
    let best = 0, cand = null;
    for (const t of pools.topics) {
      const hits = t.keywords.filter((k) => ql.includes(k.toLowerCase())).length;
      if (hits > best) { best = hits; cand = t.replies; }
    }
    if (!cand) cand = GD.CASE_KEYWORDS.some((k) => ql.includes(k.toLowerCase())) ? pools.default : pools.irrelevant;
    const last = [...S.chat[wid]].reverse().find((m) => m.role === "assistant")?.text;
    const freshPool = cand.filter((x) => x !== last);
    const pool = freshPool.length ? freshPool : cand;
    return pool[Math.floor(Math.random() * pool.length)];
  }
  function present(evId) {
    if (react || !pick.stmt) return; // 演出中或還沒選證言時不重複出示
    const stmt = pick.stmt, st = GD.STATEMENTS[stmt], wid = st.witness_id, ev = evidenceById[evId];
    const hit = GD.CORRECT_CHALLENGES[`${stmt}|${evId}`];
    const in3d = S.scene === "courtroom" && !!window.WORLD?.courtView;
    if (hit && S.clues.includes(hit.clue_id)) {
      courtLine = { mode: "challenge", who: "審判長", text: "這組矛盾已經指出過了。", tone: "notice" }; court("challenge");
      return;
    }
    const round = ++courtRound;
    const ctx = { witnessName: st.witness_name, statement: st.text, evidence: ev.title };
    if (hit) {
      S.clues.push(hit.clue_id); save();
      const final = GD.REQUIRED_CLUES.every((id) => S.clues.includes(id));
      pick.stmt = null;
      react = { kind: final ? "final" : "hit", step: 0, wid, stmt, ev: evId, hit, round };
      // 判定已由程式完成，檢察官只拿結果來反應
      prosecutorSays("hit", { ...ctx, summary: hit.summary }, round);
      if (in3d) { window.WORLD.courtCall?.(wid); window.WORLD.emote?.(wid, "shaken"); window.WORLD.emote?.("prosecutor", "shaken"); }
      const show = () => { if (react?.round !== round || courtTab !== "challenge") return; court("challenge"); $("react-next")?.focus({ preventScroll: true }); };
      // 最後一組矛盾才放完整的「異議！」演出；前面的成立只用小幅推鏡與音效
      if (final) {
        sfx.objection();
        if (in3d) window.WORLD.punch?.("hit");
        if (animateEffects()) { $("overlay-box").querySelectorAll(".challenge-board button").forEach((b) => { b.disabled = true; }); objection(); setTimeout(show, 650); }
        else show();
      } else {
        sfx.evidence();
        if (in3d) window.WORLD.punch?.("soft");
        show();
      }
    } else {
      S.wrong++; save(); sfx.deny();
      react = { kind: "miss", step: 1, wid, stmt, ev: evId, hint: courtHint(), round };
      prosecutorSays("miss", ctx, round);
      if (in3d) { window.WORLD.courtCall?.(wid); window.WORLD.punch?.("miss"); window.WORLD.emote?.("prosecutor", "angry"); }
      court("challenge");
      $("react-retry")?.focus({ preventScroll: true });
    }
  }
  function courtHint() {
    const lv = Math.min(S.wrong, GD.MAX_COURT_HINT_LEVEL);
    const remaining = Object.entries(GD.CORRECT_CHALLENGES).filter(([, v]) => !S.clues.includes(v.clue_id));
    if (!remaining.length) return "";
    const [key] = remaining[0]; const [stmt, ev] = key.split("|");
    if (lv <= 1) return "提示：找一句和「紀錄上的時間」互相衝突的證言。";
    if (lv === 2) return `提示：注意${GD.STATEMENTS[stmt].witness_name}的說法。`;
    return `提示：${GD.STATEMENTS[stmt].witness_name}的證言，可以用 ${ev} 推翻。`;
  }
  function objection() {
    const f = fx3d();
    if (f) { f.objection({ text: "異議！", duration: 660 }).catch(() => {}); return; }
    const o = document.createElement("div"); o.className = "objection"; o.innerHTML = "<span>異議！</span>";
    const ring = document.createElement("div"); ring.className = "objection-ring"; document.body.appendChild(ring); setTimeout(() => ring.remove(), 900);
    document.body.appendChild(o); setTimeout(() => o.remove(), 1100);
  }

  // ---------------- 結局（分頁敘事） ----------------
  function ending(i) {
    const pages = S.ending.ok ? goodEnding() : [{ image: GD.SCENE_IMAGES?.courtroom || "assets/scene_courtroom.jpg", kicker: "結案", title: "辯護失敗",
      text: BAD_TEXT, last: "retry" }];
    const p = pages[i];
    if (S.ending.ok && p.reconstruction) return showReconstruction(p, i, pages.length);
    const img = p.art ? (art[p.art] ? art[p.art].src : asset(p.fallback)) : asset(p.image);
    const btns = p.last === "retry" ? `<button class="ghost-btn" id="end-news">看今天的報紙</button><button class="red-btn" id="retry">重新推理</button>`
      : p.last === "restart" ? `<button class="red-btn" id="end-news">看 AI 結案報導</button><button class="ghost-btn" id="restart">重新開始</button>`
      : `<button class="red-btn" id="end-next">繼續</button>`;
    openOverlay(`<div class="prologue ending-page" style="background-image:url('${img}')">
      <div class="pro-band"><p class="pro-chapter">${p.kicker}</p><h2>${p.title}</h2>${p.text.split("\n").map((t) => `<p>${t}</p>`).join("")}</div>
      <div class="pro-actions"><span class="page-no">${i + 1} / ${pages.length}</span>${i > 0 ? `<button class="ghost-btn" id="end-prev">上一張</button>` : ""}${btns}</div></div>`, "full");
    $("end-next")?.addEventListener("click", (e) => {
      const page = e.currentTarget.closest(".ending-page");
      const f = fx3d(), n = pages[i + 1];
      if (!f || !n || n.reconstruction) return ending(i + 1);
      e.currentTarget.disabled = true;
      const src = n.art ? (art[n.art] ? art[n.art].src : asset(n.fallback)) : asset(n.image);
      f.reveal({ src, duration: 1400 }).catch(() => {}).finally(() => { if (page.isConnected) ending(i + 1); }); // 下一張從墨暈裡浮現
    });
    $("end-prev")?.addEventListener("click", () => ending(i - 1));
    $("end-news")?.addEventListener("click", () => showReport(S.ending.ok, () => ending(i)));
    $("retry")?.addEventListener("click", () => { S.ending = null; S.report = null; reasonDraft = { state: "idle", text: "" }; verdictPick = { suspect: null, reason: null }; save(); court("verdict"); });
    $("restart")?.addEventListener("click", () => { try { localStorage.removeItem(SAVE_KEY); } catch (e) {} location.reload(); });
    rustle();
  }
  function showReconstruction(page, pageIndex, pageCount) {
    const steps = page.reconstruction;
    openOverlay(`<div class="prologue ending-page reconstruction">
      <div class="reconstruction-views" aria-hidden="true"></div>
      <div class="pro-band">
        <p class="pro-chapter">${page.kicker}</p><h2>${page.title}</h2>
        <div class="reconstruction-times" role="group" aria-label="案發時間">
          ${steps.map(({ time }, i) => `<button class="ghost-btn" data-time="${i}" aria-pressed="false">${time}</button>`).join("")}
        </div>
        <p id="reconstruction-text" aria-live="polite"></p>
      </div>
      <div class="pro-actions"><span class="page-no">${pageIndex + 1} / ${pageCount}</span>
        <button class="ghost-btn" id="end-prev">上一張</button><button class="red-btn" id="end-next">繼續</button></div>
    </div>`, "full");
    const view = $("overlay-box").querySelector(".reconstruction-views");
    const timeline = $("overlay-box").querySelectorAll("[data-time]");
    function showStep(index) {
      const step = steps[index];
      const still = document.createElement("div");
      still.className = "reconstruction-still";
      still.style.backgroundImage = `url("${asset(SCENES[step.scene].image)}")`;
      if (view.children.length > 1) view.firstElementChild.remove();
      view.appendChild(still);
      $("reconstruction-text").textContent = step.text;
      timeline.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
    }
    timeline.forEach((button, index) => button.addEventListener("click", () => {
      if (button.getAttribute("aria-pressed") === "true") return;
      rustle(); showStep(index);
    }));
    $("end-prev").addEventListener("click", () => ending(pageIndex - 1));
    $("end-next").addEventListener("click", () => ending(pageIndex + 1));
    showStep(0); rustle();
  }

  function goodEnding() {
    const box = GD.ENV_OBJECTS.find((o) => o.id === "OBJ_BRASS_BOX");
    return [
      { image: GD.SCENE_IMAGES?.courtroom || "assets/scene_courtroom.jpg", kicker: "結案", title: "辯護成功",
        text: `你成功找出證詞裡的 ${GD.REQUIRED_CLUES.length} 組矛盾，並用 ${GD.EVIDENCE.length} 項證物拼出完整的證據鏈。\n審判長採納辯方的推理：真正移走《海霧港灣》的人，是策展人林書妍。` },
      { kicker: "真相重建", title: "那一晚的十五分鐘", reconstruction: [
        { time: "18:41", scene: "security", text: "林書妍用策展人專用的管理帳號，把 B 展廳的感應器切成旁路。" },
        { time: "18:42", scene: "gallery", text: "林書妍刷卡進入展廳。夜間側光照亮原作清漆下的隱藏人像，玻璃裡多出的就是這道人影。她把原作換成 R-07 仿作。" },
        { time: "18:54", scene: "security", text: "B 展廳的警報恢復運作，畫已經被調包。" },
        { time: "18:56", scene: "loading_dock", text: "林書妍簽核的恆溫箱以「器材退庫」名義，從西側裝卸區出館。" },
      ] },
      { art: "closeup_box_contents", fallback: GD.SCENE_IMAGES?.curator_office || "assets/scene_curator_office.jpg", kicker: "動機", title: "被刮掉的名字",
        text: `原作清漆下藏著一名女子，旁邊是被覆蓋的署名「林月琴」——林書妍的外祖母。館藏卡與明早的拍賣目錄，卻只列了畫家沈景川。\n${flag("boxOpen") ? box.summary : "董事會否決了補列共同創作者。她選擇在目錄公開之前，把畫帶走。"}` },
      { art: "ending_dawn", fallback: GD.SCENE_IMAGES?.courtroom || "assets/scene_courtroom.jpg", kicker: "其他人", title: "天亮之後",
        text: "夜班保全陳建中承認，他以為旁路是例行檢修，沒有追問、也沒有如實回報——這是他的失職。\n王冠宇走出法院。他在勤務簿上畫下的「第六個人」，從頭到尾都是真的。" },
      { art: "ending_studio", fallback: "assets/prologue_4.jpg", kicker: "尾聲", title: "第六個人",
        text: "複寫聯上的地址，指向林月琴的舊畫室。\n玻璃裡的「第六個人」，從來不是鬼——是被刮掉名字的畫家，一直站在畫裡。", last: "restart" },
    ];
  }

  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------------- 序章（v2 版：與 Antigravity 討論後重寫，開頭不揭露林月琴與恆溫箱） ----------------
  const PROLOGUE = [
    { chapter: "18:42｜閉館之後", title: "玻璃裡，多了一個人", image: "assets/prologue_1.jpg",
      text: "閉館鐘聲一落，B 展廳的頂燈便逐排熄滅。每到 18:42，側牆補光斜切過《海霧港灣》的防反光玻璃——畫裡原本只有五個人，玻璃上卻會靜靜多出一道女子剪影。",
      caption: "「它又站出來了。」——勤務簿頁角，發抖的鉛筆字跡" },
    { chapter: "19:05｜巡場異常", title: "沒有響過的警報", image: "assets/prologue_2.jpg",
      text: "拍賣預展前一晚，巡場手電筒掃過畫框，才發現《海霧港灣》早已被調包——框裡只剩一張角落印著 R-07 的仿作。門窗完好、畫框沒被撬毀，卻沒有任何警報聲響起。",
      caption: "「這座美術館裡，有人替黑暗開了門。」" },
    { chapter: "嫌疑人｜王冠宇", title: "最方便頂罪的人", image: "assets/prologue_3.jpg",
      text: "清潔員王冠宇當晚仍在館內，勤務簿上只有孤零零的簽到與簽退，頁角卻塗著一張發抖的「第六個人」速寫。眾人認定他趁值班空檔監守自盜；他縮在地下室的桌燈旁，反覆只說同一句話：",
      caption: "「我那晚沒上樓……可是，我真的看過玻璃裡多了一個人。」" },
    { chapter: "拍賣前夜｜最後機會", title: "在真相被定價之前", image: GD.SCENE_IMAGES?.museum || "assets/scene_museum.jpg", push: true,
      text: "明天清晨，拍賣預展目錄就要公開，所有人都急著把這場竊案草草結案。你受託替王冠宇辯護，趁夜重回空無一人的 B 展廳——巡場時倉促掉落的一串鑰匙，還靜靜躺在陰影裡。",
      caption: "「查清玻璃裡的人是誰、原畫去了哪裡，以及誰把罪名推給了清潔員。」" },
  ];
  function rustle() { tone(2400, 0.12, "triangle", 0.015); tone(1800, 0.1, "triangle", 0.012, 0.05); }
  function lockClunk() { tone(70, 0.5, "square", 0.08); tone(55, 0.7, "sawtooth", 0.05, 0.05); }
  function prologue(i = 0) {
    const p = PROLOGUE[i];
    if (!p) {
      // 最後一格：漸暗＋遠處鐵門落鎖聲，再進入展廳
      lockClunk();
      const box = $("overlay-box").querySelector(".prologue");
      if (box && animateEffects()) {
        box.classList.add("fade-out");
        setTimeout(() => { if (box.isConnected) { closeOverlay(); go(S.scene); } }, 300);
      } else { closeOverlay(); go(S.scene); }
      return;
    }
    openOverlay(`<div class="prologue ${p.push ? "push" : ""}" style="background-image:url('${asset(p.image)}')">
      <div class="pro-band"><p class="pro-chapter">${p.chapter}</p><h2>${p.title}</h2><p>${p.text}</p><p class="pro-caption">${p.caption}</p></div>
      <div class="pro-actions"><span class="page-no">${i + 1} / ${PROLOGUE.length}</span><button class="ghost-btn" id="pro-skip">跳過</button>${i > 0 ? `<button class="ghost-btn" id="pro-prev">上一張</button>` : ""}<button class="red-btn" id="pro-next">${i === PROLOGUE.length - 1 ? "進入展廳" : "繼續"}</button></div></div>`, "full");
    rustle();
    // 台詞延遲 0.45 秒浮現
    setTimeout(() => { $("overlay-box").querySelector(".pro-caption")?.classList.add("show"); }, 450);
    $("pro-next").addEventListener("click", (e) => {
      const page = e.currentTarget.closest(".prologue");
      const f = fx3d(), n = PROLOGUE[i + 1];
      if (!f || !n) return prologue(i + 1);
      e.currentTarget.disabled = true;
      f.burn({ from: asset(p.image), to: asset(n.image) }).catch(() => {}).finally(() => { if (page.isConnected && !page.classList.contains("fade-out")) prologue(i + 1); }); // 這張像宣紙一樣燒開，露出下一張
    });
    $("pro-skip").addEventListener("click", () => prologue(99));
    $("pro-prev")?.addEventListener("click", () => prologue(i - 1));
  }

  // ---------------- 生成式 AI 的其他用途（只產生文字；判定一律由程式決定） ----------------
  const AI_LIMITS = { prosecutor: 8, reason: 4, report: 2 };
  async function aiText(mode, context) {
    S.aiUse = S.aiUse || {};
    const n = S.aiUse[mode] || 0;
    if (n >= AI_LIMITS[mode]) return null;
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 15000);
    try {
      const r = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ mode, context, sessionCallCount: n }) });
      const j = await r.json();
      if (j.attempted) { S.aiUse[mode] = n + 1; save(); }
      return j.reply || null;
    } catch (e) { return null; } finally { clearTimeout(timer); }
  }
  // 證人情緒：AI 沒回時，依問題關鍵字粗略判斷（只影響表情動作）
  function guessEmotion(wid, q) {
    const hot = { curator: ["展廳", "18:42", "門禁", "林月琴", "署名", "恆溫箱"], guard: ["旁路", "控制台", "警報", "紀錄"], cleaner: ["偷", "竊", "上樓", "犯人"] }[wid] || [];
    return hot.some((k) => q.includes(k)) ? (wid === "curator" ? "angry" : "nervous") : wid === "cleaner" ? "nervous" : "calm";
  }
  // 檢察官韓立：開場挑釁、被駁回時嘲諷、矛盾成立時慌張。台詞由 AI 即時生成，失敗時用固定台詞
  const PROS_FALLBACK = {
    open: ["辯方，你手上那幾張紙，撐得過我的三句話嗎？", "清潔員半夜留在館裡——這還需要什麼推理？"],
    miss: ["這就是辯方的王牌？我差點笑出聲。", "異議駁回。辯方，下次記得先讀過證物再出示。", "拿錯證物也是一種才能呢，辯方。"],
    hit: ["什……！這、這只是一時的記錯而已！", "哼，一兩個時間對不上，改變不了大局！", "可惡……審判長，控方需要重新整理資料！"],
  };
  async function prosecutorSays(event, ctx, round = courtRound) {
    const pool = PROS_FALLBACK[event];
    const seq = ++prosSeq;
    prosLine = { pending: true, text: "……", round };
    const el = () => $("overlay-box").querySelector(".prosecutor-line p");
    if (el()) { el().textContent = "……"; el().parentElement.classList.add("pending"); }
    if (S.scene === "courtroom" && event === "open") window.WORLD?.emote?.("prosecutor", "angry");
    const reply = await aiText("prosecutor", { event, ...ctx });
    if (seq !== prosSeq) return; // 已經進入下一輪：舊台詞直接丟掉，不蓋掉新的裁定
    prosLine = { pending: false, text: reply || pool[Math.floor(Math.random() * pool.length)], round };
    const node = el();
    if (node) { node.textContent = prosLine.text; node.parentElement.classList.remove("pending"); }
  }
  // 玩家用自己的話寫推理 → AI 歸類到最接近的論點 → 玩家確認 → 程式判定
  const REASON_KEYWORDS = {
    combined_evidence: ["紀錄", "印證", "交叉", "門禁", "警報", "出庫", "監視", "時間", "多", "證據鏈", "對得上", "整合", "都"],
    guard: ["保全", "陳建中", "一個矛盾", "說謊", "只要"],
    cleaner: ["簽到", "簽退", "地下室", "清潔", "王冠宇", "沒離開"],
  };
  function localReason(text) {
    let best = null, score = 0;
    for (const [id, ks] of Object.entries(REASON_KEYWORDS)) { const sc = ks.filter((k) => text.includes(k)).length; if (sc > score) { score = sc; best = id; } }
    return score ? { id: best, paraphrase: `辯方主張：${text.slice(0, 60)}${text.length > 60 ? "……" : ""}` } : null;
  }
  async function interpretReason(text) {
    reasonDraft = { state: "pending", text }; court("verdict");
    let r = await aiText("reason", { text, options: GD.FINAL_REASONS });
    if (!r || r.id === "none" || !GD.FINAL_REASONS[r.id]) r = r && r.id === "none" ? null : localReason(text);
    reasonDraft = r ? { state: "confirm", text, id: r.id, paraphrase: r.paraphrase } : { state: "unclear", text };
    if (courtTab === "verdict") court("verdict");
  }
  // 結案報導：依這一局的實際過程，由 AI 寫一篇《霧港日報》新聞＋審判長評語
  function playStats() {
    const asked = Object.entries(S.chat).filter(([, c]) => c.some((m) => m.role === "user")).map(([id]) => GD.WITNESSES[id].name);
    return { minutes: Math.max(1, Math.round((Date.now() - (S.t0 || Date.now())) / 60000)), questions: Object.values(S.chat).reduce((n, c) => n + c.filter((m) => m.role === "user").length, 0),
      asked: asked.join("、") || "沒有", wrong: S.wrong || 0, hints: S.hints || 0 };
  }
  function fallbackReport(ok, st) {
    return ok ? { headline: "清潔員王冠宇無罪　美術館調包案真相大白", body: `霧港地方法院昨日宣判，被控竊取名畫《海霧港灣》的清潔員王冠宇無罪。辯護律師以門禁紀錄、警報旁路紀錄與出庫單等證物，指出證詞中的矛盾，並重建案發當晚 18:41 至 18:56 的經過。\n據了解，辯護律師這次共詢問證人 ${st.questions} 次，對質時出錯 ${st.wrong} 次，花了約 ${st.minutes} 分鐘完成準備。`, judge: "審判長：「證據會說話，前提是有人願意一項一項聽完。」" }
      : { headline: "美術館名畫調包案　清潔員嫌疑未洗清", body: `被控竊取名畫《海霧港灣》的清潔員王冠宇，昨日在霧港地方法院未能洗清嫌疑。辯方提出的證據鏈未獲審判長採納，原畫至今下落不明。\n辯護律師這次詢問證人 ${st.questions} 次、對質出錯 ${st.wrong} 次，是否再提新事證，備受關注。`, judge: "審判長：「本庭只看證據鏈。辯方若有新的推理，隨時可以再提出。」" };
  }
  async function showReport(ok, back) {
    const st = playStats();
    const render = (rep, loading) => {
      openOverlay(`<div class="newspaper"><p class="np-mast">霧港日報<small>FOG HARBOR DAILY　·　生成式 AI 結案報導</small></p>
        ${loading ? `<p class="np-loading" role="status">記者正在趕稿……</p>` : `<h2>${escapeHtml(rep.headline)}</h2>${rep.body.split("\n").filter(Boolean).map((t) => `<p>${escapeHtml(t)}</p>`).join("")}<blockquote>${escapeHtml(rep.judge)}</blockquote>`}
        <p class="np-note">這篇報導由生成式 AI 依你這一局的過程即時撰寫（詢問 ${st.questions} 次、出錯 ${st.wrong} 次、約 ${st.minutes} 分鐘），每次都不一樣。</p>
        <div class="pro-actions"><button class="ghost-btn" id="np-back">返回</button></div></div>`, "wide");
      $("np-back").addEventListener("click", back);
    };
    if (S.report && S.report.ok === ok) return render(S.report.rep);
    render(null, true);
    let facts = [];
    if (ok) { const [p1, rec, motive, dawn] = goodEnding(); facts = [p1.text, ...rec.reconstruction.map((r) => `${r.time} ${r.text}`), motive.text, dawn.text]; }
    else facts = ["清潔員王冠宇被控竊取《海霧港灣》，辯方提出的證據鏈未獲採納，原畫下落不明。"];
    const rep = (await aiText("report", { ok, facts, stats: st })) || fallbackReport(ok, st);
    S.report = { ok, rep }; save();
    if ($("overlay-box").querySelector(".newspaper")) render(rep);
  }

  // ---------------- 3D 過場動畫（序章與結局；?nofx 或減少動態時改回圖文頁） ----------------
  const canCut = () => animateEffects() && !!window.WORLD?.cutscene;
  const PAINT = [0, 2.3, -4.9];
  const PRO_CUT = [
    { room: "gallery", cam: [[0, 1.7, 2.6], [0, 1.75, -1.1]], look: PAINT, dur: 9500, ghost: [0, 1],
      chapter: "18:42｜閉館之後", title: "玻璃裡，多了一個人",
      text: "每到 18:42，側光斜切過《海霧港灣》的防反光玻璃——畫裡原本只有五個人，玻璃上卻會靜靜多出一道女子剪影。",
      caption: "「它又站出來了。」——勤務簿頁角，發抖的鉛筆字跡" },
    { room: "security", cam: [[0.4, 1.6, 0.6], [1.9, 1.55, -2.3]], look: [2.7, 1.5, -3.96], dur: 7000,
      chapter: "19:05｜巡場異常", title: "沒有響過的警報",
      text: "拍賣預展前一晚，警報整夜都沒有響過。門窗完好，畫框也沒有被撬開的痕跡。" },
    { room: "gallery", cam: [[2.2, 1.5, -0.8], [1.2, 1.6, -2.4]], look: [[0.2, 2.1, -4.9], [0.6, 1.9, -4.9]], dur: 7500, torch: true,
      chapter: "19:05｜巡場異常",
      text: "巡場手電筒掃過畫框，才發現《海霧港灣》早已被調包——框裡只剩一張角落印著 R-07 的仿作。",
      caption: "「這座美術館裡，有人替黑暗開了門。」" },
    { room: "basement", cam: [[3.4, 1.75, 0.7], [2.4, 1.35, -0.55]], look: [1.9, 0.95, -1.6], dur: 8500, items: ["flashlight", "pencil"],
      chapter: "嫌疑人｜王冠宇", title: "最方便頂罪的人",
      text: "清潔員王冠宇當晚仍在館內。勤務簿上只有簽到與簽退，頁角卻畫著一張發抖的「第六個人」速寫。",
      caption: "「我那晚沒上樓……可是，我真的看過玻璃裡多了一個人。」" },
    { room: "gallery", cam: [[-1.6, 2.7, 2.9], [1.3, 1.3, 1.3]], look: [[0, 2, -4.9], [2.7, 0.2, -0.22]], dur: 9000, items: ["keyring"], glint: ["keyring"],
      chapter: "拍賣前夜｜最後機會", title: "在真相被定價之前",
      text: "明早拍賣目錄就要公開。你受託替王冠宇辯護，趁夜重回空無一人的 B 展廳——巡場時掉落的一串鑰匙，還靜靜躺在長椅邊。",
      caption: "「查清玻璃裡的人是誰、原畫去了哪裡，以及誰把罪名推給了清潔員。」" },
  ];
  // 成功結局：法庭宣判 → 剪影重演 18:41–18:56 → 辦公室的動機 → 清晨的法庭 → 林月琴的舊畫室
  function goodCut() {
    const pages = goodEnding(), [p1, rec, motive, dawn, coda] = pages, r = rec.reconstruction;
    const one = (t) => t.replace(/\n/g, "");
    return [
      { room: "courtroom", cam: [[-0.9, 1.7, 2.7], [-0.7, 1.85, -0.2]], look: [[0, 1.8, -4.5], [0, 2.2, -5.4]], dur: 8500,
        place: { w_curator: [0, -1.75, Math.PI] }, chapter: p1.kicker, title: p1.title, text: one(p1.text) },
      { room: "security", cam: [[-0.6, 1.7, 1.0], [0.6, 1.6, -0.9]], look: [2.6, 1.3, -3.6], dur: 8000, actor: { from: [0.9, -1.2], to: [2.6, -3.3], until: .45 },
        chapter: `${rec.kicker}｜${r[0].time}`, title: rec.title, text: r[0].text },
      { room: "gallery", cam: [[-3.2, 1.7, 1.6], [-1.6, 1.6, -1.0]], look: [[0, 1.6, -3], [0.2, 2, -4.6]], dur: 9500, ghost: [0, 1], actor: { from: [4.6, 2.2], to: [0.5, -3.7], until: .55 },
        chapter: `${rec.kicker}｜${r[1].time}`, text: r[1].text },
      { room: "security", cam: [[-0.2, 1.65, 1.2], [1.0, 1.6, -1.2]], look: [2.7, 1.5, -3.96], dur: 6500,
        chapter: `${rec.kicker}｜${r[2].time}`, text: r[2].text },
      { room: "loading_dock", cam: [[-1.6, 1.7, 1.6], [-0.4, 1.6, 0.2]], look: [[2.4, 0.8, -2.8], [1.8, 1.3, -4.3]], dur: 8500,
        move: { hid: "crate", by: [-0.7, -1.6] }, actor: { from: [3.3, -1.3], to: [2.2, -3.0] },
        chapter: `${rec.kicker}｜${r[3].time}`, text: r[3].text },
      { room: "curator_office", cam: [[-1.9, 1.75, 1.5], [-0.35, 1.4, 0.05]], look: [[0.2, 1, -1.2], [0.4, 0.92, -1]], dur: 10000,
        chapter: motive.kicker, title: motive.title, text: one(motive.text) },
      { room: "courtroom_dawn", cam: [[-2.6, 1.6, -2.6], [-1.7, 1.65, -0.8]], look: [[0, 1.3, 1], [0, 1.5, 6.2]], dur: 10000,
        hide: ["w_curator", "w_guard", "judgeFig", "prosecutorFig"], actor: { hid: "w_cleaner", from: [0, -0.2], to: [0, 5.9], at: .1, until: .95 },
        chapter: dawn.kicker, title: dawn.title, text: one(dawn.text) },
      { room: "studio", cam: [[-1.7, 1.75, 1.7], [-0.1, 1.45, -0.15]], look: [[0.3, 1.2, -1.6], [0.35, 1.4, -1.6]], dur: 11000,
        chapter: coda.kicker, title: coda.title, text: one(coda.text) },
    ];
  }
  const BAD_TEXT = "你提出的證據鏈說服不了審判長，王冠宇的嫌疑仍未洗清……玻璃裡的那個人，仍被鎖在畫框裡。";
  const BAD_CUT = [
    { room: "courtroom", cam: [[-3, 1.7, 2.9], [-0.9, 1.8, 2.2]], look: [[0, 1.6, -2], [0, 2.1, -5.3]], dur: 8000, place: { w_cleaner: [0, -1.75, Math.PI] },
      chapter: "結案", title: "辯護失敗", text: "你提出的證據鏈說服不了審判長，王冠宇的嫌疑仍未洗清……" },
    { room: "gallery", cam: [[0, 1.75, -2.3], [0, 1.95, 3.6]], look: [0, 2.3, -4.9], dur: 8000, ghost: [0.15, 1], text: "玻璃裡的那個人，仍被鎖在畫框裡。" },
  ];
  function finale() {
    openOverlay(`<div class="finale"><p class="pro-chapter">結案｜辯護成功</p><h2>霧港館的第六個人</h2><p>謝謝你玩到最後。</p>
      <div class="pro-actions"><button class="red-btn" id="end-news">看 AI 結案報導</button><button class="ghost-btn" id="end-review">圖文回顧</button><button class="ghost-btn" id="restart">重新開始</button></div></div>`, "small");
    $("end-news").addEventListener("click", () => showReport(true, finale));
    $("end-review").addEventListener("click", () => ending(0));
    $("restart").addEventListener("click", () => { try { localStorage.removeItem(SAVE_KEY); } catch (e) {} location.reload(); });
  }
  function playEnding(ok) {
    if (!canCut()) return ending(0);
    closeOverlay(); busy = true;
    Promise.resolve(window.WORLD.cutscene(ok ? goodCut() : BAD_CUT)).catch(() => {}).finally(() => { busy = false; render(); ok ? finale() : ending(0); });
  }
  function playPrologue() {
    if (!canCut()) return prologue(0);
    busy = true;
    Promise.resolve(window.WORLD.cutscene(PRO_CUT)).catch(() => {}).finally(() => { busy = false; lockClunk(); setFlag("seen3d_gallery"); go(S.scene); });
  }

  // ---------------- 啟動 ----------------
  function start(resume) {
    $("title-screen").classList.add("hidden");
    bgm.start(); // 瀏覽器要求使用者先點擊才能播聲音，所以在按開始／繼續時才啟動
    if (resume) { const s = load(); if (s) S = Object.assign(fresh(), s); render(); go(S.scene); }
    else { S = fresh(); render(); playPrologue(); }
  }
  $("btn-start").addEventListener("click", () => start(false));
  $("btn-continue").addEventListener("click", () => start(true));
  if (load()) $("btn-continue").classList.remove("hidden");
  $("btn-map").addEventListener("click", () => { if (!busy) openMap(); });
  $("btn-file").addEventListener("click", () => { if (!busy) openFile(); });
  $("btn-hint").addEventListener("click", () => { S.hints = (S.hints || 0) + 1; narrate("提示：" + nextObjective(), 5000); });
  $("btn-court").addEventListener("click", () => { if (!busy) enterCourt(); });
  $("btn-sound").addEventListener("click", () => {
    soundOn = !soundOn; $("btn-sound").classList.toggle("off", !soundOn);
    if (soundOn) bgm.start(); else bgm.stop();
  });

  // 3D 版的灰塵由 world.js 在燈光附近繪製

  // 供自動測試使用
  window.__v2 = { get state() { return S; }, go, nextObjective, playEnding, SCENES, ITEMS };
})();
