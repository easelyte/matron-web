/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { CoordinatorDecision } from "./coordinator-consent";
import type { PasskeyView } from "./passkeys";
import type { Routine } from "./routines";

export const MESSAGE_EVENT_TYPES = new Set([
    "text",
    "tool_output",
    "diff",
    "prompt",
    "permission_request",
    "file",
    "image",
    "spawn_outcome",
    // v1: tracker markers are not unread messages — `item`/`milestone`/`mission` are
    // deliberately OUT of this set to avoid unread-badge churn (revisit in a later pass).
]);

/**
 * A silent event is content the user can read in the chat but is never told about: `silent: true`
 * on the payload of any message type (protocol "Silent events"). It is shown like any other row,
 * but never counts as unread and never raises a notification. A bridge sets it on a card that only
 * records something, such as the one for a reminder an agent set itself. Only a literal `true`
 * counts, as on the server.
 */
export function isSilentEvent(event: { payload?: Record<string, unknown> | null }): boolean {
    return event.payload?.silent === true;
}

export interface MatronConfig {
    brand?: string;
    journal_server_url?: string;
    privacy_policy_url?: string;
    /** Exact HTTPS viewer origins enrolled for in-app secret entry. */
    secret_viewer_origins?: string[];
}

export interface Session {
    serverUrl: string;
    token: string;
    deviceId: number;
    userId: number;
    username: string;
}

export interface LoginResponse {
    token: string;
    device_id: number;
    user_id: number;
}

/** POST /login/2fa: the token, and whether a recovery code was spent to get it. */
export interface TwoFactorLoginResponse extends LoginResponse {
    used_recovery_code: boolean;
    recovery_codes_left: number;
}

/** POST /2fa/setup and /login/2fa/setup: the new secret, as text and as an otpauth:// URI for the QR. */
export interface TwoFactorSetup {
    secret: string;
    otpauth_uri: string;
    issuer: string;
    account: string;
}

/** GET /2fa. `available` is false on a server that cannot store two-factor secrets. */
export interface TwoFactorStatus {
    enabled: boolean;
    enabled_at: number | null;
    recovery_codes_left: number;
    required: boolean;
    available: boolean;
}

/** GET /account/email. `reset_by_email` is false while the journal cannot send mail. */
export interface AccountEmail {
    email: string | null;
    reset_by_email: boolean;
}

/** A row of GET /users (admins), as far as this client uses it. */
export interface JournalUser {
    id: number;
    name: string;
    email: string | null;
    is_admin: boolean;
}

// A box's last capacity report (protocol.md "Box status (`box_status`)"): served as `status`
// on GET /devices for agent devices that have ever reported, and pushed live to client sockets
// as `{kind:'box_status', device_id, reported_at, ...blocks}`. Every block is optional — the
// bridge sends whichever it has — and `reported_at` says how old the numbers are.
export interface BoxStatusLimitLine {
    id: string;
    label: string;
    percent: number;
    // Human reset text ("Sep 28 at 1:10am (Europe/London)") and/or an ISO-8601 instant; each
    // independently optional per line.
    resets?: string;
    resets_at?: string;
}

export interface BoxLogin {
    state: "ok" | "expired" | "logged_out";
    checked_at: number;
    since?: number;
}
export interface BoxStatus {
    reported_at: number;
    activity?: {
        live_sessions: number;
        last_hour: Array<{ path: string; sessions: number }>;
    };
    // New usage metadata is untrusted until read by the lazy Boxes model.
    limits?: {
        /** Deprecated: the older of the per-provider times below. Read those first. */
        as_of: number;
        lines: BoxStatusLimitLine[];
        /** When the Claude lines were read (epoch ms); absent from older bridges and journals. */
        claude?: unknown;
        /** When the Codex lines (`codex:` ids) were read (epoch ms); absent from older bridges and journals. */
        codex?: unknown;
    };
    disk?: {
        free_bytes: number;
        total_bytes: number;
    };
    account?: {
        email: string;
        /** The Claude login's organisation; optional. */
        org_id?: unknown;
    };
    /**
     * The Codex login the Codex lines were read under: `id` is the account the allowance belongs
     * to (boxes sharing it are one Codex account), `email` and `plan` are for display. Each field
     * is optional; the Boxes reader requires at least `id` or `email`.
     */
    codex_account?: unknown;
    logins?: {
        claude?: BoxLogin & { expires_at?: number };
        codex?: BoxLogin;
    };
    // Host CPU/RAM, refreshed by small vitals-only reports between full ones.
    vitals?: { cpu_pct: number; ram_pct: number; sampled_at_ms: number };
}

export interface DeviceDTO {
    device_id: number;
    kind: string;
    name?: string;
    last_seen_at?: number;
    connected: boolean;
    /** Not connected, but asleep rather than gone: a request aimed at it starts it. Absent when
     *  connected, when the box can't be woken, and on journals that predate the flag. */
    wakeable?: boolean;
    is_self: boolean;
    /** The journal-held tag character shown before an agent box's chat titles; null = automatic. */
    tag_char?: string | null;
    avatar?: string | null;
    /** Enrolment time (ms); the Devices list sorts newest first within apps and agent boxes. */
    created_at?: number;
    /** How many events the device's cursor trails the user's head. */
    lag?: number;
    status?: BoxStatus;
    /** An agent box's stored defaults for new sessions (see BoxDefaults). Absent on journals
     *  that predate per-box defaults, and on client devices. */
    defaults?: BoxDefaults;
}

/** POST /pair/preview: who is asking to pair, and how long the code has left (seconds). */
export interface PairPreview {
    requester_ip: string;
    expires_in: number;
}

/** POST /link/start: the code this device shows, and its lifetime (seconds). */
export interface LinkStart {
    link_code: string;
    expires_in: number;
}

/** POST /link/status: still waiting for a scan, or claimed by a device asking to sign in. */
export type LinkStatus =
    | { status: "waiting"; expires_in: number }
    | { status: "claimed"; device_name: string; requester_ip: string; expires_in: number };

export interface DevicesResponse {
    devices: DeviceDTO[];
}

export interface RecentFolder {
    path: string;
    last_used: number | null;
}

/** One choice a box offers on its `recent_folders` reply (`agent_options`, `model_options`,
 *  `effort_options`): `value` is what the `start` RPC takes, `label` what the picker shows
 *  (never empty — the parser falls back to `value`). */
export interface StartOption {
    value: string;
    label: string;
}

/** The New session sheet's picks for `start`. An absent key leaves the choice to the box. */
export interface StartSessionPicks {
    agent?: string;
    model?: string;
    effort?: string;
}

export interface PeopleMention {
    kind: "agent" | "person";
    ref: string;
    start: number;
    len: number;
}

/** Who a message in a people chat is for, seen from its author: their own agent, or the other person. */
export type MessageTo = "own" | "peer";

export interface PeopleChatSession {
    convo_id: string | null;
    /** `none`: it would answer, and nothing was asked of it yet. */
    state: "none" | "ready" | "starting" | "box_off" | "unavailable";
    kind: string;
}

export interface PeopleChat {
    id: string;
    convo_id: string;
    state: "open" | "invited" | "waiting" | "not_delivered" | "ended";
    role: "starter" | "invitee";
    hidden?: boolean;
    undelivered?: boolean;
    people: { name: string; address?: string; me: boolean }[];
    agents: {
        ref: string;
        name?: string;
        label?: string;
        mine: boolean;
        state?: string;
        box?: string;
        agent_convo_id?: string;
        /** The session that is the reader's own agent here; its `convo_id` is null until it runs. */
        session?: PeopleChatSession;
    }[];
    readers?: string[];
    /** Messages of the other person for the reader's own agent, which wait for the reader's yes. */
    asks?: { seq: number; too_long?: boolean }[];
    /** How much the reader's own agent may do here. At "strict" it takes no messages of the other person. Absent from
     *  older journals. */
    level?: string;
    /** The three options in force in this chat, when the journal sends them. */
    limits?: PeopleChatMix;
    /** `limits` is Strict only because the reader's computer is to be updated. */
    limits_need_update?: boolean;
    updated_at: number;
}

export interface Conversation {
    id: string;
    title: string;
    /** The bridge's own generated title, which `title` replaces with the mission's name while the
     *  conversation is on a mission. Absent from older journals; null on the journal's own rows. */
    auto_title?: string | null;
    session_state: string;
    session_outcome?: string | null;
    /** A waiting session's background-work lease (epoch ms): its agent still works in the background
     *  (a subagent or command its last turn started) until then, unless the bridge renews it. Absent
     *  otherwise, and from older journals. */
    background_until?: number;
    last_seq: number;
    unread_count: number;
    snippet: string;
    created_at: number;
    parent_convo_id?: string | null; // null/undefined = top-level; set once at child creation, immutable
    /** The agent box that manages this conversation (`GET /snapshot`); null for legacy rows. */
    agent_device_id?: number | null;
    /** The box name retained even after the device leaves the account. */
    agent_device_name?: string | null;
    last_ts?: number;
    /** -1 when unknown: a snapshot row with unread messages, as the journal sends no read point. */
    read_up_to_seq: number;
    agent_kind?: string | null; // which backend runs this conversation ('claude' | 'codex'); null/undefined = unknown, no marker
    /** "channel" for a conversation a script posts into (alerts, digests); null for any other.
     *  Set once by the journal at creation. Absent from journals without the field. */
    kind?: string | null;
    chat_kind?: "people" | null;
    people_chat?: PeopleChat;
    people_chat_agent?: { chat_id: string };
    /** The people chat this conversation is the session of: drawn inside that chat, and in no list. */
    people_chat_session?: string;
    /** Journal-created conversation (e.g. People). */
    system?: string | null;
    /** The number of the conversation's current mission (null when none, or one this device may
     *  not see), for a link. From /snapshot; a journal retitle's convo_meta refreshes it. */
    mission_num?: number | null;
    /** Rolling bullet digest maintained by the owning bridge, stored as the raw
        "• a\n• b" text the bridge published. Absent against a server that does not send the
        field; "" when the server knows the field but the bridge never wrote a digest. Parsed
        for display by `conversationSummary()` in ./summary. */
    summary?: string;
    /** Epoch-ms of the last summary CHANGE, as observed by the journal server. 0/undefined =
        never written or an older server — the surface then shows no age label rather than a
        1970 date. Server-observed, so treat it as a lower bound on the digest's real age. */
    summary_updated_at?: number;
    /** Client-only (never sent by the server): the tool call the last message event reported,
        when it was one — the sidebar reads it as plain English with Developer view off. Absent
        after a snapshot replace; the preview then falls back to the server snippet. */
    last_step?: { tool: string; input: Record<string, string | undefined> } | null;
    /** A room's owner plus joined participant device ids (`/snapshot`, membership `convo_meta`);
     *  absent on a conversation that was never an agent-chat room. */
    participants?: number[];
    /** A room's participant conversation ids, owner side first; [] when unknown or nobody is
     *  joined. Present on exactly the rows that carry `participants`. */
    participant_convos?: string[];
    /** Client-only: the user's own name for the chat and its emoji, "" for none (see labels.ts).
     *  Absent on a journal without chat names; a pin's label and emoji stand in there. */
    own_name?: string;
    own_icon?: string;
}

/** The user's own name and emoji for a chat, "" for a part that is not set. */
export interface ChatLabel {
    label: string;
    emoji: string;
}

/** One of the user's agent boxes as the snapshot and `device_meta` frames describe it. */
export interface AgentRosterEntry {
    device_id: number;
    name: string;
    /** A private box: a mission started there is kept out of a shared project. */
    private?: boolean;
    tag_char?: string | null;
    avatar?: string | null;
}

export interface SnapshotResponse {
    conversations: Array<
        Omit<Conversation, "read_up_to_seq"> & {
            read_up_to_seq?: number;
            /** Only present when the latest people-chat text is the user’s own acknowledged send. */
            last_message?: { seq: number; payload: { local_id: string } };
        }
    >;
    agents?: AgentRosterEntry[];
    seq: number;
    capabilities?: string[];
    /** Journal pins; absent on a journal that predates them (parsed by pins.ts pinsFromContainer). */
    pins?: unknown;
    /** The user's own chat names, `{changes, at}`; absent when there are none (see labels.ts). */
    labels?: unknown;
}

/** The newer session on the same box the app offers to move a pin to. */
export interface ConvoPinSuccessor {
    convo_id: string;
    title: string;
    created_at: number;
}

