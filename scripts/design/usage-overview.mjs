/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Boxes > Usage layout A, pinned as numbers for CI. The compact filters and categorical
 * tracks deliberately supersede the prototype measurements in the approved reference.
 *   pnpm design:usage-overview
 *   node scripts/design/usage-overview.mjs --proto /path/to/matron-ui-proposal-v3.html --write
 * Reapply the approved polish deltas if regenerating the original prototype reference.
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

// Hit-test the invisible extensions as well as the visual track.
async function polish(page, width, key, errors) {
    const check = (ok, message) => {
        if (!ok) errors.push(key + " " + message);
    };
    const content = await page.locator(".mn_Uo").evaluate((el) => {
        const { left, right } = el.getBoundingClientRect();
        return { left, right };
    });
    const controls = await page.locator(".mn_UoSeg").evaluateAll((segments) =>
        segments.map((segment) => ({
            left: segment.getBoundingClientRect().left,
            right: segment.getBoundingClientRect().right,
            height: segment.getBoundingClientRect().height,
            widths: [...segment.querySelectorAll("button")].map((button) => button.getBoundingClientRect().width),
            top: segment.getBoundingClientRect().top,
            buttons: [...segment.querySelectorAll("button")].map((button) => {
                const r = button.getBoundingClientRect();
                const x = r.x + r.width / 2;
                const y = r.y + r.height / 2;
                return (
                    r.width >= 44 &&
                    [-21.5, 21.5].every(
                        (d) =>
                            document.elementFromPoint(x, y + d) === button &&
                            document.elementFromPoint(x + d, y) === button,
                    )
                );
            }),
        })),
    );
    const near = (a, b) => Math.abs(a - b) <= 1;
    check(controls.length === 2, "expected two segmented controls");
    for (const control of controls) {
        check(Math.max(...control.widths) - Math.min(...control.widths) <= 1, "segment widths must be equal");
        if (width === 390) {
            check(near(control.left, content.left), "phone control must align with content left");
            check(near(control.right, content.right), "phone control must align with content right");
        }
        check(control.height === (width === 390 ? 32 : 28), "segment visual height: " + control.height);
        if (width === 390) check(control.buttons.every(Boolean), "segment hit area must be at least 44px");
    }
    if (width === 390) check(controls[0].top < controls[1].top, "phone controls must occupy separate rows");
    if (width === 1440) {
        const [range, group] = controls;
        check(range.top === group.top, "wide segments must share a row");
        check(near(range.left, content.left) && near(group.right, content.right), "wide controls must span content");
        check(near(range.right - range.left, group.right - group.left), "wide controls must have equal widths");
        check(group.left > range.right, "wide controls must have a gap");
    }
    for (const group of ["model", "machine", "account"]) {
        await page.getByRole("button", { name: "By " + group, exact: true }).click();
        const colors = await page.locator(".mn_UoCard").evaluate((card) => {
            const probe = document.createElement("i");
            probe.style.backgroundColor = "var(--mn-uo-unused)";
            card.append(probe);
            const unused = getComputedStyle(probe).backgroundColor;
            probe.remove();
            return {
                unused,
                bars: [...card.querySelectorAll(".mn_UoTrack i")].map((bar) => ({
                    color: getComputedStyle(bar).backgroundColor,
                    border: getComputedStyle(bar).borderTopStyle,
                    track: getComputedStyle(bar.parentElement).backgroundColor,
                    trackBorder: getComputedStyle(bar.parentElement).borderTopStyle,
                })),
            };
        });
        check(colors.bars.length > 0, group + " must have breakdown rows");
        check(
            colors.bars.every(
                (bar) =>
                    bar.color !== colors.unused &&
                    bar.track !== colors.unused &&
                    bar.border !== "dashed" &&
                    bar.trackBorder !== "dashed",
            ),
            group + " must not use unused grey or unknown style",
        );
        check(
            colors.bars.every((bar, i) => i === 0 || bar.color !== colors.bars[i - 1].color),
            group + " adjacent rows must have distinct colours",
        );
    }
    await page.getByRole("button", { name: "By model", exact: true }).click();
    check(await allowanceColorsMatch(page), "allowance and weekly history must share used/unused/unknown semantics");
}

