/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef, useState } from "react";
import { ExpiredFile, ExpiredImage } from "../../expired-media";
import { JournalApiError } from "../../api";
import { saveBlobUrl } from "../../tracker/ItemAttachments";
import { PrototypeIcon } from "../prototype-icon";
import type { MatronJournalClient } from "../../client";
import type { RowContextMenu } from "../../context-menu";
import {
    buildMediaCorpus,
    formatMediaSize,
    useMediaViewer,
    viewerRetypeMime,
    type MediaItem,
} from "../../media-viewer";
import { asString, type JournalEvent } from "../../types";
import { mediaRuns, videoEvent } from "./media-groups";

// The journal serves whole files, not ranges, so a video's first frame and length cost the whole
// download. Fetch one before play only when it is small: 8 MB on a laptop, 2 MB on a phone (a
// narrow screen or a touch-only pointer), to spare phone data and battery.
export const AUTO_VIDEO_MAX_BYTES = 8_000_000;
export const PHONE_AUTO_VIDEO_MAX_BYTES = 2_000_000;

export function isMediaPhone(): boolean {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return (
        window.matchMedia("(max-width: 700px)").matches ||
        (window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches)
    );
}

export function autoVideoMaxBytes(): number {
    return isMediaPhone() ? PHONE_AUTO_VIDEO_MAX_BYTES : AUTO_VIDEO_MAX_BYTES;
}

