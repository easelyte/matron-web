/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { chromium, webkit } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
try {
    for (const engine of [chromium, webkit]) {
        const browser = await engine.launch();
        try {
            for (const width of [390, 1440]) {
                for (const theme of ["light", "dark"]) {
                    const { context, page, errors, blocked } = await openPage(browser, {
                        viewport: { width, height: 844 },
                        theme,
                        now: Date.parse("2026-06-10T13:28:00Z"),
                        prepare: (page) =>
                            page.route("https://journal.example/{notify,coordinator}", (route) =>
                                route.fulfill({ status: 503 }),
                            ),
                        url: `${base}/?screen=chats&chatFix=shadows&mode=quiet&look.chats=new&look.shell=new&theme=${theme}`,
                    });
                    try {
                        const agent = page.locator(
                            '.mj_EventTile[data-self="false"] .mj_EventTile_content .mj_Markdown',
                        );
                        const own = page.locator('.mj_EventTile[data-self="true"] .mj_EventTile_line');
                        await agent.last().waitFor();
                        await own.first().waitFor();
                        assert.equal(await agent.count(), 2);

                        const metrics = await page.evaluate(() => {
                            const panel = document.querySelector(".mj_ChatView_messagePanel");
                            const room = (bubble) => {
                                const box = bubble.getBoundingClientRect();
                                const space = { left: Infinity, right: Infinity, bottom: Infinity };
                                for (let ancestor = bubble.parentElement; ancestor; ancestor = ancestor.parentElement) {
                                    const style = getComputedStyle(ancestor);
                                    const bounds = ancestor.getBoundingClientRect();
                                    const paintContained =
                                        /^(auto|hidden)$/.test(style.contentVisibility) ||
                                        /\b(paint|content|strict)\b/.test(style.contain);
                                    if (style.overflowX !== "visible" || paintContained) {
                                        space.left = Math.min(space.left, box.left - bounds.left);
                                        space.right = Math.min(space.right, bounds.right - box.right);
                                    }
                                    if (style.overflowY !== "visible" || paintContained) {
                                        space.bottom = Math.min(space.bottom, bounds.bottom - box.bottom);
                                    }
                                    if (ancestor === panel) break;
                                }
                                return { space, shadow: getComputedStyle(bubble).boxShadow };
                            };
                            return {
                                agent: Array.from(
                                    panel.querySelectorAll(
                                        '.mj_EventTile[data-self="false"] .mj_EventTile_content .mj_Markdown',
                                    ),
                                    room,
                                ),
                                own: room(panel.querySelector('.mj_EventTile[data-self="true"] .mj_EventTile_line')),
                                horizontalScroll: panel.scrollWidth - panel.clientWidth,
                                pageScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                            };
                        });
                        const label = `${engine.name()} ${width} ${theme}`;
                        console.log(label, "paint room", JSON.stringify(metrics.agent.map(({ space }) => space)));
                        for (const { space, shadow } of metrics.agent) {
                            assert.notEqual(shadow, "none", label);
                            // The 18px blur extends into the lane gutters. The nearest clip edge
                            // stays at the pane, at least one full phone gutter from the bubble.
                            assert.ok(
                                space.left >= 12 && space.right >= 12 && space.bottom >= 24,
                                `${label} agent bubble paint room ${JSON.stringify(space)}`,
                            );
                        }
                        assert.ok(metrics.own.space.right >= 12 && metrics.own.space.bottom >= 4, label);
                        assert.equal(metrics.horizontalScroll, 0, label);
                        assert.equal(metrics.pageScroll, 0, label);
                        assert.deepEqual(errors, [], label);
                        assert.deepEqual(blocked, [], label);
                    } finally {
                        await context.close();
                    }
                }
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
