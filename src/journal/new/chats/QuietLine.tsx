/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useSyncExternalStore } from "react";
import { sessionStopState, stopSpawnedSession, subscribeSessionStops } from "../../coordinator-consent";
import { MissionNotice, MemoryNotice } from "../../tracker/cards";
import { coordinatorEventNotice } from "../../coordinator-notices";
import { type MatronJournalClient } from "../../client";
import { noticeText } from "../../turn-card";
import { asString, spawnOutcomeKind, spawnOutcomeSnippet, type JournalEvent } from "../../types";
import { unanswerableAgentRequestNotice } from "../../agent-chat";
import { quietNoticeFailure, quietSystemEvent, malformedAgentRequest, needsUser } from "./quiet-system";
import { foldedAsk, type AskAnswers } from "./quiet-cuts";
import { dateTimeFormat } from "../../date-format";
import { hasFailedNotice, systemNotice, type SystemNotice } from "../../system-notice";

import { plainNotice, runningLabel } from "./event-labels";

import { useActivityNow } from "./ChatScreen";

export function eventTime(ts: number) {
    return dateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ts);
}

export function RunningNotice({ event }: { event: JournalEvent }) {
    const now = useActivityNow();
    return runningLabel(event, now);
}

function repeat(event: JournalEvent, text: string): string {
    return text + (event.payload.quietRepeat ? ` ×${event.payload.quietRepeat}` : "");
}

import { hasSentReceipt } from "./screen-model";

/** New-look row chrome lives with the lazy skin, not the initial timeline bundle. */
export function eventRowDecoration(
    event: JournalEvent,
    client: MatronJournalClient,
    structuredOnly = false,
    quietMode = false,
) {
    const compactCard =
        event.type === "permission_request" &&
        ["agent_chat", "agent_spawn"].includes(asString(event.payload.kind)) &&
        !malformedAgentRequest(event);
    const notice = (!quietMode || !hasFailedNotice(event)) && systemNotice(event);
    const noticeRow = !!notice || quietSystemEvent(event, structuredOnly) || compactCard;
    const noticeTime =
        noticeRow && !compactCard && !notice ? <time className="mj_SystemRow_time">{eventTime(event.ts)}</time> : null;
    const receipt =
        !noticeRow &&
        hasSentReceipt(event, client.getSnapshot().session?.username, (id) => client.sentThisSession(id)) ? (
            <span className="mj_SendingLabel">Sent</span>
        ) : null;
    return { noticeRow, noticeTime, receipt };
}

function quietRow(
    event: JournalEvent,
    text: string,
    detail?: string,
    open?: () => void,
    extra?: React.ReactNode,
): React.ReactElement {
    // Quiet rows only: a notice the bridge marks recovered reads as routine, not as a failure.
    const failed = quietNoticeFailure(event, true);
    const label = repeat(event, plainNotice(text));
    const Tag = detail ? "details" : "div";
    const Head = detail ? "summary" : "span";
    return (
        <Tag
            className={"mj_QuietLine" + (detail ? " mj_SystemNotice" : "") + (failed ? " mj_QuietLine_failed" : "")}
            title={text}
            role={failed ? "alert" : undefined}
        >
            {failed && hasFailedNotice(event) && (
                <b className="mj_QuietLine_warningIcon" aria-hidden="true">
                    !
                </b>
            )}
            <Head>{detail ? <span className="mj_SystemNotice_summary">{label}</span> : label}</Head>
            {detail && <div className="mj_SystemNotice_body">{detail}</div>}
            {open && (
                <button type="button" className="mj_TextButton" onClick={open}>
                    Open
                </button>
            )}
            {extra}
        </Tag>
    );
}

/** Stop chat for a Coordinator-approved helper that is still running, as the full card offers it. */
function StopChatButton({ client, convoId }: { client: MatronJournalClient; convoId: string }) {
    const stop = useSyncExternalStore(subscribeSessionStops, () => sessionStopState(convoId));
    if (stop.kind === "sending") return <span>Stopping…</span>;
    if (stop.kind === "sent") return <span>Stop sent</span>;
    return (
        <>
            <button
                type="button"
                className="mj_TextButton"
                onClick={() => void stopSpawnedSession(convoId, (target) => client.sendMessage("/stop", target))}
            >
                Stop chat
            </button>
            {stop.kind === "failed" && <span role="alert">{stop.message}</span>}
        </>
    );
}

