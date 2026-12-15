/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, OUT, serve } from "./lib.mjs";

const surfaces = [
    { name: "coordinator", query: "screen=chats&coordinator=1" },
    { name: "chat", query: "screen=chats" },
    { name: "room", query: "screen=chats&chat=r-1" },
    { name: "subchat", query: "screen=chats&subchat=1", transcript: ".mj_SubChatPane" },
    { name: "for-you", query: "screen=for-you&state=detail-question", item: ".mn_FyDetail" },
    { name: "tasks", query: "screen=chats&tasks=1", item: ".mj_ChatTasks .mn_FyDetail" },
];
const looks = "look.chats=new&look.shell=new&look.for-you=new&look.tasks=new";
const states = ["idle", "typed", "recording", "working"];
const viewports = [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
];
const [shotDir, phase] = process.argv.slice(2);
const results = [];
const failures = [];
let assertions = 0;

function equal(label, actual, expected) {
    assertions++;
    const matches =
        typeof expected === "number" && typeof actual === "number"
            ? Math.abs(expected - actual) <= 0.5
            : expected === actual;
    if (!matches) failures.push({ label, expected, actual });
}

function compare(label, actual, expected) {
    if (expected && typeof expected === "object" && actual && typeof actual === "object") {
        for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)]))
            compare(label + "." + key, actual[key], expected[key]);
    } else equal(label, actual, expected);
}

// Compare controls relative to the appropriate bar edge. The panes supply the width,
// the item's prompt supplies the placeholder copy, and the activity label supplies the pill width.
function readParts(root, { item }) {
    function visible(selector) {
        return [...root.querySelectorAll(selector)].find((el) => el.getBoundingClientRect().width > 0);
    }
    const bar = visible(".mj_Composer_wrapper") ?? visible(".mj_TrackerComposer_row") ?? visible(".mj_VoiceRecording");
    const reference = bar?.getBoundingClientRect();
    function style(el, props, pseudo) {
        const css = getComputedStyle(el, pseudo);
        return Object.fromEntries(props.split(" ").map((key) => [key, css[key]]));
    }
    const material =
        "padding borderTopWidth borderTopStyle borderTopColor borderRadius backgroundColor boxShadow backdropFilter";
    function measure(el, side, { width = true, glyph = false, extra = "" } = {}) {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const icon = glyph ? el.querySelector("svg") : null;
        return {
            ...(width ? { width: rect.width } : {}),
            height: rect.height,
            x: side === "right" ? reference.right - rect.right : rect.x - reference.x,
            y: rect.y - reference.y,
            ...style(el, material + " color opacity" + (extra ? " " + extra : "")),
            ...(icon
                ? {
                      glyph: {
                          width: icon.getBoundingClientRect().width,
                          height: icon.getBoundingClientRect().height,
                          drawing: [...icon.children].map((node) => node.outerHTML).join(""),
                          ...style(icon, "color fill stroke strokeWidth"),
                      },
                  }
                : {}),
        };
    }

    if (!bar) return null;
    const field = visible(".mj_ComposerInput_input, .mj_TrackerComposer_input");
    const recording = visible(".mj_VoiceRecording");
    const wave = visible(".mj_VoiceRecording_waveform, .mj_VoiceRecording_waveformFallback");
    const stop = visible(".mj_StopTurn");
    const working = visible(item ? ".mj_TrackerWorking" : ".mj_TypingIndicator.mj_Activity");
    const text = "fontFamily fontSize fontWeight lineHeight letterSpacing";
    const buttonBehavior = (el) =>
        el && {
            disabled: el.disabled || el.getAttribute("aria-disabled") === "true",
            label: el.getAttribute("aria-label"),
            popup: el.getAttribute("aria-haspopup"),
        };
    const mic = visible(".mj_ComposerMic");
    const attach = visible(".mj_ComposerAttach, .mj_TrackerComposer_attach");
    const send = visible(".mj_ComposerSend, .mj_TrackerComposer_send");
    const button = (selector, side = "right") => measure(visible(selector), side, { glyph: true, extra: "filter" });
    return {
        context: {
            paneWidth: root.getBoundingClientRect().width,
            barWidth: reference.width,
            fieldWidth: field?.getBoundingClientRect().width,
            workingWidth: working?.getBoundingClientRect().width,
            waveformWidth: wave?.getBoundingClientRect().width,
            placeholderText: field?.placeholder,
            workingText: working?.textContent,
            attach: buttonBehavior(attach),
            mic: buttonBehavior(mic),
            send: buttonBehavior(send),
            stopRecording: buttonBehavior(visible(".mj_VoiceRecording_stop")),
        },
        inset: {
            left: reference.x - root.getBoundingClientRect().x,
            right: root.getBoundingClientRect().right - reference.right,
            bottom: root.getBoundingClientRect().bottom - reference.bottom,
        },
        bar: {
            height: reference.height,
            ...style(bar, material),
            glass: style(bar, material + " content", "::before"),
        },
        row: field ? style(field.closest(".mj_ComposerRow, .mj_TrackerComposer_row"), "gap alignItems") : null,
        field: measure(field, "left", {
            width: false,
            extra: text + " outlineStyle outlineWidth",
        }),
        placeholder: field ? style(field, text + " color opacity", "::placeholder") : null,
        attach: button(".mj_ComposerAttach, .mj_TrackerComposer_attach", "left"),
        mic: button(".mj_ComposerMic"),
        send: button(".mj_ComposerSend, .mj_TrackerComposer_send"),
        stop: stop
            ? {
                  ...button(".mj_StopTurn"),
                  location: bar.contains(stop) ? "in bar" : "above bar",
                  ring: style(stop, "borderTopWidth borderTopColor", "::after"),
              }
            : null,
        working: measure(working, "left", { width: false, extra: "gap fontSize" }),
        workingDot: measure(working?.querySelector("span"), "left"),
        recording: measure(recording, "left", { width: false, extra: "gap fontSize" }),
        recordingDot: measure(visible(".mj_VoiceRecording_dot"), "left"),
        recordingTime: measure(visible(".mj_VoiceRecording_time"), "right", {
            width: false,
            extra: text + " fontVariantNumeric",
        }),
        waveform: wave
            ? {
                  tag: wave.tagName,
                  ...measure(wave, "left", { width: false, extra: "gap" }),
                  sample: wave.querySelector("i") ? style(wave.querySelector("i"), "width backgroundColor") : null,
              }
            : null,
        discardRecording: button(".mj_VoiceRecording_action:not(.mj_VoiceRecording_stop)"),
        stopRecording: button(".mj_VoiceRecording_stop"),
    };
}

