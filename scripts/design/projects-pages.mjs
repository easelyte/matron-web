/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* global getComputedStyle */

/*
 * The Projects page, the project page and the mission page in the new look, measured against the
 * prototype's pages.
 *
 *   node scripts/design/projects-pages.mjs                    compare with design/projects-pages-reference.json
 *   node scripts/design/projects-pages.mjs --proto <file>     also measure the prototype page
 *   node scripts/design/projects-pages.mjs --proto <file> --write   rewrite the reference from the prototype
 *   add --strict to exit non-zero on any measure off by more than its tolerance, except the
 *   known differences in ACCEPTED
 *   add --screen <projects|project|mission|summary> to run one screen
 *
 * Run after `pnpm build:design`. Each measure is read from layout boxes and computed styles of
 * the same part of the page on both sides (the selectors below), per screen, at four widths (web
 * 1280, 1000 and 700, iPhone 390) in the light theme and, for colours only, in the dark theme.
 * Lengths are CSS pixels; offsets are relative to the page pane's left and right edges (the side
 * column's own to the column). The prototype takes its web widths from `mw=`; below 778 it stacks
 * the list and the page, so the page is opened ("detail"). It cannot go below 600 as a web
 * window, so 390 is its phone frame. The tracker header bar, the nav rail and the phone tab bar
 * are not parts here.
 *
 * A part found on one side only is reported as missing. The reference holds only
 * numbers, so it can be committed; the prototype is not needed to run the comparison.
 * Writes .design-out/projects-pages/<screen>--<platform>.json, the report, and the full diff to
 * .superpowers/mp-diff.txt.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";
import { compareMeasures, readParts } from "./parts-lib.mjs";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name) => (argv.indexOf(name) >= 0 ? argv[argv.indexOf(name) + 1] : undefined);
const PROTO = value("--proto");
const ONLY = value("--screen");
const REFERENCE = path.join("design", "projects-pages-reference.json");
const DIFF_FILE = path.join(".superpowers", "mp-diff.txt");
const NOW = Date.parse("2026-06-10T10:42:00Z");
const PROJECT_NOW = Date.parse("2026-11-11T10:42:00Z");

/** The prototype's screen key for each page. */
export const SCREENS = { projects: "weeks", mission: "mission" };

const web = (width) => ({ viewport: { width, height: 860 }, app: "web", proto: "web", width });
const iphone = { viewport: { width: 390, height: 844 }, app: "iphone", proto: "phone" };
export const PLATFORMS = {
    web: web(1280),
    "web-1000": web(1000),
    "web-700": web(700),
    iphone,
    /** Dark theme: colours only, at every width. */
    "web-dark": { ...web(1280), theme: "dark", colours: true },
    "web-1000-dark": { ...web(1000), theme: "dark", colours: true },
    "web-700-dark": { ...web(700), theme: "dark", colours: true },
    "iphone-dark": { ...iphone, theme: "dark", colours: true },
};

