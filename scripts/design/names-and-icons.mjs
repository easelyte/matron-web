/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The user's own touches: a project's emoji and colour, a chat's name and icon. Run after
 * build:design. Each is measured against the same screen without it, at 390 and 1280 in both themes:
 *   - a project tile keeps its size, no two of the eight colours look alike, and the icon reads on each;
 *   - a chat's row, its header and its rail pin keep their size and place;
 *   - the two sheets share their field, tile and button sizes, are 44px to a finger and 16px to type
 *     in, and the colours work from the keyboard;
 *   - a refused save says so and keeps what was typed;
 *   - none of it is offered by a journal without the features.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const output = path.join(OUT, "names-and-icons");
const now = Date.parse("2026-06-10T10:42:00Z");
const NEW = ["shell", "chats", "projects", "mission", "tasks"].map((screen) => `look.${screen}=new`).join("&");
const COLOURS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];

fs.mkdirSync(output, { recursive: true });
const browser = await chromium.launch();
const { server, base } = await serve();

/** Each match's box and type, in the page's pixels. */
const boxes = (page, selector) =>
    page.locator(selector).evaluateAll((all) =>
        all.map((element) => {
            const { x, y, width, height } = element.getBoundingClientRect();
            const { fontSize, fontWeight, borderRadius, paddingLeft } = getComputedStyle(element);
            return { x, y, width, height, fontSize, fontWeight, borderRadius, paddingLeft };
        }),
    );

/** The painted colours of each project colour, as linear RGB: its tile and the icon on it. */
const paints = (page) =>
    page.evaluate((names) => {
        const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        const linear = (colour) => {
            ctx.fillStyle = colour;
            ctx.fillRect(0, 0, 1, 1);
            return [...ctx.getImageData(0, 0, 1, 1).data]
                .slice(0, 3)
                .map((v) => v / 255)
                .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
        };
        const tile = document.querySelector(".mn_PxAllGrid .mn_PxArt:not(:has(img))");
        const was = tile.dataset.projectColour;
        const read = names.map((name) => {
            tile.dataset.projectColour = name;
            const { backgroundColor, color } = getComputedStyle(tile);
            return { name, tint: linear(backgroundColor), ink: linear(color) };
        });
        if (was) tile.dataset.projectColour = was;
        else delete tile.dataset.projectColour;
        return read;
    }, COLOURS);

const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
function contrast(a, b) {
    const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
}
/** How different two colours look (distance in OKLab, times 100). */
function apart(a, b) {
    const lab = ([r, g, b]) => {
        const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
        const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
        const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
        return [
            0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
        ];
    };
    const [p, q] = [lab(a), lab(b)];
    return 100 * Math.hypot(...p.map((v, i) => v - q[i]));
}

