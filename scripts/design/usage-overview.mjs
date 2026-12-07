/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Boxes > Usage layout A, measured live from the prototype and pinned as numbers for CI.
 *   pnpm design:usage-overview
 *   node scripts/design/usage-overview.mjs --proto /path/to/matron-ui-proposal-v3.html --write
 * Missing parts, different layout, or wrong computed colours fail by default.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { OUT, ensureDesign, openPage, serve } from "./lib.mjs";

const argv = process.argv.slice(2);
const proto = argv.includes("--proto") ? argv[argv.indexOf("--proto") + 1] : null;
const write = argv.includes("--write");
if (write && !proto) throw new Error("--write requires --proto <file>");
const referenceFile = "design/usage-overview-reference.json";
const out = path.join(OUT, "usage-overview");
const NOW = Date.parse("2026-12-06T20:00:00Z");
const parts = {
    controls: [".mn_UoControls", ".r35x-controls"],
    range: [".mn_UoSeg", ".r35x-seg"],
    rangeButton: [".mn_UoSeg button", ".r35x-seg button"],
    group: [".mn_UoGroup", ".r35x-group"],
    total: [".mn_UoTotal", ".r35x-total"],
    estimate: [".mn_UoEstimate", ".r35x-estimate"],
    card: [".mn_UoCard", ".r35x-card"],
    cardTitle: [".mn_UoCard > header b", ".r35x-card > header b"],
    allowance: [".mn_UoAllow", ".r35x-allow"],
    allowanceTitle: [".mn_UoAllow > header b", ".r35x-allow > header b"],
    chart: [".mn_UoChart", ".r35x-chart"],
    period: [".mn_UoPeriod", ".r35x-period"],
    column: [".mn_UoColumn:not(.mn_UoUnknown)", ".r35n-col:not(.unknown)"],
    filled: [".mn_UoColumn i", ".r35n-col i"],
    date: [".mn_UoPeriod small", ".r35x-period small"],
    legend: [".mn_UoLegend", ".r35n-legend"],
    breakdown: [".mn_UoBreak", ".r35x-break"],
    row: [".mn_UoRow", ".r35x-row"],
    track: [".mn_UoTrack", ".r35n-stack"],
    rowMoney: [".mn_UoRow .mn_UoMoney", ".r35x-row .r35x-money"],
};
const sizeOnly = new Set(["cardTitle", "allowanceTitle", "date", "rowMoney", "filled"]);
const heightOnly = new Set(["filled"]);
const properties = ["fontSize", "color", "backgroundColor", "borderRadius", "padding", "gap", "fontWeight"];

async function measure(page, side) {
    return page.evaluate(
        ({ parts, side, sizeOnly, heightOnly, properties }) => {
            const root = document.querySelector(parts.controls[side]);
            if (!root) throw new Error("Missing Usage overview controls");
            const origin = root.getBoundingClientRect();
            const result = {};
            for (const [name, selectors] of Object.entries(parts)) {
                const el = document.querySelector(selectors[side]);
                if (!el) throw new Error("Missing Usage part: " + name);
                const r = el.getBoundingClientRect(),
                    c = getComputedStyle(el);
                const rec = Object.fromEntries(properties.map((p) => [p, c[p]]));
                // Text widths and bar fill height depend on the recorded usage, not the layout.
                if (!sizeOnly.includes(name))
                    Object.assign(rec, { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height });
                else if (!heightOnly.includes(name)) rec.height = r.height;
                if (name === "estimate") delete rec.x;
                result[name] = rec;
            }
            return result;
        },
        { parts, side, sizeOnly: [...sizeOnly], heightOnly: [...heightOnly], properties },
    );
}

async function custom(page, side) {
    const button = page
        .locator(side === 0 ? ".mn_UoSeg button" : ".r35x-seg button")
        .filter({ hasText: "Custom" })
        .first();
    await button.click();
    const selectors =
        side === 0
            ? [".mn_UoPicker", ".mn_UoPicker input", ".mn_UoApply"]
            : [".r35x-picker", ".r35x-picker input", ".r35x-apply"];
    return page.evaluate(
        (selectors) =>
            Object.fromEntries(
                selectors.map((selector, i) => {
                    const el = document.querySelector(selector);
                    if (!el) throw new Error("Missing date range picker part " + selector);
                    const r = el.getBoundingClientRect(),
                        c = getComputedStyle(el);
                    return [
                        ["picker", "field", "apply"][i],
                        {
                            width: r.width,
                            height: r.height,
                            backgroundColor: c.backgroundColor,
                            borderRadius: c.borderRadius,
                            padding: c.padding,
                        },
                    ];
                }),
            ),
        selectors,
    );
}

