/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The pieces the page-versus-prototype checks share (chats-list.mjs, projects-pages.mjs): an
 * in-page reader that measures named parts of a page, and the comparison of two readings.
 */

/** A colour matches when every channel is within 4 of the prototype's. */
export const COLOUR_TOLERANCE = 4;

/**
 * In-page: measure every part that has a measure list.
 *
 * `parts` maps a part name to `{ app, proto, protoPhone?, appPhone?, label?, scope? }`: a selector (or a
 * list, tried in order) per side (`null` when that side has no such part). `label` is a regular expression source the
 * element's own heading (an h2 or h4 child) must start with. Offsets are relative to the left and
 * right edges of the `origin` part. Elements are looked up inside the `origin` part unless the
 * spec says `scope: "document"`. Returns, per part, the measures or `null` when the part is absent.
 */
export function readParts({ parts, measures, side, phone, origin: originName }) {
    const visible = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    };
    const selector = (spec) => (phone && spec[`${side}Phone`] ? spec[`${side}Phone`] : spec[side]);
    const pick = (spec, within) => {
        const sel = selector(spec);
        if (!sel) return null;
        const root = spec.scope === "document" || !within ? document : within;
        const label = spec.label ? new RegExp(spec.label) : null;
        // A list of selectors is tried in order: the first that finds a visible element wins.
        for (const one of [sel].flat()) {
            const found = [...root.querySelectorAll(one)].find(
                (el) =>
                    visible(el) &&
                    (!label || label.test(el.querySelector(":scope > h2, :scope > h4")?.textContent.trim() ?? "")),
            );
            if (found) return found;
        }
        return null;
    };
    const round = (v) => Math.round(v * 10) / 10;
    // Any CSS colour (rgb(), color(srgb …), a name) as [r, g, b, alpha 0-255], through a canvas.
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    const colour = (css) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = css;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
    };
    const frame = pick(parts[originName], null);
    const boxOf = (el) => (el ? el.getBoundingClientRect() : { x: 0, right: innerWidth });
    const frameBox = boxOf(frame);
    const out = {};
    for (const [part, spec] of Object.entries(parts)) {
        if (!measures[part]) continue;
        const el = part === originName ? frame : pick(spec, frame);
        // `origin` on a spec measures its offsets from another part instead (the side column's own).
        const origin = spec.origin ? boxOf(pick(parts[spec.origin], null)) : frameBox;
        if (!el) {
            out[part] = null;
            continue;
        }
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const next = el.nextElementSibling;
        const prev = el.previousElementSibling;
        const read = {
            left: () => round(r.x - origin.x),
            right: () => round(origin.right - r.right),
            width: () => round(r.width),
            height: () => round(r.height),
            fontSize: () => round(parseFloat(cs.fontSize)),
            fontWeight: () => Number(cs.fontWeight),
            lineHeight: () => (cs.lineHeight === "normal" ? "normal" : round(parseFloat(cs.lineHeight))),
            letterSpacing: () => (cs.letterSpacing === "normal" ? 0 : round(parseFloat(cs.letterSpacing))),
            textTransform: () => cs.textTransform,
            borderRadius: () => round(parseFloat(cs.borderTopLeftRadius)),
            gapNext: () => (next ? round(next.getBoundingClientRect().x - r.right) : null),
            gapAbove: () => (prev ? round(r.y - prev.getBoundingClientRect().bottom) : null),
            columnGap: () => round(parseFloat(cs.columnGap) || 0),
            // How many distinct left edges the children have: the number of columns of a grid.
            columns: () => new Set([...el.children].map((c) => Math.round(c.getBoundingClientRect().x))).size,
            paddingLeft: () => round(parseFloat(cs.paddingLeft)),
            paddingTop: () => round(parseFloat(cs.paddingTop)),
            borderWidth: () => round(parseFloat(cs.borderTopWidth)),
            borderBottomWidth: () => round(parseFloat(cs.borderBottomWidth)),
            background: () => colour(cs.backgroundColor),
            colour: () => colour(cs.color),
            borderColour: () => colour(cs.borderTopColor),
            borderBottomColour: () => colour(cs.borderBottomColor),
            insetRing: () => /inset/.test(cs.boxShadow),
            // Offsets, blur and spread of each shadow layer; the colours are not compared.
            shadow: () => (cs.boxShadow === "none" ? "none" : (cs.boxShadow.match(/-?[\d.]+px/g) ?? []).join(" ")),
            relativeTime: () => /^(now|\d+[smhdw])$/.test(el.textContent.trim()),
            // Rooms and Archived always show their count; Needs you only above zero, which
            // depends on the data, so it is not compared.
            counts: () =>
                [...el.children]
                    .filter((tab) => /^(Rooms|Archived)/.test(tab.textContent.trim()))
                    .map(
                        (tab) =>
                            `${tab.textContent.trim().replace(/[\d\s]+$/, "")}:${/\d/.test(tab.textContent) ? "count" : "none"}`,
                    )
                    .join(","),
        };
        out[part] = Object.fromEntries(measures[part].map(([name]) => [name, read[name]()]));
    }
    return out;
}

const show = (v) => (Array.isArray(v) ? `rgba(${v.join(",")})` : v);

/**
 * Compares an app reading with the prototype's. A measure the prototype does not have is skipped.
 * A part found on one side only is not a measure: it is returned in `missing`, as
 * `{ part, where }` with where "app" (only the app lacks it) or "prototype".
 */
export function compareMeasures(app, reference, measures) {
    const rows = [];
    const missing = [];
    for (const [part, list] of Object.entries(measures)) {
        const want = reference[part];
        const got = app[part];
        if (want === undefined) continue;
        if (want === null || got === null || got === undefined) {
            if (want === null && (got === null || got === undefined)) continue;
            missing.push({ part, where: want === null ? "prototype" : "app" });
            continue;
        }
        for (const [name, tolerance] of list) {
            const w = want[name];
            const g = got[name];
            if (w === undefined || w === null) continue;
            const off =
                g === undefined || g === null
                    ? true
                    : tolerance === "colour"
                      ? w.some((channel, i) => Math.abs(channel - g[i]) > COLOUR_TOLERANCE)
                      : typeof w === "number" && typeof g === "number"
                        ? Math.abs(g - w) > tolerance
                        : g !== w;
            const delta = typeof w === "number" && typeof g === "number" ? Math.round((g - w) * 10) / 10 : null;
            rows.push({
                part,
                name,
                measure: `${part}.${name}`,
                prototype: show(w),
                app: show(g ?? "missing"),
                off,
                delta,
                tolerance,
            });
        }
    }
    return { rows, missing };
}

/** In-page SVG geometry reader, shared by icon checks. */
export function readIconDrawings(selector) {
    const keys = [
        "d",
        "viewBox",
        "cx",
        "cy",
        "r",
        "rx",
        "ry",
        "x",
        "y",
        "width",
        "height",
        "points",
        "x1",
        "y1",
        "x2",
        "y2",
        "transform",
    ];
    return (typeof selector === "string" ? [...document.querySelectorAll(selector)] : selector)
        .filter((el) => el instanceof SVGSVGElement && el.getBoundingClientRect().width > 0)
        .map((svg) =>
            [svg, ...svg.querySelectorAll("path,circle,rect,line,polyline,polygon,ellipse,g")].map((el) => [
                el.localName,
                Object.fromEntries(
                    keys
                        .filter((key) => el.hasAttribute(key) && !(el === svg && ["width", "height"].includes(key)))
                        .map((key) => [key, el.getAttribute(key)]),
                ),
            ]),
        );
}
