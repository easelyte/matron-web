/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Chat media geometry and data usage, with the same network-free landscape fixture in both looks.
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { OUT, ensureDesign, openPage, serve } from "./lib.mjs";

ensureDesign();
const out = path.join(OUT, "chat-media");
fs.mkdirSync(out, { recursive: true });

const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
let checked = 0;
const check = (name, pass) => {
    checked++;
    if (!pass) failures.push(name);
};
const close = (a, b) => Math.abs(a - b) <= 1;
const now = Date.parse("2026-06-10T10:42:00Z");
const portrait = "fixture-landscape-360-600-1";
const hidden = "fixture-landscape-640-480-10";
const url = (theme, look) => `${base}/?screen=chats&look.chats=${look}&look.shell=new&media=1&theme=${theme}`;
const calls = (page) => page.evaluate(() => window.fixtureMediaCalls);
const imagesLoaded = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    await locator.locator("img").first().waitFor({ timeout: 5000 });
    await locator
        .locator("img")
        .first()
        .evaluate((img) => img.decode());
};
const bounds = (loc) => loc.boundingBox();

try {
    for (const width of [1440, 390]) {
        const cap = width === 390 ? 240 : 320;
        const viewport = { width, height: width === 390 ? 844 : 1000 };
        for (const theme of ["light", "dark"]) {
            const name = `${width}/${theme}`;
            const { page, context, errors, blocked } = await openPage(browser, {
                viewport,
                theme,
                now,
                url: url(theme, "new"),
            });
            page.setDefaultTimeout(7000);
            try {
                const cards = page.locator(".mn_MediaCard");
                const cardFor = (id) => cards.filter({ has: page.locator(`.mn_MediaTile[data-media-event="${id}"]`) });
                await cards.first().waitFor({ timeout: 5000 });
                check(name + " six grouped media cards", (await cards.count()) === 6);
                const anchors = await page
                    .locator(".mj_ChatView_timeline [data-event-id]")
                    .evaluateAll((els) => els.map((el) => Number(el.dataset.eventId)).sort((a, b) => a - b));
                check(
                    name + " each event retains exactly one anchor",
                    anchors.length === 13 && anchors.every((id, i) => id === i + 1),
                );
                check(
                    name + " first event of each card has its sender line",
                    await cards.evaluateAll((els) =>
                        els.every((el) => el.closest("li")?.querySelector(".mj_SenderName")),
                    ),
                );
                const startCalls = await calls(page);
                check(name + " offscreen portrait not downloaded", !startCalls.preview.includes(portrait));
                const scroller = page.locator(".mj_ChatView_messagePanel");
                await scroller.hover();
                await page.mouse.wheel(0, -2000);
                await page.waitForFunction(() => document.querySelector(".mj_ChatView_messagePanel").scrollTop < 50);
                for (const [index, ratio] of [
                    [0, 360 / 600],
                    [1, 960 / 240],
                ]) {
                    const card = cardFor(index + 1);
                    await imagesLoaded(card);
                    const frame = await bounds(card.locator(".mn_MediaSingle"));
                    const image = await bounds(card.locator("img"));
                    const outer = await bounds(card);
                    const caption = await bounds(card.locator(".mn_MediaCaption"));
                    check(name + ` single ${index} cap`, image.height <= cap + 1);
                    check(name + ` single ${index} aspect`, close(image.width, image.height * ratio));
                    check(
                        name + ` single ${index} no letterbox`,
                        close(image.width, frame.width) && close(image.height, frame.height),
                    );
                    check(name + ` single ${index} hugs image`, close(outer.width, image.width + 2));
                    check(
                        name + ` single ${index} caption within border`,
                        caption.x >= outer.x + 0.9 &&
                            caption.x + caption.width <= outer.x + outer.width - 0.9 &&
                            caption.y >= frame.y + frame.height - 1 &&
                            caption.y + caption.height <= outer.y + outer.height - 0.9,
                    );
                }
                for (const [size, seq] of [
                    [3, 3],
                    [4, 6],
                    [2, 12],
                ]) {
                    if (size === 2) {
                        await scroller.hover();
                        await page.mouse.wheel(0, 3000);
                    }
                    const card = cardFor(seq);
                    await card.waitFor();
                    await card.scrollIntoViewIfNeeded();
                    const photoCount = size === 2 ? 1 : size;
                    await card
                        .locator("img")
                        .nth(photoCount - 1)
                        .waitFor();
                    check(
                        name + ` grid ${size} decoded preview tiles`,
                        await card.locator("img").evaluateAll(async (images) => {
                            await Promise.all(images.map((image) => image.decode()));
                            return images.every(
                                (image) => image.naturalWidth > 0 && getComputedStyle(image).objectFit === "cover",
                            );
                        }),
                    );
                    const grid = card.locator(".mn_MediaGrid");
                    const metrics = await grid.evaluate((el) => {
                        const rect = (e) => e.getBoundingClientRect().toJSON();
                        return {
                            grid: rect(el),
                            gap: parseFloat(getComputedStyle(el).gap),
                            space: parseFloat(getComputedStyle(el).getPropertyValue("--matron-space-2")),
                            tiles: [...el.querySelectorAll(".mn_MediaTile:not(.mn_MediaTile_hidden)")].map(rect),
                            lane: rect(el.closest(".mj_EventTile_content")),
                        };
                    });
                    const { grid: g, tiles, gap, space, lane } = metrics;
                    check(name + ` grid ${size} height`, close(g.height, size === 2 ? cap / 2 : cap));
                    check(name + ` grid ${size} width`, close(g.width + 2, Math.min(cap * 1.5, lane.width)));
                    check(
                        name + ` grid ${size} count and gap`,
                        tiles.length === size && close(gap, space) && close(tiles[1].x - tiles[0].right, gap),
                    );
                    if (size === 3) {
                        check(
                            name + " 3 spans",
                            close(tiles[0].height, g.height) &&
                                close(tiles[0].width, tiles[1].width * 2) &&
                                close(tiles[2].y - tiles[1].bottom, gap),
                        );
                    } else {
                        check(
                            name + ` grid ${size} equal tiles`,
                            close(tiles[0].width, tiles[1].width) && close(tiles[0].height, tiles[1].height),
                        );
                    }
                    if (size === 3) {
                        // Nested tile context menus still address their own event, not the first
                        // event that owns the outer sender row.
                        await card.locator('.mn_MediaTile[data-media-event="4"]').click({ button: "right" });
                        await page.getByRole("menuitem", { name: "View source" }).click();
                        const source = page.getByRole("dialog", { name: "Event source" });
                        await source.waitFor();
                        check(
                            name + " tile menu targets its own event",
                            (await source.locator(".mj_EventSource_metaValue").first().textContent()) === "4",
                        );
                        await source.locator(".mj_EventSource_close").click();
                    }
                    if (size === 4) {
                        check(
                            name + " 4 rows",
                            close(tiles[2].y - tiles[0].bottom, gap) &&
                                close(tiles[2].x, tiles[0].x) &&
                                close(tiles[3].x, tiles[1].x),
                        );
                        check(name + " overflow +1", (await card.locator(".mn_MediaMore").textContent()) === "+1");
                    }
                }
                const video = cardFor(11);
                await video.scrollIntoViewIfNeeded();
                await video.locator("video").waitFor();
                await page.waitForFunction(
                    () =>
                        /\d+:\d{2}/.test(
                            document.querySelector('.mn_MediaTile[data-media-event="11"] .mn_MediaDuration')
                                ?.textContent ?? "",
                        ),
                    null,
                    { timeout: 7000 },
                );
                for (let i = 0; i < (await cards.count()); i++) {
                    const card = cards.nth(i);
                    await card.scrollIntoViewIfNeeded();
                    await card.evaluate((el) =>
                        Promise.all([...el.querySelectorAll("img")].map((img) => img.decode())),
                    );
                    await card.screenshot({ path: path.join(out, `${width}-${theme}-card${i + 1}.png`) });
                }
                const play = video.getByRole("button", { name: "Play Clip 1.webm" });
                const p = await bounds(play),
                    tile = await bounds(video.locator(".mn_MediaTile"));
                check(
                    name + " play centered",
                    close(p.x + p.width / 2, tile.x + tile.width / 2) &&
                        close(p.y + p.height / 2, tile.y + tile.height / 2),
                );
                check(name + " play tap target", p.width === 44 && p.height === 44);
                check(name + " duration", (await video.locator(".mn_MediaDuration").textContent()) === "0:03");
                check(
                    name + " poster video metadata",
                    await video
                        .locator("video")
                        .evaluate(
                            (v) =>
                                v.preload === "metadata" &&
                                v.muted &&
                                !v.controls &&
                                v.currentTime === 0 &&
                                v.readyState >= 2,
                        ),
                );
                const before = await calls(page);
                check(
                    name + " only previews for image cards",
                    before.preview.includes(portrait) &&
                        before.preview.length >= 2 &&
                        !before.full.some((id) => id.startsWith("fixture-landscape")),
                );
                check(name + " hidden fifth not fetched", !before.preview.includes(hidden));
                // A 3 MB clip loads its first frame on a laptop (limit 8 MB), not on a phone (2 MB).
                const phone = width === 390;
                check(
                    name + " small clip downloaded, 3 MB clip only on a laptop",
                    before.full.includes("fixture-clip-1") && before.full.includes("fixture-clip-2") === !phone,
                );
                const big = cardFor(12);
                if (phone) {
                    check(
                        name + " large clip size label",
                        (await big.locator(".mn_MediaDuration").textContent()) === "3.0 MB",
                    );
                    check(name + " large clip no video before play", (await big.locator("video").count()) === 0);
                } else {
                    await big.locator("video").waitFor();
                    await page.waitForFunction(() =>
                        [...document.querySelectorAll(".mn_MediaTile video")].every((v) => v.readyState >= 1),
                    );
                    check(
                        name + " 3 MB clip shows its length on a laptop",
                        (await big.locator(".mn_MediaDuration").textContent()) === "0:03",
                    );
                }
                const expand = video.getByRole("button", { name: "Open video full screen" });
                check(name + " expand available", await expand.isVisible());
                await expand.click();
                const viewer = page.locator(".mn_MediaViewer");
                await viewer.waitFor();
                await viewer.locator("video").waitFor();
                check(name + " video viewer opens", (await viewer.locator("video[controls]").count()) === 1);
                check(
                    name + " strip video badge",
                    (await viewer.locator(".mj_MediaViewer_thumb .mn_MediaPlay").count()) === 2,
                );
                await viewer.getByRole("button", { name: "Close", exact: true }).click();
                await viewer.waitFor({ state: "detached" });
                await play.click();
                await video.locator("video[controls]").waitFor();
                const player = await bounds(video.locator("video[controls]"));
                check(
                    name + " inline play same box",
                    close(player.width, tile.width) && close(player.height, tile.height),
                );
                check(
                    name + " inline controls attributes",
                    await video.locator("video").evaluate((v) => v.controls && v.playsInline && v.autoplay),
                );
                await big.getByRole("button", { name: "Play Clip 2.webm" }).click();
                await big.locator("video[controls]").waitFor();
                check(name + " clip downloads on play", (await calls(page)).full.includes("fixture-clip-2"));
                const filesToggle = page.getByRole("button", { name: "Media, files and links" });
                if (!(await filesToggle.isVisible())) {
                    await page.getByRole("button", { name: "Conversation actions" }).click();
                    await page.getByRole("menuitem", { name: /^(Media|Media, files & links)$/ }).click();
                } else await filesToggle.click();
                const sheet = page.locator(".mj_MediaBrowser");
                await sheet.getByRole("tab", { name: "Files" }).click();
                const rows = sheet.locator(".mj_MediaBrowser_file");
                await rows.first().waitFor();
                check(
                    name + " Files rows with thumbnails",
                    (await rows.count()) === 13 && (await rows.locator(".mn_MediaThumb").count()) === 13,
                );
                const thumbs = await rows
                    .locator(".mn_MediaThumb")
                    .evaluateAll((els) => els.map((el) => ({ width: el.offsetWidth, height: el.offsetHeight })));
                check(
                    name + " Files thumbnail dimensions",
                    thumbs.every((t) => t.width === 40 && t.height === 40),
                );
                check(name + " Files video badge", (await rows.locator(".mn_MediaPlay").count()) === 2);
                check(
                    name + " sheets and strip still use previews",
                    !(await calls(page)).full.some((id) => id.startsWith("fixture-landscape")),
                );
                await sheet.getByRole("button", { name: "Done" }).click();
                await scroller.hover();
                await page.mouse.wheel(0, -450);
                const overflow = cardFor(6).locator(".mn_MediaMore");
                await overflow.click();
                await viewer.waitFor();
                await viewer.locator(".mj_MediaViewer_img").waitFor();
                check(
                    name + " fourth item opens original only on click",
                    (await calls(page)).full.includes("fixture-landscape-640-480-9"),
                );
                await viewer.getByRole("button", { name: "Next file" }).click();
                check(
                    name + " fifth tab selected",
                    await viewer
                        .getByRole("tab", { name: "Landscape 10.png" })
                        .evaluate((el) => el.getAttribute("aria-selected") === "true"),
                );
                await page.waitForFunction((id) => window.fixtureMediaCalls.full.includes(id), hidden, {
                    timeout: 7000,
                });
                check(name + " fifth item reachable in viewer", (await calls(page)).full.includes(hidden));
                await viewer.getByRole("button", { name: "Close", exact: true }).click();
                check(name + " no page errors", errors.length === 0);
                check(
                    name + " no media network requests",
                    blocked.every((request) => !request.includes("/media/")),
                );
            } catch (error) {
                check(name + ": " + error.message, false);
            } finally {
                await context.close();
            }

            const old = await openPage(browser, { viewport, theme, now, url: url(theme, "current") });
            try {
                const figures = old.page.locator(".mj_Image");
                await figures.first().waitFor();
                check(name + " old figure count", (await figures.count()) === 11);
                check(name + " old media DOM", (await old.page.locator(".mn_MediaCard").count()) === 0);
                const first = figures.first();
                const frame = first.locator(".mj_ImageFrame_sized");
                await frame.locator("img").waitFor();
                check(
                    name + " old frame and caption unchanged",
                    (await frame.evaluate(
                        (el) => el.style.aspectRatio === "360 / 600" && getComputedStyle(el).maxHeight === "520px",
                    )) && (await first.locator("figcaption").count()) === 1,
                );
                const oldBounds = await figures.evaluateAll((els) =>
                    els.slice(0, 2).map((fig) => {
                        const frame = fig.querySelector(".mj_ImageFrame");
                        const img = frame.querySelector("img");
                        const bounds = (el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height];
                        return [...bounds(fig), ...bounds(frame), ...bounds(img)];
                    }),
                );
                const expected =
                    width === 1440
                        ? [
                              [560, 541, 312, 520, 312, 520],
                              [560, 161, 560, 140, 560, 140],
                          ]
                        : [
                              [296.39, 531.98, 296.39, 493.98, 296.39, 493.98],
                              [296.39, 95.09, 296.39, 74.09, 296.39, 74.09],
                          ];
                check(
                    name + " old figure geometry matches main",
                    oldBounds.every((values, i) => values.every((value, j) => close(value, expected[i][j]))),
                );
                check(
                    name + " old full image loader",
                    (await calls(old.page)).full.includes(portrait) && (await calls(old.page)).preview.length === 0,
                );
            } catch (error) {
                check(name + " old: " + error.message, false);
            } finally {
                await old.context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`chat-media: ${checked - failures.length}/${checked} checks passed`);
for (const failure of failures) console.error("FAIL", failure);
if (failures.length && process.argv.includes("--strict")) process.exitCode = 1;