const browser = await chromium.launch();
const reference = write ? {} : JSON.parse(fs.readFileSync(referenceFile, "utf8"));
const results = {};
const errors = [];
let server;
try {
    if (!write) {
        ensureDesign();
        ({ server } = await serve());
    }
    const base = server ? "http://127.0.0.1:" + server.address().port : null;
    fs.mkdirSync(out, { recursive: true });
    for (const width of [390, 1440])
        for (const theme of ["light", "dark"]) {
            const key = width + "-" + theme,
                viewport = { width, height: width === 390 ? 844 : 800 };
            if (proto) {
                const context = await browser.newContext({
                    viewport,
                    colorScheme: theme,
                    locale: "en-US",
                    timezoneId: "UTC",
                });
                try {
                    const page = await context.newPage();
                    await page.goto(
                        pathToFileURL(path.resolve(proto)).href +
                            "#boxes=usage&usage2=a&dev=" +
                            (width === 390 ? "phone" : "pwa") +
                            "&theme=" +
                            theme +
                            "&mw=" +
                            width +
                            "&nofit=1",
                    );
                    await page.locator(".r35x-usage").first().waitFor();
                    await page.evaluate(() => document.fonts.ready);
                    const metrics = await measure(page, 1);
                    const picker = await custom(page, 1);
                    reference[key] = { ...metrics, ...picker };
                } finally {
                    await context.close();
                }
            }
            if (write) continue;
            try {
                const {
                    page,
                    context,
                    errors: pageErrors,
                    blocked,
                } = await openPage(browser, {
                    viewport,
                    now: NOW,
                    theme,
                    url:
                        base +
                        "/?screen=for-you&state=list&view=list&ops=fleet&usageOverview=1&look.shell=new&look.boxes=new&theme=" +
                        theme +
                        "&platform=web",
                });
                try {
                    if (width === 390) {
                        await page.getByRole("button", { name: /^More/ }).click();
                        await page.locator(".mn_ShellMore_row", { hasText: "Boxes" }).first().click();
                    } else await page.getByRole("button", { name: "Boxes", exact: true }).click();
                    const usageTab = page.getByRole("tab", { name: /^Usage( history)?$/ });
                    await usageTab.click({ timeout: 3000 });
                    await page.locator(".mn_UoRow").first().waitFor({ timeout: 3000 });
                    if (
                        (await page.locator(".mn_UoCard").count()) !== 1 ||
                        (await page.locator(".mn_UoPeriod").count()) !== 7 ||
                        (await page.locator(".mn_UoRow").count()) !== 4
                    )
                        throw new Error("Wrong overview structure");
                    if (!(await page.locator(".mn_UoTotal").innerText()).includes("at API prices"))
                        throw new Error("Missing price estimate");
                    await page.screenshot({ path: path.join(out, key + ".png") });
                    const metrics = await measure(page, 0);
                    const picker = await custom(page, 0);
                    await page.screenshot({ path: path.join(out, key + "-custom.png") });
                    await page.locator(".mn_UoApply").click({ timeout: 3000 });
                    if (await page.locator(".mn_UoPicker").count()) throw new Error("Custom range did not apply");
                    if (
                        (await page
                            .getByRole("button", { name: "Custom", exact: true })
                            .getAttribute("aria-pressed")) !== "true"
                    )
                        throw new Error("Custom range not selected");
                    const actual = { ...metrics, ...picker };
                    results[key] = actual;
                    for (const [part, expected] of Object.entries(reference[key]))
                        for (const [prop, value] of Object.entries(expected)) {
                            const got = actual[part]?.[prop];
                            // Two pixels covers fractional line boxes and the partial sample label.
                            const tolerance = 2;
                            const ok =
                                typeof value === "number"
                                    ? typeof got === "number" && Math.abs(got - value) <= tolerance
                                    : got === value;
                            if (!ok) errors.push(key + " " + part + "." + prop + ": " + got + " vs " + value);
                        }
                    // Same two background fixture reads ignored by the other harness checks.
                    const unexpected = blocked.filter(
                        (request) => !/^GET https:\/\/journal\.example\/(notify|coordinator)$/.test(request),
                    );
                    if (pageErrors.length || unexpected.length)
                        errors.push(key + " page errors/network: " + [...pageErrors, ...unexpected].join(", "));
                } finally {
                    await context.close();
                }
            } catch (error) {
                errors.push(key + ": " + error.message);
            }
        }
    if (write) fs.writeFileSync(referenceFile, JSON.stringify(reference, null, 4) + "\n");
    else {
        fs.writeFileSync(path.join(out, "measurements.json"), JSON.stringify(results, null, 4) + "\n");
        if (errors.length) {
            console.error(errors.join("\n"));
            process.exitCode = 1;
        } else console.log("Usage overview: four width/theme variants match prototype measurements.");
    }
} finally {
    await browser.close();
    server?.close();
}
