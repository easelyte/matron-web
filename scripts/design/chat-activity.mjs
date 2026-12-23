/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The activity pill in the new Chats look is fixed over the thread, not part of it. Opens the
 * running demo chat with a long thread (`&long=1`) and checks, at each width in light and dark:
 *
 *   - the pill shows while the chat runs, and its bottom edge is 8 px (±0.5) above the message bar;
 *   - after scrolling the thread 500 px up, the pill has not moved (±0.5 px);
 *   - its bottom edge is level (±0.5 px) with the jump-to-latest arrow that the scroll brings up;
 *   - the live action clock uses the prototype’s seconds, text roles and spacing, and sleeps
 *     when the page is hidden or the chat is idle;
 *   - the pill is the prototype's v1 "dot wave": 36 px tall, a 12 px weight-500 primary label, and
 *     three 5 px working-colour dots that animate transform and opacity only.
 *   - the Stop arcs share the button's center and the track's radius throughout rotation.
 *
 *   node scripts/design/chat-activity.mjs [--strict]     (after `pnpm build:design`)
 *
 * Prints every failed check; with --strict any failure exits non-zero.
 */

import { chromium } from "@playwright/test";

import { openPage, serve } from "./lib.mjs";

const NOW = Date.parse("2026-06-10T10:42:00Z");
const WIDTHS = [1440, 1280, 1000, 778, 700, 390];
const GAP = 8;
const SCROLL = 500;
const strict = process.argv.includes("--strict");

const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
let checked = 0;

const near = (a, b) => Math.abs(a - b) <= 0.5;

for (const [width, dpr] of [
    [1280, 1],
    [1280, 2],
    [390, 2],
]) {
    const { context, page } = await openPage(browser, {
        viewport: { width, height: 800 },
        device: { deviceScaleFactor: dpr },
        now: NOW,
        theme: "light",
        url: `${base}/?screen=chats&look.chats=new&look.shell=new`,
    });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const stop = page.locator(".mn_ChatControls .mj_StopTurn");
    const samples = await stop.evaluate(async (button) => {
        for (const style of document.querySelectorAll("head style")) {
            if (style.textContent.includes("animation:none!important")) style.disabled = true;
        }
        const arc = button.querySelector(".mn_StopRing_arc");
        const track = button.querySelector(".mn_StopRing_track");
        const circles = [...(arc?.querySelectorAll("circle") ?? [])];
        const rotation = arc?.getAnimations().find((animation) => animation.animationName === "mn-ring-spin");
        if (!rotation || !track || circles.length !== 2) throw new Error("Missing animated Stop ring");
        rotation.pause();
        await rotation.ready;
        const { x, y, width, height } = button.getBoundingClientRect();
        const center = { x: x + width / 2, y: y + height / 2 };
        const geometry = (circle) => {
            const matrix = circle.getScreenCTM();
            const c = new DOMPoint(circle.cx.baseVal.value, circle.cy.baseVal.value).matrixTransform(matrix);
            return {
                centerError: Math.hypot(c.x - center.x, c.y - center.y),
                radii: [Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d)].map(
                    (scale) => scale * circle.r.baseVal.value,
                ),
                stroke: parseFloat(getComputedStyle(circle).strokeWidth),
            };
        };
        const duration = rotation.effect.getTiming().duration;
        return [0, 0.15625, 0.375, 0.625, 0.9].map((phase) => {
            rotation.currentTime = duration * phase;
            const matrix = arc.getScreenCTM();
            return {
                phase,
                rotation: Math.atan2(matrix.b, matrix.a),
                track: geometry(track),
                arcs: circles.map(geometry),
            };
        });
    });
    for (const { phase, rotation, track, arcs } of samples) {
        checked++;
        if (
            track.centerError * dpr > 0.5 ||
            Math.abs(rotation - Math.atan2(Math.sin(phase * 2 * Math.PI), Math.cos(phase * 2 * Math.PI))) > 0.01 ||
            arcs.some(
                (arc) =>
                    arc.centerError * dpr > 0.5 ||
                    arc.stroke !== track.stroke ||
                    arc.radii.some((radius, axis) => Math.abs(radius - track.radii[axis]) > 0.01),
            )
        )
            failures.push(
                `Stop ring at ${width}px, DPR ${dpr}, phase ${phase}: ${JSON.stringify({ rotation, track, arcs })}`,
            );
    }
    await context.close();
}

