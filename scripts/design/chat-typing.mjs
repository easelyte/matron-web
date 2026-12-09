/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Typing in the new Chats look must not move the timeline. Opens the Chats demo with a long thread
 * (`&long=1`, so the timeline is windowed), places the reader at the bottom and then mid-thread,
 * types 50 characters, one key at a time, while the field grows to three lines, and checks, after every keystroke:
 *
 *   - the timeline's scrollTop moves 0 px on every keystroke, except that at the bottom a new line
 *     in the field lifts the timeline by exactly the bar's growth (the last message stays above
 *     the bar);
 *   - mid-thread, the row at the top of the view has not moved on screen;
 *   - the message bar's height is a whole number of pixels, so it never nudges the list by a
 *     fraction of a pixel as the field re-measures itself.
 *
 * At 1280 and 1000 wide, light, at 1x and 2x pixel density. Also checks the installed
 * phone's composer glass before, during and after typing, in Chromium and WebKit.
 *
 *   node scripts/design/chat-typing.mjs        (after `pnpm build:design`)
 *
 * Exits non-zero on any failed check.
 */

import { chromium, webkit } from "@playwright/test";

import { openPage, serve } from "./lib.mjs";
import { openPhone } from "./phone.mjs";

const NOW = Date.parse("2026-06-10T10:42:00Z");
const TEXT = ["x".repeat(25), "y".repeat(12), "z".repeat(13)];

const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
let checked = 0;

