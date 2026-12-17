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
    editing: "Editing: held until you send the edited reply or cancel the edit",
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
                    await line.getByText(copy, { exact: state !== "editing" }).waitFor({ timeout: 5000 });
                    if (state === "sending" || state === "cancelling")
                        assert.equal(await line.getByRole("button").count(), 0);
                    await page.screenshot({ path: `${shots}/${width}-${theme}-${state}.png` });
                    if (state === "editing") {
                        await line.getByRole("button", { name: "Cancel edit" }).click();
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
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log("Captured all six item queue states at both widths and themes.");
