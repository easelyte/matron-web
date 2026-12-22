/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import path from "node:path";
import { chromium, devices, expect, webkit } from "@playwright/test";
import { openPage, OUT, serve } from "./lib.mjs";
import { openPhone } from "./phone.mjs";

const { server, base } = await serve();
const out = path.join(OUT, "coordinator-requests");
fs.mkdirSync(out, { recursive: true });
const shots = [
    "quiet",
    "expanded",
    "everything",
    "menu",
    "list-loading",
    "list",
    "list-large",
    "list-empty",
    "list-error",
    "answers-loading",
    "answers",
    "answers-empty",
    "answers-error",
    "hidden",
    "visible",
    "milestone",
    "search-history",
    "omitted",
    "request-history",
    "no-coordinator",
];
const menuButton = (page) => page.getByRole("button", { name: "Conversation actions" });
const requestsButton = (page) => page.getByRole("button", { name: "Your requests", exact: true });
const requestsItem = (page) => page.getByRole("menuitem", { name: "Your requests", exact: true });
const open = async (page, phone) => {
    const inline = requestsButton(page);
    if (phone && !(await inline.isVisible())) {
        await menuButton(page).click();
        await requestsItem(page).click();
    } else await inline.click();
    const browser = page.locator("dialog").and(page.getByRole("dialog", { name: "Your requests" }));
    await expect(browser).toBeVisible();
    return browser;
};

async function check(browser, phone, theme, state, run, engine = "chromium", size, extra = {}) {
    const viewport = size ?? (phone ? { width: 390, height: 845 } : { width: 1440, height: 801 });
    const fixtures = new URLSearchParams({
        screen: "chats",
        chat: "c-coord",
        theme,
        quietreq: state,
        "look.chats": "new",
        "look.shell": "new",
        // Quiet opens the quiet view; Standard opens on Everything.
        mode: state === "everything" ? "standard" : "quiet",
        ...extra,
    });
    const now = Date.parse("2026-06-10T10:42:00Z");
    const opened = phone
        ? await openPhone(
              browser,
              base,
              { params: fixtures.toString(), wait: '[data-ready="1"]' },
              {
                  size: viewport,
                  theme,
                  now,
                  standalone: true,
                  device: devices["iPhone 13"],
              },
          )
        : await openPage(browser, { viewport, theme, now, url: `${base}/?${fixtures}` });
    const page = opened.page ?? opened.tab;
    const { context, errors, blocked = [] } = opened;
    try {
        const chunk =
            state === "list" ? page.waitForRequest(/\/your-requests\.[^/]+\.js$/, { timeout: 10_000 }) : undefined;
        await Promise.all([run(page, context), chunk]);
        expect(errors).toEqual([]);
        expect(
            blocked.filter((request) => !/^GET https:\/\/journal\.example\/(notify|coordinator)$/.test(request)),
        ).toEqual([]);
        console.log(`PASS ${state} ${phone ? "phone" : "web"} ${theme} ${engine}`);
    } finally {
        await context.close();
    }
}

