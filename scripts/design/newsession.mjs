/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { ensureDesign, serve, openPage } from "./lib.mjs";
import { compareMeasures, readParts } from "./parts-lib.mjs";

const args = process.argv.slice(2);
const write = args.includes("--write");
const proto = args.includes("--proto") ? args[args.indexOf("--proto") + 1] : null;
if (write && !proto) throw new Error("--write requires --proto <file>");
const file = "design/newsession-reference.json";
const reference = write
    ? { _source: "Prototype HTML build 46859e7f measurements" }
    : JSON.parse(fs.readFileSync(file, "utf8"));
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
if (shots) fs.mkdirSync(shots, { recursive: true });

const parts = {
    header: { app: ".mn_Ns_head", proto: ".fw .shin .srow" },
    close: { app: ".mn_Ns_close", proto: ".fw .shin .ib.xc", origin: "header" },
    closeIcon: { app: ".mn_Ns_close svg", proto: ".fw .shin .ib.xc svg", origin: "close" },
    sheet: { app: ".mn_Ns", proto: ".fw .shin" },
    wake: { app: ".mn_Ns_boxTrail button", proto: "[data-bxwakebtn]" },
    start: { app: ".mn_Ns_foot button", proto: "[data-a=nsstart]" },
};
const measures = {
    close: [
        ["width", 0],
        ["height", 0],
        ["right", 1],
        ["background", "colour"],
        ["colour", "colour"],
        ["borderWidth", 0],
        ["borderRadius", 0],
        ["insetRing", false],
        ["shadow", false],
        ["outlineColour", false],
        ["headerCenterY", 1],
    ],
    closeIcon: [
        ["width", 0],
        ["height", 0],
        ["centerX", 1],
        ["centerY", 1],
    ],
    wake: [
        ["background", "colour"],
        ["borderColour", "colour"],
        ["borderWidth", 0],
        ["height", 1],
    ],
    start: [
        ["background", "colour"],
        ["width", 2],
        ["height", 1],
    ],
};

