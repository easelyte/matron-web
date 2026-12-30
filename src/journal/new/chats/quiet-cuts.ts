/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Quiet mode, rows that carry nothing the person has to act on. Only what is shown changes: a row
 * that waits on the person or reports a failure is never left out.
 */

import { isRenderableItemMarker, type ItemCardFold } from "../../tracker/cards";
import {
    agentChatCardKey,
    agentChatFromLabel,
    agentChatToLabel,
    parseAgentChatRequest,
    settledChatAsk,
    type AgentChatResolution,
} from "../../agent-chat";
import type { CoordinatorDecision } from "../../coordinator-consent";
import { isPeopleCardPayload } from "../../people-card";
import { foldReleasedActions, readQueueCard } from "../../queued-release";
import { asNumber, asString, isObject, spawnOutcomeKind, type EventPayload, type JournalEvent } from "../../types";
import { liveReplyActions, type ItemDetail } from "../../tracker/card-detail";
import { newestActionSet, offeredItemActions } from "../../tracker/format";
import { isPersonSender } from "../../room-sender";
import { malformedAgentRequest, quietSystemEvent } from "./quiet-system";

const OTHER_KINDS = ["question", "decision", "notice"];

export function personWrote(event: JournalEvent, p: EventPayload): boolean {
    return (
        p.by === "user" ||
        event.sender.startsWith("user:") ||
        isPersonSender(event.sender) ||
        [p.person, p.contributor].some((person) => isObject(person) && person.via === "user")
    );
}

function itemAwaitsPerson(p: EventPayload, detail: ItemDetail | undefined): boolean {
    if (!detail || p.awaiting === "user" || detail.item.awaiting === "user") return true;
    if (createdTask(p) && detail.item.state === "open") {
        const { item, comments } = detail;
        const thread = comments.filter(
            (entry) => entry.author !== "user" || (!entry.contributor && !entry.attribution),
        );
        const current = newestActionSet(item, offeredItemActions(item), thread);
        if (current?.commentId === null && !current.answered) return true;
        return Boolean(
            liveReplyActions(
                detail,
                comments.find((entry) => entry.id === current?.commentId),
            ),
        );
    }
    const id = isObject(p.comment) ? asString(p.comment.id) : "";
    const comment = detail.comments.find((entry) => entry.id === id);
    return Boolean(liveReplyActions(detail, comment));
}

function backgroundItem(event: JournalEvent, p: EventPayload): boolean {
    return (
        !personWrote(event, p) &&
        (p.action === "closed" ||
            (p.action === "commented" &&
                (p.by === "agent" || (p.by === undefined && event.sender.startsWith("agent:")))))
    );
}

function createdTask(p: EventPayload): boolean {
    return p.action === "created" && !OTHER_KINDS.includes(asString(p.kind));
}

export function quietItemNumbers(events: readonly JournalEvent[], itemCards: ItemCardFold): number[] {
    const numbers = new Set<number>();
    for (const event of events) {
        if (!isRenderableItemMarker(event)) continue;
        const p = itemCards.restated.get(event.seq) ?? event.payload;
        const num = asNumber(p.num);
        if (num > 0 && (backgroundItem(event, p) || createdTask(p))) numbers.add(num);
    }
    return [...numbers];
}

const ITEM_UPDATE_WINDOW = 5 * 60_000;

function commentMarker(p: EventPayload): EventPayload {
    return isObject(p.comment) ? p.comment : {};
}

function replacedUpdate(p: EventPayload, later: EventPayload, detail: ItemDetail): boolean {
    const earlier = commentMarker(p);
    const next = commentMarker(later);
    const comment = detail?.comments.find((entry) => entry.id === earlier.id);
    const latest = detail?.comments.find((entry) => entry.id === next.id);
    if (
        p.consent ||
        liveReplyActions(detail, comment) ||
        (!comment && (earlier.id || (Array.isArray(earlier.actions) && earlier.actions.length)))
    )
        return false;
    const body = (comment?.body ?? asString(earlier.body)).trim();
    const question = asString(earlier.question) || (p.kind === "question" || /[?？؟]/u.test(body) ? body : "");
    if (question && !(latest?.body ?? asString(next.body)).includes(question)) return false;
    const attachmentIds = new Set(latest?.attachments?.map((attachment) => attachment.blob_ref));
    return [earlier.attachments, comment?.attachments].every(
        (attachments) =>
            !Array.isArray(attachments) ||
            attachments.every((attachment) => isObject(attachment) && attachmentIds.has(asString(attachment.blob_ref))),
    );
}