/** Quiet: an ask that needs nothing more from the person, folded to one line (see `foldedAsk`). */
export function quietFold(event: JournalEvent, client: MatronJournalClient, answers: AskAnswers) {
    const fold = foldedAsk(event, answers);
    if (!fold || fold.collapse) return undefined;
    const { roomId, stopConvoId } = fold;
    return quietRow(
        event,
        fold.text,
        undefined,
        roomId ? () => void client.selectConversation(roomId, { suppressNotFound: true }) : undefined,
        stopConvoId ? <StopChatButton client={client} convoId={stopConvoId} /> : undefined,
    );
}

/** Decorations for the shared expandable bridge notice. */
export function quietNoticePresentation(event: JournalEvent, notice: SystemNotice, quietMode: boolean) {
    const failed = quietNoticeFailure(event, true, quietMode);
    return {
        className:
            "mj_SystemNotice" +
            (failed ? " mj_QuietLine_failed" : "") +
            (event.payload.quietRunning ? " mj_QuietLine_running" : ""),
        icon: failed ? "!" : " ",
        content: event.payload.quietRunning ? <RunningNotice event={event} /> : undefined,
        time: eventTime(event.ts),
        summary: repeat(event, runningLabel(event) ?? plainNotice(notice.summary, notice.kind)),
    };
}

/** The new look adds mission detail and truncates long notice labels. */
function quietNoticeText(event: JournalEvent, text: string): React.ReactElement {
    if (event.type === "mission") {
        const payload = event.payload;
        const title = asString(payload.title).trim();
        if (payload.action === "updated" && title) text += ` · ${title}`;
        else if (payload.action === "left" && !text.includes(" given to ")) text = "Left " + text.toLowerCase();
    }
    return <span className="mj_QuietNotice_text">{repeat(event, plainNotice(text))}</span>;
}

export function quietLine(
    event: JournalEvent,
    client: MatronJournalClient,
    structuredOnly = false,
    quietMode = false,
): React.ReactElement | undefined {
    switch (event.type) {
        case "permission_request": {
            if (!malformedAgentRequest(event)) return undefined;
            const spawn = event.payload.kind === "agent_spawn";
            const text = spawn
                ? asString(event.payload.topic) || "New chat request"
                : unanswerableAgentRequestNotice(event.payload);
            return quietRow(event, text, asString(event.payload.task) || text);
        }
        case "mission":
            return <MissionNotice client={client} event={event} label={quietNoticeText} />;
        case "memory":
            return <MemoryNotice client={client} event={event} label={quietNoticeText} />;
        case "routine":
        case "coordinator":
        case "consent_decision": {
            const notice = coordinatorEventNotice(event);
            if (!notice) return undefined;
            return quietRow(event, notice.text, asString(event.payload.task));
        }
        case "spawn_outcome": {
            const room = asString(event.payload.room_id);
            return quietRow(
                event,
                noticeText(spawnOutcomeSnippet(event.payload)),
                undefined,
                room && spawnOutcomeKind(event.payload) === "started"
                    ? () => void client.selectConversation(room, { suppressNotFound: true })
                    : undefined,
            );
        }
        default:
            if (hasFailedNotice(event)) {
                if (!quietMode || needsUser(event, true)) return undefined;
                return quietRow(
                    event,
                    noticeText(asString(event.payload.body)) || systemNotice(event)?.summary || "Warning",
                );
            }
            if (structuredOnly && event.type === "text" && !quietSystemEvent(event, true)) return undefined;
            return !systemNotice(event) &&
                ((event.type === "text" && quietSystemEvent(event)) || quietNoticeFailure(event))
                ? quietRow(event, noticeText(asString(event.payload.body)) || event.type)
                : undefined;
    }
}