/** The same part of the page on each side. `null` means that side has no such part. */
export const PARTS = {
    pane: { app: ".mn_PxMain, .mn_PageHost", proto: "section.det", protoPhone: ".frame .scr, .frame" },
    // Page head
    // Document-wide: on a phone the title and Back sit in the bar above the page body.
    pageTitle: {
        app: ".mn_PageTitle",
        proto: ".phd h2, .dtitle",
        protoPhone: ".nav .ttl",
        scope: "document",
    },
    range: { app: ".mn_PxHead_range", proto: ".phd .lo" },
    lede: { app: ".mn_PxLede", proto: ".r27lede" },
    back: { app: ".mn_Back", proto: ".stkbar .stkback, .nav .back", scope: "document" },
    newMission: { app: ".mn_PageHead .mn_PillButton", proto: ".dh2 button.b" },
    headIcon: { app: ".mn_PageHead .mn_IconButton", proto: ".dh2 .ib" },
    // The project breadcrumb above the mission title (document-wide: on a phone it sits in the bar)
    crumb: { app: ".mn_MissionCrumb", proto: ".mcrumb", scope: "document" },
    needPill: { app: ".mn_PageHead .mn_NeedPill", proto: ".dtitle .pill-n", protoPhone: ".pg2 .pill-n" },
    // The view switch (Tiles | List, Summary | Missions | Files), not Owner · Editor · Viewer · All above it.
    seg: {
        app: ".mn_PxHead .mn_Seg:not(.mn_PxRoles), .mn_PageHead .mn_Seg, .mn_Page .mn_Seg",
        proto: ".seg2",
    },
    segOn: { app: ".mn_Seg:not(.mn_PxRoles) .mn_Seg_item_on", proto: ".seg2 > .on" },
    segOff: { app: ".mn_Seg:not(.mn_PxRoles) .mn_Seg_item:not(.mn_Seg_item_on)", proto: ".seg2 > button:not(.on)" },
    // Projects page body
    grid: { app: ".mn_PxGrid", proto: ".pgrid" },
    tile: { app: ".mn_PxCard", proto: ".pcard" },
    tileArt: { app: ".mn_PxArt", proto: ".pcard .art" },
    tileTitle: { app: ".mn_PxCard_title", proto: ".pcard .pcb b" },
    tileText: { app: ".mn_PxCard_text", proto: ".pcard .pcb p" },
    tileMarks: { app: ".mn_PxMarks", proto: ".pcard .pmarks" },
    tileMark: { app: ".mn_PxMark", proto: ".pcard .pmarks .mk" },
    tileMarkYou: { app: ".mn_PxMark_you", proto: ".pcard .mk.you" },
    tileMarkDone: { app: ".mn_PxMark_done", proto: ".pcard .mk.done" },
    tileMarkNext: { app: ".mn_PxMark_next", proto: ".pcard .mk.next" },
    also: { app: ".mn_PxAlso", proto: ".pmore" },
    // Cards on the project and mission pages, found by their label
    cardStatus: { app: ".mn_Card", proto: ".cardx", label: "^Status" },
    cardNeeds: { app: ".mn_Card", proto: ".cardx", label: "^Needs you" },
    cardChats: { app: ".mn_Card", proto: ".cardx", label: "^Chats" },
    cardMilestones: { app: ".mn_Card", proto: ".cardx", label: "^Milestones" },
    cardTasks: { app: ".mn_Card", proto: ".cardx", label: "^Open tasks" },
    cardLabel: { app: ".mn_Card_head", proto: ".cardx > h4" },
    cardLabelNeeds: { app: ".mn_Card_need > .mn_Card_head", proto: ".cardx.need > h4" },
    cardBy: { app: ".mn_Card_by", proto: ".cardx > h4 > span:last-child" },
    statusText: { app: ".mn_StatusCard .mn_Prose", proto: ".cardx > h4 + div" },
    // Rows inside the cards
    needRow: { app: ".mn_NeedRow", proto: ".nrow2" },
    needHead: { app: ".mn_NeedRow_head", proto: ".nrow2 .nh" },
    needTitle: { app: ".mn_NeedRow_title", proto: ".nrow2 .nt" },
    needAge: { app: ".mn_NeedRow_age", proto: ".nrow2 .nta" },
    needMore: { app: ".mn_Card_need > .mn_TextButton", proto: ".cardx.need > .bmore" },
    daySection: { app: ".mn_ChatsCard .mn_Section", proto: ".cardx > .sec" },
    chatRow: { app: ".mn_ConvoRow", proto: ".mrow3" },
    chatTitle: { app: ".mn_ConvoRow_title", proto: ".mrow3 b" },
    chatMeta: { app: ".mn_ConvoRow_meta", proto: ".mrow3 .mm" },
    milestoneRow: { app: ".mn_MilestoneRow", proto: ".ms2" },
    milestoneTitle: { app: ".mn_MilestoneRow_title", proto: ".ms2 b" },
    milestoneAge: { app: ".mn_MilestoneRow_age", proto: ".ms2 > span:last-child" },
    // The Open tasks card is the one with Move to project (a ghost button); chats rows are .mini too.
    miniRow: { app: ".mn_MiniRow", proto: ".cardx:has(button.b.g) > .mini" },
    // The Projects side column: the prototype keeps it beside every page
    side: { app: ".mn_PxSide", proto: ".pside", scope: "document" },
    sideTitle: { app: ".mn_PxSide_title", proto: ".pnavtop .ttl", scope: "document", origin: "side" },
    sideWeekRow: { app: ".mn_PxWeek_row", proto: ".pnav .pwrow", scope: "document", origin: "side" },
    sideWeekName: { app: ".mn_PxWeek_row .mn_PxNav", proto: ".pwrow .pn", scope: "document", origin: "side" },
    sideProject: { app: ".mn_PxSideProject", proto: ".pnav .pj", scope: "document", origin: "side" },
    sideProjectTitle: { app: ".mn_PxSideProject_title", proto: ".pnav .pj > span", scope: "document", origin: "side" },
    sideProjectNeed: { app: ".mn_PxSideProject_need", proto: ".pnav .pj em", scope: "document", origin: "side" },
    sideNav: {
        app: ".mn_PxNav:not(.mn_PxWeek_row .mn_PxNav):not(.mn_PxNav_more)",
        proto: ".pnav > .pn:not(.more)",
        appPhone: ".mn_PxFoot_row",
        protoPhone: ".pfoot .pfr",
        scope: "document",
        origin: "side",
    },
    sideNavCount: {
        app: ".mn_PxSide .mn_PxNav_count",
        proto: ".pnav > .pn em",
        appPhone: ".mn_PxFoot .mn_PxNav_count",
        protoPhone: ".pfoot .pfr em",
        scope: "document",
        origin: "side",
    },
    sideCaption: {
        app: ".mn_PxSide .mn_PxSide_caption",
        proto: ".pnav .pcap",
        appPhone: ".mn_PxFoot .mn_PxSide_caption",
        protoPhone: ".pfoot .pcap",
        scope: "document",
        origin: "side",
    },
    sideNavOn: { app: ".mn_PxNav_on", proto: ".pnav .pn.on", scope: "document", origin: "side" },
    sideMore: { app: ".mn_PxNav_more", proto: ".pnav .pn.more", scope: "document", origin: "side" },
    sideGap: { app: ".mn_PxSide_gap", proto: ".pnav .pgap", scope: "document", origin: "side" },
};