async function crop(page, target, name, viewport, stop, working) {
    const { x, y, width, height } = await target.boundingBox();
    const top = Math.floor(Math.max(0, y - 100, Math.min(y, stop ?? y, working ?? y) - 25));
    const left = Math.floor(Math.max(0, x - 16));
    const right = Math.min(viewport.width, x + width + 16);
    const bottom = Math.min(viewport.height, y + height + 18);
    const file = path.join(shotDir, `composer-parity-${phase}-${name}.png`);
    await page.screenshot({ path: file, clip: { x: left, y: top, width: right - left, height: bottom - top } });
    return file;
}

async function checkAttachment(page, scope, surface, viewport, theme) {
    const phone = viewport.width === 390;
    const label = `${viewport.width} ${theme} ${surface.name} attach`;
    const attach = scope.locator(".mj_ComposerAttach");
    const picker = scope.locator(".mj_ComposerRow input[type=file]");
    await picker.evaluate((input) => {
        input.addEventListener("click", (event) => {
            event.preventDefault();
            input.dataset.openedWith = input.accept;
        });
    });
    equal(label + " multiple selection", await picker.evaluate((input) => input.multiple), true);
    equal(label + " popup", await attach.getAttribute("aria-haspopup"), phone ? "menu" : null);
    await attach.click();
    const menu = page.getByRole("menu", { name: "Attach", exact: true });
    if (shotDir && phone && theme === "light" && surface.name === "for-you")
        await page.screenshot({ path: path.join(shotDir, `composer-parity-attach-${phase}.png`) });
    const visible = await menu.isVisible();
    equal(label + " menu visible", visible, phone);
    equal(label + " direct picker", await picker.getAttribute("data-opened-with"), phone ? null : "");
    if (!phone || !visible) return;

    compare(label + " menu choices", await menu.getByRole("menuitem").allTextContents(), ["Photo", "File"]);
    for (const [choice, accept] of [
        ["Photo", "image/*"],
        ["File", ""],
    ]) {
        await menu.getByRole("menuitem", { name: choice, exact: true }).click();
        equal(label + " " + choice + " picker filter", await picker.getAttribute("data-opened-with"), accept);
        equal(label + " closes after " + choice, await menu.isVisible(), false);
        if (choice === "Photo") await attach.click();
    }
}

