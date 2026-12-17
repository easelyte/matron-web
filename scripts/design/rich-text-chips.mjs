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
const out = path.join(OUT, "rich-text-chips");
fs.mkdirSync(out, { recursive: true });
const failures = [];
let checked = 0;
function check(name, ok) {
    checked++;
    if (!ok) failures.push(name);
}

try {
    for (const width of [390, 1440]) {
        for (const theme of ["light", "dark"]) {
            const name = `${width}/${theme}`;
            for (const specimen of ["single", "multi"]) {
                const { page, context, errors, blocked } = await openPage(browser, {
                    viewport: { width, height: width === 390 ? 844 : 1000 },
                    theme,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&richTextChips=${specimen}&theme=${theme}`,
                });
                try {
                    const bullet = page
                        .locator('.mj_EventTile[data-layout="bubble"] .mj_Markdown li')
                        .filter({ hasText: "Fix the compat layer" });
                    await bullet.locator(".mn_ItemRef_title").waitFor();
                    const metrics = await bullet.evaluate((li) => {
                        const link = li.querySelector(".mj_TrackerLink");
                        const chip = link.querySelector(".mn_ItemRef");
                        const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
                        const brackets = [];
                        while (walker.nextNode()) {
                            const node = walker.currentNode;
                            if (link.contains(node)) continue;
                            for (const match of node.data.matchAll(/[()]/g)) {
                                const range = document.createRange();
                                range.setStart(node, match.index);
                                range.setEnd(node, match.index + 1);
                                const { top, bottom, left, right } = range.getBoundingClientRect();
                                brackets.push({ top, bottom, left, right });
                            }
                        }
                        const fragments = Array.from(chip.getClientRects(), ({ top, bottom, left, right }) => ({
                            top,
                            bottom,
                            left,
                            right,
                        }));
                        const bounds = li.getBoundingClientRect();
                        let opacity = 1;
                        for (let el = chip; el; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity);
                        return {
                            brackets,
                            fragments,
                            opacity,
                            within: fragments.every(
                                ({ left, right }) => left >= bounds.left - 1 && right <= bounds.right + 1,
                            ),
                        };
                    });
                    const [open, close] = metrics.brackets;
                    const first = metrics.fragments[0];
                    const last = metrics.fragments.at(-1);
                    const onLine = (bracket, fragment) =>
                        bracket.bottom > fragment.top && bracket.top < fragment.bottom;
                    console.log(name, specimen, JSON.stringify(metrics));
                    check(
                        `${name} brackets stay beside the first and last chip fragments`,
                        metrics.brackets.length === 2 &&
                            first &&
                            onLine(open, first) &&
                            onLine(close, last) &&
                            Math.abs(open.right - first.left) <= 1 &&
                            Math.abs(last.right - close.left) <= 1,
                    );
                    check(`${name} chip bounded and fully opaque`, metrics.within && metrics.opacity === 1);
                    const bar = page.locator(".mj_PinnedSummary_bar");
                    check(`${name} starts collapsed`, (await bar.getAttribute("aria-expanded")) === "false");
                    await bar.click();
                    const body = page.locator(".mj_PinnedSummary_body");
                    await body.waitFor();
                    const before = await body.evaluate((el) => ({
                        lists: el.querySelectorAll("li").length,
                        paragraphs: [...el.querySelectorAll("p")].map((p) => p.textContent),
                        controls: el.querySelectorAll("button, a").length,
                        text: el.textContent,
                    }));
                    console.log(name, specimen, JSON.stringify(before));
                    // Measure the old per-bullet control if present on a pre-fix build.
                    // It must not be needed in the new look.
                    const more = body.locator(".mj_PinnedSummary_more").first();
                    if (await more.count()) {
                        await more.click();
                        const joined = await more.evaluate((button) => {
                            const text = button.previousElementSibling;
                            const range = document.createRange();
                            range.selectNodeContents(text);
                            const lastLine = [...range.getClientRects()].at(-1);
                            const rect = button.getBoundingClientRect();
                            return {
                                text: button.textContent,
                                horizontalGap: rect.left - lastLine.right,
                                topDelta: rect.top - lastLine.top,
                                marginTop: getComputedStyle(button).marginTop,
                            };
                        });
                        console.log(name, "per-bullet control", JSON.stringify(joined));
                    }

                    check(
                        `${name} expanded with one disclosure`,
                        (await bar.getAttribute("aria-expanded")) === "true" && before.controls === 0,
                    );
                    if (specimen === "single") {
                        check(
                            `${name} lone bullet and prose are paragraphs`,
                            before.lists === 0 &&
                                JSON.stringify(before.paragraphs) ===
                                    JSON.stringify(["Status", "The release is ready."]),
                        );
                    } else {
                        check(
                            `${name} multi-item summary stays a list`,
                            before.lists === 2 && before.text.includes("final decision."),
                        );
                    }
                    await page.mouse.move(0, 0);
                    await page.screenshot({ path: path.join(out, `${width}-${theme}-${specimen}.png`) });
                    await bar.click();
                    check(
                        `${name} chevron collapses`,
                        (await bar.getAttribute("aria-expanded")) === "false" && (await body.count()) === 0,
                    );
                    check(
                        `${name} no page errors or unexpected external requests`,
                        !errors.length &&
                            blocked.every((req) =>
                                [
                                    "GET https://journal.example/notify",
                                    "GET https://journal.example/coordinator",
                                ].includes(req),
                            ),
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
console.log(`${checked - failures.length}/${checked} rich-text chip and summary checks passed`);
assert.equal(failures.length, 0, "rich-text chip and summary checks");