const TEXT = [
    ["fontSize", 0.5],
    ["fontWeight", 0],
    ["lineHeight", 1],
    ["colour", "colour"],
];
const BOX = [
    ["left", 1],
    ["right", 1],
    ["height", 1],
];
const CARD = [
    ["left", 1],
    ["right", 1],
    ["borderRadius", 1],
    ["paddingLeft", 1],
    ["paddingTop", 1],
    ["borderWidth", 0.5],
    // No gapAbove: cards are reordered by flex order and sit in column wrappers, so the previous
    // element in the DOM is not the card above on screen.
    ["background", "colour"],
    ["borderColour", "colour"],
];
const ROW = [...BOX, ["borderRadius", 1], ["paddingLeft", 1]];
const CHIP = [
    ["height", 1],
    ["fontSize", 0.5],
    ["fontWeight", 0],
    ["borderRadius", 1],
    ["background", "colour"],
    ["colour", "colour"],
];
const SMALL = [
    ["fontSize", 0.5],
    ["fontWeight", 0],
    ["colour", "colour"],
];
const LABEL = [
    ["left", 1],
    ["height", 1],
    ["fontSize", 0.5],
    ["fontWeight", 0],
    ["letterSpacing", 0.2],
    ["textTransform", 0],
    ["colour", "colour"],
];

/**
 * Known differences that --strict lets through, each with its reason: data the app does not have
 * yet, fixture text, and parts the build has beyond the design, kept by decision. A row matches by
 * screen, `part.measure`, and a platform pattern. Anything else off by more than its tolerance fails.
 */
export const ACCEPTED = [
    // Data the app does not have yet.
    { screen: "mission", measure: "needRow.height", platforms: /iphone/, why: "fixture titles wrap at 390" },
    { screen: "mission", measure: "miniRow.height", platforms: /iphone/, why: "fixture task title wraps at 390" },
    // Mock art and frame sizes in the prototype.
    {
        screen: "projects",
        measure: "tileArt.background",
        platforms: /./,
        why: "placeholder behind tiles without media",
    },
    {
        screen: "projects",
        measure: "tile.width",
        platforms: /./,
        why: "the app's pane is 12 wider than the design's frame",
    },
    { screen: "projects", measure: "tile.height", platforms: /./, why: "the project-name line on tiles (kept extra)" },
    // Extras kept by decision, and how the parts map.
    { screen: "mission", measure: "newMission", platforms: /^iphone/, why: "kept: a way to act" },
    { screen: "mission", measure: "headIcon", platforms: /^iphone/, why: "kept: a way to act" },
    { screen: "mission", measure: "seg.right", platforms: /^web/, why: "the menu kept right of the switch" },
    { screen: "mission", measure: "pageTitle.left", platforms: /^web/, why: "the design's title includes the number" },
    // Type roles (docs/design-tokens.md): text set smaller than the prototype by decision.
    { screen: "projects", measure: "lede.fontSize", platforms: /./, why: "type roles: body" },
    { screen: "projects", measure: "lede.lineHeight", platforms: /./, why: "type roles: body" },
    { screen: "projects", measure: "lede.height", platforms: /./, why: "type roles: body" },
    {
        screen: /^project-/,
        measure: "title.fontSize",
        platforms: /./,
        why: "type roles: page title on desktop, 15px on a phone",
    },
    {
        screen: /^project-/,
        measure: "title.fontWeight",
        platforms: /./,
        why: "type roles: page title on desktop, 15px on a phone",
    },
    {
        screen: /^project-/,
        measure: "title.lineHeight",
        platforms: /./,
        why: "type roles: page title on desktop, 15px on a phone",
    },
    {
        screen: "mission",
        measure: "pageTitle.fontSize",
        platforms: /^iphone/,
        why: "type roles: the phone's 15px title",
    },
    {
        screen: "mission",
        measure: "pageTitle.lineHeight",
        platforms: /^iphone/,
        why: "type roles: the phone's 15px title",
    },
    {
        screen: "project-summary",
        measure: "sentence.fontSize",
        platforms: /./,
        why: "type roles: 15px reading size on desktop, body on a phone",
    },
    {
        screen: "project-summary",
        measure: "sentence.lineHeight",
        platforms: /./,
        why: "type roles: 15px reading size on desktop, body on a phone",
    },
    {
        screen: "project-history",
        measure: "sentence.fontSize",
        platforms: /./,
        why: "type roles: 15px reading size on desktop, body on a phone",
    },
    {
        screen: "project-history",
        measure: "sentence.lineHeight",
        platforms: /./,
        why: "type roles: 15px reading size on desktop, body on a phone",
    },
    {
        screen: "project-summary",
        measure: "nextText.fontSize",
        platforms: /^iphone/,
        why: "type roles: body on a phone",
    },
    {
        screen: "project-summary",
        measure: "nextText.lineHeight",
        platforms: /^iphone/,
        why: "type roles: body on a phone",
    },
    {
        screen: "project-summary",
        measure: "needRow.fontSize",
        platforms: /^iphone/,
        why: "type roles: body on a phone",
    },
    {
        screen: "project-summary",
        measure: "needRow.lineHeight",
        platforms: /^iphone/,
        why: "type roles: body on a phone",
    },
    { screen: "project-summary", measure: "needRow.height", platforms: /^iphone/, why: "type roles: body on a phone" },
    { screen: "project-summary", measure: "link.fontSize", platforms: /^iphone/, why: "type roles: body on a phone" },
    { screen: "project-summary", measure: "link.lineHeight", platforms: /^iphone/, why: "type roles: body on a phone" },
    { screen: "project-summary", measure: "link.height", platforms: /^iphone/, why: "type roles: body on a phone" },
];

const accepted = (screen, platform, measure) =>
    ACCEPTED.find(
        (a) =>
            (a.screen instanceof RegExp ? a.screen.test(screen) : a.screen === screen) &&
            a.measure === measure &&
            a.platforms.test(platform),
    );

