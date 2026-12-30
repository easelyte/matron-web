/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
async function settings(page, group) {
    if (page.viewportSize().width < 600) {
        await page.getByTestId("shell-tab-bar").getByRole("button", { name: /^More/ }).click();
        await page.locator(".mn_ShellMore_row", { hasText: "Settings" }).click();
    } else await page.locator(".mj_NavRail_settings").click();
    await page.locator(".mn_SettingsScreen .mn_Settings").waitFor();
    if (group && !(group === "account" && page.viewportSize().width < 600))
        await page.locator(`.mn_SetNav_item[data-group="${group}"]`).click();
}
const people = "screen=chats&list=1&people-settings=list&sheet-titles=1";
const cases = [
    ...[
        ["new recovery codes", "[data-action=two-factor-recovery]"],
        ["change authenticator", "[data-action=two-factor-move]"],
        ["turn off two-factor", "[data-action=two-factor-disable]"],
        ["require two-factor", "[data-setting=two-factor-required]"],
    ].map(([name, trigger]) => [
        name,
        people + "&two-factor-enabled=1",
        ".mn_DeviceSheet .mj_UploadConfirm_title",
        async (page) => {
            await settings(page, "account");
            await page.locator(trigger).click();
        },
    ]),
    [
        "edit routine",
        people,
        ".mn_Cs_title",
        async (page) => {
            await settings(page, "coordinator");
            await page.getByRole("button", { name: "Routines…", exact: true }).click();
            await page.locator(".mn_CsRoutine_main").first().click();
        },
    ],
    ...["minted invite", "accept invite"].map((name) => [
        name,
        people,
        ".mn_PeopleSheet .mj_UploadConfirm_title",
        async (page) => {
            await settings(page, "people");
            await page.locator('[data-action="invite-remote"]').click();
            await page.locator(".mj_DeviceSheet").getByRole("button", { name: "Make link" }).click();
            await page.locator("[data-invite-link]").waitFor();
            if (name === "accept invite") {
                const link = await page.locator("[data-invite-link]").textContent();
                await page.locator(".mj_DeviceSheet").getByRole("button", { name: "Done" }).click();
                await page.locator('[data-action="paste-invite"]').click();
                await page.locator(".mj_DeviceSheet input").fill(link);
                await page.locator(".mj_DeviceSheet").getByRole("button", { name: "Open", exact: true }).click();
                await page.locator(".mj_AcceptInvite_details").waitFor();
            }
        },
    ]),

    ...[
        ["account email", "[data-action=account-email]"],
        ["change password", "[data-action=change-password]"],
        ["two-factor setup", "[data-action=two-factor-setup]"],
    ].map(([name, trigger]) => [
        name,
        people,
        ".mn_DeviceSheet .mj_UploadConfirm_title",
        async (page) => {
            await settings(page, "account");
            await page.locator(trigger).click();
        },
    ]),
    [
        "coordinator chooser",
        people,
        ".mn_Cs_title",
        async (page) => {
            await settings(page, "coordinator");
            await page
                .locator('[data-setting="coordinator"]')
                .getByRole("button", { name: /Choose…|Change…/ })
                .click();
        },
    ],
    [
        "routines",
        people,
        ".mn_Cs_title",
        async (page) => {
            await settings(page, "coordinator");
            await page.getByRole("button", { name: "Routines…", exact: true }).click();
        },
    ],
    [
        "new routine",
        people,
        ".mn_Cs_title",
        async (page) => {
            await settings(page, "coordinator");
            await page.getByRole("button", { name: "Routines…", exact: true }).click();
            await page.locator('[data-action="new-routine"]').click();
        },
    ],
    [
        "delete memory",
        "screen=for-you&state=list&view=list&memories=demo",
        ".mn_Sheet_title",
        async (page) => {
            if (page.viewportSize().width < 600) {
                await page.getByTestId("shell-tab-bar").getByRole("button", { name: /^More/ }).click();
                await page.locator(".mn_ShellMore_row", { hasText: "Memories" }).first().click();
            } else
                await page
                    .getByRole("button", { name: /Memories/ })
                    .first()
                    .click();
            await page.locator(".mn_MemRow").first().click();
            await page
                .locator(".mn_MemView")
                .getByRole("button", { name: "Delete", exact: true })
                .filter({ visible: true })
                .first()
                .click();
        },
    ],

    ...[
        ["rename device", "[data-device-action=rename]"],
        ["tag device", "[data-device-action=tag]"],
        ["revoke device", "[data-device-action=revoke]"],
        ["add agent", "[data-action=add-agent]"],
        ["link device", "[data-action=link-device]"],
    ].map(([name, trigger]) => [
        name,
        people,
        ".mn_DeviceSheet .mj_UploadConfirm_title",
        async (page) => {
            await settings(page, "devices");
            await page.locator(trigger).first().click();
        },
    ]),
    ...[
        ["edit pin", "Edit Pin…"],
        ["move pin", "Move Pin…"],
    ].map(([name, action]) => [
        name,
        "screen=chats&chat=c-desk",
        ".mn_DeviceSheet .mj_UploadConfirm_title",
        async (page) => {
            await page.locator(".mj_HeaderOverflowTrigger").click();
            await page.getByRole("menuitem", { name: action, exact: true }).click();
        },
    ]),
    [
        "blocked link",
        "screen=chats&status=1&blockedLink=1",
        ".mn_BlockedLinkDialog > b",
        async (page) => {
            await page.getByRole("button", { name: "Blocked fixture", exact: true }).click();
        },
    ],
    [
        "event source",
        "screen=chats&status=1",
        ".mj_EventSource_header h2",
        async (page) => {
            const row = page.locator("[data-event-id] .mj_Markdown").last();
            if (page.viewportSize().width < 600) {
                await row.scrollIntoViewIfNeeded();
                const rect = await row.boundingBox();
                const pointer = { pointerId: 1, pointerType: "touch", clientX: rect.x + 5, clientY: rect.y + 5 };
                await row.dispatchEvent("pointerdown", pointer);
                await page.locator(".mj_EventRowMenu").waitFor();
                await row.dispatchEvent("pointerup", pointer);
            } else await row.click({ button: "right" });
            await page.getByRole("menuitem", { name: "View source" }).click();
        },
    ],
    [
        "session status",
        "screen=chats&status=1&usage=1&title=short",
        ".mn_UsagePanel_sheetHead > b",
        async (page) => {
            // A phone chat's header has no status avatar: the sheet opens from the ⋯ menu.
            await page.getByRole("button", { name: "Conversation actions" }).click();
            await page.getByRole("menuitem", { name: "Model and effort…" }).click();
        },
        (width) => width < 600,
    ],
    [
        "model and effort",
        "screen=chats&status=1&usage=1&title=short",
        ".mn_UsagePanel_sheetHead > b",
        async (page) => {
            await page.getByRole("button", { name: "Conversation actions" }).click();
            await page.getByRole("menuitem", { name: "Model and effort…" }).click();
            await page
                .getByRole("dialog")
                .getByRole("button", { name: /^Model/ })
                .click();
        },
        (width) => width < 600,
    ],
    [
        "project page picker",
        "screen=projects",
        ".mn_PxSheet_head h2",
        async (page) => {
            await page.getByRole("button", { name: "Choose a page" }).click();
        },
        (width) => width < 600,
    ],

    [
        "new project",
        "screen=projects",
        "#mj-new-project-title",
        async (page) => {
            const phone = page.viewportSize().width < 600;
            if (phone) await page.getByRole("button", { name: "Choose a page" }).click();
            await page
                .locator(phone ? ".mn_PxSheet" : ".mn_PxSide")
                .getByRole("button", { name: /All projects/ })
                .first()
                .click();
            await page.getByRole("button", { name: "New project", exact: true }).click();
        },
    ],

    [
        "remove contact",
        people,
        ".mn_PeopleRemove .mj_UploadConfirm_title",
        async (page) => {
            await settings(page, "people");
            await page.locator(".mn_People_more").first().click();
            await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
        },
    ],
    [
        "contact review",
        people,
        ".mn_PeopleSheet .mj_UploadConfirm_title",
        async (page) => {
            await settings(page, "people");
            await page.locator('[data-tone="pending"] .mn_People_more').click();
            await page.getByRole("menuitem", { name: "Review invite…" }).click();
        },
    ],
    [
        "invite link",
        people,
        ".mn_PeopleSheet .mj_UploadConfirm_title",
        async (page) => {
            await settings(page, "people");
            await page.locator('[data-action="invite-remote"]').click();
        },
    ],
    [
        "paste invite",
        people,
        ".mn_PeopleSheet .mj_UploadConfirm_title",
        async (page) => {
            await settings(page, "people");
            await page.locator('[data-action="paste-invite"]').click();
        },
    ],
    [
        "pin conversation",
        "screen=chats&list=1&pins=0",
        ".mn_DeviceSheet .mj_UploadConfirm_title",
        async (page) => {
            await page.locator(".mn_ChatRow").first().click({ button: "right" });
            await page.getByRole("menuitem", { name: "Pin to Sidebar…" }).click();
        },
    ],
    [
        "browser tools",
        "screen=chats&browser-confirm=1",
        ".mn_Sheet_title",
        async (page) => {
            await page.getByRole("button", { name: "Conversation actions" }).click();
            await page.getByRole("menuitem", { name: "Enable browser tools…" }).press("Enter");
        },
    ],
    [
        "file preview",
        "screen=chats&status=1",
        ".mn_FilePreview_name, .mn_MediaViewer .mj_MediaViewer_name",
        async (page) => {
            await page.locator('[data-file-ref="fixture-wide-timeline.svg"]').click();
            if (page.viewportSize().width < 600) await page.locator(".mn_MediaViewer_tile").waitFor();
        },
    ],
    [
        "keyboard shortcuts",
        "screen=chats&list=1",
        ".mn_ShortcutSheet_title",
        async (page) => {
            await page.keyboard.press("?");
        },
    ],

    ["primitive", "gallery=1&look=new&overlay=sheet/open", ".mn_Sheet_title"],
    [
        "new session",
        "screen=chats&list=1&boxPicker=ready",
        ".mn_Ns_title",
        async (page) => {
            await page.locator(".mn_ChatList_new").click();
        },
    ],
    ["approval key", "errors=approve", ".mn_ApprovalSheet h2"],
    [
        "go to number",
        "screen=chats&list=1",
        ".mn_DeviceSheet .mj_UploadConfirm_title",
        async (page) => {
            await page.keyboard.press("Control+j");
        },
    ],
    [
        "media preview",
        "screen=chats&status=1",
        ".mn_MediaViewer .mj_MediaViewer_name",
        async (page) => {
            await page.locator('[data-file-ref="fixture-wide-timeline.svg"]').click();
            if (page.viewportSize().width >= 600) await page.locator(".mn_FilePreview_open").click();
            await page.locator(".mn_MediaViewer_tile").waitFor();
        },
    ],
    ...[
        ["project status", "project", "Edit status"],
        ["project rename", "project", "Rename…"],
        ["add mission", "project", "Add a mission"],
        ["project close", "project", "Close project…"],
        ["project merge", "project", "Merge into…"],
        ["project merge confirmation", "project", "Merge into…"],
        ["mission close", "mission", "Close mission…"],
        ["mission move", "mission", "Move to project…"],
        ["mission health", "mission", "Health and due date…"],
        ["project health", "project", "Health and due date…"],
    ].map(([name, screen, action]) => [
        name,
        "screen=" + screen + (action === "Health and due date…" ? "&facts=user" : ""),
        ".mn_Sheet_title",
        async (page) => {
            if (name === "project status") {
                await page.getByRole("button", { name: action, exact: true }).click();
                return;
            }
            const trigger = page.getByRole("button", {
                name: screen === "project" ? "Project actions" : "Mission actions",
            });
            const item = page.getByRole("menuitem", { name: action, exact: true });
            for (let attempt = 0; attempt < 3; attempt++) {
                try {
                    if (!(await item.isVisible())) await trigger.click();
                    await item.waitFor({ timeout: 3000 });
                    await item.press("Enter");
                    await page.locator(".mn_Sheet_title").waitFor({ timeout: 3000 });
                    await page.waitForTimeout(200);
                    if (await page.locator(".mn_Sheet_title").isVisible()) {
                        if (name === "project merge confirmation") {
                            await page.locator(".mn_Choice").first().press("Enter");
                            await page.getByRole("button", { name: "Merge", exact: true }).waitFor();
                        }
                        return;
                    }
                } catch (error) {
                    if (attempt === 2) throw error;
                }
            }
        },
    ]),
];
// Some confirmations deliberately use footer actions instead of a close button.
const noClose = new Set([
    "account email",
    "change password",
    "two-factor setup",
    "coordinator chooser",
    "new routine",
    "rename device",
    "tag device",
    "revoke device",
    "add agent",
    "link device",
    "move pin",
    "blocked link",
    "remove contact",
    "approval key",
    "go to number",
    "new recovery codes",
    "change authenticator",
    "turn off two-factor",
    "require two-factor",
    "edit routine",
]);
const looks = "shell chats newsession projects mission settings files for-you memories"
    .split(" ")
    .map((k) => "look." + k + "=new")
    .join("&");
