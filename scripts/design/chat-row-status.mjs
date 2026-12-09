/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The count is a sibling control, aligned to the last text line, without taking
// space from the status line. Exercise the real minimum split width as well as
// the default and the phone (WebKit).
import { chromium, webkit } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const desktop = await chromium.launch();
const phone = await webkit.launch();
const failures = [];
let passed = 0;
const near = (a, b, tolerance = 2) => Math.abs(a - b) <= tolerance;
const modes = [
    ["narrow", 1440, 280],
    ["default", 1440, 435],
    ["phone", 390, 390],
];

// Measured on fork main with the same fixtures, browser and frozen clock.
// The wrapped titles are intentionally taller; the reference is the same in both themes.
const fixtures = [
    ["Pinned review", "Waiting for you", true],
    ["Parent chat", "Running", true],
    ["Next chat", "Waiting for you", false],
    ["Third chat", "Waiting for you", false],
    ["Fourth chat", "Waiting for you", false],
    ["Done helpers", "Done", true],
    ["Long metadata", "Running", false],
    ["Long metadata with helpers", "Running", true],
    ["Review workspace", "Running", true],
    ["No preview", "Done", true],
    ["No text", "Waiting for you", true],
    ["Documentation implementation compatibility configuration", "Waiting for you", true],
];