for (const width of [390, 1280]) {
    for (const theme of ["light", "dark"]) {
        const phone = width === 390;
        const key = `${width}-${theme}`;
        const open = async (query) => {
            const { context, page, errors } = await openPage(browser, {
                viewport: { width, height: 844 },
                now,
                theme,
                url: `${base}/?${query}&theme=${theme}&platform=${phone ? "iphone" : "web"}&${NEW}`,
            });
            return {
                page,
                shot: (name) => page.screenshot({ path: path.join(output, `${name}-${key}.png`) }),
                close: async () => {
                    assert.deepEqual(errors, [], `${key} ${query}: page errors`);
                    await context.close();
                },
            };
        };
        /** Runs `read` on the screen with the user's touches and without once `shown` is there, and gives both. */
        const both = async (query, name, shown, read) => {
            const results = [];
            for (const looks of ["plain", "1"]) {
                const { page, shot, close } = await open(`${query}&looks=${looks}`);
                await page.locator(shown).first().waitFor();
                results.push(await read(page));
                if (looks === "1") await shot(name);
                await close();
            }
            return results;
        };

        // ---- Projects ----
        const tiles = async (page) => {
            if (phone) await page.getByRole("button", { name: "Choose a page" }).click();
            await page
                .locator(phone ? ".mn_PxSheet .mn_PxNav" : ".mn_PxSide .mn_PxNav")
                .filter({ hasText: "All projects" })
                .click();
            await page.getByRole("tab", { name: "Tiles" }).click();
            await page.locator(".mn_PxAllGrid .mn_PxArt img").first().waitFor();
            return {
                card: (await boxes(page, ".mn_PxAllGrid .mn_PxCard"))[0],
                art: await boxes(page, ".mn_PxAllGrid .mn_PxArt"),
                emoji: await page.locator(".mn_PxAllGrid .mn_PxArt_emoji").count(),
                overPicture: await page.locator(".mn_PxArt:has(img) .mn_PxArt_emoji").count(),
                paints: await paints(page),
            };
        };
        const [bareTiles, ownTiles] = await both("screen=projects&directory=1", "project-tiles", ".mn_PxCard", tiles);
        assert.equal(bareTiles.emoji, 0, `${key}: no emoji without one`);
        assert.ok(ownTiles.emoji >= 6, `${key}: the tiles show their emoji`);
        assert.equal(ownTiles.overPicture, 0, `${key}: a picture wins over the emoji`);
        assert.deepEqual(ownTiles.card, bareTiles.card, `${key}: a tile keeps its size`);
        assert.deepEqual(new Set(ownTiles.art.map(({ height }) => height)), new Set([bareTiles.art[0].height]));
        let nearest = Infinity;
        for (const [i, { name, tint, ink }] of ownTiles.paints.entries()) {
            assert.ok(contrast(tint, ink) >= 3, `${key}: the icon on ${name} reads (${contrast(tint, ink)})`);
            for (const other of ownTiles.paints.slice(0, i)) {
                const distance = apart(tint, other.tint);
                nearest = Math.min(nearest, distance);
                assert.ok(distance >= 1.9, `${key}: ${name} and ${other.name} look alike (${distance})`);
            }
        }

        const project = async (page) => ({
            head: (await boxes(page, ".mn_PageHead"))[0],
            tile: await boxes(page, ".mn_PageHead .mn_PjTile"),
            line: (await boxes(page, ".mn_PageHead h1"))[0],
        });
        const [bareHead, ownHead] = await both("screen=project", "project-page", ".mn_PageTitle", project);
        assert.equal(bareHead.tile.length, 0);
        assert.equal(ownHead.tile.length, 1, `${key}: the project page shows its tile`);
        assert.equal(ownHead.head.height, bareHead.head.height, `${key}: the project header keeps its height`);
        assert.equal(ownHead.line.height, bareHead.line.height, `${key}: and its title line`);

        // ---- The two sheets ----
        const controls = async (page) => ({
            input: (await boxes(page, '[role="dialog"] .mn_Field_input'))[0],
            label: (await boxes(page, '[role="dialog"] .mn_Field_label'))[0],
            tile: (await boxes(page, '[role="dialog"] .mn_EmojiTile'))[0],
            button: (await boxes(page, '[role="dialog"] .mn_PillButton')).at(-1),
        });
        const sized = (parts) =>
            Object.fromEntries(
                Object.entries(parts).map(([part, { height, fontSize, fontWeight, borderRadius, paddingLeft }]) => [
                    part,
                    { height, fontSize, fontWeight, borderRadius, paddingLeft },
                ]),
            );

        const rename = await open("screen=project&looks=1");
        await rename.page.getByRole("button", { name: "Project actions" }).first().click();
        await rename.page.getByRole("menuitem", { name: /Rename/ }).click();
        const colours = rename.page.getByRole("radiogroup", { name: "Colour" });
        await colours.waitFor();
        const renameParts = sized(await controls(rename.page));
        assert.deepEqual(await colours.getByRole("radio").evaluateAll((all) => all.map((r) => r.ariaLabel)), [
            ...COLOURS.map((name) => name[0].toUpperCase() + name.slice(1)),
            "No colour",
        ]);
        const swatches = await boxes(rename.page, ".mn_Swatch");
        for (const { width: w, height: h } of swatches) assert.deepEqual([w, h], [44, 44], `${key}: swatch size`);
        if (!phone) assert.equal(new Set(swatches.map(({ y }) => y)).size, 1, `${key}: the colours are one line`);
        const chosen = () => colours.getByRole("radio", { checked: true }).evaluate((radio) => radio.ariaLabel);
        const before = await chosen();
        await colours.getByRole("radio", { checked: true }).focus();
        await rename.page.keyboard.press("ArrowRight");
        assert.notEqual(await chosen(), before, `${key}: the arrow keys move between colours`);
        await rename.shot("rename-project");
        await rename.close();

        const chat = await open("screen=chats&looks=error");
        const chatMenu = async (page) => {
            await page
                .locator(".mj_ChatHeader")
                .getByRole("button", { name: /More|actions|options/i })
                .last()
                .click();
            await page.getByRole("menuitem").first().waitFor();
        };
        await chatMenu(chat.page);
        await chat.page.getByRole("menuitem", { name: /Name and icon/ }).click();
        const sheet = chat.page.getByRole("dialog", { name: "Name and icon" });
        await sheet.getByRole("textbox", { name: /Name/ }).waitFor();
        const nameParts = await controls(chat.page);
        assert.deepEqual(sized(nameParts), renameParts, `${key}: the two sheets' controls are one size`);
        assert.equal(nameParts.tile.width, 44);
        assert.equal(nameParts.input.fontSize, phone ? "16px" : "13px", `${key}: text size in the field`);
        await sheet.getByRole("textbox", { name: /Name/ }).fill("Another name");
        await sheet.getByRole("button", { name: "Save" }).click();
        await sheet.getByRole("alert").waitFor();
        assert.equal(await sheet.getByRole("textbox", { name: /Name/ }).inputValue(), "Another name");
        assert.equal(await chat.page.locator(".mn_ChatRow_title", { hasText: "Another name" }).count(), 0);
        await chat.shot("name-and-icon");
        await chat.close();

        // ---- Chats ----
        const list = async (page) => ({
            rows: await boxes(page, ".mn_ChatRow"),
            titles: await page.locator(".mn_ChatRow_title").allTextContents(),
            // An emoji and an initial have their own text sizes; the circle is the same.
            pins: (await boxes(page, ".mn_RailPin_avatar")).map(({ x, y, width, height }) => [x, y, width, height]),
        });
        const [bareList, ownList] = await both("screen=chats&list=1", "chat-list", ".mn_ChatRow", list);
        assert.ok(ownList.titles.some((title) => title.includes("Chat list rewrite")));
        assert.ok(!bareList.titles.some((title) => title.includes("Chat list rewrite")));
        assert.deepEqual(ownList.rows, bareList.rows, `${key}: the rows keep their size and place`);
        assert.deepEqual(ownList.pins, bareList.pins, `${key}: the rail's pins too`);

        const header = async (page) => ({
            height: (await boxes(page, ".mj_ChatHeader"))[0].height,
            icon: await page.locator(".mj_ChatHeader").getByText("🧵").isVisible(),
        });
        const [bareChat, ownChat] = await both("screen=chats", "chat", ".mj_ChatHeader", header);
        assert.deepEqual([bareChat.icon, ownChat.icon], [false, true], `${key}: the chat's header shows its icon`);
        // The 36px circle is half a pixel taller than the two lines of text beside it, as a box's picture is.
        assert.ok(Math.abs(ownChat.height - bareChat.height) <= 0.5, `${key}: the chat header keeps its height`);

        // ---- A journal without the features ----
        const old = await open("screen=chats");
        await chatMenu(old.page);
        assert.equal(await old.page.getByRole("menuitem", { name: /Name and icon/ }).count(), 0);
        await old.close();
        const oldProject = await open("screen=project");
        await oldProject.page.getByRole("button", { name: "Project actions" }).first().click();
        await oldProject.page.getByRole("menuitem", { name: /Rename/ }).click();
        await oldProject.page.getByRole("dialog", { name: "Rename project" }).waitFor();
        assert.equal(await oldProject.page.getByRole("radiogroup").count(), 0);
        await oldProject.close();

        console.log(`${key}: tiles, sheets, rows and headers pass; nearest two colours ${nearest.toFixed(1)} apart`);
    }
}
await browser.close();
server.close();
