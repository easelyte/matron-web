/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Option B, measured in proposal v3 #widths=b, syschat=1, rt=1 and chat=ch7.
// At 1440 the pane is 923px: system [41.5,881.5], agent [70.5,870.5],
// table [80.5,860.5], composer [70.5,881.5]. Short text retains intrinsic
// width. At 1000 and 390 the decision is to preserve today's app geometry
// (the prototype studies do not change narrow layouts); freeze those actual
// app edges rather than importing unrelated prototype gutter differences.
// Prototype narrow system/agent/table/composer edges:
// 1000: [14,469] / [43,469] / [53,459] / [43,469].
// 390: [14,376] / [43,376] / [53,366] / [16,374].
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const widths = {
    1440: {
        system: [41.5, 881.5],
        nudge: [41.5, 881.5],
        card: [70.5, 870.5],
        reply: [70.5, 870.5],
        agent: [70.5, 870.5],
        table: [80.5, 860.5],
        own: [524.5, 881.5],
        composer: [70.5, 881.5],
        stop: [835.5, 871.5],
        activity: [81.5, 167.5],
    },
    1000: {
        system: [10, 473],
        nudge: [12, 471],
        card: [41, 471],
        reply: [41, 436.59375],
        agent: [41, 410.796875],
        table: [51, 400.796875],
        own: [116, 473],
        composer: [8, 475],
        stop: [429, 465],
        activity: [19, 105],
    },
    390: {
        system: [10, 380],
        nudge: [12, 378],
        card: [41, 378],
        reply: [41, 351.03125],
        agent: [41, 330.8125],
        table: [51, 320.8125],
        own: [61.8125, 380],
        composer: [16, 374],
        stop: [328, 364],
        activity: [29, 115],
    },
};
const cases = [
    ["quiet=1", { system: ".mj_SystemGroup", routine: ".mj_SystemCard" }],
    ["parts=cards", { card: ".mj_SystemCard", reply: ".mj_AskCard", item: ".mj_ItemEmbed" }],
    ["richText=1", { agent: ".mj_AgentTurn_blocks > .mj_TurnBlock > .mj_Markdown", table: ".mn_MarkdownTable" }],
    [
        "parts=timeline",
        {
            own: '.mj_EventTile[data-self="true"] .mj_EventTile_line',
            tool: ".mj_TurnCard",
            nudge: ".mj_CompactNudge",
            composer: ".mj_Composer_wrapper",
            stop: ".mj_StopTurn",
            activity: ".mj_TypingIndicator",
        },
    ],
];
const { server, base } = await serve();
const browser = await chromium.launch();
let failures = 0;
const shots = process.env.WIDTHS_SHOTS;
try {
    for (const width of [1440, 1000, 390]) {
        for (const [fixture, selectors] of cases) {
            const { page, context } = await openPage(browser, {
                viewport: { width, height: 1000 },
                theme: "light",
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${width === 390 ? "iphone" : "web"}&${fixture}`,
            });
            try {
                await page.locator(".mj_ChatView_messageList").waitFor();
                await page.evaluate(() => document.fonts.ready);
                for (const [lane, selector] of Object.entries(selectors)) {
                    const el = page.locator(selector).first();
                    await el.waitFor();
                    const actual = await el.evaluate((node) => {
                        const pane = node.closest(".mj_ChatView_body").getBoundingClientRect();
                        const box = node.getBoundingClientRect();
                        return [box.left - pane.left, box.right - pane.left];
                    });
                    const expected =
                        widths[width][
                            lane === "tool" ? "card" : lane === "item" ? "reply" : lane === "routine" ? "system" : lane
                        ];
                    const pass = actual.every((edge, i) => Math.abs(edge - expected[i]) <= 1);
                    console.log(`${pass ? "PASS" : "FAIL"} ${width} ${lane}: ${actual} expected ${expected}`);
                    if (!pass) failures++;
                    if (lane === "table") {
                        const closed = await el.evaluate((node) => {
                            const style = getComputedStyle(node);
                            return ["Top", "Right", "Bottom", "Left"].every(
                                (side) =>
                                    parseFloat(style[`border${side}Width`]) > 0 &&
                                    style[`border${side}Style`] !== "none",
                            );
                        });
                        if (!closed) {
                            console.log(`FAIL ${width} table frame not closed`);
                            failures++;
                        }
                    }
                }
                if (fixture === "parts=timeline" && width === 1440) {
                    const own = page.locator(selectors.own).first();
                    const capped = await own.evaluate((node) => {
                        // A long message must hit the 520px cap, not the intrinsic short text width.
                        node.querySelector(".mj_EventTile_content").textContent = "A long user message. ".repeat(100);
                        const box = node.getBoundingClientRect();
                        const pane = node.closest(".mj_ChatView_body").getBoundingClientRect();
                        return [box.left - pane.left, box.right - pane.left];
                    });
                    const expected = [361.5, 881.5];
                    if (capped.some((edge, i) => Math.abs(edge - expected[i]) > 1)) {
                        console.log(`FAIL ${width} own cap: ${capped} expected ${expected}`);
                        failures++;
                    }
                }
            } finally {
                await context.close();
            }
        }
        const { page: jumping, context: jumpingContext } = await openPage(browser, {
            viewport: { width, height: 844 },
            theme: "light",
            now: Date.parse("2026-06-10T10:42:00Z"),
            url: `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${width === 390 ? "iphone" : "web"}&long=1&status=1`,
        });
        try {
            const panel = jumping.locator(".mj_ChatView_messagePanel");
            await panel.waitFor();
            await panel.evaluate((node) => {
                node.scrollTop = node.scrollHeight;
            });
            await jumping.waitForTimeout(300);
            await panel.evaluate((node) => {
                node.scrollTop = 0;
            });
            const jump = jumping.locator(".mj_JumpToBottom");
            await jump.waitFor();
            const actual = await jump.evaluate((node) => {
                const r = node.getBoundingClientRect();
                const left = node.closest(".mj_ChatView_body").getBoundingClientRect().left;
                return [r.left - left, r.right - left];
            });
            // With Stop present, the 36px jump circle is 8px to its left.
            const right = widths[width].stop[0] - 8;
            const expected = [right - 36, right];
            if (actual.some((edge, i) => Math.abs(edge - expected[i]) > 1)) {
                console.log(`FAIL ${width} jump: ${actual} expected ${expected}`);
                failures++;
            }
        } finally {
            await jumpingContext.close();
        }
        if (shots) {
            const { page, context } = await openPage(browser, {
                viewport: { width, height: width === 390 ? 844 : 1000 },
                theme: "light",
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${width === 390 ? "iphone" : "web"}&parts=widths`,
            });
            await page.locator(".mn_MarkdownTable").first().waitFor();
            fs.mkdirSync(shots, { recursive: true });
            await page.locator(".mn_MarkdownTable").first().scrollIntoViewIfNeeded();
            await page.screenshot({ path: path.join(shots, `${width}-light-table.png`) });
            await page.locator(".mj_AskCard").first().scrollIntoViewIfNeeded();
            await page.screenshot({ path: path.join(shots, `${width}-light-cards.png`) });
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`Chat widths: ${failures} differences`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
