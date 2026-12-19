/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The same fixture runs on the fork's main to record voice geometry and demonstrate failures.
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
let checked = 0;
const check = (name, pass) => {
    checked++;
    if (!pass) failures.push(name);
};
const close = (a, b) => Math.abs(a - b) <= 1;
const rect = (node) => node.boundingBox();
const voiceGeometry = {};
const reference = process.env.MATRON_VOICE_GEOMETRY;
// fork/main, the same fixture and viewport: pill, play button, wave and bar count.
const mainVoice = [[123.828125, 38], [28, 28], [35.828125, 28], 22];
const baseline = reference ? JSON.parse(fs.readFileSync(reference, "utf8")) : undefined;
const calls = (page) => page.evaluate(() => window.fixtureMediaCalls);
const timeout = { timeout: 4000 };
async function pair(page, scope, name, width, overlay) {
    const action = scope.locator(".mn_MediaActions");
    const box = await rect(scope);
    const buttons = await action.locator("button").evaluateAll((nodes) =>
        nodes.map((node) => {
            const r = node.getBoundingClientRect().toJSON();
            const icon = node.querySelector("svg").getBoundingClientRect().toJSON();
            return { ...r, icon, label: node.getAttribute("aria-label") };
        }),
    );
    const size = width === 390 ? 44 : 32;
    const icon = width === 390 ? 20 : 16;
    check(
        name + " pair order, size and icons",
        buttons.length === 2 &&
            buttons[0].label.startsWith("Download ") &&
            buttons[1].label.endsWith(" full screen") &&
            buttons.every(
                (b) =>
                    close(b.width, size) &&
                    close(b.height, size) &&
                    close(b.icon.width, icon) &&
                    close(b.icon.height, icon),
            ),
    );
    check(
        name + " pair positioned",
        buttons.length === 2 &&
            close(buttons[1].right, box.x + box.width - 6) &&
            (overlay ? close(buttons[1].top, box.y + 6) : close(buttons[1].top + size / 2, box.y + box.height / 2)),
    );
}
// A recorded voice note is titled "Voice note" (upstream), not by its file name.
async function runAudio(page, name, width) {
    const voice = page.locator('.mn_VoicePlayer[title="Voice note"]');
    await voice.waitFor(timeout);
    voiceGeometry[name] = await voice.evaluate((el) => {
        const size = (node) => {
            const r = node.getBoundingClientRect();
            return [r.width, r.height];
        };
        return [
            size(el),
            size(el.querySelector("button")),
            size(el.querySelector(".mn_VoicePlayer_wave")),
            el.querySelectorAll(".mn_VoicePlayer_wave i").length,
        ];
    });
    check(
        name + " recorded voice waveform and caption",
        voiceGeometry[name][3] === 22 &&
            (await page.getByText("Use the quieter option.", { exact: true }).count()) === 1,
    );
    check(
        name + " voice geometry unchanged",
        voiceGeometry[name][3] === (baseline?.[name] ?? mainVoice)[3] &&
            voiceGeometry[name]
                .slice(0, 3)
                .every((pair, i) => pair.every((n, j) => close(n, (baseline?.[name] ?? mainVoice)[i][j]))),
    );
    const cards = page.locator(".mn_AudioCard");
    check(name + " exactly two cards", (await cards.count()) === 2);
    if ((await cards.count()) !== 2) {
        check(
            name + " no eager audio file loads",
            !(await calls(page)).full.some((id) => /^fixture-audio-(mix|a|b)$/.test(id)) &&
                !(await calls(page)).preview.some((id) => /^fixture-audio-(mix|a|b)$/.test(id)),
        );
        return;
    }
    const rows = page.locator(".mn_AudioRow");
    check(
        name + " 1 agent row and 2 own rows",
        (await cards.first().locator(".mn_AudioRow").count()) === 1 &&
            (await cards.last().locator(".mn_AudioRow").count()) === 2 &&
            (await cards.last().locator("xpath=ancestor::*[@data-self='true']").count()) > 0,
    );
    check(
        name + " caption below the group",
        (await page.getByText("Two options for the short cut", { exact: true }).count()) === 1,
    );
    const firstCard = await rect(cards.first());
    const ownCard = await rect(cards.last());
    const caption = await rect(page.getByText("Two options for the short cut", { exact: true }));
    check(
        name + " card measure",
        width === 1440
            ? close(firstCard.width, 360) && close(ownCard.width, 360)
            : firstCard.width <= 360 && ownCard.width <= 360 && ownCard.width > 200,
    );
    check(name + " caption follows card", caption.y >= ownCard.y + ownCard.height - 1 && caption.x >= ownCard.x - 1);
    check(
        name + " hairline divider",
        (await rows.last().evaluate((el) => getComputedStyle(el).borderTopWidth)) === "1px",
    );
    for (let i = 0; i < 3; i++) {
        const row = rows.nth(i);
        await row.scrollIntoViewIfNeeded();
        const box = await rect(row);
        const play = await rect(row.locator(".mn_AudioPlay"));
        check(
            name + " row " + i + " geometry",
            box.width <= 360 &&
                box.height >= 80 &&
                box.height <= 104 &&
                close(play.width, 44) &&
                close(play.height, 44) &&
                close(play.x, box.x + 6),
        );
        await pair(page, row, name + " row " + i, width, false);
        check(
            name + " row " + i + " accessible thin slider",
            (await row.getByRole("slider").count()) === 1 &&
                close((await rect(row.locator(".mn_AudioTrack"))).height, 4) &&
                close((await rect(row.getByRole("slider"))).height, 44) &&
                (await row.getByRole("slider").getAttribute("min")) === "0",
        );
    }
    check(
        name + " middle ellipsis keeps extension",
        await rows
            .first()
            .locator(".mn_AudioName")
            .evaluate(
                (el) =>
                    el.lastElementChild.textContent.endsWith(".wav") &&
                    el.lastElementChild.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1 &&
                    el.firstElementChild.scrollWidth > el.firstElementChild.clientWidth &&
                    getComputedStyle(el.firstElementChild).textOverflow === "ellipsis",
            ),
    );
    check(
        name + " metadata before play",
        (await rows.first().locator("small").textContent()).includes("0:30 · 96 KB") &&
            !(await rows.last().locator("small").textContent()).includes(":"),
    );
    check(
        name + " no eager audio file loads",
        !(await calls(page)).full.some((id) => /^fixture-audio-(mix|a|b)$/.test(id)) &&
            !(await calls(page)).preview.some((id) => /^fixture-audio-(mix|a|b)$/.test(id)),
    );
    await rows.first().locator(".mn_AudioPlay").click();
    await page.waitForFunction(() => !document.querySelector(".mn_AudioRow audio").paused, null, timeout);
    const slider = rows.first().getByRole("slider");
    const before = Number(await slider.inputValue());
    await slider.focus();
    await slider.press("ArrowRight");
    check(name + " keyboard seeks 5 seconds", close(Number(await slider.inputValue()), before + 5));
    await slider.press("ArrowLeft");
    check(name + " keyboard seeks back 5 seconds", close(Number(await slider.inputValue()), before));
    await slider.click({ position: { x: (await rect(slider)).width * 0.75, y: 8 } });
    check(name + " pointer seeks", Number(await slider.inputValue()) > 15);
    await rows.first().locator(".mn_AudioPlay").click();
    await rows.first().locator(".mn_AudioPlay").click();
    check(
        name + " first play fetches once",
        (await calls(page)).full.filter((id) => id === "fixture-audio-mix").length === 1,
    );
    await rows.last().locator(".mn_AudioPlay").click();
    await page.waitForFunction(
        () => [...document.querySelectorAll(".mn_AudioRow audio")].at(-1).paused === false,
        null,
        timeout,
    );
    check(
        name + " one playing",
        (await rows.locator("audio").evaluateAll((nodes) => nodes.filter((a) => !a.paused).length)) === 1,
    );
    check(name + " loaded duration", (await rows.last().locator("small").textContent()).includes("0:30"));
    await rows
        .first()
        .getByRole("button", { name: /full screen/ })
        .click();
    await page.locator(".mj_MediaViewer_audio").waitFor(timeout);
    check(name + " viewer audio body", (await page.locator(".mj_MediaViewer_audioCard").count()) === 1);
    await page.keyboard.press("Escape");
}
// A voice note with its words: one bubble, the player filling it, the words plain under it, and the
// wave and length read from the recording.
async function runWords(page, name) {
    const voice = page.locator('.mn_VoicePlayer[title="Voice note"]');
    await voice.waitFor(timeout);
    await page.waitForFunction(
        () => new Set([...document.querySelectorAll(".mn_VoicePlayer_wave i")].map((i) => i.style.height)).size > 6,
        null,
        timeout,
    );
    const words = page.locator(".mj_VoiceNoteTranscript").last();
    const bubble = voice.locator("xpath=ancestor::*[contains(@class,'mj_EventTile_line')][1]");
    const [vb, wb, bb] = [await rect(voice), await rect(words), await rect(bubble)];
    check(name + " words: duration", (await voice.locator(".mn_VoicePlayer_duration").textContent()) === "0:30");
    check(
        name + " words: player fills the bubble",
        vb.width >= bb.width - 24 && vb.x >= bb.x && vb.x + vb.width <= bb.x + bb.width + 1,
    );
    check(name + " words: under the player", wb.y >= vb.y + vb.height - 1 && wb.x + wb.width <= bb.x + bb.width + 1);
    check(
        name + " words: no quote bar",
        (await words.evaluate((el) => getComputedStyle(el).borderInlineStartWidth)) === "0px",
    );
}
async function runReply(page, name, width) {
    const card = page.locator(".mj_ReplyCard");
    await card.waitFor(timeout);
    const image = card.locator(".mn_ReplyImage");
    check(name + " replied picture", (await image.count()) === 1);
    if (!(await image.count())) return;
    await image.scrollIntoViewIfNeeded();
    await image.locator("img").waitFor(timeout);
    await image.locator("img").evaluate((img) => img.decode());
    const box = await rect(image);
    const pic = await rect(image.locator("img"));
    const cap = width === 390 ? 200 : 240;
    check(
        name + " cap and aspect",
        close(pic.height, cap) &&
            Math.abs(pic.width / pic.height - 360 / 320) < 0.01 &&
            close(box.width, pic.width) &&
            close(box.height, pic.height),
    );
    await pair(page, image, name + " reply", width, true);
    check(
        name + " preview only",
        (await calls(page)).preview.includes("fixture-landscape-360-320-1") &&
            !(await calls(page)).preview.some((id) => /^fixture-landscape-360-320-[23]$/.test(id)) &&
            !(await calls(page)).full.some((id) => id.startsWith("fixture-landscape-360-320-")),
    );
    const more = image.getByRole("button", { name: "Open 2 more attachments" });
    check(name + " +2", (await more.textContent()) === "+2");
    await more.click();
    await page.locator(".mj_MediaViewer_scrim").waitFor(timeout);
    check(
        name + " opens second item",
        (await page.getByRole("tab", { name: /Study 2.png/ }).getAttribute("aria-selected")) === "true",
    );
    await page.keyboard.press("Escape");
}
try {
    for (const width of [1440, 390])
        for (const theme of ["light", "dark"]) {
            const name = width + " " + theme;
            for (const mode of ["media=1&mediaCases=audio", "media=1&mediaCases=audio-words", "replyCards=images"]) {
                const { context, page, errors } = await openPage(browser, {
                    viewport: { width, height: 844 },
                    theme,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&theme=${theme}&${mode}`,
                });
                try {
                    if (mode.endsWith("audio-words")) await runWords(page, name);
                    else if (mode.startsWith("media")) await runAudio(page, name, width);
                    else await runReply(page, name, width);
                } catch (error) {
                    check(name + " " + mode + ": " + error.message, false);
                }
                check(name + " " + mode + " no page errors", errors.length === 0);
                await context.close();
            }
        }
} finally {
    await browser.close();
    server.close();
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(OUT + "/chat-audio-voice.json", JSON.stringify(voiceGeometry, null, 2));
}
console.log(`chat-audio: ${checked - failures.length}/${checked} checks passed`);
for (const failure of failures) console.error(failure);
if (failures.length && process.argv.includes("--strict")) process.exitCode = 1;
