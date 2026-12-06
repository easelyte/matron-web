/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// After jumping to latest, scroll away again and head toward newer messages while the
// viewport and a row resize. Repeat with a history request still pending from before the
// jump. Check both painted positions and application writes: a bad write can be hidden
// by a second correction before the next frame, but still interrupt native scrolling.
import { chromium, webkit } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { ensureDesign, openPage, OUT, serve } from "./lib.mjs";

ensureDesign();
const { server, base } = await serve();
const failures = [];
const check = (condition, message) => {
    if (!condition) failures.push(message);
};

try {
    for (const engine of [webkit, chromium]) {
        const browser = await engine.launch();
        try {
            for (const history of [false, true]) {
                const name = `${engine.name()}-${history ? "history" : "resize"}`;
                const { context, page, errors, blocked } = await openPage(browser, {
                    viewport: { width: 390, height: 844 },
                    device: { hasTouch: true, isMobile: engine === chromium },
                    installed: true,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    theme: "light",
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&scrollResize=1${history ? "&delayedHistory=1" : ""}`,
                });
                const panel = page.locator(".mj_ChatView_messagePanel");
                await panel.waitFor();
                await page.waitForTimeout(300);
                await panel.evaluate((node) => {
                    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
                    const writes = [];
                    const frames = [];
                    let phase = "up";
                    Object.defineProperty(node, "scrollTop", {
                        get: () => descriptor.get.call(node),
                        set: (value) => {
                            const from = node.scrollTop;
                            descriptor.set.call(node, value);
                            writes.push({ phase, from, to: node.scrollTop, value, stack: new Error().stack });
                        },
                    });
                    const sample = () => {
                        frames.push({
                            phase,
                            top: node.scrollTop,
                            height: node.clientHeight,
                            total: node.scrollHeight,
                        });
                        requestAnimationFrame(sample);
                    };
                    requestAnimationFrame(sample);
                    window.scrollProbe = {
                        writes,
                        frames,
                        phase: (next) => {
                            phase = next;
                        },
                    };
                });
                const phase = (value) => page.evaluate((value) => window.scrollProbe.phase(value), value);
                const read = () =>
                    panel.evaluate((node) => ({
                        top: node.scrollTop,
                        height: node.clientHeight,
                        total: node.scrollHeight,
                    }));
                const cdp = engine === chromium ? await context.newCDPSession(page) : null;
                const touch = (type, y) =>
                    panel.evaluate(
                        (node, { type, y }) => {
                            const event = new TouchEvent(type, { bubbles: true });
                            Object.defineProperty(event, "touches", {
                                value: type === "touchend" ? [] : [{ clientY: y }],
                            });
                            node.dispatchEvent(event);
                        },
                        { type, y },
                    );
                // Chromium can drive genuine touch drags and flings through CDP. Linux WebKit
                // exposes tap, not touch drag: deliver touch input to the app, with native wheel
                // scrolling for the drag and decaying momentum.
                const swipe = async (delta, fling = false) => {
                    const box = await panel.boundingBox();
                    const x = box.x + box.width / 2;
                    const y = delta < 0 ? box.y + 150 : box.y + box.height - 150;
                    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
                    for (let i = 1; i <= 10; i++) {
                        await cdp.send("Input.dispatchTouchEvent", {
                            type: "touchMove",
                            touchPoints: [{ x, y: y - (delta * i) / 10 }],
                        });
                        if (fling && i === 1) await phase("down");
                        if (fling && i === 7) await page.setViewportSize({ width: 390, height: 914 });
                        await page.waitForTimeout(25);
                    }
                    if (!fling) await page.waitForTimeout(150);
                    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
                };
                const gesture = async (delta, until) => {
                    const box = await panel.boundingBox();
                    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
                    for (let i = 0; i < 40 && !until(await read()); i++) {
                        if (cdp) {
                            await swipe(delta);
                            await page.waitForTimeout(100);
                            continue;
                        }
                        await touch("touchstart", delta < 0 ? 200 : 500);
                        await touch("touchmove", delta < 0 ? 500 : 200);
                        await page.mouse.wheel(0, delta);
                        await touch("touchend", 0);
                        await page.waitForTimeout(150);
                    }
                };
                const initial = await read();
                check(initial.total - initial.height - initial.top <= 1, `${name}: did not open at tail`);
                await gesture(-300, ({ top, height }) => top < height * 0.8);
                await page.waitForTimeout(300);
                const preJump = await read();
                console.log(name, { initial, preJump });
                check(
                    initial.top - preJump.top > initial.height * 2,
                    `${name}: first gesture did not scroll several screens`,
                );
                if (history) await page.getByText("Loading…", { exact: true }).waitFor({ timeout: 3000 });
                await phase("jump");
                await page.getByTitle("Jump to latest", { exact: true }).tap();
                await page.waitForTimeout(300);
                const jumped = await read();
                check(jumped.total - jumped.height - jumped.top <= 1, `${name}: jump did not reach tail`);
                await phase("up-again");
                await gesture(-300, ({ top, height }) => jumped.top - top > height * 1.6);
                await page.waitForTimeout(300);
                const start = await read();
                check(jumped.top - start.top > start.height * 1.5, `${name}: second gesture did not leave tail`);
                if (cdp) {
                    await swipe(300, true);
                } else {
                    const box = await panel.boundingBox();
                    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
                    await touch("touchstart", 500);
                    await touch("touchmove", 250);
                    await phase("down");
                    await page.mouse.wheel(0, 240);
                    await touch("touchend", 250);
                }
                for (const [i, delta] of [180, 140, 100, 75, 50, 25].entries()) {
                    if (!cdp) await page.mouse.wheel(0, delta);
                    await page.setViewportSize({ width: 390, height: (i + Number(Boolean(cdp))) % 2 ? 844 : 914 });
                    if (i === 1) {
                        // An already-mounted row above the viewport grows, as with a late image.
                        const growth = await panel.evaluate((node) => {
                            const row = [...node.querySelectorAll("li[data-event-id]")].findLast(
                                (row) => row.getBoundingClientRect().bottom < node.getBoundingClientRect().top,
                            );
                            if (!row) throw new Error("No mounted row above viewport");
                            const before = row.offsetHeight;
                            row.style.minHeight = `${before + 70}px`;
                            return row.offsetHeight - before;
                        });
                        check(growth >= 50, `${name}: row did not grow`);
                    }
                    if (history && i === 2)
                        await page.evaluate(() => document.dispatchEvent(new Event("fixture-history")));
                    await page.waitForTimeout(100);
                }
                await page.waitForTimeout(300);
                if (history) await page.locator(".mj_LoadHistory").waitFor({ state: "detached" });
                const { frames, writes } = await page.evaluate(() => window.scrollProbe);
                const down = frames.filter((frame) => frame.phase === "down");
                const rebound = Math.max(0, ...down.slice(1).map((frame, i) => down[i].top - frame.top));
                const backwardWrites = writes.filter((write) => write.phase === "down" && write.from - write.to > 1);
                console.log(name, {
                    jumped,
                    start,
                    end: down.at(-1),
                    rebound,
                    backwardWrites: backwardWrites.map(({ stack, ...write }) => ({
                        ...write,
                        caller: stack.split("\n").find((line) => line.includes("/assets/")),
                    })),
                });
                await mkdir(OUT, { recursive: true });
                await writeFile(`${OUT}/scroll-resize-${name}.json`, JSON.stringify({ frames, writes }));
                check(
                    Math.max(...down.map((frame) => frame.height)) - Math.min(...down.map((frame) => frame.height)) >=
                        50,
                    `${name}: viewport resize did not change the scroller height`,
                );
                check(
                    down.length > 10 && down.at(-1).top > start.top + 200,
                    `${name}: downward gesture did not progress`,
                );
                check(
                    rebound <= 1 && !backwardWrites.length,
                    `${name}: backward scroll ${rebound}px (${backwardWrites.length} writes)`,
                );
                check(
                    preJump.top < start.top - 1 && down.every((frame) => frame.top > preJump.top + 1),
                    `${name}: returned to pre-jump position`,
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
