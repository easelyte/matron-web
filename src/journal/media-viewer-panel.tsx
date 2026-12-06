/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The media viewer's overlay (see ./media-viewer for the decision table and the shared model).
// Its own chunk: it loads the first time a viewer opens.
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
    type MediaItem,
    type MediaRenderKind,
    mediaTypeLabel,
    useObjectUrl,
    useRenderableObjectUrl,
} from "./media-viewer";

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

/** Touch taps must not wait for WebKit's compatibility click/double-tap recognition.
 * Activate a single stationary touch on release, cancel its synthetic mouse events, and
 * leave ordinary clicks (mouse, keyboard and assistive technology) alone.
 */
function ZoomButton({
    label,
    activate,
    children,
}: {
    label: string;
    activate: () => void;
    children: React.ReactNode;
}): React.ReactElement {
    const start = useRef<{ id: number; x: number; y: number } | null>(null);
    const isTap = (touch: React.Touch): boolean => {
        const origin = start.current;
        return (
            origin !== null &&
            touch.identifier === origin.id &&
            Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) <= 10
        );
    };
    return (
        <button
            type="button"
            className="mj_MediaViewer_zoomBtn"
            aria-label={label}
            onClick={activate}
            onTouchStart={(event) => {
                const touch = event.touches[0];
                start.current =
                    event.touches.length === 1 ? { id: touch.identifier, x: touch.clientX, y: touch.clientY } : null;
            }}
            onTouchMove={(event) => {
                if (event.touches.length !== 1 || !isTap(event.touches[0])) start.current = null;
            }}
            onTouchCancel={() => {
                start.current = null;
            }}
            onTouchEnd={(event) => {
                const tap =
                    event.touches.length === 0 && event.changedTouches.length === 1 && isTap(event.changedTouches[0]);
                start.current = null;
                // If the browser cannot cancel the click, let onClick handle it instead.
                if (!tap || !event.cancelable) return;
                event.preventDefault();
                activate();
            }}
        >
            {children}
        </button>
    );
}

function ZoomControls({ api, percent }: { api: ZoomApi; percent: number }): React.ReactElement {
    return (
        <div className="mj_MediaViewer_zoom" role="group" aria-label="Zoom controls">
            <ZoomButton label="Zoom out" activate={api.zoomOut}>
                <ZoomOutIcon aria-hidden />
            </ZoomButton>
            <span className="mj_MediaViewer_zoomPct" aria-live="off">
                {percent}%
            </span>
            <ZoomButton label="Zoom in" activate={api.zoomIn}>
                <ZoomInIcon aria-hidden />
            </ZoomButton>
            <span className="mj_MediaViewer_zoomSep" aria-hidden />
            <ZoomButton label="Toggle fit and 100%" activate={api.toggleFit}>
                <FitIcon aria-hidden />
            </ZoomButton>
            <ZoomButton label="Reset zoom" activate={api.reset}>
                <ResetIcon aria-hidden />
            </ZoomButton>
        </div>
    );
}

// ---------------------------------------------------------------------------------------
// Per-type bodies.
// ---------------------------------------------------------------------------------------

