/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import fs from "node:fs";
import { chromium, webkit } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

/*
 * The For you item pane keeps its reply bar pinned to the pane's bottom edge: the thread scrolls
 * above it, the pane itself never does. The thread here has several tall images that load late
 * (400 ms after the first paint) and a very long message, so it outgrows the pane after the first
 * layout. Checked at desktop and phone widths, light and dark.
 */
const { server, base } = await serve();
const shots = process.env.MATRON_ITEM_REPLY_BAR_SHOTS ?? `${OUT}/item-reply-bar`;
fs.mkdirSync(shots, { recursive: true });
let count = 0,
    failures = 0;
function check(label, condition, detail = "") {
    count++;
    if (!condition) {
        failures++;
        console.error(label, detail);
    }
}
try {
    for (const width of [1440, 1000, 390]) {
        const phone = width === 390;
        const browser = await (phone ? webkit : chromium).launch();
        try {
            for (const theme of ["light", "dark"]) {
                const label = `${width} ${theme}`;
                const { context, page } = await openPage(browser, {
                    viewport: { width, height: phone ? 844 : 800 },
                    device: phone ? { hasTouch: true } : undefined,
                    theme,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=for-you&state=detail-question&look.for-you=new&look.shell=new&tall-images=5&theme=${theme}${phone ? "&platform=iphone" : ""}`,
                });
                try {
                    const pane = page.locator(".mn_FyDetail");
                    const thread = page.locator(".mn_FyDetail .mj_TrackerDetail_scroll");
                    const bar = page.locator(".mn_FyDetail .mj_TrackerComposer");
                    await bar.waitFor({ timeout: 8000 });
                    const measure = async () =>
                        page.evaluate(() => {
                            const pane = document.querySelector(".mn_FyDetail");
                            const thread = pane.querySelector(".mj_TrackerDetail_scroll");
                            const bar = pane.querySelector(".mj_TrackerComposer");
                            const p = pane.getBoundingClientRect();
                            const b = bar.getBoundingClientRect();
                            return {
                                paneScrollTop: pane.scrollTop,
                                paneOverflow: pane.scrollHeight - pane.clientHeight,
                                // The bar floats at its own inset above the pane's bottom edge (a design value).
                                gap: Math.abs(p.bottom - b.bottom - parseFloat(getComputedStyle(bar).bottom)),
                                threadOverflow: thread.scrollHeight - thread.clientHeight,
                                images: [...thread.querySelectorAll("img")].filter((i) => i.complete && i.naturalHeight)
                                    .length,
                            };
                        });
                    // An empty box is one line tall however long its hint is.
                    const heights = await bar.locator("textarea").evaluate((field) => {
                        const short = field.offsetHeight;
                        const hint = field.placeholder;
                        field.placeholder = "Reply to " + "a chat with a long name ".repeat(6);
                        const long = field.offsetHeight;
                        field.placeholder = hint;
                        return { short, long };
                    });
                    check(
                        label + " long hint stays on one line",
                        heights.long === heights.short,
                        JSON.stringify(heights),
                    );
                    // Before the images arrive, then once they have, then at the bottom and the top.
                    check(label + " bar pinned before images", (await measure()).gap < 20);
                    await page.waitForFunction(
                        () =>
                            document.querySelectorAll(".mn_FyDetail .mj_TrackerDetail_scroll img").length >= 5 &&
                            [...document.querySelectorAll(".mn_FyDetail .mj_TrackerDetail_scroll img")].every(
                                (i) => i.complete && i.naturalHeight,
                            ),
                        null,
                        { timeout: 8000 },
                    );
                    await page.waitForTimeout(200);
                    const loaded = await measure();
                    check(label + " thread outgrew the pane", loaded.threadOverflow > 500, JSON.stringify(loaded));
                    check(label + " bar bottom = pane bottom", loaded.gap < 1, JSON.stringify(loaded));
                    check(label + " pane does not overflow", loaded.paneOverflow <= 1, JSON.stringify(loaded));
                    await thread.evaluate((e) => (e.scrollTop = e.scrollHeight));
                    await pane.evaluate((e) => e.scrollBy(0, 100000));
                    await page.waitForTimeout(150);
                    const bottom = await measure();
                    check(label + " bar pinned at thread end", bottom.gap < 1, JSON.stringify(bottom));
                    check(
                        label + " pane scrollTop 0 at thread end",
                        bottom.paneScrollTop === 0,
                        JSON.stringify(bottom),
                    );
                    // Wheel over the thread and over the bar, past the end: the pane must not take it.
                    const box = await thread.boundingBox();
                    if (!phone) {
                        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
                        await page.mouse.wheel(0, 3000);
                        await page.waitForTimeout(150);
                    }
                    await thread.evaluate((e) => (e.scrollTop = 0));
                    await page.waitForTimeout(100);
                    const top = await measure();
                    check(label + " bar pinned at thread start", top.gap < 1, JSON.stringify(top));
                    check(label + " pane scrollTop 0 at thread start", top.paneScrollTop === 0, JSON.stringify(top));
                    await page.screenshot({ path: `${shots}/${width}-${theme}.png` });
                    // Only the thread scrolls. Even something placed absolutely inside the thread, far
                    // below the pane, must not give the pane a scroll range of its own.
                    const scrollers = await pane.evaluate((e) => {
                        const t = e.querySelector(".mj_TrackerDetail_scroll");
                        const stray = document.createElement("div");
                        stray.style.cssText = "position:absolute;left:0;top:3000px;width:10px;height:10px";
                        t.appendChild(stray);
                        e.scrollTop = 5000;
                        const result = {
                            overflowY: getComputedStyle(e).overflowY,
                            scrollTop: e.scrollTop,
                            range: e.scrollHeight - e.clientHeight,
                        };
                        stray.remove();
                        e.scrollTop = 0;
                        return result;
                    });
                    check(
                        label + " pane is not a scroller",
                        scrollers.overflowY === "hidden",
                        JSON.stringify(scrollers),
                    );
                    check(label + " pane has no scroll range", scrollers.range <= 1, JSON.stringify(scrollers));
                    check(label + " pane stays at 0", scrollers.scrollTop === 0, JSON.stringify(scrollers));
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
console.log(`Item reply bar: ${count - failures}/${count} passed (${failures} failed)`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