/** A journal-backed pinned desk chat (journal protocol "Pins"). */
export interface ConvoPin {
    convo_id: string;
    /** One line, 1–24 characters; the row's primary text. */
    label: string;
    /** A short token, or "" to draw the label's first letter instead. */
    emoji: string;
    position: number;
    device_id: number | null;
    /** The pinned conversation is gone; the row offers only Move pin… and Unpin. */
    missing?: true;
    successor?: ConvoPinSuccessor;
    created_at: number;
    updated_at: number;
}

export type EventPayload = Record<string, unknown>;

export interface JournalEvent {
    kind?: "journal";
    seq: number;
    convo_id: string;
    ts: number;
    sender: string;
    type: string;
    payload: EventPayload;
}

export interface MessagesResponse {
    events: JournalEvent[];
}

/**
 * A single full-text search hit over message content, as returned by the server's
 * `GET /search` endpoint. `snippet` carries `**…**` markers around the matched terms
 * and `…` for elided context; `live` is true while the hit's conversation is running.
 */
export interface SearchHit {
    convo_id: string;
    title: string;
    seq: number;
    ts: number;
    sender: string;
    snippet: string;
    live: boolean;
}

export interface SearchResponse {
    hits: SearchHit[];
}

/** What `GET /search/all` can find besides conversations. */
export type GlobalSearchKind = "mission" | "item" | "memory" | "project";

/**
 * One tracker hit from `GET /search/all`: the entity a match rolled up to (a milestone's mission,
 * a comment's item). `why` is the tier it was found in ("number", "exact", "words", "stemmed",
 * "similar", "some_words"); `snippet` carries `**…**` markers like a message hit. A memory has a
 * `name` and no `num`; its `title` is the memory's one-line description.
 */
export interface GlobalSearchResult {
    kind: GlobalSearchKind;
    id: string;
    num: number | null;
    name: string | null;
    title: string;
    state: string | null;
    mission_num: number | null;
    why: string;
    field: string;
    snippet: string | null;
}

/** A conversation whose messages match, from `GET /search/all`: its newest matching message. */
export interface GlobalSearchChat {
    convo_id: string;
    title: string;
    parent_title?: string | null;
    count: number;
    exact: boolean;
    live: boolean;
    top: { seq: number; ts: number; sender: string; excerpt: string };
}

export interface GlobalSearchResponse {
    results: GlobalSearchResult[];
    chats?: GlobalSearchChat[];
}

/** The Search page's results, bound to the query that produced them (like MessageSearchState). */
export interface GlobalSearchState {
    query: string;
    results: GlobalSearchResult[];
    chats: GlobalSearchChat[];
    loading: boolean;
    failed: boolean;
}

/**
 * What a tracker number is (`GET /lookup`). Items, missions, milestones and projects share one
 * per-user number space, so a number alone does not say which kind it names. `num` and `title`
 * are absent on an older journal; `mission` is the mission a milestone sits on.
 */
export type NumberLookupKind = "item" | "mission" | "milestone" | "project";
export interface NumberLookup {
    kind: NumberLookupKind;
    id: string;
    num?: number;
    title?: string;
    mission?: { id: string; num: number };
}

/** `none`: no such number (or not visible to this user). `failed`: the journal could not be asked. */
export type NumberLookupOutcome =
    { status: "found"; hit: NumberLookup } | { status: "none" } | { status: "failed"; server?: true };

/** The result of opening an untyped tracker address (including an owner we can't show). */
export type NumberLinkOpenOutcome = "opened" | "none" | "failed" | "server" | "others";

/**
 * Message-content search state (Apple-parity "Messages" section). The conversation list search box
 * filters chat titles in-memory (the "Chats" behaviour); this holds the server-side content
 * hits for the same query. `query` is the query the current `hits` belong to, so the view can
 * ignore results that raced in after the box was cleared or retyped.
 */
export interface MessageSearchState {
    query: string;
    hits: SearchHit[];
    loading: boolean;
    failed: boolean;
}

/**
 * Find in chat: one search within the open conversation. `matchSeqs` holds the matching messages'
 * seqs newest first and `index` the one in view (0 = newest). An empty `query` is a bar opened with
 * nothing searched yet.
 */
export interface ChatSearchState {
    conversationId: string;
    query: string;
    matchSeqs: number[];
    index: number;
    loading: boolean;
    failed: boolean;
    /** Bumped each time the bar should take keyboard focus (Ctrl/⌘F while it is already open). */
    focusTick: number;
}

/** `none`: a document the person started on the Docs page, in no chat or mission. */
export type DocHome = { kind: "chat" | "mission" | "none"; id: string };
export type DocsFrame =
    | { kind: "docs"; op: "refresh" }
    /** What is in Recently deleted. */
    | { kind: "docs_deleted"; op: "changed" }
    | { kind: "docs"; op: "changed"; home: DocHome; doc_id: string; version: number; deleted?: boolean };
export type DocsShareFrame =
    | { kind: "docs_share"; op: "refresh" }
    | { kind: "docs_share"; op: "changed" | "ended"; share_id: string; revision: number; doc_id?: string };
export type DocsGoogleFrame =
    | { kind: "docs_google"; op: "refresh" }
    | { kind: "docs_google"; op: "changed"; doc_id: string; review_revision: number | null };
export interface JournalControlFrame {
    features?: {
        integrations_v1?: boolean;
        integrations_settings_v1?: boolean;
        docs?: boolean;
        project_share_v1?: boolean;
        docs_share_v1?: boolean;
        google_docs_share_v1?: boolean;
        docs_edit_v1?: boolean;
        /** One person's saves in a row are one version, so the page can save while its reader types. */
        docs_join_saves?: boolean;
        /** The journal lists every document of the person in one answer (the Docs page). */
        docs_list_v1?: boolean;
        /** A deleted document can be restored for 30 days. */
        docs_deleted_v1?: boolean;
        project_suggestions_v1?: boolean;
        chat_labels_v1?: boolean;
        project_emoji_v1?: boolean;
        people_chat?: number;
        people_chat_to?: number;
        people_chat_session?: number;
        people_chat_settings?: number;
        people_chat_unread_v1?: boolean;
    };
    kind: "control";
    op: string;
    seq?: number;
    code?: string;
    detail?: string;
    ref?: string;
    request_id?: string;
    local_id?: string;
    /** hello_ok: box memory RPCs never wake an offline agent on this relay. */
    /** hello_ok: the account’s agent roster, when supplied. */
    agents?: AgentRosterEntry[];
    /** hello_ok: the user's journal pins; absent on a journal that predates them. */
    pins?: unknown;
    /** `hello_ok` and the `settings` op carry the user's journal settings (unvalidated JSON). */
    settings?: unknown;
    /** hello_ok: the user's Coordinator conversation (null for none); absent on an older journal. */
    coordinator_convo_id?: unknown;
    /** hello_ok: archive changes since the hello's `archive_since`; absent on an older journal. */
    archive?: unknown;
    /** hello_ok: chat names and icons since the hello's `labels_since`; absent on an older journal. */
    labels?: unknown;
    /** hello_ok with `people_chat_unread_v1`: how many people chats have something new. */
    people_chat_unread?: number;
    /** hello_ok: marked-unread changes since the hello's `unread_marks_since`; absent on an older
     *  journal. */
    unread_marks?: unknown;
}

export interface JournalRpcFrame {
    kind: "rpc";
    response?: {
        request_id: string;
        agent_device_id: number;
        ok: boolean;
        result?: unknown;
        error?: {
            code: string;
            detail?: string;
        };
    };
}

export type RpcReply =
    | { ok: true; origin: "agent"; result: unknown }
    | {
          ok: false;
          origin: "agent" | "relay" | "timeout" | "teardown";
          code: string;
          detail?: string;
      };

export interface ToolStreamPayload {
    event: "append" | "sync" | "end";
    offset?: number;
    chunk?: string;
    content?: string;
    head_truncated?: boolean;
    reason?: string;
    meta?: {
        tool?: string;
        command?: string;
    };
}

export interface JournalEphemeralFrame {
    kind: "ephemeral";
    convo_id: string;
    message_ref?: string;
    text?: string;
    replace_text?: string;
    activity?: {
        state: "thinking" | "tool" | "idle";
        detail?: string;
    };
    tool_stream?: ToolStreamPayload;
    status?: SessionStatus;
}

// Live box-status fan-out (client sockets only, never replayed): a full replacement of the
// stored report for `device_id`. Blocks are validated client-side by `parseBoxStatus`.
export interface JournalBoxStatusFrame {
    kind: "box_status";
    device_id: number;
    reported_at: number;
    activity?: unknown;
    limits?: unknown;
    disk?: unknown;
    account?: unknown;
    codex_account?: unknown;
    vitals?: unknown;
}

export interface JournalDeviceMetaFrame {
    kind: "device_meta";
    device_id: number;
    name: string;
    tag_char?: string | null;
    avatar?: string | null;
}

export interface JournalBoxAvatarFrame {
    kind: "box_avatar";
    device_id: number;
    avatar: string | null;
}

export function parseBoxAvatar(value: unknown): string | null | undefined {
    return value === null || (typeof value === "string" && value.trim()) ? value : undefined;
}

// Coordinator briefing fan-out (client sockets only, never replayed; journal protocol.md
// "Coordinator briefings → Live frame"): pure invalidation — the app refetches GET /briefings/latest.
export interface JournalBriefingFrame {
    kind: "briefing";
    action: "published" | "refreshing" | "refresh_failed";
    briefing_id?: string;
}

// The user's new-chat defaults changed (journal protocol.md "Default model and effort"): sent to
// every live socket of the user, never replayed. Carries the full new state; validated client-side
// by `parseUserDefaults`.
export interface JournalDefaultsFrame {
    kind: "defaults";
    default_model?: unknown;
    default_effort?: unknown;
}

// One agent box's defaults changed (journal protocol.md "Box defaults"): sent to the user's
// client sockets, never replayed. Carries the box's full new state; validated client-side by
// `parseBoxDefaultsState`.
export interface JournalBoxDefaultsFrame {
    kind: "box_defaults";
    device_id?: unknown;
    default_agent?: unknown;
    default_model?: unknown;
    default_effort?: unknown;
}

// Journal pins fan-out (client sockets only): the full pin list after every change.
export interface JournalPinsFrame {
    kind: "pins";
    pins: unknown;
}

// The user's own chat names and icons (client sockets only): what changed, clearings included.
export interface JournalLabelsFrame {
    kind: "labels";
    changes: unknown;
    at?: unknown;
}

// Journal-synced set fan-out (client sockets only): archive/unarchive changes, the sweep's
// included, and marked-unread changes, a read marker's clears included.
export interface JournalArchiveFrame {
    kind: "archive" | "unread_marks";
    changes: unknown;
    at?: unknown;
}

export interface BoxIntegrationsFrame {
    kind: "box_integrations";
    device_id: number;
    reported_at: number | null;
    services: unknown;
    tools: unknown;
    /** The saved settings' `rev` the box last applied; absent on a box without switches. */
    settings_rev?: unknown;
}

/** A box's saved integration switches, whole, after any change. */
export interface IntegrationsSettingsFrame {
    kind: "integrations_settings";
    device_id: number;
    rev: unknown;
    services: unknown;
}

export interface JournalSharedFrame {
    kind: "shared";
    event: "mission_added" | "mission_changed" | "mission_removed";
    mission_id: string;
    grant_id?: string;
    what?: "milestone" | "item" | "mission" | "grant";
    owner?: SharedMission["owner"];
}

/** The new count of people chats with something new, whenever it changes. */
export interface PeopleChatUnreadFrame {
    kind: "people_chat_unread";
    count: number;
}
export type ServerFrame =
    | PeopleChatUnreadFrame
    | BoxIntegrationsFrame
    | IntegrationsSettingsFrame
    | DocsFrame
    | DocsShareFrame
    | DocsGoogleFrame
    | JournalEvent
    | JournalControlFrame
    | JournalEphemeralFrame
    | JournalRpcFrame
    | JournalBoxStatusFrame
    | JournalDeviceMetaFrame
    | JournalBoxAvatarFrame
    | JournalBriefingFrame
    | JournalDefaultsFrame
    | JournalBoxDefaultsFrame
    | JournalPinsFrame
    | JournalLabelsFrame
    | JournalArchiveFrame
    | JournalSharedFrame;

