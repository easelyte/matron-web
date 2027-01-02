/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Type roles: every new-look screen and sheet sets its text in a few roles, one size each (see
 * "Type roles" in docs/design-tokens.md). This check opens the main screens and sheets on a phone
 * (390) and on desktop (1440), reads the computed font-size of every visible run of text inside
 * the surface (a screen's own pane, or the sheet), and reports
 *
 *   size    a size that is not a role of that kind of surface (on a phone sheet or secondary
 *           screen, anything above the 13px body other than the one 15px title)
 *   titles  a surface with more than one title size
 *
 *   node scripts/design/type-roles.mjs [--only name,name] [--json file] [--strict]
 *
 * Report-only for now: it prints the findings and exits 0, so screens can move to the rule one
 * at a time; surfaces already moved are enforced (see CASES). --strict fails on any finding.
 */

import fs from "node:fs";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

/**
 * Role sizes in px, per platform and kind of surface. `primary` is a reading surface (a root
 * tab's list, a chat); `secondary` a screen opened from one (an item, a project, Settings); a
 * `sheet` is a sheet. Each kind's set is also its cap: a surface uses one title and these text
 * sizes, nothing in between. Emphasis inside a role is weight, never size. Fields and buttons
 * are body; a phone field is drawn at 16 (FIELD), as iOS zooms into a field set smaller.
 */
export const ROLES = {
    phone: {
        // 15: chat messages and list row titles; 13 body and controls; 12 captions; 11 labels.
        primary: { text: [15, 13, 12, 11], titles: [28, 20, 16] },
        // Dense: the header title is the only 15 (semibold); a content title is body semibold.
        secondary: { text: [13, 12, 11], titles: [15] },
        sheet: { text: [13, 12, 11], titles: [15] },
        // Named exception: the mission and project briefs keep their 15 lead and section headings
        // on a phone too, under the bar title's 16, and drop the 11 (docs/design-tokens.md).
        brief: { text: [15, 13, 12], titles: [16] },
    },
    desktop: {
        primary: { text: [15, 13, 12, 11], titles: [20, 15] },
        secondary: { text: [15, 13, 12, 11], titles: [20, 15] },
        sheet: { text: [13, 12, 11], titles: [16] },
        brief: { text: [15, 13, 12], titles: [16] },
    },
};
export const BODY = 13;
export const FIELD = { phone: 16, desktop: 13 };
/** Where a title sits: a heading, or a header or bar. */
const HEADING =
    'h1, h2, [role="heading"], header, [class*="Head"], [class*="_head"], [class*="Bar"]:not([class*="TabBar"])';

/**
 * The findings for one surface's runs ([size, weight, field, heading, element, text]). A title
 * size counts as a title only in a heading or a bar; elsewhere it is an off-scale text size.
 */
export function findings(platform, runs, kind) {
    const { text, titles } = ROLES[platform][kind];
    const out = [];
    const titleSizes = new Set();
    for (const [size, , field, heading, element, words] of runs) {
        const role = field && size === FIELD[platform] ? BODY : size;
        // A size that is both a title and a text role (desktop 15) is a title only as a heading.
        const title = text.includes(role) ? /^h[1-3]\b/.test(element) : heading;
        if (titles.includes(role) && title) titleSizes.add(role);
        else if (!text.includes(role)) out.push(`size   ${size}px ${element} "${words}"`);
    }
    if (titleSizes.size > 1) out.push(`titles ${[...titleSizes].sort((a, b) => b - a).join(" and ")}px on one surface`);
    return out;
}

/** Text drawn as part of a fixed-size shape, not read as text: initials, emoji pins, glyphs, counts. */
const GEOMETRY = [
    "[class*='Avatar']",
    "[class*='avatar']",
    ".mn_RailPin_avatar",
    ".mj_Spinner",
    "[class*='Badge']",
    "[class*='badge']",
    "[class*='Unread']",
    ".mn_BxGauge_ring",
    ".mn_ShellTabBar",
    ".mj_NavRail",
    "svg",
    "code",
    "pre",
    ".mj_CodeBlock",
    "kbd",
].join(",");

const fy = "screen=for-you&state=list&view=list";
const chats = "screen=chats&list=1";
const navigate = async (page, name) => {
    if (page.viewportSize().width < 600) {
        await page.getByTestId("shell-tab-bar").getByRole("button", { name: /^More/ }).click();
        await page.locator(".mn_ShellMore_row", { hasText: name }).first().click();
    } else await page.getByRole("button", { name, exact: true }).first().click();
};
const settings = async (page, group) => {
    if (page.viewportSize().width < 600) {
        await page.getByTestId("shell-tab-bar").getByRole("button", { name: /^More/ }).click();
        await page.locator(".mn_ShellMore_row", { hasText: "Settings" }).click();
    } else await page.locator(".mj_NavRail_settings").click();
    await page.locator(".mn_SettingsScreen .mn_Settings").waitFor();
    if (group) await page.locator(`.mn_SetNav_item[data-group="${group}"]`).click();
};

/**
 * The surfaces. `scope` is what is measured: a screen's own pane (on desktop the chat list and the
 * chat are two surfaces side by side), or the sheet. `ready` is shown when its content has
 * loaded. `only` limits a case to one platform. An `enforce`d surface already follows the rule:
 * a finding there fails the check even in report-only mode.
 */
const SHEET = '[role="dialog"]';
export const CASES = [
    { name: "for-you", kind: "primary", query: fy, scope: ".mn_FyHost, .mn_ForYou", ready: ".mn_FyRows" },
    {
        name: "for-you-item",
        kind: "secondary",
        query: "screen=for-you&state=detail-question",
        scope: ".mn_FyDetail",
        // Measured with the owner chat in the header, so its meta text is held to the roles.
        ready: ".mn_FyDetail .mn_FyOwnerChat",
        enforce: true,
    },
    { name: "chats-list", kind: "primary", query: chats, scope: ".mj_ConversationListPanel" },
    { name: "chat", kind: "primary", query: "screen=chats", scope: ".mj_ChatView_body" },
    { name: "coordinator", kind: "primary", query: "screen=chats&coordinator=1", scope: ".mj_ChatView_body" },
    {
        name: "projects",
        kind: "primary",
        query: "screen=projects",
        scope: ".mn_PxHost",
        ready: ".mn_PxHost :is(.mn_PxCard, .mn_PxRow)",
        enforce: true,
    },
    { name: "project", kind: "brief", query: "screen=project", scope: ".mn_ProjectHost", enforce: true },
    {
        // The mission brief with health and due marks.
        name: "mission-brief",
        kind: "brief",
        query: "screen=mission&look.mission=new&health=risk&due=2026-06-12",
        scope: ".mn_MissionHost",
        ready: ".mn_BriefLead",
        enforce: true,
    },
    {
        name: "memories",
        kind: "primary",
        query: fy + "&memories=demo",
        open: (p) => navigate(p, "Memories"),
        scope: ".mn_Memories",
        ready: ".mn_MemRow",
    },
    {
        name: "memory",
        kind: "secondary",
        query: fy + "&memories=demo",
        open: async (p) => {
            await navigate(p, "Memories");
            await p.locator(".mn_MemRow").first().click();
        },
        scope: ".mn_Memories",
        enforce: true,
    },
    {
        name: "boxes",
        kind: "primary",
        query: fy + "&ops=fleet",
        open: (p) => navigate(p, "Boxes"),
        scope: ".mn_BoxesHost",
        ready: ".mn_BxLink",
    },
    {
        name: "box",
        kind: "secondary",
        query: fy + "&ops=fleet",
        open: async (p) => {
            await navigate(p, "Boxes");
            await p.locator(".mn_BxLink").first().click();
        },
        scope: ".mn_BoxesHost",
        enforce: true,
    },
    {
        name: "settings",
        kind: "secondary",
        query: chats + "&people-settings=list",
        open: (p) => settings(p),
        scope: ".mn_SettingsScreen",
        enforce: true,
    },
    {
        name: "settings-appearance",
        kind: "secondary",
        query: chats + "&people-settings=list",
        open: (p) => settings(p, "appearance"),
        scope: ".mn_SettingsScreen",
        ready: ".mj_SettingsSheet_appearance",
        enforce: true,
    },
    {
        name: "settings-people",
        kind: "secondary",
        query: chats + "&people-settings=list",
        open: (p) => settings(p, "people"),
        scope: ".mn_SettingsScreen",
        ready: ".mn_People_contact",
        enforce: true,
    },
    {
        name: "search",
        kind: "primary",
        query: fy + "&search=demo",
        open: async (p) => {
            if (p.viewportSize().width < 600) await p.locator(".mn_ShellSearch").click();
            else await p.getByRole("button", { name: "Search", exact: true }).first().click();
            const field = p.locator("#global-search-input");
            await field.fill("battery");
            await p.getByText("battery-trace-steps").first().waitFor();
            await field.blur();
        },
        scope: ".mn_Search",
    },
    { name: "docs", kind: "primary", query: "screen=docs", scope: ".mn_DocsList", enforce: true },
    {
        name: "docs-recently-deleted",
        kind: "primary",
        query: "screen=docs",
        open: (p) => p.getByRole("button", { name: /^Recently deleted/ }).click(),
        scope: ".mn_DocsTrash",
        enforce: true,
    },
    {
        name: "docs-delete-sheet",
        kind: "sheet",
        query: "screen=docs",
        open: async (p) => {
            await p.getByText("Opening day", { exact: true }).first().click();
            await p.getByRole("button", { name: "Delete document" }).click();
        },
        scope: ".mn_DocsConfirm .mn_Sheet",
    },
    {
        name: "secret-sheet",
        kind: "sheet",
        query: "screen=for-you&state=detail-question&secret-sheet=masked",
        scope: ".mn_SecretEntry_sheet .mn_Sheet",
        ready: ".mn_SecretEntry_requestTitle",
        enforce: true,
    },
    {
        name: "new-session-sheet",
        kind: "sheet",
        query: chats + "&boxPicker=ready",
        open: (p) => p.locator(".mn_ChatList_new").first().click(),
        scope: ".mn_Ns",
        ready: ".mn_Ns_boxName",
        enforce: true,
    },
    {
        name: "session-status-sheet",
        kind: "sheet",
        query: "screen=chats&status=1&usage=1&title=short",
        open: async (p) => {
            // A phone chat's header has no status avatar: the sheet opens from the ⋯ menu.
            await p.getByRole("button", { name: "Conversation actions" }).click();
            await p.getByRole("menuitem", { name: "Model and effort…" }).click();
        },
        scope: SHEET,
        ready: ".mn_UsageDetail_head",
        only: "phone",
        enforce: true,
    },
    {
        name: "routines-sheet",
        kind: "sheet",
        query: chats + "&people-settings=list",
        open: async (p) => {
            await settings(p, "coordinator");
            await p.getByRole("button", { name: "Routines…", exact: true }).click();
        },
        scope: ".mn_Cs",
        ready: ".mn_Cs_body",
        enforce: true,
    },
    {
        name: "invite-sheet",
        kind: "sheet",
        query: chats + "&people-settings=list",
        open: async (p) => {
            await settings(p, "people");
            await p.locator('[data-action="invite-remote"]').click();
        },
        scope: ".mj_UploadConfirm",
        ready: ".mj_UploadConfirm_title",
        enforce: true,
    },
    {
        name: "shortcuts-sheet",
        kind: "sheet",
        query: chats,
        open: (p) => p.keyboard.press("?"),
        scope: ".mn_ShortcutSheet",
        ready: ".mn_ShortcutSheet_title",
        only: "desktop",
    },
    {
        name: "projects-picker-sheet",
        kind: "sheet",
        query: "screen=projects",
        open: (p) => p.getByRole("button", { name: "Choose a page" }).click(),
        scope: ".mn_PxSheet",
        only: "phone",
        enforce: true,
    },
    {
        name: "more",
        kind: "primary",
        query: fy,
        open: (p) => p.getByTestId("shell-tab-bar").getByRole("button", { name: /^More/ }).click(),
        scope: ".mn_ShellMore",
        only: "phone",
    },
    {
        name: "tasks-sheet",
        kind: "primary",
        query: "screen=chats&tasks=1&taskList=1&systemDay=1",
        scope: ".mj_ChatTasks",
        ready: ".mn_FyRow_open",
    },
];

const LOOKS = (query) =>
    "shell chats newsession projects mission settings files for-you memories search tasks"
        .split(" ")
        .filter((k) => !query.includes(`look.${k}=`))
        .map((k) => `look.${k}=new`)
        .join("&");
const PLATFORMS = [
    ["phone", 390, 844],
    ["desktop", 1440, 900],
];

/** Every visible run of text in the scope: [size, weight, field, heading, element, text]. */
async function collect(page, scope, geometry, heading) {
    return page.evaluate(
        ({ scope, geometry, heading }) => {
            const roots = [...document.querySelectorAll(scope)].filter((el) => el.checkVisibility());
            const out = [];
            const seen = new Set();
            const describe = (el) => {
                const cls = typeof el.className === "string" ? el.className.split(/\s+/).find(Boolean) : "";
                const parent = el.parentElement;
                const pcls =
                    !cls && typeof parent?.className === "string" ? parent.className.split(/\s+/).find(Boolean) : "";
                return `${el.tagName.toLowerCase()}${cls ? "." + cls : ""}${pcls ? " in ." + pcls : ""}`;
            };
            for (const root of roots) {
                for (const el of [root, ...root.querySelectorAll("*")]) {
                    if (seen.has(el)) continue;
                    seen.add(el);
                    const field = el.matches(
                        "input:not([type=hidden],[type=checkbox],[type=radio],[type=range],[type=file]), textarea, select",
                    );
                    let text = "";
                    if (field) text = el.value || el.placeholder || "";
                    else for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE) text += n.textContent;
                    text = text.replace(/\s+/g, " ").trim();
                    // Words only: a lone symbol or emoji is drawn like an icon.
                    if (!/\p{L}{2}|\p{N}/u.test(text)) continue;
                    if (el.closest(geometry) || el.closest("[inert]")) continue;
                    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
                    const b = el.getBoundingClientRect();
                    if (b.width <= 1 || b.height <= 1) continue;
                    const cs = getComputedStyle(el);
                    if (cs.clip === "rect(0px, 0px, 0px, 0px)" || cs.clipPath === "inset(50%)") continue;
                    out.push([
                        parseFloat(cs.fontSize),
                        Number(cs.fontWeight),
                        field,
                        !!el.closest(heading),
                        describe(el),
                        text.slice(0, 48),
                    ]);
                }
            }
            return out;
        },
        { scope, geometry, heading },
    );
}

