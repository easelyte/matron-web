/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    type AgentRosterEntry,
    coerceParentId,
    type Conversation,
    enforceToolLogTtl,
    eventSnippet,
    type JournalEvent,
    MESSAGE_EVENT_TYPES,
    type PendingMessage,
    type SnapshotResponse,
} from "./types";
import { eventToStep } from "./turn-assembly";
import { counted } from "./unread-rule";

const DATABASE_VERSION = 3;
// Bytes of queued attachments and voice notes, keyed by the outbox row's localId. Kept apart from
// the outbox rows so listing the outbox never reads megabytes of media.
const MEDIA_STORE = "outboxMedia";
// The tracker as last loaded (the For you list and the item threads that were opened), kept so
// they can be read with no connection. Out-of-line keys; each value is `{ savedAt, value }`.
const TRACKER_STORE = "trackerCache";
/** How many item threads are kept for offline reading; the oldest saved go first. */
export const TRACKER_CACHE_ITEMS = 50;
const TRACKER_ITEM_PREFIX = "item:";

/** Something the tracker loaded, with when it was loaded. */
export interface TrackerCacheEntry<T> {
    savedAt: number;
    value: T;
}

/** The browser would not open the local store. It says nothing about the session, which stays. */
export class LocalStoreError extends Error {}

/**
 * Another tab still runs a version that keeps the store at its old layout, so this one cannot open
 * it. `cleared` resolves once that tab is gone and the store can be opened, and rejects with a
 * LocalStoreError if the store's upgrade then fails.
 */
export class OlderTabError extends Error {
    public constructor(public readonly cleared: Promise<void>) {
        super("Matron is open in another tab or window on an older version. Close it, then reload this one.");
        // The caller may not wait for it.
        cleared.catch(() => undefined);
    }
}

// Rows per expireToolLogs transaction (see there).
const EXPIRE_CHUNK_ROWS = 500;
const CURSOR_KEY = "cursor";
const SNAPSHOT_AGENTS_KEY = "snapshot_agents";
const BACKFILL_KEY = "subchat_backfill_v1";
const OUTCOME_BACKFILL_KEY = "session_outcome_backfill_v1";
const OUTCOME_BACKFILL_ATTEMPT_KEY = "session_outcome_backfill_attempt_v1";
const OUTCOME_BACKFILL_ATTEMPT_VERSION = 1;
const OUTCOME_BACKFILL_RETRY_MS = 24 * 60 * 60 * 1_000;
const BACKFILL_ERROR_KEY = "subchat_backfill_error";
// Set once this store holds every room's membership: by any full snapshot, or by the one-off
// backfill for a store that synced before membership was kept.
const MEMBERSHIP_BACKFILL_KEY = "room_membership_backfill_v1";
const PEOPLE_BACKFILL_KEY = "people_chat_backfill_v1";

/** The room-membership keys a snapshot row or a membership `convo_meta` frame carries, cleaned;
 *  a key that is absent (not a room, or not a membership change) stays absent. */
function membershipFrom(source: {
    participants?: unknown;
    participant_convos?: unknown;
}): Pick<Conversation, "participants" | "participant_convos"> {
    const membership: Pick<Conversation, "participants" | "participant_convos"> = {};
    if (Array.isArray(source.participants)) {
        membership.participants = source.participants.filter((id): id is number => Number.isSafeInteger(id));
    }
    if (Array.isArray(source.participant_convos)) {
        membership.participant_convos = source.participant_convos.filter(
            (id): id is string => typeof id === "string" && id !== "",
        );
    }
    return membership;
}

function hasValidSessionOutcome(value: unknown): value is Conversation["session_outcome"] {
    return value === null || typeof value === "string";
}

/** A background-work lease worth keeping: a positive epoch ms on a waiting state, else undefined. */
function backgroundLease(state: unknown, until: unknown): number | undefined {
    return state === "waiting" && typeof until === "number" && Number.isSafeInteger(until) && until > 0
        ? until
        : undefined;
}

function validateSnapshotRows(snapshot: SnapshotResponse): void {
    if (!snapshot || !Array.isArray(snapshot.conversations)) throw new Error("malformed snapshot");
    // replaceWithSnapshot writes snapshot.seq as the durable cursor, and the resync that follows a
    // malformed or oversized replay relies on that cursor being clean. Reject a snapshot whose seq is
    // not a usable cursor (NaN, non-integer, negative) before the destructive replace, rather than
    // store it and send it back to the server on reconnect.
    if (!Number.isSafeInteger(snapshot.seq) || snapshot.seq < 0) throw new Error("malformed snapshot seq");
    for (const summary of snapshot.conversations) {
        if (!summary || typeof summary.id !== "string") throw new Error("malformed snapshot element");
        if (
            Object.prototype.hasOwnProperty.call(summary, "session_outcome") &&
            !hasValidSessionOutcome(summary.session_outcome)
        ) {
            throw new Error("malformed session_outcome in snapshot element");
        }
    }
}

function sealsOutcomeBackfill(snapshot: SnapshotResponse): boolean {
    return (
        snapshot.capabilities?.includes("session_outcome") === true ||
        snapshot.conversations.some((summary) => summary.session_outcome != null)
    );
}

function recordOutcomeBackfillResult(meta: IDBObjectStore, snapshot: SnapshotResponse): void {
    if (sealsOutcomeBackfill(snapshot)) {
        meta.put(true, OUTCOME_BACKFILL_KEY);
        meta.delete(OUTCOME_BACKFILL_ATTEMPT_KEY);
    } else {
        // An outcome-incapable server must not permanently seal the migration. Remember this
        // versioned attempt so startup does not fetch the same legacy snapshot on every launch,
        // then retry periodically (or immediately after a future migration-version bump).
        meta.put({ version: OUTCOME_BACKFILL_ATTEMPT_VERSION, attemptedAt: Date.now() }, OUTCOME_BACKFILL_ATTEMPT_KEY);
    }
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
    });
}

export function transactionDone(transaction: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
        transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction was aborted"));
    });
}

function emptyConversation(id: string, timestamp: number): Conversation {
    return {
        id,
        title: "",
        session_state: "running",
        session_outcome: null,
        last_seq: 0,
        unread_count: 0,
        snippet: "",
        created_at: timestamp,
        parent_convo_id: null,
        last_ts: timestamp,
        read_up_to_seq: 0,
        agent_kind: null,
        summary: "",
        summary_updated_at: 0,
    };
}

