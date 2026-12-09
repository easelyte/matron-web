/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../../client";
import { CloseIcon } from "../../icons";
import { InboxTrayIcon } from "../shell/rail-icons";
import { JournalApiError, isTrackerNotFound } from "../../api";
import { ErrorView } from "../../error-view";
import { ItemDetail } from "../../tracker/ItemDetail";
import { DetailVariantContext } from "../../tracker/detail-variant";
import { RichTextContext } from "../../markdown";
import { usePersistedSplit } from "../../use-persisted-split";
import {
    clampWidth,
    filePreviewRoom,
    hostMinimum,
    opensDirectly,
    placePreview,
    PREVIEW_MIN,
    PREVIEW_MAX,
} from "./place";
import type { ClientState } from "../../types";
import "../for-you/item-detail.pcss";
import "./item-preview.pcss";

const ITEM_PREVIEW_DEFAULT = 470;

export function ItemPreviewPanel({
    client,
    num,
    opener,
    row,
    host,
    onClose,
}: {
    client: MatronJournalClient;
    num: number;
    opener: HTMLElement;
    row: HTMLElement | null;
    host: HTMLElement | null;
    onClose: () => void;
}): React.ReactElement {
    const revision = useSyncExternalStore(client.subscribe, () => client.trackerItemRevision(num));
    const [record, setRecord] = useState<NonNullable<ClientState["trackerItem"]>>();
    const [failure, setFailure] = useState<"none" | "network" | "server">();
    const [attempt, setAttempt] = useState(0);
    const [placement, setPlacement] = useState<{ mode: "sheet" | "over" | "squeeze"; width: number }>({
        mode: "over",
        width: ITEM_PREVIEW_DEFAULT,
    });
    const persisted = usePersistedSplit("matron-list-width.item-preview", ITEM_PREVIEW_DEFAULT, clampWidth, -1);
    const panel = useRef<HTMLElement>(null);
    const close = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        let live = true;
        const session = client.sessionGeneration;
        const current = (): boolean => live && client.sessionGeneration === session;
        const load = async (): Promise<void> => {
            try {
                const outcome = await client.trackerLinkInfo(null, num, true);
                if (!current()) return;
                if (outcome.status === "none") {
                    setRecord(undefined);
                    setFailure("none");
                    return;
                }
                if (outcome.status === "failed") {
                    setFailure(outcome.server ? "server" : "network");
                    return;
                }
                if (outcome.hit.kind !== "item") {
                    if (client.openNumberHit(outcome.hit, num)) onClose();
                    else setFailure("none");
                    return;
                }
                const detail = await client.readItem(outcome.hit.num ?? num);
                if (!current()) return;
                if (detail?.item.num === num) {
                    setRecord(detail);
                    setFailure(undefined);
                } else setFailure(detail ? "none" : "network");
            } catch (error) {
                if (!current()) return;
                if (isTrackerNotFound(error)) {
                    client.forgetTrackerLink(num);
                    setRecord(undefined);
                    setFailure("none");
                } else setFailure(error instanceof JournalApiError && error.status !== 0 ? "server" : "network");
            }
        };
        void load();
        return () => {
            live = false;
        };
    }, [client, num, revision, attempt, onClose]);
    useLayoutEffect(() => {
        if (!row || !host) return;
        const measure = (): void => {
            const next = opensDirectly()
                ? { mode: "sheet" as const, width: window.innerWidth }
                : placePreview({
                      windowWidth: window.innerWidth,
                      room: filePreviewRoom(row, host, panel.current),
                      hostMin: hostMinimum(host, false),
                      preferred: persisted.width,
                  });
            setPlacement((old) => (old.mode === next.mode && old.width === next.width ? old : next));
        };
        measure();
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
        observer?.observe(row);
        observer?.observe(host);
        window.addEventListener("resize", measure);
        return () => {
            observer?.disconnect();
            window.removeEventListener("resize", measure);
        };
    }, [row, host, persisted.width]);
    useEffect(() => {
        close.current?.focus({ preventScroll: true });
        return () => {
            if (document.activeElement === document.body) opener.focus({ preventScroll: true });
        };
    }, [opener]);
    const title = record?.item.title ?? `Item #${num}`;
    return (
        <>
            {placement.mode === "sheet" && (
                <div className="mn_ItemPreview_scrim" aria-hidden="true" onClick={onClose} />
            )}
            <aside
                ref={panel}
                data-look="new"
                className="mn_FilePreview mn_ItemPreview"
                data-mode={placement.mode}
                role={placement.mode === "sheet" ? "dialog" : undefined}
                aria-modal={placement.mode === "sheet" ? true : undefined}
                aria-label="Item preview"
                style={{ width: placement.width }}
                onKeyDown={(event) => {
                    if (event.key === "Escape" && !event.defaultPrevented) {
                        event.preventDefault();
                        event.stopPropagation();
                        onClose();
                    } else if (event.key === "Tab" && placement.mode === "sheet") {
                        const controls = [
                            ...event.currentTarget.querySelectorAll<HTMLElement>(
                                'button:not([disabled]), a[href], textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]',
                            ),
                        ].filter((el) => el.offsetParent !== null && el.tabIndex >= 0);
                        const first = controls[0];
                        const last = controls[controls.length - 1];
                        if (event.shiftKey && document.activeElement === first) {
                            event.preventDefault();
                            last?.focus({ preventScroll: true });
                        } else if (!event.shiftKey && document.activeElement === last) {
                            event.preventDefault();
                            first?.focus({ preventScroll: true });
                        }
                    }
                }}
            >
                {placement.mode !== "sheet" && (
                    <div
                        className="mn_FilePreview_grip"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize the item preview"
                        aria-valuemin={PREVIEW_MIN}
                        aria-valuemax={PREVIEW_MAX}
                        aria-valuenow={persisted.width}
                        tabIndex={0}
                        onKeyDown={(event) => {
                            const step = event.shiftKey ? 40 : 10;
                            if (event.key === "ArrowLeft") persisted.resize(persisted.width + step);
                            else if (event.key === "ArrowRight") persisted.resize(persisted.width - step);
                            else if (event.key === "Home") persisted.resize(PREVIEW_MAX);
                            else if (event.key === "End") persisted.resize(PREVIEW_MIN);
                            else return;
                            event.preventDefault();
                        }}
                        {...persisted.handle}
                    />
                )}
                <header className="mn_FilePreview_header">
                    <span className="mn_FilePreview_title">
                        <span className="mn_FilePreview_name" role="heading" aria-level={1}>
                            {title}
                        </span>
                    </span>
                    {record && (
                        <button
                            type="button"
                            className="mn_FilePreview_open"
                            aria-label="Open in For you"
                            onClick={() => {
                                onClose();
                                client.openTrackerItem(num);
                            }}
                        >
                            <span>Open in For you ↗</span>
                            <InboxTrayIcon aria-hidden="true" />
                        </button>
                    )}
                    <button
                        ref={close}
                        type="button"
                        className="mn_FilePreview_close"
                        aria-label="Close item preview"
                        onClick={onClose}
                    >
                        <CloseIcon aria-hidden="true" />
                    </button>
                </header>
                <div className="mn_ItemPreview_body">
                    {record ? (
                        <section className="mn_FyDetail" aria-label="Item">
                            <DetailVariantContext.Provider value="new">
                                <RichTextContext.Provider value>
                                    {failure && (
                                        <div className="mj_TrackerStaleNotice" role="status">
                                            Couldn't refresh this item.{" "}
                                            <button
                                                className="mj_TrackerTextButton"
                                                type="button"
                                                onClick={() => setAttempt((n) => n + 1)}
                                            >
                                                Try again
                                            </button>
                                        </div>
                                    )}
                                    <ItemDetail
                                        item={record.item}
                                        comments={record.comments}
                                        client={client}
                                        onBack={onClose}
                                        inPreview
                                    />
                                </RichTextContext.Provider>
                            </DetailVariantContext.Provider>
                        </section>
                    ) : failure === "none" ? (
                        <div className="mn_ErrorInline" data-look="new">
                            <div className="mn_ErrorContent" role="alert">
                                <strong>Not found</strong>
                                <span>#{num} isn't an item, mission or project you can see.</span>
                            </div>
                        </div>
                    ) : failure ? (
                        <ErrorView connection={failure === "network"} retry={() => setAttempt((n) => n + 1)} />
                    ) : (
                        <div role="status">Loading…</div>
                    )}
                </div>
            </aside>
        </>
    );
}
