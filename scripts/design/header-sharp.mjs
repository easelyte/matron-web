/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Header glyphs must not be descendants of a filtered surface. Test the actual
 * rendered CSS/DOM, not a pixel comparison: desktop WebKit cannot reproduce
 * every iOS standalone compositor bug. Glass must still be painted behind the
 * controls, without intercepting their touches. Run after build:design.
 */
import assert from "node:assert/strict";
import { chromium, devices, webkit } from "@playwright/test";
import { ensureDesign, serve } from "./lib.mjs";
import { openPhone, SIZES, INSETS } from "./phone.mjs";
import { EDGE_PAGES, checkStatusEdge } from "./header-edge.mjs";

const titles = [
    ["chat", ".mj_ChatHeader_heading", [".mj_ChatHeader .mj_BackButton", ".mj_HeaderControls"]],
    ["coordinator", ".mj_ChatHeader_heading", [".mj_HeaderControls"]],
    ["chats", ".mj_ConversationListTitle", [".mj_ConversationListHeaderActions"]],
    ["for-you", ".mn_FyHeader_title", [".mn_FySearchToggle"]],
    ["tasks", ".mj_ChatTasks_title", []],
    ["more", ".mn_ShellMore_title", []],
    ["for-you-item", ".mj_TrackerItemHead_kind", [".mj_TrackerBack", ".mj_TrackerMenu_button"]],
    ["memories", ".mn_MemHeader_title", [".mn_MemBarCapsule"]],
    ["memory", ".mn_MemBar_title", [".mn_MemBar_back", ".mn_MemBar_actions"]],
    ["settings", ".mn_SetHead_title", [".mn_SetScreenBack"]],
    ["projects", ".mn_PxBar_title", [".mn_PxBar_back"]],
    ["project", ".mn_PageTitle", [".mn_PageHead .mn_Back"], ['.mn_PageHead button[aria-label="Project actions"]']],
    ["mission", ".mn_PageTitle", [".mn_PageHead .mn_Back", ".mn_PageHead > .mn_IconButton"]],
    ["viewer-wide", ".mj_MediaViewer_name", [".mj_MediaViewer_download", ".mj_MediaViewer_close"]],
    ["for-you-item-opened", ".mj_TrackerItemHead_kind", [".mj_TrackerBack", ".mj_TrackerMenu_button"]],
    ["task", ".mj_TrackerItemHead_kind", [".mj_TrackerMenu_button"]],
    ["mission-item", ".mj_TrackerItemHead_kind", [".mj_TrackerBack", ".mj_TrackerMenu_button"]],
    ["project-item", ".mj_TrackerItemHead_kind", [".mj_TrackerBack", ".mj_TrackerMenu_button"]],
];