export interface SessionStatus {
    // MCP extras the process was spawned with. Absent on older bridges means unknown; [] means none.
    extras?: string[];
    model?: string;
    // v5 header subtitle: `model · workdir · run-state`. The bridge does not yet
    // include the session cwd in the status frame — the segment renders only when
    // present, so it lights up the moment the bridge adds it (tracked follow-up).
    workdir?: string;
    context?: {
        tokens: number;
        window: number;
        pct: number;
    };
    limits?: Array<{
        // Stable machine key. The bridge (final #156 contract) emits `session`, `week_all`,
        // and `week_<model-slug>` (e.g. `week_fable`, `week_sonnet_5`); `context` and the
        // host meters `host_cpu` / `host_ram` are client-synthesized (from `context` and the
        // top-level `vitals` below — the bridge never sends host meters inside limits[]).
        // Absent on older/cached frames — the client falls back to parsing `label`.
        id?: string;
        label: string;
        percent: number;
        // Raw used/limit pair (context bar rides these to show e.g. 144k/200k). Optional —
        // only the synthesized ctx meter carries them today.
        used?: number;
        limit?: number;
        unit?: string;
        model?: string;
        resets?: string;
        // Final #156 contract: an OPTIONAL ISO-8601 string — omitted when the reset text is
        // absent or unparseable, never null. resetDisplay still accepts a number here too as
        // a belt-and-suspenders fallback for any pre-contract frame.
        resets_at?: string | number;
        // NOT a wire field: the merged #156 contract has no epoch-ms reset (an early draft
        // carried `resets_at_ms` and dropped it as redundant — `Date.parse(resets_at)`
        // recovers it). Kept only as a client-side tolerance; resetDisplay prefers it if a
        // frame ever carries one.
        resets_at_ms?: number;
        // Epoch ms of the last REAL sample for this meter. NOT sent by the bridge inside
        // limits[] (#156 keeps vitals at top level): the client copies it from
        // `vitals.sampled_at_ms` onto the host_cpu / host_ram meters it synthesizes. Host
        // readings only refresh on turn-end and get replayed verbatim to new viewers, so on
        // an idle conversation the displayed value can be minutes/hours stale while looking
        // current. When present, the client expires stale readings (renders a muted state
        // past HOST_VITALS_STALE_MS). Absent → no staleness logic. See status.ts.
        sampled_at_ms?: number;
    }>;
    // Host machine vitals (bridge status frame, top-level — NOT a limits[] entry). CPU/RAM
    // percentages plus the epoch-ms time of their last real sample. Absent on bridges that
    // don't publish vitals → the CPU/RAM meters simply don't render (graceful degradation).
    // `sampled_at_ms` drives the same staleness muting as the per-meter field on limits[]:
    // host readings only refresh on turn-end and get replayed verbatim to new viewers, so an
    // idle conversation can show a minutes-old reading as live. See status.ts HOST_VITALS_STALE_MS.
    vitals?: {
        cpu_pct: number;
        ram_pct: number;
        sampled_at_ms: number;
    };
    email?: string;
    // The session's effort level. Tri-state on the wire: a string while the bridge tracks one,
    // an explicit null once it tracks none, and absent when the frame omits effort. A model
    // change clears an omitted effort (see mergeSessionStatus). Held state is a string or absent.
    effort?: string | null;
    // The session's arguments for /model and /effort, as the composer offers them. The bridge owns
    // these lists (they differ per agent): absent says nothing, an empty list offers nothing.
    model_options?: SessionStatusOption[];
    effort_levels?: SessionStatusOption[];
}

export interface SessionStatusOption {
    value: string;
    label?: string;
}

export interface ToolStreamState {
    messageRef: string;
    command?: string;
    tool?: string;
    content: string;
    offset: number;
    headTruncated: boolean;
    /** The socket feeding it was closed (hidden tab) and no snapshot has come since: the text is
     *  what was last shown, not live. A snapshot replaces it; the command's final row retires it. */
    stale?: boolean;
}

export interface PendingMessage {
    localId: string;
    convoId: string;
    body: string;
    createdAt: number;
    /** A people send is deduplicated against this journal device. */
    peopleDeviceId?: number;
    mentions?: PeopleMention[];
    /** Absent when the journal didn't say it takes `to`: the message is for the other person. */
    to?: MessageTo;
    kind?: "text" | "image" | "file";
    filename?: string;
    size?: number;
    contentType?: string;
    /** Set only on picked audio files; absent for recordings and legacy rows. */
    asFile?: boolean;
    caption?: string;
    blobRef?: string | null;
    attachState?: "uploading" | "sending" | "error";
    errorKind?:
        | "upload_failed"
        | "send_failed"
        | "storage_failed"
        | "too_large"
        | "empty"
        | "browser_memory_limit"
        | "electron_binary_unsupported";
    errorMessage?: string;
    canRetry?: boolean;
    /**
     * A command (`!esc`, `/stop`, ...): it acts on what is happening now, so it goes out only on the
     * connection it was typed on and is never held for a later one.
     */
    command?: boolean;
    /** The tab a command was typed in: the outbox is shared by every tab of the session. */
    tab?: string;
    /** Set on an attachment sent together with others from one composer message. */
    batch?: AttachmentBatchTag;
    /** Uploaded files a message to a people chat carries. */
    files?: PeopleFile[];
}

export interface PeopleFile {
    blob_ref: string;
    name: string;
}

export type ConnectionState = "offline" | "connecting" | "online";

/**
 * One attachment's place in a multi-attachment composer send. Every attachment of a send with more
 * than one carries the same `id`, so the bridge can gather their frames back into the one message
 * the user wrote; `index` is 1-based and `total` is how many frames complete the batch. On the
 * wire it rides in the media payload as `batch_id` / `batch_index` / `batch_total`.
 */
export interface AttachmentBatchTag {
    id: string;
    index: number;
    total: number;
}

/**
 * A file in the composer's attachment tray: picked, pasted or dropped, and not yet sent. It leaves
 * with the composer text when the user sends, so the agent gets the file and the words about it
 * as one turn.
 */
export interface ComposerAttachment {
    id: string;
    file: File;
    /**
     * `staged` waits for a send; `queued` is part of a send in flight and waiting its turn;
     * `uploading` is on its way; `failed` didn't go out and stays for the next send to retry.
     */
    state: "staged" | "queued" | "uploading" | "failed";
    /** Uploaded fraction (0…1) while uploading. */
    progress?: number;
    /** Why it failed, in prose. */
    error?: string;
    /** A file that can never upload (empty, or too big for the browser): it blocks the send until removed. */
    unsendable?: boolean;
    /**
     * The tag this file's frame was about to carry when its send failed. A retry re-emits it under
     * the same batch, so the bridge can still complete the message its siblings already started.
     */
    batch?: AttachmentBatchTag;
}

/** The loaded part of For you's Done list. `error` is the last load's failure; the rows it could
 *  not replace stay. */
export interface InboxDone {
    items: TrackerItem[];
    nextCursor: string | null;
    loading: boolean;
    error?: string;
}

/**
 * The chat's Tasks & decisions pane, beside the conversation. It stays open across conversation
 * switches; `allFor` names the conversation whose pane shows "All" (any other shows "This chat",
 * so moving to another conversation starts on its own items). `items` is the list last loaded for
 * `scope` (the conversation id, or "all"): the open items, then the latest closed ones for Done.
 * `error` is the last load's failure (the rows it could not replace stay); `actionError` the last
 * failed move, until dismissed. `unsupported`: GET /items answered 404, a journal without items.
 */
export interface ChatTasksState {
    open: boolean;
    allFor?: string;
    scope?: string;
    items?: TrackerItem[];
    loading?: boolean;
    error?: string;
    actionError?: string;
    unsupported?: boolean;
}

export interface FocusTarget {
    conversationId: string;
    seq: number;
    token: number;
}

