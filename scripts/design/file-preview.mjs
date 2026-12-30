/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Strict preview chrome check. Reference: the side preview and full file viewer in the design
 * (C13/C15), and the shared loading / error example (C31). Measurements were taken from the
 * final rendered prototype, not from its earlier component definitions. The two toolbar variants
 * deliberately differ: extension badge and Open in the side panel, glyph and Download in the
 * full viewer; glass controls and a separate navigation row on phone.
 *
 * The fixture serves the same synthetic file in ready, pending and rejected states. Open the
 * real app components via the chat chip, not gallery stand-ins. Under 1000 there is no side panel.
 * Run after build:design; any mismatch exits nonzero.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { DIST, openPage, OUT, serve } from "./lib.mjs";
import { measure as measureStatus } from "./status-states.mjs";

const NOW = Date.parse("2026-06-10T10:42:00Z");
const COLORS = {
    light: {
        card: "rgb(255, 255, 255)",
        raised: "rgb(255, 255, 255)",
        sunken: "rgb(230, 228, 222)",
        ink: "rgb(27, 24, 21)",
        quiet: "rgb(92, 87, 79)",
        meta: "rgb(92, 87, 79)",
        accent: "rgb(10, 96, 109)",
        onAccent: "rgb(255, 255, 255)",
        work: "rgb(10, 96, 109)",
        line: "rgb(216, 209, 197)",
        badge: "color(srgb 0.0392157 0.376471 0.427451 / 0.14)",
        glass: "color(srgb 1 1 1 / 0.5)",
    },
    dark: {
        card: "rgb(28, 36, 49)",
        raised: "rgb(38, 49, 67)",
        sunken: "rgb(15, 20, 28)",
        ink: "rgb(230, 234, 241)",
        quiet: "rgb(175, 184, 198)",
        meta: "rgb(173, 182, 195)",
        accent: "rgb(110, 205, 220)",
        onAccent: "rgb(22, 24, 26)",
        work: "rgb(96, 222, 241)",
        line: "rgb(44, 54, 70)",
        badge: "color(srgb 0.431373 0.803922 0.862745 / 0.14)",
        glass: "color(srgb 0.109804 0.141176 0.192157 / 0.46)",
    },
};

let failures = 0;
let count = 0;
let label = "";
function check(name, actual, expected) {
    count++;
    const ok =
        typeof expected === "number"
            ? typeof actual === "number" && Math.abs(actual - expected) <= 0.5
            : expected instanceof RegExp
              ? expected.test(actual)
              : actual === expected;
    if (!ok) {
        failures++;
        console.error(`${label} ${name}: expected ${expected}, got ${actual}`);
    }
}

async function measure(page, selector, expected, pseudo = null) {
    const locator = page.locator(selector).first();
    if ((await locator.count()) === 0) {
        check(selector, "missing", "present");
        return;
    }
    const values = await locator.evaluate(
        (e, { keys, pseudo }) => {
            const s = getComputedStyle(e, pseudo);
            const r = e.getBoundingClientRect();
            return Object.fromEntries(keys.map((k) => [k, !pseudo && (k === "width" || k === "height") ? r[k] : s[k]]));
        },
        { keys: Object.keys(expected), pseudo },
    );
    for (const [k, v] of Object.entries(expected)) check(`${selector}${pseudo ?? ""} ${k}`, values[k], v);
    return values;
}

async function phoneGlass(page, selector, c) {
    await measure(page, selector, {
        backgroundColor: "rgba(0, 0, 0, 0)",
        boxShadow: "none",
        backdropFilter: "none",
    });
    await measure(
        page,
        selector,
        {
            backgroundColor: c.glass,
            backdropFilter: "blur(24px) saturate(1.8)",
            boxShadow: /0px 0px 0px 1px inset,.*0px 1px 0px 0px inset,.*0px 6px 18px 0px/,
        },
        "::before",
    );
}

