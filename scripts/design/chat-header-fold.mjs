/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The reference chat's action fold, including the live overflow menu.
 * Desktop: prototype r23a.js, measured at header widths 606/570/534, less the
 * 1px the 6px status dot token saves over the prototype's 7px dot.
 * Phone: the prototype draws 36px cells, but only at its fully folded stage;
 * extend its measured 16px clearance rule to the phone's shorter meta line.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const strict = process.argv.includes("--strict");
const shots = process.env.FOLD_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
let checked = 0;

const buttons = [
    "Search in chat",
    "Tasks and decisions",
    "Media, files and links",
    "Compact conversation",
    "2 agent chat rooms",
    "Conversation actions",
];
const foldOrder = [buttons[4], buttons[3], buttons[2]];

function check(name, actual, expected) {
    checked++;
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        failures.push(`${name}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
}

try {
    for (const theme of ["light", "dark"]) {
        for (const phone of [false, true]) {
            // The prototype drew a 7px box dot; the shared dot token is 6px, so every
            // fold happens 1px later than the prototype's measured edges.
            const edges = phone ? [568, 532, 496] : [605, 569, 533];
            const widths = phone
                ? [599, ...edges.flatMap((edge) => [edge, edge - 1]), 450, 390]
                : [650, ...edges.flatMap((edge) => [edge, edge - 1]), 483];
            const viewportWidth = (width) => width + (phone ? 0 : 517);
            const { page, context } = await openPage(browser, {
                viewport: { width: viewportWidth(widths[0]), height: 860 },
                now: Date.parse("2026-06-10T10:42:00Z"),
                theme,
                url:
                    base + "/?screen=chats&look.chats=new&look.shell=new&status=1&usage=1&title=short&header=reference",
            });
            const header = page.locator(".mj_ChatHeader");
            const trigger = header.getByRole("button", { name: "Conversation actions" });
            // Phone conversation menus are direct body children; desktop menus
            // remain anchored inside the header. Keep checking the live menu.
            const menu = phone
                ? page.locator("body > .mj_ConversationMenu.mj_HeaderMenu_portal")
                : header.locator(".mj_ConversationMenu");
            // Leave the menu open between widths where possible; at small widths
            // it can dismiss when the focused entry disappears or the shell reflows.
            await trigger.click();
            for (const width of [...widths, ...widths.slice().reverse()]) {
                await page.setViewportSize({ width: viewportWidth(width), height: 860 });
                // Allow the pane and existing header ResizeObservers to settle.
                await page.evaluate(async () => {
                    for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
                });
                const name = `${theme} ${phone ? "phone" : "desktop"} ${width}`;
                const folded = foldOrder.filter((_, i) => width < edges[i]);
                const bar = buttons.filter((button) => !folded.includes(button));
                if (!phone) bar.splice(1, 0, "Usage details");
                // Wait for the rendered bar to settle, then check even if it never
                // reaches the expected state (a regression must fail, not throw).
                await page
                    .waitForFunction(
                        (expected) => {
                            const actual = [
                                ...document.querySelectorAll(
                                    ".mj_ChatHeader .mj_HeaderControls :is(.mj_IconButton, .mj_CompactButton)",
                                ),
                            ]
                                .filter((button) => button.getBoundingClientRect().width > 0)
                                .map((button) => button.getAttribute("aria-label"));
                            return JSON.stringify(actual) === JSON.stringify(expected);
                        },
                        bar,
                        { timeout: 3000 },
                    )
                    .catch(() => {});
                if (!(await menu.isVisible())) await trigger.click();
                const visible = await header
                    .locator(".mj_HeaderControls :is(.mj_IconButton, .mj_CompactButton):visible")
                    .evaluateAll((elements) => elements.map((element) => element.getAttribute("aria-label")));
                check(name + " header width", Math.round((await header.boundingBox()).width), width);
                check(name + " bar", visible, bar);
                const labels = phone
                    ? ["Rooms · 2", "Compact context", "Media"]
                    : ["Rooms · 2", "Compact context", "Media, files & links"];
                const items = await menu.locator('[role="menuitem"]:visible').allTextContents();
                const actions = items.map((text) => text.trim()).filter((text) => labels.includes(text));
                // Phone keeps its existing Media/Usage/Compact menu order.
                const expected = labels.filter((_, i) => folded.includes(foldOrder[i]));
                if (phone && expected.includes(labels[1]) && expected.includes(labels[2]))
                    [expected[1], expected[2]] = [expected[2], expected[1]];
                check(name + " menu", actions, expected);
                if (phone) check(name + " usage", items.filter((text) => text.trim() === "Usage").length, 1);
                if (shots && theme === "light" && phone) {
                    await menu.screenshot({ path: join(shots, `after-menu-${width}.png`) });
                    await trigger.click();
                    await page.mouse.move(0, 0);
                    await header.screenshot({ path: join(shots, `after-${width}.png`) });
                    await trigger.click();
                }
            }
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}

for (const failure of failures) console.log(failure);
console.log(`chat-header-fold: ${checked - failures.length}/${checked} checks pass`);
if (strict && failures.length) process.exitCode = 1;
