/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Prototype: each composer echo gets its own status, not just the newest.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const out = process.env.SENT_SHOTS || path.join(OUT, "chat-sent");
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
const near = (actual, expected) => Math.abs(actual - expected) <= 0.1;
try {
    for (const [width, height, look, theme, offline] of [
        [1440, 1000, "new", "light", false],
        [390, 844, "new", "dark", false],
        [1440, 1000, "new", "light", true],
        [1440, 1000, "current", "light", false],
    ]) {
        const { page, context, errors } = await openPage(browser, {
            viewport: { width, height },
            theme,
            now: Date.parse("2026-06-10T10:42:00Z"),
            url: `${base}/?screen=chats&look.chats=${look}&look.shell=${look}&parts=sent&platform=${width === 390 ? "iphone" : "web"}&theme=${theme}${offline ? "&offline=1" : ""}`,
        });
        try {
            await page.locator('[data-event-id="3"]').waitFor();
            const actual = await page.evaluate(() => {
                const rows = [...document.querySelectorAll("[data-event-id]")];
                return rows.map((row) => {
                    const status = row.closest(".mj_EventTile")?.querySelector(":scope > .mj_SendingLabel");
                    if (!status) return { seq: Number(row.dataset.eventId), status: null };
                    const bubble = row.querySelector(":scope > .mj_EventTile_line").getBoundingClientRect();
                    const bounds = status.getBoundingClientRect();
                    const css = getComputedStyle(status);
                    return {
                        seq: Number(row.dataset.eventId),
                        status: status.textContent,
                        gap: bounds.top - bubble.bottom,
                        right: bounds.right - bubble.right,
                        align: css.textAlign,
                        size: parseFloat(css.fontSize),
                        line: parseFloat(css.lineHeight),
                        weight: css.fontWeight,
                        font: css.fontFamily,
                    };
                });
            });
            const tag = `${width}/${look}/${theme}/${offline ? "offline" : "online"}`;
            for (const seq of [1, 2, 3, 4, 5, 6]) {
                const row = actual.find((r) => r.seq === seq);
                const expected = look === "new" && [2, 3].includes(seq) ? "Sent" : null;
                check(`${tag} row ${seq} status`, row?.status === expected, row);
                if (expected) {
                    check(`${tag} row ${seq} gap`, near(row?.gap, 1), row);
                    check(`${tag} row ${seq} right alignment`, near(row?.right, 0) && row?.align === "right", row);
                    check(
                        `${tag} row ${seq} typography`,
                        row?.size === 11 && near(row.line, 15.4) && row.weight === "400" && /Inter/i.test(row.font),
                        row,
                    );
                }
            }
            const pending = await page.locator(".mj_EventTile_sending .mj_SendingLabel").textContent();
            // Waiting for the connection, it can still be cancelled.
            check(`${tag} pending status`, pending === (offline ? "QueuedCancel" : "Sending…"), pending);
            const failed = page.locator("li.mj_AttachmentChip_error");
            check(
                `${tag} failed attachment`,
                (await failed.textContent()).includes("Couldn't send attachment."),
                await failed.textContent(),
            );
            check(`${tag} no false Sent on outbox`, (await failed.locator(".mj_SendingLabel").count()) === 0, null);
            check(`${tag} no page errors`, !errors.length, errors);
            if (look === "new" && !offline) {
                const panel = page.locator(".mj_ChatView_messagePanel");
                await panel.evaluate((n) => (n.scrollTop = 0));
                await panel.screenshot({ path: path.join(out, `${width}-${theme}.png`) });
            }
        } finally {
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`Chat sent: ${checks - failures}/${checks} passed; ${failures} differences`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
