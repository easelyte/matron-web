/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * A long chat list draws only the rows near the screen, and must not show it: no blank stretch at
 * any scroll position, a scroll height that matches the rows, focus and place kept. On a desktop
 * in Chromium and on a phone in WebKit. Then fast scrolls, watched on every frame: see `fling` and
 * `film` below. Run after `pnpm build:design`; `--strict` exits non-zero on a failure, `--shots DIR`
 * also saves the list at its top, middle and end.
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
        const title = (row) => row.locator(".mn_ChatRow_titleLabel").textContent();
        await scrollTo(end.end);
        const jumper = await title(rows.last());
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
        await scrollTo(0);
        const topmost = await title(rows.first());
        check(topmost === jumper, "the chat that jumps is now the first one", `${topmost}, not ${jumper}`);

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

const check = (ok, label) => (ok ? passed++ : failures.push(label));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** A phone-size list, or a wider one, with the processor slowed down `cpu` times. */
async function openList(browser, { cpu, prepare, viewport = { width: 390, height: 844 }, device }) {
    const { page, context } = await openPage(browser, {
        viewport,
        device,
        prepare,
        theme: "light",
        now: NOW,
        url: `${base}/?screen=chats&list=1&look.shell=new&look.chats=new&tap=1&rows=${2 * ROWS}&theme=light`,
    });
    await page.locator(".mn_ChatListWindow > [role=listitem]").first().waitFor();
    const cdp = browser.browserType() === chromium ? await context.newCDPSession(page) : undefined;
    if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
    return { page, context, cdp, list: page.locator(".mj_ConversationList") };
}

/**
 * Real wheel input: a fling that starts at 8,000 px a second and dies down as a phone's does, then a
 * spin of 42,000, about a screen a frame. On every frame, notes whether a stand-in block is on
 * screen just before the page is painted. Playwright's phone WebKit has no wheel, so WebKit gets a
 * phone-size window of its desktop kind.
 */
async function fling(name, browser, options) {
    const { page, context, list } = await openList(browser, options);
    const box = await list.boundingBox();
    await page.mouse.move(box.x + 100, box.y + 300);
    await list.evaluate((el) => {
        window.seenFrames = [];
        const note = () => {
            const view = el.getBoundingClientRect();
            const blank = [...el.querySelectorAll(".mn_ChatListWindow > [role=presentation]")].some((gap) => {
                const { top, bottom, height } = gap.getBoundingClientRect();
                return height > 0 && top < view.bottom - 1 && bottom > view.top + 1;
            });
            window.seenFrames.push([el.scrollTop, blank]);
            requestAnimationFrame(note);
        };
        requestAnimationFrame(note);
    });
    for (const [kind, lasts, distance] of [
        ["fling", 600, (ms) => (8 * (1 - 0.998 ** ms)) / -Math.log(0.998)],
        ["spin", 400, (ms) => 42 * ms],
    ]) {
        const from = await list.evaluate((el) => {
            window.seenFrames.length = 0;
            return el.scrollTop;
        });
        const turns = [];
        const start = performance.now();
        let sent = 0;
        for (let ms = 0; ms < lasts;) {
            await sleep(14);
            ms = performance.now() - start;
            turns.push(page.mouse.wheel(0, distance(ms) - sent));
            sent = distance(ms);
        }
        await Promise.all(turns);
        // A slow page is still catching up. WebKit loses a few of the pixels.
        await page
            .waitForFunction((to) => window.seenFrames.at(-1)?.[0] >= to, from + 0.9 * sent, { timeout: 5000 })
            .catch(() => {});
        await sleep(100);
        const seen = await page.evaluate(() => window.seenFrames);
        const steps = seen.map(([top], index) => top - (index ? seen[index - 1][0] : from));
        const moving = steps.filter(Boolean).length;
        const blank = seen.filter((frame) => frame[1]).length;
        const moved = Math.round(seen.at(-1)[0] - from);
        const biggest = Math.round(Math.max(...steps));
        console.log(`${name}, ${kind}: ${moved}px in ${moving} frames, up to ${biggest}px in one, ${blank} blank`);
        check(moving > 1 && moved >= 0.9 * sent, `${name}, ${kind}: the wheel scrolls the list`);
        check(blank === 0, `${name}, ${kind}: no frame with a blank stretch (${blank} of ${seen.length})`);
    }
    await context.close();
}

