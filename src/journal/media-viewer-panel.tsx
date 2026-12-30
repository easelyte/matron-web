/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The media viewer's overlay (see ./media-viewer for the decision table and the shared model).
// Its own chunk: it loads the first time a viewer opens.
import { useRenderableObjectUrl } from "./media-playback";
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { ChatsLookContext, useChatsLookOn } from "./chats-look";
import type { MatronJournalClient } from "./client";
import { PreviewStatus } from "./files/preview/PreviewChrome";
import {
    AudioFileIcon,
    ChevronLeftIcon,
    ChevronRightIcon,
    CloseIcon,
    DownloadIcon,
    FileIcon,
    FitIcon,
    ImageFileIcon,
    PdfFileIcon,
    ResetIcon,
    TrashIcon,
    VideoFileIcon,
    ZoomInIcon,
    ZoomOutIcon,
} from "./icons";
import { lookAttribute } from "./look";
import { fileBadge } from "./new/file-preview/place";
import type { LoadedPdf } from "./pdf-render";
import {
    errorText,
    formatMediaSize,
    pauseOtherAudio,
    useNearMedia,
    type MediaItem,
    type MediaRenderKind,
    type MediaUrlSource,
    mediaTypeLabel,
    useObjectUrl,
} from "./media-viewer";
import "./media-viewer-panel.pcss";

const mediaMeta = (item: MediaItem): string =>
    [mediaTypeLabel(item), formatMediaSize(item.size)].filter(Boolean).join(" · ");

export interface ZoomApi {
    zoomIn: () => void;
    zoomOut: () => void;
    toggleFit: () => void;
    reset: () => void;
}

const ZOOM_STEP = 1.25;

/** The glyph on the new look's file tile, by how the viewer draws the file. */
const KIND_ICONS: Record<MediaRenderKind, typeof FileIcon> = {
    raster: ImageFileIcon,
    svg: ImageFileIcon,
    pdf: PdfFileIcon,
    video: VideoFileIcon,
    audio: AudioFileIcon,
    download: FileIcon,
};

interface ZoomState {
    scale: number; // 1 = fit-to-stage
    x: number;
    y: number;
}

function useZoomPan(registerZoom: (api: ZoomApi | null) => void): {
    api: ZoomApi;
    percent: number;
    zoomed: boolean;
    transform: string;
    stageRef: React.RefObject<HTMLDivElement | null>;
    onWheel: (event: React.WheelEvent) => void;
    onPointerDown: (event: React.PointerEvent) => void;
    onDoubleClick: (event: React.MouseEvent) => void;
    onContentMeasured: (naturalWidth: number, renderedWidth: number) => void;
} {
    const [state, setState] = useState<ZoomState>({ scale: 1, x: 0, y: 0 });
    // The pointer handler needs the live scale synchronously; a setState updater may run later.
    const stateRef = useRef(state);
    stateRef.current = state;
    const stageRef = useRef<HTMLDivElement | null>(null);
    // natural px / fitted-on-screen px — used to place the "100%" anchor and the % readout.
    const geometry = useRef<{ actualScale: number; min: number; max: number }>({ actualScale: 2, min: 1, max: 8 });

    const clamp = useCallback((scale: number): number => {
        const { min, max } = geometry.current;
        return Math.min(max, Math.max(min, scale));
    }, []);

    // Bumped when the content is measured, so the % readout re-renders with the real fit scale
    // instead of showing the default until the next zoom.
    const [measured, setMeasured] = useState(0);
    const onContentMeasured = useCallback((naturalWidth: number, renderedWidth: number): void => {
        if (naturalWidth > 0 && renderedWidth > 0) {
            const actualScale = naturalWidth / renderedWidth;
            geometry.current = {
                actualScale,
                min: Math.min(1, actualScale),
                max: Math.max(1, actualScale) * 4,
            };
            setMeasured((n) => n + 1);
        }
    }, []);

    const zoomIn = useCallback(() => setState((s) => ({ ...s, scale: clamp(s.scale * ZOOM_STEP) })), [clamp]);
    const zoomOut = useCallback(() => setState((s) => ({ ...s, scale: clamp(s.scale / ZOOM_STEP) })), [clamp]);
    const reset = useCallback(() => setState({ scale: 1, x: 0, y: 0 }), []);
    const toggleFit = useCallback(() => {
        setState((s) => {
            const atFit = Math.abs(s.scale - 1) < 0.01;
            return atFit ? { scale: clamp(geometry.current.actualScale), x: 0, y: 0 } : { scale: 1, x: 0, y: 0 };
        });
    }, [clamp]);

    const api = useMemo<ZoomApi>(() => ({ zoomIn, zoomOut, toggleFit, reset }), [zoomIn, zoomOut, toggleFit, reset]);
    useEffect(() => {
        registerZoom(api);
        return () => registerZoom(null);
    }, [registerZoom, api]);

    const onWheel = useCallback(
        (event: React.WheelEvent): void => {
            if ((event.target as Element).closest?.(".mj_MediaViewer_zoom")) return;
            event.preventDefault();
            const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
            setState((s) => {
                const nextScale = clamp(s.scale * factor);
                const rect = stageRef.current?.getBoundingClientRect();
                if (!rect || rect.width === 0) return { ...s, scale: nextScale };
                const cx = event.clientX - rect.left - rect.width / 2;
                const cy = event.clientY - rect.top - rect.height / 2;
                const ratio = nextScale / s.scale;
                return { scale: nextScale, x: cx - (cx - s.x) * ratio, y: cy - (cy - s.y) * ratio };
            });
        },
        [clamp],
    );

    const onPointerDown = useCallback((event: React.PointerEvent): void => {
        if (event.button !== 0) return;
        // The zoom buttons sit inside the stage: a press on them is a click, never a pan (a pan
        // would capture the pointer and swallow the button's click).
        if ((event.target as Element).closest?.(".mj_MediaViewer_zoom")) return;
        const start = { x: event.clientX, y: event.clientY };
        const origin = { x: stateRef.current.x, y: stateRef.current.y };
        if (stateRef.current.scale <= 1.001) return;
        event.preventDefault();
        const target = event.currentTarget;
        target.setPointerCapture?.(event.pointerId);
        const move = (moveEvent: PointerEvent): void => {
            setState((s) => ({
                ...s,
                x: origin.x + (moveEvent.clientX - start.x),
                y: origin.y + (moveEvent.clientY - start.y),
            }));
        };
        const up = (): void => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    }, []);

    const percent = useMemo(() => {
        const { actualScale } = geometry.current;
        const fitPercent = actualScale > 0 ? 1 / actualScale : 1;
        return Math.round(state.scale * fitPercent * 100) || Math.round(state.scale * 100);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `measured` stands for geometry.current
    }, [state.scale, measured]);

    return {
        api,
        percent,
        zoomed: state.scale > 1.001,
        transform: `translate(${state.x}px, ${state.y}px) scale(${state.scale})`,
        stageRef,
        onWheel,
        onPointerDown,
        // Two quick clicks on + or − are a double click that bubbles to the stage; only a
        // double click on the content itself toggles fit.
        onDoubleClick: (event: React.MouseEvent): void => {
            if ((event.target as Element).closest?.(".mj_MediaViewer_zoom")) return;
            toggleFit();
        },
        onContentMeasured,
    };
}