export interface ClientState {
    features?: JournalControlFrame["features"];
    docsEnabled?: boolean;
    projectShareEnabled?: boolean;
    docsShareEnabled?: boolean;
    docsEditEnabled?: boolean;
    googleDocsEnabled?: boolean;
    googleForYou?: import("./new/docs/google-cards").GoogleForYou;
    /** The document its chat opens, and where to report whether it could. */
    documentTarget?: { doc: string; chat: string; done: (found?: boolean) => boolean };
    docShareAsk?: (DocShareAsk | DocsGoogleAsk) & { account: Session };
    peopleChatEnabled?: boolean;
    /** The journal's count of people chats with something new (the Chats entry's number); 0 or
     *  absent shows none. */
    peopleChatUnread?: number;
    /** Whether the journal takes `to` on people-chat messages. Unknown before the first welcome. */
    peopleChatTo?: boolean;
    phase: "loading" | "signed-out" | "signed-in";
    /**
     * Why a stored session could not start, when the session itself is still good: a tab on an
     * older version holds the local store (see OlderTabError), or the store will not open.
     */
    startProblem?: "older-tab" | "storage";
    config: MatronConfig;
    session?: Session;
    conversations: Conversation[];
    archivedIds: Set<string>;
    /** Browser-local pins, used only while `journalPins` is null. */
    pinnedIds: Set<string>;
    /** Journal pins in position order; null = this journal does not support pins (or not yet heard). */
    journalPins: ConvoPin[] | null;
    /** The user's own chat names and icons by chat id; null = this journal has none (or not yet heard). */
    chatLabels: ReadonlyMap<string, ChatLabel> | null;
    /** The journal's pin cap (from the last /pins response). */
    pinLimit: number;
    favoriteIds: Set<string>;
    unreadOverrideIds: Set<string>;
    /**
     * Parent conversation ids whose subagent child rows the user has manually collapsed in the
     * sidebar. Persisted per session/user like the other row flags; default empty = every parent
     * expanded. Threaded into every buildSidebarIndex call so render/selection/unread/mark-all agree.
     */
    collapsedSubagentParentIds: Set<string>;
    /**
     * Sessions that arrived while this tab was live without this device asking for them (an
     * agent, the Coordinator or a routine started them) and that the user has not opened since.
     * Their rows carry a "New" marker. In memory only: a reload starts clean.
     */
    newConversationIds: Set<string>;
    controlError?: string;
    controlErrorSeq?: number;
    feedback?:
        | {
              kind:
                  | "pinned"
                  | "unpinned"
                  | "pinUpdated"
                  | "pinMoved"
                  | "unarchived"
                  | "googleConnected"
                  | "googleReturned";
          }
        | { kind: "pinNamed"; label: string }
        | { kind: "archived"; id: string; message?: string };
    preferencesUnavailable?: boolean;
    selectedConversationId?: string;
    /** Increments whenever the chat header opens the Rooms tab. */
    roomsListRequest?: number;
    events: JournalEvent[];
    pendingMessages: PendingMessage[];
    connection: ConnectionState;
    connectionError?: string;
    connectionErrorSeq: number;
    loadingHistory: boolean;
    hasOlderHistory: boolean;
    activity?: JournalEphemeralFrame["activity"];
    sessionStatus?: SessionStatus;
    // Last capacity report per agent device id — seeded from GET /devices, replaced by live
    // `box_status` frames. Read by the new-session sheet.
    boxStatuses: Record<number, BoxStatus>;
    /** The user's agent boxes, from the snapshot and live `device_meta` frames; drives session tags. */
    agents: AgentRosterEntry[];
    /** Account device names from GET /devices, including disconnected boxes. */
    agentDevices?: AgentRosterEntry[];
    /** Latest picture per box, with null for a box that supports pictures and has none. */
    boxAvatars?: Record<number, string | null>;
    textStreams: Record<string, string>;
    toolStreams: Record<string, ToolStreamState>;
    dragActive: boolean;
    /** Each conversation's attachment tray, by conversation id; a conversation with none has no key. */
    composerAttachments: Record<string, ComposerAttachment[]>;
    sendTick: number;
    /** The newest event seq when `sendTick` last moved: replies after it are new since the send. */
    sendAfterSeq: number;
    // A row the open timeline should scroll to and flash once it renders (a search hit, a
    // milestone, "jump to my last message"). Set by client.focusMessage after the history holding
    // `seq` has loaded; the timeline clears it by `token` once it has landed.
    focusTarget?: FocusTarget;
    // Message-content search hits (Apple-parity "Messages" section). Undefined until the first
    // search of a session; cleared back to undefined when the search box empties.
    messageSearch?: MessageSearchState;
    // Find in chat: the search bar over the open conversation, while it is up.
    chatSearch?: ChatSearchState;
    // Tracker pane (Missions / Milestones / Decisions-Inbox). `trackerView` is the main-region
    // discriminant (checked ahead of selectedConversationId — one surface at a time). The rest are
    // store-resident so sidebar badges stay live off WS invalidation:
    //   missions/inboxItems  = the two list views;
    //   trackerItem          = the open item detail (item + its comment thread), null = none;
    //   trackerMission       = the open mission detail, null = none.
    // Undefined = never loaded this session.
    trackerView?: TrackerViewState;
    // Ops pane: boxes, host, alerts, timers, usage. Another main-region
    // discriminant, one surface at a time with Files and the tracker. The pane owns its fetched
    // data; the store only carries the open flag (live box reports live in `boxStatuses`).
    opsView?: { open: true };
    /** The Search page's text and results; kept when the page is left, so returning shows them. */
    /** Bumped each time Search is opened, so an open page focuses its field again. */
    globalSearchFocus?: number;
    globalSearchQuery?: string;
    globalSearch?: GlobalSearchState;
    /** The "Go to number" field is open (the shortcut and both header buttons set it). */
    goToNumberOpen?: boolean;
    /** The subagent open in the pane beside its parent chat (see chatSidePane). It belongs to
     *  `parentId`: it shows only while that chat is on screen. */
    subChatPane?: { parentId: string; childId: string };
    missions?: Mission[];
    inboxItems?: TrackerItem[];
    /** When the For you list on screen was loaded from the journal (it may be a kept copy). */
    inboxLoadedAt?: number;
    /** When the open item's thread was loaded from the journal (it may be a kept copy). */
    trackerItemLoadedAt?: number;
    /** For you's Done tab: closed questions, decisions and notices, newest first. Undefined until
     *  the tab is first opened; `nextCursor` null = everything is loaded. */
    inboxDone?: InboxDone;
    /** Projects (unify step 7): the dashboard rows and the open project's detail. */
    projects?: Project[];
    projectsError?: string;
    /** GET /projects answered 404: an older journal without projects; the tracker shows missions. */
    projectsUnsupported?: boolean;
    /** Last failed project-detail load, keyed by its number (like missionLoadError). */
    projectLoadError?: { id: string; message: string; notFound?: true; server?: true };
    trackerProject?: ProjectDetail | null;
    /** True while the project page's Latest feed fetches its next pages. */
    trackerProjectFeedLoading?: boolean;
    /** Bumped on item markers and successful comment writes, so open chat reply cards refresh. */
    trackerItemRevision?: number;
    trackerItem?: { item: TrackerItem; comments: TrackerComment[] } | null;
    trackerMission?: MissionDetail | null;
    /** The selected conversation's missions, for the chat header's mission chip. Absent until
     *  fetched; a fetch for another conversation is never shown against this one. */
    conversationMissions?: ConversationMissions;
    /** The chat's Tasks & decisions pane; absent until it is first opened. */
    chatTasks?: ChatTasksState;
    /** True while ANY tracker fetch is in flight (v1: one detail/list open at a time). */
    trackerLoading?: boolean;
    /** Last tracker fetch/mutation error; cleared on the next successful load. */
    trackerError?: string;
    /** A contact invite link to open in the accept sheet (pasted, or a `matron://contact` link
     *  tapped in a message). Never stored. */
    contactInviteLink?: string;
    /** An invite link the journal minted for this device (a tap on an agent's invite ask, or an
     *  invite whose sheet closed before it arrived), shown once in a sheet and dropped when it
     *  closes. Never stored or sent anywhere. */
    mintedInviteLink?: string;
    /** Error from the last inbox load only. Unlike trackerError, which any tracker load clears, this
     *  is cleared only by the next inbox load, so a never-loaded inbox can tell "failed" from
     *  "still loading" while other loads come and go. */
    inboxError?: string;
    /** True when the last complete inbox load hit the page cap with more pages remaining, so the
     *  list is partial. Cleared by the next inbox load that finishes. */
    inboxTruncated?: boolean;
    /** Error from the last item-detail load, keyed by the item it was for (`id` is the item number
     *  as a string, any leading "#" dropped). Unlike trackerError it survives other tracker loads
     *  and an in-flight retry, and is cleared only when an item load succeeds, so the pane can keep
     *  offering a retry for the selected item until it actually loads. */
    itemLoadError?: { id: string; message: string; notFound?: true; server?: true };
    /** Same as inboxError, for the missions list. */
    missionsError?: string;
    /** Same as itemLoadError, for the open mission detail: keyed by the mission number (leading "#"
     *  dropped), survives other tracker loads and an in-flight retry, and is cleared only when a
     *  mission load succeeds, so the pane can keep offering a retry until it actually loads. */
    missionLoadError?: { id: string; message: string; notFound?: true; server?: true };
    /** The Memories view's list, sorted by name. Undefined = never loaded this session. */
    memories?: Memory[];
    /** Same as inboxError, for the memories list. */
    memoriesError?: string;
    /** The Coordinator's latest briefing (top of the Projects tab). Undefined = never loaded. */
    briefing?: BriefingState;
    /** The user's defaults for new chats (Settings → New chats). Undefined = never loaded. */
    defaults?: DefaultsState;
    /** Per-box defaults for new sessions (Settings → Boxes). Undefined = never loaded. */
    boxDefaults?: BoxDefaultsState;
    /** The user's journal settings (GET /settings, `hello_ok`, the `settings` control frame).
     *  Undefined = not known yet. */
    userSettings?: UserSettings;
    /** GET /settings answered 404: an older journal without settings; the switches are hidden. */
    userSettingsUnsupported?: boolean;
    /** The last failed settings save; cleared by the next save. */
    userSettingsError?: string;
    /** The last failed save of the auto-archive setting (shown in Settings → Archive). */
    autoArchiveError?: string;
    /** The last failed save of the display mode (the value has already reverted). */
    displayModeError?: string;
    /** Sign out stopped: turning these Coordinator approval switches off was not saved. */
    signOutUnsaved?: ApprovalSwitch[];
    /** The last failed save of the home time zone. */
    timeZoneError?: string;
    /** The last failed save of the Coordinator spawn auto-approval setting. */
    spawnApprovalError?: string;
    coordinatorAvatarSaving?: boolean;
    coordinatorAvatarError?: string;
    /** Settings → Coordinator: whether the Coordinator may answer chat and spawn asks (`consent`
     *  on GET /coordinator). `enabled` undefined = not known yet, or a journal without the switch. */
    coordinatorConsent?: { enabled?: boolean; error?: string };
    /** Settings → Coordinator: whether the Coordinator may also approve file transfers it had another
     *  session send (`transfer_consent` on GET /coordinator). Same shape and rules as `coordinatorConsent`. */
    coordinatorTransferConsent?: { enabled?: boolean; error?: string };
    /** Settings → Coordinator: whether the Coordinator may approve file transfers among the user's own
     *  boxes and sessions, its own sends included (`own_box_transfers` on GET /coordinator). Same shape. */
    coordinatorOwnBoxTransfers?: { enabled?: boolean; error?: string };
    /** Whether the account has a live approval key (GET /approval-keys): the Coordinator and its
     *  consent switches then change only with a signed approval, which this app cannot make.
     *  Undefined = not known yet (or the read failed). */
    approvalKeyLock?: boolean;
    /** For you can invite setup after an enabled journal confirms there are no live keys. */
    approvalSetupEligible?: boolean;
    /** Set when the approval-key state could not be read and is still unknown. */
    approvalKeysError?: string;
    /** This browser's passkey for approvals, from the same read. Undefined = not known yet. */
    passkey?: PasskeyView;
    /** Set while a passkey step is running (the browser's prompt is up, or a request is being sent). */
    passkeyBusy?: boolean;
    /** The last passkey step that failed, in words. */
    passkeyError?: string;
    /** Items whose box checks approvals itself: the journal refused a passkey tap there, so their
     *  buttons go back to "approve on your iPhone or Mac". */
    passkeyRefusedItems?: ReadonlySet<string>;
    /** The user's Coordinator conversation (GET/PUT /coordinator `convo_id`, `hello_ok`
     *  `coordinator_convo_id`). Undefined = not known yet; null = none set. */
    coordinatorConvoId?: string | null;
    /** Settings → Coordinator → Routines. Undefined = never loaded this session. */
    routines?: RoutinesState;
}

/** The Routines sheet's view of GET /routines and the writes in flight. */
export interface RoutinesState {
    /** Sorted by name. Undefined until the first load lands. */
    list?: Routine[];
    /** GET /routines answered 404: the journal predates routines. */
    unsupported?: boolean;
    loading?: boolean;
    /** The last load's failure. A failed load never clears `list`. */
    error?: string;
    /** Routines with a pause/resume or run request in flight. */
    busyIds?: ReadonlySet<string>;
}

// ── New-chat defaults (journal GET/PUT /defaults) ───────────────────────────────────────────────
// Per-user default model and effort that every bridge applies to a new chat started without a
// choice of its own. null = "Box default": each bridge falls back to its own environment.

/** GET /defaults, and the 200 body of PUT /defaults. */
export interface UserDefaults {
    default_model: string | null;
    default_effort: string | null;
}

export type UserDefaultKey = keyof UserDefaults;

export interface DefaultsState {
    /** The last known defaults; undefined until the first load succeeds. */
    value?: UserDefaults;
    loading: boolean;
    /** The journal predates /defaults (GET answered 404): the settings group says so. */
    unsupported: boolean;
    /** The last load or save failure; a failed save has already reverted its optimistic value. */
    error?: string;
}

// ── Per-box defaults (journal GET /devices `defaults`, PUT /devices/:id/defaults) ─────────────────
// The agent, model and effort a session started on one agent box gets when nobody names them.
// null = the bridge's own fallback (its MATRON_DEFAULT_* environment). The model and effort belong
// to the box's default agent: a Claude alias on a Claude box, a Codex model id on a Codex box.

/** GET /devices `defaults` on an agent box. */
export interface BoxDefaults {
    agent: string | null;
    model: string | null;
    effort: string | null;
}

/** PUT /devices/:id/defaults body (any subset) and its 200 answer (all keys). */
export interface BoxDefaultsPatch {
    default_agent?: string | null;
    default_model?: string | null;
    default_effort?: string | null;
}

export interface BoxDefaultsState {
    /** The user's agent boxes that carry defaults, in roster order; values include unsaved picks. */
    boxes: Array<{ device_id: number; name?: string; connected: boolean; defaults: BoxDefaults }>;
    loading: boolean;
    /** The journal predates per-box defaults: the settings group is hidden. */
    unsupported: boolean;
    /** The last load or save failure; a failed save has already reverted its optimistic value. */
    error?: string;
}

/** How much of the agents' work a person sees: answers only, a short line per action, or everything. */
export type DisplayMode = "quiet" | "standard" | "developer";

/** Per-user journal settings. `notices`: agents file things to read as notice items. */
export interface UserSettings {
    notices: boolean;
    /** Absent on a journal without the setting; read it through `parseDisplayMode` (absent = quiet). */
    display_mode?: DisplayMode;
    /** Home zone for new routines. Null until set, absent on older journals. */
    time_zone?: string | null;
    /** Auto-archive idle conversations after this many days (0 = off); absent on an older journal. */
    auto_archive_days?: number;
    /** Start sessions the Coordinator requests on the user's own online boxes without a consent card
     *  (off by default); absent on a journal without the setting. */
    auto_approve_coordinator_spawns?: boolean;
    /** Media blob id, null for the default picture, absent on older journals. */
    coordinator_avatar?: string | null;
    /** The settings as the journal last sent them, for the People chats page to read its part. */
    people_chats?: PeopleChatView;
}

/** The People chats part of /settings; a journal without those options sends none of it. */
export interface PeopleChatView {
    /** How much the person's agent may do in people chats. */
    people_chat?: PeopleChatMix | null;
    /** The names of the contacts the setting covers. Every other chat is strict. */
    people_chat_with?: string[];
    /** What was chosen waits for an update of the reader's computer; absent once nothing does. */
    people_chat_needs_update?: boolean;
}

/** The three safety options, saved and read together. */
export interface PeopleChatMix {
    /** What the reader's agent may do when the reader asks it. */
    own: "anything" | "asks" | "files";
    /** What it may do when the other person asks. */
    theirs: "files" | "never";
    /** Whether it posts to the chat by itself or after the reader's OK. */
    posts: "itself" | "ok";
}

/**
 * The in-app links the markdown renderer activates (markdown.tsx parseMatronHref): the `matron://`
 * deep links, and `link` for an https `/u/<name>/<n>` link to this deployment (link-path.ts).
 */
