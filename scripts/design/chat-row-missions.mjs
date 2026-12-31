/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The mission follows the box and separator on one line on desktop and phone. Run after build:design.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const shotsArg = process.argv.indexOf("--shots");
const shots = shotsArg === -1 ? undefined : process.argv[shotsArg + 1];
const { server, base } = await serve();
const browser = await chromium.launch();
let passed = 0;
let failed = 0;
function check(label, condition) {
    if (condition) passed++;
    else {
        failed++;
        console.error(`FAIL: ${label}`);
    }
}
const fixtures = [
    ["Docs site search", "Documentation refresh", "Running", "cedar"],
    [
        "Release notes",
        "Release documentation and verification checklist for the next example package",
        "Waiting for you",
        "box-e",
    ],
    // Titled by its mission with no topic of its own: the row title already names it.
    ["Metrics review", null, "Waiting for you", "box-f"],
    ["Staging deploy", null, "Waiting for you", "box-g"],
];
try {
    for (const width of [1440, 390]) {
        const phone = width === 390;
        const { context, page } = await openPage(browser, {
            viewport: { width, height: phone ? 844 : 900 },
            now: Date.parse("2026-06-10T10:42:00Z"),
            theme: "light",
            url: `${base}/?screen=chats&platform=${phone ? "iphone" : "web"}&look.shell=new&look.chats=new&missionRows=1&list=1`,
        });
        await page.locator(".mn_ChatRow").first().waitFor();
        await page.evaluate(() => document.fonts.ready);
        for (const [title, name, state, box] of fixtures) {
            const row = page.locator(".mn_ChatRow").filter({
                has: page.locator(".mn_ChatRow_title").filter({ hasText: title }),
            });
            const label = `${width} ${title}`;
            if ((await row.count()) !== 1) {
                check(`${label}: row exists`, false);
                continue;
            }
            const actual = await row.locator(".mn_ChatRow_meta").evaluate((meta) => {
                const mission = meta.querySelector(".mn_ChatRow_mission");
                const style = mission && getComputedStyle(mission);
                const rect = meta.getBoundingClientRect();
                const mr = mission?.getBoundingClientRect();
                return {
                    parts: [...meta.children]
                        .filter((el) => el.getClientRects().length)
                        .map((el) =>
                            [...el.classList].find((c) => /^mn_ChatRow_(state|box|separator|mission)$/.test(c)),
                        ),
                    visibleText: [...meta.children]
                        .filter((el) => el.getClientRects().length)
                        .map((el) => el.textContent),
                    stateLabel: meta.firstElementChild.getAttribute("aria-label"),
                    text: mission?.textContent ?? null,
                    title: mission?.getAttribute("title"),
                    shown: Boolean(mr?.width && mr.height),
                    icon: Boolean(mission?.querySelector("svg")),
                    pseudo: mission && [
                        getComputedStyle(mission, "::before").content,
                        getComputedStyle(mission, "::after").content,
                    ],
                    types: [
                        ...new Set(
                            [...meta.children]
                                .filter((el) => el.textContent)
                                .map((el) => getComputedStyle(el))
                                .map((type) => `${type.fontSize} ${type.fontWeight} ${type.lineHeight}`),
                        ),
                    ],
                    wrap: getComputedStyle(meta).flexWrap,
                    ellipsis: style && [style.overflow, style.textOverflow, style.whiteSpace],
                    clipped: mission && mission.scrollWidth > mission.clientWidth,
                    earlierLabelsFit: [...meta.querySelectorAll(".mn_ChatRow_box")].every(
                        (label) => label.scrollWidth <= label.clientWidth,
                    ),
                    fits: mr && mr.left >= rect.left - 1 && mr.right <= rect.right + 1,
                    metaFits: meta.scrollWidth <= meta.clientWidth + 1,
                };
            });
            const visible = name !== null;
            check(`${label}: mission visible when the title has its own topic`, actual.shown === visible);
            check(
                `${label}: metadata order`,
                actual.parts.join(",") ===
                    "mn_ChatRow_state,mn_ChatRow_box" + (visible ? ",mn_ChatRow_separator,mn_ChatRow_mission" : ""),
            );
            check(
                `${label}: visible metadata text`,
                actual.stateLabel === state &&
                    actual.visibleText.join("|") === ["", box, ...(visible ? [" · ", name] : [])].join("|"),
            );
            check(`${label}: no horizontal overflow`, actual.metaFits);
            if (name === null) check(`${label}: no mission label`, actual.text === null);
            if (visible) {
                check(`${label}: full name and tooltip`, actual.text === name && actual.title === name);
                check(
                    `${label}: plain text, no icon or glyph`,
                    !actual.icon && actual.pseudo?.every((v) => v === "none"),
                );
                check(`${label}: one size and weight along the line`, actual.types.join() === "12px 500 15.6px");
                check(`${label}: on one line`, actual.wrap === "nowrap");
                check(`${label}: single-line ellipsis`, actual.ellipsis?.join(",") === "hidden,ellipsis,nowrap");
                check(`${label}: mission yields before box`, actual.earlierLabelsFit);
                check(
                    `${label}: bounded name, long fixture truncates`,
                    actual.fits && actual.clipped === (title === "Release notes"),
                );
            }
            if (shots) {
                fs.mkdirSync(shots, { recursive: true });
                await row.screenshot({
                    path: path.join(shots, `${width}-${title.toLowerCase().replaceAll(" ", "-")}.png`),
                });
            }
        }
        await context.close();
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`Chat row missions: ${passed}/${passed + failed} checks passed`);
if (failed && process.argv.includes("--strict")) process.exit(1);
