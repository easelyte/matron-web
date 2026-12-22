/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The installed iPhone page's chrome (strict). Every screen is opened as an installed web app
 * (navigator.standalone) with the status bar's and the home indicator's insets emulated
 * (top 59 at 390x844, 47 and 59 at 430x932, bottom 34), light and dark, and checked for:
 *
 *   header   the title block (the topmost text, button or drawing of a glass-header screen) starts at
 *            least HEADER_GAP below the status band, so the glass never covers the first line
 *            (the prototype puts the back circle 6 under the status bar, a root title 8);
 *            no extra tracker/history strip, safe-area reserved once, and no history controls
 *            in a phone header which already has its own Back
 *   tabs     on every list screen the tab bar is the floating glass pill (rounded, translucent,
 *            shadowed, in from both sides) with the search circle as its own 62 circle, both
 *            ending 12px inside the bottom safe area (at least 6px from the screen edge) and
 *            sharing one translucent backdrop
 *   bar      the message bar of a chat and the reply bar of an item are as far above the bottom
 *            edge as in from the sides (within 1); the Coordinator's bar clears the tabs by 8px
 *   list     For you's first row starts the prototype's 8 under the tab underline
 *
 *   node scripts/design/phone-chrome.mjs [--shots dir] [--only name,name]   (after `pnpm build:design`)
 *
 * Prints every failure with its measurement and exits non-zero when there is one.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { DESIGN, ensureDesign, readJson, serve } from "./lib.mjs";
import { INSETS, PAGES, expectedTabBottom, openPhone } from "./phone.mjs";

const RUNS = [
    { size: { width: 390, height: 844 }, top: 59 },
    { size: { width: 430, height: 932 }, top: 47 },
    { size: { width: 430, height: 932 }, top: 59 },
];
const THEMES = ["light", "dark"];
/** The least room between the status band and the title block (the prototype's 6 under the band, less rounding). */
export const HEADER_GAP = 4;
/** The prototype's gap between For you's tab underline and its first row. */
export const LIST_INSET = 8;
const TAB_BAR = 62;
const TAB_ROOTS = new Set(["chats", "for-you", "more", "coordinator"]);

/** The screens with a glass header: the title block sits under the status band. */
const HEADERS = [
    "chats",
    "chat",
    "coordinator",
    "for-you",
    "for-you-item",
    "tasks",
    "projects",
    "project",
    "mission",
    "boxes",
    "settings",
    "memories",
    "more",
    "search",
    "settings-people",
    "room",
    "memory",
    "memory-new",
    "newsession",
    "projects-picker",
];
// Additional covering destinations, audited here without changing the normal-browser sweep.
const PAGES_WITH_COVERS = {
    ...PAGES,
    "projects-refresh": { ...PAGES.projects, params: "screen=projects&trackerLoading=1" },
    subchat: { params: "screen=chats&subchat=1", wait: ".mj_SubChatPane_covering", tabBar: false },
    files: {
        params: "screen=chats",
        go: async (page) => {
            const files = page.getByRole("button", { name: "Media, files and links" });
            if (await files.isVisible()) {
                await files.click();
            } else {
                await page.getByRole("button", { name: "Conversation actions" }).click();
                await page.getByRole("menuitem", { name: "Media" }).click();
            }
            await page.getByRole("tab", { name: "Files" }).click();
        },
        wait: ".mj_MediaBrowser_head",
        tabBar: false,
    },
};