export type MatronLinkKind = "item" | "mission" | "project" | "convo" | "link" | "contact";
/** `target` is the #num for item/mission/project, the conversation id for convo, the URL for link
 *  and contact. */
export type TrackerLinkHandler = (kind: MatronLinkKind, target: number | string) => void;

// ── Coordinator briefings (journal /briefings, spec 2026-10-04 latest briefing) ─────────────────
// The Coordinator publishes sweeps/status updates as briefings; the Projects tab shows the latest
// and may ask for a fresh one. Every timestamp is epoch ms.

export interface Briefing {
    id: string;
    /** Markdown, ≤32 KB. */
    body: string;
    created_at: number;
    /** The Coordinator conversation the briefing's `text` event was appended to. */
    convo_id: string;
    /** That event's seq (the "Open in chat" anchor). */
    seq: number;
}

export interface BriefingRefresh {
    requested_at: number;
    state: "pending" | "failed" | "timed_out";
    /** Pending only: when the journal stops waiting and the state becomes timed_out. */
    expires_at?: number;
    /** Failed only: the firer's outcome string. */
    outcome?: string;
}

/** GET /briefings/latest, and the 202 body of POST /briefings/refresh. */
export interface BriefingLatest {
    briefing: Briefing | null;
    refresh: BriefingRefresh | null;
    /** When the next refresh may be asked for; null = now. */
    next_refresh_at: number | null;
    has_coordinator: boolean;
}

export interface BriefingState {
    /** The last loaded view; undefined until the first load lands. */
    latest?: BriefingLatest;
    loading: boolean;
    /** The journal predates briefings (GET /briefings/latest 404s): the card stays hidden. */
    unsupported: boolean;
    /** Error from the last load; cleared by the next successful one. */
    error?: string;
    /** A POST /briefings/refresh is in flight. */
    requesting?: boolean;
    /** Why the last refresh ask was refused (429 / 409 / 503 / network). */
    refreshError?: string;
    /** On a 429: when a refresh may be asked for again. */
    retryAt?: number;
}

// ── Tracker (Missions / Milestones / Decisions-Inbox) ──────────────────────────
// Wire shapes bind EXACTLY to the journal tracker API (src/items.js, src/missions.js
// @dd9c04a): `id`/`mission_id`/`supersedes`/`origin_convo_id` are opaque TEXT ids
// (strings); `num` is the human #number (integer); every timestamp is epoch-ms INTEGER
// (number). Titles can be absent across a privacy boundary — bind defensively at render.

/** Which tracker surface the pane shows; `selected*Id` are #num values (integers). */
export type ProjectSection = "history" | "missions" | "files";

export interface TrackerViewState {
    open: boolean;
    view?: "missions" | "inbox" | "docs" | "memories" | "search" | "settings" | "integrations";
    selectedItemId?: number;
    selectedMissionId?: number;
    /** Projects view: the open project's number; undefined = the dashboard. */
    selectedProjectId?: number;
    projectSection?: ProjectSection;
    /** Memories view: the open memory's name, or "" for the new-memory form. Undefined = the list. */
    selectedMemoryName?: string;
    /** Docs view: the open document, by its own id or, `shared` with the reader, by the share's. */
    selectedDoc?: { id: string; shared?: true };
    /** Missions (Projects) view: the latest briefing is open in full. */
    briefingOpen?: boolean;
}

// ── Memories (journal /memories, spec 2026-09-27 memories) ─────────────────────
// The user's shared agent memory: standing rules and facts every agent may save and the
// Coordinator reads at spawn. Shaped like a Claude Code memory file. `name` is the key
// (kebab-case, unique per user); PUT /memories/:name overwrites the whole memory.

export type MemoryType = "user" | "feedback" | "project" | "reference";

export interface Memory {
    id: string;
    name: string;
    type: MemoryType;
    /** One line, ≤200 chars — the line the Coordinator sees at spawn. */
    description: string;
    /** Markdown, ≤8192 bytes, may be empty. */
    body: string;
    /** Which sessions see it: `global`, `coordinator`, `repo:<name>`, `box:<name>`, or a
     *  comma-separated list of up to 8 of these. Absent on journals that predate scopes = global. */
    scope?: string;
    origin_convo_id: string | null;
    origin_device_id: number | null;
    created_by: "user" | "agent";
    updated_by: "user" | "agent";
    created_at: number;
    updated_at: number;
}

/** PUT /memories/:name body. Omitted `body` clears the stored body; omitted `type` and `scope`
 *  keep the stored ones (a new memory without a scope is global). */
export interface MemoryWrite {
    description: string;
    body?: string;
    type?: MemoryType;
    scope?: string;
}

/** `notice` is an FYI the user reads but does not decide: filed awaiting the user with a "Seen"
 *  button, and closed as done by the tap. The journal only sends it to clients that ask for it
 *  (the X-Matron-Item-Kinds header); others see a task. */
export type TrackerItemKind = "task" | "question" | "decision" | "notice";
export type TrackerItemState = "open" | "closed";
export type TrackerResolution = "done" | "answered" | "decided" | "reversed" | "cancelled";
export type TrackerAwaiting = "user" | "agent";
export type TrackerMilestoneKind = "user_input" | "progress";
export type TrackerMissionState = "open" | "closed";
export type TrackerActor = "user" | "agent";

/**
 * Another person writing into one of the user's missions under a `contribute` share: their name,
 * and whether they wrote it themselves or their agent did. Absent (not null) on everything else.
 */
export interface TrackerContributor {
    name: string;
    via: "user" | "agent";
}

export interface ProjectSharePreview {
    missions: number;
    finished: number;
    kept_out?: number;
    can_share?: boolean;
    reason?: "private_box" | "closed";
    blocked_owner_ids?: (string | number)[];
}

/** A share of a mission or project with another person (journal `GET /grants/:id`), as much of it
 *  as the apps read. */
export interface Grant {
    id: string;
    direction: "out" | "in";
    subject_kind: "mission" | "project";
    level: "read" | "contribute" | "owner";
    state: "awaiting_owner" | "pending" | "active" | "declined" | "revoked" | "expired";
    subject_id?: string;
    mission?: { id: string; title: string; num: number };
    project?: { id: string; title: string; num: number } | null;
    owner?: { user_id?: number; name?: string; address?: string };
    grantee?: { name?: string; address?: string };
    contact_id?: string;
    /** A raise of an active share waiting on its two yeses; null otherwise. */
    pending_level?: "read" | "contribute" | "owner" | null;
    pending_state?: "awaiting_owner" | "pending" | null;
    revoked_by?: "owner" | "grantee" | "contact_removed" | null;
    /** The recipient's copy once a hand-over is accepted. */
    copy_id?: string | null;
    /** On a hand-over: what the old owner keeps on the copy. */
    keep_level?: "read" | "contribute";
    updated_at?: number;
}

/** `POST /grants/:id/answer` body. `exclude_media` is the owner's, on a hand-over only. */
export interface GrantAnswer {
    decision: "approve" | "decline";
    level?: Grant["level"];
    exclude_media?: string[];
    /** The owner's say on what they keep on the copy, on a hand-over approval only. */
    keep_level?: "read" | "contribute";
}
export interface ShareRequest {
    contact: string;
    level: Grant["level"];
    brief?: string;
    keep_level?: "read" | "contribute";
}

export interface SessionShare {
    id: string;
    convo_id: string;
    title: string;
    contact: string | null;
    contact_id?: string;
    state: string;
}

export interface PersonRoom {
    id: string;
    role: "owner" | "guest";
    state: string;
}

export type TrackerCommentKind = "comment" | "status";

export interface TrackerLink {
    url: string;
    title?: string;
}

export interface TrackerAttachment {
    blob_ref: string;
    mime: string;
    name: string;
    size: number;
    transcript?: string;
    /** Pixel dimensions the journal measured for an image attachment; absent on other mimes and on
     *  images it could not measure. */
    width?: number;
    height?: number;
}

/** A resolution/state/awaiting triple; a status comment's text derives from `meta.to`. */
export interface StatusSnapshot {
    state: TrackerItemState;
    resolution: TrackerResolution | null;
    awaiting: TrackerAwaiting | null;
}

/** Whether the session that owns an item is busy (the journal's `working` block). `running`: that
 *  conversation is mid-turn. `queued`: the user wrote on the item and the agent's turn has not
 *  started yet; it lapses at `until` (ms) if nothing else happens. */
export interface TrackerWorking {
    state: "running" | "queued";
    since: number | null;
    until: number | null;
    /** `queued` only: the session is mid-turn on something that started before the user wrote, so
     *  the reply waits for that turn to end. Absent from older journals. */
    behind_turn?: boolean;
}

/** A pending offer to move an item to another conversation. The owner changes only on acceptance. */
export interface TrackerHandover {
    state: "awaiting_user" | "offered";
    to_convo_id: string;
    to_convo_title: string | null;
    expires_at: number;
}

export const DOC_SHARE_ASK = "doc_share_ask";
export const SHARE_DOC = "Share…";
/** The tap on an item's own button. The journal takes the answer to a Google Docs ask with nothing beside it. */
export const answerTo = (consent: unknown, label: string): TrackerCommentWrite =>
    consent === "doc_google_share_ask" ? { action: label } : { action: label, body: label };
export type DocShareAsk = { doc_id: string; contact_id: string; contact: string };
export type DocsGoogleAsk = { doc_id: string; email: string; account_id: string | null; ask_id?: string };

/** Either kind of share ask waiting on the owner: with a contact, or as a Google Doc. */
export const isDocAsk = (consent: unknown): boolean => /^doc_(google_)?share_ask$/.test(consent as string);

export function readDocShareAsk(value: unknown): DocShareAsk | DocsGoogleAsk | undefined {
    if (!isObject(value)) return;
    const { doc_id, contact_id, contact, email } = value;
    if ([doc_id, email ?? contact_id, email ?? contact].every((part) => part && typeof part === "string"))
        return value as DocShareAsk | DocsGoogleAsk;
}

export interface TrackerItem {
    id: string;
    num: number;
    kind: TrackerItemKind;
    state: TrackerItemState;
    resolution: TrackerResolution | null;
    awaiting: TrackerAwaiting | null;
    /** Set by the shared pages only: who the item waits on, when that is not the reader. */
    waiting_for?: string;
    rank: number;
    title: string;
    body: string;
    labels: string[];
    links: TrackerLink[];
    supersedes: string | null;
    origin_convo_id: string;
    /** Title of the origin conversation as the journal resolved it, for provenance labels. Absent
     *  on a journal that predates the field; null or "" when the origin conversation is gone or
     *  untitled. */
    origin_convo_title?: string | null;
    origin_device_id?: number;
    created_by: TrackerActor;
    created_at: number;
    updated_at: number;
    closed_at: number | null;
    /** When the user last acted on the item (a reply, a tap, a close or reopen; else when they
     *  filed it). Null when only agents have touched it; absent on a journal that predates it. */
    last_user_input_at?: number | null;
    mission_id: string | null;
    mission_num: number | null;
    comment_count: number;
    last_comment_at: number | null;
    attachments: TrackerAttachment[];
    has_image: boolean;
    /** The item's own one-tap answers (a notice offers "Seen"). Absent on a journal that predates
     *  item actions. */
    actions?: string[];
    /** This unanswered offer was retired after a typed reply. */
    retired?: boolean;
    /** The action the user last tapped on the item itself ("Seen" on a notice they have read). */
    chosen_action?: string | null;
    /** The item's `actions` are ticked together and sent as one answer (a list of checkboxes and a
     *  Send button) instead of being one-tap buttons. Absent on a one-tap item and on a journal
     *  that predates multi-select. */
    multi_select?: boolean;
    /** Every label of the user's latest answer on the item itself (a one-tap answer reads as one
     *  label); `[]` before one. Absent on a journal that predates multi-select. */
    chosen_actions?: string[];
    /** The one of `actions` the agent would pick, drawn as the primary button; null or absent when
     *  none (and on a journal that predates the field). */
    recommended_action?: string | null;
    /** One line on why, shown muted under the buttons; null when none was given. */
    recommended_reason?: string | null;
    /** Null when the owning session is idle; absent on a journal that predates the field and on
     *  another person's item. */
    working?: TrackerWorking | null;
    /** Null when no handover waits; absent on older journals and cached items. */
    handover?: TrackerHandover | null;
    /** Filed by another person (or their agent) under a `contribute` share. */
    contributor?: TrackerContributor;
    /** A tap on this item's buttons, or on any follow-up question in its thread, must be signed
     *  with one of the account's approval keys. Absent on a journal that predates approval keys;
     *  false on another person's view of the item. */
    step_up?: boolean;
    /** What the user signs over with such a tap, as short named lines; null when none was given. */
    subject?: Record<string, string> | null;
    /** The kind of request a consent item stands for (`spawn`, `chat`, `transfer`, …); null on an
     *  ordinary item. Absent on a journal that predates the field. */
    consent?: string | null;
    share_ask?: DocShareAsk;
    google_share_ask?: DocsGoogleAsk;
}

