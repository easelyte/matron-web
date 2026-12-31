/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Journal events → operator turns (redesign v6, "Show the work" OFF).
 *
 * A turn is the ordered journal events between one operator message and the next
 * (GENERATIVE-SYSTEM §1). Inside a turn every event lands in exactly one bucket:
 *
 *   steps      tool_output and diff events — the agent's own work (the card's rows)
 *   messages   agent prose, visible between ordered groups of steps
 *   breaks     break-throughs (§6): prompts, permission requests, images, files, tracker
 *              markers, spawn outcomes, unknown event types — rendered after the card
 *   notices    the bridge talking about the session (compaction, idle resume, queued sends,
 *              restarts) — one tertiary line each, outside the agent tile
 *   errors     a turn-ending error (session ended non-zero, couldn't resume) — .mj_TurnError
 *
 * Pure; no React. The bridge publishes its notices as ordinary `text` events, so
 * bridgeTextKind() recognises them by an allowlist of the bridge's fixed wordings. That is a
 * stop-gap until the bridge marks them (see the v6 design handoff, bridge gaps).
 */

import { indicatorStep, payloadStep } from "./activity-text";
import { isPersonSender } from "./room-sender";
import { stampedSession } from "./system-notice";
import { type JournalEvent } from "./types";
import { type Step, type TurnItem } from "./turn-grouping";

export type BridgeTextKind = "notice" | "error";

const SESSION_CONTROL_PATTERNS: readonly RegExp[] = [
    /^🗜️?\s*(Context compacted|\/compact is already queued)/u,
    /^✅\s*Compacted\b/u,
    /^⏳\s*(Session was idle|A restart is pending)/u,
    /^[⚡📬]\s*Sending \/compact/u,
    /^🔄\s*Restarting\b/u,
    /^(Claude|Codex) session restarted\./,
    /^Waiting for turn to finish before restarting\b/,
    /^Session stopped\.$/,
    /^\[Session ended \(exit 0\)\]$/,
    /^👋\s*Logged out\b/u,
];

/** The bridge's own session control notes, recognised by their fixed wordings. */
export function isSessionControlNote(body: string): boolean {
    const text = body.trim();
    return SESSION_CONTROL_PATTERNS.some((pattern) => pattern.test(text));
}

const OTHER_NOTICE_PATTERNS: readonly RegExp[] = [
    /^[⚡📬]\s*(Sending \d+ queued messages?|No queued messages)/u,
    /^✅\s*(Allowed once|Always allowing)\b/u,
    /^🧭\s*This chat is (now|no longer) the Coordinator\b/u,
];

/** Turn-ending errors the bridge reports as text. */
const ERROR_PATTERNS: readonly RegExp[] = [
    /^\[Session ended \(exit (?!0\))-?\d+\)\]$/,
    /^⚠️?\s*(That conversation can no longer be found or resumed|Could not carry on|Could not deliver your (message|answer))/u,
    /^The session couldn[’']t resume\b/,
    /^⚠️?\s*thread\s+\S+\s+already has an active writer\b/u,
];

/** Agent text events routed to the notices rail since page load (ghost-reply diagnostics). */
let noticeTextCount = 0;
export const noticeTextCounter = (): number => noticeTextCount;

export function bridgeTextKind(body: string): BridgeTextKind | null {
    const text = body.trim();
    if (!text) return null;
    if (ERROR_PATTERNS.some((pattern) => pattern.test(text))) return "error";
    if (isSessionControlNote(text) || OTHER_NOTICE_PATTERNS.some((pattern) => pattern.test(text))) return "notice";
    return null;
}

const asString = (value: unknown): string => (typeof value === "string" ? value : "");

export function isOperatorEvent(event: JournalEvent): boolean {
    return event.sender.startsWith("user:");
}

/**
 * An operator event that opens a new turn. An answer to the agent's own question
 * (`prompt_reply`) does not: the agent carries on with the same turn after it, so its steps stay
 * in the same card.
 */
export function isTurnBoundary(event: JournalEvent): boolean {
    return isOperatorEvent(event) && event.type !== "prompt_reply";
}

/** What ran when the operator tapped Stop (`!esc`), told as stopped: Claude reports it as failed. */
export function markStopped(events: readonly JournalEvent[]): JournalEvent[] {
    let stopped = false;
    return events.map((event) => {
        if (isOperatorEvent(event)) stopped = /^!(esc|stop)$/.test(asString(event.payload.body));
        return stopped && event.payload.exit_code === 1 && !event.payload.denied
            ? { ...event, payload: { ...event.payload, exit_code: null } }
            : event;
    });
}

/** A Codex generic completed item the bridge publishes as a one-token code span. */
const CODEX_ITEM_TEXT = /^`([A-Z][A-Za-z0-9 ]{0,79})`$/;

/** Body of an agent text event, or "" when it is not a plain agent text. */
function agentText(event: JournalEvent): string {
    if (event.type !== "text" || isOperatorEvent(event)) return "";
    if (asString(event.payload.fallback_for)) return "";
    return asString(event.payload.body);
}

/**
 * The step a journal event represents, or null. `previousTs` (the preceding event in the turn)
 * approximates the step's duration: the bridge publishes a command at completion and a diff at
 * tool-use time, and neither carries a start time.
 */
export function eventToStep(event: JournalEvent, previousTs?: number, structuredOnly = false): Step | null {
    const payload = event.payload;
    const ms = previousTs !== undefined && event.ts > previousTs ? event.ts - previousTs : undefined;
    if (event.type === "tool_output") {
        const command = asString(payload.command) || asString(payload.tool_name);
        const exit =
            typeof payload.exit_code === "number" ? payload.exit_code : payload.exit_code === null ? null : undefined;
        const status = asString(payload.status);
        const failed =
            payload.denied === true ||
            (typeof exit === "number" && exit !== 0) ||
            status === "failed" ||
            status === "declined";
        return {
            kind: "step",
            id: `e${event.seq}`,
            // Codex's legacy exec transport reports file edits as a `file_change` tool_output.
            tool: command === "file_change" ? "file_change" : "Bash",
            input: { command },
            // exit_code null = the bridge never observed an exit (killed, or the session died
            // under the command): never report that as a pass.
            status: failed ? "failed" : exit === null ? "stopped" : "ok",
            exit,
            ms,
            source: event,
        };
    }
    if (event.type === "diff") {
        const path = asString(payload.display_path) || asString(payload.file_path);
        return {
            kind: "step",
            id: `e${event.seq}`,
            tool: asString(payload.tool) || "Edit",
            input: { path },
            status: "ok",
            added: typeof payload.added === "number" ? payload.added : undefined,
            removed: typeof payload.removed === "number" ? payload.removed : undefined,
            newFile: typeof payload.new_file === "boolean" ? payload.new_file : undefined,
            ms,
            source: event,
        };
    }
    // A tool call the bridge reports as a text line (a Claude subagent's calls, and the parent's
    // Task / WebSearch indicators): `payload.step` from a newer bridge, else the fixed wording.
    const body = agentText(event);
    const indicator =
        event.type === "text" && !isOperatorEvent(event) && !asString(payload.fallback_for)
            ? (payloadStep(payload.step, `e${event.seq}`) ??
              (structuredOnly ? null : indicatorStep(body, `e${event.seq}`)))
            : null;
    if (indicator) return { ...indicator, ms, source: event };
    const codexItem = structuredOnly ? null : CODEX_ITEM_TEXT.exec(body.trim());
    if (codexItem) {
        const name = codexItem[1];
        return {
            kind: "step",
            id: `e${event.seq}`,
            tool: /^web ?search$/i.test(name) ? "WebSearch" : name,
            input: {},
            status: "ok",
            ms,
            source: event,
        };
    }
    return null;
}

export type TurnSegment = { kind: "steps"; items: Step[] } | { kind: "message" | "item"; event: JournalEvent };

export interface Turn {
    /** Stable key: the seq of the turn's first event. */
    key: string;
    /** The operator event that opened the turn; absent for events before the first message. */
    operator?: JournalEvent;
    /** Every non-operator event of the turn, in order (the Show-the-work-ON rendering). */
    events: JournalEvent[];
    /** All steps, for turn-wide summaries. */
    items: TurnItem[];
    segments: TurnSegment[];
    breaks: JournalEvent[];
    /** The operator's answers to the agent's questions during the turn (`prompt_reply`). */
    replies: JournalEvent[];
    /** All visible agent messages, in order. */
    answer: JournalEvent[];
    errors: JournalEvent[];
    notices: JournalEvent[];
    /** ms: operator message (decision §7.5) or the first event → the last event. */
    startTs: number;
    endTs: number;
}

export type ThreadRow =
    { kind: "operator"; event: JournalEvent } | { kind: "turn"; turn: Turn } | { kind: "notice"; event: JournalEvent };

type Classified =
    { bucket: "step"; step: Step } | { bucket: "text"; text: string } | { bucket: "break" | "error" | "notice" };

function classifyAgentEvent(event: JournalEvent, previousTs: number | undefined, structuredOnly: boolean): Classified {
    const step = eventToStep(event, previousTs, structuredOnly);
    if (step) return { bucket: "step", step };
    if (event.type === "text") {
        const body = agentText(event);
        const kind = structuredOnly ? null : bridgeTextKind(body);
        if (kind === "error") return { bucket: "error" };
        if (kind === "notice") return { bucket: "notice" };
        return { bucket: "text", text: body };
    }
    return { bucket: "break" };
}

function emptyTurn(first: JournalEvent, operator?: JournalEvent): Turn {
    return {
        key: String(first.seq),
        operator,
        events: [],
        items: [],
        segments: [],
        breaks: [],
        replies: [],
        answer: [],
        errors: [],
        notices: [],
        startTs: first.ts,
        endTs: first.ts,
    };
}

/** Group visible journal events (already filtered by the timeline) into operator turns. */
export function assembleTurns(
    events: readonly JournalEvent[],
    quiet?: (event: JournalEvent) => boolean,
    mediaMessage?: (event: JournalEvent) => boolean,
    foldStart?: (event: JournalEvent) => boolean,
    structuredOnly = false,
): Turn[] {
    const turns: Turn[] = [];
    let current: Turn | null = null;
    let lastTs: number | undefined;
    // Who speaks for the current turn (its first non-operator sender). In a room with another
    // person, their messages and our agent's never share one turn: the turn's header names one
    // side. The old look only splits on a person; the new look tracks actual text speakers
    // so cards and notices cannot split author runs.
    let speaker: string | undefined;
    // The session a bridge stamped on the turn's first room message (`from_session`): two of our
    // sessions on one box share a sender, so a stamped session that differs (an unstamped first
    // message counts as different) also starts a turn.
    let speakerSession: string | undefined;

    const finish = (): void => {
        if (!current) return;
        const turn = current;
        turns.push(turn);
        current = null;
        speaker = undefined;
        speakerSession = undefined;
    };

    for (const event of markStopped(events)) {
        if (foldStart?.(event)) {
            finish();
            const fold = emptyTurn(event);
            fold.notices.push(event);
            turns.push(fold);
            lastTs = event.ts;
            continue;
        }
        if (isTurnBoundary(event)) {
            finish();
            current = emptyTurn(event, event);
            lastTs = event.ts;
            continue;
        }
        const classified = mediaMessage?.(event)
            ? { bucket: "text" as const, text: "" }
            : quiet?.(event)
              ? { bucket: "notice" as const }
              : classifyAgentEvent(event, lastTs, structuredOnly);
        const message = !quiet || classified.bucket === "text";
        const session = stampedSession(event);
        if (
            current &&
            speaker !== undefined &&
            !isOperatorEvent(event) &&
            message &&
            ((event.sender !== speaker && (quiet || isPersonSender(event.sender) || isPersonSender(speaker))) ||
                (session !== undefined && session !== speakerSession))
        ) {
            finish();
        }
        if (!current) current = emptyTurn(event);
        if (speaker === undefined && message && !isOperatorEvent(event)) {
            speaker = event.sender;
            speakerSession = session;
        }
        const turn = current;
        turn.events.push(event);
        // Duration ends at the turn's last own event: bridge notices don't extend it.
        if (!(event.type === "text" && bridgeTextKind(agentText(event)) === "notice"))
            turn.endTs = Math.max(turn.endTs, event.ts);
        if (isOperatorEvent(event)) {
            turn.replies.push(event);
            lastTs = event.ts;
            continue;
        }
        lastTs = event.ts;
        // In the new look, tracker cards interrupt the ordered work/prose stream. Keep their
        // break/notice classification too, for the flat rendering of turns without work.
        if (quiet && event.type === "item") turn.segments.push({ kind: "item", event });
        switch (classified.bucket) {
            case "step": {
                turn.items.push(classified.step);
                const previous = turn.segments.at(-1);
                if (previous?.kind === "steps") previous.items.push(classified.step);
                else turn.segments.push({ kind: "steps", items: [classified.step] });
                break;
            }
            case "text":
                turn.answer.push(event);
                turn.segments.push({ kind: "message", event });
                break;
            case "break":
                turn.breaks.push(event);
                break;
            case "error":
                turn.errors.push(event);
                break;
            case "notice":
                turn.notices.push(event);
                noticeTextCount += 1;
                break;
        }
    }
    finish();
    return turns;
}

/**
 * A slash command the bridge handles itself (`/status`, `/restart`…) opens a turn with no agent
 * work of its own. While the agent is still busy, the work belongs to the turn before it.
 */
/** Slash commands the bridge answers itself; anything else (a skill) starts agent work. */
const BRIDGE_COMMAND = /^\/(restart|status|compact|stop|start|resume|workdir|help|logout|queue)(\s|$)/;

export function isCommandOnlyTurn(turn: Turn): boolean {
    const body = turn.operator ? asString(turn.operator.payload.body).trim() : "";
    return (
        BRIDGE_COMMAND.test(body) &&
        !turn.items.length &&
        !turn.breaks.length &&
        !turn.replies.length &&
        !turn.answer.length &&
        !turn.errors.length
    );
}

/** The turn live state belongs to: the last one, skipping trailing command-only turns. */
export function liveTurnOf(turns: readonly Turn[]): Turn | undefined {
    let first: Turn | undefined;
    for (let index = turns.length - 1; index >= 0; index -= 1) {
        const turn = turns[index];
        if (!turn.operator && !turn.events.length) continue; // standalone disclosure
        if (!isCommandOnlyTurn(turn)) return turn;
        first = turn;
    }
    return first;
}

/**
 * The thread as rows: each turn's operator bubble, then its agent tile (only when it has
 * anything to show), then its notices in the order they happened.
 */
export function threadRows(turns: readonly Turn[], options: { liveLastTurn?: boolean } = {}): ThreadRow[] {
    const rows: ThreadRow[] = [];
    for (const turn of turns) {
        if (turn.operator) rows.push({ kind: "operator", event: turn.operator });
        if (
            // A live last turn gets its tile before anything is journaled: the running step
            // (a command publishes only when it completes) shows as the card's live line.
            (options.liveLastTurn && turn === liveTurnOf(turns)) ||
            turn.items.length ||
            turn.breaks.length ||
            turn.replies.length ||
            turn.answer.length ||
            turn.errors.length
        ) {
            rows.push({ kind: "turn", turn });
        }
        const trailing = [...turn.notices].sort((left, right) => left.seq - right.seq);
        for (const event of trailing) {
            rows.push({ kind: "notice", event });
        }
    }
    return rows;
}
