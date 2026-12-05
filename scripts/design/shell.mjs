/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new app frame ("shell") at each of its width steps. Opens the harness with the frame's own
 * look switch (`?look.shell=new`) and the new For you, shoots light and dark, and checks the
 * layout facts each step promises:
 *
 *   1280  full rail (82 wide) with labels          850  icons-only rail
 *    700  icons-only rail; an opened item hides the For you list beside it
 *    390  no rail; the phone tab bar on list pages, not on an opened item
 *
 * and, at every width, the Chats list column on the Chats screen and nowhere else. It does so
 * for three pages (For you with nothing open, the Chats list, one opened item), plus pinned chats
 * on the rail: 8 pins at 1280x830 show 4 and "+4" (no count cap: they fold for height only), at 1280x460 fewer, labels kept, and a sweep
 * from 400 to 1000 tall where a taller window never shows fewer pins. Every shot must also keep
 * inside the window's width, raise no page error and send nothing past the local server.
 *
 *   node scripts/design/shell.mjs        (after `pnpm build:design`)
 *
 * Output: .design-out/shell/<page>--<width>--<theme>.png, pins--1280x<height>--<theme>.png and a
 * manifest.json with every shot's measured facts. Exits non-zero on any failed check.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { DESIGN, OUT, ensureDesign, openPage, readJson, serve } from "./lib.mjs";
import { drive } from "./shoot.mjs";

export const WIDTHS = [1280, 850, 778, 777, 700, 390];
const HEIGHT = 800;
const THEMES = ["light", "dark"];
const RAIL_WIDTH = 82;
const PINS = 8;
const CHAT_LIST = ".mj_ConversationListPanel";
const OPENED_ITEM = ".mn_FyDetail .mj_TrackerDetail_scroll";

/**
 * The pages shot at each width. `chatList` is whether the Chats list column shows: the new frame
 * keeps it on the Chats screen only, never beside For you or an opened item; `content` is what
 * the page itself must show at every width.
 */
export const PAGES = {
    "for-you": { params: "state=list&view=list", chatList: false, opened: false, content: ".mn_FyRows" },
    chats: { params: "state=list&view=chats", chatList: true, opened: false, content: CHAT_LIST },
    item: { params: "state=detail-question", chatList: false, opened: true, content: OPENED_ITEM },
};

/**
 * Requests every signed-in page makes on connect, whatever the frame: the desktop notifier
 * reads the notification settings and the Coordinator. The harness has no journal to answer
 * them, so they are blocked like any other; anything else leaving the local server fails.
 */
export const EXPECTED_BLOCKED = new Set([
    "GET https://journal.example/notify",
    "GET https://journal.example/coordinator",
]);

/** The harness page for one of the shots, with the new frame and the new For you on. */
export function shellUrl(base, params, theme) {
    return `${base}/?screen=for-you&${params}&theme=${theme}&platform=web&look.for-you=new&look.shell=new`;
}

/** Reads the layout facts the checks need off the page. */
export async function measure(page, content) {
    return page.evaluate(
        ({ content, chatList, openedItem }) => {
            const shown = (el) => {
                if (!el) return false;
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
            };
            const one = (sel) => shown(document.querySelector(sel));
            const rail = document.querySelector(".mj_NavRail");
            const railBox = rail && shown(rail) ? rail.getBoundingClientRect() : null;
            const navLabels = [...document.querySelectorAll(".mj_NavRail > .mj_NavRail_entry .mj_NavRail_label")];
            const host = document.querySelector('[data-testid="rail-pins"]');
            const more = host?.querySelector(".mn_RailPins_more");
            const tabBar = document.querySelector('[data-testid="shell-tab-bar"]');
            const tabBox = tabBar?.getBoundingClientRect();
            return {
                shell: document.querySelector('.mj_App_wrapper[data-shell="new"]') !== null,
                viewport: { width: window.innerWidth, height: window.innerHeight },
                scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
                rail: railBox ? { width: Math.round(railBox.width) } : null,
                navLabels: { total: navLabels.length, shown: navLabels.filter(shown).length },
                tabBar:
                    shown(tabBar) && tabBox.bottom <= window.innerHeight && tabBox.top >= 0
                        ? { top: Math.round(tabBox.top) }
                        : null,
                chatList: one(chatList),
                list: one(".mn_FyRows"),
                content: one(content),
                opened: one(openedItem),
                pins: host
                    ? {
                          shown: host.querySelectorAll(".mn_RailPin:not(.mn_RailPins_more)").length,
                          more: more ? more.querySelector(".mn_RailPin_avatar").textContent.trim() : null,
                          labels: [...host.querySelectorAll(".mn_RailPin .mj_NavRail_label")].filter(shown).length,
                          tiles: host.querySelectorAll(".mn_RailPin").length,
                      }
                    : null,
            };
        },
        { content, chatList: CHAT_LIST, openedItem: OPENED_ITEM },
    );
}

