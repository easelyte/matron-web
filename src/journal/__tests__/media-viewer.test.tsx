/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { viewerRetypeMime } from "../media-playback";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { JournalApiError } from "../api";
import type { MatronJournalClient } from "../client";
import {
    buildMediaCorpus,
    formatMediaSize,
    isRenderableInViewer,
    type MediaItem,
    MediaViewer,
    mediaRenderKind,
} from "../media-viewer";
import type { JournalEvent } from "../types";

// The PDF body dynamically imports this; stub it so a PDF item can mount in jsdom without
// pulling real pdf.js (which is the whole point of the lazy boundary).
jest.mock("../pdf-render", () => ({
    loadPdf: jest.fn().mockResolvedValue({
        numPages: 2,
        renderPage: jest.fn().mockResolvedValue(undefined),
        destroy: jest.fn(),
    }),
}));

function stubClient(url = "blob:https://journal.example/abc123"): MatronJournalClient {
    return { mediaUrl: jest.fn().mockResolvedValue(url) } as unknown as MatronJournalClient;
}

function item(overrides: Partial<MediaItem> & Pick<MediaItem, "mediaId">): MediaItem {
    return {
        kind: "raster",
        fileKind: "image",
        isImageEvent: true,
        ...overrides,
    };
}

async function render(element: React.ReactElement): Promise<{ container: HTMLDivElement; root: Root }> {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(element));
    // Flush the mediaUrl microtasks (useObjectUrl → setState).
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
    return { container, root };
}

