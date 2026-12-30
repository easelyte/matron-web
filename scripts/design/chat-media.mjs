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
const url = (theme, look, cases = "normal") =>
    `${base}/?screen=chats&look.chats=${look}&look.shell=new&media=1&mediaCases=${cases}&theme=${theme}`;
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

async function checkTiles(page, name, width, normal = false) {
    const visibleTiles = page.locator(".mn_MediaTile:not(.mn_MediaTile_hidden)");
    const painted = (el) => {
        const visible = (node) =>
            !!node &&
            getComputedStyle(node).visibility === "visible" &&
            getComputedStyle(node).display !== "none" &&
            node.getBoundingClientRect().width > 0;
        const img = el.querySelector("img");
        const video = el.querySelector("video");
        const face = el.querySelector(".mn_MediaNoPreview");
        const recovery = face?.querySelector(".mn_MediaRecovery");
        if (recovery) return visible(recovery) && visible(face.querySelector(".mn_MediaNoPreview_name"));
        return (
            (visible(img) && img.naturalWidth > 0) ||
            (visible(video) && video.readyState >= 2) ||
            (visible(face) &&
                visible(face.querySelector("svg")) &&
                ((el.closest(".mn_MediaGrid") && el.clientWidth < 120) ||
                    // A single card names the file and gives the size or reason; a grid tile
                    // keeps only the size or reason.
                    [...face.querySelectorAll("span")].filter((span) => visible(span) && span.textContent.trim())
                        .length === (el.closest(".mn_MediaGrid") ? 1 : 2)))
        );
    };
    const ids = await visibleTiles.evaluateAll((tiles) => tiles.map((tile) => tile.dataset.mediaEvent));
    check(name + " all expected visible tiles mounted", ids.length === (normal ? 12 : 4));
    let narrow = 0;
    for (const id of ids) {
        const media = page.locator(`.mn_MediaTile[data-media-event="${id}"]`);
        await media.scrollIntoViewIfNeeded();
        check(name + ` tile ${id} never blank`, !!(await media.evaluate(painted)));
        const metrics = await media.evaluate((el) => {
            const rect = (node) => node?.getBoundingClientRect().toJSON();
            const actions = el.querySelector(".mn_MediaActions");
            const recovery = el.querySelector(".mn_MediaRecovery");
            const download = actions?.querySelector(".mn_MediaDownload");
            const expand = actions?.querySelector(".mn_MediaExpand");
            const topmost = (button) => {
                if (!button || getComputedStyle(button).opacity === "0") return false;
                const r = button.getBoundingClientRect();
                return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("button") === button;
            };
            return {
                tile: rect(el),
                recovery: rect(recovery),
                recoveryTopmost: topmost(recovery),
                recoveryTouch: recovery && (() => {
                    const { x, y, width, height } = recovery.getBoundingClientRect();
                    const centerX = x + width / 2;
                    const centerY = y + height / 2;
                    return [-21.5, 0, 21.5].every((dx) =>
                        [-21.5, 0, 21.5].every((dy) =>
                            recovery.contains(document.elementFromPoint(centerX + dx, centerY + dy)),
                        ),
                    );
                })(),
                grid: !!el.closest(".mn_MediaGrid"),
                download: rect(download),
                expand: rect(expand),
                order: download?.nextElementSibling === expand,
                icons: [...(actions?.querySelectorAll("button svg") ?? [])].map(rect),
                expandTopmost: topmost(expand),
                downloadTopmost: topmost(download),
            };
        });
        const size = width === 390 ? 44 : 32;
        const icon = width === 390 ? 20 : 16;
        // Expand only: a desktop grid tile without room for both buttons and 16px of picture, or
        // any phone grid tile under 200px, where a centred play button would meet the pair.
        const onlyExpand = metrics.grid && metrics.tile.width < (width === 390 ? 200 : 2 * size + 4 + 12 + 16);
        if (metrics.recovery) {
            const { recovery, tile } = metrics;
            const touchTop = width === 390 ? recovery.y + recovery.height / 2 - 22 : recovery.top;
            const touchBottom = width === 390 ? recovery.y + recovery.height / 2 + 22 : recovery.bottom;
            check(
                name + ` tile ${id} recovery fits in its tile`,
                metrics.recoveryTopmost &&
                    recovery.left >= tile.left &&
                    recovery.right <= tile.right &&
                    touchTop >= tile.top &&
                    touchBottom <= tile.bottom &&
                    (width !== 390 || (metrics.recoveryTouch && recovery.height <= 32)),
            );
            const roomForCornerActions = tile.height >= 132 || tile.width >= 288;
            check(
                name + ` tile ${id} retains Expand when it fits`,
                Boolean(metrics.expand?.width) === roomForCornerActions,
            );
            if (metrics.download) {
                check(
                    name + ` tile ${id} retains Download when it fits`,
                    Boolean(metrics.download.width) === (roomForCornerActions && !onlyExpand),
                );
            }
            for (const [action, topmost] of [
                [metrics.expand, metrics.expandTopmost],
                [metrics.download, metrics.downloadTopmost],
            ]) {
                if (!action?.width) continue;
                check(
                    name + ` tile ${id} corner action remains usable beside recovery`,
                    topmost &&
                        close(action.width, size) &&
                        close(action.height, size) &&
                        (action.bottom <= touchTop || action.left >= recovery.right),
                );
            }
            continue;
        }
        if (onlyExpand) narrow++;
        check(
            name + ` tile ${id} button geometry and order`,
            !!metrics.expand &&
                !!metrics.download &&
                metrics.order &&
                metrics.expandTopmost &&
                close(metrics.expand.width, size) &&
                close(metrics.expand.height, size) &&
                close(metrics.tile.right - metrics.expand.right, 6) &&
                close(metrics.expand.top - metrics.tile.top, 6) &&
                (onlyExpand
                    ? metrics.download.width === 0
                    : metrics.downloadTopmost &&
                      close(metrics.download.width, size) &&
                      close(metrics.download.height, size) &&
                      close(metrics.expand.left - metrics.download.right, 4) &&
                      close(metrics.download.top, metrics.expand.top)) &&
                metrics.icons.every((r, index) =>
                    onlyExpand && index === 0 ? r.width === 0 : close(r.width, icon) && close(r.height, icon),
                ),
        );
    }
    if (normal) check(name + " narrow grid test exercised on phone", width !== 390 || narrow > 0);
}