for (const theme of ["light", "dark"])
    for (const width of WIDTHS) {
        const name = `${width} ${theme}`;
        const height = width <= 430 ? 844 : 860;
        const { context, page } = await openPage(browser, {
            viewport: { width, height },
            now: NOW,
            theme,
            url: `${base}/?screen=chats&look.chats=new&look.shell=new&long=1&status=1`,
        });
        await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
        await page.waitForSelector(".mj_ChatView_messagePanel");
        const read = () =>
            page.evaluate(async () => {
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const box = (selector) => {
                    const el = document.querySelector(selector);
                    if (!el) return null;
                    const r = el.getBoundingClientRect();
                    return r.width > 0 && r.height > 0 ? { top: r.top, left: r.left, bottom: r.bottom } : null;
                };
                return {
                    pill: box('[data-spec="chat.activity"]'),
                    bar: box(".mj_Composer_wrapper"),
                    jump: box(".mj_JumpToBottom"),
                };
            });
        await page.evaluate(() => {
            const scroller = document.querySelector(".mj_ChatView_messagePanel");
            scroller.scrollTop = scroller.scrollHeight;
        });
        await page.waitForTimeout(300);
        const atEnd = await read();
        checked++;
        if (!atEnd.pill) {
            failures.push(`${name}: no activity pill while the chat runs`);
            await context.close();
            continue;
        }
        const gap = atEnd.bar.top - atEnd.pill.bottom;
        if (!near(gap, GAP)) failures.push(`${name}: the pill is ${gap.toFixed(1)}px above the bar, expected ${GAP}`);

        await page.evaluate((by) => {
            const scroller = document.querySelector(".mj_ChatView_messagePanel");
            scroller.scrollTop -= by;
        }, SCROLL);
        await page.waitForTimeout(300);
        const scrolled = await read();
        if (!scrolled.pill) failures.push(`${name}: the pill is gone after scrolling up`);
        else {
            if (!near(scrolled.pill.top, atEnd.pill.top) || !near(scrolled.pill.left, atEnd.pill.left))
                failures.push(
                    `${name}: scrolling ${SCROLL}px moved the pill from ${atEnd.pill.left.toFixed(1)},${atEnd.pill.top.toFixed(1)} to ${scrolled.pill.left.toFixed(1)},${scrolled.pill.top.toFixed(1)}`,
                );
            if (!scrolled.jump) failures.push(`${name}: no jump-to-latest arrow after scrolling up`);
            else if (!near(scrolled.jump.bottom, scrolled.pill.bottom))
                failures.push(
                    `${name}: the pill's bottom is ${scrolled.pill.bottom.toFixed(1)}, the jump arrow's ${scrolled.jump.bottom.toFixed(1)}`,
                );
        }
        await context.close();
    }