/**
 * How many stored messages of the event's conversation, after `seq` and up to the event, count as
 * unread. History fetched ahead of the replay is left out: those rows count when they are applied.
 */
async function unreadAfter(eventStore: IDBObjectStore, event: JournalEvent, seq: number): Promise<number> {
    const storedEvents = (await requestResult(
        eventStore.index("byConversation").getAll(event.convo_id),
    )) as JournalEvent[];
    return storedEvents.filter((candidate) => candidate.seq > seq && candidate.seq <= event.seq && counted(candidate))
        .length;
}

/**
 * Folds one newly applied journal row into its conversation row (mutated in place). Shared by the
 * single-row and batched apply paths so both derive the sidebar state identically. `eventStore` is
 * the same transaction's events store, which already holds this row, so a read marker counts
 * unread against everything applied so far, including earlier rows of the same batch.
 */
async function applyEventToConversation(
    conversation: Conversation,
    event: JournalEvent,
    eventStore: IDBObjectStore,
    marked?: (conversationId: string) => boolean,
): Promise<void> {
    // Diagnostic: a live append that is not newer than the conversation's newest seq means
    // out-of-order delivery, which can hide a reply until the next repaint from history.
    if (event.seq <= conversation.last_seq) {
        console.debug("matron:seq-order", { convo: event.convo_id, seq: event.seq, lastSeq: conversation.last_seq });
    }
    conversation.last_seq = Math.max(conversation.last_seq, event.seq);
    // last_ts (the conversation-list sort key and the "last activity" time)
    // advances ONLY on a MESSAGE event — see the message branch below. A
    // meta/status/read_marker frame must not resurface a conversation to the
    // top of the list or bump its timestamp past a stale preview line, since
    // those frames never refresh the snippet. Mirrors the server's last_ts
    // (journal.js: ts of the newest MESSAGE_TYPES event). last_seq above is
    // still monotonic for the merge/read-cursor invariants; only ordering
    // drops it as the primary key.

    if (event.type === "convo_meta") {
        if (typeof event.payload.title === "string") conversation.title = event.payload.title;
        const system = event.payload.system;
        if (
            typeof system === "string" &&
            (system.startsWith("people_chat:") || system.startsWith("people_chat_agent:"))
        )
            conversation.system = system;
        if (event.payload.chat_kind === "people") {
            conversation.chat_kind = "people";
            conversation.session_state = "done";
        }
        if (event.payload.people_chat)
            conversation.people_chat = event.payload.people_chat as Conversation["people_chat"];
        if (typeof event.payload.people_chat_session === "string")
            conversation.people_chat_session = event.payload.people_chat_session;
        if (event.payload.people_chat_agent)
            conversation.people_chat_agent = event.payload.people_chat_agent as Conversation["people_chat_agent"];
        if (typeof event.payload.auto_title === "string" || event.payload.auto_title === null) {
            conversation.auto_title = event.payload.auto_title;
        }
        let incomingParent = coerceParentId(event.payload.parent_convo_id);
        if (incomingParent === conversation.id) incomingParent = null;
        if (conversation.parent_convo_id == null && incomingParent) {
            conversation.parent_convo_id = incomingParent;
        }
        // The owning box rides the meta (the journal always stamps the connection's device), so a
        // conversation born live knows its box before the next snapshot.
        const box = event.payload.agent_device_id;
        if (typeof box === "number" && Number.isFinite(box)) conversation.agent_device_id = box;
        if ("agent_device_name" in event.payload) {
            const name = event.payload.agent_device_name;
            conversation.agent_device_name = typeof name === "string" ? name : null;
        }
        // Room membership: a present value replaces the stored one; an absent key keeps it.
        Object.assign(conversation, membershipFrom(event.payload));
        // agent_kind rides convo_meta so a live-created codex/claude row is
        // marked immediately. Mutable last-write-wins (a
        // claude<->codex switch re-emits it); an omitted/blank value leaves
        // the recorded kind untouched.
        if (typeof event.payload.agent_kind === "string" && event.payload.agent_kind) {
            conversation.agent_kind = event.payload.agent_kind;
        }
        // kind is fixed at creation; a meta that carries it says what the journal decided, and
        // one without it (an older journal, a membership-only meta) leaves the row as it is.
        if ("kind" in event.payload) {
            const kind = event.payload.kind;
            conversation.kind = typeof kind === "string" && kind ? kind : null;
        }
        // A journal retitle says which mission now names the conversation; a meta without the key
        // (the bridge's own rename) leaves the stored number as it is.
        if ("mission_num" in event.payload) {
            const num = event.payload.mission_num;
            conversation.mission_num = typeof num === "number" && Number.isInteger(num) && num > 0 ? num : null;
        }
        // The pinned digest rides convo_meta so the summary surface refreshes live
        // instead of only at /snapshot. The always-both-keys guarantee holds
        // only for bridge-originated convo_upsert frames — server-authored convo_meta
        // variants (a membership change, a spawn room) carry just what changed — so the
        // presence guards are load-bearing, not defensive padding.
        if (typeof event.payload.summary === "string") {
            // Assign on ANY string including "", so a cleared digest clears the surface.
            const changed = event.payload.summary !== conversation.summary;
            conversation.summary = event.payload.summary;
            const updatedAt = event.payload.summary_updated_at;
            if (typeof updatedAt === "number" && Number.isFinite(updatedAt)) {
                conversation.summary_updated_at = updatedAt;
            } else if (changed) {
                // New text arriving with no usable time (an intermediate server that
                // learned `summary` but not `summary_updated_at`): 0 = unknown, which
                // renders no age label. Keeping the previous stamp would date fresh
                // content by the digest it replaced — exactly the lie this field exists
                // to prevent. An unchanged summary keeps the stamp it already has.
                conversation.summary_updated_at = 0;
            }
        }
    } else if (event.type === "session_status" && typeof event.payload.state === "string") {
        conversation.session_state = event.payload.state;
        // Every status rewrites the lease: only a waiting one that carries it keeps it.
        const until = backgroundLease(event.payload.state, event.payload.background_until);
        if (until !== undefined) conversation.background_until = until;
        else delete conversation.background_until;
        if (hasValidSessionOutcome(event.payload.session_outcome)) {
            conversation.session_outcome = event.payload.session_outcome;
        }
    } else if (MESSAGE_EVENT_TYPES.has(event.type)) {
        // Snippet and last_ts advance together, so the displayed "last
        // message" line can never dangle out of sync with the row's slot.
        conversation.last_ts = Math.max(conversation.last_ts ?? 0, event.ts);
        // What the other person and their own agent say to each other is folded in the chat.
        const notice = event.payload?.notice as { kind?: unknown } | null | undefined;
        if (notice?.kind !== "chat.own_agent") conversation.snippet = eventSnippet(event.type, event.payload ?? {});
        const step = event.sender.startsWith("user:") || event.payload == null ? null : eventToStep(event);
        if (step) {
            // Capped: only a sentence is ever derived from it (the last argument of a read).
            const input = Object.fromEntries(
                Object.entries(step.input).map(([key, value]) => [key, String(value ?? "").slice(0, 300)]),
            );
            conversation.last_step = { tool: step.tool, input };
        } else delete conversation.last_step;
        // As on the journal, the first message in a chat whose synced mark is its one unread
        // takes the mark's place: the stored messages after the read point are only this one.
        if (
            counted(event) &&
            !(
                conversation.unread_count === 1 &&
                !conversation.parent_convo_id &&
                marked?.(event.convo_id) &&
                (await unreadAfter(eventStore, event, conversation.read_up_to_seq)) === 1
            )
        ) {
            conversation.unread_count += 1;
        }
    } else if (event.type === "read_marker") {
        const upToSeq = typeof event.payload.up_to_seq === "number" ? event.payload.up_to_seq : 0;
        conversation.read_up_to_seq = Math.max(conversation.read_up_to_seq, upToSeq);
        const unread = await unreadAfter(eventStore, event, upToSeq);
        // As on the journal: a bridge's read marker leaves a synced mark, which counts as 1 in a
        // top-level chat with nothing unread. The user's own read marker clears the mark.
        const keepsMark =
            !event.sender.startsWith("user:") && !conversation.parent_convo_id && marked?.(event.convo_id);
        conversation.unread_count = unread || (keepsMark ? 1 : 0);
    }
}

