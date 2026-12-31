/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Token fingerprint. Opens the component gallery, reads computed styles off real components
 * (each probe below says which element and property stands for which token role), and compares
 * the values with the tokens for the look under test:
 *
 *   look=new      the design repo's generated CSS (generated/css/matron-tokens.css) at the pinned
 *                 commit. When the page defines --matron-* custom properties, each is also checked
 *                 against the generated value, so the app's committed token file cannot drift.
 *   look=current  tokens.json's `current.web` values where filled in, else the committed baseline
 *                 in design/fingerprint-current.json (a ratchet: change it on purpose with --update).
 *
 *   node scripts/design/fingerprint.mjs [--look current|new] [--update] [--inject CSS]
 *
 * --inject adds a stylesheet before reading, which is how the self-test proves a wrong value fails.
 * Writes .design-out/<look>/fingerprint.json with every reading (the `current` readings are what
 * the design repo's `current.web` set can be filled from).
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { DESIGN, OUT, ROOT, ensureDesign, openPage, readJson, serve } from "./lib.mjs";

/**
 * Probes: token role → where the gallery shows it. `select` is per look (the new look's
 * primitives use their own class names; a look without a selector skips that probe and says so).
 * `kind` decides how values compare: length (px, ±0.5), colour (exact RGBA), weight (exact).
 */
export const PROBES = [
    {
        token: "type.row-title",
        kind: "length",
        prop: "font-size",
        select: { current: '[data-component="item-row"] [data-state="default"] .mj_TrackerItemRow_title' },
    },
    {
        token: "type.meta",
        kind: "length",
        prop: "font-size",
        select: { current: '[data-component="item-row"] [data-state="default"] .mj_TrackerItemRow_body' },
    },
    {
        token: "type.label",
        kind: "length",
        prop: "font-size",
        select: { current: '[data-component="item-row"] [data-state="default"] .mj_TrackerItemRow_meta' },
    },
    {
        token: "type.body",
        kind: "length",
        prop: "font-size",
        select: { current: '[data-component="list-tabs"] .mj_TrackerToggleTab' },
    },
    {
        token: "text.primary",
        kind: "colour",
        prop: "color",
        select: { current: '[data-component="item-row"] [data-state="default"] .mj_TrackerItemRow_title' },
    },
    {
        token: "text.secondary",
        kind: "colour",
        prop: "color",
        select: { current: '[data-component="item-row"] [data-state="default"] .mj_TrackerItemRow_body' },
    },
    {
        token: "text.tertiary",
        kind: "colour",
        prop: "color",
        select: { current: '[data-component="item-row"] [data-state="default"] .mj_TrackerItemRow_meta' },
    },
    {
        token: "accent.fill",
        kind: "colour",
        prop: "background-color",
        select: { current: '[data-component="row-button"] [data-state="filled"] .mj_TrackerItemRow_answers button' },
    },
    {
        token: "accent.on",
        kind: "colour",
        prop: "color",
        select: { current: '[data-component="row-button"] [data-state="filled"] .mj_TrackerItemRow_answers button' },
    },
    {
        token: "badge.needs-you",
        kind: "colour",
        prop: "background-color",
        select: { current: '[data-component="count-badge"] [data-state="1 to 99"] .mj_TrackerNeedsYouBadge' },
    },
    { token: "surface.page", kind: "colour", prop: "background-color", select: { current: "body" } },
    {
        token: "surface.sunken",
        kind: "colour",
        prop: "background-color",
        select: { current: '[data-component="search-field"] .mj_SearchField' },
    },
    {
        token: "height.pill",
        kind: "length",
        prop: "height",
        select: { current: '[data-component="row-button"] [data-state="filled"] .mj_TrackerItemRow_answers button' },
    },
    {
        token: "kind.question",
        kind: "colour",
        prop: "color",
        select: { current: '[data-component="kind-glyph"] [data-state="question"] .mj_TrackerItemRow_glyph svg' },
    },
    {
        token: "kind.task",
        kind: "colour",
        prop: "color",
        select: { current: '[data-component="kind-glyph"] [data-state="task"] .mj_TrackerItemRow_glyph svg' },
    },
    {
        token: "kind.decision",
        kind: "colour",
        prop: "color",
        select: { current: '[data-component="kind-glyph"] [data-state="decision"] .mj_TrackerItemRow_glyph svg' },
    },
    {
        token: "kind.notice",
        kind: "colour",
        prop: "color",
        select: { current: '[data-component="kind-glyph"] [data-state="notice"] .mj_TrackerItemRow_glyph svg' },
    },
];

/** The new look's selectors, in the gallery's new-look page (fixtures/design, NewGallery). */
const NEW_SELECTORS = {
    "type.row-title": '[data-component="item-row"] .mn_FyRow_title',
    "type.meta": '[data-component="item-row"] .mn_FyRow_summary',
    "type.label": '[data-component="item-row"] .mn_FyRow_meta',
    "type.body": '[data-component="item-row"] .mn_FyTab',
    "type.page": '[data-component="item-row"] .mn_FyHeader_title',
    "text.primary": '[data-component="item-row"] .mn_FyRow_title',
    "text.tertiary": '[data-component="item-row"] .mn_FyRow_meta',
    "accent.fill": '[data-component="row-button"] [data-state="filled"] .mn_PillButton',
    "accent.on": '[data-component="row-button"] [data-state="filled"] .mn_PillButton',
    "badge.needs-you": '[data-component="count-badge"] [data-state="header"] .mn_CountBadge',
    "surface.page": '[data-component="item-row"] .mn_ForYou',
    "surface.sunken": '[data-component="confirm-head"] [data-state="default"] .mn_Sheet_header',
    // The search field's fill (design:search-field checks the rest of the field).
    "surface.card": '[data-component="search-field"] [data-state="empty"] .mn_SearchCapsule_box',
    "height.pill": '[data-component="row-button"] [data-state="filled"] .mn_PillButton',
    // No kind.* probes: in the new look the kind glyph takes the tertiary text colour (FY-5).
};
PROBES.push(
    { token: "type.page", kind: "length", prop: "font-size", select: {} },
    { token: "surface.card", kind: "colour", prop: "background-color", select: {} },
);
for (const p of PROBES) if (NEW_SELECTORS[p.token]) p.select.new = NEW_SELECTORS[p.token];

const BASELINE = path.join(ROOT, "design", "fingerprint-current.json");

/** "#rrggbb" / "#rrggbbaa" / "rgb(a)(…)" → [r, g, b, a] with a in 0..1 rounded to 3 places. */
export function rgba(value) {
    const v = String(value).trim().toLowerCase();
    let m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(v);
    if (m) {
        const n = parseInt(m[1], 16);
        const a = m[2] ? parseInt(m[2], 16) / 255 : 1;
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255, Math.round(a * 1000) / 1000];
    }
    m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(v);
    if (m) {
        const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
        return [Math.round(+m[1]), Math.round(+m[2]), Math.round(+m[3]), Math.round(a * 1000) / 1000];
    }
    return null;
}

