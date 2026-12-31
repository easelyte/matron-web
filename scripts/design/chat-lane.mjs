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
let failures = 0,
    checks = 0;
// Use an exact pane width at the breakpoint; 881px of viewport would instead
// include the rail and chat list. A tall viewport mounts the whole virtualized fixture.
const shots = process.env.LANE_SHOTS;
const windows = [1440, 1920, 2560, 1280, 390].map((width) => ({ width }));
const panes = [880, 881, 1200, 1500, 1920].map((pane) => ({ width: pane + 520, pane }));
const specimenWidths = new Set([390, 1440, 1920, 2560]);
// Live prototype marker and room chevron measurements at all three widths.
const markerWidth = 10,
    markerGap = 4;
// Read each border edge explicitly so an asymmetric border cannot hide behind shorthand serialization.
const materialProperties = [
    "backgroundColor",
    ...["Top", "Right", "Bottom", "Left"].flatMap((side) =>
        ["Width", "Style", "Color"].map((property) => "border" + side + property),
    ),
    "borderRadius",
    "boxShadow",
    "padding",
];
// The chat bubble uses space-4/space-5 (8px 10px), not the larger file card's padding.
const bubblePadding = "8px 10px";
try {
    for (const theme of ["light", "dark"]) {
        for (const { width, pane } of [...windows, ...panes]) {
            const fullSpecimen = !pane && specimenWidths.has(width);
            const viewport = { width, height: 9000 };
            const platform = width === 390 ? "iphone" : "web";
            const { page, context } = await openPage(browser, {
                viewport,
                theme,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${platform}&parts=lane&theme=${theme}`,
            });
            try {
                await page.locator(".mj_ChatView_messageList").waitFor();
                await page.evaluate(() => document.fonts.ready);
                // Cards in a disclosure run must share the lane when the run is opened, too.
                await page
                    .locator(".mj_SystemGroup")
                    .evaluateAll((groups) => groups.forEach((group) => (group.open = true)));
                if (pane) {
                    await page.evaluate((w) => {
                        const pane = document.querySelector(".mj_ChatView_body");
                        pane.style.width = w + "px";
                        pane.style.flex = "none";
                    }, pane);
                }
                // Render the actual For you item detail with its fixture download card (timings.csv).
                // Keep it in a separate page so it cannot perturb the chat lane or its geometry.
                const forYou = await openPage(browser, {
                    viewport,
                    theme,
                    now: Date.parse("2026-12-03T09:41:00Z"),
                    url: `${base}/?screen=for-you&state=detail-question&look.for-you=new&look.shell=new&platform=${platform}&theme=${theme}`,
                });
                let cardMaterial;
                try {
                    const card = forYou.page.locator(".mn_FyDetail .mn_FileCard[data-group=table]");
                    await card.waitFor({ state: "visible" });
                    cardMaterial = await card.evaluate((n, properties) => {
                        const style = getComputedStyle(n);
                        return Object.fromEntries(properties.map((p) => [p, style[p]]));
                    }, materialProperties);
                } finally {
                    await forYou.context.close();
                }
                const result = await page.evaluate((materialProperties) => {
                    const paneElement = document.querySelector(".mj_ChatView_body");
                    const pane = paneElement.getBoundingClientRect();
                    const rect = (n) => {
                        const r = n.getBoundingClientRect();
                        return [r.left - pane.left, r.right - pane.left, r.width];
                    };
                    const get = (s) =>
                        [...document.querySelectorAll(s)]
                            .filter((n) => n.getBoundingClientRect().height > 0)
                            .map((n) => [...rect(n), n.closest(".mj_SystemGroup > ol") ? 11 : 0]);
                    const selectors = {
                        system: ".mj_EventTile_systemNotice .mj_EventTile_line",
                        systemGroup: ".mj_SystemGroup",
                        stream: ".mj_Markdown_streaming",
                        rows: '.mj_EventTile[data-self="false"] > .mj_EventTile_line',
                        tracker: ".mj_ItemEmbed",
                        replied: ".mj_ReplyCard_answered",
                        agentReply: ".mj_ReplyCard:not(.mj_ReplyCard_answered)",
                        queued: ".mj_QueuedReleaseCard",
                        room: '[data-notice-kind="room_message"]',
                        ask: ".mj_AskCard",
                        sharing: ".mn_SharingCard",
                        attachment:
                            ".mj_EventTile[data-self=false] :is(.mj_File, .mj_MediaExpired, .mj_Audio, .mn_VoicePlayer)",
                        helper: ".mj_SubagentCard",
                        steps: ".mj_TurnCard:not(.mj_SubagentCard) > .mj_TurnCard_row > .mj_TurnCard_toggle",
                        tool: ".mj_TurnCard",
                        cards: ".mj_PromptCard, .mj_ItemEmbed, .mn_SharingCard, .mj_SystemCard",
                        agent: ".mj_AgentTurn_blocks > .mj_TurnBlock > .mj_Markdown",
                        own: '.mj_EventTile[data-self="true"] .mj_EventTile_line',
                        composer: ".mj_Composer_wrapper",
                    };
                    const geometry = Object.fromEntries(Object.entries(selectors).map(([k, s]) => [k, get(s)]));
                    const bubbleSelector =
                        '.mj_EventTile[data-self="false"] :is(.mj_AgentTurn_blocks > .mj_TurnBlock, .mj_EventTile_content, .mj_EventTile_content > .markdown-body) > .mj_Markdown';
                    const bubbles = [...document.querySelectorAll(bubbleSelector)];
                    const material = (n) => {
                        const style = getComputedStyle(n);
                        return Object.fromEntries(materialProperties.map((p) => [p, style[p]]));
                    };
                    const cardWrappers = [
                        ...document.querySelectorAll(
                            '.mj_EventTile[data-self="false"] :is(.mj_TurnCard,.mj_PromptCard,.mj_ItemEmbed,.mn_SharingCard,.mj_SystemCard,.mj_VoicePlayer,.mn_VoicePlayer,.mj_Audio,.mj_File,.mj_MediaExpired,.mj_ReplyCard)',
                        ),
                    ].map((card) => {
                        const wrappers = [];
                        for (let n = card.parentElement; n && !n.matches(".mj_EventTile"); n = n.parentElement) {
                            if (
                                n.matches(
                                    ".mj_TurnBlock,.mj_EventTile_content,.mj_EventTile_line,.mj_AgentTurn_blocks,.mj_Markdown",
                                )
                            ) {
                                const style = getComputedStyle(n);
                                wrappers.push([n.className, style.backgroundColor, style.boxShadow]);
                            }
                        }
                        return { kind: card.className, wrapped: !!card.closest(bubbleSelector), wrappers };
                    });
                    const panel = paneElement.querySelector(".mj_ChatView_messagePanel");
                    const prose = [
                        ...document.querySelectorAll(
                            ".mj_EventTile[data-self=false] .mj_Markdown :is(p,ul,ol,.mj_MarkdownRaw), .mj_ReplyCard_body .mj_TrackerProse p",
                        ),
                    ].map((n) => {
                        const probe = document.createElement("span");
                        probe.style.cssText = "position:absolute;width:76ch;padding:0;border:0";
                        n.append(probe);
                        const cap = probe.getBoundingClientRect().width;
                        probe.remove();
                        const bubble = n.closest(bubbleSelector);
                        const reply = n.closest(".mj_ReplyCard_body .mj_TrackerProse");
                        const available = bubble
                            ? bubble.clientWidth - 20
                            : reply && pane.width > 700
                              ? reply.clientWidth
                              : cap;
                        return [rect(n)[2], available, n.textContent.length];
                    });
                    const tables = [...document.querySelectorAll(".mn_MarkdownTable")].map((n) => {
                        const table = n.querySelector("table");
                        const style = getComputedStyle(n);
                        const root = n.closest(".mj_Markdown");
                        const rootStyle = getComputedStyle(root);
                        const available =
                            root.clientWidth - parseFloat(rootStyle.paddingLeft) - parseFloat(rootStyle.paddingRight);
                        const clone = table.cloneNode(true);
                        clone.style.cssText = "position:absolute;width:max-content;max-width:none;visibility:hidden";
                        n.append(clone);
                        const content =
                            clone.getBoundingClientRect().width +
                            parseFloat(style.borderLeftWidth) +
                            parseFloat(style.borderRightWidth);
                        clone.style.width = "min-content";
                        const minimum = clone.getBoundingClientRect().width;
                        clone.remove();
                        const cell = table.querySelector("th:nth-child(2)");
                        const cellStyle = getComputedStyle(cell);
                        const probe = document.createElement("span");
                        probe.style.cssText = "position:absolute;width:1ch";
                        cell.append(probe);
                        const ch = probe.getBoundingClientRect().width;
                        probe.remove();
                        n.scrollLeft = 100000;
                        const scrolled = n.scrollLeft;
                        n.scrollLeft = 0;
                        return {
                            available,
                            root: rect(root),
                            content,
                            minimum,
                            inner: rect(table)[2],
                            cellMin: parseFloat(cellStyle.minWidth),
                            cellCh: ch,
                            scrolled,
                            box: rect(n),
                            client: n.clientWidth,
                            scroll: n.scrollWidth,
                            closed: ["Top", "Right", "Bottom", "Left"].every(
                                (s) => parseFloat(style["border" + s + "Width"]) > 0,
                            ),
                        };
                    });
                    const buttons = [
                        ...document.querySelectorAll(
                            ":is(.mj_PromptCard_permission,.mj_PromptCard_chat,.mj_PromptCard_spawn,.mj_SystemCard) .mj_PromptOptions, .mn_SharingActions",
                        ),
                    ].map((n) => {
                        const b = [...n.querySelectorAll("button")].map(rect);
                        const style = getComputedStyle(n);
                        const box = rect(n);
                        const card = n.closest(".mj_SystemCard, .mj_PromptCard, .mn_SharingCard");
                        return {
                            b,
                            right: box[1] - parseFloat(style.paddingRight),
                            left: box[0] + parseFloat(style.paddingLeft),
                            sharing: !!n.closest(".mn_SharingCard"),
                            spawn: !!n.closest(".mj_SystemCard_spawn, .mj_PromptCard_spawn"),
                            system: !!n.closest(".mj_SystemCard"),
                            card: card && rect(card),
                        };
                    });
                    const box = (n) => n.getBoundingClientRect();
                    const gap = (a, b) => box(b).top - box(a).bottom;
                    const row = (id) => document.querySelector(`[data-event-id="${id}"]`);
                    const cards = [3000, 3001, 3002].map((id) => row(id).querySelector(".mj_PromptCard"));
                    const blocks = [3003, 3004, 3005].map((id) => row(id).querySelector(".mj_Markdown"));
                    const glyphs = (n) => {
                        const range = document.createRange();
                        range.selectNodeContents(n);
                        return [...range.getClientRects()].filter((r) => r.width && r.height);
                    };
                    const list = [...blocks[1].querySelectorAll("li")].map((n) => ({
                        lines: glyphs(n).map((r) => r.left - pane.left),
                    }));
                    const avatar = row(3002).querySelector(".mn_SenderInitial");
                    const pad = (n) => ["paddingTop", "paddingBottom"].map((k) => parseFloat(getComputedStyle(n)[k]));
                    const proseBlocks = [...blocks[1].children].filter((n) => !n.matches(".mj_MessageActions"));
                    const spacing = {
                        avatar: avatar && [box(avatar).left - pane.left, box(avatar).width, box(avatar).height],
                        paneLeft: pane.left,
                        authors: [3001, 3002, 3003, 3004, 3005].map((id) => !!row(id).querySelector(".mj_SenderName")),
                        gaps: [
                            gap(cards[0], cards[1]),
                            gap(cards[2], blocks[0]),
                            gap(blocks[0], blocks[1]),
                            gap(blocks[1], blocks[2]),
                        ],
                        pads: [
                            pad(cards[0].querySelector(".mj_ReplyCard_head")),
                            pad(cards[1].querySelector(".mj_ReplyCard_head")),
                            pad(cards[2].querySelector(".mj_PromptHeader")),
                            pad(cards[2]),
                        ],
                        paragraphs: proseBlocks.slice(1).map((n, i) => gap(proseBlocks[i], n)),
                        items: [...blocks[1].querySelectorAll("li + li")].map((n) => gap(n.previousElementSibling, n)),
                        list,
                        prose: [
                            box(blocks[0]).left,
                            box(blocks[0]).width,
                            box(blocks[0].querySelector("p")).left,
                            box(blocks[0].querySelector("p")).width,
                        ],
                    };
                    return {
                        spacing,
                        width: pane.width,
                        paneLeft: pane.left,
                        panel: rect(panel),
                        overflow: [
                            paneElement,
                            panel,
                            paneElement.querySelector(".mj_ChatView_messageList"),
                            document.documentElement,
                        ].map((n) => n.scrollWidth - n.clientWidth),
                        cardWrappers,
                        bubbles: bubbles.map((n) => ({ box: rect(n), material: material(n) })),
                        lane: (() => {
                            const list = document.querySelector(".mj_ChatView_messageList");
                            const style = getComputedStyle(list);
                            return [
                                rect(list)[0] + parseFloat(style.paddingLeft),
                                rect(list)[2] - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
                            ];
                        })(),
                        authors: [...document.querySelectorAll(".mj_SenderName:has(.mn_SenderInitial)")]
                            .filter((n) => n.getBoundingClientRect().height > 0)
                            .map((n) => {
                                const avatar = n.querySelector(".mn_SenderInitial").getBoundingClientRect();
                                const name = n.querySelector(".mj_SenderName_displayName").getBoundingClientRect();
                                const time = n.querySelector("time")?.getBoundingClientRect();
                                const line = n.getBoundingClientRect();
                                // A sender inside the line sits directly before its bubble or media card.
                                const body = n.parentElement.matches(".mj_EventTile")
                                    ? n.parentElement.querySelector(".mj_EventTile_line")
                                    : n.nextElementSibling;
                                return (
                                    !!body &&
                                    avatar.left < name.left &&
                                    (!time || name.right <= time.left + 1) &&
                                    line.bottom <= body.getBoundingClientRect().top + 1 &&
                                    [avatar, name, ...(time ? [time] : [])].every(
                                        (r) => r && r.top >= line.top - 1 && r.bottom <= line.bottom + 1,
                                    )
                                );
                            }),
                        geometry,
                        prose,
                        paragraphs: get(
                            '.mj_EventTile[data-self="false"] :is(.mj_TurnBlock, .mj_EventTile_content, .mj_EventTile_content > .markdown-body) > .mj_Markdown > p',
                        ),
                        textBlocks: bubbles.flatMap((n) =>
                            [...n.querySelectorAll(":scope > :is(h1,h2,h3,h4,h5,h6,blockquote)")].map((child) => [
                                rect(child),
                                rect(n),
                            ]),
                        ),
                        replies: get(".mj_ReplyCard_body .mj_TrackerProse"),
                        tables,
                        buttons,
                        code: [...document.querySelectorAll(".mj_EventTile[data-self=false] .mj_Markdown pre")].map(
                            (n) => {
                                const root = n.closest(".mj_Markdown");
                                const style = getComputedStyle(root);
                                return [
                                    rect(n),
                                    rect(root),
                                    root.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
                                ];
                            },
                        ),
                    };
                }, materialProperties);
                // Chromium exposes the native ::marker layout box through CDP. Use the actual
                // rendered marker, not an estimate from the list item's padding or font metrics.
                const cdp = await context.newCDPSession(page);
                const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
                const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
                    nodeId: root.nodeId,
                    selector: '[data-event-id="3004"] li',
                });
                for (const [i, nodeId] of nodeIds.entries()) {
                    const { node } = await cdp.send("DOM.describeNode", { nodeId, depth: 1, pierce: true });
                    // The visible marker is a ::before box when the native one is hidden.
                    const marker =
                        node.pseudoElements?.find((p) => p.pseudoType === "before") ??
                        node.pseudoElements?.find((p) => p.pseudoType === "marker");
                    if (!marker) continue;
                    const { model } = await cdp.send("DOM.getBoxModel", { nodeId: marker.nodeId });
                    result.spacing.list[i].marker = [
                        model.content[0] - result.spacing.paneLeft,
                        model.content[2] - result.spacing.paneLeft,
                    ];
                }
                await cdp.detach();
                const check = (name, pass, actual) => {
                    checks++;
                    if (!pass) {
                        failures++;
                        console.log("FAIL", theme, width, name, JSON.stringify(actual));
                    }
                };
                const near = (a, b) => Math.abs(a - b) <= 1;
                const sp = result.spacing;
                const wide = result.width > 880;
                const desktop = result.width > 700;
                const [left, laneWidth] = result.lane;
                const rightEdge = left + laneWidth;
                const expectedFrame = Math.min(result.width - 28, 1400);
                const band = (result.width - expectedFrame) / 2;
                const ownCap = desktop ? Math.min(640, laneWidth * 0.86) : laneWidth * 0.86;
                if (process.env.LANE_METRICS)
                    console.log(
                        "FRAME",
                        theme,
                        width,
                        JSON.stringify({
                            pane: result.width,
                            left: result.paneLeft,
                            frame: laneWidth,
                            bands: [left, result.width - rightEdge],
                            edges: Object.fromEntries(
                                ["agent", "own", "cards", "composer"].map((k) => [
                                    k,
                                    Math.max(...result.geometry[k].map((b) => b[1])) + result.paneLeft,
                                ]),
                            ),
                            overflow: result.overflow,
                        }),
                    );
                if (process.env.LANE_METRICS) console.log("METRICS", theme, width, JSON.stringify(sp));
                check("author run", sp.authors.join(",") === "false,true,false,false,false", sp.authors);
                check(
                    "22px avatar at prose edge",
                    sp.avatar?.every((v, i) => near(v, [left + 10, 22, 22][i])),
                    sp.avatar,
                );
                for (const [i, target] of [8, 8, 11, 11].entries())
                    check("sequence gap " + i, near(sp.gaps[i], target), sp.gaps[i]);
                for (const [i, target] of [
                    [6, 6],
                    [5, 5],
                    [4, 4],
                    [5, 5],
                ].entries())
                    check(
                        "card padding " + i,
                        sp.pads[i].every((v, j) => near(v, target[j])),
                        sp.pads[i],
                    );
                check(
                    "paragraph/list gaps",
                    sp.paragraphs.every((v) => near(v, 4)),
                    sp.paragraphs,
                );
                check(
                    "list item gaps",
                    sp.items.every((v) => near(v, 0)),
                    sp.items,
                );
                check(
                    "wrapped list specimen",
                    sp.list.some((v) => v.lines.length > 1),
                    sp.list,
                );
                for (const item of sp.list) {
                    check(
                        "list glyph hanging indent",
                        item.lines.every((x) => near(x, left + 25)),
                        item,
                    );
                    check(
                        "marker inside text edge",
                        item.marker && near(item.marker[0], left + 11) && item.marker[1] <= left + 26,
                        item,
                    );
                }
                check("capped frame width", near(laneWidth, expectedFrame), { laneWidth, expectedFrame });
                check("equal frame bands", near(left, band) && near(result.width - rightEdge, band), result.lane);
                check(
                    "full width scroller",
                    near(result.panel[0], 0) && near(result.panel[2], result.width),
                    result.panel,
                );
                check(
                    "no horizontal overflow",
                    result.overflow.every((n) => n <= 1),
                    result.overflow,
                );
                if (pane) check("requested pane width", near(result.width, pane), result.width);
                for (const [name, boxes] of Object.entries(result.geometry)) {
                    check(name + " present", boxes.length > 0, boxes);
                    for (const box of boxes) {
                        if (name === "composer" && !desktop) continue;
                        if (["agent", "stream"].includes(name)) {
                            check(name + " content-sized bubble", near(box[0], left) && box[1] <= rightEdge + 1, box);
                            continue;
                        }
                        check(
                            name,
                            near(box[1], rightEdge) &&
                                (name === "own"
                                    ? box[0] >= left && box[2] <= ownCap + 1
                                    : near(box[0], left + box[3]) && near(box[2], laneWidth - box[3])),
                            box,
                        );
                    }
                }
                check(
                    "avatar in name line",
                    result.authors.length > 0 && result.authors.every(Boolean),
                    result.authors,
                );
                check("agent text present", result.bubbles.length >= 2, result.bubbles);
                if (process.env.LANE_METRICS)
                    console.log(
                        "MATERIAL",
                        theme,
                        width,
                        JSON.stringify({ card: cardMaterial, bubble: result.bubbles[0]?.material }),
                    );
                for (const { box, material } of result.bubbles) {
                    check("agent bubble inside lane", near(box[0], left) && box[1] <= rightEdge + 1, box);
                    check(
                        "For you card material",
                        materialProperties.every((p) => p === "padding" || material[p] === cardMaterial[p]),
                        { material, card: cardMaterial },
                    );
                    check("agent bubble padding", material.padding === bubblePadding, {
                        actual: material.padding,
                        expected: bubblePadding,
                        card: cardMaterial.padding,
                    });
                }
                check(
                    "short bubble hugs content",
                    result.bubbles.some(({ box }) => box[2] < laneWidth / 2),
                    result.bubbles.map((b) => b.box),
                );
                const edges = [
                    Math.max(...result.bubbles.map((b) => b.box[1])),
                    ...["own", "cards", "composer"].map((k) => Math.max(...result.geometry[k].map((b) => b[1]))),
                ];
                if (desktop)
                    check(
                        "shared filled right edge",
                        edges.every((x) => near(x, rightEdge)),
                        edges,
                    );
                for (const card of result.cardWrappers)
                    check(
                        "card has no bubble wrapper",
                        !card.wrapped &&
                            card.wrappers.every(([, bg, shadow]) => bg === "rgba(0, 0, 0, 0)" && shadow === "none"),
                        card,
                    );
                for (const b of result.paragraphs) check("paragraph text inset", near(b[0], left + 11), b);
                if (fullSpecimen) {
                    const specimen = page.locator('.mj_Markdown:has(> p:text-is("List alignment example:"))');
                    const items = specimen.locator("li");
                    const bare = page.locator('p:text-is("Bare prose starts at the same text edge.")');
                    const room = page.locator('[data-notice-kind="room_message"]').first();
                    check("list fixture present", (await items.count()) === 5, await items.count());
                    check("bare prose fixture present", (await bare.count()) === 1, await bare.count());
                    // Range rects give the actual first and wrapped text line positions. A
                    // zero-width probe at ::before's inset measures the marker's left edge.
                    // Cross-check against the actual pseudo box via Chrome DevTools, which also
                    // exposes main's native ::marker (unlike DOM getBoundingClientRect).
                    const cdp = await context.newCDPSession(page);
                    const measure = await items.evaluateAll((nodes) => {
                        const pane = document.querySelector(".mj_ChatView_body").getBoundingClientRect();
                        return nodes.map((li) => {
                            const text = [...li.childNodes].find(
                                (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim(),
                            );
                            const range = document.createRange();
                            range.selectNodeContents(text);
                            const style = getComputedStyle(li, "::before");
                            let markerProbe = null;
                            if (style.position === "absolute" && style.content !== "none") {
                                const probe = document.createElement("span");
                                probe.style.cssText = `position:absolute;inset-inline-start:${style.insetInlineStart};inset-block-start:${style.insetBlockStart};width:0;height:0;padding:0;border:0;margin:0`;
                                li.append(probe);
                                markerProbe = probe.getBoundingClientRect().left - pane.left;
                                probe.remove();
                            }
                            return {
                                markerProbe,
                                lines: [...range.getClientRects()]
                                    .filter((r) => r.width > 0)
                                    .map((r) => r.left - pane.left),
                                depth: [...li.parentElement.closest(".mj_Markdown").querySelectorAll("li")].filter(
                                    (n) => n !== li && n.contains(li),
                                ).length,
                                pane: pane.left,
                                kind: li.parentElement.tagName,
                            };
                        });
                    });
                    const { root } = await cdp.send("DOM.getDocument");
                    const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
                        nodeId: root.nodeId,
                        selector: ".mj_Markdown:has(> p) li",
                    });
                    // Resolve only our fixture items, by their actual DOM node order.
                    const indexes = await items.evaluateAll((nodes) => {
                        const all = [...document.querySelectorAll(".mj_Markdown:has(> p) li")];
                        return nodes.map((n) => all.indexOf(n));
                    });
                    for (let i = 0; i < measure.length; i++) {
                        const item = measure[i];
                        const { nodes: ax } = await cdp.send("Accessibility.getPartialAXTree", {
                            nodeId: nodeIds[indexes[i]],
                            fetchRelatives: true,
                        });
                        const native = ax.filter((n) => n.role?.value === "ListMarker").map((n) => n.name?.value);
                        check(
                            "native list marker semantics",
                            ax.some((n) => n.role?.value === "listitem") &&
                                native.length === 1 &&
                                (item.kind === "UL" ? native[0] === "• " : /^\d+\. $/.test(native[0])),
                            native,
                        );
                        const { node } = await cdp.send("DOM.describeNode", {
                            nodeId: nodeIds[indexes[i]],
                            depth: 1,
                            pierce: true,
                        });
                        const pseudo =
                            node.pseudoElements?.find((n) => n.pseudoType === "before") ??
                            node.pseudoElements?.find((n) => n.pseudoType === "marker");
                        const box =
                            pseudo &&
                            (await cdp.send("DOM.getBoxModel", { backendNodeId: pseudo.backendNodeId })).model.border;
                        const marker = box && Math.min(box[0], box[2], box[4], box[6]) - item.pane;
                        const markerBoxWidth =
                            box && Math.max(box[0], box[2], box[4], box[6]) - Math.min(box[0], box[2], box[4], box[6]);
                        const edge = left + 11 + item.depth * (markerWidth + markerGap);
                        check(
                            item.kind + " marker box at text edge",
                            marker != null &&
                                marker >= edge - 1 &&
                                near(marker, edge) &&
                                near(markerBoxWidth, markerWidth) &&
                                (item.markerProbe === null || near(item.markerProbe, marker)),
                            { marker, markerProbe: item.markerProbe, markerBoxWidth, edge, depth: item.depth },
                        );
                        check(
                            item.kind + " hanging item text",
                            item.lines.length > 0 && item.lines.every((x) => near(x, edge + markerWidth + markerGap)),
                            item,
                        );
                    }
                    await cdp.detach();
                    for (const kind of ["UL", "OL"])
                        check(
                            kind + " wrapping item present",
                            measure.some((n) => n.kind === kind && n.lines.length > 1),
                            measure,
                        );
                    check(
                        "nested item present",
                        measure.some((n) => n.depth > 0),
                        measure,
                    );
                    // Two-digit numbers get a wider column: the drawn number ("10.", in the
                    // marker's own font) fits inside the marker box, and the item text starts
                    // after the box plus the gap, on every item of the list.
                    const long = await page
                        .locator('.mj_Markdown:has(> p:text-is("Long numbered list:")) li')
                        .evaluateAll((nodes) =>
                            nodes.map((li, i) => {
                                const style = getComputedStyle(li, "::before");
                                const probe = document.createElement("span");
                                probe.textContent = `${i + 1}.`;
                                probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${style.font};letter-spacing:${style.letterSpacing}`;
                                document.body.append(probe);
                                const glyph = probe.getBoundingClientRect().width;
                                probe.remove();
                                const range = document.createRange();
                                range.selectNodeContents(li);
                                const text = range.getClientRects()[0].left - li.getBoundingClientRect().left;
                                return { glyph, box: parseFloat(style.inlineSize), text };
                            }),
                        );
                    check("long numbered list present", long.length === 12, long.length);
                    for (const [i, n] of long.entries())
                        check(
                            `numbered marker ${i + 1} fits its column`,
                            n.glyph <= n.box && n.text >= n.box + markerGap - 1,
                            n,
                        );
                    const bareX = await bare.evaluate((p) => {
                        const pane = document.querySelector(".mj_ChatView_body").getBoundingClientRect();
                        const textX = () => {
                            const range = document.createRange();
                            range.selectNodeContents(p);
                            return range.getClientRects()[0].left - pane.left;
                        };
                        const wrapped = textX();
                        // Exercise a genuinely bare paragraph too, without the Markdown wrapper.
                        // Restore the fixture DOM immediately so React retains its own nodes.
                        const wrapper = p.parentElement;
                        wrapper.replaceWith(p);
                        try {
                            return [wrapped, textX()];
                        } finally {
                            p.replaceWith(wrapper);
                            wrapper.append(p);
                        }
                    });
                    check("bare prose at text edge", near(bareX[0], left + 11) && near(bareX[1], left + 10), bareX);
                    const chevrons = [];
                    for (const open of [false, true]) {
                        chevrons.push(
                            await room.evaluate((details, open) => {
                                details.open = open;
                                const r = details.querySelector(".mj_SystemNotice_chevron").getBoundingClientRect();
                                const row = details.getBoundingClientRect();
                                return [r.left - row.left, r.top - row.top, r.width, r.height];
                            }, open),
                        );
                    }
                    check(
                        "room chevron at text edge",
                        chevrons.every((r) => near(r[0], 10) && near(r[2], markerWidth) && near(r[3], markerWidth)),
                        chevrons,
                    );
                    check(
                        "room chevron bounds unchanged",
                        chevrons[0].every((v, i) => near(v, chevrons[1][i])),
                        chevrons,
                    );
                    if (shots && theme === "light" && [390, 1440].includes(width)) {
                        fs.mkdirSync(shots, { recursive: true });
                        await specimen.screenshot({ path: path.join(shots, `${width}-light-list.png`) });
                    }
                }
                check("prose present", result.prose.length > 0, result.prose);
                for (const p of result.prose) check("prose cap", p[0] <= p[1] + 1, p);
                check("code present", result.code.length > 0, result.code);
                for (const [b, root, available] of result.code)
                    check(
                        "code fills lane",
                        near(b[0], root[0] + 11) && near(b[1], root[1] - 11) && near(b[2], available),
                        {
                            b,
                            available,
                        },
                    );
                if (wide) {
                    check(
                        "own reaches cap",
                        result.geometry.own.some((b) => near(b[2], ownCap)),
                        result.geometry.own,
                    );
                    check("text blocks present", result.textBlocks.length > 0, result.textBlocks);
                    check("reply prose present", result.replies.length > 0, result.replies);
                    for (const b of result.replies)
                        check("reply comment cap", near(b[0], left + 11) && near(b[1], rightEdge - 11), b);
                    for (const [b, root] of result.textBlocks)
                        check("structural text fills bubble", near(b[0], root[0] + 11) && near(b[1], root[1] - 11), b);
                    for (const t of result.tables)
                        check(
                            "closed content-sized table",
                            t.closed &&
                                near(t.box[0], t.root[0] + 11) &&
                                near(t.box[2], Math.min(t.content, t.available)) &&
                                near(t.scrolled, t.scroll - t.client) &&
                                near(t.inner, Math.max(t.minimum, Math.min(t.content - 2, t.client))) &&
                                near(t.cellMin, 5 * t.cellCh),
                            t,
                        );
                    check("tables present", result.tables.length >= 2, result.tables);
                    check(
                        "compact table hugs content",
                        result.tables.some((t) => t.box[2] < t.available - 1 && t.scrolled === 0),
                        result.tables,
                    );
                    if (pane === 881)
                        check(
                            "wide table scrolls",
                            result.tables.some((t) => t.scrolled > 1),
                            result.tables,
                        );
                }
                for (const { b, right, left, sharing, spawn, system, card } of result.buttons)
                    if (b.length === 2) {
                        check(
                            "button pair",
                            near(b[1][0] - b[0][1], wide && (sharing || spawn) ? 6 : 8) &&
                                (wide && sharing ? near(b[0][0], left) : near(b[1][1], right)),
                            { b, right, left },
                        );
                        if (wide && system)
                            check("consent / spawn footer right inset", near(card[1] - b[1][1], 13), { b, card });
                        if (wide && sharing)
                            check("sharing footer left inset", near(b[0][0] - card[0], 11), { b, card });
                    }
                check("button groups present", result.buttons.length >= 3, result.buttons);
                if (wide) {
                    check(
                        "spawn footer present",
                        result.buttons.some((group) => group.spawn && group.b.length === 2),
                        result.buttons,
                    );
                    check(
                        "sharing footer present",
                        result.buttons.some((group) => group.sharing && group.b.length === 2),
                        result.buttons,
                    );
                }
                if (fullSpecimen) {
                    const headers = await page.evaluate(() => {
                        const seen = new Set();
                        return [3100, 3105, 3106, 3107, 3109].map((id) => {
                            const tile = document.querySelector(`[data-event-id="${id}"]`)?.closest(".mj_EventTile");
                            if (!tile) return -1;
                            if (seen.has(tile)) return 0;
                            seen.add(tile);
                            return tile.querySelectorAll(
                                ":scope > .mj_SenderName, .mj_SenderName:has(> .mj_MessageActions)",
                            ).length;
                        });
                    });
                    const names = await page.evaluate(() =>
                        [3100, 3106, 3109].map(
                            (id) =>
                                document
                                    .querySelector(`[data-event-id="${id}"]`)
                                    ?.closest(".mj_EventTile")
                                    ?.querySelector(".mj_SenderName_displayName")?.textContent,
                        ),
                    );
                    check(
                        "agent sender models and legacy box fallback",
                        names.join(",") === "Fable 5,Opus 5.5,box-a",
                        names,
                    );
                    check(
                        "folded author runs across cards, agent and user",
                        headers.join(",") === "1,0,1,1,1",
                        headers,
                    );
                }
                if (fullSpecimen) {
                    // A room of the user's own agents: the box beside the model, on the same line and
                    // at the same size as any other name, however long it is.
                    const roomUrl = `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${platform}&parts=lane&laneRoom&theme=${theme}`;
                    const room = await openPage(browser, {
                        viewport: { width, height: width === 390 ? 844 : 1000 },
                        theme,
                        now: Date.parse("2026-06-10T10:42:00Z"),
                        url: roomUrl,
                    });
                    try {
                        await room.page.locator(".mn_SenderName_box").first().waitFor();
                        const measure = (target) =>
                            target.evaluate(() =>
                                [...document.querySelectorAll(".mj_EventTile .mj_SenderName")].map((row) => {
                                    const name = row.querySelector(".mj_SenderName_displayName");
                                    const box = row.querySelector(".mn_SenderName_box");
                                    const look = (node) => {
                                        const { color, fontSize, fontWeight, lineHeight } = getComputedStyle(node);
                                        return [color, fontSize, fontWeight, lineHeight].join();
                                    };
                                    return {
                                        name: name.textContent,
                                        box: box?.textContent,
                                        height: row.getBoundingClientRect().height,
                                        cut: name.scrollWidth > name.clientWidth,
                                        inside:
                                            row.getBoundingClientRect().right <=
                                            row.closest(".mj_ChatView_messageList").getBoundingClientRect().right,
                                        same: !box || look(box) === look(name),
                                        level:
                                            !box ||
                                            Math.abs(
                                                box.getBoundingClientRect().top - name.getBoundingClientRect().top,
                                            ) < 0.5,
                                    };
                                }),
                            );
                        const rows = await measure(room.page);
                        const plain = (await measure(page)).find((row) => row.name === "Opus 5.5");
                        check(
                            "room names the model and the box",
                            rows.map((row) => `${row.name} ${row.box}`).join() ===
                                "Opus 5.6 alice,Opus 5.6 bob,Opus 5.6 build-box-for-the-nightly-release-checks-and-reports,Codex bob",
                            rows,
                        );
                        check(
                            "room names keep one line, one look and the model whole",
                            rows.every(
                                (row) =>
                                    row.same && row.level && row.inside && !row.cut && near(row.height, plain.height),
                            ),
                            { rows, plain },
                        );
                        if (shots) {
                            fs.mkdirSync(shots, { recursive: true });
                            await room.page.screenshot({ path: path.join(shots, `${width}-${theme}-room.png`) });
                        }
                        await room.page.goto(roomUrl.replace("laneRoom", "laneWork&mode=developer"));
                        await room.page.getByText("The checks pass so far.").waitFor();
                        const work = (await measure(room.page)).map((row) => row.name);
                        check(
                            "work and streams go by the agent's last message",
                            work.length > 2 && work.every((name) => name === "Opus 5.6"),
                            work,
                        );
                    } finally {
                        await room.context.close();
                    }
                }
                if (shots && fullSpecimen && (!process.env.LANE_DARK_ONLY || theme === "dark")) {
                    fs.mkdirSync(shots, { recursive: true });
                    // Capture at a real window height in a separate context. Resizing
                    // the tall measurement context can leave virtualized rows unmounted.
                    const shot = await openPage(browser, {
                        viewport: { width, height: width === 390 ? 844 : 1000 },
                        theme,
                        now: Date.parse("2026-06-10T10:42:00Z"),
                        url: `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${width === 390 ? "iphone" : "web"}&parts=lane&theme=${theme}`,
                    });
                    try {
                        const panel = shot.page.locator(".mj_ChatView_messagePanel");
                        await panel.evaluate((n) => {
                            n.scrollTop = 0;
                        });
                        await shot.page.waitForFunction(() => {
                            const panel = document.querySelector(".mj_ChatView_messagePanel");
                            const bounds = panel.getBoundingClientRect();
                            return [...panel.querySelectorAll(".mj_EventTile")].some((n) => {
                                const r = n.getBoundingClientRect();
                                return (
                                    n.textContent.includes("Update the example documentation") &&
                                    r.top >= bounds.top &&
                                    r.bottom <= bounds.bottom
                                );
                            });
                        });
                        await shot.page.screenshot({ path: path.join(shots, `${width}-${theme}.png`) });
                        await panel.evaluate((n) => {
                            n.scrollTop = n.scrollHeight;
                        });
                        await shot.page.locator(".mj_Markdown_streaming").scrollIntoViewIfNeeded();
                        await shot.page.screenshot({ path: path.join(shots, `${width}-${theme}-prose.png`) });
                    } finally {
                        await shot.context.close();
                    }
                }
                if (fullSpecimen) {
                    // The same fixture in Developer view exposes the individual tools and diffs,
                    // not just their folded steps line.
                    await page.setViewportSize({ width, height: 9000 });
                    await page.goto(
                        `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${platform}&parts=lane&theme=${theme}&mode=developer`,
                    );
                    await page.locator(".mj_ToolCard").first().waitFor();
                    await page.locator(".mj_DiffCard").first().waitFor({ state: "attached" });
                    await page.locator(".mj_HelperTile .mj_SubagentCard").first().waitFor({ state: "attached" });
                    const headers = await page.evaluate(() =>
                        Array.from({ length: 10 }, (_, index) => 3100 + index).map(
                            (id) =>
                                document.querySelector(`[data-event-id="${id}"]`)?.querySelectorAll(".mj_SenderName")
                                    .length,
                        ),
                    );
                    check(
                        "developer author runs across cards, agent and user",
                        headers.join(",") === "1,0,0,0,0,0,1,1,0,1",
                        headers,
                    );
                    const devRows = await page.evaluate(() => {
                        const pane = document.querySelector(".mj_ChatView_body").getBoundingClientRect();
                        return Object.fromEntries(
                            [".mj_ToolCard", ".mj_DiffCard", ".mj_HelperTile .mj_SubagentCard"].map((selector) => [
                                selector,
                                [...document.querySelectorAll(selector)].map((n) => {
                                    const r = n.getBoundingClientRect();
                                    const wrappers = [];
                                    for (
                                        let parent = n.parentElement;
                                        parent && !parent.matches(".mj_EventTile");
                                        parent = parent.parentElement
                                    ) {
                                        if (
                                            parent.matches(
                                                ".mj_TurnBlock,.mj_EventTile_content,.mj_EventTile_line,.mj_Markdown",
                                            )
                                        ) {
                                            const css = getComputedStyle(parent);
                                            wrappers.push([css.backgroundColor, css.boxShadow]);
                                        }
                                    }
                                    return { box: [r.left - pane.left, r.width], wrappers };
                                }),
                            ]),
                        );
                    });
                    for (const [kind, rows] of Object.entries(devRows)) {
                        check("developer " + kind + " present", rows.length > 0, rows);
                        for (const row of rows) {
                            check("developer " + kind, near(row.box[0], left) && near(row.box[1], laneWidth), row);
                            check(
                                "developer card has no bubble wrapper",
                                row.wrappers.every(([bg, shadow]) => bg === "rgba(0, 0, 0, 0)" && shadow === "none"),
                                row,
                            );
                        }
                    }
                }
            } finally {
                await context.close();
            }
        }
    }
    // A desktop scrollbar that consumes layout space must not move the right
    // edge of the transcript inward relative to the composer.
    const nativeScrollbars = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
    try {
        for (const width of [1440, 1920, 2560]) {
            const { page, context } = await openPage(nativeScrollbars, {
                viewport: { width, height: 1000 },
                theme: "light",
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&parts=lane&theme=light`,
            });
            try {
                const m = await page.evaluate(() => {
                    const pane = document.querySelector(".mj_ChatView_body");
                    const panel = pane.querySelector(".mj_ChatView_messagePanel");
                    const list = panel.querySelector(".mj_ChatView_messageList");
                    const box = pane.getBoundingClientRect();
                    const lane = list.getBoundingClientRect();
                    const style = getComputedStyle(list);
                    return {
                        pane: box.width,
                        bands: [
                            lane.left - box.left + parseFloat(style.paddingLeft),
                            box.right - lane.right + parseFloat(style.paddingRight),
                        ],
                        composerRight:
                            box.right - pane.querySelector(".mj_Composer_wrapper").getBoundingClientRect().right,
                        overflow: panel.scrollWidth - panel.clientWidth,
                        scrollbar: panel.offsetWidth - panel.clientWidth,
                    };
                });
                const band = Math.max(14, (m.pane - 1400) / 2);
                checks++;
                if (m.overflow > 1 || [...m.bands, m.composerRight].some((n) => Math.abs(n - band) > 1)) {
                    failures++;
                    console.log("FAIL native scrollbar frame", width, m);
                }
                if (process.env.LANE_METRICS) console.log("SCROLLBAR", width, JSON.stringify(m));
            } finally {
                await context.close();
            }
        }
    } finally {
        await nativeScrollbars.close();
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`Chat lane: ${checks - failures}/${checks} passed; ${failures} differences`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
