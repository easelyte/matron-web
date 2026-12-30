/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";
import { markProblems, measureBrief, ROLES } from "./mission-page.mjs";

const HOST = '.mn_ProjectHost[data-layout="brief"]';
export function serveSuggestions(page) {
    return page.route("**/projects/*/suggestions?limit=3", (route) =>
        route.fulfill({
            json: {
                items: [
                    {
                        id: "keyboard",
                        mission_id: "docs-0",
                        title: "Check keyboard navigation",
                        body: "Try every control with Tab.",
                    },
                    {
                        id: "preview",
                        mission_id: "docs-0",
                        title: "Review the mobile layout",
                        body: "Check wrapping in the search bar.",
                    },
                    {
                        id: "empty",
                        mission_id: "docs-0",
                        title: "Try an empty search",
                        body: "Make the next step clear.",
                    },
                ],
            },
        }),
    );
}

export const ELEMENTS = [
    ["title", ".mn_PageTitle"],
    ["lead", ".mn_PjGoal"],
    ["lead", ".mn_PjStatus .mn_BriefLead_big p"],
    ["heading", ".mn_BriefH_title"],
    ["body", ".mn_BriefLead_para p, .mn_PjNext p"],
    ["item", ".mn_DoneRow_title, .mn_DecList_title, .mn_PjFileName, .mn_WaitAsk_q"],
    ["meta", ".mn_PjByline, .mn_BriefH_note, .mn_PjNowText .mn_BriefEmpty, .mn_DecList_meta"],
    ["meta", ".mn_WaitAsk_from, .mn_WaitAsk_rec, .mn_DonePr, .mn_BriefFoot_pill, .mn_PjDone small"],
    ["mark", ".mn_PjDone .mn_BriefMore, .mn_WaitAsk_reply"],
];

export const GAPS = [
    ["head to goal", ".mn_PageHead", ".mn_PjGoal", 12, 12],
    ["goal to status", ".mn_PjGoal", ".mn_PjStatus", 12, 12],
    ["status heading to lead", ".mn_PjStatus .mn_BriefH", ".mn_PjStatus .mn_BriefLead_big", 6, 6],
    ["lead to paragraph", ".mn_PjStatus .mn_BriefLead_big", ".mn_BriefLead_para", 6, 6],
    ["status to byline", ".mn_BriefLead_para", ".mn_PjByline", 6, 6],
    ["status to lanes", ".mn_PjStatus", ".mn_PjLanes", 20, 24],
    ["waiting to Now", ".mn_PjWaiting", ".mn_PjNow", 20, null],
    ["Now to Next", ".mn_PjNow", ".mn_PjNext", 20, null],
    ["lanes to Done", ".mn_PjLanes", ".mn_PjDone", 20, 24],
    ["Done to Decisions", ".mn_PjDone", ".mn_PjDecisions", 20, 24],
    ["Decisions to footer", ".mn_PjDecisions", ".mn_BriefFoot", 20, 24],
    ["heading to section content", ".mn_BriefH", ".mn_BriefH + *", 6, 6, ".mn_BriefSection"],
    ["question to pick", ".mn_WaitAsk_q", ".mn_WaitAsk_rec", 6, 6, ".mn_WaitAsk"],
    ["pick to answers", ".mn_WaitAsk_rec", ".mn_WaitAsk_acts", 6, 6, ".mn_WaitAsk"],
    ["ask to ask", ".mn_WaitAsk", ".mn_WaitAsk", 10, 10, ".mn_WaitCard"],
    ["Now row to row", ".mn_PjNow li", ".mn_PjNow li", 10, 10, ".mn_PjNow"],
    ["Now title to activity", ".mn_PjNowText .mn_DoneRow_title", ".mn_PjNowText .mn_BriefEmpty", 4, 4, ".mn_PjNowText"],
    ["Done row to row", ".mn_PjDoneRows li", ".mn_PjDoneRows li", 16, 16, ".mn_PjDoneRows"],
];

export function problems(
    platform,
    { roles, gaps, leadOutside, cards, waitFlat, overflow, columns, sideBySide, stacked, laneGap },
) {
    const out = [];
    const near = (value, expected) => value !== null && Math.abs(value - expected) <= 0.5;
    for (const [role, selector, actual] of roles) {
        const expected = ROLES[role];
        if (!actual || actual.some((value, i) => !near(value, expected[i])))
            out.push(`${selector}: got ${actual}, expected ${expected}`);
    }
    for (const [name, gap] of gaps) {
        const expected = GAPS.find(([label]) => label === name)[platform === "phone" ? 3 : 4];
        if (expected !== null && !near(gap, expected)) out.push(`${name}: got ${gap}px, expected ${expected}px`);
    }
    for (const text of leadOutside) out.push(`lead role outside the goal or lead: ${text}`);
    for (const card of cards) out.push(`surface card besides Waiting on you: ${card}`);
    if (waitFlat) out.push("Waiting on you must be a surface card");
    if (overflow) out.push("project brief overflows horizontally");
    if (platform === "phone") {
        if (columns !== 1 || !stacked) out.push("lanes must stack in reading order on a phone");
    } else if (columns !== 3 || !sideBySide || !near(laneGap, 16)) {
        out.push("wide lanes must be level, in reading order, with widths 1.25:1:1 and gaps of 16px");
    }
    return out;
}

