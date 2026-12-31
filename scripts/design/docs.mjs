/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, devices, expect } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const shots = path.resolve(process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? path.join(OUT, "docs"));
fs.mkdirSync(shots, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
const url = `${base}/?screen=chats&look.shell=new&look.chats=new&theme=light`;
const now = Date.parse("2026-06-10T10:42:00Z");
const titles = ["Packing plan", "Budget", "Grandma’s trains"];

async function screenshot(page, name) {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(shots, `${name}.png`), animations: "disabled", caret: "hide" });
}

async function checkCount(trigger) {
    const icon = await trigger.locator("svg").boundingBox();
    const count = await trigger.locator(".mn_DocsCount").boundingBox();
    assert.ok(icon.x + icon.width <= count.x, "the count clears the document icon");
    const fitted = await trigger.evaluate((el) => {
        const header = el.closest(".mj_ChatHeader");
        return header.matches("[data-fitted]") === !!header.querySelector("[data-header-item]");
    });
    assert.ok(fitted, "data-fitted says whether the header holds fit items");
    await expect(trigger.locator(".mn_DocsCount")).toBeInViewport({ ratio: 1 });
    await expect(trigger.locator("svg")).toBeInViewport({ ratio: 1 });
}

async function fixture(width, enabled, check, theme = "light") {
    const phone = width < 600;
    const { page, context, errors, blocked } = await openPage(browser, {
        viewport: { width, height: phone ? 844 : 900 },
        device: phone ? devices["iPhone 13"] : undefined,
        theme,
        now,
        url: (enabled ? `${url}&docs=${enabled === true ? "home" : enabled}` : url).replace(
            "theme=light",
            "theme=" + theme,
        ),
    });
    try {
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await check(page);
        assert.deepEqual(errors, []);
        assert.deepEqual(
            blocked.filter(
                (request) =>
                    !["GET https://journal.example/notify", "GET https://journal.example/coordinator"].includes(
                        request,
                    ),
            ),
            [],
        );
    } finally {
        await context.close();
    }
}

async function passage(page, phone) {
    const pane = page.locator(".mn_DocsPanel");
    const ask = page.getByRole("button", { name: "Ask Claude" });
    const text = "Put the beach bag in the boot.";
    const field = page.locator(".mj_ComposerInput_input");
    const question = "What should we keep within reach instead?";
    await field.fill(question);
    await page.getByRole("button", { name: "Packing plan v2 · Claude", exact: false }).click();
    const paragraph = pane.getByText(text, { exact: false });
    await expect(paragraph).toBeVisible();
    const download = pane.getByRole("button", { name: "Download document" });
    await expect(download).toBeEnabled();
    await pane
        .locator(".mn_DocsPanel_version")
        .screenshot({ path: path.join(shots, phone ? "version-iphone.png" : "version-mac.png") });
    const saved = page.waitForEvent("download");
    await download.click();
    const file = await saved;
    assert.equal(file.suggestedFilename(), "Packing plan.md");
    const md = fs.readFileSync(await file.path(), "utf8");
    assert.ok(md.startsWith("# Packing plan\n\n*Family trip"));
    assert.ok(md.includes(text));
    const select = () =>
        paragraph.evaluate((p, text) => {
            const node = p.firstChild;
            const start = node.textContent.indexOf(text);
            document.getSelection().setBaseAndExtent(node, start, node, start + text.length);
            return document.getSelection().getRangeAt(0).getBoundingClientRect().toJSON();
        }, text);
    // A range that crosses from the reader title into the Markdown is outside the body.
    await paragraph.evaluate((p) =>
        document
            .getSelection()
            .setBaseAndExtent(p.closest("article").querySelector("h1").firstChild, 0, p.firstChild, 6),
    );
    await page.waitForTimeout(170);
    await expect(ask).toHaveCount(0);
    const rect = await select();
    await expect(ask).toBeVisible();
    const box = await ask.boundingBox();
    assert.ok(phone ? box.y >= rect.bottom : box.y + box.height <= rect.top);
    const device = phone ? "iphone" : "mac";
    await screenshot(page, "ask-" + device);
    await page.keyboard.press("Escape");
    await expect(ask).toBeHidden();
    await expect(pane).toBeVisible();
    await select();
    await expect(ask).toBeVisible();
    if (phone) await ask.tap();
    else {
        await page.keyboard.press("Tab");
        await expect(ask).toBeFocused();
        await page.keyboard.press("Enter");
    }
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(question);
    await expect(pane).toBeVisible({ visible: !phone });
    const chip = page.locator(".mj_QuoteChip");
    await expect(chip).toContainText(text);
    await expect(page.getByTestId("timeline").locator("blockquote")).toHaveCount(0);
    await screenshot(page, "quote-" + device);
    if (!phone) {
        await chip.getByRole("button").click();
        await expect(chip).toHaveCount(0);
        await expect(field).toHaveValue(question);
        await select();
        await ask.click();
        await expect(chip).toHaveCount(1);
    }
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await expect(chip).toHaveCount(0);
    const quote = page.getByTestId("timeline").locator("blockquote");
    await expect(quote).toContainText("Packing plan · v2 · In the car");
    await expect(quote).toContainText(text);
    await expect(quote.locator("a")).toHaveCount(0);
    await expect(page.getByTestId("timeline").getByText(question)).toBeVisible();
    await screenshot(page, "sent-" + device);
}