interface BodyProps {
    client: MatronJournalClient;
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
    const imgRef = useRef<HTMLImageElement>(null);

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
                    ref={imgRef}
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
    const size = formatMediaSize(item.size);
    return (
        <div className="mj_MediaViewer_body mj_MediaViewer_center">
            <div className="mj_MediaViewer_downloadCard mj_MediaViewer_audioCard">
                <AudioFileIcon className="mj_MediaViewer_downloadGlyph" aria-hidden />
                <span className="mj_MediaViewer_downloadName" title={item.filename}>
                    {item.filename || "Audio"}
                </span>
                <span className="mj_MediaViewer_downloadMeta">
                    {[mediaTypeLabel(item), size].filter(Boolean).join(" · ")}
                </span>
                {!url || loading ? (
                    <span className="mj_MediaViewer_note">Loading audio…</span>
                ) : (
                    // eslint-disable-next-line jsx-a11y/media-has-caption
                    <audio
                        className="mj_MediaViewer_audio"
                        src={url}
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
    const size = formatMediaSize(item.size);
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
                <span className="mj_MediaViewer_downloadMeta">
                    {[mediaTypeLabel(item), size].filter(Boolean).join(" · ")}
                </span>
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
        const api: PageApi = {
            nextPage: () => {
                let advanced = false;
                setPage((current) => {
                    if (current < numPages) {
                        advanced = true;
                        return current + 1;
                    }
                    return current;
                });
                return advanced;
            },
            prevPage: () => {
                let advanced = false;
                setPage((current) => {
                    if (current > 1) {
                        advanced = true;
                        return current - 1;
                    }
                    return current;
                });
                return advanced;
            },
        };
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
    if (urlError || renderError) {
        if (chatsSkin) return <chatsSkin.EmptyState icon="file">Couldn't show this PDF</chatsSkin.EmptyState>;
        return <MediaFailure onRetry={retry}>{urlError ?? renderError}</MediaFailure>;
    }

    return (
        <div className="mj_MediaViewer_body mj_MediaViewer_pdf">
            {numPages > 1 && (
                <div className="mj_MediaViewer_pageRail" role="group" aria-label="PDF pages">
                    {Array.from({ length: numPages }, (_unused, index) => index + 1).map((pageNumber) => (
                        <button
                            key={pageNumber}
                            type="button"
                            className="mj_MediaViewer_pageThumb"
                            aria-label={`Page ${pageNumber}`}
                            aria-current={pageNumber === page ? "true" : undefined}
                            onClick={() => setPage(pageNumber)}
                        >
                            {pageNumber}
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
    if (item.kind === "pdf") return <PdfFileIcon className={className} aria-hidden />;
    if (item.kind === "video") return <VideoFileIcon className={className} aria-hidden />;
    if (item.kind === "audio") return <AudioFileIcon className={className} aria-hidden />;
    return <FileIcon className={className} aria-hidden />;
}

// useRenderableObjectUrl, not the raw blob: an SVG's fetched bytes carry no image type, and it
// paints from a data: URL just as the full-size view does.
function LoadedThumbImage({ client, item }: { client: MatronJournalClient; item: MediaItem }): React.ReactElement {
    const { url } = useRenderableObjectUrl(client, item);
    return url ? <img className="mj_MediaViewer_thumbImg" src={url} alt="" /> : <FileIcon aria-hidden />;
}

// The journal serves no thumbnail variant — a thumb paints the full-resolution blob. Fetch it
// only once the tile has actually scrolled into view, or opening the viewer in an image-heavy
// conversation downloads every blob in the strip up front just to draw 38px tiles.
function ThumbImage({ client, item }: { client: MatronJournalClient; item: MediaItem }): React.ReactElement {
    const holderRef = useRef<HTMLSpanElement>(null);
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        const holder = holderRef.current;
        if (!holder) return undefined;
        if (typeof IntersectionObserver === "undefined") {
            setVisible(true); // jsdom / ancient engines — degrade to eager
            return undefined;
        }
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
                setVisible(true);
                observer.disconnect();
            }
        });
        observer.observe(holder);
        return () => observer.disconnect();
    }, []);
    return (
        <span ref={holderRef} className="mj_MediaViewer_thumbHolder">
            {visible ? <LoadedThumbImage client={client} item={item} /> : <FileIcon aria-hidden />}
        </span>
    );
}

function ThumbStrip({
    client,
    items,
    activeIndex,
    onSelect,
}: {
    client: MatronJournalClient;
    items: MediaItem[];
    activeIndex: number;
    onSelect: (index: number) => void;
}): React.ReactElement {
    const stripRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        stripRef.current
            ?.querySelector<HTMLElement>(`[data-thumb-index="${activeIndex}"]`)
            ?.scrollIntoView({ block: "nearest", inline: "center" });
    }, [activeIndex]);
    return (
        <div className="mj_MediaViewer_thumbs" ref={stripRef} role="tablist" aria-label="Media in this conversation">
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
                        {showImage ? <ThumbImage client={client} item={item} /> : <ThumbGlyph item={item} />}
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
}: {
    client: MatronJournalClient;
    items: MediaItem[];
    initialMediaId: string;
    opener: HTMLElement | null;
    onClose: () => void;
}): React.ReactElement | null {
    const [index, setIndex] = useState(() => {
        const found = items.findIndex((item) => item.mediaId === initialMediaId);
        return found === -1 ? 0 : found;
    });
    const chatsSkin = useContext(ChatsLookContext);
    const cardRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const navigatingRef = useRef(false);
    const liveRef = useRef<HTMLDivElement>(null);
    const zoomApiRef = useRef<ZoomApi | null>(null);
    const pageApiRef = useRef<PageApi | null>(null);

    const safeIndex = Math.min(index, Math.max(0, items.length - 1));
    const item = items[safeIndex];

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
            setIndex(() => Math.min(items.length - 1, Math.max(0, next)));
        },
        [items.length],
    );

