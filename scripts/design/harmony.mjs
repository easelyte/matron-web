/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * A screen modelled on another screen uses its type, spacing and controls. Each pair below opens
 * both, finds the same piece in each and compares what the browser computed, so a difference in
 * the rendered screen counts however the stylesheet got there.
 *
 * To add a pair: a name, the two harness addresses and a table of pieces.
 *   [piece, selector here, selector there, options?]
 * Selectors are Playwright's, so `text=…` finds a message by its words; the first match is used.
 *   control: true   also compare the height
 *   bubble: true    compare the painted box round the text (padding, gap, radius), not the text's own
 *   above: true     also compare the space to whatever is above it
 *   within: ".bar"  also compare how far its top is below the top of what holds it
 *   only: 390       the piece exists at this width only
 *   part: "::placeholder"   read that part of the element
 *   keep: { property: "why it differs" }   the one way to let a difference stand
 *   keep: { property: ["8px", "why"] }     the same, and here it must be exactly that value
 * A selector that finds nothing fails, and so does a reason nothing needs any more.
 */
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const other = (words) => `.mj_EventTile[data-self="false"] >> text=${words}`;
const own = (words) => `.mj_EventTile[data-self="true"] >> text=${words}`;
const answer = (part) => `.mj_EventTile[data-self="false"]:has-text("Here is the plan") ${part}`;
const card = (part) => `.mj_PeopleAgentCard:has(button) ${part}`;
const question = (part) => `.mj_AskCard:has-text("Continue reviewing") ${part}`;
const QUOTED = "the words are a quote from the chat, drawn as quotes are";
const file = (self, part = "") => `.mj_EventTile[data-self="${self}"] :is(.mn_FileCard, .mj_File)${part}`;
const same = (piece, selector, options) => [piece, selector, selector, options];

