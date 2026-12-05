/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// ADD 21: final design's command rows, raised composer list and window palette.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
const out = path.join(OUT, "chat-palette");
fs.mkdirSync(out, { recursive: true });

const near = (actual, expected, label) =>
    assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual}, expected ${expected}`);
const styles = (locator) =>
    locator.evaluate((el) => {
        const cs = getComputedStyle(el);
        const { x, y, width, height, bottom, right } = el.getBoundingClientRect();
        return {
            x,
            y,
            width,
            height,
            bottom,
            right,
            radius: cs.borderRadius,
            padding: cs.padding,
            background: cs.backgroundColor,
            fontSize: cs.fontSize,
            fontWeight: cs.fontWeight,
            display: cs.display,
            gap: cs.columnGap,
            wrap: cs.flexWrap,
            overflow: cs.textOverflow,
            maxHeight: cs.maxHeight,
            shadow: cs.boxShadow,
            align: cs.alignItems,
        };
    });

try {
    for (const width of [1280, 850, 390])
        for (const theme of ["light", "dark"]) {
            const label = `${width} ${theme}`;
            const phone = width === 390;
            const { context, page, errors, blocked } = await openPage(browser, {
                viewport: { width, height: 860 },
                theme,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&theme=${theme}`,
            });
            try {
                const composer = page.locator(".mj_ComposerInput_input");
                const list = page.locator(".mj_SlashPalette");
                const modal = page.locator(".mj_CommandPalette");
                const field = modal.getByRole("combobox");
                const row = (root) => root.getByRole("option").first();
                const surface = theme === "light" ? "rgb(255, 255, 255)" : "rgb(28, 36, 49)";
                const selected = theme === "light" ? "rgb(223, 230, 227)" : "rgb(36, 58, 69)";
                await composer.fill("/");
                await list.waitFor();
                const inline = await styles(list);
                const bar = await styles(page.locator(".mj_Composer_wrapper"));
                near(inline.x - bar.x, phone ? 16 : 12, "composer list left inset");
                near(bar.right - inline.right, phone ? 16 : 12, "composer list right inset");
                near(bar.y - inline.bottom, 6, "composer list gap");
                assert.equal(inline.maxHeight, phone ? "220px" : "240px");
                assert.equal(inline.radius, phone ? "22px" : "12px");
                assert.equal(inline.background, surface);
                assert.equal(inline.padding, "4px");
                assert.match(inline.shadow, /rgba\(0, 0, 0, 0.2\) 0px 12px 32px 0px/);
                const inlineRow = await styles(row(list));
                assert.equal(inlineRow.display, "flex");
                assert.equal(inlineRow.radius, "10px");
                assert.equal(inlineRow.gap, "8px");
                assert.equal(inlineRow.wrap, phone ? "wrap" : "nowrap");
                assert.equal(inlineRow.align, phone ? "center" : "baseline");
                assert.equal(inlineRow.padding, phone ? "0px 12px" : "4px 8px");
                if (phone) assert.ok(inlineRow.height >= 44);
                const hint = row(list).locator(".mj_SlashPalette_argHint");
                assert.equal(await hint.isVisible(), !phone);
                const trigger = row(list).locator(".mj_SlashPalette_trigger");
                assert.equal((await styles(trigger)).fontWeight, "600");
                assert.equal((await styles(trigger)).fontSize, phone ? "13px" : "12px");
                assert.equal(await list.locator('[aria-selected="true"]').count(), 0);
                await composer.press("ArrowDown");
                assert.equal((await styles(row(list))).background, selected);
                const content = await list.getByRole("option").allTextContents();
                await page.screenshot({ path: path.join(out, `inline-${width}-${theme}.png`) });
                await composer.press("Escape");
                await list.waitFor({ state: "detached" });
                const paletteLoaded = () =>
                    page.evaluate(() =>
                        performance
                            .getEntriesByType("resource")
                            .some((entry) => /command-palette\.[^/]+\.js$/.test(entry.name)),
                    );
                assert.equal(await paletteLoaded(), false, "window palette must not be fetched before it opens");
                await Promise.all([
                    page.waitForRequest((request) => /command-palette\.[^/]+\.js$/.test(request.url())),
                    composer.press("Control+Shift+K"),
                ]);
                await field.waitFor();
                assert.equal(await field.getAttribute("placeholder"), "Type a command");
                assert.deepEqual(await modal.getByRole("option").allTextContents(), content);
                const box = await styles(modal);
                near(box.width, Math.min(870, width - 32), "window palette width");
                near(box.x, (width - box.width) / 2, "window palette centred");
                near(box.y, 860 * 0.12, "window palette top");
                near(box.height, 420, "window palette height");
                assert.equal(box.radius, "12px");
                assert.equal(box.background, surface);
                assert.match(box.shadow, /rgba\(0, 0, 0, 0.2\) 0px 8px 30px 0px/);
                // The app keeps all phone text fields at 16px to avoid Safari's focus zoom.
                assert.equal((await styles(field)).fontSize, phone ? "16px" : "14px");
                assert.equal((await styles(field)).padding, "12px 16px");
                const modalRow = await styles(row(modal));
                assert.equal(modalRow.padding, "6px 10px");
                assert.equal(modalRow.radius, "10px");
                assert.equal(modalRow.background, selected);
                assert.equal(modalRow.display, "flex");
                assert.equal(modalRow.wrap, "nowrap");
                assert.equal((await styles(row(modal).locator(".mj_SlashPalette_summary"))).overflow, "ellipsis");
                await page.screenshot({ path: path.join(out, `palette-${width}-${theme}.png`) });
                await field.fill("sta");
                assert.deepEqual(await modal.locator(".mj_SlashPalette_trigger").allTextContents(), [
                    "/start",
                    "/status",
                ]);
                await field.press("ArrowDown");
                await field.press("ArrowDown");
                await field.press("Enter");
                await modal.waitFor({ state: "detached" });
                assert.equal(await composer.inputValue(), "/status ");
                await composer.press("Control+Shift+K");
                // Tab only once the reopened palette has taken focus: a Tab sent while focus is still
                // in the composer moves through the page before the palette's trap can hold it.
                await field.waitFor();
                await page.waitForFunction(() => !!document.activeElement?.closest(".mj_CommandPalette"));
                // Like the prototype, the page behind is not dimmed; a click outside still closes it.
                assert.equal(
                    await page.evaluate(
                        () => getComputedStyle(document.querySelector(".mj_CommandPalette_scrim")).backgroundColor,
                    ),
                    "rgba(0, 0, 0, 0)",
                    "window palette must not dim the page",
                );
                // Focus stays inside the palette.
                for (let i = 0; i < 4; i += 1) await page.keyboard.press("Tab");
                assert.equal(
                    await page.evaluate(() => !!document.activeElement?.closest(".mj_CommandPalette")),
                    true,
                    "focus must stay in the window palette",
                );
                await page.mouse.click(4, 856);
                await modal.waitFor({ state: "detached" });
                await composer.press("Control+Shift+K");
                await field.fill("no-such-command");
                assert.match(await modal.getByRole("status").textContent(), /No command starts with/);
                await field.press("Escape");
                await modal.waitFor({ state: "detached" });
                assert.equal(await composer.inputValue(), "/status ");
                assert.deepEqual(errors, []);
                // The fixture's ordinary signed-in polling is blocked by the harness.
                assert.deepEqual(
                    blocked.filter(
                        (url) =>
                            !["GET https://journal.example/notify", "GET https://journal.example/coordinator"].includes(
                                url,
                            ),
                    ),
                    [],
                );
                console.log(`chat palette: ${label} passed`);
            } catch (error) {
                failures.push(`${label}: ${error.message}`);
            } finally {
                await context.close();
            }
        }
} finally {
    await browser.close();
    server.close();
}
if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
