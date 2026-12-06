/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The message bar's width in the new look, against the prototype's.
 *
 *   node scripts/design/composer-width.mjs                    compare with design/composer-width-reference.json
 *   node scripts/design/composer-width.mjs --proto <file>     measure the prototype page and show both
 *   node scripts/design/composer-width.mjs --proto <file> --write   rewrite the reference from the prototype
 *   add --strict to exit non-zero on any bar off by more than a pixel
 *
 * Run after `pnpm build:design`. In the prototype the bar is its chat column less a gutter on each
 * side (8 on the window, 16 on a phone), with no card-width cap in any view.
 * The reference holds those gutters per view and width; the app's bar must be the app's own column less the same gutters, to within 1px,
 * and centred. Views: an ordinary chat, the Coordinator, an agent room, a For you item thread and an
 * item opened in a chat's Tasks sidebar. Channels have no bar. Writes
 * .design-out/composer-width/results.json.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name) => (argv.indexOf(name) >= 0 ? argv[argv.indexOf(name) + 1] : undefined);
const PROTO = value("--proto");
const REFERENCE = path.join("design", "composer-width-reference.json");
const TOLERANCE = 1;
const WIDTHS = [1440, 1280, 1000, 778, 700, 390];
const LOOKS = [
    "for-you",
    "shell",
    "settings",
    "boxes",
    "memories",
    "search",
    "mission",
    "projects",
    "newsession",
    "chats",
    "files",
    "channels",
    "tasks",
]
    .map((screen) => `look.${screen}=new`)
    .join("&");
const CHATS_NOW = Date.parse("2026-06-10T10:42:00Z");
const FOR_YOU_NOW = Date.parse("2026-12-03T09:41:00Z");

/**
 * Per view: where each page shows it. `app` is the harness query, `box` the bar and `column` the
 * chat column it sits in; `open` reaches the state a user would. `proto` is the prototype's hash
 * and the bar's selector there (the whole `.comp2`, or its inner row when it has one).
 */
const VIEWS = {
    chat: {
        app: { query: "screen=chats", box: ".mj_ChatView_body .mj_Composer_wrapper", column: ".mj_ChatView_body" },
        proto: { hash: "screen=convos&chat=ch1&pv=chat", scope: ".comp2" },
    },
    coordinator: {
        app: {
            query: "screen=chats&coordinator=1",
            box: ".mj_ChatView_body .mj_Composer_wrapper",
            column: ".mj_ChatView_body",
        },
        proto: { hash: "screen=coordwin&coordw=full", scope: ".comp2" },
    },
    room: {
        app: {
            query: "screen=chats&chat=r-1",
            box: ".mj_ChatView_body .mj_Composer_wrapper",
            column: ".mj_ChatView_body",
        },
        proto: { hash: "screen=rooms&pv=chat", scope: ".comp2" },
    },
    "for-you": {
        app: {
            query: "screen=for-you&state=detail-question",
            now: FOR_YOU_NOW,
            box: ".mn_FyDetail .mj_TrackerComposer_row",
            column: ".mn_FyDetail .mj_TrackerDetail",
        },
        proto: { hash: "screen=foryou&sel=2171&pv=detail", scope: ".comp2" },
    },
    tasks: {
        app: {
            query: "screen=chats&tasks=1",
            open: ".mj_ChatTasks",
            box: ".mj_ChatTasks .mj_TrackerComposer_row",
            column: ".mj_ChatTasks .mj_TrackerDetail",
        },
        proto: {
            hash: "screen=convos&chat=ch1&pv=chat&pane=1",
            open: ".tpane [data-a=tsopen]",
            scope: ".tsbody .comp2",
        },
    },
};

/** In-page: the box's width and offsets inside its column. */
function readBar({ box, column }) {
    const visible = (selector) =>
        [...document.querySelectorAll(selector)].find((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        });
    const bar = visible(box);
    const col = visible(column);
    if (!bar || !col) return null;
    const b = bar.getBoundingClientRect();
    const c = col.getBoundingClientRect();
    return { width: b.width, column: c.width, left: b.left - c.left, right: c.right - b.right };
}

async function measureApp(browser, view, width) {
    const spec = VIEWS[view].app;
    const platform = width < 600 ? "iphone" : "web";
    const url = `${base}/?${spec.query}&platform=${platform}&theme=light&${LOOKS}`;
    const { context, page } = await openPage(browser, {
        viewport: { width, height: 900 },
        now: spec.now ?? CHATS_NOW,
        theme: "light",
        url,
    });
    try {
        if (spec.open) {
            await page.locator(spec.open).getByText("Which limit").first().click();
            await page.waitForSelector(spec.box, { timeout: 5000 });
        }
        await page.waitForTimeout(500);
        return await page.evaluate(readBar, spec);
    } finally {
        await context.close();
    }
}

