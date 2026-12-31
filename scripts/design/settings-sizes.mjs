/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * One size for each kind of thing across every Settings group, at 390 and 1440 in both themes:
 *
 *   - every control of a kind has one height and one font size;
 *   - buttons and dropdowns share height, size, weight and radius;
 *   - explaining text has one size, and no other text is off the body / title sizes;
 *   - controls end on one right edge, rows start on one left edge, pad alike and are as high
 *     as each other where they hold two lines; a row's chevron ends on that edge with its
 *     drawn stroke, not its box;
 *   - buttons and dropdowns centre their text the same way (flex), to within half a pixel, and
 *     the text starts a whole pixel below the control, so no row position rounds one up and its
 *     neighbour down;
 *   - on a phone a page with one caption does not show it when the header already says it.
 *
 *   node scripts/design/settings-sizes.mjs [--table=out.json] [--shots=dir]
 *
 * An exception needs a reason in EXCEPTIONS, and one nothing needs any more fails.
 */
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";
import fs from "node:fs";
import path from "node:path";

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const tableFile = arg("table");
const shots = arg("shots");

/** [selector, what it is let off, why] */
const EXCEPTIONS = [
    [".mn_SetSignOut", "height", "on a phone Sign out is a full-width row of the list, as high as the list's rows"],
    [".mn_People_avatar", "text", "a person's initial is a picture, not a line of text"],
    [".mj_DevicesList_self", "text", "a badge"],
    [".mn_IntegrationTitle", "text", "Integrations is a page of its own, with its title"],
];

