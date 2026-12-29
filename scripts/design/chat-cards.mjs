/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const args = process.argv.slice(2);
const proto = args.includes("--proto") ? args[args.indexOf("--proto") + 1] : null;
const referencePath = "design/chat-cards-reference.json";
const reference = proto ? {} : JSON.parse(fs.readFileSync(referencePath, "utf8"));
const { server, base } = await serve();
const browser = await chromium.launch();
const shots = ".superpowers/shots";
fs.mkdirSync(shots, { recursive: true });

// The generic ask drawing is also the visual reference for prompts and room requests;
// the item embed is shared by all four item kinds. Compare chrome, not fixture content.
const cases = [
    ["permission", ".mj_PromptCard_permission:not(.mj_AskCard_settled)", 3],
    ["prompt", ".mj_AskCard:not(.mj_PromptCard_permission, .mj_PromptCard_chat)", 3],
    ["question", '.mj_ItemEmbed:has-text("Review example question")', 0],
    ["decision", '.mj_ItemEmbed:has-text("Review example decision")', 0],
    ["notice", '.mj_ItemEmbed:has-text("Review example notice")', 0],
    ["task", '.mj_ItemEmbed:has-text("Review example task")', 0],
    ["handover", ".mj_ItemEmbed_handover", 0],
    ["settled", ".mj_PromptCard_permission.mj_AskCard_settled", -1],
];

async function measure(card, isProto, item, handover = false, settled = false) {
    return card.evaluate(
        (el, { isProto, item, handover, settled }) => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            const ctx = canvas.getContext("2d");
            const color = (css) => {
                ctx.clearRect(0, 0, 1, 1);
                ctx.fillStyle = css;
                ctx.fillRect(0, 0, 1, 1);
                return [...ctx.getImageData(0, 0, 1, 1).data];
            };
            if (settled) {
                const style = getComputedStyle(el);
                const icon = el.querySelector(isProto ? "svg" : ".mj_PromptResolved svg");
                return {
                    row: {
                        paddingLeft: parseFloat(style.paddingLeft),
                        paddingTop: parseFloat(style.paddingTop),
                        columnGap: parseFloat(style.columnGap),
                        fontSize: parseFloat(style.fontSize),
                        lineHeight: parseFloat(style.lineHeight),
                        color: color(getComputedStyle(isProto ? el : el.querySelector(".mj_PromptQuestion")).color),
                    },
                    icon: { width: icon.getBoundingClientRect().width, height: icon.getBoundingClientRect().height },
                };
            }
            const head = el.querySelector(
                isProto ? (handover ? ".cet" : ".ch2") : item ? ".mj_TrackerCard_row" : ".mj_PromptHeader",
            );
            const title = head.querySelector(
                isProto ? (handover ? ".ck" : "b") : item ? ".mj_TrackerCard_num" : ".mj_PromptLabel",
            );
            const icon =
                isProto || item ? head.querySelector("svg") : el.querySelector(".mj_PromptBody .mj_PromptGlyph");
            const body = el.querySelector(
                isProto ? (handover ? ".ceb" : ".cb2") : item ? ".mj_TrackerCard_title" : ".mj_PromptBody",
            );
            const button = item
                ? null
                : el.querySelector(isProto ? ".b" : ".mj_PromptOptions button.mj_PromptOption_affirmative");
            const status = handover
                ? null
                : head.querySelector(isProto ? ".tag" : ".mj_CardNeedsYou, .mj_TrackerStatusPill");
            const read = (node, props) => {
                const styles = getComputedStyle(node);
                return Object.fromEntries(
                    props.map((prop) => [
                        prop,
                        /Color$|^color$/.test(prop) ? color(styles[prop]) : parseFloat(styles[prop]),
                    ]),
                );
            };
            return {
                card: read(el, ["borderRadius", "paddingLeft", "backgroundColor", "borderTopColor"]),
                header: read(head, ["paddingLeft", "paddingTop", "columnGap", "backgroundColor"]),
                title: read(title, ["fontSize", "fontWeight", "lineHeight", "color"]),
                icon: {
                    width: icon.getBoundingClientRect().width,
                    height: icon.getBoundingClientRect().height,
                    ...(!item ? { color: color(getComputedStyle(icon).color) } : {}),
                },
                ...(status ? { status: read(status, ["fontSize", "fontWeight", "lineHeight", "color"]) } : {}),
                body: read(body, ["paddingLeft", "paddingTop"]),
                ...(button
                    ? {
                          button: read(button, [
                              "fontSize",
                              "fontWeight",
                              "lineHeight",
                              "borderRadius",
                              "paddingLeft",
                              "backgroundColor",
                              "color",
                          ]),
                      }
                    : {}),
            };
        },
        { isProto, item, handover, settled },
    );
}

