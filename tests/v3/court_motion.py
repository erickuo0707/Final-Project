"""第二階段：證人走位與鏡頭切換的檢查。

- 連續快速切換證人：任何時刻只有一位證人在證人席後方走道或證人席上，彼此不重疊，最後只有最後點的那位站在證人席。
- 快速切換分頁、離開座位再回來：鏡頭從目前位置接著走，不會瞬間跳位；最後停在正確鏡位。
- 重繪文字、看證物再回來：鏡位維持不動。

用法：python tests/v3/court_motion.py
"""
import asyncio, math, sys
from playwright.async_api import async_playwright
from harness import Server, open_court, click_hs

WITNESSES = ["curator", "guard", "cleaner"]
CORNER = (-1.4, -2.8)


async def sample(page, ms, every=60):
    out = []
    end = asyncio.get_event_loop().time() + ms / 1000
    while asyncio.get_event_loop().time() < end:
        out.append(await page.evaluate("({ f: window.WORLD.debug.figs, c: window.WORLD.debug.cam })"))
        await page.wait_for_timeout(every)
    return out


def check_walk(samples):
    problems, worst = [], 9
    for i, smp in enumerate(samples):
        f = smp["f"]
        # 在走道或證人席上＝已經走過轉角（離轉角不到 2 公尺的座位腿也算在內，與程式的等待條件一致）
        on_corridor = [w for w in WITNESSES if f[w]["s"] > max(0, f[w]["len"] - 2.45 - 2) + .01]
        if len(on_corridor) > 1: problems.append(f"#{i} 同時離座：{on_corridor}")
        for a in range(3):
            for b in range(a + 1, 3):
                A, B = f[WITNESSES[a]], f[WITNESSES[b]]
                if A["s"] > .01 or B["s"] > .01:
                    d = math.hypot(A["x"] - B["x"], A["z"] - B["z"]); worst = min(worst, d)
                    if d < .5: problems.append(f"#{i} {WITNESSES[a]}/{WITNESSES[b]} 距離 {d:.2f}")
    return problems, worst


CAMLOG = """(() => { window.__cam = []; const f = () => { const c = window.WORLD.debug.cam; window.__cam.push([performance.now(), c.x, c.y, c.z]); requestAnimationFrame(f); }; requestAnimationFrame(f); })()"""


async def click_logged(page, sel, clicks):
    clicks.append(await page.evaluate("performance.now()")); await page.click(sel)


async def cam_jumps(page, clicks, limit=.9):
    """每次點擊前最後一格與點擊後第一格的鏡頭距離：接著走只會動一點點，跳鏡會直接跳到上一個鏡位的終點。"""
    log = await page.evaluate("window.__cam")
    out = []
    for t in clicks:
        before = [r for r in log if r[0] <= t]; after = [r for r in log if r[0] > t]
        if before and after: out.append(round(math.dist(before[-1][1:], after[0][1:]), 2))
    return [j for j in out if j > limit], out


async def main():
    ok = True
    with Server() as s:
        async with async_playwright() as p:
            b, page, ai = await open_court(p, s, "fast", query="?nopp")
            fps = await page.evaluate("new Promise((r) => { let n = 0; const t0 = performance.now(); const f = () => { if (++n < 20) requestAnimationFrame(f); else r(n * 1000 / (performance.now() - t0)); }; requestAnimationFrame(f); })")
            print(f"（軟體繪圖約 {fps:.1f} fps）")
            # 1. 用滑鼠點等候席的林書妍，等她站上證人席
            await click_hs(page, "w_curator")
            await page.wait_for_function("(() => { const f = window.WORLD.debug.figs.curator; return f.s >= f.len - .01; })()", timeout=60000)
            # 2. 連續快速切換：陳建中 → 王冠宇 → 林書妍 → 王冠宇（每次間隔 0.3 秒）
            task = asyncio.create_task(sample(page, 60000, 80))
            for w in ["guard", "cleaner", "curator", "cleaner"]:
                await page.click(f"[data-w={w}]"); await page.wait_for_timeout(300)
            smp = await task
            probs, worst = check_walk(smp)
            final = smp[-1]["f"]
            settled = final["cleaner"]["s"] >= final["cleaner"]["len"] - .01 and final["curator"]["s"] < .01 and final["guard"]["s"] < .01
            print(f"[走位] 取樣 {len(smp)} 次，證人最近距離 {worst:.2f} m，問題 {len(probs)}，最後站位正確：{settled}")
            for x in probs[:5]: print("   ", x)
            ok &= not probs and settled

            # 3. 快速切分頁：詢問 → 對質 → 結案 → 對質（間隔 0.25 秒，都在上一段運鏡途中），鏡頭不能瞬間跳位
            await page.evaluate(CAMLOG); clicks = []
            for t in ["challenge", "verdict", "challenge"]:
                await click_logged(page, f"[data-tab={t}]", clicks); await page.wait_for_timeout(250)
            await page.wait_for_function("!window.WORLD.debug.cam.cine", timeout=20000); await page.wait_for_timeout(500)
            big, all_ = await cam_jumps(page, clicks)
            c = await page.evaluate("window.WORLD.debug.cam")
            print(f"[切分頁] 點擊前後鏡頭位移 {all_}，跳鏡 {big}，最後鏡位 {c['hold']}")
            ok &= not big and c["hold"] == "challenge"

            # 4. 鏡位維持：選證言（重繪）、查看證物再回來，鏡頭都不動
            before = await page.evaluate("window.WORLD.debug.cam")
            await page.click("[data-s=guard_alarm]"); await page.wait_for_timeout(600)
            await page.click("[data-info=E2]"); await page.wait_for_timeout(500)
            await page.click("#evidence-back"); await page.wait_for_timeout(600)
            after = await page.evaluate("window.WORLD.debug.cam")
            moved = math.dist((before["x"], before["y"], before["z"]), (after["x"], after["y"], after["z"]))
            print(f"[維持鏡位] 重繪＋看證物後鏡頭位移 {moved:.3f} m，鏡位 {after['hold']}")
            ok &= moved < .01 and after["hold"] == "challenge"

            # 5. 離開座位，鏡頭還在往回走時立刻點辯方席回到對質：從目前位置接著走、不卡住
            clicks = []
            await click_logged(page, "[data-close]", clicks); await page.wait_for_timeout(250)
            mid = await page.evaluate("window.WORLD.debug.cam")
            await click_hs(page, "defense")
            await page.wait_for_function("!window.WORLD.debug.cam.cine", timeout=20000); await page.wait_for_timeout(500)
            c = await page.evaluate("window.WORLD.debug.cam")
            print(f"[離座又回來] 離座途中運鏡 {mid['cine']}，最後鏡位 {c['hold']}，運鏡結束 {not c['cine']}")
            ok &= c["hold"] == "challenge" and not c["cine"]

            print("頁面錯誤：", page.errors or "無")
            ok &= not page.errors
            await b.close()
    print("通過" if ok else "失敗")
    sys.exit(0 if ok else 1)

asyncio.run(main())
