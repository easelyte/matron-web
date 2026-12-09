/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { routineNotice } from "../../coordinator-notices";
import { parseConsentDecision } from "../../coordinator-consent";
import { agentChatAskId, parseAgentChatRequest } from "../../agent-chat";
import { sameTimelineSection, systemNotice } from "../../system-notice";
import {
    bridgeTextKind,
    eventToStep,
    isOperatorEvent,
    type Turn,
    type ThreadRow,
    threadRows,
    liveTurnOf,
} from "../../turn-assembly";
import { asString, spawnOutcomeKind, type JournalEvent } from "../../types";
import type { MatronJournalClient } from "../../client";
import { groupMediaRows, mediaMessage } from "./media-groups";
import { plainDuration, plainNotice, runningLabel, slowTool } from "./event-labels";
import { formatDuration, stepsOf } from "../../turn-grouping";
import { noticeText } from "../../turn-card";
import { messageAgentName } from "./screen-model";

const NON_SYSTEM_TYPES = new Set([
    "text",
    "prompt",
    "prompt_reply",
    "permission_request",
    "item",
    "milestone",
    "tool_output",
    "diff",
    "image",
    "file",
]);
const idleResume = /^Session was idle, auto-resuming[.!]?$/i;
export function malformedAgentRequest(event: JournalEvent): boolean {
    if (event.type !== "permission_request") return false;
    const p = event.payload;
    return p.kind === "agent_chat"
        ? !parseAgentChatRequest(p)
        : p.kind === "agent_spawn" && !(asString(p.request_id) && asString(p.task));
}

export function quietSystemEvent(event: JournalEvent): boolean {
    return (
        !NON_SYSTEM_TYPES.has(event.type) ||
        malformedAgentRequest(event) ||
        (event.type === "item" && ["commented", "reopened"].includes(asString(event.payload.action))) ||
        (event.type === "text" &&
            !isOperatorEvent(event) &&
            (systemNotice(event) !== null ||
                bridgeTextKind(asString(event.payload.body)) !== null ||
                idleResume.test(asString(event.payload.body).trim())))
    );
}

/** A standalone tagged failure has no outcome card to supply its error tone. */
export function quietNoticeFailure(event: JournalEvent): boolean {
    const body = asString(event.payload.body);
    if (bridgeTextKind(body) === "error" || ["error", "failure"].includes(event.type)) return true;
    if (event.type === "routine" && routineNotice(event.payload)?.glyph === "warning") return true;
    if (event.type === "spawn_outcome" && spawnOutcomeKind(event.payload) === "failed") return true;
    const notice = systemNotice(event);
    const kind = notice?.kind;
    return (
        kind === "error" ||
        kind === "failure" ||
        (!!kind &&
            /(?:^❌|\b(?:failed|failure|error|could not|cannot|not delivered|missed)\b)/i.test(
                body + " " + notice?.summary,
            ))
    );
}

/** Only remove a duplicate when its identity can be established from a visible card. */
export function quietTranscript(events: readonly JournalEvent[], quietCoordinator = false): JournalEvent[] {
    const keys = new Set<string>();
    const key = (e: JournalEvent, kind: string, value: unknown) => JSON.stringify([e.convo_id, kind, value]);
    const add = (e: JournalEvent, kind: string, value: unknown) => {
        if (value) keys.add(key(e, kind, value));
    };
    const has = (e: JournalEvent, kind: string, value: unknown) => keys.has(key(e, kind, value));
    for (const e of events) {
        const p = e.payload;
        if (
            e.type === "item" &&
            typeof p.num === "number" &&
            ["created", "closed"].includes(asString(p.action)) &&
            ["spawn", "chat"].includes(asString(p.consent))
        )
            add(e, "item", "#" + p.num);
        if (e.type !== "permission_request" && e.type !== "spawn_outcome") continue;
        const spawn = e.type === "spawn_outcome" || p.kind === "agent_spawn";
        const chat = parseAgentChatRequest(p);
        for (const kind of ["consent", spawn ? "spawn" : p.kind === "agent_chat" ? "invite" : ""]) {
            if (!kind) continue;
            for (const field of ["request_id", "room_id"]) add(e, kind + field, asString(p[field]));
        }
        if (e.type === "spawn_outcome") add(e, "spawnbody", p.request_id);
        else {
            if (spawn && !malformedAgentRequest(e)) add(e, "spawnask", p.request_id);
            if (chat) add(e, "chatask", agentChatAskId(chat));
            if (p.kind === "agent_chat" && p.from_name && p.topic) add(e, "invitebody", [p.from_name, p.topic]);
        }
    }
    const transcript = events.filter((e) => {
        const p = e.payload;
        if (e.type === "spawn_outcome") return !has(e, "spawnask", p.request_id);
        if (e.type === "consent_decision") {
            const d = parseConsentDecision(p);
            return !d || !has(e, d.kind + "ask", d.askId);
        }
        const notice = systemNotice(e);
        if (!notice || isOperatorEvent(e) || quietNoticeFailure(e)) return true;
        const body = asString(p.body),
            kind = notice.kind;
        if (/https?:\/\/|\]\(/.test(body)) return true;
        if (has(e, kind + "request_id", p.request_id) || has(e, kind + "room_id", p.room_id)) return false;
        if (kind === "consent") return !notice.summary.split(" · ").some((n) => has(e, "item", n));
        if (kind === "spawn") return !has(e, "spawnbody", /Spawn (.+?):/.exec(body)?.[1]);
        return kind !== "invite" || !has(e, "invitebody", /Agent "([^"]+)".*about "([^"]+)"/s.exec(body)?.slice(1));
    });
    return quietCoordinator
        ? transcript.filter(
              (event) =>
                  !quietSystemEvent(event) ||
                  event.type === "permission_request" ||
                  event.type === "spawn_outcome" ||
                  event.type === "item" ||
                  quietNoticeFailure(event),
          )
        : transcript;
}

