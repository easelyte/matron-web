/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Regression checks for single-image hit testing, keyboard focus and reserved geometry. */
import { chromium, webkit } from "@playwright/test";
import { serve, openPage } from "./lib.mjs";
const { server, base } = await serve();
let failures = 0;
function check(name, ok, detail = "") {
    console.log(ok ? "PASS" : "FAIL", name, detail);
    if (!ok) failures++;
}
try {
    for (const engine of [chromium, webkit]) {
        const browser = await engine.launch();
        for (const width of [390, 1440]) {
            for (const look of ["new", "current"]) {
                const open = (cases) =>
                    openPage(browser, {
                        viewport: { width, height: 1800 },
                        theme: "light",
                        now: Date.parse("2026-06-10T10:42:00Z"),
                        url:
                            base +
                            "/?screen=chats&look.chats=" +
                            look +
                            "&look.shell=new&media=1&mediaCases=" +
                            cases +
                            "&theme=light",
                    });
                const label = engine.name() + " " + width + " " + look;
                const { page, context } = await open("aspect-user");
                const cards = page.locator(look === "new" ? ".mn_MediaCard" : ".mj_Image");
                for (const index of [0, 2]) {
                    const card = cards.nth(index);
                    await card.scrollIntoViewIfNeeded();
                    await card.locator("img").evaluate((img) => img.decode());
                    const tap = card.locator(".mn_MediaImageButton,.mj_ImageFrame");
                    const geometry = await card.evaluate((el) => {
                        // The new look's caption is its own bubble right after the card.
                        const cap = (
                            el.querySelector("figcaption") ??
                            el.closest(".mn_MediaWithCaption").querySelector(":scope > .mn_MediaCaption")
                        ).getBoundingClientRect();
                        const button = el.querySelector(".mn_MediaImageButton,.mj_ImageFrame").getBoundingClientRect();
                        const frame = el.querySelector(".mn_MediaSingle,.mj_ImageFrame").getBoundingClientRect();
                        const tile = el.querySelector(".mn_MediaTile,.mj_ImageFrame").getBoundingClientRect();
                        const x = cap.x + cap.width / 2,
                            y = cap.y + cap.height / 2;
                        return {
                            hit: [x, cap.x + 20].every(
                                (cx) => !!document.elementFromPoint(cx, y)?.closest(".mn_MediaCaption,figcaption"),
                            ),
                            bounded:
                                button.bottom <= frame.bottom + 0.1 &&
                                tile.bottom <= frame.bottom + 0.1 &&
                                button.bottom <= cap.top + 0.1,
                            x,
                            y,
                        };
                    });
                    check(label + " caption bounds " + index, geometry.hit && geometry.bounded, geometry);
                    await page.mouse.click(geometry.x, geometry.y);
                    check(
                        label + " caption does not open " + index,
                        (await page.locator("[role=dialog]").count()) === 0,
                    );
                    if (await page.locator("[role=dialog]").count()) await page.keyboard.press("Escape");
                    await page.keyboard.press("Tab");
                    await tap.evaluate((e) => e.blur());
                    const blurred = await card.screenshot();
                    await tap.focus();
                    const focused = await card.screenshot();
                    check(
                        label + " visible focus " + index,
                        (await tap.evaluate(
                            (e) => e.matches(":focus-visible") && parseFloat(getComputedStyle(e).outlineOffset) < 0,
                        )) && !blurred.equals(focused),
                    );
                    await tap.press("Enter");
                    await page.locator("[role=dialog]").waitFor();
                    await page.keyboard.press("Escape");
                    await page.locator("[role=dialog]").waitFor({ state: "hidden" });
                    check(label + " restored focus " + index, await tap.evaluate((e) => document.activeElement === e));
                    if (index === 2) {
                        await tap.click({ position: { x: 32, y: 32 } });
                        await page.locator("[role=dialog]").waitFor();
                        await page.keyboard.press("Escape");
                    }
                }
                await context.close();
                if (look !== "current") continue;
                const reservation = await open("reservation-user");
                const frames = reservation.page.locator(".mj_ImageFrame");
                await frames.first().waitFor();
                await reservation.page.locator(".mj_MediaLoading").first().waitFor();
                const measure = () =>
                    frames.evaluateAll((es) =>
                        es.map((e) => [e, e.closest(".mj_Image")].map((box) => [box.offsetWidth, box.offsetHeight])),
                    );
                const before = await measure();
                check(label + " all reservations mounted", before.length === 6);
                await reservation.page.evaluate(() => window.fixtureResumeMedia());
                await reservation.page.waitForFunction(() =>
                    [...document.querySelectorAll(".mj_ImageFrame")].every((e) => e.querySelector("img")?.complete),
                );
                const after = await measure();
                check(
                    label + " reservation",
                    JSON.stringify(before) === JSON.stringify(after),
                    JSON.stringify({ before, after }),
                );
                await reservation.context.close();
                const unknown = await open("unknown-user");
                const target = unknown.page.locator(".mj_ImageFrame");
                await target.locator("img").evaluate((e) => e.decode());
                const box = await target.boundingBox();
                check(label + " unknown target", box.width <= 45 && box.height <= 45, box);
                await unknown.context.close();
            }
        }
        await browser.close();
    }
} finally {
    server.close();
}
process.exitCode = failures ? 1 : 0;
