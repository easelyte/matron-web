/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
const check = (label, condition) => {
    if (!condition) failures.push(label);
};
const row = ".mj_VoiceRecording";
const mic = "Record voice message";
const out = path.join(OUT, "voice-bar");
fs.mkdirSync(out, { recursive: true });

async function fixture(width, theme, look = "new", review = true) {
    const result = await openPage(browser, {
        viewport: { width, height: width === 390 ? 844 : 860 },
        theme,
        url: `${base}/?screen=chats&look.chats=${look}&look.shell=new&status=1&voiceReview=${review ? 1 : 0}&theme=${theme}`,
    });
    const { page } = result;
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // A real MediaStream/MediaRecorder, with a deterministic varying signal in place of a mic.
    await page.evaluate(() => {
        // The screenshot fixture disables ALL animations. Remove only its blanket animation
        // declaration so the app's pulse and its reduced-motion media query can be measured.
        for (const sheet of document.styleSheets) {
            if (sheet.ownerNode?.tagName !== "STYLE") continue;
            for (const rule of sheet.cssRules) {
                if (
                    rule.style?.getPropertyPriority("animation") === "important" &&
                    rule.style?.getPropertyPriority("caret-color") === "important"
                ) {
                    rule.style.removeProperty("animation");
                }
            }
        }
        // Observe the real decoder without replacing its result or the MediaRecorder.
        const decode = AudioContext.prototype.decodeAudioData;
        AudioContext.prototype.decodeAudioData = async function (...args) {
            const buffer = await decode.apply(this, args);
            document.documentElement.dataset.voiceDuration = String(buffer.duration);
            return buffer;
        };
        navigator.mediaDevices.getUserMedia = async () => {
            const ctx = new AudioContext();
            await ctx.resume();
            const destination = ctx.createMediaStreamDestination();
            const oscillator = ctx.createOscillator();
            const gain = ctx.createGain();
            oscillator.frequency.value = 440;
            oscillator.connect(gain).connect(destination);
            oscillator.start();
            for (let i = 0; i < 300; i++) {
                gain.gain.setValueAtTime(0.04 + ((i * 7) % 10) * 0.09, ctx.currentTime + i / 10);
            }
            const track = destination.stream.getAudioTracks()[0];
            const stop = track.stop.bind(track);
            track.stop = () => {
                stop();
                void ctx.close();
            };
            return destination.stream;
        };
    });
    await page.getByRole("button", { name: mic, exact: true }).click();
    await page.locator(row).waitFor();
    await page.mouse.move(0, 0);
    return result;
}

const read = (page) =>
    page.locator(row).evaluate((el) => {
        const rect = (e) => e.getBoundingClientRect();
        const style = (e) => getComputedStyle(e);
        const capsule = el.closest(".mj_Composer_wrapper");
        const dot = el.querySelector(".mj_VoiceRecording_dot");
        const wave = el.querySelector(".mj_VoiceRecording_waveform");
        const time = el.querySelector(".mj_VoiceRecording_time");
        const midpoint = (e) => rect(e).y + rect(e).height / 2;
        const bars = [...(wave?.querySelectorAll("i") ?? [])].map((bar) => ({
            h: rect(bar).height,
            w: rect(bar).width,
            x: rect(bar).x,
            color: style(bar).backgroundColor,
            opacity: style(bar).opacity,
        }));
        const color = (token) => {
            const probe = document.createElement("span");
            probe.style.color = `var(${token})`;
            el.append(probe);
            const value = style(probe).color;
            probe.remove();
            return value;
        };
        const primary = el.querySelector(".mj_VoiceRecording_stop");
        const head = wave?.querySelector(".mn_VoiceHead");
        return {
            inset: dot ? rect(dot).x - rect(capsule).x : null,
            dot: dot
                ? {
                      size: rect(dot).width,
                      animation: style(dot).animationDuration,
                      name: style(dot).animationName,
                      color: style(dot).backgroundColor,
                  }
                : null,
            buttons: [...el.querySelectorAll("button")].map((b) => ({
                w: rect(b).width,
                h: rect(b).height,
                dy: midpoint(b) - midpoint(el),
                icon: rect(b.querySelector("svg")).width,
                radius: style(b).borderRadius,
                background: style(b).backgroundColor,
                ink: style(b).color,
            })),
            gap: style(el).gap,
            font: style(time).fontSize,
            time: time.textContent,
            numeric: style(time).fontVariantNumeric,
            primary: style(primary).backgroundColor,
            accent: color("--matron-accent-fill"),
            fail: color("--matron-status-failed"),
            tertiary: color("--matron-text-tertiary"),
            secondary: color("--matron-text-secondary"),
            sunken: color("--matron-surface-sunken"),
            bars,
            canvas: wave?.tagName === "CANVAS",
            waveGap: wave ? style(wave).gap : null,
            waveWidth: wave ? rect(wave).width : null,
            head: head
                ? { w: rect(head).width, x: rect(head).x - rect(wave).x, color: style(head).backgroundColor }
                : null,
        };
    });
