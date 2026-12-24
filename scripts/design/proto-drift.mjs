/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";
import { expectedTabBottom, openPhone, PAGES } from "./phone.mjs";

if (process.argv.length !== 2)
    throw new Error("This check accepts no options; re-export the reference from the prototype.");

const reference = JSON.parse(fs.readFileSync(new URL("./fixtures/proto-metrics.json", import.meta.url), "utf8"));
if (reference.format !== 1 || !/^[a-f0-9]{64}$/.test(reference.build_sha256))
    throw new Error("Invalid prototype metrics format");

const chat = {
    lane: [".mj_ChatView_messageList", ".mj_ChatView_messagePanel"],
    frame: [".mj_ChatView_wrapper", "body"],
    bubble: [".mj_EventTile[data-self=false] .mj_Markdown", ".mj_ChatView_messageList"],
    author: [".mj_SenderName", ".mj_ChatView_messageList"],
    "text-edge": [".mj_EventTile[data-self=false] .mj_Markdown p", ".mj_Markdown"],
};
const screens = {
    "event-rows": [
        [
            "screen=chats&eventRows=failed",
            {
                "group-summary": [".mj_SystemGroup > summary", ".mj_SystemGroup"],
                "expanded-row": [
                    ".mj_SystemGroup[open] ol .mj_SystemNotice:not(.mj_QuietLine_failed)",
                    ".mj_SystemGroup[open] ol",
                ],
                "failed-tail": [
                    ".mj_SystemGroup[open] > summary .mj_QuietLine_failed",
                    ".mj_SystemGroup[open] > summary",
                ],
            },
            async (page) => {
                await page
                    .locator(".mj_SystemGroup")
                    .last()
                    .evaluate((e) => (e.open = true));
            },
        ],
    ],
    "event-steps": [
        [
            "screen=chats&eventRows=expanded",
            {
                "steps-only": [".mj_SystemGroup ol > li:last-child .mj_SystemNotice", ".mj_SystemGroup ol"],
            },
            async (page) => {
                await page
                    .locator(".mj_SystemGroup")
                    .first()
                    .evaluate((e) => (e.open = true));
            },
        ],
    ],
    session: [
        ["screen=chats&parts=lane", chat],
        ["screen=chats&parts=lane", { "list-marker": [".mj_Markdown ul > li:not(.task-list-item)", ".mj_Markdown"] }],
        [
            "screen=chats&parts=steps&steps=done",
            {
                "steps-card": [".mj_TurnCard", ".mj_ChatView_messageList"],
                "steps-row": [".mn_StepRow,.mj_TurnCard_groupRow", ".mj_TurnCard"],
                "steps-label": [
                    ".mn_StepRow .mn_StepLabel,.mj_TurnCard_groupRow .mj_TurnCard_sentence",
                    ".mn_StepRow,.mj_TurnCard_groupRow",
                ],
            },
            async (page) => {
                await page.locator(".mj_TurnCard_toggle").first().click();
            },
        ],
        [
            "screen=chats&subagents=1&header=reference&status=1&usage=1",
            {
                header: [".mj_ChatHeader", ".mj_ChatView_wrapper"],
                "summary-pill": [".mj_PinnedSummary_bar", ".mj_ChatView_wrapper"],
                "summary-label": [".mj_PinnedSummary_label", ".mj_PinnedSummary_bar"],
            },
        ],
        [
            "screen=chats&subagents=1&helperCard=1&usage=1",
            {
                "header-strip": [".mj_SubagentStrip", ".mj_ChatView_wrapper"],
                "provider-mark": [".mj_SubagentStrip .mn_HelperProvider > svg", ".mn_HelperProvider"],
                "provider-badge": [".mj_SubagentStrip .mn_HelperProvider .mn_HelperGlyph", ".mn_HelperProvider"],
            },
            async (page) => await page.locator(".mj_SubagentStrip").waitFor(),
        ],
    ],
    coordinator: [
        ["screen=chats&coordinator=1&parts=lane", chat],
        ["screen=chats&coordinator=1&replyCards=long", { "reply-card": [".mj_ReplyCard", ".mj_ChatView_messageList"] }],
    ],
    chats: [
        [
            "screen=chats&list=1&sidebarSubagents=1",
            {
                row: [".mn_ChatRow:not(.mj_ConversationListItem_selected)", ".mj_ConversationList"],
                "row-title": [".mn_ChatRow:not(.mj_ConversationListItem_selected) .mn_ChatRow_title", ".mn_ChatRow"],
                "subagent-icon": [".mn_ChatRow_subs_running svg", ".mn_ChatRow_subs_running"],
                "chat-state-dot": [".mn_ChatRow_state_running", ".mn_ChatRow_meta"],
                "chat-waiting-dot": [".mn_ChatRow_state_waiting", ".mn_ChatRow_meta"],
                "chat-done-dot": [".mn_ChatRow_state_done", ".mn_ChatRow_meta"],
                "chat-box": [".mn_ChatRow_box", ".mn_ChatRow_meta"],
                "chat-subagent-count": [".mn_ChatRow_subs_running", ".mj_ConversationListItem_wrapper"],
            },
        ],
        [
            "screen=chats&list=1&missionRows=1",
            { "chat-status-order": [".mn_ChatRow_meta:has(.mn_ChatRow_mission)", ".mn_ChatRow"] },
        ],
        [
            PAGES.chats.params,
            {
                // Exported from the prototype's phone Chats field variant (search=field).
                "phone-header-search-gap": [".mj_ConversationSearch_field", ".mj_ConversationListHeaderActions"],
            },
        ],
    ],
    "fy-csv": [
        [
            "screen=for-you&state=detail-question&look.for-you=new",
            {
                "fy-csv-card": [".mn_FyDetail .mn_FileCard[data-group=table]", ".mn_FileCard"],
                "fy-csv-table": [".mn_FyDetail .mn_FileCardExcerpt table", ".mn_FileCard"],
                "fy-csv-meta": [".mn_FyDetail .mn_FileCardInfo small", ".mn_FileCard"],
                "fy-attachment-alignment": [
                    ".mn_FyDetail .mj_TrackerAttachments:has(>.mn_FileCard)",
                    ".mj_TrackerAttachments",
                ],
            },
            async (page) => {
                await page.locator(".mn_FyDetail .mn_FileCardExcerpt table").waitFor();
            },
        ],
    ],
    files: [
        [
            "screen=chats&parts=filecards",
            {
                "file-card": [".mn_FileCard[data-group=table]", ".mn_FileCard"],
                "file-header": [".mn_FileCard[data-group=table] header", ".mn_FileCard"],
                "file-inline-button": [".mn_FileCard[data-group=table] .mn_MediaActions button", ".mn_FileCard"],
                "file-excerpt": [".mn_FileCard[data-group=text] pre", ".mn_FileCard"],
                "file-csv-cell": [".mn_FileCard[data-group=table] td", ".mn_FileCard"],
                "file-badge-card": [".mn_FileCard[data-group=office]", ".mn_FileCard"],
                "file-badge": [".mn_FileCard[data-group=office] .mn_FileCardBadge", ".mn_FileCard"],
            },
            async (page) => {
                for (const group of ["table", "text"]) {
                    const card = page.locator(".mn_FileCard[data-group=" + group + "]").first();
                    await card.scrollIntoViewIfNeeded();
                    await card.locator(group === "table" ? "table" : "pre").waitFor();
                }
            },
        ],
    ],
    media: [
        [
            "screen=chats&media=1&mediaCases=normal",
            {
                "phone-tile-rule": [".mn_MediaGrid .mn_MediaTile", ".mn_MediaGrid"],
                // A captioned card stays at its picture's width; the caption is its own bubble after it.
                "caption-card": [".mn_MediaWithCaption > .mn_MediaCard", ".mj_ChatView_messageList"],
                // The portrait's long caption keeps a readable measure: wider than the picture above it.
                "caption-width": [".mn_MediaWithCaption > .mn_MediaCaption", ".mn_MediaWithCaption"],
                "media-box": [".mn_MediaCard_image .mn_MediaSingle", ".mn_MediaCard"],
            },
        ],
    ],
    milestone: [
        [
            "screen=chats&replyCards=milestone",
            {
                "milestone-title": ["button.mj_TrackerCard .mj_TrackerCard_title", "button.mj_TrackerCard"],
                "milestone-number": ["button.mj_TrackerCard .mj_TrackerCard_num", "button.mj_TrackerCard"],
            },
        ],
    ],
    "usage-now": [
        [
            "screen=for-you&state=list&view=list&ops=fleet",
            { "usage-reset": [".mn_BxAccount_reset,.mn_BxCellMeter .mn_BxMeters_note", "body"] },
            async (page, phone) => {
                if (phone) {
                    await page.getByRole("button", { name: /^More/ }).click();
                    await page.locator(".mn_ShellMore_row", { hasText: "Boxes" }).first().click();
                } else await page.getByRole("button", { name: "Boxes", exact: true }).click();
                await page.locator(".mn_BxAccount_reset,.mn_BxCellMeter .mn_BxMeters_note").first().waitFor();
            },
        ],
    ],
    projects: [
        [
            "screen=projects&directory=1",
            {
                tile: [".mn_PxAllGrid .mn_PxCard", ".mn_PxAllGrid"],
                "tile-title": [".mn_PxAllGrid .mn_PxCard_title", ".mn_PxCard"],
                "toggle-button": [".mn_PxMain .mn_Seg_item_on", ".mn_Seg"],
                toggle: [".mn_PxMain .mn_Seg[role=tablist]", ".mn_PxAllGrid"],
            },
            async (page, phone) => {
                if (phone) await page.getByRole("button", { name: "Choose a page" }).click();
                await page
                    .locator(phone ? ".mn_PxSheet .mn_PxNav" : ".mn_PxSide .mn_PxNav")
                    .filter({ hasText: "All projects" })
                    .click();
                await page.getByRole("tab", { name: "Tiles" }).click();
            },
        ],
    ],
    usage: [
        [
            "screen=for-you&state=list&view=list&ops=fleet&usageOverview=1",
            {
                overview: [".mn_UoCard", ".mn_UoControls"],
                period: [".mn_UoPeriod", ".mn_UoChart"],
                "model-row": [".mn_UoRow", ".mn_UoCard"],
                "model-label": [".mn_UoRow > span", ".mn_UoRow"],
                "period-label": [".mn_UoPeriod small", ".mn_UoPeriod"],
            },
            async (page, phone) => {
                if (phone) {
                    await page.getByRole("button", { name: /^More/ }).click();
                    await page.locator(".mn_ShellMore_row", { hasText: "Boxes" }).first().click();
                } else await page.getByRole("button", { name: "Boxes", exact: true }).click();
                await page.getByRole("tab", { name: /^Usage( history)?$/ }).click();
            },
        ],
    ],
    subagent: [
        [
            "screen=chats&subagents=1&helperCard=1",
            {
                pane: [".mj_SubChatPane", "body"],
                title: [".mj_SubChatPane_titleText", ".mj_SubChatPane"],
                switch: [".mn_HelperSwitch .mj_SubagentPill[aria-current=true]", ".mj_SubChatPane"],
                "provider-mark": [".mn_HelperSwitch .mn_HelperProvider > svg", ".mn_HelperProvider"],
                "provider-badge": [".mn_HelperSwitch .mn_HelperProvider .mn_HelperGlyph", ".mn_HelperProvider"],
                close: [".mj_SubChatPane_close svg", ".mj_SubChatPane"],
            },
            async (page) => {
                await page.locator(".mj_SubagentStrip .mj_SubagentPill").first().click();
                await page.locator(".mj_SubChatPane_titleText").first().waitFor();
            },
        ],
    ],
    item: [
        [
            "screen=chats&itemPanel=1",
            {
                panel: [".mn_ItemPreview", "body"],
                title: [".mn_ItemPreview .mn_FilePreview_name", ".mn_ItemPreview"],
                "sheet-title": [".mn_ItemPreview .mn_FilePreview_name", ".mn_ItemPreview"],
                "sheet-meta": [".mn_ItemPreview .mj_TrackerStatusPill", ".mn_ItemPreview"],
                "sheet-label": [".mn_ItemPreview .mj_TrackerFields dt", ".mn_ItemPreview"],
                "sheet-value": [".mn_ItemPreview .mj_TrackerFields dd", ".mn_ItemPreview"],
                "sheet-body": [".mn_ItemPreview .mj_TrackerProse", ".mn_ItemPreview"],
                "sheet-composer": [".mn_ItemPreview .mj_TrackerComposer_input", ".mn_ItemPreview"],
                "sheet-placeholder": [".mn_ItemPreview .mj_TrackerComposer_input", ".mn_ItemPreview"],
            },
            async (page) => {
                const link = page.locator("a[href^='matron://item/']").first();
                await link.scrollIntoViewIfNeeded();
                await link.click();
                await page.locator(".mn_ItemPreview .mn_FilePreview_name").waitFor();
            },
        ],
    ],
};