// The active page's navigation header (not its subsequent filters, tabs, or detail metadata).
// Project/mission heads deliberately include the prototype's metadata and tabs below the first row.
const NAV_HEADERS = {
    "for-you": ".mn_FyHeader",
    "for-you-item": ".mj_TrackerDetail_head",
    more: ".mn_ShellMore_title",
    ops: ".mn_Boxes_title",
    settings: ".mn_SetHead",
    "settings-group": ".mn_SetHead",
    "settings-people": ".mn_SetHead",
    search: ".mn_Search_header",
    memories: ".mn_MemHeader",
    memory: ".mn_MemBar",
    "memory-new": ".mn_MemBar",
    chats: '[data-testid="conversation-list-header"]',
    chat: ".mj_ChatHeader",
    coordinator: ".mj_ChatHeader",
    room: ".mj_ChatHeader",
    mission: ".mn_PageHead",
    projects: ".mn_PxBar",
    "projects-list": ".mn_PxBar",
    "projects-refresh": ".mn_PxBar",
    project: ".mn_PageHead",
    boxes: ".mn_Boxes_title",
    "boxes-history": ".mn_Boxes_title",
    "boxes-detail": ".mn_Boxes_title",
    tasks: ".mj_ChatTasks_header",
    task: ".mj_TrackerDetail_head",
    subchat: ".mj_SubChatPane_header",
    files: ".mj_MediaBrowser_head",
};
const BACK_HEADERS = new Set([
    "for-you-item",
    "memory",
    "memory-new",
    "chat",
    "room",
    "mission",
    "projects",
    "projects-list",
    "projects-refresh",
    "project",
    "tasks",
    "task",
    "subchat",
    "boxes",
    "boxes-history",
    "boxes-detail",
]);
const COVER_HEADERS = new Set([
    "more",
    "settings",
    "settings-group",
    "settings-people",
    "tasks",
    "task",
    "subchat",
    "files",
]);
const BARS = { chat: ".mj_Composer_wrapper:visible", coordinator: ".mj_Composer_wrapper:visible" };
BARS["for-you-item"] = ".mn_FyDetail .mj_Composer_wrapper:visible";