// Freeze the demo's first-seen action start at NOW. The "steps" fixture supplies a live
// tool activity; the tap fixture lets us leave it for an idle conversation without reloading.
for (const theme of ["light", "dark"]) {
    const url = `${base}/?screen=chats&look.chats=new&look.shell=new&parts=steps&steps=working&tap=1&theme=${theme}`;
    const { context, page } = await openPage(browser, {
        viewport: { width: 1280, height: 860 },
        now: NOW,
        theme,
        url,
    });
    // Count live one-second intervals and their callbacks, not unrelated timeout work.
    await context.addInitScript(() => {
        const start = window.setInterval.bind(window);
        const stop = window.clearInterval.bind(window);
        window.fixtureClock = { intervals: new Set(), ticks: 0, hidden: false };
        window.setInterval = (fn, delay, ...args) => {
            const id = start(
                (...values) => {
                    if (delay === 1000) window.fixtureClock.ticks++;
                    fn(...values);
                },
                delay,
                ...args,
            );
            if (delay === 1000) window.fixtureClock.intervals.add(id);
            return id;
        };
        window.clearInterval = (id) => {
            window.fixtureClock.intervals.delete(id);
            stop(id);
        };
        Object.defineProperty(document, "hidden", { get: () => window.fixtureClock.hidden });
        Object.defineProperty(document, "visibilityState", {
            get: () => (window.fixtureClock.hidden ? "hidden" : "visible"),
        });
    });
    // The demo replaces its URL with the app route, so revisit the original fixture URL.
    await page.goto(url);
    const pill = page.locator('[data-spec="chat.activity"]');
    await pill.waitFor();
    const equal = (label, actual, expected) => {
        checked++;
        if (actual !== expected) failures.push(`${theme} elapsed ${label}: expected ${expected}, got ${actual}`);
    };
    const timers = () => page.evaluate(() => window.fixtureClock.intervals.size);
    const ticks = () => page.evaluate(() => window.fixtureClock.ticks);
    const settle = () =>
        page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const visibility = (hidden) =>
        page.evaluate((hidden) => {
            window.fixtureClock.hidden = hidden;
            document.dispatchEvent(new Event("visibilitychange"));
        }, hidden);
    await page.waitForFunction(() => window.fixtureClock.intervals.size > 0);
    equal("initial text", await pill.textContent(), "Working · 0 s");
    equal("shared interval", await timers(), 1);
    for (const [seconds, text] of [
        [12, "12 s"],
        [59, "59 s"],
        [60, "1 min"],
        [125, "2 min"],
    ]) {
        await page.clock.setFixedTime(new Date(NOW + seconds * 1000));
        const before = await ticks();
        await page.waitForFunction((before) => window.fixtureClock.ticks > before, before);
        await settle();
        equal(`at ${seconds}s`, await pill.textContent(), `Working · ${text}`);
    }
    const type = await pill.evaluate((el) => {
        const verb = el.querySelector(".mn_ActivityText > span:first-child");
        const elapsed = el.querySelector(".mn_ActivityElapsed");
        if (!verb || !elapsed) return {};
        const v = getComputedStyle(verb);
        const e = getComputedStyle(elapsed);
        // Resolve the existing token roles in the fixture's active palette without pinning colours.
        const role = (name) => {
            const probe = document.createElement("span");
            probe.style.color = `var(--matron-text-${name})`;
            el.append(probe);
            const color = getComputedStyle(probe).color;
            probe.remove();
            return color;
        };
        return {
            font: e.fontSize,
            weight: e.fontWeight,
            line: e.lineHeight,
            variant: e.fontVariantNumeric,
            gap: elapsed.getBoundingClientRect().left - verb.getBoundingClientRect().right,
            verbWeight: v.fontWeight,
            verbRole: v.color === role("primary"),
            elapsedRole: e.color === role("tertiary"),
            offset: new DOMMatrix(getComputedStyle(verb.parentElement).transform).m42,
            height: el.getBoundingClientRect().height,
            dots: [...el.querySelectorAll(".mn_ActivityDots > i")]
                .map((dot) => {
                    const d = getComputedStyle(dot);
                    const r = dot.getBoundingClientRect();
                    const working = (() => {
                        const probe = document.createElement("span");
                        probe.style.color = "var(--matron-status-working)";
                        el.append(probe);
                        const color = getComputedStyle(probe).color;
                        probe.remove();
                        return color;
                    })();
                    return `${r.width}x${r.height} ${d.backgroundColor === working} ${d.animationName} ${d.opacity}`;
                })
                .join(", "),
        };
    });
    // v1 "dot wave" (product owner's pick): 36 px pill, 12 px label in weight 500 and the primary
    // ink, so the old 11 px secondary label expectations moved with it. The time stays tertiary.
    for (const [key, expected] of Object.entries({
        font: "12px",
        weight: "400",
        verbWeight: "500",
        line: "12px",
        variant: "tabular-nums",
        gap: 4,
        verbRole: true,
        elapsedRole: true,
        offset: 0.75,
        height: 36,
        // The harness runs with reduced motion: still dots stepping down in opacity.
        dots: "5x5 true none 1, 5x5 true none 0.65, 5x5 true none 0.35",
    }))
        equal(key, type[key], expected);
    // With motion allowed, the same dots run the staggered wave (transform + opacity keyframes).
    // The harness page's own freeze sheet (animation: none !important) is lifted for this read.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    equal(
        "dot wave",
        await pill.evaluate((el) => {
            const freeze = [...document.querySelectorAll("head style")].filter((s) =>
                s.textContent.includes("animation:none!important"),
            );
            for (const s of freeze) s.disabled = true;
            const wave = [...el.querySelectorAll(".mn_ActivityDots > i")]
                .map((dot) => {
                    const d = getComputedStyle(dot);
                    return `${d.animationName} ${d.animationDuration} ${d.animationDelay} ${d.willChange}`;
                })
                .join(", ");
            for (const s of freeze) s.disabled = false;
            return wave;
        }),
        ["0s", "0.14s", "0.28s"].map((delay) => `mn-activity-wave 1.1s ${delay} transform, opacity`).join(", "),
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await visibility(true);
    equal("hidden interval", await timers(), 0);
    const hiddenTicks = await ticks();
    await page.clock.setFixedTime(new Date(NOW + 200_000));
    await page.waitForTimeout(1100);
    equal("hidden callbacks", await ticks(), hiddenTicks);
    equal("hidden text", await pill.textContent(), "Working · 2 min");
    await visibility(false);
    // The browser event updates React on the next render, without waiting for a tick.
    await settle();
    equal("resume text", await pill.textContent(), "Working · 3 min");
    equal("resumed interval", await timers(), 1);
    await page.getByText("Invoice export", { exact: true }).click();
    await pill.waitFor({ state: "detached" });
    await settle();
    equal("idle interval", await timers(), 0);
    await visibility(true);
    await visibility(false);
    equal("still idle after visibility change", await timers(), 0);
    await context.close();
}

await browser.close();
server.close();
if (failures.length) {
    console.error(`chat activity: ${failures.length} failure(s) across ${checked} checks\n${failures.join("\n")}`);
    if (strict) process.exit(1);
} else
    console.log(
        `chat activity: ${checked} checks: fixed pill geometry, elapsed text, visibility-aware clock and dot wave`,
    );
