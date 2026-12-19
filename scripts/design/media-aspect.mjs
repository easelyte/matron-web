/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Extreme image geometry in real chat bubbles. */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import { serve, openPage, OUT } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
let failures = 0;
const out = OUT + "/media-aspect";
fs.mkdirSync(out, { recursive: true });
try {
    for (const width of [390, 1440]) {
        for (const role of ["user", "agent"]) {
            for (const look of ["new", "current"]) {
                const { page, context } = await openPage(browser, {
                    viewport: { width, height: 1000 },
                    theme: "light",
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url:
                        base +
                        "/?screen=chats&look.chats=" +
                        look +
                        "&look.shell=new&media=1&mediaCases=aspect-" +
                        role +
                        "&theme=light",
                });
                try {
                    const cards = page.locator(look === "new" ? ".mn_MediaCard" : ".mj_Image");
                    await cards.first().waitFor();
                    for (let i = 0; i < 4; i++) {
                        const card = cards.nth(i);
                        await card.scrollIntoViewIfNeeded();
                        const img = card.locator("img");
                        await img.waitFor();
                        await img.evaluate((el) => el.decode());
                        const m = await card.evaluate((el) => {
                            // The new look draws the caption as its own bubble right after the card.
                            const img = el.querySelector("img"),
                                cap =
                                    el.querySelector("figcaption") ??
                                    el.closest(".mn_MediaWithCaption")?.querySelector(":scope > .mn_MediaCaption");
                            const capStyle = getComputedStyle(cap);
                            const lines = Math.round(
                                (cap.getBoundingClientRect().height -
                                    parseFloat(capStyle.paddingTop) -
                                    parseFloat(capStyle.paddingBottom)) /
                                    parseFloat(capStyle.lineHeight),
                            );
                            const rect = (e) => e.getBoundingClientRect().toJSON();
                            const tap = el.querySelector(".mn_MediaImageButton, .mj_ImageFrame");
                            const boxes = [tap, tap.closest(".mn_MediaTile"), tap.closest(".mn_MediaSingle")].filter(
                                Boolean,
                            );
                            const transparent = boxes.every((box) => {
                                const style = getComputedStyle(box);
                                return (
                                    style.backgroundColor === "rgba(0, 0, 0, 0)" &&
                                    style.backgroundImage === "none" &&
                                    ["Top", "Right", "Bottom", "Left"].every(
                                        (side) => parseFloat(style["border" + side + "Width"]) === 0,
                                    )
                                );
                            });
                            return {
                                img: rect(img),
                                cap: rect(cap),
                                lines,
                                outside: !el.contains(cap),
                                card: rect(el),
                                native: [img.naturalWidth, img.naturalHeight],
                                tap: rect(tap),
                                transparent,
                            };
                        });
                        // Current look: the caption keeps a readable measure under the picture. New look:
                        // the caption is a bubble sized to its own text, so it wraps only at a readable
                        // measure, and lines up with the card on the sender's side.
                        const readable = Math.min(240, width * 0.6);
                        const captionOk =
                            look === "current"
                                ? m.cap.width >= (role === "user" && width === 390 ? 160 : readable) &&
                                  Math.abs(m.img.x - m.cap.x) < 3
                                : m.outside &&
                                  (m.lines === 1 || m.cap.width >= readable) &&
                                  (role === "user"
                                      ? Math.abs(m.card.x + m.card.width - m.cap.x - m.cap.width) < 1
                                      : Math.abs(m.card.x - m.cap.x) < 1);
                        const ok =
                            captionOk &&
                            m.img.height <= (width === 390 ? 240 : 320) + 1 &&
                            m.img.width <= m.native[0] + 1 &&
                            m.img.height <= m.native[1] + 1 &&
                            Math.min(m.tap.width, m.tap.height) >= 43.9 &&
                            ((m.img.width >= m.tap.width - 0.1 && m.img.height >= m.tap.height - 0.1) || m.transparent);
                        console.log(
                            width,
                            role,
                            look,
                            i,
                            ok ? "PASS" : "FAIL",
                            m.cap.width,
                            m.img.width,
                            m.img.height,
                            "transparent:",
                            m.transparent,
                        );
                        if (!ok) failures++;
                        await card.screenshot({ path: out + "/" + width + "-" + role + "-" + look + "-" + i + ".png" });
                    }
                } catch (e) {
                    console.error(e);
                    failures++;
                } finally {
                    await context.close();
                }
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
process.exitCode = failures ? 1 : 0;
