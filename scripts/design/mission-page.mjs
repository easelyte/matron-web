/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The mission brief against the approved prototype's numbers,
 * at 1440 and 390: each type role's size, weight and line height, and the gaps between the parts.
 * The prototype sets every role at line height 1.4: title 16/600 (the bar title), lead 15/500,
 * section heading 15/600, body 13/400, meta 12. The head, the lead and its lines sit 12 and 6
 * apart; a section heading has 24 above it (20 on a phone) and 6 below it. Timeline rows sit 16
 * apart, a row's title 4 above its sub-line, and the date column fits "Today 10:26 AM" and
 * "Yesterday". The lead role is used for the lead only. The Waiting card is the page's one
 * surface card: its asks 6 between their lines and 10 apart, then the pill footer 24 below the
 * sections (20 on a phone).
 *
 *   node scripts/design/mission-page.mjs [--strict]
 *
 * --strict exits 1 on any finding (CI runs it so).
 */

import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

/** Expected [size, weight, line height] per role, the same on both platforms. */
export const ROLES = {
    title: [16, 600, 22.4],
    lead: [15, 500, 21],
    heading: [15, 600, 21],
    body: [13, 400, 18.2],
    item: [13, 600, 18.2],
    meta: [12, 400, 16.8],
    mark: [12, 500, 16.8],
};

/** Role per element, as a selector inside the page. Each must match at least one visible element. */
export const ELEMENTS = [
    ["title", ".mn_PageHead .mn_PageTitle"],
    ["mark", ".mn_BriefHealth"],
    ["meta", ".mn_BriefDue"],
    ["lead", ".mn_BriefLead_big p"],
    ["body", ".mn_BriefLead_para p"],
    ["meta", ".mn_BriefNow"],
    ["heading", ".mn_BriefH_title"],
    ["meta", ".mn_BriefH_note"],
    ["meta", ".mn_DoneRow_when"],
    ["item", ".mn_DoneRow_title"],
    ["body", ".mn_DoneRow_decided"],
    ["meta", ".mn_DoneRow_sub"],
    ["meta", ".mn_DonePr"],
    ["item", ".mn_WaitAsk_q"],
    ["meta", ".mn_WaitAsk_rec"],
    ["mark", ".mn_WaitAsk_reply"],
    ["meta", ".mn_BriefFoot_pill"],
    ["meta", ".mn_BriefFoot_close"],
];

/**
 * Expected gaps in px: [name, from (its bottom), to (the top of the next one after it), phone,
 * desktop (null: not measured there), and optionally a container both must share].
 */
export const GAPS = [
    ["head to lead", ".mn_PageHead", ".mn_BriefLead", 12, 12],
    ["lead to paragraph", ".mn_BriefLead_big", ".mn_BriefLead_para", 6, 6],
    ["paragraph to Claude now", ".mn_BriefLead_para", ".mn_BriefNow", 6, 6],
    // The Waiting card on a phone, the timeline's heading on a wide page.
    ["lead to the next section", ".mn_BriefLead", ".mn_BriefCols > .mn_BriefSection", 20, 24],
    // Side by side on a wide page.
    ["waiting to the timeline", ".mn_WaitCard", ".mn_DoneSection", 20, null],
    ["section heading to its content", ".mn_BriefH", ".mn_BriefH + *", 6, 6, ".mn_BriefSection"],
    ["timeline row to row", ".mn_DoneRow_main", ".mn_DoneRow_main", 16, 16, ".mn_DoneList"],
    ["timeline title to sub-line", ".mn_DoneRow_title", ".mn_DoneRow_sub", 4, 4, ".mn_DoneRow"],
    ["question to Claude's pick", ".mn_WaitAsk_q", ".mn_WaitAsk_rec", 6, 6, ".mn_WaitAsk"],
    ["Claude's pick to the answers", ".mn_WaitAsk_rec", ".mn_WaitAsk_acts", 6, 6, ".mn_WaitAsk"],
    ["ask to ask", ".mn_WaitAsk", ".mn_WaitAsk", 10, 10, ".mn_WaitCard"],
    ["sections to the footer", ".mn_BriefCols", ".mn_BriefFoot", 20, 24],
];

