/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";
import fs from "node:fs";
import path from "node:path";

ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
const chats = "screen=chats&list=1&people-settings=list&sheet-titles=1";
const fy = "screen=for-you&state=list&view=list";
const settings = async (page, group) => {
    if (page.viewportSize().width < 600) {
        await page.getByTestId("shell-tab-bar").getByRole("button", { name: /^More/ }).click();
        await page.locator(".mn_ShellMore_row", { hasText: "Settings" }).click();
    } else await page.locator(".mj_NavRail_settings").click();
    await page.locator(".mn_SettingsScreen .mn_Settings").waitFor();
    if (group) await page.locator(`.mn_SetNav_item[data-group="${group}"]`).click();
};
const navigate = async (page, name) => {
    if (page.viewportSize().width < 600) {
        await page.getByTestId("shell-tab-bar").getByRole("button", { name: /^More/ }).click();
        await page.locator(".mn_ShellMore_row", { hasText: name }).first().click();
    } else await page.getByRole("button", { name, exact: true }).first().click();
};
const cases = [
    {
        name: "settings",
        query: chats,
        open: settings,
        head: ".mn_SetHead",
        title: ".mn_SetHead_title",
        sub: ".mn_SetHead_sub",
        right: ".mn_ShellHistory",
        widths: [1440, 1024],
    },
    {
        name: "for-you",
        query: fy,
        head: ".mn_FyHeader",
        title: ".mn_FyHeader_title",
        sub: ".mn_CountBadge",
        right: ".mn_FySearchToggle",
        widths: [1440, 390],
    },
    {
        name: "memories",
        query: fy + "&memories=demo",
        open: (p) => navigate(p, "Memories"),
        head: ".mn_MemHeader",
        title: ".mn_MemHeader_title",
        sub: ".mn_MemHeader_count",
        right: ".mn_MemNew, .mn_MemBarCapsule",
        widths: [1440, 390],
    },
    {
        name: "boxes",
        query: fy + "&ops=fleet",
        open: (p) => navigate(p, "Boxes"),
        head: ".mn_Boxes_title",
        title: "span:first-child",
        sub: ".mn_Boxes_count",
        widths: [1440, 390],
    },
    {
        name: "projects-week",
        query: "screen=projects",
        // The week's head, not the role switch's row above it.
        head: ".mn_PxHead:not(:has(.mn_PxRoles))",
        title: ".mn_PageTitle",
        sub: ".mn_PxHead_range",
        right: ".mn_Seg",
    },
    {
        name: "projects-phone",
        query: "screen=projects",
        head: ".mn_PxBar",
        title: ".mn_PxBar_title",
        sub: ".mn_PxBar_count",
        right: ".mn_PxBar_pick",
        widths: [390],
    },
    {
        name: "project-desktop",
        query: "screen=project",
        head: ".mn_ProjectHost .mn_PageHead",
        title: ".mn_PageTitle",
        right: '[aria-label="Project actions"]',
        controlBaseline: true,
    },
    {
        name: "project-phone",
        query: "screen=project",
        head: ".mn_ProjectHost .mn_PageHead",
        title: ".mn_PageTitle",
        right: '[aria-label="Project actions"]',
        controlBaseline: true,
        widths: [390],
    },
    {
        name: "mission",
        query: "screen=mission&health=on&due=2026-06-12",
        head: ".mn_MissionHost .mn_PageHead",
        title: ".mn_PageTitle",
        sub: ".mn_BriefHealth, .mn_BriefDue",
        right: ".mn_Seg, .mn_IconButton",
    },
    {
        name: "mission-phone",
        query: "screen=mission",
        head: ".mn_MissionHost .mn_PageHead",
        title: ".mn_PageTitle",
        right: ".mn_IconButton",
        widths: [390],
    },
    {
        name: "people-phone",
        query: chats,
        open: (p) => settings(p, "people"),
        head: ".mn_SetHead",
        title: ".mn_SetHead_title",
        right: ".mn_SetScreenBack",
        widths: [390],
    },
    {
        name: "routines",
        query: chats,
        open: async (p) => {
            await settings(p, "coordinator");
            await p.getByRole("button", { name: "Routines…", exact: true }).click();
        },
        head: ".mn_Cs_head",
        title: ".mn_Cs_title",
        right: ".mn_Cs_round, .mn_Cs_headPill",
        widths: [1440, 390],
    },
    {
        name: "new-session",
        query: "screen=chats&list=1&boxPicker=ready",
        open: (p) => p.locator(".mn_ChatList_new").click(),
        head: ".mn_Ns_head",
        title: ".mn_Ns_title",
        right: "button[aria-label=Close]",
        widths: [1440, 390],
    },
    {
        name: "primitive-sheet",
        query: "gallery=1&look=new&overlay=sheet/open",
        head: ".mn_Sheet_header",
        title: ".mn_Sheet_title",
        right: ".mn_Sheet_close",
        widths: [1440, 390],
    },
    {
        name: "shortcuts",
        query: chats,
        open: (p) => p.keyboard.press("?"),
        head: ".mn_ShortcutSheet_header",
        title: ".mn_ShortcutSheet_title",
        right: "button[aria-label=Close]",
        widths: [1440, 390],
    },
    {
        name: "chat-list",
        query: chats,
        head: ".mj_ConversationListHeader",
        title: ".mj_ConversationListTitle",
        right: ".mn_ChatList_new",
        widths: [1440, 390],
    },
    {
        name: "memory-detail",
        query: fy + "&memories=demo",
        open: async (p) => {
            await navigate(p, "Memories");
            await p.locator(".mn_MemRow").first().click();
        },
        head: ".mn_MemBar",
        title: ".mn_MemBar_title",
        right: ".mn_MemBarCapsule",
        widths: [390],
    },
    {
        name: "session-status",
        query: "screen=chats&status=1&usage=1&title=short",
        open: async (p) => {
            // A phone chat's header has no status avatar: the sheet opens from the ⋯ menu.
            await p.getByRole("button", { name: "Conversation actions" }).click();
            await p.getByRole("menuitem", { name: "Model and effort…" }).click();
        },
        head: ".mn_UsagePanel_sheetHead",
        title: "b",
        right: "button[aria-label=Close]",
        widths: [390],
    },
    {
        name: "file-preview",
        query: "screen=chats&status=1",
        open: (p) => p.locator('[data-file-ref="fixture-wide-timeline.svg"]').click(),
        head: ".mn_FilePreview_header",
        title: ".mn_FilePreview_name",
        right: ".mn_FilePreview_open, .mn_FilePreview_close",
    },
    {
        name: "media-preview",
        query: "screen=chats&status=1",
        open: async (p) => {
            await p.locator('[data-file-ref="fixture-wide-timeline.svg"]').click();
            if (p.viewportSize().width >= 600) await p.locator(".mn_FilePreview_open").click();
        },
        head: ".mj_MediaViewer_header",
        title: ".mj_MediaViewer_name",
        right: 'button[aria-label^="Close"]',
        widths: [1440, 390],
    },
    {
        name: "projects-picker",
        query: "screen=projects",
        open: (p) => p.getByRole("button", { name: "Choose a page" }).click(),
        head: ".mn_PxSheet_head",
        title: "h2",
        right: "button[aria-label=Close]",
        widths: [390],
    },
];
const looks = "shell chats projects mission settings for-you memories"
    .split(" ")
    .map((k) => "look." + k + "=new")
    .join("&");
