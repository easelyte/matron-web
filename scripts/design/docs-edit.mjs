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
const version = (page, number) => page.locator(".mn_DocsVersion").filter({ hasText: new RegExp(`^v${number} ·`) });

async function fixture(width, mode, check) {
    const phone = width === 390;
    const { page, context, errors, blocked } = await openPage(browser, {
        viewport: { width, height: phone ? 844 : 900 },
        device: phone ? devices["iPhone 13"] : undefined,
        theme: "light",
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?screen=chats&look.shell=new&look.chats=new&look.for-you=new&look.settings=new&theme=light&docs-share=${mode}`,
        prepare: (page) =>
            page.addInitScript(() => {
                window.documentRequests = [];
                window.addEventListener("fixture-doc-request", ({ detail }) => window.documentRequests.push(detail));
            }),
    });
    try {
        await check(page, async (name) => {
            if (!shots) return;
            await page.mouse.move(0, 0);
            await page.evaluate(() => document.fonts.ready);
            await page.screenshot({
                path: path.join(shots, `${name}-${width}.png`),
                animations: "disabled",
                scale: "css",
                caret: "hide",
            });
        });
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
            await expect(version(page, 6)).toContainText("Claude");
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
            await expect(version(page, 7)).toContainText("Priya's agent");
            await expect(button(page, "Shared with Priya · can edit")).toBeVisible();
            await shot("after");
            await version(page, 7).click();
            const history = page.getByRole("dialog", { name: "Version history" });
            await expect(history.getByRole("region", { name: "Read-only preview of v7" })).toContainText(
                "menu before opening",
            );
            await expect(button(history, "Go back to this version")).toHaveCount(0);
            for (const [number, author] of [
                [7, "Priya's agent"],
                [6, "Claude"],
                [5, "You"],
                [4, "Priya"],
            ]) {
                await expect(history.getByRole("button", { name: new RegExp(`v${number} ${author} ·`) })).toBeVisible();
            }
            await history.getByRole("button", { name: /^v5 / }).click();
            await expect(history.getByRole("region", { name: "Read-only preview of v5" })).toContainText(
                "seasonal menu",
            );
            await shot("versions");
            await history.getByRole("button", { name: /^v6 / }).click();
            await button(history, "Go back to this version").click();
            const normal = page.getByRole("dialog", { name: "Go back to v6?" });
            await expect(normal.getByText("Priya sees it right away.")).toBeVisible();
            await shot("go-back");
            await button(normal, "Cancel").click();
            await history.getByRole("button", { name: /^v4 / }).click();
            await button(history, "Go back to this version").click();
            const privateSheet = page.getByRole("dialog", { name: "Go back to v4?" });
            await expect(
                privateSheet.getByText("This makes a new version with the text of v4. Nothing is deleted."),
            ).toBeVisible();
            await expect(
                privateSheet.getByText("This version is private. Going back to it stops sharing with Priya."),
            ).toBeVisible();
            await shot("go-back-private");
            await action(page, "fail-restore");
            await button(privateSheet, "Go back").click();
            await button(privateSheet, "Retry").click();
            await expect(privateSheet).toHaveCount(0);
            await expect(version(page, 8)).toContainText("You");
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
            await expect(reader.getByText(/v6 · Sam's agent ·/)).toBeVisible();
            await expect(button(reader, "Edit")).toHaveCount(0);
            await expect(reader.getByTitle("Version history")).toHaveCount(0);
            await button(reader, "Close comments").click();
            await shot("priya");
            for (const [by, label] of [
                ["owner", "Sam"],
                ["you", "You"],
                ["your_agent", "Your agent"],
                ["other", "Edited earlier"],
            ]) {
                await action(page, "by-" + by);
                await expect(reader.getByText(new RegExp(`v6 · ${label} ·`))).toBeVisible();
            }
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
    console.log("Document editing and sharing checks passed at 390 and 1440 pixels.");
} finally {
    await browser.close();
    server.close();
}
