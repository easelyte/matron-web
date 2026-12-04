/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Phone-width check of the new frame and its screens: For you (list, opened item), the More
 * sheet, Settings, Search, Memories (list, a memory, the new-memory form), Chats (the list, an
 * open chat, the New Chat sheet), the full file viewer, the mission page, Projects (list, week,
 * a project) and Boxes on Ops (fleet, history, a box). Each page is opened at 390x844 and
 * 430x932, light and dark, with iPhone safe-area insets emulated (Chromium's own override, and
 * viewport-fit=cover as the app's index.html sets), and checked for:
 *
 *   overflow   the document wider than the window, or an element past its right edge
 *   tap        an interactive element whose hit area is under 44x44 (padding and pseudo-elements
 *              count: the hit area is probed with elementFromPoint, not read off the box)
 *   inset      the tab bar, page headers, sheets and fixed footers clear the safe-area insets
 *   clip       a title, label or badge cut or ellipsized
 *   zoom       a field whose text is under 16 (iOS zooms in on focus)
 *
 *   node scripts/design/phone.mjs [--shots dir] [--only name,name]   (after `pnpm build:design`)
 *
 * Prints the problems per page with measurements and exits non-zero when any is found.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { DESIGN, ensureDesign, readJson, serve } from "./lib.mjs";

export const SIZES = [
    { width: 390, height: 844 },
    { width: 430, height: 932 },
];
const THEMES = ["light", "dark"];
/** An iPhone's portrait insets: the status bar with the Dynamic Island, and the home indicator. */
export const INSETS = { top: 59, bottom: 34, left: 0, right: 0 };
const TAP = 44;
const LOOKS = [
    "for-you",
    "shell",
    "settings",
    "search",
    "memories",
    "chats",
    "files",
    "boxes",
    "mission",
    "projects",
    "newsession",
]
    .map((k) => `look.${k}=new`)
    .join("&");
const MEMORIES_NOW = "list";

async function settle(page) {
    await page.mouse.move(0, 0);
    await page.waitForFunction(
        () =>
            new Promise((resolve) => {
                const before = document.body.innerHTML;
                requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.body.innerHTML === before)));
            }),
    );
}

const tabBar = (page) => page.locator('[data-testid="shell-tab-bar"]');
const openMore = async (page) => {
    await tabBar(page).getByRole("button", { name: /^More/ }).click();
    await page.locator(".mn_ShellMore").waitFor();
};
const fromMore = (label, wait) => async (page) => {
    await openMore(page);
    await page.locator(".mn_ShellMore_row", { hasText: label }).first().click();
    await page.locator(wait).first().waitFor();
};

/** The full viewer a file chip opens on a phone. */
const VIEWER = '[role="dialog"], .mj_MdPreview';
const openFile = (name) => async (page) => {
    await page.locator(`[data-file-name="${name}"], [aria-label*="${name}"], [title*="${name}"]`).first().click();
    await page.locator(VIEWER).first().waitFor();
    // The file's bytes come from a blob URL: give the viewer a moment to draw them.
    await page.waitForLoadState("networkidle");
};

/**
 * The pages. `params` open the harness; `go` reaches the state from there; `wait` is shown when it
 * is ready. `tabBar`: whether the floating tab bar shows (SH-5).
 */