function matchesOwnPendingMessage(event: JournalEvent, pending: PendingMessage, ownSender: string): boolean {
    const isText = event.type === "text" && typeof event.payload.body === "string";
    const isAttachment = event.type === "file" || event.type === "image";
    const localId = typeof event.payload.local_id === "string" ? event.payload.local_id : undefined;
    const pendingKind = pending.kind ?? "text";
    return (
        (isText || isAttachment) &&
        event.sender === ownSender &&
        localId === pending.localId &&
        event.convo_id === pending.convoId &&
        pendingKind === event.type
    );
}

type SnapshotConversation = SnapshotResponse["conversations"][number];

export function snapshotAcknowledges(row: SnapshotConversation, pending: PendingMessage): boolean {
    return (
        !!row.people_chat &&
        row.id === pending.convoId &&
        (pending.kind ?? "text") === "text" &&
        row.last_message?.payload?.local_id === pending.localId
    );
}

/**
 * Takes `localId` out of the queued `rows` (oldest first): the row it was, and the files sent
 * together with it as they now are. See `discardOutboxRow`.
 */
export function withoutQueuedRow(
    rows: PendingMessage[],
    localId: string,
    sent: ReadonlySet<string>,
): { gone?: PendingMessage; renumbered: PendingMessage[] } {
    const gone = rows.find((row) => row.localId === localId);
    const batch = gone?.batch;
    if (!gone || !batch) return { gone, renumbered: [] };
    const siblings = rows.filter((row) => row !== gone && row.batch?.id === batch.id);
    if (siblings.some((row) => sent.has(row.localId))) return { gone, renumbered: [] };
    const renumbered = siblings.map((row, index) => {
        const { batch: _batch, ...alone } = row;
        const next: PendingMessage =
            siblings.length > 1
                ? { ...alone, batch: { id: batch.id, index: index + 1, total: siblings.length } }
                : alone;
        return index === 0 && gone.caption && !next.caption ? { ...next, caption: gone.caption } : next;
    });
    return { gone, renumbered };
}

/** `message` with the batch place and caption the stored row has now. */
function withStoredPlace(message: PendingMessage, stored: PendingMessage): PendingMessage {
    const { batch: _batch, caption: _caption, ...rest } = message;
    return {
        ...rest,
        ...(stored.batch ? { batch: stored.batch } : {}),
        ...(stored.caption ? { caption: stored.caption } : {}),
    };
}

export class JournalDatabase {
    private constructor(
        private readonly database: IDBDatabase,
        private readonly ownSender: string,
    ) {}

    /** A later build has upgraded the store: it may hold queued sends only that build can finish. */
    public get newer(): boolean {
        return this.database.version > DATABASE_VERSION;
    }

    /** Whether a chat carries a Mark unread the journal counts; set by the client while sync is on. */
    public marked?: (conversationId: string) => boolean;

    public static open(serverUrl: string, userId: number, username: string): Promise<JournalDatabase> {
        const name = `matron-journal:${serverUrl}:${userId}`;
        const open = (version?: number): Promise<JournalDatabase> =>
            new Promise((resolve, reject) => {
                const request = indexedDB.open(name, version);
                request.onupgradeneeded = () => {
                    const db = request.result;
                    if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
                    if (!db.objectStoreNames.contains("conversations")) {
                        db.createObjectStore("conversations", { keyPath: "id" });
                    }
                    if (!db.objectStoreNames.contains("events")) {
                        const events = db.createObjectStore("events", { keyPath: ["convo_id", "seq"] });
                        events.createIndex("byConversation", "convo_id", { unique: false });
                    }
                    if (!db.objectStoreNames.contains("outbox")) {
                        const outbox = db.createObjectStore("outbox", { keyPath: "localId" });
                        outbox.createIndex("byConversation", "convoId", { unique: false });
                    }
                    if (!db.objectStoreNames.contains(MEDIA_STORE)) db.createObjectStore(MEDIA_STORE);
                    if (!db.objectStoreNames.contains(TRACKER_STORE)) db.createObjectStore(TRACKER_STORE);
                };
                // Set once blocked: the request is still going, but the caller has been answered.
                let blocked: { cleared: () => void; failed: (error: Error) => void } | undefined;
                request.onsuccess = () => {
                    if (blocked) {
                        request.result.close();
                        blocked.cleared();
                    } else resolve(new JournalDatabase(request.result, `user:${username}`));
                };
                request.onerror = () => {
                    if (blocked) blocked.failed(new LocalStoreError(request.error?.message));
                    else reject(request.error);
                };
                // A tab still running an older version holds the store at its old layout. Once it is gone the
                // upgrade finishes by itself, and the next load opens.
                request.onblocked = () => {
                    const settled = new Promise<void>((cleared, failed) => (blocked = { cleared, failed }));
                    reject(new OlderTabError(settled));
                };
            });
        return open(DATABASE_VERSION)
            .catch((error: unknown) => {
                // A later build upgraded the store, and this older one is back (a rollback, or a cached
                // copy). Upgrades only ever add stores, so what this build uses is there: open it as it is.
                if ((error as DOMException | null)?.name === "VersionError") return open();
                throw error;
            })
            .catch((error: unknown) => {
                if (error instanceof OlderTabError) throw error;
                throw new LocalStoreError(error instanceof Error ? error.message : "Could not open the local journal");
            });
    }