/** Compares one reading with its expected value. */
export function same(kind, got, want) {
    if (got == null || want == null) return false;
    if (kind === "colour") {
        const a = rgba(got);
        const b = rgba(want);
        return !!a && !!b && a.every((x, i) => (i === 3 ? Math.abs(x - b[i]) <= 0.01 : x === b[i]));
    }
    if (kind === "weight") return Number(got) === Number(want);
    return Math.abs(parseFloat(got) - parseFloat(want)) <= 0.5;
}

/** Custom properties per theme from the generated CSS: { light: {name: value}, dark: {...} }. */
export function parseGeneratedCss(css) {
    const out = { light: {}, dark: {} };
    const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    for (const [, selector, body] of blocks) {
        if (selector.includes("@media") || selector.includes(":not(")) continue; // the OS-preference copy of dark
        const themes = selector.includes('data-theme="dark"') ? ["dark"] : ["light", "dark"];
        for (const [, name, value] of body.matchAll(/(--matron-[\w-]+)\s*:\s*([^;]+);/g)) {
            for (const t of themes) {
                // Theme-specific blocks win over the shared :root block.
                if (themes.length === 1 || !(name in out[t]) || selector.includes("data-theme"))
                    out[t][name] = value.trim();
            }
        }
    }
    return out;
}

const varName = (token) => `--matron-${token.replace(/\./g, "-")}`;

/** Expected value per token for a look and theme; null where nothing is known yet. */
function expectations(look, theme) {
    if (look === "new") {
        const vars = parseGeneratedCss(
            fs.readFileSync(path.join(DESIGN, "generated", "css", "matron-tokens.css"), "utf8"),
        )[theme];
        return { source: "generated css", vars, value: (token) => vars[varName(token)] ?? null };
    }
    const tokens = readJson(path.join(DESIGN, "tokens", "tokens.json"));
    const baseline = fs.existsSync(BASELINE) ? readJson(BASELINE) : { values: {} };
    const filled = (token) => {
        const [group] = token.split(".");
        const entry = (group in tokens.colors || token in tokens.colors ? tokens.colors : null)?.[token];
        const dim = Object.values(tokens.dimensions).find((g) => typeof g === "object" && token.split(".")[1] in g);
        const raw = entry?.current?.web ?? dim?.[token.split(".")[1]]?.current?.web;
        const v = raw && typeof raw === "object" ? raw[theme] : raw;
        return v === "TODO" || v === "n/a" || v == null ? null : typeof v === "number" ? `${v}px` : v;
    };
    return {
        source: "tokens.json current.web, else design/fingerprint-current.json",
        vars: null,
        value: (token) => filled(token) ?? baseline.values?.[theme]?.[token] ?? null,
    };
}