export interface TrackerComment {
    id: string;
    item_id: string;
    author: TrackerActor;
    device_id: number;
    kind: TrackerCommentKind;
    body: string;
    attachments: TrackerAttachment[];
    meta?: { from?: StatusSnapshot; to?: StatusSnapshot } | null;
    created_at: number;
    /** One-tap answers this comment offers (an agent's follow-up question). Absent on a journal
     *  that predates comment actions; `[]` on every comment that offers none. */
    actions?: string[];
    retired?: boolean;
    /** The label of the user's latest tap on this comment's `actions`, null until one. */
    chosen_action?: string | null;
    /** This comment's `actions` are ticked together and sent as one answer, as on an item. */
    multi_select?: boolean;
    /** Every label of the user's latest answer to this comment's `actions`; `[]` before one. */
    chosen_actions?: string[];
    /** The one of `actions` the agent would pick, drawn as the primary button; null or absent when
     *  none (and on a journal that predates the field). */
    recommended_action?: string | null;
    /** One line on why, shown muted under the buttons; null when none was given. */
    recommended_reason?: string | null;
    /** Set on the user's tap comment: the tapped label, and the id of the comment it answers
     *  (null when it answered the item's own buttons). */
    action?: string | null;
    reply_to?: string | null;
    /** Set on the user's multi-select answer: every label ticked (`action` is the first). */
    selected?: string[];
    /** Who wrote an agent's comment: the box's name, and the conversation its session writes from
     *  when the bridge named one. Absent on a journal that predates the fields; null on the user's
     *  own comments and wherever the journal cannot say. */
    device_name?: string | null;
    convo_id?: string | null;
    convo_title?: string | null;
    /** Written by another person (or their agent) under a `contribute` share. */
    contributor?: TrackerContributor;
    /** Who wrote it, in words, when that is not this log's own user or agents: "bob" or "bob's
     *  agent" on a contributor's comment and on every comment copied in by a hand-over. */
    attribution?: string;
    /** The id of the user's own reply this one is the edited version of: that reply was cancelled
     *  before it reached the agent and this one sent in its place, so the thread shows this reply
     *  alone. Absent on every other comment. */
    replaces?: string;
    withdrawn_at?: number | null;
    /** A tap on this comment's `actions` must be signed with an approval key. */
    step_up?: boolean;
    /** What the user signs over with such a tap; null when none was given. */
    subject?: Record<string, string> | null;
}

/** `POST /items/:id/comments` body. `action` + `reply_to` is a tap on a comment's button;
 *  `selected` (never with `action`) is a multi-select answer, with `reply_to` when it answers a
 *  comment's question. */
export interface TrackerCommentWrite {
    body?: string;
    attachments?: TrackerAttachment[];
    action?: string;
    selected?: string[];
    reply_to?: string;
    replaces?: string;
    /** The signed approval of a tap on a question that needs the approval key. */
    approval?: object;
}

/** `POST /items` body: a new item filed into the conversation `convo_id`. */
export interface TrackerItemCreate {
    kind: "task" | "question" | "decision";
    title: string;
    body: string;
    convo_id: string;
}

/** `POST /items/:id/rank` body: to the top or bottom of the open tasks, or between two of them
 *  (their item ids). */
export type TrackerRankChange = { position: "top" | "bottom" } | { after: string; before: string };

/** The `{num,title,kind,created_at}` digest a mission list-row carries for its newest milestone. */
export interface MissionLastMilestone {
    num: number;
    title: string;
    kind: TrackerMilestoneKind;
    created_at: number;
}

export interface Mission extends TrackerFacts {
    kept_out?: boolean;
    id: string;
    num: number;
    state: TrackerMissionState;
    title: string;
    /** Optional short label the journal names the mission's conversations by (null when unset;
     *  absent from older journals). */
    name?: string | null;
    body: string;
    close_summary: string | null;
    closed_by: TrackerActor | null;
    closed_over_open_items: number;
    origin_convo_id: string;
    origin_device_id?: number;
    created_by: TrackerActor;
    created_at: number;
    updated_at: number;
    last_milestone_at: number | null;
    closed_at: number | null;
    // List-row counts (present on every list/detail mission row).
    open_items: number;
    needs_you: number;
    conversations: number;
    milestones: number;
    last_milestone: MissionLastMilestone | null;
    /** The mission's project (journal Projects); null when it is in none. */
    project_id?: string | null;
    project_num?: number | null;
    /** The mission's activity rollup, where the journal sends it. */
    activity?: string;
    /** When anything last happened on the mission (milestone, status, its conversations), where
     *  the journal sends it. */
    last_activity_at?: number | null;
    /** The mission's status line (one short paragraph, inline markdown), who set it and when.
     *  Null when unset; absent from journals that predate mission status. */
    status?: string | null;
    status_by?: TrackerActor | null;
    status_updated_at?: number | null;
    /** The contributor who set the current status, until the owner next sets it. */
    status_contributor?: string;
    /** Set on a mission closed by handing it over to another person. */
    handed_over?: { to: string };
    /** Future steps, sent only on mission detail. */
    plan?: { title: string; due?: string | null }[] | null;
}

export type FactsPatch = { health?: MissionHealth | null; due?: string | null };

/** Absent on servers that predate health and due dates. Due dates are calendar days (YYYY-MM-DD). */
export interface TrackerFacts extends FactsPatch {
    health_by?: TrackerActor | null;
    due_by?: TrackerActor | null;
}

/** A mission's health: on track, at risk or off track. */
export type MissionHealth = "on" | "risk" | "off";

/**
 * The owner's project a shared mission is filed in (`owner_project` on a shared row): its name and
 * id only. The journal never sends a grantee the project's status, its other missions or files; a
 * tile's line comes from the shared missions' own statuses.
 */
export interface SharedOwnerProject extends ProjectLook {
    id: string;
    num: number;
    title: string;
    /** The newest picture attached in the missions shared with the viewer; null when none. */
    media: TimelineMedia | null;
}

/** The access a share gives: Viewer (`read`) or Editor (`contribute`). */
export type SharedAccess = "read" | "contribute";

/**
 * A row of `GET /missions?scope=shared`: a mission someone shared with the signed-in user. Older
 * journals send only the mission, `owner` and (for a grant) `grant`; `access`, `for_you` and
 * `owner_project` are absent there.
 */
export interface SharedMission extends Mission {
    owner: { user_id: number; name: string; address?: string; github_login?: string | null };
    shared_via?: "grant";
    grant?: { id: string; level: string; subject_kind?: Grant["subject_kind"] } | null;
    access?: SharedAccess;
    /** Open items in it waiting on the signed-in user. */
    for_you?: number;
    owner_project?: SharedOwnerProject | null;
}

export interface Milestone {
    id: string;
    mission_id: string;
    num: number;
    kind: TrackerMilestoneKind;
    title: string;
    body: string;
    convo_id: string;
    seq: number;
    device_id: number;
    created_by: TrackerActor;
    created_at: number;
    /** Posted by another person (or their agent) under a `contribute` share. */
    contributor?: TrackerContributor;
}

/** The reduced open-item shape a mission detail lists (awaiting-user first). */
export interface MissionItemRef {
    id: string;
    num: number;
    kind: TrackerItemKind;
    state: TrackerItemState;
    awaiting: TrackerAwaiting | null;
    /** As TrackerItem.waiting_for. */
    waiting_for?: string;
    title: string;
    origin_convo_id: string;
    updated_at: number;
}

export interface MissionConversation {
    id: string;
    title: string;
    /** The bridge's generated topic (see Conversation.auto_title); absent from older journals. */
    auto_title?: string | null;
    state: string;
    box: string | null;
}

/** A project (journal `GET /projects`): groups missions; carries rollups of its missions. */
export interface ProjectRecipient {
    name: string;
    level: SharedAccess;
    contact_id?: string;
    user_id?: number;
    id?: string | number;
}

export interface FilingShare {
    seen: (string | number)[];
    changed: (rows: ProjectRecipient[]) => void;
}

/** The colours a project can have. */
export type ProjectColour = "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink";

/** What stands for a project that has no picture. Both absent on an older journal and on a short
 *  reference to a project that has neither. */
export interface ProjectLook {
    /** One emoji, or "" for none. */
    emoji?: string;
    colour?: ProjectColour | null;
}

export interface Project extends TrackerFacts, ProjectLook {
    shared_with?: ProjectRecipient[];
    id: string;
    num: number;
    state: "open" | "closed";
    title: string;
    body: string;
    status: string | null;
    status_by: TrackerActor | null;
    status_updated_at: number | null;
    created_at: number;
    updated_at: number;
    close_summary?: string | null;
    merged_into_num?: number | null;
    missions: { running: number; waiting: number; idle: number; quiet: number; closed: number };
    needs_you: number;
    open_items: number;
    last_activity_at: number;
}

/** The project roll-up's kinds (`GET /projects/:id/feed?kind=`). */
export type ProjectFeedKind = "decisions" | "files" | "milestones";

/** One page of a roll-up kind: `total` across every page, `next_before` the cursor for the next
 *  (older) page, null on the last. */
export interface ProjectFeedPage<Row> {
    total: number;
    rows: Row[];
    next_before: string | null;
}

/** A decision item (open = in force; closed = decided, done or reversed), or a question closed as
 *  answered, on one of the project's missions. */
export interface ProjectDecisionRow {
    id: string;
    num: number;
    kind: "decision" | "question";
    state: TrackerItemState;
    resolution: TrackerResolution | null;
    title: string;
    supersedes?: string | null;
    created_at: number;
    closed_at: number | null;
    mission_id?: string | null;
    mission_num?: number | null;
    /** A question's answer: the user's newest comment, else a voice note's transcript. */
    answer?: string | null;
}

/** A file or image on the project's items or in its missions' chats. */
export interface ProjectFileRow {
    blob_id: string;
    name?: string | null;
    content_type?: string | null;
    size?: number | null;
    caption?: string | null;
    mission_num?: number | null;
    source: { item_num: number } | { convo_id: string; seq: number };
    posted_at?: number | null;
}

/** `GET /projects/:id`. The three roll-up pages come from a journal with Projects view v2; an
 *  older one sends none of them. */
export interface ProjectDetail {
    project: Project;
    missions: Mission[];
    needs_you: Array<MissionItemRef & { mission_id: string; mission_num: number }>;
    recent_milestones: Array<Milestone & { mission_num: number }>;
    sessions_by_box: Record<string, number>;
    decisions?: ProjectFeedPage<ProjectDecisionRow>;
    files?: ProjectFeedPage<ProjectFileRow>;
    milestones?: ProjectFeedPage<Milestone & { mission_num: number | null }>;
    /** Set when the asked-for project was merged: this detail is the project it went into. */
    merged_from?: { id: string; num: number };
}

/** A project as the projects timeline names it. */
export interface TimelineProjectRef extends ProjectLook {
    id: string;
    num: number;
    title: string;
}

/** `GET /timeline/weeks`: one week of the list, newest first. `end` is the next week's start. */
export interface TimelineWeekSummary {
    week: string;
    start: number;
    end: number;
    /** The week in one sentence: the Coordinator's lede, else the projects that moved. */
    sentence: string;
    /** How many projects moved that week. */
    moved: number;
    written: boolean;
}

/** A picture or video that stands for a story. */
export interface TimelineMedia {
    blob_id: string;
    content_type: string | null;
    name: string | null;
}

/** GET /timeline/projects/:id */
export interface TimelineProjectSummary {
    project: TimelineProjectRef & { state: Project["state"]; live: boolean };
    sentence: string | null;
    sentence_source: "status" | "milestone" | null;
    next: string | null;
    needs_you: Array<
        TimelineProjectRef & {
            source?: { type: "integration"; slug: string | null; display_name: string; device_id?: number };
        }
    >;
    needs_you_total: number;
    media: TimelineMedia | null;
    counts: { weeks: number; missions_open: number; missions_done: number; files: number };
    merged_from?: { id: string; num: number };
}

