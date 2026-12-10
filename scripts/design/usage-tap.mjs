/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { chromium, devices, webkit } from "@playwright/test";
import { serve, ensureDesign } from "./lib.mjs";
import { openPhone, SIZES } from "./phone.mjs";

// Real touchscreen input, including the installed-PWA insets, in both engines.
ensureDesign();
const { server, base } = await serve();
const failures = [];
const chat = "screen=chats&status=1&usage=1&boxUsage=1&title=short";

async function tap(page, locator) {
    await locator.waitFor();
    await locator.scrollIntoViewIfNeeded();
    const point = await locator.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const x = r.x + r.width / 2;
        const y = r.y + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        return { x, y, hit: hit?.outerHTML.slice(0, 160), ok: el.contains(hit) };
    });
    assert.ok(point.ok, `tap at ${point.x},${point.y} hits ${point.hit}`);
    await page.touchscreen.tap(point.x, point.y);
}

async function visibleSheet(panel, size) {
    await panel.waitFor({ timeout: 3000 });
    const sample = await panel.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return {
            width: r.width,
            height: r.height,
            top: r.top,
            bottom: r.bottom,
            hit: hit?.outerHTML.slice(0, 160),
            topmost: el.contains(hit),
            opacity: getComputedStyle(el).opacity,
        };
    });
    assert.ok(sample.topmost, `sheet centre hits ${sample.hit}`);
    assert.equal(sample.opacity, "1");
    assert.equal(sample.width, size.width);
    assert.ok(sample.height > 0 && sample.top >= 0 && Math.abs(sample.bottom - size.height) <= 1);
}

async function closeSheet(page, panel) {
    await tap(page, panel.getByRole("button", { name: "Close", exact: true }));
    await panel.waitFor({ state: "detached" });
}

async function overflow(page) {
    await tap(page, page.getByRole("button", { name: "Conversation actions", exact: true }));
    await tap(page, page.getByRole("menuitem", { name: "Usage", exact: true }));
}

const cases = [
    ...[false, true].map((coordinator) => ({
        name: coordinator ? "coordinator" : "chat",
        params: chat + "&stream=1" + (coordinator ? "&coordinator=1" : ""),
        wait: ".mn_ChatStatusAvatar",
        async run(page, size) {
            const usage = page.locator('.mn_UsagePopover[aria-label="Usage"]');
            const status = page.locator(".mn_SessionStatusSheet");
            // Cold sheet chunk: verify the actual request and a visible result.
            await Promise.all([
                page.waitForRequest((r) => /session-status-sheet\..*\.js$/.test(r.url())),
                tap(page, page.getByRole("button", { name: "Session status", exact: true })),
            ]);
            await visibleSheet(status, size);
            await closeSheet(page, status);

            await overflow(page);
            await visibleSheet(usage, size);
            // Begin real fixture streaming, not synthetic scroll dispatch or DOM clicks.
            // The normal chat component follows the tail and generates native scroll events.
            await page.evaluate(() => {
                const transcript = document.querySelector(".mj_ChatView_messagePanel");
                transcript.addEventListener(
                    "scroll",
                    () => {
                        document.documentElement.dataset.usageScroll = "yes";
                    },
                    { once: true },
                );
                document.dispatchEvent(new Event("fixture-stream"));
            });
            await page.waitForFunction(
                () =>
                    Number(document.documentElement.dataset.streamTick) >= 12 &&
                    document.documentElement.dataset.usageScroll === "yes",
            );
            assert.ok(await usage.isVisible(), "live transcript scroll dismissed Usage after the tap");
            await visibleSheet(usage, size);
            await closeSheet(page, usage);

            // While the stream is still running, the overflow menu itself must also stay open.
            await tap(page, page.getByRole("button", { name: "Conversation actions", exact: true }));
            const tick = await page.evaluate(() => Number(document.documentElement.dataset.streamTick));
            await page.waitForFunction((t) => Number(document.documentElement.dataset.streamTick) >= t + 3, tick);
            await tap(page, page.getByRole("menuitem", { name: "Usage", exact: true }));
            await visibleSheet(usage, size);
            // An outside touch still dismisses the sheet.
            await page.touchscreen.tap(10, 160);
            await usage.waitFor({ state: "detached" });
        },
    })),
    {
        name: "chat-list Usage",
        params: chat + "&list=1",
        wait: ".mn_ChatRow",
        async run(page, size) {
            // The row menu also has a keyboard-accessible trigger (normally hidden until focus).
            // Reveal it via focus; both the menu button and Usage itself receive real taps.
            const row = page.getByRole("button", { name: /^Open chat Desk,/ });
            const trigger = row.locator("..").getByRole("button", { name: "Conversation options" });
            await trigger.focus();
            await tap(page, trigger);
            await tap(page, page.getByRole("menuitem", { name: "Usage", exact: true }));
            const status = page.locator(".mn_SessionStatusSheet");
            await visibleSheet(status, size);
            await closeSheet(page, status);
        },
    },
    {
        name: "More > Boxes > Usage (page, not a sheet)",
        params: "screen=for-you&state=list&view=list&ops=fleet&usageOverview=1",
        wait: ".mn_FyRows",
        async run(page) {
            await tap(page, page.getByRole("button", { name: /^More/ }));
            await tap(page, page.locator(".mn_ShellMore_row", { hasText: "Boxes" }));
            const tab = page.getByRole("tab", { name: "Usage", exact: true });
            await tap(page, tab);
            await page.locator(".mn_UoRow").first().waitFor();
            assert.equal(await tab.getAttribute("aria-selected"), "true");
            assert.ok(await page.locator("#mn-boxes-panel-history").isVisible());
        },
    },
];

try {
    for (const type of [webkit, chromium]) {
        const browser = await type.launch();
        try {
            for (const size of SIZES) {
                for (const theme of ["light", "dark"]) {
                    for (const scenario of cases) {
                        const label = `${type.name()} ${size.width}x${size.height} ${theme} ${scenario.name}`;
                        let context;
                        const failedRequests = [];
                        const consoleErrors = [];
                        try {
                            const opened = await openPhone(browser, base, scenario, {
                                size,
                                theme,
                                standalone: true,
                                isMobile: true,
                                device: devices["iPhone 13"],
                                now: "2026-06-10T10:42:00Z",
                                timeout: 5000,
                            });
                            ({ context } = opened);
                            const { tab, errors } = opened;
                            tab.on("requestfailed", (r) => {
                                if (r.url().startsWith(base)) failedRequests.push([r.url(), r.failure()]);
                            });
                            tab.on("console", (m) => {
                                if (m.type() === "error") consoleErrors.push(m.text());
                            });
                            assert.equal(
                                await tab.locator(".mj_App_wrapper").getAttribute("data-phone-home-screen"),
                                "",
                            );
                            assert.equal(
                                await tab
                                    .locator(".mn_ShellStatusEdge")
                                    .evaluate((el) => getComputedStyle(el).pointerEvents),
                                "none",
                            );
                            await scenario.run(tab, size);
                            assert.deepEqual(errors, []);
                            assert.deepEqual(consoleErrors, []);
                            assert.deepEqual(failedRequests, []);
                            console.log(label + ": pass");
                        } catch (error) {
                            failures.push(
                                `${label}: ${error.message}; console=${JSON.stringify(consoleErrors)} requests=${JSON.stringify(failedRequests)}`,
                            );
                        } finally {
                            await context?.close();
                        }
                    }
                }
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