export const PAGES = {
    "for-you": { params: "screen=for-you&state=list&view=list", wait: ".mn_FyRows", tabBar: true },
    "for-you-item": { params: "screen=for-you&state=detail-question", wait: ".mn_FyDetail", tabBar: false },
    // The sheet's scrim covers the tab bar.
    more: { params: "screen=for-you&state=list&view=list", go: openMore, wait: ".mn_ShellMore", tabBar: false },
    ops: {
        params: "screen=for-you&state=list&view=list",
        go: fromMore("Ops", ".mj_OpsPane_top"),
        wait: ".mj_OpsPane_top",
        tabBar: true,
    },
    settings: {
        params: "screen=for-you&state=list&view=list",
        go: fromMore("Settings", ".mn_Settings"),
        wait: ".mn_Settings",
        tabBar: false,
    },
    "settings-group": {
        params: "screen=for-you&state=list&view=list",
        go: async (page) => {
            await fromMore("Settings", ".mn_Settings")(page);
            await page.locator(".mn_SetNav_item", { hasText: "Appearance" }).click();
        },
        wait: '.mn_Settings[data-page="group"]',
        tabBar: false,
    },
    search: {
        params: "screen=for-you&state=list&view=list&search=demo",
        go: async (page) => {
            await page.locator(".mn_ShellSearch").click();
            const field = page.getByPlaceholder(/^Search conversations/);
            await field.fill("battery");
            await page.getByText("battery-trace-steps").first().waitFor();
            await field.blur();
        },
        wait: ".mn_Search",
        tabBar: true,
    },
    memories: {
        params: `screen=for-you&state=${MEMORIES_NOW}&view=list&memories=demo`,
        go: fromMore("Memories", ".mn_Memories"),
        wait: ".mn_Memories",
        tabBar: true,
    },
    memory: {
        params: `screen=for-you&state=${MEMORIES_NOW}&view=list&memories=demo`,
        go: async (page) => {
            await fromMore("Memories", ".mn_Memories")(page);
            await page.getByText("release-checklist-before-tagging", { exact: false }).first().click();
        },
        wait: ".mn_Memories",
        tabBar: false,
    },
    "memory-new": {
        params: `screen=for-you&state=${MEMORIES_NOW}&view=list&memories=demo`,
        go: async (page) => {
            await fromMore("Memories", ".mn_Memories")(page);
            await page.getByRole("button", { name: "New memory" }).first().click();
        },
        wait: ".mn_Memories",
        tabBar: false,
    },
    chats: { params: "screen=chats&list=1", wait: '.mj_ConversationListPanel[data-look="new"]', tabBar: true },
    chat: { params: "screen=chats", wait: '.mj_ChatView_body[data-look="new"]', tabBar: false },
    mission: { params: "screen=mission", wait: ".mj_TrackerPane_body .mn_ConvoRow", tabBar: true },
    projects: { params: "screen=projects", wait: ".mj_TrackerPane_body", tabBar: true },
    "projects-week": {
        params: "screen=projects",
        go: async (page) => {
            await page.getByText("This week", { exact: true }).first().click();
            await page.locator(".mn_PxCard, .mn_PxRow").first().waitFor();
        },
        wait: ".mj_TrackerPane_body",
        tabBar: true,
    },
    project: { params: "screen=project", wait: ".mj_TrackerPane_body", tabBar: true },
    // Boxes on Ops, from the fixtures app's made-up fleet: the list, Usage history, one box.
    boxes: {
        params: "screen=for-you&state=list&view=list&ops=fleet",
        go: async (page) => {
            await fromMore("Ops", ".mn_BoxesHost")(page);
            await page.locator(".mn_BxLink").first().waitFor();
        },
        wait: ".mn_BoxesHost",
        tabBar: true,
    },
    "boxes-history": {
        params: "screen=for-you&state=list&view=list&ops=fleet",
        go: async (page) => {
            await fromMore("Ops", ".mn_BoxesHost")(page);
            await page.locator(".mn_BxTab", { hasText: "Usage history" }).click();
            await page.waitForLoadState("networkidle");
        },
        wait: ".mn_BoxesHost",
        tabBar: true,
    },
    "boxes-detail": {
        params: "screen=for-you&state=list&view=list&ops=fleet",
        go: async (page) => {
            await fromMore("Ops", ".mn_BoxesHost")(page);
            await page.locator(".mn_BxLink").first().click();
        },
        wait: ".mn_BoxesHost",
        tabBar: true,
    },
    // The New Chat sheet, from the Chats header's New session.
    newsession: {
        params: "screen=chats&list=1",
        go: async (page) => {
            await page.getByRole("button", { name: "New session" }).first().click();
            await page.locator(".mn_Ns").first().waitFor();
            await page.waitForLoadState("networkidle");
        },
        wait: ".mn_Ns",
        tabBar: false,
    },
    // Under 760 a file chip opens the full viewer (look.files): an image, notes with a wide table
    // and code (the markdown preview), and a picture far wider than the screen. Other files
    // download.
    "viewer-image": {
        params: "screen=for-you&state=detail-question",
        go: openFile("load-chart.png"),
        wait: VIEWER,
        tabBar: false,
    },
    "viewer-notes": { params: "screen=chats", go: openFile("wakeup-runs.md"), wait: VIEWER, tabBar: false },
    "viewer-wide": { params: "screen=chats", go: openFile("timeline-wide.svg"), wait: VIEWER, tabBar: false },
};

