"""第三階段：桌機 Chrome 3D 法庭回歸測試（滑鼠＋鍵盤）。

情境 A（一般視窗 1440×900，Gemini 正常但檢察官第一句很慢）
  點 3D 證人 → 自由提問 → 連切三位證人 → 對質：查看證物再返回 → 出示錯誤證物 → 馬上出示正確證物
  （慢的舊台詞不能蓋掉新一輪）→ 鍵盤完成第二組對質（最後一組才有「異議！」）→ 結案失敗 → 重新推理 → 成功結案
情境 B（矮筆電視窗 1366×640，Gemini 全部失敗）同一套流程，全部改用固定台詞也要能走完。
情境 C（一般視窗，Gemini 一直不回）證人思考中仍可切換證人、出示證物；15 秒後自動改用備援台詞。

每一步都檢查證詞、證物、裁定與主要按鈕在視窗內讀得完、點得到；並確認通關前畫面不出現成功結局的真相文字。

用法：python tests/v3/court_regression.py [輸出資料夾] [A B C]
"""
import asyncio, json, sys, time
from pathlib import Path
from playwright.async_api import async_playwright
from harness import Server, open_court, click_hs, readable, FakeAI, OUT_DIR

ARGS = [a for a in sys.argv[1:] if a not in ("A", "B", "C")]
OUT = Path(ARGS[0]) if ARGS else OUT_DIR / "regression"; OUT.mkdir(parents=True, exist_ok=True)
ONLY = [a for a in sys.argv[1:] if a in ("A", "B", "C")] or ["A", "B", "C"]


class Run:
    def __init__(self, name, page):
        self.name, self.page, self.fails, self.notes, self.texts = name, page, [], [], []

    def check(self, cond, msg):
        (self.notes if cond else self.fails).append(("✓ " if cond else "✗ ") + msg)
        print(f"  [{self.name}] {'✓' if cond else '✗'} {msg}")
        return cond

    async def shot(self, n):
        await self.page.screenshot(path=str(OUT / f"{self.name}_{n}.png"))
        self.texts.append(await self.page.evaluate("document.body.innerText"))

    async def see(self, sel, what, click=False):
        r = await readable(self.page, sel, click)
        return self.check(r["ok"], f"{what} 讀得完{'、點得到' if click else ''}" + ("" if r["ok"] else f"：{r}"))


async def wait_stand(page, wid, timeout=90000):
    await page.wait_for_function(f"(() => {{ const f = window.WORLD.debug.figs; return f.{wid}.s >= f.{wid}.len - .01 && ['curator','guard','cleaner'].every((w) => w === '{wid}' || f[w].s < .01); }})()", timeout=timeout)


async def witnesses_sane(page):
    f = await page.evaluate("window.WORLD.debug.figs")
    on = [w for w in ("curator", "guard", "cleaner") if f[w]["s"] > .01]
    finite = all(abs(f[w]["x"]) < 7 and abs(f[w]["z"]) < 8 for w in f)
    return len(on) <= 1 and finite, on