/** The width step's promises for one page. Returns a list of problems, empty when all hold. */
export function layoutProblems(pageName, width, f) {
    const p = [];
    const page = PAGES[pageName];
    if (!f.shell) p.push('no .mj_App_wrapper[data-shell="new"]: the new frame is not on');
    if (f.scrollWidth > f.viewport.width)
        p.push(`content ${f.scrollWidth} wide overflows the ${f.viewport.width} window`);
    if (width >= 600) {
        if (!f.rail) p.push(`no rail at ${width}`);
        else if (f.rail.width !== RAIL_WIDTH) p.push(`rail ${f.rail.width} wide, want ${RAIL_WIDTH}`);
        if (f.tabBar) p.push(`tab bar shown at ${width}`);
    } else {
        if (f.rail) p.push(`rail shown at ${width}`);
        if (page.opened && f.tabBar) p.push(`tab bar shown on an opened item at ${width}`);
        if (!page.opened && !f.tabBar) p.push(`no tab bar on a list page at ${width}`);
    }
    if (width >= 900) {
        if (f.navLabels.total === 0 || f.navLabels.shown !== f.navLabels.total)
            p.push(`${f.navLabels.shown} of ${f.navLabels.total} rail labels shown at ${width}, want all`);
    } else if (width >= 600 && f.navLabels.shown > 0) {
        p.push(`${f.navLabels.shown} rail labels shown at ${width}, want none`);
    }
    if (!f.content) p.push(`page content (${page.content}) not shown`);
    // The chat list column belongs to the Chats screen alone, at every width.
    if (page.chatList && !f.chatList) p.push(`chat list hidden on the Chats screen at ${width}`);
    if (!page.chatList && f.chatList) p.push(`chat list shown beside ${pageName} at ${width}`);
    if (page.opened && width < 778 && f.list) p.push(`For you list still shown beside the opened item at ${width}`);
    if (page.opened && width >= 778 && !f.list) p.push(`For you list hidden beside the opened item at ${width}`);
    return p;
}

/** Pins shown at 1280x830 with 8 pinned: as many as fit, the rest in "+N" (there is no count cap). */
const TALL_SHOWN = 4;

/** Pins at a given height: 830 tall shows 4 and "+4"; shorter shows fewer; labels stay. */
export function pinProblems(height, f, { tall = 830 } = {}) {
    const p = [];
    if (!f.pins) return ["no rail pins"];
    if (height >= tall) {
        if (f.pins.shown !== TALL_SHOWN) p.push(`${f.pins.shown} pins shown at ${height} tall, want ${TALL_SHOWN}`);
        if (f.pins.more !== `+${PINS - TALL_SHOWN}`) p.push(`more tile "${f.pins.more}", want "+${PINS - TALL_SHOWN}"`);
    } else if (f.pins.shown >= TALL_SHOWN) {
        p.push(`${f.pins.shown} pins shown at ${height} tall, want fewer than ${TALL_SHOWN}`);
    }
    if (f.pins.labels !== f.pins.tiles) p.push(`${f.pins.labels} of ${f.pins.tiles} pin labels shown, want all`);
    if (f.navLabels.shown !== f.navLabels.total)
        p.push(`${f.navLabels.shown} of ${f.navLabels.total} rail labels shown`);
    return p;
}

/** A taller window never shows fewer pins: `counts` is [[height, shown], ...] by rising height. */
export function sweepProblems(counts) {
    const p = [];
    for (let i = 1; i < counts.length; i++) {
        const [h0, n0] = counts[i - 1];
        const [h1, n1] = counts[i];
        if (n1 < n0) p.push(`${n1} pins at ${h1} tall, fewer than ${n0} at ${h0}`);
    }
    return p;
}

/** Page errors, and requests that left the local server beyond the expected ones. */
export function networkProblems(errors, blocked) {
    return [
        ...errors.map((e) => `page error: ${e}`),
        ...[...new Set(blocked)]
            .filter((b) => !EXPECTED_BLOCKED.has(b))
            .map((b) => `request left the local server: ${b}`),
    ];
}