/**
 * What the reader sees when the browser scrolls by itself while the page is still busy, as a phone
 * does: a smooth scroll of 2,000 px in 0.7 s, filmed from outside the page with the stand-in blocks
 * painted magenta. The page's own frames cannot show this. Chromium only. Returns whether every
 * frame was free of them.
 */
async function film(name, browser, cpu) {
    const { page, context, cdp, list } = await openList(browser, {
        cpu,
        device: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
        prepare: (each) => each.emulateMedia({ reducedMotion: "no-preference" }),
    });
    await page.addStyleTag({ content: ".mn_ChatListWindow > [role=presentation] { background: #f0f; }" });
    await sleep(300);
    const shot = [];
    cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
        shot.push([metadata.timestamp * 1000, data]);
        cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 390, maxHeight: 844 });
    await list.evaluate((el) => el.scrollTo({ top: 2000, behavior: "smooth" }));
    await sleep(cpu > 1 ? 1200 : 900);
    await cdp.send("Page.stopScreencast");
    if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const shares = await page.evaluate(
        async (pictures) => {
            const canvas = new OffscreenCanvas(98, 211);
            const draw = canvas.getContext("2d", { willReadFrequently: true });
            const out = [];
            for (const picture of pictures) {
                const bytes = Uint8Array.from(atob(picture), (char) => char.charCodeAt(0));
                draw.drawImage(await createImageBitmap(new Blob([bytes])), 0, 0, 98, 211);
                const { data } = draw.getImageData(0, 0, 98, 211);
                let magenta = 0;
                for (let at = 0; at < data.length; at += 4)
                    if (data[at] > 200 && data[at + 1] < 80 && data[at + 2] > 200) magenta++;
                out.push(magenta / (98 * 211));
            }
            return out;
        },
        shot.map(([, data]) => data),
    );
    const blank = shares.filter((share) => share > 0.005).length;
    let ms = 0;
    for (let at = 0; at + 1 < shot.length; at++) if (shares[at] > 0.005) ms += shot[at + 1][0] - shot[at][0];
    const worst = Math.round(Math.max(...shares) * 100);
    console.log(`${name}: ${blank} of ${shot.length} frames blank, ${Math.round(ms)}ms, up to ${worst}% of the screen`);
    check(shot.length > 10, `${name}: the scroll is on film`);
    await context.close();
    return blank === 0;
}

try {
    const chrome = await chromium.launch();
    await fling("desktop Chromium", chrome, { cpu: 1, viewport: { width: 1280, height: 860 } });
    await fling("phone-size Chromium", chrome, { cpu: 1 });
    await fling("phone-size Chromium, 4x slower", chrome, { cpu: 4 });
    // The film runs against the clock, and a machine busy with something else can lose one race:
    // up to three takes, and it fails when each of them shows a blank stretch.
    let clean = false;
    for (let take = 1; take <= 3 && !clean; take++) clean = await film(`filmed, take ${take}`, chrome, 1);
    check(clean, "a take in three without a blank stretch on film");
    // Reported only: at this speed the browser outruns the page, and blanks do show.
    await film("filmed, 4x slower (not a check)", chrome, 4);
    await chrome.close();
    const safari = await webkit.launch();
    await fling("phone-size WebKit", safari, { cpu: 1 });
    await safari.close();
} catch (error) {
    failures.push(`fast scrolls: ${error.message}`);
}
server.close();
console.log(`chat list window: ${passed} checks passed, ${failures.length} failed`);
for (const failure of [...new Set(failures)]) console.log(`  ${failure}`);
if (failures.length && argv.includes("--strict")) process.exit(1);