async def flow(run, ai_mode):
    page = run.page
    # ---- 詢問：用滑鼠點 3D 等候席的林書妍，走上證人席
    await click_hs(page, "w_curator"); await run.shot("01_ask")
    await run.see(".court2 .vn-dialog p", "證人台詞")
    await run.see("#ask-input", "提問欄", click=True)
    await page.fill("#ask-input", "妳 18:42 人在哪裡？"); await page.keyboard.press("Enter")
    await page.wait_for_function("!document.querySelector('#ask-input')?.disabled", timeout=30000)
    last = await page.evaluate("window.__v2.state.chat.curator.slice(-1)[0]?.text || ''")
    run.check(bool(last) and (("模擬證人" in last) == (ai_mode == "ok")), f"自由提問有回覆（{'Gemini' if ai_mode == 'ok' else '備援台詞'}）：{last[:24]}")
    # ---- 連切三位證人（滑鼠點右側切換鈕），最後只有王冠宇站在證人席
    for w in ("guard", "cleaner"):
        await page.click(f"[data-w={w}]"); await page.wait_for_timeout(350)
    await wait_stand(page, "cleaner"); await run.shot("02_switch_three")
    ok, on = await witnesses_sane(page); run.check(ok and on == ["cleaner"], f"連切三位證人後站位正確：{on}")

    # ---- 對質：選證言（文字要讀得完）。記錄每次出示後的演出強度
    await page.evaluate("(() => { window.__punch = []; const o = window.WORLD.punch; window.WORLD.punch = (k) => { window.__punch.push(k); return o(k); }; })()")
    await page.click("[data-tab=challenge]"); await page.wait_for_timeout(1200); await run.shot("03_pick_statement")
    await run.see(".challenge-statement", "三段證言", click=True)
    await page.click("[data-s=guard_alarm]"); await page.wait_for_timeout(900); await run.shot("04_pick_evidence")
    await run.see(".challenge-selection p", "選中的證言")
    await run.see(".challenge-evidence-row .evidence-action", "每份證物的出示鍵", click=True)
    await run.see(".challenge-evidence-row .challenge-preview", "每份證物的查看鍵", click=True)
    # 查看證物再返回：回到同一段證言的證物列表
    await page.click("[data-info=E2]"); await page.wait_for_selector("#evidence-back"); await run.shot("05_view_evidence")
    await run.see(".evidence-reading p", "證物內容")
    await page.click("#evidence-back"); await page.wait_for_selector(".challenge-evidence-list")
    run.check(await page.locator(".challenge-selection").count() == 1, "看完證物回來，證言選擇保留")

    # ---- 出示錯誤證物：審判長短句、低強度、鏡頭回證人席
    await page.click("[data-e=E3]"); await page.wait_for_selector(".react-panel.miss"); await page.wait_for_timeout(1500); await run.shot("06_miss")
    await run.see(".react-panel.miss .react-text", "駁回裁定")
    await run.see("#react-retry", "換一份證物", click=True)
    run.check(await page.locator(".objection, .fx3d-canvas").count() == 0 and await page.evaluate("window.__punch") == ["miss"], f"駁回只用低強度回饋，沒有「異議！」：{await page.evaluate('window.__punch')}")
    cam = await page.evaluate("window.WORLD.debug.cam"); run.check(cam["hold"] == "react", f"出示後鏡頭回到證人席（{cam['hold']}）")
    ok, on = await witnesses_sane(page); run.check(ok, f"駁回後站位正常：{on}")

    # ---- 馬上出示正確證物（檢察官上一句可能還在路上）
    await page.click("#react-retry"); await page.click("[data-e=E2]")
    await page.wait_for_selector(".react-panel.hit"); await page.wait_for_timeout(1200); await run.shot("07_hit_react")
    await run.see(".react-panel .react-text", "證人反應")
    run.check(await page.evaluate("window.__punch") == ["miss", "soft"] and await page.locator(".fx3d-canvas, .objection").count() == 0, "第一組成立只用淡淡的閃光，不播「異議！」")
    await wait_stand(page, "guard")
    run.check(await page.evaluate("document.activeElement?.id") == "react-next", "焦點在「聽審判長裁定」，可直接按 Enter")
    await page.keyboard.press("Enter"); await page.wait_for_selector(".react-panel.ruling")
    await page.wait_for_timeout(5000 if ai_mode == "ok" else 800); await run.shot("08_hit_ruling")
    await run.see(".react-panel.ruling .react-text", "審判長裁定")
    await run.see(".conflict-col", "並排的證言與證物")
    marks = await page.locator(".conflict mark").all_inner_texts()
    run.check(marks == ["沒有被切成旁路", "18:41 至 18:54 被切換為旁路模式"], f"標出實際衝突的句子：{marks}")
    pros = await page.locator(".react-panel .prosecutor-line p").all_inner_texts()
    if ai_mode == "ok":
        run.check(pros and "hit" in pros[0] and "miss" not in pros[0], f"檢察官顯示新一輪台詞、舊的慢台詞沒有蓋上來：{pros}")
    else:
        run.check(pros and pros[0] not in ("……", "") and "模擬" not in pros[0], f"Gemini 失敗時檢察官用固定台詞：{pros}")
    await run.see("#react-continue", "繼續對質", click=True)
    await page.keyboard.press("Enter"); await page.wait_for_selector(".challenge-board")

    # ---- 第二組（最後一組）用鍵盤：Tab 到證言按 Enter，再到出示鍵按 Enter
    await page.focus("[data-s=curator_office]"); await page.keyboard.press("Enter")
    await page.wait_for_selector("[data-e=E1]"); await page.focus("[data-e=E1]")
    # 記錄這一刻之後出現的「異議！」演出（fx3d 畫布出現／內建字卡）與推鏡
    await page.evaluate("""window.__obj = { fx: 0, zoom: 0 };
      new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.classList?.contains('objection') || n.classList?.contains('fx3d-canvas')) window.__obj.fx++; }))).observe(document.body, { childList: true });
      document.querySelectorAll('.fx3d-canvas').forEach((c) => new MutationObserver(() => window.__obj.fx++).observe(c, { attributes: true }));
      """)
    await page.keyboard.press("Enter")
    await page.wait_for_timeout(250); await run.shot("09_final_objection")
    await page.wait_for_selector(".react-panel.final"); await page.wait_for_timeout(600)
    obj = await page.evaluate("window.__obj")
    punches = await page.evaluate("window.__punch")
    run.check(obj["fx"] > 0 and punches[-1] == "hit", f"最後一組矛盾才播「異議！」與推鏡：畫面 {obj['fx']} 次、演出 {punches}")
    await page.wait_for_selector(".react-panel.final"); await page.wait_for_timeout(800); await run.shot("10_final_react")
    await page.keyboard.press("Enter"); await page.wait_for_selector(".react-panel.ruling.final"); await page.wait_for_timeout(600); await run.shot("11_final_ruling")
    marks = await page.locator(".conflict mark").all_inner_texts()
    run.check(marks == ["沒有再進入 B 展廳", "18:42，林書妍的識別證刷入 B 展廳，入口影像核對為她本人"], f"第二組標出衝突句子：{marks}")
    await run.see("#react-verdict", "前往結案", click=True)

    # ---- 結案失敗 → 重新推理
    await page.click("#react-verdict"); await page.wait_for_selector("#verdict-go"); await page.wait_for_timeout(900); await run.shot("12_verdict")
    await run.see(".accuse", "三位嫌疑人", click=True)
    await run.see("#verdict-go", "請審判長裁決")
    await page.click("[data-sus=cleaner]"); await page.click(".reason-list summary"); await page.click("[data-r=cleaner]")
    pre_texts = list(run.texts)
    await page.click("#verdict-go"); await page.wait_for_selector(".cut-ui.on", timeout=20000)
    await page.wait_for_timeout(1200); await page.click(".cut-skip")
    await page.wait_for_selector("#retry", timeout=30000); await run.shot("13_bad_end")
    await page.click("#retry"); await page.wait_for_selector("#verdict-go"); await page.wait_for_timeout(1500); await run.shot("14_retry")
    cam = await page.evaluate("window.WORLD.debug.cam"); ok, on = await witnesses_sane(page)
    run.check(cam["hold"] == "verdict" and not cam["cine"] and ok, f"失敗過場後回到法庭：鏡位 {cam['hold']}、站位 {on}")
    run.check(await page.evaluate("window.WORLD.debug.room") == "courtroom", "重新推理後仍在 3D 法庭")

    # ---- 成功結案：抓過場第一段字幕，確認通關前從沒出現在畫面上
    await page.click("[data-sus=curator]"); await page.click(".reason-list summary"); await page.click("[data-r=combined_evidence]")
    await page.click("#verdict-go"); await page.wait_for_selector(".cut-sub.show", timeout=30000)
    title = (await page.locator(".cut-title").inner_text()).strip(); text = (await page.locator(".cut-text").inner_text()).strip()
    await run.shot("15_good_cut")
    secret = [x for x in (title, text[:18]) if x]
    leaked = [x for x in secret if any(x in t for t in pre_texts + [run.texts[-3], run.texts[-2]])]
    run.check(secret and not leaked, f"成功結局的文字在通關前沒有出現過：{secret}")
    await page.click(".cut-skip"); await page.wait_for_selector(".finale", timeout=30000); await run.shot("16_finale")
    run.check(True, "成功結案，出現結案字卡")


