/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { DIST, ensureDesign, serve } from "./lib.mjs";

const NOW = Date.parse("2026-06-10T10:42:00Z");
const chat = "screen=chats&look.chats=new";
const inbox = "screen=for-you&view=list&look.for-you=new";
const warning = ".mn_ConnectionStrip, .mj_ConnectionBanner:not(.mj_UpdateBanner, .mj_PasskeyPrompt)";
const patch = (page, state) => page.evaluate((update) => window.statusStateClient.patch(update), state);
const click = (page, selector) => page.locator(selector).first().click();
const button = (page, name) => page.getByRole("button", { name, exact: true }).first();
const retryIn = (selector) => `${selector} button:text-is("Retry")`;

export function problems({ phone, controls, overflow, warnings, expectedWarnings, alignment = [], overlap = [] }) {
    return [
        ...controls.flatMap(({ label, hits, contrast, bounds, hitTags, compact }) => [
            ...(phone && compact && bounds[1] > 32 ? [`${label}: visible height ${bounds[1]}px exceeds 32px`] : []),
            ...(phone && !hits ? [`${label}: touch target under 44 × 44 or obscured (${bounds}; ${hitTags})`] : []),
            ...(contrast + 0.01 < 4.5 ? [`${label}: contrast ${contrast.toFixed(2)}:1`] : []),
        ]),
        ...alignment,
        ...overlap,
        ...overflow.map((label) => `${label}: horizontal overflow`),
        ...(warnings === expectedWarnings ? [] : [`expected ${expectedWarnings} transport warnings, got ${warnings}`]),
    ];
}

const compactButton = [
    ".mj_SendingLabel_cancel",
    ".mj_AttachmentChip_actions button",
    ".mj_QueuedReplyButtons button",
    ".mj_Audio_retry",
    ".mj_FilesRetry",
    ".mj_TrackerTextButton",
    ".mj_RetryButton:not(.mj_TrackerPane_close, .mn_FileCardTap, .mn_DocShare_page .mn_DocsAction:not(.mn_DocsRetry))",
    '.mn_BxWake > button[aria-label^="Try again to wake"]',
    ".mj_ConnectionBanner_action",
    ".mn_ScreenEmpty > button",
    ".mn_Toast_action",
    ".mj_LoginSubmit:not(.mn_SignIn_step *)",
    ".mj_TwoFactorStep .mj_RecoveryCodes_done:not(.mn_SignIn_step *)",
].join(", ");