/** Only delivery and resume failures carry an instruction to the user. Automatic
 * retries, muted chats, unexpected exits and failed scheduled tasks need no reply. */
export function needsUser(event: JournalEvent, failed = quietNoticeFailure(event)): boolean {
    if (!failed) return false;
    const body = noticeText(asString(event.payload.body));
    const summary = systemNotice(event)?.summary || "";
    const actionable = /try again|start a new session|(?:message|answer) not delivered/i;
    return actionable.test(plainNotice(body)) || actionable.test(plainNotice(summary));
}

/** A work card can introduce its author, but a card from another source cannot speak for the prose. */
function turnHeaderEvent(turn: Turn): JournalEvent | undefined {
    const first = turn.events[0];
    const message = turn.answer[0];
    return message &&
        first &&
        (first.sender !== message.sender || messageAgentName(first) !== messageAgentName(message))
        ? message
        : first;
}

/** Only actual messages advance the author run. Cards may introduce a run before
 * its first message (e.g. a steps card), but cannot interrupt an established run. */
export function authorRun() {
    let message: JournalEvent | undefined;
    let intro: JournalEvent | undefined;
    return (event?: JournalEvent, fallback = false): boolean => {
        if (!event) {
            message = intro = undefined;
            return false;
        }
        const own = isOperatorEvent(event);
        const notice =
            quietSystemEvent(event) ||
            (own && systemNotice(event) !== null) ||
            (event.type === "permission_request" &&
                ["agent_chat", "agent_spawn"].includes(asString(event.payload.kind)));
        const isMessage =
            (event.type === "text" || (own && ["image", "file"].includes(event.type))) &&
            !notice &&
            !eventToStep(event);
        if (isMessage) {
            const previous = intro ?? message;
            const continuation =
                !own &&
                !!previous &&
                !isOperatorEvent(previous) &&
                sameTimelineSection(previous, event) &&
                messageAgentName(previous) === messageAgentName(event);
            message = event;
            intro = undefined;
            return own ? fallback : continuation;
        }
        if (message && !isOperatorEvent(message)) return true;
        if (own || notice) return fallback;
        if (intro) return sameTimelineSection(intro, event);
        intro = event;
        return false;
    };
}

type SystemGroupRow = {
    key: string;
    kind: "systemGroup";
    events: JournalEvent[];
    live?: string;
    failed: number;
    ts: number;
};

export function groupSystemRows<
    T extends {
        key: string;
        kind: string;
        event?: JournalEvent;
        continuation?: boolean;
        lastInSection?: boolean;
        turn?: Turn;
        header?: JournalEvent | null;
    },