async function facts(tab) {
    return tab.evaluate(
        ({ bar, name, navSelector, cover }) => {
            const vh = innerHeight;
            const vw = innerWidth;
            const shown = (el) => {
                const b = el.getBoundingClientRect();
                if (b.width === 0 || b.height === 0 || b.bottom <= 0 || b.top >= vh) return false;
                const cs = getComputedStyle(el);
                return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) !== 0;
            };
            // The topmost thing a reader sees: text, a control or a drawing, not a background.
            let top = Infinity;
            let topName = "";
            for (const el of document.body.querySelectorAll("*")) {
                if (el.closest("[aria-hidden='true'], .mn_ShellTabBarHost, [inert]")) continue;
                if (!shown(el)) continue;
                const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
                const visual = el.matches("button, input, textarea, svg, img, [role='tab']");
                if (!own && !visual) continue;
                // A text's own line box, not the padding of the element that holds it.
                let t = el.getBoundingClientRect().top;
                if (own && !visual) {
                    const range = document.createRange();
                    range.selectNodeContents(el);
                    t = Math.max(t, range.getBoundingClientRect().top);
                }
                if (t < top) {
                    top = t;
                    topName = `${el.tagName.toLowerCase()}.${(el.getAttribute("class") || "").split(/\s+/)[0]} "${(el.textContent || "").trim().slice(0, 24)}"`;
                }
            }
            const rect = (el) => el?.getBoundingClientRect();
            const tabHost = document.querySelector('[data-testid="shell-tab-bar"]');
            const tabs = tabHost?.querySelector(".mn_ShellTabBar");
            const search = tabHost?.querySelector(".mn_ShellSearch");
            const tb = rect(tabs);
            const sb = rect(search);
            const tcs = tabs && getComputedStyle(tabs);
            const scs = search && getComputedStyle(search);
            const alpha = (c) => {
                // rgb(r, g, b), rgba(r, g, b, a) or color(srgb r g b / a).
                const slash = /\/\s*([\d.]+)\s*\)/.exec(c);
                if (slash) return Number(slash[1]);
                const m = /^rgba\(([^)]+)\)/.exec(c);
                return m ? Number(m[1].split(",")[3]) : 1;
            };
            const backdrop = tabHost && getComputedStyle(tabHost, "::before");
            const barEl = bar ? [...document.querySelectorAll(bar.replace(":visible", ""))].find(shown) : null;
            const bb = rect(barEl);
            const rows = document.querySelector(".mn_FyRows");
            const first = rows?.querySelector(".mn_FyRow");
            const underline = document.querySelector(".mn_FyTabs");
            const fyHeader = document.querySelector(".mn_FyHeader");
            const fyTitle = fyHeader?.querySelector(".mn_FyHeader_title");
            let fyBaseline = null;
            if (name === "for-you" && fyTitle) {
                // A zero-size inline block's bottom edge is its text baseline.
                const marker = document.createElement("span");
                marker.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
                fyTitle.append(marker);
                fyBaseline = rect(marker).bottom;
                marker.remove();
            }
            const titleSelector = {
                "for-you": ".mn_FyHeader_title",
                chats: ".mj_ConversationListTitle",
                chat: ".mj_ChatHeader_heading",
                coordinator: ".mj_ChatHeader_heading",
                room: ".mj_ChatHeader_heading",
                memory: ".mn_MemBar_title",
                "memory-new": ".mn_MemBar_title",
                newsession: ".mn_Ns_title",
                "projects-picker": ".mn_PxSheet .mn_PxSide_title",
                "for-you-item": ".mj_TrackerItemHead_kind",
                projects: ".mn_PxBar_title",
                project: ".mn_PageTitle",
                mission: ".mn_PageTitle",
                boxes: ".mn_Boxes_title",
                settings: ".mn_SetHead_title",
                "settings-people": ".mn_SetHead_title",
                memories: ".mn_MemHeader_title",
                search: ".mn_Search_title",
                more: ".mn_ShellMore_title",
                tasks: ".mj_ChatTasks_title",
            }[name];
            const title = titleSelector && [...document.querySelectorAll(titleSelector)].find(shown);
            const nav = navSelector && [...document.querySelectorAll(navSelector)].find(shown);
            const navRect = rect(nav);
            const helperSheet = name === "subchat" ? document.querySelector(".mj_SubChatPane") : null;
            const helperBody = helperSheet?.querySelector(".mj_SubChatPane_body");
            const helperClose = helperSheet?.querySelector(".mj_SubChatPane_close");
            // Sheets can cover the still-mounted underlying page. Test chrome on the
            // foreground surface, including a sibling band outside the navigation head.
            const foreground = (el) => {
                if (!cover || nav?.contains(el)) return true;
                const r = rect(el);
                return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
            };
            const history = [...document.querySelectorAll(".mn_ShellHistory")].filter(shown).filter(foreground);
            const trackerBands = [...document.querySelectorAll(".mj_TrackerPane_top:not(.mj_BoxesPage_top)")]
                .filter(shown)
                .filter(foreground);
            return {
                appTop: rect(document.querySelector(".mj_App")).top,
                navTop: navRect?.top,
                navHeight: navRect?.height,
                helperSheet: helperSheet && {
                    bottom: rect(helperSheet).bottom,
                    height: rect(helperSheet).height,
                    closeRight: rect(helperClose)?.right,
                    safeBottom: rect(helperSheet).bottom - rect(helperBody).bottom,
                },
                history: history.map((el) => ({
                    top: rect(el).top,
                    bottom: rect(el).bottom,
                    inline: !!nav?.contains(el),
                })),
                trackerBands: trackerBands.map((el) => rect(el).height),
                titleExpected: !!titleSelector,
                titleLeading: title ? parseFloat(getComputedStyle(title).lineHeight) : null,
                titleTop: rect(title)?.top,
                titleHeight: rect(title)?.height,
                fyTabsTop: rect(document.querySelector(".mn_FyTab"))?.top,
                fyBaseline,
                fyTitleTop: rect(fyTitle)?.top,
                fyTitleHeight: rect(fyTitle)?.height,
                fyHeaderHeight: rect(fyHeader)?.height,
                top,
                topName,
                contentPadding: parseFloat(getComputedStyle(document.querySelector(".mj_App")).paddingBottom),
                tabBackdrop: backdrop && {
                    alpha: alpha(backdrop.backgroundColor),
                    filter: backdrop.backdropFilter,
                },
                tabs: tb && {
                    left: tb.left,
                    right: vw - tb.right,
                    bottom: vh - tb.bottom,
                    height: tb.height,
                    shadow: tcs.boxShadow !== "none",
                    radius: parseFloat(tcs.borderTopLeftRadius),
                },
                search: sb && {
                    width: sb.width,
                    height: sb.height,
                    left: sb.left,
                    right: vw - sb.right,
                    bottom: vh - sb.bottom,
                    shadow: scs.boxShadow !== "none",
                },
                gapBetween: tb && sb ? sb.left - tb.right : null,
                bar: bb && { left: bb.left, right: vw - bb.right, bottom: vh - bb.bottom, height: bb.height },
                firstRowInset:
                    first && underline
                        ? first.getBoundingClientRect().top - underline.getBoundingClientRect().bottom
                        : null,
            };
        },
        {
            bar: BARS[tab.__name] ?? null,
            name: tab.__name,
            navSelector: NAV_HEADERS[tab.__name] ?? null,
            cover: COVER_HEADERS.has(tab.__name),
        },
    );
}

