/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type React from "react";

import { PortraitFace } from "./people-portrait";

/** A row of the timeline, in the markup every chat's rows have. */
export function Row({
    kind = "mj_EventTile_lastInSection",
    self = false,
    seq,
    before,
    time,
    children,
    after,
}: {
    kind?: string;
    self?: boolean;
    seq?: number;
    before?: React.ReactNode;
    time?: React.ReactNode;
    children: React.ReactNode;
    after?: React.ReactNode;
}) {
    return (
        <li className={`mj_EventTile ${kind}`} data-layout="bubble" data-self={self} data-event-id={seq}>
            {before}
            <div className="mj_EventTile_line">
                {time}
                <div className="mj_TextBody mj_EventTile_content">
                    <div className="markdown-body">{children}</div>
                </div>
            </div>
            {after}
        </li>
    );
}

/** The line over a message in a people chat: who wrote it, what goes with the name, and when. */
export function NameLine({
    name,
    agent,
    children,
    time,
}: {
    name: string;
    agent?: boolean;
    children?: React.ReactNode;
    time: React.ReactNode;
}) {
    return (
        <span className="mj_SenderName">
            <span className="mn_SenderInitial" aria-hidden="true">
                <PortraitFace name={name} agent={agent} />
            </span>
            <span className="mj_SenderName_displayName" dir="auto">
                {name}
            </span>
            {children}
            {time}
        </span>
    );
}
