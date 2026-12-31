/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* global getComputedStyle */

/*
 * "Shared with you" on Projects: the Owner · Editor · Viewer · All switch, the shares grouped by
 * person, the sidebar group and the shared project page, at 1440, 900 and 390 in both themes,
 * from the harness's made-up shares (`&shared=1`, and `&shared=legacy` for an older journal).
 *
 *   node scripts/design/shared-projects.mjs            after `pnpm build:design`
 *
 * Everything shared must be built from the parts the Projects screens already use. It fails when:
 *   - the switch is not the Tiles | List control (class, height, type, radius, colours), or one of
 *     its four segments is clipped or leaves the pane;
 *   - a shared tile differs from the week's own tile (size, art, title, meta line and marks type);
 *   - a person's header differs from the week's header (title and range type);
 *   - a sidebar person row differs from a week's project row (height, type, count);
 *   - anything shared wears a class the Owner page does not already use (bar `mn_PxRoles`, the
 *     switch's hook), or a font size the Owner page does not;
 *   - the page overflows sideways, or logs an error;
 *   - an older journal's shares show tiles, or lose their Editor/Viewer tags;
 *   - an item on a shared mission does not open, overflows sideways, gives a Viewer a message bar or
 *     a menu, or (on a phone) has a control that takes taps on less than 44 by 44, in any of its
 *     states: menu, loading, failed, ended, and with files that fail.
 * Writes screenshots to .design-out/shared-projects/.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const NOW = Date.parse("2026-06-10T10:42:00Z");
const output = path.join(OUT, "shared-projects");
const WIDTHS = [
    { width: 1440, platform: "web", height: 900 },
    { width: 900, platform: "web", height: 900 },
    { width: 390, platform: "iphone", height: 844 },
];
/** Hooks the new parts carry without any style of their own beyond the phone layout rule. */
const HOOKS = new Set(["mn_PxRoles"]);
/** Borrowed from the mission page: its state tag reads Editor or Viewer. */
const BORROWED = new Set(["mn_StateTag"]);

const failures = [];
const check = (ok, message) => {
    if (!ok) failures.push(message);
};

/** Computed metrics of the first element matching `selector`. */
function metrics(page, selector) {
    return page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
            width: Math.round(r.width),
            height: Math.round(r.height),
            fontSize: s.fontSize,
            fontWeight: s.fontWeight,
            lineHeight: s.lineHeight,
            color: s.color,
            background: s.backgroundColor,
            radius: s.borderTopLeftRadius,
            borderColor: s.borderTopColor,
        };
    }, selector);
}

function same(a, b, keys, label) {
    check(a && b, `${label}: part missing (${a ? "" : "shared"}${!a && !b ? " and " : ""}${b ? "" : "own"})`);
    if (!a || !b) return;
    for (const key of keys) {
        const close = typeof a[key] === "number" ? Math.abs(a[key] - b[key]) <= 1 : a[key] === b[key];
        check(close, `${label}: ${key} ${a[key]} vs ${b[key]}`);
    }
}