// The zoom controls sit inside the stage. Their presses and double clicks stay theirs: a press
// must not start a pan (it would capture the pointer and swallow the click), and two quick clicks
// on + or − must not also toggle fit.
const keep = (event: React.SyntheticEvent): void => event.stopPropagation();

function ZoomControls({ api, percent }: { api: ZoomApi; percent: number }): React.ReactElement {
    // Touch taps must not wait for WebKit's double-tap recognition: a single stationary touch
    // activates its button on release, and the compatibility click is cancelled. Mouse and
    // keyboard use the buttons' onClick.
    const start = useRef<[number, number] | null>(null);
    return (
        <div
            className="mj_MediaViewer_zoom"
            role="group"
            aria-label="Zoom controls"
            onPointerDown={keep}
            onDoubleClick={keep}
            onTouchStart={(e) => {
                const t = e.touches[0];
                start.current = e.touches.length === 1 ? [t.clientX, t.clientY] : null;
            }}
            onTouchMove={(e) => {
                // A touch that strays more than 10px is no longer a tap, even if it comes back.
                const t = e.touches[0];
                const s = start.current;
                if (s && Math.hypot(t.clientX - s[0], t.clientY - s[1]) > 10) start.current = null;
            }}
            onTouchEnd={(e) => {
                const s = start.current;
                const button = (e.target as Element).closest("button");
                start.current = null;
                if (!s || !button || e.touches.length || e.changedTouches.length !== 1 || !e.cancelable) return;
                e.preventDefault();
                button.click();
            }}
        >
            <button type="button" className="mj_MediaViewer_zoomBtn" aria-label="Zoom out" onClick={api.zoomOut}>
                <ZoomOutIcon aria-hidden />
            </button>
            <span className="mj_MediaViewer_zoomPct" aria-live="off">
                {percent}%
            </span>
            <button type="button" className="mj_MediaViewer_zoomBtn" aria-label="Zoom in" onClick={api.zoomIn}>
                <ZoomInIcon aria-hidden />
            </button>
            <span className="mj_MediaViewer_zoomSep" aria-hidden />
            <button
                type="button"
                className="mj_MediaViewer_zoomBtn"
                aria-label="Toggle fit and 100%"
                onClick={api.toggleFit}
            >
                <FitIcon aria-hidden />
            </button>
            <button type="button" className="mj_MediaViewer_zoomBtn" aria-label="Reset zoom" onClick={api.reset}>
                <ResetIcon aria-hidden />
            </button>
        </div>
    );
}

// ---------------------------------------------------------------------------------------
// Per-type bodies.
// ---------------------------------------------------------------------------------------

interface BodyProps {
    client: MediaUrlSource;
    item: MediaItem;
    registerZoom: (api: ZoomApi | null) => void;
    registerPage: (api: PageApi | null) => void;
    announce: (message: string) => void;
}