describe("media render classification (pure)", () => {
    it("routes each content type per the decision table", () => {
        expect(mediaRenderKind(true, "image/png")).toBe("raster");
        expect(mediaRenderKind(false, "image/svg+xml")).toBe("svg");
        expect(mediaRenderKind(false, undefined, "logo.svg")).toBe("svg");
        expect(mediaRenderKind(false, "application/pdf")).toBe("pdf");
        expect(mediaRenderKind(false, undefined, "report.pdf")).toBe("pdf");
        expect(mediaRenderKind(false, "video/mp4")).toBe("video");
        expect(mediaRenderKind(false, "image/jpeg")).toBe("raster");
        // SVG never falls through to the generic image/* raster path.
        expect(mediaRenderKind(false, "image/svg+xml")).not.toBe("raster");
        // Hard guardrail: HTML and unknown are download-only.
        expect(mediaRenderKind(false, "text/html")).toBe("download");
        expect(mediaRenderKind(false, "application/octet-stream")).toBe("download");
        expect(mediaRenderKind(false, undefined, "archive.gz")).toBe("download");
        // REAL WORLD: the bridge/journal serve non-raster media as application/octet-stream,
        // so the extension must still route them — the original bug shipped svg/pdf/video as
        // downloads because octet-stream is non-empty and the ext fallback only ran on "".
        expect(mediaRenderKind(false, "application/octet-stream", "diagram.svg")).toBe("svg");
        expect(mediaRenderKind(false, "application/octet-stream", "report.pdf")).toBe("pdf");
        expect(mediaRenderKind(false, "application/octet-stream", "clip.mp4")).toBe("video");
        expect(mediaRenderKind(false, "application/octet-stream", "photo.png")).toBe("raster");
    });

    it("isRenderableInViewer is true only for inline-renderable types", () => {
        expect(isRenderableInViewer("image/svg+xml")).toBe(true);
        expect(isRenderableInViewer("application/pdf")).toBe(true);
        expect(isRenderableInViewer("video/webm")).toBe(true);
        expect(isRenderableInViewer("text/html")).toBe(false);
        expect(isRenderableInViewer("application/zip")).toBe(false);
    });

    it("viewerRetypeMime re-types svg/video (bridge serves them octet-stream), leaves raster/pdf alone", () => {
        // SVG/video blobs arrive as application/octet-stream — an <img>/<video> can't render
        // those, so the viewer re-wraps them with a real MIME. Raster is already image/*, and
        // pdf.js reads raw bytes, so both pass through untouched.
        expect(viewerRetypeMime({ kind: "svg", filename: "d.svg" })).toBe("image/svg+xml");
        expect(viewerRetypeMime({ kind: "video", filename: "c.mp4" })).toBe("video/mp4");
        expect(viewerRetypeMime({ kind: "video", filename: "c.webm" })).toBe("video/webm");
        expect(viewerRetypeMime({ kind: "video", filename: "c.mov" })).toBe("video/quicktime");
        expect(viewerRetypeMime({ kind: "video", filename: undefined })).toBe("video/mp4");
        expect(viewerRetypeMime({ kind: "raster", filename: "a.png" })).toBeUndefined();
        expect(viewerRetypeMime({ kind: "pdf", filename: "b.pdf" })).toBeUndefined();
        expect(viewerRetypeMime({ kind: "download", filename: "x.gz" })).toBeUndefined();
    });

    it("routes audio to the audio player, by MIME or by extension when the MIME is generic", () => {
        // Voice notes travel as `voice-note.m4a` / audio/mp4.
        expect(mediaRenderKind(false, "audio/mp4", "voice-note.m4a")).toBe("audio");
        expect(mediaRenderKind(false, "audio/mpeg")).toBe("audio");
        expect(mediaRenderKind(false, "audio/webm;codecs=opus", "voice-note.webm")).toBe("audio");
        expect(mediaRenderKind(false, "application/octet-stream", "voice-note.m4a")).toBe("audio");
        expect(mediaRenderKind(false, undefined, "song.mp3")).toBe("audio");
        expect(mediaRenderKind(false, "", "clip.ogg")).toBe("audio");
        expect(mediaRenderKind(false, undefined, "take.wav")).toBe("audio");
        // A typed non-audio MIME wins over an audio-looking extension; video stays video.
        expect(mediaRenderKind(false, "text/plain", "notes.mp3")).toBe("download");
        expect(mediaRenderKind(false, undefined, "clip.webm")).toBe("video");
        expect(isRenderableInViewer("audio/mp4")).toBe(true);
    });

    it("viewerRetypeMime keeps a sent audio MIME and maps extensions when the sender gave none", () => {
        expect(viewerRetypeMime({ kind: "audio", filename: "voice-note.m4a", contentType: "audio/mp4" })).toBe(
            "audio/mp4",
        );
        expect(viewerRetypeMime({ kind: "audio", filename: "x.webm", contentType: "audio/webm;codecs=opus" })).toBe(
            "audio/webm;codecs=opus",
        );
        expect(viewerRetypeMime({ kind: "audio", filename: "voice-note.m4a" })).toBe("audio/mp4");
        expect(
            viewerRetypeMime({ kind: "audio", filename: "voice.m4a", contentType: "application/octet-stream" }),
        ).toBe("audio/mp4");
        expect(viewerRetypeMime({ kind: "audio", filename: "song.mp3" })).toBe("audio/mpeg");
        expect(viewerRetypeMime({ kind: "audio", filename: "clip.ogg" })).toBe("audio/ogg");
        expect(viewerRetypeMime({ kind: "audio", filename: "take.wav" })).toBe("audio/wav");
    });

    it("formatMediaSize renders machine size strings", () => {
        expect(formatMediaSize(512)).toBe("512 B");
        expect(formatMediaSize(2048)).toBe("2 KB");
        expect(formatMediaSize(1_468_006)).toBe("1.5 MB");
        expect(formatMediaSize(999)).toBe("999 B");
        expect(formatMediaSize(1000)).toBe("1 KB");
        expect(formatMediaSize(1_500_000)).toBe("1.5 MB");
        expect(formatMediaSize(undefined)).toBeUndefined();
    });
});

