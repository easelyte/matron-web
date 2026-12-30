/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Self-test of the design harness: each check must fail on a value made wrong on purpose.
 * A check that passes a wrong value is broken, and this script exits non-zero.
 *
 *   node scripts/design/self-test.mjs     (after `pnpm build:design` and a shoot)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { fingerprint, parseGeneratedCss, same } from "./fingerprint.mjs";
import { chromium } from "@playwright/test";
import { DESIGN, OUT, ensureDesign, openPage, readJson, serve } from "./lib.mjs";
import { MAX_STEP, maxStep } from "./same-pixels.mjs";
import { checkNames } from "./sheet.mjs";
import { checkPwa } from "./pwa.mjs";
import { darkAudit } from "./phone.mjs";
import { PAGES, layoutProblems, networkProblems, pinProblems, shellUrl, sweepProblems } from "./shell.mjs";
import { checkRows } from "./shoot.mjs";
import { normalizePath, iconHash } from "./icon-hash.mjs";
import {
    ELEMENTS as MISSION_ELEMENTS,
    GAPS as MISSION_GAPS,
    ROLES as MISSION_ROLES,
    problems as missionProblems,
} from "./mission-page.mjs";
import { ELEMENTS as PROJECT_ELEMENTS, GAPS as PROJECT_GAPS, problems as projectProblems } from "./project-page.mjs";
import { problems as trackProblems } from "./mission-track.mjs";
import { findings as typeRoleFindings } from "./type-roles.mjs";

import { measure as measureStatus, pending, problems as statusProblems } from "./status-states.mjs";

