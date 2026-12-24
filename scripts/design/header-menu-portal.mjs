/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import { chromium, webkit, devices } from "@playwright/test";
import { ensureDesign, serve } from "./lib.mjs";
import { openPhone, SIZES } from "./phone.mjs";
import { assertHeaderMenu } from "./header-menu-assertions.mjs";
import { assertStatusSheet } from "./status-sheet-assertions.mjs";

ensureDesign();
const { server, base } = await serve();
const params =
    "screen=chats&status=1&usage=1&boxUsage=1&title=short&menu-notifications=1&menu-portal=1&share-fixture=shared";
const failures = [];
const menuSelector = ".mj_ConversationMenu";
const names = (menu) => menu.locator('[role="menuitem"]').allTextContents();
async function tap(page, locator) {
    await locator.waitFor();
    await locator.scrollIntoViewIfNeeded();
    const point = await locator.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const x = r.x + r.width / 2,
            y = r.y + r.height / 2;
        return { x, y, ok: el.contains(document.elementFromPoint(x, y)) };
    });
    assert.ok(point.ok, "tap misses " + (await locator.textContent()));
    await page.touchscreen.tap(point.x, point.y);
}
async function record(page, expected) {
    await page.waitForFunction((value) => document.documentElement.dataset.menuAction === value, expected);
}
async function activate(page, trigger, name) {
    const menu = page.locator(menuSelector);
    if (!(await menu.isVisible())) {
        if ((await trigger.getAttribute("aria-label")) === "Conversation options") {
            await page.keyboard.press("Tab");
            await trigger.focus();
        }
        await tap(page, trigger);
    }
    await tap(page, menu.getByRole("menuitem", { name, exact: true }));
    await menu.waitFor({ state: "detached" });
}
async function sheet(page, selector, closeButton) {
    const panel = page.locator(selector);
    await panel.waitFor();
    if (selector === ".mn_SessionStatusSheet") await assertStatusSheet(panel);
    if (closeButton) await tap(page, panel.getByRole("button", { name: closeButton, exact: true }));
    else await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
}
async function notifications(page, trigger, name) {
    await activate(page, trigger, name);
    const panel = page.locator(".mj_NotifyMenu");
    await assertHeaderMenu(panel);
    const choices = await panel.locator("[data-level],[data-mute]").evaluateAll((items) =>
        items.map((el) => ({
            attr: el.hasAttribute("data-level") ? "data-level" : "data-mute",
            value: el.getAttribute("data-level") ?? el.getAttribute("data-mute"),
        })),
    );
    for (const { attr, value } of choices) {
        if (!(await panel.isVisible())) await activate(page, trigger, name);
        await tap(page, panel.locator(`[${attr}="${value}"]`));
        await panel.waitFor({ state: "detached" });
        await record(
            page,
            attr === "data-level"
                ? "level:" + (value === "default" ? "null" : value)
                : value === "unmute"
                  ? "unmute"
                  : "mute:" + value,
        );
    }
}
async function rooms(page, trigger, name) {
    await activate(page, trigger, name);
    const panel = page.locator(".mn_OverflowRoomsMenu");
    await assertHeaderMenu(panel);
    const choices = await panel.getByRole("menuitem").count();
    assert.equal(choices, 2);
    for (let index = 0; index < choices; index++) {
        if (!(await panel.isVisible())) await activate(page, trigger, name);
        await tap(page, panel.getByRole("menuitem").nth(index));
        await panel.waitFor({ state: "detached" });
        await record(page, "select:r-" + (index + 1));
    }
}
async function assertStatusEdgeDoesNotPaint(page, menu) {
    const edge = page.locator(".mn_ShellStatusEdge");
    const bounds = await menu.boundingBox();
    // Exercise overlap even when this particular menu opens below the safe area.
    // The native status-edge colour sample must not paint over the portalled menu.
    const clip = { x: Math.ceil(bounds.x), y: Math.ceil(bounds.y), width: Math.floor(bounds.width) - 2, height: 16 };
    const previousStyle = await edge.getAttribute("style");
    try {
        await edge.evaluate((el, height) => (el.style.height = height + "px"), clip.y + clip.height);
        const withEdge = await page.screenshot({ clip, animations: "disabled" });
        await edge.evaluate((el) => (el.style.visibility = "hidden"));
        const withoutEdge = await page.screenshot({ clip, animations: "disabled" });
        assert.ok(withEdge.equals(withoutEdge), "status edge paints over the menu");
    } finally {
        await edge.evaluate((el, style) => {
            if (style === null) el.removeAttribute("style");
            else el.setAttribute("style", style);
        }, previousStyle);
    }
}

