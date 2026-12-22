/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const out = path.join(OUT, "message-hover");
fs.mkdirSync(out, { recursive: true });
try {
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
} finally {
    await browser.close();
    server.close();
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
