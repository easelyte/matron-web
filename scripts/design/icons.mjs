/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Compare the visible SVG drawings on the fixture pages with the design proposal's.
 *
 *   pnpm build:design && node scripts/design/icons.mjs [--proto <proposal.html>] [--only <text>]
 *
 * Each MAPPING row opens a fixture page with the new looks on and the proposal at the same place,
 * reads the drawing of the mapped icon on both (element names, geometry and viewBox, plus as
 * rendered: filled or stroked, stroke width, caps and joins) and fails, naming the surface, icon
 * and both hashes, where they differ or an element is not found. Needs the design checkout like the
 * other design:* checks. The proposal page comes from `--proto <file>` or $MATRON_PROTO.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";
import { readIconDrawings } from "./parts-lib.mjs";
import { iconHash } from "./icon-hash.mjs";

// Surface, app fixture, prototype screen, prototype icon, app selector, optional app action.
const MAPPING = [
    ...[
        ["foryou", "decisions"],
        ["convos", "conversations"],
        ["projects", "projects"],
        ["memories", "memories"],
        ["boxes", "ops"],
        ["channels", "channels"],
        ["gear", "settings"],
        ["search", "search"],
    ].map(([icon, nav]) => [
        "rail",
        "chats&chat=c-desk",
        "convos",
        icon,
        `.mj_NavRail_entry[data-nav="${nav}"] .mj_NavRail_icon > svg`,
    ]),
    ["chat header", "chats&status=1&title=short", "convos", "search", ".mn_HeaderSearch svg"],
    ["chat header", "chats&status=1&title=short", "convos", "image", 'button[aria-label="Media, files and links"] svg'],
    [
        "chat header",
        "chats&status=1&title=short",
        "convos",
        "compress",
        'button[aria-label="Compact conversation"] svg',
    ],
    ["chat header", "chats&status=1&title=short", "convos", "tasks", 'button[aria-label^="Tasks and decisions"] svg'],
    ["channels", "channels", "channels", "bell", ".mn_ChList .mn_ChIcon >> nth=0 >> svg"],
    // The list mission name is plain text (checked by chat-row-missions.mjs); only the header has an icon.
    ["chips", "chats&status=1", "convos", "projects", ".mj_MissionChip_trigger .mj_MissionChip_flag"],
    ["list rows", "for-you&state=list&view=list", "foryou", ".k0", ".mn_KindGlyph_question"],
    ["list rows", "for-you&state=list&view=list", "foryou", ".k1", ".mn_KindGlyph_task"],
    ["list rows", "for-you&state=list&view=list", "foryou", ".k2", ".mn_KindGlyph_decision"],
    ["list rows", "for-you&state=list&view=list", "foryou", ".k3", ".mn_KindGlyph_notice"],
    ["list rows", "for-you&state=list&view=list", "foryou", ".k4", ".mn_KindGlyph_approval"],
    ["buttons", "chats&status=1", "convos", "plus", 'button[aria-label="Attach a file"] svg'],
    ["buttons", "chats&status=1", "convos", "mic", ".mj_ComposerMic svg"],
    ["buttons", "chats&status=1", "convos", "send", ".mn_SendGlyph"],
    ["buttons", "chats&long=1&status=1", "convos", "arrdn", ".mj_JumpToBottom svg", "jump"],
    ["buttons", "chats&parts=media", "convos&voice=1&chat=ch1", "play", 'button[aria-label="Play recording.wav"] svg'],
    ["buttons", "chats&tasks=1&taskList=1", "convos&manyPins=1&pinedit=1&pinall=1", "grip", ".mn_TaskGrip"],
    ["chat header", "chats&status=1&usage=1", "convos", ".uring", ".mn_UsageRing", "usage"],
    ["menus", "chats&chat=c-desk", "convos", "swap", '.mj_ConversationMenu_item:has-text("Move Pin") svg', "menu"],
    ["Settings", "for-you&state=list&view=list", "settings", "search", ".mn_SetSearch svg", "settings"],
    ["Boxes", "for-you&state=list&view=list&ops=fleet", "boxes", "chevL", ".mn_BxBack svg", "boxes"],
    ["For you", "for-you&state=list&view=list", "foryou", "projects", ".mn_FyRow_mission svg"],
    ["For you", "for-you&state=detail-question", "foryou", ".s-need", ".mn_StatusGlyph_needs-you", "detail"],
    [
        "tab bar",
        "for-you&state=list&view=list",
        "foryou",
        ".pg.co svg",
        '.mn_ShellTab[data-tab="coordinator"] svg',
        "tabs",
    ],
    ["tab bar", "for-you&state=list&view=list", "foryou", "foryou", '.mn_ShellTab[data-tab="for-you"] svg', "tabs"],
    ["tab bar", "for-you&state=list&view=list", "foryou", "convos", '.mn_ShellTab[data-tab="chats"] svg', "tabs"],
    ["tab bar", "for-you&state=list&view=list", "foryou", "more", '.mn_ShellTab[data-tab="more"] svg', "tabs"],
    ["tab bar", "for-you&state=list&view=list", "foryou", "search", ".mn_ShellSearch svg", "tabs"],
    ["item detail", "for-you&state=detail-question", "foryou", ".k0", ".mj_TrackerItemHead_glyph svg", "detail"],
    [
        "item detail",
        "for-you&state=detail-question",
        "foryou",
        ".lk2 svg",
        "svg.mj_TrackerGlyph_mission_open",
        "detail",
    ],
    ["item detail", "for-you&state=detail-question", "foryou", "copy", ".mj_TrackerComment_copy svg", "detail"],
    ["item detail", "for-you&state=detail-question", "foryou", "clip", ".mj_TrackerComposer_attach svg", "detail"],
    ["item detail", "for-you&state=detail-question", "foryou", "mic", ".mj_TrackerComposer_mic svg", "detail"],
    ["item detail", "for-you&state=detail-question", "foryou", "send", ".mj_TrackerComposer_send svg", "detail"],
];
/**
 * The painting readIconDrawings leaves out, as rendered: whether the element fills and strokes, its
 * stroke width in drawing units, caps and joins. Colours are left to the themes. Same order and
 * filter as readIconDrawings.
 */