interface PageApi {
    nextPage: () => boolean;
    prevPage: () => boolean;
}

/** Preserve the current look's status markup; the new look shares the Files preview chrome. */
function MediaLoading({
    children,
    centered = false,
}: {
    children: React.ReactNode;
    centered?: boolean;
}): React.ReactElement {
    const newLook = useChatsLookOn();
    return newLook ? (
        <PreviewStatus variant="loading">{children}</PreviewStatus>
    ) : centered ? (
        <div className="mj_MediaViewer_center mj_MediaViewer_note">{children}</div>
    ) : (
        <div className="mj_MediaViewer_note">{children}</div>
    );
}

function MediaFailure({ children, onRetry }: { children: React.ReactNode; onRetry: () => void }): React.ReactElement {
    const newLook = useChatsLookOn();
    return (
        <div className="mj_MediaViewer_body mj_MediaViewer_center">
            {newLook ? (
                <PreviewStatus variant="error" onRetry={onRetry}>
                    {children}
                </PreviewStatus>
            ) : (
                <div className="mj_MediaViewer_errorGroup">
                    <span className="mj_MediaViewer_error">{children}</span>
                    <button type="button" className="mj_MediaViewer_retry" onClick={onRetry}>
                        Retry
                    </button>
                </div>
            )}
        </div>
    );
}

// Raster + SVG share this body. An SVG is rendered through the SAME inert <img> as a raster
// image — the browser rasterises it and its scripts / external fetches stay inert. There is
// deliberately no <iframe>/<object>/<embed>/innerHTML path here (guardrail).
function ImageBody({ client, item, registerZoom, announce }: BodyProps): React.ReactElement {
    const { url, loading, error, expired, retry } = useRenderableObjectUrl(client, item);
    const [imgError, setImgError] = useState(false);
    const zoom = useZoomPan(registerZoom);

    if (expired) return <ExpiredBody item={item} />;
    if (error || imgError) {
        return (
            <MediaFailure
                onRetry={() => {
                    setImgError(false);
                    retry();
                }}
            >
                {error ?? "Media failed to load"}
            </MediaFailure>
        );
    }

    return (
        <div
            className="mj_MediaViewer_body mj_MediaViewer_stage"
            ref={zoom.stageRef}
            onWheel={zoom.onWheel}
            onPointerDown={zoom.onPointerDown}
            onDoubleClick={zoom.onDoubleClick}
            data-zoomed={zoom.zoomed ? "true" : undefined}
        >
            {!url || loading ? (
                <MediaLoading centered>Loading image…</MediaLoading>
            ) : (
                <img
                    className="mj_MediaViewer_img"
                    src={url}
                    alt={item.caption || item.filename || "Shared image"}
                    draggable={false}
                    style={{ transform: zoom.transform }}
                    onLoad={(event) => {
                        const image = event.currentTarget;
                        zoom.onContentMeasured(image.naturalWidth, image.clientWidth || image.naturalWidth);
                        announce(
                            `${item.kind === "svg" ? "Vector image" : "Image"} loaded${item.filename ? `, ${item.filename}` : ""}`,
                        );
                    }}
                    onError={() => setImgError(true)}
                />
            )}
            <ZoomControls api={zoom.api} percent={zoom.percent} />
        </div>
    );
}

function VideoBody({ client, item }: BodyProps): React.ReactElement {
    const { url, loading, error, expired, retry } = useRenderableObjectUrl(client, item);
    if (expired) return <ExpiredBody item={item} />;
    if (error) {
        return <MediaFailure onRetry={retry}>{error}</MediaFailure>;
    }
    return (
        <div className="mj_MediaViewer_body mj_MediaViewer_center">
            {!url || loading ? (
                <MediaLoading>Loading video…</MediaLoading>
            ) : (
                // eslint-disable-next-line jsx-a11y/media-has-caption
                <video className="mj_MediaViewer_video" src={url} controls />
            )}
        </div>
    );
}

function AudioBody({ client, item }: BodyProps): React.ReactElement {
    const { url, loading, error, expired, retry } = useRenderableObjectUrl(client, item);
    const newLook = useChatsLookOn();
    if (expired) return <ExpiredBody item={item} />;
    if (newLook && loading)
        return (
            <div className="mj_MediaViewer_body mj_MediaViewer_center">
                <MediaLoading>Loading audio…</MediaLoading>
            </div>
        );
    if (error) {
        return <MediaFailure onRetry={retry}>{error}</MediaFailure>;
    }
    return (
        <div className="mj_MediaViewer_body mj_MediaViewer_center">
            <div className="mj_MediaViewer_downloadCard mj_MediaViewer_audioCard">
                <AudioFileIcon className="mj_MediaViewer_downloadGlyph" aria-hidden />
                <span className="mj_MediaViewer_downloadName" title={item.filename}>
                    {item.filename || "Audio"}
                </span>
                <span className="mj_MediaViewer_downloadMeta">{mediaMeta(item)}</span>
                {!url || loading ? (
                    <span className="mj_MediaViewer_note">Loading audio…</span>
                ) : (
                    // eslint-disable-next-line jsx-a11y/media-has-caption
                    <audio
                        className="mj_MediaViewer_audio"
                        src={url}
                        onPlay={newLook ? pauseOtherAudio : undefined}
                        controls
                        aria-label={`Play ${item.filename || "audio"}`}
                    />
                )}
            </div>
        </div>
    );
}