    public close(): void {
        this.database.close();
    }

    public async cursor(): Promise<number | undefined> {
        const transaction = this.database.transaction("meta", "readonly");
        const value = await requestResult(transaction.objectStore("meta").get(CURSOR_KEY));
        await transactionDone(transaction);
        return typeof value === "number" ? value : undefined;
    }

    public async snapshotAgents(): Promise<AgentRosterEntry[]> {
        const transaction = this.database.transaction("meta", "readonly");
        const value = await requestResult(transaction.objectStore("meta").get(SNAPSHOT_AGENTS_KEY));
        await transactionDone(transaction);
        return Array.isArray(value) ? value : [];
    }

    public async backfillParentLinks(snapshot: SnapshotResponse): Promise<void> {
        validateSnapshotRows(snapshot);
        const summaries = snapshot.conversations;

        // A malformed freshness field (null/NaN/non-number last_seq) makes the terminal-state merge
        // for THAT row unassessable. We must NOT reject the whole snapshot (that would block valid
        // parent-link repair for every other row; the "parent-link backfill
        // unchanged" contract). Instead: repair parent links for all rows, skip only the unassessable
        // session_state/session_outcome write, and DEFER sealing the completion key so the reconcile retries rather
        // than sealing a possibly-stale state (phase-1 review — P3 Fail Visible / V6 Classify Errors).
        let deferredForMalformedFreshness = false;
        const transaction = this.database.transaction(["conversations", "meta"], "readwrite");
        try {
            const conversations = transaction.objectStore("conversations");
            for (const summary of summaries) {
                const existing = (await requestResult(conversations.get(summary.id))) as Conversation | undefined;
                if (!existing) continue;
                // Normalize both sides through coerceParentId, existing-first (immutable link), and reject
                // a self-parent so the backfill can't persist the invalid state (P33, phase-1 review B2).
                let link = coerceParentId(existing.parent_convo_id) ?? coerceParentId(summary.parent_convo_id);
                if (link === summary.id) link = null;
                existing.parent_convo_id = link;
                if (typeof summary.session_state === "string" || summary.session_outcome !== undefined) {
                    if (typeof summary.last_seq === "number" && Number.isFinite(summary.last_seq)) {
                        // Preserve locally-newer terminal state (cross-tab shared-IndexedDB stale-snapshot guard).
                        if (summary.last_seq >= existing.last_seq) {
                            if (typeof summary.session_state === "string") {
                                existing.session_state = summary.session_state;
                                const until = backgroundLease(summary.session_state, summary.background_until);
                                if (until !== undefined) existing.background_until = until;
                                else delete existing.background_until;
                            }
                            if (summary.session_outcome !== undefined) {
                                existing.session_outcome = summary.session_outcome;
                            }
                        }
                    } else {
                        deferredForMalformedFreshness = true; // skip this row's state/outcome; defer sealing below.
                    }
                }
                conversations.put(existing);
            }
            // Seal completion only on a fully-assessable run. If any row had a malformed freshness field,
            // leave the outcome key unset so startup retries (the puts already committed are idempotent).
            if (!deferredForMalformedFreshness) {
                const meta = transaction.objectStore("meta");
                meta.put(true, BACKFILL_KEY);
                recordOutcomeBackfillResult(meta, snapshot);
            }
            await transactionDone(transaction);
        } catch (error) {
            try {
                transaction.abort();
            } catch {
                // The transaction is already aborting or complete.
            }
            throw error;
        }
        if (deferredForMalformedFreshness) {
            // Durable evidence of the degraded reconcile (P3 Fail Visible); the unset key drives the retry.
            await this.recordBackfillError("malformed last_seq in snapshot — terminal-state merge deferred for retry");
        }
    }

    public async markBackfillDone(snapshot: SnapshotResponse): Promise<void> {
        validateSnapshotRows(snapshot);
        const transaction = this.database.transaction("meta", "readwrite");
        const meta = transaction.objectStore("meta");
        meta.put(true, BACKFILL_KEY);
        recordOutcomeBackfillResult(meta, snapshot);
        await transactionDone(transaction);
    }

    public async backfillDone(): Promise<boolean> {
        const transaction = this.database.transaction("meta", "readonly");
        // Installs sealed by the parent-link-only migration intentionally lack this newer key and
        // must reconcile once more to recover session_outcome values missed by an older client.
        const done = Boolean(await requestResult(transaction.objectStore("meta").get(OUTCOME_BACKFILL_KEY)));
        await transactionDone(transaction);
        return done;
    }

    public async outcomeBackfillDue(): Promise<boolean> {
        const transaction = this.database.transaction("meta", "readonly");
        const meta = transaction.objectStore("meta");
        const [done, attempt] = await Promise.all([
            requestResult(meta.get(OUTCOME_BACKFILL_KEY)),
            requestResult(meta.get(OUTCOME_BACKFILL_ATTEMPT_KEY)),
        ]);
        await transactionDone(transaction);
        if (done) return false;
        if (
            !attempt ||
            typeof attempt !== "object" ||
            (attempt as { version?: unknown }).version !== OUTCOME_BACKFILL_ATTEMPT_VERSION ||
            typeof (attempt as { attemptedAt?: unknown }).attemptedAt !== "number"
        ) {
            return true;
        }
        return Date.now() - (attempt as { attemptedAt: number }).attemptedAt >= OUTCOME_BACKFILL_RETRY_MS;
    }

