/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JournalApiError } from "../api";
import type { MatronJournalClient } from "../client";
import { MediaViewerContext } from "../media-viewer";
import { ChatMedia } from "../new/chats/ChatMedia";
import type { JournalEvent } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let preview: jest.Mock;
let original: jest.Mock;
let openViewer: jest.Mock;
let client: MatronJournalClient;

const event = (video = false, size = 1000): JournalEvent => ({
    seq: 1,
    ts: 1,
    convo_id: "chat",
    sender: "agent:alice",
    type: video ? "file" : "image",
    payload: {
        blob_ref: "fixture-media",
        filename: video ? "clip.webm" : "image.png",
        content_type: video ? "video/webm" : "image/png",
        size,
        dims: { width: 640, height: 480 },
    },
});

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    preview = jest.fn().mockResolvedValue("blob:preview");
    original = jest.fn().mockResolvedValue("blob:original");
    openViewer = jest.fn();
    client = {
        mediaUrl: original,
        mediaPreviewUrl: preview,
        isMediaExpired: () => false,
    } as unknown as MatronJournalClient;
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    jest.restoreAllMocks();
    jest.useRealTimers();
});

async function render(media = event()) {
    await act(async () =>
        root.render(
            <MediaViewerContext.Provider value={{ openViewer }}>
                <ChatMedia client={client} events={[media]} />
            </MediaViewerContext.Provider>,
        ),
    );
}

const reason = () => container.querySelector(".mn_MediaNoPreview_reason")?.textContent;
const image = () => container.querySelector("img")!;
const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

it.each([404, 405, 0])("tries the original after preview status %s", async (status) => {
    preview.mockRejectedValue(new JournalApiError("Preview failed", status));
    await render();
    expect(original).toHaveBeenCalledTimes(1);
    expect(image().src).toBe("blob:original");
    await act(async () => image().dispatchEvent(new Event("load")));
    expect(reason()).toBeUndefined();
});

it("does not fall back using the next session after a retried preview fails", async () => {
    jest.useFakeTimers();
    let generation = 1;
    Object.defineProperty(client, "sessionGeneration", { get: () => generation });
    let fail!: (error: Error) => void;
    preview.mockReturnValue(
        new Promise((_resolve, reject) => {
            fail = reject;
        }),
    );
    await render();
    await act(async () => jest.advanceTimersByTime(20_000));
    const retry = container.querySelector<HTMLButtonElement>(".mn_MediaRecovery")!;
    expect(retry.textContent).toBe("Retry");
    await act(async () => retry.click());
    expect(preview).toHaveBeenCalledTimes(2);

    generation++;
    await act(async () => fail(new JournalApiError("Sample preview unavailable", 404)));
    expect(original).not.toHaveBeenCalled();
});

it("falls back once after an image decode error, then shows the unavailable face", async () => {
    await render();
    expect(original).not.toHaveBeenCalled();
    await act(async () => image().dispatchEvent(new Event("error")));
    expect(original).toHaveBeenCalledTimes(1);
    expect(image().src).toBe("blob:original");
    await act(async () => image().dispatchEvent(new Event("error")));
    expect(original).toHaveBeenCalledTimes(1);
    expect(reason()).toBe("Image unavailable");
    expect(container.querySelector(".mn_MediaRecovery")?.textContent).toBe("Retry");
});

it("shows a face when the preview and original both fail", async () => {
    preview.mockRejectedValue(new JournalApiError("Not found", 404));
    original.mockRejectedValue(new JournalApiError("Not found", 404));
    await render();
    expect(reason()).toBe("Image unavailable");
    expect(container.querySelector(".mn_MediaNoPreview svg")).not.toBeNull();
});

it("shows a large video without fetching it and expands without playing", async () => {
    await render(event(true, 12_400_000));
    expect(original).not.toHaveBeenCalled();
    expect(reason()).toBe("12.4 MB");
    await act(async () => button("Open clip.webm full screen").click());
    expect(openViewer).toHaveBeenCalledWith("fixture-media", button("Open clip.webm full screen"));
    expect(original).not.toHaveBeenCalled();
});

it("does not fetch unknown-size video until play", async () => {
    const media = event(true);
    delete media.payload.size;
    await render(media);
    expect(original).not.toHaveBeenCalled();
    expect(reason()).toBe("Unknown size");
});

it("shows a no-preview face on video download failure before play", async () => {
    original.mockRejectedValue(new Error("Couldn't load"));
    await render(event(true));
    expect(reason()).toBe("Couldn't load");
    expect(container.querySelector("video")).toBeNull();
});

