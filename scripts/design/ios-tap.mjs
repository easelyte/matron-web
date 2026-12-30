/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { devices, expect, webkit } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";
import { networkProblems } from "./shell.mjs";

ensureDesign();
const { server, base } = await serve();
const browser = await webkit.launch();
const device = devices["iPhone 13"];
const looks = ["shell", "chats", "for-you", "tasks"].map((name) => `look.${name}=new`).join("&");
let failures = 0;

// Desktop-host WebKit may synthesize clicks more freely than iOS Safari. Also guard
// the source pattern directly: a tapped descendant needs an interactive ancestor,
// pointer cursor or an element-level click handler (React installs onclick on onClick).
async function tap(target) {
    await target.waitFor();
    const eligible = await target.evaluate((element) => {
        for (let node = element; node; node = node.parentElement) {
            if (
                node.matches("button, input, a[href]") ||
                typeof node.onclick === "function" ||
                getComputedStyle(node).cursor === "pointer"
            ) {
                return true;
            }
        }
        return false;
    });
    assert.ok(eligible, "tap target has no interactive element, pointer cursor or onclick ancestor");
    await target.tap();
}

async function check(name, params, run, wide = false) {
    let context;
    try {
        const opened = await openPage(browser, {
            device,
            viewport: wide ? { width: 1280, height: 844 } : device.viewport,
            now: Date.parse("2026-06-10T10:42:00Z"),
            theme: "light",
            url: `${base}/?platform=${wide ? "web" : "iphone"}&theme=light&${looks}&tap=1&${params}`,
        });
        ({ context } = opened);
        const { page, errors, blocked } = opened;
        page.setDefaultTimeout(8000);
        // WebKit on Linux does not expose iOS navigator.maxTouchPoints; tap() requires hasTouch.
        await run(page);
        assert.deepEqual(networkProblems(errors, blocked), []);
        console.log(`${name}: PASS`);
    } catch (error) {
        failures++;
        console.error(`${name}: FAIL — ${error.message}`);
    } finally {
        await context?.close();
    }
}

const expandNotes = (page) =>
    page.locator(".mn_FileCard").getByRole("button", { name: "Open wakeup-runs.md full screen" });

// On a wide touch screen a Markdown card's Expand opens the delegated file preview.
async function openFileCard(page) {
    await tap(expandNotes(page));
    const preview = page.locator(".mn_FilePreview");
    await preview.waitFor();
    await expect(preview.locator(".mn_FilePreview_name")).toHaveText("wakeup-runs.md");
    return preview;
}

