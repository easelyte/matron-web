/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// A real wheel gesture (not a scripted scrollTop change) races a 10 Hz live turn at phone
// width. This check is always strict. CDP paints are diagnostic; the deterministic budget is
// on scroll writes, which can interrupt scrolling even when their value would be unchanged.
import { chromium, webkit } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { OUT, openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const failures = [];
const check = (condition, message) => {
    if (!condition) failures.push(message);
};

try {
    for (const engine of [webkit, chromium]) {
        const browser = await engine.launch();
        try {
            for (const mode of ["compact", "rows"]) {
                const name = mode === "compact" ? engine.name() : `${engine.name()}-rows`;
                const { context, page, errors, blocked } = await openPage(browser, {
                    viewport: { width: 390, height: 844 },
                    device: { hasTouch: true },
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    theme: "light",
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&stream=1`,
                });
                // Exercise both the normal compact turn card and the visible step rows in the
                // existing Developer view (the preference is normally toggled in Settings).
                if (mode === "rows") {
                    await page.evaluate(() => {
                        localStorage.setItem("matron.showTheWork", "true");
                        window.dispatchEvent(new StorageEvent("storage", { key: "matron.showTheWork" }));
                    });
                }
                const panel = page.locator(".mj_ChatView_messagePanel");
                await panel.waitFor();
                await page.waitForTimeout(300);
                const cdp = engine === chromium ? await context.newCDPSession(page) : null;
                let paints = 0;
                if (cdp) {
                    cdp.on("Tracing.dataCollected", ({ value }) => {
                        paints += value.filter((e) => e.name === "Paint").length;
                    });
                    await cdp.send("Tracing.start", { categories: "devtools.timeline" });
                }
                await page.evaluate(() => {
                    const node = document.querySelector(".mj_ChatView_messagePanel");
                    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
                    const writes = [];
                    const frames = [];
                    const shifts = PerformanceObserver.supportedEntryTypes?.includes("layout-shift") ? [] : null;
                    let phase = "bottom";
                    let nextWheelPhase;
                    // Playwright may queue the wheel behind a stream update. Start measuring
                    // the gesture when the browser delivers it to the transcript.
                    node.addEventListener(
                        "wheel",
                        () => {
                            if (nextWheelPhase) phase = nextWheelPhase;
                            nextWheelPhase = undefined;
                        },
                        { capture: true, passive: true },
                    );
                    const time = () => performance.now();
                    const tick = () => Number(document.documentElement.dataset.streamTick || 0);
                    const distance = () => node.scrollHeight - node.clientHeight - node.scrollTop;
                    Object.defineProperty(node, "scrollTop", {
                        get: () => descriptor.get.call(node),
                        set: (value) => {
                            writes.push({
                                phase,
                                time: time(),
                                tick: tick(),
                                top: node.scrollTop,
                                distance: distance(),
                                height: node.scrollHeight,
                                value,
                            });
                            descriptor.set.call(node, value);
                        },
                    });
                    for (const method of ["scrollTo", "scrollBy"]) {
                        const original = node[method];
                        node[method] = (...args) => {
                            writes.push({ phase, time: time(), tick: tick(), method });
                            return original.apply(node, args);
                        };
                    }
                    const rowBoxes = () =>
                        Object.fromEntries(
                            [...node.querySelectorAll("li[data-event-id], li[data-turn]")]
                                .filter((row) => row.getBoundingClientRect().bottom <= node.getBoundingClientRect().top)
                                .map((row) => [
                                    row.dataset.eventId ?? row.dataset.turn,
                                    {
                                        top: row.getBoundingClientRect().top,
                                        height: row.getBoundingClientRect().height,
                                    },
                                ]),
                        );
                    if (shifts) {
                        new PerformanceObserver((list) =>
                            shifts.push(
                                ...list.getEntries().map((entry) => ({
                                    time: entry.startTime,
                                    value: entry.value,
                                    hadRecentInput: entry.hadRecentInput,
                                })),
                            ),
                        ).observe({ type: "layout-shift" });
                    }
                    const sample = () => {
                        frames.push({
                            phase,
                            time: time(),
                            tick: tick(),
                            top: node.scrollTop,
                            distance: distance(),
                            jump: Boolean(document.querySelector(".mj_JumpToBottom")),
                            rows: phase === "away" ? rowBoxes() : {},
                        });
                        requestAnimationFrame(sample);
                    };
                    requestAnimationFrame(sample);
                    window.streamProbe = {
                        writes,
                        frames,
                        shifts,
                        armWheelPhase: (next) => {
                            nextWheelPhase = next;
                            phase = "await-wheel";
                        },
                        setPhase: (next) => {
                            phase = next;
                        },
                    };
                    document.dispatchEvent(new Event("fixture-stream"));
                });
                const waitTick = (tick) =>
                    page.waitForFunction((t) => Number(document.documentElement.dataset.streamTick) >= t, tick);
                await waitTick(12);
                if (mode === "rows") {
                    check((await panel.locator(".mj_ToolCard").count()) > 0, `${name}: no visible step rows`);
                }
                const rect = await panel.boundingBox();
                await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
                // WebKit does not support wheel input in isMobile contexts; hasTouch plus the phone
                // viewport still exercises its native scrolling and the phone layout.
                await page.evaluate(() => window.streamProbe.armWheelPhase("small-scroll"));
                await page.mouse.wheel(0, -60);
                await page.waitForTimeout(350);
                await page.evaluate(() => window.streamProbe.armWheelPhase("scroll"));
                for (let i = 0; i < 4; i++) {
                    await page.mouse.wheel(0, -180);
                    await page.waitForTimeout(100);
                }
                await page.waitForTimeout(350);
                await page.evaluate(() => window.streamProbe.setPhase("away"));
                await waitTick(45);
                await mkdir(OUT, { recursive: true });
                await page.screenshot({ path: `${OUT}/stream-scroll-${name}.png` });
                await page.evaluate(() => window.streamProbe.setPhase("jump"));
                await page
                    .getByTitle("Jump to latest", { exact: true })
                    .click({ timeout: 2000 })
                    .catch(() => {});
                await page.waitForTimeout(200);
                await page.evaluate(() => window.streamProbe.setPhase("return"));
                await waitTick(60);
                await page.waitForTimeout(100);
                if (cdp) {
                    const done = new Promise((resolve) => cdp.once("Tracing.tracingComplete", resolve));
                    await cdp.send("Tracing.end");
                    await done;
                }
                const { frames, writes, shifts } = await page.evaluate(() => window.streamProbe);
                await writeFile(
                    `${OUT}/stream-scroll-${name}.json`,
                    JSON.stringify({ frames, writes, shifts, paints: cdp ? paints : null }),
                );
                const away = frames.filter((f) => f.phase === "away");
                const first = away[0];
                const drift = Math.max(...away.map((f) => Math.abs(f.top - first.top)));
                let rowDrift = 0;
                for (const frame of away)
                    for (const [key, box] of Object.entries(first.rows)) {
                        const now = frame.rows[key];
                        rowDrift = Math.max(
                            rowDrift,
                            now ? Math.max(Math.abs(now.top - box.top), Math.abs(now.height - box.height)) : Infinity,
                        );
                    }
                const awayWrites = writes.filter((w) => w.phase === "away").length;
                const bottomWrites = writes.filter((w) => w.phase === "bottom").length;
                const small = frames.filter((f) => f.phase === "small-scroll");
                const smallWrites = writes.filter((w) => w.phase === "small-scroll").length;
                // A bigger scroll may mount previously unmeasured history; adjust for that anchor,
                // but never pin back to the bottom. In compact mode the small scroll mounts no
                // new rows; Developer view can mount a row even with that smaller gesture.
                const scrolling = writes.filter((w) => w.phase === "scroll" || w.phase === "small-scroll");
                const tailWrites = scrolling.filter((w) => w.method || w.value === w.height).length;
                let low = small[0].top;
                let rebound = 0;
                for (const frame of small) {
                    low = Math.min(low, frame.top);
                    rebound = Math.max(rebound, frame.top - low);
                }
                const rate = (count, samples) =>
                    Number(((count * 1000) / (samples.at(-1).time - samples[0].time)).toFixed(1));
                const active = frames.filter((f) => f.phase === "scroll" || f.phase === "small-scroll");
                const atBottom = frames.filter((f) => f.phase === "bottom");
                const jumpChanges = frames.filter((f, index) => index > 0 && f.jump && !frames[index - 1].jump).length;
                const bottom = frames.filter((f) => f.phase === "bottom" || f.phase === "return");
                console.log(
                    name,
                    JSON.stringify({
                        bottomWrites,
                        scrollingWrites: scrolling.length,
                        smallWrites,
                        tailWrites,
                        bottomWritesPerSecond: rate(bottomWrites, atBottom),
                        scrollingWritesPerSecond: rate(scrolling.length, active),
                        awayWrites,
                        awayWritesPerSecond: rate(awayWrites, away),
                        rebound,
                        drift,
                        rowDrift,
                        jumpChanges,
                        firstAwayDistance: first.distance,
                        rows: Object.keys(first.rows).length,
                        bottomMaxDistance: Math.max(...bottom.map((f) => f.distance)),
                        layoutShifts: shifts?.length ?? null,
                        paints: cdp ? paints : null,
                    }),
                );
                check(
                    away.length > 20 && away.at(-1).tick - first.tick >= 10 && Object.keys(first.rows).length > 0,
                    `${name}: missing away samples, streaming chunks or rows`,
                );
                check(first.distance > 80 && drift <= 1, `${name}: scrolled position drifted ${drift}px`);
                check(rowDrift <= 1, `${name}: rows moved ${rowDrift}px`);
                check(
                    (mode === "rows" || smallWrites === 0) && rebound <= 1,
                    `${name}: small upward gesture was interrupted (${smallWrites} writes, ${rebound}px rebound)`,
                );
                check(tailWrites === 0, `${name}: ${tailWrites} tail pins during manual scroll`);
                check(bottomWrites <= 15, `${name}: redundant tail writes (${bottomWrites} for 12 chunks)`);
                check(awayWrites === 0, `${name}: ${awayWrites} writes while away`);
                check(
                    jumpChanges === 1 && small.at(-1).jump && away.every((f) => f.jump),
                    `${name}: jump pill did not stay visible`,
                );
                const returned = frames.filter((f) => f.phase === "return");
                check(
                    bottom.every((f) => f.distance <= 1) &&
                        !returned.at(-1).jump &&
                        returned.at(-1).tick - returned[0].tick >= 3,
                    `${name}: not following bottom through new chunks after jumping`,
                );
                check(
                    !errors.length &&
                        blocked.every((request) =>
                            /GET https:\/\/journal\.example\/(notify|coordinator)$/.test(request),
                        ),
                    `${name}: page errors or unexpected requests`,
                );
                await context.close();
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