async function checkFailures(page, name, cases) {
    const tile = (seq) => page.locator(`.mn_MediaTile[data-media-event="${seq}"]`);
    const cards = page.locator(".mn_MediaCard");
    check(name + " four failure cards", (await cards.count()) === 4);
    await checkTiles(page, name, page.viewportSize().width);
    const expected =
        cases === "images"
            ? [
                  [15, "Image unavailable"],
                  [17, "Image unavailable"],
              ]
            : [
                  [18, "Can't play here"],
                  [19, "Couldn't load"],
                  [20, "12.4 MB"],
              ];
    for (const [seq, text] of expected) {
        const media = tile(seq);
        if (!(await media.count())) {
            check(name + ` failure ${seq}: ${text}`, false);
            continue;
        }
        await media.scrollIntoViewIfNeeded();
        const face = media.locator(".mn_MediaNoPreview_reason");
        try {
            await page.waitForFunction(
                ({ seq, text }) =>
                    document.querySelector(`[data-media-event="${seq}"] .mn_MediaNoPreview_reason`)?.textContent ===
                    text,
                { seq, text },
                { timeout: 1500 },
            );
        } catch {}
        check(name + ` failure ${seq}: ${text}`, (await face.count()) === 1 && (await face.textContent()) === text);
    }
    if (cases === "images") {
        for (const seq of [14, 16]) {
            const media = tile(seq);
            if (!(await media.count())) {
                check(name + ` original fallback ${seq}`, false);
                continue;
            }
            try {
                await imagesLoaded(media);
            } catch {}
            check(
                name + ` original fallback ${seq}`,
                await media
                    .locator("img")
                    .evaluateAll((imgs) => imgs.length === 1 && imgs.every((img) => img.naturalWidth > 0)),
            );
        }
        return;
    }
    const hanging = tile(21);
    await hanging.scrollIntoViewIfNeeded();
    let timedOut = false;
    if (await hanging.locator(".mn_MediaNoPreview_reason").count()) {
        try {
            await page.waitForFunction(
                () =>
                    document.querySelector('[data-media-event="21"] .mn_MediaNoPreview_reason')?.textContent ===
                    "Couldn't load",
                null,
                { timeout: 22_000 },
            );
            timedOut = true;
        } catch {}
    }
    check(name + " hanging request times out", timedOut);
    const tries = (await calls(page)).full.filter((id) => id === "fixture-clip-4").length;
    await page.evaluate(() => window.fixtureResumeMedia());
    const viewport = page.viewportSize();
    await page.setViewportSize({ ...viewport, height: 480 });
    await tile(18).scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await hanging.scrollIntoViewIfNeeded();
    try {
        await hanging.locator("video.mn_MediaReady").waitFor({ timeout: 3000 });
    } catch {}
    check(
        name + " hanging request retries on re-entry",
        (await calls(page)).full.filter((id) => id === "fixture-clip-4").length > tries &&
            (await hanging.locator("video").evaluateAll((videos) => videos.some((v) => v.readyState >= 2))),
    );
    await page.setViewportSize(viewport);
    const download = page.waitForEvent("download");
    await tile(18).getByRole("button", { name: "Download", exact: true }).click();
    check(
        name + " undecodable video downloads its original file",
        (await download).suggestedFilename() === "Clip 3.webm",
    );
    check(
        name + " failed video has a Retry action",
        (await tile(19).getByRole("button", { name: "Retry", exact: true }).count()) === 1,
    );
}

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
                await scroller.evaluate((el) => (el.scrollTop = 0));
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
                    // The caption is its own bubble right after the card, not inside it.
                    const caption = await bounds(
                        card.locator("xpath=following-sibling::*[1][contains(@class, 'mn_MediaCaption')]"),
                    );
                    check(name + ` single ${index} cap`, image.height <= cap + 1);
                    check(name + ` single ${index} aspect`, close(image.width, image.height * ratio));
                    check(
                        name + ` single ${index} no letterbox`,
                        image.width <= frame.width + 1 && image.height <= frame.height + 1,
                    );
                    check(name + ` single ${index} card hugs the picture`, close(outer.width, image.width));
                    check(
                        name + ` single ${index} caption bubble under the card`,
                        !!caption &&
                            // A long caption keeps a readable measure; a short one hugs its own text.
                            (index === 0 ? caption.width >= 230 : caption.width < outer.width - 40) &&
                            close(caption.x, outer.x) &&
                            caption.y >= outer.y + outer.height - 0.5 &&
                            caption.y <= outer.y + outer.height + 6.5,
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
                    // A captioned grid is bare like any other: no card border around it.
                    check(name + ` grid ${size} width`, close(g.width, Math.min(cap * 1.5, lane.width)));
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
                const tileFor = (seq) => page.locator(`.mn_MediaTile[data-media-event="${seq}"]`);
                await checkTiles(page, name, width, true);
                for (let i = 0; i < (await cards.count()); i++) {
                    const card = cards.nth(i);
                    await card.scrollIntoViewIfNeeded();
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
                                v.currentTime > 0 &&
                                v.currentTime <= 0.1 &&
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
                        (await big.locator(".mn_MediaNoPreview_reason").count()) === 1 &&
                            (await big.locator(".mn_MediaNoPreview_reason").textContent()) === "3.0 MB",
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
                const expand = video.getByRole("button", { name: "Open Clip 1.webm full screen" });
                check(name + " expand available", await expand.isVisible());
                const videoDownload = video.getByRole("button", { name: "Download Clip 1.webm" });
                let videoSaved = false;
                if (await videoDownload.isVisible()) {
                    const downloaded = page.waitForEvent("download");
                    await videoDownload.click();
                    videoSaved = (await downloaded).suggestedFilename() === "Clip 1.webm";
                }
                check(name + " video download saves original name", videoSaved);
                check(
                    name + " video download does not play or open row menu",
                    (await video.locator("video[controls]").count()) === 0 &&
                        (await page.getByRole("menu").count()) === 0,
                );
                // The old expand glyph still opens a viewer, so keep running the remaining checks on main.
                await video.locator(".mn_MediaExpand").click();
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
                check(
                    name + " expand did not play video or open row menu",
                    (await video.locator("video[controls]").count()) === 0 &&
                        (await page.getByRole("menu").count()) === 0,
                );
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
                const imageTile = tileFor(1);
                const download = imageTile.getByRole("button", { name: "Download Landscape 1.png" });
                let imageSaved = false;
                if (await download.count()) {
                    const downloaded = page.waitForEvent("download");
                    await download.click();
                    imageSaved = (await downloaded).suggestedFilename() === "Landscape 1.png";
                }
                check(name + " download saves original name", imageSaved);
                check(
                    name + " download did not open viewer or row menu",
                    (await viewer.count()) === 0 && (await page.getByRole("menu").count()) === 0,
                );
                const imageExpand = imageTile.getByRole("button", { name: "Open Landscape 1.png full screen" });
                let selectedImage = false;
                if (await imageExpand.count()) {
                    await imageExpand.click();
                    await viewer.waitFor();
                    selectedImage =
                        (await viewer.getByRole("tab", { name: "Landscape 1.png" }).getAttribute("aria-selected")) ===
                        "true";
                    await viewer.getByRole("button", { name: "Close", exact: true }).click();
                    await viewer.waitFor({ state: "detached" });
                }
                check(name + " image expand selects item", selectedImage);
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
                    name + " old frame and caption use shared cap",
                    (await frame.evaluate(
                        (el, cap) =>
                            el.style.aspectRatio === "360 / 600" && getComputedStyle(el).maxHeight === `${cap}px`,
                        cap,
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
                check(
                    name + " old figure geometry",
                    oldBounds.every(
                        ([fw, fh, iw, ih, imgw, imgh]) =>
                            fw >= 230 && ih <= cap + 1 && imgh <= cap + 1 && imgw <= fw + 1,
                    ),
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
            for (const cases of ["images", "videos"]) {
                const failure = await openPage(browser, { viewport, theme, now, url: url(theme, "new", cases) });
                try {
                    await checkFailures(failure.page, name + " " + cases, cases);
                    check(name + " " + cases + " no page errors", failure.errors.length === 0);
                } catch (error) {
                    check(name + " " + cases + ": " + error.message, false);
                } finally {
                    await failure.context.close();
                }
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