// Quiet event fixtures share the prototype system-line chrome, with error colors for failures.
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
const taggedFailures = { routine: 42, spawn: 43 };
const errors = new Set([
    "missed",
    "noCoordinator",
    "failedRoutine",
    "failedSpawn",
    "exitError",
    "deliveryError",
    "resumeError",
]);
let failures = 0;
async function checkQuiet(name, platform, viewport, theme) {
    const { context, page } = await openPage(browser, {
        viewport,
        theme,
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?screen=chats&quiet=1&look.shell=new&look.chats=new&platform=${platform}&theme=${theme}`,
    });
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    // The compact system-line geometry and card actions are checked in system-lines.mjs.
    // This broader inventory still guards every supported notice kind and failure tone.
    await page.locator(".mj_ChatView_messageList").waitFor();
    await page.locator(".mj_SystemGroup").evaluateAll((groups) => groups.forEach((group) => (group.open = true)));
    for (const [key, seq] of Object.entries(sections)) {
        const row = page
            .locator(`[data-event-id="${seq}"] :is(.mj_TrackerMissionNotice,.mj_SystemNotice,.mj_QuietLine)`)
            .first();
        if (!(await row.count()) || !(await row.isVisible())) {
            console.log(name, key, "missing");
            failures++;
            continue;
        }
        const actual = await row.evaluate((el) => {
            const probe = document.createElement("span");
            probe.style.color = "var(--matron-status-failed)";
            el.append(probe);
            const failed = getComputedStyle(el).color === getComputedStyle(probe).color;
            probe.remove();
            return { font: parseFloat(getComputedStyle(el).fontSize), failed };
        });
        if (actual.font !== 12 || actual.failed !== errors.has(key)) {
            console.log(name, key, actual);
            failures++;
        }
    }
    // The unseen-updates nudge (fixture seq 29) is left out of the timeline in every mode.
    if (await page.locator('[data-event-id="29"]').count()) {
        console.log(name, "unseen nudge shown");
        failures++;
    }
    for (const [seq, label] of [
        [14, "Ran scheduled task · Daily check"],
        [15, "Scheduled task waiting · Daily check"],
    ]) {
        if (!(await page.locator(`[data-event-id="${seq}"]`).getByText(label, { exact: true }).isVisible())) {
            console.log(name, "missing scheduled task line", seq);
            failures++;
        }
    }
    if (!(await page.getByText("Sending 2 queued messages", { exact: true }).isVisible())) failures++;
    for (const seq of [2, 41]) {
        if (await page.locator(`[data-event-id="${seq}"]`).count()) {
            console.log(name, "hidden event visible", seq);
            failures++;
        }
    }
    await context.close();
}

// Quiet keeps background failures in the disclosure and leaves answers and live activity visible.
async function openMode(mode, query) {
    const { context, page } = await openPage(browser, {
        viewport: { width: 390, height: 844 },
        theme: "light",
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?screen=chats&look.shell=new&look.chats=new&platform=iphone&theme=light&mode=${mode}&${query}`,
    });
    await page.locator(".mj_ChatView_messageList").waitFor();
    await page.waitForTimeout(300);
    return { context, page };
}
async function checkQuietMode() {
    const notices = await openMode("quiet", "quiet=1");
    try {
        const list = notices.page.locator(".mj_ChatView_messageList");
        const foldLines = list.locator(".mj_QuietFoldLine");
        const folded = await foldLines.evaluateAll((lines) => lines.map((line) => Number(line.dataset.eventId)));
        const failuresInFold = Object.values(taggedFailures);
        const inlineFailures = [...errors].map((key) => sections[key]);
        const hidden = [
            sections.rename,
            sections.handoff,
            sections.routineNotice,
            sections.alert,
            27, // Legacy sending notice
            sections.queueNotice,
            sections.slowTool,
        ];
        const inline = await list
            .locator(".mj_EventTile[data-event-id]")
            .evaluateAll((rows) => rows.map((row) => Number(row.dataset.eventId)));
        const inlineNotices = await list.locator(".mj_QuietLine, .mj_SystemNotice, .mj_TrackerMissionNotice").count();
        const failedRows = await list
            .locator(".mj_EventTile[data-event-id] .mj_QuietLine_failed")
            .evaluateAll((rows) => rows.map((row) => Number(row.closest(".mj_EventTile").dataset.eventId)));
        if (
            inlineNotices !== inlineFailures.length ||
            failuresInFold.some((seq) => !folded.includes(seq)) ||
            inlineFailures.some((seq) => !failedRows.includes(seq)) ||
            hidden.some((seq) => folded.includes(seq) || inline.includes(seq))
        ) {
            console.log("quiet mode", "unexpected notice placement", { inlineNotices, folded, inline });
            failures++;
        }
        if ((await list.locator(":scope > .mj_DateDivider").count()) > 1) {
            console.log("quiet mode", "day dividers left with nothing under them");
            failures++;
        }
    } finally {
        await notices.context.close();
    }
    const { context, page } = await openMode("quiet", "eventRows=live");
    const steps = await page.locator(".mj_ToolCard, .mj_TurnCard, .mj_SystemGroup").count();
    if (steps) {
        console.log("quiet mode working", "still shows", steps, "step or system rows");
        failures++;
    }
    if (!(await page.locator(".mj_ChatView_messageList .mj_EventTile").first().isVisible())) {
        console.log("quiet mode working", "answer missing");
        failures++;
    }
    if (!(await page.locator('[data-spec="chat.activity"]').isVisible())) {
        console.log("quiet mode working", "working pill missing");
        failures++;
    }
    await context.close();
}