let failures = 0;
let checked = 0;
try {
    for (const width of process.env.SHEET_WIDTH ? [Number(process.env.SHEET_WIDTH)] : [1440, 1000, 390]) {
        for (const theme of process.env.SHEET_THEME ? [process.env.SHEET_THEME] : ["light", "dark"]) {
            for (const [name, query, selector, open, available] of cases) {
                if (available && !available(width)) continue;
                if (process.env.SHEET_CASE && !name.includes(process.env.SHEET_CASE)) continue;
                const key = `${width} ${theme} ${name}`;
                checked++;
                const { page, context, errors } = await openPage(browser, {
                    viewport: { width, height: 900 },
                    theme,
                    now: "2026-06-10T10:42:00Z",
                    url: `${base}/?${query}&${looks}&platform=${width < 600 ? "iphone" : "web"}&theme=${theme}`,
                });
                try {
                    page.setDefaultTimeout(5000);
                    await open?.(page);
                    const title = page.locator(selector).filter({ visible: true }).first();
                    await title.waitFor({ timeout: 5000 });

                    const result = await title.evaluate((el) => {
                        const css = getComputedStyle(el);
                        const size = parseFloat(css.fontSize),
                            weight = Number(css.fontWeight),
                            line = parseFloat(css.lineHeight);
                        const close = (el.closest("header") ?? el.parentElement).querySelector(
                            'button[aria-label="Close"], button[aria-label="Close preview"]',
                        );
                        const alignment = () => {
                            if (!close) return null;
                            const rect = close.getBoundingClientRect();
                            const title = el.getBoundingClientRect();
                            // Session status has a separate account line: centre Close on the
                            // whole block, rather than on the first line of the title.
                            const subtitle =
                                el.closest(".mn_SessionStatusSheet") && el.parentElement.querySelector("span");
                            const centre = subtitle
                                ? (title.top + subtitle.getBoundingClientRect().bottom) / 2
                                : title.top + line / 2;
                            return Math.abs(centre - rect.top - rect.height / 2);
                        };
                        el.textContent = "Short title";
                        const short = alignment();
                        const shortHeight = el.getBoundingClientRect().height;
                        el.textContent = "A deliberately long sheet title ".repeat(24);
                        const height = el.getBoundingClientRect().height;
                        return {
                            size,
                            weight,
                            line,
                            short,
                            shortHeight,
                            long: alignment(),
                            height,
                            clamp: css.webkitLineClamp,
                            overflow: css.overflow,
                            textOverflow: css.textOverflow,
                        };
                    });
                    // Type roles: a phone sheet's one title is 15px semibold (docs/design-tokens.md).
                    const expectedLine = width < 600 ? 19.5 : 22;
                    if (
                        errors.length ||
                        result.size !== (width < 600 ? 15 : 16) ||
                        result.weight !== 600 ||
                        result.line !== expectedLine ||
                        Math.abs(result.shortHeight - expectedLine) > 1 ||
                        Math.abs(result.height - 2 * expectedLine) > 1 ||
                        (result.short === null) !== noClose.has(name) ||
                        result.clamp !== "2" ||
                        result.overflow !== "hidden" ||
                        result.textOverflow !== "ellipsis" ||
                        [result.short, result.long].some((n) => n !== null && n > 1)
                    ) {
                        failures++;
                        console.error(key, result, ...errors);
                    } else console.log(key, "PASS");
                } catch (error) {
                    failures++;
                    console.error(key, error.message);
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
console.log(`Sheet titles: ${checked - failures}/${checked} cases passed`);
if ((!checked || failures) && process.argv.includes("--strict")) process.exitCode = 1;
