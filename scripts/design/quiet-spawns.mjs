/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Quiet shows an automatically approved spawn as one line alone: no session card, no decided-item
// card or "session start" background row. The untagged running-turn note stays as text.
// A spawn that still waits on the person keeps its full card and item. Standard and Developer
// keep every row and every card.
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const shots = ".design-out/quiet-spawns";
fs.mkdirSync(shots, { recursive: true });
// Fixture seqs (coordinatorSpawnEvents): 1-4 messages and the running-turn note; spawn 1 is 5-11
// (card, item created, decision, item closed, outcome, started notice, item note), spawn 2 12-18,
// the waiting spawn 19 (card) and 20 (item).
const ALL = [1, 2, 3, 4, 5, 8, 10, 11, 12, 15, 17, 18];
const expected = {
    quiet: { 1: [1, 2, 3, 5, 12, 4], waiting: [1, 2, 3, 5, 12, 19, 4, 20] },
    standard: { 1: ALL, waiting: [...ALL, 19, 20] },
    developer: { 1: ALL, waiting: [...ALL, 19, 20] },
};
let failures = 0;
try {
    for (const width of [1440, 390]) {
        const platform = width === 390 ? "iphone" : "web";
        for (const mode of ["quiet", "standard", "developer"]) {
            for (const variant of ["1", "waiting"]) {
                const name = `${width} ${mode} ${variant}`;
                const { context, page } = await openPage(browser, {
                    viewport: { width, height: 900 },
                    theme: "light",
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&chat=c-coord&coordinatorSpawns=${variant}&look.chats=new&look.shell=new&platform=${platform}&mode=${mode}`,
                });
                try {
                    const list = page.locator(".mj_ChatView_messageList");
                    await list.waitFor();
                    await list.locator(".mj_SystemCard, .mj_QuietLine").first().waitFor();
                    const ids = await list
                        .locator("[data-event-id]")
                        .evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute("data-event-id"))));
                    assert.deepEqual(ids, expected[mode][variant], `${name}: rows`);
                    const text = await list.innerText();
                    const cards = list.locator(".mj_SystemCard");
                    const quiet = mode === "quiet";
                    const started = quiet ? [] : ["Started", "Started"];
                    assert.deepEqual(
                        await cards.locator(".mj_SystemCard_status").allTextContents(),
                        variant === "waiting" ? [...started, "Asked"] : started,
                        `${name}: session cards`,
                    );
                    if (mode === "quiet") {
                        assert.match(text, /Sent into the running turn/, `${name}: untagged running-turn note kept`);
                        assert.doesNotMatch(text, /Approved automatically|Agent replied/, `${name}: decided items`);
                        assert.equal(await list.locator(".mj_QuietFold, .mj_SystemGroup").count(), 0, `${name}: folds`);
                        assert.doesNotMatch(text, /background event|session start/i, `${name}: session start rows`);
                        // One line per approved spawn: a folded line, nothing else under it.
                        const lines = list.locator(".mj_QuietLine", { hasText: "Started" });
                        assert.equal(await lines.count(), 2, `${name}: folded spawn lines`);
                        for (const line of await lines.all()) {
                            const box = await line.boundingBox();
                            assert.ok(box.height <= 48, `${name}: spawn is one line (${box.height})`);
                        }
                        if (variant === "waiting") {
                            assert.match(text, /Dog picture 3\?[\s\S]*Needs you/, `${name}: waiting item kept`);
                            assert.ok(
                                await list.getByRole("button", { name: "Approve", exact: true }).isVisible(),
                                `${name}: waiting card answerable`,
                            );
                        }
                    } else {
                        assert.match(text, /Sent into the running turn/, `${name}: running-turn note`);
                        assert.equal((text.match(/Approved automatically/g) ?? []).length, 2, `${name}: decided items`);
                        assert.match(text, /Spawn spawn-dog-1: session started/, `${name}: started notice`);
                    }
                    if (variant === "1") await page.screenshot({ path: `${shots}/${width}-${mode}.png` });
                    console.log("ok", name);
                } catch (error) {
                    failures++;
                    console.error("FAIL", error.message);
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
if (failures) {
    console.error(`${failures} quiet-spawn check(s) failed`);
    process.exit(1);
}
