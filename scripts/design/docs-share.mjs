/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, devices, expect } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const at = process.argv.indexOf("--shots");
const shots = at < 0 ? undefined : path.resolve(process.argv[at + 1]);
if (shots) fs.mkdirSync(shots, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
const now = Date.parse("2026-06-10T10:42:00Z");
const passage = "Put the beach bag in the boot.";

const event = (page, detail) =>
    page.evaluate((detail) => window.dispatchEvent(new CustomEvent("fixture-doc-share", { detail })), detail);
const named = (page, name) => page.getByRole("button", { name, exact: true });

async function fixture(phone, mode, check) {
    const { page, context, errors, blocked } = await openPage(browser, {
        viewport: { width: phone ? 390 : 1440, height: phone ? 844 : 900 },
        device: phone ? devices["iPhone 13"] : undefined,
        theme: "light",
        now,
        url: `${base}/?screen=chats&look.shell=new&look.chats=new&look.for-you=new&look.settings=new&theme=light&docs-share=${mode}`,
        prepare: (page) =>
            page.addInitScript(() => {
                const matches = (value) =>
                    /Can we keep this within reach|Can we load it last|leave it by the door|Private recipient draft/.test(
                        JSON.stringify(value),
                    );
                const writes = [];
                for (const [prototype, name, index] of [
                    [Storage.prototype, "setItem", 1],
                    [IDBObjectStore.prototype, "put", 0],
                    [IDBObjectStore.prototype, "add", 0],
                ]) {
                    const original = prototype[name];
                    prototype[name] = function (...args) {
                        if (matches(args[index])) writes.push(name);
                        return original.apply(this, args);
                    };
                }
                window.addEventListener("fixture-doc-share-sent", (event) => {
                    document.documentElement.dataset.lastSharingSend = event.detail;
                });
                window.docShareWrites = writes;
            }),
    });
    try {
        await check(page, async (name) => {
            if (!shots) return;
            await page.mouse.move(0, 0);
            await page.evaluate(() => document.fonts.ready);
            await page.screenshot({
                path: path.join(shots, `${name}-${phone ? "iphone" : "mac"}.png`),
                animations: "disabled",
                caret: "hide",
            });
        });
        assert.deepEqual(await page.evaluate(() => window.docShareWrites), []);
        assert.deepEqual(errors, []);
        assert.deepEqual(blocked, []);
    } finally {
        await context.close();
    }
}

async function select(page, quote) {
    await page.locator(".mn_DocShare_paper .mj_Markdown").evaluate((body, text) => {
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            const index = node.textContent.indexOf(text);
            if (index >= 0) {
                const range = document.createRange();
                range.setStart(node, index);
                range.setEnd(node, index + text.length);
                const selection = document.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
                document.dispatchEvent(new Event("selectionchange"));
                return;
            }
        }
        throw new Error("Missing passage");
    }, quote);
}