// The public fixture and the drawing have different fleets. Compare each row's dot count,
// and normalize only the numeric live/disk readings and unit on the Near limit row.
function readPicker(side) {
    const app = side === "app";
    const sheet = document.querySelector(app ? ".mn_Ns" : ".fw .shin");
    const rows = [...sheet.querySelectorAll(app ? ".mn_Ns_pick" : ".nsbx")];
    const visible = (el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
    const dots = (row) => {
        const explicit = [...row.querySelectorAll(".mn_BoxChip_dot, .bxd, .sdot i")].filter(visible).length;
        const pseudo = [...row.querySelectorAll(".mn_Ns_state")].filter((el) => {
            const css = getComputedStyle(el, "::before");
            return css.content !== "none" && css.content !== "normal" && css.display !== "none";
        }).length;
        return explicit + pseudo;
    };
    const badge = app ? ".mn_Ns_tag_near" : '[data-bxpill="near"]';
    const near = rows.find((row) => {
        const tag = row.querySelector(badge);
        return tag && visible(tag) && /^Near limit · .*\d+%$/.test(tag.textContent.trim());
    });
    const capacity = near?.querySelector(app ? ".mn_Ns_meta" : ".nsbx2")?.textContent.trim() ?? "";
    return {
        dots: rows.map(dots),
        outsideDots: dots(sheet) - rows.reduce((sum, row) => sum + dots(row), 0),
        capacity: capacity.replace(/\d+ live/g, "N live").replace(/\d+(?:\.\d+)? (?:GiB|GB) free/g, "N GB free"),
        near: Boolean(near),
        label: sheet.querySelector(app ? ".mn_Ns_foot button" : "[data-a=nsstart]")?.textContent.trim(),
    };
}

ensureDesign();
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const { server, base } = await serve();
let failures = 0;
try {
    for (const [platform, viewport] of [
        ["web", { width: 1280, height: 800 }],
        ["iphone", { width: 390, height: 844 }],
    ]) {
        for (const theme of ["light", "dark"]) {
            const phone = platform === "iphone";
            const key = platform + "-" + theme;
            const side = write ? "proto" : "app";
            const session = write
                ? null
                : await openPage(browser, {
                      viewport,
                      theme,
                      now: "2026-06-10T10:42:00Z",
                      url:
                          base +
                          "/?screen=chats&list=1&theme=" +
                          theme +
                          "&platform=" +
                          platform +
                          "&look.shell=new&look.chats=new&boxPicker=ready",
                  });
            const page = session?.page ?? (await browser.newPage({ viewport }));
            try {
                if (write) {
                    await page.goto(
                        pathToFileURL(proto).href +
                            "#screen=newsession&dev=" +
                            (phone ? "phone" : "web") +
                            "&theme=" +
                            theme +
                            "&capfreeze=1&nofit=1&chrome=0&bxs=normal",
                    );
                    await page.locator(".fw .nsbx").first().waitFor();
                } else {
                    await page.locator(".mn_ChatList_new").click();
                    await page.locator(".mn_Ns_folders").waitFor();
                    await page.locator(".mn_Ns_body").evaluate((el) => (el.scrollTop = 0));
                }
                const reading = await page.evaluate(readPicker, side);
                const standard = Object.fromEntries(
                    Object.entries(measures).map(([part, list]) => [
                        part,
                        list.filter(
                            ([name]) => !["outlineColour", "centerX", "centerY", "headerCenterY"].includes(name),
                        ),
                    ]),
                );
                const styles = await page.evaluate(readParts, {
                    parts,
                    measures: standard,
                    side,
                    phone,
                    origin: "sheet",
                });
                const extra = await page.evaluate(
                    ({ parts, side }) => {
                        const close = document.querySelector(parts.close[side]);
                        if (!close) return null;
                        const icon = close.querySelector("svg");
                        if (!icon) return null;
                        const r = close.getBoundingClientRect();
                        const i = icon.getBoundingClientRect();
                        const h = close.parentElement.getBoundingClientRect();
                        const shadow = getComputedStyle(close).boxShadow;
                        return {
                            width: r.width,
                            height: r.height,
                            outlineColour: shadow.match(/rgba?\([^)]*\)/)?.[0] ?? "none",
                            centerX: i.x + i.width / 2 - r.x - r.width / 2,
                            centerY: i.y + i.height / 2 - r.y - r.height / 2,
                            headerCenterY: r.y + r.height / 2 - h.y - h.height / 2,
                        };
                    },
                    { parts, side },
                );
                if (extra) {
                    styles.close.width = extra.width;
                    styles.close.height = extra.height;
                    styles.close.outlineColour = extra.outlineColour;
                    styles.close.headerCenterY = extra.headerCenterY;
                    styles.closeIcon.centerX = extra.centerX;
                    styles.closeIcon.centerY = extra.centerY;
                }
                if (shots)
                    await page.screenshot({ path: shots + "/ns-" + side + "-" + key + ".png", animations: "disabled" });
                if (write) {
                    if (!reading.dots.length || new Set(reading.dots).size !== 1)
                        throw new Error(key + ": inconsistent prototype dots");
                    if (!reading.near || !styles.wake || !styles.start || !styles.close || !styles.closeIcon)
                        throw new Error(key + ": required prototype parts are missing");
                    reference[key] = { ...reading, dots: reading.dots[0], ...styles };
                    continue;
                }
                const want = reference[key];
                const check = (name, got, expected) => {
                    if (got !== expected) {
                        console.log(key, name, got, "expected", expected);
                        failures++;
                    }
                };
                if (!reading.dots.length) throw new Error(key + ": no box rows");
                reading.dots.forEach((count, index) => check("row " + index + " dots", count, want.dots));
                for (const field of ["outsideDots", "capacity", "near", "label"])
                    check(field, reading[field], want[field]);
                // The approved scale snap keeps the desktop meta role and moves
                // the phone model chooser from 13.5 to the 13px body role.
                const model = await page.locator(".mn_Ns_model").evaluate((el) => {
                    const style = getComputedStyle(el);
                    return { size: style.fontSize, weight: style.fontWeight, line: style.lineHeight };
                });
                check("model size", model.size, phone ? "13px" : "12px");
                check("model weight", model.weight, "500");
                check("model leading", model.line, phone ? "18.2px" : "16.8px");
                if (phone) {
                    // Verify the actual hit region, including the invisible extension and any
                    // clipping or overlap. Sample every pixel centre in the 44px square.
                    const hitArea = await page.locator(parts.close.app).evaluate((close) => {
                        const r = close.getBoundingClientRect();
                        const extension = getComputedStyle(close, "::before");
                        if (
                            Math.max(r.width, parseFloat(extension.width) || 0) < 44 ||
                            Math.max(r.height, parseFloat(extension.height) || 0) < 44
                        )
                            return false;
                        const x = r.x + r.width / 2;
                        const y = r.y + r.height / 2;
                        for (let dy = -21.5; dy < 22; dy++) {
                            for (let dx = -21.5; dx < 22; dx++) {
                                if (!close.contains(document.elementFromPoint(x + dx, y + dy))) return false;
                            }
                        }
                        return true;
                    });
                    check("close hit area at least 44x44", hitArea, true);
                }
                const { rows, missing } = compareMeasures(styles, want, measures);
                for (const row of rows.filter((row) => row.off)) {
                    console.log(key, row.measure, row.app, "expected", row.prototype);
                    failures++;
                }
                for (const part of missing) {
                    console.log(key, "missing", part);
                    failures++;
                }
                if (
                    session.errors.length ||
                    session.blocked.some((r) => !/^GET https:\/\/journal\.example\/(notify|coordinator)$/.test(r))
                )
                    throw new Error(key + ": unexpected browser errors or requests");
            } finally {
                if (session) await session.context.close();
                else await page.close();
            }
        }
    }
    if (write) fs.writeFileSync(file, JSON.stringify(reference, null, 2) + "\n");
    else console.log(failures + " new session measurements outside tolerance");
    if (failures && args.includes("--strict")) process.exitCode = 1;
} finally {
    await browser.close();
    server.close();
}
