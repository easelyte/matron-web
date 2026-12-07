/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
let checks = 0,
    failures = 0;
const shots = process.env.EDGE_SHOTS;
try {
    for (const theme of ["light", "dark"]) {
        for (const width of [1440, 1920, 881, 880, 390]) {
            const { page, context } = await openPage(browser, {
                viewport: { width: width === 881 || width === 880 ? 1440 : width, height: 5000 },
                theme,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${width === 390 ? "iphone" : "web"}&parts=edge&theme=${theme}`,
            });
            try {
                await page.locator(".mj_ReplyCard").first().waitFor({ state: "attached" });
                // Consecutive updates are folded into a native disclosure. Show the real
                // reply rows, not the retained layout boxes of closed details.
                const updateGroup = page
                    .locator(".mj_SystemGroup:not([open])")
                    .filter({ has: page.locator(".mj_ReplyCard") });
                if (await updateGroup.count()) await updateGroup.locator("summary").click();
                await page.locator(".mj_ReplyCard").first().waitFor({ state: "visible" });
                await page.locator(".mj_ReplyCard").last().waitFor({ state: "visible" });
                await page.evaluate(() => document.fonts.ready);
                if (width === 881 || width === 880)
                    await page.locator(".mj_ChatView_body").evaluate((pane, w) => {
                        pane.style.width = w + "px";
                        pane.style.flex = "none";
                    }, width);
                const measure = () =>
                    page.evaluate(() => {
                        const pane = document.querySelector(".mj_ChatView_body").getBoundingClientRect();
                        const themeId = document.documentElement.dataset.theme;
                        const rect = (n) => n.getBoundingClientRect();
                        const range = document.createRange();
                        // Text ranges describe rendered lines, not the layout box's padding.
                        const glyphs = (n) => {
                            const walker = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
                            const boxes = [];
                            while (walker.nextNode()) {
                                const t = walker.currentNode;
                                if (!t.textContent.trim()) continue;
                                range.selectNodeContents(t);
                                boxes.push(...Array.from(range.getClientRects()).filter((r) => r.width && r.height));
                            }
                            return boxes;
                        };
                        const first = (n) => {
                            const icons = [...n.querySelectorAll("svg, .mn_SenderInitial")].filter(
                                (e) => rect(e).width && rect(e).height,
                            );
                            return Math.min(...glyphs(n).map((r) => r.left), ...icons.map((e) => rect(e).left));
                        };
                        const groups = {
                            agent: [
                                ".mj_AgentTurn_blocks > .mj_TurnBlock > .mj_Markdown, .mj_EventTile[data-self=false] .mj_EventTile_content > .markdown-body > .mj_Markdown",
                                null,
                            ],
                            reply: [".mj_ReplyCard", ".mj_ReplyCard_event, .mj_ReplyCard_head"],
                            queued: [".mj_QueuedReleaseCard", ".mj_PromptHeader"],
                            system: [
                                ".mj_EventTile_systemNotice .mj_EventTile_line, .mj_ChatView_messageList > .mj_SystemNotice",
                                ".mj_QuietLine, .mj_SystemNotice, .mj_TrackerMissionNotice",
                            ],
                            steps: [
                                ".mj_TurnCard:not(.mj_SubagentCard):not(.mj_SubagentCard .mj_TurnCard)",
                                ".mj_TurnCard_toggle",
                            ],
                            cards: [
                                ".mj_PromptCard:not(.mj_ReplyCard,.mj_QueuedReleaseCard), .mn_SharingCard, .mj_SystemCard",
                                null,
                            ],
                            subagent: [".mj_SubagentCard", ".mj_TurnCard_toggle"],
                        };
                        const blocks = Object.fromEntries(
                            Object.entries(groups).map(([k, [selector, lead]]) => [
                                k,
                                [...document.querySelectorAll(selector)].map((n) => {
                                    const r = rect(n);
                                    const target = lead ? n.querySelector(lead) || n : n;
                                    const style = getComputedStyle(n);
                                    return {
                                        x: r.left,
                                        width: r.width,
                                        first: first(target),
                                        list: !!n.querySelector(":scope > ul, :scope > ol"),
                                        text: n.textContent.slice(0, 60),
                                        bg: style.backgroundColor,
                                        border: parseFloat(style.borderLeftWidth),
                                        shadow: style.boxShadow,
                                        outside: glyphs(n).some((box) => box.left < pane.left + 13),
                                    };
                                }),
                            ]),
                        );
                        const prose = [
                            ...document.querySelectorAll(
                                ".mj_EventTile[data-self=false] .mj_Markdown > :is(p,ul,ol,h1,h2,h3,h4,h5,h6,blockquote)",
                            ),
                        ].map((n) => {
                            const probe = document.createElement("span");
                            probe.style.cssText = "position:absolute;width:76ch;visibility:hidden";
                            n.append(probe);
                            const cap = rect(probe).width;
                            probe.remove();
                            const lines = new Map();
                            for (const r of glyphs(n)) {
                                const key = Math.round(r.top);
                                const old = lines.get(key) ?? [Infinity, -Infinity];
                                lines.set(key, [Math.min(old[0], r.left), Math.max(old[1], r.right)]);
                            }
                            return {
                                cap,
                                widths: [...lines.values()].map(([l, r]) => r - l),
                                left: Math.min(...glyphs(n).map((r) => r.left)),
                            };
                        });
                        const listLines = [
                            ...document.querySelectorAll(".mj_EventTile[data-self=false] .mj_Markdown li"),
                        ].map((n) => {
                            return glyphs(n).map((r) => r.left);
                        });
                        const replyProse = [...document.querySelectorAll(".mj_ReplyCard_body .mj_TrackerProse")].map(
                            (n) => {
                                const probe = document.createElement("span");
                                probe.style.cssText = "position:absolute;width:76ch;visibility:hidden";
                                n.append(probe);
                                const cap = rect(probe).width;
                                probe.remove();
                                return { x: rect(n).x, width: rect(n).width, cap };
                            },
                        );
                        const authors = [
                            ...document.querySelectorAll(".mj_EventTile[data-self=false] > .mj_SenderName"),
                        ]
                            .filter((n) => rect(n).width && rect(n).height)
                            .map(first);
                        const own = [
                            ...document.querySelectorAll(".mj_EventTile[data-self=true] .mj_EventTile_line"),
                        ].map((n) => ({ right: rect(n).right, width: rect(n).width }));
                        return {
                            x: pane.left + 14,
                            width: pane.width - 28,
                            blocks,
                            prose,
                            authors,
                            own,
                            themeId,
                            listLines,
                            replyProse,
                        };
                    });
                const result = await measure();
                const near = (a, b) => Math.abs(a - b) <= 1;
                const check = (label, pass, details) => {
                    checks++;
                    if (!pass) {
                        failures++;
                        console.log("FAIL", theme, width, label, JSON.stringify(details));
                    }
                };
                check("requested theme", result.themeId === theme, result.themeId);
                for (const [kind, blocks] of Object.entries(result.blocks)) {
                    check(kind + " present", blocks.length > 0, blocks.length);
                    for (const b of blocks) {
                        check(kind + " lane", near(b.x, result.x) && near(b.width, result.width), b);
                        check(
                            kind + " first glyph",
                            kind === "agent" && b.list ? b.first >= result.x + 10 : near(b.first, result.x + 10),
                            b,
                        );
                        check(kind + " no glyph left of lane", !b.outside, b);
                        if (kind === "agent")
                            check(
                                "transparent borderless agent",
                                b.bg === "rgba(0, 0, 0, 0)" && b.border === 0 && b.shadow === "none",
                                b,
                            );
                    }
                }
                for (const a of result.authors) check("author inline edge", near(a, result.x + 10), a);
                for (const p of result.prose)
                    check("prose measure", p.widths.every((w) => w <= p.cap + 1) && p.left >= result.x + 9, p);
                for (const o of result.own)
                    check(
                        "own right",
                        near(o.right, result.x + result.width) &&
                            o.width <= (result.width > 852 ? 521 : result.width * 0.86 + 1),
                        o,
                    );
                check("reply prose present", result.replyProse.length > 0, result.replyProse);
                for (const p of result.replyProse)
                    check(
                        "reply same prose measure and edge",
                        near(p.x, result.x + 10) && near(p.width, Math.min(p.cap, result.width - 20)),
                        p,
                    );
                check(
                    "wrapped list specimen",
                    result.listLines.some((lines) => lines.length > 1),
                    result.listLines,
                );
                for (const lines of result.listLines)
                    check(
                        "hanging indent",
                        lines.every((x) => near(x, lines[0])),
                        lines,
                    );
                // Native markers are pseudo-elements: a text Range measures the text after them,
                // while Chromium's DOM box model exposes the marker itself (including ordered numbers).
                const cdp = await context.newCDPSession(page);
                await cdp.send("DOM.enable");
                const { root } = await cdp.send("DOM.getDocument");
                const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
                    nodeId: root.nodeId,
                    selector: ".mj_EventTile[data-self=false] .mj_Markdown li",
                });
                check("list markers present", nodeIds.length >= 3, nodeIds.length);
                for (const nodeId of nodeIds) {
                    const { node } = await cdp.send("DOM.describeNode", { nodeId, depth: 1, pierce: true });
                    const marker = node.pseudoElements?.find((p) => p.pseudoType === "marker");
                    check("native marker present", !!marker, nodeId);
                    if (marker) {
                        const { model } = await cdp.send("DOM.getBoxModel", { backendNodeId: marker.backendNodeId });
                        check("marker inside text edge", model.content[0] >= result.x + 9, model.content);
                    }
                }
                await cdp.detach();
                check(
                    "exact design lane",
                    width === 1440
                        ? near(result.x, 531) && near(result.width, 895)
                        : width === 1920
                          ? near(result.width, 1375)
                          : width === 390
                            ? near(result.x, 14) && near(result.width, 362)
                            : near(result.width, width - 28),
                    { x: result.x, width: result.width },
                );
                check("two reply rows", result.blocks.reply.length === 2, result.blocks.reply);
                check("three text specimens and room text", result.blocks.agent.length >= 4, result.blocks.agent);
                check(
                    "milestone present",
                    result.blocks.cards.some((b) => b.text.includes("Example milestone")),
                    result.blocks.cards,
                );
                check(
                    "room message present",
                    result.blocks.agent.some((b) => b.text.includes("The review is complete")),
                    result.blocks.agent,
                );
                const shot = async (suffix) => {
                    if (!shots || ![1440, 390].includes(width)) return;
                    fs.mkdirSync(shots, { recursive: true });
                    const viewport = page.viewportSize();
                    const blank = await page
                        .locator(".mj_ReplyCard")
                        .first()
                        .evaluate((n) => {
                            const panel = n.closest(".mj_ChatView_messagePanel");
                            return n.getBoundingClientRect().top - panel.getBoundingClientRect().top;
                        });
                    // Remove the empty space above the short, bottom-anchored transcript.
                    // Keep a little headroom so the preceding date and update row are visible.
                    await page.setViewportSize({
                        ...viewport,
                        height: Math.max(844, Math.ceil(viewport.height - blank + 100)),
                    });
                    await page.waitForTimeout(150);
                    await page.screenshot({ path: path.join(shots, `${width}-${theme}${suffix}.png`) });
                    await page.setViewportSize(viewport);
                };
                const collapsed = page.locator(".mj_SubagentCard_toggle").first();
                await shot("-collapsed");
                await collapsed.click();
                await page.locator(".mj_SubagentCard.is-open").waitFor();
                const expanded = (await measure()).blocks.subagent[0];
                check(
                    "expanded helper lane",
                    near(expanded.x, result.x) && near(expanded.width, result.width),
                    expanded,
                );
                check("expanded helper first glyph", near(expanded.first, result.x + 10), expanded);
                await shot("");
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`Chat edge: ${checks - failures}/${checks} passed; ${failures} differences`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
