/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Sending from a scrolled-up place keeps the place: the timeline does not move, a pill says the
// message went and counts the replies, and the pill takes the reader to the foot. Sending from the
// foot follows, with no pill. Both engines, desktop and phone width, the new look.
import { chromium, webkit } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { OUT, openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const out = process.env.STAY_SHOTS || path.join(OUT, "stay-reading");
fs.mkdirSync(out, { recursive: true });
let checks = 0;
let failures = 0;
function check(name, pass, actual) {
    checks++;
    if (!pass) {
        failures++;
        console.log("FAIL", name, actual);
    }
}
const settle = (page) => page.waitForTimeout(450);
// A real wheel gesture up, as a reader does; a scripted scrollTop is not input to the timeline.
async function readUp(page, panel) {
    await panel.hover();
    await page.mouse.wheel(0, -1500);
    await page.waitForTimeout(450);
}
const metrics = (panel) =>
    panel.evaluate((n) => ({ top: n.scrollTop, gap: n.scrollHeight - n.clientHeight - n.scrollTop }));

// The floating controls above the bar share ONE row: the pill first, then the round buttons, one
// token gap (--mn-float-gap) between them, no overlap, the row ending over Send and clear of the bar.
async function rowChecks(page, tag) {
    const r = await page.evaluate(() => {
        const R = (e) => {
            const b = e.getBoundingClientRect();
            return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
        };
        const row = document.querySelector(".mj_FloatRow");
        const probe = document.createElement("div");
        probe.style.cssText = "position:absolute;visibility:hidden;width:var(--mn-float-gap)";
        row.appendChild(probe);
        const gap = probe.getBoundingClientRect().width;
        probe.remove();
        const kids = [...row.children]
            .filter((e) => e.getClientRects().length && !e.matches(".mj_JumpToBottom_live"))
            .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
        const activity = document.querySelector(".mj_ChatView_timeline > .mj_Activity");
        return {
            gap,
            names: kids.map((e) => e.className.split(" ")[0] + (e.matches(".mj_JumpToBottom_pill") ? "_pill" : "")),
            boxes: kids.map(R),
            send: R(document.querySelector(".mj_ComposerSend")),
            bar: R(document.querySelector(".mj_Composer")),
            activity: activity ? R(activity) : null,
        };
    });
    const { boxes, names, gap } = r;
    check(`${tag} row: pill first`, names[0] === "mj_JumpToBottom_pill", names);
    check(
        `${tag} row: pill, jump to my message, then Stop`,
        names[1] === "mj_JumpToLastOwn" && (names.length === 2 || names[2] === "mj_StopTurn"),
        names,
    );
    check(`${tag} row: token gap is ${gap}px`, gap > 0, gap);
    for (let i = 1; i < boxes.length; i++) {
        check(
            `${tag} row: ${names[i - 1]} to ${names[i]} is the token gap`,
            Math.abs(boxes[i].left - boxes[i - 1].right - gap) <= 0.5,
            [boxes[i - 1], boxes[i], gap],
        );
    }
    const mids = boxes.map((b) => (b.top + b.bottom) / 2);
    check(`${tag} row: one line`, Math.max(...mids) - Math.min(...mids) <= 1, mids);
    // The last control is as wide as Send's glass or less; its centre sits over Send's.
    const last = boxes.at(-1);
    check(
        `${tag} row: ends over Send`,
        Math.abs((last.left + last.right) / 2 - (r.send.left + r.send.right) / 2) <= 1,
        [last, r.send],
    );
    check(
        `${tag} row: clear of the bar`,
        boxes.every((b) => b.bottom <= r.bar.top + 1),
        [boxes, r.bar],
    );
    if (r.activity) {
        check(
            `${tag} row: working pill stacks above, no overlap`,
            r.activity.bottom <= Math.min(...boxes.map((b) => b.top)) + 0.5,
            [r.activity, boxes],
        );
    }
}

try {
    for (const engine of [chromium, webkit]) {
        const browser = await engine.launch();
        try {
            for (const [width, height] of [
                [1440, 1000],
                [390, 844],
            ]) {
                const tag = `${engine.name()}/${width}`;
                const { page, context, errors } = await openPage(browser, {
                    viewport: { width, height },
                    theme: "light",
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&stay=1&platform=${width === 390 ? "iphone" : "web"}&theme=light`,
                });
                try {
                    const panel = page.locator(".mj_ChatView_messagePanel");
                    const field = page.locator("textarea.mj_ComposerInput_input");
                    const pill = page.locator(".mj_JumpToBottom_pill");
                    const circle = page.locator(".mj_JumpToBottom:not(.mj_JumpToBottom_pill)");
                    await panel.waitFor();
                    await settle(page);
                    const send = async (text) => {
                        await field.fill(text);
                        await field.press("Enter");
                        await settle(page);
                    };

                    // Scrolled up: sending does not move the view.
                    await readUp(page, panel);
                    await settle(page);
                    const before = await metrics(panel);
                    await send("Next, please check the other example.");
                    const after = await metrics(panel);
                    check(`${tag} scrolled up: view stays`, Math.abs(after.top - before.top) <= 1, { before, after });
                    check(`${tag} pill shows after send`, await pill.isVisible(), null);
                    check(`${tag} no round button beside the pill`, (await circle.count()) === 0, null);
                    check(
                        `${tag} pill reads Sent`,
                        (await pill.textContent()) === "Sent ✓ · Jump to latest ↓",
                        await pill.textContent(),
                    );
                    check(
                        `${tag} live announcement`,
                        (await page.locator(".mj_JumpToBottom_live").textContent()) === "Sent.",
                        null,
                    );
                    const box = await pill.boundingBox();
                    const composer = await page.locator(".mj_Composer").first().boundingBox();
                    check(`${tag} pill above the message bar`, box.y + box.height <= composer.y + 1, { box, composer });
                    check(`${tag} pill inside the screen`, box.x >= 0 && box.x + box.width <= width, box);
                    await rowChecks(page, tag);

                    // A reply lands below: counted, still no movement.
                    await page.evaluate(() => document.dispatchEvent(new Event("fixture-reply")));
                    await settle(page);
                    const afterReply = await metrics(panel);
                    check(
                        `${tag} reply does not move the view`,
                        Math.abs(afterReply.top - before.top) <= 1,
                        afterReply,
                    );
                    check(
                        `${tag} reply counted`,
                        (await pill.textContent()) === "Sent ✓ · 1 new reply · Jump to latest ↓",
                        await pill.textContent(),
                    );
                    if (width === 1440 && engine === chromium) {
                        await page.screenshot({ path: path.join(out, "web-after.png") });
                    }
                    await page.evaluate(() => document.dispatchEvent(new Event("fixture-reply")));
                    await settle(page);
                    check(
                        `${tag} replies counted`,
                        (await pill.textContent()) === "Sent ✓ · 2 new replies · Jump to latest ↓",
                        await pill.textContent(),
                    );

                    // The pill takes the reader to the foot and goes.
                    await pill.click();
                    await settle(page);
                    const foot = await metrics(panel);
                    check(`${tag} pill click reaches the foot`, foot.gap <= 1, foot);
                    check(`${tag} pill gone after click`, (await pill.count()) === 0, null);
                    check(`${tag} no round button at the foot`, (await circle.count()) === 0, null);

                    // At the foot: sending follows, no pill.
                    await send("Thanks.");
                    const followed = await metrics(panel);
                    check(`${tag} at the foot: send follows`, followed.gap <= 1, followed);
                    check(`${tag} at the foot: no pill`, (await pill.count()) === 0, null);

                    // Scrolling to the foot by hand clears the pill.
                    await readUp(page, panel);
                    await settle(page);
                    await send("One more.");
                    check(`${tag} pill back after a second send`, await pill.isVisible(), null);
                    await panel.hover();
                    await page.mouse.wheel(0, 100000);
                    await settle(page);
                    const byHand = await metrics(panel);
                    check(`${tag} hand scroll reaches the foot`, byHand.gap <= 1, byHand);
                    check(`${tag} pill gone after scrolling down`, (await pill.count()) === 0, [
                        byHand,
                        await pill.textContent().catch(() => null),
                    ]);
                    check(`${tag} no page errors`, !errors.length, errors);
                } finally {
                    await context.close();
                }

                // A turn is running: Stop and the working pill show too. Stop ends the row, the
                // working pill stacks above it.
                const run = await openPage(browser, {
                    viewport: { width, height },
                    theme: "dark",
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&stay=run&platform=${width === 390 ? "iphone" : "web"}&theme=dark`,
                });
                try {
                    const panel = run.page.locator(".mj_ChatView_messagePanel");
                    await panel.waitFor();
                    await settle(run.page);
                    await readUp(run.page, panel);
                    const field = run.page.locator("textarea.mj_ComposerInput_input");
                    await field.fill("Next, please check the other example.");
                    await field.press("Enter");
                    await settle(run.page);
                    check(`${tag} running: Stop shows`, await run.page.locator(".mj_StopTurn").isVisible(), null);
                    check(
                        `${tag} running: pill shows`,
                        await run.page.locator(".mj_JumpToBottom_pill").isVisible(),
                        null,
                    );
                    check(
                        `${tag} running: working pill shows`,
                        await run.page.locator(".mj_Activity").isVisible(),
                        null,
                    );
                    await rowChecks(run.page, `${tag} running`);
                    if (width === 1440 && engine === chromium) {
                        await run.page.screenshot({ path: path.join(out, "web-running-dark.png") });
                    }
                    check(`${tag} running: no page errors`, !run.errors.length, run.errors);
                } finally {
                    await run.context.close();
                }
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
console.log(`Stay reading: ${checks - failures}/${checks} passed; ${failures} differences`);
if (failures) process.exitCode = 1;