let failures = 0;
function expect(name, cond, detail = "") {
    console.log(`${cond ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
    if (!cond) failures++;
}

ensureDesign();

const intactStatus = {
    phone: true,
    controls: [{ label: "Retry", hits: true, contrast: 5 }],
    overflow: [],
    warnings: 1,
    expectedWarnings: 1,
};
expect("status states accept one warning and a usable Retry", statusProblems(intactStatus).length === 0);
expect(
    "status states reject a clipped Retry, low contrast, overflow and a second warning",
    statusProblems({
        ...intactStatus,
        controls: [{ label: "Retry", hits: false, contrast: 1.74 }],
        overflow: ["box row"],
        warnings: 2,
    }).length === 4,
);

expect(
    "status states reject a visibly enlarged action and a misaligned send caption",
    statusProblems({
        ...intactStatus,
        controls: [{ label: "Retry", hits: true, contrast: 5, compact: true, bounds: [44, 44] }],
        alignment: ["pending caption is misaligned"],
    }).length === 2,
);

// 1. Comparison primitives.
expect("icon path normalises separators and decimals", normalizePath("M1.0,2l-.5 3") === "M 1 2 l -0.5 3");
expect(
    "icon hash rejects a geometry change",
    iconHash([["path", { d: "M1 2" }]]) !== iconHash([["path", { d: "M1 3" }]]),
);
expect("colour compare rejects a one-step change", !same("colour", "rgb(10, 96, 109)", "#0a606e"));
expect("colour compare accepts hex against rgb", same("colour", "rgb(10, 96, 109)", "#0a606d"));
expect("length compare rejects 1px off", !same("length", "15px", "16px"));
expect("weight compare is exact", !same("weight", "600", "700"));
const trackMeasures = {
    phone: true,
    steps: ["7 done", "Now", "Your call", "8 more", "end"],
    overflow: false,
    oneLine: true,
    ellipsis: true,
    above: 12,
    below: 12,
    hairline: 12,
};
expect("mission track passes when folded on one line", trackProblems(trackMeasures).length === 0);
expect("mission track rejects a second line", trackProblems({ ...trackMeasures, oneLine: false }).length === 1);
// The mission page's brief: right measures pass; a 14px lead, a 10px gap and the lead role on a
// row title each fail; the phone's 15px lead passes as the brief kind and fails as secondary.
const missionMeasures = (role, gap, outside = [], platform = "phone") => ({
    roles: MISSION_ELEMENTS.map(([name, selector]) => [
        name,
        selector,
        name === "lead" && role ? role : MISSION_ROLES[name],
    ]),
    gaps: MISSION_GAPS.map(([name, , , phone, desktop]) => [
        name,
        name === "head to lead" && gap !== undefined ? gap : platform === "phone" ? phone : desktop,
    ]),
    leadOutside: outside,
});
expect("mission page passes the prototype's numbers", missionProblems("phone", missionMeasures()).length === 0);
expect(
    "mission page passes the prototype's desktop numbers",
    missionProblems("desktop", missionMeasures(undefined, undefined, [], "desktop")).length === 0,
);
expect("mission page fails a 14px lead", missionProblems("phone", missionMeasures([14, 500, 19.6])).length > 0);
expect(
    "mission page fails a line height of normal",
    missionProblems("phone", missionMeasures([15, 500, NaN])).length > 0,
);
expect(
    "mission page fails a timeline date that overflows its column",
    missionProblems("phone", { ...missionMeasures(), overflow: ["Today 10:26 AM"] }).length === 1,
);
expect("mission page fails a 10px head gap", missionProblems("phone", missionMeasures(undefined, 10)).length > 0);
expect(
    "mission page fails the lead role outside the lead",
    missionProblems("desktop", missionMeasures(undefined, undefined, ["Chats"], "desktop")).length === 1,
);
expect(
    "mission page fails a second surface card",
    missionProblems("desktop", { ...missionMeasures(undefined, undefined, [], "desktop"), cards: ["div.mn_Card"] })
        .length === 1,
);
expect(
    "mission page fails a Waiting card drawn flat",
    missionProblems("phone", { ...missionMeasures(), waitFlat: true }).length === 1,
);
expect(
    "mission page fails a desktop Waiting card stacked over the timeline",
    missionProblems("desktop", { ...missionMeasures(undefined, undefined, [], "desktop"), beside: false }).length === 1,
);
const gapsWith = (name, value, platform) =>
    missionMeasures(undefined, undefined, [], platform).gaps.map(([n, got]) => [n, n === name ? value : got]);
expect(
    "mission page fails a 12px gap between a waiting question and Claude's pick",
    missionProblems("phone", { ...missionMeasures(), gaps: gapsWith("question to Claude's pick", 12, "phone") })
        .length === 1,
);
expect(
    "mission page fails a missing footer",
    missionProblems("desktop", {
        ...missionMeasures(undefined, undefined, [], "desktop"),
        gaps: gapsWith("sections to the footer", null, "desktop"),
    }).length === 1,
);
expect(
    "mission page does not measure the waiting-to-timeline gap side by side",
    missionProblems("desktop", {
        ...missionMeasures(undefined, undefined, [], "desktop"),
        gaps: gapsWith("waiting to the timeline", null, "desktop"),
    }).length === 0,
);
const projectMeasures = (platform) => ({
    roles: PROJECT_ELEMENTS.map(([role, selector]) => [role, selector, MISSION_ROLES[role]]),
    gaps: PROJECT_GAPS.map(([name, , , phone, desktop]) => [name, platform === "phone" ? phone : desktop]),
    leadOutside: [],
    cards: [],
    waitFlat: false,
    overflow: false,
    laneGap: 16,
    columns: platform === "phone" ? 1 : 3,
    stacked: true,
    sideBySide: true,
});
for (const platform of ["phone", "desktop"])
    expect(`project brief passes on ${platform}`, projectProblems(platform, projectMeasures(platform)).length === 0);
for (const [name, platform, broken] of [
    ["horizontal overflow", "phone", { overflow: true }],
    ["a second card", "phone", { cards: ["div.mn_Card"] }],
    ["stacked lanes", "desktop", { columns: 1 }],
    ["lanes in the wrong order", "phone", { stacked: false }],
    ["a broken title role", "phone", { roles: [["title", ".mn_PageTitle", [15, 600, 21]]] }],
    ["a missing gap", "desktop", { gaps: [["head to goal", null]] }],
]) {
    expect(
        `project brief rejects ${name}`,
        projectProblems(platform, { ...projectMeasures(platform), ...broken }).length === 1,
    );
}
const leadRun = [15, 500, false, false, "div.mn_BriefLead_big", "The poll backoff is merged"];
expect("type roles allow the brief's 15px lead on a phone", typeRoleFindings("phone", [leadRun], "brief").length === 0);
expect("type roles keep the dense phone rule elsewhere", typeRoleFindings("phone", [leadRun], "secondary").length > 0);
const css = parseGeneratedCss(fs.readFileSync(path.join(DESIGN, "generated", "css", "matron-tokens.css"), "utf8"));
expect(
    "generated css parses light and dark",
    css.light["--matron-surface-page"] &&
        css.dark["--matron-surface-page"] &&
        css.light["--matron-surface-page"] !== css.dark["--matron-surface-page"],
);

// 2. The fingerprint passes as built, and fails a wrong value in the current look.
const clean = await fingerprint({ look: "current", quiet: true });
expect("fingerprint (current) passes as built", clean.ok, clean.problems.join("; "));
const wrong = await fingerprint({
    look: "current",
    quiet: true,
    inject: ".mj_TrackerItemRow_title{font-size:17px!important}",
});
expect(
    "fingerprint (current) fails a wrong row-title size",
    !wrong.ok && wrong.problems.some((p) => p.includes("type.row-title")),
    wrong.problems.join("; "),
);
const wrongColour = await fingerprint({
    look: "current",
    quiet: true,
    inject: ".mj_TrackerNeedsYouBadge{background-color:#123456!important}",
});
expect(
    "fingerprint (current) fails a wrong badge colour",
    !wrongColour.ok && wrongColour.problems.some((p) => p.includes("badge.needs-you")),
    wrongColour.problems.join("; "),
);

// 3. The new look's token variables must equal the generated file: a wrong one fails.
const rightVar = await fingerprint({
    look: "new",
    quiet: true,
    inject: `:root{--matron-space-1:${css.light["--matron-space-1"]}}`,
});
expect("fingerprint (new) passes a token variable with the generated value", rightVar.ok, rightVar.problems.join("; "));
const wrongVar = await fingerprint({ look: "new", quiet: true, inject: ":root{--matron-space-1:3px}" });
expect(
    "fingerprint (new) fails a token variable that differs from the generated file",
    !wrongVar.ok && wrongVar.problems.some((p) => p.includes("--matron-space-1")),
    wrongVar.problems.join("; "),
);

// 3b. The new look as built matches the generated tokens, and a wrong row-title size fails.
const newClean = await fingerprint({ look: "new", quiet: true });
expect("fingerprint (new) passes as built", newClean.ok, newClean.problems.join("; "));
const newWrong = await fingerprint({ look: "new", quiet: true, inject: ".mn_FyRow_title{font-size:17px!important}" });
expect(
    "fingerprint (new) fails a wrong row-title size",
    !newWrong.ok && newWrong.problems.some((p) => p.includes("type.row-title")),
    newWrong.problems.join("; "),
);

// 4. The row check fails a title the page does not show, and rows out of order.
expect("row check fails a missing title", checkRows([{ id: 1, title: "Not on the page" }], ["A", "B"]).length === 1);
expect(
    "row check fails rows out of order",
    checkRows(
        [
            { id: 1, title: "B" },
            { id: 2, title: "A" },
        ],
        ["A", "B"],
    ).length === 1,
);
expect(
    "row check passes the right rows",
    checkRows(
        [
            { id: 1, title: "A" },
            { id: 2, title: "B" },
        ],
        ["A", "x", "B"],
    ).length === 0,
);

// 4b. The app frame's layout checks fail each width step's promise broken on purpose.
const frame = (width, extra = {}) => ({
    shell: true,
    viewport: { width, height: 800 },
    scrollWidth: width,
    rail: width >= 600 ? { width: 82 } : null,
    navLabels: { total: 6, shown: width >= 600 ? 6 : 0 },
    tabBar: null,
    chatList: false,
    list: false,
    content: true,
    opened: true,
    pins: null,
    ...extra,
});
expect(
    "frame check passes an opened item at 1280",
    layoutProblems("item", 1280, frame(1280, { list: true })).length === 0,
);
expect("frame check passes an opened item at 700", layoutProblems("item", 700, frame(700)).length === 0);
expect(
    "frame check passes For you at 1280",
    layoutProblems("for-you", 1280, frame(1280, { list: true, opened: false })).length === 0,
);
expect(
    "frame check passes the Chats list at 850",
    layoutProblems("chats", 850, frame(850, { chatList: true })).length === 0,
);
expect(
    "frame check passes the Chats list at 390",
    layoutProblems("chats", 390, frame(390, { chatList: true, tabBar: { top: 720 } })).length === 0,
);
const frameFails = (name, page, width, extra, word) => {
    const problems = layoutProblems(page, width, frame(width, extra));
    expect(
        `frame check fails ${name}`,
        problems.some((p) => p.includes(word)),
        problems.join("; "),
    );
};
frameFails("a rail 72 wide", "item", 1280, { rail: { width: 72 } }, "rail 72 wide");
frameFails("labels hidden at 1280", "item", 1280, { navLabels: { total: 6, shown: 0 } }, "want all");
frameFails("labels hidden at 850", "item", 850, { navLabels: { total: 6, shown: 0 } }, "want all");
frameFails("the chat list beside an opened item at 700", "item", 700, { chatList: true }, "shown beside item");
frameFails("the chat list beside an opened item at 1280", "item", 1280, { chatList: true }, "shown beside item");
frameFails("the chat list beside For you at 1280", "for-you", 1280, { chatList: true }, "shown beside for-you");
frameFails("the chat list hidden on Chats at 850", "chats", 850, {}, "hidden on the Chats screen");
frameFails("no rail at 700", "item", 700, { rail: null }, "no rail");
frameFails("a rail at 390", "chats", 390, { rail: { width: 82 }, chatList: true, tabBar: { top: 720 } }, "rail shown");
frameFails("no tab bar on a list at 390", "chats", 390, { chatList: true }, "no tab bar");
frameFails("a tab bar on an opened item at 390", "item", 390, { tabBar: { top: 720 } }, "opened item");
frameFails("horizontal overflow", "item", 1280, { scrollWidth: 1300 }, "overflows");
expect("frame check passes an opened item at 777", layoutProblems("item", 777, frame(777)).length === 0);
expect("frame check passes a split item at 778", layoutProblems("item", 778, frame(778, { list: true })).length === 0);
frameFails("a split item at 777", "item", 777, { list: true }, "still shown");
frameFails("a stacked item at 778", "item", 778, {}, "hidden beside");
const pinFacts = (shown, more) => ({
    navLabels: { total: 6, shown: 6 },
    pins: { shown, more, labels: shown + (more ? 1 : 0), tiles: shown + (more ? 1 : 0) },
});
expect("pin check passes 4 and +4 at 830 tall", pinProblems(830, pinFacts(4, "+4")).length === 0);
expect("pin check fails 5 pins at 830 tall", pinProblems(830, pinFacts(5, "+3")).length > 0);
expect("pin check fails 4 pins at 460 tall", pinProblems(460, pinFacts(4, "+4")).length > 0);
expect(
    "pin check fails a hidden pin label",
    pinProblems(830, { ...pinFacts(4, "+4"), pins: { shown: 4, more: "+4", labels: 4, tiles: 5 } }).length > 0,
);
expect(
    "pin sweep fails a taller window with fewer pins",
    sweepProblems([
        [400, 1],
        [450, 2],
        [500, 1],
    ]).length === 1,
);
expect(
    "pin sweep passes rising counts",
    sweepProblems([
        [400, 0],
        [450, 1],
        [500, 1],
    ]).length === 0,
);
expect(
    "network check passes the expected /notify and /coordinator reads",
    networkProblems(
        [],
        [
            "GET https://journal.example/notify",
            "GET https://journal.example/coordinator",
            "GET https://journal.example/notify",
        ],
    ).length === 0,
);
expect(
    "network check fails a stray request",
    networkProblems([], ["GET https://cdn.example.com/font.woff2"]).length === 1,
);
expect("network check fails a page error", networkProblems(["TypeError: x is undefined"], []).length === 1);
expect(
    "network check fails another path on the journal",
    networkProblems([], ["GET https://journal.example/notify", "GET https://journal.example/items"]).length === 1,
);
expect(
    "network check fails another method on an expected path",
    networkProblems([], ["POST https://journal.example/notify"]).length === 1,
);

// 4c. The page is ready only once the rail pins show. Their chunk is held back until the rail has
// drawn without them, so it lands just after React showed their fallback: React then holds the
// pins back for up to 300 ms more, and a page called ready when the chunk loaded would have none.
{
    const { server, base } = await serve();
    const browser = await chromium.launch();
    try {
        const st = readJson(path.join(DESIGN, "fixtures", "for-you", "state-list.json"));
        let held = false;
        const { context, page } = await openPage(browser, {
            viewport: { width: 1280, height: 830 },
            now: st.clock.now,
            theme: "light",
            url: shellUrl(base, `${PAGES.chats.params}&pins=8`, "light"),
            slow: {
                marker: "mn_RailPins_more",
                until: async (p) => {
                    await p.waitForSelector(".mj_NavRail", { state: "attached" });
                    held = true;
                },
            },
        });
        try {
            const shown = await page.evaluate(
                () => document.querySelectorAll('[data-testid="rail-pins"] .mn_RailPin').length,
            );
            expect("shell: the rail-pins chunk was held back until the rail drew", held);
            expect("shell: a page with a late rail-pins chunk is ready only once its pins show", shown > 0, `${shown}`);
        } finally {
            await context.close();
        }
    } finally {
        await browser.close();
        server.close();
    }
}

// 4d. The phone check's dark-theme colours: the Chats list passes as built, and a white card, a raw
// text colour, a light-theme token pinned on the dark page and a raw SVG stroke each fail.
{
    const { server, base } = await serve();
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
        const page = await context.newPage();
        await page.goto(`${base}/?screen=chats&list=1&theme=dark&platform=web&look.shell=new&look.chats=new`);
        await page.waitForSelector(".mn_ShellTabBar");
        const clean = await darkAudit(page);
        expect("phone: the dark Chats list passes the colour check", clean.length === 0, clean.join("; "));
        await page.evaluate(() => {
            const root = document.documentElement;
            root.setAttribute("data-theme", "light");
            const ink = getComputedStyle(root).getPropertyValue("--matron-text-primary");
            root.setAttribute("data-theme", "dark");
            document.querySelector('[data-look="new"]').insertAdjacentHTML(
                "afterbegin",
                `<div style="background:#fff;color:#111">white card</div>
                 <div style="color:#f0a">raw text</div>
                 <div style="color:${ink}">light ink</div>
                 <svg width="20" height="20"><path d="M0 0L20 20" stroke="#123456"/></svg>`,
            );
        });
        const wrong = await darkAudit(page);
        const has = (s) => wrong.some((p) => p.includes(s));
        expect("phone: a white card on the dark page fails", has('"white card" light fill'), wrong.join("; "));
        expect("phone: a raw text colour in the new look fails", has('"raw text" text'), wrong.join("; "));
        expect("phone: a light-theme ink on the dark page fails", has("is a light-theme value"), wrong.join("; "));
        expect(
            "phone: dark ink on a dark surface fails on contrast",
            has('"light ink" text contrast'),
            wrong.join("; "),
        );
        expect("phone: a raw SVG stroke fails", has("path stroke rgb(18,52,86)"), wrong.join("; "));
        await page.goto(`${base}/?errors=generic&theme=dark`);
        await page.locator('html[data-ready="1"]').waitFor({ state: "attached" });
        const actualRetry = () => measureStatus(page, ".mn_ErrorButton", 0);
        expect("status states accept the rendered phone Retry", statusProblems(await actualRetry()).length === 0);
        await page.addStyleTag({
            content:
                ".mn_ErrorButton { min-width: 8px !important; min-height: 8px !important; padding: 0 !important; color: white !important; background: white !important; }",
        });
        const broken = statusProblems(await actualRetry());
        expect(
            "status states detect the shrunken, low-contrast rendered Retry",
            broken.length === 2,
            broken.join(", "),
        );
        await page.goto(`${base}/?look.shell=new&look.chats=new&screen=chats&status-states&theme=light`);
        await page.locator('html[data-ready="1"]').waitFor({ state: "attached" });
        await pending(page, "text", false);
        const sendRecovery = () => measureStatus(page, ".mj_AttachmentChip_actions button", 0, "Failed.");
        expect("status states accept compact, aligned send recovery", statusProblems(await sendRecovery()).length === 0);
        await page.addStyleTag({
            content: `.mj_EventTile_pending > .mj_AttachmentChip_error { align-self: flex-start; }
                      .mj_AttachmentChip_actions button { min-height: 44px !important; }`,
        });
        const brokenSend = statusProblems(await sendRecovery());
        expect("status states detect visible button growth", brokenSend.some((issue) => issue.includes("exceeds 32px")));
        expect("status states detect a shifted caption", brokenSend.some((issue) => issue.includes("right edge")));
        await context.close();
    } finally {
        await browser.close();
        server.close();
    }
}

// 5. The contact-sheet feed fails a misnamed or missized screenshot.
const frames = readJson(path.join(DESIGN, "frames", "frames.json")).frames;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "design-self-test-"));
try {
    const blank = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: "#808080" } }).png();
    await blank(1280, 801).toFile(path.join(tmp, "list--web--light.png"));
    expect(
        "names check passes a frame-named, frame-sized shot",
        (await checkNames(tmp, "for-you", frames)).length === 0,
    );
    await blank(1280, 801).toFile(path.join(tmp, "list--web--lite.png"));
    await blank(390, 800).toFile(path.join(tmp, "list--iphone--light.png"));
    const problems = await checkNames(tmp, "for-you", frames);
    expect(
        "names check fails a misnamed shot",
        problems.some((p) => p.startsWith("list--web--lite.png")),
        problems.join("; "),
    );
    expect(
        "names check fails a missized shot",
        problems.some((p) => p.startsWith("list--iphone--light.png")),
        problems.join("; "),
    );
    // The determinism check: a one-step anti-aliasing change passes, a bigger change fails.
    const grey = (v) => sharp({ create: { width: 4, height: 4, channels: 3, background: { r: v, g: v, b: v } } }).png();
    await grey(128).toFile(path.join(tmp, "a.png"));
    await grey(129).toFile(path.join(tmp, "b.png"));
    await grey(128 + MAX_STEP + 1).toFile(path.join(tmp, "c.png"));
    expect(
        "determinism check passes a one-step change",
        (await maxStep(path.join(tmp, "a.png"), path.join(tmp, "b.png"))) <= MAX_STEP,
    );
    expect(
        "determinism check fails a bigger change",
        (await maxStep(path.join(tmp, "a.png"), path.join(tmp, "c.png"))) > MAX_STEP,
    );
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}

// 6. The real shots, when present, are all frame-named.
// 7. The fidelity comparison fails a measure made wrong on purpose.
const fid = path.join(OUT, "new", "fidelity", "web--light.json");
if (fs.existsSync(fid)) {
    const { execFileSync } = await import("node:child_process");
    const compare = (file) => {
        try {
            return execFileSync(
                "python3",
                [path.join(DESIGN, "tools", "fidelity", "compare.py"), file, "--platform", "web"],
                { encoding: "utf8" },
            );
        } catch (err) {
            return String(err.stdout);
        }
    };
    const offCount = (report) => Number(/(\d+) off/.exec(report)?.[1] ?? NaN);
    const measured = readJson(fid);
    const wrongFile = path.join(os.tmpdir(), `design-fidelity-${process.pid}.json`);
    fs.writeFileSync(wrongFile, JSON.stringify({ ...measured, "FY-6": { ...measured["FY-6"], "title.size": 17 } }));
    const before = offCount(compare(fid));
    const after = offCount(compare(wrongFile));
    fs.rmSync(wrongFile, { force: true });
    expect("fidelity compare fails a wrong title size", after === before + 1, `${before} off before, ${after} after`);
}

// The PWA check, on the production build when there is one. A fixed manifest is the clean
// baseline, so these run before the app's own manifest is installable.
const webapp = path.join(process.cwd(), "webapp");
if (fs.existsSync(path.join(webapp, "index.html"))) {
    const base = readJson(path.join(webapp, "manifest.json"));
    const good = {
        ...base,
        id: "/",
        background_color: "#ffffff",
        icons: [
            { src: "/icons/512.png", sizes: "192x192", type: "image/png" },
            { src: "/icons/512.png", sizes: "512x512", type: "image/png" },
            { src: "/icons/512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
    };
    const manifest = (m) => ({ "/manifest.json": JSON.stringify(m) });
    const pwaClean = await checkPwa({ quiet: true, override: manifest(good) });
    expect(
        "pwa: a complete manifest and a push-only worker pass",
        pwaClean.problems.length === 0,
        pwaClean.problems.join("; "),
    );
    const no192 = await checkPwa({ quiet: true, override: manifest({ ...good, icons: good.icons.slice(1) }) });
    expect(
        "pwa: a manifest without a 192 icon fails",
        no192.problems.some((p) => p.includes("192x192")),
        no192.problems.join("; "),
    );
    const noIcons = await checkPwa({ quiet: true, override: manifest({ ...good, icons: [] }) });
    expect(
        "pwa: Chrome's own verdict fails a manifest with no icons",
        noIcons.problems.some((p) => p.startsWith("installable: Chrome says")),
        noIcons.problems.join("; "),
    );
    const cachingWorker = `
        self.addEventListener("install", () => self.skipWaiting());
        self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
        self.addEventListener("fetch", (e) => e.respondWith((async () => {
            const cache = await caches.open("everything");
            const hit = await cache.match(e.request);
            if (hit) return hit;
            const res = await fetch(e.request);
            await cache.put(e.request, res.clone());
            return res;
        })()));`;
    const shellWorker = `
        const SHELL = ["/", "/index.html", "/manifest.json"];
        self.addEventListener("install", (e) => e.waitUntil(caches.open("shell").then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
        self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
        self.addEventListener("fetch", (e) => {
            const url = new URL(e.request.url);
            if (url.origin !== location.origin || url.pathname.startsWith("/journal/") || url.pathname === "/config.json") return;
            e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request)));
        });`;
    const shell = await checkPwa({ quiet: true, override: { ...manifest(good), "/sw.js": shellWorker } });
    expect(
        "pwa: an app-shell worker that leaves the journal alone passes",
        shell.problems.length === 0 && shell.cached.length === 3,
        shell.problems.join("; ") || JSON.stringify(shell.cached),
    );
    const caching = await checkPwa({ quiet: true, override: { ...manifest(good), "/sw.js": cachingWorker } });
    expect(
        "pwa: a worker that answers the journal from a cache fails",
        caching.problems.some((p) => p.includes("came from a cache")),
        caching.problems.join("; "),
    );
    expect(
        "pwa: a worker that stores journal requests fails",
        caching.problems.some((p) => /cache "everything" holds \/journal\//.test(p)),
        caching.problems.join("; "),
    );
    expect(
        "pwa: a worker that caches the other-origin journal fails",
        caching.problems.some((p) => p.includes("journal.example")),
        caching.problems.join("; "),
    );
}

for (const look of ["current", "new"]) {
    const shots = path.join(OUT, look, "for-you");
    if (!fs.existsSync(shots)) continue;
    const problems = await checkNames(shots, "for-you", frames);
    expect(`harness shots (${look}) match frame names and sizes`, problems.length === 0, problems.join("; "));
}

console.log(failures ? `${failures} self-test failure(s)` : "self-test: every check caught its wrong value");
if (failures) process.exitCode = 1;
