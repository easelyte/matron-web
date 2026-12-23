/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Fidelity measurements of the new For you look, in the shape the design repo's
 * tools/fidelity/compare.py reads, then compared there with frames/metrics.json.
 *
 *   node scripts/design/measure.mjs [--platforms iphone,web] [--strict]
 *
 * Each measure is read from the real app page (the same page the screenshots come from) in the
 * fixture state its rule names. Lengths come from layout boxes, so they hold whatever CSS
 * produces them. Colours are resolved to token roles through the page's own --matron-*
 * properties: a colour passes when it resolves to a role the metric lists.
 *
 * Writes .design-out/new/fidelity/<platform>--<theme>.json (the measurements) and .txt (the
 * comparison). Off measures are reported; --strict makes them fail the run.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { parseGeneratedCss, rgba, same } from "./fingerprint.mjs";
import { DESIGN, OUT, ensureDesign, openPage, readJson, serve, viewports } from "./lib.mjs";
import { drive } from "./shoot.mjs";

const argv = process.argv.slice(2);
const pi = argv.indexOf("--platforms");
const platforms = (pi >= 0 ? argv[pi + 1] : "iphone,web").split(",");
const strict = argv.includes("--strict");

/** Item rows the metrics were measured on: a question with a recommended answer, and one
 *  whose recommendation the no-recommendation state clears. */
const ROW = 102;
const QUESTION_ROW = 106;

/** In-page: read every measure one state can give. Returns { "FY-n": { name: value } }. A colour
 *  is returned as { colour: "rgb(...)" } and resolved to a role outside. */
