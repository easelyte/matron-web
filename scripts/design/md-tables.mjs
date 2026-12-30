/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Markdown tables in a message: words stay whole, a table wider than the bubble
// scrolls sideways inside it, and the bubble never outgrows its column. Runs a
// made-up two- and three-column specimen in a chat and in item detail, at two
// phone widths and desktop, light and dark. Wide light chats also exercise a
// multi-word first column. MD_TABLES_SHOTS=<prefix> saves shots.
import path from "node:path";
import { chromium, webkit } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";
import { networkProblems } from "./shell.mjs";

ensureDesign();
const failures = [];
const shots = process.env.MD_TABLES_SHOTS;
const { server, base } = await serve();

try {
    for (const width of [320, 390, 1440, 1720, 1920]) {
        const phone = width < 600;
        const height = phone ? 844 : 900;
        const browser = await (phone ? webkit : chromium).launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
        try {
            for (const theme of ["light", "dark"]) {
                for (const surface of ["chat", "chat-old", "item", "coordinator", "mission"]) {
                    if (width > 1440 && (theme !== "light" || surface !== "chat")) continue;
                    const item = surface === "item";
                    const label = `${surface} ${theme} at ${width}×${height}`;
                    const before = failures.length;
                    const check = (condition, description) => {
                        if (!condition) failures.push(`${label}: ${description}`);
                    };
                    const coordinator = surface === "coordinator";
                    const mission = surface === "mission";
                    const oldLook = surface === "chat-old";
                    const params = item
                        ? "screen=for-you&state=detail-question&look.for-you=new&look.chats=current"
                        : coordinator
                          ? "screen=chats&chat=c-coord&quietreq=answers-tables&look.chats=new"
                          : mission
                            ? "screen=mission&look.mission=new&mdTables=1"
                            : `screen=chats&look.chats=${oldLook ? "current" : "new"}`;
                    const { page, context, errors, blocked } = await openPage(browser, {
                        viewport: { width, height },
                        device: phone ? { hasTouch: true } : undefined,
                        theme,
                        now: Date.parse("2026-06-10T10:42:00Z"),
                        url: `${base}/?${params}&look.shell=new${coordinator ? "" : "&codeOverflow=tables"}&platform=${phone ? "iphone" : "web"}&theme=${theme}`,
                    });
                    try {
                        const paneSelector = item
                            ? ".mj_TrackerDetail_scroll"
                            : mission
                              ? ".mn_MissionHost"
                              : coordinator
                                ? ".mn_Requests_body"
                                : ".mj_ChatView_messagePanel";
                        if (coordinator) {
                            await page.getByRole("button", { name: "Your requests", exact: true }).click();
                            await page
                                .getByRole("dialog", { name: "Your requests" })
                                .getByText("Can Alice review the report?")
                                .click();
                        }
                        if (mission) await page.getByRole("button", { name: "About", exact: true }).click();
                        const bubble = page
                            .locator(paneSelector)
                            .locator(
                                item
                                    ? ".mj_TrackerComment_agent .mj_TrackerProse"
                                    : mission
                                      ? ".mn_FootPanel .mn_Prose"
                                      : coordinator
                                        ? ".mn_Requests_answer"
                                        : ".mj_Markdown",
                            )
                            .filter({ has: page.locator("table") });
                        await bubble.waitFor();
                        if (surface === "chat" && !phone && theme === "light") {
                            const labelCell = bubble.locator("tbody td").first();
                            const lines = await labelCell.evaluate((cell) => {
                                cell.textContent = "Small server in the cloud, helpers on the laptop";
                                const range = document.createRange();
                                range.selectNodeContents(cell);
                                return range.getClientRects().length;
                            });
                            check(lines === 1, "first label wraps despite room for both columns");
                        }
                        const result = await bubble.evaluate((el, paneSelector) => {
                            const pane = el.closest(paneSelector);
                            const box = el.getBoundingClientRect();
                            const paneBox = pane.getBoundingClientRect();
                            const right = paneBox.left + pane.clientLeft + pane.clientWidth;
                            const tables = [...el.querySelectorAll("table")].map((table) => {
                                const wrap = table.closest(".mn_MarkdownTable") ?? table;
                                const wrapBox = wrap.getBoundingClientRect();
                                const spills = [];
                                for (const cell of table.querySelectorAll("th, td")) {
                                    const bounds = cell.getBoundingClientRect();
                                    const text = document.createRange();
                                    text.selectNodeContents(cell);
                                    if (
                                        [...text.getClientRects()].some(
                                            (r) => r.left < bounds.left - 1 || r.right > bounds.right + 1,
                                        )
                                    )
                                        spills.push(cell.textContent);
                                }
                                const split = [];
                                const walker = document.createTreeWalker(wrap, NodeFilter.SHOW_TEXT);
                                for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                                    // Hyphens and slashes are legitimate break points.
                                    for (const match of node.data.matchAll(/[^\s\-–—/]+/g)) {
                                        const range = document.createRange();
                                        range.setStart(node, match.index);
                                        range.setEnd(node, match.index + match[0].length);
                                        const tops = new Set(
                                            [...range.getClientRects()].map((r) => Math.round(r.top / 4)),
                                        );
                                        if (tops.size > 1) split.push(match[0]);
                                    }
                                }
                                const columns = table.querySelectorAll("thead th").length;
                                const scrollable = wrap.scrollWidth > wrap.clientWidth + 1;
                                wrap.scrollLeft = wrap.scrollWidth;
                                const scrolls = wrap.scrollLeft > 1;
                                wrap.scrollLeft = 0;
                                return {
                                    columns,
                                    spills,
                                    split,
                                    scrollable,
                                    scrolls,
                                    insideBubble: wrapBox.left >= box.left - 1 && wrapBox.right <= box.right + 1,
                                    wrapped: wrap !== table,
                                };
                            });
                            return {
                                tables,
                                overhang: Math.max(paneBox.left - box.left, box.right - right),
                                paneOverflow: pane.scrollWidth - pane.clientWidth,
                                pageOverflow:
                                    document.documentElement.scrollWidth - document.documentElement.clientWidth,
                            };
                        }, paneSelector);
                        check(result.tables.length === 2, `expected two tables, found ${result.tables.length}`);
                        check(result.overhang <= 1, `bubble overhangs its column by ${result.overhang}px`);
                        check(result.paneOverflow <= 1, `pane scrolls horizontally by ${result.paneOverflow}px`);
                        check(result.pageOverflow <= 1, `page scrolls horizontally by ${result.pageOverflow}px`);
                        for (const table of result.tables) {
                            const name = `${table.columns}-column table`;
                            check(!table.spills.length, `${name} text outside cell: ${table.spills.join(", ")}`);
                            check(table.split.length === 0, `${name} breaks words: ${table.split.join(", ")}`);
                            check(table.wrapped, `${name} has no scroll wrapper`);
                            check(table.insideBubble, `${name} sticks out of the bubble`);
                            check(
                                !table.scrollable || table.scrolls,
                                `${name} is wider than the bubble but does not scroll`,
                            );
                        }
                        const three = result.tables.find((table) => table.columns === 3);
                        if (width === 320) check(three?.scrollable, "3-column table should scroll sideways at 320");
                        check(
                            networkProblems(errors, blocked).length === 0,
                            "fixture runs without network or page errors",
                        );

                        if (shots && phone && width === 390 && theme === "light") {
                            await page.setViewportSize({ width, height: 1400 });
                            await bubble.screenshot({ path: path.resolve(`${shots}-${surface}.png`) });
                        }
                        if (before === failures.length) console.log(`PASS ${label}`);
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

if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
