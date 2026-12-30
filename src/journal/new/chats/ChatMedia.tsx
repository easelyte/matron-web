/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { viewerRetypeMime, useTypedMediaUrl } from "../../media-playback";
import React, { useEffect, useRef, useState } from "react";
import { ExpiredFile, ExpiredImage } from "../../expired-media";
import { MediaActionPair } from "../media-actions";
import { saveBlobUrl } from "../../tracker/ItemAttachments";
import { VoicePlayer } from "./VoicePlayer";
import { durationLabel } from "./voice-wave";
import "./audio-card.pcss";
import { PrototypeIcon } from "../prototype-icon";
import type { MatronJournalClient } from "../../client";
import type { RowContextMenu } from "../../context-menu";
import {
    buildMediaCorpus,
    formatMediaSize,
    useMediaViewer,
    useNearMedia,
    useObjectUrl,
    type MediaItem,
} from "../../media-viewer";
import { asNumber, asString, type JournalEvent } from "../../types";
import { audioEvent, mediaRuns, videoEvent } from "./media-groups";

// The journal serves whole files, not ranges, so a video's first frame and length cost the whole
// download. Fetch one before play only when it is small: 8 MB on a laptop, 2 MB on a phone (a
// narrow screen or a touch-only pointer), to spare phone data and battery.
export const AUTO_VIDEO_MAX_BYTES = 8_000_000;
export const PHONE_AUTO_VIDEO_MAX_BYTES = 2_000_000;

export function isMediaPhone(): boolean {
    if (typeof window.matchMedia !== "function") return false;
    return (
        window.matchMedia("(max-width: 700px)").matches ||
        (window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches)
    );
}

export function autoVideoMaxBytes(): number {
    return isMediaPhone() ? PHONE_AUTO_VIDEO_MAX_BYTES : AUTO_VIDEO_MAX_BYTES;
}

export function useNear(disabled = false, track = false) {
    return useNearMedia<HTMLDivElement>(
        disabled,
        track,
        ".mj_ChatView_messagePanel, .mj_SubChatPane_body, .mj_MediaBrowser_body, .mj_MediaViewer_thumbs",
    );
}