    public async recordBackfillError(reason: string): Promise<void> {
        const transaction = this.database.transaction("meta", "readwrite");
        transaction.objectStore("meta").put({ ts: Date.now(), reason }, BACKFILL_ERROR_KEY);
        await transactionDone(transaction);
    }

    public async replaceWithSnapshot(snapshot: SnapshotResponse): Promise<void> {
        validateSnapshotRows(snapshot);
        const transaction = this.database.transaction(
            ["meta", "conversations", "events", "outbox", MEDIA_STORE],
            "readwrite",
        );
        const conversations = transaction.objectStore("conversations");
        const existingRows = (await requestResult(conversations.getAll())) as Conversation[];
        const existingParents = new Map(
            existingRows.map((conversation) => {
                const parentId = coerceParentId(conversation.parent_convo_id);
                return [conversation.id, parentId === conversation.id ? null : parentId] as const;
            }),
        );
        // The recorded last step survives a snapshot of the very state it was recorded in (same
        // last_seq, snippet and last_ts). Anything newer drops it: the preview then reads the
        // snippet, behind the raw-text guard.
        const existingSteps = new Map(
            existingRows
                .filter((conversation) => conversation.last_step)
                .map((conversation) => [conversation.id, conversation] as const),
        );
        conversations.clear();
        const events = transaction.objectStore("events");
        const snapshotRows = new Map(snapshot.conversations.map((row) => [row.id, row]));
        const outbox = transaction.objectStore("outbox");
        const pendingMessages = (await requestResult(outbox.getAll())) as PendingMessage[];
        const priorByConversation = new Map<string, JournalEvent[]>();
        for (const message of pendingMessages) {
            const row = snapshotRows.get(message.convoId);
            let gone = row ? snapshotAcknowledges(row, message) : message.peopleDeviceId === undefined;
            if (!gone && message.peopleDeviceId !== undefined) {
                // Older clients could store a live echo and crash before removing its outbox row.
                // Preserve that evidence before replacing the local history.
                let prior = priorByConversation.get(message.convoId);
                if (!prior) {
                    prior = (await requestResult(
                        events.index("byConversation").getAll(message.convoId),
                    )) as JournalEvent[];
                    priorByConversation.set(message.convoId, prior);
                }
                gone = prior.some((event) => matchesOwnPendingMessage(event, message, this.ownSender));
            }
            if (!gone) continue;
            outbox.delete(message.localId);
            transaction.objectStore(MEDIA_STORE).delete(message.localId);
        }
        events.clear();
        // `row`, not `summary`: rows themselves now carry a `summary` field (the pinned
        // digest), and `summary.summary` would read as a typo.
        for (const { last_message, ...row } of snapshot.conversations) {
            let incomingParent = coerceParentId(row.parent_convo_id);
            if (incomingParent === row.id) incomingParent = null;
            const previous = existingSteps.get(row.id);
            const keepStep =
                previous &&
                previous.last_seq === row.last_seq &&
                previous.snippet === row.snippet &&
                previous.last_ts === (row.last_ts ?? row.created_at);
            conversations.put({
                ...row,
                ...(keepStep ? { last_step: previous.last_step } : {}),
                parent_convo_id: existingParents.get(row.id) ?? incomingParent ?? null,
                last_ts: row.last_ts ?? row.created_at,
                // The journal sends no read point: -1 when unknown. A synced mark's lone count is taken
                // as the mark's own.
                read_up_to_seq:
                    row.read_up_to_seq ?? (row.unread_count === (this.marked?.(row.id) ? 1 : 0) ? row.last_seq : -1),
            } satisfies Conversation);
        }
        const meta = transaction.objectStore("meta");
        meta.put(snapshot.seq, CURSOR_KEY);
        if (snapshot.agents !== undefined) meta.put(snapshot.agents, SNAPSHOT_AGENTS_KEY);
        meta.put(true, MEMBERSHIP_BACKFILL_KEY);
        meta.put(true, PEOPLE_BACKFILL_KEY);
        await transactionDone(transaction);
    }

    /** Whether this store synced before room membership was kept and has not had it filled in. */
    public async roomMembershipBackfillDue(): Promise<boolean> {
        const transaction = this.database.transaction("meta", "readonly");
        const done = Boolean(await requestResult(transaction.objectStore("meta").get(MEMBERSHIP_BACKFILL_KEY)));
        await transactionDone(transaction);
        return !done;
    }

    /**
     * Copies each room's membership from a snapshot onto the stored rows, once. Nothing else on a
     * row changes. A row that already holds membership from a live frame newer than the snapshot
     * row keeps it.
     */
    public async backfillRoomMembership(snapshot: SnapshotResponse): Promise<void> {
        validateSnapshotRows(snapshot);
        const transaction = this.database.transaction(["conversations", "meta"], "readwrite");
        try {
            const conversations = transaction.objectStore("conversations");
            for (const summary of snapshot.conversations) {
                const membership = membershipFrom(summary);
                if (membership.participants === undefined && membership.participant_convos === undefined) continue;
                const existing = (await requestResult(conversations.get(summary.id))) as Conversation | undefined;
                if (!existing) continue;
                const storedIsNewer =
                    existing.participant_convos !== undefined &&
                    !(typeof summary.last_seq === "number" && summary.last_seq >= existing.last_seq);
                if (storedIsNewer) continue;
                conversations.put({ ...existing, ...membership });
            }
            transaction.objectStore("meta").put(true, MEMBERSHIP_BACKFILL_KEY);
            await transactionDone(transaction);
        } catch (error) {
            try {
                transaction.abort();
            } catch {
                // The transaction is already aborting or complete.
            }
            throw error;
        }
    }

    public async peopleChatBackfillDue(): Promise<boolean> {
        const tx = this.database.transaction("meta", "readonly");
        return !(await requestResult(tx.objectStore("meta").get(PEOPLE_BACKFILL_KEY)));
    }

    /** Fill in metadata ignored by older clients without advancing the replay cursor. */
    public async backfillPeopleChats(snapshot: SnapshotResponse): Promise<void> {
        validateSnapshotRows(snapshot);
        const { backfillPeopleChats } = await import("./people-chat-storage");
        await backfillPeopleChats(this.database, snapshot, PEOPLE_BACKFILL_KEY);
    }