async function capture(browser, base, surface, viewport, theme, state) {
    const phone = viewport.width === 390;
    const { context, page, errors } = await openPage(browser, {
        viewport,
        device: phone ? { hasTouch: true } : undefined,
        theme,
        now: Date.parse(surface.name === "for-you" ? "2026-12-03T09:41:00Z" : "2026-06-10T10:42:00Z"),
        url:
            `${base}/?${surface.query}&${looks}&composer-state=${state === "working" ? "working" : "idle"}` +
            `&platform=${phone ? "iphone" : "web"}&theme=${theme}`,
    });
    page.setDefaultTimeout(10_000);
    try {
        if (surface.name === "tasks") await page.locator(".mj_ChatTasks").getByText("Which limit").first().click();
        const scope = page.locator(surface.transcript ?? surface.item ?? ".mj_ChatView_body").filter({ visible: true });
        await scope.waitFor();
        const name = `${surface.name}-${state}-${theme}`;
        if (surface.transcript) {
            if (state === "working") await scope.getByText("Review the notes", { exact: false }).first().waitFor();
            const file =
                shotDir && phone ? await crop(page, scope.locator(".mj_SubChatPane_header"), name, viewport) : null;
            return {
                composerCount: await scope.locator(".mj_Composer, .mj_TrackerComposer").count(),
                stopCount: await scope.locator(".mj_StopTurn").count(),
                file,
            };
        }
        const field = scope.locator(".mj_ComposerInput_input, .mj_TrackerComposer_input");
        await field.waitFor();
        if (state === "typed") await field.fill("A draft.\nAnother line.");
        if (state === "recording") {
            // Exercise the real recorder with a local synthetic microphone.
            await page.evaluate(() => {
                navigator.mediaDevices.getUserMedia = async () => {
                    const audio = new AudioContext();
                    await audio.resume();
                    const out = audio.createMediaStreamDestination();
                    const tone = audio.createOscillator();
                    const gain = audio.createGain();
                    tone.connect(gain).connect(out);
                    tone.start();
                    for (let i = 0; i < 30; i++)
                        gain.gain.setValueAtTime(0.06 + ((i * 7) % 10) * 0.085, audio.currentTime + i / 10);
                    return out.stream;
                };
            });
            await scope.getByRole("button", { name: /Record (a )?voice (message|reply)/ }).click();
            await scope.locator(".mj_VoiceRecording").waitFor();
            if (await scope.locator(".mn_VoiceRecording").count())
                await scope.locator(".mj_VoiceRecording_waveform i").nth(6).waitFor();
        }
        await page.mouse.move(0, 0);
        const metrics = await scope.evaluate(readParts, { item: Boolean(surface.item) });
        equal(`${name} page errors`, errors.length, 0);
        const target = scope.locator(".mj_Composer_wrapper, .mj_TrackerComposer").first();
        const bounds = await target.boundingBox();
        const file =
            shotDir && phone
                ? await crop(
                      page,
                      target,
                      name,
                      viewport,
                      bounds.y + (metrics.stop?.y ?? 0),
                      bounds.y + (metrics.working?.y ?? 0),
                  )
                : null;
        if (state === "recording") {
            await scope.getByRole("button", { name: "Discard recording" }).click();
            await field.waitFor();
        }
        if (state === "idle" && (surface.item || surface.name === "coordinator"))
            await checkAttachment(page, scope, surface, viewport, theme);
        return { metrics, file };
    } finally {
        await context.close();
    }
}