export async function measure(page, control, expectedWarnings, pendingCopy) {
    const controls = [];
    const overlap = [];
    if (control) {
        const buttons = page.locator(control).filter({ visible: true });
        await buttons.first().waitFor();
        for (const action of await buttons.all()) {
            await action.scrollIntoViewIfNeeded();
            controls.push(
                await action.evaluate((el, compactButton) => {
                    const { x, y, width, height } = el.getBoundingClientRect();
                    const hit = (dx, dy) => document.elementFromPoint(x + width / 2 + dx, y + height / 2 + dy);
                    const hitPoints = [
                        [0, 0],
                        [-21.5, 0],
                        [21.5, 0],
                        [0, -21.5],
                        [0, 21.5],
                        [-21.5, -21.5],
                        [-21.5, 21.5],
                        [21.5, -21.5],
                        [21.5, 21.5],
                    ];
                    const pseudo = ["::before", "::after"].map((name) => getComputedStyle(el, name));
                    const extent = (size, property) =>
                        Math.max(
                            size,
                            ...pseudo.map((style) =>
                                style.position === "absolute" && style.content !== "none"
                                    ? parseFloat(style[property]) || 0
                                    : 0,
                            ),
                        );
                    const hits =
                        extent(width, "width") >= 44 &&
                        extent(height, "height") >= 44 &&
                        hitPoints.every(([dx, dy]) => el.contains(hit(dx, dy)));
                    const canvas = document.createElement("canvas");
                    canvas.width = canvas.height = 1;
                    const ctx = canvas.getContext("2d", { willReadFrequently: true });
                    const stack = [];
                    for (let node = el; node; node = node.parentElement) stack.unshift(node);
                    ctx.fillStyle = getComputedStyle(document.documentElement).colorScheme === "dark" ? "#000" : "#fff";
                    ctx.fillRect(0, 0, 1, 1);
                    const fill = (color) => {
                        ctx.fillStyle = color;
                        ctx.fillRect(0, 0, 1, 1);
                    };
                    for (const node of stack) fill(getComputedStyle(node).backgroundColor);
                    const luminance = () => {
                        const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (value) => {
                            const unit = value / 255;
                            return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
                        });
                        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
                    };
                    const bg = luminance();
                    fill(getComputedStyle(el).color);
                    const fg = luminance();
                    return {
                        label: el.textContent.trim() || el.getAttribute("aria-label"),
                        hits,
                        bounds: [width, height],
                        compact: el.matches(compactButton),
                        target: {
                            x: x + width / 2,
                            y: y + height / 2,
                            width: extent(width, "width"),
                            height: extent(height, "height"),
                        },
                        hitTags: hits ? undefined : hitPoints.map(([dx, dy]) => hit(dx, dy)?.className),
                        contrast: (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05),
                    };
                }, compactButton),
            );
        }
    }
    if (page.viewportSize().width === 390 && controls.length > 1) {
        for (const [i, first] of controls.entries()) {
            for (const second of controls.slice(i + 1)) {
                const a = first.target;
                const b = second.target;
                if (
                    Math.abs(a.x - b.x) < (a.width + b.width) / 2 - 0.5 &&
                    Math.abs(a.y - b.y) < (a.height + b.height) / 2 - 0.5
                ) {
                    overlap.push(`${first.label} and ${second.label}: overlapping touch targets`);
                }
            }
        }
    }
    const overflow = await page
        .locator(
            "html, .mj_BoxesPage_body, .mn_BxPhoneRow_line, .mn_SearchHost, .mj_SearchPage, .mj_MediaBrowser_body, .mj_MediaViewer_main, .mn_ErrorContent, .mj_AttachmentChip_actions",
        )
        .evaluateAll((nodes) =>
            nodes
                .filter((node) => node.clientWidth > 0 && node.scrollWidth - node.clientWidth > 1)
                .map((node) => node.className || node.tagName),
        );
    const alignment = pendingCopy
        ? await page.locator(".mj_ChatView_timeline").evaluate((timeline, copy) => {
              const row = timeline.querySelector(".mj_EventTile_pending");
              const bubble = row?.querySelector(".mj_EventTile_line, .mj_AttachmentChip");
              const status = row?.querySelector(
                  ":scope > :is(.mj_SendingLabel, .mj_AttachmentChip_status, .mj_AttachmentChip_error)",
              );
              if (!bubble || !status) return ["pending message or caption missing"];
              const bubbleBox = bubble.getBoundingClientRect();
              const statusBox = status.getBoundingClientRect();
              const actions = status.querySelector(".mj_AttachmentChip_actions");
              const caption = getComputedStyle(status);
              const failedColor = getComputedStyle(timeline).getPropertyValue("--matron-status-failed").trim();
              const swatch = document.createElement("span");
              swatch.style.color = failedColor;
              status.append(swatch);
              const correctColor = caption.color === getComputedStyle(swatch).color;
              swatch.remove();
              const issues = [];
              if (row.dataset.self !== "true" || !status.textContent.startsWith(copy)) {
                  issues.push(`expected own-message caption ${copy}`);
              }
              if (
                  statusBox.top < bubbleBox.bottom ||
                  Math.abs(statusBox.right - bubbleBox.right) > 1 ||
                  (actions && Math.abs(actions.getBoundingClientRect().right - bubbleBox.right) > 1)
              ) {
                  issues.push("pending caption and buttons must sit below the message and share its right edge");
              }
              const captionSize = parseFloat(caption.getPropertyValue("--matron-type-label"));
              if (parseFloat(caption.fontSize) !== captionSize || !["end", "right"].includes(caption.textAlign)) {
                  issues.push("pending caption must be small and right-aligned");
              }
              if (copy === "Failed." && (!correctColor || !status.querySelector(".mj_SendFailure svg"))) {
                  issues.push("failed caption must use the failed color and icon");
              }
              if (
                  timeline.querySelector(
                      '[data-self="false"] > :is(.mj_SendingLabel, .mj_AttachmentChip_status, .mj_AttachmentChip_error)',
                  )
              ) {
                  issues.push("another sender's message has an outgoing status");
              }
              return issues;
          }, pendingCopy)
        : [];
    return {
        alignment,
        overlap,
        phone: page.viewportSize().width === 390,
        controls,
        overflow,
        warnings: await page.locator(warning).filter({ visible: true }).count(),
        expectedWarnings,
    };
}