async function checkQuietFoldSpacing() {
    const { context, page } = await openMode("quiet", "chat=c-coord&coordinatorQuiet=spacing");
    try {
        const folds = page.locator(".mj_QuietFold");
        const mixedFold = folds.filter({ hasText: "Session was idle, auto-resuming." });
        await mixedFold.locator("summary").click();
        const previews = mixedFold.locator(".mj_QuietFoldPreview");
        for (const label of [
            "Routine briefing: no open decisions.",
            "Session was idle, auto-resuming.",
            "#7 Upstream bridge",
            "Memory saved: Release checklist",
        ]) {
            await previews.and(page.getByText(label, { exact: true })).waitFor();
        }
        const foldLines = folds.locator(".mj_QuietFoldLine");
        const alignmentIssues = await folds.evaluateAll((groups) =>
            groups.flatMap((group) => {
                group.open = true;
                let textColumn;
                let previousTop;
                let firstPitch;
                return [...group.querySelectorAll(".mj_QuietFoldLine")].flatMap((line) => {
                    const head = line.querySelector(".mj_QuietFoldHead");
                    const time = head?.querySelector("time");
                    const icon = head?.querySelector('[aria-hidden="true"]');
                    const preview = head?.querySelector(".mj_QuietFoldPreview");
                    if (!time || !icon || !preview) return [line.dataset.eventId];
                    const text = preview.getBoundingClientRect();
                    if (!text.height) return [line.dataset.eventId];
                    textColumn ??= text.left;
                    const baseline = (cell) => {
                        const marker = document.createElement("span");
                        marker.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
                        cell.append(marker);
                        const y = marker.getBoundingClientRect().top;
                        marker.remove();
                        return y;
                    };
                    const textBaseline = baseline(preview);
                    const iconRect = icon.getBoundingClientRect();
                    const aligned =
                        time.getBoundingClientRect().right <= iconRect.left &&
                        iconRect.right <= text.left &&
                        Math.abs(baseline(time) - textBaseline) <= 1 &&
                        Math.abs(baseline(icon) - textBaseline) <= 1 &&
                        Math.abs(text.left - textColumn) <= 1;
                    const { top, height } = head.getBoundingClientRect();
                    const pitch = previousTop === undefined ? undefined : top - previousTop;
                    firstPitch ??= pitch;
                    previousTop = top;
                    const evenPitch =
                        pitch === undefined || (pitch >= 24 && pitch <= 28 && Math.abs(pitch - firstPitch) <= 2);
                    const area = getComputedStyle(head, "::after");
                    const hitHeight = height - parseFloat(area.top) - parseFloat(area.bottom);
                    const tapTarget =
                        head.tagName !== "BUTTON" ||
                        (head.hasAttribute("aria-expanded") && area.content !== "none" && hitHeight >= 44);
                    return aligned && evenPitch && tapTarget
                        ? []
                        : [{ id: line.dataset.eventId, aligned, pitch, hitHeight }];
                });
            }),
        );
        if (!(await foldLines.count()) || alignmentIssues.length) {
            console.log(
                "quiet mode at 390px",
                "entries with misaligned columns, uneven pitch or small tap targets",
                alignmentIssues,
            );
            failures++;
        }

        const button = foldLines.locator("button.mj_QuietFoldEntry").first();
        if (!(await button.count())) {
            console.log("quiet mode at 390px", "expandable entry button missing");
            failures++;
        } else {
            await button.scrollIntoViewIfNeeded();
            const row = await button.boundingBox();
            // Tap just outside the visible row, inside its extended hit area.
            await page.mouse.click(row.x + row.width / 2, row.y - 3);
            const expanded = await button.evaluate((head) => {
                const preview = head.querySelector(".mj_QuietFoldPreview").getBoundingClientRect();
                const full = head.nextElementSibling.getBoundingClientRect();
                return (
                    head.getAttribute("aria-expanded") === "true" &&
                    full.height > 0 &&
                    full.top >= head.getBoundingClientRect().bottom &&
                    Math.abs(full.left - preview.left) <= 1
                );
            });
            if (!expanded) {
                console.log("quiet mode at 390px", "expanded text is missing or outside the preview column");
                failures++;
            }
        }
    } finally {
        await context.close();
    }
}