async function makeSheet(browser) {
    const page = await browser.newPage({ viewport: { width: 1680, height: 900 } });
    try {
        const rows = surfaces.map(({ name }) => {
            const cells = states.map((state) => {
                const result = results.find(
                    (r) => r.width === 390 && r.theme === "light" && r.name === name && r.state === state,
                );
                const image = fs.readFileSync(result.file).toString("base64");
                return `<figure><img src="data:image/png;base64,${image}" alt="${name}, ${state}"></figure>`;
            });
            return `<h2>${name}</h2><section>${cells.join("")}</section>`;
        });
        await page.setContent(`<!doctype html><meta charset="utf-8"><style>
            body{font:16px system-ui;margin:20px;background:#f2f0ec;color:#26231e}
            section,header{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
            h2{font-size:17px;margin:12px 0 4px} figure{margin:0} img{max-width:100%;display:block}
            </style><h1>Composer parity · ${phase}</h1>
            <header>${states.map((state) => `<b>${state}</b>`).join("")}</header>${rows.join("")}`);
        await page.screenshot({ path: path.join(shotDir, `composer-parity-sheet-${phase}.png`), fullPage: true });
    } finally {
        await page.close();
    }
}

if (shotDir && !["before", "after"].includes(phase))
    throw new Error("Usage: composer-parity.mjs [shot-dir before|after]");
if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
try {
    for (const viewport of viewports) {
        for (const theme of ["light", "dark"]) {
            for (const state of states) {
                let reference;
                for (const surface of surfaces) {
                    const { name, item, transcript } = surface;
                    const label = `${viewport.width} ${theme} ${state} ${name}`;
                    const result = await capture(browser, base, surface, viewport, theme, state).catch((error) => {
                        throw new Error(label, { cause: error });
                    });
                    results.push({ ...viewport, theme, state, name, ...result });
                    if (transcript) {
                        equal(label + " read-only composer count", result.composerCount, 0);
                        equal(label + " read-only stop count", result.stopCount, 0);
                        continue;
                    }
                    const { metrics } = result;
                    const { context, inset, ...parts } = metrics;
                    if (state === "recording") {
                        equal(
                            label + " recording action",
                            context.stopRecording?.label,
                            item ? "Stop and send voice reply" : "Stop recording",
                        );
                    } else {
                        equal(label + " mic enabled", context.mic?.disabled, false);
                        equal(label + " send disabled", context.send?.disabled, state !== "typed");
                        if (item)
                            equal(
                                label + " reply target in placeholder",
                                /^Reply to .+…$/.test(context.placeholderText),
                                true,
                            );
                    }
                    if (state === "working") {
                        equal(label + " working chip visible", Boolean(parts.working), true);
                        equal(label + " interrupt visible", Boolean(parts.stop), !item);
                    } else {
                        equal(label + " working chip hidden", parts.working, null);
                        equal(label + " interrupt hidden", parts.stop, null);
                    }
                    for (const piece of ["field", "attach", "mic", "send"])
                        equal(label + " " + piece + " visible", Boolean(parts[piece]), state !== "recording");
                    for (const piece of ["recording", "waveform", "stopRecording", "discardRecording"])
                        equal(label + " " + piece + " visible", Boolean(parts[piece]), state === "recording");
                    if (name === "coordinator") {
                        reference = parts;
                        if (state === "working")
                            equal(label + " interrupt placement", parts.stop?.location, "above bar");
                    } else {
                        // Item status has no interrupt for the owning session. The item recorder's
                        // primary action still sends directly, so the two labels differ.
                        compare(label, parts, item ? { ...reference, stop: null } : reference);
                    }
                }
            }
        }
    }
    if (shotDir) await makeSheet(browser);
} finally {
    await browser.close();
    server.close();
}
const out = path.join(OUT, "composer-parity");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ assertions, failures, results }, null, 2) + "\n");
for (const { label, actual, expected } of failures.slice(0, 24))
    console.error(`${label}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
console.log(`Composer parity: ${assertions} assertions, ${failures.length} differences. Full measurements in ${out}`);
if (failures.length) process.exitCode = 1;