const TOLERANCE = 0.5;

/**
 * The findings for one page's measures: `roles` is [role, selector, [size, weight, line] | null],
 * `gaps` [name, gap | null], `leadOutside` the text of runs set in the lead role outside the lead.
 */
export function problems(
    platform,
    { roles, gaps, leadOutside, overflow = [], cards = [], waitFlat = false, beside = true },
) {
    const out = [];
    for (const [role, selector, got] of roles) {
        if (!got) {
            out.push(`${role} ${selector}: not on the page`);
            continue;
        }
        const want = ROLES[role];
        const names = ["size", "weight", "line height"];
        want.forEach((value, i) => {
            if (!(Math.abs(got[i] - value) <= TOLERANCE))
                out.push(`${role} ${selector}: ${names[i]} ${got[i]}, want ${value}`);
        });
    }
    for (const [name, got] of gaps) {
        const want = GAPS.find(([n]) => n === name)[platform === "phone" ? 3 : 4];
        if (want === null) continue;
        if (got === null) out.push(`gap ${name}: not on the page`);
        else if (!(Math.abs(got - want) <= TOLERANCE)) out.push(`gap ${name}: ${got}px, want ${want}`);
    }
    for (const text of leadOutside) out.push(`lead role outside the lead: "${text}"`);
    for (const text of overflow) out.push(`timeline date does not fit its column: "${text}"`);
    for (const name of cards) out.push(`surface card besides Waiting on you: ${name}`);
    if (waitFlat) out.push("Waiting on you is not drawn as a card");
    if (platform === "desktop" && !beside) out.push("Waiting on you is not beside the timeline");
    return out;
}