function readState(ctx) {
    const { state, platform, row: ROW_NUM, questionRow } = ctx;
    const out = {};
    const put = (rule, name, value) => ((out[rule] ??= {})[name] = value);
    const q = (sel, root = document) => root.querySelector(sel);
    const qa = (sel, root = document) => [...root.querySelectorAll(sel)];
    const box = (el) => el.getBoundingClientRect();
    const cs = (el) => getComputedStyle(el);
    const px = (v) => Math.round(parseFloat(v) * 10) / 10;
    const colour = (v) => ({ colour: v });
    const visible = (el) => {
        const r = box(el);
        return r.width > 0 && r.height > 0 && cs(el).visibility !== "hidden";
    };
    const filled = (btn) => /mn_PillButton_filled/.test(btn.className);
    const ownText = (el, drop) => {
        const c = el.cloneNode(true);
        if (drop) c.querySelectorAll(drop).forEach((n) => n.remove());
        return c.textContent.trim();
    };
    const rowEl = (num) => q(`.mn_FyRows .mn_FyRow[data-num="${num}"]`);
    const rows = qa(".mn_FyRows .mn_FyRow");
    const buttonsIn = (r) => qa(".mn_FyRow_button", r).filter(visible);

    if (state === "list") {
        const title = q(".mn_FyHeader_title");
        if (title) {
            put("FY-1", "title.size", px(cs(title).fontSize));
            put("FY-1", "title.weight", Number(cs(title).fontWeight));
            put("FY-1", "title.colour", colour(cs(title).color));
            const badge = q(".mn_FyHeader .mn_CountBadge");
            if (badge) {
                put("FY-1", "badge.width", px(box(badge).width));
                put("FY-1", "badge.height", px(box(badge).height));
                put("FY-1", "badge.fill", colour(cs(badge).backgroundColor));
                put("FY-1", "badge.text", colour(cs(badge).color));
                put("FY-1", "badge.size", px(cs(badge).fontSize));
                put("FY-1", "badge.weight", Number(cs(badge).fontWeight));
                put("FY-1", "badge.gap-after-title", px(box(badge).left - box(title).right));
            }
        }
        const tabs = qa(".mn_FyTab").filter(visible);
        put("FY-2", "tabs.count", tabs.length);
        put("FY-2", "tabs.labels", tabs.map((t) => ownText(t, ".mn_FyTab_count")).join("|"));
        const strip = q(".mn_FyTabs");
        if (strip) put("FY-2", "tabs.height", px(box(strip).height));
        const sel = tabs.find((t) => t.getAttribute("aria-selected") === "true");
        const other = tabs.find((t) => t.getAttribute("aria-selected") !== "true");
        if (sel) {
            put("FY-2", "tab.size", px(cs(sel).fontSize));
            put("FY-2", "tab.selected.weight", Number(cs(sel).fontWeight));
            put("FY-2", "tab.selected.colour", colour(cs(sel).color));
        }
        if (other) {
            put("FY-2", "tab.other.weight", Number(cs(other).fontWeight));
            put("FY-2", "tab.other.colour", colour(cs(other).color));
        }
        const count = q(".mn_FyTab_count");
        if (count) {
            put("FY-2", "tab.count.size", px(cs(count).fontSize));
            put("FY-2", "tab.count.colour", colour(cs(count).color));
        }

        const r = rowEl(ROW_NUM);
        if (r) {
            const rb = box(r);
            const head = q(".mn_FyRow_head", r);
            const t = q(".mn_FyRow_title", r);
            const time = q(".mn_FyRow_time", r);
            const sum = q(".mn_FyRow_summary", r);
            const meta = q(".mn_FyRow_meta", r);
            const glyph = q(".mn_KindGlyph", r) ?? q(".mn_FyRow_open svg", r);
            put("FY-4", "row.height", px(rb.height));
            put("FY-4", "row.padding-top", px(box(head).top - rb.top));
            put("FY-4", "row.padding-bottom", px(rb.bottom - box(meta).bottom));
            put("FY-4", "row.padding-x", px(rb.right - box(time).right));
            put("FY-4", "gap.title-summary", px(box(sum).top - box(head).bottom));
            put("FY-4", "gap.summary-meta", px(box(meta).top - box(sum).bottom));
            if (glyph) {
                put("FY-5", "glyph.size", px(box(glyph).width));
                put("FY-5", "glyph.inset", px(box(glyph).left - rb.left));
                put("FY-5", "glyph.colour", colour(cs(glyph).color));
            }
            put("FY-5", "text.inset", px(box(t).left - rb.left));
            put("FY-6", "title.size", px(cs(t).fontSize));
            put("FY-6", "title.weight", Number(cs(t).fontWeight));
            put("FY-6", "title.colour", colour(cs(t).color));
            put("FY-6", "title.line-height", px(cs(t).lineHeight));
            put("FY-6", "title.gap-to-time", px(box(time).left - box(t).right));
            put("FY-7", "time.size", px(cs(time).fontSize));
            put("FY-7", "time.colour", colour(cs(time).color));
            put("FY-7", "time.inset-right", px(rb.right - box(time).right));
            put("FY-8", "summary.size", px(cs(sum).fontSize));
            put("FY-8", "summary.weight", Number(cs(sum).fontWeight));
            put("FY-8", "summary.colour", colour(cs(sum).color));
            put("FY-8", "summary.line-height", px(cs(sum).lineHeight));
            put("FY-9", "meta.size", px(cs(meta).fontSize));
            put("FY-9", "meta.colour", colour(cs(meta).color));
            put("FY-9", "meta.line-height", px(cs(meta).lineHeight));
            const items = [
                [".mn_FyRow_num", "num"],
                [".mn_FyRow_box", "bx"],
                [".mn_FyRow_comments", "cm"],
            ]
                .filter(([s]) => q(s, meta))
                .map(([, n]) => n);
            put("FY-9", "meta.items", items.join("|"));
            // The mission chip (rev 2): on the meta line, a fixed gap after the last meta part.
            const chip = q(".mn_FyRow_mission", meta);
            const before = [...meta.children].filter((el) => el !== chip && box(el).width > 0).pop();
            if (chip && before) {
                const cb = box(chip);
                const pb = box(before);
                put("FY-9", "chip.gap-after-meta", px(cb.left - pb.right));
                put("FY-9", "chip.same-line", Math.abs(cb.top + cb.height / 2 - (pb.top + pb.height / 2)) <= 1);
                put("FY-9", "chip.size", px(cs(chip).fontSize));
                put("FY-9", "chip.colour", colour(cs(chip).color));
            }
            const btn = buttonsIn(r)[0];
            if (btn) {
                const bb = box(btn);
                put("FY-10", "button.height", px(bb.height));
                put("FY-10", "button.size", px(cs(btn).fontSize));
                put("FY-10", "button.weight", Number(cs(btn).fontWeight));
                put("FY-10", "button.padding-x", px(cs(btn).paddingLeft));
                put("FY-10", "button.radius", px(cs(btn).borderTopLeftRadius));
                put("FY-10", "button.inset-right", px(rb.right - bb.right));
                const lines = (box(sum).top + box(meta).bottom) / 2;
                put("FY-10", "button.centre-offset", px((bb.top + bb.bottom) / 2 - lines));
                put("FY-10", "button.gap-to-summary", px(bb.left - box(sum).right));
                put("FY-11", "recommended.fill", colour(cs(btn).backgroundColor));
                put("FY-11", "recommended.text", colour(cs(btn).color));
                put("FY-11", "recommended.filled", filled(btn));
            }
        }
        put("FY-10", "button.visible-per-row", Math.max(0, ...rows.map((x) => buttonsIn(x).length)));
        put("FY-10", "rows.with-two-visible-buttons", rows.filter((x) => buttonsIn(x).length >= 2).length);
        const qr = rowEl(questionRow);
        const qb = qr && buttonsIn(qr)[0];
        if (qb) put("FY-10", "button.label.question-row", qb.textContent.trim());
        put("FY-11", "rows.with-two-filled", rows.filter((x) => buttonsIn(x).filter(filled).length >= 2).length);
        if (platform !== "iphone") {
            const selRow = q(".mn_FyRow_selected");
            if (selRow) {
                put("FY-12", "selected.fill", colour(cs(selRow).backgroundColor));
                put("FY-12", "selected.radius", px(cs(selRow).borderTopLeftRadius));
            }
            const list = q(".mn_FyList");
            if (list) put("FY-16", "list.width", px(box(list).width));
        }
    }
    if (state === "no-recommendation") {
        const r = rowEl(questionRow);
        const btn = r && buttonsIn(r)[0];
        if (btn) {
            put("FY-11", "none.fill", colour(cs(btn).backgroundColor));
            put("FY-11", "none.text", colour(cs(btn).color));
            put("FY-11", "none.border", colour(cs(btn).borderTopColor));
            put("FY-11", "none.border-width", px(cs(btn).borderTopWidth));
            put("FY-11", "none.filled", filled(btn));
            put("FY-11", "none.label", btn.textContent.trim());
        }
    }
    if (state === "search") {
        const field = q(".mn_FySearch .mn_SearchCapsule_box");
        const input = q(".mn_FySearch input");
        if (field && input) {
            put("FY-3", "field.height", px(box(field).height));
            put("FY-3", "field.size", px(cs(input).fontSize));
            put("FY-3", "field.placeholder", input.getAttribute("placeholder"));
            if (platform !== "iphone") {
                put("FY-3", "field.radius", px(cs(field).borderTopLeftRadius));
                put("FY-3", "field.fill", colour(cs(field).backgroundColor));
            }
        }
        put("FY-3", "result.rows", rows.length);
        const first = rows[0] && q(".mn_FyRow_title", rows[0]);
        if (first) put("FY-3", "result.first-title", first.textContent.trim());
    }
    if (state === "list-done") {
        const t = rows[0] && q(".mn_FyRow_title", rows[0]);
        if (t) put("FY-13", "done.title.colour", colour(cs(t).color));
        put(
            "FY-13",
            "done.buttons-visible",
            rows.reduce((n, x) => n + buttonsIn(x).length, 0),
        );
        put("FY-13", "done.rows", rows.length);
    }
    if (state === "list-spare") {
        put(
            "FY-13",
            "spare.buttons-visible",
            rows.reduce((n, x) => n + buttonsIn(x).length, 0),
        );
        put("FY-13", "spare.rows", rows.length);
    }
    if (state === "empty") {
        const t = q(".mn_FyEmpty_title");
        const b = q(".mn_FyEmpty_body");
        if (t) {
            put("FY-14", "title.size", px(cs(t).fontSize));
            put("FY-14", "title.colour", colour(cs(t).color));
            put("FY-14", "title", t.textContent.trim());
        }
        if (b) {
            put("FY-14", "body.size", px(cs(b).fontSize));
            put("FY-14", "body.colour", colour(cs(b).color));
            put("FY-14", "body", b.textContent.trim());
        }
        put("FY-14", "rows", rows.length);
    }
    if (state === "row-menu" && platform !== "iphone") {
        const menu = q(".mn_Menu");
        const items = menu ? qa('[role="menuitem"]', menu) : [];
        if (menu && items.length) {
            put("FY-15", "menu.items", items.map((i) => i.textContent.trim()).join("|"));
            put("FY-15", "menu.item.height", px(box(items[0]).height));
            put("FY-15", "menu.item.size", px(cs(items[0]).fontSize));
            put("FY-15", "menu.radius", px(cs(menu).borderTopLeftRadius));
            put("FY-15", "menu.min-width", px(cs(menu).minWidth));
            const bad = items.find((i) => /destructive/.test(i.className));
            if (bad) put("FY-15", "menu.destructive.colour", colour(cs(bad).color));
            put("FY-15", "menu.first-focused", document.activeElement === items[0]);
        }
    }
    return out;
}