    public async reset(): Promise<void> {
        // Every store, including any a later build added.
        const stores = Array.from(this.database.objectStoreNames);
        const transaction = this.database.transaction(stores, "readwrite");
        for (const store of stores) transaction.objectStore(store).clear();
        await transactionDone(transaction);
    }

    /**
     * Keeps something the tracker just loaded (`"inbox"`, or `"item:<number>"` for one item's
     * thread) for reading with no connection. Only the most recently saved item threads are kept.
     */
    public async putTrackerCache(key: string, value: unknown, now = Date.now()): Promise<void> {
        const transaction = this.database.transaction(TRACKER_STORE, "readwrite");
        const store = transaction.objectStore(TRACKER_STORE);
        store.put({ savedAt: now, value } satisfies TrackerCacheEntry<unknown>, key);
        if (key.startsWith(TRACKER_ITEM_PREFIX)) {
            const range = IDBKeyRange.bound(TRACKER_ITEM_PREFIX, `${TRACKER_ITEM_PREFIX}\uffff`);
            const keys = await requestResult(store.getAllKeys(range));
            if (keys.length > TRACKER_CACHE_ITEMS) {
                const entries = (await requestResult(store.getAll(range))) as TrackerCacheEntry<unknown>[];
                const oldestFirst = keys
                    .map((entryKey, index) => ({ entryKey, savedAt: entries[index]?.savedAt ?? 0 }))
                    .sort((a, b) => a.savedAt - b.savedAt);
                for (const { entryKey } of oldestFirst.slice(0, keys.length - TRACKER_CACHE_ITEMS)) {
                    store.delete(entryKey);
                }
            }
        }
        await transactionDone(transaction);
    }

    /** What putTrackerCache last kept under `key`, with when it was loaded. */
    public async trackerCache<T>(key: string): Promise<TrackerCacheEntry<T> | undefined> {
        const transaction = this.database.transaction(TRACKER_STORE, "readonly");
        const entry: unknown = await requestResult(transaction.objectStore(TRACKER_STORE).get(key));
        await transactionDone(transaction);
        if (typeof entry !== "object" || entry === null) return undefined;
        const { savedAt, value } = entry as Partial<TrackerCacheEntry<T>>;
        return typeof savedAt === "number" && value !== undefined ? { savedAt, value } : undefined;
    }

    /** As `conversations` last found them: the sessions behind people chats, and their helpers. */
    public peopleSessions: Conversation[] = [];

    public async conversations(): Promise<Conversation[]> {
        const transaction = this.database.transaction("conversations", "readonly");
        const conversations = (await requestResult(
            transaction.objectStore("conversations").getAll(),
        )) as Conversation[];
        await transactionDone(transaction);
        const sessions = new Set(conversations.flatMap((row) => (row.people_chat_session ? row.id : [])));
        const inside = (row: Conversation): boolean => sessions.has(row.id) || sessions.has(row.parent_convo_id ?? "");
        this.peopleSessions = conversations.filter(inside);
        // The private activity log stays in the store for a future explicit activity link.
        return conversations
            .filter((row) => !row.people_chat_agent && !row.system?.startsWith("people_chat_agent:") && !inside(row))
            .sort((left, right) => {
                const activity = (right.last_ts ?? right.created_at) - (left.last_ts ?? left.created_at);
                // Tie-break by the immutable id, NOT last_seq: last_seq advances on
                // every frame, so a last_seq tie-break would let a non-message event
                // resurface a conversation whose last_ts ties another's. The server
                // and the Apple app break the tie on last_seq; the id keeps this
                // ordering total and stable across non-message frames instead, at
                // the cost of differing from them only when two newest messages
                // share a millisecond.
                return activity || (right.id < left.id ? -1 : right.id > left.id ? 1 : 0);
            });
    }

    public async events(conversationId: string): Promise<JournalEvent[]> {
        const transaction = this.database.transaction("events", "readonly");
        const events = (await requestResult(
            transaction.objectStore("events").index("byConversation").getAll(conversationId),
        )) as JournalEvent[];
        await transactionDone(transaction);
        return events.map((event) => enforceToolLogTtl(event)).sort((left, right) => left.seq - right.seq);
    }

    public async putHistory(events: JournalEvent[]): Promise<void> {
        if (events.length === 0) return;
        const hasEcho = events.some((event) => this.canAcknowledgePeopleEcho(event));
        const transaction = this.database.transaction(
            hasEcho ? ["events", "outbox", "conversations"] : ["events"],
            "readwrite",
        );
        const store = transaction.objectStore("events");
        for (const event of events) {
            store.put(enforceToolLogTtl(event));
            if (hasEcho) await this.acknowledgePeopleEcho(event, transaction);
        }
        await transactionDone(transaction);
    }

    private canAcknowledgePeopleEcho(event: JournalEvent): boolean {
        return (
            event.type === "text" &&
            event.sender === this.ownSender &&
            typeof event.payload.local_id === "string" &&
            !!event.payload.local_id
        );
    }

    private async acknowledgePeopleEcho(event: JournalEvent, tx: IDBTransaction, peopleChat = false): Promise<void> {
        if (!this.canAcknowledgePeopleEcho(event)) return;
        const outbox = tx.objectStore("outbox");
        const pending = (await requestResult(outbox.get(event.payload.local_id as string))) as
            PendingMessage | undefined;
        if (!pending || !matchesOwnPendingMessage(event, pending, this.ownSender)) return;
        if (!peopleChat && pending.peopleDeviceId === undefined) {
            const row = (await requestResult(tx.objectStore("conversations").get(event.convo_id))) as
                Conversation | undefined;
            if (!row?.people_chat) return;
        }
        outbox.delete(pending.localId);
    }

    /** Applies one strictly ordered replay/live row and advances the durable cursor atomically. */
    public async applyJournal(incomingEvent: JournalEvent): Promise<boolean> {
        const [applied] = await this.applyJournalBatch([incomingEvent]);
        return applied ?? false;
    }