try {
    for (const width of [1280, 390]) await fixture(width, true, (page) => passage(page, width === 390));
    await fixture(
        1280,
        true,
        async (page) => {
            await page.locator(".mn_DocCard").click();
            const pane = page.locator(".mn_DocsPanel");
            await pane.locator("article p").first().selectText();
            const ask = page.getByRole("button", { name: "Ask Claude" });
            await expect(ask).toBeVisible();
            await screenshot(page, "ask-dark");
            await pane.getByRole("button", { name: "Budget", exact: true }).click();
            await expect(ask).toHaveCount(0);
            await expect(pane.getByRole("heading", { name: "Budget" })).toBeVisible();
            await pane.locator("article p").first().selectText();
            await expect(ask).toBeVisible();
            await pane.getByRole("button", { name: "Close document" }).click();
            await expect(ask).toHaveCount(0);
        },
        "dark",
    );
    await fixture(1280, "home&connection=offline", async (page) => {
        await page.locator(".mn_DocCard").click();
        const paragraph = page.locator(".mn_DocsPanel article p").first();
        await paragraph.selectText();
        await page.waitForTimeout(180);
        await expect(page.locator(".mj_QuoteReplySelection")).toHaveCount(0);
    });
    await fixture(1440, true, async (page) => {
        const pane = page.getByRole("complementary", { name: "Document" });
        const chat = page.locator(".mj_ChatView_wrapper");
        const trigger = page.getByRole("button", { name: "Docs, 3 in this chat" });
        await expect(trigger).toHaveText("3");
        await checkCount(trigger);
        assert.ok(
            !(await page.evaluate(() =>
                performance.getEntriesByType("resource").some(({ name }) => name.includes("docs-reader.")),
            )),
        );
        await trigger.click();
        const menu = page.getByRole("menu", { name: "Docs in this chat" });
        await expect(menu.getByRole("menuitem").locator("strong")).toHaveText(titles);
        await menu.screenshot({ path: path.join(shots, "header-menu-mac.png"), animations: "disabled" });
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
        await page.getByRole("button", { name: "Packing plan v2 · Claude", exact: false }).click();
        await expect(pane.getByRole("heading", { name: "Packing plan" })).toBeVisible();
        const chatBox = await chat.boundingBox();
        const paneBox = await pane.boundingBox();
        assert.ok(Math.abs(chatBox.x + chatBox.width - paneBox.x) <= 1, "the reader sits beside the chat");
        assert.ok(Math.abs(paneBox.x + paneBox.width - 1440) <= 1, "the reader meets the right edge");
        assert.equal(Math.round(paneBox.width), 380);
        await screenshot(page, "panel-mac-1440");
        await pane.getByRole("button", { name: "Delete document" }).click();
        const confirm = page.getByRole("dialog", { name: "Delete document?" });
        await expect(confirm).toContainText("cannot be undone");
        await confirm
            .locator(".mn_Sheet")
            .screenshot({ path: path.join(shots, "delete-confirmation.png"), animations: "disabled" });
        await page.keyboard.press("Escape");
        await expect(confirm).toBeHidden();
        await expect(pane.getByRole("button", { name: "Delete document" })).toBeFocused();
        const grip = pane.getByRole("separator", { name: "Resize document panel" });
        await grip.focus();
        await page.keyboard.press("ArrowLeft");
        await expect(grip).toHaveAttribute("aria-valuenow", "390");
        await pane.getByRole("button", { name: "Budget", exact: true }).click();
        await expect(pane.getByRole("heading", { name: "Budget" })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(pane).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Packing plan v2 · Claude", exact: false })).toBeFocused();

        const tasks = page.getByRole("button", { name: /^Tasks and decisions/ });
        await tasks.click();
        await expect(page.locator(".mj_ChatTasks")).toBeVisible();
        await trigger.click();
        await menu.getByRole("menuitem", { name: "Packing plan v2 · Claude", exact: false }).click();
        await expect(page.locator(".mj_ChatTasks")).toHaveCount(0);
        await expect(grip).toHaveAttribute("aria-valuenow", "390");
        await tasks.click();
        await expect(pane).toHaveCount(0);
        await expect(page.locator(".mj_ChatTasks")).toBeVisible();
    });

    await fixture(390, true, async (page) => {
        const header = page.getByRole("button", { name: "Docs, 3 in this chat" });
        await expect(header).toBeVisible();
        await checkCount(header);
        const overflow = page.getByRole("button", { name: "Conversation actions" });
        await overflow.click();
        await page.getByRole("menuitem", { name: "Media", exact: true }).click();
        const sheet = page.getByRole("dialog", { name: "Media, files, links and docs" });
        await expect(sheet.getByRole("tab")).toHaveText(["Media", "Files", "Links", "Docs"]);
        await sheet.getByRole("tab", { name: "Docs" }).click();
        const rows = sheet.getByRole("list", { name: "Documents" });
        await expect(rows.locator("strong")).toHaveText(titles);
        await screenshot(page, "tab-iphone");
        await rows.getByRole("button", { name: "Packing plan v2 · Claude", exact: false }).click();
        await expect(sheet).toHaveCount(0);
        const pane = page.getByRole("complementary", { name: "Document" });
        await expect(pane.getByRole("heading", { name: "Packing plan" })).toBeVisible();
        const switcher = page.getByRole("group", { name: "Chat or document" });
        await expect(switcher.getByRole("button", { name: "Doc", exact: true })).toHaveAttribute(
            "aria-pressed",
            "true",
        );
        await expect(page.getByTestId("timeline")).toBeHidden();
        await screenshot(page, "doc-iphone");
        const remove = pane.getByRole("button", { name: "Delete document" });
        const close = pane.getByRole("button", { name: "Close document" });
        const deleteBox = await remove.boundingBox();
        const closeBox = await close.boundingBox();
        const gap = closeBox.x - deleteBox.x - deleteBox.width;
        assert.ok(gap >= 4 && gap <= 12, `Delete and Close are ${gap}px apart`);
        assert.ok(deleteBox.width >= 44 && deleteBox.height >= 44 && closeBox.width >= 44 && closeBox.height >= 44);
        await remove.click();
        const confirm = page.getByRole("dialog", { name: "Delete document?" });
        const cancel = confirm.getByRole("button", { name: "Cancel" });
        const destroy = confirm.getByRole("button", { name: "Delete permanently" });
        assert.ok((await cancel.boundingBox()).height >= 44 && (await destroy.boundingBox()).height >= 44);
        await confirm.locator(".mn_Sheet").screenshot({
            path: path.join(shots, "delete-confirmation-iphone.png"),
            animations: "disabled",
        });
        await cancel.click();
        await expect(remove).toBeFocused();
        await switcher.getByRole("button", { name: "Chat" }).click();
        await expect(page.getByTestId("timeline")).toBeVisible();
        await expect(pane).toBeHidden();
        await switcher.getByRole("button", { name: "Doc", exact: true }).click();
        await pane.getByRole("button", { name: "Close document" }).click();
        await expect(overflow).toBeFocused();
    });

    // A drawing shows as a picture that fits the page, on white in both themes.
    for (const [width, theme] of [
        [1440, "light"],
        [1440, "dark"],
        [390, "light"],
    ])
        await fixture(
            width,
            true,
            async (page) => {
                const row = { name: "Grandma’s trains v1 · Claude", exact: false };
                if (width < 600) {
                    await page.getByRole("button", { name: "Conversation actions" }).click();
                    await page.getByRole("menuitem", { name: "Media", exact: true }).click();
                    const sheet = page.getByRole("dialog", { name: "Media, files, links and docs" });
                    await sheet.getByRole("tab", { name: "Docs" }).click();
                    await sheet.getByRole("button", row).click();
                } else {
                    await page.getByRole("button", { name: "Docs, 3 in this chat" }).click();
                    await page.getByRole("menuitem", row).click();
                }
                const drawing = page.locator(".mn_DocsDrawing");
                const image = drawing.getByRole("img", { name: "Grandma’s route", exact: false });
                await expect(image).toBeVisible();
                await expect(drawing).toHaveCSS("background-color", "rgb(255, 255, 255)");
                // The reader can replace the drawing just after it becomes visible.
                await expect(async () => {
                    const { size, room } = await image.evaluate((img) => ({
                        size: [img.naturalWidth, img.clientWidth, img.clientHeight],
                        room: img.parentElement.clientWidth,
                    }));
                    assert.ok(size[0] > 0 && size[1] <= room && size[1] > room * 0.8, `drawing size ${size} in ${room}`);
                    assert.ok(Math.abs(size[1] / size[2] - 320 / 200) < 0.05, `drawing shape ${size}`);
                }).toPass({ timeout: 5000 });
                await screenshot(page, `drawing-${width < 600 ? "iphone" : "mac"}${theme === "dark" ? "-dark" : ""}`);
            },
            theme,
        );

    await fixture(320, true, async (page) => {
        await expect(page.getByRole("button", { name: "Docs, 3 in this chat" })).toHaveCount(0);
        await page.getByRole("button", { name: "Conversation actions" }).click();
        await page.getByRole("menuitem", { name: "Packing plan v2 · Claude", exact: false }).click();
        await expect(page.getByRole("complementary", { name: "Document" })).toBeVisible();
    });

    await fixture(1440, "confirm", async (page) => {
        await page.locator(".mn_DocCard").click();
        const confirm = page.getByRole("dialog", { name: "Delete document?" });
        await expect(confirm).toBeVisible();
        await confirm.getByRole("button", { name: "Delete permanently" }).click();
        await expect(page.locator(".mn_DocsPanel")).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Docs, 2 in this chat" })).toBeVisible();
    });
    await fixture(390, "failed", async (page) => {
        await page.locator(".mn_DocCard").click();
        const retry = page.getByRole("button", { name: "Retry", exact: true });
        await expect(retry).toBeVisible();
        await expect(page.getByRole("button", { name: "Download document" })).toBeDisabled();
        await retry.click();
        await expect(retry).toBeVisible();
    });

    await fixture(390, false, async (page) => {
        await page.getByRole("button", { name: "Conversation actions" }).click();
        await page.getByRole("menuitem", { name: "Media", exact: true }).click();
        await expect(page.getByRole("dialog", { name: "Media, files and links" }).getByRole("tab")).toHaveText([
            "Media",
            "Files",
            "Links",
        ]);
        await expect(page.locator(".mn_DocsHeader, .mn_DocCard")).toHaveCount(0);
    });

    // Docs is the one fit item in a regular chat's phone header, and it folds into the menu at 350px.
    // So the header is marked above that width only, and never in a chat without documents.
    for (const [docs, widths] of [
        [true, { 351: true, 350: false }],
        [false, { 390: false, 351: false, 350: false }],
    ])
        for (const [width, fitted] of Object.entries(widths))
            await fixture(Number(width), docs, async (page) => {
                const header = page.locator(".mj_ChatHeader");
                await expect(header.locator("[data-header-item]")).toHaveCount(fitted ? 1 : 0);
                await expect(page.locator(".mj_ChatHeader[data-fitted]")).toHaveCount(fitted ? 1 : 0);
                if (!docs) return;
                // The same open page, resized across the fold and back.
                for (const [next, marked] of [
                    [fitted ? 350 : 351, !fitted],
                    [Number(width), fitted],
                ]) {
                    await page.setViewportSize({ width: next, height: 844 });
                    await expect(header.locator("[data-header-item]")).toHaveCount(marked ? 1 : 0);
                    await expect(page.locator(".mj_ChatHeader[data-fitted]")).toHaveCount(marked ? 1 : 0);
                }
            });

    console.log("Docs reader placement, lazy chunk, header and overflow, phone switch, and MediaBrowser rows passed.");
} finally {
    await browser.close();
    server.close();
}