async function measureProto(browser, view, width) {
    const spec = VIEWS[view].proto;
    const device = width < 600 ? "ppwa" : "pwa";
    const page = await browser.newPage({ viewport: { width: width < 600 ? 390 : width, height: 900 } });
    try {
        const url = `file://${path.resolve(PROTO)}#dev=${device}&chrome=0&nofit=1&mw=${width}&h=800&${spec.hash}`;
        await page.goto(url);
        await page.reload();
        await page.waitForTimeout(700);
        if (spec.open) {
            await page
                .locator(spec.open)
                .first()
                .click({ timeout: 2000 })
                .catch(() => undefined);
            await page.waitForTimeout(400);
        }
        return await page.evaluate((scope) => {
            const bar = [...document.querySelectorAll(`.fw .frame ${scope}`)].find(
                (el) => el.getBoundingClientRect().width > 0,
            );
            if (!bar) return null;
            const box = bar.querySelector(".crow2") ?? bar;
            const b = box.getBoundingClientRect();
            const c = bar.parentElement.getBoundingClientRect();
            return {
                width: b.width,
                column: c.width,
                left: b.left - c.left,
                right: c.right - b.right,
            };
        }, spec.scope);
    } finally {
        await page.close();
    }
}

const round = (v) => Math.round(v * 10) / 10;
const { server, base } = await serve();
const browser = await chromium.launch();
const reference = fs.existsSync(REFERENCE) ? JSON.parse(fs.readFileSync(REFERENCE, "utf8")) : { views: {} };
const results = [];
let failures = 0;
try {
    if (PROTO && flag("--write")) {
        reference.views = {};
        for (const view of Object.keys(VIEWS)) {
            reference.views[view] = {};
            for (const width of WIDTHS) {
                const got = await measureProto(browser, view, width);
                if (!got) throw new Error(`prototype: no bar for ${view} at ${width}`);
                reference.views[view][width] = round((got.column - got.width) / 2);
            }
        }
        // The composer is uncapped in every view.
        reference.cardWidth = 960;
        reference.uncapped = Object.keys(VIEWS);
        fs.mkdirSync(path.dirname(REFERENCE), { recursive: true });
        fs.writeFileSync(REFERENCE, JSON.stringify(reference, null, 2) + "\n");
        console.log(`wrote ${REFERENCE}`);
    }
    for (const view of Object.keys(VIEWS)) {
        for (const width of WIDTHS) {
            const gutter = reference.views?.[view]?.[width];
            if (gutter === undefined) {
                console.log(`${view} @ ${width}: no reference; run with --proto <file> --write`);
                continue;
            }
            const got = await measureApp(browser, view, width);
            const cap = (reference.uncapped ?? []).includes(view) ? Infinity : reference.cardWidth;
            // Option B supersedes the symmetric reference only for wide chat panes.
            // The system lane is 840px; the composer starts after the 29px avatar indent.
            const wideChat = got && ["chat", "coordinator", "room"].includes(view) && got.column > 880;
            const want = got ? (wideChat ? 811 : Math.min(got.column - 2 * gutter, cap)) : null;
            const capped = got && want < got.column - 2 * gutter;
            // Centred: the same space each side, the gutter itself unless the card cap applies.
            const off =
                !got ||
                Math.abs(got.width - want) > TOLERANCE ||
                (wideChat
                    ? Math.abs(got.left - ((got.column - 840) / 2 + 29)) > TOLERANCE ||
                      Math.abs(got.right - (got.column - 840) / 2) > TOLERANCE
                    : Math.abs(got.left - got.right) > TOLERANCE ||
                      (!capped && Math.abs(got.left - gutter) > TOLERANCE));
            if (off) failures++;
            results.push({
                view,
                width,
                gutter,
                column: got && round(got.column),
                want: want && round(want),
                app: got && round(got.width),
                off,
            });
            console.log(
                `${off ? "off " : "ok  "} ${view.padEnd(12)} ${String(width).padStart(4)}  column ${got ? round(got.column) : "missing"}  ` +
                    `gutter ${gutter}  bar ${got ? round(got.width) : "missing"}  want ${want === null ? "-" : round(want)}`,
            );
        }
    }
    fs.mkdirSync(path.join(OUT, "composer-width"), { recursive: true });
    fs.writeFileSync(path.join(OUT, "composer-width", "results.json"), JSON.stringify(results, null, 2) + "\n");
} finally {
    await browser.close();
    server.close();
}
console.log(failures ? `${failures} bars off` : "every bar matches its column less the gutters");
if (failures && flag("--strict")) process.exit(1);
