/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * A long chat list draws only the rows near the screen, and must not show it: no blank stretch at
 * any scroll position, a scroll height that matches the rows, focus and place kept. On a desktop
 * in Chromium and on a phone in WebKit. Run after `pnpm build:design`; `--strict` exits non-zero
 * on a failure, `--shots DIR` also saves the list at its top, middle and end.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium, devices, webkit } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const NOW = Date.parse("2026-06-10T10:42:00Z");
const ROWS = 600;
const argv = process.argv.slice(2);
const shots = argv.includes("--shots") ? argv[argv.indexOf("--shots") + 1] : undefined;
if (shots) fs.mkdirSync(shots, { recursive: true });

const PLATFORMS = [
    ["desktop", chromium, { viewport: { width: 1280, height: 860 } }],
    ["phone", webkit, { viewport: { width: 390, height: 844 }, device: devices["iPhone 15 Pro"] }],
    // The same engine as the desktop, for the phone's taps and layout.
    ["phone-chromium", chromium, { viewport: { width: 390, height: 844 }, device: { hasTouch: true } }],
];

const { server, base } = await serve();
const failures = [];
let passed = 0;

for (const [platform, engine, options] of PLATFORMS) {
    const browser = await engine.launch();
    const { page, context, errors } = await openPage(browser, {
        ...options,
        theme: "light",
        now: NOW,
        url: `${base}/?screen=chats&list=1&look.shell=new&look.chats=new&tap=1&rows=${ROWS}&theme=light`,
    });
    const check = (ok, label, detail = "") => {
        if (ok) passed++;
        else failures.push(`${platform}: ${label}${detail && ` (${detail})`}`);
    };
    const list = page.locator(".mj_ConversationList");
    const rows = page.locator(".mn_ChatListWindow > [role=listitem]");
    /** WebKit can deliver the scroll event two frames after the scroll. */
    const frames = () =>
        page.evaluate(async () => {
            for (let frame = 0; frame < 4; frame++) await new Promise(requestAnimationFrame);
        });
    const scrollTo = async (top) => {
        await list.evaluate((el, value) => (el.scrollTop = value), top);
        await frames();
    };
    /** Any stand-in block on screen, how many rows are drawn, and the list's own numbers. */
    const look = () =>
        list.evaluate((el) => {
            const view = el.getBoundingClientRect();
            const gaps = [...el.querySelectorAll(".mn_ChatListWindow > [role=presentation]")];
            return {
                blank: gaps.some((gap) => {
                    const box = gap.getBoundingClientRect();
                    return box.height > 0 && box.top < view.bottom - 1 && box.bottom > view.top + 1;
                }),
                drawn: el.querySelectorAll(".mn_ChatListWindow > [role=listitem]").length,
                top: el.scrollTop,
                end: el.scrollHeight - el.clientHeight,
                height: el.scrollHeight,
                screen: el.clientHeight,
            };
        });
    const shoot = async (name) => {
        if (shots) await list.screenshot({ path: path.join(shots, `${platform}-${name}.png`) });
    };

    try {
        await rows.first().waitFor();
        await frames();
        const start = await look();
        check(start.drawn < 60, "draws a few dozen rows", `${start.drawn}`);
        check(!start.blank, "no blank stretch at the top");
        await shoot("top");

        // Down to the end in steps and back in jumps, taking every row's height on the way.
        const heights = new Map();
        const collect = async () => {
            for (const [name, height] of await rows.evaluateAll((all) =>
                all.map((row) => [
                    row.querySelector("button").getAttribute("aria-label"),
                    row.getBoundingClientRect().height,
                ]),
            ))
                heights.set(name, height);
        };
        for (let top = 0; top < start.end + start.screen; top += start.screen) {
            await scrollTo(Math.min(top, start.end));
            const now = await look();
            check(!now.blank, "no blank stretch on the way down", `at ${top}`);
            check(
                Math.abs(now.top - Math.min(top, now.end)) <= 1,
                "the list stays where it was scrolled to",
                `at ${top}: ${now.top} of ${now.end}`,
            );
            await collect();
        }
        const end = await look();
        check(Math.abs(end.top - end.end) <= 1, "reaches the end");
        check(heights.size > ROWS * 0.85, "every chat is drawn at some point", `${heights.size}`);
        const around = await list.evaluate((el) =>
            [...el.querySelectorAll(".mn_ChatListWindow")].reduce(
                (rest, group) => rest - group.getBoundingClientRect().height,
                el.scrollHeight,
            ),
        );
        const real = around + [...heights.values()].reduce((sum, height) => sum + height, 0);
        check(Math.abs(end.height - real) <= 3, "as tall as its rows", `${end.height} and ${real}`);
        check(Math.abs(end.height - start.height) <= 3, "the height never changes", `${start.height} to ${end.height}`);
        await shoot("end");
        for (const part of [0.5, 0.9, 0.1, 0.73]) {
            await scrollTo(Math.round(end.end * part));
            check(!(await look()).blank, "no blank stretch after a jump", `${part}`);
        }
        await scrollTo(Math.round(end.end * 0.5));
        await shoot("middle");

        // Back from a chat keeps the place, also on a phone, where the list is hidden meanwhile.
        const before = await look();
        const onScreen = rows.filter({ visible: true }).nth(Math.floor((await rows.count()) / 2));
        const name = await onScreen.locator(".mn_ChatRow_titleLabel").textContent();
        await (platform === "desktop"
            ? onScreen.locator(".mn_ChatRow_title").click()
            : onScreen.locator(".mn_ChatRow_title").tap());
        await page.locator(".mj_ChatHeader").waitFor();
        if (platform !== "desktop") {
            check(!(await list.isVisible()), "the chat covers the list");
            await page.locator(".mj_ChatHeader .mj_BackButton").tap();
            await list.waitFor();
        }
        await frames();
        const after = await look();
        check(
            Math.abs(after.top - before.top) <= before.screen,
            "Back keeps the place",
            `${before.top} to ${after.top}`,
        );
        check(!after.blank, "no blank stretch after Back");
        check(await rows.filter({ hasText: name }).first().isVisible(), "the opened chat is still on screen");

        if (platform === "desktop") {
            // Tab walks from chat to chat well past the rows first drawn, and Shift+Tab walks back.
            await scrollTo(0);
            await rows.first().locator(".mn_ChatRow").focus();
            const focusedRow = () =>
                page.evaluate(() => {
                    const row = document.activeElement?.closest(".mn_ChatListWindow > [role=listitem]");
                    if (!row) return undefined;
                    const box = row.getBoundingClientRect();
                    const view = row.closest(".mj_ConversationList").getBoundingClientRect();
                    return {
                        name: row.querySelector("button").getAttribute("aria-label"),
                        seen: box.bottom > view.top && box.top < view.bottom,
                    };
                });
            const visited = [];
            const walk = async (key, count) => {
                const names = [];
                while (names.length < count) {
                    const row = await focusedRow();
                    if (!row) return names;
                    if (!row.seen) check(false, `${key}: the focused chat is on screen`, row.name);
                    if (names.at(-1) !== row.name) names.push(row.name);
                    await page.keyboard.press(key);
                    await frames();
                }
                return names;
            };
            const order = [...heights.keys()];
            visited.push(...(await walk("Tab", 100)));
            const from = order.indexOf(visited[0]);
            check(
                visited.length === 100 && visited.every((label, index) => label === order[from + index]),
                "Tab visits 100 chats in order",
                `${visited.length}`,
            );
            const back = await walk("Shift+Tab", 90);
            const first = order.indexOf(back[0]);
            check(
                back.length === 90 && back.every((label, index) => label === order[first - index]),
                "Shift+Tab walks back in order",
                `${back.length}`,
            );
            // Focus survives scrolling far away, and Tab goes on from there.
            await scrollTo(end.end);
            const held = await focusedRow();
            check(Boolean(held), "the focused chat keeps focus when it scrolls away");
            check(!(await look()).blank, "no blank stretch with focus held elsewhere");
            await page.keyboard.press("Tab");
            await page.keyboard.press("Tab");
            await frames();
            const next = await focusedRow();
            check(
                next?.seen && Math.abs(order.indexOf(next.name) - order.indexOf(held.name)) <= 1,
                "Tab goes on from the focused chat",
                next?.name,
            );
        }

        // A chat that jumps to the top while the reader is further down moves nothing on screen.
        await scrollTo(Math.round(end.end * 0.4));
        const firstSeen = () =>
            list.evaluate((el) => {
                const { top } = el.getBoundingClientRect();
                const row = [...el.querySelectorAll(".mn_ChatListWindow > [role=listitem]")].find(
                    (each) => each.getBoundingClientRect().bottom > top,
                );
                return [row.querySelector(".mn_ChatRow_titleLabel").textContent, row.getBoundingClientRect().top - top];
            });
        const [seen, offset] = await firstSeen();
        await page.evaluate(() => window.dispatchEvent(new Event("fixture-chat-arrives")));
        await frames();
        const [stillSeen, newOffset] = await firstSeen();
        check(
            seen === stillSeen && Math.abs(offset - newOffset) <= 1,
            "a chat that jumps to the top leaves the place alone",
            `${seen} at ${offset} to ${stillSeen} at ${newOffset}`,
        );
        check(!(await look()).blank, "no blank stretch after a chat jumps to the top");

        // Search leaves a short list drawn whole, and clearing it brings the long one back.
        // The pinned chats take their real height once they have been on screen.
        await scrollTo(0);
        const full = await look();
        await scrollTo(Math.round(end.end * 0.6));
        const search = page.locator("#conversation-search-input");
        await search.fill("example chat 57");
        await frames();
        const found = page.locator(".mj_ConversationList .mj_ConversationListGroup .mn_ChatRow");
        check((await found.count()) >= 8, "search finds chats that were not drawn", `${await found.count()}`);
        check((await page.locator(".mn_ChatListWindow").count()) === 0, "a short result is drawn whole");
        await search.fill("example");
        await frames();
        check(!(await look()).blank, "no blank stretch in a long result");
        await search.fill("");
        await frames();
        check(!(await look()).blank, "no blank stretch after clearing the search");
        await scrollTo(0);
        check(
            Math.abs((await look()).height - full.height) <= 3,
            "the full list is back after the search",
            `${(await look()).height} and ${full.height}`,
        );

        await page.locator('.mn_ChatTabs_tab[data-tab="archived"]').click();
        await frames();
        check((await look()).top <= (await look()).end, "Archived opens inside its list");
        check((await found.count()) > 0 && !(await look()).blank, "Archived shows its chats");
        await page.locator('.mn_ChatTabs_tab[data-tab="all"]').click();
        await frames();
        check(!(await look()).blank, "no blank stretch back on All");

        // Another text size: every height is measured again.
        if (platform === "desktop") {
            await page.setViewportSize({ width: 690, height: 860 });
            await scrollTo(0);
            const narrow = await look();
            await scrollTo(narrow.end);
            const last = await look();
            check(!last.blank && Math.abs(last.height - narrow.height) <= 3, "right heights at the phone's text size");
        }
        check(errors.length === 0, "no page errors", errors.join(" | "));
    } catch (error) {
        failures.push(`${platform}: ${error.message}`);
    }
    await context.close();
    await browser.close();
}
server.close();
console.log(`chat list window: ${passed} checks passed, ${failures.length} failed`);
for (const failure of [...new Set(failures)]) console.log(`  ${failure}`);
if (failures.length && argv.includes("--strict")) process.exit(1);
