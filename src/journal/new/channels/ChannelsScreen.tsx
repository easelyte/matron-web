/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { snippetText } from "../../plain-text";
import { ScreenEmpty } from "../primitives/ScreenEmpty";
import React, { useEffect, useRef } from "react";

import { BellIcon, ChevronLeftIcon } from "../../icons";
import { ListSplitDivider, useListSplit } from "../shell/ListSplit";
import { channelTime, type ChannelRow } from "./model";
import "../legacy-palette.pcss";
import "./channels.pcss";

function ChannelIcon(): React.ReactElement {
    return (
        <span className="mn_ChIcon" aria-hidden="true">
            <BellIcon />
        </span>
    );
}

export function ChannelsList({
    rows,
    selectedId,
    now,
    onOpen,
}: {
    rows: ChannelRow[];
    selectedId: string | null;
    now: number;
    onOpen(id: string): void;
}): React.ReactElement {
    return (
        <section className="mn_ChList" aria-label="Channels">
            <h1>Channels</h1>
            {rows.length > 0 && !selectedId ? (
                <div className="mn_ChPickStack">
                    <ScreenEmpty icon="convos">Pick a channel</ScreenEmpty>
                </div>
            ) : null}
            {rows.map((row) => (
                <button
                    key={row.id}
                    type="button"
                    className="mn_ChRow"
                    data-channel={row.id}
                    aria-current={row.id === selectedId ? "page" : undefined}
                    onClick={() => onOpen(row.id)}
                >
                    <ChannelIcon />
                    <span className="mn_ChBody">
                        <span className="mn_ChTitle">{row.title}</span>
                        {row.unread > 0 ? <span className="mj_SrOnly">, {row.unread} unread,</span> : null}
                        <span className="mn_ChMeta">
                            <span>Channel{row.source ? ` · ${row.source}` : ""}</span>
                            {row.tone === "fail" || row.tone === "warn" ? (
                                <span className="mn_ChTone" data-tone={row.tone}>
                                    {row.tone === "fail" ? "Failing" : "Warning"}
                                </span>
                            ) : null}
                        </span>
                        <span className="mn_ChSnippet" data-unread={row.unread > 0}>
                            {snippetText(row.snippet)}
                        </span>
                    </span>
                    <span className="mn_ChTrailing">
                        <span>{channelTime(row.at, now)}</span>
                        {row.unread > 0 ? (
                            <span className="mn_ChUnread" aria-hidden="true">
                                {row.unread}
                            </span>
                        ) : null}
                    </span>
                </button>
            ))}
            {rows.length === 0 ? (
                <ScreenEmpty icon="bell">No channels yet.</ScreenEmpty>
            ) : (
                <p className="mn_ChNote">Channels carry alerts and digests from your agents.</p>
            )}
        </section>
    );
}

/**
 * A channel's header (the prototype's channel view): back to the list where the list and the
 * channel stack, the channel's icon and name, its notification bell, then "Channel" and the box.
 */
export function ChannelHeader({
    row,
    onBack,
    bell,
}: {
    row: ChannelRow;
    onBack?: () => void;
    /** The conversation's notification control (ConvoNotifyBell), when the journal has one. */
    bell?: React.ReactNode;
}): React.ReactElement {
    return (
        <header className="mn_ChHeader">
            <div className="mn_ChHeaderTop">
                {onBack ? (
                    <button
                        type="button"
                        className="mn_ChControl mn_ChBack"
                        aria-label="Back to Channels"
                        onClick={onBack}
                    >
                        <ChevronLeftIcon aria-hidden="true" />
                    </button>
                ) : null}
                <ChannelIcon />
                <h1>{row.title}</h1>
                {bell}
            </div>
            <div className="mn_ChHeaderMeta">
                <span>Channel{row.source ? ` · ${row.source}` : ""}</span>
            </div>
        </header>
    );
}

/**
 * Where list and channel stack, opening a channel hides the row that had focus: focus moves to the
 * channel's heading (its header is a lazy chunk, so it gets a few frames to arrive). Back to the
 * list puts focus on the row of the channel just left. Side by side, focus stays where it is.
 */
function useStackedFocus(root: React.RefObject<HTMLDivElement | null>, selectedId: string | null): void {
    const previous = useRef(selectedId);
    useEffect(() => {
        const host = root.current;
        const left = previous.current;
        previous.current = selectedId;
        if (!host || left === selectedId) return undefined;
        if (!selectedId) {
            // Back: the control that had focus has gone with the channel (focus fell to the body).
            const active = document.activeElement;
            const lost = !active || active === document.body || !!active.closest(".mn_ChDetail");
            const row = [...host.querySelectorAll<HTMLElement>("[data-channel]")].find(
                (candidate) => candidate.dataset.channel === left,
            );
            if (left && row && lost) row.focus();
            return undefined;
        }
        // Side by side the list stays on screen, and with it the focused row.
        const list = host.querySelector<HTMLElement>(".mn_ChList");
        if (list && list.getClientRects().length > 0) return undefined;
        let frames = 0;
        let frame = 0;
        const tryFocus = (): void => {
            const heading = host.querySelector<HTMLElement>(".mn_ChDetail h1");
            if (heading) {
                if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
                heading.focus();
                return;
            }
            if (++frames < 30) frame = requestAnimationFrame(tryFocus);
        };
        tryFocus();
        return () => cancelAnimationFrame(frame);
    }, [root, selectedId]);
}

export function ChannelsScreen({
    rows,
    selectedId,
    now,
    onOpen,
    detail,
}: {
    rows: ChannelRow[];
    selectedId: string | null;
    now: number;
    onOpen(id: string): void;
    /** The open channel's chat view, or null. */
    detail: React.ReactNode;
}): React.ReactElement {
    const root = useRef<HTMLDivElement>(null);
    useStackedFocus(root, selectedId);
    const split = useListSplit(root, "matron-list-width.channels", 435, 279, 640, 0.45);
    return (
        <div ref={root} className="mn_ChHost" data-look="new" data-open={selectedId ? "detail" : "list"}>
            <div className="mn_Ch" style={{ "--mn-channels-list": `${split.width}px` } as React.CSSProperties}>
                <ChannelsList rows={rows} selectedId={selectedId} now={now} onOpen={onOpen} />
                <ListSplitDivider split={split} label="Resize channels list" />
                <div className="mn_ChDetail">{detail ?? <ScreenEmpty icon="convos">Pick a channel</ScreenEmpty>}</div>
            </div>
        </div>
    );
}