>(rows: readonly T[], events: readonly JournalEvent[], sessionRunning = false): (T | SystemGroupRow)[] {
    const result: (T | SystemGroupRow)[] = [];
    let liveSeq: number | undefined;
    if (sessionRunning) {
        for (let i = events.length - 1; i >= 0; i--) {
            const event = events[i];
            if (slowTool(event)) {
                liveSeq = event.seq;
                break;
            }
            if (isOperatorEvent(event) || event.type === "tool_output" || !quietSystemEvent(event)) break;
        }
    }
    const entries = new Map<string, JournalEvent>();
    let first: T | undefined,
        last: T,
        ts = 0,
        failed = 0,
        live: string | undefined;
    const flush = () => {
        if (!first) return;
        const events = [...entries.values()];
        if (events.length === 1 && !events[0].payload.quietRepeat) {
            result.push(last.event === events[0] ? last : { ...last, event: events[0] });
        } else result.push({ key: first.key + ":group", kind: "systemGroup", events, ts, failed, live });
        entries.clear();
        first = live = undefined;
        ts = failed = 0;
    };
    const continues = authorRun();
    const sameSection = (a?: JournalEvent, b?: JournalEvent): boolean =>
        !!a && !!b && sameTimelineSection(a, b) && !quietSystemEvent(a) && !quietSystemEvent(b);
    for (let index = 0; index < rows.length; index++) {
        let row = rows[index];
        if (row.kind === "turn" && row.turn) {
            const turn = row.turn;
            const steps = stepsOf(turn.items);
            if (
                steps.length &&
                !turn.answer.length &&
                !turn.breaks.length &&
                !turn.replies.length &&
                !turn.errors.length
            ) {
                const last = steps.at(-1)?.source as JournalEvent | undefined;
                if (last) {
                    const duration = plainDuration(formatDuration(turn.endTs - turn.startTs)).replace(/ 0 s$/, "");
                    const summary = `Ran ${steps.length} step${steps.length === 1 ? "" : "s"} · ${duration}`;
                    row = {
                        ...row,
                        kind: "event",
                        event: {
                            ...last,
                            type: "text",
                            payload: { body: summary, notice: { kind: "steps", summary } },
                        },
                    };
                }
            }
        }
        if (row.kind === "divider" || row.kind === "pending") continues();
        if (row.kind === "event" && row.event) {
            const continuation = continues(row.event, sameSection(rows[index - 1]?.event, row.event));
            const lastInSection = !sameSection(row.event, rows[index + 1]?.event);
            if (continuation !== row.continuation || lastInSection !== row.lastInSection)
                row = { ...row, continuation, lastInSection };
        } else if (row.kind === "turn" && row.turn) {
            const first = row.turn.answer[0] ?? row.turn.events[0];
            if (first) {
                const continuation = continues(first);
                const last = row.turn.answer.at(-1);
                if (last && last !== first) continues(last);
                row = { ...row, header: continuation ? null : turnHeaderEvent(row.turn) };
            }
        }
        const quiet = row.kind === "event" && row.event && quietSystemEvent(row.event);
        const failedEvent = quiet && quietNoticeFailure(row.event!);
        if (!quiet || !row.event || needsUser(row.event, !!failedEvent)) {
            flush();
            result.push(row);
            continue;
        }
        const event = row.event;
        if (event.seq === liveSeq) live = runningLabel(event);
        const notice = systemNotice(event);
        const running = slowTool(event);
        const rename = event.type === "mission" && event.payload.action === "updated";
        const identity = running
            ? "slow:" + running[1]
            : rename
              ? "rename:" + event.payload.num
              : event.type + ":" + (notice ? notice.kind + ":" + notice.summary : JSON.stringify(event.payload));
        const key = event.convo_id + ":" + identity;
        const previous = entries.get(key);
        entries.delete(key);
        entries.set(
            key,
            previous && !running && !rename
                ? {
                      ...event,
                      payload: { ...event.payload, quietRepeat: 1 + Number(previous.payload.quietRepeat ?? 1) },
                  }
                : event,
        );
        first ??= row;
        last = row;
        ts = Math.max(ts, event.ts);
        if (failedEvent) failed++;
    }
    flush();
    return result;
}

/** Compose the new look's two row folds without any work in the entry chunk. */
export function groupTimelineRows<T extends Parameters<typeof groupSystemRows>[0][number]>(
    rows: readonly T[],
    visible: readonly JournalEvent[],
    original: readonly JournalEvent[],
    client: MatronJournalClient,
    sessionRunning = false,
) {
    return groupMediaRows(groupSystemRows(rows, visible, sessionRunning), original, (id) => client.isMediaExpired(id));
}

/** Without a work card, render the original order rather than promoting all notices below
 * the agent reply. Work-bearing turns retain their existing expandable work and live state. */
export function systemThreadRows(turns: readonly Turn[], liveLastTurn: boolean): ThreadRow[] {
    const live = liveLastTurn ? liveTurnOf(turns) : undefined;
    return turns.flatMap((turn) => {
        if (
            turn === live ||
            turn.items.length ||
            turn.replies.length ||
            (!turn.notices.length && !turn.events.some(mediaMessage))
        )
            return threadRows([turn], { liveLastTurn: turn === live }).filter(
                // Item notices already have an ordered segment inside the agent turn.
                (row) => row.kind !== "notice" || row.event.type !== "item",
            );
        return [
            ...(turn.operator ? [{ kind: "operator" as const, event: turn.operator }] : []),
            ...turn.events.map((event) => ({ kind: "notice" as const, event })),
        ];
    });
}