async function measure(page) {
    const common = await measureBrief(page, ELEMENTS, GAPS, HOST);
    const layout = await page.locator(HOST).evaluate((host) => {
        const lanes = host.querySelector(".mn_PjLanes");
        const rects = [...lanes.children].map((el) => el.getBoundingClientRect());
        const [wait, now, next] = rects;
        const css = getComputedStyle(lanes);
        const box = host.querySelector(".mn_Page");
        const near = (a, b) => Math.abs(a - b) <= 0.5;
        return {
            overflow: box.scrollWidth > box.clientWidth + 1 || host.scrollWidth > host.clientWidth + 1,
            columns: css.gridTemplateColumns.split(" ").length,
            laneGap: parseFloat(css.columnGap),
            stacked:
                rects.length === 3 &&
                now.top >= wait.bottom &&
                next.top >= now.bottom &&
                near(wait.left, now.left) &&
                near(now.left, next.left),
            sideBySide:
                rects.length === 3 &&
                now.left >= wait.right &&
                next.left >= now.right &&
                near(wait.top, now.top) &&
                near(now.top, next.top) &&
                near(wait.width, now.width * 1.25) &&
                near(now.width, next.width),
        };
    });
    return { ...common, ...layout };
}

async function main() {
    ensureDesign();
    const { server, base } = await serve();
    const browser = await chromium.launch();
    let found = 0;
    try {
        for (const [platform, width, height] of [
            ["phone", 390, 844],
            ["desktop", 1440, 900],
        ]) {
            for (const theme of ["light", "dark"]) {
                const url = `${base}/?screen=project&pbrief=1&facts=agent&look.shell=new&look.projects=new&platform=${platform === "phone" ? "iphone" : "web"}&theme=${theme}&psuggestions=1`;
                const { context, page, errors } = await openPage(browser, {
                    viewport: { width, height },
                    theme,
                    now: "2026-06-10T10:42:00Z",
                    url,
                    prepare: serveSuggestions,
                });
                try {
                    const host = page.locator(HOST);
                    await host.locator(".mn_PjSuggestions li").last().waitFor();
                    await page.waitForLoadState("networkidle");
                    const list = [...problems(platform, await measure(page)), ...errors];
                    list.push(...(await markProblems(page, ".mn_PjStatus .mn_BriefMarks", "At risk", "Due Jun 15")));
                    const nowWithoutWords = await host.locator(".mn_PjNow [data-health]").evaluateAll(
                        (rows) =>
                            rows.length === 0 ||
                            rows.some((row) => {
                                const word = { on: "On track", risk: "At risk", off: "Off track" }[row.dataset.health];
                                return !row.querySelector(".mn_BriefHealth_dot") || !row.textContent.includes(word);
                            }),
                    );
                    if (nowWithoutWords) list.push("Now health dots must have their health words");
                    // Exercise overflow with a title, link and code longer than the phone.
                    if (platform === "phone") {
                        await page.goto(`${url}&projectState=long-title`);
                        await host.locator(".mn_BriefLead_big a").waitFor();
                        await host.locator(".mn_PjSuggestions li").last().waitFor();
                        if ((await measure(page)).overflow)
                            list.push("long title or status causes horizontal scrolling");
                        const title = await host.getByRole("heading", { level: 1 }).evaluate((el) => {
                            const { whiteSpace, textOverflow, overflowX, lineHeight, paddingTop, paddingBottom } =
                                getComputedStyle(el);
                            return {
                                length: el.textContent.length,
                                whiteSpace,
                                textOverflow,
                                overflowX,
                                lines:
                                    (el.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom)) /
                                    parseFloat(lineHeight),
                                width: el.clientWidth,
                                textWidth: el.scrollWidth,
                            };
                        });
                        if (
                            title.length !== 200 ||
                            title.whiteSpace !== "nowrap" ||
                            title.textOverflow !== "ellipsis" ||
                            title.overflowX !== "hidden" ||
                            !(Math.abs(title.lines - 1) <= 0.1) ||
                            title.width === 0 ||
                            title.textWidth <= title.width
                        )
                            list.push(`200-character title does not ellipsize on one line (${JSON.stringify(title)})`);
                        const actions = host.getByRole("button", { name: "Project actions" });
                        const box = await actions.boundingBox();
                        if (!box || box.x < 0 || box.y < 0 || box.x + box.width > width || box.y + box.height > height)
                            list.push("Project actions is clipped on the phone");
                        await actions.click({ timeout: 2000 });
                        await page.getByRole("menu").waitFor({ timeout: 2000 });
                    }
                    found += list.length;
                    console.log(`${list.length ? "FAIL" : "ok  "} ${platform} ${width} ${theme}`);
                    for (const line of list) console.log(`       ${line}`);
                } finally {
                    await context.close();
                }
            }
        }
    } finally {
        await browser.close();
        server.close();
    }
    console.log(`Project page: ${found} findings`);
    if (process.argv.includes("--strict") && found) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