export async function measureBrief(page, elements, gaps, hostSelector) {
    return page.evaluate(
        ({ elements, gaps, hostSelector }) => {
            const host = document.querySelector(hostSelector);
            const visible = (el) => el.checkVisibility() && el.getBoundingClientRect().height > 0;
            const first = (selector) => [...host.querySelectorAll(selector)].find(visible) ?? null;
            const style = (el) => {
                const cs = getComputedStyle(el);
                return [parseFloat(cs.fontSize), Number(cs.fontWeight), parseFloat(cs.lineHeight)];
            };
            // Every visible match: the first one off its role stands for the selector.
            const roles = elements.map(([role, selector, want]) => {
                const all = [...host.querySelectorAll(selector)].filter(visible).map(style);
                if (!all.length) return [role, selector, null];
                const off = (got) => got.some((v, i) => !(Math.abs(v - want[i]) <= 0.5));
                return [role, selector, all.find(off) ?? all[0]];
            });
            const round = (n) => Math.round(n * 10) / 10;
            // Every visible `from` is measured to its first visible `to`; the one furthest off counts.
            const after = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
            const measured = gaps.map(([name, from, to, phone, desktop, within]) => {
                const want = window.innerWidth < 600 ? phone : desktop;
                let worst = null;
                if (want === null) return [name, null];
                for (const a of [...host.querySelectorAll(from)].filter(visible)) {
                    const scope = within ? a.closest(within) : host;
                    if (!scope) continue;
                    // The nearest one below it on screen (a narrow page reorders its sections).
                    const next = [...scope.querySelectorAll(to)].filter(
                        (el) => visible(el) && after(a, el) && !a.contains(el),
                    );
                    // Inside one container: the next one in reading order, overlapping or not.
                    // Across the page: the nearest one below (a narrow page reorders sections).
                    const b = within
                        ? next[0]
                        : next
                              .filter((el) => el.getBoundingClientRect().top > a.getBoundingClientRect().top)
                              .sort((x, y) => x.getBoundingClientRect().top - y.getBoundingClientRect().top)[0];
                    if (!b) continue;
                    const gap = round(b.getBoundingClientRect().top - a.getBoundingClientRect().bottom);
                    if (worst === null || Math.abs(gap - want) > Math.abs(worst - want)) worst = gap;
                }
                return [name, worst];
            });
            const leadOutside = [];
            for (const el of host.querySelectorAll("*")) {
                const own = [...el.childNodes]
                    .filter((n) => n.nodeType === Node.TEXT_NODE)
                    .map((n) => n.textContent)
                    .join("")
                    .trim();
                if (!own || !visible(el) || el.closest(".mn_BriefLead_big")) continue;
                const cs = getComputedStyle(el);
                if (parseFloat(cs.fontSize) === 15 && Number(cs.fontWeight) === 500) leadOutside.push(own.slice(0, 40));
            }
            const overflow = [...host.querySelectorAll(".mn_DoneRow_when")]
                .filter((el) => visible(el) && el.scrollWidth > el.clientWidth + 0.5)
                .map((el) => el.textContent);
            // A surface card: a filled, bordered, rounded box of some height that is not a control.
            const surface = (el) => {
                if (!visible(el) || el.closest("button, a, input, [role='tablist'], [role='switch']")) return false;
                const cs = getComputedStyle(el);
                const filled = cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent";
                return (
                    filled &&
                    cs.borderTopStyle !== "none" &&
                    parseFloat(cs.borderTopWidth) > 0 &&
                    parseFloat(cs.borderTopLeftRadius) >= 8 &&
                    el.getBoundingClientRect().height > 48
                );
            };
            const cards = [...host.querySelectorAll("*")]
                .filter((el) => surface(el) && !el.matches(".mn_WaitCard"))
                .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}`);
            // The Waiting card itself must be one.
            const waitFlat = [...host.querySelectorAll(".mn_WaitCard")].some((el) => !surface(el));
            // A wide page sets the card beside the timeline, their tops level.
            const wait = first(".mn_WaitCard")?.getBoundingClientRect();
            const done = first(".mn_DoneSection")?.getBoundingClientRect();
            const beside = !!wait && !!done && Math.abs(wait.top - done.top) <= 0.5 && wait.left >= done.right;
            return { roles, gaps: measured, leadOutside, overflow, cards, waitFlat, beside };
        },
        { elements: elements.map(([role, selector]) => [role, selector, ROLES[role]]), gaps, hostSelector },
    );
}

export async function markProblems(page, selector, health, due) {
    return page.locator(selector).evaluateAll(
        (marks, expected) => {
            const [mark] = marks;
            const word = mark?.querySelector(".mn_BriefHealth");
            const dot = word?.querySelector(".mn_BriefHealth_dot");
            const date = mark?.querySelector(".mn_BriefDue");
            return marks.length === 1 &&
                word?.textContent === expected.health &&
                date?.textContent === expected.due &&
                dot?.getBoundingClientRect().width > 0 &&
                [word, date].every((el) => getComputedStyle(el).fontSize === "12px")
                ? []
                : ["expected a visible dot, health word and due date in the meta role"];
        },
        { health, due },
    );
}

const PLATFORMS = [
    ["phone", 390, 844],
    ["desktop", 1440, 900],
];

async function main() {
    const strict = process.argv.includes("--strict");
    ensureDesign();
    const { server, base } = await serve();
    const browser = await chromium.launch();
    let found = 0;
    try {
        for (const [platform, width, height] of PLATFORMS) {
            const { context, page } = await openPage(browser, {
                viewport: { width, height },
                theme: "light",
                now: "2026-06-10T10:42:00Z",
                url: `${base}/?screen=mission&look.mission=new&health=on&due=2026-06-12&look.shell=new&look.projects=new&platform=${platform === "phone" ? "iphone" : "web"}&theme=light`,
            });
            try {
                await page.locator(".mn_BriefLead").waitFor();
                await page.waitForLoadState("networkidle");
                const list = problems(platform, await measureBrief(page, ELEMENTS, GAPS, ".mn_MissionHost"));
                list.push(...(await markProblems(page, ".mn_PageHead > .mn_BriefMarks", "On track", "Due Jun 12")));
                found += list.length;
                console.log(`${list.length ? "FAIL" : "ok  "} ${platform} ${width}`);
                for (const line of list) console.log(`       ${line}`);
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
        server.close();
    }
    console.log(`Mission page: ${found} findings`);
    if (strict && found) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