/**
 * One-line text the prototype's phone frame ends in an ellipsis too: list row titles, summaries,
 * snippets and chips. Not counted as clipped.
 */
export const DESIGNED_ELLIPSIS = [
    ".mn_FyRow_title",
    ".mn_FyRow_summary",
    ".mn_FyRow_mission",
    ".mn_MemRow_title",
    ".mn_MemRow_name",
    ".mn_Search_meta",
    ".mj_TrackerImageName_head",
    ".mn_PjMission_status",
    // The current look's Ops tiles, outside Boxes.
    ".mj_OpsTile_sub",
];

/**
 * Small targets left as they are, each with the reason; listed, not counted.
 */
export const KNOWN_TAP = [
    [".mj_OpsPane_top .mj_Seg_item", "the current look's Ops header, outside Boxes"],
    [
        ".mj_ChatHeader .mj_HeaderControls .mj_IconButton, .mj_ConversationListHeaderActions > .mj_IconButton:not(:only-child)",
        "36 wide cells in the 44 glass capsule (SH-7)",
    ],
    [
        ".mj_TrackerFields_link",
        "the item's field rows sit 20 apart in the prototype; a 44 band would cover the next row",
    ],
    [
        ".mj_TrackerComposer_input, .mj_SearchField_input",
        "the field inside a 44 bar; the bar's padding is not a tap target",
    ],
    [".mj_ChatView_body a[href]:not(.mj_File)", "a message's time link sits between two bubbles"],
    [".mj_HeaderTitleDisclosure, .mj_TurnCard_toggle, .mj_CodeBlock_copy", "padded to 44; neighbours take the rest"],
];

