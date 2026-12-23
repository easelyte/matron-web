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
                            const metadata = await target.locator(".mn_FyRow_metadata").boundingBox();
                            if (device === "phone") {
                                assert.ok(action.y >= metadata.y + metadata.height, "quick action below the metadata");
                            } else {
                                assert.ok(action.x >= metadata.x + metadata.width, "quick action beside the metadata");
                            }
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
    if (!before) {
        for (const width of [320, 360, 390, 400]) {
            const url = `${base}/?screen=chats&look.shell=new&look.chats=new&look.tasks=new&look.for-you=new`;
            const open = (query) =>
                openPage(browser, {
                    viewport: { width, height: 844 },
                    now,
                    theme: "light",
                    url: `${url}&${query}`,
                });
            const fy = await open("taskRows=for-you");
            try {
                const list = fy.page.getByRole("region", { name: "For you", exact: true });
                const listWidth = await list.evaluate((el) => el.clientWidth);
                for (const num of [51, 52]) {
                    const row = list.locator(`.mn_FyRow[data-num="${num}"]`);
                    const meta = await row.locator(".mn_FyRow_metadata").boundingBox();
                    const action = await row.locator(".mn_FyRow_button").boundingBox();
                    if (listWidth < 400) {
                        assert.ok(
                            action.y >= meta.y + meta.height,
                            `${width}px For you #${num}: action below metadata`,
                        );
                        near(action.x, meta.x, `${width}px For you #${num}: action aligned with metadata`);
                    } else {
                        assert.ok(
                            action.x >= meta.x + meta.width,
                            `${width}px For you #${num}: action beside metadata`,
                        );
                    }
                }
                assert.deepEqual(fy.errors, []);
            } finally {
                await fy.context.close();
            }
            const tasks = await open("tasks=1&taskRows=panel-long-box");
            try {
                const pane = tasks.page.locator(".mj_ChatTasks[data-mode]");
                for (const num of [51, 52]) {
                    const row = pane.locator(`.mn_FyRow[data-num="${num}"]`);
                    const meta = row.locator(".mn_FyRow_meta");
                    const box = meta.locator(".mn_FyRow_box");
                    assert.equal(await box.textContent(), "release engineering");
                    const bounds = await meta.boundingBox();
                    for (const selector of [
                        ".mn_FyRow_num",
                        ".mn_FyRow_box",
                        ".mn_FyRow_comments",
                        ".mn_FyRow_missionName",
                    ]) {
                        const chip = await meta.locator(selector).boundingBox();
                        assert.ok(chip.width > 0, `${width}px Tasks #${num}: ${selector} has width`);
                        assert.ok(
                            chip.x + chip.width <= bounds.x + bounds.width + 0.5,
                            `${width}px Tasks #${num}: ${selector} fits inside metadata`,
                        );
                    }
                }
                assert.deepEqual(tasks.errors, []);
            } finally {
                await tasks.context.close();
            }
            console.log(`${width}px: For you action placement matches the phone layout, and Tasks metadata fits`);
        }
    }
} finally {
    await browser.close();
    server.close();
}