async function shotState(page, state, phone) {
    const header = page.locator(".mj_ChatHeader");
    if (state === "no-coordinator") {
        await expect(header.getByRole("button", { name: "Your requests" })).toHaveCount(0);
        await expect(header.getByRole("button", { name: "Quiet view" })).toHaveCount(0);
        return;
    }
    await expect(header).toBeVisible();
    const routine = page.locator('[data-event-id="113"]');
    const fold = page.locator(".mj_QuietFold").filter({ hasText: "Routine briefing: no open decisions." });
    if (["quiet", "expanded", "everything", "menu"].includes(state)) {
        if (state === "everything") {
            await expect(page.locator(".mj_QuietFold")).toHaveCount(0);
            await expect(routine).toBeAttached();
            const group = routine.locator("xpath=ancestor::details[contains(@class,'mj_SystemGroup')]").first();
            if ((await group.count()) && (await group.getAttribute("open")) === null) {
                await group.locator(":scope > summary").click();
            }
            const label = routine.locator(".mj_SystemNotice_summary");
            await expect(label).toHaveText("Daily briefing fired");
            await label.scrollIntoViewIfNeeded();
        } else if (state === "menu") {
            await menuButton(page).click();
            const quiet = page.getByRole("menuitemradio", { name: "Quiet" });
            const everything = page.getByRole("menuitemradio", { name: "Everything" });
            const toggle = page.getByRole("button", { name: "Quiet view" });
            if (phone) {
                await expect(toggle).toHaveCount(0);
                await expect(quiet).toHaveAttribute("aria-checked", "true");
                await expect(everything).toHaveAttribute("aria-checked", "false");
                await expect(requestsButton(page)).toBeVisible();
                await expect(requestsItem(page)).toHaveCount(0);
            } else {
                await expect(toggle).toBeVisible();
                await expect(toggle).toHaveAttribute("aria-pressed", "true");
                await expect(quiet).toHaveCount(0);
                await expect(everything).toHaveCount(0);
            }
        } else {
            const summary = fold.locator(":scope > summary");
            await expect(summary).toContainText("4 background events: 3 replies, 1 room message");
            await expect(routine).toHaveCount(0);
            await expect(summary.locator("time")).toHaveAttribute(
                "datetime",
                await fold.locator(".mj_QuietFoldLine > .mj_QuietFoldHead > time").first().getAttribute("datetime"),
            );
            await summary.scrollIntoViewIfNeeded();
            if (state === "expanded") {
                await summary.click();
                await expect(fold.locator(".mj_QuietFoldLine").first()).toBeVisible();
                await expect(routine).toHaveCount(0);
            }
        }
        return;
    }
    if (!/^(list|answers)/.test(state)) {
        if (state === "request-history") {
            const dialog = await open(page, phone);
            await dialog.getByText("Can you find the original release checklist?").click();
            await dialog.getByRole("button", { name: "Show in chat" }).click();
            await expect(dialog).toHaveCount(0);
            await expect(page.locator('[data-event-id="101"].mj_EventTile_focused')).toBeInViewport();
            await expect(page.locator(".mj_QuietFold").first()).toBeAttached();
        } else {
            const seq = { hidden: 114, visible: 123, milestone: 117, "search-history": 101, omitted: 122 }[state];
            await page.evaluate(
                ({ seq, search }) =>
                    window.dispatchEvent(
                        new CustomEvent("fixture-request-focus", {
                            detail: { seq, owner: search ? "search" : undefined },
                        }),
                    ),
                { seq, search: state === "search-history" },
            );
            await expect(page.locator(".mj_EventTile_focused").first()).toBeInViewport();
        }
        return;
    }
    const dialog = await open(page, phone);
    const loading = dialog.getByRole("status", { name: "Loading" });
    if (state === "list-large" && phone) {
        const normal = (await dialog.boundingBox()).height;
        await dialog.getByRole("button", { name: "Expand" }).click();
        expect((await dialog.boundingBox()).height).toBeGreaterThan(normal);
        await expect(dialog.getByRole("button", { name: "Collapse" })).toHaveAttribute("aria-expanded", "true");
    }
    if (state === "list-loading") await expect(loading).toBeVisible();
    else if (state === "list-error")
        await expect(dialog.getByRole("alert")).toContainText("Couldn't load the requests.");
    else if (state === "list-empty") await expect(dialog.getByText("No requests yet")).toBeVisible();
    else if (state.startsWith("list")) {
        await expect(dialog.locator("[data-request-seq]").first()).toContainText("Can you run the checklist");
    } else {
        const request = state === "answers-empty" ? "Can you run the checklist" : "Can Alice review the report?";
        await dialog.getByText(request, { exact: state !== "answers-empty" }).click();
        if (state === "answers-loading") await expect(loading).toBeVisible();
        else if (state === "answers-empty") await expect(dialog.getByText("No answer yet.")).toBeVisible();
        else if (state === "answers-error")
            await expect(dialog.getByRole("alert")).toContainText("Couldn't load the answers.");
        else {
            await expect(dialog.locator("article strong")).toHaveText("build-2");
            await expect(dialog.locator("article").first()).toHaveCSS("user-select", "text");
        }
    }
}

