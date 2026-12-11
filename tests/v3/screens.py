"""拍 3D 法庭的關鍵畫面（改版前後對照用）。

用法：python tests/v3/screens.py [輸出資料夾] [desktop] [laptop]（預設 tests/v3/out/screens）
"""
import asyncio, sys
from pathlib import Path
from playwright.async_api import async_playwright
from harness import Server, open_court, click_hs, OUT_DIR

SIZES = [a for a in sys.argv[1:] if a in ("desktop", "laptop")] or ["desktop", "laptop"]
ARGS = [a for a in sys.argv[1:] if a not in ("desktop", "laptop")]
OUT = Path(ARGS[0]) if ARGS else OUT_DIR / "screens"; OUT.mkdir(parents=True, exist_ok=True)


async def shoot(p, server, vp):
    b, page, ai = await open_court(p, server, vp)
    snap = lambda n: page.screenshot(path=str(OUT / f"{vp}_{n}.png"))
    await click_hs(page, "w_guard"); await page.wait_for_timeout(4500); await snap("1_ask_guard")
    await page.click("[data-tab=challenge]"); await page.wait_for_timeout(2500); await snap("2_pick_statement")
    await page.click("[data-s=guard_alarm]"); await page.wait_for_timeout(2500); await snap("3_pick_evidence")
    await page.click("[data-e=E3]"); await page.wait_for_timeout(2200); await snap("4_miss")
    if await page.locator("#react-retry").count(): await page.click("#react-retry"); await page.wait_for_timeout(800)
    elif await page.locator("[data-s=guard_alarm]").count(): await page.click("[data-s=guard_alarm]"); await page.wait_for_timeout(600)
    await page.click("[data-e=E2]"); await page.wait_for_timeout(2200); await snap("5_hit_react")
    if await page.locator("#react-next").count(): await page.click("#react-next"); await page.wait_for_timeout(1200)
    await snap("6_hit_ruling")
    if await page.locator("#react-continue").count():
        await page.click("#react-continue"); await page.wait_for_timeout(1500)
        await page.click("[data-s=curator_office]"); await page.wait_for_timeout(4000)
        await page.click("[data-e=E1]"); await page.wait_for_timeout(300); await snap("7_final_objection")
        await page.wait_for_timeout(2500); await snap("8_final_react")
        await page.click("#react-next"); await page.wait_for_timeout(1200); await snap("9_final_ruling")
    await b.close()
    return page.errors


async def main():
    with Server() as s:
        async with async_playwright() as p:
            for vp in SIZES:
                errs = await shoot(p, s, vp)
                print(vp, "errors:", errs or "none")

asyncio.run(main())
