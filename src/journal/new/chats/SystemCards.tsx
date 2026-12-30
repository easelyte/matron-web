/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useContext, useState, useRef, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../../client";
import { subagentStatus } from "../../subagent-card";
import {
    asNumber,
    asString,
    isObject,
    mediaFileName,
    spawnOutcomeKind,
    spawnOutcomeSnippet,
    type JournalEvent,
} from "../../types";
import { coordinatorEventNotice } from "../../coordinator-notices";
import { systemNotice } from "../../system-notice";
import { eventToStep } from "../../turn-assembly";
import { ChevronRightIcon } from "../../icons";
import { oneLine } from "../../tracker/format";
import { CardDetailsContext } from "../../tracker/card-detail";
import { parseComment } from "../../tracker/cards";
import { stepSentence } from "../../turn-grouping";
import { noticeText } from "../../turn-card";
import { plainNotice } from "./event-labels";
import { legacyHousekeepingNotice, quietSystemEvent } from "./quiet-system";
import { formatClockTime } from "../../date-format";
import { RunningNotice } from "./QuietLine";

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
                    <time>{formatClockTime(ts)}</time>
                </summary>
                <ol>{children}</ol>
            </details>
        </li>
    );
}

const foldCategories: Record<string, [string, string, string?]> = {
    routine: ["routine", "◷"],
    room_message: ["room message", "▣"],
    alert: ["alert", "⚑"],
    queue: ["queue notice", "◷"],
    spawn: ["session start", "↗"],
    consent: ["request", "◇"],
    consent_decision: ["request", "◇"],
    invite: ["request", "◇"],
};

function foldCategory(event: JournalEvent, structuredOnly: boolean): [string, string, string?] {
    if (event.type === "item") return ["item reply", "💬", "item replies"];
    const notice = systemNotice(event);
    if (notice) return Object.hasOwn(foldCategories, notice.kind) ? foldCategories[notice.kind] : ["notice", "·"];
    if (eventToStep(event, undefined, structuredOnly)) return ["tool run", "⚙"];
    if (["text", "image", "file"].includes(event.type) && !quietSystemEvent(event, structuredOnly))
        return ["reply", event.type === "file" ? "📎" : "💬", "replies"];
    return Object.hasOwn(foldCategories, event.type) ? foldCategories[event.type] : ["update", "·"];
}

function foldEntryText(event: JournalEvent, itemTitle?: string): { label: string; full: string } {
    const p = event.payload;
    const body = asString(p.body).trim();
    const entry = (lead: string, text = "", full = text) => ({
        label: text ? `${lead}: ${text}` : lead,
        full: full || lead,
    });
    const notice = systemNotice(event);
    if (notice) {
        // The shared notice parser caps the summary for its own rows. Keep the original here.
        const summary = isObject(p.notice) ? asString(p.notice.summary).trim() : notice.summary;
        const flat = summary.replace(/\s+/g, " ");
        const label = plainNotice(noticeText(flat) || flat, notice.kind);
        return { label, full: body || summary };
    }
    const coordinator = coordinatorEventNotice(event);
    if (coordinator) {
        return {
            label: plainNotice(coordinator.text),
            full: [coordinator.text, asString(p.task)].filter(Boolean).join("\n"),
        };
    }
    const step = eventToStep(event);
    if (step) {
        const label =
            step.status === "failed"
                ? "Tool run failed"
                : step.status === "stopped"
                  ? "Tool run stopped"
                  : stepSentence(step);
        return entry(
            label,
            asString(p.command),
            [
                asString(p.command) || asString(p.display_path) || asString(p.file_path),
                body || asString(p.diff) || asString(p.patch) || asString(p.snippet),
            ]
                .filter(Boolean)
                .join("\n"),
        );
    }
    switch (event.type) {
        case "item": {
            const comment = parseComment(p.comment);
            const num = asNumber(p.num);
            const title = asString(p.title).trim() || itemTitle?.trim();
            const text = [comment?.body, ...(comment?.attachmentNames ?? [])].filter(Boolean).join("\n");
            const label =
                [num > 0 ? `#${num}` : "", title].filter(Boolean).join(" ") ||
                (p.action === "closed" ? "Item closed" : "Item reply");
            return { label, full: text || label };
        }
        case "memory": {
            const action = p.action === "deleted" ? "deleted" : p.action === "saved" ? "saved" : "updated";
            return entry(`Memory ${action}`, asString(p.description).trim() || asString(p.name).trim());
        }
        case "image":
        case "file": {
            const name = mediaFileName(p);
            const caption = asString(p.caption).trim();
            return entry(
                event.type === "image" ? "Shared an image" : "Shared a file",
                caption || name,
                [name, caption].filter(Boolean).join("\n"),
            );
        }
        case "spawn_outcome": {
            const text =
                spawnOutcomeKind(p) === "failed"
                    ? "Could not start a helper session"
                    : plainNotice(noticeText(spawnOutcomeSnippet(p)));
            return entry(text, "", asString(p.reason) || asString(p.task));
        }
        case "permission_request":
            return entry(
                p.kind === "agent_spawn" ? "Request to start a helper" : "Request to start a chat",
                asString(p.topic),
                asString(p.task) || asString(p.topic),
            );
        case "prompt_reply":
            return entry("Answered a question", asString(p.choice) || asString(p.text) || body);
        case "text":
            if (!quietSystemEvent(event, true)) return { label: body || "Reply", full: body || "Reply" };
            return {
                label: plainNotice(noticeText(body.replace(/\s+/g, " "))) || "Background notice",
                full: body || "Background notice",
            };
        case "mission": {
            const action = asString(p.action);
            const verb = { created: "Started", closed: "Finished", joined: "Joined", left: "Left", updated: "Renamed" };
            return entry(
                `${Object.hasOwn(verb, action) ? verb[action as keyof typeof verb] : "Updated"} a project`,
                asString(p.title),
            );
        }
        default:
            return entry("Background update", body || asString(p.title) || asString(p.snippet));
    }
}