function useTileUrl(client: MatronJournalClient, item: MediaItem, enabled: boolean, video = false) {
    const [mode, setMode] = useState(video ? 1 : 0); // preview, original, decode failed
    const expired = item.expired || client.isMediaExpired(item.mediaId);
    const state = useObjectUrl(client, enabled && !expired && mode !== 2 ? item.mediaId : undefined, !mode, 20_000);
    const url = mode !== 2 && (!mode || state.original) ? state.url : undefined;
    const reason =
        mode === 2 && video
            ? "Can't play here"
            : expired || mode === 2 || state.error
              ? video || (state.loading && state.error)
                  ? "Couldn't load"
                  : "Image unavailable"
              : undefined;
    const onError = () => setMode(mode || state.original ? 2 : 1);
    const retry =
        !expired && !state.expired && reason && (mode !== 2 || !video)
            ? () => {
                  setMode(video ? 1 : 0);
                  state.retry();
              }
            : undefined;
    return { url, reason, onError, retry, unsupported: video && mode === 2 };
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

type RowHandlers = RowContextMenu<JournalEvent>["rowHandlers"];

export function tileHandlers(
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

function mediaRowAttrs(event: JournalEvent, anchorSeq?: number, findMatch?: string) {
    return {
        "data-event-id": event.seq === anchorSeq ? undefined : event.seq,
        "data-find-match": findMatch,
        tabIndex: -1,
    };
}

export function MediaTile({
    client,
    event,
    item,
    rowHandlers,
    more,
    moreId,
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
    moreId?: string;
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
    const { url, reason, onError, retry, unsupported } = useTileUrl(
        client,
        item,
        !hidden && (playing || (near && (!video || automatic))),
        video,
    );
    const typed = useTypedMediaUrl(
        { url: video ? url : undefined, loading: !url },
        video ? (item.contentType?.startsWith("video/") ? item.contentType : viewerRetypeMime(item)) : undefined,
    );
    const videoUrl = typed.error ? url : typed.url;
    const label = item.filename || item.caption || (video ? "video" : "image");
    const sizeLabel = formatMediaSize(item.size) ?? "Unknown size";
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
    const playButton = (
        <button
            className="mn_MediaPlay"
            type="button"
            aria-label={`Play ${label}`}
            onClick={(e) => play(e.currentTarget)}
        >
            <PrototypeIcon name="play" />
        </button>
    );
    const recovery = Boolean(retry) || unsupported;
    const face = !ready && (
        <span className="mn_MediaNoPreview" data-media-failed={recovery ? "" : undefined}>
            {!recovery && (video ? playButton : <PrototypeIcon name="image" />)}
            <span className="mn_MediaNoPreview_name">{label}</span>
            <span className="mn_MediaNoPreview_reason">
                {reason ?? (video && !automatic && !playing ? sizeLabel : "Loading…")}
            </span>
            {recovery && (
                <span className="mn_MediaRecovery_row">
                    <button
                        className="mn_MediaRecovery mj_RetryButton"
                        type="button"
                        onClick={() => {
                            if (retry) {
                                if (video) setPlaying(true);
                                retry();
                            } else {
                                void client.mediaUrl(item.mediaId).then(
                                    (downloadUrl) => saveBlobUrl(downloadUrl, label),
                                    () => undefined,
                                );
                            }
                        }}
                    >
                        {retry ? "Retry" : "Download"}
                    </button>
                </span>
            )}
        </span>
    );
    const handlers = tileHandlers(rowHandlers, event, ref);
    return (
        <div
            className={`mn_MediaTile${hidden ? " mn_MediaTile_hidden" : ""}`}
            ref={ref}
            data-media-event={event.seq}
            data-media-recovery={recovery ? "" : undefined}
            {...mediaRowAttrs(event, anchorSeq, findMatch)}
            onClick={
                video && !playing && !hidden && !recovery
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
                            {playButton}
                            <span className="mn_MediaDuration">{duration ?? sizeLabel}</span>
                        </>
                    )}
                </>
            ) : retry ? (
                face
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
            {!hidden && <MediaActionPair client={client} item={item} downloadable={!unsupported} overlay />}
            {!!more && (
                <button
                    className="mn_MediaMore"
                    type="button"
                    aria-label={moreId ? `Open ${more} more attachments` : `Open ${label}, ${more} more items`}
                    onClick={(e) => viewer?.openViewer(moreId ?? item.mediaId, e.currentTarget)}
                >
                    +{more}
                </button>
            )}
        </div>
    );
}

function AudioRow({
    client,
    item,
    event,
    rowHandlers,
    findMatch,
    anchorSeq,
}: {
    client: MatronJournalClient;
    item: MediaItem;
    event: JournalEvent;
    rowHandlers?: RowHandlers;
    findMatch?: string;
    anchorSeq?: number;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const audioRef = useRef<HTMLAudioElement>(null);
    return (
        <div
            className="mn_AudioRow"
            ref={ref}
            {...mediaRowAttrs(event, anchorSeq, findMatch)}
            {...tileHandlers(rowHandlers, event, ref)}
        >
            <VoicePlayer
                name={item.filename || "audio"}
                audioRef={audioRef}
                file={{ client, item, duration: asNumber(event.payload.duration, NaN) }}
            />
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
    const audio = audioEvent(events[0]);
    const Row = audio ? AudioRow : MediaTile;
    // Media sits bare at its own size; its caption is an ordinary text bubble under it, sized to its own
    // text. It keeps the last event's row handlers, so the message menu treats both as one message.
    const captionNode = caption && (
        <div
            className={audio ? "mn_AudioCaption" : "mn_MediaCaption mn_CaptionBubble"}
            ref={captionRef}
            {...tileHandlers(rowHandlers, last, captionRef)}
        >
            {caption}
        </div>
    );
    const card = (
        <div
            className={
                audio
                    ? "mn_AudioCard mn_MediaCard_captioned"
                    : `mn_MediaCard${single ? " mn_MediaCard_single" : ""}${single && !videoEvent(events[0]) ? " mn_MediaCard_image" : ""}`
            }
            style={
                !audio && single
                    ? ({
                          "--mn-media-ratio": ratio,
                          "--mn-media-height": dims ? `${dims.height}px` : "100%",
                          "--mn-media-native": dims && !videoEvent(events[0]) ? `${dims.width}px` : "100%",
                      } as React.CSSProperties)
                    : undefined
            }
        >
            <div className={audio ? undefined : single ? "mn_MediaSingle" : `mn_MediaGrid ${gridClass}`}>
                {items.map((item, index) => (
                    <Row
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
        </div>
    );
    if (audio)
        return (
            <>
                {card}
                {captionNode}
            </>
        );
    // Always the same group, so a caption arriving with a later item never remounts the tiles (a
    // playing video or keyboard focus survives). It stacks card and caption with one small gap and
    // aligns them to the sender's side.
    return (
        <div className="mn_MediaWithCaption">
            {card}
            {captionNode}
        </div>
    );
}

/** Media already known to be expired uses the existing placeholder. A failure discovered
 * by a mounted tile stays in that tile, so the user can still see which preview failed. */
export function ChatMedia(props: React.ComponentProps<typeof MediaCard> & { senderHeader?: React.ReactNode }) {
    const { client, events, rowHandlers, findMatches, senderHeader, anchorSeq } = props;
    const isExpired = (id: string) => client.isMediaExpired(id);
    const runs = mediaRuns(events, isExpired);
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
        <div ref={ref} {...mediaRowAttrs(event, anchorSeq, findMatch)} {...tileHandlers(rowHandlers, event, ref)}>
            {item.isImageEvent ? (
                <ExpiredImage caption={item.caption} />
            ) : (
                <>
                    <ExpiredFile filename={item.filename} contentType={item.contentType} />
                    {item.caption && <div className="mj_FileCaption mn_ExpiredCaption">{item.caption}</div>}
                </>
            )}
        </div>
    );
}
