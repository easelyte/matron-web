/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The agent spawn consent card: one agent asking to start another session on a box. Drawn in the
 * timeline where the ask was made and, for the tracker item the journal files for the same ask,
 * inside that item's detail. Its own module so both surfaces render the one card.
 */

import type { MatronJournalClient } from "./client";
import React, { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { deferred } from "./lazy";
import { JournalApiError } from "./api";
import type { OffClock } from "./passkeys";
import { ChatsLookContext, type ChatsSkin } from "./chats-look";
import { APPROVE_ON_DEVICE, approvalKeyNote } from "./tracker/format";
import { formatClockTime } from "./date-format";
import {
    coordinatorBadgeText,
    type CoordinatorDecision,
    sessionStopState,
    subscribeSessionStops,
} from "./coordinator-consent";
import { PromptGlyph, ShieldCheckIcon, ShieldXIcon } from "./icons";
import { asString, type EventPayload, type JournalEvent, spawnOutcomeKind, type SpawnOutcomeKind } from "./types";

const ApprovalKeySheet = deferred(
    () => import("./tracker/ApprovalKeySheet").then((m) => m.ApprovalKeySheet),
    () => null,
    false,
);

export const PROMPT_REPLY_CONFIRMATION_TIMEOUT_MS = 10_000;

export const CARD_SEND_FAILED = "Didn't send. Try again.";

/**
 * A card write must settle even if the transport ignores cancellation. The clock and the offline
 * check cover network waits only: a prompt run through `offClock` may take as long as the person
 * needs, and what is sent after it gets a fresh clock.
 */
export async function cardWrite<T>(
    send: (signal: AbortSignal, offClock: OffClock) => Promise<T>,
    parent?: AbortSignal,
): Promise<T> {
    const controller = new AbortController();
    const { signal } = controller;
    const listeners = { signal };
    let deadline: number | undefined; // undefined while the clock is stopped
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = (): void => controller.abort(new Error(CARD_SEND_FAILED));
    const check = (): void => {
        if (deadline !== undefined && (Date.now() >= deadline || navigator.onLine === false)) stop();
    };
    const startClock = (): void => {
        deadline = Date.now() + PROMPT_REPLY_CONFIRMATION_TIMEOUT_MS;
        timer = setTimeout(stop, PROMPT_REPLY_CONFIRMATION_TIMEOUT_MS);
        check();
    };
    const offClock: OffClock = async (prompt) => {
        clearTimeout(timer);
        deadline = undefined;
        const answer = await prompt();
        startClock();
        return answer;
    };
    window.addEventListener("offline", check, listeners);
    document.addEventListener("visibilitychange", check, listeners);
    parent?.addEventListener("abort", stop, listeners);
    try {
        if (parent?.aborted) stop();
        startClock();
        signal.throwIfAborted();
        const aborted = new Promise<never>((_, reject) =>
            signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
        );
        return await Promise.race([send(signal, offClock), aborted]);
    } finally {
        clearTimeout(timer);
        stop();
    }
}

export function PromptTerminalGlyph(): React.ReactElement {
    return (
        <PromptGlyph>
            <path d="m5 7 5 5-5 5" />
            <path d="M13 17h6" />
        </PromptGlyph>
    );
}

/** The same accessible header and plain status rows serve all conversational asks. */
export function promptCardHeader(ts: number, label: string, badge?: React.ReactNode): React.ReactElement {
    return (
        <div className="mj_PromptHeader">
            <span className="mj_PromptLabel">{label}</span>
            {badge}
            <time className="mj_PromptTime" dateTime={new Date(ts).toISOString()}>
                {formatClockTime(ts)}
            </time>
        </div>
    );
}

export function promptStatus(state: string, text: string, textClass = "mj_Muted"): React.ReactElement {
    const failed = state === "failed";
    return (
        <div role={failed ? "alert" : undefined} className={`mj_PromptResolved mj_PromptResolved_${state}`}>
            <span className="mj_PromptGlyph" aria-hidden="true" />
            <span className={failed ? "mj_Muted mj_Error" : textClass}>{text}</span>
        </div>
    );
}

/** Preserve the existing order on the current look; the new chat draws the primary first. */
export function agentConsentButtons(
    skin: ChatsSkin | undefined,
    pending: boolean | AgentSpawnDecision,
    onAnswer: (decision: AgentSpawnDecision) => void,
    denyLabel = skin?.spawnDenyLabel ?? "Deny",
    needsKey = false,
): React.ReactElement {
    const decisions: AgentSpawnDecision[] = skin?.consentDecisions ?? ["deny", "approve"];
    return (
        <div className="mj_PromptOptions">
            {decisions.map((decision) => {
                const approve = decision === "approve";
                return (
                    <button
                        key={decision}
                        type="button"
                        className={approve ? "mj_PromptOption_affirmative" : undefined}
                        disabled={!!pending || (approve && needsKey)}
                        title={approve && needsKey ? APPROVE_ON_DEVICE : undefined}
                        onClick={() => onAnswer(decision)}
                    >
                        {pending === decision ? "Sending…" : approve ? "Approve" : denyLabel}
                    </button>
                );
            })}
        </div>
    );
}

// A journaled agent_spawn card is unanswerable if the bridge minted a malformed payload
// (non-string/empty request_id or task) — rendered as a read-only AgentSpawnCard rather than
// with Approve/Deny buttons nothing can resolve.
export function isAnswerableAgentSpawn(payload: EventPayload): boolean {
    return (
        typeof payload.request_id === "string" &&
        payload.request_id.length > 0 &&
        typeof payload.task === "string" &&
        payload.task.length > 0
    );
}

const SPAWN_OUTCOME_CARD_LABELS: Record<Exclude<SpawnOutcomeKind, "failed">, string> = {
    started: "Started",
    declined: "Denied",
    expired: "Expired",
    unknown: "Request answered",
};

// Plain-text labels for the card's resolved-state row (§ design "Resolved states"). Distinct
// from spawnOutcomeSnippet's emoji-prefixed copy, which is for the standalone timeline row.
function spawnOutcomeCardLabel(payload: EventPayload): string {
    const kind = spawnOutcomeKind(payload);
    if (kind === "failed") {
        return "Didn't work";
    }
    return SPAWN_OUTCOME_CARD_LABELS[kind];
}

export type AgentSpawnDecision = "approve" | "deny";
type AgentSpawnLocalPhase = "idle" | "sending" | "retryable" | "needs-key" | "already-answered" | "gone";

const noopAgentSpawnAnswer = (_decision: AgentSpawnDecision, _signal?: AbortSignal): Promise<void> => Promise.resolve();
const noopAgentSpawnOpen = (): void => undefined;

// Joins the .mj_PromptCard family (§ design "Kind dispatch and components"): same chrome and
// row order as PromptCard so answering doesn't reflow.
//
// Local state machine (§ design "Resolution state"): idle -> sending -> {resolved via the
// DURABLE spawn_outcome event | retryable after PROMPT_REPLY_CONFIRMATION_TIMEOUT_MS with no
// durable event, mirroring PromptCard's confirmation-timeout treatment}. A tap's own POST can
// also fail synchronously: 409 (already answered elsewhere/expired) and 404 (row gone) resolve
// the card immediately with local copy; any other failure (network/transport) goes straight to
// the retryable state. The `outcome` prop (derived from journaled events, no local persistence)
// always wins over local phase — a durable resolution can arrive from another device at any time.
// The card's "Runs" line: the agent, model and effort the child will start with (journal
// protocol.md "What will run"). A value taken from the target box's defaults is marked "(box
// default)" — once, after the first value, when all of them came from the box; else on each.
const SPAWN_AGENT_LABELS: Record<string, string> = { claude: "Claude", codex: "Codex" };

function spawnRunsLabel(payload: EventPayload): string {
    const parts = (["agent", "model", "effort"] as const).flatMap((key) => {
        const value = asString(payload[key]).trim();
        if (!value) return [];
        const text = key === "agent" ? (SPAWN_AGENT_LABELS[value] ?? value) : value;
        return [{ text, boxDefault: payload[`${key}_source`] === "box_default" }];
    });
    const allBoxDefault = parts.length > 0 && parts.every((part) => part.boxDefault);
    return parts
        .map((part, index) =>
            (allBoxDefault ? index === 0 : part.boxDefault) ? `${part.text} (box default)` : part.text,
        )
        .join(" · ");
}

// The chip after the "Runs" line — "opus — Fable limit reached" — when the ask named no model and
// the target box is out of its default's allowance, so the child starts on another (journal
// protocol.md "Fable-limit fallback"). A named model always wins. A reason this client doesn't
// know is left out: the model is still what will run.
function spawnFallbackLabel(payload: EventPayload): string {
    const model = asString(payload.fallback_model).trim();
    if (!model || asString(payload.model).trim()) return "";
    return payload.fallback_reason === "fable_limit" ? `${model} — Fable limit reached` : model;
}

export function AgentSpawnCard({
    event,
    outcome,
    coordinatorDecision,
    isReadOnly = false,
    answersElsewhere = false,
    settled = false,
    onAnswer = noopAgentSpawnAnswer,
    inItem = false,
    idleNote,
    onOpen = noopAgentSpawnOpen,
    onStopSession,
    taskHead,
    denyLabel,
    timeline,
    statusSource,
}: {
    event: JournalEvent;
    outcome: EventPayload | null;
    /** The Coordinator's answer to this card, when it gave one. */
    coordinatorDecision?: CoordinatorDecision;
    isReadOnly?: boolean;
    /** The ask is answered somewhere else on the page (a step-up ask's item buttons): no Approve
     *  or Deny here, but everything else the live card shows. */
    answersElsewhere?: boolean;
    /**
     * The ask has stopped waiting for an answer although no `spawn_outcome` is here yet: the
     * consent item the journal filed for it is closed. The journal closes that item the moment the
     * ask is answered, which for an approval is before the session starts (a sleeping box is woken
     * first), so the outcome can be minutes behind. An answer this card sent and saw accepted then
     * says what the user did; anything else reads as answered elsewhere. A durable outcome still
     * wins over both.
     */
    settled?: boolean;
    onAnswer?: (decision: AgentSpawnDecision, signal?: AbortSignal) => Promise<void>;
    inItem?: boolean;
    idleNote?: string;
    onOpen?: (roomId: string) => void;
    /** Stops the session a Coordinator-approved spawn started. Omitted: no Stop session button. */
    onStopSession?: (convoId: string) => void;
    /** Drawn over the task (the new item detail's "Task" label and Copy). */
    taskHead?: React.ReactNode;
    /** The no button's word; "Deny" unless given (the new item detail says "Decline"). */
    denyLabel?: string;
    timeline?: boolean;
    statusSource?: Pick<MatronJournalClient, "subscribe" | "getSnapshot">;
}): React.ReactElement {
    const skin = useContext(ChatsLookContext);
    const compact = timeline ? skin : undefined;
    const payload = event.payload;
    const task = asString(payload.task);
    const topic = asString(payload.topic);
    const headline = topic || task.split("\n")[0] || "New chat request";
    const fromConvoTitle = asString(payload.from_convo_title);
    const fromName = asString(payload.from_name);
    const targetName = asString(payload.target_name);
    const workdir = asString(payload.workdir);
    const runs = spawnRunsLabel(payload);
    const fallback = spawnFallbackLabel(payload);
    const resolved = outcome !== null;
    const kind = resolved ? spawnOutcomeKind(outcome) : undefined;
    const roomId = resolved ? asString(outcome.room_id) : "";
    // Answered by the Coordinator, the session not started yet: the card is answered, so it must
    // not offer Approve / Deny again. The decision says how, which is more than `settled` knows, so
    // it outranks it. The spawn_outcome, once it lands, still says how it ended.
    const coordinatorAnswered = !resolved && coordinatorDecision !== undefined;
    // Stop session: only for a session the Coordinator let start, once the journal names it.
    const childConvoId = resolved && kind === "started" ? asString(outcome.child_convo_id) : "";
    const stoppableConvoId =
        !isReadOnly && onStopSession && coordinatorDecision?.approved && childConvoId ? childConvoId : undefined;

    const [phase, setPhase] = useState<AgentSpawnLocalPhase>("idle");
    const [keySheetOpen, setKeySheetOpen] = useState(false);
    // The decision of the latest attempt the server accepted, if any. Only `settled` reads it.
    const [accepted, setAccepted] = useState<AgentSpawnDecision | null>(null);
    const phaseRef = useRef(phase);
    // Bugbot/CodeRabbit finding on #23: attempt A's POST can still be in flight when the user
    // retries (attempt B) after A's own confirmation timeout. Every phase transition below is
    // gated on "is my attemptId still the current one?" so a late-settling A can never clobber
    // B's `sending` with a stale `retryable`/`already-answered`/`gone` — which would otherwise
    // re-enable Approve/Deny while B is still pending and invite a duplicate POST. mountedRef
    // additionally guards the promise-settlement handlers (not the setTimeout below, whose
    // cleanup already cancels it on unmount) — mirrors the new-session sheet's
    // agentsRequestIdRef/mountedRef pattern above.
    const attemptIdRef = useRef(0);
    const mountedRef = useRef(false);
    // Aborting the previous attempt's POST before the buttons re-enable narrows the
    // Deny-races-Approve window: without it, a stalled Approve can still be in flight when the
    // confirmation timeout re-enables the row, and a user's corrective Deny then loses the
    // server-side first-arrival race to their own abandoned tap. The abort can't recall bytes the
    // server already received — the durable outcome event stays authoritative for that case.
    const abortRef = useRef<AbortController | null>(null);
    const decisionRef = useRef<AgentSpawnDecision>(undefined);
    const setLocalPhase = (next: AgentSpawnLocalPhase): void => {
        phaseRef.current = next;
        setPhase(next);
    };

    useEffect(() => {
        mountedRef.current = true;
        return (): void => {
            mountedRef.current = false;
            abortRef.current?.abort();
        };
    }, []);

    const handleAnswer = (decision: AgentSpawnDecision): void => {
        if (resolved || settled || coordinatorAnswered || phaseRef.current === "sending") return;
        const attemptId = ++attemptIdRef.current;
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        decisionRef.current = decision;
        setLocalPhase("sending");
        setAccepted(null);
        void onAnswer(decision, controller.signal).then(
            // Ack received; wait for the durable event (or the timeout effect below).
            () => {
                if (mountedRef.current && attemptId === attemptIdRef.current) setAccepted(decision);
            },
            (error: unknown) => {
                // A newer attempt (retry, or another tab) has already moved the phase on —
                // this settlement is stale and must not touch state.
                if (!mountedRef.current || attemptId !== attemptIdRef.current) return;
                if (error instanceof JournalApiError && error.status === 409) setLocalPhase("already-answered");
                else if (error instanceof JournalApiError && error.status === 404) setLocalPhase("gone");
                // A spawn onto a protected box: approving it needs the user's approval key, which
                // only the iPhone and Mac apps hold. Deny still works here.
                else if (
                    error instanceof JournalApiError &&
                    (error.code === "approval_required" || error.code === "approval_invalid")
                ) {
                    setLocalPhase("needs-key");
                    setKeySheetOpen(true);
                } else setLocalPhase("retryable"); // transport/other error -> back to answerable
            },
        );
    };

    useEffect(() => {
        if (inItem || phase !== "sending" || resolved || settled || coordinatorAnswered) return;
        const attemptId = attemptIdRef.current;
        const timer = setTimeout(() => {
            if (attemptId !== attemptIdRef.current) return; // superseded by a newer attempt
            if (phaseRef.current === "sending") {
                abortRef.current?.abort(); // kill the stalled POST before re-enabling the buttons
                setLocalPhase("retryable");
            }
        }, PROMPT_REPLY_CONFIRMATION_TIMEOUT_MS);
        return (): void => clearTimeout(timer);
    }, [inItem, phase, resolved, settled, coordinatorAnswered]);

    // Still waiting on this card: neither a durable outcome, the item flow, nor the Coordinator
    // has answered it.
    const unresolved = !resolved && !coordinatorAnswered;
    const open = unresolved && !settled && !(inItem && accepted);
    const pending = open && phase === "sending" && ((inItem && decisionRef.current) || true);
    const retryNote =
        open &&
        phase === "retryable" &&
        (inItem
            ? promptStatus("failed", CARD_SEND_FAILED)
            : promptStatus("retryable", "Your answer may not have gone through. Tap to try again."));
    const needsKey = open && phase === "needs-key";
    const gone = unresolved && phase === "gone";
    // Settled with no outcome: this card's own accepted answer stands; otherwise the ask was
    // answered elsewhere (or expired), the same fact a 409 reports. An in-flight send never
    // survives a settled ask, so it cannot spin on after the item closed.
    // A Coordinator decision outranks both: it names who answered and how.
    const answeredHere = unresolved && (settled || inItem) && accepted !== null && !gone;
    const alreadyAnswered = unresolved && !gone && !answeredHere && (phase === "already-answered" || settled);
    // Hides the action row for the same reasons a durable resolution does — nothing more to
    // tap — even though these are local-only, never journaled.
    const approved = coordinatorAnswered ? coordinatorDecision.approved : accepted === "approve";
    const pseudoResolved = !unresolved || alreadyAnswered || gone || answeredHere;
    const showActions = !isReadOnly && !answersElsewhere && !pseudoResolved;

    if (compact)
        return (
            <compact.SpawnSystemCard
                source={statusSource}
                childId={childConvoId || roomId}
                icon="↗"
                title={`${fromName || fromConvoTitle || "Assistant"} · ${headline}`}
                where={targetName}
                status={
                    resolved
                        ? spawnOutcomeCardLabel(outcome)
                        : coordinatorAnswered || answeredHere
                          ? approved
                              ? "Approved"
                              : "Declined"
                          : alreadyAnswered || gone
                            ? "Expired"
                            : "Asked"
                }
                task={
                    <>
                        <pre>{task}</pre>
                        {fromConvoTitle && <div>From: {fromConvoTitle}</div>}
                        {workdir && <div>Folder: {workdir}</div>}
                        {runs && <div>Runs: {runs}</div>}
                    </>
                }
                actions={
                    showActions ? agentConsentButtons(compact, pending, handleAnswer, denyLabel, needsKey) : undefined
                }
                menuActions={(finished) => (
                    <>
                        {coordinatorDecision && (
                            <CoordinatorConsentBadge
                                decision={coordinatorDecision}
                                stoppableConvoId={finished ? undefined : stoppableConvoId}
                                onStopSession={onStopSession}
                            />
                        )}
                        {kind === "started" && roomId && (
                            <button type="button" onClick={() => onOpen(roomId)}>
                                Open
                            </button>
                        )}
                    </>
                )}
            >
                {pending && promptStatus("pending", "Sending…")}
                {retryNote}
                {needsKey && promptStatus("retryable", approvalKeyNote(false))}
                {needsKey && keySheetOpen && (
                    <ApprovalKeySheet
                        title={headline}
                        body={task}
                        onBack={() => setKeySheetOpen(false)}
                        onDecline={() => {
                            setKeySheetOpen(false);
                            handleAnswer("deny");
                        }}
                    />
                )}
            </compact.SpawnSystemCard>
        );

    return (
        <div className={`mj_PromptCard mj_PromptCard_spawn`}>
            {promptCardHeader(event.ts, "New chat request")}
            <div className="mj_PromptBody">
                <span className="mj_PromptGlyph" aria-hidden="true">
                    <PromptTerminalGlyph />
                </span>
                <span className="mj_SpawnHeadline">{headline}</span>
            </div>
            <div className="mj_SpawnDetails">
                {!compact && (
                    <div className="mj_SpawnDetail mj_SpawnDetail_from">
                        <span className="mj_SpawnDetail_label">From</span>
                        <span className="mj_SpawnDetail_value">
                            {fromConvoTitle}
                            {fromConvoTitle && fromName ? " · " : ""}
                            {fromName}
                        </span>
                    </div>
                )}
                <div className="mj_SpawnDetail mj_SpawnDetail_target">
                    <span className="mj_SpawnDetail_label">Target</span>
                    <span className="mj_SpawnDetail_value">{targetName}</span>
                </div>
                <div className="mj_SpawnDetail mj_SpawnDetail_folder">
                    <span className="mj_SpawnDetail_label">Folder</span>
                    <span className="mj_SpawnDetail_value">{workdir}</span>
                </div>
                {(runs || fallback) && (
                    <div className="mj_SpawnDetail mj_SpawnDetail_runs">
                        <span className="mj_SpawnDetail_label">Runs</span>
                        <span className="mj_SpawnDetail_runsValues">
                            {runs && <span className="mj_SpawnDetail_value">{runs}</span>}
                            {fallback && <span className="mj_SpawnDetail_fallback">{fallback}</span>}
                        </span>
                    </div>
                )}
            </div>
            {taskHead}
            <pre className="mj_SpawnTask">{task}</pre>
            {coordinatorDecision && (
                <CoordinatorConsentBadge
                    decision={coordinatorDecision}
                    stoppableConvoId={stoppableConvoId}
                    onStopSession={onStopSession}
                />
            )}
            {/* A read-only card (sub-chat transcript viewer) never shows live Approve/Deny — it
                mirrors PromptCard's own isReadOnly gate (§ Task-1-review scope A). */}
            {showActions && agentConsentButtons(compact, pending, handleAnswer, denyLabel, needsKey)}
            {pending && promptStatus("pending", "Sending…")}
            {showActions && idleNote && phase === "idle" && promptStatus("idle", idleNote)}
            {retryNote}
            {needsKey && promptStatus("retryable", approvalKeyNote(false))}
            {needsKey && keySheetOpen && (compact || denyLabel === "Decline") && (
                <ApprovalKeySheet
                    title={headline}
                    body={task}
                    onBack={() => setKeySheetOpen(false)}
                    onDecline={() => {
                        setKeySheetOpen(false);
                        handleAnswer("deny");
                    }}
                />
            )}
            {alreadyAnswered && promptStatus("expired", "Already answered or timed out.", "mj_Answered")}
            {gone && promptStatus("gone", "That request is gone.", "mj_Answered")}
            {(coordinatorAnswered || answeredHere) &&
                promptStatus(
                    approved ? "approved" : "declined",
                    approved ? "Approved. Starting the chat." : SPAWN_OUTCOME_CARD_LABELS.declined,
                    "mj_Answered",
                )}
            {resolved && (
                <div className={`mj_PromptResolved mj_PromptResolved_${kind}`}>
                    <span className="mj_PromptGlyph" aria-hidden="true" />
                    <span className="mj_Answered">{spawnOutcomeCardLabel(outcome)}</span>
                    {kind === "started" && roomId && (
                        <button type="button" className="mj_SpawnOpenButton" onClick={() => onOpen(roomId)}>
                            Open
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

// "Approved by the Coordinator — <reason>" on a spawn card the Coordinator answered, with Stop
// session once the session it let start is running: the one tap that overrules the Coordinator.
function CoordinatorConsentBadge({
    decision,
    stoppableConvoId,
    onStopSession,
}: {
    decision: CoordinatorDecision;
    stoppableConvoId?: string;
    onStopSession?: (convoId: string) => void;
}): React.ReactElement {
    const stop = useSyncExternalStore(subscribeSessionStops, () =>
        stoppableConvoId ? sessionStopState(stoppableConvoId) : undefined,
    );
    const text = coordinatorBadgeText(decision);
    return (
        <div className="mj_CoordinatorBadge" data-decision={decision.approved ? "approve" : "decline"}>
            <span className="mj_CoordinatorBadge_line" title={text}>
                {decision.approved ? (
                    <ShieldCheckIcon className="mj_CoordinatorBadge_glyph" aria-hidden="true" />
                ) : (
                    <ShieldXIcon className="mj_CoordinatorBadge_glyph" aria-hidden="true" />
                )}
                <span className="mj_CoordinatorBadge_text">{text}</span>
            </span>
            {stoppableConvoId && onStopSession && stop && (
                <div className="mj_CoordinatorBadge_stop">
                    {stop.kind === "idle" || stop.kind === "failed" ? (
                        <>
                            <button
                                type="button"
                                className="mj_CoordinatorBadge_stopButton"
                                data-action="stop-session"
                                onClick={() => onStopSession(stoppableConvoId)}
                            >
                                Stop chat
                            </button>
                            {stop.kind === "failed" && (
                                <span className="mj_CoordinatorBadge_error" role="alert">
                                    {stop.message}
                                </span>
                            )}
                        </>
                    ) : stop.kind === "sending" ? (
                        <span className="mj_Muted">Stopping…</span>
                    ) : (
                        <span className="mj_CoordinatorBadge_sent">Stop sent to the chat</span>
                    )}
                </div>
            )}
        </div>
    );
}