// The reaper deleted the blob (payload tombstone, or a 404 on fetch): say so plainly instead of
// a load error with a Retry that can never succeed.
function ExpiredBody({ item }: { item: MediaItem }): React.ReactElement {
    const isImage = item.isImageEvent || item.kind === "raster" || item.kind === "svg";
    return (
        <div className="mj_MediaViewer_body mj_MediaViewer_center">
            <div className="mj_MediaViewer_downloadCard mj_MediaViewer_expired">
                <ThumbGlyph item={item} className="mj_MediaViewer_downloadGlyph" />
                <span className="mj_MediaViewer_downloadName">{isImage ? "Image expired" : "File expired"}</span>
                {item.filename && (
                    <span className="mj_MediaViewer_downloadMeta" title={item.filename}>
                        {item.filename}
                    </span>
                )}
                <span className="mj_MediaViewer_downloadNote">This attachment is no longer stored on the server.</span>
            </div>
        </div>
    );
}

function DownloadBody({ client, item }: BodyProps): React.ReactElement {
    const { url, loading, error, expired, retry } = useObjectUrl(client, item.mediaId);
    const KindIcon = item.fileKind === "pdf" ? PdfFileIcon : item.fileKind === "video" ? VideoFileIcon : FileIcon;
    const newLook = useChatsLookOn();
    if (expired) return <ExpiredBody item={item} />;
    if (newLook && loading)
        return (
            <div className="mj_MediaViewer_body mj_MediaViewer_center">
                <MediaLoading>Loading file…</MediaLoading>
            </div>
        );
    if (newLook && error) return <MediaFailure onRetry={retry}>{error}</MediaFailure>;
    return (
        <div className="mj_MediaViewer_body mj_MediaViewer_center">
            <div className="mj_MediaViewer_downloadCard">
                <KindIcon className="mj_MediaViewer_downloadGlyph" aria-hidden />
                <span className="mj_MediaViewer_downloadName" title={item.filename}>
                    {item.filename || "Attachment"}
                </span>
                <span className="mj_MediaViewer_downloadMeta">{mediaMeta(item)}</span>
                <span className="mj_MediaViewer_downloadNote">No preview available for this type.</span>
                {error ? (
                    <span className="mj_MediaViewer_error">{error}</span>
                ) : url ? (
                    <a className="mj_MediaViewer_downloadBtn" href={url} download={item.filename || "attachment"}>
                        <DownloadIcon aria-hidden />
                        Download
                    </a>
                ) : (
                    <span className="mj_MediaViewer_note">{loading ? "Preparing download…" : ""}</span>
                )}
            </div>
        </div>
    );
}