async function main() {
    const args = process.argv.slice(2);
    const opt = (name) => {
        const i = args.indexOf(name);
        return i >= 0 ? args[i + 1] : undefined;
    };
    const only = opt("--only")?.split(",");
    const json = opt("--json");
    ensureDesign();
    const { server, base } = await serve();
    const browser = await chromium.launch();
    const results = [];
    try {
        for (const [platform, width, height] of PLATFORMS) {
            for (const { name, kind, query, open, scope, ready, enforce, only: platformOnly } of CASES) {
                if (only && !only.includes(name)) continue;
                if (platformOnly && platformOnly !== platform) continue;
                const key = `${platform} ${name}`;
                let context;
                try {
                    const opened = await openPage(browser, {
                        viewport: { width, height },
                        theme: "light",
                        now: "2026-06-10T10:42:00Z",
                        url: `${base}/?${query}&${LOOKS(query)}&platform=${platform === "phone" ? "iphone" : "web"}&theme=light`,
                    });
                    context = opened.context;
                    opened.page.setDefaultTimeout(10000);
                    await open?.(opened.page);
                    await opened.page
                        .locator(ready ?? scope)
                        .first()
                        .waitFor();
                    await opened.page.waitForLoadState("networkidle");
                    await opened.page.mouse.move(0, 0);
                    const runs = await collect(opened.page, scope, GEOMETRY, HEADING);
                    results.push({
                        platform,
                        name,
                        enforce,
                        runs,
                        found: findings(platform, runs, kind),
                    });
                } catch (error) {
                    results.push({ platform, name, error: error.message.split("\n")[0] });
                } finally {
                    await context?.close();
                }
                const last = results.at(-1);
                if (last.error) console.log(`FAIL ${key}: ${last.error}`);
                else {
                    const sizes = {};
                    for (const [size] of last.runs) sizes[size] = (sizes[size] ?? 0) + 1;
                    const summary = Object.entries(sizes)
                        .sort(([a], [b]) => a - b)
                        .map(([s, n]) => `${s}:${n}`)
                        .join(" ");
                    console.log(`${last.found.length ? "FIND" : "ok  "} ${key.padEnd(32)} ${summary}`);
                    for (const line of [...new Set(last.found)]) console.log(`       ${line}`);
                }
            }
        }
    } finally {
        await browser.close();
        server.close();
    }
    if (json) fs.writeFileSync(json, JSON.stringify(results, null, 1));
    const found = results.reduce((n, r) => n + (r.error ? 1 : r.found.length), 0);
    const clean = results.filter((r) => !r.error && !r.found.length).length;
    const strict = args.includes("--strict");
    console.log(
        `Type roles: ${clean}/${results.length} surfaces clean, ${found} findings` +
            (strict ? "" : " (report-only: exits 0; --strict fails on findings)"),
    );
    if (strict && found) process.exitCode = 1;
    if (results.some((r) => r.enforce && r.found?.length)) process.exitCode = 1;
    // Opening a surface must work even when report-only: a broken case hides its findings.
    if (results.some((r) => r.error)) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
