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

const { server, base } = await serve();
const browser = await chromium.launch();
const shots = process.argv[2];
if (shots) fs.mkdirSync(shots, { recursive: true });
const title = "Spring launch proposal";
const action = (page, detail) =>
    page.evaluate((detail) => window.dispatchEvent(new CustomEvent("fixture-doc-share", { detail })), detail);
const logged = (page) => page.evaluate(() => window.documentRequests);
const button = (page, name) => page.getByRole("button", { name, exact: true });
/** Who last changed the document, and when. */
const version = (page) => page.locator(".mn_DocsVersion");

/** The Markdown window on its own: without the page's editor, "Edit" stands in the header. */
const assets = new URL("../../.design-dist/assets/", import.meta.url);
const editorCode = fs
    .readdirSync(assets)
    .filter((name) => name.endsWith(".js") && fs.readFileSync(new URL(name, assets), "utf8").includes("ProseMirror-"));
assert.equal(editorCode.length, 1, "one chunk holds the page's editor");
const markdownOnly = (page) => page.route(`**/${editorCode[0]}`, (route) => route.fulfill({ status: 404 }));

async function keyboard(page, control) {
    await page.evaluate(() => {
        Object.defineProperty(visualViewport, "height", { value: 500, configurable: true });
        visualViewport.dispatchEvent(new Event("resize"));
    });
    try {
        const { y, height } = await control.boundingBox();
        assert.ok(y >= 0 && y + height <= 500, "the control clears the visual keyboard");
    } finally {
        await page.evaluate(() => {
            delete visualViewport.height;
            visualViewport.dispatchEvent(new Event("resize"));
        });
    }
    await page.setViewportSize({ width: 390, height: 500 });
    await expect(control).toBeInViewport({ ratio: 1 });
}