async function toolbar(page, panel, phone, c, state) {
    const header = panel ? ".mn_FilePreview_header" : ".mj_MediaViewer_header";
    const close = panel ? ".mn_FilePreview_close" : ".mj_MediaViewer_close";
    const name = panel ? ".mn_FilePreview_name" : ".mj_MediaViewer_name";
    const meta = panel ? ".mn_FilePreview_kind" : ".mj_MediaViewer_meta";
    const tile = panel ? ".mn_FilePreview_badge" : ".mn_MediaViewer_tile";
    const action = panel ? ".mn_FilePreview_open" : ".mj_MediaViewer_download";
    await measure(page, header, {
        gap: panel ? "8px" : phone ? "8px 10px" : "10px",
        // The name line (the phone sheet title, 15px by the type roles) and its first-line alignment with Close set the header.
        height: panel ? 64.8 : phone ? 120.1 : 59.4,
        // The panel's X sits in the corner (side-panel.pcss); the header keeps room for it on the right.
        padding: panel ? "10px 52px 10px 12px" : phone ? "8px 12px 0px" : "8px 12px",
        borderBottomWidth: phone ? "0px" : "1px",
        backgroundColor: phone ? "rgba(0, 0, 0, 0)" : c.card,
    });
    await measure(page, name, {
        fontSize: phone ? "15px" : "16px",
        fontWeight: "600",
        lineHeight: phone ? "19.5px" : "22px",
        color: c.ink,
        textOverflow: "ellipsis",
    });
    await measure(page, meta, {
        fontSize: panel ? "12px" : "11px",
        fontWeight: "400",
        lineHeight: panel ? "16.8px" : "15.4px",
        color: c.meta,
        textOverflow: "ellipsis",
    });
    if (panel) {
        await measure(page, tile, {
            height: 17.4,
            fontSize: "11px",
            fontWeight: "600",
            letterSpacing: "0.44px",
            padding: "1px 6px",
            borderRadius: "5px",
            color: c.accent,
            backgroundColor: c.badge,
        });
        await measure(page, action, {
            height: 26,
            padding: "0px 9px",
            fontSize: "12px",
            fontWeight: "500",
            borderRadius: "8px",
            backgroundColor: c.accent,
            color: c.onAccent,
        });
    } else {
        await measure(page, tile, {
            width: 26,
            height: 26,
            borderRadius: "10px",
            backgroundColor: c.sunken,
            color: c.quiet,
            boxShadow: `${c.line} 0px 0px 0px 1px inset`,
        });
        await measure(page, tile + " svg", { width: 15, height: 15 });
        if (phone) {
            await measure(page, action, {
                width: 44,
                height: 44,
                borderRadius: "50%",
                padding: "0px",
                color: c.quiet,
            });
            await phoneGlass(page, action, c);
            await measure(page, action + " svg", { width: 16, height: 16 });
            await measure(page, ".mn_MediaViewer_stepper", {
                height: 57,
                padding: "6px 14px",
                borderBottomWidth: "1px",
            });
        } else {
            await measure(page, action, {
                height: 26,
                padding: "0px 9px",
                fontSize: "12px",
                fontWeight: "500",
                borderRadius: "8px",
                backgroundColor: c.raised,
                color: c.ink,
                borderTopWidth: "1px",
            });
        }
        await measure(page, ".mn_MediaViewer_step", {
            width: phone ? 44 : 26,
            height: phone ? 44 : 26,
            borderRadius: "6px",
        });
        await measure(page, ".mj_MediaViewer_count", { fontSize: "12px", color: c.quiet });
    }
    await measure(page, close, {
        width: phone ? 44 : 32,
        height: phone ? 44 : 32,
        borderRadius: "50%",
        padding: "0px",
        color: c.quiet,
        ...(phone
            ? {}
            : {
                  backgroundColor: c.sunken,
                  boxShadow: `${c.line} 0px 0px 0px 1px inset`,
              }),
        borderTopWidth: "0px",
    });
    if (phone) await phoneGlass(page, close, c);
    await measure(page, close + " svg", { width: 16, height: 16 });
    const box = await page.locator(header).boundingBox();
    const closeBox = await page.locator(close).boundingBox();
    check("close right inset", box.x + box.width - closeBox.x - closeBox.width, 12);
    if (state === "ready")
        check(
            "ellipsis does not cover close",
            await page
                .locator(name)
                .evaluate(
                    (e, sel) =>
                        e.getBoundingClientRect().right <= document.querySelector(sel).getBoundingClientRect().left,
                    close,
                ),
            true,
        );
}

async function status(page, root, state, c, retry = true) {
    if (state === "ready") return;
    const selector = `${root} .mj_FilesPreview_status_${state}`;
    await page
        .locator(selector)
        .waitFor({ timeout: 5000 })
        .catch(() => undefined);
    await measure(page, selector, {
        color: c.quiet,
        fontSize: "13px",
        fontWeight: "400",
        lineHeight: "18.2px",
        gap: "4px",
        textAlign: "center",
        justifyContent: "center",
        alignItems: "center",
        padding: "12px",
    });
    const role = state === "loading" ? "status" : "alert";
    check("accessible state", await page.locator(`${selector}[role="${role}"]`).count(), 1);
    if (state === "loading") {
        await measure(page, selector + " .mj_FilesPreview_spinner", {
            width: 13,
            height: 13,
            borderRadius: "50%",
            borderTopColor: c.work,
            animationName: "none",
        });
    } else if (retry) {
        const action = selector + " .mj_FilesRetry";
        await measure(page, action, {
            color: c.accent,
            fontSize: "12px",
            fontWeight: "500",
            borderTopWidth: "0px",
            padding: "0px",
            backgroundColor: "rgba(0, 0, 0, 0)",
        });
        if (page.viewportSize().width === 390) {
            const { controls: [target] } = await measureStatus(page, action, 0);
            check("Retry 44 × 44 hit area", target.hits, true);
            check("Retry visible height within 32px", target.bounds[1] <= 32, true);
        }
    }
}