async function main() {
    const args = process.argv.slice(2);
    const opt = (name) => {
        const i = args.indexOf(name);
        return i >= 0 ? args[i + 1] : undefined;
    };
    const shots = opt("--shots");
    const only = opt("--only")?.split(",");
    ensureDesign();
    const list = readJson(path.join(DESIGN, "fixtures", "for-you", "state-list.json"));
    if (shots) fs.mkdirSync(shots, { recursive: true });
    const { server, base } = await serve();
    const browser = await chromium.launch();
    const problems = [];
    try {
        for (const [name, page] of Object.entries(PAGES_WITH_COVERS)) {
            if (only && !only.includes(name)) continue;
            if (!NAV_HEADERS[name] && !HEADERS.includes(name) && !page.tabBar && !BARS[name]) continue;
            for (const { size, top } of RUNS) {
                for (const theme of THEMES) {
                    const now = page.params.startsWith("screen=chats") ? "2026-06-10T10:42:00Z" : list.clock.now;
                    const insets = { ...INSETS, top };
                    const { context, tab } = await openPhone(browser, base, page, {
                        size,
                        theme,
                        now,
                        standalone: true,
                        insets,
                    });
                    try {
                        tab.__name = name;
                        const f = await facts(tab);
                        const id = `${name} ${size.width}x${size.height} top ${top} ${theme}`;
                        const bad = (message) => problems.push(`${id}: ${message}`);
                        const near = (a, b) => Math.abs(a - b) <= 1;
                        if (!near(f.appTop, top)) bad(`app starts at ${f.appTop}, expected one ${top}px status inset`);
                        if (NAV_HEADERS[name]) {
                            if (f.navTop === undefined) bad("missing navigation header");
                            else if (name === "subchat") {
                                const sheetTop = top + 16;
                                const expectedHeight = size.height - sheetTop;
                                if (
                                    !f.helperSheet ||
                                    !near(f.helperSheet.bottom, size.height) ||
                                    !near(f.helperSheet.height, expectedHeight)
                                )
                                    bad("subagent sheet is not anchored at the bottom");
                                // The grab handle adds an 8px top inset and a 5px handle above the title block.
                                if (!near(f.navTop, sheetTop + 13) || !near(f.navHeight, 82))
                                    bad("subagent title block does not match the bottom-sheet geometry");
                                if (
                                    !Number.isFinite(f.helperSheet?.closeRight) ||
                                    f.helperSheet.closeRight < size.width - 48
                                )
                                    bad("subagent close is not trailing");
                                if (f.helperSheet?.safeBottom < insets.bottom)
                                    bad("subagent transcript does not clear the home indicator");
                            } else if (name === "tasks" || name === "task") {
                                if (!near(f.navTop, top + 16 + 13))
                                    bad("tasks navigation header does not clear the sheet peek and grabber");
                            } else {
                                if (f.navTop < top - 1 || f.navTop > top + 24)
                                    bad(
                                        `navigation header starts at ${f.navTop}, expected immediately below status inset ${top} (no extra band)`,
                                    );
                                if (
                                    ["projects", "projects-list", "projects-refresh", "files"].includes(name) &&
                                    !near(f.navTop, top)
                                )
                                    bad(`navigation header starts at ${f.navTop}, expected exactly ${top}`);
                                if (!["project", "mission"].includes(name) && f.navHeight > 76)
                                    bad(`navigation header is ${f.navHeight}px tall (more than one row)`);
                            }
                            if (f.trackerBands.length) bad(`extra tracker header band: ${f.trackerBands.join(", ")}px`);
                            for (const h of f.history) {
                                if (BACK_HEADERS.has(name)) bad("history controls duplicate the page Back");
                                else if (!h.inline) bad("history controls outside the navigation header");
                                else if (h.top > f.navTop + 32 || h.bottom > f.navTop + 65)
                                    bad("history controls on a second header row");
                            }
                        }
                        if (HEADERS.includes(name) && f.top < top + HEADER_GAP)
                            bad(
                                `title block starts at ${f.top.toFixed(1)} (${f.topName}), want >= ${top + HEADER_GAP}`,
                            );
                        if (f.titleExpected && f.titleLeading === null) bad("missing visible header title");
                        if (f.titleLeading !== null && f.titleLeading % 2 !== 0)
                            bad(`non-even header title line height ${f.titleLeading}`);
                        if (
                            ["chats", "search", "memories"].includes(name) &&
                            (f.titleTop !== top + 8 || f.titleHeight !== 44)
                        )
                            bad(`root header title top/height ${f.titleTop}/${f.titleHeight}, want ${top + 8}/44`);
                        if (name === "for-you") {
                            if (f.fyTitleTop !== top + 8 || f.fyTitleHeight !== 44 || f.fyHeaderHeight !== 52)
                                bad(
                                    `For you header title top/height, header height ${f.fyTitleTop}/${f.fyTitleHeight}/${f.fyHeaderHeight}, want ${top + 8}/44/52`,
                                );
                        }
                        if (name === "for-you" && f.fyBaseline !== top + 40)
                            bad(`For you title baseline ${f.fyBaseline}, want ${top + 40}`);
                        if (name === "for-you" && f.fyTabsTop !== top + 55)
                            bad(`For you tabs start at ${f.fyTabsTop}, want ${top + 55}`);
                        if (page.tabBar) {
                            const tabBottom = expectedTabBottom(insets.bottom);
                            const contentPadding = TAB_ROOTS.has(name) ? 0 : TAB_BAR + tabBottom;
                            if (!near(f.contentPadding, contentPadding))
                                bad(`content padding ${f.contentPadding}, want ${contentPadding}`);
                            const backdrop = f.tabBackdrop;
                            if (
                                !backdrop ||
                                !(backdrop.alpha > 0 && backdrop.alpha < 1) ||
                                !backdrop.filter.includes("blur(")
                            )
                                bad("missing translucent tab backdrop");
                            const t = f.tabs;
                            if (!t) bad("no tab bar");
                            else {
                                if (!near(t.height, TAB_BAR)) bad(`tab bar ${t.height} high, want ${TAB_BAR}`);
                                if (t.left < 16 || t.right < 16)
                                    bad(`tab bar not in from the sides (${t.left}, ${t.right})`);
                                if (!t.shadow) bad("tab bar has no shadow");
                                if (t.radius < TAB_BAR / 2 - 1)
                                    bad(`tab bar corner ${t.radius}, want a ${TAB_BAR / 2} pill`);
                                if (!near(t.bottom, tabBottom))
                                    bad(`tab bar ${t.bottom} above the bottom, want ${tabBottom}`);
                                if (t.left <= 0) bad("tab bar touches the left edge");
                            }
                            const s = f.search;
                            if (!s) bad("no search circle");
                            else {
                                if (!near(s.width, TAB_BAR) || !near(s.height, TAB_BAR))
                                    bad(`search ${s.width}x${s.height}, want a ${TAB_BAR} circle`);
                                if (!s.shadow) bad("search circle has no shadow");
                                if (!(f.gapBetween > 0)) bad(`search circle is not separate (gap ${f.gapBetween})`);
                                if (!near(s.bottom, tabBottom))
                                    bad(`search ${s.bottom} above the bottom, want ${tabBottom}`);
                            }
                        }
                        if (BARS[name]) {
                            const b = f.bar;
                            if (!b) bad("no message bar");
                            else if (name === "coordinator") {
                                const t = f.tabs;
                                const gap = t && b.bottom - t.bottom - t.height;
                                if (!near(gap, 8)) bad(`Coordinator composer gap above the capsule ${gap}, want 8`);
                                if (!near(b.left, b.right)) bad(`bar gaps left ${b.left} right ${b.right}, want equal`);
                            } else if (!near(b.bottom, b.left) || !near(b.left, b.right))
                                bad(`bar gaps left ${b.left} right ${b.right} bottom ${b.bottom}, want equal`);
                        }
                        if (name === "for-you" && !near(f.firstRowInset, LIST_INSET))
                            bad(`first row ${f.firstRowInset} under the tab underline, want ${LIST_INSET}`);
                        if (shots)
                            await tab.screenshot({
                                path: path.join(shots, `${name}--${size.width}-${top}--${theme}.png`),
                                animations: "disabled",
                                caret: "hide",
                            });
                    } finally {
                        await context.close();
                    }
                }
            }
            console.log(`checked ${name}`);
        }
    } finally {
        await browser.close();
        server.close();
    }
    for (const p of problems) console.error(`FAIL ${p}`);
    console.log(`${problems.length} problems`);
    if (problems.length) process.exitCode = 1;
}

await main();