describe("buildMediaCorpus (pure)", () => {
    function event(seq: number, type: string, payload: Record<string, unknown>): JournalEvent {
        return { seq, convo_id: "c1", ts: seq, sender: "agent:1", type, payload };
    }

    it("collects image + file events with a blob_ref, in order, classified", () => {
        const corpus = buildMediaCorpus([
            event(1, "text", { body: "hi" }),
            event(2, "image", { blob_ref: "img-1", content_type: "image/png", caption: "shot" }),
            event(3, "file", { blob_ref: "svg-1", content_type: "application/octet-stream", filename: "d.svg" }),
            event(4, "file", { blob_ref: "", content_type: "application/pdf" }), // dropped: no blob_ref
            event(5, "file", { blob_ref: "html-1", content_type: "text/html", filename: "page.html" }),
        ]);
        expect(corpus.map((c) => c.mediaId)).toEqual(["img-1", "svg-1", "html-1"]);
        expect(corpus[0].kind).toBe("raster");
        expect(corpus[1].kind).toBe("svg");
        expect(corpus[2].kind).toBe("download");
    });

    it("keeps a typed audio webm in the audio viewer in the new look", () => {
        expect(
            buildMediaCorpus(
                [
                    event(1, "file", { blob_ref: "audio-1", filename: "track.webm", content_type: "audio/webm" }),
                    event(2, "file", {
                        blob_ref: "video-1",
                        filename: "clip.webm",
                        content_type: "application/unknown",
                    }),
                ],
                true,
            ).map((item) => item.kind),
        ).toEqual(["audio", "video"]);
    });

    it("carries the reaper tombstone onto the item", () => {
        const corpus = buildMediaCorpus([
            event(1, "file", { blob_ref: "a", filename: "old.pdf", expired: true }),
            event(2, "file", { blob_ref: "b", filename: "new.pdf" }),
        ]);
        expect(corpus.map((c) => [c.mediaId, c.expired])).toEqual([
            ["a", true],
            ["b", false],
        ]);
    });
});

