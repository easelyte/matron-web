/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { routineNotice } from "../../coordinator-notices";
import { parseConsentDecision } from "../../coordinator-consent";
import { agentChatAskId, parseAgentChatRequest } from "../../agent-chat";
import { hasFailedNotice, isUnseenNudge, sameTimelineSection, stampedSession, systemNotice } from "../../system-notice";
import {
    bridgeTextKind,
    eventToStep,
    isOperatorEvent,
    type Turn,
    type ThreadRow,
    threadRows,
    liveTurnOf,
} from "../../turn-assembly";
import { asNumber, asString, isObject, spawnOutcomeKind, type Conversation, type JournalEvent } from "../../types";
import type { MatronJournalClient } from "../../client";
import { groupMediaRows, mediaMessage } from "./media-groups";
import {
    isRoomNoticeKind,
    permissionAnswerLabel,
    permissionPrompt,
    permissionReplyLabel,
    permissionReplyNotice,
    plainDuration,
    plainNotice,
    quietReminder,
    slowTool,
} from "./event-labels";
import { stepsOf } from "../../turn-grouping";
import { noticeText } from "../../turn-card";
import { messageAgentName, workTrouble } from "./screen-model";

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

export function quietSystemEvent(event: JournalEvent, structuredOnly = false): boolean {
    return (
        !NON_SYSTEM_TYPES.has(event.type) ||
        malformedAgentRequest(event) ||
        (event.type === "item" && ["commented", "reopened"].includes(asString(event.payload.action))) ||
        (event.type === "text" &&
            !isOperatorEvent(event) &&
            (event.payload.quietHousekeeping === true ||
                taggedTextFailure(event) ||
                systemNotice(event) !== null ||
                (structuredOnly
                    ? legacyHousekeepingNotice(event) || foldsBridgeNotice(event) || quietNoticeFailure(event, true)
                    : bridgeTextKind(asString(event.payload.body)) !== null ||
                      idleResume.test(asString(event.payload.body).trim()))))
    );
}

