/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { SHARE_DOC, answerTo, isDocAsk, readDocShareAsk } from "./types";
import type { PeopleChat, PeopleFile } from "./types";
import { QUEUE_HISTORY_PAGE_SIZE, isQueueEvent, queueAllows, type QueueChoice } from "./queue-command";
import type { QueueCard } from "./queued-release";
import type { AvatarPreviewStore, LoadAvatarPreview } from "./Avatar";
import type { WaitingAnswers } from "./new/page/waiting";
import type { SessionOptions } from "./new-session";
import { newestSeq } from "./stay-reading";
import {
    JOURNAL_ATTACHMENTS_MAX,
    JOURNAL_BODY_MAX,
    bodyTooLongMessage,
    JournalApi,
    JournalApiError,
    isMediaExpiredError,
    isTrackerNotFound,
    knownErrorMessage,
    loadMatronConfig,
    parseBoxDefaultsState,
    parseBoxStatus,
    parseUserDefaults,
} from "./api";
import type { Contact, ContactInvite, InviteAskAnswer, InviteAskDecision, InviteOpened } from "./contacts";
import { shareableInviteLink } from "./contact-link";
import { JournalConnection } from "./connection";
import { FilesApi } from "./files/filesApi";
import { viewingConvoId, watchTabFocus } from "./viewing";
import { effectiveUnread, makeIdSetStore, type IdSetStore } from "./conversation-flags";
import {
    COORDINATOR_LOCKED,
    parseApprovalKeyLock,
    parseCoordinatorConsent,
    parseCoordinatorTransferConsent,
    parseCoordinatorOwnBoxTransfers,
    resetSessionStops,
    spawnConsentRowsIn,
} from "./coordinator-consent";
import { isBoxDevice } from "./boxes";
import { getLook } from "./look";
import { JournalDatabase, LocalStoreError, OlderTabError, type TrackerCacheEntry } from "./database";
import { mergeSessionStatus } from "./status";
import {
    accountStatement,
    createPasskey,
    keyIdOf,
    passkeyAnswers,
    passkeyFailureMessage,
    passkeyStateChanged,
    readPasskeyView,
    readStoredPasskey,
    signWithPasskey,
    type OffClock,
    tapStatement,
    toBase64Url,
    writeStoredPasskey,
    fingerprintOf,
    type PasskeyApproval,
    type PasskeyPhase,
    type PasskeyView,
    type StoredPasskey,
    type TapTarget,
} from "./passkeys";
import type { Routine, RoutineDraft } from "./routines";
import { isValidZone } from "./date-format";
import { newestOwnMessageSeq } from "./jump-to-message";
import { VoiceNoteLookups } from "./voice-note-lookups";
import { othersLinkMessage, parseOwnTrackerUrl, parseTrackerLinkPath, type TrackerLinkPath } from "./link-path";
import {
    DEFAULT_PIN_LIMIT,
    markPinImportDone,
    movedPinOrder,
    parsePinList,
    parsePinsResponse,
    pinErrorMessage,
    pinImportDone,
    pinsFromContainer,
    planPinImport,
    readCachedPins,
    writeCachedPins,
} from "./pins";
import {
    isAgentRoomTitle,
    isCommand,
    isStartCommand,
    NEW_CONVERSATION_STALE_MS,
    startedSessionIntents,
} from "./needs-you";
import { SeenTracker } from "./seen-tracker";
import { applyLabels, type ChatLabels, readStoredLabels, withLabels, writeStoredLabels } from "./labels";
// Re-exported for the conversation list so the bundler inlines these modules here.
export { observeSeenRows } from "./seen-tracker";
export { effectiveUnread, watchTabFocus };
export { isTabFocused, isTabVisible } from "./viewing";
export { forYouCount, isAgentRoomTitle, needsYouByConversation, projectsNeedsYou } from "./needs-you";
import {
    type IdDelta,
    type SyncedSetName,
    applyIdChanges,
    idBatches,
    parseIdDelta,
    readSince,
    writeSince,
} from "./server-archive";
import { parseDisplayMode } from "./display-mode";
import { CHAT_TASKS_DONE_FETCH, chatTaskSections, planTaskMove } from "./tracker/chat-tasks";
import { doneSortKey, inDone } from "./tracker/format";
import {
    asNumber,
    buildSidebarIndex,
    childSidebarPlacement,
    type BoxStatus,
    type JournalBoxStatusFrame,
    type Grant,
    type GrantAnswer,
    type ShareRequest,
    type SessionShare,
    type PersonRoom,
    type BriefingLatest,
    type BriefingRefresh,
    type BriefingState,
    type ClientState,
    type ComposerAttachment,
    type Conversation,
    type ConversationMissionLink,
    type BoxDefaults,
    type BoxDefaultsPatch,
    type BoxDefaultsState,
    type DefaultsState,
    type ChatLabel,
    type ConvoPin,
    type DeviceDTO,
    type DevicesResponse,
    type AgentRosterEntry,
    parseBoxAvatar,
    type LinkStart,
    type LinkStatus,
    type PairPreview,
    isSubChat,
    type MatronLinkKind,
    type Mission,
    type FactsPatch,
    type MissionDetail,
    type SharedMission,
    type NumberLinkOpenOutcome,
    type NumberLookup,
    type NumberLookupKind,
    type NumberLookupOutcome,
    type JournalEphemeralFrame,
    type JournalEvent,
    MESSAGE_EVENT_TYPES,
    type MessageTo,
    normalizeServerUrl,
    type PendingMessage,
    type PeopleMention,
    type Project,
    type ProjectDetail,
    type ProjectLook,
    rendersAsTopLevelRow,
    type RpcReply,
    type SearchHit,
    type GlobalSearchChat,
    type GlobalSearchResult,
    type ServerFrame,
    type Session,
    type SnapshotResponse,
    type SpawnConsentRows,
    type StartSessionPicks,
    type TrackerAttachment,
    type JournalControlFrame,
    type RoutinesState,
    type TrackerCommentWrite,
    type TrackerComment,
    type TrackerItem,
    type TrackerItemCreate,
    type DisplayMode,
    type UserSettings,
    type MemoryWrite,
    type TrackerResolution,
    type TrackerViewState,
    trimUtf8Prefix,
    type UserDefaultKey,
    type UserDefaults,
    type LoginResponse,
    type ToolStreamState,
    type TwoFactorSetup,
    type TwoFactorStatus,
    type JournalUser,
    type AccountEmail,
    utf8Length,
    type TimelineFinishedPage,
    type TimelineProjectHistoryPage,
    type TimelineProjectSummary,
    type ProjectSection,
    type TimelineListRow,
    type TimelineWeek,
    type TimelineWeekSummary,
    type ApprovalSwitch,
} from "./types";

/**
 * What a right password gets a two-factor user instead of a session: a five-minute sign-in
 * ticket. `code` asks for a code from their authenticator app (or a recovery code); `enrol` means
 * the server requires two-factor and this user must set it up before signing in.
 */
export interface TwoFactorChallenge {
    kind: "code" | "enrol";
    serverUrl: string;
    username: string;
    ticket: string;
}

/** A sign-in that is done on the server but held back so the screen can show something first. */
export interface HeldSignIn {
    /** Store the session and open the app. */
    finish: () => Promise<void>;
}

const SESSION_KEY = "matron_journal_session_v1";
const DOCUMENT_DRAFTS_KEY = "matron.doc-edits";
const LAST_SERVER_KEY = "matron_journal_last_server";
const SELECTED_CONVERSATION_KEY_PREFIX = "matron_journal_selected_conversation_v1";
// The chats this window opened, newest first: where the new frame's Chats returns to. Per window
// (sessionStorage), so a reload keeps it and another window keeps its own.
const RECENT_CHATS_KEY_PREFIX = "matron_journal_recent_chats_v1";
const RECENT_CHATS_MAX = 8;
const HISTORY_PAGE_SIZE = 80;
// A subagent card's one-off tail fetch: the server's page cap, and how long a card waits for it.
const CONVERSATION_TAIL_SIZE = 200;
const CONVERSATION_TAIL_TIMEOUT_MS = 15_000;
// A consent mirror lookup reads at most this many 500-item pages of one conversation's consent items.
const CONSENT_LOOKUP_PAGES = 4;
// A jump to a message pages history back at most this many pages (80 rows each) before landing on
// the oldest row loaded: a hit thousands of messages deep must not fetch the whole conversation
// while the transcript sits still.
const FOCUS_MAX_PAGES = 20;
// While another history page is in flight a jump waits for it, polling this often, this many times.
const FOCUS_WAIT_MS = 50;
const FOCUS_MAX_WAITS = 300;
// Find in chat steps through a conversation's whole match list, so it asks for more than the
// sidebar's search; the journal caps a single-conversation search at this.
const CHAT_SEARCH_LIMIT = 500;
// Message-content search hits per query (server caps at 50; 20 keeps the Messages section tight).
const MESSAGE_SEARCH_LIMIT = 20;
// Max query length the server accepts (over this it returns 400); guard client-side so an
// over-long query reads as "no results", not a misleading "search unavailable" outage.
const MESSAGE_SEARCH_MAX_QUERY_LEN = 256;
// Transport-agnostic deadline: abort a /search that never settles so "Searching…" can't hang.
const MESSAGE_SEARCH_TIMEOUT_MS = 15_000;
// The Search page asks for up to this many tracker hits (the journal caps it at 50).
const GLOBAL_SEARCH_LIMIT = 40;
const GLOBAL_SEARCH_KINDS = new Set(["mission", "item", "memory", "project"]);

/** `GET /search/all`'s tracker hits, dropping any a version-skewed journal sent malformed. */
function sanitizeGlobalResults(response: unknown): GlobalSearchResult[] {
    const results = (response as { results?: unknown } | null)?.results;
    if (!Array.isArray(results)) return [];
    return results.filter(
        (r): r is GlobalSearchResult =>
            !!r &&
            typeof r === "object" &&
            GLOBAL_SEARCH_KINDS.has((r as GlobalSearchResult).kind) &&
            typeof (r as GlobalSearchResult).id === "string" &&
            typeof (r as GlobalSearchResult).title === "string" &&
            ((r as GlobalSearchResult).snippet == null || typeof (r as GlobalSearchResult).snippet === "string"),
    );
}

/** `GET /search/all`'s matching conversations; absent on a request that asked for none. */
function sanitizeGlobalChats(response: unknown): GlobalSearchChat[] {
    const chats = (response as { chats?: unknown } | null)?.chats;
    if (!Array.isArray(chats)) return [];
    return chats.filter(
        (c): c is GlobalSearchChat =>
            !!c &&
            typeof c === "object" &&
            typeof (c as GlobalSearchChat).convo_id === "string" &&
            typeof (c as GlobalSearchChat).top?.seq === "number" &&
            typeof (c as GlobalSearchChat).top?.excerpt === "string",
    );
}
/** How long a tracker link's looked-up title is kept before it is asked for again. */
const TRACKER_LINK_CACHE_MS = 5 * 60_000;
/** At most this many tracker link answers are kept. */
const TRACKER_LINK_CACHE_MAX = 500;
/** How long "go to number" waits for the journal before reporting a failed lookup. */
export const NUMBER_LOOKUP_TIMEOUT_MS = 15_000;
/** A mission page's closed items come in pages of this many (the Mac's closed-items page). */
export const MISSION_CLOSED_PAGE = 50;
/** How many `GET /items` pages of closed items one `fetchMissionClosedItems` call walks at most. */
const MISSION_CLOSED_SCAN_PAGES = 4;

const NUMBER_LOOKUP_KINDS: readonly NumberLookupKind[] = ["item", "mission", "milestone", "project"];
const isTrackerNumber = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** A `/lookup` answer reduced to the fields this app understands; null when it names no known kind. */
function sanitizeNumberLookup(raw: unknown): NumberLookup | null {
    if (!raw || typeof raw !== "object") return null;
    const { kind, id, num, title, mission } = raw as Record<string, unknown>;
    if (typeof id !== "string" || !NUMBER_LOOKUP_KINDS.includes(kind as NumberLookupKind)) return null;
    const hit: NumberLookup = { kind: kind as NumberLookupKind, id };
    if (isTrackerNumber(num)) hit.num = num;
    if (typeof title === "string" && title) hit.title = title;
    if (mission && typeof mission === "object") {
        const parent = mission as Record<string, unknown>;
        if (typeof parent.id === "string" && isTrackerNumber(parent.num)) {
            hit.mission = { id: parent.id, num: parent.num };
        }
    }
    return hit;
}

function numberLinkError(num: number, outcome: NumberLookupOutcome): string {
    return outcome.status === "failed"
        ? `Couldn't open #${num}. ${outcome.server ? "Try again." : "Check your connection and try again."}`
        : `Not found: #${num} isn't an item, mission or project you can see.`;
}

function trackerReadFailure(error: unknown): { message: string; notFound?: true; server?: true } {
    return {
        message: errorMessage(error),
        ...(isTrackerNotFound(error)
            ? { notFound: true }
            : error instanceof JournalApiError && error.status !== 0
              ? { server: true }
              : {}),
    };
}

/**
 * Runtime guard for the GET /search response. The producer is a separate service, so we parse at
 * the boundary (P33) rather than trusting the compile-time cast: a non-array `hits` or a hit missing
 * a required field is dropped instead of crashing the render (e.g. `snippet.split` on undefined).
 */
function sanitizeSearchHits(response: { hits?: unknown } | null | undefined): SearchHit[] {
    const raw = response?.hits;
    if (!Array.isArray(raw)) return [];
    const hits: SearchHit[] = [];
    for (const item of raw) {
        if (!item || typeof item !== "object") continue;
        const h = item as Record<string, unknown>;
        if (
            typeof h.convo_id !== "string" ||
            typeof h.title !== "string" ||
            typeof h.seq !== "number" ||
            typeof h.ts !== "number" ||
            typeof h.sender !== "string" ||
            typeof h.snippet !== "string"
        ) {
            continue;
        }
        hits.push({
            convo_id: h.convo_id,
            title: h.title,
            seq: h.seq,
            ts: h.ts,
            sender: h.sender,
            snippet: h.snippet,
            live: h.live === true,
        });
    }
    return hits;
}
/**
 * The matching seqs of a find-in-chat response, newest first and without repeats. Only `seq` (and
 * `convo_id`, to drop anything outside the conversation) is read, so both the journal's
 * newest-first hits and an older journal's ranked ones parse.
 */
export function conversationMatchSeqs(
    response: { hits?: unknown } | null | undefined,
    conversationId: string,
): number[] {
    const raw = response?.hits;
    if (!Array.isArray(raw)) return [];
    const seqs = new Set<number>();
    for (const item of raw) {
        if (!item || typeof item !== "object") continue;
        const hit = item as Record<string, unknown>;
        if (hit.convo_id !== undefined && hit.convo_id !== conversationId) continue;
        if (typeof hit.seq === "number" && Number.isSafeInteger(hit.seq) && hit.seq >= 0) seqs.add(hit.seq);
    }
    return [...seqs].sort((a, b) => b - a);
}

// How long a marker-driven refetch waits, so a burst of markers costs one GET.
const MARKER_REFETCH_DELAY_MS = 250;
// The bridge publishes the new convo's first frame (convo_upsert -> convo_meta) at create time,
// before the CLI emits anything, so a healthy create clears this within milliseconds. It only
// fires when that frame sits in the bridge publisher's queue across a reconnect, whose backoff
// caps at 30s (journal-publisher DEFAULT_BACKOFF_CAP_MS). 10s flagged ordinary blips under load.
export const RPC_CREATE_WATCHDOG_MS = 30_000;
// Shown (as a dismissible status) when the watchdog fires; cleared again by the first frame for
// the created convo, so it never outlives the delay it describes.
export const RPC_CREATE_STALLED_NOTICE =
    "New session is still starting — it will appear once it syncs. Refresh if it doesn't.";
/** The For you list as kept for reading with no connection. */
interface KeptInbox {
    items: TrackerItem[];
    truncated: boolean;
}

/** The lock each tab holds while it is open, by the tab's id. */
const TAB_LOCK_PREFIX = "matron-tab:";
const NO_TABS: ReadonlySet<string> = new Set();

/** Shown when a command is typed with no connection: it is not kept to send later. */
export const OFFLINE_COMMAND_NOTICE = "You're offline. Commands aren't held to send later: try again when you're back.";
/** Shown on a command whose connection dropped before the journal confirmed it. */
export const DROPPED_COMMAND_NOTICE =
    "The connection dropped before this was confirmed. Send it again if you still need it.";

/** The journal refused the device token: the session is over, and retrying cannot help. */
function isAuthRefusal(error: unknown): boolean {
    return error instanceof JournalApiError && (error.status === 401 || error.status === 403);
}

const BACKFILL_SNAPSHOT_TIMEOUT_MS = 10_000;
// Deadline for the snapshot a sync resync waits on: a held request must reject into the connection's
// retry ladder rather than leave sync offline until the transport gives up.
const RESYNC_SNAPSHOT_TIMEOUT_MS = 30_000;
// How long after start-up the one-off room-membership backfill reads its snapshot, so it never
// competes with the first paint and the first history read.
const MEMBERSHIP_BACKFILL_DELAY_MS = 5_000;
const TOOL_STREAM_DISPLAY_BYTES = 65_536;
const MARK_ALL_READ_ERROR = "Some conversations couldn't be updated — device storage is full or unavailable.";
export const PREFERENCES_UNAVAILABLE_ERROR = "Couldn't load saved preferences — device storage unavailable.";
// This is only a browser memory-safety ceiling. The server's 413 response is
// authoritative for deployment-specific upload policy.
export const BROWSER_MEMORY_SAFETY_MAX_BYTES = 512 * 1024 * 1024;
// Upload deadline is size-aware, not a fixed wall-clock. A fixed 60s covered
// file read + the whole POST, so a server-accepted file whose transfer alone
// exceeds 60s (e.g. 50MB on a ~5 Mbit/s uplink ≈ 84s) would deterministically
// abort as upload_failed and retry could never succeed. Scale the deadline by
// size against a conservative uplink floor, keeping a base for small files and
// a hard cap so a truly-stuck upload is still bounded.
const UPLOAD_TIMEOUT_BASE_MS = 60_000;
const UPLOAD_MIN_BYTES_PER_MS = 64; // ≈ 0.5 Mbit/s uplink floor
const UPLOAD_TIMEOUT_MAX_MS = 15 * 60_000; // 15 min cap
export function uploadTimeoutMsFor(sizeBytes: number): number {
    const sized = Math.ceil((Number.isFinite(sizeBytes) ? Math.max(0, sizeBytes) : 0) / UPLOAD_MIN_BYTES_PER_MS);
    return Math.min(UPLOAD_TIMEOUT_MAX_MS, Math.max(UPLOAD_TIMEOUT_BASE_MS, sized));
}

// Client-local per-session flag stores. Archive key string is UNCHANGED (zero migration).
// Per-store health flags (see the storeHydrated / storeWritable fields), all set to `value`.
const allStores = (value: boolean) => ({
    archive: value,
    pinned: value,
    favorite: value,
    unread: value,
    collapsed: value,
});
export const archiveStore: IdSetStore = makeIdSetStore(
    "matron_journal_archived_conversations_v1",
    "archived-conversations",
);
export const pinnedStore: IdSetStore = makeIdSetStore("matron_journal_pinned_conversations_v1", "pinned-conversations");
export const favoriteStore: IdSetStore = makeIdSetStore(
    "matron_journal_favorite_conversations_v1",
    "favorite-conversations",
);
export const unreadStore: IdSetStore = makeIdSetStore("matron_journal_unread_conversations_v1", "unread-conversations");
export const collapsedSubagentStore: IdSetStore = makeIdSetStore(
    "matron_journal_collapsed_subagents_v1",
    "collapsed-subagents",
);
// Each persisted id set by state key: its store and health-flag name.
const FLAGS = {
    archivedIds: [archiveStore, "archive"],
    pinnedIds: [pinnedStore, "pinned"],
    favoriteIds: [favoriteStore, "favorite"],
    unreadOverrideIds: [unreadStore, "unread"],
    collapsedSubagentParentIds: [collapsedSubagentStore, "collapsed"],
} as const;
type FlagKey = keyof typeof FLAGS;
const FLAG_ENTRIES = Object.entries(FLAGS) as [FlagKey, (typeof FLAGS)[FlagKey]][];
// The journal-synced sets (src/journal/server-archive.ts) and the state they cache.
const SYNCED = { archive: "archivedIds", unread_marks: "unreadOverrideIds" } as const;
const SYNCED_NAMES = Object.keys(SYNCED) as SyncedSetName[];

interface ConversationHistoryState {
    initialized: boolean;
    oldestSeq?: number;
    hasMore: boolean;
}

interface ElectronBadgeBridge {
    send(channel: "setBadgeCount", count: number): void;
}

interface AttachmentOwner {
    gen: number;
    api: JournalApi;
    db: JournalDatabase;
}

/** What one ask of a possibly sleeping box found: it answered, it is still booting, or the ask
 *  never reached the journal. */
/** Which feature started a jump to a message (see focusMessage). */
export type FocusOwner = "link" | "search" | "lastOwnMessage";
export type AgentProbe = "up" | "booting" | "failed";

export type StartOutcome =
    | { kind: "created"; convoId: string }
    /** `code` is the agent's error code when it gave one (e.g. `bad_workdir`); `reach` = the box
        couldn't be reached at all. */
    | { kind: "error"; message: string; code?: string; reach?: boolean }
    | { kind: "uncertain" };

export type WorkerKind = "claude" | "codex";

/** How one item comment went: written, or not — with why, unless the session ended meanwhile
 *  (signed out, or another account signed in), when there is nothing left to report it to. */
export type TrackerCommentOutcome = { ok: true } | { ok: false; reason?: string };

export function workerKind(conversation: Conversation): WorkerKind | null {
    // Sub-chats resolve their kind from the convo-id infix: children go through
    // a separate mint path and carry no agent_kind field.
    if (isSubChat(conversation)) {
        if (/:codex:[^:]+$/.test(conversation.id)) return "codex";
        if (/:sub:[^:]+$/.test(conversation.id)) return "claude";
        return null;
    }
    // Top-level rows use the server-recorded agent_kind — their ids
    // are bare UUIDs with no infix. An absent/unknown value renders no marker.
    if (conversation.agent_kind === "codex") return "codex";
    if (conversation.agent_kind === "claude") return "claude";
    return null;
}

/** The two-factor step a /login refusal asks for, or undefined for any other failure. */
function twoFactorChallengeFrom(error: unknown, serverUrl: string, username: string): TwoFactorChallenge | undefined {
    if (!(error instanceof JournalApiError) || error.status !== 401) return undefined;
    const ticket = error.body?.two_factor_ticket;
    if (typeof ticket !== "string" || !ticket) return undefined;
    if (error.code === "two_factor_required") return { kind: "code", serverUrl, username, ticket };
    if (error.code === "two_factor_enrolment_required") return { kind: "enrol", serverUrl, username, ticket };
    return undefined;
}

function deviceName(): string {
    if ((window as Window & { electron?: unknown }).electron) {
        const platform = navigator.platform || "computer";
        return `Matron Desktop (${platform})`;
    }
    return `Matron Web (${navigator.platform || "browser"})`;
}

function blankState(): ClientState {
    return {
        phase: "loading",
        config: {},
        conversations: [],
        archivedIds: new Set(),
        pinnedIds: new Set(),
        journalPins: null,
        chatLabels: null,
        pinLimit: DEFAULT_PIN_LIMIT,
        favoriteIds: new Set(),
        unreadOverrideIds: new Set(),
        collapsedSubagentParentIds: new Set(),
        newConversationIds: new Set(),
        controlError: undefined,
        events: [],
        pendingMessages: [],
        connection: "offline",
        connectionErrorSeq: 0,
        loadingHistory: false,
        hasOlderHistory: false,
        textStreams: {},
        toolStreams: {},
        boxStatuses: {},
        agents: [],
        dragActive: false,
        composerAttachments: {},
        sendTick: 0,
        sendAfterSeq: -Infinity,
    };
}

// How long Sign out waits for the journal to revoke this device before signing out locally anyway.
const SIGN_OUT_REVOKE_TIMEOUT_MS = 3000;
// How long Sign out waits for a Coordinator approval switch that is still saving.
const SIGN_OUT_SAVE_TIMEOUT_MS = 3000;
const APPROVAL_SWITCHES: readonly ApprovalSwitch[] = ["consent", "transfers", "spawnApproval"];

export function storedSession(): Session | undefined {
    try {
        const parsed = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as Partial<Session> | null;
        if (
            !parsed ||
            typeof parsed.serverUrl !== "string" ||
            typeof parsed.token !== "string" ||
            typeof parsed.deviceId !== "number" ||
            typeof parsed.userId !== "number" ||
            typeof parsed.username !== "string"
        ) {
            return undefined;
        }
        return parsed as Session;
    } catch {
        return undefined;
    }
}

/** A signed-in session is saved on this device (it may still turn out to have expired). */
export function hasStoredSession(): boolean {
    return storedSession() !== undefined;
}

function selectedConversationStorageKey(session: Session): string {
    return `${SELECTED_CONVERSATION_KEY_PREFIX}:${encodeURIComponent(session.serverUrl)}:${session.userId}`;
}

function storedSelectedConversation(session: Session): string | undefined {
    try {
        return localStorage.getItem(selectedConversationStorageKey(session)) ?? undefined;
    } catch {
        return undefined;
    }
}

export function archivedStorageKey(session: Session): string {
    return archiveStore.storageKey(session);
}

export function storedArchivedIds(session: Session): Set<string> {
    return archiveStore.read(session).ids;
}

export function storeArchivedIds(session: Session, ids: Set<string>): void {
    archiveStore.write(session, ids);
}

function firstSelectableConversation(
    conversations: Conversation[],
    preferredId: string | undefined,
    archivedIds: Set<string>,
    collapsedParentIds: ReadonlySet<string>,
    fallbackToFirst: boolean,
): Conversation | undefined {
    // auto-selection uses the SAME canonical predicate as rendering — a child that
    // is not a top-level sidebar row (hidden done child, or a nested child) must never be
    // silently auto-selected on reload; skip to the next selectable top-level row. The collapsed
    // set matches render/mark-all/badge, so a collapsed (hidden) child is never auto-selected.
    const index = buildSidebarIndex(conversations, archivedIds, collapsedParentIds);
    const selectable = (conversation: Conversation): boolean =>
        !archivedIds.has(conversation.id) && rendersAsTopLevelRow(conversation, index);
    const preferred = conversations.find((conversation) => conversation.id === preferredId && selectable(conversation));
    return preferred ?? (fallbackToFirst ? conversations.find(selectable) : undefined);
}

/**
 * Whether startup and a resync open the first chat when the one that was open is gone or none
 * was. The current frame does. The new frame keeps the list alone: Chats with no chat open is a
 * place of its own there, and the first chat is often the Coordinator, which takes the window.
 */
function opensFirstChat(): boolean {
    return getLook("shell") !== "new";
}

function recentChatsStorageKey(session: Session): string {
    return `${RECENT_CHATS_KEY_PREFIX}:${encodeURIComponent(session.serverUrl)}:${session.userId}`;
}

function storedRecentChats(session: Session): string[] {
    try {
        const parsed: unknown = JSON.parse(sessionStorage.getItem(recentChatsStorageKey(session)) ?? "[]");
        return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
    } catch {
        return [];
    }
}

function storeRecentChats(session: Session, ids: string[]): void {
    try {
        sessionStorage.setItem(recentChatsStorageKey(session), JSON.stringify(ids));
    } catch {
        // Optional: without storage, Chats lands on the list alone after a reload.
    }
}

function storeSelectedConversation(session: Session, conversationId: string | undefined): void {
    try {
        const key = selectedConversationStorageKey(session);
        if (conversationId) localStorage.setItem(key, conversationId);
        else localStorage.removeItem(key);
    } catch {
        // Selection persistence is optional when storage is unavailable.
    }
}

function capToolStream(value: string): { content: string; truncated: boolean } {
    const bytes = new TextEncoder().encode(value);
    if (bytes.length <= TOOL_STREAM_DISPLAY_BYTES) return { content: value, truncated: false };
    let slice = bytes.slice(bytes.length - TOOL_STREAM_DISPLAY_BYTES);
    while (slice.length > 0 && (slice[0] & 0xc0) === 0x80) slice = slice.slice(1);
    return { content: new TextDecoder().decode(slice), truncated: true };
}

/** The server will not take this upload however often it is tried: a 4xx other than "try again later". */
export function isUploadRefusal(error: unknown): boolean {
    if (!(error instanceof JournalApiError)) return false;
    if (error.code === "electron_binary_unsupported") return true;
    // A 2xx here is a reply the client could not read as a media id.
    if (error.status >= 200 && error.status < 300) return true;
    return error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
}

/** A queued attachment whose stored bytes are missing: it can never upload. */
class QueuedBytesGoneError extends Error {}

// A queued upload that failed for lack of a connection (or a busy server) is tried again after
// this long, doubling up to the maximum, and at once when the connection returns.
export const UPLOAD_RETRY_BASE_MS = 5_000;
export const UPLOAD_RETRY_MAX_MS = 60_000;

export const STORAGE_FULL_NOTICE = "Not enough storage on this device to queue this. Free some space and try again.";

function abortPromise(signal: AbortSignal): Promise<never> {
    return new Promise((_, reject) => {
        const rejectAbort = (): void => reject(new DOMException("The upload timed out.", "AbortError"));
        if (signal.aborted) rejectAbort();
        else signal.addEventListener("abort", rejectAbort, { once: true });
    });
}

/** A number read must settle even on a bridge that ignores abort. */
async function numberReadWithin<T>(read: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) throw new Error("Number read interrupted");
    const controller = new AbortController();
    let cancel!: () => void;
    const interrupted = new Promise<never>((_resolve, reject) => {
        cancel = () => {
            reject(new Error("Number read interrupted"));
            controller.abort();
        };
    });
    const timer = setTimeout(cancel, NUMBER_LOOKUP_TIMEOUT_MS);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
        return await Promise.race([read(controller.signal), interrupted]);
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
    }
}

/**
 * Whether the reader's own agent in this chat is a session, as the journal says also before its first
 * request. An open chat without one has an agent that answers the way it did before sessions.
 */
export function hasOwnSession(state: ClientState, chat: PeopleChat): boolean {
    return !!state.features?.people_chat_session && chat.agents.some((agent) => agent.mine && agent.session);
}

/** A recorded voice note as a file: `voice-note.<ext>`, the extension following the recorder's mime. */
export function voiceNoteFile(blob: Blob): File {
    const type = blob.type || "audio/webm";
    const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
    return new File([blob], `voice-note.${ext}`, { type });
}

/** See MatronJournalClient.addLiveListener. */
export interface LiveListener {
    frame?(frame: ServerFrame): void;
    journalEvent?(event: JournalEvent, previous: Conversation | undefined): void;
    queuedRelease?(event: JournalEvent): void;
}

/**
 * The freshly read conversation list, keeping the previous object for every conversation whose
 * fields are all unchanged (and the previous array when nothing changed at all), so the sidebar's
 * memoised rows only re-render for the conversations that did change.
 */
export function keepUnchangedConversations(previous: Conversation[], next: Conversation[]): Conversation[] {
    const byId = new Map(previous.map((conversation) => [conversation.id, conversation]));
    let same = previous.length === next.length;
    const kept = next.map((conversation, index) => {
        const old = byId.get(conversation.id);
        const keep = old !== undefined && sameFields(old, conversation) ? old : conversation;
        if (keep !== previous[index]) same = false;
        return keep;
    });
    return same ? previous : kept;
}

function sameFields(left: Conversation, right: Conversation): boolean {
    const keys = Object.keys(left) as (keyof Conversation)[];
    if (keys.length !== Object.keys(right).length) return false;
    return keys.every((key) =>
        key === "people_chat"
            ? JSON.stringify(left[key]) === JSON.stringify(right[key])
            : Object.is(left[key], right[key]),
    );
}

// How long an unanswered media request is shared before a new call fetches again.
const MEDIA_REQUEST_STALE_MS = 20_000;

// A transport can ignore the abort signal. Race the deadline as well so the caller still settles.
function requestWithin<T>(request: Promise<T>, controller: AbortController, ms: number, message: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            reject(new Error(message));
            controller.abort();
        }, ms);
    });
    return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}

export class MatronJournalClient {
    private state = blankState();
    // The `/u/<name>/<n>` link the page was opened at, until the first sign-in opens it.
    private pathLink: TrackerLinkPath | null = parseTrackerLinkPath(window.location.pathname);
    private readonly listeners = new Set<() => void>();
    private readonly liveListeners = new Set<LiveListener>();
    private api?: JournalApi;
    private readonly trackerItemRevisions = new Map<number, number>();
    // A resync skips the events since the last one, so any item may have changed: every revision moves.
    private trackerItemResyncs = 0;
    private linkedNumber?: AbortController;
    // What tracker links point at, per session generation (trackerLinkInfo).
    private readonly trackerLinkCache = new Map<string, { outcome: Promise<NumberLookupOutcome>; until: number }>();
    // Monotonic guard so only the latest message-search request writes its results — an earlier
    // slow response (or a cleared box) can never clobber a newer query's hits. See searchMessages.
    private searchSeq = 0;
    // The in-flight message-search request, so a superseding query / clear / logout can abort it
    // (bounded exit — a stalled /search never leaves the section stuck "Searching…").
    private searchAbort?: AbortController;
    private globalSearchAbort?: AbortController;
    private database?: JournalDatabase;
    private connection?: JournalConnection;
    private stopWatchingFocus?: () => void;
    private lastViewing?: string | null;
    private suspendGuard?: () => boolean;
    // Read state: which timeline rows and tracker items were actually on screen, reported as
    // `seen` / `item_seen` over the socket. Separate from read_marker and the unread badge.
    public readonly seen = new SeenTracker({ send: (op) => this.connection?.send(op) ?? false });
    private readonly history = new Map<string, ConversationHistoryState>();
    // refreshConversationTail(): one request per conversation per session (settled or in flight).
    private readonly conversationTailFetches = new Map<string, Promise<boolean>>();
    /** Latest history-load generation per conversation: only the newest load may touch loading/pagination state. */
    private readonly historyLoadGen = new Map<string, number>();
    // The latest-history-page fetch a spawn consent item made per conversation, keyed
    // `${sessionGen}:${convoId}`: in flight (later reads wait on it) or done (a card that is not in
    // that page is not asked for again). A failed fetch is forgotten so the next read retries.
    private readonly consentHistoryFetches = new Map<string, Promise<void>>();
    public readonly activities = new Map<string, JournalEphemeralFrame["activity"]>();
    private readonly statuses = new Map<string, NonNullable<JournalEphemeralFrame["status"]>>();
    private readonly textStreams = new Map<string, Record<string, string>>();
    public readonly toolStreams = new Map<string, Record<string, ToolStreamState>>();
    private readonly retiredStreamRefs = new Set<string>();
    private readonly mediaUrls = new Map<string, string>();
    private readonly mediaUrlRequests = new Map<string, Promise<string>>();
    private readonly mediaPreviewUrls = new Map<string, string>();
    private readonly mediaPreviewRequests = new Map<string, Promise<string>>();
    private boxAvatarClock = 0;
    private devicesRead?: { sentAt: number };
    private readonly boxAvatarStamps = new Map<number, number>();
    private readonly boxAvatarSaves = new Set<number>();
    private avatarPreviews?: AvatarPreviewStore;
    // File previews: one FilesApi bound to the current session, built lazily on first use
    // and torn down (blob URLs revoked) on sign-out. Mirrors the mediaUrls ownership model.
    private filesApiInstance?: FilesApi;
    /** The journal's words for voice notes whose bridge copy is not in the timeline. */
    public readonly voiceNoteLookups = new VoiceNoteLookups((mediaId, waitSeconds) =>
        this.api ? this.api.mediaTranscript(mediaId, waitSeconds) : Promise.reject(new Error("Not signed in")),
    );
    // Blob ids the server answered 404 for: reaped, permanently. Never re-requested.
    private readonly expiredMedia = new Set<string>();
    private readonly readHighWater = new Map<string, number>();
    private readonly readTimers = new Map<string, number>();
    private pendingFiles = new Map<string, File>();
    private transientAttachmentErrors = new Map<string, PendingMessage>();
    private readonly dismissedAttachments = new Set<string>();
    /** Those of them the device could not delete: held back, until discarded again or retried. */
    private readonly undiscarded = new Set<string>();
    private readonly attachmentOperations = new Map<string, Promise<void>>();
    private readonly retryingAttachments = new Set<string>();
    private inFlightUploads = new Map<string, AbortController>();
    // Outbox rows whose bytes are stored on this device (see JournalDatabase.queueMedia).
    private readonly storedMedia = new Set<string>();
    /** False when the stored bytes could not be listed at start-up: every queued row may still have its own. */
    private storedMediaKnown = true;
    // Attachments being written to the outbox right now: not yet safe from a reload.
    private queueWrites = 0;
    private lastCreatedAt = 0;
    // Outbox rows already sent on the current connection; a new connection sends them again (the
    // journal drops a repeat of a local_id), so this empties whenever the connection changes state.
    private readonly dispatched = new Set<string>();
    // One send pass at a time per conversation, so sends leave in the order they were made.
    private readonly pumps = new Map<string, { again: boolean; running: Promise<void> }>();
    // Conversations where an attachment still to upload holds back what was sent after it.
    private readonly heldConvos = new Set<string>();
    private readonly uploadRetryTimers = new Map<string, number>();
    private readonly uploadRetryAttempts = new Map<string, number>();
    // True from the moment a connection is welcomed until its outbox pass has run: a message sent
    // in between joins that pass instead of overtaking what was queued before it.
    private outboxFlushing = false;
    private readonly uploadConvos = new Map<string, string>();
    private readonly issuedRefreshEpochs = new Map<string, number>();
    private readonly appliedRefreshEpochs = new Map<string, number>();
    // Monotonic guards so only the latest tracker request writes its result — an earlier slow
    // response (out-of-order load, or a superseded selection) can never clobber a newer one.
    // Bumped on every load* call; the resolved response checks it before patching (F1/F2
    // stale-response guards).
    private trackerItemGen = 0;
    private trackerMissionGen = 0;
    private trackerInboxGen = 0;
    private trackerInboxDoneGen = 0;
    // True while a loadInbox walk is in flight. The first connect-time walk publishes only at the
    // end, so until then inboxItems is undefined; writes and item markers that land meanwhile must
    // still count (see inboxTracked / applyWrittenItem) or the walk's older pages overwrite them.
    private inboxWalking = false;
    // Items written (e.g. a Seen tap) while a walk is in flight, by id, newest updated_at kept.
    // Merged over the walk's result when it publishes, so a page fetched before the write cannot
    // put a closed notice back in For you.
    private inboxPendingWrites = new Map<string, TrackerItem>();
    private trackerMissionsGen = 0;
    private trackerProjectsGen = 0;
    private conversationMissionsGen = 0;
    // The last missions fetched per conversation, so returning to one shows its chip at once
    // (and the header does not jump) while the fresh fetch runs. Cleared with the session.
    private readonly conversationMissionsCache = new Map<string, ConversationMissionLink[]>();
    // The generation of the newest load per conversation: only that load may write its cache entry,
    // so a slower, older request cannot put back what a newer one replaced.
    private readonly conversationMissionsCacheGen = new Map<string, number>();
    // Pending marker-driven refetch of the chip's missions: a burst of `mission` markers (a
    // reconnect replay; `left` then `current_changed`) costs one GET.
    private conversationMissionsRefetchTimer?: number;
    private trackerProjectGen = 0;
    private trackerProjectFeedRequest?: ProjectDetail;
    // Pending marker-driven inbox refetch. A burst of `item` markers (a reconnect replay, a batch of
    // agent writes) coalesces into ONE inbox walk instead of one per marker.
    private trackerInboxRefetchTimer?: number;
    // The chat's Tasks & decisions pane: a request generation for its list (a newer load, or a
    // drag, supersedes an older load still in flight) and its coalesced marker refetch.
    private chatTasksGen = 0;
    private chatTasksRefetchTimer?: number;
    // Ranks staged by a move the journal has not confirmed yet: a load that lands meanwhile (a
    // second move's refetch, a marker) still reads the old rank, so these win until it answers.
    private chatTasksStaged = new Map<string, number>();
    // Same for `mission` / `milestone` markers and the missions list.
    private trackerMissionsRefetchTimer?: number;
    private trackerMemoriesGen = 0;
    private trackerMemoriesRefetchTimer?: number;
    private trackerItemWorkingRefetchTimer?: number;
    private trackerItemWorkingRefetchNum?: number;
    // Coordinator briefing: a request-generation guard like the tracker loaders', and the timer
    // that refetches once a pending refresh's expires_at passes (the journal then reports it
    // timed_out, which no frame announces).
    private briefingGen = 0;
    private settingsGen = 0;
    // PATCH /settings writes run one at a time, in the order chosen, so the journal ends on the
    // latest pick even when an earlier request is slow. Auto-approval is a safety control, so it has
    // a queue of its own: no other setting can delay turning it off.
    private settingsWrites = emptySettingsWrites();
    // The newest change to each Coordinator approval switch while it is still saving, for Sign out
    // to wait on.
    /**
     * The newest change to each approval switch: where it was headed and, once the journal has
     * answered or the request failed, whether it was saved.
     */
    private approvalSwitchSaves = new Map<ApprovalSwitch, ApprovalSwitchSave>();
    private signingOut?: Promise<void>;
    /** True while `logout` runs: the session counter has moved but `this.api` is still set. */
    private loggingOut = false;
    private approvalRereads = new Map<ApprovalSwitchRead, { api: JournalApi; again: boolean }>();
    // One per request that turns an approval switch on, until it is answered. The end of the
    // session aborts them: an "on" still on its way must not land after the next session's "off".
    private approvalOnRequests = new Set<AbortController>();
    // The settings as the journal last confirmed them (GET, PATCH answer, frame or hello): what a
    // failed save goes back to, rather than an earlier optimistic value that may never have landed.
    private settingsConfirmed: UserSettings | undefined;
    // Per setting: bumped by every pick and every journal value for that key, so a failed save only
    // puts back a key nothing newer has touched (a frame without the key leaves it alone).
    private settingsKeyGen = zeroSettingGens();
    // Per setting: bumped by every journal value from a frame, hello or GET, so a PATCH answer that
    // was sent before one does not overwrite it as the confirmed value.
    private settingsHeardGen = zeroSettingGens();
    // Journal-synced set writes per set and conversation (keyed set name + id): the state the user
    // last chose, and whether a POST is in flight. One POST at a time, always for the latest choice.
    private wanted = new Map<string, boolean>();
    private sending = new Set<string>();
    // Coordinator consent switch: bumped by every write, so a GET sent before one is dropped and
    // only the latest write's answer moves the switch; the journal's last known value (where a
    // failed write puts the switch back); and the write chain that keeps PUTs in tap order.
    private coordinatorConsentEpoch = 0;
    private coordinatorConsentConfirmed?: boolean;
    private coordinatorConsentWrite: Promise<void> = Promise.resolve();
    private coordinatorTransferEpoch = 0;
    private coordinatorTransferConfirmed?: boolean;
    private coordinatorTransferWrite: Promise<void> = Promise.resolve();
    private coordinatorOwnBoxEpoch = 0;
    private coordinatorOwnBoxConfirmed?: boolean;
    private coordinatorOwnBoxWrite: Promise<void> = Promise.resolve();
    // Per switch: writes in flight (a GET answer must not replace a pending pick), and a read
    // generation bumped when a write settles (a GET sent before that may carry the old value).
    private coordinatorConsentPending = 0;
    private coordinatorConsentReadGen = 0;
    private coordinatorTransferPending = 0;
    private coordinatorTransferReadGen = 0;
    private coordinatorOwnBoxPending = 0;
    private coordinatorOwnBoxReadGen = 0;
    // The Coordinator conversation: bumped by every write, hello and marker, so only the newest
    // answer lands; and the pending marker-driven refetch (a burst of `coordinator` events costs
    // one GET).
    private coordinatorEpoch = 0;
    // A `coordinator` marker arrived and no hello, write or read has answered since: the value in
    // state may be the old one.
    private coordinatorStale = false;
    private coordinatorRefetchTimer?: number;
    // Routines: a request-generation guard like the tracker loaders', the views showing them (only
    // then do `routine` markers and reconnects refetch), and the pending marker-driven refetch.
    private routinesGen = 0;
    private routinesViewers = 0;
    private routinesRefetchTimer?: number;
    private briefingExpiryTimer?: number;
    // New-chat defaults. What the sheet shows is always `defaultsServer` (the latest answer from
    // the journal: a GET result, a PUT response's key, or a live frame, applied in arrival order)
    // with the user's unsaved picks (`defaultsPending`, the desired value per key) laid on top.
    // Saves are single-flight per key (`defaultsSaving`): a pick made while that key's PUT is in
    // flight only updates the desired value, and the PUT loop sends it once the current one
    // settles, so the journal and the sheet both end on the latest pick. `defaultsSeq` moves on
    // every GET start, frame and PUT response, so a GET answers only if nothing newer has landed
    // since it was sent. `defaultsViewers` counts the views showing the defaults, which is what
    // makes a reconnect refetch (the `defaults` frame is never replayed).
    private defaultsServer?: UserDefaults;
    private defaultsPending = new Map<UserDefaultKey, string | null>();
    private defaultsSaving = new Map<UserDefaultKey, Promise<boolean>>();
    // The key whose failed save the current `error` reports: a later successful save of that key
    // clears it.
    private defaultsErrorKey?: UserDefaultKey;
    private defaultsSeq = 0;
    // The shared read doubles as its ownership check after a session change or approval refusal.
    private approvalKeysRead?: Promise<void>;
    private approvalKeysScheduled?: Promise<void>;
    private approvalKeysSeq = 0;
    private defaultsViewers = 0;
    // Per-box defaults (Settings → Boxes). What the group shows for a box is its journal value
    // (`boxDefaultsServer`, from GET /devices, a PUT answer or a `box_defaults` frame) with the
    // PUT on the wire (`boxDefaultsInFlight`) and any newer unsent picks (`boxDefaultsPending`)
    // laid on top. One PUT per box at a time; picks made meanwhile go in the next one. Each change
    // to a box's journal value is stamped from `boxDefaultsClock`, so a GET sent before it never
    // overwrites it. `boxDefaultsViewers` makes a reconnect refetch (the frame is never replayed).
    private boxDefaultsServer = new Map<number, BoxDefaults>();
    private boxDefaultsInFlight = new Map<number, BoxDefaultsPatch>();
    private boxDefaultsPending = new Map<number, BoxDefaultsPatch>();
    private boxDefaultsSaving = new Map<number, Promise<boolean>>();
    private boxDefaultsStamps = new Map<number, number>();
    private boxDefaultsList: Array<{ device_id: number; name?: string; connected: boolean }> = [];
    private boxDefaultsClock = 0;
    private boxDefaultsLoadGen = 0;
    private boxDefaultsViewers = 0;
    // The box whose failed save the error is about (undefined: a load error, or none).
    private boxDefaultsErrorBox?: number;
    // The clock reading when the current save error was raised (0: none since sign-in).
    private boxDefaultsErrorAt = 0;
    // Whether the pending missions refetch should also reload the open mission detail: set by item
    // markers, which don't say which mission the item belongs to.
    private trackerMissionRefetchPending = false;
    private sessionGen = 0;
    private ackTimer?: number;
    private pendingAck = 0;
    private historyError?: string;
    // Bumped by every jump to a message; a paging jump whose token is stale has been superseded.
    private focusToken = 0;
    // Which feature started the jump now running: closing find-in-chat cancels only its own jump,
    // never a "jump to my last message" that happens to be in flight while the bar is up.
    private focusOwner?: FocusOwner;
    // Find in chat: only the newest request applies, and closing the bar supersedes one in flight.
    private chatSearchSeq = 0;
    private chatSearchAbort?: AbortController;
    private startSessionRequest?: Promise<StartOutcome>;
    // The session starts this device asked for and has not seen born yet: a conversation that
    // answers one is the user's own, and never gets the "New" marker.
    private startIntents = startedSessionIntents();
    // Live-born conversations whose first frames (a session_status, a title-less meta) could not
    // yet say whether they are a room, a child or the answer to a start, by id with the first
    // frame's time. The verdict waits for a titled convo_meta or a message; an entry that never
    // gets one ages out after NEW_CONVERSATION_STALE_MS.
    private newVerdictPending = new Map<string, number>();
    private rpcCreateWatchdog?: number;
    private rpcCreateWatchdogConvo?: string;
    private rpcCreateWatchdogGen?: number;
    // Convo whose watchdog fired and put RPC_CREATE_STALLED_NOTICE up; a later frame for it lifts it.
    private rpcCreateStalledConvo?: string;
    private storageListener?: (event: StorageEvent) => void;
    private storeHydrated = allStores(true);
    private storeWritable = allStores(true);
    // The one-time carry-over of browser-local pins to the journal: one run at a time, retried
    // after a failure (the localStorage flag makes a finished import once per server+user).
    private pinImportStarted = false;
    // The journal's list while a carry-over is pending or failed: the sidebar keeps the
    // browser-local set until the import lands, so local pins never vanish mid-import.
    private stagedPins: ConvoPin[] | null = null;
    // Whether this journal syncs each set (archive, marked unread): learnt from hello_ok, or assumed
    // from a stored cursor until then, so a change made before the first hello still reaches a
    // journal this browser has synced with.
    private onJournal: Partial<Record<SyncedSetName, boolean>> = {};
    // A Mark unread the journal counts as 1 when nothing else is unread: only while it syncs.
    private readonly countsMark = (id: string): boolean =>
        !!this.onJournal.unread_marks && this.state.unreadOverrideIds.has(id);

    public get sessionGeneration(): number {
        return this.sessionGen;
    }

    public get canReadTimeline(): boolean {
        return !!this.api && !this.loggingOut && this.state.phase === "signed-in";
    }

    /**
     * Web push supplies a guard that returns true once a subscription is registered for the session.
     * Without a guard, the socket is never closed while hidden.
     */
    public setSuspendGuard(guard: (() => boolean) | undefined): void {
        this.suspendGuard = guard;
    }

    private logStorageDiag(
        event: "read_fail" | "write_fail" | "degrade" | "recover",
        store: string,
        ok: boolean,
    ): void {
        // Console diagnostics are the deliberate ceiling here; this is not a telemetry pipeline.
        console.warn("matron:store", { event, store, ok });
    }

    private storageUnavailable(store: string): boolean {
        const unavailable = ![...Object.values(this.storeHydrated), ...Object.values(this.storeWritable)].every(
            Boolean,
        );
        if (unavailable !== Boolean(this.state.preferencesUnavailable)) {
            this.logStorageDiag(unavailable ? "degrade" : "recover", store, !unavailable);
        }
        return unavailable;
    }

    public readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    public cachedSessionStatus(id: string) {
        return this.statuses.get(id);
    }

    public readonly getSnapshot = (): ClientState => this.state;

    /** Stable snapshot for readers interested in only one tracker item. */
    public trackerItemRevision(num: number): string {
        return `${this.sessionGen}.${this.trackerItemResyncs}:${this.trackerItemRevisions.get(num) ?? 0}`;
    }

    private bumpTrackerItemRevision(num: number): void {
        const revision = (this.state.trackerItemRevision ?? 0) + 1;
        if (num) this.trackerItemRevisions.set(num, revision);
        this.patch({ trackerItemRevision: revision });
    }

    /**
     * Observes what the socket delivers, for side effects that live outside the client (desktop
     * notifications): every server frame as it arrives, and each journal event once it is newly
     * applied, with the conversation as it stood before it. Listeners only watch; a throwing one
     * is logged and never disturbs sync.
     */
    public readonly addLiveListener = (listener: LiveListener): (() => void) => {
        this.liveListeners.add(listener);
        return () => this.liveListeners.delete(listener);
    };

    private emitLive(call: (listener: LiveListener) => void): void {
        for (const listener of this.liveListeners) {
            try {
                call(listener);
            } catch (error) {
                console.warn("matron:live-listener", error);
            }
        }
    }

    public async initialise(): Promise<void> {
        let config = {};
        try {
            config = await loadMatronConfig();
        } catch (error) {
            this.patch({
                phase: "signed-out",
                connectionError: error instanceof Error ? error.message : "Could not load Matron configuration",
            });
            return;
        }
        this.patch({ config });

        const session = storedSession();
        if (!session) {
            this.patch({ phase: "signed-out" });
            return;
        }

        try {
            await this.startSession(session);
        } catch (error) {
            // Only a refused token ends the session. Any other failure (storage that would not
            // open, a server that could not be reached) keeps it, so the next load tries again
            // instead of asking for the password.
            if (isAuthRefusal(error)) {
                localStorage.removeItem(DOCUMENT_DRAFTS_KEY);
                localStorage.removeItem(SESSION_KEY);
            }
            // Still signed in, so no password is asked for: another tab would take a new sign-in for
            // a sign-out, and clear the stored session and queue as it goes.
            const olderTab = error instanceof OlderTabError;
            if (olderTab) {
                void error.cleared.then(
                    () => {
                        this.patch({ phase: "loading", startProblem: undefined, connectionError: undefined });
                        return this.initialise();
                    },
                    () => this.patch({ startProblem: "storage" }),
                );
            }
            this.patch({
                phase: "signed-out",
                startProblem: olderTab ? "older-tab" : error instanceof LocalStoreError ? "storage" : undefined,
                session: undefined,
                connectionError: error instanceof Error ? error.message : "Could not restore the device session",
            });
        }
    }

    public suggestedServer(): string {
        return this.state.config.journal_server_url || localStorage.getItem(LAST_SERVER_KEY) || "";
    }

    /**
     * Sign in with a password. Resolves with nothing once signed in, or with a challenge when the
     * account has two-factor on (or must set it up): the sign-in screen then asks for a code.
     */
    public async login(serverInput: string, username: string, password: string): Promise<TwoFactorChallenge | void> {
        const serverUrl = normalizeServerUrl(serverInput);
        const api = new JournalApi(serverUrl);
        let response: LoginResponse;
        try {
            response = await api.login(username.trim(), password, deviceName());
        } catch (error) {
            const challenge = twoFactorChallengeFrom(error, serverUrl, username.trim());
            if (challenge) return challenge;
            throw error;
        }
        await this.finishLogin(serverUrl, username.trim(), response);
    }

    /** Whether the server typed on the sign-in screen mails reset links (no auth). */
    public async forgotPasswordEnabled(serverInput: string): Promise<boolean> {
        return new JournalApi(normalizeServerUrl(serverInput)).forgotPasswordEnabled();
    }

    /** Ask for a reset link for a username or email address (no auth; the answer reveals nothing). */
    public async forgotPassword(serverInput: string, identifier: string): Promise<void> {
        return new JournalApi(normalizeServerUrl(serverInput)).forgotPassword(identifier.trim());
    }

    /**
     * Spend a reset link (no auth). The journal signs out every client device of the account, so
     * a browser signed in to that journal signs itself out locally as well. (It may be signed in
     * as someone else, but a reset on a shared browser should leave nobody signed in on it.)
     */
    public async resetPassword(serverInput: string, token: string, newPassword: string): Promise<void> {
        const serverUrl = normalizeServerUrl(serverInput);
        await new JournalApi(serverUrl).resetPassword(token, newPassword);
        if (this.state.session?.serverUrl === serverUrl) await this.logout();
    }

    /**
     * The code step: a 6-digit code or a recovery code for the challenge's ticket. When a recovery
     * code was spent the sign-in is held so the screen can say how many are left.
     */
    public async loginWithCode(
        challenge: TwoFactorChallenge,
        code: string,
    ): Promise<{ usedRecoveryCode: boolean; recoveryCodesLeft: number } & HeldSignIn> {
        const response = await new JournalApi(challenge.serverUrl).loginTwoFactor(challenge.ticket, code.trim());
        return {
            usedRecoveryCode: response.used_recovery_code === true,
            recoveryCodesLeft: response.recovery_codes_left,
            finish: () => this.finishLogin(challenge.serverUrl, challenge.username, response),
        };
    }

    /** Enrolment at sign-in: the new secret to show as a QR code. */
    public loginTwoFactorSetup(challenge: TwoFactorChallenge): Promise<TwoFactorSetup> {
        return new JournalApi(challenge.serverUrl).loginTwoFactorSetup(challenge.ticket);
    }

    /** Enrolment at sign-in, confirmed with a code. Held until the recovery codes have been shown. */
    public async loginTwoFactorEnable(
        challenge: TwoFactorChallenge,
        code: string,
    ): Promise<{ recoveryCodes: string[] } & HeldSignIn> {
        const response = await new JournalApi(challenge.serverUrl).loginTwoFactorEnable(challenge.ticket, code.trim());
        return {
            recoveryCodes: response.recovery_codes,
            finish: () => this.finishLogin(challenge.serverUrl, challenge.username, response),
        };
    }

    private async finishLogin(serverUrl: string, username: string, response: LoginResponse): Promise<void> {
        const session: Session = {
            serverUrl,
            token: response.token,
            deviceId: response.device_id,
            userId: response.user_id,
            username,
        };
        localStorage.setItem(SESSION_KEY, JSON.stringify(session));
        localStorage.setItem(LAST_SERVER_KEY, serverUrl);
        await this.startSession(session);
        // A deep link followed WITHOUT a stored session lands here (interactive login), not in
        // initialise's stored-session branch, and no hashchange fires — apply it now so the linked
        // file opens instead of being stranded behind the conversation view.
    }

    /**
     * Sign out from Settings. The journal is told first, so the token stops working everywhere
     * and not just in this browser (revoking your own device is the journal's logout). That call
     * is best effort: offline, or a slow journal, must not keep the user signed in.
     *
     * A Coordinator approval switch that is still saving goes first: once the token is revoked
     * the journal refuses the change, and a switch the user turned off would stay on. The wait is
     * bounded like the revoke. If turning one off was not saved in that time the user stays signed
     * in and `signOutUnsaved` names the switches, for a prompt that offers `retrySignOut` and
     * `signOutAnyway`.
     */
    public signOut(): Promise<void> {
        // A second call while the first still waits joins it, so the session is ended once.
        // `logout` drops it: a later session's Sign out must not join one from the session before.
        if (!this.signingOut) {
            const mine: Promise<void> = this.signOutOnce().finally(() => {
                if (this.signingOut === mine) this.signingOut = undefined;
            });
            this.signingOut = mine;
        }
        return this.signingOut;
    }

    private async signOutOnce(): Promise<void> {
        const api = this.api;
        const unsaved = await this.approvalSwitchesLeftOn();
        if (this.api !== api) return;
        // The prompt, if it is already up for a retry, stays up until the answer is known.
        if (unsaved.length) this.patch({ signOutUnsaved: unsaved });
        else await this.endSession();
    }

    /** The prompt's "Try again": turn the unsaved switches off again, then sign out as before. */
    public async retrySignOut(): Promise<void> {
        for (const key of this.state.signOutUnsaved ?? []) {
            // One that is still saving is only waited for again, and one that was saved after all
            // (the answer came once the prompt was up) needs nothing more.
            if (this.approvalSwitchSaving(key) || this.approvalSwitchSaves.get(key)?.result) continue;
            // Sent even if the switch shows off by now: the journal may still have it on.
            if (key === "consent") void this.setCoordinatorConsent(false, true);
            else if (key === "transfers") void this.setCoordinatorTransferConsent(false, true);
            else void this.patchUserSettings({ auto_approve_coordinator_spawns: false });
        }
        await this.signOut();
    }

    /** The prompt closed without a choice: the user stays signed in. */
    public dismissSignOutPrompt(): void {
        if (this.state.signOutUnsaved) this.patch({ signOutUnsaved: undefined });
    }

    /** The prompt's "Sign out anyway": the sign-in page then says what may still be on. */
    public async signOutAnyway(): Promise<void> {
        // Without the ones that were saved after all, once the prompt was up.
        const unsaved = (this.state.signOutUnsaved ?? []).filter((key) => !this.approvalSwitchSaves.get(key)?.result);
        await this.endSession(unsaved.length ? signOutUnsavedWarning(unsaved) : undefined);
    }

    private async endSession(message?: string): Promise<void> {
        this.beginLogout();
        const api = this.api;
        const deviceId = this.state.session?.deviceId;
        if (api && deviceId !== undefined) {
            const revoke = api.revokeDevice(deviceId).catch(() => undefined);
            await Promise.race([revoke, new Promise((resolve) => setTimeout(resolve, SIGN_OUT_REVOKE_TIMEOUT_MS))]);
        }
        if (this.api === api) await this.logout(message);
    }

    /**
     * Waits, for at most SIGN_OUT_SAVE_TIMEOUT_MS, until no Coordinator approval switch is still
     * saving. Returns the switches whose newest change turned them off and was not saved by then.
     * A change made while this waits counts too, on any of the switches, within the same time.
     */
    private async approvalSwitchesLeftOn(): Promise<ApprovalSwitch[]> {
        let timer: number | undefined;
        const timeout = new Promise<undefined>((resolve) => {
            timer = window.setTimeout(() => resolve(undefined), SIGN_OUT_SAVE_TIMEOUT_MS);
        });
        // A change that failed before now was shown as failed at the time; it is not asked about,
        // unless it is one the prompt is asking about and Try again could not send it again.
        for (const [key, save] of this.approvalSwitchSaves) {
            if (save.result !== undefined && !this.state.signOutUnsaved?.includes(key)) {
                this.approvalSwitchSaves.delete(key);
            }
        }
        try {
            for (;;) {
                const saving = APPROVAL_SWITCHES.flatMap((key) => this.approvalSwitchSaving(key) ?? []);
                if (!saving.length) break;
                if ((await Promise.race([Promise.all(saving), timeout])) === undefined) break;
            }
            // The newest change to each switch decides, whether it ended during the wait or not.
            return APPROVAL_SWITCHES.filter((key) => {
                const save = this.approvalSwitchSaves.get(key);
                return save !== undefined && save.off && save.result !== true;
            });
        } finally {
            window.clearTimeout(timer);
        }
    }

    /** The newest change to this switch, if it is still on its way. */
    private approvalSwitchSaving(key: ApprovalSwitch): Promise<boolean> | undefined {
        const save = this.approvalSwitchSaves.get(key);
        return save && save.result === undefined ? save.saved : undefined;
    }

    /**
     * Sends a change to an approval switch, unless the session it was made in has ended while it
     * waited its turn (undefined then). `logout` only clears `this.api` after the local database is
     * wiped, so the session counter is what says the session is over. A change made during that
     * wipe already carries the new count, so `loggingOut` and the api are checked as well.
     *
     * Turning a switch off is still sent after the session ended, as a best effort: once the
     * device is revoked the journal refuses it, which is why Sign out waits for these saves first
     * (unless the user chose Sign out anyway). It only helps on the other ways a session ends,
     * where the token may still be good.
     *
     * Turning one on is aborted when the session ends. The desktop build cannot abort, which is
     * what the re-read is for: there the old "on" may be answered once a later session is running,
     * after that session turned the switch off, so the switch is read again there and then. The
     * same goes for an old "off" that is answered that late. It is never read in the old session's
     * last moments, with the token that is being given up.
     */
    private async sendApprovalSwitch<T>(
        api: JournalApi,
        gen: number,
        on: boolean,
        send: (signal?: AbortSignal) => Promise<T>,
        read: ApprovalSwitchRead,
    ): Promise<T | undefined> {
        if (on && (this.sessionGen !== gen || this.loggingOut || this.api !== api)) return undefined;
        const request = on ? new AbortController() : undefined;
        if (request) this.approvalOnRequests.add(request);
        try {
            return await send(request?.signal);
        } finally {
            if (request) this.approvalOnRequests.delete(request);
            // Only once a later session has begun: not while this one ends, nor while signed out.
            if (this.api && this.api !== api) void this.rereadApprovalSwitch(read);
        }
    }

    /**
     * Reads an approval switch again from the journal. A change that is still saving goes first,
     * and a change made while the read was out means reading once more: a read is dropped as older
     * than such a change, and nothing else would read again if the change then failed. For
     * GET /settings that holds for a change to any setting.
     *
     * One of these runs at a time for each read. Asked for again meanwhile, the one that is running
     * reads once more, so two of them cannot keep dropping each other's answers.
     */
    private async rereadApprovalSwitch(read: ApprovalSwitchRead): Promise<void> {
        const api = this.api;
        if (!api) return;
        const running = this.approvalRereads.get(read);
        if (running?.api === api) {
            running.again = true;
            return;
        }
        const mine = { api, again: false };
        this.approvalRereads.set(read, mine);
        const keys: ApprovalSwitch[] = read === "settings" ? ["spawnApproval"] : ["consent", "transfers"];
        const newest = (): (ApprovalSwitchSave | undefined)[] => keys.map((key) => this.approvalSwitchSaves.get(key));
        try {
            for (;;) {
                for (;;) {
                    const saving: Promise<unknown>[] = keys.flatMap((key) => this.approvalSwitchSaving(key) ?? []);
                    const others = this.settingsWrites.other;
                    if (read === "settings") saving.push(others);
                    await Promise.all(saving);
                    const quiet = read !== "settings" || this.settingsWrites.other === others;
                    if (quiet && !keys.some((key) => this.approvalSwitchSaving(key))) break;
                }
                if (this.api !== api) return;
                mine.again = false;
                const before = newest();
                const answered = read === "settings" ? this.loadSettings() : this.loadCoordinatorConsent();
                // The counter moves when a settings change, or another read, drops this answer.
                const settingsGen = this.settingsGen;
                await answered;
                if (this.api !== api) return;
                const dropped = read === "settings" && this.settingsGen !== settingsGen;
                if (!dropped && !mine.again && newest().every((save, i) => save === before[i])) return;
            }
        } finally {
            if (this.approvalRereads.get(read) === mine) this.approvalRereads.delete(read);
        }
    }

    /** Notes a change to an approval switch that is on its way to the journal. */
    private trackApprovalSwitchSave(key: ApprovalSwitch, off: boolean, saved: Promise<boolean>): void {
        const save: ApprovalSwitchSave = {
            off,
            saved: saved.then((result) => {
                save.result = result;
                return result;
            }),
        };
        this.approvalSwitchSaves.set(key, save);
    }

    private beginLogout(): void {
        if (this.loggingOut) return;
        this.sessionGen += 1;
        this.loggingOut = true;
        this.globalSearchAbort?.abort();
        this.globalSearchAbort = undefined;
        this.emit();
    }

    public async logout(message?: string): Promise<void> {
        this.beginLogout();
        this.waitingAnswers?.clear();
        this.peopleReplay?.controller.abort();
        this.peopleReplay = undefined;
        this.approvalKeysRead = undefined;
        if (this.state.approvalSetupEligible) this.patch({ approvalSetupEligible: undefined });
        this.avatarPreviews?.clear();
        this.devicesRead = undefined;
        this.boxAvatarStamps.clear();
        this.boxAvatarSaves.clear();
        this.cancelLinkedNumber();
        this.trackerItemRevisions.clear();
        this.trackerLinkCache.clear();
        for (const request of this.approvalOnRequests) request.abort();
        this.approvalOnRequests.clear();
        for (const controller of this.inFlightUploads.values()) controller.abort();
        this.inFlightUploads.clear();
        this.uploadConvos.clear();
        this.dismissedAttachments.clear();
        this.undiscarded.clear();
        this.pendingFiles.clear();
        this.transientAttachmentErrors.clear();
        this.clearOutboxPumpState();
        this.seen.reset();
        this.stopWatchingFocus?.();
        this.stopWatchingFocus = undefined;
        this.connection?.stop();
        this.connection = undefined;
        if (this.storageListener) {
            window.removeEventListener("storage", this.storageListener);
            this.storageListener = undefined;
        }
        this.resetTransientSyncState();
        try {
            await this.database?.reset();
        } catch {
            // Signing out must not be blocked by a failed local cleanup.
        }
        this.database?.close();
        this.database = undefined;
        this.api = undefined;
        this.loggingOut = false;
        // Only now: until the session is gone, another Sign out joins the one that is ending it.
        this.signingOut = undefined;
        window.clearTimeout(this.passkeyTimer);
        this.passkeyTimer = undefined;
        this.passkeyUser = undefined;
        this.coordinatorConsentConfirmed = undefined;
        this.coordinatorTransferConfirmed = undefined;
        this.coordinatorOwnBoxConfirmed = undefined;
        // A write still pending from this session must not hold up the next session's writes.
        this.coordinatorConsentWrite = Promise.resolve();
        this.coordinatorTransferWrite = Promise.resolve();
        this.coordinatorOwnBoxWrite = Promise.resolve();
        this.settingsWrites = emptySettingsWrites();
        this.approvalSwitchSaves.clear();
        this.coordinatorConsentPending = 0;
        this.coordinatorTransferPending = 0;
        this.coordinatorOwnBoxPending = 0;
        resetSessionStops();
        this.defaultsServer = undefined;
        this.defaultsPending.clear();
        this.defaultsSaving.clear();
        this.boxDefaultsServer.clear();
        this.boxDefaultsInFlight.clear();
        this.boxDefaultsPending.clear();
        this.boxDefaultsSaving.clear();
        this.boxDefaultsStamps.clear();
        this.boxDefaultsList = [];
        this.boxDefaultsErrorBox = undefined;
        this.boxDefaultsErrorAt = 0;
        for (const url of this.mediaUrls.values()) URL.revokeObjectURL(url);
        this.mediaUrls.clear();
        this.mediaUrlRequests.clear();
        for (const url of this.mediaPreviewUrls.values()) URL.revokeObjectURL(url);
        this.mediaPreviewUrls.clear();
        this.mediaPreviewRequests.clear();
        this.filesApiInstance?.dispose();
        this.filesApiInstance = undefined;
        this.expiredMedia.clear();
        this.voiceNoteLookups.clear();
        this.startIntents = startedSessionIntents();
        this.newVerdictPending.clear();
        // The archived-conversations key is deliberately left in place: it is a per-device
        // preference that re-login should restore. Clearing it here would also go unnoticed
        // by this tab, since storage events only fire in other tabs.
        localStorage.removeItem(DOCUMENT_DRAFTS_KEY);
        localStorage.removeItem(SESSION_KEY);
        this.state = {
            ...blankState(),
            phase: "signed-out",
            config: this.state.config,
            connectionError: message,
        };
        this.emit();
    }

    public async listAgents(): Promise<DeviceDTO[]> {
        const api = this.api;
        if (!api) throw new Error("Not signed in.");
        const gen = this.sessionGen;
        const response = await this.readDevices(api);
        if (this.sessionGen !== gen || this.loggingOut) return [];
        this.rememberBoxStatuses(response.devices);
        const sessionBoxes = new Set(
            this.state.conversations.flatMap((conversation) =>
                conversation.agent_device_id != null &&
                !conversation.id.startsWith("bridge-") &&
                conversation.kind !== "channel"
                    ? [conversation.agent_device_id]
                    : [],
            ),
        );
        return response.devices
            .filter((device) => isBoxDevice(device, this.state.boxStatuses, sessionBoxes))
            .sort(
                (left, right) =>
                    Number(right.connected) - Number(left.connected) ||
                    (left.name ?? "").localeCompare(right.name ?? "") ||
                    left.device_id - right.device_id,
            );
    }

    /** The new Chats header needs the owning box and its latest vitals even on a cached
     * start or a fresh sign-in, before that box sends any live frames. Do not block the
     * transcript on this request; a reconnect will retry it. */
    private async loadUnknownBoxes(ownsReplay: () => boolean): Promise<void> {
        const api = this.api;
        if (!api || !this.hasUnknownBox()) return;
        const statusBefore = this.state.boxStatuses;
        try {
            const { devices } = await this.readDevices(api);
            if (!ownsReplay() || this.api !== api) return;
            // Vitals-only socket reports can keep the old full report's reported_at.
            // Do not let an in-flight roster load overwrite such a newer sample.
            this.rememberBoxStatuses(
                devices.filter((device) => {
                    const current = this.state.boxStatuses[device.device_id];
                    return (
                        current === statusBefore[device.device_id] ||
                        (device.status?.reported_at ?? 0) > (current?.reported_at ?? 0)
                    );
                }),
            );
            // Snapshot/live names take precedence over these fallback names.
            this.patch({
                agentDevices: devices.flatMap((device) =>
                    device.kind === "agent" && device.name?.trim()
                        ? [{ device_id: device.device_id, name: device.name, tag_char: device.tag_char }]
                        : [],
                ),
            });
        } catch {
            // Offline/older journal: keep the roster we already have.
        }
    }

    // Seed each box's stored report from the roster, but never regress a row a live
    // `box_status` frame has already moved past (protocol.md: latest report wins).
    private rememberBoxStatuses(devices: DeviceDTO[]): void {
        let next: Record<number, BoxStatus> | undefined;
        for (const device of devices) {
            if (!device.status) continue;
            const current = this.state.boxStatuses[device.device_id];
            if (current && current.reported_at > device.status.reported_at) continue;
            next ??= { ...this.state.boxStatuses };
            next[device.device_id] = device.status;
        }
        if (next) this.patch({ boxStatuses: next });
    }

    // A live report replaces the stored row for that box wholesale — the blocks the frame
    // omits are gone, not kept — except a vitals-only report, which only refreshes `vitals`.
    private handleBoxStatus(frame: JournalBoxStatusFrame): void {
        const deviceId: unknown = frame.device_id;
        if (typeof deviceId !== "number" || !Number.isFinite(deviceId)) return;
        const status = parseBoxStatus(frame);
        if (!status) return;
        const kept = this.state.boxStatuses[deviceId];
        const next = status.vitals && Object.keys(status).length === 2 && kept ? { ...kept, ...status } : status;
        this.patch({ boxStatuses: { ...this.state.boxStatuses, [deviceId]: next } });
    }

    /**
     * What a box offers for a new session (v6 options sheet): recent folders plus the model and
     * agent options and defaults the bridge's `recent_folders` reply carries. Throws when the box
     * can't answer, so the caller can show its own error.
     */
    public async sessionOptions(agentDeviceId: number): Promise<SessionOptions> {
        const reply = await this.agentRpc(agentDeviceId, "recent_folders", {});
        // `reach`: the box itself never answered (relay refusal or timeout), so it is not up.
        if (!reply.ok) throw Object.assign(new Error(reply.code ?? "unavailable"), { reach: reply.origin !== "agent" });
        // The decoder is only needed by New Chat; keep it out of the initial app download.
        const { parseSessionOptions } = await import("./new-session-options");
        return parseSessionOptions(reply.result);
    }

    // One ask of a box that may be asleep. The journal boots an idle-stopped box whenever a
    // request targets it and refuses that request with `agent_unreachable`, so the first refused
    // ask is the wake and re-asking until the box answers is how a caller learns it is up. A
    // timeout also reads as booting: mid-boot the socket can be up before the bridge is.
    public async probeAgent(agentDeviceId: number): Promise<AgentProbe> {
        const reply = await this.agentRpc(agentDeviceId, "recent_folders", {});
        if (reply.ok || reply.origin === "agent") return "up";
        if (reply.code === "agent_unreachable" || reply.origin === "timeout") return "booting";
        return "failed";
    }

    public startSessionRpc(
        agentDeviceId: number,
        workdir: string,
        browser: boolean,
        choice: StartSessionPicks & { idempotencyKey?: string } = {},
    ): Promise<StartOutcome> {
        if (this.startSessionRequest) {
            return Promise.resolve({ kind: "error", message: "A session is already starting — please wait." });
        }

        const request = this.performStartSessionRpc(agentDeviceId, workdir, browser, choice);
        this.startSessionRequest = request;
        const clear = (): void => {
            if (this.startSessionRequest === request) this.startSessionRequest = undefined;
        };
        void request.then(clear, clear);
        return request;
    }

    private async performStartSessionRpc(
        agentDeviceId: number,
        workdir: string,
        browser: boolean,
        choice: StartSessionPicks & { idempotencyKey?: string } = {},
    ): Promise<StartOutcome> {
        const params: { workdir?: string; browser?: true; idempotency_key?: string } & StartSessionPicks = {};
        const normalizedWorkdir = workdir.trim();
        if (normalizedWorkdir) params.workdir = normalizedWorkdir;
        if (browser) params.browser = true;
        if (choice.agent) params.agent = choice.agent;
        if (choice.model) params.model = choice.model;
        if (choice.effort) params.effort = choice.effort;
        // One key per operator intent: a retry after an uncertain start re-answers the same
        // conversation instead of spawning a second one (bridge start dedup).
        if (choice.idempotencyKey) params.idempotency_key = choice.idempotencyKey;

        // The session this start brings is the user's own: it must not arrive marked "New".
        this.startIntents.noteBox(agentDeviceId, Date.now());
        const reply = await this.agentRpc(agentDeviceId, "start", params);
        if (reply.ok) {
            if (typeof reply.result !== "object" || reply.result === null || Array.isArray(reply.result)) {
                return { kind: "uncertain" };
            }
            const convoId = (reply.result as Record<string, unknown>).convo_id;
            if (typeof convoId === "string" && convoId.length > 0) {
                // Its first frames may have beaten this reply. If they already settled its verdict,
                // only the box's ask is left, and any mark it got is undone: it is the user's own
                // even when the sheet was dismissed and it is not opened. Otherwise (not seen yet,
                // or its verdict still waits for the titled meta) it is claimed by id.
                const seen = this.state.conversations.some((candidate) => candidate.id === convoId);
                if (seen && !this.newVerdictPending.has(convoId)) {
                    this.startIntents.forgetBox(agentDeviceId);
                    this.clearNewMark(convoId);
                } else {
                    this.startIntents.noteConversation(convoId, agentDeviceId);
                }
                return { kind: "created", convoId };
            }
            return { kind: "uncertain" };
        }
        // A refusal brings no session; a session that does arrive on this box later is not this ask's.
        if (reply.origin !== "timeout") this.startIntents.forgetBox(agentDeviceId);
        if (reply.origin === "relay") {
            return {
                kind: "error",
                reach: true,
                message:
                    reply.code === "not_connected" || reply.code === "not_ready"
                        ? "Still connecting — try again in a moment."
                        : "Couldn't reach that box — try again.",
            };
        }
        if (reply.origin === "agent" && reply.code === "bad_workdir") {
            return { kind: "error", code: "bad_workdir", message: "That folder doesn’t exist on the box." };
        }
        // The pickers only ever show what this box's own reply offered, so these mean the box
        // has changed since; the Default rows always work.
        if (reply.origin === "agent" && reply.code === "bad_model") {
            return { kind: "error", message: "That box doesn't offer that model — pick another." };
        }
        if (reply.origin === "agent" && reply.code === "bad_effort") {
            return { kind: "error", message: "That box doesn't offer that effort — pick another." };
        }
        if (reply.origin === "agent" && reply.code === "bad_agent") {
            return { kind: "error", message: "That box can't start that agent — pick another." };
        }
        // A bridge without Codex's app-server transport refuses browser tools on an explicit Codex
        // start: a definite refusal, so no session is coming — not "may have started".
        if (reply.origin === "agent" && reply.code === "bad_request" && choice.agent === "codex" && browser) {
            return { kind: "error", message: "That box can't give Codex browser tools — untick Browser tools." };
        }
        return { kind: "uncertain" };
    }

    /**
     * Full-text search over message content for the Apple-parity "Messages" section. The caller
     * (the search box) debounces; this method owns correctness:
     *  - An empty/blank OR over-length (server rejects >256) query clears the section without a
     *    request, so a giant paste reads as "no results", not a spurious "unavailable" outage.
     *  - searchSeq ensures only the newest request applies; searchAbort cancels the prior in-flight
     *    request AND a per-request timeout aborts one that never settles — bounded exit, so the
     *    section can't hang on "Searching…" and obsolete searches don't pile up.
     *  - Hits stay bound to the query that produced them: a new query starts empty (loading), so an
     *    earlier query's hits are never shown under a later query's label.
     *  - A server/transport/timeout error degrades to a failed empty state, never a throw — the
     *    chat-title filter keeps working regardless.
     */
    public async searchMessages(rawQuery: string): Promise<void> {
        const query = rawQuery.trim();
        this.searchAbort?.abort(); // cancel any in-flight request; its stale result is guarded off below
        this.searchAbort = undefined;
        if (!query || query.length > MESSAGE_SEARCH_MAX_QUERY_LEN) {
            this.searchSeq += 1; // supersede any in-flight request so its result is ignored
            if (this.state.messageSearch) this.patch({ messageSearch: undefined });
            return;
        }
        if (!this.api) return;
        const seq = ++this.searchSeq;
        const controller = new AbortController();
        this.searchAbort = controller;
        this.patch({ messageSearch: { query, hits: [], loading: true, failed: false } });
        try {
            const response = await requestWithin(
                this.api.search(query, MESSAGE_SEARCH_LIMIT, controller.signal),
                controller,
                MESSAGE_SEARCH_TIMEOUT_MS,
                "timeout",
            );
            if (seq !== this.searchSeq) return;
            // Defensive parse: the /search producer is a separate service, so guard against a
            // version-skewed or malformed success (hits not an array, a hit missing fields) rather
            // than letting it crash the render. A non-conforming payload degrades to "no results".
            this.patch({
                messageSearch: {
                    query,
                    hits: sanitizeSearchHits(response).filter(this.outsidePeopleChats),
                    loading: false,
                    failed: false,
                },
            });
        } catch {
            if (seq !== this.searchSeq) return;
            this.patch({ messageSearch: { query, hits: [], loading: false, failed: true } });
        } finally {
            if (this.searchAbort === controller) this.searchAbort = undefined;
        }
    }

    /**
     * Pull a conversation's newest page from the server into the local store, once per session,
     * for a child whose history predates this tab. Concurrent callers share one request; it is
     * bounded by CONVERSATION_TAIL_TIMEOUT_MS so a stalled request never holds a card. Resolves
     * true when new history was stored (callers then re-read conversationEvents), false when
     * nothing changed or the request failed (a later call retries a failure).
     */
    public refreshConversationTail(conversationId: string): Promise<boolean> {
        const inflight = this.conversationTailFetches.get(conversationId);
        if (inflight) return inflight;
        const database = this.database;
        const api = this.api;
        if (!database || !api) return Promise.resolve(false);
        // The catch below compares against this to forget only its own request.
        const slot: { request?: Promise<boolean> } = {};
        const request = (async (): Promise<boolean> => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            try {
                const response = await Promise.race([
                    api.messages(conversationId, undefined, CONVERSATION_TAIL_SIZE),
                    new Promise<never>((_resolve, reject) => {
                        timer = setTimeout(
                            () => reject(new Error("conversation tail timed out")),
                            CONVERSATION_TAIL_TIMEOUT_MS,
                        );
                    }),
                ]);
                if (this.database !== database) return false;
                await database.putHistory(response.events);
                return response.events.length > 0;
            } catch {
                // Let a later mount retry; the stored events still render meanwhile. Only forget
                // THIS request: a reset may have cleared the map and a newer one taken the slot.
                if (this.conversationTailFetches.get(conversationId) === slot.request) {
                    this.conversationTailFetches.delete(conversationId);
                }
                return false;
            } finally {
                if (timer !== undefined) clearTimeout(timer);
            }
        })();
        slot.request = request;
        this.conversationTailFetches.set(conversationId, request);
        return request;
    }

    /** Opens the Search page; `query`, when given, replaces the text it shows (For you's link). */
    public openSearch(query?: string): void {
        if (query !== undefined && query !== this.state.globalSearchQuery) this.setGlobalSearchQuery(query);
        if (this.state.trackerItem) this.patch({ trackerItem: null });
        if (this.state.trackerMission) this.patch({ trackerMission: null });
        this.openTrackerView({ view: "search", itemId: null, missionId: null, projectId: null, memoryName: null });
        // Already open, the page is not remounted: this tells it to take the focus again.
        this.patch({ globalSearchFocus: (this.state.globalSearchFocus ?? 0) + 1 });
    }

    /** The Search page's text. The page debounces the request (searchEverything). */
    public setGlobalSearchQuery(query: string): void {
        this.patch({ globalSearchQuery: query });
    }

    /**
     * Search everything (the Search page): tracker entities and matching conversations from
     * `GET /search/all`, with the same guarantees as searchMessages — only the newest request
     * applies, a prior one is aborted, a timeout bounds it, and a failure is a "failed" state.
     */
    public async searchEverything(rawQuery: string): Promise<void> {
        const api = this.api;
        if (!api || this.loggingOut) return;
        const query = rawQuery.trim();
        // The same text again (a trailing space, a return to the page) keeps the request in
        // flight or the answer on screen; aborting it here would report an outage.
        if (query && this.state.globalSearch?.query === query && !this.state.globalSearch.failed) return;
        this.globalSearchAbort?.abort();
        this.globalSearchAbort = undefined;
        if (!query || query.length > MESSAGE_SEARCH_MAX_QUERY_LEN) {
            if (this.state.globalSearch) this.patch({ globalSearch: undefined });
            return;
        }
        const gen = this.sessionGen;
        const controller = new AbortController();
        this.globalSearchAbort = controller;
        this.patch({ globalSearch: { query, results: [], chats: [], loading: true, failed: false } });
        try {
            const response = await requestWithin(
                api.searchAll(query, GLOBAL_SEARCH_LIMIT, controller.signal),
                controller,
                MESSAGE_SEARCH_TIMEOUT_MS,
                "timeout",
            );
            if (this.globalSearchAbort !== controller || this.sessionGen !== gen) return;
            this.patch({
                globalSearch: {
                    query,
                    results: sanitizeGlobalResults(response),
                    chats: sanitizeGlobalChats(response).filter(this.outsidePeopleChats),
                    loading: false,
                    failed: false,
                },
            });
        } catch {
            if (this.globalSearchAbort !== controller || this.sessionGen !== gen) return;
            this.patch({ globalSearch: { query, results: [], chats: [], loading: false, failed: true } });
        } finally {
            if (this.globalSearchAbort === controller) this.globalSearchAbort = undefined;
        }
    }

    /** A Search page conversation hit: open it on its newest matching message, find bar up. */
    public openGlobalSearchChat(chat: GlobalSearchChat): void {
        const query = this.state.globalSearch?.query;
        if (query) void this.beginChatSearch(query, { conversationId: chat.convo_id, startingAt: chat.top.seq });
        else void this.focusMessage(chat.convo_id, chat.top.seq);
    }

    public async selectConversation(
        conversationId: string,
        opts?: {
            clearUnread?: boolean;
            fromRpcCreate?: boolean;
            suppressNotFound?: boolean;
            documentTarget?: ClientState["documentTarget"];
        },
    ): Promise<void> {
        this.cancelLinkedNumber();
        if (!this.database || !this.state.session) return;
        conversationId = this.peopleChatAround(conversationId)?.id ?? conversationId;
        // fromRpcCreate is for a room created milliseconds ago by this client's own RPC: it arms
        // the sync watchdog (frames must follow shortly) AND tolerates a young room's 404 on
        // history. suppressNotFound wants only the latter — opening a spawn-created room long
        // after the fact must not arm a watchdog that only an incoming frame can clear, or an
        // idle session reports "not syncing" as an error.
        if (opts?.fromRpcCreate) this.armRpcCreateWatchdog(conversationId);
        if (opts?.clearUnread ?? true) this.clearUnreadOverride(conversationId);
        // Opening a conversation, by any route, ends its "New" marker.
        this.clearNewMark(conversationId);
        storeSelectedConversation(this.state.session, conversationId);
        this.rememberChat(this.state.session, conversationId);
        // Selecting a conversation closes the Tracker pane, so it drops the cached item detail the
        // same way closeTrackerView does.
        if (this.state.trackerView) {
            this.trackerItemGen += 1;
            this.trackerMissionGen += 1;
            this.trackerProjectGen += 1;
        }
        if (this.state.chatSearch && this.state.chatSearch.conversationId !== conversationId) {
            // The bar closes below; a search still in flight there must not answer a bar opened on
            // that conversation again later.
            this.chatSearchSeq += 1;
            this.chatSearchAbort?.abort();
            this.chatSearchAbort = undefined;
        }
        this.patch({
            selectedConversationId: conversationId,
            documentTarget: opts?.documentTarget,
            // Selecting a conversation closes Tracker and Ops so the chosen room becomes visible.
            trackerView: undefined,
            opsView: undefined,
            ...(this.state.trackerView ? { trackerItem: null, trackerMission: null, trackerProject: null } : {}),
            events: [],
            pendingMessages: [],
            focusTarget: undefined,
            // Find in chat searches one conversation; opening another closes its bar.
            ...(this.state.chatSearch && this.state.chatSearch.conversationId !== conversationId
                ? { chatSearch: undefined }
                : {}),
            loadingHistory: false,
            hasOlderHistory: this.history.get(conversationId)?.hasMore ?? true,
            activity: this.activities.get(conversationId),
            sessionStatus: this.statuses.get(conversationId),
            textStreams: { ...(this.textStreams.get(conversationId) ?? {}) },
            toolStreams: { ...(this.toolStreams.get(conversationId) ?? {}) },
        });
        // A conversation opened for the first time needs its history from the journal. Ask for it
        // now, alongside the local read below, instead of after it: the request then overlaps the
        // IndexedDB read and the first render. Whichever refresh lands last wins (refresh epochs).
        const history = this.history.get(conversationId)?.initialized
            ? undefined
            : this.loadOlderHistory({ suppressNotFound: opts?.fromRpcCreate || opts?.suppressNotFound });
        await this.refreshSelectedConversation(conversationId);
        if (this.state.selectedConversationId !== conversationId) {
            await history;
            return;
        }
        this.sendViewing(conversationId);

        const conversation = this.state.conversations.find((candidate) => candidate.id === conversationId);
        if (conversation?.unread_count) this.scheduleRead(conversationId, conversation.last_seq, 0);

        await history;
    }

    public async openChatDocument(chat: string, doc: string, onResult?: (found: boolean) => void): Promise<void> {
        const done = (found?: boolean) => {
            if (this.state.documentTarget?.done !== done) return false;
            this.patch({ documentTarget: undefined });
            if (found !== undefined) onResult?.(found);
            return true;
        };
        await this.selectConversation(chat, { documentTarget: { doc, chat, done } });
        const { conversations } = this.state;
        if (conversations.length && !conversations.some(({ id }) => id === chat)) done(false);
    }

    /**
     * Every conversation opened goes on this window's recent list. Which of them was the
     * Coordinator is decided when the list is read (lastChat): hello_ok can name the Coordinator
     * after a reload has already reopened it.
     */
    private rememberChat(session: Session, conversationId: string): void {
        const recent = storedRecentChats(session);
        if (recent[0] === conversationId) return;
        storeRecentChats(
            session,
            [conversationId, ...recent.filter((id) => id !== conversationId)].slice(0, RECENT_CHATS_MAX),
        );
    }

    /**
     * The chat the new frame's Chats returns to: the one this window opened last that is still
     * listed in Chats. Undefined for none.
     */
    public lastChat(): string | undefined {
        const { session, conversations, coordinatorConvoId } = this.state;
        if (!session) return undefined;
        return storedRecentChats(session).find(
            (id) => id !== coordinatorConvoId && conversations.some((conversation) => conversation.id === id),
        );
    }

    /**
     * The new frame's Chats destination (the rail, the tab bar, its key): the chat list, never the
     * Coordinator. `listAlone` (stacked widths, the tab bar) lands on the list with nothing open.
     * Side by side, an open chat stays beside the list. The Coordinator gives way to the last
     * chat (lastChat) or the list alone.
     */
    public showChats(listAlone: boolean): void {
        this.cancelLinkedNumber();
        this.closeTrackerView();
        this.closeOpsView();
        const selected = this.state.selectedConversationId;
        if (!selected) return;
        if (listAlone) {
            this.clearSelection();
            return;
        }
        if (selected !== this.state.coordinatorConvoId) return;
        const last = this.lastChat();
        if (last) void this.selectConversation(last);
        else this.clearSelection();
    }

    public showRooms(): void {
        this.patch({ roomsListRequest: (this.state.roomsListRequest ?? 0) + 1 });
        this.showChats(true);
    }

    public clearSelection(): void {
        this.cancelLinkedNumber();
        // Find in chat belongs to the conversation being left: a search still in flight must not
        // reopen it, nor answer a bar opened there later.
        this.endChatSearch();
        this.sendViewing(null);
        if (this.state.session) storeSelectedConversation(this.state.session, undefined);
        this.patch({ selectedConversationId: undefined, events: [], pendingMessages: [] });
    }

    public archiveConversation(conversationId: string): void {
        this.setArchived(conversationId, true);
    }

    public unarchiveConversation(conversationId: string): void {
        this.setArchived(conversationId, false);
    }

    public pinConversation(id: string): void {
        if (this.setFlag("pinnedIds", id, true)) this.patch({ feedback: { kind: "pinned" } });
    }

    public unpinConversation(id: string): void {
        if (this.setFlag("pinnedIds", id, false)) this.patch({ feedback: { kind: "unpinned" } });
    }

    /** Names and icons as the journal last said, and its version of them, 0 for none: `labels_since`
     *  of the next hello. Null on a journal without them. */
    private journalLabels: ChatLabels | null = null;
    private labelsAt = 0;
    /** Saves the journal has yet to answer, laid over its map in what is shown. */
    private savingLabels: { convoId: string; change: Partial<ChatLabel>; overtaken: boolean }[] = [];

    // ── Journal pins (only while state.journalPins is non-null) ─────────────

    /**
     * PUT /pins/:convo_id — pin or edit a pin. A label of "" leaves the chat without a name of its
     * own, on a journal with chat names; an older one requires a label for a new pin. A part left
     * out stays as it is. Resolves to an inline error
     * message, or undefined on success (the list then comes from the response).
     */
    public savePin(convoId: string, pin: Partial<ChatLabel>): Promise<string | undefined> {
        const api = this.api;
        const editing = this.state.journalPins?.some((row) => row.convo_id === convoId);
        return this.pinRequest((api) => api.putPin(convoId, pin)).then((error) => {
            if (error || this.api !== api) return error;
            // Pinned without a name, a chat goes by what the pin shows: the start of its title.
            const label = pin.label || this.state.journalPins?.find((row) => row.convo_id === convoId)?.label || "";
            this.patch({ feedback: editing ? { kind: "pinUpdated" } : { kind: "pinNamed", label } });
            return error;
        });
    }

    /** POST /pins/:convo_id/move — repoint a pin at another conversation; resolves to an error message. */
    public movePin(convoId: string, toConvoId: string): Promise<string | undefined> {
        const api = this.api;
        return this.pinRequest((api) => api.movePin(convoId, toConvoId)).then((error) => {
            if (!error && this.api === api) this.patch({ feedback: { kind: "pinMoved" } });
            return error;
        });
    }

    /** DELETE /pins/:convo_id; a failure lands in the sidebar's control error. */
    public async removePin(convoId: string): Promise<void> {
        const api = this.api;
        const error = await this.pinRequest((api) => api.deletePin(convoId));
        this.reportPinError(error);
        if (!error && this.api === api) this.patch({ feedback: { kind: "unpinned" } });
    }

    /** One step up or down the Pinned section (PUT /pins with the whole order). */
    public async shiftPin(convoId: string, direction: "up" | "down", shownIds?: readonly string[]): Promise<void> {
        const order = movedPinOrder(this.state.journalPins ?? [], convoId, direction, shownIds);
        if (!order) return;
        this.reportPinError(await this.pinRequest((api) => api.reorderPins(order)));
    }

    /** Move the pin to its offered successor. */
    public async acceptPinSuccessor(pin: ConvoPin): Promise<void> {
        if (!pin.successor) return;
        this.reportPinError(await this.movePin(pin.convo_id, pin.successor.convo_id));
    }

    /** Stop offering the successor. */
    public async dismissPinSuccessor(pin: ConvoPin): Promise<void> {
        const successorId = pin.successor?.convo_id;
        if (!successorId) return;
        this.reportPinError(await this.pinRequest((api) => api.dismissPinSuccessor(pin.convo_id, successorId)));
    }

    /**
     * PUT /labels/:convo_id — the user's own name and icon for a chat ("" clears one). Shown at
     * once and put back if the journal refuses. Resolves to why it failed, or undefined.
     */
    public async saveChatLabel(convoId: string, change: Partial<ChatLabel>): Promise<string | undefined> {
        const { api } = this;
        if (!api) return "Not signed in.";
        const saving = { convoId, change, overtaken: false };
        this.savingLabels.push(saving);
        this.showLabels();
        // Signing out drops the saves under way.
        const settle = (): void => {
            this.savingLabels = this.savingLabels.filter((other) => other !== saving);
            if (this.api === api) this.showLabels();
        };
        try {
            await api.putLabel(convoId, change);
        } catch (error) {
            settle();
            return errorMessage(error) || "Couldn't save the name and icon.";
        }
        if (this.api !== api) return;
        if (saving.overtaken) {
            // The journal spoke of the chat meanwhile, and the answer does not say which came last.
            const labels = await api.labels(this.labelsAt).catch(() => undefined);
            // Frames that came during the read may already say more than it does.
            if (labels && this.api === api && labels.at >= this.labelsAt) this.adoptLabels(labels);
        } else {
            const label = { ...this.journalLabels?.get(convoId), ...change };
            this.adoptLabels({ changes: [{ convo_id: convoId, ...label }], at: this.labelsAt });
        }
        settle();
    }

    /** Names and icons from the journal, applied over the ones it sent before (`all`: over none). */
    private adoptLabels(raw: unknown, all = false): void {
        const before = (!all && this.journalLabels) || new Map<string, ChatLabel>();
        const next = applyLabels(before, raw);
        const session = this.state.session;
        if (!next || !session) return;
        const { changes } = raw as { changes: { convo_id?: unknown }[] };
        for (const saving of this.savingLabels)
            saving.overtaken ||= all || changes.some((change) => change?.convo_id === saving.convoId);
        this.journalLabels = next.labels;
        this.labelsAt = next.at;
        writeStoredLabels(session, next);
        this.showLabels();
    }

    /** The journal's names and icons with the saves under way over them. */
    private showLabels(): void {
        const chatLabels = this.savingLabels.reduce<ChatLabels | null>((labels, { convoId, change }) => {
            const label = { ...labels?.get(convoId), ...change };
            return applyLabels(labels ?? new Map(), { changes: [{ convo_id: convoId, ...label }] })!.labels;
        }, this.journalLabels);
        this.patch({ chatLabels, conversations: withLabels(this.state.conversations, chatLabels) });
    }

    private reportPinError(error: string | undefined): void {
        if (error) this.patch({ controlError: `Couldn't update pins: ${error}` });
    }

    private async pinRequest(run: (api: JournalApi) => Promise<unknown>): Promise<string | undefined> {
        const api = this.api;
        if (!api) return "Not signed in.";
        try {
            const { pins, limit } = parsePinsResponse(await run(api));
            if (this.api === api) this.applyJournalPins(pins, limit);
            return undefined;
        } catch (error) {
            return pinErrorMessage(error);
        }
    }

    /**
     * Adopt the journal's pin list (null = this journal has no pins: keep the browser-local set).
     * The first time pins are supported this session, carry any browser-local pins over.
     */
    private applyJournalPins(pins: ConvoPin[] | null, limit?: number): void {
        const importPending = pins !== null && this.localPinImportPending();
        // Before the sidebar first shows journal pins, stage them while local pins await their
        // carry-over. Once it shows them, keep the list current and import alongside.
        if (importPending && (this.stagedPins !== null || this.state.journalPins === null)) {
            this.stagedPins = pins;
            if (limit !== undefined) this.patch({ pinLimit: limit });
        } else {
            this.stagedPins = null;
            this.patch({ journalPins: pins, ...(limit !== undefined ? { pinLimit: limit } : {}) });
            if (this.state.session) writeCachedPins(this.state.session, pins);
        }
        if (importPending) void this.importLocalPins();
    }

    /** Browser-local pins exist that have not been carried over to the journal yet. */
    private localPinImportPending(): boolean {
        const session = this.state.session;
        if (!session || pinImportDone(session)) return false;
        const local = pinnedStore.read(session);
        return local.ok && local.ids.size > 0;
    }

    /**
     * One-time import, per (server, user): PUT each browser-local pin the journal lacks, in list
     * order and within the limit, then clear the local set and switch the sidebar to the journal's
     * list. Any failure stops the import and leaves the local set (and the flag) untouched — the
     * sidebar stays on what it showed (the local pins, until the journal's were adopted), and the
     * next pin list from the journal (a live frame, a pin action, a reconnect) retries.
     */
    private async importLocalPins(): Promise<void> {
        const session = this.state.session;
        const api = this.api;
        if (!session || !api || this.pinImportStarted || pinImportDone(session)) return;
        const local = pinnedStore.read(session);
        if (!local.ok || local.ids.size === 0) return;
        this.pinImportStarted = true;
        const plan = planPinImport(
            local.ids,
            this.state.conversations,
            this.stagedPins ?? this.state.journalPins ?? [],
            this.state.pinLimit,
        );
        for (const { convo_id, label } of plan) {
            // A name or icon the chat already has stays.
            const own = this.state.chatLabels?.get(convo_id);
            const pin = { ...(!own?.label && { label }), emoji: own?.emoji ?? "" };
            let result: { pins: ConvoPin[]; limit: number };
            try {
                result = parsePinsResponse(await api.putPin(convo_id, pin));
            } catch (error) {
                console.warn("matron: pin import stopped", pinErrorMessage(error));
                if (this.api === api) this.pinImportStarted = false;
                return;
            }
            if (this.api !== api) return;
            if (this.stagedPins !== null) this.stagedPins = result.pins;
            else this.patch({ journalPins: result.pins });
            this.patch({ pinLimit: result.limit });
        }
        if (this.api !== api || this.state.session !== session) return;
        markPinImportDone(session);
        let cleared = true;
        try {
            pinnedStore.write(session, new Set());
        } catch {
            this.logStorageDiag("write_fail", "pinned", false);
            cleared = false;
        }
        const pins = this.stagedPins ?? this.state.journalPins ?? [];
        this.stagedPins = null;
        this.patch({ journalPins: pins, ...(cleared ? { pinnedIds: new Set<string>() } : {}) });
        writeCachedPins(session, pins);
    }

    public favoriteConversation(id: string): void {
        this.setFlag("favoriteIds", id, true);
    }

    public unfavoriteConversation(id: string): void {
        this.setFlag("favoriteIds", id, false);
    }

    public markConversationUnread(id: string): void {
        this.setSynced("unread_marks", id, true);
    }

    /**
     * Toggle whether a parent conversation's subagent child rows are collapsed in the sidebar.
     * Persisted per session/user like the other row flags; the collapsed set is threaded into
     * every buildSidebarIndex call, so collapsing suppresses the child rows across render,
     * selection, unread aggregation, the desktop badge, and mark-all in lock-step.
     */
    public toggleSubagentCollapse(parentId: string): void {
        const collapse = !this.state.collapsedSubagentParentIds.has(parentId);
        const applied = this.setFlag("collapsedSubagentParentIds", parentId, collapse);
        // Collapsing suppresses the parent's child rows. If the reading pane is pointed at one of
        // those now-hidden children, leaving selection there lets the next snapshot resync reject it
        // and swap the pane to an unrelated top-level convo. Fold selection UP to the (still-visible)
        // host parent — matching the collapse mental model (cf. archive's deselect precedent).
        if (applied && collapse) this.foldSelectionUnderCollapsedParent();
    }

    /**
     * After a subagent parent is collapsed (locally or cross-tab), a RUNNING child that was the
     * reading-pane selection just became a hidden row. Fold selection up to that child's host
     * parent so the resync can't yank the pane elsewhere. No-op unless the current selection is a
     * running child that the canonical index now resolves to "hidden" under a visible parent, so a
     * done child (hidden for an unrelated reason) is never dragged into its parent.
     */
    private foldSelectionUnderCollapsedParent(): void {
        const selectedId = this.state.selectedConversationId;
        if (!selectedId) return;
        const selected = this.state.conversations.find((conversation) => conversation.id === selectedId);
        if (!selected || selected.session_state !== "running") return;
        const parentId = selected.parent_convo_id;
        if (parentId == null || parentId === "") return;
        const index = buildSidebarIndex(
            this.state.conversations,
            this.state.archivedIds,
            this.state.collapsedSubagentParentIds,
        );
        if (childSidebarPlacement(selected, index) !== "hidden") return;
        const parent = this.state.conversations.find((conversation) => conversation.id === parentId);
        if (parent && rendersAsTopLevelRow(parent, index)) void this.selectConversation(parentId);
    }

    public markConversationRead(conversationId: string): boolean {
        const conversation = this.state.conversations.find((candidate) => candidate.id === conversationId);
        if (!conversation) return true;
        const cleared = this.clearUnreadOverride(conversationId);
        // Mark read is sent even when the mark could not be cleared here; once it was cleared, a mark
        // from another device before the read goes out holds the read again.
        if (conversation.unread_count > 0) this.scheduleRead(conversationId, conversation.last_seq, 0, !cleared);
        return cleared;
    }

    public markAllRead(includeSubagents = false): void {
        const previousControlError = this.state.controlError;
        // In the current look, mark-all targets top-level Active rows only. The new look folds
        // hidden helpers' unread into their parent badge, so mark-all includes those helpers.
        const index = buildSidebarIndex(
            this.state.conversations,
            this.state.archivedIds,
            this.state.collapsedSubagentParentIds,
        );
        let anyFailed = false;
        for (const conversation of this.state.conversations) {
            if (this.state.archivedIds.has(conversation.id)) continue;
            if (!includeSubagents && !rendersAsTopLevelRow(conversation, index)) continue;
            if (!effectiveUnread(conversation, this.state.unreadOverrideIds)) continue;
            // Single canonical mark-read path; it clears the override and flushes the server read.
            if (!this.markConversationRead(conversation.id)) anyFailed = true;
        }
        this.patch({
            controlError: anyFailed
                ? MARK_ALL_READ_ERROR
                : previousControlError === MARK_ALL_READ_ERROR
                  ? undefined
                  : previousControlError,
        });
    }

    public async loadOlderHistory(opts?: { suppressNotFound?: boolean }): Promise<void> {
        const conversationId = this.state.selectedConversationId;
        if (!conversationId || !this.database || !this.api || this.state.loadingHistory) return;
        // Use only the session captured here: a sign-out and sign-in can land during any await below,
        // and the old page must not be written into the new session's database or state.
        const database = this.database;
        const api = this.api;
        const gen = this.sessionGen;
        const history = this.history.get(conversationId) ?? { initialized: false, hasMore: true };
        if (history.initialized && !history.hasMore) return;
        const loadGen = (this.historyLoadGen.get(conversationId) ?? 0) + 1;
        this.historyLoadGen.set(conversationId, loadGen);
        // A resync can reset loadingHistory while a load is pending and start a newer one; the older
        // load then stops owning the loading flag and pagination state.
        const ownsLoad = (): boolean =>
            this.sessionGen === gen &&
            this.database === database &&
            this.api === api &&
            this.historyLoadGen.get(conversationId) === loadGen;

        this.patch({ loadingHistory: true });
        try {
            const response = await api.messages(
                conversationId,
                history.initialized ? history.oldestSeq : undefined,
                HISTORY_PAGE_SIZE,
            );
            if (!ownsLoad()) return;
            await database.putHistory(response.events);
            if (!ownsLoad()) return;
            await this.reconcilePersistedOwnMessages(database);
            if (!ownsLoad()) return;
            const minimum = response.events.reduce<number | undefined>(
                (current, event) => (current === undefined ? event.seq : Math.min(current, event.seq)),
                history.oldestSeq,
            );
            const conversation = this.state.conversations.find((candidate) => candidate.id === conversationId);
            const emptyInitialPageWithKnownHistory =
                !history.initialized && response.events.length === 0 && (conversation?.last_seq ?? 0) > 0;
            this.history.set(conversationId, {
                initialized: !emptyInitialPageWithKnownHistory,
                oldestSeq: minimum,
                hasMore: emptyInitialPageWithKnownHistory || response.events.length === HISTORY_PAGE_SIZE,
            });
            if (this.state.selectedConversationId === conversationId)
                await this.refreshSelectedConversation(conversationId, database, gen);
            if (!ownsLoad()) return;
            this.clearHistoryError();
        } catch (error) {
            if (!ownsLoad()) return;
            if (
                opts?.suppressNotFound &&
                error instanceof JournalApiError &&
                error.status === 404 &&
                error.code === "not_found"
            ) {
                this.history.set(conversationId, { initialized: true, hasMore: false });
                this.clearHistoryError();
                return;
            }
            this.historyError = error instanceof Error ? error.message : "Could not load message history";
            this.patch({ connectionError: this.historyError });
        } finally {
            if (ownsLoad() && this.state.selectedConversationId === conversationId) {
                this.patch({
                    loadingHistory: false,
                    hasOlderHistory: this.history.get(conversationId)?.hasMore ?? false,
                });
            }
        }
    }

    // ── Jump to a message ───────────────────────────────────────────────────

    /**
     * Opens `conversationId` on the row with `seq` (a search hit, a milestone's anchor) instead of
     * at its tail: pages history back until that seq is loaded, then hands the timeline a
     * `focusTarget` to scroll to and flash. A seq that is not rendered (a milestone's own marker, a
     * deleted row) lands on the nearest row before it; one older than the history reached in
     * FOCUS_MAX_PAGES pages lands on the oldest row loaded. A newer jump, or opening another
     * conversation, supersedes one still paging. Resolves true when a target was handed over.
     */
    public async focusMessage(conversationId: string, seq: number, owner: FocusOwner = "link"): Promise<boolean> {
        if (!conversationId || !Number.isSafeInteger(seq) || seq < 0) return false;
        const token = ++this.focusToken;
        this.focusOwner = owner;
        if (this.state.selectedConversationId !== conversationId) {
            await this.selectConversation(conversationId, { suppressNotFound: true });
        } else {
            this.closeTrackerView();
        }
        const loaded = (): boolean => {
            if (this.state.events.some((event) => event.seq === seq)) return true;
            const history = this.history.get(conversationId);
            return Boolean(history?.initialized && history.oldestSeq !== undefined && history.oldestSeq <= seq);
        };
        if (!(await this.pageHistoryUntil(conversationId, token, loaded))) return false;
        this.patch({ focusTarget: { conversationId, seq, token } });
        return true;
    }

    /**
     * Scrolls the open conversation to the newest message the user sent themself — what scrolling
     * can't find once an agent has run for hours. Pages back until one is loaded (bounded like
     * focusMessage). Resolves false when there is none to land on; the transcript stays put.
     */
    public async jumpToLastOwnMessage(): Promise<boolean> {
        const conversationId = this.state.selectedConversationId;
        if (!conversationId || this.state.trackerView) return false;
        const token = ++this.focusToken;
        this.focusOwner = "lastOwnMessage";
        const found = (): boolean => newestOwnMessageSeq(this.state.events) !== undefined;
        if (!(await this.pageHistoryUntil(conversationId, token, found))) return false;
        const seq = newestOwnMessageSeq(this.state.events);
        if (seq === undefined) return false;
        this.patch({ focusTarget: { conversationId, seq, token } });
        return true;
    }

    /** The timeline landed on (or gave up on) the target handed over with `token`. */
    public clearFocusTarget(token: number): void {
        if (this.state.focusTarget?.token === token) this.patch({ focusTarget: undefined });
    }

    // ── Find in chat ────────────────────────────────────────────────────────

    /**
     * Ctrl/⌘F: opens the search bar over the open conversation with nothing searched yet, or —
     * with the bar already up — keeps its search and asks for the field to take focus again.
     */
    public openChatSearch(): void {
        const conversationId = this.state.selectedConversationId;
        if (!conversationId || this.state.trackerView) return;
        const current = this.state.chatSearch;
        this.patch({
            chatSearch:
                current?.conversationId === conversationId
                    ? { ...current, focusTick: current.focusTick + 1 }
                    : {
                          conversationId,
                          query: "",
                          matchSeqs: [],
                          index: 0,
                          loading: false,
                          failed: false,
                          focusTick: 1,
                      },
        });
    }

    /**
     * Searches one conversation (the open one unless `conversationId` says otherwise, which it then
     * opens) and jumps to the newest match, paging history back as far as it lies. The journal
     * searches the whole conversation, not just the loaded rows. `startingAt` is the message a
     * sidebar search result showed: the jump lands there instead, and it counts among the matches
     * even when the narrower in-chat matching would not have found it. Only leading whitespace is
     * trimmed: a trailing space tells the journal the last word is finished.
     */
    public async beginChatSearch(
        rawQuery: string,
        opts: { conversationId?: string; startingAt?: number } = {},
    ): Promise<void> {
        const query = rawQuery.replace(/^\s+/, "");
        const conversationId = opts.conversationId ?? this.state.selectedConversationId;
        if (!query.trim() || query.length > MESSAGE_SEARCH_MAX_QUERY_LEN || !conversationId || !this.api) return;
        if (this.state.selectedConversationId !== conversationId) {
            await this.selectConversation(conversationId, { suppressNotFound: true });
            if (this.state.selectedConversationId !== conversationId) return;
        } else {
            this.closeTrackerView();
        }
        this.chatSearchAbort?.abort();
        // The previous query's jump, if still paging, must not land while this one searches.
        this.cancelChatSearchFocus();
        const seq = ++this.chatSearchSeq;
        const controller = new AbortController();
        this.chatSearchAbort = controller;
        const focusTick =
            this.state.chatSearch?.conversationId === conversationId ? this.state.chatSearch.focusTick : 0;
        const startingAt = opts.startingAt;
        this.patch({
            chatSearch: { conversationId, query, matchSeqs: [], index: 0, loading: true, failed: false, focusTick },
        });
        const call = this.api.searchConversation(conversationId, query, CHAT_SEARCH_LIMIT, controller.signal);
        void call.catch(() => undefined);
        let timer: ReturnType<typeof setTimeout>;
        const timeout = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
                reject(new Error("timeout"));
                controller.abort();
            }, MESSAGE_SEARCH_TIMEOUT_MS);
        });
        const stale = (): boolean =>
            seq !== this.chatSearchSeq ||
            this.state.chatSearch?.conversationId !== conversationId ||
            this.state.selectedConversationId !== conversationId;
        let matchSeqs: number[];
        let failed = false;
        try {
            matchSeqs = conversationMatchSeqs(await Promise.race([call, timeout]), conversationId);
        } catch {
            matchSeqs = [];
            failed = true;
        } finally {
            clearTimeout(timer!);
            if (this.chatSearchAbort === controller) this.chatSearchAbort = undefined;
        }
        if (stale()) return;
        if (startingAt !== undefined && Number.isSafeInteger(startingAt) && !matchSeqs.includes(startingAt)) {
            matchSeqs = [...matchSeqs, startingAt].sort((a, b) => b - a);
        }
        const index = startingAt === undefined ? 0 : Math.max(0, matchSeqs.indexOf(startingAt));
        this.patch({ chatSearch: { conversationId, query, matchSeqs, index, loading: false, failed, focusTick } });
        if (matchSeqs.length === 0) {
            // "No matches": an earlier query's deep jump still paging must not land afterwards.
            this.cancelChatSearchFocus();
            return;
        }
        // The tracker opened over the conversation meanwhile: landing would close it again.
        if (this.state.trackerView) return;
        await this.focusMessage(conversationId, matchSeqs[index], "search");
    }

    /** Steps to the adjacent match: `older` walks up into history. Stops at either end. */
    public async stepChatSearch(older: boolean): Promise<void> {
        const search = this.state.chatSearch;
        if (!search || search.loading) return;
        const next = search.index + (older ? 1 : -1);
        if (next < 0 || next >= search.matchSeqs.length) return;
        this.patch({ chatSearch: { ...search, index: next } });
        await this.focusMessage(search.conversationId, search.matchSeqs[next], "search");
    }

    /**
     * Closes the bar. The transcript stays where it is, so a search jump still paging is cancelled
     * too — left running, it would scroll the transcript after the user closed search.
     */
    public endChatSearch(): void {
        this.chatSearchSeq += 1;
        this.chatSearchAbort?.abort();
        this.chatSearchAbort = undefined;
        if (this.state.chatSearch) this.patch({ chatSearch: undefined });
        this.cancelChatSearchFocus();
    }

    /** A sidebar search result: open its conversation on the message, with the find bar up. */
    public openSearchHit(hit: SearchHit): void {
        const query = this.state.messageSearch?.query;
        if (query) void this.beginChatSearch(query, { conversationId: hit.convo_id, startingAt: hit.seq });
        else void this.focusMessage(hit.convo_id, hit.seq);
    }

    private cancelChatSearchFocus(): void {
        if (this.focusOwner !== "search") return;
        const token = this.focusToken;
        this.focusToken += 1;
        this.focusOwner = undefined;
        // A target already handed over but not yet landed goes too.
        if (this.state.focusTarget?.token === token) this.patch({ focusTarget: undefined });
    }

    /**
     * Loads older pages of the open conversation until `done()` holds or history runs out, at most
     * FOCUS_MAX_PAGES pages. A page already in flight (the "Load earlier" button) is waited out
     * rather than raced; a failed page stops the walk. Resolves false when the jump was superseded
     * (a newer jump, or another conversation opened) — the caller then lands nothing.
     */
    private async pageHistoryUntil(conversationId: string, token: number, done: () => boolean): Promise<boolean> {
        const current = (): boolean =>
            this.focusToken === token && this.state.selectedConversationId === conversationId;
        let pages = 0;
        let waits = 0;
        while (current() && !done()) {
            if (this.history.get(conversationId)?.hasMore === false) break;
            if (this.state.loadingHistory) {
                if (++waits > FOCUS_MAX_WAITS) break;
                await new Promise((resolve) => setTimeout(resolve, FOCUS_WAIT_MS));
                continue;
            }
            if (pages >= FOCUS_MAX_PAGES) break;
            pages += 1;
            await this.loadOlderHistory({ suppressNotFound: true });
            if (this.historyError) break;
        }
        return current();
    }

    private peopleReplay?: { controller: AbortController; pending: boolean };

    public async sendMessage(
        bodyInput: string,
        targetConvoId?: string,
        mentions?: PeopleMention[],
        to?: MessageTo,
        receipt?: (localId: string, dispatched: boolean) => void,
        files?: PeopleFile[],
    ): Promise<boolean> {
        const body = bodyInput.trim();
        const conversationId = targetConvoId ?? this.state.selectedConversationId;
        if ((!body && !files) || !conversationId || !this.database) return false;
        if (this.isChildConvo(conversationId)) return false;
        const db = this.database;
        const gen = this.sessionGen;
        const conversation = this.state.conversations.find((row) => row.id === conversationId);
        const peopleChat = conversation?.people_chat;
        if (!peopleChat && this.isPeopleConversation(conversationId, conversation)) return false;
        const peopleDeviceId = peopleChat ? this.state.session?.deviceId : undefined;
        if (
            peopleChat &&
            (peopleDeviceId === undefined ||
                !this.state.peopleChatEnabled ||
                this.state.connection !== "online" ||
                peopleChat.state === "ended")
        )
            return false;
        const connection = this.connection;
        const owns = (): boolean => this.sessionGen === gen && this.database === db && this.connection === connection;
        const message: PendingMessage = {
            localId: this.mintLocalId(),
            convoId: conversationId,
            body,
            createdAt: this.nextCreatedAt(),
            ...(peopleDeviceId !== undefined && { peopleDeviceId, to, ...(mentions?.length && { mentions }), files }),
        };
        if (!peopleChat && isCommand(body)) {
            // A command is for now. With no connection it is refused at once and the text stays
            // in the composer, rather than firing whenever the connection next comes back.
            if (this.state.connection !== "online" || !connection) {
                this.patch({ controlError: OFFLINE_COMMAND_NOTICE });
                return false;
            }
            message.command = true;
            this.liveCommands.add(message.localId);
            message.tab = this.tabId;
            await this.holdTabLock();
            if (!owns()) return false;
        }
        await db.addToOutbox(message); // the only awaited durable step
        if (!owns()) return false;
        if (!peopleChat && isStartCommand(body)) {
            const box = this.state.conversations.find((candidate) => candidate.id === conversationId)?.agent_device_id;
            this.startIntents.noteBox(box ?? null, Date.now());
        }
        // sendTick is a synchronous "a send happened → scroll to bottom" signal; bump it now (the
        // message is durably queued) rather than gating it behind the async refresh below.
        if (this.state.selectedConversationId === conversationId) {
            try {
                this.bumpSendTick();
            } catch (error) {
                console.warn("matron: post-send state update failed", error);
            }
        }
        // Everything after the durable write is best-effort and must never reject sendMessage or
        // delay its resolution. Otherwise the composer remains retryable despite a queued message.
        void (async () => {
            try {
                await this.refreshSelectedConversation(conversationId);
            } catch (error) {
                console.warn("matron: post-send refresh failed", error);
            }
        })();
        try {
            // Straight onto the socket, unless something made earlier in this conversation has not
            // gone yet (an attachment still uploading, or the outbox pass of a new connection): then
            // it takes its turn behind that.
            if (this.isStaleCommand(message)) {
                void this.failRefusedSend(message.localId, undefined, DROPPED_COMMAND_NOTICE);
            } else if (
                this.outboxFlushing ||
                this.pumps.has(conversationId) ||
                this.heldConvos.has(conversationId) ||
                this.savingConvos.has(conversationId)
            ) {
                void this.pumpConversation(conversationId);
            } else if (this.sendPendingMessage(message, connection)) {
                this.dispatched.add(message.localId);
            } else if (message.command) {
                this.liveCommands.delete(message.localId);
                void this.failRefusedSend(message.localId, undefined, DROPPED_COMMAND_NOTICE);
            }
            receipt?.(message.localId, !!connection && this.dispatched.has(message.localId));
        } catch (error) {
            console.warn("matron: post-send dispatch threw", error);
        }
        return true;
    }

    /** Local ids this page sent. The new look marks only these "Sent"; history carries no status. */
    private readonly sentLocalIds = new Set<string>();

    private mintLocalId(): string {
        const id = crypto.randomUUID();
        this.sentLocalIds.add(id);
        return id;
    }

    /** Whether this page sent the message with this local id. */
    public sentThisSession(localId: string): boolean {
        return this.sentLocalIds.has(localId);
    }

    private buildPendingAttachment(file: File, convoId: string, caption?: string, voiceNote = false): PendingMessage {
        return {
            localId: this.mintLocalId(),
            convoId,
            body: "",
            createdAt: this.nextCreatedAt(),
            kind: file.type.startsWith("image/") ? "image" : "file",
            filename: file.name,
            size: file.size,
            contentType: file.type || "application/octet-stream",
            blobRef: null,
            attachState: "uploading",
            ...(!voiceNote && file.type.startsWith("audio/") ? { asFile: true } : {}),
            ...(caption ? { caption } : {}),
        };
    }

    /** Conversations with attachments still being read and stored, with how many such saves. */
    private readonly savingConvos = new Map<string, number>();

    /** Commands typed on the current connection: the only ones that may still be sent. */
    private readonly liveCommands = new Set<string>();

    /** Names this tab on the commands it queues, for other tabs of the same session: they share the outbox. */
    private readonly tabId = crypto.randomUUID();
    private tabLock: Promise<void> | undefined;

    /** Shows other tabs that this one is open. The browser lets go of the lock when the tab closes or reloads. */
    private holdTabLock(): Promise<void> {
        const locks = navigator.locks as LockManager | undefined;
        if (!locks) return Promise.resolve();
        this.tabLock ??= new Promise((resolve) => {
            const held = (): Promise<never> => {
                resolve();
                return new Promise<never>(() => undefined);
            };
            locks.request(TAB_LOCK_PREFIX + this.tabId, held).catch(() => resolve());
        });
        return this.tabLock;
    }

    /** The other open tabs that have queued a command among `rows`: those commands are theirs to send. */
    private async otherTabsOf(rows: PendingMessage[]): Promise<ReadonlySet<string>> {
        const locks = navigator.locks as LockManager | undefined;
        if (!locks || !rows.some((row) => row.command && row.tab && row.tab !== this.tabId)) return NO_TABS;
        try {
            const { held = [] } = await locks.query();
            const open = new Set(
                held.flatMap(({ name }) =>
                    name?.startsWith(TAB_LOCK_PREFIX) ? [name.slice(TAB_LOCK_PREFIX.length)] : [],
                ),
            );
            open.delete(this.tabId);
            return open;
        } catch {
            return NO_TABS;
        }
    }

    /**
     * A command left over from a connection that has since dropped (or from before a reload). One
     * from a tab in `otherTabs` is not: that tab sends it, or marks it when its connection drops.
     */
    private isStaleCommand(row: PendingMessage, otherTabs: ReadonlySet<string> = NO_TABS): boolean {
        return row.command === true && !this.liveCommands.has(row.localId) && !(row.tab && otherTabs.has(row.tab));
    }

    /**
     * The connection dropped: a command it had not confirmed may or may not have arrived, and must
     * not go out on the next connection. Each is marked not sent, for the user to send again or
     * discard. One that did arrive is cleared by its echo when the journal replays it.
     */
    private async failStaleCommands(): Promise<void> {
        const db = this.database;
        const gen = this.sessionGen;
        if (!db) return;
        try {
            const rows = await db.outbox();
            const otherTabs = await this.otherTabsOf(rows);
            for (const row of rows) {
                if (this.sessionGen !== gen || this.database !== db) return;
                if (row.attachState !== "error" && this.isStaleCommand(row, otherTabs)) {
                    await this.failRefusedSend(row.localId, undefined, DROPPED_COMMAND_NOTICE);
                }
            }
        } catch (error) {
            console.warn("matron: unsent commands not marked", error);
        }
    }

    /** The outbox sorts by createdAt, so two rows made in the same millisecond still keep their order. */
    private nextCreatedAt(): number {
        this.lastCreatedAt = Math.max(Date.now(), this.lastCreatedAt + 1);
        return this.lastCreatedAt;
    }

    /**
     * Stores attachments in the outbox with their bytes, whole or not at all: once this resolves
     * `"queued"` they survive a reload and go out when the connection allows. Nothing is left behind
     * on a failure, so the caller keeps the files where the user can send them again.
     */
    private async queueAttachments(
        entries: { message: PendingMessage; file: File }[],
        db: JournalDatabase,
        gen: number,
    ): Promise<"queued" | "storage-full" | "failed"> {
        this.queueWrites += 1;
        // Until these are stored, nothing newer in their conversations may go: a message typed
        // while a large file is still being read would otherwise leave before it.
        const saveGen = this.sessionGen;
        const convos = [...new Set(entries.map(({ message }) => message.convoId))];
        for (const convoId of convos) this.savingConvos.set(convoId, (this.savingConvos.get(convoId) ?? 0) + 1);
        const timers: number[] = [];
        try {
            if (typeof db.queueMedia === "function") {
                // A read that never settles (a file on a drive that went away) must not hold the
                // send open for ever: past the upload's own deadline it counts as not saved.
                const prepared = await Promise.all(
                    entries.map(async ({ message, file }) => ({
                        message,
                        bytes: await Promise.race([
                            file.arrayBuffer(),
                            new Promise<never>((_resolve, reject) => {
                                timers.push(
                                    window.setTimeout(
                                        () => reject(new Error("file read timed out")),
                                        uploadTimeoutMsFor(file.size),
                                    ),
                                );
                            }),
                        ]),
                    })),
                );
                if (this.sessionGen !== gen || this.database !== db) return "failed";
                await db.queueMedia(prepared);
                for (const { message } of entries) this.storedMedia.add(message.localId);
            } else {
                // A store without room for bytes: the file is held in memory instead, for this visit only.
                for (const { message, file } of entries) this.pendingFiles.set(message.localId, file);
                for (const { message } of entries) await db.addToOutbox(message);
            }
        } catch (error) {
            for (const { message } of entries) this.pendingFiles.delete(message.localId);
            const name = error instanceof Error || error instanceof DOMException ? error.name : "";
            return name === "QuotaExceededError" ? "storage-full" : "failed";
        } finally {
            for (const timer of timers) window.clearTimeout(timer);
            this.queueWrites -= 1;
            // A save that outlived its session leaves the next session's holds alone (a session
            // change starts them afresh).
            const current = this.sessionGen === saveGen;
            for (const convoId of current ? convos : []) {
                const saving = this.savingConvos.get(convoId);
                if (saving === undefined) continue;
                if (saving > 1) this.savingConvos.set(convoId, saving - 1);
                else this.savingConvos.delete(convoId);
                // Stored or not, whatever waited behind this save goes now, in order.
                if (this.database === db) void this.pumpConversation(convoId);
            }
        }
        if (this.sessionGen !== gen || this.database !== db) return "failed";
        return "queued";
    }

    /** A send happened: the timeline's signal to follow it, with the tail as it stood then. */
    private bumpSendTick(): void {
        this.patch({ sendTick: this.state.sendTick + 1, sendAfterSeq: newestSeq(this.state.events) });
    }

    /**
     * `"sent"` means the attachment is safely in the outbox with its bytes, not that it was
     * delivered: it uploads and sends from there, now or when the connection returns, and after a
     * reload too. `"storage-full"` and `"persist-failed"` mean nothing was queued.
     */
    public async sendAttachment(
        file: File,
        convoId: string,
        caption?: string,
        sessionGen = this.sessionGen,
        voiceNote = false,
    ): Promise<"sent" | "persisted-terminal" | "persist-failed" | "storage-full" | "skipped"> {
        if (sessionGen !== this.sessionGen) return "skipped";
        const gen = sessionGen;
        const api = this.api;
        const db = this.database;
        if (!api || !db) return "skipped";
        if (this.isChildConvo(convoId)) return "skipped";
        const message = this.buildPendingAttachment(file, convoId, caption, voiceNote);
        if (file.size > BROWSER_MEMORY_SAFETY_MAX_BYTES || file.size === 0) {
            message.attachState = "error";
            message.errorKind = file.size > BROWSER_MEMORY_SAFETY_MAX_BYTES ? "browser_memory_limit" : "empty";
            if (!(await this.persistAttachment(message, db, gen))) return "persist-failed";
            if (this.sessionGen !== gen) return "persist-failed";
            await this.refreshSelectedConversation(message.convoId, db, gen).catch(() => undefined);
            return "persisted-terminal";
        }
        const queued = await this.queueAttachments([{ message, file }], db, gen);
        if (queued !== "queued") return queued === "storage-full" ? "storage-full" : "persist-failed";
        // A voice note is a send once it is in the outbox, as a typed message is. A listener that
        // throws must not keep its upload from starting.
        if (voiceNote && this.state.selectedConversationId === convoId) {
            try {
                this.bumpSendTick();
            } catch (error) {
                console.warn("matron: post-send state update failed", error);
            }
        }
        const refreshed = this.refreshSelectedConversation(convoId, db, gen).catch(() => undefined);
        const pumped = this.pumpConversation(convoId);
        // A stored voice note is safe, and a reload need not be held up while it uploads.
        if (voiceNote) return "sent";
        // Resolves once the first try at sending it has run its course, as before there was a queue;
        // whatever that try came to, the attachment is queued and "sent" says so.
        await Promise.all([refreshed, pumped]);
        return "sent";
    }

    /**
     * `caption` is the composer's typed draft sent with the voice note: the agent gets the typed text,
     * then the transcript, in one turn.
     */
    public async sendVoiceNote(
        blob: Blob,
        convoId?: string,
        sessionGen = this.sessionGen,
        caption?: string,
    ): Promise<"sent" | "persisted-terminal" | "persist-failed" | "storage-full" | "skipped"> {
        if (sessionGen !== this.sessionGen) return "skipped";
        const cid = convoId ?? this.state.selectedConversationId;
        if (!cid || this.isChildConvo(cid) || this.state.archivedIds.has(cid)) return "skipped";
        if (blob.size === 0) return "skipped";
        if (this.isPeopleConversation(cid)) {
            const { sendPeopleVoice } = await import(/* webpackChunkName: "people-chat" */ "./people-chat");
            return sendPeopleVoice(this, blob, cid, caption);
        }

        return await this.sendAttachment(voiceNoteFile(blob), cid, caption?.trim() || undefined, sessionGen, true);
    }

    /**
     * Something on its way into the outbox whose bytes are not stored yet (or could not be): a
     * reload now would lose it. Everything queued with its bytes is safe and does not count.
     */
    public hasUnsavedAttachments(): boolean {
        if (this.queueWrites > 0) return true;
        for (const localId of this.pendingFiles.keys()) {
            if (!this.dismissedAttachments.has(localId) && !this.storedMedia.has(localId)) return true;
        }
        return false;
    }

    /** Whether leaving the page now would lose something the user has not been able to save. */
    public hasUnsafeUnsentWork(): boolean {
        return this.hasUnsavedAttachments() || Object.keys(this.state.composerAttachments).length > 0;
    }

    /** Try a failed send again: a refused upload from its stored bytes, a refused message as it is. */
    public async retryAttachment(localId: string): Promise<void> {
        if (this.undiscarded.delete(localId)) this.dismissedAttachments.delete(localId);
        if (this.dismissedAttachments.has(localId) || this.retryingAttachments.has(localId)) return;
        this.retryingAttachments.add(localId);
        try {
            await this.runAttachmentOperation(localId, async () => {
                if (this.dismissedAttachments.has(localId)) return;
                const gen = this.sessionGen;
                const api = this.api;
                const db = this.database;
                if (!api || !db) return;
                const owner = { gen, api, db };

                const outbox = await db.outbox();
                if (!this.ownsAttachment(owner, localId)) return;
                const message =
                    outbox.find((candidate) => candidate.localId === localId) ??
                    this.transientAttachmentErrors.get(localId);
                if (!message || message.attachState !== "error") return;
                if (message.command) {
                    if (this.state.connection !== "online") {
                        this.patch({ controlError: OFFLINE_COMMAND_NOTICE });
                        return;
                    }
                    this.liveCommands.add(localId);
                }
                delete message.canRetry;
                const isMedia = message.kind === "image" || message.kind === "file";
                if (this.isChildConvo(message.convoId)) {
                    if (!isMedia) return;
                    await this.blockForChild(message, owner);
                    return;
                }
                if (isMedia && !message.blobRef) {
                    if (!this.hasQueuedBytes(localId)) return;
                    message.attachState = "uploading";
                    message.blobRef = null;
                } else if (isMedia) {
                    message.attachState = "sending";
                } else {
                    delete message.attachState;
                }
                delete message.errorKind;
                delete message.errorMessage;
                if (this.state.selectedConversationId === message.convoId) {
                    this.bumpSendTick();
                }
                if (!(await this.persistAttachment(message, db, gen))) return;
                if (!this.ownsAttachment(owner, localId)) return;
                this.dispatched.delete(localId);
                await this.refreshSelectedConversation(message.convoId, db, gen);
                if (!this.ownsAttachment(owner, localId)) return;
                await this.pumpConversation(message.convoId);
            });
        } finally {
            this.retryingAttachments.delete(localId);
        }
    }

    /**
     * Sends everything of one conversation's outbox that can go now, in the order the user made
     * it, and uploads what still needs uploading. One run at a time per conversation; a call during
     * a run makes it look again when it is done.
     */
    private pumpConversation(convoId: string): Promise<void> {
        const active = this.pumps.get(convoId);
        if (active) {
            active.again = true;
            return active.running;
        }
        const entry = { again: false, running: Promise.resolve() };
        this.pumps.set(convoId, entry);
        entry.running = (async () => {
            try {
                do {
                    entry.again = false;
                    await this.runPump(convoId);
                    // A run that ended waiting to retry an upload is not hurried by a call made
                    // meanwhile: nothing behind that upload can go before it, and its timer (or the
                    // network coming back) starts the next run.
                } while (entry.again && this.pumps.get(convoId) === entry && !this.uploadRetryTimers.has(convoId));
            } catch (error) {
                console.warn("matron: outbox send deferred", error);
            } finally {
                if (this.pumps.get(convoId) === entry) this.pumps.delete(convoId);
            }
        })();
        return entry.running;
    }

    private async runPump(convoId: string): Promise<void> {
        const gen = this.sessionGen;
        const api = this.api;
        const db = this.database;
        if (!api || !db) return;
        const owner: AttachmentOwner = { gen, api, db };
        const owns = (): boolean => this.sessionGen === gen && this.api === api && this.database === db;
        for (;;) {
            const rows = await db.outbox(convoId);
            const otherTabs = await this.otherTabsOf(rows);
            if (!owns()) return;
            if (this.isChildConvo(convoId)) {
                // The conversation turned out to be a read-only subagent transcript: nothing queued
                // for it may go, and its attachments say so.
                for (const row of rows) {
                    if ((row.kind !== "image" && row.kind !== "file") || row.attachState === "error") continue;
                    await this.blockForChild(row, owner);
                    if (!owns()) return;
                }
                return;
            }
            const blocker = this.dispatchReady(rows, this.connection, otherTabs);
            if (!blocker) {
                this.heldConvos.delete(convoId);
                return;
            }
            // An attachment still to upload holds back what was sent after it, in this conversation only.
            this.heldConvos.add(convoId);
            const outcome = await this.uploadQueuedMedia(blocker, owner);
            if (!owns() || outcome === "stopped") return;
            if (outcome === "transient") {
                this.scheduleUploadRetry(convoId);
                return;
            }
            this.cancelUploadRetry(convoId);
        }
    }

    /**
     * One conversation's outbox rows, oldest first: sends each that can go and has not gone on this
     * connection, stopping at the first that cannot. Returns the attachment that must upload before
     * anything further may go, if that is what stopped it.
     *
     * A failed row waits for the user and holds nothing back. Files sent together go together: none
     * of them is sent until every one is uploaded, and none while one of them has failed.
     */
    private dispatchReady(
        rows: PendingMessage[],
        connection = this.connection,
        otherTabs: ReadonlySet<string> = NO_TABS,
    ): PendingMessage | undefined {
        // An attachment made before these rows is still being stored: the pass that follows its save
        // sends them all in order.
        if (rows.some((row) => this.savingConvos.has(row.convoId))) return undefined;
        const live = rows.filter((row) => !this.dismissedAttachments.has(row.localId));
        const failedBatches = new Set<string>();
        for (const row of live) if (row.batch && row.attachState === "error") failedBatches.add(row.batch.id);
        for (const row of live) {
            if (row.attachState === "error") continue;
            // A message to a person that was refused, or that the welcome's own pass has yet to send
            // (replayPeopleChats), holds back nothing.
            if (row.peopleDeviceId !== undefined ? row.errorKind : this.isPeopleConversation(row.convoId)) continue;
            if (this.isStaleCommand(row, otherTabs)) {
                void this.failRefusedSend(row.localId, undefined, DROPPED_COMMAND_NOTICE);
                continue;
            }
            // Another tab's command: that tab sends it.
            if (row.command && !this.liveCommands.has(row.localId)) continue;
            if (row.kind === "image" || row.kind === "file") {
                const batchId = row.batch?.id;
                if (batchId && failedBatches.has(batchId)) continue;
                const together = batchId ? live.filter((other) => other.batch?.id === batchId) : [row];
                const waiting = together.find((other) => !other.blobRef);
                if (waiting) return waiting;
            }
            if (this.dispatched.has(row.localId)) continue;
            // A read-only subagent transcript takes nothing: the reconnect pass marks these.
            if (this.isChildConvo(row.convoId)) return undefined;
            if (this.sendPendingMessage(row, connection) === false) return undefined;
            this.dispatched.add(row.localId);
        }
        return undefined;
    }

    private scheduleUploadRetry(convoId: string): void {
        const attempt = this.uploadRetryAttempts.get(convoId) ?? 0;
        this.uploadRetryAttempts.set(convoId, attempt + 1);
        window.clearTimeout(this.uploadRetryTimers.get(convoId));
        const delay = Math.min(UPLOAD_RETRY_MAX_MS, UPLOAD_RETRY_BASE_MS * 2 ** attempt);
        this.uploadRetryTimers.set(
            convoId,
            window.setTimeout(() => {
                this.uploadRetryTimers.delete(convoId);
                void this.pumpConversation(convoId);
            }, delay),
        );
    }

    private cancelUploadRetry(convoId: string): void {
        window.clearTimeout(this.uploadRetryTimers.get(convoId));
        this.uploadRetryTimers.delete(convoId);
        this.uploadRetryAttempts.delete(convoId);
    }

    /** The network is back (or a new connection is up): try every waiting upload now, from a short delay again. */
    private readonly resumeQueuedUploads = (): void => {
        const waiting = [...this.uploadRetryTimers.keys()];
        for (const convoId of waiting) {
            this.cancelUploadRetry(convoId);
            void this.pumpConversation(convoId);
        }
    };

    private clearOutboxPumpState(): void {
        window.removeEventListener("online", this.resumeQueuedUploads);
        for (const timer of this.uploadRetryTimers.values()) window.clearTimeout(timer);
        this.uploadRetryTimers.clear();
        this.uploadRetryAttempts.clear();
        this.pumps.clear();
        this.heldConvos.clear();
        this.dispatched.clear();
        this.liveCommands.clear();
        this.savingConvos.clear();
        this.storedMedia.clear();
        this.outboxFlushing = false;
    }

    /** Drops what is remembered about an outbox row that is gone (delivered or discarded). */
    private forgetOutboxRow(localId: string): void {
        this.pendingFiles.delete(localId);
        this.transientAttachmentErrors.delete(localId);
        this.storedMedia.delete(localId);
        this.dispatched.delete(localId);
    }

    private async blockForChild(message: PendingMessage, owner: AttachmentOwner): Promise<void> {
        this.markChildBlocked(message);
        if (!this.ownsAttachment(owner, message.localId)) return;
        if (!(await this.persistAttachment(message, owner.db, owner.gen))) return;
        if (!this.ownsAttachment(owner, message.localId)) return;
        await this.refreshSelectedConversation(message.convoId, owner.db, owner.gen);
    }

    /**
     * Uploads one queued attachment from its stored bytes and saves the id the server gave it.
     * `"transient"` (no network, a timeout, a busy or failing server) leaves the row waiting for
     * another try; `"refused"` (the server will not take it, or its bytes are gone) leaves it failed
     * for the user to retry or discard.
     */
    private async uploadQueuedMedia(
        message: PendingMessage,
        owner: AttachmentOwner,
    ): Promise<"uploaded" | "refused" | "transient" | "stopped"> {
        const localId = message.localId;
        if (!this.ownsAttachment(owner, localId)) return "stopped";
        if (this.isChildConvo(message.convoId)) {
            await this.blockForChild(message, owner);
            return "refused";
        }

        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), uploadTimeoutMsFor(message.size ?? 0));
        this.inFlightUploads.set(localId, controller);
        this.uploadConvos.set(localId, message.convoId);
        let mediaId: string;
        try {
            const file = this.pendingFiles.get(localId);
            const bytes = file
                ? await Promise.race([file.arrayBuffer(), abortPromise(controller.signal)])
                : await owner.db.mediaBytes?.(localId);
            if (!this.ownsAttachment(owner, localId)) return "stopped";
            if (!bytes) throw new QueuedBytesGoneError();
            if (this.isChildConvo(message.convoId)) {
                await this.blockForChild(message, owner);
                return "refused";
            }
            const response = await owner.api.uploadMedia(
                bytes,
                message.contentType ?? file?.type ?? "application/octet-stream",
                controller.signal,
            );
            if (!this.ownsAttachment(owner, localId)) return "stopped";
            if (typeof response.media_id !== "string" || response.media_id.trim() === "") {
                throw new JournalApiError("The journal server returned a malformed media response.", 200);
            }
            mediaId = response.media_id;
        } catch (error) {
            if (!this.ownsAttachment(owner, localId)) return "stopped";
            if (this.isChildConvo(message.convoId)) {
                await this.blockForChild(message, owner);
                return "refused";
            }
            if (!(error instanceof QueuedBytesGoneError) && !isUploadRefusal(error)) return "transient";
            message.blobRef = null;
            message.attachState = "error";
            message.errorKind =
                error instanceof JournalApiError &&
                (error.code === "too_large" || error.code === "empty" || error.code === "electron_binary_unsupported")
                    ? error.code
                    : "upload_failed";
            message.errorMessage =
                error instanceof JournalApiError && error.code === "electron_binary_unsupported"
                    ? error.message
                    : undefined;
            if (!(await this.persistAttachment(message, owner.db, owner.gen, "refused"))) return "stopped";
            if (message.errorKind !== "upload_failed") this.pendingFiles.delete(localId);
            if (!this.ownsAttachment(owner, localId)) return "stopped";
            await this.refreshSelectedConversation(message.convoId, owner.db, owner.gen).catch(() => undefined);
            return "refused";
        } finally {
            window.clearTimeout(timer);
            if (this.inFlightUploads.get(localId) === controller) {
                this.inFlightUploads.delete(localId);
                this.uploadConvos.delete(localId);
            }
        }

        message.blobRef = mediaId;
        message.attachState = "sending";
        delete message.errorKind;
        delete message.errorMessage;
        try {
            if (typeof owner.db.markMediaUploaded === "function") await owner.db.markMediaUploaded(message);
            else await owner.db.addToOutbox(message);
        } catch {
            // The id could not be saved, so the stored bytes are still the truth: upload again later.
            // That can leave a spare copy on the server, never a second message (one local_id).
            return this.ownsAttachment(owner, localId) ? "transient" : "stopped";
        }
        if (!this.ownsAttachment(owner, localId)) return "stopped";
        this.pendingFiles.delete(localId);
        this.storedMedia.delete(localId);
        this.transientAttachmentErrors.delete(localId);
        await this.refreshSelectedConversation(message.convoId, owner.db, owner.gen).catch(() => undefined);
        return this.ownsAttachment(owner, localId) ? "uploaded" : "stopped";
    }

    private attachmentPayload(message: PendingMessage): Record<string, unknown> {
        return {
            blob_ref: message.blobRef,
            name: message.filename,
            filename: message.filename,
            content_type: message.contentType,
            size: message.size,
            local_id: message.localId,
            ...(message.asFile === true ? { as_file: true } : {}),
            ...(message.caption ? { caption: message.caption } : {}),
            // Absent for a lone attachment, so its frame is exactly what an older bridge expects.
            ...(message.batch
                ? {
                      batch_id: message.batch.id,
                      batch_index: message.batch.index,
                      batch_total: message.batch.total,
                  }
                : {}),
        };
    }

    public async attachFiles(files: File[]): Promise<void> {
        const gen = this.sessionGen;
        const convoId = this.state.selectedConversationId;
        if (!convoId) return;

        for (const file of files) {
            if (this.sessionGen !== gen) break;
            try {
                await this.sendAttachment(file, convoId);
            } catch {
                // Continue so one failed attachment does not block the rest of the batch.
            }
        }
    }

    /**
     * Adds files to a conversation's attachment tray (the selected one by default). Picking, pasting
     * and dropping all land here; nothing uploads until the user sends.
     */
    public stageFiles(files: File[], convoId = this.state.selectedConversationId): void {
        if (files.length === 0 || !convoId || this.isChildConvo(convoId)) return;
        const chat = this.state.conversations.find((row) => row.id === convoId)?.people_chat;
        if (chat && !hasOwnSession(this.state, chat)) return;
        const added = files.map((file): ComposerAttachment => {
            const unsendable =
                file.size === 0
                    ? "That file is empty."
                    : file.size > BROWSER_MEMORY_SAFETY_MAX_BYTES
                      ? "Too large for this browser to upload."
                      : undefined;
            return unsendable
                ? { id: crypto.randomUUID(), file, state: "failed", error: unsendable, unsendable: true }
                : { id: crypto.randomUUID(), file, state: "staged" };
        });
        this.setTray(convoId, [...this.trayOf(convoId), ...added]);
    }

    /** Takes one file out of the tray. A file being saved for a send stays. */
    public removeStagedFile(convoId: string, id: string): void {
        const tray = this.trayOf(convoId);
        const item = tray.find((candidate) => candidate.id === id);
        if (!item || item.state === "queued" || item.state === "uploading") return;
        this.setTray(
            convoId,
            tray.filter((candidate) => candidate.id !== id),
        );
    }

    /**
     * Sends a conversation's tray with the composer text, as one turn. The files go into the outbox
     * together, with their bytes, and leave the tray for the timeline; from there they upload and
     * send now or when the connection returns, and after a reload too. The text rides on the first
     * as its caption (once, so the agent doesn't read it per file), and with more than one file
     * every frame carries the same batch tag, so the bridge hands them to the agent together.
     *
     * All or nothing: if the device cannot store them (no space left), none is queued, every file
     * stays in the tray saying why, and `captionDelivered` is false so the composer puts the text
     * back. None of a batch is sent until every file of it has uploaded.
     */
    public async sendStagedFiles(
        convoId: string,
        caption: string,
    ): Promise<{ outcome: "sent" | "failed" | "skipped"; captionDelivered: boolean }> {
        const skipped = { outcome: "skipped" as const, captionDelivered: false };
        const gen = this.sessionGen;
        const api = this.api;
        const db = this.database;
        if (!api || !db || this.isChildConvo(convoId) || !this.stagedConvoValid(convoId)) return skipped;
        const tray = this.trayOf(convoId);
        if (
            tray.length === 0 ||
            tray.some((item) => item.unsendable || item.state === "queued" || item.state === "uploading")
        ) {
            return skipped;
        }
        const text = caption.trim();
        // A lone file goes untagged, so its frame is exactly what an older bridge expects.
        const batchId = tray.length > 1 ? crypto.randomUUID() : undefined;
        const entries = tray.map((item, index) => {
            const message = this.buildPendingAttachment(item.file, convoId, index === 0 ? text : undefined);
            if (batchId) message.batch = { id: batchId, index: index + 1, total: tray.length };
            return { id: item.id, message, file: item.file };
        });
        const planned = new Set(entries.map((entry) => entry.id));
        this.setTray(
            convoId,
            tray.map((item) => ({ id: item.id, file: item.file, state: "queued" })),
        );

        let queued: "queued" | "storage-full" | "failed" = "failed";
        try {
            queued = await this.queueAttachments(entries, db, gen);
        } finally {
            // Queued files join the timeline, so they leave the tray; files that could not be
            // stored stay, saying why, for the next send.
            if (this.sessionGen === gen) {
                const error =
                    queued === "storage-full" ? STORAGE_FULL_NOTICE : "Couldn't save this to send. Try again.";
                this.setTray(
                    convoId,
                    this.trayOf(convoId).flatMap((item): ComposerAttachment[] => {
                        if (!planned.has(item.id)) return [item];
                        return queued === "queued" ? [] : [{ id: item.id, file: item.file, state: "failed", error }];
                    }),
                );
            }
        }
        if (this.sessionGen !== gen || this.database !== db) return skipped;
        if (queued !== "queued") return { outcome: "failed", captionDelivered: false };
        if (this.state.selectedConversationId === convoId) this.bumpSendTick();
        void this.refreshSelectedConversation(convoId, db, gen).catch(() => undefined);
        void this.pumpConversation(convoId);
        return { outcome: "sent", captionDelivered: text !== "" };
    }

    private trayOf(convoId: string): ComposerAttachment[] {
        return this.state.composerAttachments[convoId] ?? [];
    }

    public setTray(convoId: string, items: ComposerAttachment[]): void {
        const next = { ...this.state.composerAttachments };
        if (items.length > 0) next[convoId] = items;
        else delete next[convoId];
        this.patch({ composerAttachments: next });
    }

    private stagedConvoValid(convoId: string): boolean {
        return (
            this.state.conversations.some((conversation) => conversation.id === convoId) &&
            !this.state.archivedIds.has(convoId)
        );
    }

    /**
     * Discards an unsent message or attachment. Files sent together with a discarded one still go
     * out, renumbered as the smaller set they now are (and keeping the text that rode on it), unless
     * some of them were already sent.
     */
    public async dismissAttachment(localId: string): Promise<void> {
        this.dismissedAttachments.add(localId);
        this.inFlightUploads.get(localId)?.abort();
        const gen = this.sessionGen;
        const db = this.database;
        if (!db) return;

        await this.runAttachmentOperation(localId, async () => {
            let gone: PendingMessage | undefined;
            try {
                gone = await db.discardOutboxRow(localId, this.dispatched);
            } catch (error) {
                // Still stored, and still held back so it does not go after a Cancel. Discarding
                // again, or Retry, is the user's next move.
                if (this.sessionGen === gen) this.undiscarded.add(localId);
                throw error;
            }
            if (this.sessionGen !== gen || this.database !== db) return;
            this.undiscarded.delete(localId);
            this.forgetOutboxRow(localId);
            const conversationId = this.state.selectedConversationId;
            if (conversationId) await this.refreshSelectedConversation(conversationId, db, gen);
            if (gone) void this.pumpConversation(gone.convoId);
        });
    }

    public sendPromptReply(
        targetSeq: number,
        choice?: string,
        text?: string,
        conversationId = this.state.selectedConversationId,
    ): boolean {
        if (!conversationId) return false;
        return this.sendPromptReplyIn(conversationId, targetSeq, choice, text);
    }

    private sendPromptReplyIn(conversationId: string, targetSeq: number, choice?: string, text?: string): boolean {
        if (this.isChildConvo(conversationId)) return false;
        const sent =
            this.connection?.send({
                op: "prompt_reply",
                convo_id: conversationId,
                target_seq: targetSeq,
                choice: choice ?? null,
                text: text ?? null,
            }) ?? false;
        if (!sent) this.patch({ connectionError: "Reconnect before answering this prompt." });
        return sent;
    }

    public canReplyToQueue(convoId: string): boolean {
        return (
            this.state.phase === "signed-in" &&
            this.state.connection === "online" &&
            (this.stagedConvoValid(convoId) || !!this.peopleChatAround(convoId)) &&
            !this.isChildConvo(convoId)
        );
    }

    public sendQueuedReply(card: QueueCard, choice: QueueChoice, text?: string): boolean {
        const { event } = card;
        if (
            !Number.isSafeInteger(event.seq) ||
            event.seq <= 0 ||
            !this.canReplyToQueue(event.convo_id) ||
            !queueAllows(card, choice)
        )
            return false;
        if (choice === "edit_save" && !text?.trim()) return false;
        return this.sendPromptReplyIn(event.convo_id, event.seq, choice, text);
    }

    public refreshQueuedItem(itemNum: number): void {
        this.bumpTrackerItemRevision(itemNum);
        this.refreshSelectedItem(itemNum);
    }

    public async readQueueEvents(
        convoId: string,
        page?: { before?: number; signal: AbortSignal },
    ): Promise<JournalEvent[]> {
        const { database, api, sessionGen } = this;
        if (!database || !api) throw new Error("Queue history is unavailable.");
        const events = page
            ? (await api.messages(convoId, page.before, QUEUE_HISTORY_PAGE_SIZE, page.signal)).events
            : await database.events(convoId);
        if (this.sessionGen !== sessionGen || this.database !== database || page?.signal.aborted) {
            throw new Error("Queue history changed.");
        }
        return events;
    }

    // House pattern: components talk to the client, not JournalApi directly. Errors (notably
    // JournalApiError with `.status` 409/404) are rethrown unchanged for the card's state machine.
    public async answerAgentSpawn(
        requestId: string,
        decision: "approve" | "deny",
        signal?: AbortSignal,
    ): Promise<void> {
        if (!this.api) throw new Error("Not signed in.");
        await this.api.answerAgentSpawn(requestId, decision, signal);
    }

    /**
     * Answers the agent-spawn ask a consent item stands for, through the same call as the card in
     * the conversation, then refetches the item if it is still the one open: the journal closes it
     * once the ask is decided, and after a 409 (answered elsewhere, or expired) the copy that still
     * offered the buttons was stale. Errors are rethrown unchanged for the card's state machine.
     */
    public async answerSpawnConsent(
        itemNum: number,
        requestId: string,
        decision: "approve" | "deny",
        signal?: AbortSignal,
    ): Promise<void> {
        try {
            await this.answerAgentSpawn(requestId, decision, signal);
        } catch (error) {
            if (error instanceof JournalApiError && error.status === 409) this.refreshSelectedItem(itemNum);
            throw error;
        }
        this.refreshSelectedItem(itemNum);
    }

    private refreshSelectedItem(itemNum: number): void {
        if (this.isSelectedTrackerItem(itemNum)) void this.loadItem(itemNum);
    }

    /**
     * The agent-spawn ask a consent item stands for, as the conversation that asked tells it: the
     * card's own event and its outcome. Read from the local store. A conversation this device has
     * not opened may not hold the card yet, so the first miss fetches that conversation's latest
     * history page once (per conversation and session) and looks again. Never throws: a store or
     * network failure reads as "not here", which the item shows as a card that has not arrived.
     */
    public async spawnConsentRows(convoId: string, requestId: string): Promise<SpawnConsentRows> {
        const database = this.database;
        const none: SpawnConsentRows = { request: null, outcome: null };
        if (!database || !convoId || !requestId) return none;
        let rows: SpawnConsentRows;
        try {
            rows = spawnConsentRowsIn(await database.events(convoId), requestId);
        } catch {
            return none;
        }
        const api = this.api;
        if (rows.request || !api) return rows;
        const fetchKey = `${this.sessionGen}:${convoId}`;
        let fetch = this.consentHistoryFetches.get(fetchKey);
        if (!fetch) {
            fetch = (async (): Promise<void> => {
                const response = await api.messages(convoId);
                if (this.database === database && this.api === api) await database.putHistory(response.events);
            })();
            this.consentHistoryFetches.set(fetchKey, fetch);
            fetch.catch(() => {
                if (this.consentHistoryFetches.get(fetchKey) === fetch) this.consentHistoryFetches.delete(fetchKey);
            });
        }
        try {
            await fetch;
            if (this.database !== database) return rows;
            return spawnConsentRowsIn(await database.events(convoId), requestId);
        } catch {
            return rows;
        }
    }

    public async answerAgentChat(
        roomId: string,
        targetDeviceId: number,
        decision: "approve" | "deny",
        signal?: AbortSignal,
    ): Promise<boolean> {
        if (!this.api) throw new Error("Not signed in.");
        return this.api.answerAgentChat(roomId, targetDeviceId, decision, signal);
    }

    // Concurrent callers for the same id (the viewer body and its DownloadLink mount in the
    // same commit) share one in-flight request: without the dedupe map each miss fetched the
    // blob again and the loser's object URL was overwritten in the cache — never revoked, a
    // permanent leak of the whole blob.
    /** Downscaled image URL, cached separately from the original used by the viewer. */
    // A journal without the preview route answers 404 or 405, and a preview can fail where the
    // original would not, so fall back to the original once. Only the original's 404 means the
    // blob is gone.
    public mediaPreviewUrl(mediaId: string): Promise<string> {
        const gen = this.sessionGen;
        return this.mediaUrl(mediaId, true).catch((error: unknown) => {
            if (this.sessionGen !== gen || !this.api) throw error;
            return this.mediaUrl(mediaId);
        });
    }

    public mediaUrl(mediaId: string, preview = false): Promise<string> {
        const urls = preview ? this.mediaPreviewUrls : this.mediaUrls;
        const requests = preview ? this.mediaPreviewRequests : this.mediaUrlRequests;
        const cached = urls.get(mediaId);
        if (cached) return Promise.resolve(cached);
        if (this.expiredMedia.has(mediaId)) return Promise.reject(new JournalApiError("Media expired", 404));
        const inflight = requests.get(mediaId);
        if (inflight) return inflight;
        const api = this.api;
        if (!api) return Promise.reject(new Error("Not signed in"));
        const gen = this.sessionGen;
        // Assigned before the async body first yields, so its finally can compare against it.
        let request!: Promise<string>;
        request = (async (): Promise<string> => {
            try {
                const blob = await (preview ? api.media(mediaId, true) : api.media(mediaId));
                const url = URL.createObjectURL(blob);
                if (this.sessionGen !== gen) {
                    // Signed out mid-fetch: the teardown that revokes cached URLs already ran,
                    // so caching now would leak this one into the next session.
                    URL.revokeObjectURL(url);
                    throw new Error("Not signed in");
                }
                urls.set(mediaId, url);
                return url;
            } catch (error) {
                // A missing preview is not a missing blob: the caller falls back to the original.
                if (!preview && isMediaExpiredError(error) && this.sessionGen === gen) this.expiredMedia.add(mediaId);
                throw error;
            } finally {
                if (this.sessionGen === gen && requests.get(mediaId) === request) requests.delete(mediaId);
            }
        })();
        requests.set(mediaId, request);
        // A request that never answers must not block every later attempt: after
        // MEDIA_REQUEST_STALE_MS a new call starts a fresh fetch (the old one may still land).
        setTimeout(() => {
            if (requests.get(mediaId) === request) requests.delete(mediaId);
        }, MEDIA_REQUEST_STALE_MS);
        return request;
    }

    /** Whether a fetch for this blob already came back 404 (reaped server-side). */
    public isMediaExpired(mediaId: string): boolean {
        return this.expiredMedia.has(mediaId);
    }

    public avatarPreviewStore(create: (load: LoadAvatarPreview) => AvatarPreviewStore): AvatarPreviewStore {
        return (this.avatarPreviews ??= create((id, signal) => this.api?.media(id, true, signal)));
    }

    /** The sessions behind people chats and their helpers, which `conversations` leaves out. */
    public peopleSessions(): readonly Conversation[] {
        return this.database?.peopleSessions ?? [];
    }

    private everyRow(): Conversation[] {
        return [...this.state.conversations, ...this.peopleSessions()];
    }

    private readonly outsidePeopleChats = (hit: { convo_id: string }): boolean =>
        !this.peopleSessions().some(({ id }) => id === hit.convo_id);

    /** The people chat that `id`, a session behind one or a helper of it, is drawn in. */
    public peopleChatAround(id: string): Conversation | undefined {
        const row = (of?: string | null): Conversation | undefined => this.peopleSessions().find((r) => r.id === of);
        const chat = row(id)?.people_chat_session ?? row(row(id)?.parent_convo_id)?.people_chat_session;
        return chat ? this.state.conversations.find((candidate) => candidate.people_chat?.id === chat) : undefined;
    }

    public selectedConversation(): Conversation | undefined {
        return this.state.conversations.find((conversation) => conversation.id === this.state.selectedConversationId);
    }

    // ── File previews ───────────────────────────────────────────────────────────────
    // The session-scoped file API, built lazily. Returns undefined when signed out. The fixture
    // harness overrides this method with a mock (mirrors how it stubs mediaUrl).
    public filesApi(): FilesApi | undefined {
        const session = this.state.session;
        if (!session) return undefined;
        this.filesApiInstance ??= new FilesApi(session.serverUrl, session.token);
        return this.filesApiInstance;
    }

    // ── Tracker pane (Missions / Milestones / Decisions-Inbox / Memories) ───────────────
    // The tracker shares the main region with the conversation view. The list/detail data is
    // store-resident (loaded lazily by the load* helpers below, invalidated over WS).

    // `itemId`/`missionId`: a number selects that row; `null` explicitly CLEARS that selection
    // (mutual exclusion — see openTrackerItem/openTrackerMission); `undefined` preserves the prev
    // selection. `null ?? prev` would resolve to prev, so the clear needs the explicit === null arm.
    /** The grant of a shared project or mission Projects should open when it next shows. */
    public shareWanted: string | null = null;

    public openShare(grantId: string): void {
        this.shareWanted = grantId;
        this.openTrackerView({ view: "missions", itemId: null, missionId: null, projectId: null });
    }

    public openTrackerView(
        opts: {
            view?: TrackerViewState["view"];
            itemId?: number | null;
            missionId?: number | null;
            memoryName?: string | null;
            projectId?: number | null;
            projectSection?: ProjectSection | null;
            /** Docs view: the document to open. Any other move leaves it. */
            doc?: TrackerViewState["selectedDoc"];
            /** true opens the latest briefing in full (Projects view); false closes it. */
            briefing?: boolean;
        } = {},
    ): void {
        this.cancelLinkedNumber();
        const prev = this.state.trackerView;
        const view = opts.view ?? prev?.view ?? "inbox";
        // An open briefing survives only an update in the same view that touches no other
        // selection: a tab switch or a detail's back button (which clear selections with null)
        // closes it too.
        const selecting =
            opts.itemId !== undefined ||
            opts.missionId !== undefined ||
            opts.memoryName !== undefined ||
            opts.projectId !== undefined ||
            opts.projectSection !== undefined;
        const briefingOpen =
            opts.briefing !== undefined
                ? opts.briefing || undefined
                : !selecting && view === prev?.view
                  ? prev?.briefingOpen
                  : undefined;
        const next: TrackerViewState = {
            open: true,
            view,
            selectedItemId: opts.itemId === null ? undefined : (opts.itemId ?? prev?.selectedItemId),
            selectedMissionId: opts.missionId === null ? undefined : (opts.missionId ?? prev?.selectedMissionId),
            selectedMemoryName: opts.memoryName === null ? undefined : (opts.memoryName ?? prev?.selectedMemoryName),
            selectedProjectId: opts.projectId === null ? undefined : (opts.projectId ?? prev?.selectedProjectId),
            ...(briefingOpen ? { briefingOpen } : {}),
            ...(opts.doc ? { selectedDoc: opts.doc } : {}),
        };
        const section =
            opts.projectSection ??
            (opts.projectSection === undefined && opts.projectId === undefined ? prev?.projectSection : undefined);
        if (next.selectedProjectId != null && section) next.projectSection = section;
        // Omit an absent selection rather than carrying `key: undefined`.
        if (next.selectedMemoryName === undefined) delete next.selectedMemoryName;
        // The tracker covers the transcript: a jump still paging history is dropped, and a target
        // not yet landed is withdrawn, or returning to the conversation would flash a jump the
        // user has since left.
        this.focusToken += 1;
        const itemChanged = next.selectedItemId !== prev?.selectedItemId;
        if (itemChanged) this.trackerItemGen++;
        this.patch({
            trackerView: next,
            ...(itemChanged ? { trackerItem: null } : {}),
            ...(this.state.focusTarget ? { focusTarget: undefined } : {}),
        });
        // Close the others after opening this one, so the address goes straight here and does
        // not stop at the chat list on the way (Ops outranks the tracker until then).
        this.closeOpsView();
        this.sendViewing();
    }

    // Memories view entry points: a name opens that memory's editor, "" opens the new-memory form,
    // and closeTrackerMemory returns to the list. Item and mission selections are cleared so the
    // pane's item-first precedence cannot shadow the memory (same rule as openTrackerItem).
    public openTrackerMemory(name: string): void {
        if (this.state.trackerItem) this.patch({ trackerItem: null });
        if (this.state.trackerMission) this.patch({ trackerMission: null });
        this.openTrackerView({ view: "memories", memoryName: name, itemId: null, missionId: null, projectId: null });
    }

    public closeTrackerMemory(): void {
        this.openTrackerView({ view: "memories", memoryName: null });
    }

    // Closing drops the cached item and mission details (and orphans any in-flight load of them):
    // markers are not followed while the pane is closed, so a record kept across a close could reopen
    // showing a status, and live actions, that another client has since changed.
    public closeTrackerView(): void {
        this.cancelLinkedNumber();
        if (!this.state.trackerView) return;
        this.trackerItemGen += 1;
        this.trackerMissionGen += 1;
        this.trackerProjectGen += 1;
        this.patch({ trackerView: undefined, trackerItem: null, trackerMission: null, trackerProject: null });
        this.sendViewing();
    }

    // ── Ops pane ───────────────────────────────────────────────
    // Boxes and usage share the tracker’s one-surface-at-a-time rule. The page fetches its
    // own roster and usage; only live `box_status` reports land in the store.

    public openOpsView(): void {
        this.cancelLinkedNumber();
        // Open first, close the rest after: Ops outranks the other views in the address, so the
        // address goes straight to /app/ops instead of stopping at the chat list on the way.
        if (!this.state.opsView?.open) this.patch({ opsView: { open: true } });
        this.closeTrackerView();
    }

    public closeOpsView(): void {
        this.cancelLinkedNumber();
        if (!this.state.opsView) return;
        this.patch({ opsView: undefined });
    }

    /** GET /usage/history, unparsed (the Boxes screen parses and caches it). Throws when signed out. */
    public usageHistory(weeks = 12): Promise<unknown> {
        if (!this.api) return Promise.reject(new Error("Not signed in."));
        return this.api.usageHistory(weeks);
    }

    public usageTokens(days?: number): Promise<unknown> {
        if (!this.api) return Promise.reject(new Error("Not signed in."));
        return this.api.usageTokens(days);
    }

    // Deep-link / row-tap entry points: select the row (last-tap-wins) and switch to its view.
    // The pane's own effect issues the matching load* call when the selection changes.
    // Selecting a DIFFERENT row invalidates the cached detail up front (→ null) so the previously
    // loaded record can never be rendered — nor have its action handlers (reply/close/reopen) fire —
    // against the new selection before the loader replaces it (F1). Re-selecting the same row keeps
    // the cache so it doesn't flash.
    // `keepProject`: an item opened from a project page keeps that project selected, so the item's
    // back button can return to it (the view switch still clears it).
    public openTrackerItem(num: number, opts: { keepProject?: boolean } = {}): void {
        if (this.state.trackerItem && this.state.trackerItem.item.num !== num) {
            this.patch({ trackerItem: null });
        }
        // Item and mission selection are MUTUALLY EXCLUSIVE — the pane shows one detail at a time and
        // gives the item precedence. Opening an item must clear any prior mission selection AND its
        // cached detail, or a cross-kind deep link (mission→item) would leave the stale mission
        // selected/rendered and shadow the item just opened (F3).
        if (this.state.trackerMission) this.patch({ trackerMission: null });
        this.openTrackerView({
            view: "inbox",
            itemId: num,
            missionId: null,
            projectId: opts.keepProject ? undefined : null,
        });
    }

    /**
     * The number of the consent item the journal filed for a card in `convoId`, found by its exact
     * `matron://consent/<kind>/<id>` link; null when it is not there or the lookup fails. The
     * mirror is filed in the same conversation as its card, open or already decided.
     */
    public async findConsentItem(convoId: string, consentUrl: string, since?: number): Promise<number | null> {
        return (await this.findConsentItemRow(convoId, consentUrl, since))?.num ?? null;
    }

    /** The consent mirror item itself (its state says whether the ask is still open); null as above. */
    public async findConsentItemRow(convoId: string, consentUrl: string, since = 0): Promise<TrackerItem | null> {
        const api = this.api;
        if (!api || !convoId || !consentUrl) return null;
        // A share asked again files a new item under the same link: a card's own is the first one
        // filed since the card.
        let own: TrackerItem | null = null;
        try {
            let cursor: string | undefined;
            for (let page = 0; page < CONSENT_LOOKUP_PAGES; page++) {
                const { items, next_cursor } = await api.items({
                    convo: convoId,
                    label: "consent",
                    limit: 500,
                    cursor,
                });
                for (const item of items) {
                    if (!(item.links ?? []).some((link) => link?.url === consentUrl)) continue;
                    if (!since) return item;
                    if (item.created_at >= since && !(own && own.created_at <= item.created_at)) own = item;
                }
                if (!next_cursor) break;
                cursor = next_cursor;
            }
        } catch {
            // An unreachable tracker reads as "not found": the card then says where to answer.
        }
        return own;
    }

    /** One share of the user's (or with the user), for a card to show how it was answered. */
    public async loadGrant(grantId: string, signal?: AbortSignal): Promise<Grant> {
        if (!this.api) throw new Error("Not signed in.");
        return this.api.grant(grantId, signal);
    }

    /** Answers a share or hand-over card. Errors (JournalApiError 409/404) are rethrown unchanged. */
    public async answerGrant(grantId: string, answer: GrantAnswer, signal?: AbortSignal): Promise<Grant> {
        if (!this.api) throw new Error("Not signed in.");
        return this.api.answerGrant(grantId, answer, signal);
    }

    public listGrants(direction?: "in"): Promise<Grant[]> {
        return this.deviceAdminApi().grants(direction);
    }

    public shareSubject(kind: "mission" | "project", id: string, body: ShareRequest): Promise<Grant> {
        return this.deviceAdminApi().share(kind, id, body);
    }

    public listSubjectShares(kind: "mission" | "project", id: string): Promise<Grant[]> {
        return this.deviceAdminApi().subjectShares(kind, id);
    }

    public projectShares(id: string) {
        return this.deviceAdminApi().subjectShareDetails("project", id);
    }

    public changeMissionShare(
        id: string,
        grant: string,
        level: "read" | "contribute",
        kind?: "project",
    ): Promise<Grant> {
        return this.deviceAdminApi().changeMissionShare(id, grant, level, kind);
    }

    public removeMissionShare(id: string, grant: string, kind?: "project"): Promise<void> {
        return this.deviceAdminApi().removeMissionShare(id, grant, kind);
    }

    public revokeGrant(id: string): Promise<void> {
        return this.deviceAdminApi().revokeGrant(id);
    }

    public async sessionShareCandidates(): Promise<string[]> {
        const api = this.deviceAdminApi();
        const gen = this.sessionGen;
        const sentAt = this.boxAvatarClock;
        return api.sessionShareCandidates((agents) => {
            if (this.api === api && this.sessionGen === gen) this.rememberBoxAvatars(agents, sentAt);
        });
    }

    public listSessionShares(convoId?: string): Promise<SessionShare[]> {
        return this.deviceAdminApi().sessionShares(convoId);
    }

    public shareSession(convoId: string, contact: string): Promise<SessionShare> {
        return this.deviceAdminApi().shareSession(convoId, contact);
    }

    public unshareSession(id: string): Promise<void> {
        return this.deviceAdminApi().unshareSession(id);
    }

    public answerSessionShare(id: string, decision: GrantAnswer["decision"]): Promise<SessionShare> {
        return this.deviceAdminApi().answerSessionShare(id, decision);
    }

    public loadPersonRoom(id: string): Promise<PersonRoom> {
        return this.deviceAdminApi().personRoom(id);
    }

    public answerPersonRoom(id: string, decision: GrantAnswer["decision"]): Promise<PersonRoom> {
        return this.deviceAdminApi().answerPersonRoom(id, decision);
    }

    // ── People: contacts, and contacts on other journals by invite link ─────────────────────

    public async listContacts(state?: Contact["state"]): Promise<Contact[]> {
        return this.deviceAdminApi().contacts(undefined, state);
    }

    public contactAction(id: string, action: "remove" | "block" | "unblock" | InviteAskDecision): Promise<Contact> {
        return this.deviceAdminApi().contactAction(id, action);
    }

    /** Mints an invite; `link` is the form to share (https when the journal makes one). */
    public async createContactInvite(): Promise<{ invite: ContactInvite; link: string }> {
        const minted = await this.deviceAdminApi().createContactInvite();
        return { invite: minted.invite, link: shareableInviteLink(minted) ?? minted.link };
    }

    public async listContactInvites(): Promise<ContactInvite[]> {
        return this.deviceAdminApi().contactInvites();
    }

    public async withdrawContactInvite(id: string): Promise<ContactInvite> {
        return this.deviceAdminApi().withdrawContactInvite(id);
    }

    public async openContactInviteLink(link: string): Promise<InviteOpened> {
        return this.deviceAdminApi().openContactInvite(link);
    }

    public async acceptContactInvite(link: string): Promise<Contact> {
        return this.deviceAdminApi().acceptContactInvite(link);
    }

    public async answerInviteAsk(askId: string, decision: InviteAskDecision): Promise<InviteAskAnswer> {
        return this.deviceAdminApi().answerInviteAsk(askId, decision);
    }

    /** Shows the accept sheet for a contact invite link (nothing is sent until Accept). */
    public openContactInvite(link: string): void {
        this.patch({ contactInviteLink: link });
    }

    public closeContactInvite(): void {
        if (this.state.contactInviteLink !== undefined) this.patch({ contactInviteLink: undefined });
    }

    /** Shows a just-minted invite link over the app, once. */
    public showMintedInvite(link: string): void {
        this.patch({ mintedInviteLink: link });
    }

    /** Drops the once-shown link of an approved invite ask. */
    public dismissMintedInvite(): void {
        if (this.state.mintedInviteLink !== undefined) this.patch({ mintedInviteLink: undefined });
    }

    /** Opens a project page on the Projects view (the tracker's "missions" view key). */
    public openTrackerProject(num: number, projectSection?: ProjectSection): void {
        if (this.state.trackerProject && this.state.trackerProject.project.num !== num) {
            this.patch({ trackerProject: null });
        }
        if (this.state.trackerItem) this.patch({ trackerItem: null });
        if (this.state.trackerMission) this.patch({ trackerMission: null });
        this.openTrackerView({ view: "missions", projectId: num, projectSection, missionId: null, itemId: null });
    }

    public openTrackerMission(num: number): void {
        if (this.state.trackerMission && this.state.trackerMission.mission?.num !== num) {
            this.patch({ trackerMission: null });
        }
        // Symmetric to openTrackerItem — clear any item selection + cache so an item→mission deep
        // link can't leave the item selected and win the pane's item-first precedence (F3).
        if (this.state.trackerItem) this.patch({ trackerItem: null });
        this.openTrackerView({ view: "missions", missionId: num, itemId: null, projectId: null });
    }

    // One in-app handler for `matron://item|mission|project/<N>` and `matron://convo/<id>` markdown
    // deep links (markdown.tsx parseMatronHref), shared by the timeline and every tracker Markdown
    // call site so a valid link is always activatable (F6) — never rendered inert or stripped.
    // A project link opens that project's page (openTrackerProject).
    public openTrackerLink(kind: MatronLinkKind, target: number | string): void {
        this.cancelLinkedNumber();
        if (kind === "link") {
            if (typeof target !== "string") return;
            const link = parseOwnTrackerUrl(target);
            const user = this.state.session?.username;
            // Another user's number would open the wrong row here, so it opens as a web page.
            if (link && user && link.user === user) void this.openLinkedNumber(link.num);
            else window.open(target, "_blank", "noopener,noreferrer");
            return;
        }
        if (kind === "convo") {
            if (typeof target === "string" && target) void this.selectConversation(target, { suppressNotFound: true });
            return;
        }
        if (kind === "contact") {
            if (typeof target === "string") this.openContactInvite(target);
            return;
        }
        const num = typeof target === "number" ? target : Number(target);
        if (!Number.isSafeInteger(num) || num <= 0) return;
        if (kind === "item") void this.openLinkedNumber(num);
        else if (kind === "mission") this.openTrackerMission(num);
        else this.openTrackerProject(num);
    }

    // ── Go to number ────────────────────────────────────────────────────────
    // Items, missions, milestones and projects share one per-user number space, and each kind
    // opens differently, so "go to 412" first asks the journal which kind 412 is.

    public openGoToNumber(): void {
        if (!this.state.goToNumberOpen) this.patch({ goToNumberOpen: true });
    }

    public closeGoToNumber(): void {
        if (this.state.goToNumberOpen) this.patch({ goToNumberOpen: false });
    }

    // ── Subagent side pane and media browser ────────────────────────────────

    /**
     * Opens a subagent from a Subtask line or a subagent pill. With its parent on screen it opens
     * in the pane beside the parent (switching the pane if another subagent is there); from
     * anywhere else, such as a sibling subagent opened on its own, it opens as the conversation.
     */
    public openSubChat(childId: string): void {
        const child = this.state.conversations.find((conversation) => conversation.id === childId);
        const parentId = child?.parent_convo_id;
        if (parentId && parentId === this.state.selectedConversationId && !this.state.trackerView?.open) {
            const open = this.state.subChatPane;
            // One pane beside the chat: the subagent takes the slot from the Tasks pane.
            const tasks = this.state.chatTasks;
            if (open?.parentId !== parentId || open.childId !== childId || tasks?.open) {
                this.patch({
                    subChatPane: { parentId, childId },
                    ...(tasks?.open ? { chatTasks: { ...tasks, open: false } } : {}),
                });
            }
            if (getLook("chats") === "new" && child && effectiveUnread(child, this.state.unreadOverrideIds)) {
                this.markConversationRead(childId);
            }
            return;
        }
        void this.selectConversation(childId, { suppressNotFound: true });
    }

    /** Resolves once the open conversation's history page in flight has landed, or once another
     *  conversation is on screen. */
    private historyLoadSettled(conversationId: string): Promise<void> {
        return new Promise((resolve) => {
            const check = (): void => {
                if (this.state.loadingHistory && this.state.selectedConversationId === conversationId) return;
                unsubscribe();
                resolve();
            };
            const unsubscribe = this.subscribe(check);
            check();
        });
    }

    public closeSubChat(): void {
        if (this.state.subChatPane) this.patch({ subChatPane: undefined });
    }

    /**
     * Every stored event of a conversation, oldest first: what the side pane and the media browser
     * show for a conversation other than (or as well as) the one on screen. When its history was
     * never loaded, the newest page is fetched first, as opening the conversation would. Never
     * throws: a failed fetch still returns what is stored.
     */
    public async conversationEvents(conversationId: string): Promise<JournalEvent[]> {
        const db = this.database;
        if (!db) return [];
        const api = this.api;
        if (conversationId === this.state.selectedConversationId) {
            // The conversation on screen pages its own history: wait for (or start) its first
            // page there, so the transcript, its "Load earlier" state and its scroll anchor stay
            // in step, rather than fetching the same page beside it.
            if (this.state.loadingHistory) await this.historyLoadSettled(conversationId);
            else if (api && !this.history.get(conversationId)?.initialized) await this.loadOlderHistory();
        } else if (api && !this.history.get(conversationId)?.initialized) {
            // A resync wipes stored events and bumps every historyLoadGen: registered there, a page
            // fetched before it (or before a session change) is dropped rather than written after it.
            const loadGen = this.historyLoadGen.get(conversationId) ?? 0;
            this.historyLoadGen.set(conversationId, loadGen);
            const ownsLoad = (): boolean => this.historyLoadGen.get(conversationId) === loadGen && this.database === db;
            try {
                const response = await api.messages(conversationId, undefined, HISTORY_PAGE_SIZE);
                if (ownsLoad()) await db.putHistory(response.events);
                // A message of ours in this page has arrived: its outbox row is done.
                // Best effort: the page is stored either way, and the next load tries again.
                if (ownsLoad()) {
                    const cleared = await this.reconcilePersistedOwnMessages(db).catch(() => []);
                    // This load is not the open chat's own, so nothing else redraws its unsent rows.
                    const open = this.state.selectedConversationId;
                    if (cleared.length > 0 && open && ownsLoad()) {
                        await this.refreshSelectedConversation(open, db).catch(() => undefined);
                    }
                }
                if (ownsLoad() && !this.history.get(conversationId)?.initialized) {
                    const known = this.state.conversations.find((candidate) => candidate.id === conversationId);
                    const emptyWithKnownHistory = response.events.length === 0 && (known?.last_seq ?? 0) > 0;
                    this.history.set(conversationId, {
                        initialized: !emptyWithKnownHistory,
                        oldestSeq: response.events.reduce<number | undefined>(
                            (current, event) => (current === undefined ? event.seq : Math.min(current, event.seq)),
                            undefined,
                        ),
                        hasMore: emptyWithKnownHistory || response.events.length === HISTORY_PAGE_SIZE,
                    });
                }
            } catch {
                // Offline or refused: show what is stored.
            }
        }
        return this.database === db ? db.events(conversationId) : [];
    }

    /**
     * What a tracker link points at, for the title shown beside it (tracker-link-title.tsx).
     * `user` is the name in a `/u/<name>/<n>` link, or null for an own-number link
     * (`matron://item/<n>`). Titles are refreshed after a few minutes; navigation does not use
     * this cache. A chat full of links to the same number asks once; anything but a found answer is not kept, so the next
     * render asks again.
     */
    public trackerLinkInfo(user: string | null, num: number): Promise<NumberLookupOutcome> {
        if (!Number.isSafeInteger(num) || num <= 0) return Promise.resolve({ status: "failed" });
        const own = this.state.session?.username;
        const owner = user ?? own ?? "";
        const key = `${this.sessionGeneration}:${owner}/${num}`;
        const now = Date.now();
        const cached = this.trackerLinkCache.get(key);
        if (cached && cached.until > now) return cached.outcome;
        const outcome = this.lookupNumber(num, undefined, owner || undefined);
        if (this.trackerLinkCache.size >= TRACKER_LINK_CACHE_MAX) {
            const oldest = this.trackerLinkCache.keys().next().value;
            if (oldest !== undefined) this.trackerLinkCache.delete(oldest);
        }
        this.trackerLinkCache.set(key, { outcome, until: now + TRACKER_LINK_CACHE_MS });
        // Only a found answer is kept: a missing number may be made a moment later.
        void outcome.then((result) => {
            if (result.status !== "found" && this.trackerLinkCache.get(key)?.outcome === outcome) {
                this.trackerLinkCache.delete(key);
            }
        });
        return outcome;
    }

    /** A previously resolved number may have gone away or become inaccessible. */
    public forgetTrackerLink(num: number): void {
        this.trackerLinkCache.delete(`${this.sessionGeneration}:${this.state.session?.username ?? ""}/${num}`);
    }

    /**
     * Asks the journal what the signed-in user's number `num` is. Never throws: a journal not_found is `none`
     * (no such number), anything else that goes wrong is `failed`. The payload is checked field
     * by field, since the journal is a separate service that may be older or newer than this app.
     */
    public async lookupNumber(num: number, signal?: AbortSignal, owner?: string): Promise<NumberLookupOutcome> {
        const api = this.api;
        const user = owner ?? this.state.session?.username;
        if (!api || !user || !Number.isSafeInteger(num) || num <= 0) return { status: "failed" };
        try {
            const hit = sanitizeNumberLookup(
                await numberReadWithin((request) => api.lookup(user, num, request), signal),
            );
            return hit ? { status: "found", hit } : { status: "failed", server: true };
        } catch (error) {
            if (error instanceof JournalApiError && error.status === 404 && error.code === "not_found")
                return { status: "none" };
            return error instanceof JournalApiError && error.status !== 0
                ? { status: "failed", server: true }
                : { status: "failed" };
        }
    }

    /**
     * Opens what a lookup found; `asked` is the number that was looked up, used when an older
     * journal's answer does not carry the row's own number. A milestone has no page of its own,
     * so it opens the mission it sits on. Returns false when there is nothing to open.
     */
    public openNumberHit(hit: NumberLookup, asked: number): boolean {
        const num = hit.num ?? asked;
        if (hit.kind === "item") this.openTrackerItem(num);
        else if (hit.kind === "mission") this.openTrackerMission(num);
        else if (hit.kind === "project") this.openTrackerProject(num);
        else if (hit.mission) this.openTrackerMission(hit.mission.num);
        else return false;
        return true;
    }

    // ── Coordinator briefing (top of the Projects tab) ──────────────────────

    /** Open the latest briefing in full, in the Projects view (the tracker's "missions" key). */
    public openBriefing(): void {
        if (this.state.trackerItem) this.patch({ trackerItem: null });
        if (this.state.trackerMission) this.patch({ trackerMission: null });
        this.openTrackerView({
            view: "missions",
            itemId: null,
            missionId: null,
            memoryName: null,
            projectId: null,
            briefing: true,
        });
    }

    public closeBriefing(): void {
        this.openTrackerView({ view: "missions", briefing: false });
    }

    /**
     * "Open in chat": the Coordinator conversation the briefing was posted to, landed on the
     * briefing's own message. Without a seq (an older journal) it opens at the tail, where the
     * briefing is unless the Coordinator has said more since.
     */
    public openBriefingInChat(convoId: string, seq?: number): void {
        if (seq !== undefined && Number.isSafeInteger(seq)) void this.focusMessage(convoId, seq);
        else void this.selectConversation(convoId, { suppressNotFound: true });
    }

    // GET /briefings/latest. A 404 means the journal predates briefings: the card stays hidden
    // (unsupported), and no error is shown. Loaders never clear a loaded view on failure.
    // A successful load clears a refused ask's message (busy, couldn't ask): the card now shows the
    // journal's current view, so a later frame, reconnect or return to the dashboard never pairs a
    // new briefing with an old "The Coordinator is busy". `keepRefreshError` is for the 409 path's
    // own refetch, whose message explains why the card is about to go. A 429's `retryAt` stays: it
    // is the journal's own retry time and lapses by itself.
    public readIntegrations(signal: AbortSignal): Promise<unknown> | undefined {
        return this.api?.json("/box-integrations", { signal, cache: "no-store" });
    }

    /** Save when Claude may use one service on one box. Answers with the box's whole saved record. */
    public writeIntegration(deviceId: number, id: string, when: "off" | "every_chat"): Promise<unknown> | undefined {
        return this.api?.json(`/box-integrations/${deviceId}/services/${encodeURIComponent(id)}`, {
            method: "PUT",
            body: { agent: "claude", when },
        });
    }

    // ── User settings (GET/PATCH /settings, kept live by `hello_ok` and the `settings` frame) ──

    public async loadSettings(): Promise<void> {
        const api = this.api;
        if (!api) return;
        const gen = ++this.settingsGen;
        try {
            const settings = parseUserSettings(await api.settings());
            if (this.api !== api || this.settingsGen !== gen) return;
            this.patch({
                userSettingsUnsupported: false,
                ...(settings ? { userSettings: this.mergedSettings(settings), userSettingsError: undefined } : {}),
            });
        } catch (error) {
            if (this.api !== api || this.settingsGen !== gen) return;
            // An older journal has no /settings: hide the switches. Any other failure keeps what the
            // hello frame said, so a blip does not take the switch away.
            if (error instanceof JournalApiError && error.status === 404) {
                this.patch({ userSettingsUnsupported: true });
            }
        }
    }

    /** PATCH /settings {notices}. Shows the new value at once and puts the old one back on failure. */
    public async setNoticesSetting(notices: boolean): Promise<boolean> {
        return this.patchUserSettings({ notices });
    }

    /** PATCH /settings {display_mode}. Optimistic like the notices switch; a failure puts the old mode back. */
    public async setDisplayMode(mode: DisplayMode): Promise<boolean> {
        return this.patchUserSettings({ display_mode: mode });
    }

    /** PATCH /settings {auto_archive_days} (0 = off). Same optimistic shape as the notices switch. */
    public async setAutoArchiveDays(days: number): Promise<boolean> {
        return this.patchUserSettings({ auto_archive_days: days });
    }

    public async setCoordinatorAvatar(preparePicture: (() => Promise<Blob>) | null): Promise<void> {
        const api = this.api;
        const gen = this.sessionGen;
        if (!api || this.state.userSettings?.coordinator_avatar === undefined || this.state.coordinatorAvatarSaving)
            return;

        const current = (): boolean => this.api === api && this.sessionGen === gen;
        this.patch({ coordinatorAvatarSaving: true, coordinatorAvatarError: undefined });
        try {
            const { uploadAvatar } = await import("./avatar-image");
            const mediaId = preparePicture ? await uploadAvatar(api, preparePicture, current) : null;
            if (mediaId === undefined) return;
            if (current()) await this.patchUserSettings({ coordinator_avatar: mediaId });
        } catch (error) {
            if (current()) this.patch({ coordinatorAvatarError: errorMessage(error) });
        } finally {
            if (current()) this.patch({ coordinatorAvatarSaving: false });
        }
    }

    /** PATCH /settings with any subset of the settings, optimistically (rolled back if it fails). */
    public async patchUserSettings(change: Partial<UserSettings>): Promise<boolean> {
        const api = this.api;
        const previous = this.state.userSettings;
        if (!api || !previous) return false;
        const gen = this.sessionGen;
        const current = (): boolean => this.api === api && this.sessionGen === gen;
        const { auto_approve_coordinator_spawns: spawns, ...others } = change;
        if (spawns !== undefined && Object.keys(others).length) {
            // One request per queue, so each setting keeps its own order and confirmation.
            const saved = await Promise.all([
                this.patchUserSettings({ auto_approve_coordinator_spawns: spawns }),
                this.patchUserSettings(others),
            ]);
            return saved.every(Boolean);
        }
        ++this.settingsGen;
        const keys = Object.keys(change) as (keyof UserSettings)[];
        const picked = keys.map((key) => ++this.settingsKeyGen[key]);
        const errorKey = SETTING_ERRORS[keys[0]];
        this.patch({ userSettings: { ...previous, ...change }, [errorKey]: undefined });
        let heard = { ...this.settingsHeardGen };
        const spawnApproval = "auto_approve_coordinator_spawns" in change;
        const queue = spawnApproval ? "spawnApproval" : "other";
        const write = this.settingsWrites[queue].then(async () => {
            if (!spawnApproval) {
                // Signed out while this waited its turn: the change belongs to the old session.
                if (this.sessionGen !== gen) throw new Error("Signed out");
                heard = { ...this.settingsHeardGen };
                return api.patchSettings(change);
            }
            const answer = await this.sendApprovalSwitch(
                api,
                gen,
                change.auto_approve_coordinator_spawns === true,
                (signal) => {
                    heard = { ...this.settingsHeardGen };
                    return signal ? api.patchSettings(change, signal) : api.patchSettings(change);
                },
                "settings",
            );
            if (answer === undefined) throw new Error("Signed out");
            return answer;
        });
        this.settingsWrites[queue] = write.catch(() => undefined);
        if (spawnApproval) {
            this.trackApprovalSwitchSave(
                "spawnApproval",
                change.auto_approve_coordinator_spawns === false,
                write.then(
                    () => true,
                    () => false,
                ),
            );
        }
        const ours = (key: keyof UserSettings, i: number): boolean => this.settingsKeyGen[key] === picked[i];
        try {
            const settings = parseUserSettings(await write);
            if (current() && settings) {
                // Confirmed unless the journal has said something newer since this was sent; shown
                // only for the keys this pick still owns. The two queues can cross, so an answer
                // confirms only the keys of its own queue.
                const confirmed = { ...this.settingsConfirmed } as Partial<UserSettings>;
                for (const key of Object.keys(settings) as (keyof UserSettings)[]) {
                    if ((key === "auto_approve_coordinator_spawns") !== spawnApproval) continue;
                    if (this.settingsHeardGen[key] === heard[key]) Object.assign(confirmed, { [key]: settings[key] });
                }
                this.settingsConfirmed = confirmed as UserSettings;
                const shown = keys.filter(ours).map((key) => [key, settings[key]] as const);
                if (shown.length && this.state.userSettings) {
                    this.patch({ userSettings: { ...this.state.userSettings, ...Object.fromEntries(shown) } });
                }
            }
            return true;
        } catch (error) {
            const back = keys.filter(ours).map((key) => [key, (this.settingsConfirmed ?? previous)[key]] as const);
            if (current() && back.length && this.state.userSettings) {
                const detail = errorMessage(error);
                this.patch({
                    userSettings: { ...this.state.userSettings, ...Object.fromEntries(back) },
                    [errorKey]:
                        errorKey === "coordinatorAvatarError"
                            ? `Couldn't ${change.coordinator_avatar === null ? "remove" : "save"} the picture. ${detail}`
                            : detail,
                });
            }
            return false;
        }
    }

    /** The journal's word on the settings (GET, frame or hello) over what is known: a key the
     *  payload lacks keeps its known value, and only the keys it carries supersede a pending pick. */
    private mergedSettings(settings: UserSettings): UserSettings {
        for (const key of Object.keys(settings) as (keyof UserSettings)[]) {
            ++this.settingsKeyGen[key];
            ++this.settingsHeardGen[key];
        }
        this.settingsConfirmed = { ...this.settingsConfirmed, ...settings };
        return { ...this.state.userSettings, ...settings };
    }

    // ── Coordinator consent approval (Settings → Coordinator; GET/PUT /coordinator `consent`) ──

    /**
     * GET /coordinator: the switch's value, and the Coordinator conversation. A journal without
     * `consent` leaves the switch hidden.
     */
    public async loadCoordinatorConsent(): Promise<void> {
        const api = this.api;
        if (!api) return;
        const epoch = this.coordinatorConsentEpoch;
        const consentReadGen = this.coordinatorConsentReadGen;
        const transferEpoch = this.coordinatorTransferEpoch;
        const transferReadGen = this.coordinatorTransferReadGen;
        const ownBoxEpoch = this.coordinatorOwnBoxEpoch;
        const ownBoxReadGen = this.coordinatorOwnBoxReadGen;
        const coordinatorEpoch = this.coordinatorEpoch;
        try {
            const raw = await api.coordinator();
            const enabled = parseCoordinatorConsent(raw);
            const transfers = parseCoordinatorTransferConsent(raw);
            const ownBox = parseCoordinatorOwnBoxTransfers(raw);
            // The same answer names the Coordinator conversation (Settings shows it above the switch).
            const id = coordinatorIdIn(raw);
            if (this.api === api && id !== undefined && this.coordinatorEpoch === coordinatorEpoch) {
                this.coordinatorStale = false;
                this.patch({ coordinatorConvoId: id });
            }
            if (this.api !== api) return;
            // A write since the GET was sent is newer than its answer; each switch is judged alone.
            if (
                this.coordinatorTransferEpoch === transferEpoch &&
                this.coordinatorTransferReadGen === transferReadGen &&
                this.coordinatorTransferPending === 0
            ) {
                this.coordinatorTransferConfirmed = transfers;
                this.patch({
                    coordinatorTransferConsent: { ...this.state.coordinatorTransferConsent, enabled: transfers },
                });
            }
            if (
                this.coordinatorOwnBoxEpoch === ownBoxEpoch &&
                this.coordinatorOwnBoxReadGen === ownBoxReadGen &&
                this.coordinatorOwnBoxPending === 0
            ) {
                this.coordinatorOwnBoxConfirmed = ownBox;
                this.patch({
                    coordinatorOwnBoxTransfers: { ...this.state.coordinatorOwnBoxTransfers, enabled: ownBox },
                });
            }
            if (
                this.coordinatorConsentEpoch !== epoch ||
                this.coordinatorConsentReadGen !== consentReadGen ||
                this.coordinatorConsentPending > 0
            ) {
                return;
            }
            this.coordinatorConsentConfirmed = enabled;
            this.patch({ coordinatorConsent: { ...this.state.coordinatorConsent, enabled } });
        } catch {
            // Keep what is shown: a blip must not take the switch away.
        }
    }

    /** Share this read between Coordinator Settings and the For you setup invitation. */
    public loadApprovalKeys(refresh = false): Promise<void> {
        const api = this.api;
        if (!api || this.loggingOut) return Promise.resolve();
        const pending = this.approvalKeysRead;
        if (pending && (!refresh || pending === this.approvalKeysScheduled)) return pending;

        // A return needs an answer from a read that starts after it. Share a scheduled read
        // with other callers and ignore any answer still on the wire from before the return.
        const read = (pending ?? Promise.resolve())
            .then(async () => {
                if (this.approvalKeysScheduled === read) this.approvalKeysScheduled = undefined;
                const seq = ++this.approvalKeysSeq;
                const stale = (): boolean =>
                    this.api !== api || this.approvalKeysRead !== read || this.approvalKeysSeq !== seq;
                for (let attempt = 0; attempt < 2 && !stale(); attempt += 1) {
                    try {
                        const raw = await api.approvalKeys();
                        if (stale()) return;
                        const lock = parseApprovalKeyLock(raw);
                        if (lock !== undefined) {
                            const { enabled, keys } = raw as { enabled?: unknown; keys: unknown[] };
                            // Coordinator accepts legacy rows. An invite needs affirmative evidence
                            // that every row is revoked, even when the lock parser found no live key.
                            const eligible =
                                enabled === true &&
                                !lock &&
                                keys.every(
                                    (key) =>
                                        key &&
                                        typeof key === "object" &&
                                        "key_id" in key &&
                                        typeof key.key_id === "string" &&
                                        key.key_id.length > 0 &&
                                        "revoked_at" in key &&
                                        Number.isFinite(key.revoked_at),
                                );
                            this.patch({ approvalKeyLock: lock, approvalSetupEligible: eligible });
                            this.applyPasskeyView(raw);
                            return;
                        }
                    } catch (error) {
                        if (stale()) return;
                        if (error instanceof JournalApiError && error.status === 404) {
                            this.patch({ approvalKeyLock: false, approvalSetupEligible: undefined });
                            return;
                        }
                    }
                    // A failed attempt invalidates the invite even if its retry is still pending.
                    this.patch({ approvalSetupEligible: undefined });
                }
                if (!stale()) {
                    this.patch({ approvalKeysError: "Couldn't check approval keys." });
                    // A read that failed while a phone or Mac approval is awaited is tried again.
                    this.watchPasskey();
                }
            })
            .finally(() => {
                if (this.approvalKeysRead === read) this.approvalKeysRead = undefined;
            });
        this.approvalKeysRead = this.approvalKeysScheduled = read;
        if (this.state.approvalKeysError) this.patch({ approvalKeysError: undefined });
        return read;
    }

    // ── Passkeys: this browser's own approval key ────────────────────────────────────────────
    // A passkey signs taps on questions that need the approval key, where the journal checks the
    // tap itself. It exists only once an approval key on a phone or Mac has approved it, and after
    // every new sign-in that key approves its use again. See passkeys.ts.

    private passkeyTimer?: number;
    // The account's name as the journal has it (statements must name it exactly), per session.
    private passkeyUser?: { api: JournalApi; name: Promise<string> };

    /** How often the key list is read again while a phone or Mac approval is awaited. */
    private static readonly PASSKEY_POLL_MS = 2500;

    /** Reads this browser's passkey out of a GET /approval-keys answer. */
    private applyPasskeyView(raw: unknown): void {
        const session = this.state.session;
        if (!session) return;
        const stored = readStoredPasskey(session);
        const view = readPasskeyView(raw, stored, session.deviceId);
        if (!view) return;
        if (view.gone) {
            writeStoredPasskey(session, undefined);
            this.patch({
                passkey: view,
                passkeyError:
                    view.gone === "expired"
                        ? "The request to add this browser's passkey ran out before it was approved. Add it again."
                        : "This browser's passkey was removed from your account.",
            });
        } else {
            // Enrolled now: the request it waited on is done with.
            if (stored?.requestId && view.phase !== "awaiting_enrol") {
                writeStoredPasskey(session, { keyId: stored.keyId, name: stored.name });
            }
            this.patch({ passkey: view });
        }
        this.watchPasskey();
    }

    /** While a phone or Mac has yet to approve, reads the key list again shortly. */
    private watchPasskey(): void {
        window.clearTimeout(this.passkeyTimer);
        this.passkeyTimer = undefined;
        const phase = this.state.passkey?.phase;
        if (!this.api || (phase !== "awaiting_enrol" && phase !== "awaiting_attach")) return;
        this.passkeyTimer = window.setTimeout(() => {
            this.passkeyTimer = undefined;
            void this.loadApprovalKeys();
        }, MatronJournalClient.PASSKEY_POLL_MS);
    }

    private passkeyUserName(api: JournalApi): Promise<string> {
        if (this.passkeyUser?.api !== api) {
            const name = api.me().then((me) => me.user.name);
            this.passkeyUser = { api, name };
            // A failed read is not kept: the next step asks again.
            name.catch(() => {
                if (this.passkeyUser?.name === name) this.passkeyUser = undefined;
            });
        }
        return this.passkeyUser.name;
    }

    /**
     * One signed `account` statement from this browser's passkey: a fresh nonce, the statement,
     * then the browser's passkey prompt. Throws when there is no usable passkey.
     */
    private async signPasskeyAccount(
        api: JournalApi,
        stored: StoredPasskey,
        subject: Record<string, string>,
    ): Promise<PasskeyApproval> {
        const journal = this.state.passkey?.journal;
        if (!journal) throw new Error("This server isn't set up for passkeys.");
        const user = await this.passkeyUserName(api);
        const { nonce } = await api.approvalNonce();
        const statement = accountStatement(
            { journal, user, keyId: stored.keyId, nonce, signedAt: Date.now() },
            subject,
        );
        return signWithPasskey(this.passkeyCredential(stored), statement);
    }

    /**
     * Which credential signs for this browser's passkey: the one the journal has on record for that
     * key, never one remembered here, so the assertion always comes from the key the statement names.
     */
    private passkeyCredential(stored: StoredPasskey): string {
        const key = this.state.passkey?.key;
        if (!key?.credentialId || key.keyId !== stored.keyId) {
            throw new Error("This server didn't say which passkey to use. Reload and try again.");
        }
        return key.credentialId;
    }

    /** Runs one passkey step from Settings or a prompt: busy while it runs, its failure in words. */
    private async passkeyStep(step: (api: JournalApi, session: Session) => Promise<void>): Promise<boolean> {
        const api = this.api;
        const session = this.state.session;
        if (!api || !session || this.state.passkeyBusy) return false;
        this.patch({ passkeyBusy: true, passkeyError: undefined });
        try {
            await step(api, session);
            if (this.api === api) this.patch({ passkeyBusy: false });
            return true;
        } catch (error) {
            if (this.api !== api) return false;
            const code = error instanceof JournalApiError ? error.code : undefined;
            this.patch({ passkeyBusy: false, passkeyError: passkeyFailureMessage(error) ?? errorMessage(error) });
            if (passkeyStateChanged(code, error instanceof JournalApiError ? error.body?.reason : undefined)) {
                void this.loadApprovalKeys();
            }
            return false;
        }
    }

    /**
     * Makes a passkey in this browser and asks the journal to enrol it. The journal only does so
     * once an approval key on a phone or Mac approves the request, so this ends in "waiting": the
     * key list is read again until the passkey appears. The relying-party id and origin sent are
     * this page's own; the journal refuses an origin it was not configured with.
     */
    public enrolPasskey(name: string): Promise<boolean> {
        return this.passkeyStep(async (api, session) => {
            const label = name.trim().slice(0, 40);
            if (!label) throw new Error("Give the passkey a name.");
            const view = this.state.passkey;
            if (!view?.offered) throw new Error("This server isn't set up for passkeys.");
            const made = await createPasskey(session.username, view.siteCredentials);
            const keyId = await keyIdOf(made.publicKey);
            const request = await api.requestPasskey({
                public_key: toBase64Url(made.publicKey),
                name: label,
                credential_id: toBase64Url(made.credentialId),
                rp_id: window.location.hostname,
                origin: window.location.origin,
                synced: made.backupEligible,
            });
            if (this.api !== api) return;
            writeStoredPasskey(session, { keyId, name: label, requestId: request.id });
            // The journal took the request: that is the state now, whether or not the read below
            // gets through. A read sent before the request existed would say the passkey is gone.
            this.setPasskeyPhase("awaiting_enrol", { keyId, name: label, fingerprint: fingerprintOf(keyId) });
            await this.loadApprovalKeys();
        });
    }

    /**
     * Uses a passkey the account already has for this site, held by an authenticator this browser
     * can reach: a synced passkey, or this browser's own after its storage was cleared. Nothing is
     * signed here; it is then set up on this sign-in like any other.
     */
    public usePasskey(keyId: string): void {
        const session = this.state.session;
        const found = this.state.passkey?.existing?.find((candidate) => candidate.keyId === keyId);
        if (!session || !found || this.state.passkeyBusy || readStoredPasskey(session)) return;
        writeStoredPasskey(session, { keyId, name: found.name });
        this.patch({ passkeyError: undefined });
        // Chosen: it shows as this browser's at once, to be set up on this sign-in. The read below
        // corrects that if the passkey is already here, or gone.
        this.setPasskeyPhase("needs_attach", found);
        void this.loadApprovalKeys();
    }

    /** What a step just changed, shown at once; the key list read after it confirms or corrects it. */
    private setPasskeyPhase(phase: PasskeyPhase, key?: NonNullable<PasskeyView["key"]>): void {
        const view = this.state.passkey;
        if (!view) return;
        this.approvalKeysSeq += 1; // newer than any read still in flight
        this.patch({ passkey: { ...view, phase, key, existing: undefined, gone: undefined } });
        this.watchPasskey();
    }

    /**
     * After a new sign-in: proves to the journal that the passkey is in this browser, which it must
     * do before it signs anything else. A sign-in the passkey has not been used on needs a phone
     * or Mac to approve the move as well; the key list is then read again until it has.
     */
    public attachPasskey(): Promise<boolean> {
        return this.passkeyStep(async (api, session) => {
            const stored = readStoredPasskey(session);
            const key = this.state.passkey?.key;
            if (!stored || !key || this.state.passkey?.phase !== "needs_attach") return;
            const approval = await this.signPasskeyAccount(api, stored, { op: "attach_key", key_id: stored.keyId });
            const answer = await api.attachApprovalKey(approval);
            if (this.api !== api) return;
            // The journal either moved the passkey here or asked a phone or Mac to approve the move.
            this.setPasskeyPhase(answer?.attach_request ? "awaiting_attach" : "ready", key);
            await this.loadApprovalKeys();
        });
    }

    /** Removes this browser's passkey from the account, signed by the passkey itself. */
    public removePasskey(): Promise<boolean> {
        return this.passkeyStep(async (api, session) => {
            const stored = readStoredPasskey(session);
            if (!stored || this.state.passkey?.phase !== "ready") return;
            const approval = await this.signPasskeyAccount(api, stored, { op: "revoke_key", key_id: stored.keyId });
            await api.revokeApprovalKey(stored.keyId, approval);
            if (this.api !== api) return;
            writeStoredPasskey(session, undefined);
            // Removed: no button may still offer it, whether or not the read below gets through.
            this.setPasskeyPhase("none");
            await this.loadApprovalKeys();
        });
    }

    /**
     * Drops what this browser remembers of a passkey it cannot use: one still waiting for its first
     * approval, or one not set up on this sign-in. Nothing is sent: a passkey that was enrolled
     * stays on the account until it is removed on a phone or Mac.
     */
    public forgetPasskey(): void {
        const session = this.state.session;
        if (!session || this.state.passkeyBusy) return;
        writeStoredPasskey(session, undefined);
        this.approvalKeysSeq += 1;
        this.patch({
            passkeyError: undefined,
            ...(this.state.passkey ? { passkey: { ...this.state.passkey, phase: "none", key: undefined } } : {}),
        });
        this.watchPasskey();
        void this.loadApprovalKeys();
    }

    /**
     * A tap on one of an item's buttons, or on a follow-up question's. Where the tap needs the
     * approval key and this browser's passkey may answer it, the passkey signs it first: over the
     * question as it is shown here, so a question that changed since is refused, never signed
     * unread. Every other tap is sent as it always was. With a `signal` the caller shows the
     * failure, so it is thrown.
     */
    public async tapItem(
        target: TapTarget,
        idempotencyKey: string,
        signal?: AbortSignal,
        offClock: OffClock = (prompt) => prompt(),
    ): Promise<boolean> {
        const { item, comment, label } = target;
        const write: TrackerCommentWrite = comment
            ? { action: label, reply_to: comment.id }
            : answerTo(item.consent, label);
        const api = this.api;
        const session = this.state.session;
        const stored = session ? readStoredPasskey(session) : undefined;
        if (!api || !stored || !passkeyAnswers(this.state, target)) {
            return signal
                ? this.commentItem(item.num, write, idempotencyKey, signal)
                : this.commentItem(item.num, write, idempotencyKey);
        }
        if (this.state.passkeyBusy) return false;
        let approval: PasskeyApproval;
        this.patch({ passkeyBusy: true });
        try {
            const journal = this.state.passkey?.journal;
            if (!journal) throw new Error("This server isn't set up for passkeys.");
            const sign = async (): Promise<PasskeyApproval> => {
                const user = await this.passkeyUserName(api);
                signal?.throwIfAborted();
                const { nonce } = await api.approvalNonce(signal);
                const statement = await tapStatement(
                    { journal, user, keyId: stored.keyId, nonce, signedAt: Date.now() },
                    target,
                );
                return offClock(() => signWithPasskey(this.passkeyCredential(stored), statement, signal));
            };
            approval = await (signal ? Promise.race([sign(), abortPromise(signal)]) : sign());
        } catch (error) {
            if (this.api === api) {
                if (signal?.aborted) this.passkeyUser = undefined;
                this.patch({
                    passkeyBusy: false,
                    ...(!signal && { trackerError: passkeyFailureMessage(error) ?? errorMessage(error) }),
                });
            }
            if (signal) throw error;
            return false;
        }
        if (this.api !== api) return false;
        this.patch({ passkeyBusy: false });
        const outcome = await this.postTrackerComment(
            item.num,
            { ...write, approval },
            idempotencyKey,
            (error) => {
                const reason = this.passkeyTapFailure(error, item);
                if (signal) throw error;
                return reason;
            },
            signal,
        );
        if (!outcome.ok && outcome.reason !== undefined) this.patch({ trackerError: outcome.reason });
        return outcome.ok;
    }

    /** Why the journal refused a passkey's tap, and what that changes here. */
    private passkeyTapFailure(error: unknown, item: Pick<TrackerItem, "id" | "num">): string {
        const code = error instanceof JournalApiError ? error.code : undefined;
        const reason = error instanceof JournalApiError ? error.body?.reason : undefined;
        if (code === "key_kind_not_allowed") {
            // A policy refusal: this item is one a passkey cannot answer. Its buttons say so from now on.
            this.patch({ passkeyRefusedItems: new Set([...(this.state.passkeyRefusedItems ?? []), item.id]) });
        }
        if (passkeyStateChanged(code, reason)) void this.loadApprovalKeys();
        // The words changed under the tap: show the question as it is now.
        if (code === "approval_invalid" && reason === "mismatch" && this.isSelectedTrackerItem(item.num)) {
            void this.loadItem(item.num);
        }
        return passkeyFailureMessage(error) ?? commentFailureMessage(error);
    }

    /**
     * A Coordinator write the journal refused for want of a signed approval. `approval_required`
     * means the account has a live key: the rows lock, and their note replaces the error. An
     * `approval_invalid` only says the statement failed, so the key state is read again.
     * True when the refusal locked the rows.
     */
    private lockOnApprovalRefusal(error: unknown): boolean {
        const code = error instanceof JournalApiError ? error.code : undefined;
        if (code === "approval_required") {
            this.approvalKeysRead = undefined;
            this.patch({ approvalKeyLock: true, approvalKeysError: undefined, approvalSetupEligible: false });
            return true;
        }
        if (code === "approval_invalid") {
            this.approvalKeysRead = undefined;
            void this.loadApprovalKeys();
        }
        return false;
    }

    /**
     * PUT /coordinator {consent}. The switch moves at once; a failed write puts it back to the
     * journal's last known value and says why. Writes go one at a time, in tap order, so the
     * journal ends on the last tap, and only the latest write's answer moves the switch.
     *
     * `force` sends the value even when the switch already shows it: after a failed save the
     * journal may hold something else than what is shown.
     */
    public setCoordinatorConsent(enabled: boolean, force = false): Promise<void> {
        const api = this.api;
        const current = this.state.coordinatorConsent?.enabled;
        if (!api || current === undefined || (current === enabled && !force)) return Promise.resolve();
        const epoch = ++this.coordinatorConsentEpoch;
        this.patch({ coordinatorConsent: { enabled, error: undefined } });
        this.coordinatorConsentPending += 1;
        let saved = false;
        const gen = this.sessionGen;
        const write = this.coordinatorConsentWrite.then(async () => {
            try {
                const answer = await this.sendApprovalSwitch(
                    api,
                    gen,
                    enabled,
                    (signal) =>
                        signal ? api.putCoordinatorConsent(enabled, signal) : api.putCoordinatorConsent(enabled),
                    "coordinator",
                );
                if (answer === undefined) return;
                const stored = parseCoordinatorConsent(answer) ?? enabled;
                saved = true;
                if (this.api !== api) return;
                this.coordinatorConsentConfirmed = stored;
                if (this.coordinatorConsentEpoch === epoch) this.patch({ coordinatorConsent: { enabled: stored } });
            } catch (error) {
                if (this.api !== api) return;
                // An approval refusal locks the rows, whose note says where to make the change.
                const locked = this.lockOnApprovalRefusal(error);
                if (this.coordinatorConsentEpoch !== epoch) return;
                this.patch({
                    coordinatorConsent: {
                        enabled: this.coordinatorConsentConfirmed,
                        error: locked ? undefined : errorMessage(error),
                    },
                });
            } finally {
                if (this.api === api) {
                    this.coordinatorConsentPending = Math.max(0, this.coordinatorConsentPending - 1);
                    this.coordinatorConsentReadGen += 1;
                }
            }
        });
        this.coordinatorConsentWrite = write;
        this.trackApprovalSwitchSave(
            "consent",
            !enabled,
            write.then(() => saved),
        );
        return write;
    }

    /**
     * PUT /coordinator {transfer_consent}: the same rules as setCoordinatorConsent, on its own
     * epoch and queue. Always a request of its own, never combined with `consent`.
     */
    public setCoordinatorTransferConsent(enabled: boolean, force = false): Promise<void> {
        const api = this.api;
        const current = this.state.coordinatorTransferConsent?.enabled;
        if (!api || current === undefined || (current === enabled && !force)) return Promise.resolve();
        const epoch = ++this.coordinatorTransferEpoch;
        this.patch({ coordinatorTransferConsent: { enabled, error: undefined } });
        this.coordinatorTransferPending += 1;
        let saved = false;
        const gen = this.sessionGen;
        const write = this.coordinatorTransferWrite.then(async () => {
            try {
                const answer = await this.sendApprovalSwitch(
                    api,
                    gen,
                    enabled,
                    (signal) =>
                        signal
                            ? api.putCoordinatorTransferConsent(enabled, signal)
                            : api.putCoordinatorTransferConsent(enabled),
                    "coordinator",
                );
                if (answer === undefined) return;
                const stored = parseCoordinatorTransferConsent(answer) ?? enabled;
                saved = true;
                if (this.api !== api) return;
                this.coordinatorTransferConfirmed = stored;
                if (this.coordinatorTransferEpoch === epoch) {
                    this.patch({ coordinatorTransferConsent: { enabled: stored } });
                }
            } catch (error) {
                if (this.api !== api) return;
                const locked = this.lockOnApprovalRefusal(error);
                if (this.coordinatorTransferEpoch !== epoch) return;
                this.patch({
                    coordinatorTransferConsent: {
                        enabled: this.coordinatorTransferConfirmed,
                        error: locked ? undefined : errorMessage(error),
                    },
                });
            } finally {
                if (this.api === api) {
                    this.coordinatorTransferPending = Math.max(0, this.coordinatorTransferPending - 1);
                    this.coordinatorTransferReadGen += 1;
                }
            }
        });
        this.coordinatorTransferWrite = write;
        this.trackApprovalSwitchSave(
            "transfers",
            !enabled,
            write.then(() => saved),
        );
        return write;
    }

    /**
     * PUT /coordinator {own_box_transfers}: the same rules as setCoordinatorTransferConsent, on its
     * own epoch and queue. Always a request of its own.
     */
    public setCoordinatorOwnBoxTransfers(enabled: boolean): Promise<void> {
        const api = this.api;
        const current = this.state.coordinatorOwnBoxTransfers?.enabled;
        if (!api || current === undefined || current === enabled) return Promise.resolve();
        const epoch = ++this.coordinatorOwnBoxEpoch;
        this.patch({ coordinatorOwnBoxTransfers: { enabled, error: undefined } });
        this.coordinatorOwnBoxPending += 1;
        const write = this.coordinatorOwnBoxWrite.then(async () => {
            try {
                if (this.api !== api) return;
                const stored =
                    parseCoordinatorOwnBoxTransfers(await api.putCoordinatorOwnBoxTransfers(enabled)) ?? enabled;
                if (this.api !== api) return;
                this.coordinatorOwnBoxConfirmed = stored;
                if (this.coordinatorOwnBoxEpoch === epoch) {
                    this.patch({ coordinatorOwnBoxTransfers: { enabled: stored } });
                }
            } catch (error) {
                if (this.api !== api) return;
                const locked = this.lockOnApprovalRefusal(error);
                if (this.coordinatorOwnBoxEpoch !== epoch) return;
                this.patch({
                    coordinatorOwnBoxTransfers: {
                        enabled: this.coordinatorOwnBoxConfirmed,
                        error: locked ? undefined : errorMessage(error),
                    },
                });
            } finally {
                if (this.api === api) {
                    this.coordinatorOwnBoxPending = Math.max(0, this.coordinatorOwnBoxPending - 1);
                    this.coordinatorOwnBoxReadGen += 1;
                }
            }
        });
        this.coordinatorOwnBoxWrite = write;
        return write;
    }

    // ── The Coordinator conversation (rail entry, Settings → Coordinator; /coordinator `convo_id`) ──

    /**
     * GET /coordinator: the user's Coordinator conversation, asked fresh each time. The one lookup
     * for anything that opens the Coordinator (the rail entry, a keyboard shortcut): call it and
     * pass a non-null answer to `selectConversation(id, { suppressNotFound: true })`, or use
     * `openCoordinator()`, rather than reading `/coordinator` again.
     *
     * Resolves to the journal's answer (null = no Coordinator), which also updates
     * `coordinatorConvoId`; when a hello, write or marker landed while the read was in flight, that
     * newer value instead. A failed read falls back to the last known value, so an offline click
     * still opens it. Null for a signed-out client, or a failed read with nothing known.
     */
    public async coordinatorConversationId(): Promise<string | null> {
        const api = this.api;
        if (!api) return null;
        // A `coordinator` marker only says the value changed: an answer it overtook is asked again
        // (a few times at most), while a hello or write already put the newer value in state.
        for (let attempt = 0; attempt < 3; attempt += 1) {
            const epoch = this.coordinatorEpoch;
            let raw: unknown;
            try {
                raw = await api.coordinator();
            } catch {
                return this.api === api ? (this.state.coordinatorConvoId ?? null) : null;
            }
            if (this.api !== api) return null;
            if (this.coordinatorEpoch === epoch) {
                const id = coordinatorIdIn(raw);
                if (id !== undefined) {
                    this.coordinatorStale = false;
                    this.patch({ coordinatorConvoId: id });
                }
                return id ?? null;
            }
            if (!this.coordinatorStale) return this.state.coordinatorConvoId ?? null;
        }
        return this.state.coordinatorConvoId ?? null;
    }

    /**
     * The rail's Coordinator entry: opens the Coordinator conversation (`coordinatorConversationId`
     * semantics: the journal first, the last known value when the read fails). Resolves false
     * when there is none, so the caller can offer the chooser.
     */
    public async openCoordinator(): Promise<boolean> {
        this.cancelLinkedNumber();
        const id = await this.coordinatorConversationId();
        if (!id) return false;
        this.closeTrackerView();
        void this.selectConversation(id, { suppressNotFound: true });
        return true;
    }

    /**
     * PUT /coordinator {convo_id}: the user's pick, or null to clear. The journal first; the value
     * shown follows its answer, so a failed write changes nothing. Resolves to the message to
     * show, or undefined on success.
     */
    public async setCoordinator(convoId: string | null): Promise<string | undefined> {
        const api = this.api;
        if (!api) return "Not signed in.";
        try {
            const raw = await api.putCoordinator(convoId);
            if (this.api !== api) return undefined;
            this.coordinatorEpoch += 1;
            this.coordinatorStale = false;
            this.patch({ coordinatorConvoId: coordinatorIdIn(raw) ?? convoId });
            return undefined;
        } catch (error) {
            if (error instanceof JournalApiError && error.status === 404) {
                return "That conversation can't be the Coordinator: it no longer exists, or it isn't yours.";
            }
            if (this.api === api && this.lockOnApprovalRefusal(error)) return COORDINATOR_LOCKED;
            return `Couldn't change the Coordinator: ${errorMessage(error)}`;
        }
    }

    public async coordinatorRequests(...args: Parameters<JournalApi["coordinatorRequests"]>) {
        if (!this.api) throw new Error("Not signed in.");
        return this.api.coordinatorRequests(...args);
    }

    public async coordinatorAnswers(...args: Parameters<JournalApi["coordinatorAnswers"]>) {
        if (!this.api) throw new Error("Not signed in.");
        return this.api.coordinatorAnswers(...args);
    }

    // hello_ok's `coordinator_convo_id` is the journal's word on connect; it supersedes any GET in
    // flight. An older journal leaves the key out, and a GET asks instead.
    private applyHelloCoordinator(hello: JournalControlFrame): void {
        const id =
            "coordinator_convo_id" in hello ? coordinatorIdIn({ convo_id: hello.coordinator_convo_id }) : undefined;
        if (id === undefined) {
            void this.coordinatorConversationId();
            return;
        }
        this.coordinatorEpoch += 1;
        this.coordinatorStale = false;
        this.patch({ coordinatorConvoId: id });
    }

    // `coordinator` events (assigned / released) and `routine` markers are pure invalidation: the
    // journal's answer is refetched, so a reconnect's replayed backlog can never leave an old value.
    private handleCoordinatorMarker(event: JournalEvent): void {
        if (event.type === "coordinator") {
            this.coordinatorEpoch += 1;
            this.coordinatorStale = true;
            if (this.coordinatorRefetchTimer !== undefined) return;
            this.coordinatorRefetchTimer = window.setTimeout(() => {
                this.coordinatorRefetchTimer = undefined;
                void this.coordinatorConversationId();
            }, MARKER_REFETCH_DELAY_MS);
            return;
        }
        if (event.type === "routine" && this.routinesViewers > 0) this.scheduleRoutinesRefetch();
    }

    // ── Coordinator routines (Settings → Coordinator → Routines; journal /routines) ──

    /**
     * The Routines sheet is showing: load now, and follow `routine` markers and reconnects until
     * the returned function is called. Nothing loads before, so an older journal's 404 stays on
     * that sheet.
     */
    public watchRoutines(): () => void {
        this.routinesViewers += 1;
        void this.loadRoutines();
        let stopped = false;
        return () => {
            if (stopped) return;
            stopped = true;
            this.routinesViewers = Math.max(0, this.routinesViewers - 1);
            if (this.routinesViewers === 0 && this.routinesRefetchTimer !== undefined) {
                window.clearTimeout(this.routinesRefetchTimer);
                this.routinesRefetchTimer = undefined;
            }
        };
    }

    /** GET /routines. A 404 marks the journal as without routines; a failure keeps the list. */
    public async loadRoutines(): Promise<void> {
        const api = this.api;
        if (!api) return;
        const gen = ++this.routinesGen;
        this.patchRoutines({ loading: true });
        try {
            // The GET goes out at once; the generation check below covers a write landing meanwhile.
            const [{ parseRoutineList }, raw] = await Promise.all([routineRules(), api.routines()]);
            const list = parseRoutineList(raw);
            if (this.api !== api || this.routinesGen !== gen) return;
            if (!list) {
                this.patchRoutines({ loading: false, error: "The journal sent a malformed routines list." });
                return;
            }
            this.patchRoutines({ list, loading: false, unsupported: false, error: undefined });
        } catch (error) {
            if (this.api !== api || this.routinesGen !== gen) return;
            if (error instanceof JournalApiError && error.status === 404) {
                this.patchRoutines({ loading: false, unsupported: true, error: undefined });
                return;
            }
            this.patchRoutines({ loading: false, error: errorMessage(error) });
        }
    }

    /** Pause (false) or resume (true). Resolves to the message to show, or undefined. */
    public async setRoutineEnabled(id: string, enabled: boolean): Promise<string | undefined> {
        const rules = await loadRoutineRules();
        if (typeof rules === "string") return rules;
        const api = this.api;
        if (!api || this.state.routines?.busyIds?.has(id)) return undefined;
        this.markRoutineBusy(id, true);
        try {
            const raw = await api.patchRoutine(id, { enabled });
            if (this.api !== api) return undefined;
            this.replaceRoutine(rules, routineIn(rules, raw));
            return undefined;
        } catch (error) {
            if (this.api !== api) return undefined;
            if (error instanceof JournalApiError && error.status === 404) void this.loadRoutines();
            return routineFailure(rules, error, false);
        } finally {
            if (this.api === api) this.markRoutineBusy(id, false);
        }
    }

    /**
     * POST /routines/:key/run: fires the routine now. Its outcome lands later as a `fired` marker,
     * which refetches the list. Resolves to null once the journal took it, otherwise the reason.
     */
    public async runRoutine(id: string): Promise<string | null> {
        const rules = await loadRoutineRules();
        if (typeof rules === "string") return rules;
        const api = this.api;
        if (!api || this.state.routines?.busyIds?.has(id)) return null;
        this.markRoutineBusy(id, true);
        try {
            const message = rules.routineRunMessage(await api.runRoutine(id));
            return this.api === api ? message : null;
        } catch (error) {
            return this.api === api ? routineFailure(rules, error, false) : null;
        } finally {
            if (this.api === api) this.markRoutineBusy(id, false);
        }
    }

    /**
     * Creates (`existingId` undefined) or edits a routine. The journal's rules are checked first,
     * and a new routine's name must not already be in the list. Resolves to the message to show,
     * or undefined on success.
     */
    public async saveRoutine(
        existingId: string | undefined,
        name: string,
        draft: RoutineDraft,
    ): Promise<string | undefined> {
        const rules = await loadRoutineRules();
        if (typeof rules === "string") return rules;
        const api = this.api;
        if (!api) return "Not signed in.";
        const isNew = existingId === undefined;
        if (isNew && !this.state.routines?.list) await this.loadRoutines();
        const { routineErrorMessage, routineFormError, routineRequestBody, RoutineRules, ROUTINES_UNSUPPORTED } = rules;
        const routines = this.state.routines;
        const storedZone = routines?.list?.find((routine) => routine.id === existingId)?.tz;
        const problem = routineFormError(name, draft, this.state.userSettings?.time_zone, storedZone);
        if (problem) return problem;
        if (isNew) {
            if (!routines?.list) {
                return routines?.unsupported
                    ? ROUTINES_UNSUPPORTED
                    : "Routines haven't loaded yet, so this name can't be checked. Try again in a moment.";
            }
            if (routines.list.some((routine) => routine.name === name)) {
                return `A routine named "${name}" already exists. Open it from the list to change it.`;
            }
            if (routines.list.length >= RoutineRules.maxRoutines)
                return routineErrorMessage(409, { blocked_by: "cap" }, true)!;
        }
        const body = routineRequestBody(draft);
        try {
            const raw = isNew
                ? await api.createRoutine({ ...body, name, tz: draft.tz })
                : await api.patchRoutine(existingId, body);
            if (this.api !== api) return undefined;
            this.replaceRoutine(rules, routineIn(rules, raw));
            return undefined;
        } catch (error) {
            if (this.api !== api) return undefined;
            // An edit of a routine deleted elsewhere: drop it from the list, as a pause does.
            if (!isNew && error instanceof JournalApiError && error.status === 404) void this.loadRoutines();
            return routineFailure(rules, error, isNew);
        }
    }

    /** DELETE /routines/:key. A routine already gone counts as deleted. */
    public async deleteRoutine(id: string): Promise<string | undefined> {
        const rules = await loadRoutineRules();
        if (typeof rules === "string") return rules;
        const api = this.api;
        if (!api) return "Not signed in.";
        try {
            await api.deleteRoutine(id);
        } catch (error) {
            if (!(error instanceof JournalApiError && error.status === 404)) return routineFailure(rules, error, false);
        }
        if (this.api !== api) return undefined;
        // Any load in flight was asked before the delete: its answer may still have the routine.
        this.routinesGen += 1;
        const list = this.state.routines?.list?.filter((routine) => routine.id !== id);
        this.patchRoutines({ loading: false, ...(list ? { list } : {}) });
        return undefined;
    }

    private patchRoutines(update: Partial<RoutinesState>): void {
        this.patch({ routines: { ...this.state.routines, ...update } });
    }

    private markRoutineBusy(id: string, busy: boolean): void {
        const busyIds = new Set(this.state.routines?.busyIds ?? []);
        if (busy) busyIds.add(id);
        else busyIds.delete(id);
        this.patchRoutines({ busyIds });
    }

    // One routine's fresh copy goes into the list at once, before the marker's refetch lands. Any
    // load already in flight was asked before this write, so its answer is dropped.
    private replaceRoutine(rules: RoutineRulesModule, routine: Routine | null): void {
        if (!routine) {
            void this.loadRoutines();
            return;
        }
        this.routinesGen += 1;
        const others = (this.state.routines?.list ?? []).filter((row) => row.id !== routine.id);
        this.patchRoutines({ list: rules.sortRoutines([...others, routine]), loading: false });
    }

    private scheduleRoutinesRefetch(): void {
        if (this.routinesRefetchTimer !== undefined) return;
        this.routinesRefetchTimer = window.setTimeout(() => {
            this.routinesRefetchTimer = undefined;
            if (this.routinesViewers > 0) void this.loadRoutines();
        }, MARKER_REFETCH_DELAY_MS);
    }

    // A settings frame (or hello_ok) is the journal's word on the current value; it supersedes any
    // GET still in flight.
    private applySettingsFrame(raw: unknown): void {
        const settings = parseUserSettings(raw);
        if (!settings) return;
        ++this.settingsGen;
        this.patch({ userSettings: this.mergedSettings(settings), userSettingsError: undefined });
    }

    public async loadBriefing(opts: { keepRefreshError?: boolean } = {}): Promise<void> {
        const api = this.api;
        if (!api) return;
        const gen = ++this.briefingGen;
        this.patchBriefing({ loading: true });
        try {
            const latest = sanitizeBriefingLatest(await api.latestBriefing());
            if (this.api !== api || this.briefingGen !== gen) return;
            this.setBriefingLatest(latest, {
                loading: false,
                unsupported: false,
                error: undefined,
                ...(opts.keepRefreshError ? {} : { refreshError: undefined }),
            });
        } catch (error) {
            if (this.api !== api || this.briefingGen !== gen) return;
            if (error instanceof JournalApiError && error.status === 404) {
                this.patchBriefing({ loading: false, unsupported: true, error: undefined });
                return;
            }
            this.patchBriefing({ loading: false, error: errorMessage(error) });
        }
    }

    /**
     * POST /briefings/refresh — ask the Coordinator for a new briefing. Resolves true when the
     * journal took the ask (202). A 429 records `retryAt` (the card says "Try again in N min"); a
     * 409 (no Coordinator) and a 503 (busy) record a message; a 409 also refetches, so a
     * Coordinator that went away hides the card.
     */
    public async requestBriefingRefresh(): Promise<boolean> {
        const api = this.api;
        if (!api || this.state.briefing?.requesting) return false;
        this.patchBriefing({ requesting: true, refreshError: undefined, retryAt: undefined });
        try {
            const latest = sanitizeBriefingLatest(await api.refreshBriefing());
            if (this.api !== api) return false;
            // The 202 body is the freshest view: supersede any load still in flight.
            this.briefingGen += 1;
            this.setBriefingLatest(latest, { requesting: false, loading: false, error: undefined });
            return true;
        } catch (error) {
            if (this.api !== api) return false;
            if (error instanceof JournalApiError && error.status === 429) {
                const retryAt = asNumber(error.body?.retry_at, 0);
                this.patchBriefing({
                    requesting: false,
                    retryAt: retryAt > 0 ? retryAt : Date.now() + 60_000,
                });
                return false;
            }
            if (error instanceof JournalApiError && error.status === 409) {
                this.patchBriefing({ requesting: false, refreshError: "There's no Coordinator to ask." });
                void this.loadBriefing({ keepRefreshError: true });
                return false;
            }
            if (error instanceof JournalApiError && error.status === 503) {
                this.patchBriefing({
                    requesting: false,
                    refreshError: "The Coordinator is busy. Try again in a moment.",
                });
                return false;
            }
            this.patchBriefing({
                requesting: false,
                refreshError: `Couldn't ask for a briefing: ${errorMessage(error)}`,
            });
            return false;
        }
    }

    private patchBriefing(update: Partial<BriefingState>): void {
        this.patch({ briefing: { loading: false, unsupported: false, ...this.state.briefing, ...update } });
    }

    private setBriefingLatest(latest: BriefingLatest, update: Partial<BriefingState>): void {
        this.patchBriefing({ ...update, latest });
        this.scheduleBriefingExpiry(latest);
    }

    // A pending refresh turns timed_out at expires_at without any frame: refetch just after it so
    // the card stops saying "Refreshing…" and offers to try again.
    private scheduleBriefingExpiry(latest: BriefingLatest): void {
        window.clearTimeout(this.briefingExpiryTimer);
        this.briefingExpiryTimer = undefined;
        const expiresAt = latest.refresh?.state === "pending" ? latest.refresh.expires_at : undefined;
        if (expiresAt === undefined) return;
        const delay = Math.min(Math.max(0, expiresAt - Date.now()) + 1_000, 2_147_000_000);
        this.briefingExpiryTimer = window.setTimeout(() => {
            this.briefingExpiryTimer = undefined;
            if (this.state.trackerView?.open && this.state.briefing && !this.state.briefing.unsupported) {
                void this.loadBriefing();
            }
        }, delay);
    }

    // The live `briefing` frame (published / refreshing / refresh_failed) is pure invalidation, as
    // is a reconnect (nothing replays the frame). Only a loaded card on an open pane refetches; a
    // closed pane reloads when the Projects tab opens again.
    private refetchBriefingIfShown(): void {
        const briefing = this.state.briefing;
        if (!this.state.trackerView?.open || !briefing || briefing.unsupported) return;
        void this.loadBriefing();
    }

    // ── New-chat defaults (Settings → New chats; journal GET/PUT /defaults) ──────────────────

    /**
     * A view starts showing the defaults: load them now, and refetch on every reconnect until the
     * returned release is called (a `defaults` frame missed while offline is never replayed).
     */
    public showDefaults(): () => void {
        this.defaultsViewers += 1;
        void this.loadDefaults();
        let released = false;
        return () => {
            if (released) return;
            released = true;
            this.defaultsViewers -= 1;
        };
    }

    // GET /defaults. A 404 means the journal predates per-user defaults: the group says so and
    // shows no controls. A failed load keeps whatever value was already loaded. The answer is
    // dropped when a newer GET, frame or PUT response landed after it was sent.
    public async loadDefaults(): Promise<void> {
        const api = this.api;
        if (!api) return;
        const seq = ++this.defaultsSeq;
        this.patchDefaults({ loading: true });
        try {
            const value = await api.defaults();
            if (this.api !== api || this.defaultsSeq !== seq) return;
            this.defaultsServer = value;
            this.defaultsErrorKey = undefined;
            this.showDefaultsValue({ loading: false, unsupported: false, error: undefined });
        } catch (error) {
            if (this.api !== api || this.defaultsSeq !== seq) return;
            if (error instanceof JournalApiError && error.status === 404) {
                this.patchDefaults({ loading: false, unsupported: true, error: undefined });
                return;
            }
            this.defaultsErrorKey = undefined;
            this.patchDefaults({ loading: false, error: `Couldn't load the defaults: ${errorMessage(error)}` });
        }
    }

    /**
     * PUT /defaults for one key, optimistically: the new value shows at once and, if the journal
     * refuses or can't be reached, goes back to the journal's latest value with an error.
     * null = "Box default". Resolves true when the key's last PUT stored it.
     */
    public setDefault(key: UserDefaultKey, value: string | null): Promise<boolean> {
        const api = this.api;
        if (!api || !this.defaultsServer) return Promise.resolve(false);
        if (this.state.defaults?.value?.[key] === value) return Promise.resolve(true);
        this.defaultsPending.set(key, value);
        this.defaultsErrorKey = undefined;
        this.showDefaultsValue({ error: undefined });
        const saving = this.defaultsSaving.get(key);
        if (saving) return saving;
        // Only this loop's own entry is removed: after a sign-out a new session may own the key.
        const run: Promise<boolean> = this.saveDefaultPicks(api, key).finally(() => {
            if (this.defaultsSaving.get(key) === run) this.defaultsSaving.delete(key);
        });
        this.defaultsSaving.set(key, run);
        return run;
    }

    // One key's PUT loop: send the desired value, apply the answer, and go round again while a
    // newer pick is waiting. Resolves with the outcome of the last PUT.
    private async saveDefaultPicks(api: JournalApi, key: UserDefaultKey): Promise<boolean> {
        let saved = false;
        while (this.api === api && this.defaultsPending.has(key)) {
            const value = this.defaultsPending.get(key)!;
            try {
                const stored = await api.putDefaults({ [key]: value });
                if (this.api !== api) return false;
                // The response's own key (in the journal's spelling: trimmed, lowercased) always
                // applies; its other key is never newer than a frame already applied, so it is left.
                this.defaultsSeq += 1;
                this.defaultsServer = { ...this.defaultsServer!, [key]: stored[key] };
                if (this.defaultsPending.get(key) === value) this.defaultsPending.delete(key);
                const clearError = this.defaultsErrorKey === key;
                if (clearError) this.defaultsErrorKey = undefined;
                this.showDefaultsValue(clearError ? { error: undefined } : {});
                saved = true;
            } catch (error) {
                if (this.api !== api) return false;
                // Drop the failed pick; a newer one waiting for this key is sent next.
                if (this.defaultsPending.get(key) === value) this.defaultsPending.delete(key);
                const label = key === "default_model" ? "default model" : "default effort";
                this.defaultsErrorKey = key;
                this.showDefaultsValue({ error: `Couldn't save the ${label}: ${errorMessage(error)}` });
                saved = false;
            }
        }
        return saved;
    }

    // The live `defaults` frame carries the full new state (a change from any device or agent,
    // including the echo of this client's own save). It replaces the journal's value; picks still
    // in flight stay on top until their own PUT answers.
    private handleDefaultsFrame(frame: unknown): void {
        const value = parseUserDefaults(frame);
        if (!value) return;
        this.defaultsSeq += 1;
        this.defaultsServer = value;
        this.defaultsErrorKey = undefined;
        this.showDefaultsValue({ loading: false, unsupported: false, error: undefined });
    }

    private showDefaultsValue(update: Partial<DefaultsState>): void {
        const value = { ...this.defaultsServer! };
        for (const [key, pick] of this.defaultsPending) value[key] = pick;
        this.patchDefaults({ ...update, value });
    }

    private patchDefaults(update: Partial<DefaultsState>): void {
        this.patch({ defaults: { loading: false, unsupported: false, ...this.state.defaults, ...update } });
    }

    // ── Device admin (Settings → Devices). Pull-based, as on the Mac: the screen re-fetches the
    // roster after every change; only the agent roster (session tags) is pushed, by `device_meta`.

    private deviceAdminApi(): JournalApi {
        if (!this.api) throw new JournalApiError("Not signed in.", 401, "unauthenticated");
        return this.api;
    }

    // ── Settings → Security (journal /2fa) ──────────────────────────────────────────────────

    public twoFactorStatus(): Promise<TwoFactorStatus> {
        return this.deviceAdminApi().twoFactorStatus();
    }

    public twoFactorSetup(password: string, code?: string): Promise<TwoFactorSetup> {
        return this.deviceAdminApi().twoFactorSetup(password, code);
    }

    public twoFactorEnable(
        code: string,
        signOutOthers: boolean,
    ): Promise<{ recovery_codes: string[]; signed_out: number }> {
        return this.deviceAdminApi().twoFactorEnable(code.trim(), signOutOthers);
    }

    public twoFactorDisable(password: string, code: string): Promise<void> {
        return this.deviceAdminApi().twoFactorDisable(password, code.trim());
    }

    public twoFactorRecoveryCodes(password: string, code: string): Promise<{ recovery_codes: string[] }> {
        return this.deviceAdminApi().twoFactorRecoveryCodes(password, code.trim());
    }

    public twoFactorPolicy(required: boolean): Promise<{ required: boolean }> {
        return this.deviceAdminApi().twoFactorPolicy(required);
    }

    /**
     * Change this account's password (POST /password). This device stays signed in either way: a
     * 401 here is a wrong current password, not an expired session, so it is only ever thrown back
     * to the form and never taken as a reason to sign out.
     */
    public changePassword(
        oldPassword: string,
        newPassword: string,
        signOutOthers: boolean,
    ): Promise<{ signed_out: number }> {
        return this.deviceAdminApi().changePassword(oldPassword, newPassword, signOutOthers);
    }

    /** Settings → Security → Email address (GET /account/email). */
    public async accountEmail(): Promise<AccountEmail> {
        return this.deviceAdminApi().accountEmail();
    }

    /**
     * Set or (null) remove this account's address. Like changePassword, a 401 here is a wrong
     * current password and is only ever thrown back to the form, never taken as a sign-out.
     */
    public async setAccountEmail(password: string, email: string | null): Promise<{ email: string | null }> {
        return this.deviceAdminApi().setAccountEmail(password, email === null ? null : email.trim());
    }

    /** Settings → Users (admins): every account with its address. */
    public async listUsers(): Promise<JournalUser[]> {
        return this.deviceAdminApi().listUsers();
    }

    public async setUserEmail(userId: number, email: string | null): Promise<JournalUser | undefined> {
        return this.deviceAdminApi().setUserEmail(userId, email === null ? null : email.trim());
    }

    /** Whether this account is a journal admin (GET /me). */
    public async isAdmin(): Promise<boolean> {
        return (await this.deviceAdminApi().me()).user.is_admin === true;
    }

    /** GET /devices: every device on the account, this one included. */
    public async listDevices(): Promise<DeviceDTO[]> {
        return (await this.readDevices(this.deviceAdminApi())).devices;
    }

    private async readDevices(api: JournalApi): Promise<DevicesResponse> {
        // JournalApi shares the underlying GET between callers. Use its first caller's clock.
        const read = (this.devicesRead ??= { sentAt: this.boxAvatarClock });
        const gen = this.sessionGen;
        try {
            const result = await api.devices();
            if (this.api === api && this.sessionGen === gen) {
                this.rememberBoxAvatars(
                    result.devices.filter((device) => device.kind === "agent"),
                    read.sentAt,
                );
            }
            return result;
        } finally {
            if (this.devicesRead === read) this.devicesRead = undefined;
        }
    }

    private mergeBoxAvatars(
        agents: readonly Pick<AgentRosterEntry, "device_id" | "avatar">[],
        sentAt?: number,
    ): ClientState["boxAvatars"] {
        const current = this.state.boxAvatars;
        let next: NonNullable<ClientState["boxAvatars"]> | undefined;
        for (const agent of agents) {
            if (!agent || !Number.isSafeInteger(agent.device_id)) continue;
            const id = agent.device_id;
            const avatar = parseBoxAvatar(agent.avatar);
            if (avatar === undefined) continue;
            if (sentAt === undefined) this.boxAvatarStamps.set(id, ++this.boxAvatarClock);
            else if ((this.boxAvatarStamps.get(id) ?? 0) > sentAt) continue;
            if ((next ?? current)?.[id] === avatar) continue;
            next ??= { ...current };
            next[id] = avatar;
        }
        return next ?? current;
    }

    private rememberBoxAvatars(
        agents: readonly Pick<AgentRosterEntry, "device_id" | "avatar">[],
        sentAt?: number,
    ): void {
        const boxAvatars = this.mergeBoxAvatars(agents, sentAt);
        if (boxAvatars !== this.state.boxAvatars) this.patch({ boxAvatars });
    }

    public async setBoxAvatar(deviceId: number, preparePicture: (() => Promise<Blob>) | null): Promise<void> {
        const api = this.deviceAdminApi();
        const gen = this.sessionGen;
        const current = (): boolean => this.api === api && this.sessionGen === gen;
        if (this.boxAvatarSaves.has(deviceId)) throw new Error("A picture change is already in progress.");
        this.boxAvatarSaves.add(deviceId);
        try {
            const { boxAvatarError, uploadAvatar } = await import("./avatar-image");
            try {
                const avatar = preparePicture ? await uploadAvatar(api, preparePicture, current) : null;
                if (avatar === undefined || !current()) return;
                const sentAt = this.boxAvatarClock;
                await api.setBoxAvatar(deviceId, avatar);
                if (current() && (this.boxAvatarStamps.get(deviceId) ?? 0) <= sentAt) {
                    this.rememberBoxAvatars([{ device_id: deviceId, avatar }]);
                }
            } catch (error) {
                throw boxAvatarError(error, preparePicture === null);
            }
        } finally {
            if (current()) this.boxAvatarSaves.delete(deviceId);
        }
    }

    /** Rename a device; the Boxes group re-reads its names. */
    public async renameDevice(deviceId: number, name: string): Promise<void> {
        await this.deviceAdminApi().renameDevice(deviceId, name);
        void this.loadBoxDefaults();
    }

    /** Set an agent box's tag character, or clear it back to automatic (null). */
    public async setDeviceTag(deviceId: number, tagChar: string | null): Promise<void> {
        await this.deviceAdminApi().setDeviceTag(deviceId, tagChar);
    }

    /**
     * Revoke a device. A 404 means it was already revoked elsewhere and counts as done. Revoking
     * this device is a sign-out: the token is already dead, so the client signs out at once.
     */
    public async revokeDevice(device: Pick<DeviceDTO, "device_id" | "is_self">): Promise<void> {
        try {
            await this.deviceAdminApi().revokeDevice(device.device_id);
        } catch (error) {
            if (!(error instanceof JournalApiError && error.status === 404)) throw error;
        }
        if (device.is_self) {
            await this.logout("This device was revoked. Sign in again to continue.");
            return;
        }
        void this.loadBoxDefaults();
    }

    public pairPreview(pairCode: string): Promise<PairPreview> {
        return this.deviceAdminApi().pairPreview(pairCode);
    }

    public pairApprove(pairCode: string, agentName: string, tagChar: string | null): Promise<void> {
        return this.deviceAdminApi().pairApprove(pairCode, agentName, tagChar);
    }

    public linkStart(): Promise<LinkStart> {
        return this.deviceAdminApi().linkStart();
    }

    public linkStatus(): Promise<LinkStatus> {
        return this.deviceAdminApi().linkStatus();
    }

    public linkApprove(linkCode: string): Promise<void> {
        return this.deviceAdminApi().linkApprove(linkCode);
    }

    public linkDeny(linkCode: string): Promise<void> {
        return this.deviceAdminApi().linkDeny(linkCode);
    }

    // ── Per-box defaults (Settings → Boxes; GET /devices `defaults`, PUT /devices/:id/defaults) ──

    /**
     * A view starts showing the box defaults: load them now, and refetch on every reconnect until
     * the returned release is called (a `box_defaults` frame missed while offline is never replayed).
     */
    public showBoxDefaults(): () => void {
        this.boxDefaultsViewers += 1;
        void this.loadBoxDefaults();
        let released = false;
        return () => {
            if (released) return;
            released = true;
            this.boxDefaultsViewers -= 1;
        };
    }

    // GET /devices. Agent boxes without a `defaults` block are left out; when no agent box has one
    // the journal predates per-box defaults and the group hides. A box whose journal value changed
    // after this GET was sent keeps that newer value.
    public async loadBoxDefaults(): Promise<void> {
        const api = this.api;
        if (!api) return;
        const gen = ++this.boxDefaultsLoadGen;
        const sentAt = this.boxDefaultsClock;
        this.patchBoxDefaults({ loading: true });
        try {
            const { devices } = await this.readDevices(api);
            if (this.api !== api || this.boxDefaultsLoadGen !== gen) return;
            this.rememberBoxStatuses(devices);
            const agents = devices.filter((device) => device.kind === "agent");
            const boxes = agents
                .filter((device) => device.defaults)
                .sort(
                    (left, right) =>
                        Number(right.connected) - Number(left.connected) ||
                        (left.name ?? "").localeCompare(right.name ?? "") ||
                        left.device_id - right.device_id,
                );
            // A box a save's 404 dropped after this GET was sent stays dropped (its stamp is the
            // tombstone); a GET sent after the drop that still lists it brings it back.
            const listed = boxes.filter((box) => {
                const newer = (this.boxDefaultsStamps.get(box.device_id) ?? -1) > sentAt;
                if (newer) return this.boxDefaultsServer.has(box.device_id);
                this.boxDefaultsServer.set(box.device_id, box.defaults!);
                return true;
            });
            this.boxDefaultsList = listed.map(({ device_id, name, connected }) => ({ device_id, name, connected }));
            // An error raised after this GET was sent is newer than its answer: it stays.
            const keepError = this.boxDefaultsErrorAt > sentAt;
            if (!keepError) this.boxDefaultsErrorBox = undefined;
            this.showBoxDefaultsValue({
                loading: false,
                unsupported: agents.length > 0 && boxes.length === 0,
                ...(keepError ? {} : { error: undefined }),
            });
        } catch (error) {
            if (this.api !== api || this.boxDefaultsLoadGen !== gen) return;
            this.boxDefaultsErrorBox = undefined;
            this.patchBoxDefaults({ loading: false, error: `Couldn't load the box defaults: ${errorMessage(error)}` });
        }
    }

    /**
     * PUT /devices/:id/defaults, optimistically: the picks show at once and, if the journal refuses
     * or can't be reached, the box goes back to the journal's latest value with an error. null
     * clears a value. Changing the agent without a model clears the model, as the journal does.
     * Resolves true when the box's last PUT stored its picks.
     */
    public setBoxDefaults(deviceId: number, patch: BoxDefaultsPatch): Promise<boolean> {
        const api = this.api;
        if (!api || !this.boxDefaultsServer.has(deviceId)) return Promise.resolve(false);
        const picks: BoxDefaultsPatch = { ...patch };
        if ("default_agent" in picks && !("default_model" in picks)) picks.default_model = null;
        this.boxDefaultsPending.set(deviceId, { ...this.boxDefaultsPending.get(deviceId), ...picks });
        this.showBoxDefaultsValue({ error: undefined });
        const saving = this.boxDefaultsSaving.get(deviceId);
        if (saving) return saving;
        const run: Promise<boolean> = this.saveBoxDefaultPicks(api, deviceId).finally(() => {
            if (this.boxDefaultsSaving.get(deviceId) === run) this.boxDefaultsSaving.delete(deviceId);
        });
        this.boxDefaultsSaving.set(deviceId, run);
        return run;
    }

    // One box's PUT loop: send the waiting picks, apply the answer, and go round again while newer
    // picks are waiting. Resolves with the outcome of the last PUT.
    private async saveBoxDefaultPicks(api: JournalApi, deviceId: number): Promise<boolean> {
        let saved = false;
        while (this.api === api && this.boxDefaultsPending.has(deviceId)) {
            const body = this.boxDefaultsPending.get(deviceId)!;
            this.boxDefaultsPending.delete(deviceId);
            this.boxDefaultsInFlight.set(deviceId, body);
            try {
                const stored = await api.putBoxDefaults(deviceId, body);
                if (this.api !== api) return false;
                this.boxDefaultsInFlight.delete(deviceId);
                // Only the keys this PUT sent (a sent agent always carries its model) apply: the
                // answer's other keys are never newer than a frame that landed meanwhile. The stamp
                // drops a GET sent before this answer.
                this.boxDefaultsStamps.set(deviceId, ++this.boxDefaultsClock);
                const server = this.boxDefaultsServer.get(deviceId);
                if (server) {
                    this.boxDefaultsServer.set(deviceId, {
                        agent: "default_agent" in body ? stored.default_agent : server.agent,
                        model: "default_model" in body ? stored.default_model : server.model,
                        effort: "default_effort" in body ? stored.default_effort : server.effort,
                    });
                }
                this.showBoxDefaultsValue(this.clearBoxDefaultsError(deviceId));
                saved = true;
            } catch (error) {
                if (this.api !== api) return false;
                this.boxDefaultsInFlight.delete(deviceId);
                const name = this.boxDefaultsList.find((box) => box.device_id === deviceId)?.name ?? "the box";
                this.boxDefaultsErrorBox = deviceId;
                this.boxDefaultsErrorAt = ++this.boxDefaultsClock;
                if (error instanceof JournalApiError && error.status === 404) {
                    // The listing already proved the journal has box defaults, so a 404 means this
                    // box is gone (deleted, or no longer this user's): drop it, keep the others.
                    this.boxDefaultsPending.delete(deviceId);
                    this.boxDefaultsServer.delete(deviceId);
                    this.boxDefaultsStamps.set(deviceId, this.boxDefaultsErrorAt);
                    this.boxDefaultsList = this.boxDefaultsList.filter((box) => box.device_id !== deviceId);
                    this.showBoxDefaultsValue({ error: `Couldn't save ${name}'s defaults: the box is gone.` });
                    return false;
                }
                this.showBoxDefaultsValue({ error: `Couldn't save ${name}'s defaults: ${errorMessage(error)}` });
                saved = false;
            }
        }
        return saved;
    }

    // The live `box_defaults` frame carries one box's full new state (a change from any device or
    // agent, including the echo of this client's own save). Picks still in flight stay on top.
    private handleBoxDefaultsFrame(frame: unknown): void {
        const state = parseBoxDefaultsState(frame);
        if (!state || !this.boxDefaultsServer.has(state.device_id)) return;
        this.boxDefaultsStamps.set(state.device_id, ++this.boxDefaultsClock);
        this.boxDefaultsServer.set(state.device_id, {
            agent: state.default_agent,
            model: state.default_model,
            effort: state.default_effort,
        });
        this.showBoxDefaultsValue(this.clearBoxDefaultsError(state.device_id));
    }

    // A box's save error stands until that box's next successful save or live frame.
    private clearBoxDefaultsError(deviceId: number): Partial<BoxDefaultsState> {
        if (this.boxDefaultsErrorBox !== deviceId) return {};
        this.boxDefaultsErrorBox = undefined;
        return { error: undefined };
    }

    private showBoxDefaultsValue(update: Partial<BoxDefaultsState>): void {
        const boxes = this.boxDefaultsList.flatMap((box) => {
            const server = this.boxDefaultsServer.get(box.device_id);
            if (!server) return [];
            const picks = {
                ...this.boxDefaultsInFlight.get(box.device_id),
                ...this.boxDefaultsPending.get(box.device_id),
            };
            const defaults: BoxDefaults = {
                agent: "default_agent" in picks ? (picks.default_agent ?? null) : server.agent,
                model: "default_model" in picks ? (picks.default_model ?? null) : server.model,
                effort: "default_effort" in picks ? (picks.default_effort ?? null) : server.effort,
            };
            return [{ ...box, defaults }];
        });
        this.patchBoxDefaults({ ...update, boxes });
    }

    private patchBoxDefaults(update: Partial<BoxDefaultsState>): void {
        this.patch({
            boxDefaults: { boxes: [], loading: false, unsupported: false, ...this.state.boxDefaults, ...update },
        });
    }

    // ── Tracker data loaders (fetch → patch, sharing the trackerLoading/trackerError pair). Each
    // guards on the api instance so a response that races a logout / re-login can never write into a
    // newer session's store. ──────────────────────

    // Whether the pane is showing a tracker list tab (Inbox or Missions). A list load that settles
    // after the user moved to Memories must not write the shared banner there: that tab surfaces
    // its own failures, and the list keeps its own error (inboxError / missionsError) for when its
    // tab is shown again.
    private trackerListTabShown(): boolean {
        const view = this.state.trackerView;
        return !!view?.open && (view.view === "inbox" || view.view === "missions");
    }

    public async loadMissions(): Promise<void> {
        const api = this.api;
        if (!api) return;
        // Request-generation guard, matching loadInbox/loadItem/loadMission: the pane primes this on
        // open and mission markers independently restart it, so a slower earlier request must never
        // overwrite a newer one's result (else closed missions / obsolete counts reappear) (F2).
        const gen = ++this.trackerMissionsGen;
        // missionsError stays until a load succeeds: a retry that stalls must not take the
        // "may be out of date" notice off a list it has not replaced yet.
        this.patch({ trackerLoading: true, trackerError: undefined });
        try {
            const { missions } = await api.missions();
            if (this.api !== api || this.trackerMissionsGen !== gen) return;
            this.patch({ missions, trackerLoading: false, missionsError: undefined });
        } catch (error) {
            if (this.api !== api || this.trackerMissionsGen !== gen) return;
            const message = errorMessage(error);
            this.patch({
                ...(this.trackerListTabShown() ? { trackerError: message } : {}),
                missionsError: message,
                trackerLoading: false,
            });
        }
    }

    public async loadProjects(): Promise<void> {
        const api = this.api;
        if (!api) return;
        const gen = ++this.trackerProjectsGen;
        try {
            const { projects } = await api.projects();
            if (this.api !== api || this.trackerProjectsGen !== gen) return;
            const previous = new Map(this.state.projects?.map((project) => [project.id, project]));
            const shown = this.state.trackerProject?.project;
            this.patch({
                projects: projects.map((project) =>
                    keepNewerProjectStatus(keepNewerProjectStatus(project, previous.get(project.id)), shown),
                ),
                projectsError: undefined,
                projectsUnsupported: false,
            });
        } catch (error) {
            if (this.api !== api || this.trackerProjectsGen !== gen) return;
            // An older journal has no /projects: show the missions list instead of a retry that
            // can never succeed (the Mac treats this 404 as "not supported" too).
            if (error instanceof JournalApiError && error.status === 404) {
                this.patch({ projectsUnsupported: true, projectsError: undefined });
                return;
            }
            this.patch({ projectsError: errorMessage(error) });
        }
    }

    public async loadProject(id: number | string): Promise<void> {
        const api = this.api;
        if (!api) return;
        const gen = ++this.trackerProjectGen;
        const key = String(id).replace(/^#/, "");
        try {
            const detail = await api.project(id);
            if (this.api !== api || this.trackerProjectGen !== gen) return;
            const project = keepNewerProjectStatus(
                keepNewerProjectStatus(detail.project, this.state.trackerProject?.project),
                this.state.projects?.find((entry) => entry.id === detail.project.id),
            );
            // A merged project answers with the project it went into: follow it, so the page's
            // number guard matches instead of spinning on "Loading…".
            const view = this.state.trackerView;
            const followMerge =
                detail.merged_from && view?.selectedProjectId === Number(key) && detail.project.num !== Number(key);
            this.trackerProjectFeedRequest = undefined;
            this.patch({
                trackerProject: { ...detail, project },
                ...(this.state.trackerProjectFeedLoading ? { trackerProjectFeedLoading: false } : {}),
                projectLoadError: undefined,
                ...(followMerge && view ? { trackerView: { ...view, selectedProjectId: detail.project.num } } : {}),
            });
        } catch (error) {
            if (this.api !== api || this.trackerProjectGen !== gen) return;
            if (isTrackerNotFound(error)) this.forgetTrackerLink(Number(key));
            this.patch({ projectLoadError: { id: key, ...trackerReadFailure(error) } });
        }
    }

    /** The project page's "Show more" once every loaded row of its Latest feed shows: the next page
     *  of every roll-up kind that still has one, fetched together and appended. A page that lands
     *  after the page moved to another project is dropped; a failed fetch keeps the list as it is. */
    public async loadMoreProjectActivity(only?: "files" | "decisions"): Promise<void> {
        const api = this.api;
        const detail = this.state.trackerProject;
        if (!api || !detail || this.trackerProjectFeedRequest === detail) return;
        if (only && !detail[only]?.next_before) return;
        const gen = this.trackerProjectGen;
        this.trackerProjectFeedRequest = detail;
        try {
            const { appendFeedPage, kindsWithMore } = await import("./tracker/TrackerPane");
            if (this.api !== api || this.trackerProjectGen !== gen || this.state.trackerProject !== detail) return;
            const kinds = only ? [only] : kindsWithMore(detail);
            if (kinds.length === 0) return;
            this.patch({ trackerProjectFeedLoading: true });
            const pages = await Promise.all(
                kinds.map(
                    async (kind) =>
                        [kind, await api.projectFeed(detail.project.id, kind, detail[kind]!.next_before!)] as const,
                ),
            );
            // The pages continue the detail they were asked for. A refresh that landed meanwhile
            // replaced it (new first pages, new cursors), so they are dropped: the next Show more
            // pages on from the new cursors instead of leaving a gap.
            if (this.api !== api || this.trackerProjectGen !== gen || this.state.trackerProject !== detail) return;
            let current = detail;
            for (const [kind, page] of pages) current = appendFeedPage(current, kind, page);
            this.patch({ trackerProject: current });
        } catch (error) {
            if (only && this.api === api && this.trackerProjectFeedRequest === detail) throw error;
            // The rows already on the page stay; the button offers the fetch again.
        } finally {
            if (this.api === api && this.trackerProjectFeedRequest === detail) {
                this.trackerProjectFeedRequest = undefined;
                if (this.state.trackerProjectFeedLoading) this.patch({ trackerProjectFeedLoading: false });
            }
        }
    }

    // The inbox is "tracked" once loaded, and also while its first walk is still in flight, so a
    // write or marker that lands mid-walk refetches rather than being dropped.
    private inboxTracked(): boolean {
        return this.state.inboxItems !== undefined || this.inboxWalking;
    }

    // Lay the writes recorded during the walk over its result: a row the walk fetched before the
    // write is replaced (or dropped, if the write closed it) unless the walk's copy is as new.
    private mergeInboxPendingWrites(items: TrackerItem[]): TrackerItem[] {
        if (this.inboxPendingWrites.size === 0) return items;
        const pending = this.inboxPendingWrites;
        this.inboxPendingWrites = new Map();
        const merged: TrackerItem[] = [];
        for (const row of items) {
            const write = pending.get(row.id);
            if (!write || (row.updated_at ?? 0) >= (write.updated_at ?? 0)) merged.push(row);
            else if (write.state === "open") merged.push(write);
        }
        return merged;
    }

    public async loadInbox(): Promise<void> {
        const api = this.api;
        if (!api) return;
        // Request-generation guard: like loadItem, a slower earlier load must never overwrite a
        // newer one's result. A marker (WS) can restart loadInbox while an in-flight multi-page walk
        // is mid-pagination; without this the older walk could finish last and restore rows the newer
        // load already dropped (e.g. items closed meanwhile) (F2).
        const gen = ++this.trackerInboxGen;
        this.inboxWalking = true;
        // inboxError stays until a load succeeds, as missionsError does.
        this.patch({ trackerLoading: true, trackerError: undefined });
        try {
            // App-wide open items; the inbox sorts "needs you" (open && awaiting==user) first
            // client-side, so a single open-state fetch feeds every section. The list is
            // cursor-paginated (server clamps limit ≤500), so follow next_cursor to exhaustion —
            // the inbox and its "Needs you" section reason over ALL open items, and a partial first
            // page reads as a false "nothing needs you" / drops user-blocking rows (F3). Bounded to
            // MAX_PAGES / MAX_ITEMS as a runaway guard; deduped by item id across pages.
            const MAX_PAGES = 20;
            const MAX_ITEMS = 10_000;
            const accumulated: TrackerItem[] = [];
            const seen = new Set<string>();
            let cursor: string | undefined;
            let truncated = false;
            for (let page = 0; ; page += 1) {
                const { items, next_cursor } = await api.items({
                    state: "open",
                    docsShare: this.state.docsShareEnabled || undefined,
                    limit: OPEN_ITEMS_PAGE,
                    ...(cursor ? { cursor } : {}),
                });
                if (this.api !== api || this.trackerInboxGen !== gen) return;
                for (const item of items) {
                    if (seen.has(item.id)) continue;
                    seen.add(item.id);
                    accumulated.push(item);
                }
                if (!next_cursor) break;
                // Hit the runaway guard while the server still has more pages: publish what we have
                // but surface the truncation loudly rather than presenting a partial list as the
                // authoritative "all open items" (a silent cap re-creates the false-empty bug) (F2).
                if (page + 1 >= MAX_PAGES || accumulated.length >= MAX_ITEMS) {
                    truncated = true;
                    break;
                }
                cursor = next_cursor;
            }
            this.inboxWalking = false;
            const merged = this.mergeInboxPendingWrites(accumulated);
            this.keepForOffline("inbox", { items: merged, truncated } satisfies KeptInbox);
            this.patch({
                inboxItems: merged,
                inboxLoadedAt: Date.now(),
                ...this.doneWithoutOpen(merged),
                trackerLoading: false,
                inboxError: undefined,
                // Kept as state (not only the shared banner) so a capped walk that settles while
                // Memories is showing still flags the partial list when Inbox is opened later.
                inboxTruncated: truncated,
            });
        } catch (error) {
            if (this.api !== api || this.trackerInboxGen !== gen) return;
            this.inboxWalking = false;
            const message = errorMessage(error);
            // Nothing loaded to fall back on (a first open with no connection): show the list as it
            // was last loaded, marked with its age. Read-only in effect: every action still needs
            // the journal and says so when it cannot reach it.
            const kept =
                this.state.inboxItems === undefined ? await this.keptForOffline<KeptInbox>("inbox") : undefined;
            if (this.api !== api || this.trackerInboxGen !== gen) return;
            this.patch({
                ...(kept && Array.isArray(kept.value.items) && this.state.inboxItems === undefined
                    ? {
                          inboxItems: kept.value.items,
                          inboxLoadedAt: kept.savedAt,
                          // A list that was cut short when it was loaded still is.
                          inboxTruncated: kept.value.truncated === true,
                      }
                    : {}),
                ...(this.trackerListTabShown() ? { trackerError: message } : {}),
                inboxError: message,
                trackerLoading: false,
            });
        }
    }

    /**
     * Operator-triggered reconnect: skips any pending backoff and opens a socket now (see
     * JournalConnection.reconnectNow).
     */
    public reconnect(): void {
        this.connection?.reconnectNow();
    }

    /** The first snapshot of a new sign-in could not be fetched yet; the connection fetches it. */
    private firstSnapshotMissing = false;

    /** Snapshot GET that aborts and rejects with `message` after `ms`. */
    private snapshotWithin(api: JournalApi, ms: number, message: string): Promise<SnapshotResponse> {
        const controller = new AbortController();
        return requestWithin(api.snapshot(controller.signal), controller, ms, message);
    }

    public async loadMemories(): Promise<void> {
        const api = this.api;
        if (!api) return;
        // Same generation guard as loadInbox: a memory marker restarts this while an earlier load
        // is in flight, and the older answer must never overwrite the newer one.
        const gen = ++this.trackerMemoriesGen;
        // memoriesError stays until a load succeeds, so a stalled retry keeps the "may be out of
        // date" notice over the rows it has not replaced yet.
        this.patch({ trackerLoading: true, trackerError: undefined });
        try {
            const { memories } = await api.memories();
            if (this.api !== api || this.trackerMemoriesGen !== gen) return;
            this.patch({
                memories: [...memories].sort((a, b) => a.name.localeCompare(b.name)),
                memoriesError: undefined,
                trackerLoading: false,
            });
        } catch (error) {
            if (this.api !== api || this.trackerMemoriesGen !== gen) return;
            // memoriesError only: the pane-wide banner would follow the user to the Inbox and
            // Missions tabs, and against a journal that predates /memories the 404 is expected.
            this.patch({ memoriesError: errorMessage(error), trackerLoading: false });
        }
    }

    /**
     * The item or mission that is open is read again on every (re)connect. Its changes while this
     * tab was offline otherwise reach it only when the replay gets to their markers, and after a
     * snapshot resync, which replays nothing, not at all. One whose last load failed is read
     * again too: being offline is the likeliest reason it failed. Nothing is read for a detail
     * that is still loading for the first time: the pane's own load is already on its way.
     */
    #reloadOpenTrackerDetail(): void {
        const view = this.state.trackerView;
        if (!view?.open) return;
        const item = view.selectedItemId;
        if (
            item != null &&
            (this.state.trackerItem?.item.num === item || this.state.itemLoadError?.id === String(item))
        ) {
            void this.loadItem(item);
        }
        const mission = view.selectedMissionId;
        if (
            mission != null &&
            (this.state.trackerMission?.mission?.num === mission || this.state.missionLoadError?.id === String(mission))
        ) {
            void this.loadMission(mission);
        }
    }

    /** Keeps a tracker load for reading with no connection. Best effort: the load already succeeded. */
    private keepForOffline(key: string, value: unknown): void {
        const db = this.database;
        // Once sign-out has begun the store is being emptied, and must stay empty.
        if (!db || this.loggingOut || typeof db.putTrackerCache !== "function") return;
        void db.putTrackerCache(key, value).catch((error) => {
            if (this.database === db) console.warn("matron: tracker copy not kept", error);
        });
    }

    /** What keepForOffline last kept under `key`, or nothing (never kept, or the store is unreadable). */
    private async keptForOffline<T>(key: string): Promise<TrackerCacheEntry<T> | undefined> {
        const db = this.database;
        if (!db || typeof db.trackerCache !== "function") return undefined;
        try {
            return await db.trackerCache<T>(key);
        } catch {
            return undefined;
        }
    }

    public async loadItem(id: number | string): Promise<void> {
        const api = this.api;
        if (!api) return;
        const gen = ++this.trackerItemGen;
        // itemLoadError is left in place until a load succeeds: a retry that stalls must not take
        // the "may be out of date" note (and its retry) off a record that is still stale.
        this.patch({ trackerLoading: true, trackerError: undefined });
        try {
            const detail = await api.item(id);
            // Guard both API identity (logout/re-login) AND request identity: a superseded/out-of-
            // order response must never patch a newer selection's detail (F1).
            if (this.api !== api || this.trackerItemGen !== gen) return;
            this.waitingAnswers?.observe(detail.item, detail.comments);
            this.keepForOffline(`item:${detail.item.num}`, detail);
            this.patch({
                trackerItem: detail,
                trackerItemLoadedAt: Date.now(),
                trackerLoading: false,
                itemLoadError: undefined,
            });
        } catch (error) {
            if (this.api !== api || this.trackerItemGen !== gen) return;
            if (isTrackerNotFound(error)) this.forgetTrackerLink(Number(String(id).replace(/^#/, "")));
            const message = errorMessage(error);
            // With nothing loaded for this item, show its thread as it was last loaded, marked
            // with its age (see loadInbox).
            const key = String(id).replace(/^#/, "");
            const shown = this.state.trackerItem;
            const kept =
                shown && String(shown.item.num) === key
                    ? undefined
                    : await this.keptForOffline<NonNullable<ClientState["trackerItem"]>>(`item:${key}`);
            if (this.api !== api || this.trackerItemGen !== gen) return;
            this.patch({
                ...(kept ? { trackerItem: kept.value, trackerItemLoadedAt: kept.savedAt } : {}),
                trackerError: message,
                // Keyed in the same "#"-free form isSelectedTrackerItem compares on, so a "#7"
                // refetch still matches a numeric selection of 7.
                itemLoadError: { id: String(id).replace(/^#/, ""), ...trackerReadFailure(error) },
                trackerLoading: false,
            });
        }
    }

    public waitingAnswers?: WaitingAnswers;

    /** One item and its thread, for a view that keeps its own copy (the chat's task sidebar). */
    public async readItem(num: number, signal?: AbortSignal): Promise<NonNullable<ClientState["trackerItem"]> | null> {
        const api = this.api;
        if (!api) return null;
        const detail = await api.item(num, signal);
        if (this.api !== api || this.loggingOut) return null;
        this.waitingAnswers?.observe(detail.item, detail.comments);
        return detail;
    }

    public async loadMission(id: number | string): Promise<void> {
        const api = this.api;
        if (!api) return;
        const gen = ++this.trackerMissionGen;
        // Like itemLoadError, missionLoadError stays until a load succeeds: a retry that stalls
        // must not take the retry offer off a selection that still has nothing (or stale) to show.
        this.patch({ trackerLoading: true, trackerError: undefined });
        try {
            const detail = await api.mission(id);
            if (this.api !== api || this.trackerMissionGen !== gen) return;
            this.patch({ trackerMission: detail, trackerLoading: false, missionLoadError: undefined });
        } catch (error) {
            if (this.api !== api || this.trackerMissionGen !== gen) return;
            if (isTrackerNotFound(error)) this.forgetTrackerLink(Number(String(id).replace(/^#/, "")));
            const message = errorMessage(error);
            this.patch({
                trackerError: message,
                // Keyed "#"-free so a "#5" refetch still matches a numeric selection of 5.
                missionLoadError: { id: String(id).replace(/^#/, ""), ...trackerReadFailure(error) },
                trackerLoading: false,
            });
        }
    }

    /**
     * Fetch the missions a conversation is or was on, for the chat header's mission chip. The
     * result is kept for that conversation only; the header never shows it against another. A
     * journal without the route (404) reads as "no missions", which hides the chip. Any other
     * failure keeps what was shown.
     */
    // ── The chat's Tasks & decisions pane ──────────────────────────────────────────────────────
    // A side pane beside the conversation (not the main-region tracker): this chat's items, or
    // every chat's, with a create form and drag reorder of the open tasks. The pane mounts while
    // it is open and calls loadChatTasks whenever the conversation or the scope changes.

    /** Opens or closes the pane (toggles without an argument). It stays open across chats. */
    public toggleChatTasks(open = !this.state.chatTasks?.open): void {
        // One pane beside the chat: opening Tasks closes the subagent pane.
        this.patch({
            chatTasks: { ...this.state.chatTasks, open, actionError: undefined },
            ...(open && this.state.subChatPane ? { subChatPane: undefined } : {}),
        });
    }

    /** "This chat" or "All" for the conversation on screen; another conversation starts on its own. */
    public setChatTasksScope(scope: "chat" | "all"): void {
        const convoId = this.state.selectedConversationId;
        if (!convoId) return;
        this.patch({
            chatTasks: {
                ...this.state.chatTasks,
                open: this.state.chatTasks?.open ?? true,
                allFor: scope === "all" ? convoId : undefined,
            },
        });
    }

    /** The list the pane shows for the conversation on screen: its id, or "all". */
    public chatTasksScope(): string | undefined {
        const convoId = this.state.selectedConversationId;
        if (!convoId) return undefined;
        return this.state.chatTasks?.allFor === convoId ? "all" : convoId;
    }

    public dismissChatTasksError(): void {
        const current = this.state.chatTasks;
        if (current?.actionError) this.patch({ chatTasks: { ...current, actionError: undefined } });
    }

    /**
     * Loads the pane's list: the open items (one page, rank order) and the latest closed ones for
     * Done, for this conversation or across all of them. A list for another scope is cleared at
     * once rather than shown under the wrong heading; a failed refresh keeps the rows it had.
     */
    public async loadChatTasks(): Promise<void> {
        const api = this.api;
        const scope = this.chatTasksScope();
        if (!api || !scope) return;
        const gen = ++this.chatTasksGen;
        const prior = this.state.chatTasks;
        this.patch({
            chatTasks: {
                ...prior,
                open: prior?.open ?? false,
                scope,
                items: prior?.scope === scope ? prior.items : undefined,
                error: prior?.scope === scope ? prior.error : undefined,
                // A refused move belongs to the list it was made in.
                actionError: prior?.scope === scope ? prior.actionError : undefined,
                loading: true,
            },
        });
        const convo = scope === "all" ? undefined : scope;
        try {
            const [open, closed] = await Promise.all([
                api.items({ convo, state: "open", sort: "rank", limit: 500 }),
                // The journal sorts closed items by their last change, not by when they closed, so a
                // wider page is read for Done to pick the latest closed from.
                api.items({ convo, state: "closed", sort: "updated", limit: CHAT_TASKS_DONE_FETCH }),
            ]);
            if (this.api !== api || this.chatTasksGen !== gen) return;
            const previous = new Map(this.state.chatTasks?.items?.map((row) => [row.id, row]));
            const rows = new Map<string, TrackerItem>();
            // The open and closed pages can straddle a change to the same item.
            for (const item of [...open.items, ...closed.items]) {
                const current = rows.get(item.id) ?? previous.get(item.id);
                rows.set(item.id, current && (current.updated_at ?? 0) > (item.updated_at ?? 0) ? current : item);
            }
            this.patch({
                chatTasks: {
                    ...this.state.chatTasks,
                    open: this.state.chatTasks?.open ?? false,
                    scope,
                    items: Array.from(rows.values(), (item) => {
                        const rank = this.chatTasksStaged.get(item.id);
                        return rank === undefined || item.state !== "open" ? item : { ...item, rank };
                    }),
                    loading: false,
                    error: undefined,
                    unsupported: false,
                },
            });
        } catch (error) {
            if (this.api !== api || this.chatTasksGen !== gen) return;
            const unsupported = error instanceof JournalApiError && error.status === 404;
            this.patch({
                chatTasks: {
                    ...this.state.chatTasks,
                    open: this.state.chatTasks?.open ?? false,
                    loading: false,
                    error: unsupported ? undefined : errorMessage(error),
                    unsupported,
                },
            });
        }
    }

    /**
     * Files a new item from the user into the conversation on screen (whichever scope the pane
     * shows, the item belongs to this chat). It joins the list at once; the refetch then brings the
     * journal's order. A failure comes back with its reason, so the form keeps what was typed.
     * `idempotencyKey`: the form passes the same key for every try of one draft, so a retry after a
     * create that landed but whose answer was lost is deduped instead of filing the item twice.
     */
    public async createChatItem(
        draft: {
            kind: TrackerItemCreate["kind"];
            title: string;
            body: string;
        },
        idempotencyKey?: string,
    ): Promise<{ ok: true } | { ok: false; reason: string }> {
        const api = this.api;
        const convoId = this.state.selectedConversationId;
        if (!api || !convoId) return { ok: false, reason: "Open a chat to file a new item." };
        const title = draft.title.trim();
        if (!title || title.length > 200) return { ok: false, reason: "Give the item a title (up to 200 characters)." };
        let created: TrackerItem | undefined;
        try {
            ({ item: created } = await api.createItem(
                { kind: draft.kind, title, body: draft.body, convo_id: convoId },
                idempotencyKey ?? crypto.randomUUID(),
            ));
        } catch (error) {
            return { ok: false, reason: `Couldn't file the item: ${errorMessage(error)}` };
        }
        if (this.api !== api) return { ok: true };
        const current = this.state.chatTasks;
        // Only into a list it belongs to: the pane may have moved to another chat meanwhile.
        if (
            created &&
            typeof created.id === "string" &&
            (current?.scope === "all" || current?.scope === convoId) &&
            current?.items &&
            !current.items.some((i) => i.id === created!.id)
        ) {
            this.patch({ chatTasks: { ...current, items: [...current.items, created] } });
        }
        void this.loadChatTasks();
        if (this.inboxTracked()) void this.loadInbox();
        return { ok: true };
    }

    /**
     * A drag of an open task to `toIndex` among the open tasks (counted without it). Drawn in its
     * new place at once; the journal is told second, and a refusal puts the task back and says why.
     */
    public async moveChatTask(itemId: string, toIndex: number): Promise<void> {
        const api = this.api;
        const current = this.state.chatTasks;
        const items = current?.items;
        if (!api || !current || !items) return;
        const plan = planTaskMove(chatTaskSections(items).tasks, itemId, toIndex);
        if (!plan) return;
        const original = items.find((item) => item.id === itemId)!;
        // A load already in flight read the old order: it must not land over the move.
        this.chatTasksGen += 1;
        // Rank only: a load that landed meanwhile may carry newer fields for the same item.
        const withRank = (list: TrackerItem[], rank: number): TrackerItem[] =>
            list.map((item) => (item.id === itemId ? { ...item, rank } : item));
        const staged = plan.moved.rank;
        this.chatTasksStaged.set(itemId, staged);
        this.patch({ chatTasks: { ...current, items: withRank(items, staged), actionError: undefined } });
        try {
            await api.rankItem(itemId, plan.change);
        } catch (error) {
            // A later move of the same task owns the entry from here on.
            if (this.chatTasksStaged.get(itemId) === staged) this.chatTasksStaged.delete(itemId);
            if (this.api !== api) return;
            const now = this.state.chatTasks;
            this.patch({
                chatTasks: {
                    ...now,
                    open: now?.open ?? false,
                    items: now?.items ? withRank(now.items, original.rank) : now?.items,
                    actionError: `Couldn't move the task: ${errorMessage(error)}`,
                },
            });
            // The refusal may mean the list is stale (a neighbour closed or moved): read it again.
            void this.loadChatTasks();
            return;
        }
        if (this.chatTasksStaged.get(itemId) === staged) this.chatTasksStaged.delete(itemId);
        if (this.api !== api) return;
        void this.loadChatTasks();
    }

    // Item markers refetch the open pane's list, coalesced like the inbox's.
    private scheduleChatTasksRefetch(): void {
        if (this.chatTasksRefetchTimer !== undefined) return;
        this.chatTasksRefetchTimer = window.setTimeout(() => {
            this.chatTasksRefetchTimer = undefined;
            if (this.state.chatTasks?.open) void this.loadChatTasks();
        }, 250);
    }

    public async loadConversationMissions(convoId: string): Promise<void> {
        const api = this.api;
        if (!api) return;
        const gen = ++this.conversationMissionsGen;
        this.conversationMissionsCacheGen.set(convoId, gen);
        const cached = this.conversationMissionsCache.get(convoId);
        if (cached && this.state.conversationMissions?.convoId !== convoId) {
            this.patch({ conversationMissions: { convoId, links: cached } });
        }
        try {
            const links = await api.conversationMissions(convoId);
            if (this.api !== api) return;
            if (this.conversationMissionsCacheGen.get(convoId) === gen)
                this.conversationMissionsCache.set(convoId, links);
            if (this.conversationMissionsGen !== gen) return;
            this.patch({ conversationMissions: { convoId, links } });
        } catch (error) {
            if (this.api !== api) return;
            const missing = error instanceof JournalApiError && error.status === 404;
            if (missing && this.conversationMissionsCacheGen.get(convoId) === gen)
                this.conversationMissionsCache.set(convoId, []);
            if (this.conversationMissionsGen !== gen) return;
            if (missing) this.patch({ conversationMissions: { convoId, links: [] } });
        }
    }

    // Coalesce marker-driven refetches of the chip's missions (see conversationMissionsRefetchTimer).
    // The timer reads the selection when it fires, so a switch in the meantime fetches nothing extra.
    private scheduleConversationMissionsRefetch(): void {
        if (this.conversationMissionsRefetchTimer !== undefined) return;
        this.conversationMissionsRefetchTimer = window.setTimeout(() => {
            this.conversationMissionsRefetchTimer = undefined;
            const convoId = this.state.selectedConversationId;
            if (convoId) void this.loadConversationMissions(convoId);
        }, 250);
    }

    /** Whether a mission marker changes what the chip of the conversation on screen shows: it landed
     *  there (joined, left, made current), or it is about a mission the chip lists — a rename or a
     *  close is written to the mission's origin conversation only. */
    private missionMarkerConcernsChip(event: JournalEvent): boolean {
        const selected = this.state.selectedConversationId;
        if (!selected) return false;
        if (event.convo_id === selected) return true;
        const shown = this.state.conversationMissions;
        if (shown?.convoId !== selected) return false;
        const missionId = typeof event.payload.mission_id === "string" ? event.payload.mission_id : null;
        const num = asNumber(event.payload.num, 0);
        return shown.links.some((link) => link.id === missionId || (num > 0 && link.num === num));
    }

    /**
     * One page of a mission's closed items, most recently updated first. `GET /items` has no
     * mission filter, so this walks the user's closed items newest first (at most
     * MISSION_CLOSED_SCAN_PAGES requests of 500) and keeps the mission's own, stopping once `want`
     * are found. The walk starts no further back than the mission's creation (`since`): the journal
     * bumps an item's `updated_at` whenever it is put on a mission, so none of the mission's items
     * is older than the mission. `cursor` is where the walk stopped, null once every candidate has
     * been seen — pass it back to continue. Not store state: the mission page holds the pages it
     * asked for. Rejects on a failed request, and resolves empty when signed out.
     */
    public async fetchMissionClosedItems(
        mission: Pick<Mission, "id" | "created_at">,
        cursor: string | null = null,
        want: number = MISSION_CLOSED_PAGE,
    ): Promise<{ items: TrackerItem[]; cursor: string | null }> {
        const api = this.api;
        if (!api) return { items: [], cursor: null };
        const since = Number.isInteger(mission.created_at) && mission.created_at > 0 ? mission.created_at : undefined;
        const items: TrackerItem[] = [];
        let next = cursor;
        for (let page = 0; page < MISSION_CLOSED_SCAN_PAGES; page++) {
            const res = await api.items({
                state: "closed",
                sort: "updated",
                limit: 500,
                ...(since !== undefined ? { since } : {}),
                cursor: next ?? undefined,
            });
            for (const item of res.items) if (item.mission_id === mission.id) items.push(item);
            next = res.next_cursor;
            if (!next || items.length >= want) break;
        }
        return { items, cursor: next };
    }

    // ── Tracker mutations (fresh Idempotency-Key per call → refetch the affected row + patch).
    // On failure they surface trackerError but leave the loaded data intact (await-refetch, no
    // optimistic outbox in v1). The inbox is refetched only when already loaded, so a mutation from
    // a detail view keeps its badges live without forcing a cold load.
    // Each resolves `true` only on a CONFIRMED successful write and `false` on any handled failure
    // (offline/auth-expiry/timeout/5xx, or signed-out) — callers gate destructive UI resets (e.g.
    // clearing a reply draft) on that flag so a failed mutation never silently drops user input (F2).
    // A write that lands but races a logout still resolves true (the write happened). ──

    // A mutation refetches its item only while that item is still the selected one. The user can go
    // Back and open another item while the write is in flight; loadItem bumps the request generation,
    // so an unconditional refetch of the mutated item would discard the newer selection's load and
    // leave the pane on the inbox with the new selection never loaded.
    private isSelectedTrackerItem(id: number | string): boolean {
        const selected = this.state.trackerView?.selectedItemId;
        return selected != null && String(selected) === String(id).replace(/^#/, "");
    }

    // `idempotencyKey`: callers that can RETRY the same write after an AMBIGUOUS delivery (a comment
    // POST that may have committed before the response was lost) must pass a STABLE key so the retry
    // reuses it and the server dedupes the replay instead of minting a duplicate comment (F1). Omit
    // it for one-shot callers to get a fresh key per call. NOTE: end-to-end dedup also needs the
    // deployed transport to FORWARD the Idempotency-Key header — the web fetch path does; the desktop
    // Electron preload currently discards it (see api.ts), tracked as the desktop-PATCH residual.
    public async commentItem(
        id: number | string,
        body: TrackerCommentWrite,
        idempotencyKey?: string,
        signal?: AbortSignal,
    ): Promise<boolean> {
        const outcome = await this.postTrackerComment(id, body, idempotencyKey, undefined, signal);
        if (!signal && !outcome.ok && outcome.reason !== undefined) this.patch({ trackerError: outcome.reason });
        return outcome.ok;
    }

    /** Review an ask in the owner’s picker without answering its item. */
    public async reviewDocShare(num: number, target?: unknown) {
        const { session } = this.state;
        if (!session) return;
        let ask = readDocShareAsk(target);
        if (!ask) {
            const item = (await this.readItem(num).catch(() => null))?.item;
            if (item?.state !== "open") return;
            ask = readDocShareAsk(item.share_ask ?? item.google_share_ask);
        }
        // The window itself closes when its part of the journal goes off.
        if (ask && this.state.session === session) this.patch({ docShareAsk: { ...ask, account: session } });
    }

    public closeDocShareAsk(): void {
        this.patch({ docShareAsk: undefined });
    }

    /**
     * A consent request's Approve / Decline tapped on its For you row: the same action tap the item
     * detail sends, which the journal answers exactly as the request card. A refused tap (most often
     * "Already answered", decided on the card, on another device or by the Coordinator) refetches
     * the inbox so the stale row leaves, and then shows the journal's own sentence in the banner.
     */
    public async answerConsentItem(
        num: number,
        label: string,
        idempotencyKey: string,
        replyTo?: string,
        consent?: unknown,
    ): Promise<boolean> {
        const item = this.state.inboxItems?.find((row) => row.num === num);
        if (label === SHARE_DOC && !replyTo) {
            if (!item || isDocAsk(item.consent)) {
                await this.reviewDocShare(num, item?.share_ask ?? item?.google_share_ask);
                return false;
            }
        }
        // `replyTo` is the follow-up comment whose buttons were tapped; absent for the item's own.
        const outcome = await this.postTrackerComment(
            num,
            replyTo ? { action: label, reply_to: replyTo } : answerTo(consent ?? item?.consent, label),
            idempotencyKey,
        );
        if (outcome.ok) return true;
        if (outcome.reason === undefined) return false;
        if (this.inboxTracked()) await this.loadInbox();
        this.patch({ trackerError: outcome.reason });
        return false;
    }

    /**
     * commentItem for the reply box: the same write and refetches, but a failure comes back with
     * its reason instead of raising the tracker's error banner, so the box can say beside the kept
     * draft which reply did not go and why.
     */
    public async postTrackerComment(
        id: number | string,
        body: TrackerCommentWrite,
        idempotencyKey?: string,
        describe: (error: unknown) => string = commentFailureMessage,
        signal?: AbortSignal,
    ): Promise<TrackerCommentOutcome> {
        const api = this.api;
        if (!api) return { ok: false };
        let posted: Awaited<ReturnType<JournalApi["postItemComment"]>>;
        try {
            signal?.throwIfAborted();
            const key = idempotencyKey ?? crypto.randomUUID();
            posted = await (signal ? api.postItemComment(id, body, key, signal) : api.postItemComment(id, body, key));
            signal?.throwIfAborted();
            const link = shareableInviteLink(posted);
            // Approving an agent's invite ask on its item mints the invite, and the journal hands
            // the link to this tap alone: show it once.
            if (typeof link === "string" && link && this.api === api) this.patch({ mintedInviteLink: link });
        } catch (error) {
            if (
                signal &&
                body.action &&
                error instanceof JournalApiError &&
                (error.status === 404 || error.body?.reason === "already_answered")
            ) {
                if (this.api === api && this.isSelectedTrackerItem(id)) void this.loadItem(id);
                throw error;
            }
            return this.api === api ? { ok: false, reason: describe(error) } : { ok: false };
        }
        if (this.api !== api) return { ok: true };
        // Reflect the written item at once (a Seen tap closes a notice in the same write), so the
        // row leaves "Needs you" and the badge drops before the refetches below land.
        const { item: written, comment } = posted;
        if (written) this.applyWrittenItem(written, signal ? comment : undefined);
        // Accepting a share on its item opens what was shared, as the card's button does.
        if (body.action === "Accept" && written?.consent === "share" && getLook("projects") === "new") {
            const grant = written.links?.[0]?.url.split("/").pop();
            if (grant) this.openShare(grant);
        }
        this.bumpTrackerItemRevision(written?.num ?? Number(String(id).replace(/^#/, "")));
        const refresh = async (): Promise<void> => {
            if (this.isSelectedTrackerItem(id)) await this.loadItem(id);
            if (this.inboxTracked()) await this.loadInbox();
            if (this.state.inboxDone) void this.loadInboxDone();
            if (this.state.missions) await this.loadMissions();
        };
        // A confirmed card write is done even if the following reads stall.
        if (signal) void refresh();
        else await refresh();
        return { ok: true };
    }

    /**
     * Uploads one file for a tracker comment (POST /media) and returns the attachment to post with
     * it. Unlike a chat attachment there is no outbox: the reply box keeps the staged file and
     * simply tries again. A failure resolves null and surfaces in the tracker's error banner.
     * The same guards as a chat attachment apply before a byte is read: an empty file, or one over
     * BROWSER_MEMORY_SAFETY_MAX_BYTES (whose arrayBuffer() could take the tab down), is refused.
     */
    public async uploadTrackerAttachment(file: File): Promise<TrackerAttachment | null> {
        const api = this.api;
        if (!api) return null;
        if (file.size === 0 || file.size > BROWSER_MEMORY_SAFETY_MAX_BYTES) {
            const why =
                file.size === 0 ? "that file is empty." : "this file is too large for this browser to upload safely.";
            this.patch({ trackerError: `Couldn't upload ${file.name}: ${why}` });
            return null;
        }
        const type = file.type || "application/octet-stream";
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), uploadTimeoutMsFor(file.size));
        try {
            const bytes = await Promise.race([file.arrayBuffer(), abortPromise(controller.signal)]);
            const response = await api.uploadMedia(bytes, type, controller.signal);
            return {
                blob_ref: response.media_id,
                mime: response.content_type || type,
                name: file.name,
                size: Number.isFinite(response.size) ? response.size : file.size,
            };
        } catch (error) {
            if (this.api === api) this.patch({ trackerError: `Couldn't upload ${file.name}: ${errorMessage(error)}` });
            return null;
        } finally {
            window.clearTimeout(timer);
        }
    }

    /** The one-tap "Seen" on a notice: an item action tap, which the journal answers by closing the
     *  item as done. */
    public markItemSeen(id: number | string, key?: string): Promise<boolean> {
        return this.commentItem(id, { action: SEEN_ACTION, body: SEEN_ACTION }, key);
    }

    /**
     * The Done rows with any of `open` that waits on the user again dropped. A refresh only
     * re-reads the first page, so a row loaded from a later page that has since been reopened would
     * otherwise stay listed as done. An open row the user has answered stays: it is done for them.
     */
    private doneWithoutOpen(open: TrackerItem[]): Partial<ClientState> {
        const done = this.state.inboxDone;
        if (!done || open.length === 0) return {};
        const ids = new Set(open.filter((item) => !inDone(item)).map((item) => item.id));
        const items = done.items.filter((row) => !ids.has(row.id));
        return items.length === done.items.length ? {} : { inboxDone: { ...done, items } };
    }

    /**
     * The Done rows with `item` as just written: an item the user has just answered, seen or closed
     * goes to the top at once, before the refetch lands; one that waits on them again leaves.
     */
    private doneWithWritten(item: TrackerItem): Partial<ClientState> {
        const done = this.state.inboxDone;
        if (!done) return {};
        const others = done.items.filter((row) => row.id !== item.id);
        if (!inDone(item)) return others.length === done.items.length ? {} : { inboxDone: { ...done, items: others } };
        return { inboxDone: { ...done, items: inDoneOrder([item, ...others]) } };
    }

    private applyWrittenItem(item: TrackerItem, comment?: TrackerComment): void {
        if (!item || typeof item !== "object" || typeof item.id !== "string") return;
        const inbox = this.state.inboxItems;
        const detail = this.state.trackerItem;
        if (detail?.item.id === item.id && detail.item.updated_at > item.updated_at) item = detail.item;
        this.waitingAnswers?.observe(item);
        const comments = detail?.comments;
        const added = comment && comments && !comments.some((row) => row.id === comment.id);
        if (this.inboxWalking) {
            const prior = this.inboxPendingWrites.get(item.id);
            if (!prior || (item.updated_at ?? 0) >= (prior.updated_at ?? 0)) this.inboxPendingWrites.set(item.id, item);
        }
        const chatTasks = this.state.chatTasks;
        const taskRows = chatTasks?.items;
        const taskRow = taskRows?.find((row) => row.id === item.id);
        // A refresh may already have seen a later change while this write was in flight.
        const updateTaskRow = taskRow && (item.updated_at ?? 0) >= (taskRow.updated_at ?? 0);
        const rank = item.state === "open" ? this.chatTasksStaged.get(item.id) : undefined;
        this.patch({
            ...(inbox
                ? {
                      inboxItems:
                          item.state === "open"
                              ? inbox.map((row) => (row.id === item.id ? item : row))
                              : inbox.filter((row) => row.id !== item.id),
                  }
                : {}),
            ...(chatTasks && taskRows && updateTaskRow
                ? {
                      chatTasks: {
                          ...chatTasks,
                          items: taskRows.map((row) =>
                              row.id !== item.id ? row : rank === undefined ? item : { ...item, rank },
                          ),
                      },
                  }
                : {}),
            ...this.doneWithWritten(item),
            ...(detail && detail.item.id === item.id
                ? {
                      trackerItem: {
                          ...detail,
                          item,
                          comments: added
                              ? [...comments, comment].sort((a, b) => a.created_at - b.created_at)
                              : detail.comments,
                      },
                  }
                : {}),
        });
        // An older request may have read the item before the write. Replace that request.
        if (updateTaskRow && chatTasks?.loading) void this.loadChatTasks();
    }

    /**
     * For you's Done tab: the newest page of closed questions, decisions and notices (tasks are the
     * agents' work list, not something the user answered or read). Also the refresh: rows already
     * loaded beyond the first page stay, except one the fresh page should have carried and does
     * not, which has been reopened.
     */
    public async loadInboxDone(): Promise<void> {
        const api = this.api;
        if (!api) return;
        const gen = ++this.trackerInboxDoneGen;
        const prior = this.state.inboxDone;
        this.patch({ inboxDone: { items: prior?.items ?? [], nextCursor: prior?.nextCursor ?? null, loading: true } });
        try {
            const { items, next_cursor } = await api.items({
                ...INBOX_DONE_FILTER,
                docsShare: this.state.docsShareEnabled || undefined,
            });
            if (this.api !== api || this.trackerInboxDoneGen !== gen) return;
            const fresh = new Set(items.map((item) => item.id));
            const open = new Set((this.state.inboxItems ?? []).filter((item) => !inDone(item)).map((item) => item.id));
            const oldest = items[items.length - 1];
            // Below the fresh page only: anything newer that it does not list is no longer closed.
            // The latest rows in state, not the ones from before the request: a row reopened
            // while it was in flight has already been dropped from them.
            // Kept only when the fresh page reaches the rows already loaded (it lists one of them)
            // and there is more beyond it. A page that shares nothing with them leaves a gap the
            // old cursor would never fetch, so the list starts again from this page.
            const loaded = this.state.inboxDone?.items ?? [];
            const joins = next_cursor !== null && loaded.some((row) => fresh.has(row.id));
            const older =
                oldest && joins
                    ? loaded.filter((row) => !fresh.has(row.id) && !open.has(row.id) && sortsAfter(row, oldest))
                    : [];
            this.patch({
                inboxDone: {
                    items: [...items, ...older],
                    nextCursor: older.length > 0 ? (prior?.nextCursor ?? null) : next_cursor,
                    loading: false,
                },
            });
        } catch (error) {
            if (this.api !== api || this.trackerInboxDoneGen !== gen) return;
            const kept = this.state.inboxDone;
            this.patch({
                inboxDone: {
                    items: kept?.items ?? [],
                    nextCursor: kept?.nextCursor ?? null,
                    loading: false,
                    error: errorMessage(error),
                },
            });
        }
    }

    /** The Done tab's "Show more": the next page, appended. */
    public async loadMoreInboxDone(): Promise<void> {
        const api = this.api;
        const done = this.state.inboxDone;
        if (!api || !done || done.loading || !done.nextCursor) return;
        const gen = ++this.trackerInboxDoneGen;
        this.patch({ inboxDone: { ...done, loading: true, error: undefined } });
        try {
            const { items, next_cursor } = await api.items({
                ...INBOX_DONE_FILTER,
                docsShare: this.state.docsShareEnabled || undefined,
                cursor: done.nextCursor,
            });
            if (this.api !== api || this.trackerInboxDoneGen !== gen) return;
            // The rows in state now, not the ones from before the request: a row reopened while
            // it was in flight has been dropped from them and must stay dropped.
            const rows = this.state.inboxDone?.items ?? done.items;
            const skip = new Set(
                [...rows, ...(this.state.inboxItems ?? []).filter((item) => !inDone(item))].map((item) => item.id),
            );
            this.patch({
                inboxDone: {
                    items: [...rows, ...items.filter((item) => !skip.has(item.id))],
                    nextCursor: next_cursor,
                    loading: false,
                },
            });
        } catch (error) {
            if (this.api !== api || this.trackerInboxDoneGen !== gen) return;
            const kept = this.state.inboxDone ?? done;
            this.patch({ inboxDone: { ...kept, loading: false, error: errorMessage(error) } });
        }
    }

    // PUT is an upsert by name and idempotent by construction, so no Idempotency-Key: a retried
    // save writes the same memory again. The list is reloaded rather than patched from the answer
    // so the row order (by name) and any concurrent edits from an agent stay authoritative.
    public async saveMemory(name: string, body: MemoryWrite): Promise<boolean> {
        const api = this.api;
        if (!api) return false;
        try {
            await api.putMemory(name, body);
        } catch (error) {
            if (this.api === api) this.patch({ trackerError: errorMessage(error) });
            return false;
        }
        if (this.api !== api) return true;
        await this.loadMemories();
        return true;
    }

    public async deleteMemory(name: string): Promise<boolean> {
        const api = this.api;
        if (!api) return false;
        try {
            await api.deleteMemory(name);
        } catch (error) {
            if (this.api === api) this.patch({ trackerError: errorMessage(error) });
            return false;
        }
        if (this.api !== api) return true;
        if (this.state.trackerView?.selectedMemoryName === name) this.closeTrackerMemory();
        await this.loadMemories();
        return true;
    }

    public async closeTrackerItem(
        id: number | string,
        resolution: TrackerResolution,
        comment?: string,
    ): Promise<boolean> {
        const api = this.api;
        if (!api) return false;
        let closed;
        try {
            closed = await api.closeItem(id, { resolution, comment }, crypto.randomUUID());
        } catch (error) {
            if (this.api === api) this.patch({ trackerError: errorMessage(error) });
            return false;
        }
        if (this.api !== api) return true;
        if (closed) this.waitingAnswers?.observe(closed.item);
        if (this.isSelectedTrackerItem(id)) await this.loadItem(id);
        if (this.inboxTracked()) await this.loadInbox();
        if (this.state.inboxDone) void this.loadInboxDone();
        if (this.state.missions) await this.loadMissions();
        return true;
    }

    public async reopenTrackerItem(id: number | string, comment?: string): Promise<boolean> {
        const api = this.api;
        if (!api) return false;
        try {
            await api.reopenItem(id, { comment }, crypto.randomUUID());
        } catch (error) {
            if (this.api === api) this.patch({ trackerError: errorMessage(error) });
            return false;
        }
        if (this.api !== api) return true;
        if (this.isSelectedTrackerItem(id)) await this.loadItem(id);
        if (this.inboxTracked()) await this.loadInbox();
        if (this.state.inboxDone) void this.loadInboxDone();
        if (this.state.missions) await this.loadMissions();
        return true;
    }

    /** PATCH an item's labels — the seam the route-elsewhere toggle uses. Generic on purpose (the
     *  reserved-label constant lives in the tracker UI, not here). Returns false on failure, leaving
     *  state untouched so the caller can keep its optimistic UI honest. */
    public async setItemLabels(id: number | string, labels: string[]): Promise<boolean> {
        const api = this.api;
        if (!api) return false;
        try {
            await api.patchItem(id, { labels });
        } catch (error) {
            if (this.api === api) this.patch({ trackerError: errorMessage(error) });
            return false;
        }
        if (this.api !== api) return true;
        if (this.isSelectedTrackerItem(id)) await this.loadItem(id);
        if (this.inboxTracked()) await this.loadInbox();
        if (this.state.missions) await this.loadMissions();
        return true;
    }

    public async moveItemToMission(id: number | string, mission: number): Promise<boolean> {
        const api = this.api;
        if (!api) return false;
        try {
            await api.patchItem(id, { mission });
        } catch (error) {
            if (this.api === api) this.patch({ trackerError: errorMessage(error) });
            return false;
        }
        if (this.api !== api) return true;
        if (this.isSelectedTrackerItem(id)) await this.loadItem(id);
        if (this.inboxTracked()) await this.loadInbox();
        if (this.state.missions) await this.loadMissions();
        return true;
    }

    // Mission counterpart of isSelectedTrackerItem: a mission mutation refetches its detail only while
    // that mission is still selected, so a late refetch can't supersede a newer selection's load. The
    // selection is a #num while mission mutators take the mission id, so an id matches through the
    // cached detail of the selected mission (selecting a different mission clears that cache).
    private isSelectedTrackerMission(id: number | string): boolean {
        const selected = this.state.trackerView?.selectedMissionId;
        if (selected == null) return false;
        const key = String(id).replace(/^#/, "");
        if (String(selected) === key) return true;
        const cached = this.state.trackerMission?.mission;
        return !!cached && cached.num === selected && cached.id === key;
    }

    public setMissionFacts(id: string | number, fields: FactsPatch): Promise<string | null> {
        return this.patchTrackerMission(id, fields);
    }

    public keepMissionOut(id: string, kept_out: boolean, share?: import("./types").FilingShare) {
        return this.patchTrackerMission(id, { kept_out, ...(share && { shared_seen: share.seen }) }, share);
    }

    public async createProjectMission(
        project: Project,
        title: string,
        convoId: string,
        key: string,
        share?: import("./types").FilingShare,
    ): Promise<string | null> {
        const api = this.api;
        const { createProjectMission } = await import("./new/project/create-mission");
        return createProjectMission(this, this.api === api ? api : undefined, project, title, convoId, key, share);
    }

    private async patchTrackerMission(
        id: number | string,
        fields: Parameters<JournalApi["patchMission"]>[1],
        share?: import("./types").FilingShare,
    ): Promise<string | null> {
        const api = this.api;
        if (!api) return "Not signed in.";
        try {
            await api.patchMission(id, fields, crypto.randomUUID());
        } catch (error) {
            if (share) {
                const { filingConflict } = await import("./new/project/filing-error");
                if (filingConflict(error, share)) return "";
            }
            return errorMessage(error);
        }
        if (this.api !== api) return null;
        if (this.isSelectedTrackerMission(id)) await this.loadMission(id);
        if (this.state.missions) await this.loadMissions();
        return null;
    }

    public async closeTrackerMission(id: number | string, summary: string): Promise<string | null> {
        const api = this.api;
        if (!api) return "Not signed in.";
        try {
            await api.closeMission(id, { summary }, crypto.randomUUID());
        } catch (error) {
            if (this.api === api) this.patch({ trackerError: errorMessage(error) });
            return errorMessage(error);
        }
        if (this.api !== api) return null;
        if (this.isSelectedTrackerMission(id)) await this.loadMission(id);
        if (this.state.missions) await this.loadMissions();
        return null;
    }

    // ── Project filing (the Mac's "New project", "Move to project…" and "Merge into…"). ──

    /**
     * "New project": creates it, refreshes the Projects home and opens the new project's page. A
     * failure comes back with its reason for the sheet to show beside what was typed, rather than
     * on the tracker's banner, so the sheet stays open with nothing lost.
     */
    public async createTrackerProject(title: string, body = ""): Promise<{ project: Project } | { error: string }> {
        const api = this.api;
        if (!api) return { error: "Not signed in." };
        let project: Project;
        try {
            ({ project } = await api.createProject({ title: title.trim(), body: body.trim() }, crypto.randomUUID()));
        } catch (error) {
            return { error: errorMessage(error) };
        }
        if (this.api !== api) return { project };
        await this.loadProjects();
        this.openTrackerProject(project.num);
        return { project };
    }

    /**
     * "Move to project…": files the mission into another open project, then refetches what shows
     * it — the mission page when it is the one shown, the missions and projects lists when loaded,
     * and the open project page (which it may just have left). Resolves to why it did not move, for
     * the sheet (which stays open over the pane's banner) to show, or null once moved.
     */
    public async moveTrackerMission(
        missionId: string,
        projectId: string,
        share?: import("./types").FilingShare,
    ): Promise<string | null> {
        const api = this.api;
        if (!api) return "Not signed in.";
        try {
            await api.patchMission(
                missionId,
                { project: projectId, ...(share && { shared_seen: share.seen }) },
                crypto.randomUUID(),
            );
        } catch (error) {
            const { filingConflict, projectFilingFailure } = await import("./new/project/filing-error");
            return filingConflict(error, share) ? "" : projectFilingFailure(error, "move");
        }
        if (this.api !== api) return null;
        await Promise.all([
            this.isSelectedTrackerMission(missionId) ? this.loadMission(missionId) : undefined,
            this.state.missions ? this.loadMissions() : undefined,
            this.state.projects ? this.loadProjects() : undefined,
            this.state.trackerProject ? this.loadProject(this.state.trackerProject.project.num) : undefined,
        ]);
        return null;
    }

    /**
     * "Merge into…": the journal moves every mission of `sourceId` to `intoId` and closes the
     * source as merged. The page follows its missions to the project they went into, when the
     * source's page is still the one shown. The journal lets the user merge, and of the agents
     * only the Coordinator. Resolves to why it did not merge, for the sheet to show (the page
     * stays), or null once merged.
     */
    public async mergeTrackerProject(
        sourceId: string,
        intoId: string,
        confirmShared?: boolean,
        share?: import("./types").FilingShare,
    ): Promise<string | null> {
        const api = this.api;
        if (!api) return "Not signed in.";
        if (sourceId === intoId) return "A project cannot merge into itself.";
        let into: Project;
        try {
            ({ project: into } = await api.mergeProject(sourceId, intoId, confirmShared, share?.seen));
        } catch (error) {
            const { filingConflict, projectFilingFailure } = await import("./new/project/filing-error");
            return filingConflict(error, share) ? "" : projectFilingFailure(error, "merge");
        }
        if (this.api !== api) return null;
        const shown = this.state.trackerProject?.project;
        if (shown?.id === sourceId && this.state.trackerView?.selectedProjectId === shown.num) {
            this.openTrackerProject(into.num);
        }
        await Promise.all([this.loadProjects(), this.state.missions ? this.loadMissions() : undefined]);
        return null;
    }

    /** The projects timeline (Projects in the new look). Each read throws when signed out or on a
     *  failed request; the screen that asked shows the failure and offers a retry. */
    public async fetchMissionFiles(...args: Parameters<JournalApi["missionFiles"]>) {
        return this.api?.missionFiles(...args);
    }

    public async fetchTimelineProject(id: string): Promise<TimelineProjectSummary> {
        return this.timelineApi().timelineProject(id);
    }

    public async fetchTimelineProjectHistory(id: string, before?: string): Promise<TimelineProjectHistoryPage> {
        return this.timelineApi().timelineProjectHistory(id, before);
    }

    public async fetchTimelineWeeks(
        before?: string | null,
    ): Promise<{ weeks: TimelineWeekSummary[]; next_before: string | null }> {
        return this.timelineApi().timelineWeeks(before);
    }

    public async fetchTimelineWeek(week: string): Promise<TimelineWeek> {
        return this.timelineApi().timelineWeek(week);
    }

    public async fetchTimelineList(kind: "quiet" | "long"): Promise<{ total: number; rows: TimelineListRow[] }> {
        return this.timelineApi().timelineList(kind);
    }

    public async fetchTimelineFinished(before?: string | null): Promise<TimelineFinishedPage> {
        return this.timelineApi().timelineFinished(before);
    }

    /** "Shared with you" on Projects: the missions other people share with this user. Throws when
     *  signed out or on a failed request (an older journal without the shared list included). */
    public async fetchSharedMissions(): Promise<SharedMission[]> {
        const out = await this.timelineApi().sharedMissions();
        return Array.isArray(out?.missions) ? out.missions : [];
    }

    /** One shared mission's detail, by its `ms_…` id, for the shared mission page. */
    public async fetchSharedMission(id: string): Promise<MissionDetail> {
        return this.timelineApi().mission(id);
    }

    public timelineApi(): JournalApi {
        const api = this.api;
        if (!api || !this.canReadTimeline) throw new Error("Not signed in.");
        return api;
    }

    /**
     * "Rename…" on a project page: saves the fields given, then refetches the page and the projects
     * list. Resolves to why it did not, for the sheet to show, or null once saved.
     */
    public renameTrackerProject(projectId: string, change: ProjectLook & { title?: string }): Promise<string | null> {
        const { title } = change;
        return this.patchTrackerProject(projectId, title === undefined ? change : { ...change, title: title.trim() });
    }

    public setProjectStatus(projectId: string, status: string): Promise<string | null> {
        return this.patchTrackerProject(projectId, { status });
    }

    public setProjectFacts(projectId: string, fields: FactsPatch): Promise<string | null> {
        return this.patchTrackerProject(projectId, fields);
    }

    private async patchTrackerProject(
        projectId: string,
        fields: FactsPatch & ProjectLook & { title?: string; status?: string },
    ): Promise<string | null> {
        const api = this.api;
        if (!api) return "Not signed in.";
        if (fields.title === "") return "A project needs a name.";
        let project: Project;
        try {
            ({ project } = await api.patchProject(projectId, fields));
        } catch (error) {
            return errorMessage(error);
        }
        if (this.api !== api) return null;
        const detail = this.state.trackerProject;
        const listed = this.state.projects?.find((entry) => entry.id === projectId);
        project = keepNewerProjectStatus(keepNewerProjectStatus(project, detail?.project), listed);
        this.patch({
            projects: this.state.projects?.map((entry) => (entry.id === projectId ? project : entry)),
            trackerProject: detail?.project.id === projectId ? { ...detail, project } : detail,
        });
        await Promise.all([
            this.state.projects ? this.loadProjects() : undefined,
            this.state.trackerProject?.project.id === projectId
                ? this.loadProject(this.state.trackerProject.project.num)
                : undefined,
        ]);
        return null;
    }

    /**
     * "Close project…": closes the project (its missions stay as they are) and returns to the
     * Projects home when its page is the one shown. Resolves to why it did not close, or null.
     */
    public async closeTrackerProject(projectId: string, summary: string): Promise<string | null> {
        const api = this.api;
        if (!api) return "Not signed in.";
        try {
            await api.closeProject(projectId, summary.trim() || "Closed.");
        } catch (error) {
            return errorMessage(error);
        }
        if (this.api !== api) return null;
        if (this.state.trackerProject?.project.id === projectId) {
            this.openTrackerView({ view: "missions", itemId: null, missionId: null, projectId: null });
        }
        await this.loadProjects();
        return null;
    }

    /**
     * "Ask the Coordinator about this": sends the Coordinator a request about the project. Resolves
     * false when there is no Coordinator conversation or the message did not go.
     */
    public async askCoordinatorAboutProject(title: string): Promise<boolean> {
        const convoId = await this.coordinatorConversationId();
        if (!convoId) return false;
        return this.sendMessage(`Tell me about the project “${title}”: where it is and what is next.`, convoId);
    }

    // WS invalidation for tracker markers (`item` / `mission` / `milestone` journal frames).
    // A marker is a change connected clients must reflect without re-polling; we refetch ONLY the
    // tracker data the OPEN pane is showing. A closed pane fetches nothing: reopening it remounts the
    // pane, which reloads the lists and the selection itself. The inbox refetch is coalesced (see
    // scheduleInboxRefetch). The missions list refetch is coalesced the same way. `mission` is treated as pure invalidation. Item/mission numbers on the
    // wire are the human #num; milestone markers carry `mission_num` for their parent mission.
    private handleTrackerMarker(event: JournalEvent): void {
        if (event.type === "item") {
            const num = asNumber(event.payload.num);
            this.bumpTrackerItemRevision(num);
            this.waitingAnswers?.refresh(this, num);
        }
        // The inbox feeds the For you badge on the rail, so it follows item markers even while the
        // pane is closed; everything else is refetched only for an open pane.
        if (event.type === "item" && (this.inboxTracked() || this.state.inboxDone)) this.scheduleInboxRefetch();
        if (event.type === "item" && this.state.chatTasks?.open) this.scheduleChatTasksRefetch();
        // The header chip of the conversation on screen follows the mission markers that concern it
        // (see missionMarkerConcernsChip) whether or not the pane is open — also while its first load
        // is in flight (the newer load supersedes it) or after a failed one.
        if (event.type === "mission" && this.missionMarkerConcernsChip(event)) {
            // A load already in flight predates the marker: it may neither publish nor cache.
            this.conversationMissionsGen += 1;
            if (this.state.selectedConversationId)
                this.conversationMissionsCacheGen.delete(this.state.selectedConversationId);
            this.scheduleConversationMissionsRefetch();
        }
        if (!this.state.trackerView?.open) return;
        // The open item's `working` block follows the conversation that owns it: a turn starting
        // or ending there changes what the thread's indicator should say, and no item marker
        // announces it.
        if (event.type === "session_status") {
            const open = this.state.trackerItem?.item;
            if (open && open.origin_convo_id === event.convo_id) this.scheduleItemWorkingRefetch(open.num);
            return;
        }
        if (event.type === "item") {
            const num = asNumber(event.payload.num, 0);
            if (num && this.state.trackerItem && this.state.trackerItem.item.num === num) {
                void this.loadItem(num);
            }
            // A mission's open-item and needs-you counts, and its detail's item list, derive from its
            // items, but an item marker does not carry the mission, so refresh whatever is loaded.
            if (this.state.missions || this.state.trackerMission || this.state.projects)
                this.scheduleMissionsRefetch({ detail: true });
            return;
        }
        if (event.type === "mission") {
            const num = asNumber(event.payload.num, 0);
            if (num && this.state.trackerMission && this.state.trackerView?.selectedMissionId === num) {
                void this.loadMission(num);
            }
            if (this.state.missions || this.state.projects) this.scheduleMissionsRefetch();
            return;
        }
        // A memory marker (spec 2026-09-27 memories) is pure invalidation; the journal may append
        // it to two conversations (the writer's and the Coordinator's), so it is coalesced like the
        // inbox refetch and a pair costs one GET /memories.
        if (event.type === "memory") {
            if (this.state.memories) this.scheduleMemoriesRefetch();
            return;
        }
        if (event.type === "milestone") {
            const missionNum = asNumber(event.payload.mission_num, 0);
            if (missionNum && this.state.trackerMission && this.state.trackerView?.selectedMissionId === missionNum) {
                void this.loadMission(missionNum);
            }
            if (this.state.missions || this.state.projects) this.scheduleMissionsRefetch();
        }
    }

    // Coalesce marker-driven inbox refetches: the first marker arms a short timer and any marker that
    // lands before it fires rides along, so a burst costs one paginated walk. The conditions are
    // re-checked when the timer fires, since the pane may have closed (or the session ended) since.
    private scheduleInboxRefetch(): void {
        if (this.trackerInboxRefetchTimer !== undefined) return;
        this.trackerInboxRefetchTimer = window.setTimeout(() => {
            this.trackerInboxRefetchTimer = undefined;
            if (this.inboxTracked()) void this.loadInbox();
            if (this.state.inboxDone) void this.loadInboxDone();
        }, 250);
    }

    // A turn ending and the queued one starting arrive back to back; one read covers both. The timer
    // serves one item: an event for a different open item replaces it, so that item's read is not
    // lost to a timer armed for the one before. The item may have been closed by the time it fires.
    private scheduleItemWorkingRefetch(num: number): void {
        if (this.trackerItemWorkingRefetchTimer !== undefined) {
            if (this.trackerItemWorkingRefetchNum === num) return;
            window.clearTimeout(this.trackerItemWorkingRefetchTimer);
        }
        this.trackerItemWorkingRefetchNum = num;
        this.trackerItemWorkingRefetchTimer = window.setTimeout(() => {
            this.trackerItemWorkingRefetchTimer = undefined;
            if (this.state.trackerView?.open && this.state.trackerItem?.item.num === num) void this.loadItem(num);
        }, 250);
    }

    private scheduleMemoriesRefetch(): void {
        if (this.trackerMemoriesRefetchTimer !== undefined) return;
        this.trackerMemoriesRefetchTimer = window.setTimeout(() => {
            this.trackerMemoriesRefetchTimer = undefined;
            if (this.state.trackerView?.open && this.state.memories) void this.loadMemories();
        }, 250);
    }

    private scheduleMissionsRefetch(opts: { detail?: boolean } = {}): void {
        if (opts.detail) this.trackerMissionRefetchPending = true;
        if (this.trackerMissionsRefetchTimer !== undefined) return;
        this.trackerMissionsRefetchTimer = window.setTimeout(() => {
            this.trackerMissionsRefetchTimer = undefined;
            const detail = this.trackerMissionRefetchPending;
            this.trackerMissionRefetchPending = false;
            // Nothing while closed. The missions list stays fresh on every tab (the rail's Projects badge
            // reads it), but the Memories tab shows no project or mission page, so the projects and the
            // selected project and mission are skipped there (see TrackerPane's priming effect for the
            // same reasoning).
            const view = this.state.trackerView;
            if (!view?.open) return;
            if (this.state.missions) void this.loadMissions();
            if (view.view === "memories" || view.view === "docs") return;
            // Projects roll up their missions (protocol: refresh on any mission marker).
            if (this.state.projects) void this.loadProjects();
            const selectedProject = view.selectedProjectId;
            if (selectedProject != null && this.state.trackerProject?.project.num === selectedProject) {
                void this.loadProject(selectedProject);
            }
            const selected = view.selectedMissionId;
            if (detail && selected != null && this.state.trackerMission?.mission?.num === selected) {
                void this.loadMission(selected);
            }
        }, 250);
    }

    private async startSession(session: Session): Promise<void> {
        this.sessionGen += 1;
        this.waitingAnswers?.clear();
        this.approvalKeysRead = undefined;
        if (this.state.approvalSetupEligible) this.patch({ approvalSetupEligible: undefined });
        this.avatarPreviews?.clear();
        this.devicesRead = undefined;
        this.boxAvatarStamps.clear();
        this.boxAvatarSaves.clear();
        this.cancelLinkedNumber();
        this.trackerItemRevisions.clear();
        this.trackerLinkCache.clear();
        // In case a logout before this one failed part of the way.
        this.loggingOut = false;
        this.pinImportStarted = false;
        this.stagedPins = null;
        for (const name of SYNCED_NAMES) this.onJournal[name] = readSince(name, session) !== undefined;
        this.settingsConfirmed = undefined;
        this.storeHydrated = allStores(true);
        const writeProbeKey = `${archiveStore.storageKey(session)}:__wprobe__`;
        let storeWritable = false;
        try {
            localStorage.setItem(writeProbeKey, "1");
            localStorage.removeItem(writeProbeKey);
            storeWritable = true;
        } catch {
            // The bootstrap reads below may still succeed, but writes are unavailable.
        }
        this.storeWritable = allStores(storeWritable);
        for (const controller of this.inFlightUploads.values()) controller.abort();
        this.inFlightUploads.clear();
        this.uploadConvos.clear();
        this.dismissedAttachments.clear();
        this.undiscarded.clear();
        this.pendingFiles.clear();
        this.transientAttachmentErrors.clear();
        this.clearOutboxPumpState();
        this.stopWatchingFocus?.();
        this.stopWatchingFocus = undefined;
        this.connection?.stop();
        this.database?.close();
        this.defaultsServer = undefined;
        this.defaultsPending.clear();
        this.defaultsSaving.clear();
        this.peopleReplay?.controller.abort();
        this.peopleReplay = undefined;
        this.api = new JournalApi(session.serverUrl, session.token);
        this.database = await JournalDatabase.open(session.serverUrl, session.userId, session.username);
        this.database.marked = this.countsMark;

        let cursor = await this.database.cursor();
        const freshInstall = cursor === undefined;
        let initialSnapshot: SnapshotResponse | undefined;
        this.firstSnapshotMissing = false;
        if (freshInstall) {
            try {
                initialSnapshot = await this.snapshotWithin(
                    this.api,
                    RESYNC_SNAPSHOT_TIMEOUT_MS,
                    "The server took too long to answer.",
                );
            } catch (error) {
                // A refused token ends the session. Anything else (no network, a slow or failing
                // server) keeps it: the connection fetches the snapshot as soon as it gets through.
                if (isAuthRefusal(error)) throw error;
                console.warn("matron: first snapshot deferred", error);
                this.firstSnapshotMissing = true;
            }
            if (initialSnapshot) {
                await this.database.replaceWithSnapshot(initialSnapshot);
                cursor = initialSnapshot.seq;
            }
        }
        try {
            if (this.firstSnapshotMissing) {
                // Nothing stored yet to backfill.
            } else if (freshInstall && initialSnapshot && typeof this.database.markBackfillDone === "function") {
                await this.database.markBackfillDone(initialSnapshot);
            } else if (
                typeof this.database.backfillDone === "function" &&
                !(await this.database.backfillDone()) &&
                (typeof this.database.outcomeBackfillDue !== "function" || (await this.database.outcomeBackfillDue()))
            ) {
                await this.database.backfillParentLinks(
                    await this.snapshotWithin(this.api, BACKFILL_SNAPSHOT_TIMEOUT_MS, "snapshot backfill timeout"),
                );
            }
        } catch (error) {
            const permanent = error instanceof Error && error.message.startsWith("malformed");
            if (permanent) await this.database.recordBackfillError(String(error)).catch(() => undefined);
            console.warn(`matron: subchat backfill deferred (${permanent ? "permanent" : "transient"})`, error);
        }
        await this.reconcilePersistedOwnMessages(this.database);
        const outbox = await this.database.outbox();
        // Attachments queued before a reload still have their bytes stored and simply carry on.
        // One without them (queued by a build that kept the bytes in memory) can never upload.
        if (typeof this.database.storedMediaIds === "function") {
            this.storedMediaKnown = true;
            try {
                for (const localId of await this.database.storedMediaIds()) this.storedMedia.add(localId);
            } catch (error) {
                // Not knowing is not the same as gone: the rows are left to try their upload, which
                // reads each one's bytes itself and fails only the ones that really have none.
                this.storedMediaKnown = false;
                console.warn("matron: queued attachments unreadable", error);
            }
        }
        const otherTabs = await this.otherTabsOf(outbox);
        for (const message of outbox) {
            this.lastCreatedAt = Math.max(this.lastCreatedAt, message.createdAt);
            if (message.command && message.attachState !== "error" && this.isStaleCommand(message, otherTabs)) {
                // Typed before a reload and never confirmed: it is not sent now, long after.
                await this.database
                    .addToOutbox({
                        ...message,
                        attachState: "error",
                        errorKind: "send_failed",
                        errorMessage: DROPPED_COMMAND_NOTICE,
                    })
                    .catch(() => undefined);
                continue;
            }
            if (message.attachState !== "uploading" || !this.storedMediaKnown || this.storedMedia.has(message.localId))
                continue;
            // A later build may keep the file its own way, and uploads it when it is back.
            if (this.database.newer) continue;
            try {
                await this.database.addToOutbox({
                    ...message,
                    attachState: "error",
                    errorKind: "upload_failed",
                });
            } catch {
                this.transientAttachmentErrors.set(message.localId, {
                    ...message,
                    attachState: "error",
                    errorKind: "storage_failed",
                    canRetry: false,
                });
            }
        }

        // A snapshot has every name there is, and leaves them out when there are none.
        const stored = initialSnapshot ? applyLabels(new Map(), initialSnapshot.labels) : readStoredLabels(session);
        this.labelsAt = stored?.at ?? 0;
        const chatLabels = (this.journalLabels = stored?.labels ?? null);
        this.savingLabels = [];
        const conversations = withLabels(await this.database.conversations(), chatLabels);
        const storedConversationId = storedSelectedConversation(session);
        const sets = this.rereadIds(session, false);
        const { archivedIds, pinnedIds, collapsedSubagentParentIds } = sets;
        const bootstrapReadFailed = this.storageUnavailable(this.firstUnreadableStore());
        const selectedConversation = firstSelectableConversation(
            conversations,
            storedConversationId,
            archivedIds,
            collapsedSubagentParentIds,
            opensFirstChat(),
        );
        const agents = initialSnapshot?.agents ?? (await this.database.snapshotAgents?.()) ?? [];
        this.state = {
            ...blankState(),
            phase: "signed-in",
            config: this.state.config,
            session,
            conversations,
            chatLabels,
            agents,
            ...sets,
            preferencesUnavailable: bootstrapReadFailed,
            selectedConversationId: selectedConversation?.id,
            // The last adopted journal pins, until hello_ok brings the current list — unless
            // browser-local pins still await their carry-over (they show until it lands).
            journalPins: pinnedIds.size > 0 && !pinImportDone(session) ? null : readCachedPins(session),
        };
        this.state.boxAvatars = this.mergeBoxAvatars(agents);
        if (this.storageListener) window.removeEventListener("storage", this.storageListener);
        this.storageListener = (event: StorageEvent): void => {
            const currentSession = this.state.session;
            if (!currentSession) return;
            if (event.key === SESSION_KEY) {
                // Another tab signed out, or signed in as someone else: this tab's session is
                // over too, rather than carrying on with a token the user has let go of.
                const next = storedSession();
                if (!next || next.token !== currentSession.token) void this.logout("You signed out in another tab.");
                return;
            }
            const flagStore = FLAG_ENTRIES.find(([, [store]]) => event.key === store.storageKey(currentSession));
            if (!flagStore) return;
            const [field, [store, key]] = flagStore;
            const read = store.read(currentSession);
            this.storeHydrated[key] = read.ok;
            if (read.ok) this.storeWritable[key] = true;
            else this.logStorageDiag("read_fail", key, false);
            this.patch({
                ...(read.ok ? { [field]: read.ids } : {}),
                preferencesUnavailable: this.storageUnavailable(key),
            });
            if (!read.ok) return;
            const selected = this.state.selectedConversationId;
            if (key === "archive" && selected && read.ids.has(selected)) this.clearSelection();
            // Mirror the local toggle: a cross-tab collapse can hide the selected child too.
            if (key === "collapsed") this.foldSelectionUnderCollapsedParent();
        };
        window.addEventListener("storage", this.storageListener);
        window.removeEventListener("online", this.resumeQueuedUploads);
        window.addEventListener("online", this.resumeQueuedUploads);
        this.emit();
        if (selectedConversation) await this.selectConversation(selectedConversation.id, { clearUnread: false });

        // Bind every callback to the session that created this connection. A stopped connection
        // keeps draining its processing queue, so a frame or snapshot_required queued before
        // logout can run after the next session started, and the handlers read the client's
        // current database and api: an unbound snapshot_required would replace the new session's
        // journal, and an unbound revoke would sign the new account out.
        const connectionGen = this.sessionGen;
        const current = (): boolean => this.sessionGen === connectionGen;
        this.lastViewing = undefined;
        this.connection = new JournalConnection(session.serverUrl, session.token, {
            canSuspend: () => this.suspendGuard?.() ?? false,
            cursor: async () => (await this.database?.cursor()) ?? cursor ?? 0,
            helloSince: () => ({
                archive_since: readSince("archive", session) ?? 0,
                unread_marks_since: readSince("unread_marks", session) ?? 0,
                labels_since: this.labelsAt,
            }),
            onFrame: async (frame) => {
                if (current()) await this.handleFrame(frame);
            },
            onJournalBatch: async (frames) => {
                if (current()) await this.handleJournalBatch(frames);
            },
            onReady: async (hello) => {
                if (current()) await this.handleReady(hello);
            },
            onSnapshotRequired: async () => {
                if (current()) await this.replaceSnapshot();
            },
            needsSnapshot: () => current() && this.firstSnapshotMissing,
            onRevoked: () => {
                if (current()) void this.logout("This device was revoked. Sign in again to continue.");
            },
            onState: (connection) => {
                if (!current()) return;
                // Whatever was sent on the previous connection may not have arrived: the next
                // welcome sends the outbox again, in order, before anything newer.
                this.dispatched.clear();
                this.flushEpoch += 1;
                if (this.liveCommands.size > 0) {
                    this.liveCommands.clear();
                    void this.failStaleCommands();
                }
                this.outboxFlushing = connection === "online";
                this.patch({ connection });
            },
            onSuspend: () => {
                if (current()) this.suspendLiveStreams();
            },
        });
        this.stopWatchingFocus = watchTabFocus(window, document, () => this.onTabViewChange());
        this.connection.start();
        // Purge expired live tool logs once the session is up, not before the first paint: it walks
        // every cached row, and the store holds every row this device has received, so awaiting it
        // kept a long-lived device on a blank screen for seconds. Reads already apply the TTL, so
        // nothing expired is shown meanwhile; this only drops stale payloads from disk.
        const expiringDatabase = this.database;
        void expiringDatabase.expireToolLogs().catch((error) => {
            if (this.database === expiringDatabase) console.warn("matron: tool-log expiry deferred", error);
        });
        // The new shell owns initial addresses and their canonical history entries.
        if (getLook("shell") !== "new") void this.openPathLink();
        void this.backfillRoomMembership();
        // A browser that holds a passkey for this account learns at once whether this sign-in may
        // use it; every other browser reads the keys only where they are shown.
        if (readStoredPasskey(session)) void this.loadApprovalKeys();
    }

    /**
     * Once per browser: a store that synced before room membership was kept reads one snapshot,
     * a few seconds after start-up, and copies each room's membership onto its rows, so the
     * chat header's Rooms control works without waiting for the next full snapshot. Leaves the
     * live sync alone; a failure just tries again on the next start.
     */
    private async backfillRoomMembership(): Promise<void> {
        const database = this.database;
        const api = this.api;
        const gen = this.sessionGen;
        const current = (): boolean => this.sessionGen === gen && this.database === database;
        if (!database || !api || typeof database.roomMembershipBackfillDue !== "function") return;
        try {
            if (!(await database.roomMembershipBackfillDue())) return;
            await new Promise((resolve) => window.setTimeout(resolve, MEMBERSHIP_BACKFILL_DELAY_MS));
            // A full snapshot meanwhile (a resync) already brought the membership.
            if (!current() || !(await database.roomMembershipBackfillDue())) return;
            const snapshot = await api.snapshot();
            if (!current()) return;
            await database.backfillRoomMembership(snapshot);
            if (!current()) return;
            const stored = new Map((await database.conversations()).map((row) => [row.id, row]));
            if (!current()) return;
            // Only the membership changed: copy it onto the rows on screen, leaving the rest of
            // each row as the live sync has it.
            this.patch({
                conversations: this.state.conversations.map((row) => {
                    const membership = stored.get(row.id);
                    return membership?.participant_convos === undefined
                        ? row
                        : {
                              ...row,
                              participants: membership.participants,
                              participant_convos: membership.participant_convos,
                          };
                }),
            });
        } catch (error) {
            console.warn("matron: room membership backfill deferred", error);
        }
    }

    /**
     * Opens the `/u/<name>/<n>` link the page was loaded at, once, after the first sign-in. Only
     * the signed-in user's own numbers open: the tracker shows that user's rows, so another user's
     * number would open the wrong row. Such a link says so rather than leaving the page silently
     * on the user's own tracker. A number that names nothing says so too.
     */
    /** The `/u/<name>/<n>` link the page was loaded at is still waiting for openPathLink. */
    public hasPendingPathLink(): boolean {
        return this.pathLink !== null;
    }

    public async openPathLink(
        current = (): boolean => true,
        opened?: () => void,
    ): Promise<NumberLinkOpenOutcome | undefined> {
        const link = this.pathLink;
        const user = this.state.session?.username;
        if (!link || !user) return;
        this.pathLink = null;
        if (link.user !== user) {
            // The web tracker's detail actions are own-number based. Resolve under the linked
            // owner, but never open a foreign hit as one of our own rows.
            const { signal } = this.beginLinkedNumber();
            const outcome = await this.lookupNumber(link.num, signal, link.user);
            if (signal.aborted || !current()) return;
            this.patch({
                controlError: outcome.status === "found" ? othersLinkMessage(link) : numberLinkError(link.num, outcome),
            });
            return outcome.status === "found"
                ? "others"
                : outcome.status === "failed" && outcome.server
                  ? "server"
                  : outcome.status;
        }
        return this.openLinkedNumber(link.num, current, opened);
    }

    /** Any newer navigation intent supersedes a pending generic link, even to the same view. */
    public cancelLinkedNumber(): void {
        const intent = this.linkedNumber;
        this.linkedNumber = undefined;
        intent?.abort();
    }

    public beginLinkedNumber(): AbortController {
        this.cancelLinkedNumber();
        return (this.linkedNumber = new AbortController());
    }

    /** The item endpoint is the fast path. Only a 404 asks which other kind owns the number. */
    public async resolveLinkedItem(
        num: number,
        current = (): boolean => true,
        signal?: AbortSignal,
    ): Promise<NumberLookupOutcome | { status: "item"; detail: NonNullable<ClientState["trackerItem"]> }> {
        try {
            const detail = await numberReadWithin((request) => this.readItem(num, request), signal);
            return detail?.item.num === num ? { status: "item", detail } : { status: "failed", server: true };
        } catch (error) {
            if (error instanceof JournalApiError && error.status === 404) {
                if (!current() || signal?.aborted) return { status: "failed" };
                const outcome = await this.lookupNumber(num, signal);
                // A failed item read contradicted by lookup is retryable, not missing.
                return outcome.status === "found" && outcome.hit.kind === "item"
                    ? { status: "failed", server: true }
                    : outcome;
            }
            if (isTrackerNotFound(error)) return { status: "none" };
            return error instanceof JournalApiError && error.status !== 0
                ? { status: "failed", server: true }
                : { status: "failed" };
        }
    }

    /** Opens an own-number link; notify the shell synchronously of the canonical destination. */
    public async openLinkedNumber(
        num: number,
        current = (): boolean => true,
        opened?: () => void,
    ): Promise<NumberLinkOpenOutcome | undefined> {
        const { signal } = this.beginLinkedNumber();
        const itemGen = this.trackerItemGen;
        const revision = this.trackerItemRevision(num);
        const outcome = await this.resolveLinkedItem(num, current, signal);
        if (signal.aborted || !current()) return;
        if (outcome.status === "item") {
            const sameItem = this.state.trackerView?.selectedItemId === num;
            const newerLoad = sameItem && this.trackerItemGen !== itemGen;
            this.openTrackerItem(num);
            // A selected-item refresh that started after the link owns the detail, even if
            // still in flight. A marker without a refresh also makes the preload stale.
            if (!newerLoad) {
                if (revision !== this.trackerItemRevision(num)) {
                    // A changed selection loads through TrackerPane's selection effect.
                    if (sameItem) void this.loadItem(num);
                } else {
                    this.trackerItemGen++;
                    this.patch({
                        trackerItem: outcome.detail,
                        trackerLoading: false,
                        itemLoadError: undefined,
                        trackerError: undefined,
                    });
                }
            }
            opened?.();
            return "opened";
        }
        if (outcome.status === "found" && this.openNumberHit(outcome.hit, num)) {
            opened?.();
            return "opened";
        }
        this.patch({ controlError: numberLinkError(num, outcome) });
        return outcome.status === "failed" ? (outcome.server ? "server" : "failed") : "none";
    }

    private setArchived(conversationId: string, archived: boolean): void {
        if (!this.setSynced("archive", conversationId, archived)) return;
        this.patch({ feedback: archived ? { kind: "archived", id: conversationId } : { kind: "unarchived" } });
        if (archived && conversationId === this.state.selectedConversationId) this.clearSelection();
    }

    // ── Journal-synced sets: archive and marked unread (src/journal/server-archive.ts) ──────────

    /** A tap that adds `id` to or removes it from a synced set: saved here, then sent to a journal
     *  that syncs the set. Returns whether it was saved. */
    private setSynced(name: SyncedSetName, id: string, on: boolean): boolean {
        const saved = this.setFlag(SYNCED[name], id, on);
        if (saved && this.onJournal[name]) void this.sendSynced(name, id, on);
        return saved;
    }

    /**
     * POST /archive or /unread-marks for a tap. Writes for one conversation go one at a time and
     * always carry the latest choice, so the journal ends where the user did. A refusal puts the row
     * back only while that refused state is still the user's latest choice. A refused unread mark
     * clear (opening a chat, Mark read) is left cleared without an error: the read is what counts.
     */
    private async sendSynced(name: SyncedSetName, conversationId: string, on: boolean): Promise<void> {
        // Keyed per session too, so a write still in flight from before a sign-in never carries this
        // session's choices.
        const gen = this.sessionGen;
        const key = gen + name + conversationId;
        this.wanted.set(key, on);
        if (this.sending.has(key)) return;
        const api = this.api;
        const session = this.state.session;
        if (!api || !session) return;
        // A choice still queued after a sign-out (which moves the generation at once, before the
        // api goes) is not sent through the old session.
        const owns = (): boolean => this.sessionGen === gen && this.api === api;
        this.sending.add(key);
        try {
            let sent: boolean | undefined;
            while (this.wanted.get(key) !== sent && owns()) {
                const want = this.wanted.get(key)!;
                // The set's cursor now: if it moves before a refusal, the journal has spoken since.
                const at = readSince(name, session);
                try {
                    // The count comes back in the live frame, in order with the messages.
                    await api.setSynced(name, [conversationId], want);
                    sent = want;
                } catch (error) {
                    // Signed out meanwhile, or a newer choice to send: the loop decides.
                    if (!owns() || this.wanted.get(key) !== want) continue;
                    this.wanted.delete(key);
                    if (readSince(name, session) !== at || (name === "unread_marks" && !want)) {
                        // A refused clear stays cleared, and a refusal after a journal change is
                        // not put back over it: either way the next hello asks for the whole set (a
                        // cursor of -1 reads as none), and the journal's state comes back.
                        writeSince(name, session, -1);
                        return;
                    }
                    this.writeSyncedIds(
                        name,
                        applyIdChanges(this.state[SYNCED[name]], [{ convo_id: conversationId, on: !want }]),
                    );
                    // Only a mark is left to refuse for unread marks (clears returned above).
                    const verb = name === "archive" ? (want ? "archive" : "unarchive") : "mark unread";
                    this.patch({ controlError: `Couldn't ${verb}: ${errorMessage(error)}` });
                    return;
                }
            }
            this.wanted.delete(key);
        } finally {
            this.sending.delete(key);
        }
    }

    /**
     * hello_ok's `archive` or `unread_marks`, on a journal that syncs the set. The first sync in
     * this browser asks for the whole set: the browser-local ids the journal does not have are
     * carried over (changes on another device meanwhile are kept too), and only then is the cursor
     * stored, so a failed carry-over is tried again on the next connect.
     */
    private async applyHelloSynced(name: SyncedSetName, hello: JournalControlFrame): Promise<void> {
        const delta = parseIdDelta(hello[name]);
        const session = this.state.session;
        const api = this.api;
        // A journal that does not answer `<name>_since` (older, or rolled back) keeps the
        // browser-local set; the stored cursor stays for when it syncs again.
        this.onJournal[name] = !!delta;
        if (!delta || !session || !api) return;
        // Signed out (or in again) meanwhile: nothing more from this hello. A sign-out moves the
        // generation at once, before the api goes.
        const gen = this.sessionGen;
        const owns = (): boolean => this.sessionGen === gen && this.api === api;
        // Counts as of the hello: right unless replayed messages follow, which count again. Taken
        // only once the set is adopted, with no wait before, so a read sent on connect sees the marks.
        const counts = async (): Promise<void> => {
            if (hello.seq === (await this.database?.cursor()) && owns()) await this.applyCounts(hello[name]);
        };
        if (readSince(name, session) !== undefined) {
            this.applySyncedDelta(name, delta);
            return counts();
        }
        const onJournal = applyIdChanges(new Set<string>(), delta.changes);
        const local = FLAGS[SYNCED[name]][0].read(session);
        // A marked-unread row the journal has cleared (marked and read elsewhere) is not imported.
        const known = name === "archive" ? onJournal : new Set(delta.changes.map((change) => change.convo_id));
        // An unreadable local set is not replaced: the carry-over waits for the next connect.
        if (!local.ok) return;
        const toImport = [...local.ids].filter((id) => !known.has(id));
        if (!this.writeSyncedIds(name, new Set([...onJournal, ...toImport]))) return;
        await counts();
        try {
            for (const batch of idBatches(toImport)) {
                // An id taken out of the set meanwhile (unarchived, read) is not sent back.
                const still = batch.filter((id) => this.state[SYNCED[name]].has(id));
                if (still.length && owns()) await api.setSynced(name, still, true);
            }
        } catch {
            return;
        }
        if (owns()) writeSince(name, session, delta.at);
    }

    /** A live `archive` or `unread_marks` frame, or hello_ok's changes since the stored cursor. */
    private applySyncedDelta(name: SyncedSetName, delta: IdDelta): void {
        const session = this.state.session;
        if (!session) return;
        this.onJournal[name] = true;
        const ids = this.state[SYNCED[name]];
        const next = applyIdChanges(ids, delta.changes);
        // The cursor only moves once the set it describes is saved, so a reload never skips a change.
        // An unwritable store may hold less than is shown, so an unchanged set is written again too.
        const unsaved = next !== ids || !this.storeWritable[FLAGS[SYNCED[name]][1]];
        if (unsaved && !this.writeSyncedIds(name, next)) return;
        const since = readSince(name, session);
        if (since !== undefined && delta.at > since) writeSince(name, session, delta.at);
    }

    /** The journal's `unread_count` for each marked-unread change in `raw` (`{changes}`) that
     *  carries one (it counts a marked chat with nothing unread as 1), saved and shown. An older
     *  journal sends none. */
    private async applyCounts(raw: unknown): Promise<void> {
        const db = this.database;
        let saved = false;
        const changes = (raw as { changes?: unknown } | undefined)?.changes;
        for (const change of Array.isArray(changes) ? changes : []) {
            const count = change?.unread_count;
            if (db && typeof change.convo_id === "string" && Number.isInteger(count) && count >= 0) {
                // No read point (-1): an unknown one stays unknown, a known one is kept.
                await db.markLocallyRead(change.convo_id, -1, count);
                saved = true;
            }
        }
        if (saved) await this.refreshConversations();
    }

    /** Adopt a synced set from the journal: shown at once, and saved in this browser. Returns
     *  whether it was saved. */
    private writeSyncedIds(name: SyncedSetName, next: Set<string>): boolean {
        const stateKey = SYNCED[name];
        const [store, storeName] = FLAGS[stateKey];
        let saved = true;
        try {
            // Every caller has checked that there is a session.
            store.write(this.state.session!, next);
        } catch {
            saved = false;
            this.logStorageDiag("write_fail", storeName, false);
        }
        this.storeWritable[storeName] = saved;
        const before = this.state[stateKey];
        this.patch({ [stateKey]: next, preferencesUnavailable: this.storageUnavailable(storeName) });
        // Only a newly archived chat closes; one already open from the Archived tab stays.
        const selected = this.state.selectedConversationId;
        if (name === "archive" && selected && next.has(selected) && !before.has(selected)) this.clearSelection();
        return saved;
    }

    private setFlag(stateKey: FlagKey, id: string, on: boolean): boolean {
        const session = this.state.session;
        if (!session) return false;
        const [store, storeName] = FLAGS[stateKey];
        const current = store.read(session);
        this.storeHydrated[storeName] = current.ok;
        if (!current.ok) {
            this.logStorageDiag("read_fail", storeName, false);
            this.patch({
                controlError: `Couldn't read saved ${storeName === "archive" ? "archive" : "preference"} — device storage unavailable.`,
                preferencesUnavailable: this.storageUnavailable(storeName),
            });
            return false;
        }
        // After a failed save the shown set holds journal changes the saved one lacks: build on it.
        const next = new Set(this.storeWritable[storeName] ? current.ids : this.state[stateKey]);
        if (on) next.add(id);
        else next.delete(id);
        try {
            store.write(session, next);
        } catch {
            this.storeWritable[storeName] = false;
            this.logStorageDiag("write_fail", storeName, false);
            this.patch({
                controlError: "Couldn't save — device storage is full or unavailable.",
                preferencesUnavailable: this.storageUnavailable(storeName),
            });
            return false;
        }
        this.storeWritable[storeName] = true;
        this.patch({
            [stateKey]: next,
            controlError: undefined,
            preferencesUnavailable: this.storageUnavailable(storeName),
        } as Partial<ClientState>);
        return true;
    }

    private clearUnreadOverride(id: string): boolean {
        // The in-memory no-op shortcut is only safe after the unread store has hydrated successfully.
        // Otherwise a stale-empty mirror may mask a persisted override, so re-read before deleting.
        if (this.api && this.storeHydrated.unread && !this.state.unreadOverrideIds.has(id)) return true;
        return this.setSynced("unread_marks", id, false);
    }

    public boxMemoryRequest(
        box: number,
        method: "local_memories" | "local_memory_get",
        params: object,
        signal: AbortSignal,
    ): Promise<RpcReply> {
        return (
            this.connection?.agentRequest(box, method, params, 15_000, signal) ??
            Promise.resolve({ ok: false, origin: "relay", code: "not_connected" })
        );
    }

    private agentRpc(agentDeviceId: number, method: string, params: unknown): Promise<RpcReply> {
        return (
            this.connection?.agentRequest(agentDeviceId, method, params) ??
            Promise.resolve({ ok: false, origin: "relay", code: "not_connected" })
        );
    }

    private armRpcCreateWatchdog(conversationId: string): void {
        // A create for a different convo supersedes an older convo's stall notice.
        if (this.rpcCreateStalledConvo !== undefined && this.rpcCreateStalledConvo !== conversationId) {
            this.clearRpcCreateStall();
        }
        this.cancelRpcCreateTimer();
        const gen = this.sessionGen;
        this.rpcCreateWatchdogConvo = conversationId;
        this.rpcCreateWatchdogGen = gen;
        this.rpcCreateWatchdog = window.setTimeout(() => {
            if (this.rpcCreateWatchdogConvo !== conversationId || this.rpcCreateWatchdogGen !== gen) return;
            this.cancelRpcCreateTimer();
            if (this.sessionGen !== gen || this.state.selectedConversationId !== conversationId) return;
            // Its frames can sync before the start RPC replies (and so before this was armed): a convo
            // the client already knows is not stalled, whatever frames follow.
            if (this.state.conversations.some((conversation) => conversation.id === conversationId)) {
                this.clearRpcCreateStall();
                return;
            }
            // Stay armed until a frame for the convo (or logout / snapshot replace) clears it.
            this.armRpcCreateWatchdog(conversationId);
            // Never replace an error already on screen (e.g. the first-task send refused while the
            // convo was still unknown): the later clear would then hide that failure too.
            if (this.state.connectionError) return;
            console.warn("matron:rpc-create", { event: "sync_watchdog_fire", convo_id: conversationId });
            this.rpcCreateStalledConvo = conversationId;
            this.patch({ connectionError: RPC_CREATE_STALLED_NOTICE });
        }, RPC_CREATE_WATCHDOG_MS);
    }

    private cancelRpcCreateTimer(): void {
        window.clearTimeout(this.rpcCreateWatchdog);
        this.rpcCreateWatchdog = undefined;
        this.rpcCreateWatchdogConvo = undefined;
        this.rpcCreateWatchdogGen = undefined;
    }

    // Lift the stall notice, but only if it is still ours (never clobber an unrelated error).
    private clearRpcCreateStall(): void {
        if (this.rpcCreateStalledConvo === undefined) return;
        this.rpcCreateStalledConvo = undefined;
        if (this.state.connectionError === RPC_CREATE_STALLED_NOTICE) this.patch({ connectionError: undefined });
    }

    /**
     * A frame for `conversationId` means it is syncing: stop watching it and lift its notice. A bare
     * call (logout, snapshot replace) drops any watchdog and notice.
     */
    private clearRpcCreateWatchdog(conversationId?: string): void {
        if (conversationId === undefined || conversationId === this.rpcCreateStalledConvo) this.clearRpcCreateStall();
        if (conversationId !== undefined && this.rpcCreateWatchdogConvo !== conversationId) return;
        this.cancelRpcCreateTimer();
    }

    /** The first persisted store whose last read failed, else "all". */
    private firstUnreadableStore(): string {
        return Object.entries(this.storeHydrated).find(([, ok]) => !ok)?.[0] ?? "all";
    }

    /** Re-read one persisted id set after a resync; an unreadable store keeps the in-memory ids. */
    private rereadIds(session: ClientState["session"], keep: boolean): Pick<ClientState, FlagKey> {
        const sets = {} as Pick<ClientState, FlagKey>;
        for (const [stateKey, [store, key]] of FLAG_ENTRIES) {
            const read = session && store.read(session);
            if (read) {
                this.storeHydrated[key] = read.ok;
                if (!read.ok) this.logStorageDiag("read_fail", key, false);
            }
            sets[stateKey] = read && (read.ok || !keep) ? read.ids : this.state[stateKey];
        }
        return sets;
    }

    private async replaceSnapshot(): Promise<void> {
        // Capture the session this replace belongs to and use only the captured refs. A sign-out and
        // sign-in (another account, or the same one again) can land during any await below; without
        // the guard the old snapshot would be written into the new session's database and state.
        // Mirrors handleReady's ownsReplay.
        const gen = this.sessionGen;
        const db = this.database;
        const api = this.api;
        if (!api || !db) return;
        const owns = (): boolean => this.sessionGen === gen && this.database === db;
        // Timers and half-finished requests of the old connection go now, as they always did; what
        // the user is looking at, and what the open chats have loaded, does not.
        this.resetTransientSyncState(true);
        this.patch({ connection: "connecting" });
        // Fetched before anything is let go: while it is on its way, and if it fails, the chats and
        // messages already on screen (and stored for offline reading) stay exactly as they are.
        const avatarsSince = this.boxAvatarClock;
        let snapshot: SnapshotResponse;
        try {
            snapshot = await this.snapshotWithin(api, RESYNC_SNAPSHOT_TIMEOUT_MS, "snapshot timeout");
        } catch (error) {
            // A sign-in that never got its first snapshot and is now refused has no session to keep.
            if (owns() && this.firstSnapshotMissing && isAuthRefusal(error)) {
                void this.logout("Your session has ended. Sign in again to continue.");
            }
            throw error;
        }
        if (!owns()) return;
        // The chat may have been changed while the snapshot was on its way.
        const previousSelection = this.state.selectedConversationId;
        this.resetChatLiveState();
        this.trackerItemResyncs++;
        this.patch({
            events: [],
            loadingHistory: false,
            hasOlderHistory: true,
            activity: undefined,
            sessionStatus: undefined,
            textStreams: {},
            toolStreams: {},
        });
        // The replace below wipes stored events: a history load still in flight (one that began before
        // or during the snapshot wait) must not record pagination for a page that is about to vanish.
        this.history.clear();
        for (const [id, n] of this.historyLoadGen) this.historyLoadGen.set(id, n + 1);
        this.patch({ loadingHistory: false });
        await db.replaceWithSnapshot(snapshot);
        if (!owns()) return;
        this.firstSnapshotMissing = false;
        await this.reconcilePersistedOwnMessages(db);
        if (!owns()) return;
        const rows = await db.conversations();
        if (!owns()) return;
        // Every name there is, left out when there are none (or on a journal without them, where none
        // are held either); the hello that follows brings what changed since.
        this.adoptLabels(snapshot.labels ?? (this.journalLabels && { changes: [], at: 0 }), true);
        const conversations = this.keepRows(rows);
        const sets = this.rereadIds(this.state.session, true);
        const selectedConversation = firstSelectableConversation(
            conversations,
            previousSelection,
            sets.archivedIds,
            sets.collapsedSubagentParentIds,
            opensFirstChat(),
        );
        this.applyJournalPins(pinsFromContainer(snapshot));
        this.patch({
            agents: snapshot.agents ?? this.state.agents,
            boxAvatars: this.mergeBoxAvatars(snapshot.agents ?? [], avatarsSince),
            conversations,
            ...sets,
            selectedConversationId: selectedConversation?.id,
            // Unsent rows stay on screen through the reload unless the chat they belong to is gone.
            ...(selectedConversation?.id === previousSelection ? {} : { pendingMessages: [] }),
            preferencesUnavailable: this.storageUnavailable(this.firstUnreadableStore()),
        });
        // A snapshot can be the first place THIS tab observes a convo's parent link (→ read-only child).
        // Mirror the journal-event path and abort any in-flight upload to a now-child convo so it can't
        // egress to a read-only transcript. Guarded to skip work when idle.
        if (this.uploadConvos.size > 0) this.abortUploadsForChildConvos();
        // Not awaited: the history load has no deadline of its own, and the caller holds the reconnect
        // gate until this returns. A stalled history request must not keep sync offline.
        if (selectedConversation) {
            void this.selectConversation(selectedConversation.id, { clearUnread: false }).catch(() => undefined);
        } else if (this.state.session) storeSelectedConversation(this.state.session, undefined);
    }

    /** The tab was shown, hidden, focused or blurred. Only showing and hiding change what is viewed. */
    private onTabViewChange(): void {
        this.sendViewing();
    }

    private sendViewing(selectedId = this.state.selectedConversationId ?? null): void {
        // The tracker covers the open chat's transcript: it is not being viewed.
        const convoId = viewingConvoId(this.state.trackerView?.open ? null : selectedId);
        if (convoId !== this.lastViewing && this.connection?.send({ op: "viewing", convo_id: convoId })) {
            const before = this.lastViewing;
            this.lastViewing = convoId;
            // Leaving the chat stops its live updates, so the idle frame may never arrive.
            // Viewing it again lets the journal replay the tool output.
            if (before && convoId === null) this.suspendLiveStreams();
        }
    }

    private isPeopleConversation(
        id: string,
        row = this.state.conversations.find((candidate) => candidate.id === id),
    ): boolean {
        // Older caches may have dropped the metadata for a server-allocated People conversation.
        return (
            id.startsWith("pchat_") ||
            Boolean(row?.people_chat || row?.chat_kind === "people" || row?.system?.startsWith("people_chat:"))
        );
    }

    private async replayPeopleChats(db: JournalDatabase, connection: JournalConnection): Promise<void> {
        const controller = new AbortController();
        const { signal } = controller;
        const replay = { controller, pending: true };
        const gen = this.sessionGen;
        this.peopleReplay = replay;
        try {
            const api = this.api;
            const deviceId = this.state.session?.deviceId;
            if (!api || deviceId === undefined) return;
            const { syncPeopleChats } = await import("./people-chat-sync");
            await syncPeopleChats(
                db,
                api,
                deviceId,
                this.state.peopleChatTo,
                signal,
                (id) => this.isPeopleConversation(id),
                async (backfilled) => {
                    await this.refreshConversations(signal);
                    const selected = this.selectedConversation();
                    if (backfilled && !signal.aborted && selected?.people_chat)
                        await this.refreshSelectedConversation(selected.id, db, gen);
                },
                () => {
                    replay.pending = false;
                },
                (row) => {
                    // Dismissed, but still stored because it could not be deleted: held back.
                    if (this.dismissedAttachments.has(row.localId)) return;
                    if (!this.dispatched.has(row.localId) && this.sendPendingMessage(row, connection))
                        this.dispatched.add(row.localId);
                },
            );
        } catch {
            // Keep person messages in the outbox until a subsequent welcome succeeds.
        }
    }

    /** Counts connection state changes, so a welcome's outbox pass knows when it has been overtaken. */
    private flushEpoch = 0;

    private async handleReady(hello?: JournalControlFrame): Promise<void> {
        const gen = this.sessionGen;
        const epoch = this.flushEpoch;
        try {
            await this.runReady(hello, epoch);
        } finally {
            // Only the pass of the connection that is still current ends the hold on new sends.
            if (this.sessionGen === gen && this.flushEpoch === epoch) this.outboxFlushing = false;
        }
    }

    private async runReady(hello: JournalControlFrame | undefined, epoch: number): Promise<void> {
        // The connection consumes hello_ok rather than routing it through handleFrame.
        // Listeners reconcile non-replayed notifications after each successful welcome.
        const flags = hello?.features ?? {};
        const peopleChatEnabled = flags.people_chat === 1;
        const features: Partial<ClientState> = {
            features: hello?.features,
            ...(hello && { peopleChatEnabled, peopleChatTo: flags.people_chat_to === 1 }),
            docsEnabled: flags.docs === true,
            projectShareEnabled: flags.project_share_v1 === true,
            docsShareEnabled: flags.docs_share_v1 === true,
            docsEditEnabled: flags.docs_edit_v1 === true,
            googleDocsEnabled: flags.google_docs_share_v1 === true,
        };
        if (Object.entries(features).some(([name, on]) => this.state[name as keyof ClientState] !== on))
            this.patch(features);
        // What For you shows about Google Docs, which the item list leaves out. A missing chunk is asked for next time.
        if (this.state.googleDocsEnabled)
            void import("./new/docs/google-cards").then(
                (cards) => cards.start(this, (update) => this.patch(update)),
                () => undefined,
            );
        if (this.state.docsEditEnabled && localStorage.getItem(DOCUMENT_DRAFTS_KEY))
            void import("./new/docs/edit-drafts").then(
                (drafts) => drafts.watchEditDrafts(this),
                () => undefined,
            );
        if (hello) this.emitLive((listener) => listener.frame?.(hello));
        if (hello !== undefined) {
            // Names before pins: carrying local pins over reads them.
            if (flags.chat_labels_v1) this.adoptLabels(hello.labels, !this.labelsAt);
            else if (this.state.chatLabels) {
                // A journal rolled back to before chat names.
                this.journalLabels = null;
                this.labelsAt = 0;
                this.savingLabels = [];
                this.showLabels();
                if (this.state.session) writeStoredLabels(this.state.session);
            }
            // hello_ok carries the pin list on a journal with pins; its absence means an older journal.
            this.applyJournalPins(pinsFromContainer(hello));
        }
        if (Array.isArray(hello?.agents)) {
            const agents = hello.agents.filter(
                (agent) => agent && Number.isSafeInteger(agent.device_id) && typeof agent.name === "string",
            );
            this.patch({ agents, boxAvatars: this.mergeBoxAvatars(agents) });
        }
        if (hello !== undefined) for (const name of SYNCED_NAMES) void this.applyHelloSynced(name, hello);
        const gen = this.sessionGen;
        const db = this.database;
        const connection = this.connection;
        if (!db || !connection) return;
        const ownsReplay = (): boolean =>
            this.sessionGen === gen && this.database === db && this.connection === connection;

        this.peopleReplay?.controller.abort();
        this.peopleReplay = undefined;
        if (peopleChatEnabled) void this.replayPeopleChats(db, connection);

        if (hello?.settings !== undefined) this.applySettingsFrame(hello.settings);
        if (hello !== undefined) this.applyHelloCoordinator(hello);
        // The device roster is not replayed on reconnect. Fetch it independently of the
        // cached conversation history; disconnected boxes still belong to the account. Only when
        // a chat names a box neither the rosters nor the chat itself knows.
        if (hello !== undefined) void this.loadUnknownBoxes(ownsReplay);
        // A routine marker missed while offline is never replayed: refetch while the sheet shows them.
        if (this.routinesViewers > 0) void this.loadRoutines();
        // The For you badge counts open items awaiting the user, so the inbox loads on every
        // (re)connect, not only when the tracker opens: markers missed while offline never replay.
        void this.loadInbox();
        this.#reloadOpenTrackerDetail();
        if (this.state.inboxDone) void this.loadInboxDone();

        // A briefing frame missed while offline is never replayed: refetch the card on (re)connect.
        this.refetchBriefingIfShown();
        // Nor is a defaults frame: refetch while the Settings sheet shows them.
        if (this.defaultsViewers > 0) void this.loadDefaults();
        if (this.boxDefaultsViewers > 0) void this.loadBoxDefaults();

        const outbox = await db.outbox();
        if (!ownsReplay()) return;
        const kept: PendingMessage[] = [];
        const blockedTextIds: string[] = [];
        const blockedAttachments: PendingMessage[] = [];
        for (const message of outbox) {
            if (!this.isChildConvo(message.convoId)) {
                kept.push(message);
                continue;
            }
            if (message.kind === "image" || message.kind === "file") blockedAttachments.push(message);
            else blockedTextIds.push(message.localId);
        }
        if (blockedTextIds.length > 0) {
            if (ownsReplay()) this.patch({ controlError: "Couldn't send to a read-only subagent transcript." });
            try {
                await db.deleteOutboxRows(blockedTextIds);
            } catch {
                if (ownsReplay()) {
                    this.patch({ controlError: "Couldn't update blocked messages — device storage is unavailable." });
                }
            }
        }
        if (!ownsReplay()) return;
        for (const message of blockedAttachments) {
            this.markChildBlocked(message);
            if (!(await this.persistAttachment(message, db, gen))) continue;
            if (!ownsReplay()) return;
            await this.refreshSelectedConversation(message.convoId, db, gen);
            if (!ownsReplay()) return;
        }
        // Rows another tab stored while this one was suspended or offline are not replayed here: the
        // cursor is the shared one. Reload what the views show from the store, not from the cursor.
        await this.refreshConversations();
        if (!ownsReplay()) return;
        const viewedId = this.state.selectedConversationId;
        if (viewedId) {
            await this.refreshSelectedConversation(viewedId, db, gen);
            if (!ownsReplay()) return;
        }
        // The outbox goes out again on every new connection, each conversation's rows in the order
        // they were made (the journal drops a repeat of a local_id). An attachment still to upload
        // holds back what follows it in its own conversation and is uploaded from here.
        const otherTabs = await this.otherTabsOf(kept);
        if (!ownsReplay()) return;
        this.dispatched.clear();
        const queues = new Map<string, PendingMessage[]>();
        for (const message of kept) {
            // Messages to a person are sent by replayPeopleChats, once it knows whose they are.
            if (message.peopleDeviceId !== undefined || this.isPeopleConversation(message.convoId)) continue;
            const queue = queues.get(message.convoId);
            if (queue) queue.push(message);
            else queues.set(message.convoId, [message]);
        }
        for (const [convoId, queue] of queues) {
            this.cancelUploadRetry(convoId);
            if (this.dispatchReady(queue, connection, otherTabs)) void this.pumpConversation(convoId);
        }
        if (this.flushEpoch === epoch) this.outboxFlushing = false;
        this.lastViewing = undefined;
        this.sendViewing();
        if (this.state.selectedConversationId) {
            const conversation = this.selectedConversation();
            if (conversation?.unread_count) this.scheduleRead(conversation.id, conversation.last_seq, 0);
        }
        for (const [conversationId, upToSeq] of this.readHighWater) {
            this.scheduleRead(conversationId, upToSeq, 0);
        }
        const cursor = await db.cursor();
        if (!ownsReplay()) return;
        if (cursor !== undefined) connection.send({ op: "ack", cursor });
    }

    private async handleFrame(frame: ServerFrame): Promise<void> {
        this.emitLive((listener) => listener.frame?.(frame));
        if (frame.kind === "journal") {
            await this.handleJournal(frame);
            return;
        }
        if (frame.kind === "ephemeral") {
            this.handleEphemeral(frame);
            return;
        }
        if (frame.kind === "box_status") {
            this.handleBoxStatus(frame);
            return;
        }
        if (frame.kind === "device_meta") {
            if (!Number.isSafeInteger(frame.device_id) || typeof frame.name !== "string") return;
            const avatar = parseBoxAvatar(frame.avatar);
            const entry = {
                // The frame says nothing about privacy: keep what the roster said.
                private: this.state.agents.find((agent) => agent.device_id === frame.device_id)?.private,
                device_id: frame.device_id,
                name: frame.name,
                tag_char: frame.tag_char ?? null,
                ...(avatar !== undefined ? { avatar } : {}),
            };
            const others = this.state.agents.filter((agent) => agent.device_id !== frame.device_id);
            this.patch({
                agents: [...others, entry].sort((a, b) => a.device_id - b.device_id),
                boxAvatars: this.mergeBoxAvatars([entry]),
            });
            return;
        }
        if (frame.kind === "box_avatar") {
            this.rememberBoxAvatars([frame]);
            return;
        }
        if (frame.kind === "briefing") {
            this.refetchBriefingIfShown();
            return;
        }
        if (frame.kind === "defaults") {
            this.handleDefaultsFrame(frame);
            return;
        }
        if (frame.kind === "box_defaults") {
            this.handleBoxDefaultsFrame(frame);
            return;
        }
        if (frame.kind === "archive" || frame.kind === "unread_marks") {
            const delta = parseIdDelta(frame);
            if (delta) this.applySyncedDelta(frame.kind, delta);
            await this.applyCounts(frame);
            return;
        }
        if (frame.kind === "labels") {
            // One that waited behind a newer answer of the journal's is out of date.
            if (!(Number(frame.at) < this.labelsAt)) this.adoptLabels(frame);
            return;
        }
        if (frame.kind === "pins") {
            const pins = parsePinList(frame.pins);
            if (pins) this.applyJournalPins(pins);
            return;
        }
        if (frame.kind === "control" && frame.op === "settings") {
            this.applySettingsFrame(frame.settings);
            return;
        }
        if (frame.kind === "control" && frame.op === "error") {
            // Read-state reports are fire-and-forget with no reply (a conversation or item the
            // journal refuses, e.g. one removed meanwhile). Advisory, as on the other apps: never
            // an error banner for something the user didn't do.
            if (frame.ref === "seen" || frame.ref === "item_seen") return;
            const sendId = frame.ref === "send" && (frame.local_id || frame.request_id);
            if (
                typeof sendId === "string" &&
                sendId &&
                this.database &&
                (this.state.peopleChatEnabled || this.peopleReplay)
            ) {
                const db = this.database;
                const reason = frame.detail || "Couldn't send the message.";
                const message = await db.refusePeopleSend(sendId, reason);
                if (this.database !== db) return;
                if (message) {
                    if (reason === "People chats are turned off on this Matron.")
                        this.patch({ peopleChatEnabled: false });
                    await this.refreshSelectedConversation(message.convoId);
                    return;
                }
            }
            if (
                frame.ref === "send" &&
                typeof frame.request_id === "string" &&
                (await this.failRefusedSend(frame.request_id, frame.detail))
            ) {
                return;
            }
            this.patch({ connectionError: frame.detail || `Journal operation failed: ${frame.code ?? "unknown"}` });
        }
    }

    private retireStreamRef(event: JournalEvent): void {
        const messageRef = typeof event.payload.message_ref === "string" ? event.payload.message_ref : undefined;
        if (!messageRef) return;
        this.retiredStreamRefs.add(`${event.convo_id}:${messageRef}`);
        const text = this.textStreams.get(event.convo_id);
        const tools = this.toolStreams.get(event.convo_id);
        if (text) delete text[messageRef];
        if (tools) delete tools[messageRef];
    }

    private async handleJournal(event: JournalEvent): Promise<void> {
        if (!this.database) return;
        // Tracker markers (item/mission/milestone) drive a live refetch of the open tracker pane's
        // data regardless of whether this event is newly applied below — fire-and-forget so it
        // never blocks (or is blocked by) timeline application. Non-tracker types return at once.
        this.handleTrackerMarker(event);
        this.handleCoordinatorMarker(event);
        const database = this.database;
        const applied = await database.applyJournal(event);
        if (this.database !== database) return;
        if (isQueueEvent(event)) this.emitLive((listener) => listener.queuedRelease?.(event));
        this.clearRpcCreateWatchdog(event.convo_id);
        const removed = await this.database.reconcileOwnMessage(event);
        if (removed) this.forgetOutboxRow(removed);
        if (!applied) {
            // A peer tab that won the cursor race has already stored this row, so its message_ref
            // stream is finished here too; retire it so a streaming bubble cannot linger.
            this.retireStreamRef(event);
            let selectedRefreshed = false;
            if (
                event.convo_id === this.state.selectedConversationId &&
                (removed || MESSAGE_EVENT_TYPES.has(event.type))
            ) {
                // The open timeline may be missing this row in this tab; reading it back from the
                // shared store touches one conversation only.
                await this.refreshSelectedConversation(event.convo_id);
                selectedRefreshed = true;
            }
            // Tabs sharing a server and user share one IndexedDB, so applied=false can mean a peer
            // tab already wrote this row and advanced the shared cursor. The durable store then
            // holds the new state and this tab's copy is stale, so refresh from it instead of
            // returning. session_status is the only frame that changes session_state; convo_meta
            // changes the title, parent link, box and room membership. Ordinary duplicate message
            // frames stay off this path, since the refresh scans every conversation.
            if (event.type === "session_status") {
                await this.refreshConversations();
                if (!selectedRefreshed && event.convo_id === this.state.selectedConversationId) {
                    await this.refreshSelectedConversation(event.convo_id);
                }
            }
            if (event.type === "convo_meta") {
                await this.refreshConversations();
                if (this.uploadConvos.size > 0) this.abortUploadsForChildConvos();
            }
            return;
        }
        this.clearHistoryError();
        this.scheduleAck(event.seq);
        const previous = this.everyRow().find((conversation) => conversation.id === event.convo_id);
        this.emitLive((listener) => listener.journalEvent?.(event, previous));

        this.retireStreamRef(event);

        await this.refreshConversations();
        this.abortUploadsForChildConvos();
        if (!previous || this.newVerdictPending.has(event.convo_id)) this.considerNewConversation(event, !previous);
        if (event.convo_id === this.state.selectedConversationId) {
            await this.refreshSelectedConversation(event.convo_id);
            if (MESSAGE_EVENT_TYPES.has(event.type) && !event.sender.startsWith("user:")) {
                this.scheduleRead(event.convo_id, event.seq);
            }
        }
    }

    /**
     * A coalesced run of sequenced journal frames (see JournalConnection.onJournalBatch). One frame
     * takes the ordinary per-frame path. A longer run, such as a reconnect replay or a burst that
     * arrived while the previous run was being applied, is applied in one store transaction, and
     * the sidebar and open timeline are refreshed once for the whole run instead of once per frame.
     * The per-frame side effects (live listeners, tracker markers, outbox reconciliation, stream
     * retirement, acks, read scheduling) still run for every frame, in order. Listeners see the
     * conversation list as it was before the run as the `previous` of a conversation's first row, and
     * the post-apply row for its later rows, so a listener sees what the per-frame path would show.
     */
    private async handleJournalBatch(events: JournalEvent[]): Promise<void> {
        if (events.length === 1) {
            await this.handleFrame(events[0]);
            return;
        }
        const database = this.database;
        if (!database) return;
        for (const event of events) {
            this.emitLive((listener) => listener.frame?.(event));
            this.handleTrackerMarker(event);
            this.handleCoordinatorMarker(event);
        }
        const applied = await database.applyJournalBatch(events);
        if (this.database !== database) return;
        const previousRows = new Map(this.everyRow().map((conversation) => [conversation.id, conversation]));
        const selectedId = this.state.selectedConversationId;
        let refreshConversations = false;
        let abortUploads = false;
        let refreshSelected = false;
        // Later rows of a conversation get the post-apply row as `previous` (it already carries a
        // subagent's parent, a room's membership and its title), so refresh the list before them.
        const liveSeen = new Set<string>();
        if (applied.includes(true)) {
            await this.refreshConversations();
            if (this.database !== database) return;
        }
        let maxAppliedSeq: number | undefined;
        const reads: Array<[string, number]> = [];
        const appliedEvents: JournalEvent[] = [];
        // Every applied row is already durable (the run committed with its final cursor), so a
        // failure on one row must not strand the side effects of the rows after it: they would never
        // be replayed. Keep going, then surface the first failure once the run is fully handled.
        let firstError: unknown;
        for (let index = 0; index < events.length; index++) {
            const event = events[index];
            if (isQueueEvent(event)) this.emitLive((listener) => listener.queuedRelease?.(event));
            this.clearRpcCreateWatchdog(event.convo_id);
            let removed: string | null = null;
            try {
                removed = await database.reconcileOwnMessage(event);
            } catch (error) {
                firstError ??= error;
            }
            if (removed) this.forgetOutboxRow(removed);
            if (!applied[index]) {
                // Same as handleJournal's !applied branch: a peer tab that won the cursor race has
                // already stored this row, so finish its stream here and reconcile from the shared
                // store. The refreshes are deferred to once per run.
                this.retireStreamRef(event);
                if (
                    event.convo_id === selectedId &&
                    (removed || MESSAGE_EVENT_TYPES.has(event.type) || event.type === "session_status")
                ) {
                    refreshSelected = true;
                }
                if (event.type === "session_status" || event.type === "convo_meta") refreshConversations = true;
                if (event.type === "convo_meta" && this.uploadConvos.size > 0) abortUploads = true;
                continue;
            }
            appliedEvents.push(event);
            maxAppliedSeq = Math.max(maxAppliedSeq ?? event.seq, event.seq);
            const previousRow = liveSeen.has(event.convo_id)
                ? this.everyRow().find((conversation) => conversation.id === event.convo_id)
                : previousRows.get(event.convo_id);
            liveSeen.add(event.convo_id);
            this.emitLive((listener) => listener.journalEvent?.(event, previousRow));
            this.retireStreamRef(event);
            abortUploads = true;
            if (event.convo_id === selectedId) {
                refreshSelected = true;
                if (MESSAGE_EVENT_TYPES.has(event.type) && !event.sender.startsWith("user:")) {
                    reads.push([event.convo_id, event.seq]);
                }
            }
        }
        if (maxAppliedSeq !== undefined) {
            this.clearHistoryError();
            this.scheduleAck(maxAppliedSeq);
        }
        if (refreshConversations) await this.refreshConversations();
        if (abortUploads) this.abortUploadsForChildConvos();
        const seenFirst = new Set<string>();
        for (const event of appliedEvents) {
            const firstFrame = !previousRows.has(event.convo_id) && !seenFirst.has(event.convo_id);
            seenFirst.add(event.convo_id);
            if (firstFrame || this.newVerdictPending.has(event.convo_id))
                this.considerNewConversation(event, firstFrame);
        }
        if (refreshSelected && selectedId !== undefined && this.state.selectedConversationId === selectedId) {
            await this.refreshSelectedConversation(selectedId);
        }
        for (const [conversationId, seq] of reads) this.scheduleRead(conversationId, seq);
        if (firstError !== undefined) throw firstError;
    }

    // A conversation this tab sees for the first time, live. One this device asked for is the
    // user's own and opens the way they started it; any other (an agent, the Coordinator or a
    // routine started it) never takes the selection, and is marked "New" in the list until opened.
    // Not for one already on screen, a subagent's child, an agent-chat room, or a reconnect's
    // replay of sessions born while this tab was away.
    //
    // As on the Mac, the verdict waits for a frame that can settle it: a convo_meta carrying the
    // title (which also names the box), or a message. A new session's first frame is usually its
    // session_status, ahead of the meta, and judged on that the title is still empty (a room would
    // pass as a session) and the box unknown (a /start's own session would not answer its ask).
    private considerNewConversation(event: JournalEvent, firstFrame: boolean): void {
        const id = event.convo_id;
        const now = Date.now();
        if (firstFrame) {
            // A reconnect's replay of a conversation born while this tab was away.
            if (typeof event.ts === "number" && event.ts < now - NEW_CONVERSATION_STALE_MS) return;
        } else {
            const since = this.newVerdictPending.get(id);
            if (since === undefined || since < now - NEW_CONVERSATION_STALE_MS) {
                this.newVerdictPending.delete(id);
                return;
            }
        }
        const titled = event.type === "convo_meta" && typeof event.payload.title === "string";
        const conversation = this.state.conversations.find((candidate) => candidate.id === id);
        const box = conversation?.agent_device_id ?? null;
        const settles =
            titled ||
            (MESSAGE_EVENT_TYPES.has(event.type) &&
                // A message from a conversation that has not named its box cannot answer an ask
                // waiting on a particular box, nor rule one out: its title settles it.
                (box !== null || !this.startIntents.awaitsKnownBox(now)));
        if (!settles) {
            if (firstFrame) this.parkNewVerdict(id, now);
            return;
        }
        this.newVerdictPending.delete(id);
        if (id === this.state.selectedConversationId || this.state.newConversationIds.has(id)) return;
        // A child's id carries ":sub:" (Claude) or ":codex:" (Codex) before its parent link, learned
        // from a later convo_meta, lands.
        if (!conversation || isSubChat(conversation) || /:(?:sub|codex):[^:]+$/.test(id)) return;
        if (isAgentRoomTitle(conversation.title)) return;
        if (this.startIntents.claim(conversation, now)) return;
        // Keep only marks a row can still show, so the set stays the size of what is on screen.
        const visible = new Set(
            this.state.conversations
                .filter((candidate) => !isSubChat(candidate) && !isAgentRoomTitle(candidate.title))
                .map((candidate) => candidate.id),
        );
        const kept = [...this.state.newConversationIds].filter((candidate) => visible.has(candidate));
        this.patch({ newConversationIds: new Set([...kept, id]) });
    }

    private clearNewMark(id: string): void {
        if (!this.state.newConversationIds.has(id)) return;
        const newConversationIds = new Set(this.state.newConversationIds);
        newConversationIds.delete(id);
        this.patch({ newConversationIds });
    }

    private parkNewVerdict(id: string, now: number): void {
        for (const [candidate, since] of this.newVerdictPending) {
            if (since < now - NEW_CONVERSATION_STALE_MS) this.newVerdictPending.delete(candidate);
        }
        this.newVerdictPending.set(id, now);
    }

    private async reconcilePersistedOwnMessages(database: JournalDatabase): Promise<string[]> {
        const removed = await database.reconcilePersistedOwnMessages();
        for (const localId of removed) this.forgetOutboxRow(localId);
        return removed;
    }

    private handleEphemeral(frame: JournalEphemeralFrame): void {
        const convoId = frame.convo_id;
        if (frame.activity) {
            if (frame.activity.state === "idle") this.activities.delete(convoId);
            else this.activities.set(convoId, frame.activity);
        }
        if (frame.status) {
            this.statuses.set(convoId, mergeSessionStatus(this.statuses.get(convoId), frame.status));
        }
        if (frame.tool_stream && frame.message_ref) {
            this.applyToolStream(frame, convoId);
        }
        if (frame.message_ref && (typeof frame.text === "string" || typeof frame.replace_text === "string")) {
            const key = `${convoId}:${frame.message_ref}`;
            if (!this.retiredStreamRefs.has(key)) {
                const streams = this.textStreams.get(convoId) ?? {};
                streams[frame.message_ref] =
                    typeof frame.replace_text === "string"
                        ? frame.replace_text
                        : `${streams[frame.message_ref] ?? ""}${frame.text ?? ""}`;
                this.textStreams.set(convoId, streams);
            }
        }
        // What the session behind a people chat does shows in that chat.
        const shownIn = this.peopleChatAround(convoId)?.id ?? convoId;
        if (shownIn === this.state.selectedConversationId) this.refreshEphemeralState(shownIn);
    }

    private applyToolStream(frame: JournalEphemeralFrame, convoId: string): void {
        const payload = frame.tool_stream;
        const messageRef = frame.message_ref;
        if (!payload || !messageRef || this.retiredStreamRefs.has(`${convoId}:${messageRef}`)) return;
        const streams = this.toolStreams.get(convoId) ?? {};
        if (payload.event === "end") {
            delete streams[messageRef];
        } else if (payload.event === "sync") {
            const capped = capToolStream(payload.content ?? "");
            streams[messageRef] = {
                messageRef,
                command: payload.meta?.command,
                tool: payload.meta?.tool,
                content: capped.content,
                offset: (payload.offset ?? 0) + utf8Length(payload.content ?? ""),
                headTruncated: Boolean(payload.head_truncated) || capped.truncated,
            };
        } else {
            const chunk = payload.chunk ?? "";
            const current = streams[messageRef] ?? {
                messageRef,
                content: "",
                offset: payload.offset ?? 0,
                headTruncated: false,
            };
            // An offset-less chunk would continue across whatever the closed socket missed.
            if (current.stale && payload.offset === undefined) return;
            const offset = payload.offset ?? current.offset;
            if (offset <= current.offset) {
                const addition = trimUtf8Prefix(chunk, current.offset - offset);
                const capped = capToolStream(current.content + addition);
                current.content = capped.content;
                current.offset += utf8Length(addition);
                current.headTruncated ||= capped.truncated;
                streams[messageRef] = current;
            }
        }
        this.toolStreams.set(convoId, streams);
    }

    /**
     * The tab's socket was closed while hidden, which ends the journal's live tool output for
     * this device. Keep the text shown, mark it as no longer live, and let the snapshot the next
     * connection's `viewing` draws replace it; never append to it.
     */
    private suspendLiveStreams(): void {
        for (const streams of this.toolStreams.values()) {
            // New objects, so a view memoised on the stream re-renders.
            for (const [ref, stream] of Object.entries(streams)) streams[ref] = { ...stream, stale: true };
        }
        // An activity indicator is cleared only by the frame that ends it, which a closed socket
        // cannot deliver; drop it rather than leave "thinking" shown after the agent went idle.
        this.activities.clear();
        const selectedId = this.state.selectedConversationId;
        if (selectedId !== undefined) this.refreshEphemeralState(selectedId);
    }

    private refreshEphemeralState(conversationId: string): void {
        this.patch({
            activity: this.activities.get(conversationId),
            sessionStatus: this.statuses.get(conversationId),
            textStreams: { ...(this.textStreams.get(conversationId) ?? {}) },
            toolStreams: { ...(this.toolStreams.get(conversationId) ?? {}) },
        });
    }

    /** Rows read from the store, named as the user named them, and the ones on screen where nothing changed. */
    private keepRows(rows: Conversation[]): Conversation[] {
        return keepUnchangedConversations(this.state.conversations, withLabels(rows, this.state.chatLabels));
    }

    private async refreshConversations(signal?: AbortSignal): Promise<void> {
        if (!this.database) return;
        const conversations = await this.database.conversations();
        if (signal?.aborted) return;
        // Reconcile the fire-and-forget tool-call cards against the durable run-state. The
        // turn-end tool_stream 'end' frame (applyToolStream) is never replayed, so a dropped one
        // would strand a dangling 'running' tool card in this.toolStreams. session_state is the
        // persisted, replayed signal — a conversation no longer running has no live tool stream.
        // Mirrors the activity-indicator reconcile so a settled turn cannot leave a pending card.
        for (const conversation of [...conversations, ...this.peopleSessions()]) {
            if (conversation.session_state !== "running") this.toolStreams.delete(conversation.id);
        }
        this.patch({ conversations: this.keepRows(conversations) });
        // Keep the published snapshot in lockstep with the private map. Deleting the private
        // entry above does NOT touch ClientState.toolStreams, so a pruned card would otherwise
        // still sit in the snapshot and re-render on the conversation's next running turn (before
        // any fresh ephemeral frame republishes it). Republish the selected conversation's
        // ephemeral state whenever its streams were just pruned.
        const selectedId = this.state.selectedConversationId;
        if (
            selectedId !== undefined &&
            !this.toolStreams.has(selectedId) &&
            Object.keys(this.state.toolStreams).length > 0
        ) {
            this.refreshEphemeralState(selectedId);
        }
    }

    private async refreshSelectedConversation(
        expectedId: string,
        db = this.database,
        gen = this.sessionGen,
    ): Promise<void> {
        if (!db) return;
        const refreshEpoch = (this.issuedRefreshEpochs.get(expectedId) ?? 0) + 1;
        this.issuedRefreshEpochs.set(expectedId, refreshEpoch);
        const [events, pendingMessages] = await Promise.all([db.events(expectedId), db.outbox(expectedId)]);
        if (
            refreshEpoch < (this.appliedRefreshEpochs.get(expectedId) ?? 0) ||
            this.sessionGen !== gen ||
            this.database !== db ||
            this.state.selectedConversationId !== expectedId
        )
            return;
        this.appliedRefreshEpochs.set(expectedId, refreshEpoch);
        const visiblePending = new Map(pendingMessages.map((message) => [message.localId, message]));
        for (const message of this.transientAttachmentErrors.values()) {
            if (message.convoId === expectedId) visiblePending.set(message.localId, message);
        }
        this.patch({
            events,
            pendingMessages: [...visiblePending.values()].map((message) => ({
                ...message,
                canRetry:
                    (message.errorKind === "upload_failed" && this.hasQueuedBytes(message.localId)) ||
                    message.errorKind === "send_failed" ||
                    (message.errorKind === "storage_failed" &&
                        (this.hasQueuedBytes(message.localId) || Boolean(message.blobRef))),
            })),
        });
    }

    /** `"refused"`: the row's upload failed, which gives way to what another tab has made of it since. */
    private async persistAttachment(
        message: PendingMessage,
        db: JournalDatabase,
        gen: number,
        as?: "refused",
    ): Promise<boolean> {
        if (this.dismissedAttachments.has(message.localId)) return false;
        try {
            if (as === "refused" && typeof db.markMediaRefused === "function") await db.markMediaRefused(message);
            else await db.addToOutbox(message);
        } catch {
            if (this.sessionGen !== gen || this.database !== db || this.dismissedAttachments.has(message.localId))
                return false;
            const storageError: PendingMessage = {
                ...message,
                attachState: "error",
                errorKind: "storage_failed",
                canRetry: this.hasQueuedBytes(message.localId) || Boolean(message.blobRef),
            };
            this.transientAttachmentErrors.set(message.localId, storageError);
            if (this.state.selectedConversationId === message.convoId) {
                const pendingMessages = this.state.pendingMessages.filter(
                    (pending) => pending.localId !== message.localId,
                );
                this.patch({ pendingMessages: [...pendingMessages, storageError] });
            }
            return false;
        }
        if (this.sessionGen !== gen || this.database !== db || this.dismissedAttachments.has(message.localId))
            return false;
        this.transientAttachmentErrors.delete(message.localId);
        return true;
    }

    /** Whether a queued attachment's bytes are still at hand, in memory or stored. */
    private hasQueuedBytes(localId: string): boolean {
        return this.pendingFiles.has(localId) || this.storedMedia.has(localId) || !this.storedMediaKnown;
    }

    private ownsAttachment(owner: AttachmentOwner, localId: string): boolean {
        return (
            this.sessionGen === owner.gen &&
            this.api === owner.api &&
            this.database === owner.db &&
            !this.dismissedAttachments.has(localId)
        );
    }

    private async runAttachmentOperation(localId: string, operation: () => Promise<void>): Promise<void> {
        const previous = this.attachmentOperations.get(localId);
        const current = previous ? previous.catch(() => undefined).then(operation) : operation();
        this.attachmentOperations.set(localId, current);
        try {
            await current;
        } finally {
            if (this.attachmentOperations.get(localId) === current) this.attachmentOperations.delete(localId);
        }
    }

    private isChildConvo(convoId: string): boolean {
        const conversation = this.state.conversations.find((candidate) => candidate.id === convoId);
        return !!conversation && isSubChat(conversation);
    }

    private abortUploadsForChildConvos(): void {
        for (const [localId, convoId] of this.uploadConvos) {
            if (this.isChildConvo(convoId)) this.inFlightUploads.get(localId)?.abort();
        }
    }

    private markChildBlocked(message: PendingMessage): void {
        message.attachState = "error";
        message.errorKind = "send_failed";
        message.errorMessage = "Can't send to a read-only subagent transcript.";
    }

    /**
     * Puts one outbox row on the socket. False means it did not go (no welcomed connection, or
     * nothing to send yet) and should be tried again; the journal answers a refusal with an error
     * frame carrying the `request_id`, which is the row's local id.
     */
    private sendPendingMessage(message: PendingMessage, connection = this.connection): boolean {
        if (this.isChildConvo(message.convoId)) {
            this.patch({ controlError: "Couldn't send to a read-only subagent transcript." });
            return false;
        }
        if (
            message.peopleDeviceId !== undefined &&
            (this.peopleReplay?.pending ||
                !this.state.peopleChatEnabled ||
                message.errorKind ||
                // An older journal would drop `to` and give the message to the other person.
                (message.to && !this.state.peopleChatTo) ||
                message.peopleDeviceId !== this.state.session?.deviceId)
        )
            return false;
        if (message.kind === "image" || message.kind === "file") {
            if (!message.blobRef || this.dismissedAttachments.has(message.localId)) return false;
            return (
                connection?.send({
                    op: "send",
                    convo_id: message.convoId,
                    type: message.kind,
                    blob_ref: message.blobRef,
                    payload: this.attachmentPayload(message),
                    local_id: message.localId,
                    request_id: message.localId,
                }) !== false
            );
        }
        return (
            connection?.send({
                op: "send",
                convo_id: message.convoId,
                type: "text",
                payload: {
                    body: message.body,
                    local_id: message.localId,
                    to: message.to,
                    ...(message.mentions && { mentions: message.mentions }),
                    files: message.files,
                },
                local_id: message.localId,
                request_id: message.localId,
            }) !== false
        );
    }

    /**
     * The journal refused a send (a read-only conversation, a file where files do not go). The row
     * becomes a failed one the user can retry or discard; false when the id names no queued row.
     */
    private async failRefusedSend(localId: string, detail?: string, notice?: string): Promise<boolean> {
        const db = this.database;
        const gen = this.sessionGen;
        if (!db) return false;
        const message = (await db.outbox()).find((candidate) => candidate.localId === localId);
        if (!message || this.sessionGen !== gen || this.database !== db) return false;
        message.attachState = "error";
        message.errorKind = "send_failed";
        message.errorMessage = notice ?? (detail ? `Not sent: ${detail}.` : "The server didn't accept this.");
        if (!(await this.persistAttachment(message, db, gen))) return true;
        await this.refreshSelectedConversation(message.convoId, db, gen).catch(() => undefined);
        return true;
    }

    private scheduleAck(cursor: number): void {
        this.pendingAck = Math.max(this.pendingAck, cursor);
        if (this.ackTimer !== undefined) return;
        this.ackTimer = window.setTimeout(() => {
            this.ackTimer = undefined;
            if (this.connection?.send({ op: "ack", cursor: this.pendingAck })) this.pendingAck = 0;
        }, 250);
    }

    private scheduleRead(conversationId: string, upToSeq: number, delay = 400, evenIfMarked?: boolean): void {
        const previous = this.readHighWater.get(conversationId) ?? 0;
        this.readHighWater.set(conversationId, Math.max(previous, upToSeq));
        const currentTimer = this.readTimers.get(conversationId);
        window.clearTimeout(currentTimer);
        this.readTimers.set(
            conversationId,
            window.setTimeout(() => void this.flushRead(conversationId, evenIfMarked), delay),
        );
    }

    private async flushRead(conversationId: string, evenIfMarked?: boolean): Promise<void> {
        this.readTimers.delete(conversationId);
        if (!this.database) return;
        // No read marker for a chat marked unread: the journal would clear the mark. Opening it
        // again clears the mark first, and reads resume.
        if (!evenIfMarked && this.state.unreadOverrideIds.has(conversationId))
            this.readHighWater.delete(conversationId);
        const upToSeq = this.readHighWater.get(conversationId);
        if (upToSeq === undefined) return;
        const sent =
            this.connection?.send({ op: "read_marker", convo_id: conversationId, up_to_seq: upToSeq }) ?? false;
        if (!sent) return;
        this.readHighWater.delete(conversationId);
        await this.database.markLocallyRead(conversationId, upToSeq);
        await this.refreshConversations();
    }

    private clearHistoryError(): void {
        if (!this.historyError) return;
        if (this.state.connectionError === this.historyError) this.patch({ connectionError: undefined });
        this.historyError = undefined;
    }

    /**
     * `keepChat` leaves what the open chats show and know (loaded history pages, activity, live
     * streams) for the caller to let go with resetChatLiveState once it has something to replace
     * them with.
     */
    private resetTransientSyncState(keepChat = false): void {
        this.clearRpcCreateWatchdog();
        // Abort an in-flight message search and bump the guard so any late result is ignored —
        // covers logout and the snapshot/session transition that also call this. Clear the section
        // too: the aborted request's result is guarded off, so leaving it would strand a "Searching…"
        // state that never re-fires (the search effect keys on the query, which is unchanged here).
        this.searchAbort?.abort();
        this.searchAbort = undefined;
        this.searchSeq += 1;
        if (this.state.messageSearch) this.patch({ messageSearch: undefined });
        this.closeGoToNumber();
        for (const timer of this.readTimers.values()) window.clearTimeout(timer);
        window.clearTimeout(this.ackTimer);
        window.clearTimeout(this.trackerInboxRefetchTimer);
        this.trackerInboxRefetchTimer = undefined;
        window.clearTimeout(this.chatTasksRefetchTimer);
        this.chatTasksRefetchTimer = undefined;
        this.chatTasksStaged.clear();
        this.inboxWalking = false;
        this.inboxPendingWrites.clear();
        window.clearTimeout(this.trackerMissionsRefetchTimer);
        this.trackerMissionsRefetchTimer = undefined;
        this.trackerMissionRefetchPending = false;
        window.clearTimeout(this.conversationMissionsRefetchTimer);
        this.conversationMissionsRefetchTimer = undefined;
        this.conversationMissionsCache.clear();
        this.conversationMissionsCacheGen.clear();
        window.clearTimeout(this.trackerItemWorkingRefetchTimer);
        this.trackerItemWorkingRefetchTimer = undefined;
        window.clearTimeout(this.briefingExpiryTimer);
        this.briefingExpiryTimer = undefined;
        this.briefingGen += 1;
        window.clearTimeout(this.coordinatorRefetchTimer);
        this.coordinatorRefetchTimer = undefined;
        this.coordinatorEpoch += 1;
        this.coordinatorStale = false;
        window.clearTimeout(this.routinesRefetchTimer);
        this.routinesRefetchTimer = undefined;
        this.routinesGen += 1;
        this.readTimers.clear();
        this.readHighWater.clear();
        this.ackTimer = undefined;
        this.pendingAck = 0;
        if (!keepChat) this.resetChatLiveState();
    }

    /** Forgets the loaded history pages and the live activity and streams of every chat. */
    private resetChatLiveState(): void {
        this.historyError = undefined;
        this.history.clear();
        this.conversationTailFetches.clear();
        this.consentHistoryFetches.clear();
        this.activities.clear();
        this.statuses.clear();
        this.textStreams.clear();
        this.toolStreams.clear();
        this.retiredStreamRefs.clear();
    }

    /** Does any chat name a box without a name in either roster or on the conversation itself? */
    private hasUnknownBox(): boolean {
        const known = new Set<number>();
        for (const agent of this.state.agents ?? []) known.add(agent.device_id);
        for (const device of this.state.agentDevices ?? []) known.add(device.device_id);
        return this.state.conversations.some(
            (conversation) =>
                conversation.agent_device_id != null &&
                !known.has(conversation.agent_device_id) &&
                !conversation.agent_device_name?.trim(),
        );
    }

    private patch(update: Partial<ClientState>): void {
        const bump = "connectionError" in update && update.connectionError ? 1 : 0;
        this.state = {
            ...this.state,
            ...update,
            connectionErrorSeq: this.state.connectionErrorSeq + bump,
            controlErrorSeq:
                (this.state.controlErrorSeq ?? 0) + ("controlError" in update && update.controlError ? 1 : 0),
        };
        const target = this.state.documentTarget;
        if (
            target &&
            (target.chat !== this.state.selectedConversationId ||
                this.state.trackerView?.open ||
                this.state.opsView?.open)
        ) {
            this.state.documentTarget = undefined;
        }
        this.emit();
    }

    private emit(): void {
        const desktop = (window as Window & { electron?: ElectronBadgeBridge }).electron;
        // In a browser there is no desktop badge to update. Don't rebuild the entire sidebar
        // index for every client patch (including each incoming stream frame).
        if (desktop) {
            // The desktop badge counts exactly the rows Active renders as top-level. Archived
            // conversations are hidden from the active list and skipped by mark-all-read, so they
            // must not inflate the badge; likewise a hidden done child (no row, no way to clear it)
            // and a nested child both contribute zero, so the badge can never outlive its rows.
            const index = buildSidebarIndex(
                this.state.conversations,
                this.state.archivedIds,
                this.state.collapsedSubagentParentIds,
            );
            const unread = this.state.conversations.reduce(
                (total, conversation) =>
                    total +
                    (!this.state.archivedIds.has(conversation.id) && rendersAsTopLevelRow(conversation, index)
                        ? conversation.unread_count
                        : 0),
                0,
            );
            desktop.send("setBadgeCount", unread);
        }
        for (const listener of this.listeners) listener();
    }
}

/**
 * Bind a GET /briefings/latest (or refresh 202) body defensively: the journal is a separate
 * service, so a version-skewed or malformed field degrades (no briefing, no refresh) rather than
 * crashing the render. A body that is not an object at all throws, which the loader reports.
 */
export function sanitizeBriefingLatest(raw: unknown): BriefingLatest {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        throw new Error("The journal server returned a malformed briefing.");
    }
    const value = raw as Record<string, unknown>;
    const finite = (candidate: unknown): number | undefined =>
        typeof candidate === "number" && Number.isFinite(candidate) ? candidate : undefined;
    const b = value.briefing as Record<string, unknown> | null | undefined;
    const briefing =
        b &&
        typeof b === "object" &&
        typeof b.id === "string" &&
        typeof b.body === "string" &&
        typeof b.convo_id === "string" &&
        finite(b.created_at) !== undefined
            ? {
                  id: b.id,
                  body: b.body,
                  created_at: b.created_at as number,
                  convo_id: b.convo_id,
                  seq: finite(b.seq) ?? 0,
              }
            : null;
    const r = value.refresh as Record<string, unknown> | null | undefined;
    const refresh =
        r &&
        typeof r === "object" &&
        (r.state === "pending" || r.state === "failed" || r.state === "timed_out") &&
        finite(r.requested_at) !== undefined
            ? {
                  requested_at: r.requested_at as number,
                  state: r.state as BriefingRefresh["state"],
                  ...(finite(r.expires_at) !== undefined ? { expires_at: r.expires_at as number } : {}),
                  ...(typeof r.outcome === "string" ? { outcome: r.outcome } : {}),
              }
            : null;
    return {
        briefing,
        refresh,
        next_refresh_at: finite(value.next_refresh_at) ?? null,
        has_coordinator: value.has_coordinator === true,
    };
}

/** A `/coordinator` body's `convo_id`: the id, null for none, undefined when it says nothing. */
function coordinatorIdIn(raw: unknown): string | null | undefined {
    if (!raw || typeof raw !== "object" || !("convo_id" in raw)) return undefined;
    const id = (raw as { convo_id?: unknown }).convo_id;
    if (id === null) return null;
    return typeof id === "string" ? id || null : undefined;
}

/**
 * The routines rules and wording. Only the Coordinator sheets call the routines methods, and they
 * import this module themselves, so it ships in their chunk rather than at startup, and is already
 * loaded by the time a sheet calls in.
 *
 * Each write loads it before reading any state or sending its request, never between a response
 * and the state update: a yield there would let another write (a delete racing a pause) land first
 * and then be undone. The list read fetches it alongside the GET, under its generation check.
 */
type RoutineRulesModule = typeof import("./routines");
function routineRules(): Promise<RoutineRulesModule> {
    return import("./routines");
}

/** The rules, or the message to show if their chunk could not be fetched. */
async function loadRoutineRules(): Promise<RoutineRulesModule | string> {
    try {
        return await routineRules();
    } catch (error) {
        return errorMessage(error);
    }
}

/** The `{routine}` of a create or edit answer, or null when malformed. */
function routineIn(rules: RoutineRulesModule, raw: unknown): Routine | null {
    return rules.parseRoutine(raw && typeof raw === "object" ? (raw as { routine?: unknown }).routine : undefined);
}

/** A failed routines write in the sheet's words. */
function routineFailure(rules: RoutineRulesModule, error: unknown, collection: boolean): string {
    if (error instanceof JournalApiError) {
        const message = rules.routineErrorMessage(error.status, error.body, collection);
        if (message) return message;
    }
    return errorMessage(error);
}

export function errorMessage(error: unknown): string {
    if (error instanceof JournalApiError && error.retryAfter) {
        return `${error.message} (${error.retryAfter}s)`;
    }
    return error instanceof Error ? error.message : "Something went wrong.";
}

/**
 * Why an item comment was not written. A refusal (a 4xx other than an expired or refused session
 * or a rate limit) says what the journal said: its `message`, else — for `too_many_attachments` —
 * the limit (the response's `max`), else its `reason`, else the sentence for an error code this
 * client knows, else that the server refused it and with what status. Anything else — offline, a timeout, a 5xx, auth, a rate
 * limit with its wait — is the ordinary error message.
 */
export function commentFailureMessage(error: unknown): string {
    if (
        !(error instanceof JournalApiError) ||
        error.status < 400 ||
        error.status >= 500 ||
        error.status === 401 ||
        error.status === 403 ||
        error.status === 429
    ) {
        return errorMessage(error);
    }
    // A refused signature says what to do about it rather than the verifier's reason.
    if (error.code === "approval_invalid") return errorMessage(error);
    const body = error.body ?? {};
    if (typeof body.message === "string" && body.message.trim()) return body.message.trim();
    if (error.code === "too_many_attachments") {
        const max = typeof body.max === "number" && body.max > 0 ? body.max : JOURNAL_ATTACHMENTS_MAX;
        return `The journal takes at most ${max} attachments on one comment.`;
    }
    if (error.code === "body_too_long") {
        return bodyTooLongMessage(typeof body.max === "number" && body.max > 0 ? body.max : JOURNAL_BODY_MAX);
    }
    if (typeof body.reason === "string" && body.reason.trim()) {
        return `The server refused it: ${body.reason.trim().replace(/_/g, " ")}.`;
    }
    return knownErrorMessage(error.code) ?? `The server refused it (HTTP ${error.status}).`;
}

// The journal's largest page. The open-items walk is sequential, so on a real network each extra
// page is another round trip before the inbox can show anything; the default 100 took a dozen.
const OPEN_ITEMS_PAGE = 500;

/** The Done tab's page: what the user answered, decided or read, most recently touched first. */
const INBOX_DONE_FILTER = {
    state: "done",
    kind: ["question", "decision", "notice"],
    sort: "acted",
    limit: 50,
} as const;

/** True when `row` comes after `mark` in the journal's `sort=acted` order (the user's last action
 *  first, then the higher number). */
function sortsAfter(row: TrackerItem, mark: TrackerItem): boolean {
    const r = doneSortKey(row);
    const m = doneSortKey(mark);
    return r < m || (r === m && row.num < mark.num);
}

function keepNewerProjectStatus(project: Project, previous?: Project): Project {
    // The journal clears status_updated_at along with the status. The row still dates that write.
    return previous &&
        previous.id === project.id &&
        (previous.status_updated_at ?? previous.updated_at) > (project.status_updated_at ?? project.updated_at)
        ? previous
        : project;
}

/** Done rows in the journal's `sort=acted` order. */
function inDoneOrder(rows: TrackerItem[]): TrackerItem[] {
    return [...rows].sort((a, b) => (sortsAfter(a, b) ? 1 : sortsAfter(b, a) ? -1 : 0));
}

/** A fresh per-setting generation counter set. */
/** Where a failed save of each setting shows its error. */
const SETTING_ERRORS = {
    notices: "userSettingsError",
    display_mode: "displayModeError",
    time_zone: "timeZoneError",
    auto_archive_days: "autoArchiveError",
    auto_approve_coordinator_spawns: "spawnApprovalError",
    coordinator_avatar: "coordinatorAvatarError",
} as const satisfies Record<keyof UserSettings, keyof ClientState>;

const zeroSettingGens = (): Record<keyof UserSettings, number> =>
    Object.fromEntries(Object.keys(SETTING_ERRORS).map((key) => [key, 0])) as Record<keyof UserSettings, number>;

const APPROVAL_SWITCH_NAMES: Record<ApprovalSwitch, string> = {
    consent: "Coordinator approval of chats and spawns",
    transfers: "Coordinator approval of file transfers",
    spawnApproval: "Auto-approval",
};

/** The switches by name, as the subject of a sentence: "Auto-approval", "A and B", "A, B and C". */
export function approvalSwitchNames(switches: readonly ApprovalSwitch[]): string {
    const names = switches.map((key) => APPROVAL_SWITCH_NAMES[key]);
    const last = names.pop() ?? "";
    return names.length ? `${names.join(", ")} and ${last}` : last;
}

/** Shown on the sign-in page after "Sign out anyway". */
const signOutUnsavedWarning = (switches: readonly ApprovalSwitch[]): string =>
    `${approvalSwitchNames(switches)} may still be on. Sign in and check Settings.`;

/** A change to an approval switch: `result` is set once it has been saved (true) or has failed. */
type ApprovalSwitchSave = { off: boolean; saved: Promise<boolean>; result?: boolean };
/** Where an approval switch is read from: GET /settings or GET /coordinator. */
type ApprovalSwitchRead = "settings" | "coordinator";

/** The PATCH /settings queues with nothing waiting. */
const emptySettingsWrites = (): Record<"spawnApproval" | "other", Promise<unknown>> => ({
    spawnApproval: Promise.resolve(),
    other: Promise.resolve(),
});

/** The label of a notice's one-tap answer; the journal closes the notice when it is tapped. */
const SEEN_ACTION = "Seen";

/** GET/PATCH /settings or a settings frame. Only a boolean `notices` may flip the switch.
 *  Older journals omit optional fields, so a missing key leaves its last known value alone. */
function parseUserSettings(raw: unknown): UserSettings | null {
    if (typeof raw !== "object" || raw === null) return null;
    const {
        notices,
        auto_archive_days: days,
        auto_approve_coordinator_spawns: spawns,
        coordinator_avatar: avatar,
        display_mode: mode,
        time_zone: zone,
    } = raw as Partial<Record<keyof UserSettings, unknown>>;
    if (typeof notices !== "boolean") return null;
    return {
        notices,
        // Present but unknown reads as quiet; absent keeps whatever is already known.
        ...("display_mode" in raw ? { display_mode: parseDisplayMode(mode) } : {}),
        ...(zone === null || isValidZone(zone) ? { time_zone: zone } : {}),
        ...(typeof spawns === "boolean" ? { auto_approve_coordinator_spawns: spawns } : {}),
        ...(typeof days === "number" && Number.isInteger(days) && days >= 0 ? { auto_archive_days: days } : {}),
        ...(avatar === null || (typeof avatar === "string" && avatar.trim()) ? { coordinator_avatar: avatar } : {}),
    };
}
