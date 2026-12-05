/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Quiet chat rows, measured against the prototype's shared system line. */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const args = process.argv.slice(2);
const proto = args.includes("--proto") ? args[args.indexOf("--proto") + 1] : null;
const write = args.includes("--write");
const refPath = "design/chat-cards-reference.json";
const ref = fs.existsSync(refPath) ? JSON.parse(fs.readFileSync(refPath, "utf8")) : {};
const sections = {
    mission: 1,
    rename: 3,
    joined: 4,
    left: 5,
    closed: 6,
    memorySaved: 7,
    memoryUpdated: 8,
    memoryDeleted: 9,
    coordinatorAssigned: 10,
    coordinatorReleased: 11,
    routineSaved: 12,
    routineDeleted: 13,
    deferred: 15,
    missed: 16,
    noCoordinator: 17,
    failedRoutine: 18,
    consent: 19,
    started: 20,
    failedSpawn: 21,
    restart: 22,
    reminder: 23,
    handoff: 24,
    other: 25,
    compact: 26,
    exitError: 28,
    unseen: 29,
    routineNotice: 30,
    alert: 31,
    control: 32,
    room: 33,
    inviteNotice: 34,
    spawnNotice: 35,
    consentNotice: 36,
    queueNotice: 37,
    slowTool: 38,
    deliveryError: 39,
    resumeError: 40,
};
const errors = new Set([
    "missed",
    "noCoordinator",
    "failedRoutine",
    "failedSpawn",
    "exitError",
    "deliveryError",
    "resumeError",
]);
const measure = (el) => {
    const s = getComputedStyle(el);
    const rgb = (v) =>
        v
            .match(/[\d.]+/g)
            .slice(0, 3)
            .map(Number);
    return {
        font: parseFloat(s.fontSize),
        weight: Number(s.fontWeight),
        line: parseFloat(s.lineHeight),
        radius: parseFloat(s.borderRadius),
        top: parseFloat(s.paddingTop),
        bottom: parseFloat(s.paddingBottom),
        left: parseFloat(s.paddingLeft),
        right: parseFloat(s.paddingRight),
        height: el.getBoundingClientRect().height,
        gap: parseFloat(s.gap),
        icon:
            el.querySelector(".mj_SystemNotice_icon svg, :scope > svg")?.getBoundingClientRect().width ??
            parseFloat(
                getComputedStyle(el.querySelector(".mj_TrackerMissionNotice_flag, .mj_SystemNotice_icon")).fontSize,
            ),
        color: rgb(s.color),
        background: rgb(s.backgroundColor),
    };
};
const browser = await chromium.launch();
const { server, base } = await serve();
let failures = 0;
try {
    for (const [name, width, theme] of [
        ["web", 1280, "light"],
        ["iphone", 390, "light"],
        ["dark", 1280, "dark"],
    ]) {
        const viewport = { width, height: width === 390 ? 844 : 860 };
        if (proto) {
            const page = await browser.newPage({ viewport });
            await page.goto(
                `file://${path.resolve(proto)}#screen=convos&dev=${width === 390 ? "phone" : "web"}&theme=${theme}&capfreeze=1&nofit=1&chrome=0`,
            );
            await page.evaluate(() => {
                S.chat = "ch7";
                S.pv = "chat";
                render();
            });
            const row = page.locator(".sysn").filter({ hasText: "Session restarted after an update" }).first();
            await row.waitFor();
            const metrics = await row.evaluate(measure);
            const errorColor = await row.evaluate((el) => {
                const color = getComputedStyle(el).getPropertyValue("--fail").trim();
                const probe = document.createElement("span");
                el.append(probe);
                probe.style.color = color;
                const rgb = getComputedStyle(probe)
                    .color.match(/[\d.]+/g)
                    .slice(0, 3)
                    .map(Number);
                probe.remove();
                return rgb;
            });
            if (write)
                ref[name] = Object.fromEntries(
                    Object.keys(sections).map((key) => [
                        key,
                        errors.has(key) ? { ...metrics, color: errorColor } : metrics,
                    ]),
                );
            await page.close();
        }
        const { context, page } = await openPage(browser, {
            viewport,
            theme,
            now: Date.parse("2026-06-10T10:42:00Z"),
            url: `${base}/?screen=chats&quiet=1&look.shell=new&look.chats=new&platform=${width === 390 ? "iphone" : "web"}&theme=${theme}`,
        });
        await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
        fs.mkdirSync(".superpowers/shots", { recursive: true });
        for (const [key, seq] of Object.entries(sections)) {
            const row = page
                .locator(`[data-event-id="${seq}"] :is(.mj_TrackerMissionNotice,.mj_SystemNotice,.mj_QuietLine)`)
                .first();
            if (!(await row.count())) {
                console.log(name, key, "missing");
                failures++;
                continue;
            }
            const actual = await row.evaluate(measure);
            const expected = ref[name]?.[key];
            for (const [metric, value] of Object.entries(actual)) {
                const want = expected?.[metric];
                const delta = Array.isArray(value)
                    ? Math.max(...value.map((v, i) => Math.abs(v - want?.[i])))
                    : Math.abs(value - want);
                if (!Number.isFinite(delta) || delta > (Array.isArray(value) ? 2 : 1)) {
                    console.log(name, key, metric, value, "!=", want);
                    failures++;
                }
            }
            if (theme === "light") {
                await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
                await row.screenshot({ path: `.superpowers/shots/${name}-${key}.png` });
            }
        }
        for (const seq of [2, 14, 27, 41]) {
            if (await page.locator(`[data-event-id="${seq}"]`).count()) {
                console.log(name, "hidden event visible", seq);
                failures++;
            }
        }
        await context.close();
    }
    if (write) fs.writeFileSync(refPath, JSON.stringify(ref, null, 2) + "\n");
} finally {
    await browser.close();
    server.close();
}
console.log(`Quiet rows: ${failures} mismatches`);
if (failures && args.includes("--strict")) process.exitCode = 1;