async function check(page, scenario) {
    const row = scenario === "row";
    const trigger = row
        ? page
              .getByRole("button", { name: /^Open chat Desk,/ })
              .locator("..")
              .getByRole("button", { name: "Conversation options" })
        : page.getByRole("button", { name: "Conversation actions", exact: true });
    const menu = page.locator(menuSelector);
    const open = async () => {
        if (row) {
            await page.keyboard.press("Tab");
            await trigger.focus();
        }
        await tap(page, trigger);
        await menu.waitFor();
    };
    await open();
    // Share roster and the browser tools chunk are asynchronous.
    if (scenario !== "coordinator") await menu.getByRole("menuitem", { name: "Shared with", exact: true }).waitFor();
    if (scenario === "browser")
        await menu.getByRole("menuitem", { name: "Enable browser tools…", exact: true }).waitFor();
    await assertHeaderMenu(menu);
    if (scenario === "chat") await assertStatusEdgeDoesNotPaint(page, menu);
    const initial = await names(menu);
    assert.ok(
        initial.some((name) => name.startsWith("Notifications")),
        initial.join(", "),
    );
    if (scenario === "chat") assert.deepEqual(initial.slice(0, 3), ["Media", "Session status", "Tasks and decisions"]);
    if (row) assert.ok(initial.includes("Media") && initial.includes("Session status"), initial.join(", "));
    if (scenario === "coordinator") {
        const header = page.locator(".mj_ChatHeader .mj_HeaderControls");
        for (const [item, label] of [
            ["Media", "Media, files and links"],
            ["Session status", "Session status"],
        ]) {
            const inline = await header.getByRole("button", { name: label, exact: true }).count();
            assert.equal(inline + Number(initial.includes(item)), 1, `Expected one ${item} entry`);
        }
    }
    // Verify initial focus and arrow navigation without moving the header.
    await page.keyboard.press("ArrowDown");
    assert.ok(
        await menu
            .locator('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]')
            .nth(1)
            .evaluate((el) => el === document.activeElement),
    );
    if (!row) {
        await menu.getByRole("menuitem").first().focus();
        await page.keyboard.press("Shift+Tab");
        assert.ok(await trigger.evaluate((el) => el === document.activeElement));
        await page.keyboard.press("Tab");
        assert.ok(
            await menu
                .getByRole("menuitem")
                .first()
                .evaluate((el) => el === document.activeElement),
        );
    }
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    assert.ok(await trigger.evaluate((el) => el === document.activeElement));
    await open();
    await page.touchscreen.tap(2, (await menu.boundingBox()).y + 10);
    await menu.waitFor({ state: "detached" });

    // All displayed action variants must have an explicit expectation; unknown items fail.
    for (const name of initial.sort((a, b) => (a === "Archive") - (b === "Archive"))) {
        console.log(scenario + " > " + name);
        if (name.startsWith("Notifications")) {
            await notifications(page, trigger, name);
            continue;
        }
        if (name.startsWith("Rooms · ")) {
            await rooms(page, trigger, name);
            continue;
        }
        await activate(page, trigger, name);
        switch (name) {
            case "Media":
                await sheet(page, ".mj_MediaBrowser", "Done");
                break;
            case "Session status":
            case "Model and effort…":
                await sheet(page, ".mn_SessionStatusSheet", "Close");
                break;
            case "Tasks and decisions": {
                const tasks = page.locator(".mj_ChatTasks");
                await tap(page, tasks.getByRole("button", { name: /^(Back to chat|Close tasks and decisions)$/ }));
                await tasks.waitFor({ state: "detached" });
                break;
            }
            case "Compact context":
                await record(page, "/snap-compact:c-web");
                break;
            case "Share":
                await sheet(page, ".mn_ShareSheet", "Close");
                break;
            case "Shared with":
                await sheet(page, ".mn_ShareSheet", "Close");
                break;
            case "Enable browser tools…":
                await sheet(page, ".mn_Sheet", "Cancel");
                break;
            case "Pin to Sidebar…":
            case "Edit Pin…":
            case "Move Pin…":
                await sheet(page, ".mn_PinSheet");
                break;
            case "Unpin":
                await record(page, "unpin:c-desk");
                break;
            case "Routines":
                await sheet(page, ".mn_Cs");
                break;
            case "Everything":
                // The view switch is a per-session override of the display mode: nothing is stored.
                await activate(page, trigger, "Quiet");
                assert.equal(await page.evaluate(() => localStorage.getItem("matron.coordinatorAllEvents")), null);
                break;
            case "Mark as unread":
            case "Mark as read": {
                const reverse = name === "Mark as unread" ? "Mark as read" : "Mark as unread";
                await activate(page, trigger, reverse);
                break;
            }
            case "Archive":
                await page.getByText("Archived. It is under Archived now.", { exact: true }).waitFor();
                if (row) {
                    await tap(page, page.locator('[data-tab="archived"]'));
                    const archived = page
                        .locator(".mn_ChatRow")
                        .first()
                        .locator("..")
                        .getByRole("button", { name: "Conversation options" });
                    await activate(page, archived, "Unarchive");
                    await page.getByText("Unarchived", { exact: true }).waitFor();
                }
                break;
            default:
                throw new Error("Unhandled menu item: " + name);
        }
    }
    console.log(scenario + ": " + initial.join(", "));
}
// Keep these separate: a failure of the short-viewport hit test must not hide
// the keyboard regression at normal phone height.
async function checkUndo(page, keyboard) {
    const row = page.getByRole("button", { name: /^Open chat Desk,/ });
    const options = (row) => row.locator("..").getByRole("button", { name: "Conversation options" });
    await activate(page, options(row), "Archive");
    const undo = page.locator(".mn_Toast_action", { hasText: "Undo" });
    await undo.waitFor();
    await tap(page, page.locator('[data-tab="archived"]'));
    const archived = page
        .locator(".mn_ChatRow")
        .first()
        .locator("..")
        .getByRole("button", { name: "Conversation options" });
    await page.keyboard.press("Tab");
    await archived.focus();
    await tap(page, archived);
    const menu = page.locator(menuSelector);
    await menu.getByRole("menuitem", { name: "Unarchive", exact: true }).waitFor();
    if (keyboard) {
        await menu.getByRole("menuitem").last().focus();
        await page.keyboard.press("Tab");
        assert.ok(
            await undo.evaluate((el) => el === document.activeElement),
            "Tab from the last row menu item must reach Undo",
        );
        await menu.waitFor({ state: "detached" });
        await page.keyboard.press("Enter");
    } else {
        const bounds = await menu.boundingBox();
        const button = await undo.boundingBox();
        const x = button.x + button.width / 2;
        const y = button.y + button.height / 2;
        assert.ok(
            x > bounds.x && x < bounds.x + bounds.width && y > bounds.y && y < bounds.y + bounds.height,
            "fixture must overlap the Undo button with the menu",
        );
        await tap(page, undo);
    }
    await undo.waitFor({ state: "detached" });
    // Verify the restored row on returning to Chats.
    await tap(page, page.locator('[data-tab="all"]'));
    await row.waitFor();
}