for (const width of [1280, 1000])
    for (const scale of [1, 2])
        for (const where of ["bottom", "middle"]) {
            const name = `${width}@${scale}x ${where}`;
            const { context, page } = await openPage(browser, {
                viewport: { width, height: 860 },
                now: NOW,
                theme: "light",
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&long=1&status=1`,
            });
            await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
            if (scale !== 1) {
                const session = await context.newCDPSession(page);
                await session.send("Emulation.setDeviceMetricsOverride", {
                    width,
                    height: 860,
                    deviceScaleFactor: scale,
                    mobile: false,
                });
            }
            await page.waitForSelector(".mj_ChatView_messagePanel");
            await page.evaluate((where) => {
                const scroller = document.querySelector(".mj_ChatView_messagePanel");
                scroller.scrollTop =
                    where === "bottom" ? scroller.scrollHeight : (scroller.scrollHeight - scroller.clientHeight) / 2;
            }, where);
            await page.waitForTimeout(400);
            // Read what the next frame paints: after layout, resize observers and animation frames.
            const read = () =>
                page.evaluate(async () => {
                    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    const scroller = document.querySelector(".mj_ChatView_messagePanel");
                    const top = scroller.getBoundingClientRect().top;
                    const row = [...scroller.querySelectorAll("[data-event-id]")].find(
                        (el) => el.getBoundingClientRect().bottom > top,
                    );
                    const bar = document.querySelector(".mj_Composer_wrapper").getBoundingClientRect().height;
                    return {
                        scrollTop: scroller.scrollTop,
                        row: row?.getAttribute("data-event-id"),
                        rowTop: row ? row.getBoundingClientRect().top : null,
                        bar,
                        lines: document.querySelector("textarea.mj_ComposerInput_input").value.split("\n").length,
                    };
                });
            const start = await read();
            const field = page.locator("textarea.mj_ComposerInput_input");
            await field.click();
            let last = start;
            const press = async (key) => {
                await page.keyboard.press(key);
                const now = await read();
                checked++;
                const grew = now.bar - last.bar;
                const moved = now.scrollTop - last.scrollTop;
                // At the bottom, a new line in the field lifts the last message by exactly the
                // bar's growth, so it stays above the bar. Any other move is a jitter.
                const allowed = where === "bottom" ? grew : 0;
                if (Math.abs(moved - allowed) > 0.5)
                    failures.push(`${name}: "${key}" moved the timeline ${moved}px (bar grew ${grew}px)`);
                if (where === "middle" && now.row === start.row && now.rowTop !== start.rowTop)
                    failures.push(`${name}: the top row moved ${start.rowTop} → ${now.rowTop}`);
                if (!Number.isInteger(now.bar)) failures.push(`${name}: the bar is ${now.bar}px tall`);
                last = now;
            };
            for (const [i, part] of TEXT.entries()) {
                if (i > 0) await press("Shift+Enter");
                for (const ch of part) await press(ch);
            }
            const end = await read();
            if (end.lines !== 3) failures.push(`${name}: the field holds ${end.lines} lines, expected 3`);
            await context.close();
        }

// A resizing backdrop-filter layer containing editable text can leave stale ink on
// iOS. Desktop WebKit cannot reproduce that paint glitch, but can enforce the layering
// and focus invariant. Check the actual processed CSS in both themes.
async function checkComposerGlass(engine, theme) {
    const { context, tab, errors } = await openPhone(
        engine,
        base,
        { params: "screen=chats", wait: "[data-look=new] .mj_ComposerInput_input" },
        { size: { width: 390, height: 844 }, theme, now: NOW, standalone: true },
    );
    const name = `${engine.browserType().name()} installed ${theme}`;
    try {
        const field = tab.locator("textarea.mj_ComposerInput_input");
        const read = () =>
            field.evaluate((el) => {
                const bar = el.closest(".mj_Composer_wrapper");
                const surface = getComputedStyle(bar, "::before");
                const filtered = (css) =>
                    [css.backdropFilter, css.webkitBackdropFilter].some((value) => value && value !== "none");
                const ancestors = [];
                for (let node = el; node; node = node.parentElement) {
                    if (filtered(getComputedStyle(node))) ancestors.push(node.className);
                }
                const canvas = document.createElement("canvas").getContext("2d");
                canvas.fillStyle = surface.backgroundColor;
                const actual = canvas.fillStyle;
                canvas.fillStyle = surface.getPropertyValue("--matron-surface-card").trim();
                return {
                    ancestors,
                    glass: filtered(surface),
                    solidCard: actual === canvas.fillStyle,
                    behind: surface.zIndex === "-1" && surface.pointerEvents === "none",
                    animates: surface.transitionDuration.split(",").some((time) => parseFloat(time) > 0),
                    height: bar.offsetHeight,
                    focused: document.activeElement === el,
                };
            });
        const check = (state, facts, focused) => {
            if (facts.ancestors.length) failures.push(`${name} ${state}: filtered text ancestors ${facts.ancestors}`);
            if (facts.focused !== focused || facts.glass === focused || facts.solidCard !== focused || !facts.behind)
                failures.push(`${name} ${state}: unexpected surface ${JSON.stringify(facts)}`);
            if (facts.animates) failures.push(`${name} ${state}: the glass surface transitions`);
        };
        await field.blur();
        const rest = await read();
        check("rest", rest, false);
        await field.focus();
        check("focused", await read(), true);
        await field.fill("First line\nSecond line\nThird line");
        await tab.waitForFunction(
            (height) => document.querySelector(".mj_Composer_wrapper").offsetHeight > height,
            rest.height,
        );
        check("typing", await read(), true);
        await field.blur();
        check("blurred with draft", await read(), false);
        failures.push(...errors);
    } finally {
        await context.close();
    }
}

const safari = await webkit.launch();
try {
    for (const engine of [browser, safari])
        for (const theme of ["light", "dark"]) await checkComposerGlass(engine, theme);
} finally {
    await safari.close();
    await browser.close();
}
server.close();
const unique = [...new Set(failures)];
if (unique.length) {
    console.error(`chat typing: ${unique.length} failure(s)\n${unique.join("\n")}`);
    process.exit(1);
}
console.log(`chat typing: ${checked} keystrokes, the timeline never moved; composer glass passed in both engines`);