/** Reads every problem off the page. */
export async function audit(page, insets) {
    return page.evaluate(
        ({ insets, TAP, DESIGNED_ELLIPSIS, KNOWN }) => {
            const KNOWN_TAP = KNOWN;
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const out = { overflow: [], tap: [], inset: [], clip: [], zoom: [] };
            const r = (n) => Math.round(n * 10) / 10;
            const describe = (el) => {
                const cls = typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean)[0] : "";
                const name =
                    el.getAttribute("aria-label") ||
                    el.getAttribute("title") ||
                    el.getAttribute("placeholder") ||
                    (el.textContent || "").trim().replace(/\s+/g, " ");
                return `${el.tagName.toLowerCase()}${cls ? "." + cls : ""}${name ? ` "${name.slice(0, 40)}"` : ""}`;
            };
            const visible = (el) => {
                const b = el.getBoundingClientRect();
                if (b.width === 0 || b.height === 0) return false;
                const cs = getComputedStyle(el);
                if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) return false;
                if (el.closest("[inert],[aria-hidden='true']")) return false;
                return b.bottom > 0 && b.top < vh && b.right > 0 && b.left < vw;
            };
            /** The part of the element's box its scrolling or clipping ancestors leave on screen. */
            const clipBox = (el) => {
                const b = el.getBoundingClientRect();
                let box = { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
                for (let a = el.parentElement; a; a = a.parentElement) {
                    const cs = getComputedStyle(a);
                    if (cs.overflowX !== "visible" || cs.overflowY !== "visible") {
                        const ab = a.getBoundingClientRect();
                        box = {
                            left: Math.max(box.left, ab.left),
                            right: Math.min(box.right, ab.right),
                            top: Math.max(box.top, ab.top),
                            bottom: Math.min(box.bottom, ab.bottom),
                        };
                    }
                }
                return box;
            };

            // Overflow.
            const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
            if (sw > vw) out.overflow.push(`document ${sw} wide in a ${vw} window`);
            for (const el of document.body.querySelectorAll("*")) {
                if (!visible(el)) continue;
                const b = el.getBoundingClientRect();
                if (b.right <= vw + 0.5) continue;
                const box = clipBox(el);
                if (box.right <= vw + 0.5) continue; // clipped by an ancestor inside the window
                const parent = el.parentElement;
                if (parent && parent.getBoundingClientRect().right > vw + 0.5 && clipBox(parent).right > vw + 0.5)
                    continue; // the parent is reported
                out.overflow.push(`${describe(el)} right edge ${r(b.right)} > ${vw}`);
            }

            // Tap targets: the 44 square around the centre must hit the element.
            const interactive = document.querySelectorAll(
                'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[role=menuitem],[role=option],[role=switch],[role=checkbox],[role=radio],[role=link],[tabindex]:not([tabindex="-1"])',
            );
            const seen = new Set();
            for (const el of interactive) {
                if (!visible(el) || el.disabled) continue;
                // A control inside another control: the outer one is the target.
                if (el.parentElement?.closest("button,a[href],[role=button],[role=tab],[role=option],label")) continue;
                const target = el.closest("label") ?? el;
                if (seen.has(target)) continue;
                seen.add(target);
                const b = target.getBoundingClientRect();
                const box = clipBox(target);
                if (box.right - box.left < 4 || box.bottom - box.top < 4) continue; // scrolled out
                if (b.width >= TAP && b.height >= TAP) continue;
                if (KNOWN_TAP.some(([sel]) => target.matches(sel))) continue;
                if (b.width <= 1 || b.height <= 1) continue; // visually hidden
                {
                    // Covered (a sheet's scrim over the page): not a target while covered.
                    const x = (Math.max(box.left, 0) + Math.min(box.right, vw)) / 2;
                    const y = (Math.max(box.top, 0) + Math.min(box.bottom, vh)) / 2;
                    const hit = document.elementFromPoint(x, y);
                    if (!hit || !(target.contains(hit) || hit.contains(target) || hit.closest("label") === target))
                        continue;
                }
                const cx = (Math.max(box.left, 0) + Math.min(box.right, vw)) / 2;
                const cy = (Math.max(box.top, 0) + Math.min(box.bottom, vh)) / 2;
                const owns = (x, y) => {
                    if (x < 0 || y < 0 || x >= vw || y >= vh) return true; // the screen edge
                    const hit = document.elementFromPoint(x, y);
                    return !!hit && (target.contains(hit) || hit.closest("label") === target);
                };
                // The hit span through the centre, each way: the contiguous run of points that hit
                // the element (a hit area need not be centred on what it draws).
                const span = (dx, dy) => {
                    let n = 0;
                    while (n < TAP && owns(cx + dx * (n + 1), cy + dy * (n + 1))) n++;
                    return n;
                };
                const width = span(-1, 0) + span(1, 0) + 1;
                const height = span(0, -1) + span(0, 1) + 1;
                // Partly scrolled out of its strip: only the part on screen can be measured.
                const wide = width >= TAP - 1 || box.right - box.left < b.width - 1;
                // Partly under a bar or a sheet's footer (scrolled there): measured once scrolled clear.
                const edge = (y) => {
                    const hit = document.elementFromPoint(cx, y);
                    return !hit || target.contains(hit) || hit.contains(target);
                };
                const tall =
                    height >= TAP - 1 || box.bottom - box.top < b.height - 1 || !edge(b.top + 1) || !edge(b.bottom - 1);
                if (wide && tall) continue;
                out.tap.push(
                    `${describe(target)} ${r(b.width)}x${r(b.height)}, hit ${width}x${height} at ${r(b.left)},${r(b.top)}`,
                );
            }

            // iOS zooms into a field whose text is under 16 when it takes focus. Every field on the
            // page counts, shown or not yet (a search field opens on a tap).
            for (const el of document.querySelectorAll(
                "input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]),textarea,select",
            )) {
                if (el.closest("[inert],[aria-hidden='true']")) continue;
                const size = parseFloat(getComputedStyle(el).fontSize);
                if (size < 16) out.zoom.push(`${describe(el)} text ${size}px, iOS zooms in under 16`);
            }

            // Safe-area insets. The bands the frame pads under the status bar and the home
            // indicator take the page's colour (no modal over the page).
            const fill = (el) => {
                for (let a = el; a; a = a.parentElement) {
                    const c = getComputedStyle(a).backgroundColor;
                    if (c && c !== "rgba(0, 0, 0, 0)" && c !== "transparent") return c;
                }
                return "none";
            };
            const wrapper = document.querySelector(".mj_App_wrapper");
            const top = document.elementFromPoint(1, 1);
            const under = document.elementFromPoint(1, insets.top + 2);
            if (wrapper && top && under && wrapper.contains(under) && !document.querySelector('[aria-modal="true"]')) {
                const band = fill(top);
                const pageFill = fill(under);
                if (band !== pageFill) out.inset.push(`inset bands ${band}, the page below them ${pageFill}`);
            }
            // Safe-area insets.
            const bar = document.querySelector('[data-testid="shell-tab-bar"] .mn_ShellTabBar');
            if (bar && visible(bar)) {
                const gap = vh - bar.getBoundingClientRect().bottom;
                if (gap < 18 + insets.bottom - 0.5)
                    out.inset.push(`tab bar ${r(gap)} above the bottom, want ${18 + insets.bottom}`);
            }
            const search = document.querySelector(".mn_ShellSearch");
            if (search && visible(search)) {
                const gap = vh - search.getBoundingClientRect().bottom;
                if (gap < 18 + insets.bottom - 0.5)
                    out.inset.push(`search circle ${r(gap)} above the bottom, want ${18 + insets.bottom}`);
            }
            // Anything fixed or sticky at the top: its first interactive or text child below the inset.
            for (const el of document.body.querySelectorAll("*")) {
                if (!visible(el)) continue;
                const cs = getComputedStyle(el);
                const b = el.getBoundingClientRect();
                if (el.closest('[data-testid="shell-tab-bar"]')) continue;
                // Content touching the top edge: interactive elements and text.
                const leaf =
                    el.matches("button,a[href],input,textarea,select,[role=button],[role=tab],h1,h2,h3") ||
                    (el.childElementCount === 0 && (el.textContent || "").trim().length > 0);
                if (leaf && b.top < insets.top - 0.5 && b.bottom > 0) {
                    const box = clipBox(el);
                    let scrolled = false;
                    for (let a = el.parentElement; a; a = a.parentElement) {
                        const p = getComputedStyle(a);
                        if ((p.overflowY === "auto" || p.overflowY === "scroll") && a.scrollTop > 0) scrolled = true;
                    }
                    if (box.bottom - box.top > 1 && !scrolled)
                        out.inset.push(`${describe(el)} top ${r(b.top)} under the ${insets.top} top inset`);
                }
                if (leaf && b.bottom > vh - insets.bottom + 0.5 && b.top < vh) {
                    // Content in the home-indicator strip that does not scroll out of it: anything
                    // outside a scroll container, or fixed or sticky (scrolled content may pass under).
                    let pinned = true;
                    for (let a = el.parentElement; a; a = a.parentElement) {
                        const p = getComputedStyle(a);
                        if (p.position === "fixed" || p.position === "sticky") break;
                        if ((p.overflowY === "auto" || p.overflowY === "scroll") && a.scrollHeight > a.clientHeight) {
                            pinned = false;
                            break;
                        }
                    }
                    const box = clipBox(el);
                    if (pinned && box.bottom - box.top > 1)
                        out.inset.push(`${describe(el)} bottom ${r(b.bottom)} in the ${insets.bottom} bottom inset`);
                }
                void cs;
            }

            // Clipped text: an element that cuts its own text, or one line-clamped.
            for (const el of document.body.querySelectorAll("*")) {
                if (!visible(el)) continue;
                const cs = getComputedStyle(el);
                const text = (el.textContent || "").trim();
                if (!text || el.clientWidth <= 1 || el.clientHeight <= 1) continue;
                if (DESIGNED_ELLIPSIS.some((sel) => el.matches(sel))) continue;
                const cutX = cs.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1;
                const clamp = cs.webkitLineClamp !== "none" && el.scrollHeight > el.clientHeight + 1;
                const cutY =
                    !clamp &&
                    cs.overflowY === "hidden" &&
                    el.scrollHeight > el.clientHeight + 1 &&
                    el.clientHeight > 0 &&
                    el.childElementCount === 0;
                if (!cutX && !clamp && !cutY) continue;
                // Scroll containers are not cuts.
                if (
                    cs.overflowX === "auto" ||
                    cs.overflowX === "scroll" ||
                    cs.overflowY === "auto" ||
                    cs.overflowY === "scroll"
                )
                    continue;
                out.clip.push(
                    `${describe(el)} ${cutX ? `text ${el.scrollWidth} in ${el.clientWidth}` : ""}${clamp ? `clamped to ${cs.webkitLineClamp} lines` : ""}${cutY ? `text ${el.scrollHeight} tall in ${el.clientHeight}` : ""}${cs.textOverflow === "ellipsis" ? " (ellipsis)" : ""}`,
                );
            }
            for (const k of Object.keys(out)) out[k] = [...new Set(out[k])];
            return out;
        },
        { insets, TAP, DESIGNED_ELLIPSIS, KNOWN: KNOWN_TAP },
    );
}