try {
    for (const type of [webkit, chromium]) {
        const browser = await type.launch();
        try {
            for (const scenario of [
                "undo-touch",
                "undo-tab",
                ...(process.argv.includes("--review-only") ? [] : ["chat", "coordinator", "row", "browser"]),
            ]) {
                for (const size of scenario === "undo-touch"
                    ? [{ width: 390, height: 600 }]
                    : scenario === "undo-tab"
                      ? [SIZES[0]]
                      : SIZES) {
                    const label = `${type.name()} ${size.width} ${scenario}`;
                    let context;
                    try {
                        const opened = await openPhone(
                            browser,
                            base,
                            {
                                params:
                                    params +
                                    (scenario === "row" || scenario.startsWith("undo-")
                                        ? "&list=1"
                                        : scenario === "coordinator"
                                          ? "&coordinator=1"
                                          : scenario === "browser"
                                            ? "&browser-confirm=1&menu-muted=1"
                                            : ""),
                                wait:
                                    scenario === "row" || scenario.startsWith("undo-")
                                        ? ".mn_ChatRow"
                                        : ".mj_HeaderOverflowTrigger",
                            },
                            {
                                size,
                                theme: "dark",
                                standalone: true,
                                isMobile: true,
                                device: devices["iPhone 13"],
                                now: "2026-06-10T10:42:00Z",
                                timeout: 6000,
                            },
                        );
                        ({ context } = opened);
                        if (scenario.startsWith("undo-")) await checkUndo(opened.tab, scenario === "undo-tab");
                        else await check(opened.tab, scenario);
                        assert.deepEqual(opened.errors, []);
                        console.log(label + ": pass");
                    } catch (error) {
                        failures.push(label + ": " + error.stack);
                        console.error(failures.at(-1));
                    } finally {
                        await context?.close();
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
if (failures.length) process.exitCode = 1;