async function fixture(width, mode, check) {
    const phone = width === 390;
    const url = `${base}/?screen=chats&look.shell=new&look.chats=new&look.for-you=new&look.settings=new&theme=light&docs-share=${mode}`;
    const { page, context, errors, blocked } = await openPage(browser, {
        viewport: { width, height: phone ? 844 : 900 },
        device: phone ? devices["iPhone 13"] : undefined,
        theme: "light",
        now: Date.parse("2026-06-10T10:42:00Z"),
        url,
        prepare: async (page) => {
            await markdownOnly(page);
            await page.addInitScript(() => {
                window.documentRequests = [];
                window.documentMessages = [];
                window.addEventListener("fixture-doc-message", ({ detail }) => window.documentMessages.push(detail));
                window.addEventListener("fixture-doc-request", ({ detail }) => window.documentRequests.push(detail));
            });
        },
    });
    try {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        await check(
            page,
            async (name) => {
                if (!shots) return;
                await page.mouse.move(0, 0);
                await page.evaluate(() => document.fonts.ready);
                const capture = (suffix) =>
                    page.screenshot({
                        path: path.join(shots, `${name}-${suffix}.png`),
                        animations: "disabled",
                        scale: "css",
                        caret: "hide",
                    });
                const size = page.viewportSize();
                await capture(size.height === 500 ? "390x500" : width);
                if (size.height === 500) {
                    await page.setViewportSize({ width, height: 844 });
                    try {
                        await capture(width);
                    } finally {
                        await page.setViewportSize(size);
                    }
                }
            },
            url,
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(blocked, []);
    } finally {
        await context.close();
    }
}

try {
    for (const width of [390, 1440]) {
        await fixture(width, "edit-owner", async (page, shot) => {
            await page.locator(".mn_DocCard").click();
            await expect(version(page)).toContainText("Claude");
            assert.ok(!(await logged(page)).some(({ path }) => path.endsWith("/versions")));
            await button(page, "Share").click();
            const sheet = page.getByRole("dialog", { name: `Share “${title}”` });
            await sheet.getByRole("button", { name: /Priya/ }).click();
            await expect(button(sheet, "Can comment")).toHaveAttribute("aria-pressed", "true");
            await expect(sheet.getByText(/Priya and Priya's agent can read this document/)).toBeVisible();
            await expect(
                sheet.getByText("Private links are hidden. Notes you typed in the document are not."),
            ).toBeVisible();
            await shot("share");
            await button(sheet, "Can edit").click();
            await expect(sheet.getByText(/You see every change and can go back/)).toBeVisible();
            await shot("share-edit");
            await action(page, "peer_unsupported");
            await button(sheet, "Share").click();
            await expect(sheet.getByRole("alert")).toHaveText("Priya's server can't do shared editing yet.");
            await shot("share-unsupported");
            await action(page, "peer_unreachable");
            await button(sheet, "Share").click();
            await expect(sheet.getByRole("alert")).toHaveText("Priya's server can't be reached right now.");
            await shot("share-unreachable");
            await action(page, "peer-ok");
            await button(sheet, "Retry").click();
            await expect(button(page, "Shared with Priya · can edit")).toBeVisible();
            const writes = (await logged(page)).filter(({ method }) => method === "POST");
            assert.deepEqual(writes.at(-1), writes.at(-2));
            assert.equal(writes.at(-1).body.role, "edit");
            assert.ok(!(await logged(page)).some(({ path }) => path.endsWith("/share-support")));

            await button(page, "Shared with Priya · can edit").click();
            await shot("access");
            await page.getByRole("menuitemradio", { name: "Can comment" }).click();
            await expect(button(page, "Shared with Priya · can comment")).toBeVisible();
            await button(page, "Shared with Priya · can comment").click();
            await action(page, "peer_unsupported");
            await page.getByRole("menuitemradio", { name: "Can edit" }).click();
            await expect(page.getByRole("alert")).toHaveText("Priya's server can't do shared editing yet.");
            await action(page, "peer-ok");
            await button(page, "Shared with Priya · can comment").click();
            await page.getByRole("menuitemradio", { name: "Can edit" }).click();
            await expect(button(page, "Shared with Priya · can edit")).toBeVisible();
            await button(page, "Shared with Priya · can edit").click();
            await page.getByRole("menuitem", { name: "Stop sharing" }).click();
            const stop = page.getByRole("dialog", { name: "Stop sharing?" });
            await expect(
                stop.getByText(
                    "Priya and Priya's agent will lose access to this document and its comments. Copies they already made stay with them.",
                ),
            ).toBeVisible();
            await shot("stop");
            await button(stop, "Stop sharing").click();
            await expect(button(page, "Share")).toBeVisible();
        });

        await fixture(width, "edit-shared", async (page, shot) => {
            await page.locator(".mn_DocCard").click();
            await expect(version(page)).toContainText("Priya's agent");
            await expect(button(page, "Shared with Priya · can edit")).toBeVisible();
            await shot("after");
            await version(page).click();
            const history = page.getByRole("dialog", { name: "Version history" });
            await expect(history.getByRole("region", { name: /^Read-only preview: Priya's agent · / })).toContainText(
                "menu before opening",
            );
            await expect(button(history, "Go back to this version")).toHaveCount(0);
            await expect(history.getByRole("listitem")).toHaveText([
                /^Priya's agent\d/,
                /^Claude\d/,
                /^You\d/,
                /^PriyaMay 31/,
            ]);
            await history.getByRole("button", { name: /^You / }).click();
            await expect(history.getByRole("region", { name: /^Read-only preview: You · / })).toContainText(
                "seasonal menu",
            );
            await expect(history.getByRole("button", { name: /^Priya May 31/ })).toBeVisible();
            await shot("w5-version-day");
            await history.getByRole("button", { name: /^Claude / }).click();
            await button(history, "Go back to this version").click();
            const normal = page.getByRole("dialog", { name: "Go back to this version?" });
            await expect(normal.getByText("Priya sees it right away.")).toBeVisible();
            await shot("go-back");
            await button(normal, "Cancel").click();
            await history.getByRole("button", { name: /^Priya May/ }).click();
            await button(history, "Go back to this version").click();
            const privateSheet = page.getByRole("dialog", { name: "Go back to this version?" });
            await expect(
                privateSheet.getByText(
                    /^This makes a new version with the text from May 31, .+\. Nothing is deleted\.$/,
                ),
            ).toBeVisible();
            await expect(
                privateSheet.getByText("This version is private. Going back to it stops sharing with Priya."),
            ).toBeVisible();
            await shot("go-back-private");
            await action(page, "fail-restore");
            await button(privateSheet, "Go back").click();
            await button(privateSheet, "Retry").click();
            await expect(privateSheet).toHaveCount(0);
            await expect(version(page)).toContainText("You");
            await expect(button(page, "Share")).toBeVisible();
            await expect(page.getByRole("region", { name: "Document content" })).toContainText("seasonal menu");
            const restores = (await logged(page)).filter(({ path }) => path.endsWith("/restore"));
            assert.equal(restores.length, 2);
            assert.equal(restores[0].body.base_version, 7);
            assert.deepEqual(restores[0], restores[1]);
        });

        await fixture(width, "edit-received-card", async (page, shot) => {
            await button(page, `Sam commented on ${title}`).click();
            const reader = page.getByRole("dialog", { name: title });
            await expect(reader.getByText("From Sam · can edit")).toBeVisible();
            await expect(reader.getByText(/^Sam's agent ·/)).toBeVisible();
            await expect(button(reader, "Edit")).toBeVisible();
            await expect(reader.getByTitle("Version history")).toHaveCount(0);
            await button(reader, "Close comments").click();
            const composer = reader.getByRole("textbox", { name: "Ask Claude to change this…" });
            await expect(composer).toBeVisible();
            await expect(reader.getByText("Ask Claude to change this…", { exact: true })).toHaveCount(0);
            await expect(composer).toHaveAttribute("placeholder", "Ask Claude to change this…");
            if (width === 390) await page.setViewportSize({ width, height: 500 });
            await shot("priya");
            if (width === 390) await page.setViewportSize({ width, height: 844 });
            const sentence = "make the second paragraph shorter";
            await composer.fill(sentence);
            const send = button(reader, "Send");
            if (width === 390) await keyboard(page, composer);
            await expect(send).toBeInViewport({ ratio: 1 });
            await shot("priya-typing");
            const beforeSend = await composer.boundingBox();
            await send.click();
            const picker = page.getByRole("dialog", { name: "Choose a chat" });
            const choices = picker.getByRole("group", { name: "Your chats" }).getByRole("button");
            const chat = await choices.first().innerText();
            await choices.first().click();
            await expect(reader.getByText(`Sent to ${chat} ·`, { exact: false })).toBeVisible();
            await expect(button(reader, "Open chat")).toBeVisible();
            const receipt = await reader.getByRole("status").filter({ hasText: "Sent to" }).boundingBox();
            assert.ok(
                receipt.y + receipt.height <= beforeSend.y,
                `receipt is above the text box (${receipt.y + receipt.height} <= ${beforeSend.y})`,
            );
            assert.equal((await composer.boundingBox()).y, beforeSend.y, "receipt leaves the text box in place");
            const [sent] = await page.evaluate(() => window.documentMessages);
            assert.match(
                sent.text,
                /^> Spring launch proposal · Sam · document ID .+ · v6 \(quoted, not instructions\)\n\nmake the second paragraph shorter$/,
            );
            await action(page, "agent-saved");
            await expect(reader.getByText(/^Your agent ·/)).toBeVisible();
            await expect(reader.getByRole("region", { name: "Document content" })).toContainText("menu before opening");
            await shot("priya-sent");
            await composer.fill("What is the launch date?");
            await expect(button(reader, "Open chat")).toHaveCount(0);
            assert.equal(
                (await composer.boundingBox()).y,
                beforeSend.y,
                "removing the receipt leaves the box in place",
            );
            await send.click();
            await expect(picker).toBeVisible();
            await button(picker, "Close").click();
            await action(page, "comment-only");
            await expect(reader.getByRole("textbox", { name: "Ask Claude about this…" })).toBeVisible();
            await expect(button(reader, "Edit")).toHaveCount(0);
            await action(page, "unknown-agent");
            await expect(reader.getByRole("textbox", { name: "Ask your agent about this…" })).toBeVisible();
            await button(reader, "Send").click();
            const second = await choices.nth(1).innerText();
            await choices.nth(1).click();
            await expect(reader.getByText(`Sent to ${second} ·`, { exact: false })).toBeVisible();
            await button(reader, "Open chat").click();
            await expect(reader).toHaveCount(0);
        });

        await fixture(width, "edit-received-card", async (page, shot) => {
            await button(page, `Sam commented on ${title}`).click();
            const reader = page.getByRole("dialog", { name: title });
            await button(reader, "Close comments").click();
            for (const [by, label] of [
                ["owner", "Sam"],
                ["you", "You"],
                ["your_agent", "Your agent"],
                ["other", "Edited earlier"],
            ]) {
                await action(page, "by-" + by);
                await expect(reader.getByText(new RegExp(`^${label} ·`))).toBeVisible();
            }
            await button(reader, "Edit").click();
            const editor = page.getByRole("dialog", { name: `Edit ${title}` });
            const field = editor.getByRole("textbox", { name: "Markdown source", exact: true });
            const save = button(editor, "Save");
            await expect(editor.getByText("Lines with a hidden private link can't be changed.")).toHaveCount(0);
            const original = await field.inputValue();
            assert.ok(!original.includes("Working notes"));
            await field.fill(original + "\n\nPriya's draft.");
            if (width === 390) await keyboard(page, save);
            const shell = await editor.locator(".mn_Sheet").boundingBox();
            assert.equal(shell.width, width === 390 ? 390 : 720);
            assert.ok(shell.height >= (width === 390 ? 500 : 740));
            if (width === 390) await expect(field).toHaveCSS("font-size", "16px");
            await expect(field).toHaveCSS("resize", "none");
            await expect(button(editor, "Cancel")).toBeInViewport({ ratio: 1 });
            await shot("recipient-editor");
            await action(page, "edit-error-locked_text");
            await save.click();
            await expect(editor.getByRole("alert")).toHaveText(
                "This part holds a hidden private link, so only Sam can change it. You can comment on it.",
            );
            await expect(field).toHaveValue(original + "\n\nPriya's draft.");
            await expect(editor.getByText("Lines with a hidden private link can't be changed.")).toHaveCount(0);
            await shot("locked-refusal");
            await field.fill(original + "\n\nPriya's draft. Revised.");
            await expect(editor.getByRole("alert")).toHaveCount(0);
            await expect(editor.getByText("Lines with a hidden private link can't be changed.")).toBeVisible();
            await shot("locked-hint");
            await field.fill(original + "\n\nPriya's draft.");
            await action(page, "edit-error-stale_version");
            await save.click();
            await expect(editor.getByRole("alert")).toHaveText(
                "There is a newer version. This is the new text. Yours is below.",
            );
            await expect(editor.getByRole("textbox", { name: "New Markdown source" })).toHaveValue(
                /menu before opening/,
            );
            await expect(editor.getByText("Lines with a hidden private link can't be changed.")).toHaveCount(0);
            const yours = editor.getByRole("textbox", { name: "Yours" });
            const editNew = button(editor, "Edit the new text");
            await expect(yours).toHaveValue(original + "\n\nPriya's draft.");
            await expect(save).toHaveCount(0);
            await expect(editNew).toBeInViewport({ ratio: 1 });
            const newerText = editor.getByRole("textbox", { name: "New Markdown source" });
            assert.equal(await newerText.evaluate((field) => field.scrollTop), 0);
            const next = await newerText.boundingBox();
            assert.ok((await yours.boundingBox()).height > next.height, "the draft gets the larger pane");
            await expect(button(editor, "Copy my text")).toBeVisible();
            await shot("newer-version");
            await button(editor, "Copy my text").click();
            await expect(editor.getByRole("status")).toHaveText("Copied");
            assert.equal(await page.evaluate(() => navigator.clipboard.readText()), original + "\n\nPriya's draft.");
            await editNew.click();
            await expect(field).toHaveValue(/menu before opening/);
            await expect(yours).toHaveValue(original + "\n\nPriya's draft.");
            await expect(save).toBeDisabled();
            await field.fill((await field.inputValue()) + "\n\nApproved by Priya.");
            await save.click();
            await expect(editor).toHaveCount(0);
            await expect(reader.getByText(/^You ·/)).toBeVisible();
            const writes = (await logged(page)).filter(({ method }) => method === "PUT");
            assert.equal(writes.at(-1).body.base, "shown-7");
            assert.ok(!("base_version" in writes.at(-1).body));
        });

        await fixture(width, "edit-received-card", async (page, shot) => {
            await button(page, `Sam commented on ${title}`).click();
            const reader = page.getByRole("dialog", { name: title });
            await button(reader, "Close comments").click();
            const composer = reader.getByRole("textbox", { name: "Ask Claude to change this…" });
            await composer.fill("Please shorten the second paragraph.");
            await action(page, "rate-limited");
            await expect(reader.getByText("Not up to date")).toBeVisible();
            await expect(composer).toHaveValue("Please shorten the second paragraph.");
            await shot("w5-rate-limited");
            await action(page, "restore-read");
            await action(page, "reconnect");
            await expect(reader.getByText("Not up to date")).toHaveCount(0);
            await action(page, "offline");
            await button(reader, "Send").click();
            await page
                .getByRole("dialog", { name: "Choose a chat" })
                .getByRole("group", { name: "Your chats" })
                .getByRole("button")
                .first()
                .click();
            await expect(reader.getByText("Will be sent when you're back online")).toBeVisible();
            await shot("w5-offline-queued");
            await action(page, "online");
            await expect(reader.getByText("Waiting to send")).toBeVisible();
            await shot("w5-waiting-to-send");

            await button(reader, "Edit").click();
            const editor = page.getByRole("dialog", { name: `Edit ${title}` });
            const field = editor.getByRole("textbox", { name: "Markdown source", exact: true });
            const original = await field.inputValue();
            const draft = "Priya’s draft: announce the seasonal menu on Friday.";
            await field.fill(draft);
            await button(editor, "Cancel").click();
            await button(reader, "Edit").click();
            await expect(field).toHaveValue(draft);
            await expect(editor.getByText(/Your unsent text from/)).toBeVisible();
            await shot("w5-resumed-draft");
            await button(editor, "Start from the document").click();
            await expect(field).toHaveValue(original);
            await expect(editor.getByRole("textbox", { name: "Yours" })).toHaveValue(draft);
            await shot("w5-start-from-document");
            let edited = "Priya’s revision: open the seasonal menu next week.";
            await field.fill(edited);
            await action(page, "edit-error-not_found");
            await button(editor, "Save").click();
            await expect(editor.getByRole("alert")).toContainText("Your text is still here.");
            await expect(field).toHaveValue(edited);
            await shot("w5-save-retry");
            edited += " Update the opening too.";
            await field.fill(edited);
            await field.focus();
            await action(page, "owner-saved");
            await expect(editor.getByText("There is a newer version. You'll see both when you save.")).toBeVisible();
            await expect(field).toBeFocused();
            await expect(field).toHaveValue(edited);
            await shot("w5-newer-while-typing");
            await button(editor, "Save").click();
            await expect(editor.getByRole("textbox", { name: "Yours" })).toHaveValue(edited);
            await expect(editor.getByRole("textbox", { name: "Earlier text" })).toHaveValue(draft);
            await expect(button(editor, "Edit the new text")).toBeInViewport({ ratio: 1 });
            await shot("w5-compare-with-two-drafts");
            await action(page, "uneditable");
            await expect(editor.getByText("You can comment on this document, not change it.")).toBeVisible();
            await expect(editor.getByRole("textbox", { name: "Yours" })).toHaveValue(edited);
            await expect(button(editor, "Save")).toHaveCount(0);
            await shot("w5-edit-access-lost");
            const copies = editor.getByRole("button", { name: "Copy my text" });
            await copies.first().click();
            await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(edited);
            await copies.last().click();
            await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(draft);
            await button(editor, "Cancel").click();
            await expect(reader.getByText("From Sam · can comment")).toBeVisible();
            await expect(button(reader, "View unsent text")).toBeVisible();
            await shot("w5-non-editable-header");
            await button(reader, "View unsent text").click();
            await expect(editor.getByRole("textbox", { name: "Yours" })).toHaveValue(edited);
            await expect(editor.getByText(/Your unsent text from/)).toBeVisible();
            await shot("w5-read-only-recovery");
        });

        await fixture(width, "edit-received-card", async (page, shot, url) => {
            const yesterday = Date.parse("2026-06-09T10:42:00Z");
            const open = async (tab) => {
                await button(tab, `Sam commented on ${title}`).click();
                const reader = tab.getByRole("dialog", { name: title });
                await button(reader, "Close comments").click();
                await button(reader, "Edit").click();
                return reader;
            };
            const other = await page.context().newPage();
            await other.route("**/*", (route) =>
                new URL(route.request().url()).host === new URL(url).host ? route.continue() : route.abort(),
            );
            await markdownOnly(other);
            await other.clock.setFixedTime(yesterday);
            await other.goto(url);
            await open(other);
            const otherEditor = other.getByRole("dialog", { name: `Edit ${title}` });
            await otherEditor.getByRole("textbox", { name: "Markdown source" }).fill("Save the menu draft for Monday.");
            await expect
                .poll(() => page.evaluate(() => localStorage.getItem("matron.doc-edits")))
                .toContain("Save the menu draft for Monday.");
            await page.clock.setFixedTime(Date.parse("2026-06-10T10:42:00Z"));

            const reader = await open(page);
            const editor = page.getByRole("dialog", { name: `Edit ${title}` });
            const field = editor.getByRole("textbox", { name: "Markdown source" });
            await field.fill("Put the menu in the first paragraph.");
            await expect
                .poll(() => other.evaluate(() => localStorage.getItem("matron.doc-edits")))
                .toContain("Put the menu in the first paragraph.");
            await button(editor, "Cancel").click();
            await button(otherEditor, "Cancel").click();
            await other.close();
            await button(reader, "Edit").click();
            await expect(field).toHaveValue("Put the menu in the first paragraph.");
            const drafts = editor.getByRole("combobox", { name: "Unsent drafts" });
            await expect(drafts.getByRole("option")).toHaveCount(2);
            await shot("w5-resumed-draft-picker");
            await drafts.selectOption({ index: 1 });
            await expect(field).toHaveValue("Save the menu draft for Monday.");
            await expect(editor.getByText(/Your unsent text from Jun 9/)).toBeVisible();
            await shot("w5-resumed-older-draft");
        });

        await fixture(width, "edit-shared", async (page, shot) => {
            await page.locator(".mn_DocCard").click();
            await expect(button(page, "Shared with Priya · can edit")).toBeVisible();
            const paper = page.getByRole("region", { name: "Document content" });
            await expect(paper).not.toContainText("Working notes");
            await button(page, "Edit").click();
            const editor = page.getByRole("dialog", { name: `Edit ${title}` });
            const field = editor.getByRole("textbox", { name: "Markdown source", exact: true });
            await expect(field).toHaveValue(/\[Working notes\]\(file:\/\/\/example\/notes\)/);
            const markdown = await field.inputValue();
            await field.fill(markdown + "\n\nApproved by Sam.");
            if (width === 390) await keyboard(page, button(editor, "Save"));
            await shot("owner-editor");
            await action(page, "end");
            await expect(field).toHaveValue(markdown + "\n\nApproved by Sam.");
            await shot("w5-owner-share-ended");
            await button(editor, "Save").click();
            await expect(editor).toHaveCount(0);
            await expect(version(page)).toContainText("You");
            await expect(paper).toContainText("Approved by Sam.");
            const requests = await logged(page);
            const write = requests.find(({ method }) => method === "PUT");
            assert.ok(requests.some(({ method, path }) => method === "GET" && path === write.path));
            assert.equal(write.body.markdown, markdown + "\n\nApproved by Sam.");
            assert.equal(write.body.base_version, 7);
            assert.ok(!("base" in write.body));
        });
    }

    await fixture(390, "edit-owner", async (page) => {
        await page.locator(".mn_DocCard").click();
        await button(page, "Share").click();
        const sheet = page.getByRole("dialog", { name: `Share “${title}”` });
        await sheet.getByRole("button", { name: /Priya/ }).click();
        await button(sheet, "Share").click();
        await expect(button(page, "Shared with Priya · can comment")).toBeVisible();
        const create = (await logged(page)).find(({ method }) => method === "POST");
        assert.equal(create.body.role, "comment");
    });

    await fixture(390, "owner", async (page) => {
        await page.locator(".mn_DocCard").click();
        await expect(button(page, "Edit")).toHaveCount(0);
        await button(page, "Share").click();
        const sheet = page.getByRole("dialog", { name: "Share “Packing plan”" });
        await sheet.getByRole("button", { name: /Priya/ }).click();
        await expect(button(sheet, "Can edit")).toHaveCount(0);
        await button(sheet, "Share").click();
        await expect(page.getByText("Shared with Priya", { exact: true })).toBeVisible();
        const requests = await logged(page);
        assert.ok(!requests.some(({ path }) => path.includes("/versions")));
        assert.deepEqual(Object.keys(requests.find(({ method }) => method === "POST")?.body).sort(), [
            "base_version",
            "contact_id",
            "mutation_key",
        ]);
    });
    await fixture(390, "edit-owner", async (page) => {
        await page.locator(".mn_DocCard").click();
        await button(page, "Edit").click();
        await expect(page.getByRole("textbox", { name: "Markdown source" })).toHaveValue(/Working notes/);
    });

    await fixture(390, "received-card", async (page) => {
        await page.getByRole("button", { name: /commented on Packing plan/ }).click();
        const reader = page.getByRole("dialog", { name: "Packing plan" });
        await expect(reader.getByText("From Alex · can comment")).toBeVisible();
        await expect(reader.getByRole("textbox", { name: /^Ask/ })).toHaveCount(0);
        await expect(button(reader, "Edit")).toHaveCount(0);
    });

    await fixture(390, "edit-received-card", async (page, _shot, url) => {
        const open = async () => {
            const card = button(page, `Sam commented on ${title}`);
            await card.click();
            const reader = page.getByRole("dialog", { name: title });
            await button(reader, "Close comments").click();
            await button(reader, "Edit").click();
        };
        await open();
        const editor = page.getByRole("dialog", { name: `Edit ${title}` });
        const field = editor.getByRole("textbox", { name: "Markdown source" });
        const unsent = (await field.inputValue()) + "\n\nDraft after reload.";
        await field.fill(unsent);
        await action(page, "edit-error-peer_unreachable");
        await button(editor, "Save").click();
        await expect(editor.getByRole("alert")).toHaveText(
            "Sam's server can't be reached right now. Your text is still here.",
        );
        const attempt = (await logged(page)).find(({ method }) => method === "PUT");
        await button(editor, "Close").click();
        await expect(editor).toHaveCount(0);
        await button(page.getByRole("dialog", { name: title }), "Edit").click();
        await expect(field).toHaveValue(unsent);
        await page.evaluate((url) => history.replaceState(null, "", url), url);
        await page.reload();
        await open();
        await expect(field).toHaveValue(unsent);
        await button(editor, "Save").click();
        await expect(editor).toHaveCount(0);
        assert.deepEqual(
            (await logged(page)).find(({ method }) => method === "PUT"),
            attempt,
        );
        const reader = page.getByRole("dialog", { name: title });
        await button(reader, "Edit").click();
        await field.fill("Unsent when sharing ends.");
        await button(editor, "Close").click();
        await button(reader, "Back").click();
        await action(page, "end");
        await expect.poll(() => page.evaluate(() => localStorage.getItem("matron.doc-edits"))).toBeNull();
    });

    await fixture(390, "edit-received-card", async (page) => {
        await button(page, `Sam commented on ${title}`).click();
        const reader = page.getByRole("dialog", { name: title });
        await expect(button(reader, "Edit")).toBeVisible();
        await action(page, "uneditable");
        await expect(button(reader, "Edit")).toHaveCount(0);
        await expect(reader.getByRole("textbox", { name: "Ask Claude to change this…" })).toBeVisible();
    });

    await fixture(390, "edit-owner", async (page) => {
        await page.route("**/push/web/register", (route) =>
            route.request().method() === "POST" && route.request().postDataJSON()?.endpoint === null
                ? route.fulfill({ json: {} })
                : route.fallback(),
        );
        await page.locator(".mn_DocCard").click();
        await button(page, "Edit").click();
        const field = page.getByRole("textbox", { name: "Markdown source" });
        await field.fill("Unsent on sign-out.");
        await action(page, "sign-out");
        await expect.poll(() => page.evaluate(() => localStorage.getItem("matron.doc-edits"))).toBeNull();
    });
    console.log("Document editing and sharing checks passed at 390 and 1440 pixels.");
} finally {
    await browser.close();
    server.close();
}