/** Measures per part: [name, tolerance or "colour"]. */
export const MEASURES = {
    pageTitle: [["left", 1], ...TEXT],
    range: [["left", 1], ...SMALL],
    lede: [["left", 1], ["height", 1], ...TEXT],
    back: [["fontSize", 0.5]],
    newMission: CHIP,
    headIcon: [
        ["width", 1],
        ["height", 1],
        ["borderRadius", 1],
        ["colour", "colour"],
    ],
    crumb: [["left", 1], ["height", 1], ...SMALL],
    needPill: [...CHIP, ["width", 3]],
    seg: [
        ["right", 1],
        ["height", 1],
        ["borderRadius", 1],
        ["background", "colour"],
        ["borderWidth", 0.5],
    ],
    segOn: [["width", 2], ["borderRadius", 1], ["background", "colour"], ...SMALL],
    segOff: SMALL,
    grid: [
        ["left", 1],
        ["right", 1],
        ["columns", 0],
        ["columnGap", 1],
        ["paddingLeft", 1],
    ],
    tile: [
        ["width", 2],
        ["height", 3],
        ["borderRadius", 1],
        ["borderWidth", 0.5],
        ["background", "colour"],
        ["borderColour", "colour"],
    ],
    tileArt: [
        ["height", 2],
        ["borderRadius", 1],
        ["background", "colour"],
    ],
    tileTitle: [["left", 1], ...TEXT],
    tileText: [["left", 1], ...TEXT],
    tileMarks: [
        ["height", 1],
        ["gapAbove", 1],
        ["columnGap", 1],
    ],
    tileMark: [["height", 1], ...SMALL],
    tileMarkYou: [["colour", "colour"]],
    tileMarkDone: [["colour", "colour"]],
    tileMarkNext: [["colour", "colour"]],
    also: [["left", 1], ["height", 1], ["paddingLeft", 1], ["paddingTop", 1], ...SMALL],
    cardStatus: CARD,
    cardNeeds: CARD,
    cardChats: CARD,
    cardMilestones: CARD,
    cardTasks: CARD,
    cardLabel: LABEL,
    cardLabelNeeds: LABEL,
    cardBy: [
        ["fontSize", 0.5],
        ["fontWeight", 0],
        ["colour", "colour"],
    ],
    statusText: [["left", 1], ...TEXT],
    needRow: ROW,
    needHead: [
        ["left", 1],
        ["height", 1],
        ["fontSize", 0.5],
        ["colour", "colour"],
    ],
    needTitle: [["left", 1], ...TEXT],
    needAge: SMALL,
    needMore: [["height", 1], ...SMALL],
    daySection: LABEL,
    chatRow: ROW,
    chatTitle: [["left", 1], ...TEXT],
    chatMeta: SMALL,
    milestoneRow: ROW,
    milestoneTitle: [["left", 1], ...TEXT],
    milestoneAge: SMALL,
    miniRow: ROW,
    side: [
        ["width", 1],
        ["background", "colour"],
        ["borderWidth", 0.5],
    ],
    sideTitle: [["left", 1], ["height", 1], ...TEXT],
    sideWeekRow: BOX,
    sideWeekName: [["left", 1], ["height", 1], ["borderRadius", 1], ...SMALL],
    sideProject: [...ROW, ["fontSize", 0.5], ["fontWeight", 0], ["colour", "colour"]],
    sideProjectTitle: [["left", 1], ...TEXT],
    sideProjectNeed: SMALL,
    sideNav: [...ROW, ["fontSize", 0.5], ["fontWeight", 0], ["colour", "colour"]],
    sideNavCount: [["right", 1], ["height", 1], ...TEXT],
    sideCaption: LABEL,
    sideNavOn: [["background", "colour"], ["borderRadius", 1], ...SMALL],
    sideMore: [["height", 1], ...SMALL],
    sideGap: [["height", 1]],
};

/** Measures read in the dark theme: the colours that must follow it. */
export const DARK_MEASURES = Object.fromEntries(
    Object.entries(MEASURES)
        .map(([part, list]) => [part, list.filter(([, tolerance]) => tolerance === "colour")])
        .filter(([, list]) => list.length),
);

const measuresFor = (platform) => (PLATFORMS[platform].colours ? DARK_MEASURES : MEASURES);

async function measure(browser, url, platform, side, screen) {
    const { viewport, theme = "light" } = PLATFORMS[platform];
    const { context, page } =
        side === "app"
            ? await openPage(browser, { viewport, now: NOW, theme, url })
            : await (async () => {
                  const context = await browser.newContext({ viewport, colorScheme: theme, reducedMotion: "reduce" });
                  const page = await context.newPage();
                  await page.goto(url);
                  return { context, page };
              })();
    await page.waitForTimeout(1200);
    // Under 600 the app opens straight on the week page, as the prototype's phone does. From 600 to
    // 777 it stacks the list and the page, as the prototype does: open the page from the list.
    if (side === "app" && screen === "projects" && viewport.width < 778) {
        if (viewport.width >= 600) await page.locator(".mn_PxWeek_row .mn_PxNav").first().click();
        await page.waitForSelector(".mn_PxMain .mn_PxHead", { state: "visible" });
    }
    // Below 778 the prototype stacks its list and page and opens on the list: show the page.
    if (side === "proto" && viewport.width < 778 && platform.startsWith("web")) {
        await page.evaluate(() => {
            // eslint-disable-next-line no-undef
            S.pv = "detail";
            // eslint-disable-next-line no-undef
            render();
        });
        await page.waitForTimeout(600);
    }
    const values = await page.evaluate(readParts, {
        parts: PARTS,
        measures: measuresFor(platform),
        side,
        phone: platform.startsWith("iphone"),
        origin: "pane",
    });
    await context.close();
    return values;
}

