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
import { openPhone, PAGES, SIZES, INSETS } from "./phone.mjs";

const cases = [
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
    ["project", ".mn_PageTitle", [".mn_PageHead .mn_Back", ".mn_PageHead > .mn_IconButton"]],
    ["mission", ".mn_PageTitle", [".mn_PageHead .mn_Back", ".mn_PageHead > .mn_IconButton"]],
    ["viewer-wide", ".mj_MediaViewer_name", [".mj_MediaViewer_download", ".mj_MediaViewer_close"]],
];

ensureDesign();
const { server, base } = await serve();
const browser = await (process.argv.includes("--chromium") ? chromium : webkit).launch();
const failures = [];
const roots = new Set(["chats", "chat", "coordinator", "for-you", "tasks", "projects", "more"]);
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : null;
try {
    for (const [name, title, pills] of cases) {
        if (only && !only.includes(name)) continue;
        const runs = (roots.has(name) ? SIZES : [SIZES[0]]).flatMap((size) =>
            ["light", "dark"].map((theme) => ({ size, theme })),
        );
        for (const { size, theme } of runs) {
            const key = `${name} ${size.width} ${theme}`;
            let context;
            try {
                const opened = await openPhone(browser, base, PAGES[name], {
                    size,
                    insets: INSETS,
                    device: devices["iPhone 13"],
                    standalone: true,
                    theme,
                    now: "2026-06-10T10:42:00Z",
                });
                ({ context } = opened);
                const { tab, errors } = opened;
                assert.equal(await tab.locator(".mj_App_wrapper").getAttribute("data-phone-home-screen"), "");
                const problems = await tab.evaluate(
                    ({ title, pills, nativeEdge }) => {
                        const issues = [];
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

                        // The iOS blur is native, not a DOM element. Check the
                        // prerequisite for WebKit's top colour extension: a
                        // viewport-constrained, full-width, >10px solid sample.
                        // The app's empty edge uses background-clip:text to
                        // supply colour without painting over any glyph.
                        if (nativeEdge) {
                            const edge = document.querySelector(".mn_ShellStatusEdge");
                            const css = edge && getComputedStyle(edge);
                            const r = edge?.getBoundingClientRect();
                            const frame = document.querySelector(".mj_App_wrapper");
                            if (
                                !edge ||
                                css.position !== "fixed" ||
                                r.top !== 0 ||
                                r.left !== 0 ||
                                r.right !== innerWidth ||
                                r.height <= 10 ||
                                css.backgroundColor !== getComputedStyle(frame).backgroundColor ||
                                css.backgroundClip !== "text" ||
                                effect(css) ||
                                promoted(css) ||
                                css.pointerEvents !== "none" ||
                                edge.textContent !== ""
                            )
                                issues.push("missing sharp native status edge colour sample");
                            else {
                                // WebKit's first fixed-edge hit test ignores pointer-events.
                                // Temporarily enable hit testing on our noninteractive sample
                                // to verify it is the top-centre surface in the rendered page.
                                edge.style.pointerEvents = "auto";
                                const hit = document.elementFromPoint(innerWidth / 2, 4);
                                edge.style.removeProperty("pointer-events");
                                if (hit !== edge) issues.push("native status edge sample covered at top centre");
                            }
                        }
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
                        pills.forEach((selector) => check(selector, true));
                        return issues;
                    },
                    { title, pills, nativeEdge: roots.has(name) },
                );
                assert.deepEqual([...problems, ...errors], []);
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
                console.log(`${key}: PASS`);
            } catch (error) {
                failures.push(`${key}: ${error.message}`);
            } finally {
                await context?.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