function subscribeViewportWidth(onChange: () => void): () => void {
    window.addEventListener("resize", onChange);
    return () => window.removeEventListener("resize", onChange);
}

function foldPreviewBudget(): number {
    // Leave room for the time, icon and row padding. The desktop chat lane caps the preview length.
    return Math.max(20, Math.min(120, Math.floor((window.innerWidth - 126) / 6)));
}

function foldPreview(text: string, budget: number): string {
    const line = oneLine(text);
    if (line.length <= budget) return line;
    // A space in the last position leaves room for the ellipsis.
    const boundary = line.slice(0, budget).lastIndexOf(" ");
    const preview = boundary < 0 ? "Background update" : line.slice(0, boundary).replace(/[:;,]$/, "");
    return `${preview}…`;
}

export function QuietFold({
    events,
    compact = true,
    onOpen,
    renderItem,
}: {
    events: JournalEvent[];
    compact?: boolean;
    onOpen?: (roomId: string) => void;
    renderItem?: (event: JournalEvent) => React.ReactNode;
}): React.ReactElement {
    const [open, setOpen] = useState(false);
    const [expandedEntries, setExpandedEntries] = useState<ReadonlySet<number>>(() => new Set());
    const cardDetails = useContext(CardDetailsContext);
    const budget = useSyncExternalStore(subscribeViewportWidth, foldPreviewBudget, () => 120);
    const counts = new Map<string, { count: number; plural: string }>();
    const rows = events.map((event) => {
        const [noun, glyph, plural = noun + "s"] = foldCategory(event, compact);
        const existing = counts.get(noun);
        if (existing) existing.count++;
        else counts.set(noun, { count: 1, plural });
        const p = event.payload;
        const memory =
            event.type === "memory" && p.quietDone === true
                ? oneLine(asString(p.description)) || asString(p.name).replace(/\s+/g, " ").trim()
                : undefined;
        const memoryText = memory ? `Memory saved: ${memory}` : "Memory saved";
        const text =
            memory !== undefined
                ? memoryText
                : systemNotice(event)?.summary ||
                  coordinatorEventNotice(event)?.text ||
                  asString(p.body) ||
                  asString(p.command) ||
                  asString(p.filename) ||
                  asString(p.display_path) ||
                  event.type.replaceAll("_", " ");
        const itemTitle = event.type === "item" ? cardDetails?.items.get(asNumber(p.num))?.item.title : undefined;
        const legacyHousekeeping = compact && legacyHousekeepingNotice(event);
        const entry = compact && !legacyHousekeeping ? foldEntryText(event, itemTitle) : undefined;
        const preview = legacyHousekeeping && glyph === "·" ? noticeText(text) || text : text;
        const expanded = expandedEntries.has(event.seq);
        const columns = (
            <>
                <time dateTime={new Date(event.ts).toISOString()}>{formatClockTime(event.ts)}</time>
                <span aria-hidden="true">{glyph}</span>
            </>
        );
        return (
            <li key={event.seq} className="mj_QuietFoldLine" data-event-id={event.seq}>
                {entry ? (
                    <>
                        <button
                            type="button"
                            className="mj_QuietFoldHead mj_QuietFoldEntry"
                            aria-expanded={expanded}
                            onClick={() =>
                                setExpandedEntries((previous) => {
                                    const next = new Set(previous);
                                    if (next.has(event.seq)) next.delete(event.seq);
                                    else next.add(event.seq);
                                    return next;
                                })
                            }
                        >
                            {columns}
                            <span className="mj_QuietFoldPreview">
                                {foldPreview(entry.label, budget) || "Background update"}
                            </span>
                        </button>
                        <div className="mj_QuietFoldEntry_body" hidden={!expanded}>
                            {expanded &&
                                (event.type === "item" && renderItem ? (
                                    open && renderItem(event)
                                ) : (
                                    <div className="mj_QuietFoldEntry_text">{entry.full}</div>
                                ))}
                        </div>
                    </>
                ) : (
                    <div className="mj_QuietFoldHead">
                        {columns}
                        {event.type === "item" ? (
                            open && renderItem?.(event)
                        ) : (
                            <span className="mj_QuietFoldPreview">
                                {preview.trim().split("\n", 1)[0].slice(0, 140)}
                            </span>
                        )}
                    </div>
                )}
                {onOpen && asString(p.quietOpen) && (
                    <button type="button" className="mj_TextButton" onClick={() => onOpen(asString(p.quietOpen))}>
                        Open
                    </button>
                )}
            </li>
        );
    });
    const breakdown = Array.from(counts, ([noun, { count, plural }]) => `${count} ${count === 1 ? noun : plural}`);
    const first = events[0];
    return (
        <li className="mj_QuietFoldRow">
            <details className="mj_SystemGroup mj_QuietFold" onToggle={(event) => setOpen(event.currentTarget.open)}>
                <summary title={breakdown.join(", ")}>
                    <ChevronRightIcon />
                    <span>
                        {events.length} background {events.length === 1 ? "event" : "events"}: {breakdown.join(", ")}
                    </span>
                    <time dateTime={new Date(first.ts).toISOString()}>{formatClockTime(first.ts)}</time>
                </summary>
                <ol>{rows}</ol>
            </details>
        </li>
    );
}