/** Quiet only: mark tracker replies for the background disclosure, keeping the original cards. */
export function collapseItemReplies(
    events: readonly JournalEvent[],
    all: readonly JournalEvent[],
    itemCards: ItemCardFold,
    details: ReadonlyMap<number, ItemDetail>,
): JournalEvent[] {
    if (!events.some(isRenderableItemMarker)) return events as JournalEvent[];
    const itemKey = (event: JournalEvent) =>
        JSON.stringify([event.convo_id, asString(event.payload.item_id) || event.payload.num]);
    const latest = new Map<string, EventPayload>();
    const recent = new Map<string, JournalEvent>();
    const visible = new Set(events.map((event) => event.seq));
    const updates = new Map<number, boolean>();
    // The newest visible update anchors each five-minute window. Scan the full journal
    // so even a message filtered out of the transcript ends the window.
    for (let i = all.length - 1; i >= 0; i--) {
        const event = all[i];
        if (!isRenderableItemMarker(event)) {
            if (
                ["text", "image", "file", "audio"].includes(event.type) &&
                (personWrote(event, event.payload) || !quietSystemEvent(event, true))
            )
                recent.clear();
            continue;
        }
        const key = itemKey(event);
        const p = event.payload;
        if (!latest.has(key)) latest.set(key, p);
        if (!visible.has(event.seq) || p.action === "created" || !(asString(p.item_id) || asNumber(p.num) > 0))
            continue;
        const later = recent.get(key);
        if (!later || later.ts < event.ts || later.ts - event.ts > ITEM_UPDATE_WINDOW) {
            recent.set(key, event);
            continue;
        }
        updates.set(later.seq, false);
        updates.set(
            event.seq,
            !personWrote(event, p) &&
                replacedUpdate(
                    p,
                    itemCards.restated.get(later.seq) ?? later.payload,
                    details.get(asNumber(p.num)) ?? null,
                ),
        );
    }
    return events.map((event) => {
        if (!isRenderableItemMarker(event)) return event;
        const update = updates.get(event.seq);
        const p = update ? event.payload : (itemCards.restated.get(event.seq) ?? event.payload);
        const fold =
            update ??
            (backgroundItem(event, p) &&
                latest.get(itemKey(event))?.awaiting !== "user" &&
                !itemAwaitsPerson(p, details.get(asNumber(p.num))));
        return fold ? { ...event, payload: { ...p, quietDone: true } } : event;
    });
}

/** Quiet only: the transcript without the rows Quiet cuts. Rooms use their existing marker rules. */
export function quietCuts(
    events: readonly JournalEvent[],
    itemCards?: ItemCardFold,
    all: readonly JournalEvent[] = events,
    details?: ReadonlyMap<number, ItemDetail>,
    room = false,
): JournalEvent[] {
    const resolveQueue = foldReleasedActions(all);
    const cut = (event: JournalEvent): boolean => {
        if (event.type === "milestone") return true;
        if (event.type === "item") {
            const p = itemCards?.restated.get(event.seq) ?? event.payload;
            if (!details)
                return (
                    !OTHER_KINDS.includes(asString(p.kind)) &&
                    (p.action === "closed" ? !p.comment : createdTask(p) && p.awaiting !== "user")
                );
            if (createdTask(p) && !personWrote(event, p) && !itemAwaitsPerson(p, details.get(asNumber(p.num))))
                return true;
        }
        const card = !room && readQueueCard(event);
        return !!card && resolveQueue(card) === "send";
    };
    return events.some(cut) ? events.filter((event) => !cut(event)) : (events as JournalEvent[]);
}

/** What the timeline knows about how its asks were answered (the same maps its cards read). */
export interface AskAnswers {
    spawnOutcomes: ReadonlyMap<string, EventPayload>;
    agentChatResolutions: ReadonlyMap<string, AgentChatResolution>;
    coordinatorDecisions: ReadonlyMap<string, CoordinatorDecision>;
    /** The spawned child session's status, once known (its failure unfolds the ask). */
    childStatus?: string;
    /** The same, by child session id, where one answer covers many cards (the transcript). */
    childStatusOf?: (id: string) => string | undefined;
    /** The card would offer Stop chat (it is not read-only). */
    canStop?: boolean;
}

const HELPER_TITLE_MAX = 80;