async function allowanceColorsMatch(page) {
    return page.locator(".mn_Uo").evaluate((root) => {
        const used = getComputedStyle(root.querySelector(".mn_UoUsed")).backgroundColor;
        const unused = getComputedStyle(root.querySelector(".mn_UoUnused")).backgroundColor;
        const probe = document.createElement("i");
        root.append(probe);
        probe.style.backgroundColor = "var(--matron-accent-fill)";
        const accent = getComputedStyle(probe).backgroundColor;
        probe.style.backgroundColor = "var(--mn-uo-unused)";
        const grey = getComputedStyle(probe).backgroundColor;
        probe.remove();
        if (used !== accent || unused !== grey) return false;
        const columns = [...root.querySelectorAll(".mn_UoColumn, .mn_UoWeekColumn")];
        return columns.every((column) => {
            const style = getComputedStyle(column);
            const fill = column.querySelector("i");
            return column.classList.contains("mn_UoUnknown")
                ? style.backgroundColor === "rgba(0, 0, 0, 0)" && style.borderTopStyle === "dashed" && !fill
                : style.backgroundColor === unused && fill && getComputedStyle(fill).backgroundColor === used;
        });
    });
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
                    await polish(page, width, key, errors);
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
    // Exercise the dated journal fixture separately from the prototype layout measurements.
    if (!write) {
        for (const width of [390, 1440]) {
            const { page, context } = await openPage(browser, {
                viewport: { width, height: 844 },
                now: NOW,
                theme: "light",
                url:
                    base +
                    "/?screen=for-you&state=list&view=list&ops=usage-data&look.shell=new&look.boxes=new&theme=light&platform=web",
            });
            try {
                if (width === 390) {
                    await page.getByRole("button", { name: /^More/ }).click();
                    await page.locator(".mn_ShellMore_row", { hasText: "Boxes" }).first().click();
                } else await page.getByRole("button", { name: "Boxes", exact: true }).click();
                await page.getByRole("tab", { name: /^Usage( history)?$/ }).click();
                const row = page.locator(".mn_UoWeekRow").first();
                await row.waitFor({ timeout: 3000 });
                const columns = row.locator(".mn_UoWeekColumn");
                if ((await columns.count()) !== 13) throw new Error("Expected 12 dated weeks and current week");
                if (!(await allowanceColorsMatch(page)))
                    throw new Error("Weekly allowance colours differ from the legend tokens");
                const gap = columns.nth(4);
                const uncertain = columns.nth(7);
                if (
                    !(await gap.evaluate(
                        (el) =>
                            el.getBoundingClientRect().height > 0 &&
                            getComputedStyle(el).borderTopStyle === "dashed" &&
                            getComputedStyle(el).backgroundColor === "rgba(0, 0, 0, 0)" &&
                            !el.querySelector("i") &&
                            el.getAttribute("aria-label").includes("no reading"),
                    ))
                )
                    throw new Error("Unknown week must be a visible gap in its dated slot");
                if (
                    !(await uncertain.evaluate(
                        (el) =>
                            getComputedStyle(el).borderTopStyle === "dashed" &&
                            el.querySelector("i")?.getBoundingClientRect().height > 0 &&
                            el.getAttribute("aria-label").includes("last reading 14h before reset"),
                    ))
                )
                    throw new Error("Uncertain week must have a dashed reading and accessible label");
                if (
                    await row
                        .locator("header")
                        .innerText()
                        .then((t) => !t.includes("Average waste"))
                )
                    throw new Error("Missing waste average");
                await row.scrollIntoViewIfNeeded();
                await page.screenshot({ path: path.join(out, "weekly-" + width + ".png") });
            } catch (error) {
                errors.push("weekly " + width + ": " + error.message);
            } finally {
                await context.close();
            }
        }
    }
    if (write) fs.writeFileSync(referenceFile, JSON.stringify(reference, null, 4) + "\n");
    else {
        fs.writeFileSync(path.join(out, "measurements.json"), JSON.stringify(results, null, 4) + "\n");
        if (errors.length) {
            console.error(errors.join("\n"));
            process.exitCode = 1;
        } else
            console.log(
                "Usage overview: four width/theme variants match approved measurements and usage polish checks.",
            );
    }
} finally {
    await browser.close();
    server?.close();
}
