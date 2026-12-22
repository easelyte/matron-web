/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Coordinator consent approval, as the cards show it. When the user lets the Coordinator answer
 * chat and spawn asks (Settings → Coordinator), the journal appends a client-only
 * `consent_decision` event on the card's conversation for each one it answers: `{kind,
 * request_id | room_id + target_device_id, decision, by, convo_id, reason}`. The timeline draws a
 * one-line notice for it (coordinator-notices.tsx), and the card it is about carries a badge:
 * "Approved by the Coordinator — <reason>". A spawn the Coordinator let start can be stopped from
 * its card with one tap, which sends `/stop` into the spawned session's own conversation.
 */

import { agentChatAskId, agentChatCardKey, parseAgentChatRequest } from "./agent-chat";
import { isLiveDeviceKey } from "./passkeys";
import { asString, type EventPayload, findSpawnConsentRows, type JournalEvent, type SpawnConsentRows } from "./types";

export interface CoordinatorDecision {
    kind: "chat" | "spawn";
    approved: boolean;
    /** The Coordinator's reason on one line, or "" when it gave none. */
    reason: string;
    /** `<room_id>/<target_device_id>` for a chat, the `request_id` for a spawn. */
    askId: string;
}

/** Every run of line breaks becomes one space, blank lines included. */
export function oneLineConsentReason(value: unknown): string {
    return asString(value)
        .split(/[\n\v\f\r\u0085\u2028\u2029]+/)
        .join(" ")
        .trim();
}

/** A `consent_decision` payload, or null when it names no kind, decision or ask. */
export function parseConsentDecision(payload: EventPayload): CoordinatorDecision | null {
    const kind = asString(payload.kind);
    const decision = asString(payload.decision);
    if ((kind !== "chat" && kind !== "spawn") || (decision !== "approve" && decision !== "decline")) return null;
    let askId: string;
    if (kind === "chat") {
        const roomId = asString(payload.room_id);
        const device = payload.target_device_id;
        if (!roomId || typeof device !== "number" || !Number.isSafeInteger(device)) return null;
        askId = agentChatAskId({ roomId, targetDeviceId: device });
    } else {
        askId = asString(payload.request_id);
        if (!askId) return null;
    }
    return { kind, approved: decision === "approve", reason: oneLineConsentReason(payload.reason), askId };
}

/** "Approved automatically: <reason>" / "Declined automatically". */
export function coordinatorBadgeText(decision: Pick<CoordinatorDecision, "approved" | "reason">): string {
    const line = decision.approved ? "Approved automatically" : "Declined automatically";
    return decision.reason ? `${line}: ${decision.reason}` : line;
}

function spawnRequestId(event: JournalEvent): string {
    return event.type === "permission_request" && asString(event.payload.kind) === "agent_spawn"
        ? asString(event.payload.request_id)
        : "";
}

/**
 * The Coordinator's answers, keyed by the card they are about (agentChatCardKey). A renewed ask
 * reuses its key (a fresh chat ask after a decline or an expiry), so a decision always lands on
 * the latest card for it seen before the decision.
 */
export function readCoordinatorDecisions(events: readonly JournalEvent[]): ReadonlyMap<string, CoordinatorDecision> {
    const decisions = new Map<string, CoordinatorDecision>();
    const latestChatCard = new Map<string, string>();
    const latestSpawnCard = new Map<string, string>();
    for (const event of events) {
        if (event.type === "permission_request") {
            const chat = parseAgentChatRequest(event.payload);
            if (chat) {
                latestChatCard.set(agentChatAskId(chat), agentChatCardKey(event));
                continue;
            }
            const requestId = spawnRequestId(event);
            if (requestId) latestSpawnCard.set(requestId, agentChatCardKey(event));
            continue;
        }
        if (event.type !== "consent_decision") continue;
        const decision = parseConsentDecision(event.payload);
        if (!decision) continue;
        const card = (decision.kind === "chat" ? latestChatCard : latestSpawnCard).get(decision.askId);
        if (card) decisions.set(card, decision);
    }
    return decisions;
}

/**
 * findSpawnConsentRows, plus the Coordinator's answer to the card it found: the tracker item's
 * copy of the card carries the same badge as the timeline's.
 */
export function spawnConsentRowsIn(events: readonly JournalEvent[], requestId: string): SpawnConsentRows {
    const rows = findSpawnConsentRows(events, requestId);
    if (!rows.request) return rows;
    const coordinatorDecision = readCoordinatorDecisions(events).get(agentChatCardKey(rows.request));
    return coordinatorDecision ? { ...rows, coordinatorDecision } : rows;
}

// ── Stop session ──────────────────────────────────────────────────────────────────────────────
// Where a Stop session tap is, per spawned conversation. In memory only (the stopped session's
// own chat is the durable record), and outside the card so a card that scrolls away and back
// keeps its state. Signing out forgets it all (resetSessionStops), so the next account never
// sees another account's "Stop sent"; a send still in flight then lands nowhere.

export type SessionStopState =
    { kind: "idle" } | { kind: "sending" } | { kind: "sent" } | { kind: "failed"; message: string };

const IDLE: SessionStopState = { kind: "idle" };
const stopStates = new Map<string, SessionStopState>();
const stopListeners = new Set<() => void>();
// Bumped by resetSessionStops, so a send that started before a sign-out cannot write its answer
// into the next session's state.
let stopGeneration = 0;

function setStopState(convoId: string, state: SessionStopState): void {
    stopStates.set(convoId, state);
    for (const listener of stopListeners) listener();
}

export function subscribeSessionStops(listener: () => void): () => void {
    stopListeners.add(listener);
    return () => stopListeners.delete(listener);
}

export function sessionStopState(convoId: string): SessionStopState {
    return stopStates.get(convoId) ?? IDLE;
}

/**
 * Stop session: sends `/stop` into the spawned session's conversation. Once sent it stays settled
 * (the session's own chat says it stopped); a failure can be tried again.
 */
export async function stopSpawnedSession(convoId: string, send: (convoId: string) => Promise<boolean>): Promise<void> {
    const current = sessionStopState(convoId).kind;
    if (current === "sending" || current === "sent") return;
    const generation = stopGeneration;
    setStopState(convoId, { kind: "sending" });
    let sent = false;
    try {
        sent = await send(convoId);
    } catch {
        sent = false;
    }
    if (generation !== stopGeneration) return;
    setStopState(convoId, sent ? { kind: "sent" } : { kind: "failed", message: "Couldn't send the stop. Try again." });
}

/** Forget every Stop session tap: on sign-out (MatronJournalClient.logout), and between tests. */
export function resetSessionStops(): void {
    stopGeneration += 1;
    stopStates.clear();
    for (const listener of stopListeners) listener();
}

// ── The switch (Settings → Coordinator) ───────────────────────────────────────────────────────

/** `transfer_consent` from a GET or PUT /coordinator body; undefined from a journal without the switch. */
export function parseCoordinatorTransferConsent(raw: unknown): boolean | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const consent = (raw as { transfer_consent?: unknown }).transfer_consent;
    return typeof consent === "boolean" ? consent : undefined;
}

/** `own_box_transfers` from a GET or PUT /coordinator body; undefined from a journal without the switch. */
export function parseCoordinatorOwnBoxTransfers(raw: unknown): boolean | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const consent = (raw as { own_box_transfers?: unknown }).own_box_transfers;
    return typeof consent === "boolean" ? consent : undefined;
}

/** `consent` from a GET or PUT /coordinator body; undefined from a journal without the switch. */
export function parseCoordinatorConsent(raw: unknown): boolean | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const consent = (raw as { consent?: unknown }).consent;
    return typeof consent === "boolean" ? consent : undefined;
}

// ── Approval keys (Settings → Coordinator) ────────────────────────────────────────────────────

/**
 * Whether the account has a live approval key, from GET /approval-keys `{keys}`. With one, the
 * journal takes a change of the Coordinator or of its consent switches only with a statement
 * signed by a key attached to the calling device; the web app holds no key, so those rows are
 * changed on a phone or desktop app instead. As on the journal, a key is live exactly while
 * `revoked_at` is null; keys do not expire. `enabled` is not consulted: with keys switched off on the
 * journal, an account that has keys still fails closed (no nonce, so no signed change can pass).
 * Undefined for an answer it cannot read.
 */
export function parseApprovalKeyLock(raw: unknown): boolean | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const keys = (raw as { keys?: unknown }).keys;
    if (!Array.isArray(keys)) return undefined;
    // A passkey never turns the guards on: only a key on a phone or Mac does.
    return keys.some((key) => !!key && typeof key === "object" && isLiveDeviceKey(key as Record<string, unknown>));
}

/** What Settings says where the account's approval key locks a Coordinator change. */
export const COORDINATOR_LOCKED =
    "Change this on your iPhone or Mac. Your account's approval key protects the Coordinator settings.";

/** A journal error that means "this change needs a signed approval". */
export function needsApproval(error: unknown): boolean {
    const code = (error as { code?: unknown } | null)?.code;
    return code === "approval_required" || code === "approval_invalid";
}