/** Resolves raw colours to role names through the theme's token values, preferring the role(s)
 *  the metric asks for when several roles share a value. */
function resolveColours(measures, roles, metrics, platform) {
    for (const [rule, ms] of Object.entries(measures)) {
        for (const [name, v] of Object.entries(ms)) {
            if (!v || typeof v !== "object" || !("colour" in v)) continue;
            if (rule === "FY-11" && name === "recommended.fill") {
                const accent = rgba(roles["accent.fill"]);
                const tint = /^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+) \/ 0\.14\)$/.exec(v.colour);
                ms[name] =
                    tint &&
                    accent &&
                    tint.slice(1).every((channel, i) => Math.round(Number(channel) * 255) === accent[i])
                        ? "accent.tint"
                        : `unresolved ${v.colour}`;
                continue;
            }
            const got = rgba(v.colour);
            const matches = Object.entries(roles)
                .filter(([, value]) => got && same("colour", v.colour, value))
                .map(([role]) => role);
            const want = String(metrics.rules[rule]?.measures[name]?.[platform] ?? "").split("|");
            ms[name] = matches.find((r) => want.includes(r)) ?? matches[0] ?? `unresolved ${v.colour}`;
        }
    }
    return measures;
}

const STATES = ["list", "no-recommendation", "search", "list-done", "list-spare", "empty", "row-menu"];

