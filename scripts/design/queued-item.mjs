/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const shots = ".superpowers/shots/queued-item";
fs.mkdirSync(shots, { recursive: true });

const states = {
    queued: "Queued: the agent is mid-turn and hasn't seen this yet",
    sending: "Sending now…",
    cancelling: "Cancelling…",
    cancelled: "Cancelled: not sent to the agent",
    editing: "Queued: the agent is mid-turn and hasn't seen this yet",
    "edit-cancel-failed": "Could not cancel the edit. Reconnect and try Cancel again.",
    expired: "Not delivered: the session ended before the agent got it",
};
try {
    for (const width of [390, 1440]) {
        for (const theme of ["light", "dark"]) {
            for (const [state, copy] of Object.entries(states)) {
                const platform = width === 390 ? "iphone" : "mac";
                const { context, page, errors } = await openPage(browser, {
                    url: `${base}/?screen=for-you&state=detail-queue-${state}&theme=${theme}&platform=${platform}&look.for-you=new&look.shell=new`,
                    viewport: { width, height: 844 },
                    theme,
                    now: Date.parse("2026-12-03T09:41:00Z"),
                });
                try {
                    const line = page.locator(".mj_ItemReplyDelivery");
                    await line.getByText(copy, { exact: true }).waitFor({ timeout: 5000 });
                    if (state === "sending" || state === "cancelling")
                        assert.equal(await line.getByRole("button").count(), 0);
                    await page.screenshot({ path: `${shots}/${width}-${theme}-${state}.png` });
                    if (state === "editing") {
                        await line.getByRole("button", { name: "Cancel", exact: true }).click();
                        assert.equal(
                            await page.locator(".mj_TrackerComposer_input").inputValue(),
                            "Check the summary after the notes are ready.",
                        );
                    }
                    assert.deepEqual(errors, []);
                } finally {
                    await context.close();
                }
            }
            const { context, page, errors } = await openPage(browser, {
                url: `${base}/?screen=chats&parts=timeline&theme=${theme}&platform=${width === 390 ? "iphone" : "web"}&look.chats=new&look.shell=new`,
                viewport: { width, height: 844 },
                theme,
                now: Date.parse("2026-06-10T10:42:00Z"),
            });
            try {
                const editorChunk = "**/queue-edit.*.js";
                const card = page
                    .locator(".mj_QueuedReleaseCard")
                    .filter({ has: page.getByRole("button", { name: "Edit", exact: true }) });
                const send = card.getByRole("button", { name: "Send now", exact: true });
                const sentCard = page
                    .locator(".mj_QueuedReleaseCard")
                    .filter({ has: page.getByText("Sent", { exact: true }) });
                await send.waitFor();
                await sentCard.waitFor();
                const preview = await card.locator(".mj_QueuedRelease_preview").boundingBox();
                const sentPreview = await sentCard.locator(".mj_QueuedRelease_preview").boundingBox();
                const sent = await sentCard.getByText("Sent", { exact: true }).boundingBox();
                assert.ok(Math.abs((await send.boundingBox()).x - preview.x) <= 1, "Send now aligns with the preview");
                assert.ok(Math.abs(sent.x - sentPreview.x) <= 1, "Sent aligns with the preview");
                const edit = card.getByRole("button", { name: "Edit", exact: true });
                await page.route(editorChunk, (route) => route.abort());
                await edit.click();
                await card.getByText("Could not load the editor. Try Edit again.", { exact: true }).waitFor();
                await page.screenshot({ path: `${shots}/${width}-${theme}-chat-editor-failed.png` });
                await page.unroute(editorChunk);
                await edit.click();
                await page.getByRole("textbox", { name: "Edit queued message" }).waitFor();
                assert.deepEqual(errors, []);
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log("Captured item queue states and chat editor download recovery at both widths and themes.");
