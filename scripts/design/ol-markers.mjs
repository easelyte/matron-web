/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
const shots = process.env.OL_MARKERS_SHOTS;
const phase = process.argv[2];
if (shots) {
    assert.ok(phase === "before" || phase === "after", "Specify the screenshot phase");
    fs.mkdirSync(shots, { recursive: true });
}

const failures = [];
let checked = 0;
function check(name, pass, actual) {
    checked++;
    if (!pass) failures.push(`${name} (got ${actual})`);
}

async function nativeMarkerInsets(bubble, context, page) {
    const left = (await bubble.boundingBox()).x;
    await bubble.evaluate((el) => el.setAttribute("data-measure-markers", ""));
    const cdp = await context.newCDPSession(page);
    try {
        const { root } = await cdp.send("DOM.getDocument");
        const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
            nodeId: root.nodeId,
            selector: "[data-measure-markers] ol > li",
        });
        return await Promise.all(
            nodeIds.map(async (nodeId) => {
                const { node } = await cdp.send("DOM.describeNode", { nodeId, depth: 1 });
                const marker = node.pseudoElements?.find((p) => p.pseudoType === "marker");
                const { model } = await cdp.send("DOM.getBoxModel", { backendNodeId: marker.backendNodeId });
                return model.content[0] - left;
            }),
        );
    } finally {
        await cdp.detach();
    }
}

try {
    for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
            for (const [screen, route] of [
                ["for-you", "screen=for-you&state=detail-question&look.for-you=new&look.chats=current"],
                [
                    "tracker",
                    "screen=for-you&state=detail-question&look.for-you=current&look.tasks=new&look.chats=current",
                ],
                ["chats", "screen=chats&look.chats=new"],
            ]) {
                for (const author of ["agent", "own"]) {
                    const variant = `${screen}-${author}-${width}-${theme}`;
                    const agentChat = screen === "chats" && author === "agent";
                    const { page, context, errors } = await openPage(browser, {
                        viewport: { width, height: width === 390 ? (shots ? 960 : 844) : 1000 },
                        now: Date.parse("2026-06-10T10:42:00Z"),
                        theme,
                        url: `${base}/?${route}&look.shell=new&olMarkers=${author}&theme=${theme}`,
                    });
                    try {
                        const bubble = page
                            .locator(
                                screen !== "chats"
                                    ? `${screen === "tracker" ? ".mn_ItemSkin" : ".mn_ForYou"} .mj_TrackerComment_${author === "own" ? "user" : "agent"} .mj_TrackerProse`
                                    : agentChat
                                      ? '.mj_EventTile[data-self="false"] .mj_Markdown'
                                      : '.mj_EventTile[data-self="true"] .mj_EventTile_line',
                            )
                            .filter({ hasText: "Verify sample V" });
                        await bubble.waitFor();
                        const metrics = await bubble.evaluate((root, customMarkers) => {
                            const canvas = document.createElement("canvas").getContext("2d");
                            return [...root.querySelectorAll("ol")].map((list) => {
                                const items = [...list.children];
                                const css = getComputedStyle(list);
                                const marker = getComputedStyle(items[0], customMarkers ? "::before" : "::marker");
                                canvas.font = `${marker.fontWeight} ${marker.fontSize} ${marker.fontFamily}`;
                                const widths = customMarkers
                                    ? items.map((_, i) => canvas.measureText(`${list.start + i}.`).width)
                                    : [];
                                const padding = parseFloat(
                                    customMarkers ? getComputedStyle(items[0]).paddingLeft : css.paddingLeft,
                                );
                                return {
                                    count: items.length,
                                    start: list.start,
                                    padding,
                                    gap: customMarkers ? padding - Math.max(...widths) : null,
                                };
                            });
                        }, agentChat);
                        check(
                            `${variant} list fixture`,
                            metrics.map(({ start, count }) => `${start}×${count}`).join() === "1×1,1×22,98×4",
                            JSON.stringify(metrics),
                        );
                        const [short, ...long] = metrics;
                        check(`${variant} single-digit inset`, short.padding === (agentChat ? 14 : 16), short.padding);
                        const insets = agentChat ? [] : await nativeMarkerInsets(bubble, context, page);
                        let offset = short.count;
                        for (const list of long) {
                            if (agentChat) {
                                check(
                                    `${variant} start ${list.start}, ${list.count} items marker gap`,
                                    list.gap >= 3,
                                    list.gap,
                                );
                            } else {
                                const inset = Math.min(...insets.slice(offset, offset + list.count));
                                check(
                                    `${variant} start ${list.start}, ${list.count} items marker breathing room`,
                                    Math.abs(inset - insets[0]) <= 2,
                                    `${inset}px vs ${insets[0]}px for a single digit`,
                                );
                                offset += list.count;
                            }
                        }
                        check(`${variant} page errors`, !errors.length, errors);
                        if (shots) {
                            await page.waitForFunction(
                                (el) => {
                                    el.scrollIntoView({ block: "start", behavior: "instant" });
                                    const last = el.querySelector("ol:last-of-type > li:last-child");
                                    const { left, width, top, height } = last.getBoundingClientRect();
                                    return last.contains(document.elementFromPoint(left + width / 2, top + height / 2));
                                },
                                await bubble.elementHandle(),
                            );
                            await page.screenshot({
                                clip: await bubble.boundingBox(),
                                path: path.join(shots, `ol-markers-${phase}-${variant}.png`),
                            });
                        }
                    } finally {
                        await context.close();
                    }
                }
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}

for (const failure of failures) console.error("FAIL", failure);
console.log(`${checked - failures.length}/${checked} ordered-list design checks passed`);
assert.equal(failures.length, 0, "ordered-list design checks");