const PAIRS = [
    {
        name: "people chat = chat",
        here: "peopleChat=to-harmony",
        there: "harmony=1",
        pieces: [
            same("day line", ".mj_DateDivider"),
            same("day line, words", ".mj_DateDivider_label"),
            same("name line", ".mj_SenderName", {
                control: true,
                above: true,
                keep: { padding: "there the line ends with the Copy and Quote buttons, which need the last pixel" },
            }),
            same("name", ".mj_SenderName_displayName"),
            same("avatar", ".mj_SenderName > :first-child", { control: true }),
            same("time stamp", ".mj_SenderName time"),
            same("other's message", other("Morning! I read the draft."), { bubble: true, above: true }),
            same("other's second message in a row, long", other("The launch examples sound"), {
                bubble: true,
                above: true,
            }),
            same("link in other's message", '.mj_EventTile[data-self="false"] a[href*="test/examples"]'),
            same("own message", own("Good idea."), { bubble: true, above: true }),
            same("own second message in a row, long", own("I will go through the examples"), {
                bubble: true,
                above: true,
            }),
            same("link in own message", '.mj_EventTile[data-self="true"] a[href*="test/notes"]'),
            same("answer", other("Here is the plan"), { bubble: true, above: true }),
            same("answer, heading 1", answer("h1"), { above: true }),
            same("answer, heading 2", answer("h2"), { above: true }),
            same("answer, list", answer("ul"), { above: true }),
            same("answer, list item", answer("ul > li"), { control: true }),
            same("answer, numbered item", answer("ol > li"), { control: true }),
            same("answer, inline code", answer("p code")),
            same("answer, code block", answer(".mj_CodeBlock"), { control: true, above: true }),
            same("answer, code", answer(".mj_CodeBlock > code")),
            same("answer, Copy code", answer(".mj_CodeBlock_copy"), { control: true }),
            same("answer, quote", answer("blockquote"), { above: true }),
            same("answer, table", answer(".mn_MarkdownTable"), { control: true, above: true }),
            same("answer, table head", answer("th")),
            same("answer, table cell", answer("td")),
            same("answer, link", answer('a[href$="/plan"]')),
            same("answer, second message", other("Shall I write the captions too?"), { bubble: true, above: true }),
            same("folded line", ".mj_SystemGroup > summary", { control: true, above: true }),
            same("folded line, words", ".mj_SystemGroup > summary > span"),
            same("folded line, time", ".mj_SystemGroup > summary > time"),
            ["notice", ".mj_QuietLine", ".mj_SystemGroup .mj_SystemNotice"],
            same("message on its way", '.mj_EventTile_sending >> text="Yes please."', { bubble: true, above: true }),
            same("line under a message on its way", ".mj_EventTile_sending .mj_SendingLabel", { above: true }),
            ["line under a message waiting for its answer", "text=Waiting for Claude…", "text=Sending…"],
            same("header", ".mj_ChatHeader", { control: true }),
            same("header, title", ".mj_ChatHeader_heading"),
            same("header, second line", ".mj_ChatHeader .mj_HeaderMeta"),
            same("header, Back", ".mj_BackButton", { control: true, only: 390 }),
            same("header, controls", ".mj_ChatHeader .mj_HeaderControls", { control: true }),
            same("header, icon button", ".mj_ChatHeader .mj_HeaderControls .mj_IconButton:visible", {
                control: true,
                only: 1440,
            }),
            [
                "header, people button",
                ".mj_ChatHeader .mj_HeaderControls .mj_PeopleDetailsPhone",
                ".mj_ChatHeader .mj_HeaderControls .mj_IconButton:visible",
                {
                    control: true,
                    only: 390,
                    keep: { padding: ["0px 8px", "two portraits need room at the sides, one centred icon does not"] },
                },
            ],
            same("message bar", ".mj_Composer_wrapper"),
            same("message bar, row", ".mj_ComposerRow", { control: true }),
            same("message bar, field", ".mj_ComposerInput_input", { control: true }),
            same("message bar, hint", ".mj_ComposerInput_input", { part: "::placeholder" }),
            same("message bar, Send", ".mj_ComposerSend", { control: true }),
        ],
    },
    {
        name: "people chat cards = chat cards",
        here: "peopleChat=cards",
        there: "parts=cards",
        pieces: [
            ["card", card(""), question(""), { above: true }],
            [
                "heading row",
                card(".mj_PromptHeader"),
                question(".mj_PromptHeader"),
                {
                    control: true,
                    keep: { height: "a card is named after the chat it is from, which takes two lines on a phone" },
                },
            ],
            ["heading", card(".mj_PromptLabel"), question(".mj_PromptLabel")],
            ["time", card(".mj_PromptTime"), question(".mj_PromptTime")],
            ["body", card(".mj_PromptBody"), question(".mj_PromptBody")],
            [
                "words",
                card(".mj_PromptQuestion blockquote"),
                question(".mj_PromptQuestion"),
                { keep: { colour: QUOTED, padding: QUOTED } },
            ],
            ["buttons", card(".mj_PromptOptions"), question(".mj_PromptOptions"), { control: true }],
            ["button", card(".mj_PromptOptions button"), question(".mj_PromptOptions button"), { control: true }],
        ],
    },
    {
        name: "people chat work = chat work",
        here: "peopleChat=session-parts",
        there: "harmony=work",
        pieces: [
            same("steps", ".mn_StepsCard", { control: true, above: true }),
            same("steps, words", ".mn_StepsCard .mj_TurnCard_toggle", { control: true }),
            same("steps, stopped", ".mn_StepsEnded"),
            same("answer", other("Change anything you like."), { bubble: true }),
            same("file", file(false), { control: true, above: true }),
            same("own file", file(true), { control: true, above: true }),
            same("message bar, plus", ".mj_ComposerAttach", { control: true }),
            same("message bar, microphone", ".mj_ComposerMic", { control: true }),
        ],
    },
    {
        name: "people chat documents = chat documents",
        here: "peopleChat=session-doc",
        there: "docs=home",
        pieces: [
            same("document", ".mn_DocCard", {
                control: true,
                above: true,
                keep: { "space above": ["6px", "here it hangs under one message, as a file does"] },
            }),
            same("document, title", ".mn_DocCard strong"),
            same("document, second line", ".mn_DocCard small"),
            same("header, documents", ".mn_DocsTrigger", {
                control: true,
                within: ".mj_HeaderControls",
                only: 1440,
            }),
            same("header, documents on a phone", ".mn_DocsTrigger", {
                control: true,
                within: ".mj_HeaderControls",
                only: 390,
                keep: { padding: ["0px 0px 0px 8px", "first in the pill here; there Search is, with room of its own"] },
            }),
            same("header, documents, sign", ".mn_DocsTrigger > svg", { control: true, within: ".mj_HeaderControls" }),
            same("header, documents, count", ".mn_DocsCount", { control: true, within: ".mj_HeaderControls" }),
        ],
    },
    {
        name: "people chat request = chat card",
        here: "peopleChat=session-price",
        there: "parts=cards",
        pieces: [
            ["card", ".mj_PeopleAsk", question(""), { above: true }],
            ["heading row", ".mj_PeopleAsk .mj_PromptHeader", question(".mj_PromptHeader"), { control: true }],
            ["heading", ".mj_PeopleAsk .mj_PromptLabel", question(".mj_PromptLabel")],
            ["sign", ".mj_PeopleAsk .mj_PromptGlyph", question(".mj_PromptGlyph"), { control: true }],
            ["button", ".mj_PeopleAsk button", question(".mj_PromptOptions button"), { control: true }],
            ["second button", ".mj_PeopleAsk button + button", question("button + button"), { control: true }],
            ["line below", ".mj_PeopleAsk .mj_PromptBody", question(".mj_PromptBody")],
        ],
    },
];

const WIDTHS = [390, 1440];
const PLATFORMS = ["web", "iphone"];
const only = process.argv[process.argv.indexOf("--only") + 1];
const pairs = process.argv.includes("--only") ? PAIRS.filter((pair) => pair.name.startsWith(only)) : PAIRS;
const show = process.argv.includes("--show");