    // Focus the close button on open; restore focus to the opener on close.
    useEffect(() => {
        closeRef.current?.focus();
        return () => {
            if (!navigatingRef.current && opener?.isConnected) opener.focus();
        };
    }, [opener]);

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
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (
                    event.shiftKey &&
                    (document.activeElement === first || !cardRef.current?.contains(document.activeElement))
                ) {
                    event.preventDefault();
                    last.focus();
                } else if (
                    !event.shiftKey &&
                    (document.activeElement === last || !cardRef.current?.contains(document.activeElement))
                ) {
                    event.preventDefault();
                    first.focus();
                }
                return;
            }
            if (event.key === "ArrowRight") {
                event.preventDefault();
                if (pageApiRef.current?.nextPage()) return;
                goTo(safeIndex + 1);
            } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                if (pageApiRef.current?.prevPage()) return;
                goTo(safeIndex - 1);
            } else if (event.key === "+" || event.key === "=") {
                event.preventDefault();
                zoomApiRef.current?.zoomIn();
            } else if (event.key === "-" || event.key === "_") {
                event.preventDefault();
                zoomApiRef.current?.zoomOut();
            } else if (event.key === "f" || event.key === "F") {
                event.preventDefault();
                zoomApiRef.current?.toggleFit();
            }
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [goTo, safeIndex, onClose]);

    if (!item) return null;

    const label = item.caption || item.filename || "Media viewer";
    const size = formatMediaSize(item.size);
    const meta = [mediaTypeLabel(item), size].filter(Boolean).join(" · ");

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
        items.length > 1 ? <ThumbStrip client={client} items={items} activeIndex={safeIndex} onSelect={goTo} /> : null;
    const live = <div ref={liveRef} className="mj_MediaViewer_live" aria-live="polite" aria-atomic="true" />;

    // The new look: the file fills the pane on a sunken ground under one toolbar that carries the
    // file's name and type, the file-to-file stepper, Download and a round Close.
    if (chatsSkin) {
        const KindIcon = KIND_ICONS[item.kind];
        // "PNG · 1280 × 800 · 84 KiB", as the file viewer's toolbar reads.
        const kindWord = item.filename ? fileBadge(item.filename) : mediaTypeLabel(item);
        const dims = item.dims ? `${item.dims.width} × ${item.dims.height}` : undefined;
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
                        {!item.expired && <DownloadLink client={client} item={item} />}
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
                    {!item.expired && <DownloadLink client={client} item={item} />}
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
                    <ThumbStrip client={client} items={items} activeIndex={safeIndex} onSelect={goTo} />
                )}

                <div ref={liveRef} className="mj_MediaViewer_live" aria-live="polite" aria-atomic="true" />
            </div>
        </div>
    );
}

// Download always goes through the cached blob: URL, never a same-origin /media/:id href
// (guardrail). Rendered in the header so every type — including download-only — can save.
function DownloadLink({ client, item }: { client: MatronJournalClient; item: MediaItem }): React.ReactElement | null {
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
