/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const baselinePath = new URL("./fixtures/event-rows-old.json", import.meta.url);
const record = process.env.EVENT_ROWS_BASELINE === "write";
const baseline = record ? {} : JSON.parse(fs.readFileSync(baselinePath, "utf8"));
const shots = process.env.EVENT_ROWS_SHOTS;
let failures = 0;
let checks = 0;
try {
    for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
            for (const room of [false, true]) {
                for (const work of [false, true]) {
                    for (const variant of ["1", "live", "failed"]) {
                        for (const look of ["current", "new"]) {
                            if (look === "current" && variant !== "1") continue;
                            if (process.env.EVENT_ROWS_OLD_ONLY && look !== "current") continue;
                            const label = [width, theme, room, work, variant, look].join("-");
                            const { page, context } = await openPage(browser, {
                                viewport: { width, height: 900 },
                                theme,
                                now: Date.parse("2026-06-10T10:42:00Z"),
                                url: `${base}/?screen=chats&eventRows=${variant}&look.chats=${look}&look.shell=${look}&platform=${width === 390 ? "iphone" : "web"}&theme=${theme}${room ? "&eventRoom=1" : ""}${work ? "&eventWork=1" : ""}`,
                            });
                            try {
                                const list = page.locator(".mj_ChatView_messageList");
                                await list.waitFor();
                                if (look === "current") {
                                    const dom = await list.evaluate((el) => [
                                        el.innerHTML.replaceAll(location.origin, ""),
                                        el.innerText,
                                    ]);
                                    const digest = createHash("sha256").update(JSON.stringify(dom)).digest("hex");
                                    if (record) baseline[label] = digest;
                                    else assert.equal(digest, baseline[label], "old look DOM and text");
                                } else {
                                    const group = list.locator(".mj_SystemGroup").first();
                                    assert.equal(await group.count(), 1, "first group exists");
                                    const header = group.locator(":scope > summary");
                                    assert.equal(await header.locator("span").first().innerText(), "3 updates");
                                    assert.equal(await header.locator("time").innerText(), "10:26 AM");
                                    assert.equal(await group.getAttribute("open"), null);
                                    await header.click();
                                    assert.equal(await group.getAttribute("open"), "");
                                    assert.deepEqual(
                                        await group.locator(".mj_SystemNotice_summary").allTextContents(),
                                        [
                                            "Idle 51 min · asked to refresh",
                                            "Compacted the conversation",
                                            "Sent 1 queued message",
                                        ],
                                    );
                                    assert.deepEqual(await group.locator("ol time").allTextContents(), [
                                        "10:24 AM",
                                        "10:25 AM",
                                        "10:26 AM",
                                    ]);
                                    assert.ok(
                                        await list
                                            .getByText("Updated a memory · Release checklist", { exact: true })
                                            .isVisible(),
                                    );
                                    assert.equal(
                                        await group.getByText("Updated a memory · Release checklist").count(),
                                        0,
                                    );
                                    assert.ok(await list.getByText("Review the release?", { exact: true }).isVisible());
                                    assert.equal(await group.getByText("Review the release?").count(), 0);
                                    assert.ok(
                                        await list
                                            .getByText("I’ll run the release checks on box-a.", { exact: true })
                                            .isVisible(),
                                    );
                                    assert.ok(
                                        await list
                                            .getByText("The checks are back. I’ll review the results next.", {
                                                exact: true,
                                            })
                                            .isVisible(),
                                    );
                                    const error = list.getByText("Message not sent · try again", { exact: true });
                                    assert.ok(await error.isVisible());
                                    assert.equal(
                                        await error.evaluate((el) => {
                                            const probe = document.createElement("span");
                                            probe.style.color = "var(--matron-status-failed)";
                                            el.append(probe);
                                            const red = getComputedStyle(probe).color === getComputedStyle(el).color;
                                            probe.remove();
                                            return red;
                                        }),
                                        true,
                                    );
                                    assert.equal(await group.getByText("Message not sent · try again").count(), 0);
                                    assert.equal(
                                        await group.getByText("I’ll run the release checks on box-a.").count(),
                                        0,
                                    );
                                    assert.equal(
                                        await group
                                            .getByText("The checks are back. I’ll review the results next.")
                                            .count(),
                                        0,
                                    );
                                    if (shots && !room && !work && theme === "light" && variant === "1") {
                                        await page.screenshot({
                                            path: `${shots}/${record ? "before" : "after"}-${width === 390 ? "iphone" : "mac"}.png`,
                                        });
                                    }
                                    await header.click();
                                    assert.equal(await group.getAttribute("open"), null);
                                    if (variant !== "1") {
                                        const last = list.locator(".mj_SystemGroup").last();
                                        const summary = last.locator(":scope > summary");
                                        assert.match(
                                            await summary.innerText(),
                                            variant === "live"
                                                ? /3 updates · Running a command · 2 min/
                                                : /3 updates · 1 failed/,
                                        );
                                        if (variant === "failed") {
                                            assert.equal(
                                                (await summary.locator(".mj_QuietLine_failed").innerText()).trim(),
                                                "· 1 failed",
                                            );
                                        }
                                        await summary.click();
                                        assert.deepEqual(
                                            await last.locator(".mj_SystemNotice_summary").allTextContents(),
                                            [
                                                variant === "live"
                                                    ? "Running a command · 2 min"
                                                    : "Command failed · retried",
                                                "Checked session health",
                                                "Sent 1 queued message",
                                            ],
                                        );
                                        assert.deepEqual(await last.locator("ol time").allTextContents(), [
                                            "10:32 AM",
                                            "10:33 AM",
                                            "10:34 AM",
                                        ]);
                                        await summary.click();
                                    }
                                }
                                checks++;
                            } catch (error) {
                                if (
                                    record &&
                                    look === "new" &&
                                    shots &&
                                    !room &&
                                    !work &&
                                    theme === "light" &&
                                    variant === "1"
                                )
                                    await page.screenshot({
                                        path: `${shots}/before-${width === 390 ? "iphone" : "mac"}.png`,
                                    });
                                console.error(label, error.message);
                                failures++;
                            } finally {
                                await context.close();
                            }
                        }
                    }
                }
            }
        }
    }
} finally {
    if (record) fs.writeFileSync(baselinePath, JSON.stringify(baseline, null, 4) + "\n");
    await browser.close();
    server.close();
}
console.log(`${checks} passed, ${failures} failed`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
