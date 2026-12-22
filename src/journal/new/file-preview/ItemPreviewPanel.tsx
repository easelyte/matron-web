/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../../client";
import { CloseIcon } from "../../icons";
import { InboxTrayIcon } from "../shell/rail-icons";
import { ErrorView } from "../../error-view";
import { ItemDetail } from "../../tracker/ItemDetail";
import { DetailVariantContext } from "../../tracker/detail-variant";
import { RichTextContext } from "../../markdown";
import { filePreviewRoom, focusAfterPanel, hostMinimum, opensDirectly, placePreview } from "./place";
import { SIDE_PANEL_MAX, SIDE_PANEL_MIN, sidePanelMemory } from "../side-panel/side-panel";
import { useSidePanelEscape, useSidePanelWidth } from "../side-panel/use-side-panel";
import type { ClientState } from "../../types";
import "../composer.pcss";
import "../for-you/item-detail.pcss";
import "./item-preview.pcss";

export function ItemPreviewPanel({
    client,
    num,
    opener,
    row,
    host,
    onClose,
    signal,
    hidden = false,
    convoId,
}: {
    client: MatronJournalClient;
    num: number;
    opener: HTMLElement;
    row: HTMLElement | null;
    host: HTMLElement | null;
    onClose: () => void;
    signal?: AbortSignal;
    hidden?: boolean;
    /** The chat it sits beside, whose panel width it uses (side-panel.ts). */
    convoId?: string;
}): React.ReactElement {
    const revision = useSyncExternalStore(client.subscribe, () => client.trackerItemRevision(num));
    const passkeyState = useSyncExternalStore(client.subscribe, client.getSnapshot);
    const [record, setRecord] = useState<NonNullable<ClientState["trackerItem"]>>();
    const [failure, setFailure] = useState<"none" | "network" | "server">();
    const [attempt, setAttempt] = useState(0);
    const [placement, setPlacement] = useState<{ mode: "sheet" | "over" | "squeeze"; width: number }>(() => ({
        mode: "over",
        width: sidePanelMemory.width(convoId),
    }));
    // The widest the room allows now: the separator reads, moves and saves within it.
    const [reach, setReach] = useState(SIDE_PANEL_MAX);
    const persisted = useSidePanelWidth(convoId, reach);
    // Hidden under a file opened from it, the file preview takes Esc first.
    useSidePanelEscape(onClose, !hidden);
    const panel = useRef<HTMLElement>(null);
    const close = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        let live = true;
        const session = client.sessionGeneration;
        const current = (): boolean => live && client.sessionGeneration === session && !signal?.aborted;
        const load = async (): Promise<void> => {
            const outcome = await client.resolveLinkedItem(num, current, signal);
            if (!current()) return;
            if (outcome.status === "item") {
                setRecord(outcome.detail);
                setFailure(undefined);
            } else if (outcome.status === "failed") {
                setFailure(outcome.server ? "server" : "network");
            } else if (outcome.status === "found" && client.openNumberHit(outcome.hit, num)) {
                onClose();
            } else {
                setRecord(undefined);
                setFailure("none");
            }
        };
        void load();
        return () => {
            live = false;
        };
    }, [client, num, revision, attempt, onClose, signal]);
    useLayoutEffect(() => {
        if (!row || !host) return;
        const measure = (): void => {
            const space = {
                windowWidth: window.innerWidth,
                room: filePreviewRoom(row, host, panel.current),
                hostMin: hostMinimum(host, false),
            };
            const next = opensDirectly()
                ? { mode: "sheet" as const, width: window.innerWidth }
                : placePreview({ ...space, preferred: persisted.preferred });
            if (!opensDirectly()) setReach(placePreview({ ...space, preferred: SIDE_PANEL_MAX }).width);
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
    }, [row, host, persisted.preferred]);
    useEffect(() => {
        close.current?.focus({ preventScroll: true });
        return () => {
            if (!document.activeElement || document.activeElement === document.body)
                focusAfterPanel(opener !== host ? opener : null, host);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [opener]);
    const title = record?.item.title ?? `Item #${num}`;
    return (
        <>
            {!hidden && placement.mode === "sheet" && (
                <div data-look="new" className="mn_ItemPreview_scrim" aria-hidden="true" onClick={onClose} />
            )}
            <aside
                ref={panel}
                data-look="new"
                className="mn_FilePreview mn_ItemPreview"
                data-mode={hidden ? undefined : placement.mode}
                role={!hidden && placement.mode === "sheet" ? "dialog" : undefined}
                aria-modal={!hidden && placement.mode === "sheet" ? true : undefined}
                aria-label="Item preview"
                data-side-panel=""
                style={{ width: placement.width, display: hidden ? "none" : undefined }}
                onKeyDown={(event) => {
                    if (event.key === "Tab" && placement.mode === "sheet") {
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
                        aria-valuemin={SIDE_PANEL_MIN}
                        aria-valuemax={Math.max(SIDE_PANEL_MIN, reach)}
                        aria-valuenow={persisted.width}
                        tabIndex={0}
                        onKeyDown={persisted.onKeyDown}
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
                                        passkey={passkeyState.passkey}
                                        passkeyRefusedItems={passkeyState.passkeyRefusedItems}
                                        passkeyBusy={passkeyState.passkeyBusy === true}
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