const browser = await chromium.launch();
try {
    for (const phone of [true, false]) {
        for (const theme of ["light", "dark"]) {
            for (const state of shots) {
                await check(browser, phone, theme, state, async (page) => {
                    await shotState(page, state, phone);
                    await page.screenshot({
                        path: path.join(out, `quietreq-${state}-${phone ? "phone" : "web"}-${theme}.png`),
                    });
                });
            }
        }
        await check(browser, phone, "light", "unsupported", async (page) => {
            if (phone) await menuButton(page).click();
            await expect(requestsButton(page)).toHaveCount(0);
            if (phone) await expect(requestsItem(page)).toHaveCount(0);
            if (!phone) await expect(page.getByRole("button", { name: "Quiet view" })).toBeVisible();
        });
        await check(browser, phone, "light", "unsupported-on-open", async (page) => {
            await requestsButton(page).click();
            await expect(requestsButton(page)).toHaveCount(0);
            if (phone) {
                await expect(menuButton(page)).toBeFocused();
                await menuButton(page).click();
                await expect(requestsItem(page)).toHaveCount(0);
            }
        });
    }
    await check(browser, false, "light", "paging", async (page) => {
        const dialog = await open(page, false);
        await expect(dialog.locator("[data-request-seq]")).toHaveCount(50);
        await dialog.getByRole("button", { name: "Load earlier requests" }).click();
        const rows = dialog.locator("[data-request-seq]");
        await expect(rows).toHaveCount(54);
        const sequences = await rows.evaluateAll((elements) => elements.map((row) => Number(row.dataset.requestSeq)));
        expect(sequences).toEqual([...new Set(sequences)].sort((a, b) => b - a));
        await expect(dialog.getByRole("button", { name: "Load earlier requests" })).toHaveCount(0);
    });
    await check(browser, false, "light", "list-error", async (page) => {
        const dialog = await open(page, false);
        await dialog.getByRole("button", { name: "Try again" }).click();
        await expect(dialog.locator("[data-request-seq]").first()).toBeVisible();
        await dialog.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Your requests" })).toBeFocused();
    });
    await check(browser, false, "light", "answers-error", async (page) => {
        const dialog = await open(page, false);
        const row = dialog.getByText("Can Alice review the report?", { exact: true });
        await row.click();
        await dialog.getByRole("button", { name: "Try again" }).click();
        await expect(dialog.locator("article")).toHaveCount(2);
        await dialog.getByRole("button", { name: "Refresh" }).click();
        await expect(dialog.locator("article")).toHaveCount(2);
        await dialog.getByRole("button", { name: "Back" }).click();
        await expect(row.locator("xpath=ancestor::button")).toBeFocused();
    });
    // Narrow panes: Your requests ranks right after Find and stays an icon in the row down to a
    // 360px pane, with the usage ladder and box details in the header (the ladder fixture). Below
    // about 400px the real layout cannot narrow the Coordinator's pane, so the pane is set directly.
    for (const [label, size, pane] of [
        ["stacked 640", { width: 640, height: 801 }, undefined],
        ["pane 480", { width: 1600, height: 801 }, 480],
        ["pane 360", { width: 1600, height: 801 }, 360],
    ])
        for (const theme of ["light", "dark"])
            await check(
                browser,
                false,
                theme,
                "list",
                async (page) => {
                    if (pane)
                        await page.evaluate((pane) => {
                            const body = document.querySelector(".mj_ChatView_body");
                            body.style.flex = "none";
                            body.style.width = `${pane}px`;
                        }, pane);
                    const header = page.locator(".mj_ChatHeader");
                    if (pane) await expect.poll(async () => Math.round((await header.boundingBox()).width)).toBe(pane);
                    const requests = header.getByRole("button", { name: "Your requests" });
                    await expect(requests).toBeVisible();
                    await expect(header.getByRole("button", { name: "Search in chat" })).toBeVisible();
                    // Your requests comes right after Find and Session status in the row.
                    const order = await header
                        .locator(".mj_HeaderControls button:visible")
                        .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
                    expect(order.indexOf("Your requests")).toBeGreaterThan(order.indexOf("Search in chat"));
                    // Icon-only: no visible text in the button.
                    expect((await requests.innerText()).trim()).toBe("");
                    // Nothing in the row overlaps the title.
                    const title = await header.locator(".mj_ChatHeader_heading").boundingBox();
                    const search = await header.getByRole("button", { name: "Search in chat" }).boundingBox();
                    expect(title.x + title.width).toBeLessThanOrEqual(search.x + 0.5);
                    // The menu does not repeat it while it is in the row.
                    await menuButton(page).click();
                    await expect(page.getByRole("menuitem", { name: "Your requests" })).toHaveCount(0);
                    await page.keyboard.press("Escape");
                    const dialog = await open(page, false);
                    await expect(dialog.locator("[data-request-seq]").first()).toContainText(
                        "Can you run the checklist",
                    );
                    await page.screenshot({
                        path: path.join(out, `quietreq-narrow-${label.replace(" ", "-")}-${theme}.png`),
                    });
                },
                "chromium",
                size,
                { ladder: "1", status: "1", usage: "1" },
            );
    const safari = await webkit.launch();
    try {
        await check(
            safari,
            true,
            "light",
            "list-large",
            async (page) => {
                await shotState(page, "list-large", true);
                await page.getByRole("button", { name: "Collapse" }).click();
                await page.getByRole("button", { name: "Close", exact: true }).click();
                await expect(requestsButton(page)).toBeFocused();
            },
            "webkit",
        );
    } finally {
        await safari.close();
    }
} finally {
    await browser.close();
    server.close();
}