const table = (rows) => {
    const w = Math.max(...rows.map((r) => r.measure.length), 7);
    const p = Math.max(...rows.map((r) => String(r.prototype).length), 9);
    const line = (a, b, c, d) => `  ${a.padEnd(w)}  ${String(b).padStart(p)}  ${String(c).padStart(p)}  ${d}`;
    return [
        line("measure", "prototype", "app", "delta"),
        ...rows.map((r) =>
            line(r.measure, r.prototype, r.app, r.delta === null ? "" : (r.delta > 0 ? "+" : "") + r.delta),
        ),
    ];
};

const projectPlatforms = ["web", "iphone", "web-dark", "iphone-dark"];
const projectTitle = [".mn_PjBody h1", ".r38b-body h1", [["left", 1], ...TEXT]];
const projectActions = [
    ".mn_PjTitle button",
    ".r38b-title button",
    [...CHIP.filter(([name]) => name !== "fontSize"), ["width", 1], ["right", 1]],
];
const projectBack = [
    ".mn_PjBack",
    ".r38b-backbar .back",
    [
        ["width", 1],
        ["height", 1],
        ["borderRadius", 1],
        ["background", "colour"],
        ["colour", "colour"],
    ],
];
const projectRow = [
    ["height", 1],
    ["borderRadius", 1],
    ["paddingLeft", 1],
    ["paddingTop", 1],
    ["background", "colour"],
    ...TEXT,
];
const projectPicture = [
    ["width", 2],
    ["height", 2],
    ["borderRadius", 1],
];
const projectGap = [["gapAbove", 1]];
const projectViews = {
    summary: {
        title: projectTitle,
        actions: projectActions,
        cover: [".mn_PjPicture", ".r38b-picture", projectPicture],
        titleArea: [".mn_PjTitle", ".r38b-title", projectGap],
        sentence: [".mn_PjSentence", ".r38b-sentence", [...projectGap, ...TEXT]],
        next: [".mn_PjNext", ".r38b-next", projectGap],
        nextText: [".mn_PjNext p", ".r38b-next p", [...projectGap, ...TEXT]],
        label: [".mn_PjLabel", ".r38b-heading", LABEL],
        needs: [".mn_PjNeeds", ".r38b-needs", projectGap],
        needRow: [".mn_PjNeeds button", ".r38b-needs button", [...projectGap, ...projectRow]],
        links: [".mn_PjLinks", ".r38b-links", [...projectGap, ["columnGap", 1], ["paddingTop", 1]]],
        link: [".mn_PjLinks button", ".r38b-links button", projectRow],
        count: [".mn_PjCount", ".r38b-count", TEXT],
    },
    history: {
        title: projectTitle,
        back: projectBack,
        week: [".mn_PjWeek", ".r38b-week", projectGap],
        label: [".mn_PjLabel", ".r38b-heading", LABEL],
        sentence: [".mn_PjWeek p", ".r38b-week p", [...projectGap, ...TEXT]],
        picture: [".mn_PjWeek .mn_PjPicture", ".r38b-week .r38b-picture", [...projectGap, ...projectPicture]],
        milestone: [".mn_PjMilestones button", ".r38b-milestones button", [["height", 1], ["paddingTop", 1], ...TEXT]],
        weekday: [".mn_PjMilestones small", ".r38b-milestones small", TEXT],
    },
    missions: {
        title: projectTitle,
        back: projectBack,
        open: ["[data-mission-state=open]", "[data-mission-state=open]", projectGap],
        row: [
            "[data-mission-state=open] button",
            "[data-mission-state=open] button",
            [
                ["height", 1],
                ["paddingTop", 1],
            ],
        ],
        missionTitle: ["[data-mission-state=open] strong", "[data-mission-state=open] strong", TEXT],
        status: ["[data-mission-state=open] small", "[data-mission-state=open] small", [...projectGap, ...TEXT]],
        done: ["[data-mission-state=done]", "[data-mission-state=done]", projectGap],
        doneLabel: ["[data-mission-state=done] h2", "[data-mission-state=done] h2", LABEL],
    },
    files: {
        title: projectTitle,
        back: projectBack,
        grid: [".mn_PjFiles", ".r38b-file-grid", [...projectGap, ["width", 2], ["columns", 0], ["columnGap", 1]]],
        picture: [".mn_PjFilePicture", ".r38b-file-picture", [...projectPicture, ["background", "colour"]]],
        filename: [".mn_PjFileName", ".r38b-file-name", [...projectGap, ...TEXT]],
        metadata: [".mn_PjFiles small", ".r38b-file-grid small", [...projectGap, ...TEXT]],
    },
    // The missing summary endpoint leaves the same project header and actions. The prototype's
    // summary with optional data removed supplies that header without a cover above it.
    compatibility: { title: projectTitle, actions: projectActions },
};