async function checkQuietAnswer() {
    const { context, page } = await openMode("quiet", "chat=c-coord&coordinatorQuiet=answers");
    try {
        const answer = page.getByRole("link", { name: "release checklist", exact: true });
        await answer.waitFor();
        const row = page.locator('[data-event-id="4"]', { has: answer });
        assert.equal(await row.locator(".mj_SenderName_displayName").innerText(), "Coordinator");
        const summaries = page.locator(".mj_ChatView_messageList .mj_QuietFold > summary");
        assert.equal(await summaries.count(), 2);
        assert.match(await summaries.first().innerText(), /1 background event: 1 room message/);
        assert.match(await summaries.last().innerText(), /2 background events: 1 notice, 1 reply/);
        const [before, message, after] = await Promise.all(
            [summaries.first(), row, summaries.last()].map(async (element) => (await element.boundingBox()).y),
        );
        assert.ok(before < message && message < after);
    } finally {
        await context.close();
    }
}

try {
    await checkQuietMode();
    await checkQuietFoldSpacing();
    await checkQuietAnswer();
    for (const [platform, width, height, dev] of [
        ["web", 1280, 860, "web"],
        ["iphone", 390, 844, "phone"],
    ]) {
        for (const theme of ["light", "dark"]) {
            const key = platform + "-" + theme;
            const { context, page } = await openPage(browser, {
                viewport: { width, height },
                theme,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&parts=cards&platform=${platform}&theme=${theme}&look.chats=new&look.shell=new`,
            });
            const pp = proto ? await browser.newPage({ viewport: { width, height } }) : null;
            if (pp) {
                await pp.goto(
                    pathToFileURL(proto).href +
                        `#screen=convos&dev=${dev}&theme=${theme}&capfreeze=1&nofit=1&chrome=0&chat=ch7`,
                );
                await pp.evaluate(() => {
                    S.pv = "chat";
                    render();
                });
                await pp.locator(".crd").first().waitFor();
                // The later rendered feed omits the handover example. Render the prototype's
                // existing coordinator card factory in its actual themed timeline.
                await pp.evaluate(() => {
                    const host = document.querySelector(".crd").parentElement;
                    host.insertAdjacentHTML(
                        "beforeend",
                        ceCard({
                            ic: I("flag", 14),
                            t: "Handover offer",
                            s: "item · from alice",
                            b: "<b>Review the example handover</b>",
                            a: BT("Accept", "Decline", "~Open item"),
                        }),
                    );
                });
                await pp.evaluate(() => {
                    S.askDone = "Allowed";
                    document.querySelector(".crd").parentElement.insertAdjacentHTML("beforeend", askCard());
                    S.askDone = null;
                });
                reference[key] = {};
            }
            for (const [name, selector, example, nth = 0] of cases) {
                const item = example === 0;
                const card = page.locator(selector).nth(nth);
                await card.waitFor();
                const handover = name === "handover";
                const settled = name === "settled";
                const actual = await measure(card, false, item, handover, settled);
                if (pp)
                    reference[key][name] = await measure(
                        settled
                            ? pp.locator(".cline").last()
                            : handover
                              ? pp.locator(".ce").last()
                              : pp.locator(".crd").nth(example),
                        true,
                        item,
                        handover,
                        settled,
                    );
                const expected = reference[key][name];
                for (const [part, values] of Object.entries(expected)) {
                    for (const [prop, value] of Object.entries(values)) {
                        const got = actual[part]?.[prop];
                        const diff = Array.isArray(value)
                            ? Math.max(...value.map((v, i) => Math.abs(v - got?.[i])))
                            : Math.abs(value - got);
                        const tolerance = Array.isArray(value) ? 4 : prop === "fontWeight" ? 0 : 1;
                        if (!Number.isFinite(diff) || diff > tolerance) {
                            console.log(key, name, part, prop, JSON.stringify(got), "expected", JSON.stringify(value));
                            failures++;
                        }
                    }
                }
                if (theme === "light") {
                    await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
                    await card.screenshot({ path: `${shots}/card-${key}-${name}.png` });
                }
            }
            await pp?.close();
            await context.close();
            await checkQuiet(key, platform, { width, height }, theme);
        }
    }
    if (proto && args.includes("--write")) fs.writeFileSync(referencePath, JSON.stringify(reference, null, 2) + "\n");
    console.log(`Chat cards: ${failures} differences`);
    if (failures && args.includes("--strict")) process.exitCode = 1;
} finally {
    await browser.close();
    server.close();
}
