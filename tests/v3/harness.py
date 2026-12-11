"""v3 3D 法庭測試用的共用工具：靜態伺服器、注入開庭存檔、模擬 /api/ask。

需要：pip install playwright（使用系統 Chrome，路徑可用 CHROME 環境變數指定）。
環境變數：GPU=1 用顯示卡繪圖（預設用 SwiftShader 軟體繪圖，雲端或無顯示卡也能跑）；HEADED=1 開出真的 Chrome 視窗看它操作。
"""
import asyncio, json, os, socket, subprocess, sys, time
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CHROME = os.environ.get("CHROME", "/usr/bin/google-chrome")
GL_ARGS = [] if os.environ.get("GPU") else ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
HEADED = bool(os.environ.get("HEADED"))
OUT_DIR = ROOT / "tests" / "v3" / "out"
VIEWPORTS = {"desktop": {"width": 1440, "height": 900}, "laptop": {"width": 1366, "height": 640}, "fast": {"width": 960, "height": 600}}


def free_port():
    with closing(socket.socket()) as s:
        s.bind(("127.0.0.1", 0)); return s.getsockname()[1]


class Server:
    """在專案根目錄開一個靜態伺服器（/api/ask 由 Playwright 攔截，不會打到伺服器）。"""
    def __enter__(self):
        self.port = free_port()
        self.p = subprocess.Popen([sys.executable, "-m", "http.server", str(self.port), "--bind", "127.0.0.1"], cwd=ROOT,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(50):
            try:
                with closing(socket.create_connection(("127.0.0.1", self.port), .2)): break
            except OSError: time.sleep(.1)
        self.url = f"http://127.0.0.1:{self.port}/v3/"
        return self

    def __exit__(self, *a):
        self.p.terminate(); self.p.wait(5)


def court_save(**over):
    """五項證物＋木匣已開、人在法庭的存檔。"""
    s = {
        "scene": "courtroom", "inventory": [], "selected": None,
        "flags": {"boxOpen": True, "courtIntro": True, "galleryIntro": True, "seen3d_gallery": True, "seen3d_courtroom": True},
        "evidence": ["E1", "E2", "E3", "E4", "E5"], "scenesSeen": ["gallery", "courtroom"], "phase": "court",
        "clues": [], "wrong": 0, "aiCalls": 0, "chat": {"curator": [], "guard": [], "cleaner": []},
        "npcChat": {"zhou": [], "de": []}, "npcCalls": 0, "aiUse": {}, "t0": int(time.time() * 1000), "hints": 0,
        "report": None, "ending": None, "lastExplore": "gallery",
    }
    s.update(over); return s


class FakeAI:
    """模擬 Gemini：mode='ok' 正常回覆、'fail' 回 500、'slow' 延遲後回覆、'hang' 一直不回（由前端 15 秒逾時處理）。
    delays 可依呼叫順序指定，例如 [3.0, 0.2]：第一句很慢、第二句很快，用來測試舊台詞是否會蓋掉新一輪。"""
    def __init__(self, mode="ok", delay=0.0, delays=None):
        self.mode, self.delay, self.delays, self.calls = mode, delay, list(delays or []), []

    async def handle(self, route):
        body = json.loads(route.request.post_data or "{}")
        n = len(self.calls); self.calls.append(body)
        d = self.delays[n] if n < len(self.delays) else self.delay
        if self.mode == "hang": await asyncio.sleep(30)
        if d: await asyncio.sleep(d)
        if self.mode == "fail":
            return await route.fulfill(status=500, content_type="application/json", body='{"reply":null,"attempted":false}')
        mode = body.get("mode")
        if mode == "prosecutor":
            reply = f"〔模擬檢察官#{n}〕{body.get('context', {}).get('event')}"
        elif mode == "report":
            reply = json.dumps({"headline": "模擬報導", "body": "模擬內文", "judge": "模擬評語"}, ensure_ascii=False)
        elif mode == "reason":
            reply = json.dumps({"id": "combined_evidence", "paraphrase": "模擬轉述"}, ensure_ascii=False)
        else:
            reply = f"〔模擬證人回答#{n}〕"
        await route.fulfill(status=200, content_type="application/json",
                            body=json.dumps({"reply": reply, "emotion": "nervous", "attempted": True, "status": "ok"}, ensure_ascii=False))


async def open_court(p, server, viewport="desktop", save=None, ai=None, query=""):
    b = await p.chromium.launch(executable_path=CHROME, args=GL_ARGS, headless=not HEADED)
    ctx = await b.new_context(viewport=VIEWPORTS[viewport], device_scale_factor=1)
    page = await ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)))
    page.on("console", lambda m: page.errors.append("console.error: " + m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)  # 模擬 Gemini 失敗的 500 是預期的網路錯誤
    ai = ai or FakeAI()
    await page.route("**/api/ask", ai.handle)
    await page.add_init_script(f"localStorage.setItem('fogharbor_v3_save', {json.dumps(json.dumps(save or court_save()))});")
    await page.goto(server.url + query)
    await page.wait_for_function("window.WORLD && window.__v2", timeout=30000)
    await page.click("#btn-continue")
    await page.wait_for_function("window.WORLD.debug.room === 'courtroom' && !window.WORLD.debug.busy", timeout=30000)
    await page.wait_for_timeout(1500)
    return b, page, ai


async def face(page, x, z, at=(-2.6, 2.4)):
    """站到 at，轉向 (x, z)。"""
    await page.evaluate(f"window.WORLD.debug.teleport({at[0]}, {at[1]}, Math.atan2(-({x} - {at[0]}), -({z} - {at[1]})), -.12)")
    await page.wait_for_timeout(400)


# 目標中心, 站位（2.2 公尺內點擊會直接觸發，不必等自動走路）
SPOTS = {"w_curator": ((-4.75, -3.1), (-3.0, -1.9)), "w_guard": ((-4.75, -1.9), (-3.0, -1.9)), "w_cleaner": ((-4.75, -.7), (-3.0, -1.9)),
         "defense": ((-2.6, .9), (-2.6, 2.4)), "judge": ((0, -4.55), (1.2, -2.9))}


async def click_hs(page, hid, wait=".court2"):
    """用真的滑鼠點 3D 物件（先轉向它，再投影到螢幕座標點下去）。"""
    if hid in SPOTS: await face(page, *SPOTS[hid][0], at=SPOTS[hid][1])
    pt = await page.evaluate(f"window.WORLD.debug.screenOf({json.dumps(hid)})")
    assert pt and pt["front"], f"{hid} 不在畫面上"
    await page.mouse.click(pt["x"], pt["y"])
    if wait: await page.wait_for_selector(wait, timeout=15000)


async def readable(page, selector, click=False):
    """每個符合的元素：捲進可見範圍後，是否完整落在視窗與所有捲動容器之內（讀得完），
    click=True 時再確認元素中心點真的點得到（沒有被別的東西蓋住）。"""
    return await page.evaluate("""([sel, click]) => {
      const els = [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length);
      if (!els.length) return { ok: false, why: 'missing ' + sel };
      for (const el of els) {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = el.getBoundingClientRect();
        if (r.top < -1 || r.left < -1 || r.bottom > innerHeight + 1 || r.right > innerWidth + 1)
          return { ok: false, why: 'outside viewport', sel, text: el.textContent.trim().slice(0, 30), r: [r.left, r.top, r.right, r.bottom].map(Math.round), vw: innerWidth, vh: innerHeight };
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const st = getComputedStyle(p); if (st.overflowX === 'visible' && st.overflowY === 'visible') continue;
          const q = p.getBoundingClientRect();
          if (r.top < q.top - 1 || r.bottom > q.bottom + 1 || r.left < q.left - 1 || r.right > q.right + 1)
            return { ok: false, why: 'clipped by container', sel, text: el.textContent.trim().slice(0, 30), r: [r.left, r.top, r.right, r.bottom].map(Math.round), box: [q.left, q.top, q.right, q.bottom].map(Math.round) };
        }
        if (click) { const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (!t || !(t === el || el.contains(t))) return { ok: false, why: 'covered', sel, by: t && t.className }; }
      }
      return { ok: true, n: els.length };
    }""", [selector, click])