async function measureProject(browser, base, dir, reference, report, diffText) {
    let failures = 0;
    for (const [view, selectors] of Object.entries(projectViews)) {
        const name = `project-${view}`;
        const parts = { body: { app: ".mn_PjBody", proto: ".r38b-body" } };
        const measures = {};
        for (const [part, [app, proto, list]] of Object.entries(selectors)) {
            parts[part] = { app, proto, ...(part === "back" ? { scope: "document" } : {}) };
            measures[part] = list;
        }
        reference[name] ??= {};
        report[name] = {};
        for (const platform of projectPlatforms) {
            const spec = PLATFORMS[platform];
            const theme = spec.theme ?? "light";
            const viewport = { ...spec.viewport, width: spec.app === "web" ? 1440 : spec.viewport.width };
            const query = view === "summary" || view === "compatibility" ? "" : `&pview=${view}`;
            const compatibility = view === "compatibility";
            const appUrl = `${base}/?theme=${theme}&platform=${spec.app}#screen=project${query}${compatibility ? "&pcompat=1" : ""}`;
            const { context, page } = await openPage(browser, { viewport, theme, now: PROJECT_NOW, url: appUrl });
            const read = (page, side) => page.evaluate(readParts, { parts, measures, side, origin: "body" });
            let app;
            try {
                const host = page.locator(".mn_PjBody");
                await expect(
                    host.locator(compatibility ? '[role="alert"]' : Object.values(selectors).at(-1)[0]).first(),
                ).toBeVisible();
                app = await read(page, "app");
                if (compatibility) await host.screenshot({ path: path.join(dir, `${name}--${platform}.png`) });
            } finally {
                await context.close();
            }
            let prototype = reference[name][platform];
            if (PROTO) {
                const proto = await browser.newContext({ viewport, colorScheme: theme, reducedMotion: "reduce" });
                try {
                    const page = await proto.newPage();
                    const optional = compatibility ? "&pempty=cover,status,next,needs,history,missions,files" : "";
                    await page.goto(
                        `file://${path.resolve(PROTO)}#screen=project&dev=${spec.proto}&mw=${viewport.width}&theme=${theme}&capfreeze=1&nofit=1&chrome=0${query}${optional}`,
                    );
                    await page.locator(".r38b-body h1").waitFor();
                    await page.evaluate(() => document.fonts.ready);
                    prototype = await read(page, "proto");
                    if (flag("--write")) reference[name][platform] = prototype;
                } finally {
                    await proto.close();
                }
            }
            fs.writeFileSync(path.join(dir, `${name}--${platform}.json`), JSON.stringify(app, null, 2) + "\n");
            if (!prototype) {
                console.log(`${name} ${platform}: no reference; run with --proto <file> --write`);
                failures++;
                continue;
            }
            const { rows, missing } = compareMeasures(app, prototype, measures);
            const off = rows.filter((row) => row.off && !accepted(name, platform, row.measure));
            const known = rows.filter((row) => row.off && accepted(name, platform, row.measure));
            // Both sides must supply every measured part, including when a selector stops matching both.
            const absent = Object.keys(measures).filter((part) => !app[part] || !prototype[part]);
            failures += off.length + absent.length;
            report[name][platform] = { measures: rows.length, off, missing, absent };
            const lines = [`${name} ${platform}: ${rows.length - off.length}/${rows.length} measures match`];
            if (off.length) lines.push(...table(off));
            for (const row of known)
                lines.push(`  accepted: ${row.measure} (${accepted(name, platform, row.measure).why})`);
            for (const part of absent) lines.push(`  missing measurement: ${part}`);
            console.log(lines.join("\n"));
            diffText.push(lines.join("\n"));
        }
    }
    return failures;
}