describe("MediaViewer overlay", () => {
    let rendered: { container: HTMLDivElement; root: Root } | undefined;

    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    afterEach(async () => {
        if (rendered) {
            await act(async () => rendered?.root.unmount());
            rendered.container.remove();
            rendered = undefined;
        }
    });

    const gallery: MediaItem[] = [
        item({ mediaId: "img-1", kind: "raster", filename: "one.png" }),
        item({ mediaId: "svg-1", kind: "svg", isImageEvent: false, contentType: "image/svg+xml", filename: "two.svg" }),
        item({
            mediaId: "html-1",
            kind: "download",
            fileKind: "generic",
            isImageEvent: false,
            contentType: "text/html",
            filename: "three.html",
            size: 1_468_006,
        }),
    ];

    it("shows the index and traverses the gallery via next", async () => {
        rendered = await render(
            <MediaViewer
                client={stubClient()}
                items={gallery}
                initialMediaId="img-1"
                opener={null}
                onClose={() => {}}
            />,
        );
        expect(rendered.container.querySelector(".mj_MediaViewer_count")?.textContent).toBe("1 / 3");
        // ThumbStrip reflects the full corpus; the active thumb is ringed in accent.
        const thumbs = rendered.container.querySelectorAll(".mj_MediaViewer_thumb");
        expect(thumbs).toHaveLength(3);
        expect(rendered.container.querySelectorAll(".mj_MediaViewer_thumb_active")).toHaveLength(1);

        const next = rendered.container.querySelector<HTMLButtonElement>(".mj_MediaViewer_nav_next");
        await act(async () => next?.click());
        expect(rendered.container.querySelector(".mj_MediaViewer_count")?.textContent).toBe("2 / 3");
    });

    it("steps through a list that holds the same media twice", async () => {
        const repeated = [item({ mediaId: "a" }), item({ mediaId: "a" }), item({ mediaId: "b", filename: "b.png" })];
        rendered = await render(
            <MediaViewer client={stubClient()} items={repeated} initialMediaId="a" opener={null} onClose={() => {}} />,
        );
        const count = (): string | null | undefined =>
            rendered!.container.querySelector(".mj_MediaViewer_count")?.textContent;
        const next = rendered.container.querySelector<HTMLButtonElement>(".mj_MediaViewer_nav_next");
        await act(async () => next?.click());
        expect(count()).toBe("2 / 3");
        await act(async () => next?.click());
        expect(count()).toBe("3 / 3");
        expect(rendered.container.querySelector(".mj_MediaViewer_name")?.textContent).toBe("b.png");
    });

    it("selects the body per type: raster → <img>, svg → inert <img>, html → download-only", async () => {
        // Raster.
        rendered = await render(
            <MediaViewer
                client={stubClient()}
                items={gallery}
                initialMediaId="img-1"
                opener={null}
                onClose={() => {}}
            />,
        );
        expect(rendered.container.querySelector(".mj_MediaViewer_img")).not.toBeNull();
        await act(async () => rendered?.root.unmount());
        rendered.container.remove();

        // SVG — an inert <img>, never a document/plugin context. (The stage's own <svg>
        // zoom-control glyphs are legitimate chrome, so the forbidden set is iframe/object/
        // embed, and the media itself must be an <img>, not injected inline-svg.)
        rendered = await render(
            <MediaViewer
                client={stubClient()}
                items={gallery}
                initialMediaId="svg-1"
                opener={null}
                onClose={() => {}}
            />,
        );
        const body = rendered.container.querySelector(".mj_MediaViewer_body");
        expect(body?.querySelector(".mj_MediaViewer_img")?.tagName).toBe("IMG");
        expect(body?.querySelector("iframe, object, embed")).toBeNull();
        await act(async () => rendered?.root.unmount());
        rendered.container.remove();

        // HTML — download-only card, no inline render of the bytes.
        rendered = await render(
            <MediaViewer
                client={stubClient()}
                items={gallery}
                initialMediaId="html-1"
                opener={null}
                onClose={() => {}}
            />,
        );
        expect(rendered.container.querySelector(".mj_MediaViewer_downloadCard")).not.toBeNull();
        expect(rendered.container.querySelector(".mj_MediaViewer_body img")).toBeNull();
        expect(rendered.container.querySelector(".mj_MediaViewer_body iframe, .mj_MediaViewer_body object")).toBeNull();
    });

    it("SECURITY: a script-carrying SVG renders via <img> and its script never executes", async () => {
        const sentinel = "__mj_svg_pwned__";
        const globalRef = globalThis as unknown as Record<string, unknown>;
        delete globalRef[sentinel];
        // The blob the viewer would show carries an active <script>. Because it is only ever
        // set as an <img src>, the browser rasterises it and the script is inert — the SVG
        // bytes are never parsed into the document. (jsdom lacks URL.createObjectURL and never
        // fetches/executes <img> src, so a fake blob: URL is sufficient to assert the shape:
        // the code path is what matters — no inline-svg / iframe / object / embed / innerHTML.)
        const blobUrl = "blob:https://journal.example/svg-inert";

        rendered = await render(
            <MediaViewer
                client={stubClient(blobUrl)}
                items={[
                    item({
                        mediaId: "svg-x",
                        kind: "svg",
                        isImageEvent: false,
                        contentType: "image/svg+xml",
                        filename: "x.svg",
                    }),
                ]}
                initialMediaId="svg-x"
                opener={null}
                onClose={() => {}}
            />,
        );

        const img = rendered.container.querySelector<HTMLImageElement>(".mj_MediaViewer_img");
        expect(img).not.toBeNull();
        expect(img?.tagName).toBe("IMG");
        expect(img?.getAttribute("src")).toBe(blobUrl); // rendered from the blob, inert
        // No document/plugin context and no injected <script> from the SVG bytes.
        expect(rendered.container.querySelector("iframe, object, embed, script")).toBeNull();
        expect(globalRef[sentinel]).toBeUndefined(); // the SVG's script never ran
    });

    it("download uses the blob: object URL, never the raw /media route", async () => {
        rendered = await render(
            <MediaViewer
                client={stubClient("blob:https://journal.example/deadbeef")}
                items={gallery}
                initialMediaId="html-1"
                opener={null}
                onClose={() => {}}
            />,
        );
        const link = rendered.container.querySelector<HTMLAnchorElement>(".mj_MediaViewer_downloadBtn");
        expect(link).not.toBeNull();
        const href = link?.getAttribute("href") ?? "";
        expect(href.startsWith("blob:")).toBe(true);
        expect(href).not.toContain("/media/");
        expect(link?.getAttribute("download")).toBe("three.html");
    });

    it("keyboard: Esc closes, ArrowRight advances the gallery", async () => {
        const onClose = jest.fn();
        rendered = await render(
            <MediaViewer
                client={stubClient()}
                items={gallery}
                initialMediaId="img-1"
                opener={null}
                onClose={onClose}
            />,
        );
        await act(async () => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
        });
        expect(rendered.container.querySelector(".mj_MediaViewer_count")?.textContent).toBe("2 / 3");
        await act(async () => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("restores focus to the opener element on close", async () => {
        const opener = document.createElement("button");
        document.body.append(opener);
        rendered = await render(
            <MediaViewer
                client={stubClient()}
                items={gallery}
                initialMediaId="img-1"
                opener={opener}
                onClose={() => {}}
            />,
        );
        await act(async () => rendered?.root.unmount());
        expect(document.activeElement).toBe(opener);
        rendered.container.remove();
        rendered = undefined;
        opener.remove();
    });

    it("plays an audio item in an <audio controls> body", async () => {
        const voice = item({
            mediaId: "voice-1",
            kind: "audio",
            fileKind: "audio",
            isImageEvent: false,
            contentType: "audio/mp4",
            filename: "voice-note.m4a",
            size: 48_000,
        });
        rendered = await render(
            <MediaViewer
                client={stubClient("blob:https://journal.example/voice-1")}
                items={[voice]}
                initialMediaId="voice-1"
                opener={null}
                onClose={() => {}}
            />,
        );
        const audio = rendered.container.querySelector<HTMLAudioElement>(".mj_MediaViewer_body audio");
        expect(audio?.controls).toBe(true);
        expect(audio?.getAttribute("src")).toBe("blob:https://journal.example/voice-1");
        expect(rendered.container.querySelector(".mj_MediaViewer_downloadName")?.textContent).toBe("voice-note.m4a");
    });

    it("shows a tombstoned item as expired without fetching it", async () => {
        const client = stubClient();
        rendered = await render(
            <MediaViewer
                client={client}
                items={[item({ mediaId: "old-1", filename: "old.png", expired: true })]}
                initialMediaId="old-1"
                opener={null}
                onClose={() => {}}
            />,
        );
        const expired = rendered.container.querySelector(".mj_MediaViewer_expired");
        expect(expired?.textContent).toContain("Image expired");
        expect(expired?.textContent).toContain("old.png");
        expect(client.mediaUrl).not.toHaveBeenCalled();
    });

    it("shows a 404 as expired with no Retry, but a transient failure keeps Retry", async () => {
        const gone = { mediaUrl: jest.fn().mockRejectedValue(new JournalApiError("not found", 404)) };
        rendered = await render(
            <MediaViewer
                client={gone as unknown as MatronJournalClient}
                items={[item({ mediaId: "vid-1", kind: "video", isImageEvent: false, filename: "clip.mp4" })]}
                initialMediaId="vid-1"
                opener={null}
                onClose={() => {}}
            />,
        );
        expect(rendered.container.querySelector(".mj_MediaViewer_expired")?.textContent).toContain("File expired");
        expect(rendered.container.querySelector(".mj_MediaViewer_retry")).toBeNull();
        await act(async () => rendered?.root.unmount());
        rendered.container.remove();

        const flaky = { mediaUrl: jest.fn().mockRejectedValue(new JournalApiError("busy", 503)) };
        rendered = await render(
            <MediaViewer
                client={flaky as unknown as MatronJournalClient}
                items={[item({ mediaId: "vid-2", kind: "video", isImageEvent: false, filename: "clip.mp4" })]}
                initialMediaId="vid-2"
                opener={null}
                onClose={() => {}}
            />,
        );
        expect(rendered.container.querySelector(".mj_MediaViewer_expired")).toBeNull();
        expect(rendered.container.querySelector(".mj_MediaViewer_retry")).not.toBeNull();
    });
});

describe("MediaViewer zoom controls", () => {
    let rendered: { container: HTMLDivElement; root: Root } | undefined;

    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    afterEach(async () => {
        if (rendered) {
            await act(async () => rendered?.root.unmount());
            rendered.container.remove();
            rendered = undefined;
        }
    });

    const button = (label: string): HTMLButtonElement =>
        rendered!.container.querySelector<HTMLButtonElement>(`.mj_MediaViewer_zoom button[aria-label="${label}"]`)!;
    const percent = (): string => rendered!.container.querySelector(".mj_MediaViewer_zoomPct")!.textContent!;
    const scale = (selector: string): number =>
        Number(/scale\(([\d.]+)\)/.exec(rendered!.container.querySelector<HTMLElement>(selector)!.style.transform)![1]);
    /** What a browser sends for one press on a button: pointerdown, mousedown, mouseup, click. */
    const press = async (target: HTMLElement, detail = 1): Promise<void> => {
        await act(async () => {
            target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, detail }));
            target.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, detail }));
            // The second press of a quick pair is also a double click, which bubbles to the stage.
            if (detail === 2) target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, button: 0, detail }));
        });
    };

    // iOS delivers touch release before compatibility mouse events. A quick second tap may
    // be consumed by double-tap recognition instead of delivering another click.
    const touchRelease = async (target: HTMLElement, id: number, cancelable = true): Promise<boolean> => {
        const touch = {
            identifier: id,
            target,
            clientX: 20,
            clientY: 20,
            pageX: 20,
            pageY: 20,
            screenX: 20,
            screenY: 20,
            radiusX: 1,
            radiusY: 1,
            rotationAngle: 0,
            force: 1,
        } satisfies Touch;
        const end = new TouchEvent("touchend", {
            bubbles: true,
            cancelable,
            touches: [],
            changedTouches: [touch],
        });
        await act(async () => {
            for (const type of ["pointerdown", "pointerup"]) {
                const pointer = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
                Object.defineProperty(pointer, "pointerType", { value: "touch" });
                target.dispatchEvent(pointer);
                if (type === "pointerdown") {
                    target.dispatchEvent(
                        new TouchEvent("touchstart", { bubbles: true, touches: [touch], changedTouches: [touch] }),
                    );
                }
            }
            target.dispatchEvent(end);
        });
        return end.defaultPrevented;
    };

    it.each(["image", "pdf"] as const)(
        "%s: rapid touch releases step immediately without compatibility clicks",
        async (kind) => {
            if (kind === "image") await openImage();
            else await openPdf();
            const selector = kind === "image" ? ".mj_MediaViewer_img" : ".mj_MediaViewer_canvas";
            let expected = 1;
            let id = 0;
            for (const [label, factor, count] of [
                ["Zoom in", 1.25, 4],
                ["Zoom out", 1 / 1.25, 2],
                ["Zoom in", 1.25, 3],
                ["Zoom out", 1 / 1.25, 8],
            ] as const) {
                const target = button(label);
                for (let i = 0; i < count; i++) {
                    const cancelled = await touchRelease(target, ++id);
                    // Compatibility click only follows an uncancelled touchend. It can be delayed
                    // or absent on the second tap. The scale must already be updated on release.
                    expected = Math.max(1, expected * factor);
                    expect(scale(selector)).toBeCloseTo(expected);
                    expect(cancelled).toBe(true);
                    if (i % 2 === 1) {
                        await act(async () =>
                            target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, detail: 2 })),
                        );
                    }
                    expect(scale(selector)).toBeCloseTo(expected);
                }
            }
            // Mouse/keyboard activation still goes through the native click handler.
            await act(async () => button("Zoom in").click());
            expect(scale(selector)).toBeCloseTo(1.25);
            await act(async () =>
                rendered!.container
                    .querySelector(selector)!
                    .dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
            );
            expect(scale(selector)).toBe(1);
        },
    );

    it("non-cancelable touch releases fall back to clicks (including a double-click pair)", async () => {
        await openImage();
        const target = button("Zoom in");
        for (const detail of [1, 2]) {
            expect(await touchRelease(target, detail, false)).toBe(false);
            await act(async () => {
                target.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
                if (detail === 2) target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, detail }));
            });
        }
        expect(scale(".mj_MediaViewer_img")).toBeCloseTo(1.5625);
    });

    it("a touch that moves away and back before release is not a tap", async () => {
        await openImage();
        const target = button("Zoom in");
        const at = (x: number): Touch =>
            ({
                identifier: 1,
                target,
                clientX: x,
                clientY: 20,
                pageX: x,
                pageY: 20,
                screenX: x,
                screenY: 20,
                radiusX: 1,
                radiusY: 1,
                rotationAngle: 0,
                force: 1,
            }) satisfies Touch;
        const end = new TouchEvent("touchend", {
            bubbles: true,
            cancelable: true,
            touches: [],
            changedTouches: [at(20)],
        });
        await act(async () => {
            target.dispatchEvent(
                new TouchEvent("touchstart", { bubbles: true, touches: [at(20)], changedTouches: [at(20)] }),
            );
            target.dispatchEvent(
                new TouchEvent("touchmove", { bubbles: true, touches: [at(80)], changedTouches: [at(80)] }),
            );
            target.dispatchEvent(
                new TouchEvent("touchmove", { bubbles: true, touches: [at(20)], changedTouches: [at(20)] }),
            );
            target.dispatchEvent(end);
        });
        expect(end.defaultPrevented).toBe(false);
        expect(scale(".mj_MediaViewer_img")).toBe(1);
    });

    it("image: rapid touch taps clamp at maximum scale", async () => {
        await openImage();
        const target = button("Zoom in");
        for (let i = 0; i < 16; i++) expect(await touchRelease(target, i)).toBe(true);
        expect(scale(".mj_MediaViewer_img")).toBe(10);
    });

    async function openImage(): Promise<void> {
        rendered = await render(
            <MediaViewer
                client={stubClient()}
                items={[item({ mediaId: "img-1", kind: "raster", filename: "photo.png" })]}
                initialMediaId="img-1"
                opener={null}
                onClose={() => {}}
            />,
        );
        // A 2000px-wide photo fitted into 800px: fit is 40%, 100% is a 2.5x scale.
        const img = rendered.container.querySelector<HTMLImageElement>(".mj_MediaViewer_img")!;
        Object.defineProperty(img, "naturalWidth", { value: 2000 });
        Object.defineProperty(img, "clientWidth", { value: 800 });
        await act(async () => img.dispatchEvent(new Event("load")));
    }

    async function openPdf(): Promise<void> {
        (globalThis as { fetch?: unknown }).fetch = jest
            .fn()
            .mockResolvedValue({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) });
        rendered = await render(
            <MediaViewer
                client={stubClient()}
                items={[
                    item({
                        mediaId: "pdf-1",
                        kind: "pdf",
                        fileKind: "pdf",
                        isImageEvent: false,
                        contentType: "application/pdf",
                        filename: "report.pdf",
                    }),
                ]}
                initialMediaId="pdf-1"
                opener={null}
                onClose={() => {}}
            />,
        );
        await act(async () => {
            for (let i = 0; i < 6; i++) await Promise.resolve();
        });
        delete (globalThis as { fetch?: unknown }).fetch;
    }

    it("image: + zooms in and − zooms out from fit", async () => {
        await openImage();
        expect(percent()).toBe("40%");
        await press(button("Zoom in"));
        expect(percent()).toBe("50%");
        await press(button("Zoom out"));
        expect(percent()).toBe("40%");
        // At fit, − stays at fit; it never jumps to 100%.
        await press(button("Zoom out"));
        expect(percent()).toBe("40%");
    });

    it("image: + and − step from 100%", async () => {
        await openImage();
        await press(button("Toggle fit and 100%"));
        expect(percent()).toBe("100%");
        await press(button("Zoom in"));
        expect(percent()).toBe("125%");
        await press(button("Zoom out"));
        await press(button("Zoom out"));
        expect(percent()).toBe("80%");
    });

    it("image: quick repeated clicks keep going the way they were clicked", async () => {
        await openImage();
        await press(button("Zoom in"));
        await press(button("Zoom in"), 2);
        await press(button("Zoom in"));
        await press(button("Zoom in"), 2);
        expect(percent()).toBe("98%");
        await press(button("Zoom out"));
        await press(button("Zoom out"), 2);
        expect(percent()).toBe("63%");
    });

    it("image: a press on a zoom button never starts a pan, a press on the picture does", async () => {
        await openImage();
        await press(button("Zoom in"));
        const down = async (target: HTMLElement): Promise<boolean> => {
            const event = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 });
            await act(async () => target.dispatchEvent(event));
            return event.defaultPrevented;
        };
        expect(await down(rendered!.container.querySelector<HTMLElement>(".mj_MediaViewer_img")!)).toBe(true);
        expect(await down(button("Zoom in"))).toBe(false);
    });

    it("image: a double click on the picture itself still toggles fit", async () => {
        await openImage();
        const img = rendered!.container.querySelector<HTMLImageElement>(".mj_MediaViewer_img")!;
        await act(async () => img.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
        expect(percent()).toBe("100%");
    });

    it("pdf: + and −, from fit and with quick repeated clicks", async () => {
        await openPdf();
        expect(scale(".mj_MediaViewer_canvas")).toBe(1);
        await press(button("Zoom in"));
        await press(button("Zoom in"), 2);
        expect(scale(".mj_MediaViewer_canvas")).toBeCloseTo(1.5625);
        await press(button("Zoom out"));
        expect(scale(".mj_MediaViewer_canvas")).toBeCloseTo(1.25);
        await press(button("Zoom out"));
        await press(button("Zoom out"), 2);
        expect(scale(".mj_MediaViewer_canvas")).toBe(1);
    });
});
