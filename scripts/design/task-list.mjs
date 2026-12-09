/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
const out = path.join(OUT, "task-list");
fs.mkdirSync(out, { recursive: true });
try {
    for (const width of [390, 1440]) {
        for (const [surface, query, selector] of [
            ["agent", "screen=chats", '.mj_EventTile[data-self="false"] .mj_Markdown'],
            ["user", "screen=chats", '.mj_EventTile[data-self="true"] .mj_Markdown'],
            ["subchat", "screen=chats&subchat=1", ".mj_SubChatPane .mj_Markdown"],
            ["reply", "screen=chats&replyCards=long", ".mj_ReplyCard .mj_TrackerProse"],
            ["item", "screen=chats&itemPanel=1", ".mn_ItemPreview .mj_TrackerItemBody"],
            ["detail", "screen=for-you&state=detail-question&look.for-you=new", ".mj_TrackerItemBody"],
            ["memory", "screen=memories", ".mn_MemView_body"],
        ]) {
            const { page, context } = await openPage(browser, {
                viewport: { width, height: width === 390 ? 844 : 900 },
                theme: "light",
                url: `${base}/?${query}&taskBox=1&look.chats=new&look.memories=new&look.shell=new&theme=light`,
            });
            try {
                if (surface === "item") await page.locator('a[href="matron://item/41"]').first().click();
                if (surface === "memory")
                    await page
                        .getByText("Alice prefers short replies with the answer first", { exact: true })
                        .first()
                        .click();
                if (surface === "reply") {
                    const expand = page.getByRole("button", { name: "more", exact: true }).first();
                    if (await expand.isVisible()) await expand.click();
                }
                const prose = page
                    .locator(selector)
                    .filter({ has: page.locator(".task-list-item") })
                    .first();
                await prose.waitFor();
                const metrics = await prose.evaluate((root) => {
                    const r = root.getBoundingClientRect();
                    const s = getComputedStyle(root);
                    const left = r.left + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth);
                    const right = r.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth);
                    const top = r.top + parseFloat(s.paddingTop) + parseFloat(s.borderTopWidth);
                    const bottom = r.bottom - parseFloat(s.paddingBottom) - parseFloat(s.borderBottomWidth);
                    return [...root.querySelectorAll(".task-list-item")].map((item) => {
                        const box = item.querySelector("input").getBoundingClientRect();
                        let clip = item.parentElement;
                        while (clip && getComputedStyle(clip).overflowX === "visible") clip = clip.parentElement;
                        const clipRect = clip?.getBoundingClientRect();
                        const inside =
                            box.left >= left - 0.5 &&
                            box.right <= right + 0.5 &&
                            box.top >= top - 0.5 &&
                            box.bottom <= bottom + 0.5 &&
                            (!clipRect || (box.left >= clipRect.left - 0.5 && box.right <= clipRect.right + 0.5));
                        const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
                        const lines = new Map();
                        while (walker.nextNode()) {
                            const node = walker.currentNode;
                            for (let i = 0; i < node.length; i++) {
                                if (/\s/.test(node.textContent[i])) continue;
                                const range = document.createRange();
                                range.setStart(node, i);
                                range.setEnd(node, i + 1);
                                const rect = range.getBoundingClientRect();
                                if (rect.width)
                                    lines.set(rect.top, Math.min(lines.get(rect.top) ?? Infinity, rect.left));
                            }
                        }
                        const starts = [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, x]) => x);
                        return {
                            left,
                            right,
                            box: box.left,
                            size: [box.width, box.height],
                            gap: starts[0] - box.right,
                            inside,
                            starts,
                        };
                    });
                });
                const name = `${width}/${surface}`;
                console.log(name, JSON.stringify(metrics));
                const near = (a, b) => Math.abs(a - b) <= 0.5;
                if (metrics.length !== 3 || !metrics.every((m) => near(m.box, m.left) && m.inside))
                    failures.push(name + " box edge/containment");
                if (!metrics.every((m) => m.size.every((d) => near(d, 13)) && near(m.gap, 10)))
                    failures.push(name + " box size/gap");
                if (
                    !metrics.some((m) => m.starts.length > 1) ||
                    !metrics.every((m) => m.starts.every((x) => near(x, m.starts[0])) && m.starts[0] > m.box)
                )
                    failures.push(name + " wrapped text");
                if (width === 390 && surface === "agent") {
                    await prose.scrollIntoViewIfNeeded();
                    await prose.screenshot({ path: path.join(out, "390-light.png") });
                }
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
assert.deepEqual(failures, [], "task-list geometry");