const collect = (exceptions) => {
    const root = document.querySelector(".mn_Settings");
    const seen = (e) => {
        const r = e.getBoundingClientRect();
        const s = getComputedStyle(e);
        return r.width > 2 && r.height > 2 && s.visibility !== "hidden" && s.opacity !== "0";
    };
    const width = window.innerWidth;
    const used = new Set();
    const excused = (e, what) =>
        exceptions.some(([selector, kind], i) => kind === what && e.matches(selector) && used.add(i));
    const round = (n) => Math.round(n * 10) / 10;
    const name = (e) =>
        (
            e.getAttribute("data-setting") ||
            e.getAttribute("data-box-setting") ||
            e.getAttribute("aria-label") ||
            e.textContent ||
            e.getAttribute("placeholder") ||
            e.tagName
        )
            .trim()
            .slice(0, 40);
    const kindOf = (e) => {
        if (e.matches(".mj_SettingsSheet_dropdown, .mj_SettingsSheet_zone, select")) return "dropdown";
        if (e.matches('[role="switch"]')) return "switch";
        if (e.matches('input[type="radio"]')) return "radio";
        if (e.matches('input[type="checkbox"]')) return "checkbox";
        if (e.matches('input[type="search"]')) return "search";
        if (e.matches("input, textarea")) return "field";
        if (
            e.matches(
                ".mj_SettingsSheet_appearance button, .mn_SetSegments .mj_SettingsSheet_switchText > :first-child",
            )
        )
            return "segment";
        return "button";
    };
    // How far the middle of a control's text sits below the middle of the control.
    const drop = (e, r) => {
        const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent.trim() || node.parentElement.closest("select, .mj_SrOnly")) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            const t = range.getBoundingClientRect();
            return { middle: round(t.top + t.height / 2 - (r.top + r.height / 2)), top: t.top - r.top };
        }
        return null;
    };
    const controls = [];
    const elements = root.querySelectorAll(
        "button, select, textarea, input:not([type=file], [type=hidden]), .mj_SettingsSheet_dropdown, " +
            ".mj_SettingsSheet_zone, .mn_SetSegments .mj_SettingsSheet_switchText > :first-child",
    );
    for (const e of elements) {
        // The list's own rows and the header's Back are navigation, not controls of a group.
        if (e.matches(".mn_SetNav_item, .mn_SetResult, .mn_SetBack, .mn_ShellHistory *, .mn_ListSplitDivider *"))
            continue;
        // The select lying unseen over a shared dropdown, or a button that is one itself.
        if (e.matches(":is(.mj_SettingsSheet_dropdown, .mj_SettingsSheet_zone) > select")) continue;
        if (!seen(e)) continue;
        const kind = kindOf(e);
        const s = getComputedStyle(e);
        const r = e.getBoundingClientRect();
        controls.push({
            kind,
            name: name(e),
            raw: e.tagName === "SELECT",
            h: round(r.height),
            font: ["switch", "radio", "checkbox"].includes(kind) ? "" : s.fontSize,
            weight: ["button", "dropdown"].includes(kind) ? s.fontWeight : "",
            radius: ["button", "dropdown"].includes(kind) ? s.borderRadius : "",
            w: round(r.width),
            drop: ["button", "dropdown"].includes(kind) ? (drop(e, r)?.middle ?? null) : null,
            split:
                ["button", "dropdown"].includes(kind) &&
                Math.abs((drop(e, r)?.top ?? 0) % 1) > 0.05 &&
                `${drop(e, r).top} lh ${s.lineHeight} h ${r.height}`,
            uncentred:
                ["button", "dropdown"].includes(kind) && !(s.display.endsWith("flex") && s.alignItems === "center"),
            right: round(r.right),
            free: ["height", "font", "weight", "radius"].filter((what) => excused(e, what)),
        });
    }

    const probe = document.createElement("div");
    probe.style.cssText = "font-size:var(--matron-type-body);height:0";
    root.append(probe);
    const body = getComputedStyle(probe).fontSize;
    probe.style.fontSize = "var(--matron-type-meta)";
    const meta = getComputedStyle(probe).fontSize;
    probe.remove();

    const helpers = [];
    const stray = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const e = node.parentElement;
        if (!node.textContent.trim() || e.closest("option, select, button, .mj_SettingsSheet_dropdown") || !seen(e))
            continue;
        if (e.closest(".mn_SetHead, .mn_SetNav_list, .mn_SetSegments, .mn_SetPeopleHead, .mj_SrOnly")) continue;
        const size = getComputedStyle(e).fontSize;
        if (
            e.closest(
                ".mj_SettingsSheet_help, .mj_SettingsSheet_error, .mj_DevicesList_caption, " +
                    ".mn_People_address, .mn_People_note, .mn_People_way small, .mn_People_expiry, " +
                    ".mn_People_statusLine, .mn_People_status, .mn_People_empty span",
            )
        ) {
            helpers.push({ text: node.textContent.trim().slice(0, 40), size });
        } else if (
            size !== body &&
            !e.closest(".mj_SettingsSheet_groupTitle, .mn_SetEmpty_title, .mn_People_heading") &&
            !excused(e, "text")
        ) {
            stray.push({ text: node.textContent.trim().slice(0, 40), size });
        }
    }

    const nav = [...root.querySelectorAll(".mn_SetNav_item")].filter(seen).map((item) => {
        const r = item.getBoundingClientRect();
        // Where the chevron's stroke ends: an icon's box has empty room beside what it draws.
        const svg = item.querySelector("svg");
        const chevron = Math.max(
            ...[...svg.querySelectorAll("path, polyline, line")].map((shape) => {
                const box = shape.getBBox();
                const m = shape.getScreenCTM();
                return m.a * (box.x + box.width + parseFloat(getComputedStyle(shape).strokeWidth) / 2) + m.e;
            }),
        );
        const label = item.querySelector(".mn_SetNav_label").getBoundingClientRect();
        return {
            text: item.textContent.trim(),
            h: round(r.height),
            pad: null,
            min: null,
            twoLines: false,
            end: round(r.right - chevron),
            right: round(chevron),
            start: round(label.left - r.left),
            freeRow: [],
        };
    });

    const rows = [];
    for (const row of root.querySelectorAll(".mj_SettingsSheet_row, .mn_People_row")) {
        if (!seen(row)) continue;
        const s = getComputedStyle(row);
        const r = row.getBoundingClientRect();
        const ends = [
            ...row.querySelectorAll(
                '[role="switch"], input[type="radio"], input[type="checkbox"], button, select, ' +
                    ".mj_SettingsSheet_dropdown, .mj_SettingsSheet_zone, .mn_SetValue, .mn_SetSegments, .mj_TrackerSegment",
            ),
        ].filter((e) => seen(e) && !e.matches(":is(.mj_SettingsSheet_dropdown, .mj_SettingsSheet_zone) > select"));
        const end = ends.length ? Math.max(...ends.map((e) => e.getBoundingClientRect().right)) : null;
        const text = row.querySelector(":scope > span, :scope > label, :scope > div");
        const lines = (e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight));
        const parts = text?.matches(".mj_SettingsSheet_switchText, .mn_People_text, .mj_DevicesList_text")
            ? [...text.children].filter(seen)
            : [];
        rows.push({
            text: row.textContent.trim().slice(0, 40),
            h: round(r.height),
            pad: s.padding,
            min: s.minHeight,
            // Buttons that wrapped under the text make a taller row of another shape.
            twoLines:
                parts.length === 2 &&
                parts.every((part) => lines(part) === 1) &&
                !ends.some((e) => e.getBoundingClientRect().top >= text.getBoundingClientRect().bottom),
            end: end !== null && end > r.left + r.width / 2 ? round(r.right - end) : null,
            right: end !== null && end > r.left + r.width / 2 ? round(end) : null,
            start: text && seen(text) ? round(text.getBoundingClientRect().left - r.left) : null,
            freeRow: ["edge", "padding", "height"].filter((what) => excused(row, what)),
        });
    }
    // A phone's group page is named in the header; one caption saying it again is for readers only.
    const captions = [...root.querySelectorAll(".mn_SetGroup :is(.mj_SettingsSheet_groupTitle, .mn_People_heading)")];
    const title = root.querySelector(".mn_SetHead_title");
    const twice =
        width < 600 &&
        captions.length === 1 &&
        seen(captions[0]) &&
        captions[0].textContent.trim() === title.textContent.trim()
            ? [title.textContent.trim()]
            : [];
    return { body, meta, controls, helpers, stray, rows, twice, nav: width < 600 ? nav : [], used: [...used] };
};

