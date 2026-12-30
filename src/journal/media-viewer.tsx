/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Media viewer / lightbox.
//
// A first-class overlay opened from an inline image or a renderable file chip. It composes a
// modal scrim + dialog card + bottom ThumbStrip + a per-type body. The body is chosen by a
// SECURITY-LOAD-BEARING decision table (harden the serve boundary — untrusted media must
// never execute as a document on the app origin):
//   - raster  → zoom/pan <img>
//   - svg     → inert <img> ONLY (never <iframe>/<object>/<embed>/innerHTML/inline-<svg>)
//   - pdf     → pdf.js → <canvas>, lazily imported (./pdf-render) only when a PDF opens
//   - video   → <video controls>
//   - audio   → <audio controls>
//   - download→ metadata + Download card; HTML and unknown types are NEVER rendered inline
//
// Full viewer bodies reuse the cached `blob:` object URL from `client.mediaUrl` — no re-fetch, no
// same-origin navigation to /media/:id, and downloads go through `<a href={blob:} download>`.
import React, {
    type ComponentProps,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";

import { isMediaExpiredError, JournalApiError } from "./api";
import { ChatsLookContext } from "./chats-look";
import { deferred } from "./lazy";
import type { MatronJournalClient } from "./client";
import {
    asString,
    type FileKind,
    fileKindFromMime,
    type JournalEvent,
    type MediaDims,
    mediaFileName,
    parseMediaDims,
} from "./types";

// ---------------------------------------------------------------------------------------
// Pure helpers (exported for unit tests — no React, no DOM).
// ---------------------------------------------------------------------------------------

export type MediaRenderKind = "raster" | "svg" | "pdf" | "video" | "audio" | "download";

export interface MediaItem {
    mediaId: string;
    kind: MediaRenderKind;
    fileKind: FileKind;
    isImageEvent: boolean;
    contentType?: string;
    filename?: string;
    caption?: string;
    dims?: MediaDims;
    size?: number;
    /** The reaper tombstone (`expired: true`): the blob was deleted server-side. */
    expired?: boolean;
}

const RASTER_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "m4v", "ogv"]);
// Extension → the MIME an <audio> element needs when the sender gave none.
const AUDIO_EXTENSION_MIME: Record<string, string> = {
    m4a: "audio/mp4",
    aac: "audio/aac",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    opus: "audio/ogg",
    flac: "audio/flac",
    weba: "audio/webm",
};

function extensionOf(filename?: string): string {
    if (!filename) return "";
    const dot = filename.lastIndexOf(".");
    return dot === -1 ? "" : filename.slice(dot + 1).toLowerCase();
}

// Decide how a media item renders. SVG is checked BEFORE the generic image/* branch so an
// `image/svg+xml` MIME never falls through to the raster path — it must always take the inert
// <img> body. Bridge `image` events are raster-only (the bridge omits .svg from its MIME map),
// so an image event is unconditionally raster. Everything unrecognised is download-only.
export function mediaRenderKind(
    isImageEvent: boolean,
    contentType?: string,
    filename?: string,
    newLook = false,
): MediaRenderKind {
    if (isImageEvent) return "raster";
    const mime = (contentType ?? "").trim().toLowerCase();
    const ext = extensionOf(filename);
    if (newLook && VIDEO_EXTENSIONS.has(ext) && !mime.startsWith("audio/")) return "video";
    // The bridge/journal serve every non-raster file as application/octet-stream (svg is
    // deliberately un-typed; other types simply aren't mapped), so a generic/absent MIME must
    // fall back to the filename extension — otherwise svg/pdf/video would all be misclassified
    // as plain downloads and never reach their render bodies.
    const generic = mime === "" || mime === "application/octet-stream" || mime === "binary/octet-stream";
    if (mime === "image/svg+xml" || (generic && ext === "svg")) return "svg";
    if (mime === "application/pdf" || (generic && ext === "pdf")) return "pdf";
    if (mime.startsWith("video/") || (generic && VIDEO_EXTENSIONS.has(ext))) return "video";
    if (mime.startsWith("audio/") || (generic && ext in AUDIO_EXTENSION_MIME)) return "audio";
    if (mime.startsWith("image/") || (generic && RASTER_EXTENSIONS.has(ext))) return "raster";
    return "download";
}

// True when a file chip should open the viewer inline rather than plain-download on click.
export function isRenderableInViewer(contentType?: string, filename?: string): boolean {
    return mediaRenderKind(false, contentType, filename) !== "download";
}