/** Every class name and font size in the elements matching `selector`. */
function inventory(page, selector) {
    return page.evaluate((sel) => {
        const classes = new Set();
        const sizes = new Set();
        for (const root of document.querySelectorAll(sel)) {
            for (const el of [root, ...root.querySelectorAll("*")]) {
                for (const name of el.classList) classes.add(name);
                if (el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
                    sizes.add(getComputedStyle(el).fontSize);
            }
        }
        return { classes: [...classes], sizes: [...sizes] };
    }, selector);
}

/** The controls inside `selector` that do not take a tap 22 to every side of their middle (to the whole pixel). */
function smallTargets(page, selector) {
    return page.evaluate(async (sel) => {
        const small = [];
        for (const el of document.querySelectorAll(`${sel} button, ${sel} textarea`)) {
            el.scrollIntoView({ block: "center" });
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
            const reach = 21;
            const missed = [
                [-reach, 0],
                [reach, 0],
                [0, -reach],
                [0, reach],
            ].filter(([dx, dy]) => {
                const hit = document.elementFromPoint(x + dx, y + dy);
                return !(hit && (el.contains(hit) || hit.closest("label")?.contains(el)));
            });
            if (missed.length)
                small.push(
                    `${el.getAttribute("aria-label") ?? el.textContent.trim()} ${Math.round(r.width)}x${Math.round(r.height)} (${missed.join(" / ")})`,
                );
        }
        return small;
    }, selector);
}

const ITEMS = {
    editor: {
        role: "Editor",
        project: "Mobile app",
        mission: "Onboarding redesign",
        item: "Redraw the welcome screen",
    },
    viewer: { role: "Viewer", mission: "Brand colours", item: "Pick the accent colour" },
};

/** Opens an item on a shared mission, by the taps a person makes. */
async function openItem(page, { role, project, mission, item }) {
    await page.locator(".mn_PxRoles").waitFor();
    await clickTab(page, role);
    for (const name of [project, mission])
        if (name)
            await page
                .locator("main button:visible, .mn_PxMain button:visible, .mn_PjBody button:visible", { hasText: name })
                .first()
                .click();
    await clickTab(page, "Board");
    await page.locator("button:visible", { hasText: item }).first().click();
    await page.locator(".mn_SharedItem").waitFor();
    await page.waitForTimeout(400);
}

async function clickTab(page, label) {
    await page.getByRole("tab", { name: label, exact: true }).click();
    await page.waitForTimeout(150);
}

fs.mkdirSync(output, { recursive: true });
const browser = await chromium.launch();
const { server, base } = await serve();
try {
    for (const { width, platform, height } of WIDTHS) {
        for (const theme of ["light", "dark"]) {
            const key = `${width}-${theme}`;
            const phone = width === 390;
            const url = `${base}/?screen=projects&shared=1&theme=${theme}&platform=${platform}&look.shell=new&look.projects=new&look.mission=new`;
            const { context, page, errors } = await openPage(browser, {
                viewport: { width, height },
                now: NOW,
                theme,
                url,
            });
            await page.locator(".mn_PxRoles").waitFor();
            await page.locator(".mn_PxMain .mn_PxCard").first().waitFor();

            // Owner: the user's own week, and what it already uses.
            const own = await inventory(page, ".mn_PxMain");
            const ownCard = await metrics(page, ".mn_PxMain .mn_PxGrid > .mn_PxCard");
            const ownArt = await metrics(page, ".mn_PxMain .mn_PxGrid > .mn_PxCard .mn_PxArt");
            const ownTitle = await metrics(page, ".mn_PxMain .mn_PxGrid > .mn_PxCard .mn_PxCard_title");
            const ownMeta = await metrics(page, ".mn_PxMain .mn_PxGrid > .mn_PxCard .mn_PxCard_project");
            const ownText = await metrics(page, ".mn_PxMain .mn_PxGrid > .mn_PxCard .mn_PxCard_text");
            const ownMark = await metrics(page, ".mn_PxMain .mn_PxGrid > .mn_PxCard .mn_PxMark_you");
            const ownHeadTitle = await metrics(page, ".mn_PxMain .mn_PxHead .mn_PageTitle");
            const ownRange = await metrics(page, ".mn_PxMain .mn_PxHead .mn_PxHead_range");
            const ownSideRow = phone ? null : await metrics(page, ".mn_PxWeek_projects .mn_PxSideProject");
            const ownSideTitle = phone ? null : await metrics(page, ".mn_PxWeek_projects .mn_PxSideProject_title");
            const ownSideNeed = phone ? null : await metrics(page, ".mn_PxWeek_projects .mn_PxSideProject_need");
            check(
                !(await page.locator(".mn_PxMain .mn_PxCard_project", { hasText: "Shared by" }).count()),
                `${key}: Owner shows shares`,
            );
            // ...and All projects in List, for the list rows, sections and (on a phone) a page title.
            if (phone) await page.getByRole("button", { name: "Choose a page" }).click();
            await page
                .locator(phone ? ".mn_PxSheet .mn_PxNav" : ".mn_PxSide .mn_PxNav")
                .filter({ hasText: "All projects" })
                .click();
            await page.getByRole("tab", { name: "List" }).click();
            await page.locator(".mn_PxMain .mn_PxFlat").first().waitFor();
            const directory = await inventory(page, ".mn_PxMain");
            for (const name of directory.classes) own.classes.push(name);
            for (const size of directory.sizes) own.sizes.push(size);
            const pageTitle = ownHeadTitle ?? (await metrics(page, ".mn_PxMain .mn_PxHead .mn_PageTitle"));
            await page.getByRole("tab", { name: "Tiles" }).click();
            if (phone) await page.getByRole("button", { name: "Choose a page" }).click();
            await page
                .locator(phone ? ".mn_PxSheet .mn_PxNav" : ".mn_PxWeek_row .mn_PxNav")
                .filter({ hasText: "This week" })
                .click();
            await page.locator(".mn_PxRoles").waitFor();

            // The switch is the Tiles | List control, and its four segments fit.
            const roles = await page.evaluate(() => {
                const seg = document.querySelector(".mn_PxRoles");
                const pane = document.querySelector(".mn_PxMain").getBoundingClientRect();
                const r = seg.getBoundingClientRect();
                return {
                    seg: seg.classList.contains("mn_Seg"),
                    labels: [...seg.children].map((b) => b.textContent),
                    inside: r.left >= pane.left - 0.5 && r.right <= pane.right + 0.5,
                    clipped: [...seg.children]
                        .filter((b) => b.scrollWidth > b.clientWidth + 1)
                        .map((b) => b.textContent),
                };
            });
            check(roles.seg, `${key}: the switch is not .mn_Seg`);
            check(roles.labels.join(" ") === "Owner Editor Viewer All", `${key}: segments ${roles.labels}`);
            check(roles.inside, `${key}: the switch leaves the pane`);
            check(roles.clipped.length === 0, `${key}: clipped segments ${roles.clipped}`);
            if (!phone) {
                same(
                    await metrics(page, ".mn_PxRoles"),
                    await metrics(page, ".mn_PxHead > .mn_Seg:not(.mn_PxRoles)"),
                    ["height", "radius", "background"],
                    `${key}: switch vs Tiles | List`,
                );
                same(
                    await metrics(page, ".mn_PxRoles .mn_Seg_item_on"),
                    await metrics(page, ".mn_PxHead > .mn_Seg:not(.mn_PxRoles) .mn_Seg_item_on"),
                    ["height", "fontSize", "fontWeight", "color", "background", "radius"],
                    `${key}: on segment`,
                );
            }

            // Editor: people under week-style headers, the owners' tiles as the week's own.
            await clickTab(page, "Editor");
            await page.locator("[data-shared-person]").first().waitFor();
            const people = await page.locator("[data-shared-person] > .mn_PxHead .mn_PageTitle").allTextContents();
            check(people.join(",") === "Priya,Sam,Carol", `${key}: Editor people ${people}`);
            same(
                await metrics(page, "[data-shared-person] > .mn_PxHead .mn_PageTitle"),
                pageTitle,
                ["fontSize", "fontWeight", "color"],
                `${key}: person header`,
            );
            same(
                await metrics(page, "[data-shared-person] > .mn_PxHead .mn_PxHead_range"),
                ownRange,
                ["fontSize", "fontWeight", "color"],
                `${key}: person line`,
            );
            const tile = "[data-shared-person] .mn_PxGrid > .mn_PxCard";
            same(await metrics(page, tile), ownCard, ["width", "radius", "background", "borderColor"], `${key}: tile`);
            same(await metrics(page, `${tile} .mn_PxArt`), ownArt, ["width", "height"], `${key}: tile art`);
            same(
                await metrics(page, `${tile} .mn_PxCard_title`),
                ownTitle,
                ["fontSize", "fontWeight", "lineHeight", "color"],
                `${key}: tile title`,
            );
            same(
                await metrics(page, `${tile} .mn_PxCard_project`),
                ownMeta,
                ["fontSize", "color"],
                `${key}: Shared by`,
            );
            same(
                await metrics(page, `${tile} .mn_PxCard_text`),
                ownText,
                ["fontSize", "lineHeight"],
                `${key}: sentence`,
            );
            same(await metrics(page, `${tile} .mn_PxMark_you`), ownMark, ["fontSize", "color"], `${key}: for you`);
            await page.screenshot({ path: path.join(output, `editor-${key}.png`) });
            const editor = await inventory(page, "[data-shared-person], [data-shared-finished], .mn_PxHead");

            await clickTab(page, "Viewer");
            await page.locator("[data-shared-person='dana@example.com'] .mn_StateTag").waitFor();
            const viewer = await inventory(page, "[data-shared-person], [data-shared-finished]");
            await page.screenshot({ path: path.join(output, `viewer-${key}.png`) });

            // All: the owners' tiles among the week's own.
            await clickTab(page, "All");
            const mixed = await page
                .locator(".mn_PxMain .mn_PxGrid > .mn_PxCard")
                .evaluateAll((cards) => cards.slice(0, 4).map((c) => c.textContent.includes("Shared by")));
            check(mixed.join() === "false,true,false,true", `${key}: All mix ${mixed}`);
            await page.screenshot({ path: path.join(output, `all-${key}.png`) });

            // The sidebar group: rows the same as a week's project rows.
            let side = { classes: [], sizes: [] };
            if (!phone) {
                const group = "[data-shared-group] .mn_PxWeek_projects .mn_PxSideProject";
                same(await metrics(page, group), ownSideRow, ["height", "fontSize", "radius"], `${key}: side row`);
                same(
                    await metrics(page, `${group} .mn_PxSideProject_title`),
                    ownSideTitle,
                    ["fontSize", "fontWeight", "color"],
                    `${key}: side title`,
                );
                same(
                    await metrics(page, `${group} .mn_PxSideProject_need`),
                    ownSideNeed,
                    ["fontSize", "fontWeight", "color"],
                    `${key}: side count`,
                );
                side = await inventory(page, "[data-shared-group]");
                await page.locator(".mn_PxSide .mn_PxSideProject", { hasText: "Sam" }).click();
                check(
                    (await page.locator(".mn_PxMain > .mn_PxHead .mn_PageTitle").allTextContents()).includes(
                        "Shared by Sam",
                    ),
                    `${key}: a person opens All filtered to them`,
                );
                await page.screenshot({ path: path.join(output, `person-${key}.png`) });
            }

            // The shared project page is the Missions drill-down.
            await clickTab(page, "Viewer");
            await page.locator(".mn_PxCard", { hasText: "Infra" }).click();
            await page.locator(".mn_PjBody[data-project-view=missions] [data-mission-state=open]").waitFor();
            const project = await inventory(page, ".mn_PjBody");
            await page.screenshot({ path: path.join(output, `project-${key}.png`) });

            // Nothing new: every class and font size is one the screens already use.
            const known = new Set([...own.classes, ...HOOKS, ...BORROWED]);
            const projectKnown = new Set(["mn_PjBody", "mn_PageTitle", "mn_PjSentence", "mn_PjLabel", "mn_StateTag"]);
            for (const [part, found] of Object.entries({ editor, viewer, side })) {
                const extra = found.classes.filter(
                    (name) => !known.has(name) && !/^mn_Px(Side|Week|Disc|Nav)/.test(name),
                );
                check(extra.length === 0, `${key}: ${part} uses new classes ${extra}`);
            }
            check(
                project.classes.every((name) => projectKnown.has(name)),
                `${key}: project page classes ${project.classes}`,
            );
            const sizes = new Set(own.sizes);
            const odd = [...editor.sizes, ...viewer.sizes, ...side.sizes].filter((size) => !sizes.has(size));
            check(odd.length === 0, `${key}: font sizes not on the Owner pages: ${odd}`);

            const overflow = await page.evaluate(
                () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
            );
            check(!overflow, `${key}: the page overflows sideways`);
            check(!errors?.length, `${key}: page errors ${errors?.join("; ")}`);
            await context.close();
        }
    }

    // An item on a shared mission, and each way it can read.
    const states = [
        ["editor", ITEMS.editor, "", ".mn_SharedItem textarea"],
        ["viewer", ITEMS.viewer, "", ".mn_SharedItem >> text=Teal reads well"],
        ["menu", ITEMS.editor, "", ".mn_SharedItem .mj_TrackerMenu_item"],
        ["loading", ITEMS.editor, "&shareditem=slow", ".mn_SharedItem [role=status]"],
        ["failed", ITEMS.editor, "&shareditem=error", ".mn_SharedItem button >> text=Retry"],
        ["ended", ITEMS.editor, "&shareditem=gone", ".mn_SharedGone"],
        [
            "files-failed",
            ITEMS.editor,
            "&sharedfile=error",
            ".mn_SharedItem .mj_TrackerImage_failed button >> text=Retry",
        ],
        ["files-gone", ITEMS.editor, "&sharedfile=gone", ".mn_SharedItem .mj_TrackerImage_failed"],
    ];
    for (const { width, platform, height } of WIDTHS)
        for (const theme of ["light", "dark"])
            for (const [state, where, extra, expected] of states) {
                const key = `item-${state}-${width}-${theme}`;
                const { context, page, errors } = await openPage(browser, {
                    viewport: { width, height },
                    now: NOW,
                    theme,
                    url: `${base}/?screen=projects&shared=1${extra}&theme=${theme}&platform=${platform}&look.shell=new&look.projects=new&look.mission=new&look.tasks=new`,
                });
                await openItem(page, where);
                if (state === "menu") await page.getByLabel("Item actions").click();
                check(await page.locator(expected).first().isVisible(), `${key}: missing ${expected}`);
                if (state === "viewer")
                    check(
                        !(await page
                            .locator(".mn_SharedItem textarea, .mn_SharedItem [aria-label='Item actions']")
                            .count()),
                        `${key}: a Viewer gets a message bar or a menu`,
                    );
                await page.screenshot({ path: path.join(output, `${key}.png`) });
                if (width === 390) {
                    check(
                        !(await page.locator(".mn_SharedItem .mj_TrackerBack_text").isVisible()),
                        `${key}: the round back button has words in it`,
                    );
                    const root = state === "menu" ? ".mn_SharedItem .mj_TrackerMenu" : ".mn_SharedItem";
                    const small = await smallTargets(page, root);
                    check(!small.length, `${key}: touch targets under 44: ${small.join("; ")}`);
                }
                check(
                    !(await page.evaluate(
                        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
                    )),
                    `${key}: the page overflows sideways`,
                );
                check(!errors?.length, `${key}: page errors ${errors?.join("; ")}`);
                await context.close();
            }

    // An older journal: no tiles, people and tags kept.
    const { context, page } = await openPage(browser, {
        viewport: { width: 1440, height: 900 },
        now: NOW,
        theme: "light",
        url: `${base}/?screen=projects&shared=legacy&theme=light&platform=web&look.shell=new&look.projects=new&look.mission=new`,
    });
    await page.locator(".mn_PxRoles").waitFor();
    await clickTab(page, "Editor");
    await page.locator("[data-shared-person]").first().waitFor();
    check((await page.locator("[data-shared-person] .mn_PxCard").count()) === 0, "legacy: shows tiles");
    const tags = await page.locator("[data-shared-person] .mn_StateTag").allTextContents();
    check(tags.length === 4 && tags.every((t) => t === "Editor"), `legacy: tags ${tags}`);
    await page.screenshot({ path: path.join(output, "legacy-1440-light.png") });
    await context.close();
} finally {
    await browser.close();
    server.close();
}

if (failures.length) {
    console.error(`shared-projects: ${failures.length} failure(s)`);
    for (const failure of failures) console.error(`  ${failure}`);
    process.exit(1);
}
console.log(`shared-projects: ok (${output})`);