/**
 * Waits for the rail to settle after a resize: polls the shown pin count once a frame until it
 * reads the same `stable` times in a row. The pins must be on the page: with none, a count of 0
 * would read as settled. Throws if it has not settled within `timeout` ms.
 */
async function settled(page, { stable = 3, timeout = 5000 } = {}) {
    const deadline = Date.now() + timeout;
    let last = null;
    let same = 0;
    const counts = [];
    while (Date.now() < deadline) {
        const n = await page.evaluate(
            () =>
                new Promise((resolve) =>
                    requestAnimationFrame(() =>
                        resolve(
                            document.querySelector('[data-testid="rail-pins"]')
                                ? document.querySelectorAll(
                                      '[data-testid="rail-pins"] .mn_RailPin:not(.mn_RailPins_more)',
                                  ).length
                                : -1,
                        ),
                    ),
                ),
        );
        counts.push(n);
        same = n >= 0 && n === last ? same + 1 : 1;
        last = n;
        if (same >= stable) return n;
    }
    throw new Error(`rail pins did not settle within ${timeout} ms (-1: none on the page): ${counts.join(",")}`);
}

async function main() {
    const sha = ensureDesign();
    const dir = path.join(OUT, "shell");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const states = {};
    const state = (name) => (states[name] ??= readJson(path.join(DESIGN, "fixtures", "for-you", `state-${name}.json`)));
    const { server, base } = await serve();
    const browser = await chromium.launch();
    const manifest = { design_commit: sha, shots: {}, sweep: [], problems: {} };
    const open = async (params, theme, viewport) => {
        const st = state(new URLSearchParams(params).get("state"));
        const opened = await openPage(browser, {
            viewport,
            now: st.clock.now,
            theme,
            url: shellUrl(base, params, theme),
        });
        await drive(opened.page, st, "new");
        return opened;
    };
    const record = (name, facts, problems) => {
        manifest.shots[name] = facts;
        if (problems.length) manifest.problems[name] = problems;
        console.log(`${problems.length ? "FAIL" : "ok  "} ${name}${problems.length ? `: ${problems.join("; ")}` : ""}`);
    };
    try {
        for (const theme of THEMES) {
            for (const [pageName, pg] of Object.entries(PAGES)) {
                for (const width of WIDTHS) {
                    const { context, page, errors, blocked } = await open(pg.params, theme, { width, height: HEIGHT });
                    try {
                        const name = `${pageName}--${width}--${theme}.png`;
                        await page.screenshot({ path: path.join(dir, name), animations: "disabled", caret: "hide" });
                        const facts = await measure(page, pg.content);
                        record(name, facts, [
                            ...layoutProblems(pageName, width, facts),
                            ...networkProblems(errors, blocked),
                        ]);
                    } finally {
                        await context.close();
                    }
                }
            }
            for (const height of [830, 460]) {
                const params = `${PAGES.chats.params}&pins=${PINS}`;
                const { context, page, errors, blocked } = await open(params, theme, { width: 1280, height });
                try {
                    const name = `pins--1280x${height}--${theme}.png`;
                    await page.screenshot({ path: path.join(dir, name), animations: "disabled", caret: "hide" });
                    const facts = await measure(page, PAGES.chats.content);
                    record(name, facts, [
                        ...layoutProblems("chats", 1280, facts),
                        ...pinProblems(height, facts),
                        ...networkProblems(errors, blocked),
                    ]);
                } finally {
                    await context.close();
                }
            }
        }
        // The sweep: one window grown from 400 to 1000 tall, 50 at a time.
        const { context, page, errors, blocked } = await open(`${PAGES.chats.params}&pins=${PINS}`, "light", {
            width: 1280,
            height: 400,
        });
        try {
            for (let height = 400; height <= 1000; height += 50) {
                await page.setViewportSize({ width: 1280, height });
                await settled(page);
                const facts = await measure(page, PAGES.chats.content);
                manifest.sweep.push([height, facts.pins?.shown ?? 0]);
            }
            const problems = [...sweepProblems(manifest.sweep), ...networkProblems(errors, blocked)];
            console.log(`pins by height: ${manifest.sweep.map(([h, n]) => `${h}:${n}`).join(" ")}`);
            record("sweep 400-1000", { counts: manifest.sweep }, problems);
        } finally {
            await context.close();
        }
    } finally {
        await browser.close();
        server.close();
    }
    fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");
    const failed = Object.keys(manifest.problems).length;
    console.log(
        `${Object.keys(manifest.shots).length - 1} shots in ${path.relative(process.cwd(), dir)}; ${failed} with problems`,
    );
    if (failed) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