// The gallery corpus = every image/file event with a blob_ref, in timeline order.
export function buildMediaCorpus(events: readonly JournalEvent[], newLook = false): MediaItem[] {
    const items: MediaItem[] = [];
    for (const event of events) {
        if (event.type !== "image" && event.type !== "file") continue;
        const mediaId = asString(event.payload.blob_ref);
        if (!mediaId) continue;
        const isImageEvent = event.type === "image";
        const contentType = asString(event.payload.content_type) || undefined;
        const filename = mediaFileName(event.payload) || undefined;
        const size =
            typeof event.payload.size === "number" && Number.isFinite(event.payload.size)
                ? event.payload.size
                : undefined;
        items.push({
            mediaId,
            isImageEvent,
            contentType,
            filename,
            caption: asString(event.payload.caption) || undefined,
            dims: parseMediaDims(event.payload.dims),
            size,
            expired: event.payload.expired === true,
            kind: mediaRenderKind(isImageEvent, contentType, filename, newLook),
            fileKind: fileKindFromMime(contentType),
        });
    }
    return items;
}

// Machine size string ("1.5 MB"), shown in Fira Code. The one size formatter: `formatBytes` and
// `formatSize` are this under their callers' names.
export function formatMediaSize(value?: unknown): string | undefined {
    if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
    if (value < 1000) return `${value} B`;
    // Roll over once the KB figure rounds to 1000, so 999,600 reads "1.0 MB", not "1000 KB".
    if (Math.round(value / 1000) < 1000) return `${Math.round(value / 1000)} KB`;
    return `${(value / 1000 / 1000).toFixed(1)} MB`;
}

export function mediaTypeLabel(item: MediaItem): string {
    if (item.contentType) return item.contentType;
    const ext = extensionOf(item.filename);
    return ext ? ext.toUpperCase() : item.isImageEvent ? "image" : "file";
}

export function errorText(error: unknown): string {
    const message = error instanceof Error ? error.message : error;
    return (typeof message === "string" && message) || "Media failed to load";
}

// ---------------------------------------------------------------------------------------
// Context — Timeline provides `openViewer`, AuthenticatedMedia consumes it.
// ---------------------------------------------------------------------------------------

export interface MediaViewerContextValue {
    openViewer: (mediaId: string, opener: HTMLElement | null) => void;
}

export const MediaViewerContext = React.createContext<MediaViewerContextValue | undefined>(undefined);

export function useMediaViewer(): MediaViewerContextValue | undefined {
    return React.useContext(MediaViewerContext);
}

/** New-look audio files, voice notes and the viewer share the playback lane. */
export function pauseOtherAudio(event: React.SyntheticEvent<HTMLAudioElement>) {
    document.querySelectorAll("audio").forEach((audio) => {
        if (audio !== event.currentTarget && !audio.paused) audio.pause();
    });
}

/** Shared visibility gate for audio and media tiles. A tracked request may retry after re-entry. */
export function useNearMedia<T extends HTMLElement>(
    disabled: boolean,
    track = false,
    rootSelector?: string,
    rootMargin = rootSelector ? "200px" : "0px",
) {
    const ref = useRef<T>(null);
    const [near, setNear] = useState(false);
    const observe = !disabled && (track || !near);
    useEffect(() => {
        if (!observe || !ref.current) return;
        if (typeof IntersectionObserver !== "function") {
            setNear(true);
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                const visible = entries.some((entry) => entry.isIntersecting);
                setNear(visible);
                if (visible && !track) observer.disconnect();
            },
            { root: rootSelector ? ref.current.closest(rootSelector) : undefined, rootMargin },
        );
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, [observe, track, rootSelector, rootMargin]);
    return { ref, near };
}

/** One viewer per scope; its corpus is supplied by the owning conversation or item. */
export function useMediaViewerState(client: MatronJournalClient, items: MediaItem[]) {
    const [selection, setSelection] = useState<{ mediaId: string; opener: HTMLElement | null }>();
    const close = useCallback(() => setSelection(undefined), []);
    const value = useMemo<MediaViewerContextValue>(
        () => ({
            openViewer: (mediaId, opener) => setSelection({ mediaId, opener }),
        }),
        [],
    );
    const viewer =
        selection && items.some((item) => item.mediaId === selection.mediaId) ? (
            <MediaViewer
                client={client}
                items={items}
                initialMediaId={selection.mediaId}
                opener={selection.opener}
                onClose={close}
            />
        ) : null;
    return { value, viewer, close };
}

// ---------------------------------------------------------------------------------------
// Object-URL loader — reuses the client's cached blob URL, with retry.
// ---------------------------------------------------------------------------------------

/**
 * Where the viewer gets an item's bytes: an id in, a URL an <img> can paint out. The journal
 * client is one (its cached `blob:` URLs); the composer's tray is another, for files that have
 * not been sent yet.
 */
