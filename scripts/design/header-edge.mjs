/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { PAGES } from "./phone.mjs";

const click = (selector) => async (page) => page.locator(selector).first().click();

// The mission/project detail lives in a lazy Projects layout. Wait for that layout
// to commit and measure the phone width, not merely for the tracker pane to exist.
const phoneDetail = (page, host) => page.locator(`.mn_PxHost[data-layout="phone"] .mn_PxDetail ${host}`);
const settings = async (page, group) => {
    await PAGES.settings.go(page);
    if (group) await page.locator(`.mn_SetNav_item[data-group="${group}"]`).click();
};
const settingsParams = "screen=chats&list=1&settings-screen=1&sheet-titles=1&people-settings=list";
const settingPage = (group) => ({
    params: settingsParams,
    go: (page) => settings(page, group),
    wait: `.mn_SetGroupWrap:has(.mn_SetGroup[data-group="${group}"])`,
});
const settingSheet = (group, trigger, wait) => ({
    params: settingsParams,
    go: async (page) => {
        await settings(page, group);
        await click(trigger)(page);
    },
    wait,
});

// All phone navigation destinations, plus the distinct overlay/portal families.
// Bottom sheets matter too: their full-viewport scrims can intercept the top sample.
export const EDGE_PAGES = {
    ...PAGES,
    "for-you-item": { ...PAGES["for-you-item"], wait: ".mn_FyDetail .mj_TrackerDetail_head" },
    memory: { ...PAGES.memory, wait: ".mn_MemView" },
    "memory-new": { ...PAGES["memory-new"], wait: ".mn_MemEditor" },
    "boxes-detail": { ...PAGES["boxes-detail"], wait: ".mn_BxDetail" },
    "boxes-history": { ...PAGES["boxes-history"], wait: ".mn_BxTab_on:has-text('Usage')" },
    "for-you-item-opened": {
        ...PAGES["for-you"],
        params: PAGES["for-you"].params + "&edge-nav=1",
        go: async (page) => page.locator(".mn_FyRow_title", { hasText: "Cover offline mode" }).click(),
        wait: ".mn_FyDetail .mj_TrackerDetail_head",
    },
    "mission-item": {
        ...PAGES.mission,
        params: PAGES.mission.params + "&edge-nav=1",
        go: async (page) => {
            const mission = phoneDetail(page, ".mn_MissionHost");
            await mission.waitFor();
            await mission.locator(".mn_WaitAsk .mn_WaitAsk_reply").first().tap();
        },
        wait: ".mj_TrackerDetail_head",
    },
    "project-item": {
        ...PAGES.project,
        params: PAGES.project.params + "&edge-nav=1&look.tasks=new",
        go: async (page) => {
            const project = phoneDetail(page, ".mn_ProjectHost");
            await project.waitFor();
            await project.locator(".mn_WaitAsk_reply").first().tap();
        },
        wait: ".mj_TrackerDetail_head",
    },
    "all-projects": {
        ...PAGES.projects,
        params: PAGES.projects.params + "&directory=1",
        go: async (page) => {
            await PAGES["projects-picker"].go(page);
            await page.locator(".mn_PxSheet .mn_PxNav", { hasText: "All projects" }).click();
        },
        wait: '.mn_PxMain[aria-label="All projects"]',
    },
    subagent: {
        params: "screen=chats&helperCard=1&subagents=1&mixedHelpers=1",
        go: click(".mj_SubagentPill"),
        wait: ".mj_SubChatPane_title",
    },
    ...Object.fromEntries(
        ["boxes", "coordinator", "notifications", "devices", "users", "forYou", "archive"].map((group) => [
            `settings-${group}`,
            settingPage(group),
        ]),
    ),
    "settings-search": {
        params: settingsParams,
        go: async (page) => {
            await settings(page);
            await page.getByRole("searchbox", { name: "Search settings" }).fill("developer");
        },
        wait: '.mn_SetGroup[data-group="developer"]',
    },
    "account-sheet": settingSheet(null, "[data-action=account-email]", ".mn_DeviceSheet"),
    "device-sheet": settingSheet("devices", "[data-device-action=rename]", ".mn_DeviceSheet"),
    "people-sheet": settingSheet("people", '[data-action="invite-remote"]', ".mj_DeviceSheet"),
    "coordinator-sheet": {
        params: settingsParams,
        go: async (page) => {
            await settings(page, "coordinator");
            await page.getByRole("button", { name: "Routines…", exact: true }).click();
        },
        wait: ".mn_Cs_title",
    },
    "share-mission": {
        params: "screen=mission&share-fixture=empty",
        go: async (page) => {
            await page.getByRole("button", { name: "About", exact: true }).click();
            await page.locator(".mn_SharedList").getByRole("button", { name: "Share", exact: true }).click();
        },
        wait: ".mn_ShareSheet",
    },
    "share-project": {
        params: "screen=project&share-fixture=empty",
        go: async (page) => {
            await page.getByRole("button", { name: "About", exact: true }).click();
            await page.locator(".mn_SharedList").getByRole("button", { name: "Transfer ownership", exact: true }).click();
        },
        wait: ".mn_ShareSheet",
    },
    "share-chat": {
        params: "screen=chats&share-fixture=empty",
        go: async (page) => {
            await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
            await page.getByRole("menuitem", { name: "Share", exact: true }).click();
        },
        wait: ".mn_ShareSheet",
    },
    "session-status": {
        params: "screen=chats&status=1&usage=1&title=short",
        // A phone chat's header has no status avatar: the sheet opens from the ⋯ menu.
        go: async (page) => {
            await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
            await page.getByRole("menuitem", { name: "Model and effort…", exact: true }).click();
        },
        wait: ".mn_UsagePanel_sheetHead",
    },
    "media-browser": {
        params: "screen=chats&media=1",
        go: async (page) => {
            const toggle = page.getByRole("button", { name: "Media, files and links" });
            if (await toggle.isVisible()) await toggle.click();
            else {
                await page.locator(".mj_HeaderOverflowTrigger").click();
                await page.getByRole("menuitem", { name: /^(Media|Media, files & links)$/ }).click();
            }
        },
        wait: ".mj_MediaBrowser",
    },
    "blocked-link": {
        params: "screen=chats&status=1&blockedLink=1",
        go: async (page) => page.getByRole("button", { name: "Blocked fixture", exact: true }).click(),
        wait: ".mn_BlockedLinkDialog",
    },
    "pin-sheet": {
        params: "screen=chats&chat=c-desk",
        go: async (page) => {
            await page.locator(".mj_HeaderOverflowTrigger").click();
            await page.getByRole("menuitem", { name: "Edit Pin…", exact: true }).click();
        },
        wait: ".mn_DeviceSheet",
    },
    "item-preview": {
        params: "screen=chats&itemPanel=1",
        go: click('a[href="matron://item/21"]'),
        wait: ".mn_ItemPreview .mj_TrackerDetail_head",
    },
    "approval-sheet": {
        params: "screen=for-you&state=detail-question&answer-case=short&answer-at=opening&approval-edge=1",
        go: async (page) => page.getByRole("button", { name: "Keep it", exact: true }).click(),
        wait: ".mn_ApprovalSheet",
    },
    "boxes-usage-picker": {
        ...PAGES["boxes-history"],
        params: PAGES["boxes-history"].params + "&usageOverview=1",
        go: async (page) => {
            await PAGES["boxes-history"].go(page);
            await page.getByRole("button", { name: "Custom", exact: true }).click();
        },
        wait: ".mn_UoPicker",
    },
    "shortcut-sheet": {
        ...PAGES.chats,
        go: async (page) => page.keyboard.press("?"),
        wait: ".mn_ShortcutSheet_title",
    },
    "go-to-number": {
        ...PAGES.chats,
        go: async (page) => page.keyboard.press("Control+j"),
        wait: ".mj_GoToSheet",
    },
    "command-palette": {
        ...PAGES.chat,
        go: async (page) => page.keyboard.press("Control+Shift+k"),
        wait: ".mj_CommandPalette",
    },
    "project-filing": {
        ...PAGES.mission,
        go: async (page) => {
            const mission = phoneDetail(page, ".mn_MissionHost");
            await mission.waitFor();
            await mission.getByRole("button", { name: "Mission actions", exact: true }).tap();
            await page.getByRole("menuitem", { name: "Move to project…", exact: true }).tap();
            await page.getByRole("dialog", { name: "Move to project", exact: true }).waitFor();
        },
        wait: ".mn_Sheet_title",
    },
    "chat-menu": {
        ...PAGES.chat,
        go: click(".mj_HeaderOverflowTrigger"),
        wait: ".mj_HeaderMenu",
    },
    "attach-menu": {
        ...PAGES.chat,
        go: click(".mj_ComposerAttach"),
        wait: '[role="menu"][aria-label="Attach"]',
    },
    "notifications-menu": {
        ...PAGES.chat,
        params: PAGES.chat.params + "&menu-notifications=1",
        go: async (page) => {
            await page.locator(".mj_HeaderOverflowTrigger").click();
            await page.getByRole("menuitem", { name: /^Notifications/ }).click();
        },
        wait: ".mj_NotifyMenu",
    },
    toast: {
        params: "screen=chats&status=1&usage=1&toast=1",
        wait: ".mn_Toast",
    },
    "event-source": {
        params: "screen=chats&status=1",
        go: async (page) => {
            const row = page.locator("[data-event-id] .mj_Markdown").last();
            await row.scrollIntoViewIfNeeded();
            const rect = await row.boundingBox();
            const pointer = { pointerId: 1, pointerType: "touch", clientX: rect.x + 5, clientY: rect.y + 5 };
            await row.dispatchEvent("pointerdown", pointer);
            await page.locator(".mj_EventRowMenu").waitFor();
            await row.dispatchEvent("pointerup", pointer);
            await page.getByRole("menuitem", { name: "View source" }).click();
        },
        wait: ".mj_EventSource_header",
    },
    "confirm-sheet": {
        ...PAGES.memory,
        go: async (page) => {
            await PAGES.memory.go(page);
            await page
                .locator(".mn_MemView")
                .getByRole("button", { name: "Delete", exact: true })
                .filter({ visible: true })
                .first()
                .click();
        },
        wait: ".mn_Sheet_title",
    },
};

