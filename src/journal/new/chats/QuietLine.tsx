/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { MissionNotice, MemoryNotice } from "../../tracker/cards";
import { CoordinatorEventNotice } from "../../coordinator-notices";
import { FailedIcon, RefreshIcon } from "../../icons";
import { workerKind, type MatronJournalClient } from "../../client";
import { bridgeTextKind } from "../../turn-assembly";
import { noticeText } from "../../turn-card";
import { asNumber, asString, isObject, spawnOutcomeKind, spawnOutcomeSnippet, type JournalEvent } from "../../types";
import { unanswerableAgentRequestNotice } from "../../agent-chat";
import { quietNoticeFailure, quietSystemEvent, malformedAgentRequest } from "./quiet-system";
import { SystemCard } from "./SystemCards";
import { routineNotice } from "../../coordinator-notices";
import { formatClockTime } from "../../date-format";
import { isSystemNoticeEvent, systemNotice, type SystemNotice } from "../../system-notice";

import { hasSentReceipt } from "./screen-model";

/** New-look row chrome lives with the lazy skin, not the initial timeline bundle. */
export function eventRowDecoration(event: JournalEvent, client: MatronJournalClient) {
    const compactCard =
        event.type === "permission_request" && ["agent_chat", "agent_spawn"].includes(asString(event.payload.kind));
    const noticeRow = isSystemNoticeEvent(event) || quietSystemEvent(event) || compactCard;
    const noticeTime =
        noticeRow &&
        !compactCard &&
        !systemNotice(event) &&
        !(event.type === "routine" && event.payload.action === "fired" && !quietNoticeFailure(event)) ? (
            <time className="mj_SystemRow_time">{formatClockTime(event.ts)}</time>
        ) : null;
    const receipt =
        !noticeRow &&
        hasSentReceipt(event, client.getSnapshot().session?.username, (id) => client.sentThisSession(id)) ? (
            <span className="mj_SendingLabel">Sent</span>
        ) : null;
    return { noticeRow, noticeTime, receipt };
}

function hasQuietLine(event: JournalEvent): boolean {
    return event.type === "spawn_outcome" || (event.type === "text" && quietSystemEvent(event) && !systemNotice(event));
}

function QuietLine({ event, client }: { event: JournalEvent; client: MatronJournalClient }): React.ReactElement {
    const spawn = event.type === "spawn_outcome";
    const body = spawn ? spawnOutcomeSnippet(event.payload) : asString(event.payload.body);
    const kind = spawnOutcomeKind(event.payload);
    const failed = spawn ? kind === "failed" : bridgeTextKind(body) === "error";
    const roomId = asString(event.payload.room_id);
    const open =
        spawn && kind === "started" && roomId
            ? () => void client.selectConversation(roomId, { suppressNotFound: true })
            : undefined;
    const text =
        failed && !spawn
            ? body
                  .trim()
                  .replace(/^⚠️?\s*/u, "")
                  .replace(/^\[(.*)\]$/, "$1")
            : noticeText(body);
    const child =
        spawn &&
        client.getSnapshot().conversations.find((c) => c.id === (asString(event.payload.child_convo_id) || roomId));
    const title = child ? `${body} · Subagent · ${workerKind(child) ?? ""}` : body;
    return (
        <div
            className={`mj_QuietLine${failed ? " mj_QuietLine_failed" : ""}`}
            title={title}
            role={failed ? "alert" : undefined}
        >
            {failed ? <FailedIcon aria-hidden /> : <RefreshIcon aria-hidden />}
            <span>{text}</span>
            {open && (
                <button type="button" className="mj_TextButton" onClick={open}>
                    Open
                </button>
            )}
        </div>
    );
}

/** Decorations for the shared expandable bridge notice. */
export function quietNoticePresentation(event: JournalEvent, notice: SystemNotice) {
    return {
        className: quietNoticeFailure(event) ? "mj_SystemNotice mj_QuietLine_failed" : "mj_SystemNotice",
        icon: notice.kind === "restart" ? <RefreshIcon /> : notice.icon,
    };
}

/** The new look adds mission detail and truncates long notice labels. */
function quietNoticeText(event: JournalEvent, text: string): React.ReactElement {
    if (event.type === "mission") {
        const payload = event.payload;
        const title = asString(payload.title).trim();
        const handedTo = isObject(payload.handed_over) ? asString(payload.handed_over.to).trim() : "";
        if (payload.action === "updated" && title) text += ` · ${title}`;
        else if (payload.action === "left" && !handedTo) text = `Left mission #${asNumber(payload.num)}`;
    }
    return <span className="mj_QuietNotice_text">{text}</span>;
}

export function quietLine(event: JournalEvent, client: MatronJournalClient): React.ReactElement | undefined {
    switch (event.type) {
        case "permission_request": {
            if (!malformedAgentRequest(event)) return undefined;
            const spawn = event.payload.kind === "agent_spawn";
            const text = spawn
                ? asString(event.payload.topic) || "Agent spawn request"
                : unanswerableAgentRequestNotice(event.payload);
            return (
                <details className="mj_SystemNotice">
                    <summary>
                        <span aria-hidden="true" className="mj_SystemNotice_icon">
                            {spawn ? "↗" : "↔"}
                        </span>
                        <span className="mj_SystemNotice_summary">{text}</span>
                        <time className="mj_SystemNotice_time">{formatClockTime(event.ts)}</time>
                    </summary>
                    <div className="mj_SystemNotice_body">{asString(event.payload.task) || text}</div>
                </details>
            );
        }
        case "mission":
            return <MissionNotice client={client} event={event} label={quietNoticeText} />;
        case "memory":
            return <MemoryNotice client={client} event={event} label={quietNoticeText} />;
        case "routine": {
            if (event.payload.action !== "fired" || routineNotice(event.payload)?.glyph === "warning")
                return <CoordinatorEventNotice event={event} warningClass=" mj_QuietLine_failed" />;
            const p = event.payload;
            return (
                <SystemCard
                    icon="◷"
                    title={`Coordinator · ${asString(p.name)}`}
                    where={
                        asString(p.target_name) ||
                        client.getSnapshot().conversations.find((c) => c.id === event.convo_id)?.agent_device_name ||
                        undefined
                    }
                    status={p.outcome === "applied deferred" ? "Queued" : "Done"}
                    task={asString(p.task) || "Task text not recorded."}
                />
            );
        }
        case "coordinator":
        case "consent_decision":
            return <CoordinatorEventNotice event={event} warningClass=" mj_QuietLine_failed" />;
        default:
            return hasQuietLine(event) ? <QuietLine event={event} client={client} /> : undefined;
    }
}