function PdfBody({ client, item, registerZoom, registerPage, announce }: BodyProps): React.ReactElement {
    const chatsSkin = useContext(ChatsLookContext);
    const { url, loading: urlLoading, error: urlError, expired, retry } = useObjectUrl(client, item.mediaId);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const docRef = useRef<LoadedPdf | null>(null);
    const [numPages, setNumPages] = useState(0);
    const [page, setPage] = useState(1);
    const [renderError, setRenderError] = useState<string>();
    const zoom = useZoomPan(registerZoom);

    // Register page navigation so ←/→ walk PDF pages before moving between gallery items.
    useEffect(() => {
        // Step by `by` pages; false when already at the end, so the arrow moves between items.
        const step = (by: number): boolean => {
            let advanced = false;
            setPage((current) => {
                advanced = current + by >= 1 && current + by <= numPages;
                return advanced ? current + by : current;
            });
            return advanced;
        };
        const api: PageApi = { nextPage: () => step(1), prevPage: () => step(-1) };
        registerPage(api);
        return () => registerPage(null);
    }, [registerPage, numPages]);

    // Load the document once the blob URL is ready (lazy pdf.js import lives here).
    useEffect(() => {
        if (!url) return undefined;
        let cancelled = false;
        setRenderError(undefined);
        (async () => {
            try {
                const [{ loadPdf }, response] = await Promise.all([import("./pdf-render"), fetch(url)]);
                const bytes = await response.arrayBuffer();
                if (cancelled) return;
                const loaded = await loadPdf(bytes);
                if (cancelled) {
                    loaded.destroy();
                    return;
                }
                docRef.current = loaded;
                setNumPages(loaded.numPages);
                setPage(1);
            } catch (error) {
                if (!cancelled) setRenderError(errorText(error));
            }
        })();
        return () => {
            cancelled = true;
            docRef.current?.destroy();
            docRef.current = null;
        };
    }, [url]);

    // Paint the current page whenever it changes. Two hazards guarded here:
    //  - deps name zoom.onContentMeasured (stable useCallback), NOT the `zoom` object, which is
    //    rebuilt every render — depending on it re-ran this effect on every wheel/pan and started
    //    a second render on a canvas pdf.js still owns ("Cannot use the same canvas during
    //    multiple render() operations").
    //  - renders are chained through renderChainRef for the same reason: a fast page flip fires
    //    a new effect run while the previous renderPage is still mid-flight on the same canvas.
    const { onContentMeasured } = zoom;
    const renderChainRef = useRef<Promise<void>>(Promise.resolve());
    useEffect(() => {
        const doc = docRef.current;
        const canvas = canvasRef.current;
        if (!doc || !canvas || numPages === 0) return;
        let cancelled = false;
        const render = renderChainRef.current.then(async () => {
            if (cancelled) return; // superseded before it started — don't paint a stale page
            await doc.renderPage(page, canvas, 1.5);
        });
        renderChainRef.current = render.catch(() => undefined);
        render
            .then(() => {
                if (cancelled) return;
                onContentMeasured(canvas.width, canvas.clientWidth || canvas.width);
                announce(`Page ${page} of ${numPages}${item.filename ? `, ${item.filename}` : ""}`);
            })
            .catch((error: unknown) => {
                if (!cancelled) setRenderError(errorText(error));
            });
        return () => {
            cancelled = true;
        };
    }, [page, numPages, item.filename, onContentMeasured, announce]);

    if (expired) return <ExpiredBody item={item} />;
    if (urlError) return <MediaFailure onRetry={retry}>{urlError}</MediaFailure>;
    if (renderError) {
        if (chatsSkin) return <chatsSkin.EmptyState icon="file">Couldn't show this PDF</chatsSkin.EmptyState>;
        return <MediaFailure onRetry={retry}>{renderError}</MediaFailure>;
    }

    return (
        <div className="mj_MediaViewer_body mj_MediaViewer_pdf">
            {numPages > 1 && (
                <div className="mj_MediaViewer_pageRail" role="group" aria-label="PDF pages">
                    {Array.from({ length: numPages }, (_unused, index) => (
                        <button
                            key={index}
                            type="button"
                            className="mj_MediaViewer_pageThumb"
                            aria-label={`Page ${index + 1}`}
                            aria-current={index + 1 === page ? "true" : undefined}
                            onClick={() => setPage(index + 1)}
                        >
                            {index + 1}
                        </button>
                    ))}
                </div>
            )}
            <div
                className="mj_MediaViewer_stage"
                ref={zoom.stageRef}
                onWheel={zoom.onWheel}
                onPointerDown={zoom.onPointerDown}
                onDoubleClick={zoom.onDoubleClick}
                data-zoomed={zoom.zoomed ? "true" : undefined}
            >
                {numPages === 0 && !urlLoading ? <MediaLoading centered>Loading PDF…</MediaLoading> : null}
                {urlLoading ? <MediaLoading centered>Loading PDF…</MediaLoading> : null}
                <canvas ref={canvasRef} className="mj_MediaViewer_canvas" style={{ transform: zoom.transform }} />
                <ZoomControls api={zoom.api} percent={zoom.percent} />
            </div>
        </div>
    );
}

function MediaBody(props: BodyProps): React.ReactElement {
    if (props.item.expired) return <ExpiredBody item={props.item} />;
    switch (props.item.kind) {
        case "raster":
        case "svg":
            return <ImageBody {...props} />;
        case "pdf":
            return <PdfBody {...props} />;
        case "video":
            return <VideoBody {...props} />;
        case "audio":
            return <AudioBody {...props} />;
        default:
            return <DownloadBody {...props} />;
    }
}

// ---------------------------------------------------------------------------------------
// ThumbStrip — the corpus, current item ringed in accent. Scrolls, never wraps.
// ---------------------------------------------------------------------------------------

function ThumbGlyph({ item, className }: { item: MediaItem; className?: string }): React.ReactElement {
    const Icon = item.kind === "raster" || item.kind === "svg" ? FileIcon : KIND_ICONS[item.kind];
    return <Icon className={className} aria-hidden />;
}

// SVG thumbnails keep inert retyping; fetch only when the tile enters view.
function ThumbImage({ client, item }: { client: MediaUrlSource; item: MediaItem }): React.ReactElement {
    const { ref, near } = useNearMedia<HTMLSpanElement>(false);
    const { url } = useRenderableObjectUrl(client, near ? item : undefined);
    return (
        <span ref={ref} className="mj_MediaViewer_thumbHolder">
            {url ? <img className="mj_MediaViewer_thumbImg" src={url} alt="" /> : <FileIcon aria-hidden />}
        </span>
    );
}

