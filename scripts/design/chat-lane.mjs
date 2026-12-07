/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
let failures = 0,
    checks = 0;
// Use an exact pane width at the breakpoint; 881px of viewport would instead
// include the rail and chat list. A tall viewport mounts the whole virtualized fixture.
const shots = process.env.LANE_SHOTS;
const narrow = {};
try {
    for (const theme of ["light", "dark"]) {
        for (const width of [1440, 1920, 1280, 881, 880, 390]) {
            const { page, context } = await openPage(browser, {
                viewport: { width: width === 881 || width === 880 ? 1440 : width, height: 6000 },
                theme,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${width === 390 ? "iphone" : "web"}&parts=lane`,
            });
            try {
                await page.locator(".mj_ChatView_messageList").waitFor();
                await page.evaluate(() => document.fonts.ready);
                if (width === 881 || width === 880) {
                    await page.evaluate((w) => {
                        const pane = document.querySelector(".mj_ChatView_body");
                        pane.style.width = w + "px";
                        pane.style.flex = "none";
                    }, width);
                }
                const result = await page.evaluate(() => {
                    const pane = document.querySelector(".mj_ChatView_body").getBoundingClientRect();
                    const rect = (n) => {
                        const r = n.getBoundingClientRect();
                        return [r.left - pane.left, r.right - pane.left, r.width];
                    };
                    const get = (s) => [...document.querySelectorAll(s)].map(rect);
                    const selectors = {
                        system: ".mj_EventTile_systemNotice .mj_EventTile_line",
                        tool: ".mj_TurnCard",
                        cards: ".mj_PromptCard, .mj_ItemEmbed, .mn_SharingCard, .mj_SystemCard",
                        agent: ".mj_AgentTurn_blocks > .mj_TurnBlock > .mj_Markdown",
                        own: '.mj_EventTile[data-self="true"] .mj_EventTile_line',
                        composer: ".mj_Composer_wrapper",
                    };
                    const geometry = Object.fromEntries(Object.entries(selectors).map(([k, s]) => [k, get(s)]));
                    const prose = [
                        ...document.querySelectorAll(
                            ".mj_EventTile[data-self=false] .mj_Markdown :is(p,li,blockquote,h1,h2,h3,h4,h5,h6), .mj_ReplyCard_body .mj_TrackerProse p",
                        ),
                    ].map((n) => {
                        const probe = document.createElement("span");
                        probe.style.cssText = "position:absolute;width:76ch;padding:0;border:0";
                        n.append(probe);
                        const cap = probe.getBoundingClientRect().width;
                        probe.remove();
                        return [rect(n)[2], cap, n.textContent.length];
                    });
                    const tables = [...document.querySelectorAll(".mn_MarkdownTable")].map((n) => {
                        const table = n.querySelector("table");
                        const style = getComputedStyle(n);
                        const root = n.closest(".mj_Markdown");
                        const rootStyle = getComputedStyle(root);
                        const available =
                            root.clientWidth - parseFloat(rootStyle.paddingLeft) - parseFloat(rootStyle.paddingRight);
                        const clone = table.cloneNode(true);
                        clone.style.cssText = "position:absolute;width:max-content;max-width:none;visibility:hidden";
                        n.append(clone);
                        const content =
                            clone.getBoundingClientRect().width +
                            parseFloat(style.borderLeftWidth) +
                            parseFloat(style.borderRightWidth);
                        clone.remove();
                        n.scrollLeft = 100000;
                        const scrolled = n.scrollLeft;
                        n.scrollLeft = 0;
                        return {
                            available,
                            content,
                            scrolled,
                            box: rect(n),
                            client: n.clientWidth,
                            scroll: n.scrollWidth,
                            closed: ["Top", "Right", "Bottom", "Left"].every(
                                (s) => parseFloat(style["border" + s + "Width"]) > 0,
                            ),
                        };
                    });
                    const buttons = [
                        ...document.querySelectorAll(
                            ":is(.mj_PromptCard_permission,.mj_PromptCard_chat,.mj_PromptCard_spawn,.mj_SystemCard) .mj_PromptOptions, .mn_SharingActions",
                        ),
                    ].map((n) => {
                        const b = [...n.querySelectorAll("button")].map(rect);
                        return { b, right: rect(n)[1] - parseFloat(getComputedStyle(n).paddingRight) };
                    });
                    return {
                        width: pane.width,
                        geometry,
                        prose,
                        tables,
                        buttons,
                        code: [...document.querySelectorAll(".mj_EventTile[data-self=false] .mj_Markdown pre")].map(
                            (n) => {
                                const root = n.closest(".mj_Markdown");
                                const style = getComputedStyle(root);
                                return [
                                    rect(n)[2],
                                    root.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
                                ];
                            },
                        ),
                    };
                });
                const check = (name, pass, actual) => {
                    checks++;
                    if (!pass) {
                        failures++;
                        console.log("FAIL", theme, width, name, JSON.stringify(actual));
                    }
                };
                const near = (a, b) => Math.abs(a - b) <= 1;
                const wide = result.width > 880;
                if (wide) {
                    for (const [name, boxes] of Object.entries(result.geometry)) {
                        check(name + " present", boxes.length > 0, boxes);
                        for (const box of boxes)
                            check(
                                name,
                                near(box[1], result.width - 14) && (name === "own" ? box[2] <= 521 : near(box[0], 14)),
                                box,
                            );
                    }
                    check("prose present", result.prose.length > 0, result.prose);
                    for (const p of result.prose) check("prose cap", p[0] <= p[1] + 1, p);
                    if (width === 1920)
                        check(
                            "long prose reaches cap",
                            result.prose.some((p) => p[2] > 500 && near(p[0], p[1])),
                            result.prose,
                        );
                    for (const t of result.tables)
                        check(
                            "closed table",
                            t.closed &&
                                t.box[2] <= result.width - 28 &&
                                near(t.box[2], Math.min(t.content, t.available)) &&
                                near(t.scrolled, t.scroll - t.client),
                            t,
                        );
                    check("tables present", result.tables.length >= 2, result.tables);
                    check(
                        "compact table hugs content",
                        result.tables.some((t) => t.box[2] < t.available - 1 && t.scrolled === 0),
                        result.tables,
                    );
                    if (width === 881)
                        check(
                            "wide table scrolls",
                            result.tables.some((t) => t.scrolled > 1),
                            result.tables,
                        );
                    check("code present", result.code.length > 0, result.code);
                    for (const c of result.code) check("code fills message body", near(c[0], c[1]), c);
                } else {
                    narrow[theme + "-" + width] = result.geometry;
                }
                for (const { b, right } of result.buttons)
                    if (b.length === 2)
                        check("button pair", near(b[1][0] - b[0][1], 8) && near(b[1][1], right), { b, right });
                check("button groups present", result.buttons.length >= 3, result.buttons);
                if (shots && theme === "light" && [1440, 1920, 390].includes(width)) {
                    fs.mkdirSync(shots, { recursive: true });
                    // The tall measurement viewport mounts the entire transcript. Save one overview
                    // per size, then ordinary-height screenshots of the key specimens.
                    await page.screenshot({ path: path.join(shots, `${width}-light-overview.png`) });
                    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
                    for (const [name, selector] of [
                        ["prose", ".mn_MarkdownTable"],
                        ["cards", ".mn_SharingCard"],
                        ["reply", ".mj_ReplyCard"],
                    ]) {
                        const el = page.locator(selector).first();
                        await page.locator(".mj_ChatView_messagePanel").evaluate((n, name) => {
                            n.scrollTop = name === "cards" ? 0 : n.scrollHeight;
                        }, name);
                        await page.waitForTimeout(200);
                        if (await el.count()) {
                            await el.scrollIntoViewIfNeeded();
                            await page.screenshot({ path: path.join(shots, `${width}-light-${name}.png`) });
                        }
                    }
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
// Narrow geometry was recorded on fork/main (96f6f2d) with this same fixture.
if (process.env.LANE_RECORD) fs.writeFileSync(process.env.LANE_RECORD, JSON.stringify(narrow, null, 2));
else {
    const reference = JSON.parse(fs.readFileSync(new URL("./chat-lane-narrow.json", import.meta.url)));
    for (const [key, geometry] of Object.entries(narrow))
        for (const [name, boxes] of Object.entries(geometry)) {
            checks++;
            if (
                boxes.length !== reference[key][name].length ||
                boxes.some((b, i) => b.some((v, j) => Math.abs(v - reference[key][name][i][j]) > 1))
            ) {
                console.log("FAIL narrow baseline", key, name);
                failures++;
            }
        }
}
console.log(`Chat lane: ${checks - failures}/${checks} passed; ${failures} differences`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