export type MediaUrlSource = Pick<MatronJournalClient, "mediaUrl">;

interface ObjectUrlState {
    url?: string;
    original?: boolean;
    loading: boolean;
    error?: string;
    /** The fetch came back 404: the blob was reaped, so there is nothing to retry. */
    expired?: boolean;
}

export function useObjectUrl(
    client?: MediaUrlSource & Partial<Pick<MatronJournalClient, "mediaPreviewUrl">>,
    mediaId?: string,
    preview = false,
    timeout = 0,
): ObjectUrlState & { retry: () => void } {
    const [state, setState] = useState<ObjectUrlState>({ loading: true });
    const [nonce, setNonce] = useState(0);
    useEffect(() => {
        if (!client || !mediaId) return;
        let cancelled = false;
        let original = !preview;
        setState({ loading: true });
        const timer = timeout
            ? setTimeout(() => setState({ loading: true, error: "Couldn't load" }), timeout)
            : undefined;
        const previewUrl = preview ? client.mediaPreviewUrl?.bind(client) : undefined;
        const request = previewUrl
            ? previewUrl(mediaId).catch((error: unknown) => {
                  if (
                      !cancelled &&
                      ((error instanceof JournalApiError && [0, 404, 405].includes(error.status)) ||
                          error instanceof TypeError)
                  ) {
                      original = true;
                      return client.mediaUrl(mediaId);
                  }
                  throw error;
              })
            : client.mediaUrl(mediaId);
        request.then(
            (url) => {
                clearTimeout(timer);
                if (!cancelled) setState({ url, loading: false, original });
            },
            (error: unknown) => {
                clearTimeout(timer);
                if (!cancelled)
                    setState({ loading: false, error: errorText(error), expired: isMediaExpiredError(error) });
            },
        );
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [client, mediaId, nonce, preview, timeout]);
    const retry = useCallback(() => setNonce((value) => value + 1), []);
    return { ...state, retry };
}

// The bridge serves non-raster media as application/octet-stream (SVG is deliberately never
// given image/svg+xml — iOS UIImage can't decode it and inline SVG is script-capable; other
// types simply aren't in its MIME map), and api.media drops any other active type. An
// <img>/<video> cannot render an octet-stream blob, so for the types the viewer paints natively
// we must re-wrap the cached bytes in a correctly typed Blob. SVG is the exception: it becomes a
// data: URL, never a blob: one (see useRenderableObjectUrl). pdf.js reads raw bytes and never
// needs this; raster arrives as image/* already.
export function viewerRetypeMime(
    item: Pick<MediaItem, "kind" | "filename"> & { contentType?: string },
): string | undefined {
    if (item.kind === "svg") return "image/svg+xml";
    if (item.kind === "audio") {
        // A sent audio/* type is the most precise answer (voice notes travel as audio/mp4).
        const mime = item.contentType?.trim().toLowerCase();
        if (mime?.startsWith("audio/")) return mime;
        const ext = extensionOf(item.filename);
        return AUDIO_EXTENSION_MIME[ext] ?? "audio/mpeg";
    }
    if (item.kind === "video") {
        const ext = extensionOf(item.filename);
        if (ext === "webm") return "video/webm";
        if (ext === "ogv" || ext === "ogg") return "video/ogg";
        if (ext === "mov") return "video/quicktime";
        return "video/mp4";
    }
    return undefined;
}

const SVG_MIME = "image/svg+xml";

// An SVG typed image/svg+xml is a scriptable document. A blob: URL of it would have the app's
// origin, so opening the image in a new tab would run its script with the app's storage. A data:
// URL paints the same in an <img>, but a document opened from one gets an opaque origin of its
// own (and browsers refuse to open data: URLs as top-level pages at all).
function svgDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error("Couldn't read the image."));
        reader.readAsDataURL(blob);
    });
}

// Like useObjectUrl, but re-wraps the cached bytes in a correctly-typed Blob for svg/video/audio
// (whose source blob is octet-stream) so the <img>/<video>/<audio> can render them. Transparent
// pass-through for types that already carry a usable content-type (raster). Exported for the
// timeline's inline audio player.
export function useRenderableObjectUrl(
    client?: MediaUrlSource & Partial<Pick<MatronJournalClient, "mediaPreviewUrl">>,
    item?: Pick<MediaItem, "mediaId" | "kind" | "filename" | "contentType">,
): ObjectUrlState & { retry: () => void } {
    const base = useObjectUrl(client, item?.mediaId);
    return { ...useTypedMediaUrl(base, item && viewerRetypeMime(item)), retry: base.retry };
}