function ThumbStrip({
    client,
    items,
    activeIndex,
    onSelect,
    label,
}: {
    client: MediaUrlSource;
    items: MediaItem[];
    activeIndex: number;
    onSelect: (index: number) => void;
    label: string;
}): React.ReactElement {
    const skin = useContext(ChatsLookContext);
    // The new look's tile also needs the journal client (preview URLs, expiry); a composer tray source has neither.
    const journalClient = "isMediaExpired" in client ? (client as MatronJournalClient) : undefined;
    const stripRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        stripRef.current
            ?.querySelector<HTMLElement>(`[data-thumb-index="${activeIndex}"]`)
            ?.scrollIntoView({ block: "nearest", inline: "center" });
    }, [activeIndex]);
    return (
        <div className="mj_MediaViewer_thumbs" ref={stripRef} role="tablist" aria-label={label}>
            {items.map((item, index) => {
                const active = index === activeIndex;
                const showImage = !item.expired && (item.kind === "raster" || item.kind === "svg");
                return (
                    <button
                        key={item.mediaId}
                        type="button"
                        role="tab"
                        data-thumb-index={index}
                        className={`mj_MediaViewer_thumb${active ? " mj_MediaViewer_thumb_active" : ""}`}
                        aria-selected={active}
                        aria-label={item.filename || item.caption || `Item ${index + 1}`}
                        onClick={() => onSelect(index)}
                    >
                        {skin && journalClient && !item.expired && (showImage || item.kind === "video") ? (
                            <skin.AttachmentThumb client={journalClient} item={item} />
                        ) : showImage ? (
                            <ThumbImage client={client} item={item} />
                        ) : (
                            <ThumbGlyph item={item} />
                        )}
                    </button>
                );
            })}
        </div>
    );
}

// ---------------------------------------------------------------------------------------
// The viewer overlay.
// ---------------------------------------------------------------------------------------

