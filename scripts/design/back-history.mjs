/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import fs from "node:fs";
import path from "node:path";
import { webkit, devices } from "@playwright/test";
import { ensureDesign, serve } from "./lib.mjs";
import { openPhone, PAGES } from "./phone.mjs";

const device = devices["iPhone 15 Pro"];
const size = { width: 390, height: 844 };
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : undefined;
if (shots) fs.mkdirSync(shots, { recursive: true });
ensureDesign();
const { server, base } = await serve();
const browser = await webkit.launch();
const failures = [];
const check = (condition, message) => {
    if (!condition) failures.push(message);
};
try {
    for (const standalone of [true, false]) {
        for (const theme of ["light", "dark"]) {
            const { context, tab, errors } = await openPhone(
                browser,
                base,
                { ...PAGES.chats, params: PAGES.chats.params + "&tap=1&back-history=1" },
                {
                    size,
                    theme,
                    standalone,
                    device,
                    now: "2026-06-10T10:42:00Z",
                },
            );
            try {
                tab.setDefaultTimeout(8000);
                const rows = tab.locator(".mn_ChatRow");
                await rows.first().locator(".mn_ChatRow_title").tap();
                const back = tab.locator(".mj_ChatHeader .mj_BackButton");
                await back.waitFor();
                await back.tap();
                await rows.filter({ hasText: "Web client · new chat list" }).locator(".mn_ChatRow_title").tap();
                await back.waitFor();
                check(
                    (await tab.locator(".mj_ChatHeader .mn_ShellHistory").count()) === 0,
                    `no previous-chat arrow (${standalone}, ${theme})`,
                );
                if (shots && standalone) await tab.screenshot({ path: path.join(shots, `chat-${theme}-closed.png`) });
                const box = await back.boundingBox();
                // Playwright's touchscreen exposes tap but not hold; drive the touch
                // pointer sequence, including the click WebKit may emit after release.
                const point = {
                    pointerType: "touch",
                    pointerId: 1,
                    button: 0,
                    clientX: box.x + box.width / 2,
                    clientY: box.y + box.height / 2,
                };
                await back.dispatchEvent("pointerdown", point);
                await tab.waitForTimeout(550);
                await back.dispatchEvent("pointerup", point);
                await back.dispatchEvent("click", { detail: 1 });
                const menu = tab.getByRole("menu", { name: "Recently visited" });
                const opened = await menu.waitFor({ timeout: 2000 }).then(
                    () => true,
                    () => false,
                );
                check(opened, `hold opens Recently visited (${standalone}, ${theme})`);
                if (!opened) continue;
                check(await back.isVisible(), "hold must not go back");
                check((await menu.getByRole("menuitem").count()) === 1, "one real recent chat");
                if (shots && standalone) await tab.screenshot({ path: path.join(shots, `chat-${theme}-held.png`) });
                const before = tab.url();
                await menu.getByRole("menuitem").first().tap();
                await tab.waitForFunction(() => !document.querySelector(".mn_BackHistoryMenu"));
                check(tab.url() !== before, "choosing a recent chat navigates there");
                await back.tap();
                await rows.first().waitFor();
                await tab
                    .getByTestId("shell-tab-bar")
                    .getByRole("button", { name: /For you/ })
                    .tap();
                await tab.locator(".mn_FyRow_title").first().tap();
                const itemBack = tab.locator(".mj_TrackerDetail_head .mj_TrackerBack");
                await itemBack.waitFor();
                const firstItem = tab.url();
                await itemBack.tap();
                await tab.locator(".mn_FyRow_title").nth(1).tap();
                await itemBack.waitFor();
                if (shots && standalone) await tab.screenshot({ path: path.join(shots, `item-${theme}-closed.png`) });
                await itemBack.click({ button: "right" });
                await menu.waitFor();
                check((await menu.getByRole("menuitem").count()) === 3, "item has real chat and item history");
                check(
                    (await menu.getByRole("menuitem").first().locator(".mj_TrackerGlyph").count()) === 1,
                    "recent item has its kind glyph",
                );
                if (shots && standalone) await tab.screenshot({ path: path.join(shots, `item-${theme}-held.png`) });
                await menu.getByRole("menuitem").first().tap();
                await tab.waitForURL(firstItem);
                await itemBack.tap();
                await tab.locator(".mn_FyRows").waitFor();
                // Capture a chat with a populated mixed history, not a synthetic fixture list.
                if (shots && standalone) {
                    await tab.getByTestId("shell-tab-bar").getByRole("button", { name: /Chats/ }).tap();
                    await rows.filter({ hasText: "Web client · new chat list" }).locator(".mn_ChatRow_title").tap();
                    await back.waitFor();
                    await tab.screenshot({ path: path.join(shots, `chat-${theme}-closed.png`) });
                    await back.click({ button: "right" });
                    await menu.waitFor();
                    await tab.screenshot({ path: path.join(shots, `chat-${theme}-held.png`) });
                }
                check(!errors.length, errors.join("; "));
            } catch (error) {
                failures.push(String(error));
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
for (const failure of failures) console.error(failure);
if (failures.length) process.exitCode = 1;
else console.log("Phone back history passed");