it("seeks a video poster off zero and offers download and full screen after a decode error", async () => {
    await render(event(true));
    const video = container.querySelector("video")!;
    Object.defineProperty(video, "duration", { value: 0.12 });
    await act(async () => video.dispatchEvent(new Event("loadedmetadata")));
    expect(video.currentTime).toBe(0.06);
    await act(async () => video.dispatchEvent(new Event("error")));
    expect(reason()).toBe("Can't play here");
    expect(container.querySelector("video")).toBeNull();
    expect(container.querySelector(".mn_MediaRecovery")?.textContent).toBe("Download");
    const expand = button("Open clip.webm full screen");
    await act(async () => expand.click());
    expect(openViewer).toHaveBeenCalledWith("fixture-media", expand);
});

it("shows a timeout face for a hanging preview", async () => {
    jest.useFakeTimers();
    preview.mockReturnValue(new Promise(() => undefined));
    await render();
    await act(async () => jest.advanceTimersByTime(19_999));
    expect(reason()).toBe("Loading…");
    await act(async () => jest.advanceTimersByTime(1));
    expect(reason()).toBe("Couldn't load");
});

it("downloads the cached original on click, not render", async () => {
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
        this: HTMLAnchorElement,
    ) {
        expect(this.href).toBe("blob:original");
        expect(this.download).toBe("image.png");
    });
    await render();
    expect(original).not.toHaveBeenCalled();
    await act(async () => button("Download image.png").click());
    expect(original).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(openViewer).not.toHaveBeenCalled();
});

it.each(["agent:alice", "user:alice"])(
    "reserves independent caption and capped image geometry for %s",
    async (sender) => {
        const media = event();
        media.sender = sender;
        media.payload.dims = { width: 120, height: 1600 };
        media.payload.caption = "A tall image with a readable caption";
        await render(media);
        const card = container.querySelector<HTMLElement>(".mn_MediaCard")!;
        expect(card.classList.contains("mn_MediaCard_image")).toBe(true);
        expect(card.style.getPropertyValue("--mn-media-height")).toBe("1600px");
        expect(card.querySelector(".mn_MediaCaption")).toBeNull();
        expect(card.nextElementSibling?.classList.contains("mn_MediaCaption")).toBe(true);
    },
);