// A notice can carry a message, task or title. Classify only the bridge's status,
// both for the warning colour and for recovery instructions that break a fold.
function noticeStatus(event: JournalEvent): string {
    const body = asString(event.payload.body);
    const notice = systemNotice(event);
    if (!notice) return body;
    const text = body.trim() || notice.summary;
    const heading = noticeText(text);
    // Words up to the last quote belong to someone else; a clipped quote runs to the end.
    const unquoted = text.replace(/["“][\s\S]*["”]|["“][\s\S]*$/, "");
    switch (notice.kind) {
        case "reminder":
            // Legacy timers report non-delivery after the entire (possibly multiline) quote.
            return /^(?:Timer #-?\d+|Wake) fired, but /i.test(heading) ? unquoted : "";
        case "routine":
        case "alert":
        case "control":
            // The bridge names the routine, sender or request first, so only its glyph and own opening count.
            if (/^\s*⚠/u.test(text)) return "failed";
            return /^Routine (?:not delivered|missed)\b/i.exec(heading)?.[0] ?? "";
        case "queue":
            // A send lists the messages after its colon, including on the same line on older bridges.
            return /^(?:Sending \d+ queued|Queued —|Delivered \d+|No queued)/i.test(heading) ? "" : unquoted;
        case "resume":
            return unquoted;
        case "slow_tool":
        case "spawn":
        case "room":
        case "room_message":
            return "";
        case "consent":
        case "invite":
        case "unseen":
        case "handoff":
            return heading.includes(" → ") ? "" : heading.split(/["“]|: | · | — /, 1)[0];
        default:
            return text;
    }
}

/** A standalone tagged failure has no outcome card to supply its error tone. */
export function quietNoticeFailure(event: JournalEvent, cutBackground = false): boolean {
    if (cutBackground && (recoveredNotice(event) || permissionReplyNotice(event))) return false;
    if (taggedTextFailure(event)) return true;
    const notice = systemNotice(event);
    const kind = notice?.kind;
    // A card moved into the collapsed line (collapseApproved, finishedReminders) carries the card's
    // own words, which are not a failure report even when they mention one.
    if (event.payload.quietDone === true || kind === "slow_tool" || isRoomNoticeKind(kind)) return false;
    const body = asString(event.payload.body);
    if (["error", "failure"].includes(event.type)) return true;
    if (event.type === "routine" && routineNotice(event.payload)?.glyph === "warning") return true;
    if (event.type === "spawn_outcome" && spawnOutcomeKind(event.payload) === "failed") return true;
    // A spawn notice quotes the task, so its words say nothing about the outcome. Newer bridges set
    // failed (caught above); older ones lead a failed, declined or expired outcome with its glyph.
    if (kind === "spawn" && event.type === "text") return /^\s*(?:❌|🚫|⌛)/u.test(body);
    if (kind === "error" || kind === "failure") return true;
    if (kind && kind !== "reminder" && body.startsWith("❌")) return true;
    const status = noticeStatus(event);
    if (bridgeTextKind(status) === "error") return true;
    if (!notice) return false;
    return /\b(?:failed|failure|error|could not|cannot|not delivered|missed|couldn['’]t (?:deliver|resume))\b/i.test(
        status,
    );
}

/** Only remove a duplicate when its identity can be established from a visible card. */
export function quietTranscript(events: readonly JournalEvent[]): JournalEvent[] {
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
    return events.filter((e) => {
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
}

const CUT_NOTICE_KINDS = new Set(["routine", "alert", "handoff", "slow_tool", "steps"]);
type HousekeepingNotice =
    | "queued"
    | "sending"
    | "delivered"
    | "queue_failed"
    | "resuming"
    | "resumed"
    | "resume_failed"
    | "compacting"
    | "compacted";

function agentNotice(event: JournalEvent) {
    if (event.type !== "text" || isOperatorEvent(event)) return;
    const notice = event.payload.notice;
    if (isObject(notice)) return notice;
}

function recoveredNotice(event: JournalEvent): boolean {
    const notice = agentNotice(event);
    return notice?.failed === true && notice.recovered === true;
}

function foldsBridgeNotice(event: JournalEvent): boolean {
    const notice = agentNotice(event);
    return (
        recoveredNotice(event) ||
        (notice?.failed !== true &&
            (notice?.kind === "compact" || (notice?.kind === "restart" && notice.restart_event === "resumed")) &&
            !needsUser(event, true, true))
    );
}

function housekeepingNotice(event: JournalEvent): HousekeepingNotice | undefined {
    const notice = agentNotice(event);
    if (!notice) return;
    if (notice.kind === "queue") {
        if (notice.failed === true) return "queue_failed";
        const subtype = notice.queue_event;
        if (subtype === "queued" || subtype === "sending" || subtype === "delivered") return subtype;
    }
    if (notice.kind === "resume") {
        const subtype = notice.resume_event;
        if (notice.failed === true || subtype === "failed") return "resume_failed";
        if (subtype === "resuming" || subtype === "resumed") return subtype;
    }
    if (notice.kind === "compact" && notice.failed !== true) {
        const subtype = notice.compact_event;
        if (subtype === "compacting" || subtype === "compacted") return subtype;
    }
}

/** Older bridge notices use the same Quiet rows and Coordinator disclosure as before. */
export function legacyHousekeepingNotice(event: JournalEvent): boolean {
    if (event.type !== "text" || isOperatorEvent(event) || taggedTextFailure(event) || housekeepingNotice(event))
        return false;
    const kind = systemNotice(event)?.kind;
    if (kind === "queue" || kind === "resume" || kind === "session" || kind === "session_control") return true;
    const body = asString(event.payload.body).trim();
    return (
        /^[⚡📬]\s*(Sending \d+ queued messages?|No queued messages)/u.test(body) ||
        idleResume.test(body) ||
        /^⏳\s*Session was idle/u.test(body)
    );
}

function taggedTextFailure(event: JournalEvent): boolean {
    if (hasFailedNotice(event) || housekeepingNotice(event) === "resume_failed") return true;
    const notice = event.payload.notice;
    return isObject(notice) && notice.kind === "reminder" && notice.reminder_event === "failed";
}

function legacyTextFailure(event: JournalEvent): boolean {
    return event.type === "text" && !isOperatorEvent(event) && !taggedTextFailure(event) && quietNoticeFailure(event);
}

interface QueueBatch {
    seq: number;
    count?: number;
}

function queueCount(event: JournalEvent): number | undefined {
    const notice = event.payload.notice;
    const count = isObject(notice) ? notice.queue_count : undefined;
    return typeof count === "number" && Number.isSafeInteger(count) && count > 0 ? count : undefined;
}

function consumeBatch(batch: QueueBatch, count?: number): boolean {
    if (count === undefined || batch.count === undefined || count >= batch.count) return true;
    batch.count -= count;
    return false;
}

/** The journal is in sequence order and includes status frames and tool output hidden by Quiet. */
function pendingHousekeeping(events: readonly JournalEvent[]) {
    const pending = new Map<string, { seq: number; kind: "queue" | "session" }>();
    const compacting = new Map<string, number>();
    const queued = new Map<string, QueueBatch>();
    const sending = new Map<string, QueueBatch[]>();
    const states = new Map<string, string>();
    for (const event of events) {
        const id = event.convo_id;
        const notice = recoveredNotice(event) ? undefined : housekeepingNotice(event);
        const current = pending.get(id);
        const waiting = queued.get(id);
        const batches = sending.get(id);
        if (notice === "queued") {
            const count = queueCount(event);
            queued.set(id, {
                seq: event.seq,
                count: !waiting
                    ? count
                    : count !== undefined && waiting.count !== undefined
                      ? waiting.count + count
                      : undefined,
            });
        } else if (notice === "sending") {
            const count = queueCount(event);
            if (waiting && consumeBatch(waiting, count)) queued.delete(id);
            const batch = { seq: event.seq, count };
            if (batches) batches.push(batch);
            else sending.set(id, [batch]);
        } else if (notice === "delivered" || notice === "queue_failed") {
            // A completion belongs to the earlier sending batch, even if its running line is gone.
            const count = notice === "delivered" ? queueCount(event) : undefined;
            if (batches?.length) {
                const batch = batches[0];
                if (consumeBatch(batch, count)) {
                    batches.shift();
                    if (!batches.length) sending.delete(id);
                    if (current?.seq === batch.seq) pending.delete(id);
                }
            } else if (waiting && consumeBatch(waiting, count)) queued.delete(id);
        }
        if (event.type === "session_status" && typeof event.payload.state === "string") {
            if (states.get(id) !== event.payload.state) {
                pending.delete(id);
                compacting.delete(id);
            }
            states.set(id, event.payload.state);
        } else if (notice === "sending" || notice === "resuming") {
            pending.set(id, { seq: event.seq, kind: notice === "sending" ? "queue" : "session" });
        } else if (notice === "compacting") {
            compacting.set(id, event.seq);
        } else if (notice === "compacted" || agentNotice(event)?.kind === "compact") {
            // Any later compact notice ends the running line, including a failed one.
            compacting.delete(id);
        } else if (current?.kind === "session" && (notice === "resumed" || notice === "resume_failed")) {
            pending.delete(id);
        } else if (
            (current || compacting.has(id)) &&
            !isOperatorEvent(event) &&
            ((event.type === "text" && !notice && !quietSystemEvent(event, true)) ||
                ["tool_output", "diff", "file", "image", "prompt", "permission_request"].includes(event.type))
        ) {
            pending.delete(id);
            compacting.delete(id);
        }
    }
    return { pending, queued, compacting };
}

function quietBackgroundCut(event: JournalEvent): boolean {
    const { type, payload } = event;
    if (payload.awaiting === "user" || taggedTextFailure(event)) return false;
    const housekeeping = housekeepingNotice(event);
    if (housekeeping) return housekeeping === "delivered" || housekeeping === "resumed";
    if (legacyHousekeepingNotice(event)) return false;
    if (quietNoticeFailure(event)) return false;
    if (type === "mission") return payload.action === "updated";
    if (type === "routine") return payload.action === "fired";
    if (isOperatorEvent(event)) return false;
    if (eventToStep(event, undefined, true)) return true;
    const notice = systemNotice(event);
    return !!notice && CUT_NOTICE_KINDS.has(notice.kind);
}

type PromptAnswers = ReadonlyMap<string, { choice?: string }>;

const commandLabels: Readonly<Record<string, readonly [string, string]>> = {
    restart: ["Chat restarted", "Restarting this chat…"],
    compact: ["Chat compacted", "Compacting this chat…"],
    resume: ["Chat resumed", "Resuming this chat…"],
};

/** A null entry omits progress once a matching confirmation arrives. */
function commandReplies(all: readonly JournalEvent[], username?: string) {
    const active = new Map<string, { kind: string; progress: number[] }>();
    const replies = new Map<number, JournalEvent | null>();
    for (const event of all) {
        const { convo_id, seq, type, payload } = event;
        if (
            ![
                "text",
                "image",
                "file",
                "prompt",
                "prompt_reply",
                "item",
                "routine",
                "reminder",
                "spawn_outcome",
            ].includes(type)
        )
            continue;
        const body = asString(payload.body);
        if (isOperatorEvent(event)) {
            const kind =
                type === "text" && /^[!/](restart|compact|resume)(?:\s|$)/i.exec(body.trim())?.[1].toLowerCase();
            if (kind && (!username || event.sender === `user:${username}`))
                active.set(convo_id, { kind, progress: [] });
            else active.delete(convo_id);
            continue;
        }
        const command = active.get(convo_id);
        if (!command) continue;
        const { kind } = command;
        const notice = agentNotice(event);
        const restarting =
            type === "text" &&
            !notice &&
            kind === "restart" &&
            /^🔄\s*Restarting (?:this chat|(?:Claude Code|Codex) session)\.\.\.$/u.test(body.trim());
        const otherCause = notice?.restart_event || notice?.resume_cause || payload.turn_causes || payload.message_ref;
        if ((!restarting && notice?.kind !== kind) || otherCause || quietNoticeFailure(event)) {
            active.delete(convo_id);
            continue;
        }
        const progress = restarting || notice?.compact_event === "compacting" || notice?.resume_event === "resuming";
        const mode = / · (?:🛡️?|⚠️?) (auto permissions|permissions bypassed)\.?$/mu.exec(body)?.[1];
        const summary = commandLabels[kind][progress ? 1 : 0] + (mode ? ` · ${mode}` : "");
        replies.set(seq, {
            ...event,
            payload: { ...payload, quietStandalone: true, notice: { ...notice, kind, summary } },
        });
        if (progress) command.progress.push(seq);
        else {
            for (const seq of command.progress) replies.set(seq, null);
            command.progress.length = 0;
        }
    }
    return replies;
}

function permissionFolds(all: readonly JournalEvent[], answered?: PromptAnswers) {
    const prompts = new Set<string>();
    const labels = new Map<string, string>();
    const drop = new Set<string>();
    const waiting = new Map<string, number>();
    // Answered prompts' labels per conversation: a reply with the same label repeats the answer, so it is dropped.
    const shown = new Map<string, string[]>();
    for (const event of all) {
        const { convo_id, seq } = event;
        const key = `${convo_id}:${seq}`;
        const pending = waiting.get(convo_id) ?? 0;
        const prompt = permissionPrompt(event);
        if (prompt) {
            prompts.add(key);
            waiting.set(convo_id, pending + 1);
            const answer = answered?.get(key);
            if (answer) {
                const answerLabel = permissionAnswerLabel(prompt.tool, answer.choice);
                labels.set(key, answerLabel);
                shown.set(convo_id, [...(shown.get(convo_id) ?? []), answerLabel]);
            }
            continue;
        }
        const label = permissionReplyLabel(event, pending > 0);
        if (label) {
            const answers = shown.get(convo_id);
            const at = answers?.indexOf(label) ?? -1;
            if (at >= 0) {
                drop.add(key);
                answers!.splice(at, 1);
            } else labels.set(key, label);
            // Each prompt supplies context for one legacy acknowledgement in its conversation.
            if (pending > 0) waiting.set(convo_id, pending - 1);
        }
    }
    return { prompts, labels, drop };
}

/** Each folded seq maps to its run, whose first event anchors the disclosure. */
function foldBackground(
    transcript: readonly JournalEvent[],
    shouldFold: (event: JournalEvent) => boolean,
    cutBackground: boolean,
    all: readonly JournalEvent[],
    answered?: PromptAnswers,
    username?: string,
) {
    const housekeepingState = cutBackground ? pendingHousekeeping(all) : undefined;
    const permissions = cutBackground ? permissionFolds(all, answered) : undefined;
    const replies = cutBackground ? commandReplies(all, username) : undefined;
    const events: JournalEvent[] = [];
    const folded = new Map<number, JournalEvent[]>();
    let run: JournalEvent[] | undefined;
    for (const original of transcript) {
        const { convo_id, seq, type, payload } = original;
        if (type === "prompt_reply" && permissions?.prompts.has(`${convo_id}:${asNumber(payload.target_seq, NaN)}`))
            continue;
        if (permissions?.drop.has(`${convo_id}:${seq}`)) continue;
        const label = permissions?.labels.get(`${convo_id}:${seq}`);
        const event: JournalEvent = label
            ? {
                  ...original,
                  type: "text",
                  payload: {
                      body: asString(type === "prompt" ? payload.question : payload.body),
                      quietDone: true,
                      notice: { kind: "permission", summary: label },
                  },
              }
            : original;
        const awaitingUser = event.payload.awaiting === "user";
        const savedMemory = cutBackground && event.type === "memory" && event.payload.action === "saved";
        // The Coordinator still reads a cut notice to classify the following reply on older bridges.
        const foldByDefault = shouldFold(event);
        const commandReply = replies?.get(seq);
        if (commandReply === null) continue;
        if (commandReply) {
            run = undefined;
            events.push(commandReply);
            continue;
        }
        const foldNotice = cutBackground && foldsBridgeNotice(event);
        const failure = cutBackground && quietNoticeFailure(event, true);
        const fold =
            !!label ||
            foldNotice ||
            ((!cutBackground || !awaitingUser || (type === "item" && payload.quietDone === true)) &&
                (failure
                    ? isObject(event.payload.notice) &&
                      !isOperatorEvent(event) &&
                      !needsUser(event, true, true) &&
                      (foldByDefault || taggedTextFailure(event))
                    : savedMemory || foldByDefault));
        const housekeeping = cutBackground && !recoveredNotice(event) ? housekeepingNotice(event) : undefined;
        const resumeCause =
            housekeeping === "resuming" || housekeeping === "resumed" ? agentNotice(event)?.resume_cause : undefined;
        const backgroundWake = resumeCause === "room" || resumeCause === "invite";
        if (
            housekeeping === "queued" ||
            (cutBackground && !backgroundWake && !foldNotice && legacyTextFailure(event))
        ) {
            if (
                housekeeping === "queued" &&
                !awaitingUser &&
                housekeepingState?.queued.get(event.convo_id)?.seq !== event.seq
            )
                continue;
            run = undefined;
            events.push({ ...event, payload: { ...event.payload, quietStandalone: true } });
            continue;
        }
        if (housekeeping === "sending" || housekeeping === "resuming" || backgroundWake) {
            if (
                awaitingUser ||
                (!backgroundWake && housekeepingState?.pending.get(event.convo_id)?.seq === event.seq)
            ) {
                run = undefined;
                events.push({ ...event, payload: { ...event.payload, quietHousekeeping: true } });
            }
            continue;
        }
        if (housekeeping === "compacting" && housekeepingState?.compacting.get(event.convo_id) === event.seq) {
            run = undefined;
            events.push({ ...event, payload: { ...event.payload, quietHousekeeping: true } });
            continue;
        }
        if (cutBackground && !foldNotice && quietBackgroundCut(event)) continue;
        // A due reminder is itself the message. Keep its disclosure when Quiet hides other notices.
        const row = cutBackground && !failure && !event.payload.quietDone ? quietReminder(event) : event;
        if (!fold) {
            run = undefined;
            events.push(savedMemory ? { ...row, payload: { ...row.payload, quietStandalone: true } } : row);
            continue;
        }
        if (!run) {
            run = [];
            events.push(event);
        }
        run.push(savedMemory ? { ...row, payload: { ...row.payload, quietDone: true } } : row);
        folded.set(event.seq, run);
    }
    return { events, folded };
}

/** Ordinary Quiet chats disclose saved memories, finished cards, decisions and failures requiring no user action. */
export function chatQuiet(
    transcript: readonly JournalEvent[],
    all: readonly JournalEvent[] = transcript,
    answered?: PromptAnswers,
    username?: string,
) {
    return foldBackground(
        transcript,
        (event) =>
            event.payload.quietDone === true ||
            event.type === "consent_decision" ||
            (event.type !== "item" &&
                !isOperatorEvent(event) &&
                quietSystemEvent(event, true) &&
                quietNoticeFailure(event, true) &&
                !needsUser(event, true, true)),
        true,
        all,
        answered,
        username,
    );
}

export function coordinatorQuiet(
    transcript: readonly JournalEvent[],
    username?: string,
    cutBackground = false,
    all: readonly JournalEvent[] = transcript,
    answered?: PromptAnswers,
    conversations: readonly Conversation[] = [],
) {
    const helpers = helperRooms(conversations, transcript[0]?.convo_id);
    const ownSender = `user:${username}`;
    // A window can start mid-turn, with no preceding input loaded yet.
    let lastInput: true | "routine" | "background" = true;
    // The timeline drops the unseen nudge before Quiet runs, but it still started the next turn.
    const nudges = all.filter(isUnseenNudge);
    let lastSeq = -Infinity;
    const shouldFold = (event: JournalEvent) => {
        if (nudges.some((n) => n.convo_id === event.convo_id && n.seq > lastSeq && n.seq < event.seq))
            lastInput = "background";
        lastSeq = event.seq;
        const message = ["text", "image", "file"].includes(event.type);
        const own = event.sender === ownSender;
        const operator = isOperatorEvent(event);
        const notice = systemNotice(event);
        const quiet = quietSystemEvent(event, cutBackground);
        const reply = message && !operator && !quiet && !eventToStep(event, undefined, cutBackground);
        if (operator && message) lastInput = own ? true : "background";
        else if (
            event.type === "text" &&
            quiet &&
            event.payload.quietDone !== true &&
            notice?.kind !== "queue" &&
            (notice ||
                ((!cutBackground || legacyHousekeepingNotice(event) || legacyTextFailure(event)) &&
                    !/^[⚡📬]\s*(Sending|No queued)/u.test(asString(event.payload.body))))
        )
            lastInput = notice?.kind === "routine" || notice?.kind === "alert" ? "routine" : "background";

        const cause = reply ? userTurn(event.payload.turn_causes, helpers) : undefined;
        // An untagged message after a tagged answer to the user continues that answer.
        if (cutBackground && cause === true) lastInput = true;

        return !(
            own ||
            (cutBackground && operator) ||
            // A briefing (briefing_publish) is written for the user: never folded, whatever started the turn.
            (reply && !!asString(event.payload.briefing_id)) ||
            (reply && keepReply(event, cause ?? lastInput, cutBackground)) ||
            event.type === "prompt" ||
            (event.type === "item" && event.payload.quietDone !== true) ||
            (event.type === "permission_request" && !malformedAgentRequest(event)) ||
            needsUser(event, undefined, cutBackground)
        );
    };
    return foldBackground(transcript, shouldFold, cutBackground, all, answered, username);
}

/**
 * The rooms where helpers this chat started report back: it owns the room, and a member's chat is
 * no older than the room, so it was opened for it. A room with an existing chat is not one.
 */
function helperRooms(conversations: readonly Conversation[], owner?: string): ReadonlySet<string> {
    const rooms = conversations.filter((c) => owner && c.participant_convos?.[0] === owner);
    if (!rooms.length) return new Set();
    const created = new Map(conversations.map((c) => [c.id, c.created_at]));
    return new Set(
        rooms
            .filter((room) =>
                room.participant_convos!.some((id) => id !== owner && created.get(id)! >= room.created_at),
            )
            .map((room) => room.id),
    );
}

// A valid tag takes precedence over position. Older bridges can omit causes.
// What the agent writes after a helper reports back answers the person's own request.
function userTurn(value: unknown, helpers: ReadonlySet<string>): true | "routine" | "background" | undefined {
    if (!Array.isArray(value)) return;
    let tagged: "routine" | "background" | undefined;
    let malformed = value.length > 16;
    for (const entry of value.slice(0, 16)) {
        const kind: unknown = entry?.kind;
        if (typeof kind !== "string" || !kind.length || kind.length > 64) {
            malformed = true;
            continue;
        }
        if (kind === "user_message" || kind === "item_reply" || kind === "item_tap") return true;
        // `room:<id>`, then `@<seqs>` or `#<message key>` when known.
        if (kind === "room_message" && helpers.has(/^room:([^@#]+)/.exec(asString(entry.ref))?.[1] ?? "")) return true;
        if (kind !== "routine" && kind !== "alert") tagged = "background";
        else tagged ??= "routine";
    }
    return tagged === "routine" && malformed ? "background" : tagged;
}

const closingRemark = String.raw`nothing (?:else needs you|needs (?:you|([\p{L}][\p{L}'’–-]*))|to do|(?:more )?to reply)|no (?:reply|action) needed|noted|got it|understood|thanks|still waiting|no change`;
const closingLine = new RegExp(
    String.raw`^(?:${closingRemark})(?:[ \t]*(?:[,;.!]|[–—]|\band\b)[ \t]*(?:${closingRemark}))?[.!…]*$`,
    "iu",
);
// A link in closed code isn't clickable, and a question in a quote isn't put to the reader.
const closedCode = /^ {0,3}(`{3,20}|~{3,20})[^`~\n]*\n[\s\S]{0,4000}?\n {0,3}\1[`~]*[ \t]*$|`[^`\n]{1,300}`/gm;
const quotedText = /^ {0,3}>[^\n]*|"[^"\n]{1,300}"|“[^“”\n]{1,300}”/gm;
const link = /:\/\/|\bwww\.|\bmailto:|\]\(|\]\[|\]:/i;
const question = /[?？؟](?![\p{L}\p{N}=&])/u;

/** Quiet folds an answer only when it is sure nothing in it is for the reader: one line too many beats a lost answer. */
function keepReply(event: JournalEvent, input: true | "routine" | "background", quiet: boolean): boolean {
    if (!quiet) return input === true;
    if (event.type !== "text") return true;
    const body = asString(event.payload.body).trim();
    if (!body) return false;
    if (input === true) return true;
    if (input === "routine") {
        if (!link.test(body) && !question.test(body)) return false;
        const prose = body.replace(closedCode, " ");
        return link.test(prose) || question.test(prose.replace(quotedText, " "));
    }
    const closing = body.length > 140 ? null : closingLine.exec(body);
    return !closing || closing.slice(1).some((name) => name && !/^\p{Lu}/u.test(name));
}

/** Failures with recovery instructions or links need to stay on their own row. */
export function needsUser(event: JournalEvent, failed?: boolean, cutBackground = false): boolean {
    if (
        !(failed ?? quietNoticeFailure(event, cutBackground)) ||
        (cutBackground && (recoveredNotice(event) || permissionReplyNotice(event)))
    )
        return false;
    const actionable = /try again|start a new session|(?:message|answer) not delivered/i;
    const body = noticeStatus(event);
    return (
        event.payload.awaiting === "user" ||
        /https?:\/\/|\]\(/.test(body) ||
        actionable.test(body) ||
        actionable.test(plainNotice(noticeText(body)))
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

/** What an agent said, as opposed to a card, a step or the bridge's own line. */
export const isAgentMessage = (event: JournalEvent, structuredOnly: boolean): boolean =>
    event.type === "text" &&
    !isOperatorEvent(event) &&
    !quietSystemEvent(event, structuredOnly) &&
    !eventToStep(event, undefined, structuredOnly);

/** Only actual messages advance the author run. Cards may introduce a run before
 * its first message (e.g. a steps card), but cannot interrupt an established run. */
export function authorRun(structuredOnly = false) {
    let message: JournalEvent | undefined;
    let intro: JournalEvent | undefined;
    return (event?: JournalEvent, fallback = false): boolean => {
        if (!event) {
            message = intro = undefined;
            return false;
        }
        const own = isOperatorEvent(event);
        const notice =
            quietSystemEvent(event, structuredOnly) ||
            (own && systemNotice(event) !== null) ||
            (event.type === "permission_request" &&
                ["agent_chat", "agent_spawn"].includes(asString(event.payload.kind)));
        const isMessage = own
            ? ["text", "image", "file"].includes(event.type) && !notice
            : isAgentMessage(event, structuredOnly);
        if (isMessage) {
            const previous = intro ?? message;
            const continuation =
                !own &&
                !!previous &&
                !isOperatorEvent(previous) &&
                sameTimelineSection(previous, event) &&
                // A card names no model of its own: it goes under the name of this message.
                (previous === intro || messageAgentName(previous) === messageAgentName(event));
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
    live?: JournalEvent;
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
>(
    rows: readonly T[],
    events: readonly JournalEvent[],
    sessionRunning = false,
    structuredOnly = false,
): (T | SystemGroupRow)[] {
    const result: (T | SystemGroupRow)[] = [];
    let liveSeq: number | undefined;
    if (sessionRunning) {
        for (let i = events.length - 1; i >= 0; i--) {
            const event = events[i];
            if (slowTool(event)) {
                liveSeq = event.seq;
                break;
            }
            if (isOperatorEvent(event) || event.type === "tool_output" || event.type === "diff") break;
        }
    }
    const entries: { event: JournalEvent; key: string; scope: string; id?: string; start?: number }[] = [];
    let first: T | undefined,
        last: T,
        ts = 0,
        failed = 0,
        live: JournalEvent | undefined;
    const flush = () => {
        if (!first) return;
        const events = entries.map((e) => e.event);
        if (events.length === 1 && !events[0].payload.quietRepeat && !slowTool(events[0]) && !failed) {
            result.push(last.event === events[0] ? last : { ...last, event: events[0] });
        } else result.push({ key: first.key + ":group", kind: "systemGroup", events, ts, failed, live });
        entries.length = 0;
        first = live = undefined;
        ts = failed = 0;
    };
    const continues = authorRun(structuredOnly);
    const sameSection = (a?: JournalEvent, b?: JournalEvent): boolean =>
        !!a &&
        !!b &&
        sameTimelineSection(a, b) &&
        !quietSystemEvent(a, structuredOnly) &&
        !quietSystemEvent(b, structuredOnly);
    for (let index = 0; index < rows.length; index++) {
        let row = rows[index];
        if (row.kind === "turn" && row.turn) {
            const turn = row.turn;
            const steps = stepsOf(turn.items);
            if (
                steps.length &&
                !(sessionRunning && turn.events.includes(events.at(-1)!)) &&
                !turn.answer.length &&
                !turn.breaks.length &&
                !turn.replies.length &&
                !turn.errors.length
            ) {
                const last = steps.at(-1)?.source as JournalEvent | undefined;
                if (last) {
                    const failed = steps.filter((step) => step.status === "failed").length;
                    const duration = plainDuration(
                        Math.max(
                            0,
                            (last.ts - ((steps[0].source as JournalEvent | undefined)?.ts ?? turn.startTs)) / 1000,
                        ),
                    );
                    const [ended, others] = workTrouble(steps);
                    const summary = [
                        ended,
                        `Ran ${steps.length} step${steps.length === 1 ? "" : "s"}`,
                        others,
                        duration,
                    ]
                        .filter(Boolean)
                        .join(" · ");
                    row = {
                        ...row,
                        kind: "event",
                        event: {
                            ...last,
                            type: "text",
                            payload: { body: summary, notice: { kind: failed ? "failure" : "steps", summary } },
                        },
                    };
                }
            }
        }
        if (row.kind === "divider" || row.kind === "pending" || row.kind === "quietFold") continues();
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
        const quiet =
            row.kind === "event" &&
            row.event &&
            row.event.type !== "item" &&
            quietSystemEvent(row.event, structuredOnly);
        const failedEvent = quiet && quietNoticeFailure(row.event!, structuredOnly);
        if (
            !quiet ||
            !row.event ||
            (failedEvent && hasFailedNotice(row.event)) ||
            (structuredOnly && failedEvent && !isObject(row.event.payload.notice)) ||
            row.event.payload.quietHousekeeping === true ||
            row.event.payload.quietStandalone === true ||
            needsUser(row.event, !!failedEvent, structuredOnly)
        ) {
            flush();
            result.push(row);
            continue;
        }
        let event =
            row.event.seq === liveSeq
                ? { ...row.event, payload: { ...row.event.payload, quietRunning: true } }
                : row.event;
        const notice = systemNotice(event);
        const running = slowTool(event);
        const rename = event.type === "mission" && event.payload.action === "updated";
        const scope = event.convo_id + (running ? ":" + (stampedSession(event) ?? event.sender) : "");
        const key =
            scope +
            ":" +
            (running
                ? "slow:" + running.tool
                : rename
                  ? "rename:" + event.payload.num
                  : event.type +
                    ":" +
                    (notice
                        ? notice.kind + ":" + notice.summary + ":" + asString(event.payload.body)
                        : JSON.stringify(event.payload)));
        const id = running?.id;
        const start = running?.start ?? 0;
        let matchIndex = -1,
            distance = 90_001;
        for (let i = 0; i < entries.length; i++) {
            const other = entries[i];
            if (id && other.id === id && other.scope === scope) {
                matchIndex = i;
                break;
            }
            if (other.key !== key) continue;
            if (!running) {
                matchIndex = i;
                break;
            }
            if (id && other.id) continue;
            const delta = Math.abs(start - other.start!);
            if (delta < distance) {
                matchIndex = i;
                distance = delta;
            }
        }
        const previous = matchIndex < 0 ? undefined : entries.splice(matchIndex, 1)[0];
        if (running && previous && (!running.description || !running.file)) {
            const prior = slowTool(previous.event);
            if (prior && ((!running.description && prior.description) || (!running.file && prior.file)))
                event = {
                    ...event,
                    payload: {
                        ...event.payload,
                        notice: {
                            ...(event.payload.notice as object),
                            description: running.description || prior.description,
                            file: running.file || prior.file,
                        },
                    },
                };
        }
        if (event.seq === liveSeq) live = event;
        entries.push({
            key,
            scope,
            start,
            id: id || previous?.id,
            event:
                previous && !running && !rename
                    ? {
                          ...event,
                          payload: {
                              ...event.payload,
                              quietRepeat: 1 + Number(previous.event.payload.quietRepeat ?? 1),
                          },
                      }
                    : event,
        });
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
    structuredOnly = false,
) {
    return groupMediaRows(groupSystemRows(rows, visible, sessionRunning, structuredOnly), original, (id) =>
        client.isMediaExpired(id),
    );
}

/** Without a work card, render the original order rather than promoting all notices below
 * the agent reply. Work-bearing turns retain their existing expandable work and live state. */
export function systemThreadRows(turns: readonly Turn[], liveLastTurn: boolean): ThreadRow[] {
    const live = liveLastTurn ? liveTurnOf(turns) : undefined;
    return turns.flatMap((turn) => {
        if (
            turn === live ||
            !turn.events.length ||
            turn.items.length ||
            turn.replies.length ||
            (!turn.notices.length && !turn.events.some(mediaMessage))
        )
            return threadRows([turn], { liveLastTurn: turn === live }).filter(
                // Item notices have an ordered segment inside the turn, except disclosure anchors.
                (row) => row.kind !== "notice" || row.event.type !== "item" || row.event.payload.quietDone === true,
            );
        return [
            ...(turn.operator ? [{ kind: "operator" as const, event: turn.operator }] : []),
            ...turn.events.map((event) => ({ kind: "notice" as const, event })),
        ];
    });
}