// Hold back the viewer's actual lazy chunk, then fail it. This checks the real deferred frame
// (not a second copy of its markup built for the harness).
async function chunkFrame(browser, base, width, theme, dir) {
    const c = COLORS[theme];
    label = `${width}/${theme}/chunk`;
    const { page, context } = await openPage(browser, {
        viewport: { width, height: 860 },
        now: NOW,
        theme,
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&theme=${theme}`,
    });
    try {
        const assets = path.join(DIST, "assets");
        const chunk = fs
            .readdirSync(assets)
            .find(
                (file) =>
                    file.endsWith(".js") && fs.readFileSync(path.join(assets, file), "utf8").includes("Reset zoom"),
            );
        if (!chunk) throw new Error("Media viewer chunk missing");
        let release;
        const hold = new Promise((resolve) => {
            release = resolve;
        });
        await page.route(`**/${chunk}`, async (route) => {
            await hold;
            await route.abort();
        });
        await page.locator('[data-file-ref="fixture-wide-timeline.svg"]').click();
        if (width === 1280) await page.locator(".mn_FilePreview_open").click();
        await page.mouse.move(0, 0);
        await status(page, ".mn_MediaViewer", "loading", c);
        await measure(page, ".mj_MediaViewer_header .mj_MediaViewer_close", {
            width: width === 390 ? 44 : 32,
            height: width === 390 ? 44 : 32,
            borderRadius: "50%",
            ...(width === 390 ? {} : { backgroundColor: c.sunken }),
            color: c.quiet,
        });
        if (width === 390) await phoneGlass(page, ".mj_MediaViewer_header .mj_MediaViewer_close", c);
        await page.screenshot({ path: path.join(dir, `chunk-${width}-${theme}-loading.png`) });
        release();
        await status(page, ".mn_MediaViewer", "error", c);
        await measure(page, ".mj_MediaViewer_header .mj_MediaViewer_close", {
            width: width === 390 ? 44 : 32,
            height: width === 390 ? 44 : 32,
            ...(width === 390 ? {} : { backgroundColor: c.sunken }),
        });
        if (width === 390) await phoneGlass(page, ".mj_MediaViewer_header .mj_MediaViewer_close", c);
        await page.screenshot({ path: path.join(dir, `chunk-${width}-${theme}-error.png`) });
        await page.locator('.mn_MediaViewer button[aria-label="Close"]').click();
        await page.locator(".mn_MediaViewer").waitFor({ state: "detached" });
    } catch (error) {
        failures++;
        console.error(`${label}: ${error.message}`);
    } finally {
        await context.close();
    }
}

const { server, base } = await serve();
const browser = await chromium.launch();
const dir = path.join(OUT, "file-preview");
fs.mkdirSync(dir, { recursive: true });
try {
    for (const width of [1280, 390])
        for (const theme of ["light", "dark"])
            for (const state of ["ready", "loading", "error"]) {
                const c = COLORS[theme];
                label = `${width}/${theme}/${state}`;
                const { page, context, errors } = await openPage(browser, {
                    viewport: { width, height: 860 },
                    now: NOW,
                    theme,
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&theme=${theme}&preview=${state}`,
                });
                try {
                    await page.locator('[data-file-ref="fixture-wide-timeline.svg"]').click();
                    await page.mouse.move(0, 0);
                    if (width === 1280) {
                        await page.locator(".mn_FilePreview_header").waitFor();
                        await toolbar(page, true, false, c, state);
                        await status(page, ".mn_FilePreview", state, c);
                        if (state === "ready") await page.locator(".mn_FilePreview_body img").waitFor();
                        await page.screenshot({ path: path.join(dir, `panel-${theme}-${state}.png`) });
                        await page.locator(".mn_FilePreview_open").click();
                        await page.mouse.move(0, 0);
                    } else check("phone skips side panel", await page.locator(".mn_FilePreview").count(), 0);
                    await page.locator(".mn_MediaViewer_tile").waitFor();
                    await toolbar(page, false, width === 390, c, state);
                    await status(page, ".mn_MediaViewer", state, c);
                    if (state === "ready") await page.locator(".mj_MediaViewer_img").waitFor();
                    await page.screenshot({ path: path.join(dir, `viewer-${width}-${theme}-${state}.png`) });
                    check("uncaught errors", errors.length, 0);
                } catch (error) {
                    failures++;
                    console.error(`${label}: ${error.message}`);
                } finally {
                    await context.close();
                }
            }
    for (const width of [1280, 390])
        for (const theme of ["light", "dark"]) {
            await chunkFrame(browser, base, width, theme, dir);
        }
} finally {
    await browser.close();
    server.close();
}
console.log(`file-preview: ${count} assertions, ${failures} mismatches`);
if (failures) process.exitCode = 1;