/**
 * A helper's short name: its topic, else its mission, else the start of its task. A task's first
 * line is often a whole paragraph of instructions to the helper, so it is cut at a word.
 */
function helperTitle(p: JournalEvent["payload"]): string {
    const named = asString(p.topic).trim() || asString(p.mission_title).trim();
    if (named) return named;
    const line = asString(p.task).trim().split("\n", 1)[0].trim();
    if (line.length <= HELPER_TITLE_MAX) return line || "New chat request";
    const cut = line.slice(0, HELPER_TITLE_MAX);
    const space = cut.lastIndexOf(" ");
    return `${(space > HELPER_TITLE_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
}

/**
 * Quiet only: what a spawn or agent-chat ask shows once it is approved (by the Coordinator's
 * standing approval or a tap). `collapse` means it goes into the collapsed background line, with
 * `text` as its entry; without it the ask stays one line of its own, because it still has a
 * Stop chat for a running helper (or waits for its session to start). An ask that waits, was
 * declined, expired or failed keeps its card (undefined).
 */
export function foldedAsk(
    event: JournalEvent,
    answers: AskAnswers,
    includeTerminal = false,
): { text: string; collapse?: boolean; backgroundText?: string; roomId?: string; stopConvoId?: string } | undefined {
    const p = event.payload;
    if (event.type !== "permission_request" || malformedAgentRequest(event) || p.awaiting === "user") return undefined;
    const key = agentChatCardKey(event);
    if (asString(p.kind) === "agent_chat") {
        const request = parseAgentChatRequest(p);
        const settled = settledChatAsk(answers.coordinatorDecisions.get(key), answers.agentChatResolutions.get(key));
        if (!request || !settled) return undefined;
        if (settled.kind === "expired" || !settled.approved) {
            if (!includeTerminal) return undefined;
            const status = settled.kind === "expired" ? "Expired" : "Declined";
            const topic = request.topic || request.fromConvoTitle;
            return { text: `${status} chat request${topic ? `: ${topic}` : ""}`, collapse: true };
        }
        const from = request.fromName || "Agent";
        const topic = request.topic || request.fromConvoTitle;
        return {
            text: `${from} · ${topic || "Chat request"} · Approved`,
            backgroundText: `Approved a chat request from ${from}${topic ? `: ${topic}` : ""}`,
            collapse: true,
        };
    }
    if (asString(p.kind) !== "agent_spawn") return undefined;
    const outcome = answers.spawnOutcomes.get(asString(p.request_id));
    const kind = outcome ? spawnOutcomeKind(outcome) : undefined;
    const title = helperTitle(p);
    if (includeTerminal && (kind === "declined" || kind === "expired")) {
        const status = kind === "declined" ? "Declined" : "Expired";
        return { text: `${status} helper request: ${title}`, collapse: true };
    }
    const started = kind === "started";
    if (!started && (outcome || !answers.coordinatorDecisions.get(key)?.approved)) return undefined;
    // The child that started and then failed reads as the full card does: Failed, not Started.
    const child = asString(outcome?.child_convo_id);
    // The full card follows the child by `child_convo_id`, else by the room.
    const statusId = child || asString(outcome?.room_id);
    const childStatus = answers.childStatus ?? (statusId ? answers.childStatusOf?.(statusId) : undefined);
    if (childStatus === "failed") return undefined;
    const finished = childStatus === "done" || childStatus === "stopped";
    const stopConvoId =
        started && child && answers.canStop && !finished && answers.coordinatorDecisions.get(key)?.approved
            ? child
            : undefined;
    const text = `${asString(p.from_name) || asString(p.from_convo_title) || "Assistant"} · ${title} · ${started ? "Started" : "Approved"}`;
    // Approved but its session not started yet, or still running with Stop: one line. Else done.
    const collapse = !!outcome && !stopConvoId;
    return {
        text,
        collapse,
        backgroundText: `Started a helper session: ${title}`,
        stopConvoId,
        roomId: started ? asString(outcome?.room_id) || undefined : undefined,
    };
}

/** Quiet only: finished asks become plain notices, so they join the collapsed line. */
export function collapseApproved(
    events: readonly JournalEvent[],
    answers: AskAnswers,
    includeTerminal = true,
): JournalEvent[] {
    if (!events.some((event) => event.type === "permission_request")) return events as JournalEvent[];
    return events.map((event) => {
        const fold = foldedAsk(event, { ...answers, canStop: true }, includeTerminal);
        if (!fold?.collapse) return event;
        const kind = asString(event.payload.kind) === "agent_chat" ? "invite" : "spawn";
        const summary = fold.backgroundText || fold.text;
        const task = asString(event.payload.task).trim();
        const request = includeTerminal && kind === "invite" ? parseAgentChatRequest(event.payload) : undefined;
        const body = request
            ? [
                  summary,
                  `From: ${agentChatFromLabel(request)}`,
                  `To: ${agentChatToLabel(request)}`,
                  request.topic && `About: ${request.topic}`,
                  request.justification && `Why: ${request.justification}`,
              ]
                  .filter(Boolean)
                  .join("\n")
            : task && !summary.endsWith(`: ${task}`)
              ? `${summary}\n\n${task}`
              : summary;
        return {
            ...event,
            type: "text",
            payload: {
                body,
                quietDone: true,
                // The collapsed line keeps an Open link to the new room.
                ...(fold.roomId ? { quietOpen: fold.roomId } : {}),
                notice: { kind, icon: kind === "spawn" ? "↗" : "◇", summary },
            },
        };
    });
}

/** Quiet only: move answered Allow/Deny cards into the background disclosure. */
export function finishedPermissions(
    events: readonly JournalEvent[],
    answered: ReadonlyMap<string, { choice?: string }>,
): JournalEvent[] {
    if (!answered.size || !events.some((event) => event.type === "permission_request")) return events as JournalEvent[];
    return events.map((event) => {
        const p = event.payload;
        if (
            event.type !== "permission_request" ||
            p.kind === "agent_chat" ||
            p.kind === "agent_spawn" ||
            isPeopleCardPayload(p)
        )
            return event;
        const answer = answered.get(`${event.convo_id}:${event.seq}`);
        if (!answer) return event;
        // Match the full card's status, including durable replies without a choice.
        const status = answer.choice?.trim().toLocaleLowerCase() === "deny" ? "Denied" : "Allowed";
        const description = asString(p.description).trim();
        const summary = `${status} a permission request${description ? `: ${description}` : ""}`;
        return {
            ...event,
            type: "text",
            payload: { body: summary, quietDone: true, notice: { kind: "consent", icon: "◇", summary } },
        };
    });
}

const timerNumber = (event: JournalEvent): string | undefined =>
    event.type === "prompt" ? /^timer_(\d+)_/.exec(asString(event.payload.prompt_id))?.[1] : undefined;

/**
 * Quiet only: a reminder card (`timer_<id>_<created>`, the Send now / Cancel prompt) that is done
 * becomes a plain notice, so it joins the collapsed background line instead of standing as a card.
 * A button reply or tagged cancellation finishes the card. A terminal failure stays on the card.
 * `all` is every loaded event; `answered` is the timeline's answered prompts.
 */
export function finishedReminders(
    events: readonly JournalEvent[],
    all: readonly JournalEvent[],
    answered: ReadonlyMap<string, unknown>,
): JournalEvent[] {
    if (!events.some(timerNumber)) return events as JournalEvent[];
    return events.map((event) => {
        const id = timerNumber(event);
        if (!id) return event;
        const terminal = all.find((later) => {
            if (later.seq <= event.seq || later.convo_id !== event.convo_id || later.type !== "text") return false;
            const notice = later.payload.notice;
            return (
                isObject(notice) &&
                notice.kind === "reminder" &&
                (notice.reminder_event === "cancelled" ||
                    (notice.reminder_event === "failed" &&
                        (notice.reminder_repeats === undefined || notice.reminder_repeats === false))) &&
                Array.isArray(notice.reminder_ids) &&
                notice.reminder_ids.some(
                    (value: unknown) => value === id || (typeof value === "number" && String(value) === id),
                )
            );
        });
        if (!terminal && !answered.has(`${event.convo_id}:${event.seq}`)) return event;
        const notice = terminal?.payload.notice;
        if (terminal && isObject(notice) && notice.reminder_event === "failed") {
            const failure = asString(terminal.payload.body) || asString(notice.summary) || "Reminder failed";
            return { ...event, payload: { ...event.payload, quietReminderFailure: failure } };
        }
        const question = asString(event.payload.question);
        const quoted = /"(.*)"/s.exec(question)?.[1] ?? question.replace(/^⏰\s*/u, "");
        const summary = quoted ? `Reminder: ${quoted}` : "Reminder";
        return {
            ...event,
            type: "text",
            payload: { body: question, quietDone: true, notice: { kind: "reminder", icon: "⏰", summary } },
        };
    });
}