export function MediaViewer({
    client,
    items,
    initialMediaId,
    opener,
    onClose,
    onRemove,
    canDownload = true,
    onShow,
    stripLabel = "Media in this conversation",
}: {
    client: MediaUrlSource;
    items: MediaItem[];
    initialMediaId: string;
    opener: HTMLElement | null;
    onClose: () => void;
    /**
     * Set when the items are files waiting in the composer, not sent ones: the header then offers
     * Remove (take the shown file out of the message) where Download would be. There is nothing to
     * download of a file that is still on this device. The caller closes the viewer.
     */
    onRemove?: (item: MediaItem) => void;
    /** False for files that have not been sent: there is nothing to download of one. */
    canDownload?: boolean;
    /** Told which item is on screen, at open and on every step. */
    onShow?: (item: MediaItem) => void;
    /** What the thumbnail strip holds, for assistive tech. */
    stripLabel?: string;
}): React.ReactElement | null {
    // The shown item is remembered by position and id. The position is trusted while it still
    // holds that id, because a list can hold the same media more than once. When items before it
    // leave the list (a staged picture that has been sent) it is found again by id; if it has left
    // itself, the one now in its place shows.
    const [shown, setShown] = useState(() => ({
        index: Math.max(
            0,
            items.findIndex((candidate) => candidate.mediaId === initialMediaId),
        ),
        mediaId: initialMediaId,
    }));
    const moved = items[shown.index]?.mediaId === shown.mediaId ? shown.index : -1;
    const found = moved === -1 ? items.findIndex((candidate) => candidate.mediaId === shown.mediaId) : moved;
    const index = found === -1 ? shown.index : found;
    const chatsSkin = useContext(ChatsLookContext);
    const cardRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const navigatingRef = useRef(false);
    const liveRef = useRef<HTMLDivElement>(null);
    const zoomApiRef = useRef<ZoomApi | null>(null);
    const pageApiRef = useRef<PageApi | null>(null);

    const safeIndex = Math.min(index, Math.max(0, items.length - 1));
    const item = items[safeIndex];
    const shownMediaId = item?.mediaId;
    const onShowRef = useRef(onShow);
    onShowRef.current = onShow;
    useEffect(() => {
        const shown = items.find((candidate) => candidate.mediaId === shownMediaId);
        if (shown) onShowRef.current?.(shown);
    }, [shownMediaId]); // eslint-disable-line react-hooks/exhaustive-deps

    const announce = useCallback((message: string): void => {
        if (liveRef.current) liveRef.current.textContent = message;
    }, []);

    const registerZoom = useCallback((api: ZoomApi | null): void => {
        zoomApiRef.current = api;
    }, []);
    const registerPage = useCallback((api: PageApi | null): void => {
        pageApiRef.current = api;
    }, []);

    const goTo = useCallback(
        (next: number): void => {
            const index = Math.min(items.length - 1, Math.max(0, next));
            if (items[index]) setShown({ index, mediaId: items[index].mediaId });
        },
        [items],
    );

    // Focus the close button on open; restore focus to the opener on close.
    // The opener is read when the viewer closes: a caller may name a different one while it is open
    // (the tray, once the thumbnail that opened it has gone).
    const openerRef = useRef(opener);
    openerRef.current = opener;
    useEffect(() => {
        closeRef.current?.focus();
        return () => {
            if (!navigatingRef.current && openerRef.current?.isConnected) openerRef.current.focus();
        };
    }, []);

    // The new viewer leaves the shell navigation outside the dialog. Let the
    // navigation's own click handler run, but dismiss the viewer even when the
    // destination is the current chat (and preserve focus on the navigation).
    useEffect(() => {
        if (!chatsSkin) return;
        const onNavigation = (event: MouseEvent): void => {
            if (!(event.target instanceof Element)) return;
            const control = event.target.closest("button, a[href]");
            if (!control?.closest(".mj_NavRail, .mn_ShellTabBarHost")) return;
            navigatingRef.current = true;
            onClose();
        };
        document.addEventListener("click", onNavigation, true);
        return () => document.removeEventListener("click", onNavigation, true);
    }, [chatsSkin, onClose]);

    // Announce item changes for screen readers.
    useEffect(() => {
        if (item) announce(`${item.filename || item.caption || "Media"}, ${safeIndex + 1} of ${items.length}`);
    }, [safeIndex, items.length]); // eslint-disable-line react-hooks/exhaustive-deps

    // Keyboard: Esc close, ←/→ (PDF pages first, then items), +/- zoom, f fit, focus trap. A layout
    // effect, so it is listening in the same commit that removes the loading frame's handler.
    useLayoutEffect(() => {
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopImmediatePropagation();
                onClose();
                return;
            }
            if (event.key === "Tab") {
                const focusable = [
                    ...(cardRef.current?.querySelectorAll<HTMLElement>(
                        'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
                    ) ?? []),
                ];
                if (focusable.length === 0) return;
                // The control Tab would leave from, and the one it wraps to (reversed for Shift+Tab).
                const [from, to] = event.shiftKey
                    ? [focusable[0], focusable[focusable.length - 1]]
                    : [focusable[focusable.length - 1], focusable[0]];
                if (document.activeElement === from || !cardRef.current?.contains(document.activeElement)) {
                    event.preventDefault();
                    to.focus();
                }
                return;
            }
            const { key } = event;
            if (key === "ArrowRight" || key === "ArrowLeft") {
                const forward = key === "ArrowRight";
                event.preventDefault();
                if (forward ? pageApiRef.current?.nextPage() : pageApiRef.current?.prevPage()) return;
                goTo(safeIndex + (forward ? 1 : -1));
                return;
            }
            const zoomAction =
                key === "+" || key === "="
                    ? "zoomIn"
                    : key === "-" || key === "_"
                      ? "zoomOut"
                      : key === "f" || key === "F"
                        ? "toggleFit"
                        : undefined;
            if (zoomAction) {
                event.preventDefault();
                zoomApiRef.current?.[zoomAction]();
            }
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [goTo, safeIndex, onClose]);

    if (!item) return null;

    const label = item.caption || item.filename || "Media viewer";
    const meta = mediaMeta(item);

    const body = (
        <MediaBody
            key={item.mediaId}
            client={client}
            item={item}
            registerZoom={registerZoom}
            registerPage={registerPage}
            announce={announce}
        />
    );
    const closeButton = (
        <button ref={closeRef} type="button" className="mj_MediaViewer_close" aria-label="Close" onClick={onClose}>
            <CloseIcon aria-hidden />
        </button>
    );
    const strip =
        items.length > 1 ? (
            <ThumbStrip client={client} items={items} activeIndex={safeIndex} onSelect={goTo} label={stripLabel} />
        ) : null;
    const live = <div ref={liveRef} className="mj_MediaViewer_live" aria-live="polite" aria-atomic="true" />;

    // The new look: the file fills the pane on a sunken ground under one toolbar that carries the
    // file's name and type, the file-to-file stepper, Download and a round Close.
    if (chatsSkin) {
        const KindIcon = KIND_ICONS[item.kind];
        // "PNG · 1280 × 800 · 84 KiB", as the file viewer's toolbar reads.
        const kindWord = item.filename ? fileBadge(item.filename) : mediaTypeLabel(item);
        const dims = item.dims ? `${item.dims.width} × ${item.dims.height}` : undefined;
        const size = formatMediaSize(item.size);
        const meta = [kindWord, dims, size].filter(Boolean).join(" · ");
        return (
            <div
                className="mj_MediaViewer_scrim mn_MediaViewer"
                {...lookAttribute("new")}
                role="dialog"
                aria-label={label}
            >
                <div ref={cardRef} className="mj_MediaViewer">
                    <header className="mj_MediaViewer_header">
                        <span className="mn_MediaViewer_tile" aria-hidden>
                            <KindIcon />
                        </span>
                        <span className="mn_MediaViewer_title">
                            <span className="mj_MediaViewer_name" title={item.filename}>
                                {item.filename || item.caption || "Media"}
                            </span>
                            {meta && <span className="mj_MediaViewer_meta">{meta}</span>}
                        </span>
                        <span className="mj_MediaViewer_headerSpacer" />
                        {items.length > 1 && (
                            <span className="mn_MediaViewer_stepper">
                                <button
                                    type="button"
                                    className="mn_MediaViewer_step"
                                    aria-label="Previous file"
                                    disabled={safeIndex === 0}
                                    onClick={() => goTo(safeIndex - 1)}
                                >
                                    <ChevronLeftIcon aria-hidden />
                                </button>
                                <span className="mj_MediaViewer_count">
                                    File {safeIndex + 1} of {items.length}
                                </span>
                                <button
                                    type="button"
                                    className="mn_MediaViewer_step"
                                    aria-label="Next file"
                                    disabled={safeIndex === items.length - 1}
                                    onClick={() => goTo(safeIndex + 1)}
                                >
                                    <ChevronRightIcon aria-hidden />
                                </button>
                            </span>
                        )}
                        {onRemove ? (
                            <button
                                type="button"
                                className="mj_MediaViewer_download mj_MediaViewer_remove"
                                aria-label={`Remove ${item.filename || "attachment"} from the message`}
                                title="Remove from the message"
                                onClick={() => onRemove(item)}
                            >
                                <TrashIcon aria-hidden />
                                <span>Remove</span>
                            </button>
                        ) : (
                            canDownload && !item.expired && <DownloadLink client={client} item={item} />
                        )}
                        {closeButton}
                    </header>
                    <div className="mj_MediaViewer_main">{body}</div>
                    {item.caption && <div className="mj_MediaViewer_caption">{item.caption}</div>}
                    {strip}
                    {live}
                </div>
            </div>
        );
    }

    return (
        <div className="mj_MediaViewer_scrim" role="dialog" aria-modal="true" aria-label={label} onClick={onClose}>
            <div ref={cardRef} className="mj_MediaViewer" onClick={(event) => event.stopPropagation()}>
                <header className="mj_MediaViewer_header">
                    <span className="mj_MediaViewer_count">
                        {safeIndex + 1} / {items.length}
                    </span>
                    <span className="mj_MediaViewer_name" title={item.filename}>
                        {item.filename || item.caption || "Media"}
                    </span>
                    {meta && <span className="mj_MediaViewer_meta">{meta}</span>}
                    <span className="mj_MediaViewer_headerSpacer" />
                    {onRemove ? (
                        <button
                            type="button"
                            className="mj_MediaViewer_download mj_MediaViewer_remove"
                            aria-label={`Remove ${item.filename || "attachment"} from the message`}
                            title="Remove from the message"
                            onClick={() => onRemove(item)}
                        >
                            <TrashIcon aria-hidden />
                            <span>Remove</span>
                        </button>
                    ) : (
                        canDownload && !item.expired && <DownloadLink client={client} item={item} />
                    )}
                    <button
                        ref={closeRef}
                        type="button"
                        className="mj_MediaViewer_close"
                        aria-label="Close"
                        onClick={onClose}
                    >
                        <CloseIcon aria-hidden />
                    </button>
                </header>

                <div className="mj_MediaViewer_main">
                    {items.length > 1 && (
                        <button
                            type="button"
                            className="mj_MediaViewer_nav mj_MediaViewer_nav_prev"
                            aria-label="Previous item"
                            disabled={safeIndex === 0}
                            onClick={() => goTo(safeIndex - 1)}
                        >
                            <ChevronLeftIcon aria-hidden />
                        </button>
                    )}
                    <MediaBody
                        key={item.mediaId}
                        client={client}
                        item={item}
                        registerZoom={registerZoom}
                        registerPage={registerPage}
                        announce={announce}
                    />
                    {items.length > 1 && (
                        <button
                            type="button"
                            className="mj_MediaViewer_nav mj_MediaViewer_nav_next"
                            aria-label="Next item"
                            disabled={safeIndex === items.length - 1}
                            onClick={() => goTo(safeIndex + 1)}
                        >
                            <ChevronRightIcon aria-hidden />
                        </button>
                    )}
                </div>

                {item.caption && <div className="mj_MediaViewer_caption">{item.caption}</div>}

                {items.length > 1 && (
                    <ThumbStrip
                        client={client}
                        items={items}
                        activeIndex={safeIndex}
                        onSelect={goTo}
                        label={stripLabel}
                    />
                )}

                <div ref={liveRef} className="mj_MediaViewer_live" aria-live="polite" aria-atomic="true" />
            </div>
        </div>
    );
}

// Download always goes through the cached blob: URL, never a same-origin /media/:id href
// (guardrail). Rendered in the header so every type — including download-only — can save.
function DownloadLink({ client, item }: { client: MediaUrlSource; item: MediaItem }): React.ReactElement | null {
    const { url, loading, expired } = useObjectUrl(client, item.mediaId);
    // Nothing to download once the server has reaped the blob.
    if (expired) return null;
    if (!url) {
        return (
            <button
                type="button"
                className="mj_Btn mj_MediaViewer_download"
                disabled
                aria-label="Preparing download"
                title="Download"
            >
                <DownloadIcon aria-hidden />
                <span>{loading ? "Preparing…" : "Download"}</span>
            </button>
        );
    }
    return (
        <a
            className="mj_Btn mj_MediaViewer_download"
            href={url}
            download={item.filename || "attachment"}
            aria-label={`Download ${item.filename || "attachment"}`}
            title="Download"
        >
            <DownloadIcon aria-hidden />
            <span>Download</span>
        </a>
    );
}
