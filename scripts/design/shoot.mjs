/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Design harness driver. Renders each screen state the design repo has frames for, from the
 * design fixtures, at the frame sizes, in light and dark, and saves one PNG per frame under the
 * frame's own name, so the design repo's contact-sheet tool can put them side by side.
 *
 *   node scripts/design/shoot.mjs [--platforms iphone,web] [--look current|new] [--screen for-you]
 *
 * Needs `pnpm build:design` first. Output: .design-out/<look>/<screen>/<state>--<platform>--<theme>.png,
 * a manifest.json beside them, and a row check against each fixture's expected rows.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { DESIGN, OUT, ensureDesign, openPage, readJson, serve, viewports } from "./lib.mjs";

const args = Object.fromEntries(
    process.argv
        .slice(2)
        .join(" ")
        .split(/\s*--/)
        .filter(Boolean)
        .map((a) => a.split(/[\s=]+/)),
);
const look = args.look ?? "current";
const screen = args.screen ?? "for-you";
// The web app is shot at the iPhone width (the phone browser) and the web width. Mac frames are
// the native Mac app's; pass --platforms iphone,mac,web to shoot them too (same 1280 viewport).
const platforms = (args.platforms ?? "iphone,web").split(",");

const TAB_LABEL = { "needs-you": "Needs you", "all-open": "All open", done: "Done", spare: "Spare allowance" };

/** Where each look draws the parts the driver touches. */
export const SELECTORS = {
    current: {
        search: '[data-testid="for-you-search"]',
        row: ".mj_TrackerList .mj_TrackerItemRow",
        title: ".mj_TrackerList .mj_TrackerItemRow_title",
        titleNoise: ".mj_TrackerItemRow_num",
    },
    new: {
        search: ".mn_FySearch input",
        row: ".mn_FyRows .mn_FyRow",
        title: ".mn_FyRows .mn_FyRow_title",
        titleNoise: null,
    },
};
const SEL = SELECTORS[look];

/** Puts the page into the fixture's state the way a user would: tab, search, row menu. */
export async function drive(page, st, lookUsed = look) {
    const SEL = SELECTORS[lookUsed];
    if (st.tab && st.tab !== "needs-you") {
        // The new look's tabs carry their count after the label ("Done 24").
        const name = new RegExp(`^${TAB_LABEL[st.tab]}\\b(?:\\s*\\d+)?$`);
        const tab = page.getByRole("tab", { name }).first();
        if (lookUsed === "new") {
            const more = page.getByRole("button", { name: /^More For you lists/ });
            await tab.or(more).first().waitFor();
            if (!(await tab.isVisible())) {
                await more.click();
                await page.getByRole("menu", { name: "More For you lists" }).getByRole("menuitem", { name }).click();
            } else {
                await tab.click();
            }
        } else {
            await tab.click();
        }
    }
    if (st.query) {
        // At phone width the new look hides the field behind a glass toggle in the header.
        if (lookUsed === "new" && !(await page.locator(SEL.search).first().isVisible())) {
            await page.locator(".mn_FySearchToggle").first().click();
        }
        await page.locator(SEL.search).first().fill(st.query);
        // The list follows a deferred copy of the query: wait until it shows the fixture's rows.
        const want = st.expect?.rows?.length ?? 0;
        await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length === n, [SEL.row, want]);
        // Shown filled, not focused: the focus ring is not part of the frame, and it is the one
        // part of the field that rendered differently between runs.
        await page.locator(SEL.search).first().blur();
    }
    if (st.state === "row-menu") {
        // The new look's rows carry data-num: open the menu on the fixture's row.
        const row =
            lookUsed === "new" && st.menu
                ? page.locator(`${SEL.row}[data-num="${st.menu.row_id}"]`)
                : page.locator(SEL.row);
        await row.first().click({ button: "right" });
    }
    await page.mouse.move(0, 0);
    // Settled: the DOM is unchanged across two frames.
    await page.waitForFunction(
        () =>
            new Promise((resolve) => {
                const before = document.body.innerHTML;
                requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.body.innerHTML === before)));
            }),
    );
}

/** The rendered row titles, in order. */
async function rowTitles(page) {
    return page.$$eval(
        SEL.title,
        (els, noise) =>
            els.map((el) => {
                const clone = el.cloneNode(true);
                if (noise) clone.querySelectorAll(noise).forEach((n) => n.remove());
                return clone.textContent.trim();
            }),
        SEL.titleNoise,
    );
}

/** Each expected title must show, in the fixture's order. Returns a list of problems. */
export function checkRows(expected, got) {
    const problems = [];
    let at = 0;
    for (const row of expected) {
        const i = got.indexOf(row.title, at);
        if (i < 0) problems.push(`row ${row.id} "${row.title}" not shown${got.includes(row.title) ? " in order" : ""}`);
        else at = i + 1;
    }
    return problems;
}

async function main() {
    const sha = ensureDesign();
    const frames = readJson(path.join(DESIGN, "frames", "frames.json")).frames;
    const sizes = viewports();
    const dir = path.join(OUT, look, screen);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const { server, base } = await serve();
    const browser = await chromium.launch();
    const manifest = { design_commit: sha, look, screen, shots: {}, row_check: {} };
    let failed = 0;
    try {
        for (const [key, f] of Object.entries(frames).sort()) {
            if (f.screen !== screen || !platforms.includes(f.platform)) continue;
            const st = readJson(path.join(DESIGN, "fixtures", screen, `state-${f.state}.json`));
            const url = `${base}/?screen=${screen}&state=${f.state}&theme=${f.theme}&platform=${f.platform}&look=${look}&look.for-you=${look}`;
            const { context, page, errors } = await openPage(browser, {
                viewport: sizes[f.platform],
                now: st.clock.now,
                theme: f.theme,
                url,
            });
            try {
                await drive(page, st);
                // The question's CSV excerpt arrives through a lazy card and a blob read.
                if (look === "new" && screen === "for-you" && f.state === "detail-question")
                    await page.locator(".mn_FyDetail .mn_FileCardExcerpt table").waitFor();
                const name = path.basename(key);
                await page.screenshot({ path: path.join(dir, name), animations: "disabled", caret: "hide" });
                // The current look shows the list or one item, never both, so its detail states
                // have no rows to check.
                const listShown = !(look === "current" && f.state.startsWith("detail"));
                const problems = st.expect?.rows && listShown ? checkRows(st.expect.rows, await rowTitles(page)) : [];
                manifest.shots[name] = { state: f.state, platform: f.platform, theme: f.theme, ...sizes[f.platform] };
                if (problems.length || errors.length) {
                    manifest.row_check[name] = [...problems, ...errors.map((e) => `page error: ${e}`)];
                    failed++;
                }
                console.log(`${name}${problems.length ? `  ${problems.length} row problem(s)` : ""}`);
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
        server.close();
    }
    fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");
    const n = Object.keys(manifest.shots).length;
    console.log(`${n} shots in ${path.relative(process.cwd(), dir)}; ${failed} with row problems`);
    for (const [name, p] of Object.entries(manifest.row_check)) console.log(`  ${name}: ${p.join("; ")}`);
    if (n === 0) throw new Error("no frames matched: check --screen and --platforms");
    // Row problems are reported, not fatal, until the new look lands: the current look shows
    // fewer rows per screen than the frames. MATRON_DESIGN_STRICT_ROWS=1 makes them fatal.
    if (failed && process.env.MATRON_DESIGN_STRICT_ROWS === "1") process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
