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
 *   size    a size that is not a role size on that platform
 *   titles  a surface with more than one title size
 *   roles   a surface with more than MAX_TEXT text sizes besides its title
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
 * The role sizes in px, per platform. Emphasis inside a role is weight, never size. Fields and
 * buttons use body; on a phone a field is 16, as iOS zooms into a field set smaller.
 */
export const ROLES = {
    phone: { "row-title": 15, body: 15, caption: 12, label: 11 },
    desktop: { "row-title": 15, body: 13, caption: 12, label: 11 },
};
/**
 * Title sizes. Phone: a root tab's large title, a screen or sheet title, a title in a bar (the
 * chat header, a sheet's Cancel/title bar). Desktop: a page title, a title in a bar, a sheet title.
 */
export const TITLES = {
    phone: { screen: [28, 20, 16], sheet: [20, 16] },
    desktop: { screen: [20, 15], sheet: [16] },
};
/** Where a title sits: a heading, or a header or bar. */
const HEADING =
    'h1, h2, [role="heading"], header, [class*="Head"], [class*="_head"], [class*="Bar"]:not([class*="TabBar"])';
export const FIELD = { phone: 16, desktop: 13 };
/** At most this many text sizes besides the title on one surface. */
export const MAX_TEXT = 3;

/**
 * The findings for one surface's runs ([size, weight, field, heading, element, text]). A title
 * size counts as a title only in a heading or a bar; elsewhere it is an off-scale text size.
 */