const themes = ["light", "dark"];

async function setTheme(page, theme) {
    await page.evaluate((theme) => {
        window.dispatchEvent(new StorageEvent("storage", { key: "matron-theme", newValue: theme }));
    }, theme);
    assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
}

export async function entrance(page, destination) {
    if (page.viewportSize().width === 390) {
        await page.getByTestId("shell-tab-bar").getByRole("button", { name: /^More/ }).click();
        await click(page, `.mn_ShellMore_row[data-nav="${destination === "Boxes" ? "ops" : "settings"}"]`);
    } else if (destination === "Settings") {
        await click(page, ".mj_NavRail_settings");
    } else {
        await button(page, destination).click();
    }
}

export async function pending(page, kind, queued, state = queued ? "sending" : "error", caption = "") {
    await page.evaluate(
        ({ kind, queued, state, caption }) => {
            const client = window.statusStateClient;
            const { selectedConversationId: convoId } = client.getSnapshot();
            client.patch({
                connection: queued ? "offline" : "online",
                pendingMessages: [
                    {
                        localId: "sample-pending",
                        convoId,
                        createdAt: Date.now(),
                        kind: kind === "voice" ? "file" : kind,
                        body: kind === "text" ? "Please review the sample notes." : "",
                        caption,
                        filename: { voice: "Voice note.webm", image: "example.png", file: "example.txt" }[kind],
                        contentType: { voice: "audio/webm", image: "image/png", file: "text/plain" }[kind],
                        size: 1300,
                        attachState: queued && kind === "text" ? undefined : state,
                        ...(state !== "error"
                            ? {}
                            : {
                                  errorKind: "send_failed",
                                  canRetry: true,
                                  errorMessage: "The server didn’t accept this.",
                              }),
                    },
                ],
            });
        },
        { kind, queued, state, caption },
    );
}

async function failRead(page, method) {
    await page.evaluate((method) => {
        const client = window.statusStateClient;
        client[method] = async () => {
            throw new Error("Sample connection failure");
        };
    }, method);
}

export async function wake(page) {
    await page.evaluate(() => {
        sessionStorage.setItem("matron.boxes.wake.33", "0");
        window.statusStateClient.probeAgent = async () => "failed";
    });
    await entrance(page, "Boxes");
    await button(page, "Wake box-c").click();
}

export async function search(page) {
    await page.evaluate(() => {
        const client = window.statusStateClient;
        window.statusSearchStarted = false;
        client.searchEverything = async () => {
            window.statusSearchStarted = true;
        };
        client.openSearch("sample notes");
        client.patch({ globalSearch: { query: "sample notes", results: [], chats: [], loading: false, failed: true } });
    });
}

export async function sharedDoc(page) {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-doc-share", { detail: "fail-read" })));
    await page
        .getByRole("button", { name: /commented on Packing plan/ })
        .first()
        .click();
}

export async function failFile(page, name, mime) {
    await page.evaluate(
        ({ name, mime }) => {
            const client = window.statusStateClient;
            const { selectedConversationId } = client.getSnapshot();
            client.mediaUrl = async () => {
                throw new Error("Couldn't load this file");
            };
            client.patch({
                events: [
                    {
                        seq: 1,
                        ts: Date.now(),
                        convo_id: selectedConversationId,
                        sender: "agent:alice",
                        type: "file",
                        payload: { name, content_type: mime, blob_ref: "fixture-status-file", size: 1500 },
                    },
                ],
            });
        },
        { name, mime },
    );
}

export async function blockSettings(page, dist = DIST) {
    const assets = path.join(dist, "assets");
    const settings = fs
        .readdirSync(assets)
        .find(
            (name) =>
                name.endsWith(".js") &&
                !name.startsWith("main.") &&
                fs.readFileSync(path.join(assets, name), "utf8").includes("ConnectedSettingsSheet:"),
        );
    assert.ok(settings, "Settings chunk present in the harness");
    await page.route(`**/assets/${settings}`, (route) => route.abort(), { times: 1 });
    await entrance(page, "Settings");
}