function readIconPaint(selector) {
    return (typeof selector === "string" ? [...document.querySelectorAll(selector)] : selector)
        .filter((el) => el instanceof SVGSVGElement && el.getBoundingClientRect().width > 0)
        .map((svg) =>
            [svg, ...svg.querySelectorAll("path,circle,rect,line,polyline,polygon,ellipse,g")].map((el) => {
                const css = getComputedStyle(el);
                const paint = {
                    filled: String(css.fill !== "none"),
                    stroked: String(css.stroke !== "none"),
                };
                if (css.stroke !== "none") {
                    paint.width = String(Number.parseFloat(css.strokeWidth));
                    paint.cap = css.strokeLinecap;
                    paint.join = css.strokeLinejoin;
                }
                return paint;
            }),
        );
}
/** Shape and paint together, element by element. */
async function readIcons(owner, selector) {
    const shapes = await owner.evaluate(readIconDrawings, selector);
    const paints = await owner.evaluate(readIconPaint, selector);
    return shapes.map((drawing, at) => drawing.map(([tag, attrs], i) => [tag, { ...attrs, ...paints[at][i] }]));
}
const protoArg = process.argv.indexOf("--proto");
const protoFile = protoArg === -1 ? process.env.MATRON_PROTO : process.argv[protoArg + 1];
if (!protoFile || !fs.existsSync(protoFile)) {
    console.error("icons: pass the proposal page as --proto <file> (or set MATRON_PROTO)");
    process.exit(2);
}
const proto = path.resolve(protoFile);
const looks = [
    "for-you",
    "shell",
    "chats",
    "boxes",
    "memories",
    "search",
    "channels",
    "projects",
    "settings",
    "tasks",
    "mission",
    "files",
]
    .map((screen) => `look.${screen}=new`)
    .join("&");