export function findings(platform, runs, sheet) {
    const text = new Set(Object.values(ROLES[platform]));
    const titles = new Set(TITLES[platform][sheet ? "sheet" : "screen"]);
    const out = [];
    const sizes = new Set();
    const titleSizes = new Set();
    for (const [size, , field, heading, element, words] of runs) {
        const role = field && size === FIELD[platform] ? ROLES[platform].body : size;
        if (heading && titles.has(role)) titleSizes.add(role);
        else if (text.has(role)) sizes.add(role);
        else out.push(`size   ${size}px ${element} "${words}"`);
    }
    if (titleSizes.size > 1) out.push(`titles ${[...titleSizes].sort((a, b) => b - a).join(" and ")}px on one surface`);
    if (sizes.size > MAX_TEXT)
        out.push(
            `roles  ${sizes.size} text sizes (${[...sizes].sort((a, b) => b - a).join(", ")}px), at most ${MAX_TEXT}`,
        );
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
    { name: "for-you", query: fy, scope: ".mn_FyHost, .mn_ForYou", ready: ".mn_FyRows" },
    { name: "for-you-item", query: "screen=for-you&state=detail-question", scope: ".mn_FyDetail" },
    { name: "chats-list", query: chats, scope: ".mj_ConversationListPanel" },
    { name: "chat", query: "screen=chats", scope: ".mj_ChatView_body" },
    { name: "coordinator", query: "screen=chats&coordinator=1", scope: ".mj_ChatView_body" },
    {
        name: "projects",
        query: "screen=projects",
        scope: ".mn_PxHost",
        ready: ".mn_PxHost :is(.mn_PxCard, .mn_PxRow)",
    },
    { name: "project", query: "screen=project", scope: ".mn_ProjectHost" },
    { name: "mission", query: "screen=mission", scope: ".mn_MissionHost", ready: ".mn_ConvoRow" },
    {
        name: "memories",
        query: fy + "&memories=demo",
        open: (p) => navigate(p, "Memories"),
        scope: ".mn_Memories",
        ready: ".mn_MemRow",
    },
    {
        name: "memory",
        query: fy + "&memories=demo",
        open: async (p) => {
            await navigate(p, "Memories");
            await p.locator(".mn_MemRow").first().click();
        },
        scope: ".mn_Memories",
    },
    {
        name: "boxes",
        query: fy + "&ops=fleet",
        open: (p) => navigate(p, "Boxes"),
        scope: ".mn_BoxesHost",
        ready: ".mn_BxLink",
    },
    {
        name: "box",
        query: fy + "&ops=fleet",
        open: async (p) => {
            await navigate(p, "Boxes");
            await p.locator(".mn_BxLink").first().click();
        },
        scope: ".mn_BoxesHost",
    },
    {
        name: "settings",
        query: chats + "&people-settings=list",
        open: (p) => settings(p),
        scope: ".mn_SettingsScreen",
    },
    {
        name: "settings-appearance",
        query: chats + "&people-settings=list",
        open: (p) => settings(p, "appearance"),
        scope: ".mn_SettingsScreen",
        ready: ".mj_SettingsSheet_appearance",
    },
    {
        name: "settings-people",
        query: chats + "&people-settings=list",
        open: (p) => settings(p, "people"),
        scope: ".mn_SettingsScreen",
        ready: ".mn_People_contact",
    },
    {
        name: "search",
        query: fy + "&search=demo",
        open: async (p) => {
            if (p.viewportSize().width < 600) await p.locator(".mn_ShellSearch").click();
            else await p.getByRole("button", { name: "Search", exact: true }).first().click();
            const field = p.getByPlaceholder("Search", { exact: true });
            await field.fill("battery");
            await p.getByText("battery-trace-steps").first().waitFor();
            await field.blur();
        },
        scope: ".mn_Search",
    },
    {
        name: "secret-sheet",
        query: "screen=for-you&state=detail-question&secret-sheet=masked",
        scope: ".mn_SecretEntry_sheet .mn_Sheet",
        ready: ".mn_SecretEntry_requestTitle",
        enforce: true,
    },
    {
        name: "new-session-sheet",
        query: chats + "&boxPicker=ready",
        open: (p) => p.locator(".mn_ChatList_new").first().click(),
        scope: ".mn_Ns",
        ready: ".mn_Ns_boxName",
    },
    {
        name: "session-status-sheet",
        query: "screen=chats&status=1&usage=1&title=short",
        open: (p) => p.getByRole("button", { name: "Session status", exact: true }).click(),
        scope: SHEET,
        ready: ".mn_UsageDetail_head",
        only: "phone",
    },
    {
        name: "routines-sheet",
        query: chats + "&people-settings=list",
        open: async (p) => {
            await settings(p, "coordinator");
            await p.getByRole("button", { name: "Routines…", exact: true }).click();
        },
        scope: ".mn_Cs",
        ready: ".mn_Cs_body",
    },
    {
        name: "invite-sheet",
        query: chats + "&people-settings=list",
        open: async (p) => {
            await settings(p, "people");
            await p.locator('[data-action="invite-remote"]').click();
        },
        scope: ".mj_UploadConfirm",
        ready: ".mj_UploadConfirm_title",
    },
    {
        name: "shortcuts-sheet",
        query: chats,
        open: (p) => p.keyboard.press("?"),
        scope: ".mn_ShortcutSheet",
        ready: ".mn_ShortcutSheet_title",
        only: "desktop",
    },
    {
        name: "projects-picker-sheet",
        query: "screen=projects",
        open: (p) => p.getByRole("button", { name: "Choose a page" }).click(),
        scope: ".mn_PxSheet",
        only: "phone",
    },
    {
        name: "more",
        query: fy,
        open: (p) => p.getByTestId("shell-tab-bar").getByRole("button", { name: /^More/ }).click(),
        scope: ".mn_ShellMore",
        only: "phone",
    },
    {
        name: "tasks-sheet",
        query: "screen=chats&tasks=1&taskList=1&systemDay=1",
        scope: ".mj_ChatTasks",
        ready: ".mj_TrackerItemRow",
    },
];

const LOOKS = "shell chats newsession projects mission settings files for-you memories search tasks"
    .split(" ")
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
            for (const { name, query, open, scope, ready, enforce, only: platformOnly } of CASES) {
                if (only && !only.includes(name)) continue;
                if (platformOnly && platformOnly !== platform) continue;
                const key = `${platform} ${name}`;
                let context;
                try {
                    const opened = await openPage(browser, {
                        viewport: { width, height },
                        theme: "light",
                        now: "2026-06-10T10:42:00Z",
                        url: `${base}/?${query}&${LOOKS}&platform=${platform === "phone" ? "iphone" : "web"}&theme=light`,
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
                        found: findings(platform, runs, name.endsWith("-sheet")),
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