try {
    await check("Chat list row", "screen=chats&list=1", async (page) => {
        const row = page.locator(".mn_ChatRow").first();
        await tap(row.locator(".mn_ChatRow_title"));
        await row.and(page.locator('[aria-current="page"]')).waitFor({ state: "attached" });
        await page.locator(".mj_ChatView_body").waitFor();
    });
    await check("For you row", "screen=for-you&state=list&view=list", async (page) => {
        const row = page.locator(".mn_FyRow").first();
        const num = await row.getAttribute("data-num");
        await tap(row.locator(".mn_FyRow_title"));
        await page.waitForURL(new RegExp(`/u/[^/]+/${num}(?:\\?|$)`));
    });
    await check("Project status pencil", "screen=project&look.projects=new", async (page) => {
        const pencil = page.getByRole("button", { name: "Edit status", exact: true });
        await pencil.waitFor();
        const rect = await pencil.boundingBox();
        assert.ok(rect.width < 44, "the pencil remains visually small");
        await page.touchscreen.tap(rect.x + rect.width - 22, rect.y + rect.height / 2);
        await expect(page.getByRole("dialog", { name: "Edit status" })).toBeVisible();
    });
    await check("Tasks row", "screen=chats&tasks=1", async (page) => {
        await tap(page.locator(".mj_ChatTasks .mn_FyRow_title").first());
        await page.locator(".mn_TaskDetail .mj_TrackerDetail").waitFor();
    });
    await check("Inline item reference", "screen=chats&itemPanel=1", async (page) => {
        const before = page.url();
        await tap(page.locator('a[href="matron://item/21"] .mn_ItemRef_title').first());
        const preview = page.locator('.mn_ItemPreview[data-mode="sheet"]');
        await preview.waitFor();
        assert.equal(page.url(), before);
        await tap(preview.getByRole("button", { name: "Open in For you" }));
        await page.waitForURL(/\/u\/[^/]+\/21(?:\?|$)/);
    });
    // On a phone it opens the Markdown reader, as the chip did.
    await check("File card", "screen=chats", async (page) => {
        await tap(expandNotes(page));
        await page.locator(".mj_MdPreview").waitFor();
    });
    await check(
        "File card (delegated wide preview)",
        "screen=chats",
        async (page) => {
            await openFileCard(page);
        },
        true,
    );
    await check(
        "Tasks toggle (delegated wide preview)",
        "screen=chats&tasks=1",
        async (page) => {
            await openFileCard(page);
            await tap(page.locator(".mj_ChatTasksToggle"));
            await page.locator(".mn_FilePreview").waitFor({ state: "hidden" });
            await page.locator(".mj_ChatTasks").waitFor();
        },
        true,
    );
    await check(
        "Media viewer navigation (wide touch viewport)",
        "screen=chats",
        async (page) => {
            await tap(page.locator('[data-file-name="timeline-wide.svg"]').first());
            await tap(page.locator(".mn_FilePreview_open"));
            await page.locator('.mn_MediaViewer[aria-label="timeline-wide.svg"]').waitFor();
            await tap(page.locator('[data-nav="conversations"]'));
            await page.locator(".mn_MediaViewer").waitFor({ state: "hidden" });
        },
        true,
    );
    await check("Message anchor", "screen=chats&tapLink=1", async (page) => {
        const link = page.getByRole("link", { name: "Fixture link" });
        // ShellHistory owns the address bar, so verify the actual trusted click on the
        // plain anchor rather than expecting the fragment to survive its URL sync.
        await page.evaluate(() => {
            window.addEventListener(
                "click",
                (event) => {
                    if (event.isTrusted && event.target.closest('a[href="#tap-destination"]')) {
                        document.documentElement.dataset.fixtureLinkTapped = "1";
                    }
                },
                { capture: true, once: true },
            );
        });
        await tap(link);
        await page.waitForFunction(() => document.documentElement.dataset.fixtureLinkTapped === "1");
    });
    await check("Message link", "screen=chats&blockedLink=1", async (page) => {
        await tap(page.getByRole("button", { name: "Blocked fixture", exact: true }));
        await page.getByText("example:blocked", { exact: true }).waitFor();
    });
    await check(
        "Rail pin (wide touch viewport)",
        "screen=chats&list=1",
        async (page) => {
            await tap(page.locator(".mn_RailPin_avatar").first());
            await page.locator(".mn_RailPin[data-open=true]").first().waitFor();
        },
        true,
    );
    await check(
        "Shell history navigation (delegated not-found dismissal)",
        "screen=chats&list=1",
        async (page) => {
            await page.waitForURL(/\/app\/chats$/);
            // Arrange a history entry for a missing chat, without navigating away from the fixture.
            await page.evaluate(() => {
                const state = { shellIndex: 1 };
                history.pushState(state, "", "/app/chats/missing-fixture-chat");
                window.dispatchEvent(new PopStateEvent("popstate", { state }));
            });
            await page.locator(".mn_ShellNotFound").waitFor();
            // The destination is already Chats: the native document listener must dismiss
            // the not-found page even when the client's navigation state doesn't change.
            await tap(page.locator('[data-nav="conversations"]'));
            await page.locator(".mn_ShellNotFound").waitFor({ state: "hidden" });
            await page.waitForURL(/\/app\/chats$/);
        },
        true,
    );
    await check("Usage compact filters", "screen=for-you&state=list&view=list&ops=usage-data", async (page) => {
        await tap(page.getByRole("button", { name: /^More/ }));
        await tap(page.locator(".mn_ShellMore_row", { hasText: "Boxes" }).first());
        await tap(page.getByRole("tab", { name: /^Usage( history)?$/ }));
        const button = page.getByRole("button", { name: "By machine", exact: true });
        await button.waitFor();
        const r = await button.boundingBox();
        assert.ok(r.height < 44, "compact segment should draw smaller than its touch target");
        await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2 - 21);
        await button.and(page.locator('[aria-pressed="true"]')).waitFor();
    });
    await check("Tab bar", "screen=for-you&state=list&view=list", async (page) => {
        await tap(page.locator('[data-tab="chats"] .mn_ShellTab_label'));
        await page.locator('[data-tab="chats"][aria-current="page"]').waitFor();
    });
} finally {
    await browser.close();
    server.close();
}
if (failures) process.exitCode = 1;