async function checkProjectSummary(browser, base, dir) {
    for (const platform of projectPlatforms) {
        const { app, viewport, theme = "light" } = PLATFORMS[platform];
        const width = app === "web" ? 1440 : viewport.width;
        const url = `${base}/?theme=${theme}&platform=${app}`;
        const { context, page, errors } = await openPage(browser, {
            viewport: { ...viewport, width },
            theme,
            now: PROJECT_NOW,
            url: `${url}#screen=project&pfilepage=1`,
        });
        const host = page.locator(".mn_PjSummaryHost");
        try {
            await expect(host.getByRole("heading", { name: "Docs site launch" })).toBeVisible();
            await expect(host.getByRole("heading", { name: "Next" })).toBeVisible();
            await expect(host.getByText("6 weeks", { exact: true })).toBeVisible();
            await expect(host.getByText("Latest", { exact: true })).toHaveCount(0);
            await host.locator(".mn_PjPicture img").waitFor();
            await host.screenshot({ path: path.join(dir, `summary--${platform}.png`) });

            await host.getByRole("button", { name: "This week and before" }).click();
            await expect(host.getByRole("heading", { name: "This week and before" })).toBeVisible();
            await expect(host.getByRole("heading", { name: "This week", exact: true })).toBeVisible();
            await host.screenshot({ path: path.join(dir, `history--${platform}.png`) });
            await host.getByRole("button", { name: "Search page live on staging" }).click();
            await expect(page.locator('[data-event-id="410"].mj_EventTile_focused')).toBeVisible();
            if (app === "iphone") await page.getByRole("button", { name: "Back to project" }).click();
            else await page.goBack();
            await expect(host.getByRole("heading", { name: "This week and before" })).toBeVisible();
            await page.goForward();
            await expect(page.locator('[data-event-id="410"]')).toBeVisible();
            await page.goBack();
            await expect(host.getByRole("heading", { name: "This week and before" })).toBeVisible();
            await host.getByRole("button", { name: "Back to project" }).click();
            await expect(host.getByRole("button", { name: "This week and before" })).toBeFocused();
            await expect(page).not.toHaveURL(/section=/);
            await page.goForward();
            await expect(host.getByRole("heading", { name: "This week and before" })).toBeVisible();
            await page.goBack();
            await host.getByRole("button", { name: "Missions" }).click();
            await expect(host.getByRole("heading", { name: "Done" })).toBeVisible();
            await expect(host.getByText("No status yet", { exact: true })).toBeVisible();
            await expect(host.getByText("Closed", { exact: true })).toBeVisible();
            await host.screenshot({ path: path.join(dir, `missions--${platform}.png`) });
            await host.getByRole("button", { name: "Faster pages" }).click();
            await expect(page.locator(".mn_MissionHost").getByRole("heading", { name: "Faster pages" })).toBeVisible();
            await page.goBack();
            await expect(host.getByRole("heading", { name: "Missions" })).toBeVisible();
            await host.getByRole("button", { name: "Back to project" }).click();
            await host.getByRole("button", { name: "Files" }).click();
            await expect(host.getByRole("heading", { name: "Files" })).toBeVisible();
            await host.getByRole("button", { name: "Load more files" }).click();
            await expect(host.getByRole("button", { name: /docs-outline.md/ })).toBeVisible();
            const columns = await host
                .locator(".mn_PjFiles")
                .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length);
            expect(columns).toBe(app === "iphone" ? 2 : 3);
            await expect(host.getByRole("button", { name: "Load more files" })).toHaveCount(0);
            await host.screenshot({ path: path.join(dir, `files--${platform}.png`) });

            if (errors.length) throw new Error(errors.join(" | "));
            console.log(`project summary and drill-downs ${platform}: passed`);
        } finally {
            await context.close();
        }
    }

    for (const [state, flags] of [
        ["bare", "pempty=cover,status,next,needs,history,missions,files"],
        ["waiting", "pneeds=many"],
        ["waiting-count", "pneeds=unloaded"],
        ["done-only", "pview=missions&pdone=1"],
        ["empty-history", "pview=history&pempty=history"],
        ["empty-missions", "pview=missions&pempty=missions"],
        ["empty-files", "pview=files&pempty=files"],
        ["summary-error", "perror=summary"],
        ["history-error", "pview=history&perror=history"],
        ["files-error", "pview=files&perror=files"],
        ["summary-loading", "pload=summary"],
        ["history-loading", "pview=history&pload=history"],
        ["files-loading", "pview=files&pload=files"],
        ["files-summary-error", "pview=files&perror=summary"],
        ["decisions-more", "pdecisionpage=1"],
        ["decisions-error", "pdecisionpage=1&perror=decisions"],
        ["decisions-loading", "pdecisionpage=1&pload=decisions"],
        ["transfer-loading", "pload=sharing"],
        ["mission-milestone", "pview=missions&pmilestone=1"],
        ["coordinator-jump", "pview=history&pcoordinator=1"],
    ]) {
        const { context, page } = await openPage(browser, {
            viewport: iphone.viewport,
            now: PROJECT_NOW,
            theme: "light",
            url: `${base}/?platform=iphone#screen=project&${flags}`,
        });
        const host = page.locator(".mn_PjSummaryHost");
        let shot = host;
        try {
            if (state === "bare") {
                const disabled = host.locator(".mn_PjRow:disabled");
                await expect(disabled).toHaveText(["This week and before0 weeks", "Missions0 open, 0 done", "Files0"]);
                for (const row of await disabled.all()) await expect(row).toHaveCSS("opacity", "0.45");
                await expect(host.locator(".mn_PjPicture, .mn_PjSentence, .mn_PjLabel")).toHaveCount(0);
            } else if (state === "waiting") {
                await expect(host.getByRole("button", { name: "and 2 more" })).toBeVisible();
                await host.screenshot({ path: path.join(dir, "waiting-more--iphone.png") });
                const more = host.getByRole("button", { name: "and 2 more" });
                await more.focus();
                await more.press("Enter");
                await expect(
                    host.getByRole("button", { name: "Waiting for you: Confirm the rehearsal time" }),
                ).toBeVisible();
                await expect(
                    host.getByRole("button", { name: "Waiting for you: Review the search help text" }),
                ).toBeFocused();
            } else if (state === "waiting-count") {
                await expect(host.getByText("and 2 more", { exact: true })).toBeVisible();
                await expect(host.getByRole("button", { name: "and 2 more" })).toHaveCount(0);
            } else if (state.startsWith("decisions-")) {
                await host.getByText("Decisions", { exact: true }).click();
                const load = host.getByRole("button", { name: "Load more decisions" });
                await expect(load).toBeVisible();
                if (state !== "decisions-more") {
                    await load.click();
                    if (state === "decisions-error")
                        await expect(host.getByRole("button", { name: "Retry" })).toBeVisible();
                    else await expect(host.getByRole("button", { name: "Loading…" })).toBeDisabled();
                }
            } else if (state === "transfer-loading") {
                await host.getByRole("button", { name: "Project actions" }).click();
                await page.getByRole("menuitem", { name: "Transfer ownership" }).click();
                shot = page.getByRole("dialog", { name: "Transfer ownership" });
                await expect(shot.getByText("Updating sharing…")).toBeVisible();
                await expect(shot.getByRole("button", { name: "Transfer ownership" })).toBeDisabled();
            } else if (state === "mission-milestone") {
                await expect(host.getByText("No status · last milestone 2h ago: “Published docs”")).toBeVisible();
            } else if (state === "coordinator-jump") {
                await host.getByRole("button", { name: "Search page live on staging" }).click();
                await expect(page).toHaveURL(/\/app\/coordinator/);
                await expect(page.getByRole("button", { name: "Back to project" })).toBeVisible();
                await page.screenshot({ path: path.join(dir, `${state}--iphone.png`) });
                await page.getByRole("button", { name: "Back to project" }).click();
                await expect(host.getByRole("heading", { name: "This week and before" })).toBeVisible();
                continue;
            } else if (state === "files-summary-error") {
                await expect(host.getByRole("heading", { name: "Files" })).toBeVisible();
                await expect(host.locator(".mn_PjFiles")).toBeVisible();
            } else if (state.endsWith("-error")) {
                if (state === "files-error") await host.getByRole("button", { name: "Load more files" }).click();
                await expect(host.getByRole("button", { name: "Retry" })).toBeVisible();
            } else if (state.endsWith("-loading")) {
                if (state === "files-loading") await host.getByRole("button", { name: "Load more files" }).click();
                const copy =
                    state === "summary-loading"
                        ? "Loading project summary…"
                        : state === "history-loading"
                          ? "Loading history…"
                          : "Loading…";
                await expect(host.getByText(copy, { exact: true })).toBeVisible();
            } else if (state === "done-only") {
                await expect(host.locator("[data-mission-state] button")).toHaveCount(1);
            } else {
                await expect(host.getByText(/^No .* yet$/)).toBeVisible();
            }
            await shot.screenshot({ path: path.join(dir, `${state}--iphone.png`) });
            if (state === "decisions-more" || state === "decisions-error") {
                await host
                    .getByRole("button", { name: state === "decisions-more" ? "Load more decisions" : "Retry" })
                    .click();
                await expect(host.getByText("Pause only the animation for now?", { exact: false })).toBeVisible();
                await expect(host.getByRole("button", { name: "Load more decisions" })).toHaveCount(0);
            }
            if (state === "summary-error") {
                await host.getByRole("button", { name: "Retry" }).click();
                await expect(host.getByRole("button", { name: "This week and before" })).toBeEnabled();
            }
        } finally {
            await context.close();
        }
    }
}

