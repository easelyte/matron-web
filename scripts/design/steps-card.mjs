/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
const shots = process.env.STEPS_SHOTS;
const prefix = process.env.STEPS_SHOT_PREFIX || "after";
let checks = 0,
    failures = 0;
const near = (a, b) => Math.abs(a - b) <= 1;
try {
    for (const width of [1440, 390])
        for (const theme of ["light", "dark"])
            for (const mode of ["working", "done", "fail"]) {
                const { page, context } = await openPage(browser, {
                    viewport: { width, height: width === 390 ? 844 : 900 },
                    theme,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${width === 390 ? "iphone" : "web"}&parts=steps&steps=${mode}&theme=${theme}`,
                });
                const check = (name, ok, details) => {
                    checks++;
                    if (!ok) {
                        failures++;
                        console.log(`${width} ${theme} ${mode}: ${name}`, details ?? "");
                    }
                };
                try {
                    const card = page.locator(".mj_TurnCard").first();
                    await card.waitFor();
                    await page.evaluate(() => document.fonts.ready);
                    const working = mode === "working";
                    const toggle = card.locator(".mj_TurnCard_toggle");
                    check(
                        "collapsed spinner",
                        (await card.locator(".mj_TurnCard_spinner").count()) === Number(working),
                    );
                    const expectedWidth = width === 390 ? 362 : 895;
                    const expectedGutter = 14;
                    const rowHeight = width === 390 ? 44 : 32;
                    const closed = await card.evaluate((n) => {
                        const r = n.getBoundingClientRect();
                        const pane = document.querySelector(".mj_ChatView_body").getBoundingClientRect();
                        const toggle = n.querySelector(".mj_TurnCard_toggle").getBoundingClientRect();
                        return [r.x - pane.x, r.width, toggle.height];
                    });
                    check(
                        "collapsed lane and height",
                        near(closed[0], expectedGutter) && near(closed[1], expectedWidth) && near(closed[2], rowHeight),
                        closed,
                    );
                    await toggle.click();
                    await page.waitForTimeout(250);
                    const read = () =>
                        card.evaluate((n) => {
                            const rect = (e) => {
                                if (!e) return null;
                                const r = e.getBoundingClientRect();
                                return { x: r.x, y: r.y, right: r.right, w: r.width, h: r.height };
                            };
                            const rows = [...n.querySelectorAll(".mn_StepRow,.mj_TurnCard_groupRow,.mj_TurnCard_step")];
                            const pane = document.querySelector(".mj_ChatView_body");
                            return {
                                card: rect(n),
                                pane: rect(pane),
                                rows: rows.map((row) => ({
                                    box: rect(row),
                                    icon: rect(row.querySelector(".mn_StepIcon,.mj_TurnCard_icon")),
                                    label: rect(
                                        row.querySelector(".mn_StepLabel,.mj_TurnCard_sentence,.mj_TurnCard_name"),
                                    ),
                                    meta: rect(row.querySelector(".mn_StepMeta,.mj_TurnCard_count")),
                                    status: rect(row.querySelector(".mn_StepStatus,.mj_TurnCard_status")),
                                    font: getComputedStyle(row).fontSize,
                                    iconGlyph: row.querySelector(".mn_StepIcon svg")?.getAttribute("class"),
                                    statusGlyph: row.querySelector(".mn_StepStatus svg")?.getAttribute("class"),
                                    statusLabel: row.querySelector(".mn_StepStatus")?.getAttribute("aria-label"),
                                    statusColor:
                                        row.querySelector(".mn_StepStatus") &&
                                        getComputedStyle(row.querySelector(".mn_StepStatus")).color,
                                    metaAlign:
                                        row.querySelector(".mn_StepMeta") &&
                                        getComputedStyle(row.querySelector(".mn_StepMeta")).textAlign,
                                    spin: row.querySelectorAll(".mj_TurnCard_spinner").length,
                                    state: row.getAttribute("data-status"),
                                })),
                                spin: n.querySelectorAll(".mj_TurnCard_spinner").length,
                                text: n.textContent,
                                header: n.querySelector(".mj_TurnCard_metaVisible").textContent,
                                narration: n.querySelectorAll(".mj_TurnCard_narration,.mj_TurnCard_now").length,
                                before: Boolean(
                                    n.previousElementSibling?.textContent.includes("I will inspect the sample files."),
                                ),
                                after: Boolean(
                                    n.nextElementSibling?.textContent.includes("The sample inspection is complete."),
                                ),
                            };
                        });
                    const m = await read();
                    check(
                        "lane edge and width",
                        near(m.card.x - m.pane.x, expectedGutter) && near(m.card.w, expectedWidth),
                        m.card,
                    );
                    const firstRowOffset = m.rows[0]?.box.y - m.card.y;
                    check("first row top offset", firstRowOffset === rowHeight + 2, firstRowOffset);
                    check("expected row count", m.rows.length === (working ? 4 : 3), m.rows.length);
                    check(
                        "uniform row heights",
                        m.rows.every((r) => near(r.box.h, rowHeight)),
                        m.rows.map((r) => r.box.h),
                    );
                    check(
                        "icon column",
                        m.rows.every(
                            (r) => r.icon && near(r.icon.x, m.card.x + 10) && near(r.icon.w, 16) && near(r.icon.h, 16),
                        ) &&
                            m.rows.every((r, i) =>
                                r.iconGlyph?.includes("mj_V6Icon_" + ["search", "file", "terminal", "terminal"][i]),
                            ),
                    );
                    check(
                        "label column and font",
                        m.rows.every((r) => r.label && near(r.label.x, m.card.x + 34) && r.font === "13px"),
                    );
                    check(
                        "status column and metadata",
                        m.rows.every(
                            (r) =>
                                r.status &&
                                r.meta &&
                                near(r.status.right, m.card.right - 10) &&
                                near(r.status.x - r.meta.right, 8) &&
                                near(r.status.w, 16) &&
                                near(r.status.h, 16) &&
                                near(r.meta.w, 44) &&
                                r.metaAlign === "right",
                        ),
                    );
                    check(
                        "spinner exclusively on last row",
                        m.spin === Number(working) &&
                            m.rows.every((r, i) => r.spin === Number(working && i === m.rows.length - 1)),
                        m.spin,
                    );
                    check(
                        "last state",
                        m.rows.at(-1)?.state === (working ? "running" : mode === "fail" ? "failed" : "ok") &&
                            m.rows.every((r, i) =>
                                i === m.rows.length - 1 && working
                                    ? r.statusLabel === "Running"
                                    : r.statusGlyph?.includes(
                                          i === m.rows.length - 1 && mode === "fail"
                                              ? "mj_V6Icon_x"
                                              : "mj_V6Icon_check",
                                      ),
                            ),
                    );
                    check("no separate working line or bullets", !m.narration && !/[•]|Working…/.test(m.text), m.text);
                    if (mode === "fail")
                        check(
                            "failed status color",
                            m.rows.at(-1)?.statusColor ===
                                (theme === "dark" ? "rgb(239, 159, 159)" : "rgb(167, 28, 28)"),
                        );
                    check(
                        "header wording",
                        m.header.trim() ===
                            (working
                                ? "4 steps · Searched code, read 2 files, ran 2 commands"
                                : mode === "fail"
                                  ? "Last step failed · Searched code, read 2 files"
                                  : "3 steps · Searched code, read 2 files, ran a command"),
                        m.header,
                    );
                    check("message before card", m.before);
                    if (!working) check("message after card", m.after);
                    if (shots && theme === "dark") {
                        fs.mkdirSync(shots, { recursive: true });
                        await card.scrollIntoViewIfNeeded();
                        await page.mouse.move(0, 0);
                        await page.screenshot({ path: path.join(shots, `${prefix}-${mode}-${width}.png`) });
                    }
                    // Opening a grouped read must not introduce an indented bullet row or a second style.
                    const readGroup = card.locator(".mn_StepRow,.mj_TurnCard_groupRow").nth(1);
                    await readGroup.click();
                    const expanded = await read();
                    check(
                        "group detail uses the same columns",
                        expanded.rows.length === m.rows.length + 2 &&
                            expanded.rows.every(
                                (r) =>
                                    r.icon &&
                                    r.label &&
                                    r.status &&
                                    near(r.box.h, rowHeight) &&
                                    near(r.icon.x, m.card.x + 10) &&
                                    near(r.label.x, m.card.x + 34) &&
                                    near(r.status.right, m.card.right - 10),
                            ),
                    );
                    check(
                        "no bullets in group detail",
                        !expanded.narration &&
                            !/[•]|Working…/.test(expanded.text) &&
                            (await card.locator(".mj_TurnCard_step").count()) === 0,
                    );
                    await toggle.click();
                    check(
                        "spinner restored on collapse",
                        (await card.locator(".mj_TurnCard_spinner").count()) === Number(working),
                    );
                } finally {
                    await context.close();
                }
            }
} finally {
    await browser.close();
    server.close();
}
console.log(`Steps card: ${checks - failures}/${checks} passed; ${failures} differences`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