export async function failDraft(page, name) {
    await page.evaluate((name) => {
        Storage.prototype.setItem = () => {
            throw new DOMException("Sample storage failure", name);
        };
    }, name);
    await page
        .locator(".mj_ComposerInput_input")
        .fill(name === "QuotaExceededError" ? "Sample quota draft" : "Sample draft");
}

async function openMedia(page) {
    const direct = button(page, "Media, files and links");
    if (await direct.isVisible()) await direct.click();
    else {
        await button(page, "Conversation actions").click();
        await page.getByRole("menuitem", { name: "Media", exact: true }).click();
    }
}

function transportState(name, query, connection, copy, selector, expected) {
    return {
        name,
        query,
        control: selector,
        expectedWarnings: 1,
        reusePage: true,
        setup: async (page) => {
            if (connection) await patch(page, { connection });
            await page.waitForFunction(
                ({ warning, copy }) =>
                    [...document.querySelectorAll(warning)].some((node) => node.textContent.trim() === copy),
                { warning, copy },
            );
            const banner = page.locator(warning).filter({ visible: true });
            assert.ok(await banner.first().evaluate((node) => node.closest(".mj_ChatView_body") !== null));
            assert.equal((await banner.first().textContent()).trim(), copy);
            assert.equal(await page.locator(".mj_ConnectionError").count(), 0);
            assert.equal(await banner.first().locator("button").count(), expected);
        },
    };
}