/** Retype an already cached URL without fetching the original again. */
export function useTypedMediaUrl(base: ObjectUrlState, targetMime?: string): ObjectUrlState {
    const [typed, setTyped] = useState<ObjectUrlState>({ loading: true });
    useEffect(() => {
        if (!targetMime) return; // raster: `base` is used directly below.
        if (base.error) {
            setTyped({ loading: false, error: base.error, expired: base.expired });
            return;
        }
        if (!base.url) {
            setTyped({ loading: true });
            return;
        }
        // Environments without blob fetch / object URLs (e.g. jsdom in tests) can't re-wrap —
        // fall through to the base URL rather than hanging on a fetch that can't resolve.
        if (typeof fetch !== "function" || typeof URL.createObjectURL !== "function") {
            setTyped({ url: base.url, loading: false });
            return;
        }
        let cancelled = false;
        let created: string | undefined;
        setTyped({ loading: true });
        fetch(base.url)
            .then((response) => response.blob())
            .then((blob) => {
                if (cancelled) return;
                const retyped = blob.type === targetMime ? blob : new Blob([blob], { type: targetMime });
                if (targetMime === SVG_MIME) return svgDataUrl(retyped);
                created = URL.createObjectURL(retyped);
                return created;
            })
            .then((url) => {
                if (!cancelled) setTyped({ url, loading: false });
            })
            .catch((error: unknown) => {
                if (!cancelled) setTyped({ loading: false, error: errorText(error) });
            });
        return () => {
            cancelled = true;
            if (created) URL.revokeObjectURL(created);
        };
    }, [base.url, base.error, base.expired, targetMime]);
    return targetMime ? typed : base;
}

// ---------------------------------------------------------------------------------------
// Zoom / pan — shared by raster, svg, and pdf bodies.
// ---------------------------------------------------------------------------------------

/**
 * What shows in the viewer's place until its chunk has loaded, or if it could not be fetched: the
 * scrim, so the layer exists from the first frame. It owns Escape like the viewer does (closing
 * only this layer: the subagent pane and media sheet defer while a `.mj_MediaViewer_scrim` is
 * mounted). When the chunk fails, Tab stays on the Retry and Close controls.
 */
export function MediaViewerFrame({
    failed,
    onClose,
    retry,
}: {
    failed: boolean;
    onClose: () => void;
    retry?: () => void;
}): React.ReactElement {
    const skin = useContext(ChatsLookContext);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    const closeRef = useRef<HTMLButtonElement>(null);
    const retryRef = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopImmediatePropagation();
                onCloseRef.current();
            } else if (event.key === "Tab") {
                event.preventDefault();
                const next = document.activeElement === closeRef.current ? retryRef.current : closeRef.current;
                (next ?? closeRef.current)?.focus();
            }
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [failed, skin]);
    useEffect(() => {
        if (!failed) return undefined;
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        closeRef.current?.focus();
        return () => {
            if (opener?.isConnected) opener.focus();
        };
    }, [failed, skin]);
    if (skin)
        return (
            <skin.MediaViewerFrameNew
                failed={failed}
                onClose={onClose}
                closeRef={closeRef}
                retry={retry}
                retryRef={retryRef}
            />
        );
    return (
        <div
            className="mj_MediaViewer_scrim"
            role="dialog"
            aria-modal
            aria-label="Media viewer"
            aria-busy={!failed}
            onClick={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            {failed ? (
                <div className="mj_MediaViewer_errorGroup mj_MediaViewer_loadFailed">
                    <span className="mj_MediaViewer_error" role="alert">
                        Couldn't load the viewer. Check your connection and try again.
                    </span>
                    {retry && (
                        <button
                            ref={retryRef}
                            type="button"
                            className="mj_MediaViewer_retry mj_RetryButton"
                            onClick={retry}
                        >
                            Retry
                        </button>
                    )}
                    <button
                        ref={closeRef}
                        type="button"
                        className="mj_MediaViewer_retry mj_RetryButton"
                        onClick={onClose}
                    >
                        Close
                    </button>
                </div>
            ) : null}
        </div>
    );
}

/**
 * The viewer itself: a lazy chunk, fetched the first time a viewer opens; MediaViewerFrame stands
 * in until it has loaded. The model, context and object-URL hooks above stay in the first chunk:
 * inline images and file chips use them.
 */
export const MediaViewer = deferred<ComponentProps<typeof import("./media-viewer-panel").MediaViewer>>(
    () => import(/* webpackChunkName: "media-viewer" */ "./media-viewer-panel").then((module) => module.MediaViewer),
    (props, failed, retry) => <MediaViewerFrame failed={failed} onClose={props.onClose} retry={retry} />,
    false,
);