describe("caption as its own bubble", () => {
    const captioned = (kind: "image" | "video" | "grid", sender = "agent:alice"): JournalEvent[] => {
        const events = kind === "grid" ? [event(), event(), event()] : [event(kind === "video")];
        events.forEach((e, index) => Object.assign(e, { seq: index + 1, ts: index + 1, sender }));
        events.at(-1)!.payload.caption = "Short caption";
        return events;
    };
    const renderAll = (events: JournalEvent[], rowHandlers?: Parameters<typeof ChatMedia>[0]["rowHandlers"]) =>
        act(async () =>
            root.render(
                <MediaViewerContext.Provider value={{ openViewer }}>
                    <ChatMedia client={client} events={events} rowHandlers={rowHandlers} />
                </MediaViewerContext.Provider>,
            ),
        );

    it.each([
        ["image", "agent:alice"],
        ["video", "agent:alice"],
        ["grid", "agent:alice"],
        ["image", "user:alice"],
        ["grid", "user:alice"],
    ] as const)("draws a captioned %s from %s as the bare card, then the caption bubble", async (kind, sender) => {
        await renderAll(captioned(kind, sender));
        const card = container.querySelector<HTMLElement>(".mn_MediaCard")!;
        const caption = container.querySelector<HTMLElement>(".mn_MediaCaption")!;
        expect(card.contains(caption)).toBe(false);
        expect(card.classList.contains("mn_MediaCard_captioned")).toBe(false);
        expect(caption.classList.contains("mn_CaptionBubble")).toBe(true);
        expect(caption.textContent).toBe("Short caption");
        const group = card.parentElement!;
        expect(group.className).toBe("mn_MediaWithCaption");
        expect([...group.children]).toEqual([card, caption]);
    });

    it("draws no caption bubble without a caption", async () => {
        await renderAll([event()]);
        expect(container.querySelector(".mn_MediaWithCaption > .mn_MediaCard")).not.toBeNull();
        expect(container.querySelector(".mn_CaptionBubble")).toBeNull();
    });

    it("keeps a playing video's tile mounted when a captioned item joins its group", async () => {
        const clip = { ...event(true), seq: 1, ts: 1 };
        await renderAll([clip]);
        const tile = container.querySelector<HTMLElement>('.mn_MediaTile[data-media-event="1"]')!;
        await act(async () => button("Play clip.webm").click());
        const player = tile.querySelector("video");
        const still = { ...event(), seq: 2, ts: 2 };
        still.payload = { ...still.payload, caption: "A clip and a still" };
        await renderAll([clip, still]);
        expect(container.querySelector(".mn_CaptionBubble")?.textContent).toBe("A clip and a still");
        expect(container.querySelector('.mn_MediaTile[data-media-event="1"]')).toBe(tile);
        expect(tile.querySelector("video")).toBe(player);
    });

    it("gives the caption bubble the last event's row handlers, so the message menu treats both as one", async () => {
        const events = captioned("grid");
        const onContextMenu = jest.fn();
        const rowHandlers = jest.fn((target: JournalEvent) => ({
            onContextMenu: () => onContextMenu(target.seq),
            onPointerDown: jest.fn(),
            onPointerMove: jest.fn(),
            onPointerUp: jest.fn(),
            onPointerCancel: jest.fn(),
            onClickCapture: jest.fn(),
        }));
        await renderAll(events, rowHandlers as never);
        const caption = container.querySelector<HTMLElement>(".mn_CaptionBubble")!;
        await act(async () => {
            caption.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        });
        expect(onContextMenu).toHaveBeenCalledWith(3);
    });

    describe("styles", () => {
        const media = readFileSync(join(__dirname, "../new/chats/chat-media.pcss"), "utf8");
        const screen = readFileSync(join(__dirname, "../new/chats/chat-screen.pcss"), "utf8");
        const rule = (css: string, selector: string) => {
            const at = css.indexOf(selector + " {");
            expect(at).toBeGreaterThanOrEqual(0);
            return css.slice(at, css.indexOf("}", at));
        };

        it("never stretches a captioned card to the lane", () => {
            expect(media).not.toMatch(/mn_MediaCard[\w]*\.mn_MediaCard_captioned/);
            expect(media).not.toMatch(/:has\(\.mn_MediaCard_image\.mn_MediaCard_captioned\)/);
            for (const block of media.split("}"))
                if (/\.mn_MediaCard[\w]*[^{,]*\{/.test(block)) expect(block).not.toMatch(/(^|[^-])width: 100%;/);
        });

        it("sizes the caption to its text, one small gap under the card", () => {
            expect(rule(media, '[data-look="new"] .mn_CaptionBubble')).toMatch(/width: fit-content;/);
            const group = rule(media, '[data-look="new"] .mn_MediaWithCaption');
            expect(group).toMatch(/flex-direction: column;/);
            expect(group).toMatch(/gap: var\(--matron-space-2\);/);
            expect(
                rule(
                    media,
                    '[data-look="new"] :is(.mj_EventTile, .mj_SubChatPane_row)[data-self="true"] .mn_MediaWithCaption',
                ),
            ).toMatch(/align-items: flex-end;/);
        });

        it("lets an own caption use the plain bubble's full width", () => {
            expect(
                rule(
                    media,
                    '[data-look="new"] .mj_EventTile[data-self="true"] .mn_MediaWithCaption > .mn_CaptionBubble',
                ),
            ).toMatch(/max-width: 100%;/);
            expect(screen).not.toMatch(/\.mn_CaptionBubble \{\s*max-width: var\(--mn-pending-own-width\);/);
        });

        it("draws the caption as the row bubble in the subagent pane, aligned to the sender's side", () => {
            const parts = readFileSync(join(__dirname, "../new/chats/media-parts.pcss"), "utf8");
            expect(parts).toMatch(
                /\.mj_SubChatPane_row,\s*\[data-look="new"\] \.mj_SubChatPane_row \.mn_CaptionBubble \{[^}]*background: var\(--matron-surface-raised\);/,
            );
            expect(parts).toMatch(
                /\.mj_SubChatPane_row\[data-self="true"\],\s*\[data-look="new"\] \.mj_SubChatPane_row\[data-self="true"\] \.mn_CaptionBubble \{[^}]*background: var\(--matron-surface-own-bubble\);/,
            );
            const paneRow = rule(media, '[data-look="new"] .mj_SubChatPane_row:has(.mn_MediaWithCaption)');
            expect(paneRow).toMatch(/background: transparent;/);
            // A definite row width, so the card does not shrink to a short caption's width.
            expect(paneRow).toMatch(/(^|[^-])width: 100%;/);
            expect(
                rule(
                    media,
                    '[data-look="new"] .mj_SubChatPane_row[data-self="true"] .mn_MediaWithCaption > .mn_CaptionBubble',
                ),
            ).toMatch(/align-self: flex-end;/);
        });

        it("reuses the message bubble rules on both sides", () => {
            expect(screen).toMatch(
                /\.mj_EventTile\[data-self="true"\] \.mn_CaptionBubble \{[^}]*border-radius: var\(--matron-radius-bubble\);[^}]*background: var\(--matron-surface-own-bubble\);/,
            );
            expect(screen).toMatch(
                /\.mj_ChatView_body \.mj_EventTile\[data-self="false"\] \.mn_CaptionBubble \{\s*width: fit-content;[^}]*background: var\(--matron-surface-card\);/,
            );
        });
    });
});