const cases = [
    transportState("reconnecting", chat, "connecting", "Reconnecting…", undefined, 0),
    transportState("offline", chat, "offline", "Offline", undefined, 0),
    {
        name: "connection while reading a chat document",
        query: chat + "&docs=home",
        expectedWarnings: 1,
        setup: async (page) => {
            await click(page, ".mn_DocCard");
            const documentPanel = page.getByRole("complementary", { name: "Document" });
            await documentPanel.getByRole("heading", { name: "Packing plan" }).waitFor();
            if (page.viewportSize().width === 390) {
                assert.equal(await button(page, "Doc").getAttribute("aria-pressed"), "true");
            }
            await patch(page, { connection: "offline" });
            const strip = page.locator(".mn_ConnectionStrip");
            await strip.waitFor({ state: "attached" });
            assert.ok(await strip.isVisible(), "Offline is visible while reading the document");
            assert.equal(await strip.textContent(), "Offline");
            if (page.viewportSize().width === 390) {
                const header = await page.locator(".mj_ChatHeader").boundingBox();
                const banner = await strip.boundingBox();
                const tabs = await page.locator(".mn_DocsPhoneSwitch").boundingBox();
                assert.ok(banner.y >= header.y + header.height - 1 && banner.y + banner.height <= tabs.y);
            }
        },
    },
    ...["text", "file", "image", "voice"].flatMap((kind) =>
        ["queued", "error", "sending", ...(kind === "text" ? [] : ["uploading"])].map((state) => ({
            name: `${state} ${kind}`,
            query: chat,
            setup: async (page) => {
                const queued = state === "queued";
                const caption = queued && kind === "file" ? "sample".repeat(80) : "";
                await pending(page, kind, queued, queued ? "sending" : state, caption);
                if (caption) {
                    const wrapped = await page.locator(".mj_AttachmentChip_caption").evaluate((node) => {
                        const bubble = node.closest(".mj_AttachmentChip").getBoundingClientRect();
                        const range = document.createRange();
                        range.selectNodeContents(node);
                        const lines = [...range.getClientRects()];
                        return (
                            lines.length > 1 &&
                            lines.every(({ left, right }) => left >= bubble.left && right <= bubble.right)
                        );
                    });
                    assert.ok(wrapped, "the full queued file caption wraps inside its bubble");
                }
                if (state === "queued") await page.locator(".mn_ConnectionStrip").waitFor();
                else await page.locator(".mn_ConnectionStrip").waitFor({ state: "hidden" });
            },
            control: { queued: ".mj_SendingLabel_cancel", error: ".mj_AttachmentChip_actions button" }[state],
            pendingCopy: { queued: "Queued", error: "Failed.", sending: "Sending…", uploading: "Uploading…" }[state],
            expectedWarnings: state === "queued" ? 1 : 0,
            reusePage: true,
        })),
    ),
    {
        name: "media library load",
        query: chat,
        reusePage: true,
        setup: async (page) => {
            await patch(page, { connection: "online", pendingMessages: [] });
            await failRead(page, "conversationEvents");
            await openMedia(page);
            await page.getByRole("tab", { name: "Files", exact: true }).click();
        },
        control: retryIn(".mj_MediaBrowser_empty"),
        verify: async (page) => {
            await page.evaluate(() => {
                window.statusStateClient.conversationEvents = async () => [];
            });
            await button(page, "Retry").click();
            await page.getByText("No files yet", { exact: true }).waitFor();
            assert.equal(
                await page.getByRole("tab", { name: "Files", exact: true }).getAttribute("aria-selected"),
                "true",
            );
            await click(page, ".mj_MediaBrowser_done");
        },
    },
    {
        name: "PDF fetch",
        query: chat,
        reusePage: true,
        setup: async (page) => {
            await failFile(page, "sample.pdf", "application/pdf");
            await click(page, ".mn_FileCard .mn_MediaExpand");
            if (page.viewportSize().width === 1440) await click(page, ".mn_FilePreview_open");
        },
        control: retryIn(".mn_MediaViewer"),
        verify: async (page) => {
            await click(page, ".mn_MediaViewer .mj_MediaViewer_close");
            await page.locator(".mn_MediaViewer").waitFor({ state: "hidden" });
            if (await page.locator(".mn_FilePreview_close").isVisible()) await click(page, ".mn_FilePreview_close");
        },
    },
    ...[
        ["SecurityError", "Draft won’t be saved on this device"],
        ["QuotaExceededError", "Draft won't be saved — storage full"],
    ].map(([kind, copy]) => ({
        name: `draft ${kind}`,
        query: chat,
        reusePage: true,
        setup: async (page) => {
            await failDraft(page, kind);
            await page.getByText(copy, { exact: true }).waitFor();
        },
    })),
    transportState("current offline", "screen=chats", "offline", "Offline", undefined, 0),
    transportState(
        "current reconnect",
        "screen=chats",
        "connecting",
        "Reconnecting…Reconnect",
        ".mj_ConnectionBanner_connecting button",
        1,
    ),
    {
        name: "audio load",
        query: "screen=chats",
        reusePage: true,
        setup: async (page) => {
            await patch(page, { connection: "online" });
            await failFile(page, "sample.ogg", "audio/ogg");
        },
        control: ".mj_Audio_retry",
    },
    transportState("People offline", chat + "&peopleChat=offline", undefined, "Offline", undefined, 0),
    {
        name: "queued chat release",
        query: chat + "&parts=timeline",
        control: ".mj_QueuedReleaseCard .mj_QueuedReplyButtons button",
    },
    {
        name: "queued task release",
        query: "screen=for-you&look.for-you=new&state=detail-queue-queued",
        control: ".mj_ItemReplyDelivery .mj_QueuedReplyButtons button",
    },
    {
        name: "expired task release",
        query: "screen=for-you&look.for-you=new&state=detail-queue-expired",
        control: ".mj_ItemReplyDelivery .mj_QueuedReplyButtons button",
    },
    ...[inbox, "screen=for-you&view=list"].map((query) => ({
        name: "inbox load",
        query,
        control: `${retryIn(".mn_FyEmpty")}, ${retryIn(".mj_TrackerEmpty")}`,
        setup: (page) => patch(page, { inboxItems: undefined, inboxError: "Sample connection failure" }),
    })),
    {
        name: "Done load",
        query: "screen=for-you&view=list",
        setup: async (page) => {
            await page.evaluate(() => {
                const client = window.statusStateClient;
                client.loadInboxDone = async () =>
                    client.patch({ inboxDone: { error: "Sample connection failure", loading: false, items: [] } });
            });
            await page.getByRole("tab", { name: "Done", exact: true }).last().click();
        },
        control: retryIn(".mj_TrackerStaleNotice"),
    },
    {
        name: "tasks load",
        query: chat + "&look.tasks=new&tasks=1&taskState=failure",
        control: retryIn(".mn_TaskEmpty"),
    },
    {
        name: "task detail load",
        query: chat + "&look.tasks=new&tasks=1&taskState=detail-failure",
        setup: (page) => click(page, ".mj_ChatTasks .mn_FyRow_open"),
        control: retryIn(".mn_TaskEmpty"),
    },
    {
        name: "memories load",
        query: "screen=memories&look.memories=new&empty=memories-unavailable",
        control: retryIn(".mn_ScreenEmpty"),
    },
    ...["new", "current"].map((look) => ({
        name: `${look} search load`,
        query: inbox + `&look.search=${look}`,
        setup: search,
        control: retryIn(look === "new" ? ".mn_Search_notice" : ".mj_TrackerStaleNotice"),
        verify: async (page) => {
            await page.waitForFunction(() => window.statusSearchStarted);
            await page.evaluate(() => {
                const client = window.statusStateClient;
                client.searchEverything = async (query) => {
                    if (query === "sample notes") {
                        client.patch({
                            globalSearch: { query, results: [], chats: [], loading: false, failed: false },
                        });
                    }
                };
            });
            await button(page, "Retry").click();
            assert.equal(await page.getByTestId("global-search").inputValue(), "sample notes");
            await button(page, "Retry").waitFor({ state: "hidden" });
        },
    })),
    {
        name: "boxes load",
        query: inbox + "&ops=fleet&look.boxes=new",
        setup: async (page) => {
            await failRead(page, "listAgents");
            await entrance(page, "Boxes");
        },
        control: ".mn_Boxes button:text-is('Retry')",
    },
    {
        name: "box wake failure",
        query: inbox + "&ops=fleet&look.boxes=new",
        setup: wake,
        control: 'button[aria-label="Try again to wake box-c"]',
    },
    {
        name: "Settings chunk",
        query: chat + "&list=1&look.settings=new&boxPicker=ready",
        setup: async (page) => {
            await page.evaluate(() => {
                window.statusStateClient.probeAgent = async () => "failed";
            });
            await click(page, ".mn_ChatList_new");
            await button(page, "Wake box-c").click();
            const failure = page.getByRole("dialog").getByText("Didn't wake", { exact: true });
            await failure.waitFor();
            for (const theme of themes) {
                await setTheme(page, theme);
                assert.deepEqual(problems(await measure(page, 'button[aria-label="Try again to wake box-c"]', 0)), []);
            }
            await setTheme(page, "light");
            await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
            await failure.waitFor({ state: "detached" });
            await blockSettings(page);
        },
        control: ".mn_ErrorButton",
        verify: async (page) => {
            assert.equal(await page.getByRole("heading", { name: "Settings", exact: true }).count(), 1);
            await button(page, "Retry").click();
            await page.locator(".mn_Settings").waitFor();
        },
    },
    {
        name: "viewer chunk",
        query: chat + "&mediaCases=videos&media=1",
        setup: async (page) => {
            await page.route("**/media-viewer.*.js", (route) => route.abort(), { times: 1 });
            await page.locator('[data-media-event="20"] .mn_MediaExpand').click();
        },
        control: retryIn(".mn_MediaViewer"),
        verify: async (page) => {
            await page.locator(".mn_MediaViewer").getByRole("button", { name: "Retry", exact: true }).click();
            await page.locator(".mn_MediaViewer .mj_MediaViewer_download").waitFor();
            assert.ok((await page.locator(".mj_MediaViewer_name").textContent()).includes("Clip"));
        },
    },
    {
        name: "document load",
        query: chat + "&docs=failed",
        setup: (page) => click(page, ".mn_DocCard"),
        control: retryIn(".mn_DocsLoading"),
    },
    {
        name: "shared document load",
        query: chat + "&look.for-you=new&look.settings=new&docs-share=received-card",
        setup: sharedDoc,
        control: retryIn(".mn_DocsLoading"),
    },
    { name: "file card preview", query: chat + "&preview=error", control: ".mn_FileCardTap:text-is('Retry')" },
    {
        name: "file preview",
        reusePage: true,
        query: chat + "&preview=error",
        setup: async (page) => {
            await click(page, '[data-file-ref="fixture-wide-timeline.svg"]');
        },
        control: ".mj_FilesRetry",
    },
    ...[
        ["images", 17, "Retry"],
        ["videos", 19, "Retry"],
        ["videos", 18, "Download"],
    ].map(([media, seq, label]) => ({
        name: `${media} ${label}`,
        query: chat + `&media=1&mediaCases=${media}`,
        reusePage: true,
        setup: (page) => page.locator(`[data-media-event="${seq}"]`).scrollIntoViewIfNeeded(),
        control: `[data-media-event="${seq}"] button:text-is("${label}")`,
        verify: async (page) => {
            if (page.viewportSize().width !== 390 || seq !== 17) return;
            const tile = page.locator(`[data-media-event="${seq}"]`);
            const overlaps = await tile.locator(".mn_MediaNoPreview_reason").evaluate((node) => {
                const action = node.parentElement.querySelector("button");
                const range = document.createRange();
                range.selectNodeContents(node);
                return [...range.getClientRects()].some(({ left, right, top, bottom }) => {
                    for (let y = top + 0.5; y < bottom; y += 1) {
                        for (let x = left + 0.5; x < right; x += 1) {
                            if (action.contains(document.elementFromPoint(x, y))) return true;
                        }
                    }
                    return false;
                });
            });
            assert.equal(overlaps, false, "Retry's touch area clears the image failure text");
        },
    })),
    ...["list", "answers"].map((state) => ({
        name: `requests ${state} load`,
        query: chat + `&chat=c-coord&mode=quiet&quietreq=${state}-error`,
        setup: async (page) => {
            const direct = button(page, "Your requests");
            if (await direct.isVisible()) await direct.click();
            else {
                await button(page, "Conversation actions").click();
                await page.getByRole("menuitem", { name: "Your requests", exact: true }).click();
            }
            if (state === "answers") await page.getByText("Can Alice review the report?", { exact: true }).click();
        },
        control: retryIn(".mn_Requests_error"),
    })),
    {
        name: "current release update",
        query: "screen=chats",
        beforeLoad: (page) =>
            page.route("**/index.html?build-check=*", (route) =>
                route.fulfill({
                    body: '<script src="/assets/main.0123456789abcdef.js"></script>',
                    contentType: "text/html",
                }),
            ),
        control: ".mj_UpdateBanner button",
    },
    { name: "chunk update", query: "errors=chunk", control: ".mn_Toast_action" },
    ...["new", "current"].map((look) => ({
        name: `${look} sign in`,
        query: chat + `&look.signin=${look}`,
        setup: async (page) => {
            await page.evaluate(() =>
                window.statusStateClient.logout("Your session has ended. Sign in again to continue."),
            );
            const field = page.locator('input[autocomplete="username"]');
            await field.fill("alice");
            await page.locator('input[autocomplete="current-password"]').fill("sample-password");
        },
        control: "button.mn_SignIn_submit, button.mj_LoginSubmit",
    })),
];