async function openPhone(browser, base, page, { size, theme, now }) {
    const context = await browser.newContext({
        viewport: size,
        deviceScaleFactor: 1,
        isMobile: false,
        hasTouch: true,
        locale: "en-US",
        timezoneId: "UTC",
        colorScheme: theme,
        reducedMotion: "reduce",
        serviceWorkers: "block",
    });
    const tab = await context.newPage();
    const host = new URL(base).host;
    const errors = [];
    tab.on("pageerror", (err) => errors.push(String(err)));
    await context.route("**/*", async (route) => {
        const u = new URL(route.request().url());
        if (u.host === host && (u.pathname === "/" || u.pathname === "/index.html")) {
            // The app's own index.html extends under the insets; the harness page does not say so.
            const response = await route.fetch();
            const body = (await response.text()).replace(
                /content="width=device-width, initial-scale=1"/,
                'content="width=device-width, initial-scale=1, viewport-fit=cover"',
            );
            return route.fulfill({ response, body });
        }
        if (u.host === host || u.protocol === "data:" || u.protocol === "blob:") return route.continue();
        return route.abort();
    });
    const cdp = await context.newCDPSession(tab);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: INSETS });
    if (now) await tab.clock.setFixedTime(new Date(now));
    await tab.goto(`${base}/?${page.params}&theme=${theme}&platform=web&${LOOKS}`);
    await tab.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 30_000 });
    await tab.evaluate(() => document.fonts.ready);
    if (page.go) await page.go(tab);
    await tab.locator(page.wait).first().waitFor();
    await settle(tab);
    return { context, tab, errors };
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
    let total = 0;
    try {
        for (const [name, page] of Object.entries(PAGES)) {
            if (only && !only.includes(name)) continue;
            for (const size of SIZES) {
                for (const theme of THEMES) {
                    // The chats demo has its own clock.
                    const now = page.params.startsWith("screen=chats") ? "2026-06-10T10:42:00Z" : list.clock.now;
                    const { context, tab, errors } = await openPhone(browser, base, page, { size, theme, now });
                    try {
                        const found = await audit(tab, INSETS);
                        // Shown: on screen and not under a sheet (what a tap at its middle reaches).
                        const bar = await tab.evaluate(() => {
                            const el = document.querySelector('[data-testid="shell-tab-bar"] .mn_ShellTabBar');
                            const b = el?.getBoundingClientRect();
                            if (!b || b.width === 0) return false;
                            return el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
                        });
                        if (bar !== page.tabBar)
                            found.inset.push(
                                `tab bar ${bar ? "shown" : "hidden"}, want ${page.tabBar ? "shown" : "hidden"}`,
                            );
                        for (const e of errors) found.overflow.push(`page error: ${e}`);
                        const id = `${name}--${size.width}--${theme}`;
                        if (shots)
                            await tab.screenshot({
                                path: path.join(shots, `${id}.png`),
                                animations: "disabled",
                                caret: "hide",
                            });
                        const n = Object.values(found).reduce((s, a) => s + a.length, 0);
                        total += n;
                        console.log(`${n ? "FAIL" : "ok  "} ${id}${n ? ` (${n})` : ""}`);
                        for (const [kind, items] of Object.entries(found))
                            for (const item of items) console.log(`     ${kind.padEnd(8)} ${item}`);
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
    console.log(`${total} problems`);
    if (total) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
