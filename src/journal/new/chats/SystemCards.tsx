/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useState, useRef, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../../client";
import { subagentStatus } from "../../subagent-card";
import { asString, type JournalEvent } from "../../types";
import { coordinatorEventNotice } from "../../coordinator-notices";
import { systemNotice } from "../../system-notice";
import { eventTime, RunningNotice } from "./QuietLine";

export function SystemCard({
    icon,
    title,
    where,
    status,
    task,
    actions,
    menuActions,
    children,
    spawn,
}: {
    icon: React.ReactNode;
    title: string;
    where?: string;
    status: string;
    task: React.ReactNode;
    actions?: React.ReactNode;
    menuActions?: React.ReactNode;
    children?: React.ReactNode;
    spawn?: boolean;
}): React.ReactElement {
    const [showTask, setShowTask] = useState(false);
    const menu = useRef<HTMLDetailsElement>(null);
    const toggle = (
        <button
            type="button"
            aria-expanded={showTask}
            onClick={() => {
                setShowTask((v) => !v);
                if (menu.current) menu.current.open = false;
            }}
        >
            {showTask ? "Hide details" : "Show details"}
        </button>
    );
    return (
        <article className={spawn ? "mj_SystemCard mj_SystemCard_spawn" : "mj_SystemCard"}>
            <div className="mj_SystemCard_top">
                <span aria-hidden="true" className="mj_SystemCard_icon">
                    {icon}
                </span>
                <div className="mj_SystemCard_desc">
                    <b>{title}</b>
                    {where && <span>{where}</span>}
                </div>
                <span className="mj_SystemCard_status">{status}</span>
                {!actions && (
                    <details className="mj_SystemCard_menu" ref={menu}>
                        <summary aria-label="More actions">⋯</summary>
                        <div>
                            {menuActions}
                            {toggle}
                        </div>
                    </details>
                )}
            </div>
            {actions && (
                <div className="mj_SystemCard_actions">
                    {toggle}
                    {actions}
                </div>
            )}
            {showTask && <div className="mj_SystemCard_task">{task}</div>}
            {children}
        </article>
    );
}

const noSubscribe = () => () => undefined;

/** The child's durable state can advance long after the spawn outcome was journaled. */
export function SpawnSystemCard({
    source,
    childId,
    menuActions,
    ...props
}: Omit<React.ComponentProps<typeof SystemCard>, "menuActions"> & {
    source?: Pick<MatronJournalClient, "subscribe" | "getSnapshot">;
    childId?: string;
    menuActions: (finished: boolean) => React.ReactNode;
}): React.ReactElement {
    const state = useSyncExternalStore(source?.subscribe ?? noSubscribe, () => {
        const child = childId && source?.getSnapshot().conversations.find((c) => c.id === childId);
        return child ? subagentStatus(child) : undefined;
    });
    const status =
        state === "done" ? "Done" : state === "stopped" ? "Stopped" : state === "failed" ? "Failed" : props.status;
    return (
        <SystemCard
            {...props}
            spawn
            status={status}
            menuActions={menuActions(state === "done" || state === "stopped" || state === "failed")}
        />
    );
}

export function SystemGroup({
    count,
    ts,
    live,
    failed = 0,
    children,
    expanded,
    noun = "update",
}: {
    count: number;
    ts: number;
    live?: JournalEvent;
    failed?: number;
    noun?: string;
    children: React.ReactNode;
    expanded?: boolean;
}): React.ReactElement {
    return (
        <li className="mj_SystemGroupRow">
            <details className="mj_SystemGroup" open={expanded || undefined}>
                <summary data-running={live ? "" : undefined}>
                    <span>
                        {count} {noun}
                        {count !== 1 && "s"}
                        {live && (
                            <>
                                {" "}
                                · <RunningNotice event={live} />
                            </>
                        )}
                        {!!failed && <span className="mj_QuietLine_failed"> · {failed} failed</span>}
                    </span>
                    <time>{eventTime(ts)}</time>
                </summary>
                <ol>{children}</ol>
            </details>
        </li>
    );
}

export function QuietFold({ events }: { events: JournalEvent[] }): React.ReactElement {
    return (
        <SystemGroup count={events.length} ts={events[0].ts} noun="background event">
            {events.map((event) => {
                const p = event.payload;
                const text =
                    systemNotice(event)?.summary ||
                    coordinatorEventNotice(event)?.text ||
                    asString(p.body) ||
                    asString(p.command) ||
                    asString(p.filename) ||
                    asString(p.display_path) ||
                    event.type.replaceAll("_", " ");
                return (
                    <li key={event.seq} className="mj_QuietFoldLine" data-event-id={event.seq}>
                        <span>{text.trim().split("\n", 1)[0].slice(0, 140)}</span>
                        <time>{eventTime(event.ts)}</time>
                    </li>
                );
            })}
        </SystemGroup>
    );
}
