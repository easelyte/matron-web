/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Shared menu geometry and colours. Message copy/source, mission history, item detail, move/filer row and model chooser
 * have no matching drawing: use the opaque web variant at every width. Rooms opens
 * the Chats Rooms tab instead of a menu. Mission history retains its multi-line content.
 * Unpin uses the destructive colour.
 * Glass compares tint, blur and saturation; the optional SVG refraction is not implemented.
 * Run after build:design; --proto <file> --write refreshes the reference.
 */
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { ensureDesign, serve, openPage } from "./lib.mjs";
import { compareMeasures } from "./parts-lib.mjs";

const referenceFile = "design/menus-reference.json";
const args = process.argv.slice(2);
const proto = args.includes("--proto") ? args[args.indexOf("--proto") + 1] : null;
const write = args.includes("--write");
if (write && !proto) throw new Error("--write requires --proto");
const looks =
    "for-you shell settings boxes memories search mission projects newsession chats files channels signin tasks"
        .split(" ")
        .map((k) => "look." + k + "=new")
        .join("&");
const cases = [
    ["chat-row", "chats&list=1", ".mn_ChatRow", "right", "rowctx"],
    ["chat-dots", "chats&list=1", ".mj_ConversationMenu_trigger", "keyboard", "rowctx"],
    ["message", "chats", ".mj_EventTile", "right-last", "opaque"],
    ["header", "chats", ".mj_HeaderOverflowTrigger", "click", "rowctx"],
    ["coordinator", "chats&coordinator=1", ".mj_HeaderOverflowTrigger", "click", "coordmenu"],
    ["notify", "channels", ".mj_NotifyBell_trigger", "click", "notify"],
    ["for-you", "for-you", ".mn_FyRow", "right", "fyrow"],
    ["for-you-closable", "for-you", ".mn_FyRow", "right-second", "fyrow-closable"],
    ["project", "project", '[aria-label="Project actions"]', "click", "projmenu"],
    ["mission", "mission", '[aria-label="Mission actions"]', "click", "missmenu"],
    ["mission-chip", "chats&status=1", ".mj_MissionChip_trigger", "click", "opaque"],
    ["model", "chats&list=1", ".mn_Ns_model", "click", "opaque"],
    ["move-row", "project", ".mj_ProjectMission", "right", "opaque"],
    ["tracker-item", "for-you&state=detail-question", '[aria-label="Item actions"]', "click", "opaque"],
];
const measurements = {
    surface: [
        ["width", 1],
        ["radius", 0],
        ["padding", 0],
        ["border", 0],
        ["background", "colour"],
        ["shadow", 0],
        ["shadowColours", "colour"],
        ["shadowInsets", 0],
        ["filter", 0],
    ],
    row: [
        ["height", 1],
        ["radius", 0],
        ["padding", 0],
        ["gap", 0],
        ["size", 0],
        ["weight", 0],
        ["colour", "colour"],
        ["hover", "colour"],
    ],
    icon: [
        ["width", 0.5],
        ["height", 0.5],
        ["colour", "colour"],
    ],
    separator: [
        ["height", 0.5],
        ["margin", 0],
        ["background", "colour"],
    ],
    destructive: [["colour", "colour"]],
};
async function read(page, prototype) {
    const menu = page
        .locator(prototype ? ".fw .popm" : "[role=menu]")
        .filter({ visible: true })
        .first();
    await menu.waitFor({ timeout: 3500 });
    const row = prototype ? ".pmi" : "[role=menuitem],[role=menuitemradio]";
    // Force the actual CSS pseudo-class without scrolling or disturbing focus on an
    // anchored menu (especially one near the phone viewport edge).
    const session = await page.context().newCDPSession(page);
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    const { root } = await session.send("DOM.getDocument");
    const { nodeId } = await session.send("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: prototype ? ".fw .popm .pmi" : "[role=menu] [role=menuitem], [role=menu] [role=menuitemradio]",
    });
    await session.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    return menu.evaluate(
        (el, { row, prototype }) => {
            const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
            const colour = (v) => {
                ctx.clearRect(0, 0, 1, 1);
                ctx.fillStyle = v;
                ctx.fillRect(0, 0, 1, 1);
                return [...ctx.getImageData(0, 0, 1, 1).data];
            };
            const style = (e) => {
                if (!e) return null;
                const s = getComputedStyle(e),
                    b = e.getBoundingClientRect();
                return {
                    width: b.width,
                    height: b.height,
                    left: b.left,
                    right: b.right,
                    radius: s.borderRadius,
                    padding: s.padding,
                    border: s.borderTopWidth,
                    background: colour(s.backgroundColor),
                    colour: colour(s.color),
                    shadow: (s.boxShadow.match(/-?[\d.]+px/g) ?? []).join(" "),
                    shadowColours: (s.boxShadow.match(/(?:rgba?|color)\([^)]*\)/g) ?? []).flatMap(colour),
                    shadowInsets: (s.boxShadow.match(/inset/g) ?? []).length,
                    filter: s.backdropFilter.replace(/url\([^)]*\)\s*/, ""),
                    gap: s.gap,
                    size: s.fontSize,
                    weight: s.fontWeight,
                    margin: s.margin,
                };
            };
            const first = el.querySelector(row);
            return {
                surface: style(el),
                row: { ...style(first), hover: colour(getComputedStyle(first).backgroundColor) },
                rows: [...el.querySelectorAll(row)].map((item) => ({
                    ...style(item),
                    danger: item.matches(".mn_Menu_item_destructive,.mj_TrackerMenu_item_danger"),
                    glyph: style(item.querySelector("svg")),
                })),
                icon: style(first.querySelector(prototype ? "svg,i" : ".mn_Menu_icon,.mj_NotifyMenu_check,svg")),
                separator: style(el.querySelector(prototype ? ".pms" : "[role=separator]")),
                destructive: style(
                    el.querySelector(prototype ? ".dng" : ".mn_Menu_item_destructive,.mj_TrackerMenu_item_danger"),
                ),
            };
        },
        { row, prototype },
    );
}
if (!write) ensureDesign();
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const { server, base } = await serve();
const fixtureBrowser = {
    newContext: async (options) => {
        const context = await browser.newContext(options);
        await context.addInitScript(() => {
            const fetchOriginal = window.fetch;
            window.fetch = function (input, init) {
                const url = new URL(typeof input === "string" ? input : (input.url ?? String(input)), location.href);
                if (
                    url.hostname === "journal.example" &&
                    url.pathname.endsWith("/notify") &&
                    (!init?.method || init.method === "GET")
                )
                    return Promise.resolve(
                        new Response(JSON.stringify({ mode: "all", events: {}, convos: [], device_level: "all" }), {
                            headers: { "content-type": "application/json" },
                        }),
                    );
                return fetchOriginal.call(this, input, init);
            };
        });
        return context;
    },
};
const reference = write ? {} : JSON.parse(fs.readFileSync(referenceFile, "utf8"));
let failures = 0;
try {
    for (const platform of ["web", "iphone"])
        for (const theme of ["light", "dark"]) {
            const viewport = platform === "web" ? { width: 1280, height: 860 } : { width: 390, height: 844 };
            const key = platform + "-" + theme;
            if (proto) {
                const variants = {};
                for (const [kind, screen] of [
                    ["rowctx", "convos"],
                    ["coordmenu", "convos"],
                    ["fyrow", "foryou"],
                    ["fyrow-closable", "foryou"],
                    ["projmenu", "project"],
                    ["missmenu", "mission"],
                    ["notify", "channels"],
                ]) {
                    const page = await browser.newPage({ viewport, colorScheme: theme });
                    try {
                        await page.goto(
                            pathToFileURL(proto).href +
                                "#screen=" +
                                screen +
                                "&dev=" +
                                (platform === "web" ? "web" : "phone") +
                                "&theme=" +
                                theme +
                                "&capfreeze=1&nofit=1&chrome=0",
                        );
                        await page.waitForSelector(".fw .frame");
                        await page.evaluate((kind) => {
                            const arg = kind.startsWith("fyrow")
                                ? document.querySelectorAll(".fw .row.fy")[kind === "fyrow-closable" ? 1 : 0]?.dataset.v
                                : kind === "projmenu"
                                  ? S.proj
                                  : kind === "missmenu"
                                    ? S.mis
                                    : S.chat;
                            S.pop = {
                                kind: kind === "fyrow-closable" ? "fyrow" : kind,
                                arg,
                                x: 350,
                                y: 120,
                                ph: S.dev === "phone",
                            };
                            render();
                        }, kind);
                        const reading = await read(page, true);
                        variants[kind] = Object.fromEntries(
                            Object.entries(measurements).map(([part, fields]) => [
                                part,
                                reading[part] &&
                                    Object.fromEntries(fields.map(([field]) => [field, reading[part][field]])),
                            ]),
                        );
                    } finally {
                        await page.close();
                    }
                }
                if (proto) reference[key] = variants;
            }
            if (write) continue;
            for (const [name, screen, trigger, action, variant] of cases) {
                let context;
                try {
                    const opened = await openPage(fixtureBrowser, {
                        viewport,
                        theme,
                        now: "2026-06-10T10:42:00Z",
                        url:
                            base +
                            "/?screen=" +
                            screen +
                            "&theme=" +
                            theme +
                            "&platform=" +
                            platform +
                            "&" +
                            (name === "move-row" ? looks.replace("look.projects=new", "look.projects=current") : looks),
                    });
                    context = opened.context;
                    const page = opened.page;
                    if (name === "model") await page.locator(".mn_ChatList_new").click({ timeout: 3500 });
                    const triggers = page.locator(trigger).filter({ visible: true });
                    const target =
                        action === "right-last"
                            ? triggers.last()
                            : action === "right-second"
                              ? triggers.nth(1)
                              : triggers.first();
                    const open = async () => {
                        if (action === "keyboard") {
                            await target.focus({ timeout: 3500 });
                            await target.press("Enter");
                        } else
                            await target.click({
                                button: action.startsWith("right") ? "right" : "left",
                                timeout: 3500,
                            });
                    };
                    const visibleMenu = page.locator("[role=menu]").filter({ visible: true }).first();
                    await open();
                    // An async fixture refresh can replace a header immediately after the
                    // first click; reopen once if it disappeared before measuring.
                    try {
                        await visibleMenu.waitFor({ timeout: 1500 });
                    } catch {
                        await open();
                        await visibleMenu.waitFor({ timeout: 3500 });
                    }
                    if (
                        process.env.MENU_SHOTS &&
                        platform === "web" &&
                        ["chat-row", "header", "project"].includes(name)
                    )
                        await page.screenshot({ path: process.env.MENU_SHOTS + "/" + key + "-" + name + ".png" });
                    let actual;
                    for (let attempt = 0; attempt < 3; attempt++) {
                        try {
                            if (!(await visibleMenu.isVisible())) await open();
                            actual = await read(page, false);
                            if (actual.surface.width > 0) break;
                        } catch (error) {
                            // A fixture can replace the open menu between the DOM and CSS
                            // protocol calls. Retry the read, not any visual mismatch.
                            if (attempt === 2 || !/Could not find node|Timeout|detached/.test(error.message))
                                throw error;
                        }
                    }
                    if (!actual || actual.surface.width === 0)
                        throw new Error("Menu did not stay mounted for measurement");
                    const expected = structuredClone(
                        variant === "opaque" ? reference["web-" + theme].rowctx : reference[key][variant],
                    );
                    // These fixtures have no destructive action, while mission
                    // history rows contain richer content instead of a single icon and label.
                    if (["header", "message", "model", "mission-chip", "move-row"].includes(name))
                        expected.destructive = null;
                    if (["model", "mission-chip", "tracker-item", "move-row"].includes(name)) expected.separator = null;
                    if (name === "tracker-item" || name === "move-row") {
                        delete expected.icon;
                        delete expected.row.gap;
                    }
                    if (name === "mission-chip") {
                        delete expected.icon;
                        delete expected.row.height;
                        delete expected.row.gap;
                    }
                    // The Coordinator's menu has an Archive group in the app.
                    if (name === "coordinator") expected.separator = reference[key].rowctx.separator;
                    const { rows, missing } = compareMeasures(actual, expected, measurements);
                    const off = rows.filter((r) => r.off);
                    // In addition to the representative row and icons, check the whole run.
                    // In particular a final item must not grow a legacy border or extra padding.
                    for (const [index, item] of actual.rows.entries()) {
                        const baseline = {
                            ...expected.row,
                            colour: item.danger
                                ? (expected.destructive?.colour ?? reference[key].rowctx.destructive.colour)
                                : reference[key].rowctx.row.colour,
                        };
                        const result = compareMeasures(
                            { row: item },
                            { row: baseline },
                            { row: measurements.row.filter(([field]) => field !== "hover") },
                        );
                        off.push(
                            ...result.rows
                                .filter((r) => r.off)
                                .map((r) => ({ ...r, measure: `row[${index}].${r.name}` })),
                        );
                        if (
                            [
                                "chat-row",
                                "chat-dots",
                                "message",
                                "header",
                                "coordinator",
                                "for-you",
                                "for-you-closable",
                                "project",
                                "mission",
                            ].includes(name)
                        ) {
                            const iconReference = { ...expected.icon, colour: baseline.colour };
                            const iconResult = compareMeasures(
                                { icon: item.glyph },
                                { icon: iconReference },
                                { icon: measurements.icon },
                            );
                            off.push(
                                ...iconResult.rows
                                    .filter((r) => r.off)
                                    .map((r) => ({ ...r, measure: `row[${index}].icon.${r.name}` })),
                            );
                            if (iconResult.missing.length)
                                off.push({ measure: `row[${index}].icon`, app: "missing", prototype: "present" });
                        }
                        if (item.border !== "0px")
                            off.push({ measure: `row[${index}].border`, app: item.border, prototype: "0px" });
                    }
                    if (actual.surface.left < -1 || actual.surface.right > viewport.width + 1)
                        off.push({
                            measure: "surface.viewport",
                            app: [actual.surface.left, actual.surface.right],
                            prototype: "inside viewport",
                        });
                    failures += off.length + missing.length;
                    console.log(key, name, off.length || missing.length ? JSON.stringify({ off, missing }) : "ok");
                } catch (e) {
                    failures++;
                    console.error(key, name, e.message.split("\n")[0]);
                } finally {
                    await context?.close();
                }
            }
        }
    if (write) fs.writeFileSync(referenceFile, JSON.stringify(reference, null, 2) + "\n");
} finally {
    await browser.close();
    server.close();
}
if (args.includes("--strict") && failures) process.exitCode = 1;