try {
    for (const [mode, width, listWidth] of modes) {
        for (const theme of ["light", "dark"]) {
            const { page, context, errors } = await openPage(mode === "phone" ? phone : desktop, {
                viewport: { width, height: 1200 },
                theme,
                installed: true,
                device: mode === "phone" ? { hasTouch: true } : undefined,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: base + "/?screen=chats&list=1&look.shell=new&look.chats=new&sidebarSubagents=1&theme=" + theme,
            });
            const check = (ok, label) => {
                if (ok) passed++;
                else failures.push(mode + " " + theme + ": " + label);
            };
            try {
                await page.locator(".mn_ChatRow").first().waitFor();
                if (mode === "narrow") {
                    const handle = await page.locator('.mj_ResizeHandle[data-id="lp-resizer"]').boundingBox();
                    await page.mouse.move(handle.x + handle.width / 2, handle.y + 30);
                    await page.mouse.down();
                    await page.mouse.move(handle.x - 500, handle.y + 30);
                    await page.mouse.up();
                }
                check(
                    near((await page.locator(".mj_ConversationListPanel").boundingBox()).width, listWidth, 1),
                    "actual list width",
                );
                for (const [name, state, hasSubs] of fixtures) {
                    const row = page.getByRole("button", { name: new RegExp("^Open chat " + name + ",") });
                    if ((await row.count()) !== 1) {
                        check(false, name + ": row exists");
                        continue;
                    }
                    // A row may be below the fold; force actual layout rather than its
                    // content-visibility placeholder.
                    await row.scrollIntoViewIfNeeded();
                    const actual = await row.evaluate((el) => {
                        const get = (suffix) => el.querySelector(".mn_ChatRow_" + suffix);
                        const bounds = (node) => {
                            if (!node) return null;
                            const r = node.getBoundingClientRect();
                            return {
                                left: r.left,
                                right: r.right,
                                center: r.y + r.height / 2,
                                height: r.height,
                                width: r.width,
                            };
                        };
                        const meta = get("meta");
                        const dot = meta.firstElementChild;
                        const dotStyle = getComputedStyle(dot);
                        const box = get("box");
                        const agent = get("agent");
                        const badges = get("badges");
                        const sub = el.parentElement.querySelector(".mn_ChatRow_subs_button");
                        const last = get("preview") || meta;
                        const lastStyle = getComputedStyle(last);
                        const color = (token) => {
                            const probe = document.createElement("span");
                            probe.style.cssText = "display:none;color:var(" + token + ")";
                            el.append(probe);
                            const value = getComputedStyle(probe).color;
                            probe.remove();
                            return value;
                        };
                        const boxLabel = box.querySelector("span") || box;
                        return {
                            height: el.getBoundingClientRect().height,
                            rowTop: el.getBoundingClientRect().top,
                            titleLines:
                                get("title").getBoundingClientRect().height /
                                parseFloat(getComputedStyle(get("title")).lineHeight),
                            meta: meta.textContent,
                            dot: {
                                first: dot.classList.contains("mn_ChatRow_state"),
                                role: dot.getAttribute("role"),
                                label: dot.getAttribute("aria-label"),
                                title: dot.title,
                                text: dot.textContent,
                                size: [dotStyle.width, dotStyle.height],
                                radius: dotStyle.borderRadius,
                                fill: dotStyle.backgroundColor,
                                border: dotStyle.borderTopWidth,
                                borderColor: dotStyle.borderTopColor,
                                working: color("--matron-status-working"),
                                secondary: color("--matron-text-secondary"),
                                tertiary: color("--matron-text-tertiary"),
                            },
                            rowLabel: el.getAttribute("aria-label"),
                            boxDot: getComputedStyle(box, "::before").content,
                            boxWidth: boxLabel.clientWidth,
                            boxNatural: boxLabel.scrollWidth,
                            agentWidth: agent.clientWidth,
                            agentNatural: agent.scrollWidth,
                            agentStyle: [
                                getComputedStyle(agent).minWidth,
                                getComputedStyle(agent).overflow,
                                getComputedStyle(agent).textOverflow,
                            ],
                            badges: bounds(badges),
                            badgeChildren: badges ? [...badges.children].map((n) => n.className) : [],
                            time: bounds(get("time")),
                            count: bounds(sub),
                            sibling: sub?.parentElement === el.parentElement && !el.contains(sub),
                            preview: Boolean(get("preview")),
                            last: bounds(last),
                            contentRight: bounds(last).right - parseFloat(lastStyle.paddingInlineEnd),
                            pad: parseFloat(lastStyle.paddingInlineEnd),
                        };
                    });
                    const assert = (ok, label) => check(ok, name + ": " + label);
                    const noPreview = name === "No preview" || name === "No text";
                    const longTitle = name === "Documentation implementation compatibility configuration";
                    const wrapped = mode === "narrow" && name === "Long metadata with helpers";
                    const mainHeight = noPreview
                        ? 57.39
                        : longTitle
                          ? mode === "narrow"
                              ? 123.95
                              : mode === "phone"
                                ? 95.39
                                : 90.17
                          : wrapped
                            ? 90.17
                            : mode === "phone"
                              ? 75.89
                              : 73.28;
                    assert(near(actual.height, mainHeight, 0.5), `main height ${mainHeight} (got ${actual.height})`);
                    assert(actual.preview !== noPreview, "preview presence");
                    if (wrapped || longTitle)
                        assert(near(actual.titleLines, longTitle && mode === "narrow" ? 4 : 2, 0.05), "wrapped title");
                    assert(
                        actual.dot.first &&
                            actual.dot.role === "img" &&
                            actual.dot.label === state &&
                            actual.dot.title === state,
                        "first child is labelled state image with tooltip",
                    );
                    assert(!actual.dot.text && !/Running|Waiting|Done/.test(actual.meta), "no visible state word");
                    assert(actual.rowLabel.includes(", " + state + ","), "row accessible state");
                    assert(actual.boxDot === "none", "no box-colour dot");
                    assert(actual.dot.size.join() === "6px,6px" && actual.dot.radius === "50%", "6px round dot");
                    const expectedFill = state === "Running" ? actual.dot.working : actual.dot.tertiary;
                    assert(
                        state === "Waiting for you"
                            ? actual.dot.fill === "rgba(0, 0, 0, 0)" &&
                                  actual.dot.border === "1px" &&
                                  actual.dot.borderColor === actual.dot.secondary
                            : actual.dot.fill === expectedFill && actual.dot.border === "0px",
                        "state shape and token colour",
                    );
                    assert(
                        actual.badgeChildren.every((cls) => /^mn_ChatRow_(new|needs|unreadCount|unreadDot)$/.test(cls)),
                        "badges contain no sub-agent placeholder",
                    );
                    if (
                        [
                            "Parent chat",
                            "Next chat",
                            "Done helpers",
                            "Long metadata",
                            "Long metadata with helpers",
                            "Review workspace",
                            "No text",
                            "Documentation implementation compatibility configuration",
                        ].includes(name)
                    ) {
                        assert(
                            actual.badges && near(actual.badges.center - actual.rowTop, 38.39, 0.5),
                            "badge line baseline unchanged",
                        );
                        assert(
                            actual.badges && near(actual.badges.right, actual.time.right),
                            "badges remain right aligned",
                        );
                    }
                    if (name === "Parent chat") {
                        assert(
                            actual.badgeChildren.join() === "mn_ChatRow_needs,mn_ChatRow_unreadCount",
                            "needs-you and unread badges",
                        );
                    }
                    if (name === "Done helpers") {
                        assert(actual.badgeChildren.join() === "mn_ChatRow_new", "new badge stays on badge line");
                    }
                    assert(Boolean(actual.count) === hasSubs, "count presence");
                    if (hasSubs && actual.count) {
                        assert(actual.sibling, "separate sibling button");
                        assert(near(actual.count.center, actual.last.center), "vertical centre on last line");
                        // A preview-less row with actual badges has both on the final line.
                        // Keep those badges in place and put the count immediately before them.
                        if (name === "No text") {
                            assert(actual.count.right <= actual.badges.left, "count does not cover badges");
                        } else {
                            assert(
                                near(actual.count.right, (actual.badges || actual.time).right),
                                "right edge aligned to badges/time",
                            );
                        }
                        assert(
                            actual.contentRight <= actual.count.left + 1 && actual.pad > 0,
                            "text stops before count",
                        );
                    } else if (!hasSubs) {
                        assert(actual.pad === 0, "no reservation without count");
                    }
                    if (name.startsWith("Long metadata") || name === "Review workspace") {
                        assert(actual.agentStyle.join() === "0px,hidden,ellipsis", "agent can ellipsize");
                        assert(
                            actual.boxWidth >= actual.boxNatural || actual.agentWidth <= 1,
                            "box only yields after agent",
                        );
                        if (mode === "default" && name === "Review workspace") {
                            assert(actual.boxWidth >= actual.boxNatural, "long box fully visible at default");
                            assert(actual.agentWidth < actual.agentNatural, "agent yields before long box");
                        }
                        console.log(
                            `${mode} ${theme} ${name}: box ${actual.boxWidth}/${actual.boxNatural}px, agent ${actual.agentWidth}/${actual.agentNatural}px`,
                        );
                    }
                }
                check(!errors.length, "no page errors");
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await Promise.all([desktop.close(), phone.close()]);
    server.close();
}
console.log(`Chat row status: ${passed}/${passed + failures.length} checks passed`);
for (const failure of failures) console.log("FAIL " + failure);
if (failures.length && process.argv.includes("--strict")) process.exitCode = 1;