async function transition(page) {
    const panel = page.locator(".mj_ChatView_messagePanel");
    const composer = page.locator(".mj_ComposerInput_input");
    const tail = () => panel.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop);
    const nextFrame = () =>
        page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await panel.waitFor();
    await panel.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
    });
    await page.waitForFunction(() => {
        const node = document.querySelector(".mj_ChatView_messagePanel");
        return node.scrollHeight - node.clientHeight - node.scrollTop <= 1;
    });
    await nextFrame();
    const composerTop = (await composer.boundingBox()).y;
    assert.ok((await tail()) <= 1, "starts at the latest message");
    await patch(page, { connection: "connecting" });
    await page.locator(".mn_ConnectionStrip").waitFor();
    await nextFrame();
    assert.ok((await tail()) <= 1, "follows the latest message when strip appears");
    assert.ok(Math.abs((await composer.boundingBox()).y - composerTop) <= 1, "composer stays anchored");
    await patch(page, { connection: "online" });
    await page.locator(".mn_ConnectionStrip").waitFor({ state: "detached" });
    await nextFrame();
    assert.ok((await tail()) <= 1, "follows the latest message when strip clears");
    await panel.hover();
    await page.mouse.wheel(0, -450);
    await page.waitForFunction(() => {
        const node = document.querySelector(".mj_ChatView_messagePanel");
        return node.scrollHeight - node.clientHeight - node.scrollTop > 300;
    });
    // A wheel scroll can still be moving on a slow machine: read the row once it has stopped.
    await panel.evaluate(
        (node) =>
            new Promise((resolve) => {
                let top = node.scrollTop;
                let since = performance.now();
                const check = () => {
                    if (node.scrollTop !== top) {
                        top = node.scrollTop;
                        since = performance.now();
                    }
                    if (performance.now() - since >= 250) resolve();
                    else requestAnimationFrame(check);
                };
                check();
            }),
    );
    const anchor = await panel.evaluate((node) => {
        const top = node.getBoundingClientRect().top + 80;
        const row = [...node.querySelectorAll("[data-event-id]")].find((el) => el.getBoundingClientRect().top >= top);
        return { selector: `[data-event-id="${row.dataset.eventId}"]`, y: row.getBoundingClientRect().top };
    });
    await patch(page, { connection: "connecting" });
    await page.locator(".mn_ConnectionStrip").waitFor();
    await nextFrame();
    const row = panel.locator(anchor.selector).first();
    assert.ok(Math.abs((await row.boundingBox()).y - anchor.y) <= 1, "reading position when strip appears");
    await patch(page, { connection: "online" });
    await page.locator(".mn_ConnectionStrip").waitFor({ state: "detached" });
    await nextFrame();
    assert.ok(Math.abs((await row.boundingBox()).y - anchor.y) <= 1, "reading position when strip clears");
}