const onlyArg = process.argv.indexOf("--only");
const only = onlyArg === -1 ? "" : process.argv[onlyArg + 1];
ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
let failures = 0;
try {
    for (const [surface, fixture, screen, icon, selector, action] of MAPPING) {
        if (only && !`${surface} ${icon}`.includes(only)) continue;
        const { page, context } = await openPage(browser, {
            viewport:
                action === "tabs"
                    ? { width: 390, height: 844 }
                    : { width: action === "usage" ? 900 : 1440, height: 900 },
            now: Date.parse("2026-06-10T10:42:00Z"),
            theme: "light",
            url: `${base}/?screen=${fixture}&${looks}`,
        });
        const reference = await browser.newPage({ viewport: { width: 2040, height: 1200 } });
        try {
            await reference.goto(
                `${pathToFileURL(proto)}#screen=${screen}&dev=${action === "tabs" ? "phone" : "web"}&inst=1&theme=light&mw=1440&h=900`,
            );
            if (action === "usage") {
                // Narrow headers fold the meters into a gauge button; its panel carries the ring.
                await page.locator(".mn_UsageGauge_trigger").click();
                // The proposal draws the ring with its own helper (the phone's gauge and menu); the
                // helper's output stands in for it.
                await reference.evaluate(() => {
                    const holder = document.createElement("div");
                    // eslint-disable-next-line no-undef
                    holder.innerHTML = usageRing(41);
                    document.querySelector(".fw").append(holder);
                });
            }
            if (action === "settings") {
                await page.locator('[data-nav="settings"]').first().click();
                await page.locator(".mn_SettingsScreen .mn_Settings").waitFor();
            }
            if (action === "boxes") {
                await page.locator('[data-nav="ops"]').first().click();
                await page.locator(".mn_BxLink").first().click();
                await reference.locator('.fw [data-a="boxd"]').first().click();
            }
            if (action === "detail") await reference.locator('.fw [data-a="sel"]').first().click();
            if (action === "jump") {
                await page.locator(".mj_ChatView_messagePanel").evaluate((el) => {
                    el.scrollTop = el.scrollHeight;
                });
                await page.waitForTimeout(100);
                await page.locator(".mj_ChatView_messagePanel").evaluate((el) => {
                    el.scrollTop -= 600;
                });
                await reference
                    .locator('.fw button[data-a="jump"]')
                    .first()
                    .evaluate((el) => {
                        el.hidden = false;
                    });
            }
            if (action === "menu") await page.locator(".mj_HeaderOverflowTrigger").first().click();
            if (action === "menu" || action === "protoMenu")
                await reference.locator('.fw button[data-a="pop"]:has(svg[data-ic="more"])').last().click();
            const appIcons = page.locator(selector);
            await appIcons
                .first()
                .waitFor({ timeout: 2500 })
                .catch(() => {});
            await page.waitForLoadState("networkidle");
            const protoSelector = icon.includes(" ")
                ? icon
                : icon.startsWith(".")
                  ? `svg${icon}`
                  : `svg[data-ic="${icon}"]`;
            const expected = await readIcons(reference, `.fw ${protoSelector}`);
            const actual = await readIcons({ evaluate: (fn) => appIcons.evaluateAll(fn) }, null);
            const want = iconHash(expected[0]);
            for (const drawing of actual.length ? actual : [null]) {
                const got = iconHash(drawing);
                if (got === "missing" || want === "missing" || got !== want) {
                    console.error(`${surface}: ${icon} app=${got} prototype=${want}`);
                    failures++;
                }
            }
        } catch (error) {
            console.error(`${surface}: ${icon}: ${error.message}`);
            failures++;
        } finally {
            await context.close();
            await reference.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
if (failures) process.exitCode = 1;
