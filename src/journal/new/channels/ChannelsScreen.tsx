/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { BellIcon, ChevronLeftIcon } from "../../icons";
import { channelTime, type ChannelRow } from "./model";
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
                        <span className="mn_ChMeta">
                            <span>Channel{row.source ? ` · ${row.source}` : ""}</span>
                            {row.tone === "fail" || row.tone === "warn" ? (
                                <span className="mn_ChTone" data-tone={row.tone}>
                                    {row.tone === "fail" ? "Failing" : "Warning"}
                                </span>
                            ) : null}
                        </span>
                        <span className="mn_ChSnippet" data-unread={row.unread > 0}>
                            {row.snippet}
                        </span>
                    </span>
                    <span className="mn_ChTrailing">
                        <span>{channelTime(row.at, now)}</span>
                        {row.unread > 0 ? (
                            <span className="mn_ChUnread" aria-label={`${row.unread} unread`}>
                                {row.unread}
                            </span>
                        ) : null}
                    </span>
                </button>
            ))}
            {rows.length === 0 ? (
                <p className="mn_ChNote">
                    No channels yet. Channels carry alerts and digests from your agents' scripts.
                </p>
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
    return (
        <div className="mn_ChHost" data-look="new" data-open={selectedId ? "detail" : "list"}>
            <div className="mn_Ch">
                <ChannelsList rows={rows} selectedId={selectedId} now={now} onOpen={onOpen} />
                <div className="mn_ChDetail">{detail ?? <p className="mn_ChEmpty">Pick a channel</p>}</div>
            </div>
        </div>
    );
}