/**
 * DOM approximation of WebKit LocalFrameView::fixedContainerEdges (de94a1bc):
 * hit the top midpoint, 4px inside the fixed viewport, IGNORING pointer-events,
 * then walk the renderer lineage looking for a fixed/sticky candidate. The
 * fast path needs a box >10px in each dimension, >=90% of the viewport width,
 * visible, non-filtered and an opaque computed colour. A viewport-sized scrim
 * can reuse a cached edge or fall back to pixel sampling; do not rely on that.
 *
 * Demand the dedicated uncomplicated sample win, not merely exist behind an
 * overlay. Playwright cannot invoke the iOS UIProcess or IgnoreClipping flag.
 * Temporarily overriding pointer-events on ALL nodes (including pseudos)
 * catches transparent hit targets, not just normal interactive overlays.
 */
export async function checkStatusEdge(page) {
    return page.evaluate(() => {
        const edge = document.querySelector(".mn_ShellStatusEdge");
        const frame = document.querySelector(".mj_App_wrapper");
        const css = edge && getComputedStyle(edge);
        const r = edge?.getBoundingClientRect();
        const expected = getComputedStyle(frame).backgroundColor;
        const opaque = (color) => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
            return ctx.getImageData(0, 0, 1, 1).data[3] === 255;
        };
        const problems = [];
        if (
            !edge ||
            document.querySelectorAll(".mn_ShellStatusEdge").length !== 1 ||
            css.position !== "fixed" ||
            r.top !== 0 ||
            r.left !== 0 ||
            r.right !== innerWidth ||
            r.height <= 10 ||
            css.backgroundColor !== expected ||
            !opaque(css.backgroundColor) ||
            css.backgroundClip !== "text" ||
            css.visibility !== "visible" ||
            css.pointerEvents !== "none" ||
            edge.textContent !== ""
        )
            problems.push("missing sharp native status edge colour sample");
        for (let node = edge; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (
                style.opacity !== "1" ||
                style.filter !== "none" ||
                [style.backdropFilter, style.webkitBackdropFilter, style.maskImage, style.webkitMaskImage].some(
                    (value) => value && value !== "none",
                ) ||
                style.transform !== "none" ||
                style.willChange !== "auto"
            )
                problems.push(`native edge has compositing ancestor ${node.className}`);
        }

        const override = document.createElement("style");
        override.textContent = "*, *::before, *::after { pointer-events: auto !important; }";
        document.head.append(override);
        let hit, candidate;
        try {
            hit = document.elementFromPoint(innerWidth / 2, 4);
            for (let node = hit; node; node = node.parentElement) {
                const style = getComputedStyle(node);
                const box = node.getBoundingClientRect();
                if (
                    ["fixed", "sticky"].includes(style.position) &&
                    box.width >= innerWidth * 0.9 &&
                    box.height <= innerHeight * 1.05 &&
                    style.visibility === "visible" &&
                    Number(style.opacity) >= 0.1
                ) {
                    candidate = node;
                    break;
                }
            }
        } finally {
            override.remove();
        }
        const winner = candidate
            ? `${candidate.className} (${getComputedStyle(candidate).backgroundColor}, ${getComputedStyle(candidate).backdropFilter})`
            : `none (hit ${hit?.className})`;
        if (hit !== edge || candidate !== edge)
            problems.push(`native status edge sample covered at top centre: ${winner}`);
        return { problems, winner, expected };
    });
}
