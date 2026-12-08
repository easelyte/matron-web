/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Strict check: every message sits the same gap under its sender line (bubble, steps row or
// media card), sender lines share one left edge, and the pinned summary bar spans the chat pane
// rather than the centred message frame.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
let checked = 0;
const check = (name, pass) => {
    checked++;
    if (!pass) failures.push(name);
};

try {
    for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
            const name = `${width}/${theme}`;
            const viewport = { width, height: width === 390 ? 844 : 900 };
            {
                const { page, context } = await openPage(browser, {
                    viewport,
                    theme,
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&parts=steps&steps=gap&theme=${theme}`,
                });
                try {
                    await page.locator(".mn_MediaCard").waitFor();
                    const m = await page.evaluate(() =>
                        [...document.querySelectorAll(".mj_ChatView_timeline .mj_SenderName")].map((sender) => {
                            const box = sender.getBoundingClientRect();
                            const scope = sender.closest("li") ?? sender.parentElement;
                            let next = null;
                            for (const el of scope.querySelectorAll("*")) {
                                if (sender.contains(el)) continue;
                                const style = getComputedStyle(el);
                                const r = el.getBoundingClientRect();
                                const visible =
                                    style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
                                    parseFloat(style.borderTopWidth) > 0 ||
                                    el.tagName === "IMG";
                                if (visible && r.height > 10 && r.top >= box.bottom - 1 && (!next || r.top < next.top))
                                    next = { top: r.top, media: !!el.closest(".mn_MediaCard") };
                            }
                            const avatar = (sender.firstElementChild ?? sender).getBoundingClientRect();
                            return { left: avatar.left, gap: next ? next.top - box.bottom : null, media: next?.media };
                        }),
                    );
                    check(`${name} two sender lines`, m.length === 2);
                    check(`${name} one opens with media`, m.filter((s) => s.media).length === 1);
                    for (const [i, s] of m.entries())
                        check(`${name} sender ${i} gap 8px`, s.gap !== null && Math.abs(s.gap - 8) < 0.5);
                    check(
                        `${name} sender lines share a left edge`,
                        m.every((s) => Math.abs(s.left - m[0].left) < 0.5),
                    );
                } finally {
                    await context.close();
                }
            }
            // On a phone the message frame already is the whole pane.
            if (width === 1440) {
                const { page, context } = await openPage(browser, {
                    viewport,
                    theme,
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&usage=1&coordinator=1&theme=${theme}`,
                });
                try {
                    await page.locator(".mj_PinnedSummary").waitFor();
                    const m = await page.evaluate(() => {
                        const pane = document.querySelector(".mj_ChatView_body").getBoundingClientRect();
                        const bar = document.querySelector(".mj_PinnedSummary").getBoundingClientRect();
                        return { left: bar.left - pane.left, right: pane.right - bar.right };
                    });
                    check(
                        `${name} Coordinator summary spans the pane`,
                        Math.abs(m.left - 16) < 0.5 && Math.abs(m.right - 16) < 0.5,
                    );
                } finally {
                    await context.close();
                }
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}

for (const failure of failures) console.error("FAIL", failure);
console.log(`${checked - failures.length}/${checked} sender-gap and summary checks passed`);
assert.equal(failures.length, 0, "sender-gap and summary checks");