// Only explicitly unmerged live roles belong here. A disappearing selector is an error.
const pending = new Set();
// Compare only content-independent geometry and visually applied styles.
const properties = {
    "phone-header-search-gap": ["verticalGap"],
    "group-summary": ["height", "fontSize", "lineHeight", "padding", "gap", "colour"],
    "expanded-row": ["height", "fontSize", "lineHeight", "padding", "colour"],
    "failed-tail": ["fontSize", "colour"],
    "steps-only": ["height", "fontSize", "lineHeight", "padding", "colour"],
    lane: ["x", "width", "padding"],
    frame: ["x", "width", "radius", "background"],
    bubble: ["x", "fontSize", "fontWeight", "lineHeight", "radius", "padding", "colour", "background"],
    author: ["x", "fontSize", "fontWeight", "lineHeight", "colour"],
    "text-edge": ["x", "fontSize", "fontWeight", "lineHeight", "colour"],
    "list-marker": ["x", "width", "height", "colour"],
    "steps-card": ["x", "width", "radius", "padding", "background"],
    "steps-row": ["x", "height", "radius", "padding", "gap"],
    "steps-label": ["x", "fontSize", "fontWeight", "lineHeight", "colour"],
    header: ["x", "width", "padding", "gap", "background"],
    "header-strip": ["x", "width", "height", "padding", "gap", "background"],
    "summary-pill": ["x", "width", "height", "radius", "padding", "gap", "background"],
    "summary-label": ["x", "fontSize", "fontWeight", "lineHeight", "colour"],
    "reply-card": ["x", "radius", "padding", "gap", "background"],
    row: ["x", "width", "height", "radius", "padding", "gap", "background"],
    "row-title": ["x", "fontSize", "fontWeight", "lineHeight", "colour"],
    "subagent-icon": ["width", "height", "colour"],
    "tile-title": ["fontSize", "fontWeight", "lineHeight", "colour"],
    "toggle-button": ["height", "radius", "padding", "background"],
    "model-label": ["fontSize", "fontWeight", "lineHeight", "colour"],
    "period-label": ["fontSize", "fontWeight", "lineHeight", "colour"],
    tile: ["x", "width", "height", "radius", "padding", "gap", "background"],
    toggle: ["x", "height", "radius", "padding", "gap", "background"],
    overview: ["x", "width", "radius", "padding", "gap", "background"],
    period: ["x", "height", "radius", "padding", "gap", "background"],
    "model-row": ["x", "height", "padding", "gap"],
    pane: ["x", "width", "radius", "padding", "background"],
    title: ["x", "fontSize", "fontWeight", "lineHeight", "colour"],
    "provider-mark": ["width", "height", "colour"],
    "provider-badge": ["x", "width", "height", "background"],
    switch: ["height", "radius", "padding", "gap", "fontSize", "fontWeight", "lineHeight", "colour", "background"],
    close: ["x", "width", "height", "colour"],
    panel: ["x", "width", "radius", "padding", "background"],
    "fy-csv-card": ["width", "height", "radius", "background", "border"],
    "fy-csv-table": ["fontSize", "lineHeight", "sampleLimit"],
    "fy-csv-meta": ["fontSize", "colour", "countWording"],
    "fy-attachment-alignment": ["topAligned"],
    "file-card": ["radius", "background"],
    "file-header": ["padding", "gap"],
    "file-inline-button": ["width", "height", "radius", "border", "directBackground", "colour"],
    "file-excerpt": ["fontSize", "lineHeight", "excerptLimit"],
    "file-csv-cell": ["fontSize", "padding", "border", "sampleLimit"],
    "file-badge-card": ["radius", "background", "badgeOnly"],
    "file-badge": ["fontSize", "fontWeight", "radius", "padding", "colour", "background"],
    "caption-card": ["width"],
    "caption-width": ["widerThanMedia"],
    "media-box": ["width", "height"],
    "phone-tile-rule": ["tileThreshold"],
    "milestone-title": ["fontSize", "fontWeight", "lineHeight", "clamp"],
    "milestone-number": ["fontWeight", "colour"],
    "usage-reset": ["fontSize", "fontWeight", "textTransform", "colour"],
    "chat-state-dot": ["width", "height", "radius", "background", "accessible"],
    "chat-waiting-dot": ["width", "height", "radius", "border", "accessible"],
    "chat-done-dot": ["width", "height", "radius", "background", "accessible"],
    "chat-status-order": ["statusOrder"],
    "chat-box": ["flexShrink"],
    "chat-subagent-count": ["height", "fontSize", "fontWeight", "padding", "countPosition"],
    "sheet-title": ["fontSize", "fontWeight", "lineHeight", "clamp"],
    "sheet-meta": ["fontSize", "metaGap"],
    "sheet-label": ["fontSize", "textTransform"],
    "sheet-value": ["fontSize", "lineHeight"],
    "sheet-body": ["fontSize", "lineHeight"],
    "sheet-composer": ["fontSize"],
    "sheet-placeholder": ["fontSize", "colour"],
};
function read({ roles, properties }) {
    const visible = (s) =>
        [...document.querySelectorAll(s)].find((e) => {
            const r = e.getBoundingClientRect();
            return r.width && r.height && getComputedStyle(e).visibility !== "hidden";
        });
    const output = {};
    const scope = document.documentElement;
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
    scope.append(probe);
    const resolved = [];
    for (const role of [
        "surface.page",
        "surface.card",
        "surface.sunken",
        "surface.raised",
        "surface.own-bubble",
        "text.primary",
        "text.secondary",
        "text.tertiary",
        "accent.fill",
        "accent.on",
        "status.needs-you",
        "status.working",
    ]) {
        if (
            !getComputedStyle(scope)
                .getPropertyValue("--matron-" + role.replaceAll(".", "-"))
                .trim()
        )
            continue;
        probe.style.color = "var(--matron-" + role.replaceAll(".", "-") + ")";
        resolved.push([role, getComputedStyle(probe).color]);
    }
    probe.remove();
    const normalize = (value) => {
        if (/^color\(srgb /.test(value)) {
            const channels = value.match(/[+-]?[\d.]+/g).map(Number);
            const rgb = channels.slice(0, 3).map((x) => Math.round(x * 255 * 1000) / 1000);
            return channels.length === 4
                ? "rgba(" + rgb.join(", ") + ", " + channels[3] + ")"
                : "rgb(" + rgb.join(", ") + ")";
        }
        return value;
    };
    const colour = (value) => {
        value = normalize(value);
        const found = resolved.filter(([, rgb]) => normalize(rgb) === value).map(([role]) => role);
        return found.length ? { roles: found, rgb: value } : value;
    };
    const effectiveBackground = (element) => {
        let top = element;
        while (top.parentElement && getComputedStyle(top).backgroundColor === "rgba(0, 0, 0, 0)")
            top = top.parentElement;
        const direct = getComputedStyle(top).backgroundColor;
        if (direct.startsWith("rgb(") || (/^color\(srgb /.test(direct) && !direct.includes("/"))) return direct;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const layers = [];
        for (let node = element; node; node = node.parentElement)
            layers.unshift(getComputedStyle(node).backgroundColor);
        for (const value of layers) {
            ctx.fillStyle = value;
            ctx.fillRect(0, 0, 1, 1);
        }
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a / 255})`;
    };
    for (const [role, [selector, container]] of Object.entries(roles)) {
        const e = visible(selector);
        const c = e && (e.closest(container) || visible(container));
        if (!e || !c) {
            output[role] = null;
            continue;
        }
        let r = e.getBoundingClientRect();
        const b = c.getBoundingClientRect(),
            s = getComputedStyle(
                e,
                role === "list-marker" ? "::before" : role === "sheet-placeholder" ? "::placeholder" : null,
            );
        if (role === "lane") {
            const left = parseFloat(s.paddingLeft),
                right = parseFloat(s.paddingRight);
            r = { x: r.x + left, width: r.width - left - right, height: c.getBoundingClientRect().height };
        }
        if (role === "text-edge") {
            const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
                if (!node.nodeValue.trim()) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                const first = range.getClientRects()[0];
                if (first && first.width && first.height) {
                    r = first;
                    break;
                }
            }
        }
        const n = (x) => Math.round(x * 1000) / 1000,
            px = (x) => (x.endsWith("px") ? n(parseFloat(x)) : x);
        // On phones the helper switch's button is the 44px hit target, not the
        // compact pill drawn by the prototype. Measure the painted pseudo-element
        // for its geometry and fill, and the button for text and content spacing.
        const paintedPill =
            role === "switch" && matchMedia("(max-width: 599px)").matches ? getComputedStyle(e, "::before") : null;
        if (
            paintedPill &&
            (paintedPill.content === "none" || paintedPill.content === "normal" || paintedPill.display === "none")
        ) {
            output[role] = null;
            continue;
        }
        const radiusStyle =
            paintedPill ||
            (role === "summary-pill" && e.closest(".mj_PinnedSummary")
                ? getComputedStyle(e.closest(".mj_PinnedSummary"))
                : s);
        const tileThreshold = () => {
            const old = e.style.width,
                d = e.querySelector(".mn_MediaDownload");
            const out = [199, 200].map((w) => {
                e.style.width = w + "px";
                return getComputedStyle(d).display !== "none";
            });
            e.style.width = old;
            return out;
        };
        const countPosition = () => {
            const row = c.querySelector(".mn_ChatRow"),
                b = (
                    row.querySelector(".mn_ChatRow_badges") || row.querySelector(".mn_ChatRow_side")
                ).getBoundingClientRect(),
                l = (
                    row.querySelector(".mn_ChatRow_preview") || row.querySelector(".mn_ChatRow_meta")
                ).getBoundingClientRect();
            return [n(r.right - b.right), n((r.top + r.bottom - l.top - l.bottom) / 2)];
        };
        const metaGap = () => {
            const title = c.querySelector(".mn_FilePreview_name").getBoundingClientRect(),
                pill = e.getBoundingClientRect();
            return n(pill.top - title.bottom);
        };
        output[role] = {
            topAligned: ["flex-start", "flow-start", "start"].includes(s.alignItems),
            countWording: / · \d+ rows · \d+ columns$/.test(e.textContent),
            excerptLimit: role === "file-excerpt" ? e.textContent.split("\n").length <= 5 : null,
            sampleLimit:
                role === "fy-csv-table"
                    ? e.rows.length === 4 &&
                      [...e.rows].every((r) => r.cells.length === 4) &&
                      e.rows[0].cells[0].tagName === "TH"
                    : role === "file-csv-cell"
                      ? [...e.closest("table").rows].length <= 4 &&
                        [...e.closest("table").rows].every((r) => r.cells.length <= 4)
                      : null,
            badgeOnly:
                role === "file-badge-card"
                    ? e.querySelectorAll("button").length === 1 &&
                      !!e.querySelector(".mn_MediaDownload") &&
                      !e.querySelector(".mn_FileCardExcerpt")
                    : null,
            clamp: s.webkitLineClamp,
            flexShrink: Number(s.flexShrink),
            textTransform: s.textTransform,
            border: [px(s.borderTopWidth), s.borderTopStyle],
            directBackground: colour(s.backgroundColor),
            accessible: [e.getAttribute("role"), e.getAttribute("aria-label"), e.title],
            tileThreshold: role === "phone-tile-rule" ? tileThreshold() : null,
            widerThanMedia:
                role === "caption-width" ? r.width > e.previousElementSibling.getBoundingClientRect().width + 1 : null,
            statusOrder:
                role === "chat-status-order"
                    ? [...e.children].map(
                          (x) =>
                              ["state", "box", "separator", "agent", "mission"].find((part) =>
                                  x.classList.contains("mn_ChatRow_" + part),
                              ) ?? "other",
                      )
                    : null,
            countPosition: role === "chat-subagent-count" ? countPosition() : null,
            metaGap: role === "sheet-meta" ? metaGap() : null,
            verticalGap: n(r.top - b.bottom),
            x: n(r.x - b.x),
            width: n(r.width),
            height: paintedPill ? px(paintedPill.height) : n(r.height),
            fontSize: px(s.fontSize),
            fontWeight: Number(s.fontWeight),
            lineHeight: px(s.lineHeight),
            radius: [
                radiusStyle.borderTopLeftRadius,
                radiusStyle.borderTopRightRadius,
                radiusStyle.borderBottomRightRadius,
                radiusStyle.borderBottomLeftRadius,
            ].map(px),
            padding: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(px),
            colour: colour(s.color),
            background: colour(paintedPill ? paintedPill.backgroundColor : effectiveBackground(e)),
            gap: (() => {
                const g =
                    role === "header-strip" && e.querySelector(".mj_SubagentStrip_run")
                        ? getComputedStyle(e.querySelector(".mj_SubagentStrip_run"))
                        : s;
                return ["steps-row", "row", "header", "header-strip", "switch"].includes(role)
                    ? px(g.columnGap === "normal" ? "0px" : g.columnGap)
                    : [g.rowGap, g.columnGap].map((x) => (x === "normal" ? 0 : px(x)));
            })(),
        };
    }
    for (const [role, value] of Object.entries(output))
        if (value) output[role] = Object.fromEntries(properties[role].map((k) => [k, value[k]]));
    return output;
}

async function measure(page, context, roles) {
    const measured = await page.evaluate(read, { roles, properties });
    if (roles["list-marker"] && measured["list-marker"]) {
        const [selector, container] = roles["list-marker"];
        const cdp = await context.newCDPSession(page);
        try {
            const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
            const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
            const { node } = await cdp.send("DOM.describeNode", { nodeId, depth: 1, pierce: true });
            const marker = node.pseudoElements?.find((p) => p.pseudoType === "before");
            if (!marker) {
                measured["list-marker"] = null;
                return measured;
            }
            const { model } = await cdp.send("DOM.getBoxModel", { nodeId: marker.nodeId });
            const origin = await page
                .locator(selector)
                .first()
                .evaluate((e, c) => e.closest(c).getBoundingClientRect().x, container);
            const box = model.border;
            Object.assign(measured["list-marker"], {
                x: box[0] - origin,
                width: model.width,
                height: await page
                    .locator(selector)
                    .first()
                    .evaluate((e) => parseFloat(getComputedStyle(e, "::before").lineHeight)),
            });
        } finally {
            await cdp.detach();
        }
    }
    return measured;
}

// CIE76 Euclidean distance in D65 Lab. Alpha is compared separately.
function lab(rgb) {
    const values = rgb.match(/[\d.]+/g)?.map(Number);
    if (!values || values.length < 3) throw new Error("Invalid computed colour");
    const [r, g, b] = values
        .slice(0, 3)
        .map((x) => x / 255)
        .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    const f = (x) => (x > 216 / 24389 ? Math.cbrt(x) : ((24389 / 27) * x + 16) / 116);
    const x = f((r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047);
    const y = f(r * 0.2126729 + g * 0.7151522 + b * 0.072175);
    const z = f((r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z), values[3] ?? 1];
}
function equal(key, actual, expected) {
    if (actual === expected) return true;
    if (actual == null || expected == null) return false;
    if (Array.isArray(expected))
        return (
            Array.isArray(actual) &&
            actual.length === expected.length &&
            expected.every((value, i) => equal(key, actual[i], value))
        );
    if (key === "colour" || key === "background") {
        if (actual?.roles && expected?.roles && actual.roles.some((r) => expected.roles.includes(r))) return true;
        actual = actual?.rgb ?? actual;
        expected = expected?.rgb ?? expected;
        if (typeof actual !== "string" || typeof expected !== "string") return false;
        if (!actual.startsWith("rgb") || !expected.startsWith("rgb")) return false;
        const a = lab(actual),
            b = lab(expected);
        return Math.abs(a[3] - b[3]) <= 0.001 && Math.hypot(...a.slice(0, 3).map((v, i) => v - b[i])) <= 2;
    }
    if (typeof actual === "number" && typeof expected === "number")
        return !["fontSize", "fontWeight"].includes(key) && Math.abs(actual - expected) <= 1;
    return false;
}

// Known open drift: match both sides of the recorded difference, never blanket-ignore a role.
// A subsequent change to either value beyond the check tolerance is still a failure.
const knownDrift = {
    "chats/row/height": {
        reason: "chat rows are 3px shorter: less outer padding, slightly more space between lines",
        values: { mac: [74.281, 71.281], iphone: [76.891, 73.891] },
    },
    "chats/row/padding": {
        reason: "chat rows trade 2px of outer padding for more space between lines",
        values: {
            mac: [
                [10, 12, 10, 12],
                [8, 12, 8, 12],
            ],
            iphone: [
                [10, 12, 10, 12],
                [8, 12, 8, 12],
            ],
        },
    },
    "chats/row-title/x": {
        reason: "Option A aligns the title with the row padding",
        values: { mac: [58, 12], iphone: [58, 12] },
    },
    "chats/chat-status-order/statusOrder": {
        reason: "Option A uses a box and mission separator without a model label",
        values: Object.fromEntries(
            ["mac", "iphone"].map((platform) => [
                platform,
                [
                    ["state", "box", "agent", "mission"],
                    ["state", "box", "separator", "mission"],
                ],
            ]),
        ),
    },
    "subagent/title/fontSize": { reason: "shared phone sheet title", values: { iphone: [20, 16] } },
    "subagent/title/lineHeight": { reason: "shared phone sheet title", values: { iphone: [24, 18] } },
    "item/title/lineHeight": { reason: "shared phone sheet title", values: { iphone: [22, 18] } },
    "item/sheet-title/lineHeight": { reason: "shared phone sheet title", values: { iphone: [22, 18] } },
};
// Message text moved to a 1.6 line-height after this reference was exported; the prototype has
// the same change. Re-exporting the reference retires these entries.
const messageLine = {
    reason: "message line-height 1.6 (newer than the reference export)",
    values: { mac: [18.46, 20.8], iphone: [21.3, 24] },
};
for (const key of [
    "session/bubble/lineHeight",
    "session/text-edge/lineHeight",
    "session/list-marker/height",
    "coordinator/bubble/lineHeight",
    "coordinator/text-edge/lineHeight",
])
    knownDrift[key] = messageLine;

// Desktop chat now uses the panel gutter across both of these prototype panes.
for (const [screen, inset, width, card] of [
    ["session", 31.5, 860, "steps-card"],
    ["coordinator", 149.38, 1059.24, "reply-card"],
]) {
    const reason = "chat fills the pane up to 1400px";
    const edge = { reason, values: { mac: [inset, 14] } };
    const span = { reason, values: { mac: [width, width + 2 * (inset - 14)] } };
    for (const role of ["lane", "bubble", "author", card]) knownDrift[`${screen}/${role}/x`] = edge;
    knownDrift[`${screen}/lane/width`] = span;
    knownDrift[`${screen}/lane/padding`] = {
        reason,
        values: {
            mac: [
                [0, inset, 80, inset],
                [0, 14, 80, 14],
            ],
        },
    };
    if (screen === "session") knownDrift["session/steps-card/width"] = span;
}

function knownReason(screen, platform, theme, role, property, got, want) {
    const entry = knownDrift[`${screen}/${role}/${property}`];
    if (!entry) return null;
    const pair = entry.values[platform + "/" + theme] ?? entry.values[platform];
    return pair && equal(property, want, pair[0]) && equal(property, got, pair[1]) ? entry.reason : null;
}

ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
const known = [];
const shots = process.env.PROTO_DRIFT_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
let checks = 0;
try {
    for (const [screen, groups] of Object.entries(screens)) {
        for (const [platform, width, height] of [
            ["mac", 1440, 900],
            ["iphone", 390, 844],
        ]) {
            for (const theme of ["light", "dark"]) {
                const expected = reference.screens[screen]?.[platform]?.[theme];
                const label = `${screen}/${platform}/${theme}`;
                if (!expected) throw new Error("Missing reference: " + label);
                for (const [index, [query, allRoles, setup]] of groups.entries()) {
                    const roles = Object.fromEntries(
                        Object.entries(allRoles).filter(
                            ([k]) => platform === "iphone" || !(k.startsWith("sheet-") || k.startsWith("phone-")),
                        ),
                    );
                    if (!Object.keys(roles).length) continue;

                    let context;
                    try {
                        // Only this role measures native standalone layout: the
                        // existing roles use the browser/installed-window reference.
                        const native = roles["phone-header-search-gap"]
                            ? await openPhone(browser, base, PAGES.chats, {
                                  size: { width, height },
                                  theme,
                                  standalone: true,
                                  now: "2026-06-10T10:42:00Z",
                              })
                            : null;
                        const {
                            page,
                            context: fixtureContext,
                            errors,
                            blocked,
                        } = native
                            ? { page: native.tab, context: native.context, errors: native.errors, blocked: [] }
                            : await openPage(browser, {
                                  viewport: { width, height },
                                  theme,
                                  installed: true,
                                  now: Date.parse("2026-06-10T10:42:00Z"),
                                  url: `${base}/?${query}&platform=${platform === "iphone" ? "iphone" : "web"}&theme=${theme}&look.shell=new&look.chats=new&look.projects=new&look.boxes=new&look.files=new&look.mission=new`,
                              });
                        context = fixtureContext;
                        if (setup) await setup(page, width === 390);
                        await page.evaluate(() => document.fonts.ready);
                        // Wait for two animation frames after navigation and the fixture interaction.
                        await page.evaluate(
                            () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
                        );
                        const actual = await measure(page, context, roles);
                        if (shots && index === 0)
                            await page.screenshot({
                                path: path.join(shots, `${screen}-${platform}-${theme}.png`),
                                animations: "disabled",
                            });
                        for (const role of Object.keys(roles)) {
                            if (pending.has(screen + "/" + role)) {
                                console.log("PENDING", label, role);
                                continue;
                            }
                            checks++;
                            let want = expected[role];
                            // Both helper headers add a 16px branch icon and an 8px gap after the 13px inset.
                            if (screen === "subagent" && role === "title" && want) want = { ...want, x: 37 };
                            if (platform === "iphone" && want) {
                                // The approved item heading uses the 16px bar token.
                                if (
                                    screen === "item" &&
                                    (role === "title" || role === "sheet-title") &&
                                    want.fontSize === 17
                                )
                                    want = { ...want, fontSize: 16 };
                                // This fixture has no bottom inset. Reserve two 62px bars,
                                // the 8px gap between them and 10px above the composer.
                                if (screen === "coordinator" && role === "lane") {
                                    const [top, right, , left] = want.padding;
                                    want = {
                                        ...want,
                                        padding: [top, right, expectedTabBottom(0) + 2 * 62 + 8 + 10, left],
                                    };
                                }
                            }
                            const got = actual[role];
                            if (!want || !got) {
                                failures.push({
                                    screen: label,
                                    role,
                                    property: "presence",
                                    prototype: !!want,
                                    live: !!got,
                                });
                                continue;
                            }
                            for (const property of new Set([...Object.keys(got), ...Object.keys(want)])) {
                                if (!equal(property, got[property], want[property])) {
                                    const difference = {
                                        screen: label,
                                        role,
                                        property,
                                        prototype: JSON.stringify(want[property]),
                                        live: JSON.stringify(got[property]),
                                    };
                                    const reason = knownReason(
                                        screen,
                                        platform,
                                        theme,
                                        role,
                                        property,
                                        got[property],
                                        want[property],
                                    );
                                    if (reason) known.push({ ...difference, reason });
                                    else failures.push(difference);
                                }
                            }
                        }
                        if (
                            errors.length ||
                            blocked.some(
                                (request) => !/^GET https:\/\/journal\.example\/(notify|coordinator)$/.test(request),
                            )
                        )
                            failures.push({
                                screen: label,
                                role: "fixture",
                                property: "page errors or blocked requests",
                            });
                    } catch (error) {
                        failures.push({
                            screen: label,
                            role: "fixture",
                            property: "setup failed",
                            live: String(error),
                        });
                    } finally {
                        await context?.close();
                    }
                }
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
if (known.length) {
    console.log("Known prototype drift:");
    console.table(known);
}
if (failures.length) console.table(failures);
console.log(
    `Prototype drift: ${checks} roles checked; ${known.length} known differences; ${failures.length} unexpected differences.`,
);
if (failures.length) process.exitCode = 1;
