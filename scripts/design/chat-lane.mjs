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
                            ".mj_EventTile[data-self=false] .mj_Markdown p, .mj_ReplyCard_body .mj_TrackerProse p",
                        ),
                    ].map((n) => {
                        const probe = document.createElement("span");
                        probe.style.cssText = "position:absolute;width:76ch;padding:0;border:0";
                        n.append(probe);
                        const cap = probe.getBoundingClientRect().width;
                        probe.remove();
                        return [rect(n)[2], Math.min(cap, 608), n.textContent.length];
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
                        clone.style.width = "min-content";
                        const minimum = clone.getBoundingClientRect().width;
                        clone.remove();
                        const cell = table.querySelector("th:nth-child(2)");
                        const cellStyle = getComputedStyle(cell);
                        const probe = document.createElement("span");
                        probe.style.cssText = "position:absolute;width:1ch";
                        cell.append(probe);
                        const ch = probe.getBoundingClientRect().width;
                        probe.remove();
                        n.scrollLeft = 100000;
                        const scrolled = n.scrollLeft;
                        n.scrollLeft = 0;
                        return {
                            available,
                            content,
                            minimum,
                            inner: rect(table)[2],
                            cellMin: parseFloat(cellStyle.minWidth),
                            cellMax: parseFloat(cellStyle.maxWidth),
                            cellCh: ch,
                            firstNoWrap: getComputedStyle(table.querySelector("th")).whiteSpace === "nowrap",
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
                        const style = getComputedStyle(n);
                        const box = rect(n);
                        const card = n.closest(".mj_SystemCard, .mj_PromptCard, .mn_SharingCard");
                        return {
                            b,
                            right: box[1] - parseFloat(style.paddingRight),
                            left: box[0] + parseFloat(style.paddingLeft),
                            sharing: !!n.closest(".mn_SharingCard"),
                            spawn: !!n.closest(".mj_SystemCard_spawn, .mj_PromptCard_spawn"),
                            system: !!n.closest(".mj_SystemCard"),
                            card: card && rect(card),
                        };
                    });
                    return {
                        width: pane.width,
                        geometry,
                        prose,
                        agentText: get(
                            '.mj_EventTile[data-self="false"] :is(.mj_TurnBlock, .mj_EventTile_content, .mj_EventTile_content > .markdown-body) > .mj_Markdown',
                        ),
                        paragraphs: get(
                            '.mj_EventTile[data-self="false"] :is(.mj_TurnBlock, .mj_EventTile_content, .mj_EventTile_content > .markdown-body) > .mj_Markdown > p',
                        ),
                        textBlocks: get(
                            '.mj_EventTile[data-self="false"] .mj_Markdown > :is(h1,h2,h3,h4,h5,h6,blockquote)',
                        ),
                        replies: get(".mj_ReplyCard_body .mj_TrackerProse"),
                        replyCards: get(".mj_ReplyCard"),
                        tables,
                        buttons,
                        code: [...document.querySelectorAll(".mj_EventTile[data-self=false] .mj_Markdown pre")].map(
                            (n) => {
                                const root = n.closest(".mj_Markdown");
                                const style = getComputedStyle(root);
                                return [
                                    rect(n),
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
                                near(box[1], result.width - 14) &&
                                    (name === "own" ? box[2] <= 521 : near(box[0], name === "agent" ? 43 : 14)),
                                box,
                            );
                    }
                    // Both grouped and standalone bubbles use the approved 29px author indent
                    // and 10px text padding; the shared bubble style does not alter the lane.
                    check("agent text present", result.agentText.length >= 3, result.agentText);
                    for (const b of result.agentText)
                        check("agent inner lane", near(b[0], 43) && near(b[1], result.width - 14), b);
                    for (const b of result.paragraphs)
                        check("paragraph inset and cap", near(b[0], 53) && b[2] <= 609, b);
                    check(
                        "own reaches cap",
                        result.geometry.own.some((b) => near(b[2], 520)),
                        result.geometry.own,
                    );
                    check("text blocks present", result.textBlocks.length > 0, result.textBlocks);
                    for (const b of result.textBlocks)
                        check(
                            "non-paragraph blocks fill text lane",
                            near(b[0], 53) && near(b[1], result.width - 24),
                            b,
                        );
                    check("reply present", result.replies.length > 0, result.replies);
                    for (const b of result.replies) check("reply comment cap", near(b[0], 25) && near(b[2], 608), b);
                    for (const b of result.replyCards)
                        check("reply card lane", near(b[0], 14) && near(b[1], result.width - 14), b);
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
                                near(t.box[0], 53) &&
                                t.box[2] <= result.width - 77 &&
                                near(t.box[2], Math.min(t.content, t.available)) &&
                                near(t.scrolled, t.scroll - t.client) &&
                                near(t.inner, Math.max(t.minimum, Math.min(t.content - 2, t.client))) &&
                                near(t.cellMin, 5 * t.cellCh) &&
                                near(t.cellMax, 27 * t.cellCh) &&
                                t.firstNoWrap,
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
                    for (const [b, available] of result.code)
                        check(
                            "code fills inset message body",
                            near(b[0], 53) && near(b[1], result.width - 24) && near(b[2], available),
                            { b, available },
                        );
                } else {
                    narrow[theme + "-" + width] = result.geometry;
                }
                for (const { b, right, left, sharing, spawn, system, card } of result.buttons)
                    if (b.length === 2) {
                        check(
                            "button pair",
                            near(b[1][0] - b[0][1], wide && (sharing || spawn) ? 6 : 8) &&
                                (wide && sharing ? near(b[0][0], left) : near(b[1][1], right)),
                            { b, right, left },
                        );
                        if (wide && system)
                            check("consent / spawn footer right inset", near(card[1] - b[1][1], 13), { b, card });
                        if (wide && sharing)
                            check("sharing footer left inset", near(b[0][0] - card[0], 11), { b, card });
                    }
                check("button groups present", result.buttons.length >= 3, result.buttons);
                if (wide) {
                    check(
                        "spawn footer present",
                        result.buttons.some((group) => group.spawn && group.b.length === 2),
                        result.buttons,
                    );
                    check(
                        "sharing footer present",
                        result.buttons.some((group) => group.sharing && group.b.length === 2),
                        result.buttons,
                    );
                }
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