let checked = 0,
    failures = 0;
try {
    for (const spec of cases) {
        if (process.env.HEADER_CASE && !spec.name.includes(process.env.HEADER_CASE)) continue;
        for (const width of spec.widths ?? [1440]) {
            for (const theme of process.env.HEADER_THEME ? [process.env.HEADER_THEME] : ["light", "dark"]) {
                const key = `${spec.name}-${width}-${theme}`;
                const { page, context, errors } = await openPage(browser, {
                    viewport: { width, height: 900 },
                    theme,
                    installed: spec.name === "settings",
                    now: "2026-06-10T10:42:00Z",
                    url: `${base}/?${spec.query}&${looks}&platform=${width < 600 ? "iphone" : "web"}&theme=${theme}`,
                });
                checked++;
                try {
                    page.setDefaultTimeout(5000);
                    await spec.open?.(page);
                    const header = page.locator(spec.head).filter({ visible: true }).first();
                    await header.waitFor();
                    await page.evaluate(() => document.fonts.ready);
                    if (process.env.HEADER_SHOTS) {
                        fs.mkdirSync(process.env.HEADER_SHOTS, { recursive: true });
                        const shotPath = path.join(process.env.HEADER_SHOTS, key + ".png");
                        if (spec.name === "settings") {
                            const rect = await header.boundingBox();
                            await page.screenshot({ path: shotPath, clip: { ...rect, height: rect.height + 48 } });
                        } else await header.screenshot({ path: shotPath });
                    }
                    const result = await header.evaluate(
                        (head, { title, sub, right, name, centreSubtitle, controlBaseline }) => {
                            const visible = (e) =>
                                e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
                            const select = (s) => (s ? [...head.querySelectorAll(s)].filter(visible) : []);
                            const box = (e) => {
                                const r = e.getBoundingClientRect(),
                                    css = getComputedStyle(e);
                                return {
                                    x: r.x,
                                    y: r.y,
                                    w: r.width,
                                    h: r.height,
                                    size: parseFloat(css.fontSize),
                                    line: parseFloat(css.lineHeight),
                                    padding: css.padding,
                                };
                            };
                            // An empty inline-block's bottom edge is its baseline. For a flex text
                            // element, wrap the anonymous text item temporarily so the probe is inline
                            // with the text rather than a separate flex child.
                            const baseline = (e) => {
                                const probe = document.createElement("span");
                                probe.style =
                                    "display:inline-block;width:0;height:0;margin:0;padding:0;border:0;vertical-align:baseline";
                                let wrapper, nodes;
                                if (
                                    ["flex", "inline-flex", "grid", "inline-grid"].includes(getComputedStyle(e).display)
                                ) {
                                    nodes = [...e.childNodes].filter(
                                        (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim(),
                                    );
                                    wrapper = document.createElement("span");
                                    e.insertBefore(wrapper, nodes[0]);
                                    for (const n of nodes) wrapper.append(n);
                                }
                                (wrapper ?? e).append(probe);
                                const y = probe.getBoundingClientRect().bottom;
                                probe.remove();
                                if (wrapper) wrapper.replaceWith(...nodes);
                                return y;
                            };
                            const t = select(title)[0];
                            if (!t) throw Error("No visible title");
                            const tb = box(t),
                                base = baseline(t);
                            const subtitles = select(sub).map((e) => {
                                const b = box(e);
                                const delta = centreSubtitle ? b.y + b.h / 2 - (tb.y + tb.h / 2) : baseline(e) - base;
                                return { ...b, delta };
                            });
                            // Session status has a second line (agent · box) under the title:
                            // Close centres on the whole two-line block, not the first line.
                            const blockSub = name === "session-status" ? t.parentElement?.querySelector("span") : null;
                            const blockCentre = blockSub
                                ? (tb.y + blockSub.getBoundingClientRect().bottom) / 2
                                : tb.y + parseFloat(getComputedStyle(t).paddingTop) + tb.line / 2;
                            // The mission page's phone head puts the project breadcrumb above the
                            // title, so the circles centre on the two-line block (breadcrumb and
                            // title), as Close does on Session status. Without a breadcrumb it is
                            // the title line alone.
                            const crumb = name === "mission-phone" ? head.querySelector(".mn_MissionCrumb") : null;
                            const crumbCentre = crumb ? (crumb.getBoundingClientRect().top + tb.y + tb.h) / 2 : null;
                            const controls = select(right).map((e) => {
                                const b = box(e);
                                const delta = controlBaseline
                                    ? e.querySelector("svg")?.getBoundingClientRect().bottom - base
                                    : b.y + b.h / 2 - (crumbCentre ?? blockCentre);
                                return { ...b, delta };
                            });
                            const out = { title: tb, baseline: base, subtitles, controls, head: box(head) };
                            if (name === "settings") {
                                const search =
                                    document.querySelector(".mn_SetSearch .mn_SearchCapsule_box") ??
                                    document.querySelector(".mn_SetSearch");
                                const label = document.querySelector(".mn_SetPane .mj_SettingsSheet_groupTitle");
                                out.edges = {
                                    title: tb.x - out.head.x,
                                    search: box(search).x - out.head.x,
                                    label: box(label).x - out.head.x,
                                };
                            }
                            return out;
                        },
                        {
                            title: spec.title,
                            sub: spec.sub,
                            right: spec.right,
                            name: spec.name,
                            centreSubtitle: spec.name === "for-you" && width < 600,
                            controlBaseline: spec.controlBaseline,
                        },
                    );
                    const problems = [];
                    if (spec.sub && !result.subtitles.length) problems.push("missing subtitle");
                    if (spec.right && !result.controls.length && !(spec.name === "for-you" && width >= 600))
                        problems.push("missing control");
                    const off = ({ delta }) => !Number.isFinite(delta) || Math.abs(delta) > 0.5;
                    if (result.subtitles.some(off))
                        problems.push(spec.name === "for-you" && width < 600 ? "badge centre" : "baseline");
                    if (result.controls.some(off))
                        problems.push(spec.controlBaseline ? "button baseline" : "button centre");
                    if (errors.length) problems.push(...errors);
                    if (spec.name === "settings") {
                        // Desktop prototype: relative to the page header, not the window.
                        // The routed screen has no Done action. Exercise the installed
                        // window's Back/Forward controls instead.
                        if (
                            result.title.size !== 20 ||
                            result.title.line !== 28 ||
                            result.subtitles[0]?.size !== 13 ||
                            Math.abs(result.subtitles[0]?.line - 18.2) > 0.5 ||
                            result.head.padding !== "14px 18px 10px"
                        )
                            problems.push("prototype typography/padding");
                        if (result.controls[0]?.h !== 28 || result.controls[0]?.w !== 56) problems.push("History box");
                        for (const [edge, expected] of Object.entries({ title: 18, search: 6, label: 182 }))
                            if (Math.abs(result.edges[edge] - expected) > 0.5) problems.push(edge + " edge");
                    }
                    if (problems.length) failures++;
                    console.log(key, problems.join(", ") || "PASS", JSON.stringify(result));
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
console.log(`header-baselines: ${checked - failures}/${checked} passed, ${failures} failed`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