async def scenario_hang(run):
    page = run.page
    await click_hs(page, "w_cleaner")
    await page.fill("#ask-input", "你那晚有上樓嗎？"); await page.keyboard.press("Enter")
    await page.wait_for_selector(".vn-dialog.waiting"); await run.shot("01_thinking")
    run.check(await page.locator("#ask-input").is_disabled(), "證人思考中：提問欄暫停")
    await page.click("[data-w=guard]"); await page.wait_for_timeout(500)
    run.check(await page.locator(".vn-dialog.waiting").count() == 0 and await page.locator("#ask-input").is_disabled(), "思考中仍可切換證人（等待中只鎖提問）")
    await page.click("[data-tab=challenge]"); await page.click("[data-s=guard_alarm]"); await page.click("[data-e=E2]")
    await page.wait_for_selector(".react-panel.hit"); await page.keyboard.press("Enter"); await page.wait_for_selector(".react-panel.ruling"); await run.shot("02_ruling_while_ai_hangs")
    run.check(await page.locator(".react-panel.ruling .react-text").inner_text() != "", "Gemini 沒回時，裁定照常顯示")
    pros = await page.locator(".react-panel .prosecutor-line p").all_inner_texts()
    run.check(pros == ["……"], f"檢察官顯示等待中：{pros}")
    await page.click("#react-continue"); await page.wait_for_selector(".challenge-board")
    run.check(True, "可以繼續對質")
    await page.wait_for_timeout(16500); await run.shot("03_after_timeout")
    chat = await page.evaluate("window.__v2.state.chat.cleaner.slice(-1)[0]")
    run.check(chat and chat["role"] == "assistant", f"15 秒逾時後改用備援台詞：{(chat or {}).get('text', '')[:24]}")
    run.check(await page.locator(".challenge-board").count() == 1, "逾時回覆沒有把畫面拉回詢問")
    pros = await page.locator(".prosecutor-line p").all_inner_texts()
    run.check(pros and pros[0] != "……", f"檢察官逾時後改用固定台詞：{pros}")
    # 離開座位後用鍵盤 WASD 在法庭走動
    await page.click("[data-close]"); await page.wait_for_function("!window.WORLD.debug.cam.cine && !window.WORLD.debug.busy", timeout=20000)
    p0 = await page.evaluate("window.WORLD.debug.player")
    await page.keyboard.down("s"); await page.wait_for_timeout(1500); await page.keyboard.up("s")
    p1 = await page.evaluate("window.WORLD.debug.player")
    run.check(abs(p1["z"] - p0["z"]) + abs(p1["x"] - p0["x"]) > .05, f"離開座位後可用鍵盤走動：({p0['x']:.2f},{p0['z']:.2f}) → ({p1['x']:.2f},{p1['z']:.2f})")