ensureDesign();
const { server, base } = await serve();
const browser = await (process.argv.includes("--chromium") ? chromium : webkit).launch();
const failures = [];
const overlapTitles = new Set([
    "chats",
    "chat",
    "coordinator",
    "for-you",
    "tasks",
    "projects",
    "more",
    "for-you-item",
    "for-you-item-opened",
    "task",
    "mission-item",
    "project-item",
]);
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : null;
// Each context is isolated (theme, fixture and insets). Keep the wider
// matrix practical in the design CI job with a small bounded pool.
const queue = Object.entries(EDGE_PAGES);
let checked = 0;
async function worker() {
    for (;;) {
        const next = queue.shift();
        if (!next) return;
        const [name, fixture] = next;
        const [, title, pills = [], controls = []] = titles.find(([key]) => key === name) || [];
        if (only && !only.includes(name)) continue;
        const topInsets = process.argv.includes("--zero-top")
            ? [0]
            : ["for-you-item", "for-you-item-opened", "task", "mission-item", "project-item"].includes(name)
              ? [INSETS.top, 0]
              : [INSETS.top];
        const runs = SIZES.flatMap((size) =>
            ["light", "dark"].flatMap((theme) => topInsets.map((top) => ({ size, theme, top }))),
        );
        for (const { size, theme, top } of runs) {
            const key = `${name} ${size.width} ${theme}${top === 0 ? " top=0" : ""}`;
            let context;
            checked++;
            try {
                const opened = await openPhone(browser, base, fixture, {
                    size,
                    insets: { ...INSETS, top },
                    device: devices["iPhone 13"],
                    standalone: true,
                    theme,
                    now: "2026-06-10T10:42:00Z",
                    timeout: 12000,
                });
                ({ context } = opened);
                const { tab, errors } = opened;
                // The wide SVG's download control starts as a disabled (dimmed) button
                // until its object URL resolves. Measure the actual loaded header, not a
                // transient loading state; a missing download still fails this wait.
                if (name === "viewer-wide") await tab.locator("a.mj_MediaViewer_download[href]").waitFor();
                assert.equal(await tab.locator(".mj_App_wrapper").getAttribute("data-phone-home-screen"), "");
                const edge = await checkStatusEdge(tab);
                console.log(`${key}: sample ${edge.winner}, page ${edge.expected}`);
                const problems = await tab.evaluate(
                    ({ title, pills, controls, nativeEdge }) => {
                        const issues = [];
                        if (!title) return issues;
                        const filtered = (css) =>
                            [css.backdropFilter, css.webkitBackdropFilter].some((v) => v && v !== "none");
                        const visible = (el) => {
                            const r = el.getBoundingClientRect(),
                                css = getComputedStyle(el);
                            return r.width && r.height && css.visibility === "visible" && css.display !== "none";
                        };
                        const masked = (css) => [css.maskImage, css.webkitMaskImage].some((v) => v && v !== "none");
                        const effect = (css) => filtered(css) || masked(css) || css.filter !== "none";
                        const promoted = (css) =>
                            css.transform !== "none" ||
                            (css.translate && css.translate !== "none") ||
                            (css.scale && css.scale !== "none") ||
                            css.willChange !== "auto" ||
                            Number(css.opacity) < 1 ||
                            css.textShadow !== "none";
                        const describe = (el) => el.tagName + "." + el.getAttribute("class");

                        // Compare stacking contexts, not just the local z-index. In particular,
                        // the Tasks sheet covers a still-mounted chat with its own glass pills.
                        const contexts = (el, pseudo = null) => {
                            const chain = [];
                            for (let n = el; n; n = n.parentElement) {
                                const css = getComputedStyle(n);
                                if (
                                    css.position === "fixed" ||
                                    css.position === "sticky" ||
                                    css.zIndex !== "auto" ||
                                    css.isolation === "isolate" ||
                                    effect(css) ||
                                    promoted(css) ||
                                    /paint|strict|content/.test(css.contain)
                                )
                                    chain.unshift({ node: n, pseudo: null, z: Number(css.zIndex) || 0 });
                            }
                            if (pseudo)
                                chain.push({
                                    node: el,
                                    pseudo,
                                    z: Number(getComputedStyle(el, pseudo).zIndex) || 0,
                                });
                            return chain;
                        };
                        const below = (el, target, pseudo) => {
                            const a = contexts(el, pseudo),
                                b = contexts(target);
                            while (a.length && b.length && a[0].node === b[0].node && a[0].pseudo === b[0].pseudo) {
                                a.shift();
                                b.shift();
                            }
                            const left = a[0] || { node: el, z: 0 },
                                right = b[0] || { node: target, z: 0 };
                            if (left.z !== right.z) return left.z < right.z;
                            // Equal layers are treated conservatively: an overlapping
                            // glass surface needs explicit ordering below the title.
                            return false;
                        };
                        const intersects = (a, b) =>
                            a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
                        const pseudoBox = (el, css) => {
                            // Glass pseudos use absolute inset boxes. Resolve their containing
                            // block, including the border, instead of using the owner's bounds.
                            if (!["absolute", "fixed"].includes(css.position)) return el.getBoundingClientRect();
                            let parent = el;
                            while (
                                parent &&
                                getComputedStyle(parent).position === "static" &&
                                getComputedStyle(parent).transform === "none" &&
                                !effect(getComputedStyle(parent))
                            )
                                parent = parent.parentElement;
                            const cb =
                                css.position === "fixed" || !parent
                                    ? { left: 0, top: 0, width: innerWidth, height: innerHeight }
                                    : {
                                          left: parent.getBoundingClientRect().left + parent.clientLeft,
                                          top: parent.getBoundingClientRect().top + parent.clientTop,
                                          width: parent.clientWidth,
                                          height: parent.clientHeight,
                                      };
                            const px = (v, size) => (v.endsWith("%") ? (parseFloat(v) * size) / 100 : parseFloat(v));
                            const axis = (start, end, length, origin, size, extra) => {
                                const a = px(start, size),
                                    b = px(end, size),
                                    l = px(length, size);
                                const width = Number.isFinite(l) ? l + extra : size - (a || 0) - (b || 0);
                                const left = origin + (Number.isFinite(a) ? a : size - (b || 0) - width);
                                return [left, left + width];
                            };
                            const extra = (...props) =>
                                css.boxSizing === "border-box"
                                    ? 0
                                    : props.reduce((sum, prop) => sum + (parseFloat(css[prop]) || 0), 0);
                            const [left, right] = axis(
                                css.left,
                                css.right,
                                css.width,
                                cb.left,
                                cb.width,
                                extra("paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"),
                            );
                            const [top, bottom] = axis(
                                css.top,
                                css.bottom,
                                css.height,
                                cb.top,
                                cb.height,
                                extra("paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"),
                            );
                            return { left, right, top, bottom };
                        };
                        const checkOverlap = (target) => {
                            const bounds = target.getBoundingClientRect();
                            for (const el of document.querySelectorAll("*")) {
                                for (const pseudo of [null, "::before", "::after"]) {
                                    if (!pseudo && !visible(el)) continue;
                                    const css = getComputedStyle(el, pseudo);
                                    if (!effect(css) && !promoted(css)) continue;
                                    if (pseudo && ["none", "normal"].includes(css.content)) continue;
                                    if (
                                        css.visibility !== "visible" ||
                                        css.display === "none" ||
                                        Number(css.opacity) === 0
                                    )
                                        continue;
                                    // A generated fixed surface can have a zero-sized owner.
                                    let hidden = false;
                                    for (let n = el; n; n = n.parentElement) {
                                        const style = getComputedStyle(n);
                                        if (style.display === "none" || Number(style.opacity) === 0) {
                                            hidden = true;
                                            break;
                                        }
                                    }
                                    if (hidden) continue;
                                    if (!pseudo && el.contains(target)) continue; // checked as an ancestor
                                    const box = pseudo ? pseudoBox(el, css) : el.getBoundingClientRect();
                                    // Promotion of other glyphs is not a backdrop; only a
                                    // filter/mask surface can degrade the title behind it.
                                    if (effect(css) && intersects(bounds, box) && !below(el, target, pseudo))
                                        issues.push(`${title}: overlapping foreground ${describe(el)}${pseudo || ""}`);
                                }
                            }
                        };

                        const check = (selector, glass) => {
                            const elements = [...document.querySelectorAll(selector)].filter(visible);
                            if (!elements.length) issues.push(`missing ${selector}`);
                            for (const el of elements) {
                                // Include the control itself: filtering a pill filters its glyph.
                                for (let node = el; node; node = node.parentElement) {
                                    const css = getComputedStyle(node);
                                    if (effect(css))
                                        issues.push(`${selector}: filtered/masked ancestor ${node.className}`);
                                    if (promoted(css))
                                        issues.push(`${selector}: promoted foreground ${node.className}`);
                                }
                                if (!glass && [".mj_ChatHeader_heading", ".mn_FyHeader_title"].includes(selector)) {
                                    if (
                                        !(Number(getComputedStyle(el).zIndex) >= 1) ||
                                        getComputedStyle(el).position === "static"
                                    )
                                        issues.push(`${selector}: title is not painted above the glass`);
                                }
                                if (!glass && nativeEdge) checkOverlap(el);
                                if (glass) {
                                    const bg = getComputedStyle(el, "::before");
                                    if (
                                        !filtered(bg) ||
                                        bg.content !== '""' ||
                                        bg.position !== "absolute" ||
                                        !(Number(bg.zIndex) < 0) ||
                                        bg.pointerEvents !== "none" ||
                                        bg.boxShadow === "none"
                                    )
                                        issues.push(`${selector}: no separate painted glass background`);
                                    for (const glyph of el.querySelectorAll("button, svg")) {
                                        if (filtered(getComputedStyle(glyph)))
                                            issues.push(`${selector}: filtered glyph ${glyph.tagName}`);
                                    }
                                    const css = getComputedStyle(el);
                                    if (css.position === "static" || css.zIndex === "auto")
                                        issues.push(`${selector}: glass is not contained in a local stacking context`);
                                }
                            }
                        };
                        check(title, false);
                        if (title === ".mj_TrackerItemHead_kind") {
                            check(".mj_TrackerDetail_head .mj_TrackerStatusPill", false);
                            check(".mj_TrackerDetail_head .mj_TrackerItemHead_age", false);
                        }
                        pills.forEach((selector) => check(selector, true));
                        controls.forEach((selector) => check(selector, false));
                        return issues;
                    },
                    { title, pills, controls, nativeEdge: overlapTitles.has(name) },
                );
                assert.deepEqual([...edge.problems, ...problems, ...errors], []);
                if (name === "chats" || name === "for-you") {
                    if (name === "for-you") await tab.getByRole("button", { name: "Search For you" }).click();
                    const gap = await tab.evaluate((name) => {
                        const [pill, field] =
                            name === "chats"
                                ? [".mj_ConversationListHeaderActions", ".mj_ConversationSearch_field"]
                                : [".mn_FySearchToggle", ".mn_FySearch .mn_SearchCapsule_box"];
                        return (
                            document.querySelector(field).getBoundingClientRect().top -
                            document.querySelector(pill).getBoundingClientRect().bottom
                        );
                    }, name);
                    assert.equal(gap, 12, "prototype gap from header glass to search field");
                }
                // The item's row keeps the screen's centre, also on an item without the More button.
                if (title === ".mj_TrackerItemHead_kind" && name !== "task") {
                    for (const width of [360, 390, 430]) {
                        await tab.setViewportSize({ width, height: size.height });
                        const offsets = await tab.evaluate(() => {
                            const menu = document.querySelector(".mj_TrackerDetail_head .mj_TrackerMenu");
                            return ["", "none"].map((display) => {
                                menu.style.display = display;
                                const row = document.querySelector(".mj_TrackerItemHead_meta").getBoundingClientRect();
                                return (row.left + row.right - innerWidth) / 2;
                            });
                        });
                        assert(
                            offsets.every((offset) => Math.abs(offset) <= 1),
                            `header row off centre at ${width}: ${offsets}`,
                        );
                    }
                }
                console.log(`${key}: PASS`);
            } catch (error) {
                failures.push(`${key}: ${error.message}`);
                console.error(`${key}: FAIL — ${error.message}`);
            } finally {
                await context?.close();
            }
        }
    }
}
try {
    await Promise.all(Array.from({ length: 3 }, () => worker()));
} finally {
    await browser.close();
    server.close();
}
console.log(`Header sharpness: ${checked - failures.length}/${checked} cases passed.`);
if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
