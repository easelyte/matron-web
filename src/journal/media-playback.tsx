/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useContext, useEffect, useRef, useState } from "react";

import { ChatsLookContext } from "./chats-look";
import type { MatronJournalClient } from "./client";
import { ExpiredFile } from "./expired-media";
import { AudioFileIcon } from "./icons";
import {
    AUDIO_EXTENSION_MIME,
    errorText,
    extensionOf,
    useObjectUrl,
    type MediaItem,
    type MediaUrlSource,
    type ObjectUrlState,
} from "./media-viewer";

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

export function InlineAudioPlayer({
    client,
    mediaId,
    filename,
    title,
    contentType,
    sizeLabel,
    autoPlay,
}: {
    client: MatronJournalClient;
    mediaId: string;
    filename?: string;
    title?: string;
    contentType?: string;
    sizeLabel?: string;
    autoPlay: boolean;
}): React.ReactElement {
    // Same authenticated blob as every other attachment, re-typed so an octet-stream blob still
    // plays.
    const { url, error, expired, retry } = useRenderableObjectUrl(client, {
        mediaId,
        kind: "audio",
        filename,
        contentType,
    });
    const skin = useContext(ChatsLookContext);
    const audioRef = useRef<HTMLAudioElement>(null);
    // A click on Play starts playback once the blob arrives. The fetch outlives the click's
    // user-activation window, so a browser with a strict autoplay policy may refuse: the player
    // is on screen with its own controls by then, so a refusal just leaves it paused.
    useEffect(() => {
        if (!autoPlay || !url) return;
        const played = audioRef.current?.play();
        played?.catch(() => undefined);
    }, [autoPlay, url]);
    if (expired) return <ExpiredFile filename={title || filename} contentType={contentType} />;
    const name = title || filename || "audio";
    if (skin && url && !error) return <skin.VoicePlayer url={url} name={name} audioRef={audioRef} />;
    return (
        <div className="mj_Audio">
            <div className="mj_Audio_head">
                <AudioFileIcon className="mj_FileIcon" aria-hidden />
                <span className="mj_FileName">{name}</span>
                {!error && sizeLabel && <span className="mj_FileSize">{sizeLabel}</span>}
            </div>
            {error ? (
                <div className="mj_Error mj_RecoveryNotice">
                    {error}{" "}
                    <button
                        type="button"
                        className="mj_Audio_retry"
                        onClick={retry}
                        aria-label={`Retry loading ${name}`}
                    >
                        Retry
                    </button>
                </div>
            ) : url ? (
                // eslint-disable-next-line jsx-a11y/media-has-caption
                <audio
                    ref={audioRef}
                    className="mj_Audio_player"
                    src={url}
                    controls
                    preload="metadata"
                    aria-label={`Play ${name}`}
                />
            ) : (
                <div className="mj_MediaLoading">Loading audio…</div>
            )}
        </div>
    );
}
