/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// ADD 22: exercise the real file-drop/staging path, not a pre-rendered tray.
// Compare both themes and the Coordinator to the final prototype's dimensions.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, OUT, serve } from "./lib.mjs";
import { EXPECTED_BLOCKED } from "./shell.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const out = path.join(OUT, "chat-drop");
fs.mkdirSync(out, { recursive: true });
const failures = [];
const check = (name, condition) => {
    if (!condition) failures.push(name);
};
const near = (actual, expected) => Math.abs(actual - expected) <= 1;

try {
    for (const theme of ["light", "dark"]) {
        for (const [width, coordinator] of [
            [1280, false],
            [700, false],
            [1280, true],
            [390, false],
        ]) {
            const name = `${theme}-${width}${coordinator ? "-coordinator" : ""}`;
            const { context, page, errors, blocked } = await openPage(browser, {
                viewport: { width, height: 860 },
                theme,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&theme=${theme}${coordinator ? "&coordinator=1" : ""}`,
            });
            try {
                const host = page.locator(".mj_ChatView").first();
                await host.waitFor();
                const transfer = await page.evaluateHandle(() => {
                    const data = new DataTransfer();
                    data.items.add(new File(["a".repeat(48211)], "trace-results.json", { type: "application/json" }));
                    data.items.add(new File([], "empty-notes.txt", { type: "text/plain" }));
                    data.items.add(
                        new File(
                            [
                                '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28"><circle cx="14" cy="14" r="12" fill="teal"/></svg>',
                            ],
                            "chart.svg",
                            { type: "image/svg+xml" },
                        ),
                    );
                    data.items.add(
                        new File(["long name"], "a-very-long-filename-to-check-truncation-in-the-tray.txt", {
                            type: "text/plain",
                        }),
                    );
                    return data;
                });
                const overlay = page.locator(".mj_DragOverlay");
                if (width !== 390) {
                    await host.dispatchEvent("dragover", { dataTransfer: transfer });
                    await overlay.waitFor({ timeout: 3000 });
                    const metrics = await overlay.evaluate((el) => {
                        const s = getComputedStyle(el);
                        const r = el.getBoundingClientRect();
                        const h = el.parentElement.getBoundingClientRect();
                        return {
                            insets: [r.left - h.left, r.top - h.top, h.right - r.right, h.bottom - r.bottom],
                            border: s.borderTopWidth,
                            style: s.borderTopStyle,
                            radius: s.borderRadius,
                            pointer: s.pointerEvents,
                            font: s.fontSize,
                            weight: s.fontWeight,
                            color: s.color,
                            borderColor: s.borderTopColor,
                            accent: s.getPropertyValue("--matron-accent-fill").trim(),
                            background: s.backgroundColor,
                        };
                    });
                    check(
                        `${name}: overlay inset 12px`,
                        metrics.insets.every((v) => near(v, 12)),
                    );
                    check(
                        `${name}: 2px dashed, 16px radius, passive, 13px semibold`,
                        metrics.border === "2px" &&
                            metrics.style === "dashed" &&
                            metrics.radius === "16px" &&
                            metrics.pointer === "none" &&
                            metrics.font === "13px" &&
                            metrics.weight === "600",
                    );
                    check(`${name}: translucent surface`, /0\.82\b/.test(metrics.background));
                    const accent = await page.evaluate((value) => {
                        const node = document.createElement("span");
                        node.style.color = value;
                        document.body.append(node);
                        const color = getComputedStyle(node).color;
                        node.remove();
                        return color;
                    }, metrics.accent);
                    check(
                        `${name}: accent text and border`,
                        metrics.color === accent && metrics.borderColor === accent,
                    );
                    console.log(
                        `${name}: overlay ${metrics.insets.join("/")}px inset, ${metrics.radius} radius, ${metrics.font} text`,
                    );
                    check(`${name}: overlay copy`, (await overlay.textContent()) === "Drop files to attach");
                    await page.screenshot({ path: path.join(out, `${name}-overlay.png`) });
                    await host.dispatchEvent("dragleave", { relatedTarget: null, dataTransfer: transfer });
                    check(`${name}: drag leave clears overlay`, (await overlay.count()) === 0);
                    await host.dispatchEvent("dragover", { dataTransfer: transfer });
                    await host.dispatchEvent("drop", { dataTransfer: transfer });
                    check(`${name}: drop clears overlay`, (await overlay.count()) === 0);
                } else {
                    await host.dispatchEvent("dragover", { dataTransfer: transfer });
                    check(`${name}: no phone drag overlay`, (await overlay.count()) === 0);
                    await host.dispatchEvent("drop", { dataTransfer: transfer });
                    // Phone uses the same staged-file UI through the attach button.
                    await page.locator('input[type="file"]').setInputFiles([
                        { name: "trace-results.json", mimeType: "application/json", buffer: Buffer.alloc(48211, 97) },
                        { name: "empty-notes.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) },
                        {
                            name: "chart.svg",
                            mimeType: "image/svg+xml",
                            buffer: Buffer.from(
                                '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28"><circle cx="14" cy="14" r="12" fill="teal"/></svg>',
                            ),
                        },
                        {
                            name: "a-very-long-filename-to-check-truncation-in-the-tray.txt",
                            mimeType: "text/plain",
                            buffer: Buffer.from("long name"),
                        },
                    ]);
                }
                const tray = page.getByRole("list", { name: "Attachments" });
                await tray.waitFor({ timeout: 3000 });
                const chips = tray.getByRole("listitem");
                check(`${name}: four staged files`, (await chips.count()) === 4);
                const geometry = await tray.evaluate((el) => {
                    const css = getComputedStyle(el);
                    return {
                        wrap: css.flexWrap,
                        gap: css.gap,
                        overflow: el.scrollWidth - el.clientWidth,
                        chips: [...el.children].map((chip) => {
                            const s = getComputedStyle(chip);
                            const remove = chip.querySelector(".mj_StagedAttachment_remove");
                            const preview = chip.querySelector(".mj_StagedAttachment_preview");
                            const thumb = chip.querySelector("img");
                            const meta = chip.querySelector(".mj_StagedAttachment_name");
                            return {
                                width: chip.getBoundingClientRect().width,
                                height: chip.getBoundingClientRect().height,
                                margin: s.margin,
                                padding: s.padding,
                                removePosition: remove && getComputedStyle(remove).position,
                                removeWidth: remove?.getBoundingClientRect().width,
                                previewWidth: preview?.getBoundingClientRect().width,
                                previewHeight: preview?.getBoundingClientRect().height,
                                thumb: thumb?.getBoundingClientRect().width,
                                meta: meta?.textContent,
                                detail: chip.querySelector(".mj_StagedAttachment_detail")?.textContent,
                                ellipsis: meta && getComputedStyle(meta).textOverflow,
                            };
                        }),
                    };
                });
                check(
                    `${name}: wrapping tray with 6px gaps and no overflow`,
                    geometry.wrap === "wrap" && geometry.gap === "6px" && geometry.overflow <= 1,
                );
                check(
                    `${name}: chips capped at 220px with compact padding and inline 20px remove`,
                    geometry.chips.every(
                        (c) =>
                            c.width <= 221 &&
                            c.height <= 35 &&
                            c.margin === "0px" &&
                            c.padding === "2px 4px 2px 8px" &&
                            c.removePosition !== "absolute" &&
                            near(c.removeWidth, 20),
                    ),
                );
                check(
                    `${name}: file name and size`,
                    geometry.chips[0]?.meta === "trace-results.json" && geometry.chips[0]?.detail === "47 KB",
                );
                check(`${name}: empty file error`, geometry.chips[1]?.detail === "That file is empty.");
                check(
                    `${name}: 28px thumbnail and preview button with name and size`,
                    near(geometry.chips[2]?.previewWidth, 28) &&
                        near(geometry.chips[2]?.previewHeight, 28) &&
                        near(geometry.chips[2]?.thumb, 28) &&
                        geometry.chips[2]?.meta === "chart.svg" &&
                        / B$/.test(geometry.chips[2]?.detail ?? ""),
                );
                check(`${name}: long name ellipsis`, geometry.chips[3]?.ellipsis === "ellipsis");
                console.log(
                    `${name}: chip heights ${geometry.chips.map((c) => c.height.toFixed(1)).join("/")}px, thumb ${geometry.chips[2]?.thumb}px, gap ${geometry.gap}`,
                );
                await page.screenshot({ path: path.join(out, `${name}-tray.png`) });
                await tray.getByRole("button", { name: "Remove empty-notes.txt" }).click();
                check(`${name}: removing one preserves the other files`, (await chips.count()) === 3);
                // The same two fixture startup probes allowed by shell.mjs; a drop must not upload.
                const unexpected = blocked.filter((request) => !EXPECTED_BLOCKED.has(request));
                check(
                    `${name}: no page errors or unexpected requests (${errors.join("; ")}; ${unexpected.join("; ")})`,
                    !errors.length && !unexpected.length,
                );
            } catch (error) {
                failures.push(`${name}: ${error.message}`);
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
assert.equal(failures.length, 0, failures.join("\n"));
console.log("chat drop: overlay, attachment chips, wrapping and removal pass in 8 views");