async def main():
    results = {}
    with Server() as s:
        async with async_playwright() as p:
            plans = {"A": ("desktop", FakeAI("ok", delays=[0, 0, 4.0, .3, 0])), "B": ("laptop", FakeAI("fail")), "C": ("desktop", FakeAI("hang"))}
            for name in ONLY:
                vp, ai = plans[name]
                t0 = time.time(); print(f"== 情境 {name}（{vp}，Gemini {ai.mode}）")
                b, page, _ = await open_court(p, s, vp, ai=ai, query="?nopp")
                run = Run(name, page)
                try:
                    await (scenario_hang(run) if name == "C" else flow(run, ai.mode))
                except Exception as e:
                    run.check(False, f"流程中斷：{type(e).__name__}: {str(e).splitlines()[0][:160]}")
                    await page.screenshot(path=str(OUT / f"{name}_error.png"))
                run.check(not page.errors, f"頁面沒有錯誤：{page.errors[:3]}")
                results[name] = {"viewport": vp, "ai": ai.mode, "seconds": round(time.time() - t0), "pass": not run.fails, "fails": run.fails, "checks": run.notes}
                await b.close()
    (OUT / "report.json").write_text(json.dumps(results, ensure_ascii=False, indent=1))
    allok = all(r["pass"] for r in results.values())
    print("\n".join(f"情境 {k}：{'通過' if r['pass'] else '失敗'}（{len(r['checks'])} 項通過，{len(r['fails'])} 項失敗，{r['seconds']} 秒）" for k, r in results.items()))
    sys.exit(0 if allok else 1)

asyncio.run(main())