    /**
     * Applies a run of strictly ordered rows in one transaction and returns, per row, whether it
     * was newly applied (false = at or below the durable cursor, a duplicate). Same result as
     * calling applyJournal once per row in order, since a later row sees every earlier row's
     * writes, but a replay of thousands of rows costs a few commits instead of thousands. The
     * cursor only moves forward, to the highest applied seq, and the run commits or fails as a
     * whole, so a failed transaction leaves the cursor where it was and the rows are replayed.
     */
    public async applyJournalBatch(incomingEvents: JournalEvent[]): Promise<boolean[]> {
        if (incomingEvents.length === 0) return [];
        const stores = ["meta", "conversations", "events"];
        const hasEcho = incomingEvents.some((event) => this.canAcknowledgePeopleEcho(event));
        if (hasEcho) stores.push("outbox");
        const transaction = this.database.transaction(stores, "readwrite");
        const meta = transaction.objectStore("meta");
        const conversations = transaction.objectStore("conversations");
        const events = transaction.objectStore("events");
        let cursor = (await requestResult(meta.get(CURSOR_KEY))) as number | undefined;
        const touched = new Map<string, Conversation>();
        const results: boolean[] = [];
        for (const incomingEvent of incomingEvents) {
            const event = enforceToolLogTtl(incomingEvent);
            if (cursor !== undefined && event.seq <= cursor) {
                console.debug("matron:seq-dropped", { convo: event.convo_id, seq: event.seq, cursor });
                results.push(false);
                continue;
            }
            let conversation = touched.get(event.convo_id);
            if (!conversation) {
                const existing = (await requestResult(conversations.get(event.convo_id))) as Conversation | undefined;
                conversation = existing ?? emptyConversation(event.convo_id, event.ts);
                touched.set(event.convo_id, conversation);
            }
            events.put(event);
            if (hasEcho && conversation.people_chat) await this.acknowledgePeopleEcho(event, transaction, true);
            await applyEventToConversation(conversation, event, events, this.marked);
            cursor = event.seq;
            results.push(true);
        }
        if (!results.includes(true)) {
            // Every row was a duplicate: no writes were needed, so abort instead of committing.
            transaction.abort();
            try {
                await transactionDone(transaction);
            } catch {
                // The abort is deliberate.
            }
            return results;
        }
        for (const conversation of touched.values()) conversations.put(conversation);
        meta.put(cursor, CURSOR_KEY);
        await transactionDone(transaction);
        return results;
    }

    /** Read up to `upToSeq`; `unreadCount` is the journal's own count when it sends one. */
    public async markLocallyRead(conversationId: string, upToSeq: number, unreadCount = 0): Promise<void> {
        const transaction = this.database.transaction("conversations", "readwrite");
        const store = transaction.objectStore("conversations");
        const conversation = (await requestResult(store.get(conversationId))) as Conversation | undefined;
        if (conversation) {
            // A synced mark's lone count, with no read point known yet (a snapshot sends none), is
            // taken as the mark's own, as when a snapshot is installed with the mark known. A chat
            // that began live knows its read point, even 0. A count of 0 means all of it is read.
            const lone = conversation.read_up_to_seq < 0 && unreadCount === 1 && this.marked?.(conversationId);
            conversation.unread_count = unreadCount;
            conversation.read_up_to_seq = Math.max(
                lone || !unreadCount ? conversation.last_seq : conversation.read_up_to_seq,
                upToSeq,
            );
            store.put(conversation);
        }
        await transactionDone(transaction);
    }

    public async addToOutbox(message: PendingMessage): Promise<void> {
        const transaction = this.database.transaction("outbox", "readwrite");
        transaction.objectStore("outbox").put(message);
        await transactionDone(transaction);
    }

    /**
     * Queues attachments with their bytes, all in one transaction: a multi-file send is stored
     * whole or not at all. Rejects (a full disk shows up here as a QuotaExceededError) without
     * leaving any of it behind.
     */
    public async queueMedia(entries: { message: PendingMessage; bytes: ArrayBuffer }[]): Promise<void> {
        if (entries.length === 0) return;
        const transaction = this.database.transaction(["outbox", MEDIA_STORE], "readwrite");
        const done = transactionDone(transaction);
        try {
            for (const { message, bytes } of entries) {
                transaction.objectStore(MEDIA_STORE).put(bytes, message.localId);
                transaction.objectStore("outbox").put(message);
            }
        } catch (error) {
            // A put can throw synchronously (bytes that cannot be cloned): drop what was written.
            done.catch(() => undefined);
            try {
                transaction.abort();
            } catch {
                // Already aborting.
            }
            throw error;
        }
        await done;
    }

    /** The stored bytes of a queued attachment; undefined once uploaded, or for a row queued without. */
    public async mediaBytes(localId: string): Promise<ArrayBuffer | undefined> {
        const transaction = this.database.transaction(MEDIA_STORE, "readonly");
        const value: unknown = await requestResult(transaction.objectStore(MEDIA_STORE).get(localId));
        await transactionDone(transaction);
        // Not `instanceof`: the bytes come back from a structured clone, which may be another realm's.
        return typeof (value as ArrayBuffer | undefined)?.byteLength === "number" ? (value as ArrayBuffer) : undefined;
    }

    /** Which queued attachments still have their bytes stored here. */
    public async storedMediaIds(): Promise<Set<string>> {
        const transaction = this.database.transaction(MEDIA_STORE, "readonly");
        const keys = await requestResult(transaction.objectStore(MEDIA_STORE).getAllKeys());
        await transactionDone(transaction);
        return new Set(keys.filter((key): key is string => typeof key === "string"));
    }

    /**
     * Saves an attachment row and, in the same transaction, drops its stored bytes: used once the
     * upload has an id on the server, after which only the row is needed to finish the send. Its
     * place among the files sent with it, and its caption, stay as they are stored now: a file
     * discarded during the upload has renumbered the rest. A row discarded meanwhile stays gone.
     */
    public async markMediaUploaded(message: PendingMessage): Promise<void> {
        const transaction = this.database.transaction(["outbox", MEDIA_STORE], "readwrite");
        const outbox = transaction.objectStore("outbox");
        const stored = (await requestResult(outbox.get(message.localId))) as PendingMessage | undefined;
        if (stored) outbox.put(withStoredPlace(message, stored));
        transaction.objectStore(MEDIA_STORE).delete(message.localId);
        await transactionDone(transaction);
    }

    /**
     * Saves an attachment row whose upload failed, unless another tab has uploaded or discarded it
     * since it was read: then the stored row is the truth and is left alone.
     */
    public async markMediaRefused(message: PendingMessage): Promise<void> {
        const transaction = this.database.transaction("outbox", "readwrite");
        const outbox = transaction.objectStore("outbox");
        const stored = (await requestResult(outbox.get(message.localId))) as PendingMessage | undefined;
        if (stored && !stored.blobRef) outbox.put(withStoredPlace(message, stored));
        await transactionDone(transaction);
    }