async function run() {
    ensureDesign();
    const { server, base } = await serve({ localOnly: true });
    const browser = await chromium.launch();
    let passed = 0;
    const failures = [];
    const select = process.env.STATUS_CASE ? new RegExp(process.env.STATUS_CASE) : /./;
    const checks = [...cases, { name: "connection scroll anchor", query: chat + "&long=1", setup: transition }];
    const section = checks.findIndex(({ name }) => name === "tasks load");
    const groups = [checks.slice(0, section), checks.slice(section)]
        .map((group) => group.filter(({ name }) => select.test(name)))
        .filter((group) => group.length > 0);
    try {
        await Promise.all(
            [390, 1440].flatMap((width) =>
                groups.map(async (group) => {
                    const context = await browser.newContext({
                        viewport: { width, height: 900 },
                        hasTouch: width === 390,
                        colorScheme: "light",
                        reducedMotion: "reduce",
                        serviceWorkers: "block",
                    });
                    await context.addInitScript(() => {
                        localStorage.clear();
                        sessionStorage.clear();
                        // Unit tests cover the grace period. Reach the settled strip without waiting for it.
                        const timeout = window.setTimeout.bind(window);
                        window.setTimeout = (handler, delay, ...args) =>
                            timeout(handler, delay === 2500 ? 50 : delay, ...args);
                    });
                    const page = await context.newPage();
                    page.setDefaultTimeout(5000);
                    await page.clock.setFixedTime(new Date(NOW));
                    try {
                        let loadedQuery;
                        for (const item of group) {
                            const label = `${width} ${item.name}`;
                            const errors = [];
                            const onError = (error) => errors.push(String(error));
                            page.on("pageerror", onError);
                            try {
                                if (!item.reusePage || loadedQuery !== item.query) {
                                    await item.beforeLoad?.(page);
                                    await page.goto(`${base}/?look.shell=new&status-states&theme=light&${item.query}`, {
                                        waitUntil: "domcontentloaded",
                                    });
                                    await page.locator('html[data-ready="1"]').waitFor({ state: "attached" });
                                    await page.evaluate(() => document.fonts.ready);
                                    loadedQuery = item.query;
                                }
                                // Theme changes exercise the application's theme listener in place.
                                // This keeps the same UI state and avoids running each fixture setup twice.
                                await setTheme(page, "light");
                                await item.setup?.(page);
                                for (const theme of themes) {
                                    await setTheme(page, theme);
                                    const report = await measure(
                                        page,
                                        item.control,
                                        item.expectedWarnings ?? 0,
                                        item.pendingCopy,
                                    );
                                    if (process.env.STATUS_SIZES && theme === "light" && report.controls.length) {
                                        console.log(
                                            label,
                                            report.controls
                                                .map(({ label, bounds }) => `${label} ${bounds.join(" × ")}`)
                                                .join(", "),
                                        );
                                    }
                                    const issues = problems(report);
                                    assert.deepEqual(issues, [], `${theme}: ${issues.join(", ")}`);
                                }
                                await item.verify?.(page);
                                assert.deepEqual(errors, []);
                                passed += themes.length;
                            } catch (error) {
                                failures.push(`${label}: ${error.message}`);
                                console.error(failures.at(-1));
                            } finally {
                                page.off("pageerror", onError);
                                await page.unrouteAll({ behavior: "ignoreErrors" });
                            }
                        }
                    } finally {
                        await context.close();
                    }
                }),
            ),
        );
    } finally {
        await browser.close();
        server.close();
    }
    console.log(`status states: ${passed} passed, ${failures.length} failed`);
    if (failures.length) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
