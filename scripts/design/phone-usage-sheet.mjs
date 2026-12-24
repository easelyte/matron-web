/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, webkit } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";
import { SIZES } from "./phone.mjs";
import { assertStatusSheet } from "./status-sheet-assertions.mjs";

// Always strict: a missing entry point or a focus/layout regression exits nonzero.
const { server, base } = await serve();
const desktop = await chromium.launch();
const phone = await webkit.launch();
const failures = [];
const shots = path.join(OUT, "phone-usage-sheet");
await mkdir(shots, { recursive: true });
try {
    for (const theme of ["light", "dark"]) {
        for (const size of [{ width: 320, height: 750 }, ...SIZES]) {
            for (const coordinator of [false, true]) {
                const label = `${size.width} ${theme} ${coordinator ? "coordinator" : "chat"}`;
                const { page, context, errors, blocked } = await openPage(phone, {
                    viewport: size,
                    device: { isMobile: true, hasTouch: true },
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    theme,
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&usage=1&boxUsage=1&title=short&theme=${theme}${coordinator ? "&coordinator=1" : ""}`,
                });
                try {
                    // The Coordinator's phone header keeps its status avatar as the entry point. A chat's
                    // header has none: its Session status sheet opens from the ⋯ menu ("Model and effort…"),
                    // and focus returns to ⋯.
                    const avatar = coordinator
                        ? page.locator(".mj_ChatHeader").getByRole("button", { name: "Session status", exact: true })
                        : page
                              .locator(".mj_ChatHeader")
                              .getByRole("button", { name: "Conversation actions", exact: true });
                    await avatar.waitFor({ timeout: 3000 });
                    const target = await avatar.boundingBox();
                    if (coordinator) assert.ok(target.width >= 44 && target.height >= 44, "44px tap target");
                    const openStatus = async () => {
                        await avatar.tap();
                        if (!coordinator)
                            await page.getByRole("menuitem", { name: "Model and effort…", exact: true }).tap();
                    };
                    // The CSS link remains after a chunk loads; WebKit's resource timing can omit
                    // script entries. Observe the actual request made by the first tap.
                    assert.equal(
                        await page.locator('link[href*="session-status-sheet"]').count(),
                        0,
                        "sheet chunk not loaded on startup",
                    );
                    await Promise.all([
                        page.waitForRequest((request) => /session-status-sheet\..*\.js$/.test(request.url()), {
                            timeout: 5000,
                        }),
                        openStatus(),
                    ]);
                    const dialog = page.getByRole("dialog", { name: "Session status", exact: true });
                    await dialog.waitFor({ timeout: 5000 });
                    assert.ok(
                        await dialog
                            .locator(".mn_SessionStatusSheet")
                            .evaluate((el) => el.scrollWidth <= el.clientWidth),
                        "no horizontal sheet overflow",
                    );
                    assert.ok(
                        await dialog
                            .locator(".mn_UsagePanel_sheetHead")
                            .getByText(/Claude ·/)
                            .isVisible(),
                        "account and box",
                    );

                    const panel = dialog.locator(".mn_SessionStatusSheet");
                    await assertStatusSheet(panel);
                    const sheet = await panel.boundingBox();
                    assert.ok(
                        Math.abs(sheet.y + sheet.height - size.height) <= 1 && sheet.width === size.width,
                        "bottom-docked sheet",
                    );
                    assert.ok(
                        await dialog
                            .getByRole("button", { name: "Close", exact: true })
                            .evaluate((el) => el === document.activeElement),
                        "focus enters",
                    );
                    for (const name of ["Context", "Claude Week", "Claude Fable", "Codex Weekly", "CPU", "RAM"]) {
                        assert.equal(await dialog.getByRole("progressbar", { name, exact: true }).count(), 1, name);
                    }
                    assert.ok(await dialog.getByText(/resets/i).count(), "reset times");
                    assert.ok(await dialog.getByText(/Box vitals/i).count(), "vitals heading");
                    assert.ok(await dialog.getByRole("button", { name: "Compact", exact: true }).isVisible());
                    for (const name of ["Model", "Effort"]) {
                        await dialog.getByRole("button", { name: new RegExp("^" + name) }).waitFor();
                    }
                    await page.keyboard.press("Shift+Tab");
                    assert.ok(
                        await dialog.evaluate((el) => el.contains(document.activeElement)),
                        "focus stays in sheet",
                    );
                    await page.keyboard.press("Tab");
                    await page.screenshot({
                        path: path.join(shots, `${size.width}-${theme}-${coordinator ? "coordinator" : "chat"}.png`),
                    });
                    await dialog.getByRole("button", { name: "Close", exact: true }).tap();
                    await dialog.waitFor({ state: "detached" });
                    assert.ok(await avatar.evaluate((el) => el === document.activeElement), "focus returns");
                    const overflow = page.getByRole("button", { name: "Conversation actions", exact: true });
                    const inlineUsage = page
                        .locator(".mj_HeaderControls")
                        .getByRole("button", { name: "Session status", exact: true });
                    const folded = !(await inlineUsage.isVisible());
                    const menuUsage = page.getByRole("menuitem", { name: "Session status", exact: true });
                    await overflow.tap();
                    assert.equal(await menuUsage.count(), Number(folded), "Usage appears once");
                    if (folded) await menuUsage.tap();
                    else {
                        await overflow.tap();
                        await inlineUsage.tap();
                    }
                    await assertStatusSheet(panel);
                    assert.ok(await dialog.getByRole("button", { name: "Compact", exact: true }).isVisible());
                    for (const name of ["Context", "Claude Week", "Claude Fable", "Codex Weekly", "CPU", "RAM"]) {
                        assert.equal(await dialog.getByRole("progressbar", { name, exact: true }).count(), 1, name);
                    }
                    await dialog.getByRole("button", { name: "Close", exact: true }).tap();
                    await dialog.waitFor({ state: "detached" });
                    assert.ok(
                        await (folded ? overflow : inlineUsage).evaluate((el) => el === document.activeElement),
                        "Usage restores focus to its opener",
                    );
                    await openStatus();
                    await dialog.getByRole("button", { name: /^Model/ }).tap();
                    const picker = page.getByRole("dialog", { name: "Model and effort", exact: true });
                    await picker.waitFor();
                    await picker.getByRole("button", { name: "Close", exact: true }).tap();
                    assert.ok(
                        await avatar.evaluate((el) => el === document.activeElement),
                        "focus returns from picker",
                    );
                    await openStatus();
                    await dialog.getByRole("button", { name: /^Effort/ }).tap();
                    await picker.waitFor();
                    await page.keyboard.press("Escape");
                    await picker.waitFor({ state: "detached" });
                    assert.ok(await avatar.evaluate((el) => el === document.activeElement), "Escape returns focus");
                    assert.deepEqual(errors, []);
                    assert.deepEqual(
                        blocked.filter(
                            (request) => !/^GET https:\/\/journal\.example\/(notify|coordinator)$/.test(request),
                        ),
                        [],
                    );
                    console.log(`${label}: pass`);
                } catch (error) {
                    failures.push(`${label}: ${error.message}`);
                } finally {
                    await context.close();
                }
            }
        }
        const { page, context, errors, blocked } = await openPage(desktop, {
            viewport: { width: 1440, height: 860 },
            now: Date.parse("2026-06-10T10:42:00Z"),
            theme,
            url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&usage=1&boxUsage=1&title=short&theme=${theme}`,
        });
        try {
            const bars = page.getByRole("button", { name: "Usage limits details" });
            await bars.hover();
            const popover = page.locator(".mn_UsagePopover");
            await popover.waitFor();
            // Desktop's only Session status button is the header gauge, which opens the popover,
            // not the phone's sheet (the approved header names the gauge Session status).
            const status = page.getByRole("button", { name: "Session status", exact: true });
            assert.equal(await status.count(), 1);
            assert.ok(await status.evaluate((el) => el.classList.contains("mn_UsageGauge_trigger")));
            assert.equal(await page.getByRole("dialog", { name: "Session status" }).count(), 0);
            assert.ok(await popover.getByRole("progressbar", { name: "Context" }).isVisible());
            await bars.click();
            assert.ok(await popover.evaluate((el) => el === document.activeElement));
            await page.screenshot({ path: path.join(shots, `1440-${theme}.png`) });
            await page.keyboard.press("Escape");
            await popover.waitFor({ state: "detached" });
            assert.deepEqual(errors, []);
            assert.deepEqual(
                blocked.filter((request) => !/^GET https:\/\/journal\.example\/(notify|coordinator)$/.test(request)),
                [],
            );
            console.log(`1440 ${theme}: pass`);
        } catch (error) {
            failures.push(`1440 ${theme}: ${error.message}`);
        } finally {
            await context.close();
        }
    }
} finally {
    await phone.close();
    await desktop.close();
    server.close();
}
if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
