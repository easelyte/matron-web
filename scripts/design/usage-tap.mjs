/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { chromium, devices, webkit } from "@playwright/test";
import { serve, ensureDesign, openPage } from "./lib.mjs";
import { openPhone, SIZES } from "./phone.mjs";
import { assertHeaderMenu } from "./header-menu-assertions.mjs";
import { assertStatusSheet } from "./status-sheet-assertions.mjs";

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
    return { x: point.x, y: point.y, at: await page.evaluate(() => performance.now()) };
}

async function visibleSheet(panel, size) {
    await assertStatusSheet(panel);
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

async function rapidMouseToggle(browser, size) {
    const { page, context, errors, blocked } = await openPage(browser, {
        viewport: size,
        theme: "light",
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?${chat}&look.chats=new&look.shell=new&theme=light`,
    });
    try {
        const trigger = page.getByRole("button", { name: "Conversation actions", exact: true });
        await trigger.waitFor();
        const rect = await trigger.boundingBox();
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        await page.mouse.click(x, y);
        assert.equal(await trigger.getAttribute("aria-expanded"), "true");
        // Real mouse input at the identical coordinates, well inside the ghost-click window.
        await page.waitForTimeout(100);
        await page.mouse.click(x, y);
        assert.equal(await trigger.getAttribute("aria-expanded"), "false", "rapid second mouse click did not close ⋯");
        assert.deepEqual(errors, []);
        assert.deepEqual(
            blocked.filter((request) => !/^GET https:\/\/journal\.example\/(notify|coordinator)$/.test(request)),
            [],
        );
    } finally {
        await context.close();
    }
}

// Model the events missing from desktop WebKit's touch emulation.
async function scroll(page, target) {
    await page.evaluate((target) => {
        (target === "document" ? document : document.querySelector(target)).dispatchEvent(new Event("scroll"));
    }, target);
}

async function compatMouse(page, point, click = false) {
    await page.evaluate(
        async ({ x, y, at, click }) => {
            // Delay relative to the tap, not the preceding geometry/scroll assertions.
            await new Promise((resolve) => setTimeout(resolve, Math.max(0, 250 - (performance.now() - at))));
            const target = document.elementFromPoint(x, y);
            const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, detail: 1 };
            target.dispatchEvent(new PointerEvent("pointerdown", { ...init, pointerType: "mouse" }));
            target.dispatchEvent(new MouseEvent("mousedown", init));
            if (click) target.dispatchEvent(new MouseEvent("click", init));
        },
        { ...point, click },
    );
}

// Queue the row opener replay from the actual opening click. A loaded runner
// can spend most of the 400 ms guard window returning from touchscreen.tap;
// scheduling the compatibility sequence in the browser avoids that IPC delay.
async function tapRowWithCompatMouse(page, trigger) {
    await page.evaluate(() => {
        document.documentElement.dataset.rowCompatDone = "no";
        window.addEventListener(
            "click",
            (event) => {
                const { clientX, clientY } = event;
                setTimeout(() => {
                    const target = document.elementFromPoint(clientX, clientY);
                    const init = { bubbles: true, cancelable: true, clientX, clientY, button: 0, detail: 1 };
                    target.dispatchEvent(new PointerEvent("pointerdown", { ...init, pointerType: "mouse" }));
                    target.dispatchEvent(new MouseEvent("mousedown", init));
                    document.documentElement.dataset.rowCompatDone = "yes";
                }, 250);
            },
            { capture: true, once: true },
        );
    });
    await tap(page, trigger);
    await page.waitForFunction(() => document.documentElement.dataset.rowCompatDone === "yes");
}

async function stationaryScrolls(page, panel) {
    await panel.waitFor({ timeout: 3000 });
    for (const target of ["document", ".mj_App_wrapper"]) {
        await scroll(page, target);
        assert.ok(await panel.isVisible(), target + " scroll dismissed the sheet");
    }
}

const cases = [
    ...[false, true].map((coordinator) => ({
        name: coordinator ? "coordinator" : "chat",
        params: chat + "&stream=1" + (coordinator ? "&coordinator=1" : ""),
        wait: coordinator ? ".mn_ChatStatusAvatar" : ".mj_HeaderOverflowTrigger",
        async run(page, size) {
            const regressions = [];
            const usage = page.locator(".mn_SessionStatusSheet");
            const status = usage;
            const trigger = page.getByRole("button", { name: "Conversation actions", exact: true });
            const inline = page
                .locator(".mj_HeaderControls")
                .getByRole("button", { name: "Session status", exact: true });
            const folded = !(await inline.isVisible());
            const opener = folded ? trigger : inline;
            const menu = page.locator(".mj_ConversationMenu");
            const openFromMenu = async () => {
                if (folded) return tap(page, page.getByRole("menuitem", { name: "Session status", exact: true }));
                await tap(page, trigger);
                return tap(page, inline);
            };
            const openUsage = async (checkPortal = false) => {
                if (!folded && !checkPortal) return tap(page, inline);
                await tap(page, trigger);
                if (checkPortal) await assertHeaderMenu(menu);
                return openFromMenu();
            };
            // Cold entry: verify the shared chunk request and the portalled result.
            await Promise.all([
                page.waitForRequest((r) => /session-status-sheet\..*\.js$/.test(r.url())),
                openUsage(true),
            ]);
            await visibleSheet(usage, size);
            await closeSheet(page, usage);
            assert.ok(await opener.evaluate((el) => el === document.activeElement), "Usage restores focus");
            if (coordinator) {
                const avatarPoint = await tap(page, page.getByRole("button", { name: "Session status", exact: true }));
                await visibleSheet(status, size);
                await stationaryScrolls(page, status);
                await compatMouse(page, avatarPoint, true);
                if (!(await status.isVisible())) regressions.push("compat mouse dismissed avatar Session status");
                else await closeSheet(page, status);
            } else {
                // A phone chat's header has no status avatar: Session status opens from ⋯.
                await tap(page, trigger);
                await tap(page, page.getByRole("menuitem", { name: "Model and effort…", exact: true }));
                await visibleSheet(status, size);
                await stationaryScrolls(page, status);
                await closeSheet(page, status);
            }

            // Run independently so the baseline reports every event that can dismiss Usage.
            for (const kind of ["document", ".mj_App_wrapper", ".mj_ChatView_body", "compat mouse"]) {
                const point = await openUsage();
                await visibleSheet(usage, size);
                if (kind === "compat mouse") await compatMouse(page, point, true);
                else await scroll(page, kind);
                if (!(await usage.isVisible())) regressions.push(kind + " dismissed Usage");
                else {
                    await closeSheet(page, usage);
                    assert.ok(await opener.evaluate((el) => el === document.activeElement), "Usage restores focus");
                }
            }
            assert.deepEqual(regressions, []);
            await tap(page, trigger);
            await scroll(page, "document");
            await scroll(page, ".mj_ChatView_body");
            await page.evaluate(() => document.activeElement.blur());
            assert.ok(await menu.isVisible());
            await openFromMenu();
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
            assert.ok(await menu.isVisible());
            await openFromMenu();
            await visibleSheet(usage, size);
            // An outside touch still dismisses the sheet.
            await page.touchscreen.tap(10, 160);
            await usage.waitFor({ state: "detached" });
            assert.ok(await opener.evaluate((el) => el === document.activeElement), "scrim restores focus");

            await openUsage();
            await opener.evaluate((element) => {
                element.style.translate = "0 6px";
                document.dispatchEvent(new Event("scroll"));
            });
            // Unlike an anchored desktop popover, the modal is independent of opener motion.
            await visibleSheet(usage, size);
            await opener.evaluate((element) => {
                element.style.translate = "";
            });
            await page.keyboard.press("Escape");
            await usage.waitFor({ state: "detached" });
            assert.ok(await opener.evaluate((el) => el === document.activeElement), "Escape restores focus");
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
            await tapRowWithCompatMouse(page, trigger);
            const menu = page.getByRole("menu");
            assert.ok(await menu.isVisible(), "compat mouse dismissed the row menu");
            await assertHeaderMenu(menu);
            await stationaryScrolls(page, menu);
            const point = await tap(page, page.getByRole("menuitem", { name: "Session status", exact: true }));
            const status = page.locator(".mn_SessionStatusSheet");
            await visibleSheet(status, size);
            await stationaryScrolls(page, status);
            await compatMouse(page, point, true);
            await visibleSheet(status, size);
            // The row's actual Usage surface also retains keyboard dismissal.
            await page.keyboard.press("Escape");
            await status.waitFor({ state: "detached" });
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
            for (const size of [{ width: 1280, height: 844 }, SIZES[0]]) {
                const label = `${type.name()} ${size.width}x${size.height} rapid mouse toggle`;
                try {
                    await rapidMouseToggle(browser, size);
                    console.log(label + ": pass");
                } catch (error) {
                    failures.push(`${label}: ${error.message}`);
                }
            }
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