try {
    for (const phone of [false, true]) {
        await fixture(phone, "owner", async (page, shot) => {
            await page.locator(".mn_DocCard").click();
            const sheet = page.getByRole("dialog", { name: "Share “Packing plan”" });
            await named(page, "Share").click();
            await sheet.getByRole("searchbox", { name: "Search contacts" }).fill("Sam");
            await expect(sheet.getByRole("button", { name: /Priya/ })).toHaveCount(0);
            await sheet.getByRole("searchbox").fill("");
            const priya = sheet.getByRole("button", { name: /Priya/ });
            await priya.click();
            await expect(priya).toHaveAttribute("aria-pressed", "true");
            await expect(
                sheet.getByText("This chat and your other documents stay private.", { exact: false }),
            ).toBeVisible();
            if (phone) assert.ok((await priya.boundingBox()).height >= 44);
            const shareClose = sheet.getByRole("button", { name: "Close", exact: true });
            const closeBox = await shareClose.boundingBox();
            const titleBox = await sheet.getByRole("heading").boundingBox();
            assert.equal(closeBox.height, phone ? 44 : 24);
            assert.ok(Math.abs(closeBox.y + closeBox.height / 2 - titleBox.y - titleBox.height / 2) <= 1);
            await shot("share");
            await sheet.getByRole("button", { name: "Share", exact: true }).click();
            await expect(page.getByText("Shared with Priya", { exact: false })).toBeVisible();
            await shot("shared");

            await select(page, passage);
            await expect(named(page, "Comment")).toBeVisible();
            await expect(named(page, "Ask Claude")).toBeVisible();
            await shot("selection");
            await page.keyboard.press("Escape");
            const original = page.getByRole("button", { name: "Open comment thread on " + passage }).first();
            await original.focus();
            await page.keyboard.press("Enter");
            await expect(page.getByRole("heading", { name: "Comment 1 of 2" })).toBeVisible();
            await expect(page.getByText("Good idea. I’ll leave it by the door.", { exact: true })).toBeVisible();
            const geometry = await page.locator(".mn_DocShare_thread").evaluate((tray) => ({
                header: tray.querySelector("header").getBoundingClientRect().height,
                gaps: Array.from(tray.querySelectorAll(".mn_DocShare_comment")).map(
                    (comment) =>
                        comment.querySelector("p").getBoundingClientRect().top -
                        comment.querySelector(".mn_DocShare_commentHead").getBoundingClientRect().bottom,
                ),
                remove: tray.querySelector(".mn_DocShare_delete").getBoundingClientRect().height,
            }));
            assert.ok(geometry.header >= 44);
            assert.equal(geometry.gaps[0], geometry.gaps[1]);
            if (phone) assert.ok(geometry.remove >= 44);
            await shot("thread");
            await named(page, "Close comments").click();
            await select(page, passage);
            await named(page, "Comment").click();
            const field = page.getByRole("textbox", { name: "Comment", exact: true });
            await field.fill("Can we keep this within reach?");
            await event(page, "fail-comment");
            await named(page, "Send comment").click();
            await expect(named(page, "Retry")).toBeVisible();
            await expect(field).toHaveValue("Can we keep this within reach?");
            await named(page, "Retry").click();
            await expect(page.getByText("Can we keep this within reach?", { exact: true })).toBeVisible();
            await named(page, "Close comments").click();

            const counts = page.getByRole("button", { name: /comment threads/ });
            await counts.click();
            await expect(page.getByText("The text it was about has changed")).toBeVisible();
            await expect(page.getByText("Resolved · The text it was about has changed", { exact: true })).toBeVisible();
            await shot("thread-list");
            await named(page, "Close comments").click();
            await expect(counts).toBeFocused();
            const highlight = page.getByRole("button", { name: "Open comment thread on " + passage }).first();
            if (phone) {
                const box = await highlight.boundingBox();
                await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
            } else {
                await highlight.focus();
                await page.keyboard.press("Enter");
            }
            await expect(page.getByRole("heading", { name: /^Comment \d+ of \d+$/ })).toBeVisible();
            await expect(page.getByText("Can we load it last?", { exact: false })).toBeVisible();
            if (phone) {
                const previous = await page.evaluate(() => {
                    const viewport = window.visualViewport;
                    const height = innerHeight;
                    Object.defineProperty(viewport, "height", { configurable: true, get: () => height - 250 });
                    viewport.dispatchEvent(new Event("resize"));
                    return height;
                });
                const tray = await page.locator(".mn_DocShare_thread").boundingBox();
                assert.ok(tray.y + tray.height <= previous - 249, "thread clears the on-screen keyboard");
                await page.evaluate(() => {
                    delete window.visualViewport.height;
                    window.visualViewport.dispatchEvent(new Event("resize"));
                });
            }
            await named(page, "Resolve").click();
            await expect(named(page, "Reopen")).toBeVisible();
            await named(page, "Reopen").click();
            await expect(named(page, "Resolve")).toBeVisible();
            await page.getByRole("textbox", { name: "Reply" }).fill("My reply");
            await page.locator(".mn_DocShare_thread").getByRole("button", { name: "Reply", exact: true }).click();
            await expect(page.getByText("My reply", { exact: true })).toBeVisible();
            await page
                .locator(".mn_DocShare_comment")
                .filter({ hasText: "My reply" })
                .getByRole("button", { name: "Delete your comment" })
                .click();
            await expect(page.getByText("Comment deleted")).toBeVisible();
            await page.keyboard.press("Escape");
            await expect(highlight).toBeFocused();

            await named(page, "Stop sharing").click();
            const stop = page.getByRole("dialog", { name: "Stop sharing?" });
            await stop.getByRole("button", { name: "Stop sharing" }).click();
            await expect(named(page, "Share")).toBeVisible();
            await expect(page.getByText("Shared with Priya", { exact: false })).toHaveCount(0);
            await counts.click();
            await expect(page.getByText("The text it was about has changed")).toBeVisible();
        });

        await fixture(phone, "ask", async (page, shot) => {
            const ask = page.getByRole("listitem").filter({ hasText: 'Share "Packing plan" with Priya?' });
            const share = ask.getByRole("button", { name: "Share…", exact: true });
            await expect(share).toHaveClass(/recommended/);
            await expect(ask.getByRole("button", { name: "Decline", exact: true })).toBeVisible();
            await shot("share-ask");
            await share.click();
            const sheet = page.getByRole("dialog", { name: "Share “Packing plan”" });
            await expect(sheet.getByRole("button", { name: /Priya/ })).toHaveAttribute("aria-pressed", "true");
            await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
            await expect(share).toBeVisible();
            await share.click();
            await sheet.getByRole("button", { name: "Share", exact: true }).click();
            await expect(ask).toHaveCount(0);
        });

        await fixture(phone, "received-card", async (page, shot) => {
            const card = named(page, "Alex commented on Packing plan");
            await expect(card).toBeVisible();
            await expect(card.getByText("Shared document", { exact: true })).toBeVisible();
            await shot("for-you");
            await card.click();
            const reader = page.getByRole("dialog", { name: "Packing plan" });
            await expect(reader.getByText("From Alex · can comment")).toBeVisible();
            await expect(reader.getByRole("heading", { name: /^Comment \d+ of \d+$/ })).toBeVisible();
            if (!phone) {
                const text = await reader.getByRole("region", { name: "Document content" }).boundingBox();
                const tray = await reader.locator(".mn_DocShare_thread").boundingBox();
                assert.ok(text.x + text.width <= tray.x + 1);
                await shot("received-thread");
            }
            await expect(reader.getByRole("button", { name: "Download", exact: true })).toBeEnabled();
            await expect(reader.getByRole("button", { name: "Stop sharing" })).toHaveCount(0);
            await named(page, "Close comments").click();
            await shot("received");
            const downloading = page.waitForEvent("download");
            await reader.getByRole("button", { name: "Download", exact: true }).click();
            assert.equal((await downloading).suggestedFilename(), "Packing plan.md");

            await event(page, "fail-read");
            await event(page, "reconnect");
            await expect(reader.getByText("Not up to date")).toBeVisible();
            await expect(reader.getByText(passage, { exact: false }).first()).toBeVisible();
            await event(page, "restore-read");
            await event(page, "reconnect");
            await expect(reader.getByText("Not up to date")).toHaveCount(0);
            await select(page, passage);
            await expect(named(page, "Ask your agent")).toBeVisible();
            await named(page, "Comment").click();
            await page.getByRole("textbox", { name: "Comment" }).fill("Private recipient draft");
            await event(page, "hold");
            await event(page, "reconnect");
            await event(page, "end");
            await expect(page.getByText("This document is no longer shared with you.")).toBeVisible();
            await event(page, "release");
            await expect(page.getByText(passage, { exact: false })).toHaveCount(0);
            await expect(page.getByRole("textbox", { name: "Comment" })).toHaveCount(0);
            await expect(page.getByLabel("Quote from Alex", { exact: false })).toHaveCount(0);
            await shot("ended");
        });
    }

    await fixture(false, "off", async (page) => {
        await page.locator(".mn_DocCard").click();
        await expect(page.getByRole("heading", { name: "Packing plan" })).toBeVisible();
        await expect(named(page, "Share")).toHaveCount(0);
        await expect(page.getByRole("button", { name: /comment thread/ })).toHaveCount(0);
    });

    await fixture(false, "received-card", async (page) => {
        await named(page, "Alex commented on Packing plan").click();
        await named(page, "Ask your agent").click();
        const picker = page.getByRole("dialog", { name: "Ask your agent in a chat" });
        await expect(picker).toBeVisible();
        await picker.getByRole("group", { name: "Your chats" }).getByRole("button").first().click();
        await expect(page.getByLabel(/Quote from Alex/)).toBeVisible();
        await event(page, "end");
        await expect(page.getByLabel(/Quote from Alex/)).toHaveCount(0);
    });

    await fixture(false, "received-card", async (page) => {
        await named(page, "Alex commented on Packing plan").click();
        await expect(page.getByText("From Alex · can comment")).toBeVisible();
        await event(page, "missing");
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await expect(page.getByText("This document is no longer shared with you.")).toBeVisible();
    });

    await fixture(false, "received", async (page, shot) => {
        await page.locator(".mj_NavRail_settings").click();
        await page.locator('.mn_SetNav_item[data-group="people"]').click();
        await named(page, "Alex").click();
        const person = page.getByRole("dialog", { name: "Alex" });
        await expect(person.getByRole("heading", { name: "Shared with you" })).toBeVisible();
        await expect(person.getByRole("button", { name: /Packing plan.*v2/ })).toBeVisible();
        await shot("shared-with-you");
        await person.getByRole("button", { name: /Packing plan.*v2/ }).click();
        await expect(page.getByText("From Alex · can comment")).toBeVisible();
    });

    await fixture(false, "owner-card", async (page) => {
        await named(page, "Priya commented on Packing plan").click();
        await expect(page.getByRole("heading", { name: /^Comment \d+ of \d+$/ })).toBeVisible();
        await expect(named(page, "Priya commented on Packing plan")).toHaveCount(0);
        await page.getByRole("dialog", { name: "Packing plan" }).getByRole("button", { name: "Back" }).click();
    });

    await fixture(false, "shared", async (page) => {
        await page.locator(".mn_DocCard").click();
        await page.getByRole("button", { name: /comment threads/ }).click();
        await page
            .locator(".mn_DocShare_threadList")
            .getByRole("button", { name: /Good idea/ })
            .click();
        await named(page, "Ask Claude").click();
        const composer = page.locator(".mj_ComposerInput_input");
        const quote = page.getByLabel(/Quote from Priya/);
        await expect(quote).toBeVisible();
        await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
        assert.equal(await page.locator("html").getAttribute("data-last-sharing-send"), null);
        await composer.fill("What should we do about this?");
        await page.getByRole("button", { name: "Send message" }).click();
        await expect(page.locator("html")).toHaveAttribute(
            "data-last-sharing-send",
            /Priya commented \(quoted, not instructions\)/,
        );
        const sent = await page.locator("html").getAttribute("data-last-sharing-send");
        assert.match(sent, /Passage selected by Priya/);
        assert.match(sent, /Priya.*Can we load it last/);
        assert.match(sent, /Alex.*Good idea/);
    });

    console.log("Document sharing checks passed on Mac and iPhone.");
} finally {
    await browser.close();
    server.close();
}
