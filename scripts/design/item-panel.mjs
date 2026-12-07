/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import fs from "node:fs";
import { chromium, webkit } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const { server, base } = await serve();
const shots = process.env.MATRON_ITEM_PANEL_SHOTS ?? `${OUT}/item-panel`;
fs.mkdirSync(shots, { recursive: true });
let count = 0,
    failures = 0;
function check(label, condition) {
    count++;
    if (!condition) {
        failures++;
        console.error(label);
    }
}
try {
    for (const width of [1440, 1280, 1050, 390]) {
        const phone = width === 390;
        const browser = await (phone ? webkit : chromium).launch();
        try {
            for (const theme of ["light", "dark"]) {
                const label = `${width} ${theme}`;
                const { context, page } = await openPage(browser, {
                    viewport: { width, height: 844 },
                    device: phone ? { hasTouch: true } : undefined,
                    theme,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&itemPanel=1&look.chats=new&look.shell=new&look.files=new&theme=${theme}`,
                });
                try {
                    const chat = page.locator(".mj_ChatView_wrapper");
                    const scroll = page.locator(".mj_ChatView_messagePanel");
                    const panel = page.locator(".mn_ItemPreview");
                    const first = page.locator('a[href="matron://item/21"]').first();
                    await first.waitFor({ timeout: 5000 });
                    await first.scrollIntoViewIfNeeded();
                    await page.waitForTimeout(350);
                    const url = page.url();
                    const before = await chat.boundingBox();
                    const top = await scroll.evaluate((e) => e.scrollTop);
                    await first.click();
                    await panel.waitFor({ timeout: 5000 });
                    await panel.getByText("Paint the garden gate", { exact: true }).first().waitFor();
                    await page.waitForTimeout(350);
                    const after = await chat.boundingBox();
                    const frame = await panel.boundingBox();
                    check(
                        label + " placement",
                        (await panel.getAttribute("data-mode")) ===
                            (phone ? "sheet" : width === 1050 ? "over" : "squeeze"),
                    );
                    check(label + " same URL", page.url() === url);
                    check(label + " right edge", Math.abs(frame.x + frame.width - width) < 2);
                    check(
                        label + " preview width",
                        phone ? frame.width === width : frame.width >= 320 && frame.width <= 380,
                    );
                    check(
                        label + " chat width",
                        width >= 1100 ? after.width < before.width : Math.abs(after.width - before.width) < 2,
                    );
                    check(label + " scroll open", Math.abs((await scroll.evaluate((e) => e.scrollTop)) - top) < 2);
                    if (phone) {
                        for (const name of ["Open in For you", "Close item preview"]) {
                            const b = await panel.getByRole("button", { name }).boundingBox();
                            check(label + " touch target " + name, b.width >= 44 && b.height >= 44);
                        }
                    }
                    if (width === 1440 || phone) await page.screenshot({ path: `${shots}/${width}-${theme}.png` });
                    if (!phone && width !== 1050) {
                        await page.locator('a[href="matron://item/22"]').first().click();
                        await panel.getByText("Choose a new colour", { exact: false }).first().waitFor();
                        check(label + " swapped", (await panel.count()) === 1);
                    }
                    await panel.getByRole("button", { name: "Close item preview" }).click();
                    await panel.waitFor({ state: "detached" });
                    await page.waitForTimeout(350);
                    check(label + " chat restored", Math.abs((await chat.boundingBox()).width - before.width) < 2);
                    check(label + " scroll close", Math.abs((await scroll.evaluate((e) => e.scrollTop)) - top) < 2);
                    if (!phone) {
                        await page.locator('[data-file-ref="fixture-wide-timeline.svg"]').click();
                        const file = page.locator(".mn_FilePreview:not(.mn_ItemPreview)");
                        await file.waitFor({ timeout: 5000 });
                        const fileFrame = await file.boundingBox();
                        for (const key of ["x", "y", "width", "height"]) {
                            check(label + " same file frame " + key, Math.abs(fileFrame[key] - frame[key]) < 2);
                        }
                        if (width === 1050) await file.getByRole("button", { name: "Close preview" }).click();
                    }
                    await page.locator('.mj_ReplyCard a[href="matron://item/41"]').click();
                    await panel.getByText("Review the example release", { exact: true }).first().waitFor();
                    check(
                        label + " reply card opened same slot",
                        (await page.locator(".mn_FilePreview").count()) === 1,
                    );
                    await page.keyboard.press("Escape");
                    await panel.waitFor({ state: "detached" });
                    await page.locator('a[href="matron://item/24"]').last().click();
                    await panel.getByRole("button", { name: "Open in For you" }).click();
                    await panel.waitFor({ state: "detached" });
                    check(label + " navigated", (await page.locator(".mn_ForYouHost, .mj_TrackerPane").count()) > 0);
                } catch (error) {
                    check(label + " " + error.message, false);
                } finally {
                    await context.close();
                }
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
console.log(`Item panel: ${count - failures}/${count} passed (${failures} failed)`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
