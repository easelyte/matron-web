/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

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

it("falls back once after an image decode error, then shows the unavailable face", async () => {
    await render();
    expect(original).not.toHaveBeenCalled();
    await act(async () => image().dispatchEvent(new Event("error")));
    expect(original).toHaveBeenCalledTimes(1);
    expect(image().src).toBe("blob:original");
    await act(async () => image().dispatchEvent(new Event("error")));
    expect(original).toHaveBeenCalledTimes(1);
    expect(reason()).toBe("Image unavailable");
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

it("seeks a video poster off zero and opens the viewer after a decode error", async () => {
    await render(event(true));
    const video = container.querySelector("video")!;
    Object.defineProperty(video, "duration", { value: 0.12 });
    await act(async () => video.dispatchEvent(new Event("loadedmetadata")));
    expect(video.currentTime).toBe(0.06);
    await act(async () => video.dispatchEvent(new Event("error")));
    expect(reason()).toBe("Can't play here");
    expect(container.querySelector("video")).toBeNull();
    await act(async () => button("Play clip.webm").click());
    expect(openViewer).toHaveBeenCalledWith("fixture-media", button("Play clip.webm"));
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
        expect(card.querySelector(".mn_MediaCaption")).not.toBeNull();
    },
);
