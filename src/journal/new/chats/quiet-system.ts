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
import { asString, type JournalEvent } from "../../types";
import type { MatronJournalClient } from "../../client";
import { groupMediaRows, mediaMessage } from "./media-groups";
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
const idleResume = /^(?:⏳\s*)?Session was idle, auto-resuming[.!]?$/i;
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
    const kind = systemNotice(event)?.kind;
    return (
        kind === "error" ||
        kind === "failure" ||
        (!!kind &&
            /(?:^❌|\b(?:failed|failure|error|could not|cannot|not delivered|missed)\b)/i.test(
                body + " " + systemNotice(event)?.summary,
            ))
    );
}

/** Only remove a duplicate when its identity can be established from a visible card. */
export function quietTranscript(events: readonly JournalEvent[], quietCoordinator = false): JournalEvent[] {
    const cards = events.filter(
        (e) =>
            e.type === "permission_request" ||
            e.type === "spawn_outcome" ||
            (e.type === "item" &&
                (e.payload.action === "created" || e.payload.action === "closed") &&
                (e.payload.consent === "spawn" || e.payload.consent === "chat")),
    );
    const renames = new Map<string, number>();
    const slow = new Map<string, number>();
    const slowKeys = new Map<number, string>();
    let turn = 0;
    const routineTasks = new Map<number, JournalEvent>();
    const consumedRoutineTasks = new Set<number>();
    const routineFires = new Map<string, JournalEvent>();
    const routineNudges = new Map<string, JournalEvent>();
    const pairRoutine = (fire: JournalEvent, nudge: JournalEvent): void => {
        // Only pair the two records of the same delivery, not a different fire of this routine.
        if (
            routineTasks.has(fire.seq) ||
            consumedRoutineTasks.has(nudge.seq) ||
            Math.abs(fire.ts - nudge.ts) > 60_000 ||
            quietNoticeFailure(nudge) ||
            quietNoticeFailure(fire) ||
            /https?:\/\/|\]\(/.test(asString(nudge.payload.body))
        )
            return;
        routineTasks.set(fire.seq, nudge);
        consumedRoutineTasks.add(nudge.seq);
    };
    const spawnRequests = new Set<string>();
    const chatRequests = new Set<string>();
    for (const event of events) {
        const p = event.payload;
        if (event.type === "routine" && p.action === "fired" && typeof p.name === "string") {
            const key = event.convo_id + ":" + p.name;
            routineFires.set(key, event);
            const nudge = routineNudges.get(key);
            if (nudge) pairRoutine(event, nudge);
        }
        const notice = systemNotice(event);
        const routine = notice?.kind === "routine" && /^Routine ([^:]+):/.exec(notice.summary);
        if (routine) {
            const key = event.convo_id + ":" + routine[1];
            routineNudges.set(key, event);
            const fire = routineFires.get(key);
            if (fire) pairRoutine(fire, event);
        }
        if (event.type === "permission_request") {
            if (p.kind === "agent_spawn" && !malformedAgentRequest(event)) spawnRequests.add(asString(p.request_id));
            const chat = parseAgentChatRequest(p);
            if (chat) chatRequests.add(agentChatAskId(chat));
        }
        if (event.type === "mission" && p.action === "updated" && typeof p.num === "number")
            renames.set(event.convo_id + ":" + p.num, event.seq);
        if (
            isOperatorEvent(event) ||
            event.type === "tool_output" ||
            (event.type === "text" && !quietSystemEvent(event))
        )
            turn++;
        const warning = slowWarning(event);
        if (warning) {
            const key = event.convo_id + ":" + turn + ":" + warning.tool;
            slow.set(key, event.seq);
            slowKeys.set(event.seq, key);
        }
    }
    const transcript = events
        .filter((event) => {
            const p = event.payload;
            if (
                event.type === "mission" &&
                p.action === "updated" &&
                typeof p.num === "number" &&
                renames.get(event.convo_id + ":" + p.num) !== event.seq
            )
                return false;
            if (
                event.type === "routine" &&
                p.action === "fired" &&
                p.name === "session-health" &&
                !quietNoticeFailure(event)
            )
                return false;
            if (consumedRoutineTasks.has(event.seq)) return false;
            const key = slowKeys.get(event.seq);
            if (key && slow.get(key) !== event.seq) return false;
            if (event.type === "spawn_outcome" && spawnRequests.has(asString(p.request_id))) return false;
            if (event.type === "consent_decision") {
                const decision = parseConsentDecision(p);
                if (decision && (decision.kind === "spawn" ? spawnRequests : chatRequests).has(decision.askId))
                    return false;
            }
            if (event.type !== "text" || isOperatorEvent(event)) return true;
            const notice = systemNotice(event);
            const body = asString(p.body);
            if (
                /^(?:[⚡📬]\s*)?Sending \d+ queued messages?:/u.test(body.trim()) &&
                (!notice || notice.kind === "queue")
            )
                return false;
            if (
                (notice || bridgeTextKind(body) || idleResume.test(body.trim())) &&
                !quietNoticeFailure(event) &&
                /(?:Session was idle|auto-resum(?:e|ing)|Routine session-health)/i.test(notice?.summary || body)
            )
                return false;
            if (
                !notice ||
                quietNoticeFailure(event) ||
                /https?:\/\/|\]\(/.test(body) ||
                !["spawn", "invite", "consent"].includes(notice.kind)
            )
                return true;
            return !cards.some((card) => {
                if (card.convo_id !== event.convo_id) return false;
                const c = card.payload;
                const spawn = card.type === "spawn_outcome" || c.kind === "agent_spawn";
                const chat = c.kind === "agent_chat";
                if ((notice.kind === "spawn" && !spawn) || (notice.kind === "invite" && !chat)) return false;
                if (card.type === "item") {
                    return (
                        notice.kind === "consent" &&
                        typeof c.num === "number" &&
                        notice.summary.split(" · ").includes(`#${c.num}`)
                    );
                }
                if (notice.kind === "consent" && card.type === "permission_request") {
                    const from = asString(c.from_name);
                    const task = asString(c.task);
                    const topic = asString(c.topic);
                    const [heading, subject] = notice.summary.split(" · ");
                    if (
                        spawn &&
                        from &&
                        task &&
                        c.target_name &&
                        heading === `${from} → spawn on ${c.target_name}` &&
                        subject === task
                    )
                        return true;
                    if (
                        chat &&
                        from &&
                        topic &&
                        c.to_name &&
                        heading === `${from} → ${c.to_name} chat` &&
                        subject === topic
                    )
                        return true;
                }
                if (notice.kind === "spawn" && card.type !== "spawn_outcome" && /\bfailed\b/i.test(body)) return false;
                const matches = (key: string) => typeof c[key] === "string" && !!c[key] && c[key] === p[key];
                return (
                    matches("request_id") ||
                    (notice.kind === "spawn" &&
                        card.type === "spawn_outcome" &&
                        typeof c.request_id === "string" &&
                        body.includes(`Spawn ${c.request_id}:`)) ||
                    (notice.kind === "invite" &&
                        chat &&
                        typeof c.topic === "string" &&
                        !!c.topic &&
                        typeof c.from_name === "string" &&
                        body.includes(`Agent "${c.from_name}"`) &&
                        body.includes(`about "${c.topic}"`)) ||
                    matches("room_id") ||
                    (typeof c.item_num === "number" && new RegExp(`#${c.item_num}(?!\\d)`).test(notice.summary))
                );
            });
        })
        .map((event) => {
            const nudge = routineTasks.get(event.seq);
            if (nudge) return { ...event, payload: { ...event.payload, task: asString(nudge.payload.body) } };
            const warning = slowWarning(event);
            if (!warning) return event;
            return {
                ...event,
                payload: {
                    ...event.payload,
                    notice: {
                        ...systemNotice(event),
                        summary: warning.tool + " running · " + warning.duration,
                    },
                },
            };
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

function slowWarning(event: JournalEvent): { tool: string; duration: string } | undefined {
    const notice = systemNotice(event);
    if (notice?.kind !== "slow_tool") return;
    const match = /^(.+?) (?:is )?still running \(([^)]+)\)$/i.exec(notice.summary);
    if (match) return { tool: match[1], duration: match[2] };
}

/** Important rows and cards interrupt a quiet run. Links in mission/memory rows remain
 * available on expansion; explicit links and unmatched spawn outcomes stay in view. */
export function groupableSystemEvent(event: JournalEvent): boolean {
    const notice = systemNotice(event);
    return (
        quietSystemEvent(event) &&
        !(event.type === "mission" && event.payload.action === "closed") &&
        !(event.type === "routine" && event.payload.action === "fired") &&
        event.type !== "spawn_outcome" &&
        notice?.kind !== "unseen" &&
        notice?.kind !== "link" &&
        !quietNoticeFailure(event) &&
        !/https?:\/\/|\]\(/.test(asString(event.payload.body))
    );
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
>(
    rows: readonly T[],
    events: readonly JournalEvent[],
): (T | { key: string; kind: "systemGroup"; events: JournalEvent[] })[] {
    const result: (T | { key: string; kind: "systemGroup"; events: JournalEvent[] })[] = [];
    const positions = new Map(events.map((event, i) => [event.seq, i]));
    let run: T[] = [];
    const flush = () => {
        if (run.length === 1) result.push(run[0]);
        else if (run.length > 1)
            result.push({ key: run[0].key + ":group", kind: "systemGroup", events: run.map((row) => row.event!) });
        run = [];
    };
    const continues = authorRun();
    const sameSection = (a?: JournalEvent, b?: JournalEvent): boolean =>
        !!a && !!b && sameTimelineSection(a, b) && !quietSystemEvent(a) && !quietSystemEvent(b);
    for (let index = 0; index < rows.length; index++) {
        let row = rows[index];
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
        if (row.kind !== "event" || !row.event || !groupableSystemEvent(row.event)) {
            flush();
            result.push(row);
            continue;
        }
        if (run.length && positions.get(row.event.seq) !== (positions.get(run.at(-1)!.event!.seq) ?? -2) + 1) flush();
        run.push(row);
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
) {
    return groupMediaRows(groupSystemRows(rows, visible), original, (id) => client.isMediaExpired(id));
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