/** Reads every probe (and the --matron-* custom properties) in one theme. */
async function read(browser, base, look, theme, inject) {
    const { context, page } = await openPage(browser, {
        viewport: { width: 1280, height: 801 },
        theme,
        url: `${base}/?gallery=1&theme=${theme}&look=${look}`,
    });
    try {
        if (inject) await page.addStyleTag({ content: inject });
        const probes = PROBES.map((p) => ({ ...p, selector: p.select[look] ?? null }));
        return await page.evaluate((list) => {
            const readings = {};
            for (const p of list) {
                if (!p.selector) {
                    readings[p.token] = { missing: "no probe for this look yet" };
                    continue;
                }
                const el = document.querySelector(p.selector);
                readings[p.token] = el
                    ? { value: getComputedStyle(el).getPropertyValue(p.prop).trim() }
                    : { missing: `nothing matches ${p.selector}` };
            }
            const vars = {};
            const rootStyle = getComputedStyle(document.documentElement);
            for (const sheet of document.styleSheets) {
                let rules;
                try {
                    rules = sheet.cssRules;
                } catch {
                    continue;
                }
                for (const rule of rules) {
                    const style = rule.style;
                    if (!style) continue;
                    for (const name of style)
                        if (name.startsWith("--matron-")) vars[name] = rootStyle.getPropertyValue(name).trim();
                }
            }
            return { readings, vars };
        }, probes);
    } finally {
        await context.close();
    }
}

/** Runs the fingerprint for one look in both themes. Returns { ok, report, problems }. */
export async function fingerprint({ look = "current", inject = null, update = false, quiet = false } = {}) {
    const sha = ensureDesign();
    const { server, base } = await serve();
    const browser = await chromium.launch();
    const report = { design_commit: sha, look, themes: {} };
    const problems = [];
    try {
        for (const theme of ["light", "dark"]) {
            const { readings, vars } = await read(browser, base, look, theme, inject);
            const want = expectations(look, theme);
            const rows = {};
            for (const p of PROBES) {
                const r = readings[p.token];
                const expected = want.value(p.token);
                let status;
                // No selector for this look: not probed yet. A selector that matches nothing fails.
                if (r.missing && !p.select[look]) status = "skipped";
                else if (r.missing) status = "missing";
                else if (expected == null) status = "unpinned";
                else status = same(p.kind, r.value, expected) ? "ok" : "off";
                rows[p.token] = { ...r, expected, status };
                if (status === "off") problems.push(`${theme} ${p.token}: got ${r.value}, want ${expected}`);
                if (status === "missing") problems.push(`${theme} ${p.token}: ${r.missing}`);
            }
            // The app's own --matron-* properties must match the generated file exactly.
            const varRows = {};
            if (want.vars) {
                for (const [name, value] of Object.entries(vars)) {
                    const expected = want.vars[name];
                    const ok =
                        expected != null &&
                        (rgba(expected)
                            ? same("colour", value, expected)
                            : value.replace(/\s/g, "") === expected.replace(/\s/g, ""));
                    varRows[name] = {
                        value,
                        expected: expected ?? null,
                        status: ok ? "ok" : expected == null ? "unknown" : "off",
                    };
                    if (!ok)
                        problems.push(
                            `${theme} ${name}: got ${value}, want ${expected ?? "(not in the generated file)"}`,
                        );
                }
            }
            report.themes[theme] = { source: want.source, probes: rows, vars: varRows };
        }
    } finally {
        await browser.close();
        server.close();
    }
    if (update && look === "current") {
        const values = {};
        for (const [theme, t] of Object.entries(report.themes)) {
            values[theme] = Object.fromEntries(
                Object.entries(t.probes)
                    .filter(([, r]) => r.value)
                    .map(([k, r]) => [k, r.value]),
            );
        }
        fs.mkdirSync(path.dirname(BASELINE), { recursive: true });
        fs.writeFileSync(
            BASELINE,
            JSON.stringify(
                {
                    note: "Token values the current look shows, read by scripts/design/fingerprint.mjs. Update with --update when a change to the current look is intended.",
                    values,
                },
                null,
                1,
            ) + "\n",
        );
        if (!quiet) console.log(`wrote ${path.relative(ROOT, BASELINE)}`);
    }
    const dir = path.join(OUT, look);
    fs.mkdirSync(dir, { recursive: true });
    if (!inject) fs.writeFileSync(path.join(dir, "fingerprint.json"), JSON.stringify(report, null, 1) + "\n");
    if (!quiet) {
        for (const [theme, t] of Object.entries(report.themes)) {
            const counts = {};
            for (const r of [...Object.values(t.probes), ...Object.values(t.vars)])
                counts[r.status] = (counts[r.status] ?? 0) + 1;
            console.log(
                `fingerprint ${look} ${theme}: ${Object.entries(counts)
                    .map(([k, v]) => `${v} ${k}`)
                    .join(", ")}`,
            );
        }
        for (const p of problems) console.log(`  ${p}`);
    }
    return { ok: problems.length === 0, report, problems };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const argv = process.argv.slice(2);
    const opt = (name) => {
        const i = argv.indexOf(`--${name}`);
        return i >= 0 ? argv[i + 1] : undefined;
    };
    const { ok } = await fingerprint({
        look: opt("look") ?? "current",
        inject: opt("inject") ?? null,
        update: argv.includes("--update"),
    });
    if (!ok) process.exitCode = 1;
}