/** Reads one piece in the page. */
function read(node, { bubble, above, control, part, within }) {
    const type = getComputedStyle(node, part);
    let box = node;
    if (bubble)
        while (box.parentElement && getComputedStyle(box).backgroundColor === "rgba(0, 0, 0, 0)")
            box = box.parentElement;
    const css = getComputedStyle(box);
    const round = (value) => `${Math.round(value * 10) / 10}px`;
    const got = {
        "font size": type.fontSize,
        "line height": type.lineHeight,
        weight: type.fontWeight,
        family: type.fontFamily,
        "letter spacing": type.letterSpacing,
        colour: type.color,
    };
    if (part) return got;
    Object.assign(got, { padding: css.padding, gap: css.gap, radius: css.borderRadius, fill: css.backgroundColor });
    const rect = box.getBoundingClientRect();
    if (control) got.height = round(rect.height);
    if (within) got["space to the top"] = round(rect.top - box.closest(within).getBoundingClientRect().top);
    if (above) {
        const seen = (element) => element.getBoundingClientRect().height > 1;
        let from = box;
        let before;
        while (from && !before) {
            before = from.previousElementSibling;
            while (before && !(seen(before) && getComputedStyle(before).position !== "absolute"))
                before = before.previousElementSibling;
            if (!before) from = from.parentElement;
        }
        got["space above"] = round(rect.top - (before?.getBoundingClientRect().bottom ?? 0));
    }
    return got;
}

const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
const needed = new Set();
const rows = [];

async function measure(query, side, pieces, width, platform) {
    const phone = platform === "iphone";
    const theme = phone ? "dark" : "light";
    const { context, page } = await openPage(browser, {
        viewport: { width, height: 3000 },
        // Touch rules follow the pointer, not the width, so one platform has a finger.
        device: phone ? { hasTouch: true, isMobile: true } : undefined,
        theme,
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&look.settings=new&platform=${platform}&theme=${theme}&${query}`,
    });
    try {
        const body = page.locator(".mj_ChatView_body");
        await body.locator(".mj_EventTile").first().waitFor();
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        return await Promise.all(
            pieces.map(async ([, ...selectors]) => {
                const found = body.locator(selectors[side]).first();
                // Some pieces come in a chunk of their own, or with an answer from the journal.
                await found.waitFor({ state: "attached", timeout: 5000 }).catch(() => undefined);
                if (!(await found.count())) return undefined;
                // Its own styles may arrive after it: measure until two readings agree.
                await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
                let last = await found.evaluate(read, selectors[2] ?? {});
                for (let tries = 0; tries < 20; tries++) {
                    await page.waitForTimeout(50);
                    const next = await found.evaluate(read, selectors[2] ?? {});
                    if (JSON.stringify(next) === JSON.stringify(last)) break;
                    last = next;
                }
                return last;
            }),
        );
    } finally {
        await context.close();
    }
}

try {
    for (const { name, here, there, pieces } of pairs) {
        for (const width of WIDTHS) {
            const table = pieces.filter(([, , , options]) => (options?.only ?? width) === width);
            for (const platform of PLATFORMS) {
                const [ours, theirs] = await Promise.all([
                    measure(here, 0, table, width, platform),
                    measure(there, 1, table, width, platform),
                ]);
                for (const [index, [piece, , , { keep = {} } = {}]] of table.entries()) {
                    const at = `${name}, ${width} ${platform}: ${piece}`;
                    if (!ours[index] || !theirs[index]) {
                        failures.push(`${at}: nothing matches its selector ${ours[index] ? "there" : "here"}`);
                        continue;
                    }
                    for (const property of Object.keys(ours[index])) {
                        const [mine, model] = [ours[index][property], theirs[index][property]];
                        rows.push([name, piece, property, width, platform, model, mine]);
                        const exact = Array.isArray(keep[property]) ? keep[property][0] : undefined;
                        if (exact && mine !== exact) {
                            failures.push(`${at}: ${property} is ${mine}, and must be ${exact}`);
                            continue;
                        }
                        if (mine === model) continue;
                        if (keep[property]) needed.add(`${name}: ${piece}: ${property}`);
                        else failures.push(`${at}: ${property} is ${mine}, not ${model}`);
                    }
                }
            }
        }
        for (const [piece, , , { keep = {} } = {}] of pieces)
            for (const property of Object.keys(keep))
                if (!needed.has(`${name}: ${piece}: ${property}`))
                    failures.push(`${name}: ${piece}: ${property} no longer differs, so take its reason out`);
    }
} finally {
    await browser.close();
    server.close();
}

if (show) console.log(JSON.stringify(rows));
if (failures.length) {
    console.error(failures.join("\n"));
    console.error(`${failures.length} differences without a reason`);
    process.exitCode = 1;
} else console.log(`${pairs.map((pair) => pair.name).join(", ")}: ${rows.length} values match`);