const { base, server } = await serve();
const browser = await chromium.launch();
const failures = [];
const used = new Set();
const table = {};
let checks = 0;
for (const [width, height] of [
    [390, 844],
    [1440, 900],
]) {
    for (const theme of ["light", "dark"]) {
        const at = `${width} ${theme}`;
        const { context, page } = await openPage(browser, {
            viewport: { width, height },
            theme,
            now: Date.parse("2026-06-10T10:42:00Z"),
            url: `${base}/?screen=chats&list=1&theme=${theme}&look.shell=new&look.settings=new&settings-screen=1&settings-full=1&people-settings=ok&integrations=full&peopleChat=open`,
            ...(width === 390 ? { device: { isMobile: true, hasTouch: true } } : {}),
        });
        const pages = [];
        const take = async (group) => {
            await page.mouse.move(0, 0);
            await page.evaluate(() => document.activeElement?.blur());
            const data = await page.evaluate(collect, EXCEPTIONS);
            data.used.forEach((i) => used.add(i));
            pages.push({ group, ...data });
            if (shots) {
                fs.mkdirSync(shots, { recursive: true });
                await page.screenshot({ path: path.join(shots, `${width}-${theme}-${group}.png`), fullPage: true });
            }
        };
        if (width === 390) {
            await page.locator('[data-testid="shell-tab-bar"]').getByRole("button", { name: /^More/ }).click();
            await page.locator('.mn_ShellMore_row[data-nav="settings"]').click();
        } else await page.locator(".mj_NavRail_settings").click();
        await page.locator(".mn_Settings .mj_SettingsSheet_row:visible").first().waitFor();
        await page.waitForTimeout(500);
        const keys = await page
            .locator(".mn_SetNav_item")
            .evaluateAll((items) => items.filter((e) => e.getClientRects().length).map((e) => e.dataset.group));
        if (width === 390) await take("front");
        for (const key of keys) {
            await page.locator(`.mn_SetNav_item[data-group="${key}"]`).click();
            await page.locator(`.mn_SetGroup[data-group="${key}"] *`).first().waitFor({ state: "attached" });
            await page.waitForTimeout(300);
            const adjust = page.locator('[data-setting="people-chat-adjust"]');
            if (key === "peopleChats" && (await adjust.getAttribute("aria-expanded")) === "false") await adjust.click();
            await take(key);
            if (width === 390) await page.locator(".mn_SetScreenBack").click();
        }
        await context.close();
        table[at] = pages;

        const check = (name, values, show) => {
            checks++;
            const distinct = [...new Set(values.map((v) => v.value))];
            if (distinct.length <= 1) return;
            const by = distinct.map((value) => {
                const these = values.filter((v) => v.value === value);
                return `${value} ×${these.length} (${[...new Set(these.map((v) => v.where))].slice(0, show ?? 3).join("; ")})`;
            });
            failures.push(`${at}: ${name}: ${by.join(" | ")}`);
        };
        const controls = pages.flatMap((p) => p.controls.map((c) => ({ ...c, group: p.group })));
        const of = (kinds, what) =>
            controls
                .filter((c) => kinds.includes(c.kind) && !c.free.includes(what === "h" ? "height" : what))
                .map((c) => ({ value: c[what === "h" ? "h" : what], where: `${c.group}/${c.name}` }));
        for (const kind of ["button", "dropdown", "segment", "switch", "radio", "checkbox", "field", "search"]) {
            check(`${kind} height`, of([kind], "h"));
            if (!["switch", "radio", "checkbox"].includes(kind)) check(`${kind} font size`, of([kind], "font"));
        }
        for (const what of ["h", "font", "weight", "radius"])
            check(`button and dropdown ${what}`, of(["button", "dropdown"], what));
        // A segmented control and a field are as high and as large as the button beside them.
        for (const what of ["h", "font"])
            check(`button, segment and field ${what}`, of(["button", "segment", "field"], what));
        checks++;
        const drops = controls.filter((c) => c.drop !== null).map((c) => c.drop);
        const uncentred = controls.filter((c) => c.uncentred && c.drop !== null).map((c) => `${c.group}/${c.name}`);
        if (uncentred.length || Math.max(...drops) - Math.min(...drops) > 0.5)
            failures.push(
                `${at}: text centring: ${Math.min(...drops)} to ${Math.max(...drops)}; not flex-centred: ${uncentred.slice(0, 6).join("; ")}`,
            );
        checks++;
        const split = controls.filter((c) => c.split).map((c) => `${c.group}/${c.name} ${c.split}`);
        checks++;
        if (split.length)
            failures.push(`${at}: text between pixels: ${split.slice(0, 6).join("; ")} (${split.length})`);
        const twice = pages.flatMap((p) => p.twice);
        if (twice.length) failures.push(`${at}: page named twice: ${twice.join(", ")}`);
        // The search field is sized as every other search field is (design:search-field): 16 on a phone.
        const searchFont = width === 390 ? "16px" : pages[0].body;
        check("search font size", [...of(["search"], "font"), { value: searchFont, where: "search fields" }]);
        checks++;
        const raw = controls.filter((c) => c.raw);
        if (raw.length)
            failures.push(`${at}: selects outside the shared dropdown: ${raw.map((c) => `${c.group}/${c.name}`)}`);
        const meta = pages[0].meta;
        checks++;
        const off = pages.flatMap((p) =>
            p.helpers.filter((h) => h.size !== meta).map((h) => `${p.group}/${h.text} ${h.size}`),
        );
        if (off.length)
            failures.push(`${at}: explaining text not ${meta}: ${off.slice(0, 6).join("; ")} (${off.length})`);
        checks++;
        const stray = pages.flatMap((p) => p.stray.map((h) => `${p.group}/${h.text} ${h.size}`));
        if (stray.length)
            failures.push(`${at}: text off the body size: ${stray.slice(0, 6).join("; ")} (${stray.length})`);
        const rows = pages.flatMap((p) => p.rows.map((r) => ({ ...r, group: p.group })));
        // The list of groups on a phone starts and ends where the rows do.
        if (width === 390) rows.push(...pages.flatMap((p) => p.nav.map((r) => ({ ...r, group: p.group }))));
        const each = (what, list, free) =>
            list
                .filter((r) => r[what] !== null && !r.freeRow.includes(free))
                // To the half pixel: a chevron's stroke end is a fraction of its glyph.
                .map((r) => ({
                    value: what === "right" || what === "end" ? Math.round(r[what] * 2) / 2 : r[what],
                    where: `${r.group}/${r.text}`,
                }));
        check("right edge of controls", each("right", rows, "edge"));
        check("space after the last control", each("end", rows, "edge"));
        check("left edge of rows", each("start", rows, "edge"));
        check("row padding", each("pad", rows, "padding"));
        check("row minimum height", each("min", rows, "height"));
        check(
            "height of two-line rows",
            each(
                "h",
                rows.filter((r) => r.twoLines),
                "height",
            ),
        );
    }
}
await browser.close();
server.close();
EXCEPTIONS.forEach(([selector, what, why], i) => {
    if (!used.has(i)) failures.push(`exception nothing needs: ${selector} ${what} (${why})`);
});
if (tableFile) fs.writeFileSync(tableFile, JSON.stringify(table));
console.log(failures.length ? failures.join("\n") : `settings-sizes: ${checks} checks pass`);
console.log(`${failures.length} failures, ${checks} checks`);
if (failures.length) process.exitCode = 1;