export function useNear(disabled = false, track = false) {
    const ref = useRef<HTMLDivElement>(null);
    const [near, setNear] = useState(() => typeof IntersectionObserver !== "function");
    const observe = !disabled && (track || !near);
    useEffect(() => {
        if (!observe || !ref.current || typeof IntersectionObserver !== "function") return;
        const observer = new IntersectionObserver(
            (entries) => {
                const visible = entries.some((entry) => entry.isIntersecting);
                setNear(visible);
                if (visible && !track) observer.disconnect();
            },
            {
                root: ref.current.closest(
                    ".mj_ChatView_messagePanel, .mj_SubChatPane_body, .mj_MediaBrowser_body, .mj_MediaViewer_thumbs",
                ),
                rootMargin: "200px",
            },
        );
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, [observe, track]);
    return { ref, near };
}

function useTileUrl(client: MatronJournalClient, item: MediaItem, enabled: boolean, video = false) {
    const [url, setUrl] = useState<string>();
    const [reason, setReason] = useState<string>();
    const [original, setOriginal] = useState(video);
    const [decodeFailed, setDecodeFailed] = useState(false);
    useEffect(() => {
        if (!enabled || url || decodeFailed) return;
        if (item.expired || client.isMediaExpired(item.mediaId)) {
            setReason(video ? "Couldn't load" : "Image unavailable");
            return;
        }
        let active = true;
        setReason(undefined);
        const timer = setTimeout(() => {
            if (active) setReason("Couldn't load");
        }, 20_000);
        let fromOriginal = original;
        const request = original
            ? client.mediaUrl(item.mediaId)
            : client.mediaPreviewUrl(item.mediaId).catch((error: unknown) => {
                  if (!active) throw error;
                  if (
                      (error instanceof JournalApiError && [0, 404, 405].includes(error.status)) ||
                      error instanceof TypeError
                  ) {
                      fromOriginal = true;
                      return client.mediaUrl(item.mediaId);
                  }
                  throw error;
              });
        request.then(
            (value) => {
                if (!active) return;
                clearTimeout(timer);
                setReason(undefined);
                setOriginal(fromOriginal);
                setUrl(value);
            },
            () => {
                if (!active) return;
                clearTimeout(timer);
                setReason(video ? "Couldn't load" : "Image unavailable");
            },
        );
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [client, item.mediaId, item.expired, enabled, original, url, decodeFailed, video]);
    const onError = () => {
        setUrl(undefined);
        if (!original) setOriginal(true);
        else {
            setDecodeFailed(true);
            setReason(video ? "Can't play here" : "Image unavailable");
        }
    };
    return { url, reason, onError };
}

/** Journal file blobs may be served as octet-stream. Retype only local bytes for browsers
 * that require the video MIME, and revoke the derived URL with the tile. */
function useVideoUrl(url: string | undefined, item: MediaItem): string | undefined {
    const [typed, setTyped] = useState<string>();
    const type = item.contentType?.startsWith("video/") ? item.contentType : viewerRetypeMime(item);
    useEffect(() => {
        if (!url || !type || typeof fetch !== "function") return;
        let active = true;
        let created: string | undefined;
        void fetch(url)
            .then((response) => response.blob())
            .then(
                (blob) => {
                    if (!active) return;
                    if (blob.type.startsWith("video/")) setTyped(url);
                    else {
                        created = URL.createObjectURL(new Blob([blob], { type }));
                        setTyped(created);
                    }
                },
                () => {
                    if (active) setTyped(url);
                },
            );
        return () => {
            active = false;
            if (created) URL.revokeObjectURL(created);
        };
    }, [url, type]);
    return typeof fetch === "function" && type ? typed : url;
}

export function AttachmentThumb({ client, item }: { client: MatronJournalClient; item: MediaItem }) {
    const { ref, near } = useNear();
    const video = item.kind === "video";
    const { url } = useTileUrl(client, item, near && !video);
    return (
        <div className="mn_MediaThumb" ref={ref} aria-hidden="true">
            {video ? <span className="mn_MediaPlay">▶</span> : url && <img src={url} alt="" />}
        </div>
    );
}

export function AttachmentRow({
    client,
    item,
    renderFile,
    onOpen,
}: {
    client: MatronJournalClient;
    item: MediaItem;
    renderFile: (item: MediaItem) => React.ReactNode;
    onOpen: (id: string, opener: HTMLElement) => void;
}) {
    const expired = item.expired || client.isMediaExpired(item.mediaId);
    return (
        <>
            {!expired && ["raster", "svg", "video"].includes(item.kind) && (
                <AttachmentThumb client={client} item={item} />
            )}
            {!expired && (item.isImageEvent || item.kind === "video") ? (
                <button
                    type="button"
                    className="mj_File mj_File_preview"
                    onClick={(event) => onOpen(item.mediaId, event.currentTarget)}
                >
                    <span className="mj_FileName">{item.filename || item.caption || "Image"}</span>
                    {item.size !== undefined && <span className="mj_FileSize">{formatMediaSize(item.size)}</span>}
                </button>
            ) : (
                renderFile(item)
            )}
        </>
    );
}

function durationLabel(duration: number): string | undefined {
    if (!Number.isFinite(duration) || duration < 0) return;
    const seconds = Math.floor(duration);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

type RowHandlers = RowContextMenu<JournalEvent>["rowHandlers"];

function tileHandlers(
    rowHandlers: RowHandlers | undefined,
    event: JournalEvent,
    ref: React.RefObject<HTMLDivElement | null>,
) {
    const handlers = rowHandlers?.(event, () => ref.current);
    if (!handlers) return;
    const isolate =
        <T extends React.SyntheticEvent>(handler: (e: T) => void) =>
        (e: T) => {
            e.stopPropagation();
            handler(e);
        };
    return {
        onContextMenu: isolate(handlers.onContextMenu),
        onPointerDown: isolate(handlers.onPointerDown),
        onPointerMove: isolate(handlers.onPointerMove),
        onPointerUp: isolate(handlers.onPointerUp),
        onPointerCancel: isolate(handlers.onPointerCancel),
        onClickCapture: handlers.onClickCapture,
    };
}

function MediaTile({
    client,
    event,
    item,
    rowHandlers,
    more,
    hidden,
    findMatch,
    onDimensions,
    anchorSeq,
}: {
    client: MatronJournalClient;
    event: JournalEvent;
    item: MediaItem;
    rowHandlers?: RowHandlers;
    more?: number;
    hidden?: boolean;
    findMatch?: string;
    onDimensions?: (width: number, height: number) => void;
    anchorSeq?: number;
}) {
    const video = videoEvent(event);
    const automatic = video && typeof item.size === "number" && item.size >= 0 && item.size <= autoVideoMaxBytes();
    const [ready, setReady] = useState(false);
    const { ref, near } = useNear(hidden || ready || (video && !automatic), true);
    const viewer = useMediaViewer();
    const [playing, setPlaying] = useState(false);
    const [duration, setDuration] = useState<string>();
    const { url, reason, onError } = useTileUrl(
        client,
        item,
        !hidden && (playing || (near && (!video || automatic))),
        video,
    );
    const videoUrl = useVideoUrl(video ? url : undefined, item);
    const label = item.filename || item.caption || (video ? "video" : "image");
    const open = (opener: HTMLElement) => viewer?.openViewer(item.mediaId, opener);
    const play = (opener: HTMLElement) => {
        if (reason) open(opener);
        else {
            setReady(false);
            setPlaying(true);
        }
    };
    const failed = () => {
        setReady(false);
        setPlaying(false);
        onError();
    };
    useEffect(() => {
        if (reason) setPlaying(false);
    }, [reason]);
    const player = playing && !reason;
    const face = !ready && (
        <span className="mn_MediaNoPreview">
            {video ? (
                <button
                    className="mn_MediaPlay"
                    type="button"
                    aria-label={`Play ${label}`}
                    onClick={(e) => play(e.currentTarget)}
                >
                    <PrototypeIcon name="play" />
                </button>
            ) : (
                <PrototypeIcon name="image" />
            )}
            <span className="mn_MediaNoPreview_name">{label}</span>
            <span className="mn_MediaNoPreview_reason">
                {reason ??
                    (video && !automatic && !playing ? (formatMediaSize(item.size) ?? "Unknown size") : "Loading…")}
            </span>
        </span>
    );
    const handlers = tileHandlers(rowHandlers, event, ref);
    return (
        <div
            className={`mn_MediaTile${hidden ? " mn_MediaTile_hidden" : ""}`}
            ref={ref}
            data-event-id={event.seq === anchorSeq ? undefined : event.seq}
            data-media-event={event.seq}
            data-find-match={findMatch}
            tabIndex={-1}
            onClick={
                video && !playing && !hidden
                    ? (e) => {
                          if (!(e.target as Element).closest("button")) play(e.currentTarget);
                      }
                    : undefined
            }
            {...handlers}
        >
            {hidden ? (
                <button type="button" onClick={(e) => open(e.currentTarget)}>
                    Open {label}
                </button>
            ) : video ? (
                <>
                    {videoUrl && url && (
                        <video
                            key={player ? "player" : "poster"}
                            src={videoUrl}
                            preload={player ? "auto" : "metadata"}
                            muted={!player}
                            controls={player}
                            playsInline
                            autoPlay={player}
                            className={`${player ? "mn_MediaPlayer" : ""}${ready ? " mn_MediaReady" : ""}`}
                            onLoadedMetadata={(e) => {
                                const v = e.currentTarget;
                                setDuration(durationLabel(v.duration));
                                if (!player && Number.isFinite(v.duration) && v.duration > 0)
                                    v.currentTime = Math.min(0.1, v.duration / 2);
                            }}
                            onLoadedData={() => setReady(true)}
                            onSeeked={(e) => setReady(e.currentTarget.readyState >= 2)}
                            onError={failed}
                        />
                    )}
                    {face}
                    {ready && !player && (
                        <>
                            <button
                                className="mn_MediaPlay"
                                type="button"
                                aria-label={`Play ${label}`}
                                onClick={(e) => play(e.currentTarget)}
                            >
                                <PrototypeIcon name="play" />
                            </button>
                            <span className="mn_MediaDuration">
                                {duration ?? formatMediaSize(item.size) ?? "Unknown size"}
                            </span>
                        </>
                    )}
                </>
            ) : (
                <button
                    className="mn_MediaImageButton"
                    type="button"
                    aria-label={`Open image, ${label}`}
                    onClick={(e) => open(e.currentTarget)}
                >
                    {url && (
                        <img
                            src={url}
                            alt={label}
                            className={ready ? "mn_MediaReady" : undefined}
                            onLoad={(e) => {
                                setReady(true);
                                if (!item.dims && e.currentTarget.naturalWidth && e.currentTarget.naturalHeight)
                                    onDimensions?.(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
                            }}
                            onError={failed}
                        />
                    )}
                    {face}
                </button>
            )}
            {!hidden && (
                <div
                    className="mn_MediaActions"
                    onPointerDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.stopPropagation()}
                >
                    <button
                        className="mn_MediaDownload"
                        type="button"
                        aria-label={`Download ${label}`}
                        onClick={(e) => {
                            e.stopPropagation();
                            void client.mediaUrl(item.mediaId).then(
                                (value) => saveBlobUrl(value, label),
                                () => undefined,
                            );
                        }}
                    >
                        <PrototypeIcon name="download" />
                    </button>
                    <button
                        className="mn_MediaExpand"
                        type="button"
                        aria-label={`Open ${label} full screen`}
                        onClick={(e) => {
                            e.stopPropagation();
                            open(e.currentTarget);
                        }}
                    >
                        <PrototypeIcon name="expand" />
                    </button>
                </div>
            )}
            {!!more && (
                <button
                    className="mn_MediaMore"
                    type="button"
                    aria-label={`Open ${label}, ${more} more items`}
                    onClick={(e) => open(e.currentTarget)}
                >
                    +{more}
                </button>
            )}
        </div>
    );
}

function MediaCard({
    client,
    events,
    rowHandlers,
    findMatches,
    anchorSeq,
}: {
    client: MatronJournalClient;
    events: JournalEvent[];
    rowHandlers?: RowHandlers;
    findMatches?: ReadonlyMap<number, string>;
    anchorSeq?: number;
}) {
    const items = buildMediaCorpus(events, true);
    const last = events.at(-1)!;
    const caption = asString(last.payload.caption);
    const captionRef = useRef<HTMLDivElement>(null);
    const single = items.length === 1;
    const gridClass = items.length === 2 ? "mn_MediaGrid_2" : items.length === 3 ? "mn_MediaGrid_3" : "mn_MediaGrid_4";
    const [measured, setMeasured] = useState<{ width: number; height: number }>();
    const dims = items[0].dims ?? measured;
    const ratio = dims ? dims.width / dims.height : videoEvent(events[0]) ? 16 / 9 : 1;
    return (
        <div
            className={`mn_MediaCard${caption ? " mn_MediaCard_captioned" : ""}${single ? " mn_MediaCard_single" : ""}`}
            style={
                single
                    ? ({
                          "--mn-media-ratio": ratio,
                          "--mn-media-native": dims && !videoEvent(events[0]) ? `${dims.width}px` : "100%",
                      } as React.CSSProperties)
                    : undefined
            }
        >
            <div className={single ? "mn_MediaSingle" : `mn_MediaGrid ${gridClass}`}>
                {items.map((item, index) => (
                    <MediaTile
                        key={events[index].seq}
                        client={client}
                        event={events[index]}
                        item={item}
                        rowHandlers={rowHandlers}
                        anchorSeq={anchorSeq}
                        onDimensions={single ? (width, height) => setMeasured({ width, height }) : undefined}
                        more={index === 3 ? items.length - 4 : undefined}
                        hidden={index >= 4}
                        findMatch={findMatches?.get(events[index].seq)}
                    />
                ))}
            </div>
            {caption && (
                <div className="mn_MediaCaption" ref={captionRef} {...tileHandlers(rowHandlers, last, captionRef)}>
                    {caption}
                </div>
            )}
        </div>
    );
}

/** Media already known to be expired uses the existing placeholder. A failure discovered
 * by a mounted tile stays in that tile, so the user can still see which preview failed. */
export function ChatMedia(props: React.ComponentProps<typeof MediaCard> & { senderHeader?: React.ReactNode }) {
    const { client, events, rowHandlers, findMatches, senderHeader, anchorSeq } = props;
    const isExpired = (id: string) => client.isMediaExpired(id);
    const runs = mediaRuns(events, isExpired);
    if (runs.length === 1 && runs[0].length === events.length)
        return (
            <>
                {senderHeader}
                <MediaCard {...props} />
            </>
        );
    const byFirst = new Map(runs.map((run) => [run[0].seq, run]));
    return (
        <>
            {senderHeader}
            {events.map((event) => {
                const run = byFirst.get(event.seq);
                if (run) return <MediaCard key={event.seq} {...props} events={run} />;
                if (!isExpired(asString(event.payload.blob_ref))) return null;
                return (
                    <ExpiredTile
                        key={event.seq}
                        event={event}
                        rowHandlers={rowHandlers}
                        anchorSeq={anchorSeq}
                        findMatch={findMatches?.get(event.seq)}
                    />
                );
            })}
        </>
    );
}

function ExpiredTile({
    event,
    rowHandlers,
    findMatch,
    anchorSeq,
}: {
    event: JournalEvent;
    rowHandlers?: RowHandlers;
    findMatch?: string;
    anchorSeq?: number;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const item = buildMediaCorpus([event])[0];
    return (
        <div
            ref={ref}
            data-event-id={event.seq === anchorSeq ? undefined : event.seq}
            data-find-match={findMatch}
            tabIndex={-1}
            {...tileHandlers(rowHandlers, event, ref)}
        >
            {item.isImageEvent ? (
                <ExpiredImage caption={item.caption} />
            ) : (
                <>
                    <ExpiredFile filename={item.filename} contentType={item.contentType} />
                    {item.caption && <div className="mj_FileCaption">{item.caption}</div>}
                </>
            )}
        </div>
    );
}