export interface TimelineProjectWeek {
    week: string;
    start: number;
    end: number;
    card: { sentence: string | null; media: TimelineMedia | null } | null;
    milestones: Array<Milestone & { mission_num: number }>;
    more_milestones: number;
}

/** GET /timeline/projects/:id/history */
export interface TimelineProjectHistoryPage {
    weeks: TimelineProjectWeek[];
    next_before: string | null;
}

/** One story card on a week's page. */
export interface TimelineStory {
    /** The Coordinator's headline; null on a week it has not written. */
    title: string | null;
    project: TimelineProjectRef;
    projects: TimelineProjectRef[];
    sentence: string | null;
    next: string | null;
    needs_you: Array<{ id: string; num: number; title: string; done?: boolean }>;
    media: TimelineMedia | null;
    marks: { for_you: number; done: number; next: boolean };
}

/** `GET /timeline/weeks/:week`: the week's stories and the other projects that moved. */
export interface TimelineWeek {
    week: string;
    start: number;
    end: number;
    final: boolean;
    lede: string | null;
    stories: TimelineStory[];
    also: Array<TimelineProjectRef & { moved: number }>;
}

/** A row of "Went quiet" or "Open a long time". */
export interface TimelineListRow {
    project: TimelineProjectRef;
    last_moved_at: number | null;
    created_at?: number;
    note?: string | null;
    weekly?: number[];
}

/** `GET /timeline/finished`: projects with no open mission, or closed, newest finish first. */
export interface TimelineFinishedPage {
    rows: Array<{ project: TimelineProjectRef; finished_at: number }>;
    next_before: string | null;
}

/** One mission a conversation has touched (`GET /conversations/:id/missions`): the mission row
 *  with the link's own fields beside it. */
export interface ConversationMissionLink extends Mission {
    /** Where the conversation's milestones go by default. At most one link is current. */
    current: boolean;
    /** False once the conversation left the mission. */
    active: boolean;
    how?: string | null;
    joined_at?: number | null;
    ended_at?: number | null;
}

/** The selected conversation's missions, as last fetched for it. */
export interface ConversationMissions {
    convoId: string;
    links: ConversationMissionLink[];
}

export interface MissionDetail {
    mission: Mission;
    milestones: Milestone[];
    items: MissionItemRef[];
    conversations: MissionConversation[];
}

export function coerceParentId(x: unknown): string | null {
    const s = typeof x === "string" ? x.trim() : "";
    return s || null;
}

export function isSubChat(c: Pick<Conversation, "parent_convo_id">): boolean {
    return c.parent_convo_id != null && c.parent_convo_id !== "";
}

