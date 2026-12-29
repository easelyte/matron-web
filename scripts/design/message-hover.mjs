/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices, webkit } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const out = path.join(OUT, "message-hover");
fs.mkdirSync(out, { recursive: true });
try {
    if (!process.argv.includes("--copy-only")) await checkHover();
    await checkCopy();
} finally {
    await browser.close();
    server.close();
}

async function checkHover() {
    const { page, context } = await openPage(browser, {
        viewport: { width: 1440, height: 1000 },
        now: "2026-06-10T10:42:00Z",
        theme: "light",
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&richText=1&theme=light`,
    });
    const chip = page.locator(".mj_Markdown .mn_ItemRef").first();
    await chip.waitFor();
    const fill = () => chip.evaluate((el) => getComputedStyle(el).backgroundColor);
    const before = await fill();
    await chip.hover();
    const after = await fill();
    await page.screenshot({ path: path.join(out, "1440-light-chip.png") });
    console.log({ before, after });
    const link = page.locator(".mj_Markdown a[href]:not(.mj_TrackerLink)").first();
    await link.hover();
    const decoration = await link.evaluate((el) => getComputedStyle(el).textDecorationLine);
    await page.screenshot({ path: path.join(out, "1440-light-link.png") });
    assert.equal(decoration, "underline");
    assert.notEqual(before, after);
    const mission = page.locator(".mj_MissionChip_trigger").first();
    await mission.hover();
    assert.equal(await mission.evaluate((el) => getComputedStyle(el).textDecorationLine), "underline");
    await page.goto(
        `${base}/?screen=chats&chat=c-coord&coordinator=1&coordinatorIdentity=1&look.chats=new&look.shell=new&theme=light`,
    );
    for (const kind of ["item", "mission", "convo"]) {
        const ref = page.locator(`.mn_ItemRef[data-kind="${kind}"]`).first();
        await ref.waitFor();
        await page.mouse.move(0, 0);
        const idleFill = await ref.evaluate((el) => getComputedStyle(el).backgroundColor);
        await ref.hover();
        const hoverFill = await ref.evaluate((el) => getComputedStyle(el).backgroundColor);
        assert.notEqual(hoverFill, idleFill, `${kind} reference hover`);
        await page.screenshot({ path: path.join(out, `1440-light-${kind}-ref.png`) });
    }

    const chat = `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&theme=light`;
    await page.goto(chat);
    await checkCorner(page, { seq: 9, shot: "reply-corner-built.png", quote: "the ring stays still" });
    await checkCorner(page, { seq: 1, own: true, shot: "reply-corner-own.png", quote: "move the chat list" });
    await context.close();

    const narrow = await openPage(browser, { viewport: { width: 390, height: 844 }, theme: "light", url: chat });
    await checkCorner(narrow.page, { seq: 9, quote: "the ring stays still" });
    await checkCorner(narrow.page, { seq: 8, own: true, quote: "Does the running ring" });
    await narrow.context.close();

    const touch = await openPage(browser, {
        viewport: { width: 390, height: 844 },
        device: { hasTouch: true, isMobile: true },
        theme: "light",
        url: chat,
    });
    const touchRow = touch.page.locator('[data-event-id="9"]');
    const touchReply = touchRow.getByRole("button", { name: "Reply", exact: true });
    const touchCopy = touchRow.locator(".mj_SenderName").getByRole("button", { name: "Copy message", exact: true });
    assert.equal(
        await touchCopy.evaluate((el) => getComputedStyle(el).opacity),
        "1",
        "Copy is visible on the latest reply",
    );
    assert.equal(await touchReply.count(), 0, "Reply is hidden alongside the latest Copy");
    const olderRow = touch.page.locator('[data-event-id="5"]');
    const olderCopy = olderRow.getByRole("button", { name: "Copy message", exact: true });
    const olderReply = olderRow.getByRole("button", { name: "Reply", exact: true });
    assert.equal(await olderCopy.evaluate((el) => getComputedStyle(el).opacity), "0", "older replies keep Copy hidden");
    await olderRow.locator(".mj_Markdown").tap();
    const touchOpacity = () => olderReply.evaluate((el) => getComputedStyle(el).opacity);
    assert.equal(await touchOpacity(), "0", "tapping a message does not reveal the hover button");
    await olderRow.focus();
    await touch.page.keyboard.press("Tab");
    assert.equal(await olderReply.evaluate((el) => el.matches(":focus-visible")), true);
    assert.equal(await touchOpacity(), "1", "keyboard focus reveals Reply on a touch device");
    await touch.page.keyboard.press("Tab");
    assert.equal(await olderCopy.evaluate((el) => el.matches(":focus-visible")), true);
    assert.equal(await olderCopy.evaluate((el) => getComputedStyle(el).opacity), "1");
    await touch.context.close();
}

async function checkCorner(page, { seq, own = false, shot, quote }) {
    const row = page.locator(`[data-event-id="${seq}"]`);
    const bubble = row.locator(own ? ".mj_EventTile_line" : ".mj_Markdown");
    const reply = row.getByRole("button", { name: "Reply", exact: true });
    const opacity = () => reply.evaluate((el) => getComputedStyle(el).opacity);
    const copy = row.getByRole("button", { name: "Copy message", exact: true });
    const copyOpacity = () => copy.evaluate((el) => getComputedStyle(el).opacity);
    const sender = row.locator(".mj_SenderName");
    await reply.waitFor();
    await page.mouse.move(0, 0);
    assert.equal(await opacity(), "0", "Reply starts visually hidden");
    if (own) {
        assert.equal(await copy.count(), 0, "operator messages have no Copy corner");
    } else {
        assert.equal(await copyOpacity(), "0", "Copy starts visually hidden on desktop");
    }

    await bubble.hover();
    assert.equal(await opacity(), "1", "hover reveals Reply");
    if (!own) {
        assert.equal(await copyOpacity(), "1", "hover reveals Copy");
        const copyBox = await copy.boundingBox();
        const replyBox = await reply.boundingBox();
        assert.ok(replyBox.x + replyBox.width < copyBox.x, "the header actions sit side by side with a gap");
        assert.ok(copyBox.x >= 0 && copyBox.x + copyBox.width <= page.viewportSize().width, "Copy fits the viewport");
        await clearOfText(copy);
    }
    assert.equal(await reply.getAttribute("data-bridge"), null);
    const message = await bubble.boundingBox();
    const button = await reply.boundingBox();
    const center = { x: button.x + button.width / 2, y: button.y + button.height / 2 };
    if (own) {
        assert.ok(Math.abs(center.x - message.x) <= 1, "own Reply is centered on the outside edge");
        assert.ok(button.y < message.y && button.y + button.height > message.y, "own Reply overlaps the top edge");
    } else {
        const header = await sender.boundingBox();
        assert(button.y >= header.y && button.y + button.height <= header.y + header.height);
        assert(button.y + button.height <= message.y, "Reply fits in the header above the agent bubble");
    }
    assert.ok(button.x >= 0 && button.x + button.width <= page.viewportSize().width, "Reply fits the viewport");

    await clearOfText(reply);
    if (shot) {
        await page.screenshot({
            path: path.join(out, shot),
            clip: {
                x: Math.round(message.x) - (own ? 24 : 11),
                y: Math.round(message.y) - (own ? 14 : 33),
                width: own ? 350 : 410,
                height: own ? 60 : 79,
            },
        });
    }

    if (own) {
        // Cross the own bubble's corner from inside the message to the overhang.
        await page.mouse.move(message.x + 16, message.y + 3);
        await page.mouse.move(message.x + 2, message.y + 3, { steps: 14 });
        assert.equal(await reply.evaluate((el) => el.matches(":hover")), true, "Reply is reachable from the bubble");
        await page.mouse.move(message.x - 3, center.y, { steps: 8 });
        assert.equal(await reply.evaluate((el) => el.matches(":hover")), true, "the overhang is clickable");
    }
    await page.mouse.move(center.x, center.y, { steps: 8 });
    assert.equal(await reply.evaluate((el) => el.matches(":hover")), true);
    await page.mouse.click(center.x, center.y);
    const chip = page.locator(".mj_QuoteTray .mj_QuoteChip").filter({ hasText: quote });
    await chip.waitFor();

    await page.mouse.move(0, 0);
    assert.equal(await opacity(), "0", "leaving the row and button hides Reply");
    await chip.getByRole("button", { name: /Remove quote/ }).click();
    await row.focus();
    assert.equal(await opacity(), "1", "focus within the message reveals Reply");
    if (!own) await sender.locator("a").focus();
    await page.keyboard.press("Tab");
    assert.equal(await reply.evaluate((el) => el === document.activeElement), true, "Reply is in the row's tab order");
    if (!own) {
        await page.keyboard.press("Tab");
        assert.equal(
            await copy.evaluate((el) => el === document.activeElement),
            true,
            "Copy is in the row's tab order",
        );
        assert.equal(await copyOpacity(), "1", "keyboard focus reveals Copy");
        await page.keyboard.press("Shift+Tab");
    }
    await page.keyboard.press("Enter");
    await chip.waitFor();
    assert.equal(await page.locator(".mj_ComposerInput_input").evaluate((el) => el === document.activeElement), true);
}

async function clearOfText(button) {
    await button.evaluate((element) => {
        const button = element.getBoundingClientRect();
        const intersects = (rect) =>
            rect.left < button.right &&
            rect.right > button.left &&
            rect.top < button.bottom &&
            rect.bottom > button.top;
        const row = element.closest("[data-event-id]");
        const tile = row.closest(".mj_EventTile");
        for (const meta of tile.querySelectorAll(".mj_SenderName > :not(.mj_MessageActions), .mj_SendingLabel")) {
            if (intersects(meta.getBoundingClientRect()))
                throw new Error("A corner action covers the message metadata");
        }
        const text = document.createTreeWalker(row.querySelector(".mj_Markdown"), NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        for (let node = text.nextNode(); node; node = text.nextNode()) {
            if (!node.textContent.trim()) continue;
            range.selectNodeContents(node);
            if ([...range.getClientRects()].some(intersects))
                throw new Error("A corner action covers the message text");
        }
    });
}

async function checkCopy() {
    const phone = await webkit.launch();
    const before = process.argv.includes("--copy-before");
    const shots = process.env.COPY_SPOT_OUT ?? out;
    fs.mkdirSync(shots, { recursive: true });
    const failures = [];
    let cases = 0;
    const record = async (label, check) => {
        try {
            await check();
        } catch (error) {
            const failure = `${label}: ${error.message}`;
            console.error(failure);
            failures.push(failure);
        }
    };
    try {
        for (const width of before ? [390] : [360, 390, 430, 1280]) {
            for (const theme of before ? ["dark"] : ["light", "dark"]) {
                for (const coordinator of before ? [true] : [false, true]) {
                    const touch = width < 600;
                    const params = new URLSearchParams({
                        screen: "chats",
                        "look.chats": "new",
                        "look.shell": "new",
                        status: "1",
                        richText: "1",
                        theme,
                        copySpot: "Ready.",
                    });
                    if (coordinator) {
                        params.set("chat", "c-coord");
                        params.set("coordinator", "1");
                    }
                    const url = () => `${base}/?${params}`;
                    const { context, page, errors } = await openPage(touch ? phone : browser, {
                        viewport: { width, height: 844 },
                        device: touch ? { ...devices["iPhone 13"], deviceScaleFactor: 1 } : undefined,
                        installed: touch,
                        theme,
                        now: "2026-06-10T10:42:00Z",
                        url: url(),
                    });
                    await page.route("**/copy-spot.webp", (route) =>
                        route.fulfill({
                            path: fileURLToPath(new URL("../../fixtures/design/box-picture.webp", import.meta.url)),
                        }),
                    );
                    const copy = page.locator(".mj_CopyMessageCorner[data-latest]");
                    const bubble = page.locator('[data-event-id="66"] .mj_Markdown');
                    const label = `${width} ${theme} ${coordinator ? "Coordinator" : "chat"}`;
                    const load = async (body, sender = false) => {
                        params.set("copySpot", body);
                        if (sender) params.set("copySpotSender", "1");
                        else params.delete("copySpotSender");
                        await page.goto(url());
                        await copy.waitFor();
                        await page.evaluate(() => document.fonts.ready);
                        await bubble.scrollIntoViewIfNeeded();
                    };
                    try {
                        for (const sender of [false, true]) {
                            await load("Ready.", sender);
                            const [nearLimit, beyondLimit] = await lineLimit(bubble, sender);
                            const samples = {
                                word: "Ready.",
                                fits: nearLimit,
                                wraps: beyondLimit,
                                long: "The next example is ready for review, with the notes attached. "
                                    .repeat(8)
                                    .trim(),
                                code: "```js\nconst result = 'The sample is ready to review';\nconsole.log(result);\n```",
                                list: "- Compare the message controls with the sample text.\n- Check the next line as well.",
                                table: "| Example | Notes |\n| --- | --- |\n| A long sample for review | Ready |",
                                heading: "## The sample is ready for review\n\nHere are the notes.",
                                quote: "> The next sample is ready for review.",
                                image: "![The sample](/copy-spot.webp)",
                            };
                            for (const [kind, body] of Object.entries(samples)) {
                                await load(body, sender);
                                cases++;
                                await record(`${label} ${sender ? "with" : "without"} sender, ${kind}`, async () => {
                                    assert.equal(
                                        await copy
                                            .locator("xpath=ancestor::span[contains(@class,'mj_SenderName')]")
                                            .count(),
                                        Number(sender),
                                    );
                                    if (kind === "image")
                                        await bubble.locator("img").evaluate((image) => image.decode());
                                    if (["word", "fits", "wraps"].includes(kind)) {
                                        const lines = await bubble.locator("p").evaluate((paragraph) => {
                                            const range = document.createRange();
                                            range.selectNodeContents(paragraph);
                                            return range.getClientRects().length;
                                        });
                                        assert.equal(lines, kind === "wraps" ? 2 : 1);
                                    }
                                    const idle = await bubble.boundingBox();
                                    if (!touch) await bubble.hover();
                                    assert.deepEqual(
                                        await bubble.boundingBox(),
                                        idle,
                                        "hover leaves the bubble in place",
                                    );
                                    await cornerGeometry(copy);
                                    if (!touch) {
                                        await page.mouse.move(0, 0);
                                        await copy.focus();
                                        await cornerGeometry(copy);
                                    }
                                });
                            }
                        }
                        if (width === 390 && coordinator) {
                            await load("The sample is ready to review.");
                            if (theme === "dark") {
                                await page.screenshot({
                                    path: path.join(shots, `copy-${before ? "before" : "after"}.png`),
                                });
                            }
                            const priorBubble = await bubble.boundingBox();
                            await page.evaluate(() => document.dispatchEvent(new Event("fixture-reply")));
                            await page.locator('[data-event-id="67"] .mj_CopyMessageCorner[data-latest]').waitFor();
                            const settled = await bubble.boundingBox();
                            assert.equal(
                                await bubble
                                    .locator(".mj_CopyMessageCorner")
                                    .evaluate((el) => getComputedStyle(el).opacity),
                                "0",
                            );
                            await record(`${label} arrival`, async () => {
                                assert.deepEqual(
                                    [settled.width, settled.height],
                                    [priorBubble.width, priorBubble.height],
                                );
                            });
                            await load("The example and notes are ready to review.");
                            const composer = page.locator(".mj_Composer_wrapper");
                            await putBehind(copy, composer);
                            const jump = page.locator(".mj_JumpToBottom");
                            await jump.waitFor();
                            if (theme === "dark") {
                                await page.screenshot({
                                    path: path.join(shots, `copy-layer-${before ? "before" : "after"}.png`),
                                });
                            }
                            await record(`${label} composer near Send`, () => layerWins(page, copy, composer, false));
                            await putBehind(copy, jump);
                            await record(`${label} jump to latest`, () => layerWins(page, copy, jump, false));
                            // Keep Copy's shadow away from the capsule's transparent corners for
                            // the full rectangular screenshot comparison.
                            await load("The sample is ready to review.");
                            await putBehind(copy, composer);
                            await record(`${label} composer pixels`, () => layerWins(page, copy, composer));
                            const tabBar = page.locator(".mn_ShellTabBar");
                            await putBehind(copy, tabBar);
                            // The chat, the button with it, shows faintly through the glass of the tab bar and the search circle.
                            await record(`${label} tab bar`, () => layerWins(page, copy, tabBar, false));
                            const search = page.locator(".mn_ShellSearch");
                            await load("The example and notes are ready to review.");
                            await putBehind(copy, search);
                            await record(`${label} search circle`, () => layerWins(page, copy, search, false));
                            await page.getByRole("button", { name: "Session status", exact: true }).tap();
                            const sheet = page.locator(".mn_SessionStatusSheet");
                            await sheet.waitFor();
                            await record(`${label} sheet`, () => layerWins(page, copy, sheet));
                        }
                        if (touch && !before) {
                            for (const next of [
                                "Second.",
                                "- One",
                                "```\nnpm test\n```",
                                "> Quoted",
                                "| A |\n| --- |\n| 1 |",
                            ]) {
                                await load(`Here:\n\n${next}`);
                                await record(`${label} gap before ${JSON.stringify(next)}`, () => firstGap(bubble));
                            }
                        }
                        if (!touch && coordinator && theme === "light" && !before) {
                            await load("The sample is ready to review.");
                            await bubble.hover();
                            await page.screenshot({ path: path.join(shots, "desktop-after.png") });
                        }
                        assert.deepEqual(errors, [], label);
                    } finally {
                        await context.close();
                    }
                }
            }
        }
    } finally {
        await phone.close();
    }
    assert.equal(failures.length, 0, failures.join("\n"));
    console.log(`Copy geometry passed across ${cases} cases, plus arrival and overlay checks.`);
}

// Find the last whole word that fits the bubble's available first line.
async function lineLimit(bubble, sender) {
    return bubble.evaluate((element, hasSender) => {
        const parent = element.parentElement;
        if (hasSender) parent.style.width = "100%";
        element.style.width = "100%";
        const paragraph = element.querySelector("p");
        const range = document.createRange();
        range.selectNodeContents(paragraph);
        const first = "The";
        let last = first;
        const words =
            "sample review notes are clear and ready to share with the group after our next call this morning if needed with another example included for everyone ";
        for (const word of words.repeat(3).trim().split(" ")) {
            paragraph.textContent = `${last} ${word}`;
            range.selectNodeContents(paragraph);
            if (range.getClientRects().length > 1) return [last, paragraph.textContent];
            last = paragraph.textContent;
        }
        throw new Error("The calibration text did not wrap");
    }, sender);
}

// The block after the first paragraph keeps the normal 8 px between blocks.
async function firstGap(bubble) {
    const gap = await bubble.evaluate((element) => {
        const first = element.querySelector(":scope > p");
        const range = document.createRange();
        range.selectNodeContents(first);
        const line = range.getClientRects()[0];
        const half = (parseFloat(getComputedStyle(first).lineHeight) - line.height) / 2;
        return first.nextElementSibling.getBoundingClientRect().top - line.bottom - half;
    });
    assert.ok(Math.abs(gap - 8) <= 0.6, `${gap}px instead of 8px`);
}

async function cornerGeometry(copy) {
    await copy.evaluate((element) => {
        const button = element.getBoundingClientRect();
        const intersects = (rect) =>
            rect.left < button.right &&
            rect.right > button.left &&
            rect.top < button.bottom &&
            rect.bottom > button.top;
        const row = element.closest("[data-event-id]");
        const previous = document.querySelector('[data-event-id="65"]');
        if (button.width !== 20 || button.height !== 20) throw new Error("Copy hit target changed size");
        if (button.left < 0 || button.right > window.innerWidth) throw new Error("Copy extends past the viewport");
        if (
            getComputedStyle(element).opacity !== "1" ||
            !element.contains(document.elementFromPoint(button.x + button.width / 2, button.y + button.height / 2))
        )
            throw new Error("Copy is hidden or covered");
        for (const message of [previous, row]) {
            const text = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
            const range = document.createRange();
            for (let node = text.nextNode(); node; node = text.nextNode()) {
                if (!node.textContent.trim()) continue;
                range.selectNodeContents(node);
                if ([...range.getClientRects()].some(intersects))
                    throw new Error(`Copy overlaps text in message ${message.dataset.eventId}: ${node.textContent}`);
            }
            for (const block of message.querySelectorAll("th, td, img, .mj_CodeBlock_copy")) {
                if (intersects(block.getBoundingClientRect()))
                    throw new Error(`Copy overlaps ${block.className || block.tagName}`);
            }
        }
    });
}

async function putBehind(copy, overlay) {
    const box = await overlay.boundingBox();
    await copy.evaluate(
        (element, y) => {
            const panel = element.closest(".mj_ChatView_messagePanel");
            const button = element.getBoundingClientRect();
            panel.scrollTop += button.y + button.height / 2 - y;
        },
        box.y + box.height / 2,
    );
}

async function layerWins(page, copy, overlay, checkPixels = true) {
    const box = await copy.boundingBox();
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const clips = await overlay.boundingBox();
    assert.ok(
        point.x > clips.x && point.x < clips.x + clips.width && point.y > clips.y && point.y < clips.y + clips.height,
        `Copy center ${JSON.stringify(point)} is behind ${JSON.stringify(clips)}`,
    );
    const hit = await overlay.evaluate((element, { x, y }) => {
        const target = document.elementFromPoint(x, y);
        return element.contains(target) ? null : target?.outerHTML.slice(0, 200);
    }, point);
    assert.equal(hit, null, "the overlay owns the hit target");
    if (!checkPixels) return;
    const shown = await page.screenshot({ clip: clips });
    await copy.evaluate((button) => {
        button.style.visibility = "hidden";
    });
    const hidden = await page.screenshot({ clip: clips });
    await copy.evaluate((button) => {
        button.style.visibility = "";
    });
    assert.ok(shown.equals(hidden), "the overlay pixels are identical with Copy hidden");
}