function layout(label, m, width, count) {
    const size = width === 390 ? 44 : 36;
    check(
        label + " button sizes, glyph sizes and centres",
        m.buttons.length === count &&
            m.buttons.every((b) => b.w === size && b.h === size && Math.abs(b.dy) < 0.5 && b.icon === 18),
    );
    check(label + " primary accent", m.primary === m.accent);
    check(
        label + " secondary buttons",
        m.buttons.slice(0, -1).every((b) => b.background === "rgba(0, 0, 0, 0)" && b.ink === m.secondary),
    );
    check(
        label + " circle buttons",
        m.buttons.every((b) => b.radius === "50%" || b.radius === "999px" || b.radius === "9999px"),
    );
    check(
        label + " row gap and type",
        m.gap === (width === 390 ? "4px" : "8px") &&
            m.font === (width === 390 ? "16px" : "13px") &&
            m.numeric.includes("tabular-nums") &&
            /^\d+:\d\d$/.test(m.time),
    );
}
try {
    for (const width of [1440, 390])
        for (const theme of ["light", "dark"]) {
            const label = `${width} ${theme}`;
            const { context, page, errors, blocked } = await fixture(width, theme);
            try {
                await page.waitForTimeout(1300);
                const before = await read(page);
                await page.waitForTimeout(700);
                const after = await read(page);
                console.log(
                    label,
                    JSON.stringify({
                        inset: after.inset,
                        dot: after.dot,
                        fail: after.fail,
                        buttons: after.buttons,
                        bars: after.bars.length,
                        distinctHeights: new Set(after.bars.map((b) => b.h)).size,
                        time: after.time,
                    }),
                );
                layout(label + " recording", after, width, 2);
                check(
                    label + " dot",
                    after.inset === 10 &&
                        after.dot?.size === 8 &&
                        after.dot?.color === after.fail &&
                        after.dot?.animation === "1.8s",
                );
                check(
                    label + " live wave",
                    after.bars.length > before.bars.length &&
                        new Set(after.bars.map((b) => b.h)).size > 2 &&
                        after.bars.every(
                            (b, i) =>
                                b.w === 3 &&
                                b.color === after.accent &&
                                (!i || Math.abs(b.x - after.bars[i - 1].x - 5) < 0.5),
                        ) &&
                        after.waveGap === "2px",
                );
                await page.getByRole("button", { name: "Discard recording" }).hover();
                const hovered = await read(page);
                check(
                    label + " secondary hover",
                    hovered.buttons[0].background === hovered.sunken && hovered.buttons[0].ink === hovered.secondary,
                );
                await page.mouse.move(0, 0);
                await page.emulateMedia({ reducedMotion: "reduce" });
                check(label + " reduced motion", (await read(page)).dot?.name === "none");
                await page.emulateMedia({ reducedMotion: "no-preference" });
                if (width === 390 && after.bars.length) {
                    // Once the row fills, the oldest level drops out on every new sample.
                    await page.waitForFunction(
                        () => {
                            const wave = document.querySelector(".mj_VoiceRecording_waveform");
                            return wave.querySelectorAll("i").length === Math.floor(wave.clientWidth / 5);
                        },
                        null,
                        { timeout: 10000 },
                    );
                    const full = await read(page);
                    await page.waitForTimeout(700);
                    const scrolled = await read(page);
                    check(
                        label + " scrolling full wave",
                        full.bars.length === scrolled.bars.length &&
                            full.bars.some((bar, i) => bar.h !== scrolled.bars[i].h),
                    );
                }
                // Fake a hidden document: no new levels should be sampled while it is away.
                if (after.bars.length) {
                    await page.evaluate(() => {
                        Object.defineProperty(document, "hidden", { configurable: true, value: true });
                        document.dispatchEvent(new Event("visibilitychange"));
                    });
                    const hidden = await read(page);
                    await page.waitForTimeout(350);
                    check(
                        label + " quiet while hidden",
                        JSON.stringify(hidden.bars) === JSON.stringify((await read(page)).bars),
                    );
                    await page.evaluate(() => {
                        delete document.hidden;
                        document.dispatchEvent(new Event("visibilitychange"));
                    });
                }
                await page.screenshot({ path: path.join(out, `${width}-${theme}-recording.png`) });
                await page.locator(row + " .mj_VoiceRecording_stop").click();
                const reviewButton = page.getByRole("button", { name: "Play", exact: true });
                if (!(await reviewButton.isVisible({ timeout: 1000 }))) {
                    // isVisible does not wait; the final MediaRecorder event is asynchronous.
                    await reviewButton.waitFor({ timeout: 3000 }).catch(() => {});
                }
                if (!(await reviewButton.isVisible())) {
                    failures.push(label + " no review state after Stop");
                    continue;
                }
                await page.mouse.move(0, 0);
                await page.waitForFunction(() => document.documentElement.dataset.voiceDuration);
                const duration = await page.evaluate(() => Number(document.documentElement.dataset.voiceDuration));
                const durationLabel = `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, "0")}`;
                await page.waitForFunction((expected) => {
                    const waveform = document.querySelector(".mj_VoiceRecording_waveform");
                    return (
                        waveform.querySelectorAll("i").length > 10 &&
                        document.querySelector(".mj_VoiceRecording_time").textContent === expected
                    );
                }, durationLabel);
                const review = await read(page);
                check(label + " actual decoded duration", duration > 1 && review.time === durationLabel);
                layout(label + " review", review, width, 4);
                check(
                    label + " review waveform",
                    review.bars.length === Math.floor(review.waveWidth / 5) &&
                        new Set(review.bars.map((b) => b.h)).size > 2 &&
                        review.bars.every((b) => b.color === review.tertiary && b.opacity === "0.65"),
                );
                console.log(
                    label + " review",
                    JSON.stringify({
                        buttons: review.buttons,
                        bars: review.bars.length,
                        distinctHeights: new Set(review.bars.map((b) => b.h)).size,
                        time: review.time,
                        head: review.head,
                    }),
                );
                check(label + " playhead", review.head?.w === 1 && review.head.color === review.accent);
                await reviewButton.click();
                await page.waitForFunction(() => {
                    const wave = document.querySelector(".mj_VoiceRecording_waveform");
                    return wave.querySelector("i.mn_VoicePlayed") && wave.querySelector("i:not(.mn_VoicePlayed)");
                });
                const played = await read(page);
                check(
                    label + " playback progress",
                    played.head?.x > 0 &&
                        played.bars.some((b) => b.color === played.accent && b.opacity === "1") &&
                        played.bars.some((b) => b.color === played.tertiary && b.opacity === "0.65"),
                );
                await page.getByRole("button", { name: "Pause", exact: true }).click();
                await reviewButton.waitFor();
                await page.mouse.move(0, 0);
                await page.screenshot({ path: path.join(out, `${width}-${theme}-review.png`) });
                await page.getByRole("button", { name: "Discard recording" }).click();
                await page.getByRole("button", { name: mic, exact: true }).waitFor();
            } finally {
                check(
                    label + " page errors or network requests: " + [...errors, ...blocked].join(", "),
                    !errors.length &&
                        !blocked.filter(
                            (r) =>
                                ![
                                    "GET https://journal.example/notify",
                                    "GET https://journal.example/coordinator",
                                ].includes(r),
                        ).length,
                );
                await context.close();
            }
        }
    for (const width of [1440, 390])
        for (const theme of ["light", "dark"]) {
            const { page, context } = await fixture(width, theme, "current", true);
            try {
                const m = await read(page);
                const size = width === 390 ? 44 : 32;
                check(
                    `${width} ${theme} old look keeps its canvas and stop-and-send`,
                    m.canvas &&
                        m.bars.length === 0 &&
                        m.inset === 29 &&
                        m.buttons.length === 2 &&
                        m.buttons.every((b) => b.w === size && b.h === size && b.icon === 19 && b.dy === 0) &&
                        m.font === "12.5px" &&
                        (await page.getByRole("button", { name: "Stop and send voice message" }).isVisible()),
                );
                console.log(
                    `old look ${width} ${theme}:`,
                    JSON.stringify({ inset: m.inset, buttons: m.buttons, font: m.font }),
                );
                await page.getByRole("button", { name: "Discard recording" }).click();
                await page.getByRole("button", { name: mic, exact: true }).waitFor();
            } finally {
                await context.close();
            }
        }
    const { page, context } = await fixture(390, "light", "new", false);
    try {
        await page.getByRole("button", { name: "Stop and send voice message" }).click();
        await page.getByRole("button", { name: mic, exact: true }).waitFor();
    } finally {
        await context.close();
    }
} finally {
    await browser.close();
    server.close();
}
for (const failure of failures) console.error(failure);
assert.equal(failures.length, 0, "voice bar design regressions");