export function childrenOf(conversations: Conversation[], parentId: string | null | undefined): Conversation[] {
    if (!parentId) return [];
    return conversations
        .filter((c) => c.parent_convo_id === parentId)
        .sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Every parent's children in one pass, each list ordered as `childrenOf` orders it. The sidebar
 * looks up a row's children once per row; scanning the whole list each time made a render
 * quadratic in the number of conversations.
 */
export function childrenByParent(conversations: Conversation[]): Map<string, Conversation[]> {
    const index = new Map<string, Conversation[]>();
    for (const conversation of conversations) {
        const parentId = conversation.parent_convo_id;
        if (!parentId) continue;
        const list = index.get(parentId);
        if (list) list.push(conversation);
        else index.set(parentId, [conversation]);
    }
    for (const list of index.values()) {
        list.sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    }
    return index;
}

export function runningChildrenOf(conversations: Conversation[], parentId: string | null | undefined): Conversation[] {
    return childrenOf(conversations, parentId).filter((c) => c.session_state === "running");
}

export function parentPresent(c: Conversation, ids: ReadonlySet<string>): boolean {
    return isSubChat(c) && c.parent_convo_id !== c.id && c.parent_convo_id != null && ids.has(c.parent_convo_id);
}

export type ChildSidebarPlacement = "nested" | "top-level" | "hidden";

/** Shared empty set — default for the optional collapsed-parents argument (no allocation per call). */
const EMPTY_ID_SET: ReadonlySet<string> = new Set<string>();

/**
 * precomputed lookups shared by every sidebar-visibility consumer so the SAME
 * classification drives rendering, selection, unread aggregation, the desktop badge, and
 * mark-all. Build it once per derivation from the conversation list + the archived set.
 * `placement` holds each conversation's fully-resolved Active/Favorites placement (see
 * buildSidebarIndex) — consumers READ it rather than re-deriving, so no two consumers can
 * disagree and no approximation of "is the parent a real top-level row" survives.
 */
export interface SidebarIndex {
    /** Every conversation by ID, including archived parents. */
    byId: Map<string, Conversation>;
    /** id → fully-resolved Active/Favorites placement (memoized, cycle-safe). */
    placement: Map<string, ChildSidebarPlacement>;
    /**
     * Parent ids that host at least one subagent child row — a running child whose direct parent
     * is a real, non-archived top-level row (i.e. the child renders nested, or WOULD render nested
     * if the parent were not collapsed). Independent of the collapsed set, so the sidebar row menu
     * can gate its "Collapse/Show subagents" item on the child rows EXISTING, even while they are
     * hidden by an active collapse.
     */
    parentsWithChildRows: Set<string>;
}

/**
 * resolve EVERY conversation's Active/Favorites placement once, through
 * the SAME recursive classifier, memoized and cycle-safe. This removes the last
 * approximation — a running child nests ONLY when its direct parent's ACTUAL resolved
 * placement is "top-level" (a real, rendered top-level row); if the parent is archived,
 * hidden, or itself nested, the child cannot nest and follows the transient rule directly
 * (running → "top-level", done/idle → "hidden"). So a running descendant is always
 * reachable — nested under a real top-level parent, or top-level itself — never lost, at
 * any tree depth.
 *
 * Placement rules per conversation:
 *  - not a subchat → "top-level" (its Active presence is gated by archived at call sites).
 *  - subchat, parent missing / self-referential / cyclic → "top-level" (orphan recovery).
 *  - subchat, parent present, NOT running → "hidden" (one-shot: a finished child lingers
 *    nowhere in Active).
 *  - subchat, parent present, running → "nested" iff the parent is a non-archived row whose
 *    resolved placement is "top-level" AND the user has not collapsed that parent; if the parent
 *    is a valid host but collapsed, the child is "hidden" (suppressed from the sidebar, but the
 *    parent still hosts it, so it is counted in `parentsWithChildRows`); the new look always
 *    hides a hosted child, including finished helpers, behind the parent row. Otherwise (parent not a
 *    valid host) "top-level".
 */
export function buildSidebarIndex(
    conversations: Conversation[],
    archivedIds: ReadonlySet<string>,
    collapsedParentIds: ReadonlySet<string> = EMPTY_ID_SET,
    compactSubagents = false,
): SidebarIndex {
    const byId = new Map<string, Conversation>();
    for (const conversation of conversations) byId.set(conversation.id, conversation);

    const placement = new Map<string, ChildSidebarPlacement>();
    const parentsWithChildRows = new Set<string>();
    const resolving = new Set<string>(); // in-progress ids → parent-chain cycle guard

    const resolve = (conversation: Conversation): ChildSidebarPlacement => {
        const cached = placement.get(conversation.id);
        if (cached) return cached;
        // Re-entered while its own resolution is in progress → a parent_convo_id cycle. Break
        // it by treating this node as top-level (recovery) so a running descendant is reachable
        // and resolution terminates. Not cached here; the outermost call caches the real value.
        if (resolving.has(conversation.id)) return "top-level";

        const parentId = conversation.parent_convo_id;
        const parent = parentId ? byId.get(parentId) : undefined;
        if (!parent || parent.id === conversation.id) {
            placement.set(conversation.id, "top-level"); // no parent, or recover an orphan/self-reference
            return "top-level";
        }
        if (!compactSubagents && conversation.session_state !== "running") {
            placement.set(conversation.id, "hidden"); // parent present, not running → transient hide
            return "hidden";
        }
        // Running child: nest ONLY under a real top-level row — the parent's ACTUAL resolved
        // placement, not an approximation. Archived parents are never hosts.
        resolving.add(conversation.id);
        const parentIsTopLevelRow = !archivedIds.has(parent.id) && resolve(parent) === "top-level";
        resolving.delete(conversation.id);

        // An ARCHIVED child is rendered in the Archived tab, never as a nested Active row, so it
        // must NOT register its parent as a host — otherwise the parent offers a dead "Collapse
        // subagents" control that hides nothing (the render splice + the collapsed count already
        // skip archived children with `!archivedIds.has(child.id)`). Fall through to top-level;
        // archivedIds filters it out of Active regardless of placement.
        if (parentIsTopLevelRow && !archivedIds.has(conversation.id)) {
            // This is a real subagent child row for `parent` — record the host relationship
            // regardless of collapse (drives the menu gate + the collapsed-count affordance).
            parentsWithChildRows.add(parent.id);
            // Collapse suppresses the row: "hidden" excludes it from EVERY consumer that reads
            // placement (render/nested-splice, auto-select, unread, badge, mark-all) in lock-step.
            const result: ChildSidebarPlacement =
                compactSubagents || collapsedParentIds.has(parent.id) ? "hidden" : "nested";
            placement.set(conversation.id, result);
            return result;
        }
        const fallback = conversation.session_state === "running" ? "top-level" : "hidden";
        placement.set(conversation.id, fallback);
        return fallback;
    };

    for (const conversation of conversations) resolve(conversation);
    return { byId, placement, parentsWithChildRows };
}

/**
 * the SINGLE source of truth for where a subagent conversation lands in the Active/
 * Favorites sidebar — a pure lookup of the placement resolved once in buildSidebarIndex, so
 * all call sites (rendering, selection, unread, badge, mark-all) stay in lock-step. Defaults
 * to "top-level" for an id absent from the index (orphan-style recovery).
 */
export function childSidebarPlacement(conversation: Conversation, index: SidebarIndex): ChildSidebarPlacement {
    return index.placement.get(conversation.id) ?? "top-level";
}

/**
 * the ONE canonical "does this conversation render as a TOP-LEVEL sidebar row?"
 * predicate. A non-child always does; a child does only when its resolved placement is
 * "top-level" (orphan, archived-parent-running, or a running descendant that cannot nest).
 * Used by rendering, auto-selection, unread aggregation, the desktop badge, and mark-all so
 * a row that is not rendered can never be silently auto-selected or counted. Callers still
 * exclude archived ids separately where a tab or aggregate requires it.
 */
export function rendersAsTopLevelRow(conversation: Conversation, index: SidebarIndex): boolean {
    return !isSubChat(conversation) || childSidebarPlacement(conversation, index) === "top-level";
}

/**
 * does this conversation currently host any subagent child rows? True when at least one running
 * child nests (or would nest, if the parent is collapsed) directly beneath it. Gates the sidebar-
 * row-menu "Collapse subagents" / "Show subagents" toggle so it appears ONLY for a parent that
 * actually has child rows — collapse state does not change the answer.
 */
export function hasSubagentChildRows(conversation: Pick<Conversation, "id">, index: SidebarIndex): boolean {
    return index.parentsWithChildRows.has(conversation.id);
}

export function isNearBottom(scrollTop: number, scrollHeight: number, clientHeight: number, thresholdPx = 80): boolean {
    return scrollHeight - scrollTop - clientHeight <= thresholdPx;
}

export function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asString(value: unknown, fallback = ""): string {
    return typeof value === "string" ? value : fallback;
}

/**
 * The display name of a `file` / `image` event. `name` is the key the media-send contract defines
 * and what the bridge and the native apps emit; `filename` is the older spelling, still read so
 * events written before the switch keep their names.
 */
export function mediaFileName(payload: EventPayload): string {
    return asString(payload.name) || asString(payload.filename);
}

export function asNumber(value: unknown, fallback = 0): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

// Image intrinsic pixel dimensions, normalized to `{ width, height }` for this client. The value
// is OPTIONAL and originates UPSTREAM of the bridge: the bridge is a pure pass-through and passes
// Matrix's values when present. Matrix `m.image` `info` spells them `w`/`h`, so `payload.dims` may
// arrive as `{ w, h }` OR `{ width, height }` — parseMediaDims accepts both. When present, the web
// client reserves an aspect-ratio box BEFORE the blob decodes, avoiding the thread reflow that
// otherwise happens as each image finishes loading.
export interface MediaDims {
    width: number;
    height: number;
}

// Parse `payload.dims`, accepting BOTH the Matrix `{ w, h }` spelling and the `{ width, height }`
// spelling. Returns undefined when absent or non-positive (images with no upstream dims / clients
// that did not measure) so the caller falls back to the un-reserved render.
export function parseMediaDims(value: unknown): MediaDims | undefined {
    if (!isObject(value)) return undefined;
    const width = asNumber(value.width ?? value.w, 0);
    const height = asNumber(value.height ?? value.h, 0);
    return width > 0 && height > 0 ? { width, height } : undefined;
}

// Single authoritative source for the image-frame height cap. Emitted at runtime as the
// `--mj-image-frame-max-height` CSS custom property on the `.mj_Image` figure (see AuthenticatedMedia),
// which BOTH `.mj_ImageFrame_sized` and `.mj_Image img` consume via `var(...)` in journal.pcss — so
// the JS cap and the CSS caps cannot drift. A non-replaced <div> sized by CSS `aspect-ratio` does not
// back-shrink its width when the computed height hits `max-height` (that ratio-preserving
// back-propagation only happens for replaced elements like a bare <img>), so the cap is also baked
// into the seeded width in JS — see imageFrameStyle.
export const IMAGE_FRAME_MAX_HEIGHT_PX = 520;

// Inline style that reserves an image's box before the blob decodes, so the thread doesn't reflow
// on load. `aspectRatio` holds the shape; `width` seeds the intrinsic size (further capped by the
// CSS max-width for the column). The width is pre-shrunk so that when the ratio-derived height
// would exceed IMAGE_FRAME_MAX_HEIGHT_PX the box shrinks in BOTH dimensions — replicating replaced-
// element sizing. Without this, portrait/square images get an over-wide frame and the inner
// object-fit:contain <img> letterboxes with dead margins.
export function imageFrameStyle(dims: MediaDims): { aspectRatio: string; width: number } {
    return {
        aspectRatio: `${dims.width} / ${dims.height}`,
        width: Math.min(dims.width, dims.width * (IMAGE_FRAME_MAX_HEIGHT_PX / dims.height)),
    };
}

// Coarse file buckets used to pick a file-tile affordance from a MIME type. A few sensible
// buckets plus a generic fallback; deliberately NOT an exhaustive icon library.
export type FileKind = "image" | "pdf" | "text" | "audio" | "video" | "archive" | "generic";

const ARCHIVE_MIME = /(zip|tar|gzip|x-7z-compressed|x-rar|x-bzip|compress)/;

// Map a MIME (`payload.content_type`) to a coarse FileKind. Absent/blank maps to "generic".
export function fileKindFromMime(contentType: unknown): FileKind {
    const mime = asString(contentType).trim().toLowerCase();
    if (!mime) return "generic";
    if (mime.startsWith("image/")) return "image";
    if (mime.startsWith("audio/")) return "audio";
    if (mime.startsWith("video/")) return "video";
    if (mime === "application/pdf") return "pdf";
    if (mime.startsWith("text/")) return "text";
    if (ARCHIVE_MIME.test(mime)) return "archive";
    return "generic";
}

export function displaySender(sender: string): string {
    const separator = sender.indexOf(":");
    return separator === -1 ? sender : sender.slice(separator + 1);
}

/** The chat's name for the user: their own when they gave it one, else its title. Never for text
 *  that leaves this account; that takes `conversation.title`. */
export function conversationTitle(conversation: Conversation): string {
    return conversation.own_name || conversation.title.trim() || conversation.id;
}

export type SpawnOutcomeKind = "started" | "declined" | "expired" | "failed" | "unknown";

/** Classifies a journaled `spawn_outcome` payload; unrecognised values collapse to "unknown"
    so a future outcome (or bridge bug) never crashes the timeline (see spawnOutcomeSnippet). */
export function spawnOutcomeKind(payload: EventPayload): SpawnOutcomeKind {
    const outcome = asString(payload.outcome);
    if (outcome === "started" || outcome === "declined" || outcome === "expired" || outcome === "failed") {
        return outcome;
    }
    return "unknown";
}

/** One agent-spawn ask as a conversation's events tell it: its card and its outcome, if any. */
export interface SpawnConsentRows {
    /** The `permission_request` (kind `agent_spawn`) that asked; null when it is not here. */
    request: JournalEvent | null;
    /** The ask's `spawn_outcome` payload; null while it has none. */
    outcome: EventPayload | null;
    /** The Coordinator's answer to the card, when it gave one (spawnConsentRowsIn). */
    coordinatorDecision?: CoordinatorDecision;
}

/**
 * Finds one agent-spawn ask in a conversation's events by its request id: the first card that
 * names it, and the last outcome for it should there ever be two (the timeline's own rule).
 */
export function findSpawnConsentRows(events: readonly JournalEvent[], requestId: string): SpawnConsentRows {
    let request: JournalEvent | null = null;
    let outcome: EventPayload | null = null;
    for (const event of events) {
        if (event.payload.request_id !== requestId) continue;
        if (event.type === "permission_request" && event.payload.kind === "agent_spawn") request ??= event;
        else if (event.type === "spawn_outcome") outcome = event.payload;
    }
    return { request, outcome };
}

export function spawnOutcomeSnippet(payload: EventPayload): string {
    switch (spawnOutcomeKind(payload)) {
        case "started":
            return "🚀 Spawned session started";
        case "declined":
            return "🚫 Spawn declined";
        case "expired":
            return "⌛ Spawn request expired";
        case "failed": {
            return "❌ Didn't work";
        }
        default:
            return "Request answered";
    }
}

export function eventSnippet(type: string, payload: EventPayload): string {
    if (type === "text") return asString(payload.body).slice(0, 120);
    if (type === "file") return `📎 ${asString(payload.caption) || mediaFileName(payload) || "File"}`.slice(0, 120);
    if (type === "image") return `🖼 ${asString(payload.caption) || mediaFileName(payload) || "Image"}`.slice(0, 120);
    if (type === "prompt") return `? ${asString(payload.question).slice(0, 110)}`;
    if (type === "permission_request") {
        // agent_spawn payloads carry no `description` (that's a generic-permission field) — the
        // sidebar row would otherwise read the empty "Permission: " (Task 1 review finding).
        // Fixed copy, not derived from topic/task: the server mints this same literal string
        // into the snapshot snippet, and the two must be byte-exact or the sidebar row
        // flip-flops across a resume (same ruling just applied to the Android client).
        if (asString(payload.kind) === "agent_spawn") return "🤝 Agent spawn request";
        if (asString(payload.kind) === "agent_chat") return "🤝 Agent chat request";
        // Person-to-person asks: the journal's own snapshot strings, byte-exact for the same reason.
        if (asString(payload.kind) === "contact_request") return "🤝 Contact request";
        if (asString(payload.kind) === "mission_share")
            return (payload.subject as { kind?: unknown } | undefined)?.kind === "project"
                ? "🤝 Project share request"
                : "🤝 Mission share request";
        if (asString(payload.kind) === "mission_handover") return "🤝 Hand-over request";
        if (asString(payload.kind) === "person_room") return "🤝 Room with another person";
        if (asString(payload.kind) === "session_share") return "🤝 Session share request";
        if (asString(payload.kind) === "contact_invite") return "🤝 Invite link request";
        return `Permission: ${asString(payload.description).slice(0, 100)}`;
    }
    if (type === "spawn_outcome") {
        // Byte-exact with the server's own snapshot snippet strings — bare, no error-code
        // suffix, and a terse bracketed fallback for an unrecognised outcome. Deliberately NOT
        // spawnOutcomeSnippet: that richer copy (error code suffix, "Spawn request resolved")
        // is for the timeline row only, where local judgement calls don't need to match the
        // server's minted string.
        switch (spawnOutcomeKind(payload)) {
            case "started":
                return "🚀 Spawned session started";
            case "declined":
                return "🚫 Spawn declined";
            case "expired":
                return "⌛ Spawn request expired";
            case "failed":
                return "❌ Spawn failed";
            default:
                return "[spawn_outcome]";
        }
    }
    if (type === "item") {
        // Tracker item marker (payload: {num,kind,title,action,awaiting?,...}). Titles can be
        // absent across a privacy boundary — fall back to `#num`. `📌` mirrors the server's own
        // minted marker text so the sidebar preview reads consistently with the timeline card.
        const num = asNumber(payload.num);
        const kind = asString(payload.kind, "item");
        const title = asString(payload.title).trim();
        if (isDocAsk(payload.consent)) return title || "Document share request";
        const needsUser = asString(payload.awaiting) === "user";
        const head = num ? `${kind} #${num}` : kind;
        const label = needsUser ? `📌 Needs you — ${head}` : `📌 ${head}`;
        return (title ? `${label}: ${title}` : label).slice(0, 120);
    }
    if (type === "milestone") {
        // Milestone marker (payload: {num,kind,title,...}). user_input milestones are the urgent
        // "needs you" kind; still preview title-first, falling back to `#num`.
        const num = asNumber(payload.num);
        const title = asString(payload.title).trim();
        const label = num ? `🏁 Milestone #${num}` : "🏁 Milestone";
        return (title ? `${label}: ${title}` : label).slice(0, 120);
    }
    if (type === "mission") {
        // Mission marker (payload: {num,title,action}). Mirrors MissionNotice's timeline copy at a
        // sidebar-preview length; title falls back to `#num`.
        const num = asNumber(payload.num);
        const title = asString(payload.title).trim();
        const label = num ? `🏁 Mission #${num}` : "🏁 Mission";
        return (title ? `${label}: ${title}` : label).slice(0, 120);
    }
    if (type === "memory") {
        // Memory marker (payload: {memory_id, action, created, by, name?, description?}); the name
        // is absent across a privacy boundary. Mirrors MemoryNotice's timeline copy.
        const name = asString(payload.name).trim();
        const action = asString(payload.action);
        const verb = action === "deleted" ? "deleted" : payload.created === true ? "saved" : "updated";
        return (name ? `🧠 Memory ${verb}: ${name}` : `🧠 Memory ${verb}`).slice(0, 120);
    }
    if (typeof payload.snippet === "string") return payload.snippet.slice(0, 120);
    if (type === "tool_output" && typeof payload.command === "string") return `$ ${payload.command}`.slice(0, 120);
    return `[${type}]`;
}

export function normalizeServerUrl(raw: string): string {
    const value = raw.trim();
    const withScheme = value.startsWith("/")
        ? new URL(value, window.location.origin).href
        : /^[a-z][a-z\d+.-]*:\/\//i.test(value)
          ? value
          : `https://${value}`;
    let url: URL;
    try {
        url = new URL(withScheme);
    } catch {
        throw new Error("Enter a valid journal server URL.");
    }

    if (url.username || url.password || url.search || url.hash) {
        throw new Error("The server URL cannot contain credentials, a query, or a fragment.");
    }
    const isLoopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
        throw new Error("Use HTTPS (HTTP is only allowed for a local development server).");
    }
    url.pathname = url.pathname.replace(/\/+$/, "");
    return url.href.replace(/\/$/, "");
}

export function endpointUrl(serverUrl: string, path: string): URL {
    const base = new URL(`${serverUrl.replace(/\/+$/, "")}/`);
    const prefix = base.pathname.replace(/\/+$/, "");
    const relative = new URL(path, "https://matron.invalid");
    base.pathname = `${prefix}/${relative.pathname.replace(/^\/+/, "")}`;
    base.search = relative.search;
    return base;
}

export function websocketUrl(serverUrl: string): string {
    const url = endpointUrl(serverUrl, "/ws");
    url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
    return url.href;
}

export function utf8Length(value: string): number {
    return new TextEncoder().encode(value).length;
}

export function trimUtf8Prefix(value: string, bytes: number): string {
    if (bytes <= 0) return value;
    const encoded = new TextEncoder().encode(value);
    if (bytes >= encoded.length) return "";
    return new TextDecoder().decode(encoded.slice(bytes));
}

export const TOOL_LOG_TTL_MS = 24 * 60 * 60 * 1000;

export function enforceToolLogTtl(event: JournalEvent, now = Date.now()): JournalEvent {
    if (
        event.type !== "tool_output" ||
        event.payload.live_log !== true ||
        event.payload.expired === true ||
        event.ts + TOOL_LOG_TTL_MS > now
    ) {
        return event;
    }

    const payload: EventPayload = { ...event.payload, expired: true, blob_ref: null };
    delete payload.snippet;
    return { ...event, payload };
}

/** A Coordinator approval switch in Settings: Sign out waits for one that is still saving. */
export type ApprovalSwitch = "consent" | "transfers" | "spawnApproval";
