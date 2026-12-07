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
// Live prototype measurements (indentdemo=1, indent=1), identical in both themes.
const reference = { 390: [14, 362], 1440: [14, 895], 1920: [14, 1375] };
// Live prototype marker and room chevron measurements at all three widths.
const markerWidth = 10,
    markerGap = 4;
try {
    for (const theme of ["light", "dark"]) {
        for (const width of [1440, 1920, 1280, 881, 880, 390]) {
            const { page, context } = await openPage(browser, {
                viewport: { width: width === 881 || width === 880 ? 1440 : width, height: 9000 },
                theme,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${width === 390 ? "iphone" : "web"}&parts=lane&theme=${theme}`,
            });
            try {
                await page.locator(".mj_ChatView_messageList").waitFor();
                await page.evaluate(() => document.fonts.ready);
                // Cards in a disclosure run must share the lane when the run is opened, too.
                await page
                    .locator(".mj_SystemGroup")
                    .evaluateAll((groups) => groups.forEach((group) => (group.open = true)));
                if (width === 881 || width === 880) {
                    await page.evaluate((w) => {
                        const pane = document.querySelector(".mj_ChatView_body");
                        pane.style.width = w + "px";
                        pane.style.flex = "none";
                    }, width);
                }
                const result = await page.evaluate(() => {
                    const pane = document.querySelector(".mj_ChatView_body").getBoundingClientRect();
                    const rect = (n) => {
                        const r = n.getBoundingClientRect();
                        return [r.left - pane.left, r.right - pane.left, r.width];
                    };
                    const get = (s) =>
                        [...document.querySelectorAll(s)].filter((n) => n.getBoundingClientRect().height > 0).map(rect);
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
                        return [rect(n)[2], cap, n.textContent.length];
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
                            content,
                            minimum,
                            inner: rect(table)[2],
                            cellMin: parseFloat(cellStyle.minWidth),
                            cellMax: parseFloat(cellStyle.maxWidth),
                            cellCh: ch,
                            firstNoWrap: getComputedStyle(table.querySelector("th")).whiteSpace === "nowrap",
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
                        paragraphs: [...blocks[1].children].slice(1).map((n) => gap(n.previousElementSibling, n)),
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
                                return (
                                    avatar.left < name.left &&
                                    (!time || name.right <= time.left + 1) &&
                                    line.bottom <=
                                        n.parentElement.querySelector(".mj_EventTile_line").getBoundingClientRect()
                                            .top +
                                            1 &&
                                    [avatar, name, ...(time ? [time] : [])].every(
                                        (r) => r && r.top >= line.top - 1 && r.bottom <= line.bottom + 1,
                                    )
                                );
                            }),
                        surfaces: [
                            ...document.querySelectorAll(
                                ".mj_EventTile[data-self=false] :is(.mj_TurnBlock, .mj_EventTile_content, .mj_EventTile_content > .markdown-body) > .mj_Markdown",
                            ),
                        ].map((n) => {
                            const style = getComputedStyle(n);
                            return [style.backgroundColor, style.boxShadow, style.paddingLeft, style.paddingRight];
                        }),
                        geometry,
                        prose,
                        agentText: get(
                            '.mj_EventTile[data-self="false"] :is(.mj_TurnBlock, .mj_EventTile_content, .mj_EventTile_content > .markdown-body) > .mj_Markdown',
                        ),
                        paragraphs: get(
                            '.mj_EventTile[data-self="false"] :is(.mj_TurnBlock, .mj_EventTile_content, .mj_EventTile_content > .markdown-body) > .mj_Markdown > p',
                        ),
                        textBlocks: get(
                            '.mj_EventTile[data-self="false"] .mj_Markdown > :is(h1,h2,h3,h4,h5,h6,blockquote)',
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
                                    root.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
                                ];
                            },
                        ),
                    };
                });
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
                if (process.env.LANE_METRICS) console.log("METRICS", theme, width, JSON.stringify(sp));
                check("author run", sp.authors.join(",") === "false,true,false,false,false", sp.authors);
                check(
                    "22px avatar at prose edge",
                    sp.avatar?.every((v, i) => near(v, [24, 22, 22][i])),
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
                        item.lines.every((x) => near(x, 38)),
                        item,
                    );
                    check(
                        "marker inside text edge",
                        item.marker && near(item.marker[0], 24) && item.marker[1] <= 38 + 1,
                        item,
                    );
                }
                const wide = result.width > 880;
                const [left, laneWidth] = result.lane;
                const rightEdge = left + laneWidth;
                check("prototype gutter", near(left, 14) && near(rightEdge, result.width - 14), result.lane);
                if (reference[width]) {
                    check(
                        "prototype lane",
                        result.lane.every((v, i) => near(v, reference[width][i])),
                        result.lane,
                    );
                }
                for (const [name, boxes] of Object.entries(result.geometry)) {
                    check(name + " present", boxes.length > 0, boxes);
                    for (const box of boxes) {
                        if (name === "composer" && !wide) continue;
                        check(
                            name,
                            near(box[1], rightEdge) &&
                                (name === "own"
                                    ? box[0] >= left && box[2] <= (wide ? 520 : laneWidth * 0.86) + 1
                                    : near(box[0], left) && near(box[2], laneWidth)),
                            box,
                        );
                    }
                }
                check(
                    "avatar in name line",
                    result.authors.length > 0 && result.authors.every(Boolean),
                    result.authors,
                );
                check("agent text present", result.agentText.length >= 2, result.agentText);
                for (const b of result.agentText)
                    check("agent inner lane", near(b[0], left) && near(b[2], laneWidth), b);
                for (const s of result.surfaces)
                    check(
                        "transparent prose block without side padding",
                        s.join("|") === "rgba(0, 0, 0, 0)|none|0px|0px",
                        s,
                    );
                for (const b of result.paragraphs) check("paragraph text inset", near(b[0], left + 10), b);
                if (reference[width]) {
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
                        const edge = left + 10 + item.depth * (markerWidth + markerGap);
                        check(
                            item.kind + " marker box at text edge",
                            marker != null &&
                                marker >= edge &&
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
                    check(
                        "bare prose at text edge",
                        bareX.every((x) => near(x, left + 10)),
                        bareX,
                    );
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
                for (const [b, available] of result.code)
                    check("code fills lane", near(b[0], left) && near(b[1], rightEdge) && near(b[2], available), {
                        b,
                        available,
                    });
                if (wide) {
                    check(
                        "own reaches cap",
                        result.geometry.own.some((b) => near(b[2], 520)),
                        result.geometry.own,
                    );
                    check("text blocks present", result.textBlocks.length > 0, result.textBlocks);
                    check("reply prose present", result.replies.length > 0, result.replies);
                    for (const b of result.replies)
                        check("reply comment cap", near(b[0], left + 11) && near(b[2], 608), b);
                    if (width === 1920)
                        check(
                            "long prose reaches cap",
                            result.prose.some((p) => p[2] > 500 && near(p[0], p[1])),
                            result.prose,
                        );
                    for (const b of result.textBlocks)
                        check("structural text fills lane", near(b[0], left) && near(b[1], rightEdge), b);
                    for (const t of result.tables)
                        check(
                            "closed content-sized table",
                            t.closed &&
                                near(t.box[0], left) &&
                                near(t.box[2], Math.min(t.content, t.available)) &&
                                near(t.scrolled, t.scroll - t.client) &&
                                near(t.inner, Math.max(t.minimum, Math.min(t.content - 2, t.client))) &&
                                near(t.cellMin, 5 * t.cellCh) &&
                                near(t.cellMax, 27 * t.cellCh) &&
                                t.firstNoWrap,
                            t,
                        );
                    check("tables present", result.tables.length >= 2, result.tables);
                    check(
                        "compact table hugs content",
                        result.tables.some((t) => t.box[2] < t.available - 1 && t.scrolled === 0),
                        result.tables,
                    );
                    if (width === 881)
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
                if (shots && !process.env.LANE_DARK_ONLY && theme === "light" && [1440, 1920, 390].includes(width)) {
                    fs.mkdirSync(shots, { recursive: true });
                    // The tall measurement viewport mounts the entire transcript. Save one overview
                    // per size, then ordinary-height screenshots of the key specimens.
                    await page.screenshot({ path: path.join(shots, `${width}-light-overview.png`) });
                    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
                    for (const [name, selector] of [
                        [
                            "prose",
                            '.mj_EventTile[data-self=false] .mj_Markdown > p:has-text("The example release is ready.")',
                        ],
                        ["structure", ".mn_MarkdownTable"],
                        ["cards", ".mj_QueuedReleaseCard"],
                        ["reply", ".mj_ReplyCard"],
                    ]) {
                        const el = page.locator(selector).first();
                        await page.locator(".mj_ChatView_messagePanel").evaluate((n, name) => {
                            n.scrollTop = name === "cards" ? 0 : n.scrollHeight;
                        }, name);
                        await page.waitForTimeout(200);
                        if (name === "reply") {
                            await page
                                .locator(".mj_SystemGroup")
                                .evaluateAll((groups) => groups.forEach((group) => (group.open = true)));
                        }
                        if (await el.count()) {
                            await el.scrollIntoViewIfNeeded();
                            await page.screenshot({ path: path.join(shots, `${width}-light-${name}.png`) });
                        }
                    }
                }
                if ([1440, 390].includes(width)) {
                    const headers = await page.evaluate(() => {
                        const seen = new Set();
                        return [3100, 3105, 3106, 3107, 3109].map((id) => {
                            const tile = document.querySelector(`[data-event-id="${id}"]`)?.closest(".mj_EventTile");
                            if (!tile) return -1;
                            if (seen.has(tile)) return 0;
                            seen.add(tile);
                            return tile.querySelectorAll(":scope > .mj_SenderName").length;
                        });
                    });
                    check(
                        "folded author runs across cards, agent and user",
                        headers.join(",") === "1,0,1,1,1",
                        headers,
                    );
                }
                if (reference[width]) {
                    // The same fixture in Developer view exposes the individual tools and diffs,
                    // not just their folded steps line.
                    await page.setViewportSize({ width, height: 9000 });
                    await page.evaluate(() => {
                        localStorage.setItem("matron.showTheWork", "true");
                        window.dispatchEvent(new StorageEvent("storage", { key: "matron.showTheWork" }));
                    });
                    await page.locator(".mj_ToolCard").first().waitFor();
                    await page.locator(".mj_DiffCard").first().waitFor({ state: "attached" });
                    await page.locator(".mj_HelperTile .mj_SubagentCard").first().waitFor({ state: "attached" });
                    if ([1440, 390].includes(width)) {
                        const headers = await page.evaluate(() =>
                            Array.from({ length: 10 }, (_, index) => 3100 + index).map(
                                (id) =>
                                    document
                                        .querySelector(`[data-event-id="${id}"]`)
                                        ?.querySelectorAll(".mj_SenderName").length,
                            ),
                        );
                        check(
                            "developer author runs across cards, agent and user",
                            headers.join(",") === "1,0,0,0,0,0,1,1,0,1",
                            headers,
                        );
                    }
                    const devRows = await page.evaluate(() => {
                        const pane = document.querySelector(".mj_ChatView_body").getBoundingClientRect();
                        return Object.fromEntries(
                            [".mj_ToolCard", ".mj_DiffCard", ".mj_HelperTile .mj_SubagentCard"].map((selector) => [
                                selector,
                                [...document.querySelectorAll(selector)].map((n) => {
                                    const r = n.getBoundingClientRect();
                                    return [r.left - pane.left, r.width];
                                }),
                            ]),
                        );
                    });
                    for (const [kind, rows] of Object.entries(devRows)) {
                        check("developer " + kind + " present", rows.length > 0, rows);
                        for (const row of rows)
                            check("developer " + kind, near(row[0], left) && near(row[1], laneWidth), row);
                    }
                }
                if (shots && theme === "dark" && [1440, 390].includes(width)) {
                    fs.mkdirSync(shots, { recursive: true });
                    await page.setViewportSize({ width, height: 1000 });
                    const start = page.locator('[data-event-id="3100"]');
                    await start.scrollIntoViewIfNeeded();
                    await start.evaluate((n) => n.scrollIntoView({ block: "start" }));
                    await page.waitForTimeout(250);
                    await page.screenshot({ path: path.join(shots, `${width}-dark.png`) });
                }
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`Chat lane: ${checks - failures}/${checks} passed; ${failures} differences`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