const { server, base } = await serve();
const browser = await chromium.launch();
const reference = fs.existsSync(REFERENCE) ? JSON.parse(fs.readFileSync(REFERENCE, "utf8")) : {};
const dir = path.join(OUT, "projects-pages");
fs.mkdirSync(dir, { recursive: true });
fs.mkdirSync(path.dirname(DIFF_FILE), { recursive: true });
let failures = 0;
const report = {};
const diffText = [];
try {
    for (const [screen, protoKey] of Object.entries(SCREENS)) {
        if (ONLY && ONLY !== screen) continue;
        reference[screen] ??= {};
        report[screen] = {};
        for (const [platform, spec] of Object.entries(PLATFORMS)) {
            const theme = spec.theme ?? "light";
            const appUrl = `${base}/?screen=${screen}&theme=${theme}&platform=${spec.app}&look.shell=new&look.projects=new&look.mission=new`;
            const app = await measure(browser, appUrl, platform, "app", screen);
            if (PROTO) {
                const mw = spec.width ? `&mw=${spec.width}` : "";
                const protoUrl = `file://${path.resolve(PROTO)}#screen=${protoKey}&dev=${spec.proto}${mw}&theme=${theme}&capfreeze=1&nofit=1&chrome=0`;
                const proto = await measure(browser, protoUrl, platform, "proto", screen);
                if (flag("--write")) reference[screen][platform] = proto;
                else reference[screen][platform] ??= proto;
            }
            fs.writeFileSync(path.join(dir, `${screen}--${platform}.json`), JSON.stringify(app, null, 2) + "\n");
            const ref = reference[screen][platform];
            if (!ref) {
                console.log(`${screen} ${platform}: no reference; run with --proto <file> --write`);
                continue;
            }
            const { rows, missing } = compareMeasures(app, ref, measuresFor(platform));
            const allOff = rows.filter((row) => row.off);
            const off = allOff.filter((row) => !accepted(screen, platform, row.measure));
            const known = allOff.filter((row) => accepted(screen, platform, row.measure));
            failures += off.length;
            report[screen][platform] = { measures: rows.length, off, missing };
            const head = `${screen} ${platform}: ${rows.length - allOff.length}/${rows.length} measures match, ${known.length} known, ${missing.length} parts on one side only`;
            const lines = [head];
            if (off.length) lines.push(...table(off));
            for (const row of known)
                lines.push(`  accepted: ${row.measure} (${accepted(screen, platform, row.measure).why})`);
            for (const { part, where } of missing) {
                if (["lede", "sideNavCount", "sideCaption"].includes(part)) {
                    failures++;
                    lines.push(`  missing in ${where === "app" ? "the app" : "the prototype"}: ${part}`);
                } else if (where === "prototype" && accepted(screen, platform, part)) {
                    lines.push(`  accepted: ${part} (${accepted(screen, platform, part).why})`);
                } else {
                    lines.push(`  missing in ${where === "app" ? "the app" : "the prototype"}: ${part}`);
                }
            }
            console.log(lines.join("\n"));
            diffText.push(lines.join("\n"));
        }
    }
    if (!ONLY || ONLY === "project" || ONLY === "summary") {
        failures += await measureProject(browser, base, dir, reference, report, diffText);
        await checkProjectSummary(browser, base, dir);
    }
    if (PROTO && flag("--write")) {
        fs.writeFileSync(REFERENCE, JSON.stringify(reference, null, 2) + "\n");
        console.log(`wrote ${REFERENCE}`);
    }
    fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2) + "\n");
    fs.writeFileSync(DIFF_FILE, diffText.join("\n\n") + "\n");
} finally {
    await browser.close();
    server.close();
}
if (failures && flag("--strict")) process.exit(1);