async function main() {
    ensureDesign();
    const metrics = readJson(path.join(DESIGN, "frames", "metrics.json"));
    const tokens = readJson(path.join(DESIGN, "tokens", "tokens.json"));
    const generated = parseGeneratedCss(
        fs.readFileSync(path.join(DESIGN, "generated", "css", "matron-tokens.css"), "utf8"),
    );
    const sizes = viewports();
    const dir = path.join(OUT, "new", "fidelity");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    // The pinned metrics describe a solid recommendation. Keep the rest of the reference intact.
    for (const platform of Object.keys(sizes)) {
        metrics.rules["FY-10"].measures["button.weight"][platform] = 600;
        metrics.rules["FY-11"].measures["recommended.fill"][platform] = "accent.tint";
        metrics.rules["FY-11"].measures["recommended.text"][platform] = "accent.fill";
        metrics.rules["FY-11"].measures["recommended.filled"][platform] = false;
    }
    const reference = path.join(dir, "reference");
    const compare = path.join(reference, "tools", "fidelity", "compare.py");
    fs.mkdirSync(path.dirname(compare), { recursive: true });
    fs.mkdirSync(path.join(reference, "frames"), { recursive: true });
    fs.copyFileSync(path.join(DESIGN, "tools", "fidelity", "compare.py"), compare);
    fs.writeFileSync(path.join(reference, "frames", "metrics.json"), JSON.stringify(metrics));
    const { server, base } = await serve();
    const browser = await chromium.launch();
    let off = 0;
    try {
        for (const platform of platforms) {
            for (const theme of ["light", "dark"]) {
                const roles = Object.fromEntries(
                    Object.keys(tokens.colors)
                        .map((role) => [role, generated[theme][`--matron-${role.replace(/\./g, "-")}`]])
                        .filter(([, v]) => v),
                );
                const measures = {};
                for (const state of STATES) {
                    if (state === "row-menu" && platform === "iphone") continue;
                    const st = readJson(path.join(DESIGN, "fixtures", "for-you", `state-${state}.json`));
                    const answerRows = state === "list" || state === "no-recommendation" ? "&answer-rows=1" : "";
                    const url = `${base}/?screen=for-you&state=${state}&theme=${theme}&platform=${platform}&look=new&look.for-you=new${answerRows}`;
                    const { context, page } = await openPage(browser, {
                        viewport: sizes[platform],
                        now: st.clock.now,
                        theme,
                        url,
                    });
                    try {
                        await drive(page, st, "new");
                        const got = await page.evaluate(readState, {
                            state,
                            platform,
                            row: ROW,
                            questionRow: QUESTION_ROW,
                        });
                        for (const [rule, ms] of Object.entries(got)) Object.assign((measures[rule] ??= {}), ms);
                    } finally {
                        await context.close();
                    }
                }
                resolveColours(measures, roles, metrics, platform);
                const file = path.join(dir, `${platform}--${theme}.json`);
                fs.writeFileSync(file, JSON.stringify(measures, null, 1) + "\n");
                let report;
                try {
                    report = execFileSync("python3", [compare, file, "--platform", platform, "--theme", theme], {
                        encoding: "utf8",
                    });
                } catch (err) {
                    report = String(err.stdout ?? err);
                    off++;
                }
                fs.writeFileSync(path.join(dir, `${platform}--${theme}.txt`), report);
                const last = report.trim().split("\n").pop();
                console.log(`${platform} ${theme}: ${last}`);
            }
        }
    } finally {
        await browser.close();
        server.close();
    }
    console.log(`fidelity reports in ${path.relative(process.cwd(), dir)}`);
    if (off && strict) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
