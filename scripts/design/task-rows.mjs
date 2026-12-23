/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const before = process.argv.includes("--before");
const capture = before || process.argv.includes("--capture");
const now = Date.parse("2026-06-10T10:42:00Z");
const { server, base } = await serve();
const browser = await chromium.launch();

const near = (a, b, label) => assert.ok(Math.abs(a - b) <= 0.5, `${label}: ${a} vs ${b}`);

function metrics(row) {
    return row.evaluate((node) => {
        const { top, left, height } = node.getBoundingClientRect();
        const lines = ["title", "time", "summary", "meta", "num", "box", "comments", "missionName"];
        return {
            height,
            ...Object.fromEntries(
                lines.flatMap((name) => {
                    const el = node.querySelector(`.mn_FyRow_${name}`);
                    if (!el) return [];
                    const { x, y, height } = el.getBoundingClientRect();
                    const css = getComputedStyle(el);
                    return [
                        [`${name}Top`, y - top],
                        [`${name}Height`, height],
                        [`${name}Size`, parseFloat(css.fontSize)],
                        [`${name}Weight`, Number(css.fontWeight)],
                        ...(["title", "summary", "meta"].includes(name) ? [[`${name}Left`, x - left]] : []),
                    ];
                }),
            ),
        };
    });
}

try {
    if (capture) await fs.mkdir(OUT, { recursive: true });
    for (const [width, device] of [
        [390, "phone"],
        [1280, "desktop"],
    ]) {
        for (const theme of before ? ["light"] : ["light", "dark"]) {
            const url = `${base}/?screen=chats&look.shell=new&look.chats=new&look.tasks=new&look.for-you=new&theme=${theme}`;
            const open = (query) =>
                openPage(browser, {
                    viewport: { width, height: width === 390 ? 844 : 900 },
                    now,
                    theme,
                    url: `${url}&${query}`,
                });
            const tasks = await open("tasks=1&taskRows=panel");
            try {
                const pane = tasks.page.locator(".mj_ChatTasks[data-mode]");
                if (width === 1280) {
                    const grip = pane.getByRole("separator", { name: "Resize Tasks sidebar" });
                    await grip.press("End");
                    await pane.locator('[aria-valuenow="320"]').waitFor();
                    await pane.locator(".mj_ChatTasks_title").click();
                }
                if (before)
                    await pane
                        .locator(".mj_TrackerItemRow")
                        .filter({ hasText: "Publish the example checklist" })
                        .waitFor();
                else await pane.locator(".mn_FyRow[data-num='55']").waitFor();
                if (capture && theme === "light") {
                    await pane.screenshot({ path: path.join(OUT, `${before ? "before" : "after"}-${device}.png`) });
                }
                if (before) continue;

                const fy = await open("taskRows=for-you");
                try {
                    const panelWidth = (await pane.boundingBox()).width;
                    near(panelWidth, width === 390 ? 390 : 320, "task panel width");
                    const list = fy.page.getByRole("region", { name: "For you", exact: true });
                    for (const num of [51, 52, 53]) {
                        const rowSelector = `.mn_FyRow[data-num="${num}"]`;
                        const target = pane.locator(rowSelector);
                        const reference = list.locator(rowSelector);
                        const actual = await metrics(target);
                        const expected = await metrics(reference);
                        assert.deepEqual(Object.keys(actual), Object.keys(expected));
                        for (const key of Object.keys(actual))
                            near(actual[key], expected[key], `${width} ${theme} #${num} ${key}`);
                        const label = num === 51 ? "Approve" : num === 52 ? "Seen" : null;
                        if (label) {
                            const button = target.getByRole("button", { name: `${label}, number ${num}` });
                            const action = await button.boundingBox();
                            const summary = await target.locator(".mn_FyRow_summary").boundingBox();
                            assert.ok(
                                action.x >= summary.x + summary.width,
                                "quick action to the right of the preview",
                            );
                        }
                    }
                    const title = pane.locator(".mn_FyRow[data-num='53'] .mn_FyRow_title");
                    assert.ok(
                        await title.evaluate(
                            (el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis",
                        ),
                    );
                    assert.equal(await pane.locator(".mn_FyRow img, .mj_TrackerItemRow_thumb").count(), 0);
                    assert.equal(
                        await pane.locator(".mn_FyRow[data-num='54'] .mn_FyRow_status").textContent(),
                        "With the agent",
                    );
                    assert.equal(await pane.locator(".mn_FyRow[data-num='55'].mn_FyRow_muted").count(), 1);
                    assert.deepEqual(tasks.errors, []);
                    assert.deepEqual(fy.errors, []);
                    console.log(`${width}px ${theme}: approval, notice and question match For you`);
                } finally {
                    await fy.context.close();
                }
            } finally {
                await tasks.context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