    /**
     * Deletes one queued row with its bytes, and returns it as it was. Files sent together with it
     * are renumbered as the smaller set they now are, and keep the text that rode on it, unless one
     * of them is in `sent`. One transaction, so two discards at once cannot undo each other.
     */
    public async discardOutboxRow(localId: string, sent: ReadonlySet<string>): Promise<PendingMessage | undefined> {
        const transaction = this.database.transaction(["outbox", MEDIA_STORE], "readwrite");
        const outbox = transaction.objectStore("outbox");
        const rows = ((await requestResult(outbox.getAll())) as PendingMessage[]).sort(
            (left, right) => left.createdAt - right.createdAt,
        );
        outbox.delete(localId);
        transaction.objectStore(MEDIA_STORE).delete(localId);
        const { gone, renumbered } = withoutQueuedRow(rows, localId, sent);
        for (const row of renumbered) outbox.put(row);
        await transactionDone(transaction);
        return gone;
    }

    public async deleteOutboxRows(localIds: string[]): Promise<void> {
        if (localIds.length === 0) return;
        const transaction = this.database.transaction(["outbox", MEDIA_STORE], "readwrite");
        const outbox = transaction.objectStore("outbox");
        const media = transaction.objectStore(MEDIA_STORE);
        for (const localId of localIds) {
            outbox.delete(localId);
            media.delete(localId);
        }
        await transactionDone(transaction);
    }

    public async outbox(conversationId?: string): Promise<PendingMessage[]> {
        const transaction = this.database.transaction("outbox", "readonly");
        const store = transaction.objectStore("outbox");
        const values = (await requestResult(
            conversationId ? store.index("byConversation").getAll(conversationId) : store.getAll(),
        )) as PendingMessage[];
        await transactionDone(transaction);
        return values.sort((left, right) => left.createdAt - right.createdAt);
    }

    public async adoptPeopleSend(localId: string, deviceId: number): Promise<PendingMessage | undefined> {
        const { adoptPeopleSend } = await import("./people-chat-storage");
        return adoptPeopleSend(this.database, localId, deviceId);
    }

    public async refusePeopleSend(localId: string, reason: string): Promise<PendingMessage | undefined> {
        const { refusePeopleSend } = await import("./people-chat-storage");
        return refusePeopleSend(this.database, localId, reason);
    }

    // A replayed echo lacks the sending device, and a live one can come from another tab
    // of the same device. Identical bodies cannot prove which request was accepted.
    public async reconcileOwnMessage(event: JournalEvent): Promise<string | null> {
        const localId = typeof event.payload.local_id === "string" ? event.payload.local_id : undefined;
        if (!localId) return null;
        const transaction = this.database.transaction(["outbox", MEDIA_STORE], "readwrite");
        const outbox = transaction.objectStore("outbox");
        const pending = (await requestResult(outbox.get(localId))) as PendingMessage | undefined;
        const matchesPending = pending ? matchesOwnPendingMessage(event, pending, this.ownSender) : false;
        if (matchesPending) {
            outbox.delete(localId);
            transaction.objectStore(MEDIA_STORE).delete(localId);
        }
        await transactionDone(transaction);
        return matchesPending ? localId : null;
    }

    public async reconcilePersistedOwnMessages(): Promise<string[]> {
        const transaction = this.database.transaction(["events", "outbox", MEDIA_STORE], "readwrite");
        const outbox = transaction.objectStore("outbox");
        const pendingMessages = (await requestResult(outbox.getAll())) as PendingMessage[];
        const removed: string[] = [];
        // A pending message only matches an event of its own conversation, so read just those
        // conversations through the byConversation index rather than the whole events store.
        const byConversation = transaction.objectStore("events").index("byConversation");
        const eventsByConvo = new Map<string, JournalEvent[]>();
        for (const pending of pendingMessages) {
            // Any row can have arrived without this device hearing of it: a message, text or
            // attachment, whose echo was lost with the connection is not echoed again when it is
            // resent (the journal drops the duplicate), so the stored events are the only proof.
            // An attachment with no upload yet cannot have been sent.
            if (pending.attachState === "uploading") continue;
            let events = eventsByConvo.get(pending.convoId);
            if (!events) {
                events = (await requestResult(byConversation.getAll(pending.convoId))) as JournalEvent[];
                eventsByConvo.set(pending.convoId, events);
            }
            if (!events.some((event) => matchesOwnPendingMessage(event, pending, this.ownSender))) continue;
            outbox.delete(pending.localId);
            transaction.objectStore(MEDIA_STORE).delete(pending.localId);
            removed.push(pending.localId);
        }
        await transactionDone(transaction);
        return removed;
    }

    public async expireToolLogs(now = Date.now(), chunkSize = EXPIRE_CHUNK_ROWS): Promise<void> {
        // Walks the store in bounded chunks, each its own short transaction, and rewrites only the
        // rows that actually expire. The store holds every row this device has received, so one
        // transaction over all of it would hold the events lock for seconds and stall every read
        // and write queued behind it (opening a conversation, applying live frames, sign-out).
        // Between chunks it yields a macrotask so those transactions run first.
        let after: IDBValidKey | undefined;
        for (;;) {
            const transaction = this.database.transaction("events", "readwrite");
            const store = transaction.objectStore("events");
            const request = store.openCursor(after === undefined ? undefined : IDBKeyRange.lowerBound(after, true));
            let seen = 0;
            let last: IDBValidKey | undefined;
            await new Promise<void>((resolve, reject) => {
                request.onsuccess = () => {
                    const cursor = request.result;
                    if (!cursor) {
                        resolve();
                        return;
                    }
                    const event = cursor.value as JournalEvent;
                    const expired = enforceToolLogTtl(event, now);
                    if (expired !== event) cursor.update(expired);
                    last = cursor.primaryKey;
                    seen += 1;
                    if (seen >= chunkSize) resolve();
                    else cursor.continue();
                };
                request.onerror = () => reject(request.error ?? new Error("IndexedDB cursor failed"));
            });
            await transactionDone(transaction);
            if (seen < chunkSize || last === undefined) return;
            after = last;
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
    }
}
