/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { deviceTimeZone } from "./date-format";
import {
    asString,
    isObject,
    parseBoxAvatar,
    type AgentRosterEntry,
    type AccountEmail,
    type BoxDefaults,
    type BoxDefaultsPatch,
    type BoxStatus,
    type SharedMission,
    type BriefingLatest,
    type BoxStatusLimitLine,
    type DeviceDTO,
    type DevicesResponse,
    endpointUrl,
    type Grant,
    type GrantAnswer,
    type ShareRequest,
    type SessionShare,
    type PersonRoom,
    type LinkStart,
    type LinkStatus,
    type PairPreview,
    type LoginResponse,
    type ChatLabel,
    type TwoFactorLoginResponse,
    type TwoFactorSetup,
    type TwoFactorStatus,
    type MatronConfig,
    type MessagesResponse,
    type ConversationMissionLink,
    type Mission,
    type FactsPatch,
    type MissionDetail,
    type NumberLookup,
    type SearchResponse,
    type GlobalSearchResponse,
    type SnapshotResponse,
    type TrackerAwaiting,
    type TrackerComment,
    type TrackerCommentWrite,
    type TrackerItem,
    type TrackerItemCreate,
    type TrackerItemKind,
    type TrackerItemState,
    type TrackerRankChange,
    type TrackerLink,
    type TrackerResolution,
    type Memory,
    type MemoryWrite,
    type Project,
    type ProjectDetail,
    type ProjectLook,
    type ProjectSharePreview,
    type ProjectFeedKind,
    type ProjectFeedPage,
    type ProjectFileRow,
    type TimelineFinishedPage,
    type TimelineProjectHistoryPage,
    type TimelineProjectSummary,
    type TimelineListRow,
    type TimelineWeek,
    type TimelineWeekSummary,
    type UserDefaults,
    type PeopleChatMix,
    type UserSettings,
    type JournalUser,
} from "./types";
import type { Contact, ContactInvite, InviteAskAnswer, InviteAskDecision, InviteOpened } from "./contacts";
import type { SyncedSetName } from "./server-archive";
import type { MediaTranscriptResponse } from "./voice-note-lookups";

interface ElectronJournalResponse {
    status: number;
    headers: Record<string, string>;
    body: ArrayBuffer;
}

interface JournalElectron {
    initialise(): Promise<{ config: MatronConfig }>;
    journalRequest(request: {
        serverUrl: string;
        path: string;
        method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
        token?: string;
        body?: string;
        // Extra request headers (e.g. Idempotency-Key). Optional + additive: older preloads
        // ignore the field, so tracker mutations degrade to non-idempotent on desktop (the
        // server still applies them, it just can't dedupe a retried desktop request).
        headers?: Record<string, string>;
    }): Promise<ElectronJournalResponse>;
}

interface UploadMediaResponse {
    media_id: string;
    size: number;
    content_type: string;
}

/** `GET /missions?state=` filter. */
type TrackerMissionListState = "open" | "closed";

/** `GET /items` query params (all optional; server clamps `limit` to ≤500). */
interface ItemsFilter {
    scope?: "shared";
    docsShare?: boolean;
    /** Only the items filed from this conversation. */
    convo?: string;
    /** `done` is For you's Done view: closed, or answered and no longer waiting on the user. */
    state?: TrackerItemState | "done";
    /** One kind, or several: any of them (a journal that predates the list form answers 400). */
    kind?: TrackerItemKind | readonly TrackerItemKind[];
    awaiting?: TrackerAwaiting;
    label?: string;
    /** `acted`: the user's last action on the item first, falling back to its close time. */
    sort?: "rank" | "updated" | "acted";
    since?: number;
    limit?: number;
    cursor?: string;
}

/** `PATCH /items/:id` body — any subset; `mission` moves the item (id/num, or null to detach). */
interface ItemPatch {
    title?: string;
    body?: string;
    labels?: string[];
    links?: TrackerLink[];
    awaiting?: TrackerAwaiting | null;
    mission?: string | number | null;
}

// Media bytes are uploaded by agents and other people, and every blob: URL made from them has the
// app's own origin. A blob typed text/html or image/svg+xml would run as a document on that origin
// if the user opened its URL in a new tab (the `download` attribute does not apply there), so a
// fetched blob keeps its type only when the browser can never treat it as a scriptable document:
// raster images, audio and video. Everything else becomes application/octet-stream. The viewer
// re-types bytes for the kinds it paints itself (media-viewer.tsx: viewerRetypeMime).
const INERT_IMAGE_TYPES = new Set([
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/avif",
    "image/bmp",
    "image/heic",
    "image/heif",
    "image/tiff",
    "image/x-icon",
    "image/vnd.microsoft.icon",
]);

export function inertMediaType(contentType: string | null | undefined): string {
    const type = (contentType ?? "").trim().toLowerCase();
    const base = type.split(";")[0].trim();
    if (INERT_IMAGE_TYPES.has(base)) return base;
    if (/^(?:audio|video)\/[a-z0-9.+-]+$/.test(base)) return type;
    return "application/octet-stream";
}

export interface CoordinatorRequestSummary {
    seq: number;
    ts: number;
    text: string;
}

export const COORDINATOR_REQUEST_PAGE = 50;

export class JournalApiError extends Error {
    public constructor(
        message: string,
        public readonly status: number,
        public readonly code?: string,
        public readonly retryAfter?: number,
        /** The parsed JSON error body, when there was one (e.g. `retry_at`, `blocked_by`). */
        public readonly body?: Record<string, unknown>,
    ) {
        super(message);
    }
}

/** An invalid, missing or inaccessible tracker reference is not a transport failure. */
export function isTrackerNotFound(error: unknown): boolean {
    return (
        error instanceof JournalApiError &&
        ((error.status === 404 && error.code === "not_found") || (error.status === 403 && error.code === "forbidden"))
    );
}

/**
 * Whether a media fetch failed because the blob is gone for good: the server's media reaper
 * deletes old blobs, and a 404 for a blob id is permanent (ids are never reused).
 */
export function isMediaExpiredError(error: unknown): boolean {
    return error instanceof JournalApiError && error.status === 404;
}

/**
 * One request over XMLHttpRequest, for its upload progress events, answered as a fetch Response so
 * the caller's status and error handling stay the same. Rejects like fetch: an AbortError when
 * `signal` aborts, a TypeError when the network fails.
 */
function xhrRequest(
    url: URL,
    options: {
        method: string;
        headers: Record<string, string>;
        body: ArrayBuffer;
        signal?: AbortSignal;
        onUploadProgress: (fraction: number) => void;
    },
): Promise<Response> {
    return new Promise((resolve, reject) => {
        const { signal } = options;
        if (signal?.aborted) {
            reject(new DOMException("The upload was aborted.", "AbortError"));
            return;
        }
        const xhr = new XMLHttpRequest();
        const onAbort = (): void => xhr.abort();
        xhr.open(options.method, url.toString());
        xhr.responseType = "arraybuffer";
        for (const [name, value] of Object.entries(options.headers)) xhr.setRequestHeader(name, value);
        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable && event.total > 0) options.onUploadProgress(event.loaded / event.total);
        };
        xhr.onload = () => {
            signal?.removeEventListener("abort", onAbort);
            const headers = new Headers();
            for (const line of xhr
                .getAllResponseHeaders()
                .trim()
                .split(/[\r\n]+/)) {
                const colon = line.indexOf(":");
                if (colon > 0) headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
            }
            const status = xhr.status;
            resolve({
                status,
                headers,
                arrayBuffer: async () => (xhr.response as ArrayBuffer | null) ?? new ArrayBuffer(0),
            } as Response);
        };
        xhr.onerror = () => {
            signal?.removeEventListener("abort", onAbort);
            reject(new TypeError("Could not reach the journal server."));
        };
        xhr.onabort = () => {
            signal?.removeEventListener("abort", onAbort);
            reject(new DOMException("The upload was aborted.", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort);
        xhr.send(options.body);
    });
}

function electronBridge(): JournalElectron | undefined {
    return (window as Window & { electron?: JournalElectron }).electron;
}

// Tracker routes accept either the opaque `it_`/`ms_` id or the bare #num. Strip a leading
// `#` (a `#12`-style ref) and percent-encode so the segment is always a safe path component.
function encodeTrackerId(id: string | number): string {
    return encodeURIComponent(String(id).replace(/^#/, ""));
}

// Optional Idempotency-Key header for a create/comment/close mutation (routes that support it
// dedupe a replayed key; the others ignore the header). Callers mint the UUID at the call site.
function idempotencyHeader(key?: string): { headers?: Record<string, string> } {
    return key ? { headers: { "Idempotency-Key": key } } : {};
}

// Item kinds this client renders beyond the original task/question/decision. The journal only
// returns a `notice` item to a client that names the kind here (others see it as a task), so every
// authenticated request carries it: items arrive through /items and through the mission and
// project details alike.
//
// `X-Matron-Item-Inline: attachments` says this client places an item's or comment's own
// attachments where its body writes `![caption](attachment:<ref>)` (see tracker/inline-attachments).
// Without it the journal rewrites each ref to its caption text, so it rides on the same requests.
const ITEM_KINDS_HEADER = { "X-Matron-Item-Kinds": "notice", "X-Matron-Item-Inline": "attachments" };

function isFiniteNumber(value: unknown): value is number {
    return Number.isFinite(value);
}

function isCount(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function parseBoxActivity(raw: unknown): BoxStatus["activity"] | undefined {
    if (!isObject(raw) || !isCount(raw.live_sessions)) return undefined;
    const lastHour = Array.isArray(raw.last_hour) ? raw.last_hour : [];
    const entries = lastHour.flatMap((entry: unknown) => {
        if (!isObject(entry) || !isCount(entry.sessions)) return [];
        const path = asString(entry.path);
        return path ? [{ path, sessions: entry.sessions }] : [];
    });
    return { live_sessions: raw.live_sessions, last_hour: entries };
}

function parseBoxLimits(raw: unknown): BoxStatus["limits"] | undefined {
    if (!isObject(raw) || !Array.isArray(raw.lines)) return undefined;
    if (!isFiniteNumber(raw.as_of)) return undefined;
    const lines = raw.lines.flatMap((line: unknown): BoxStatusLimitLine[] => {
        if (!isObject(line)) return [];
        const id = asString(line.id);
        const label = asString(line.label);
        const { percent } = line;
        if (!id || !label || !isFiniteNumber(percent)) return [];
        const parsed: BoxStatusLimitLine = { id, label, percent };
        const resets = asString(line.resets);
        const resets_at = asString(line.resets_at);
        if (resets) parsed.resets = resets;
        if (resets_at) parsed.resets_at = resets_at;
        return [parsed];
    });
    if (lines.length === 0) return undefined;
    // New usage metadata is validated by the lazy Boxes model.
    return { as_of: raw.as_of, lines, claude: raw.claude, codex: raw.codex };
}

function parseBoxDisk(raw: unknown): BoxStatus["disk"] | undefined {
    if (!isObject(raw) || !isCount(raw.free_bytes) || !isCount(raw.total_bytes)) return undefined;
    if (raw.total_bytes === 0 || raw.free_bytes > raw.total_bytes) return undefined;
    return { free_bytes: raw.free_bytes, total_bytes: raw.total_bytes };
}

function parseBoxVitals(raw: unknown): BoxStatus["vitals"] | undefined {
    if (!isObject(raw)) return undefined;
    const { cpu_pct: cpu, ram_pct: ram, sampled_at_ms: at } = raw;
    if (typeof cpu !== "number" || typeof ram !== "number" || !isFiniteNumber(at)) return undefined;
    if (!(cpu >= 0 && cpu <= 100 && ram >= 0 && ram <= 100)) return undefined;
    return { cpu_pct: cpu, ram_pct: ram, sampled_at_ms: at };
}

function parseBoxAccount(raw: unknown): BoxStatus["account"] | undefined {
    if (!isObject(raw)) return undefined;
    const email = asString(raw.email);
    return email ? { email, org_id: raw.org_id } : undefined;
}

function parseBoxLogins(raw: unknown): BoxStatus["logins"] {
    if (!isObject(raw)) return undefined;
    const logins: NonNullable<BoxStatus["logins"]> = {};
    const validTime = (value: unknown): value is number =>
        isFiniteNumber(value) && value > 0 && Number.isFinite(new Date(value).getTime());
    for (const provider of ["claude", "codex"] as const) {
        const login = raw[provider];
        if (!isObject(login)) continue;
        const { state, checked_at, since, expires_at } = login;
        if (state !== "ok" && state !== "expired" && state !== "logged_out") continue;
        if (!validTime(checked_at) || (since !== undefined && (!validTime(since) || since > checked_at))) continue;
        if (provider === "claude" && expires_at !== undefined && !validTime(expires_at)) continue;
        logins[provider] = {
            state,
            checked_at,
            ...(since !== undefined && { since }),
            ...(provider === "claude" && validTime(expires_at) && { expires_at }),
        };
    }
    return logins.claude || logins.codex ? logins : undefined;
}

// A box's capacity report — GET /devices `status`, or a live `box_status` frame (whose extra
// `kind`/`device_id` fields are simply ignored here). `reported_at` is required; every block is
// optional and dropped on its own when malformed; newer usage metadata is read by Boxes.
export function parseBoxStatus(raw: unknown): BoxStatus | undefined {
    if (!isObject(raw)) return undefined;
    const { reported_at, codex_account } = raw;
    if (!isFiniteNumber(reported_at)) return undefined;
    const activity = parseBoxActivity(raw.activity);
    const limits = parseBoxLimits(raw.limits);
    const disk = parseBoxDisk(raw.disk);
    const account = parseBoxAccount(raw.account);
    const vitals = parseBoxVitals(raw.vitals);
    const logins = parseBoxLogins(raw.logins);
    return {
        reported_at,
        ...(activity && { activity }),
        ...(limits && { limits }),
        ...(disk && { disk }),
        ...(account && { account }),
        ...(isObject(codex_account) && { codex_account }),
        ...(vitals && { vitals }),
        ...(logins && { logins }),
    };
}

function parseDefaultValue(raw: unknown): string | null | undefined {
    if (raw === null || raw === undefined || raw === "") return null;
    return typeof raw === "string" ? raw : undefined;
}

// The user's new-chat defaults — GET /defaults, the PUT /defaults answer, or a live `defaults`
// frame (whose `kind` is ignored here). A missing, null or empty value is "Box default" (null);
// any other non-string rejects the whole body, so a malformed frame never half-applies.
export function parseUserDefaults(raw: unknown): UserDefaults | undefined {
    if (!isObject(raw)) return undefined;
    const model = parseDefaultValue(raw.default_model);
    const effort = parseDefaultValue(raw.default_effort);
    if (model === undefined || effort === undefined) return undefined;
    return { default_model: model, default_effort: effort };
}

// A box's `defaults` block on GET /devices. A missing key is unset (null); any non-string value
// drops the whole block, so the box shows no editor rather than a half-read one.
export function parseBoxDefaults(raw: unknown): BoxDefaults | undefined {
    if (!isObject(raw)) return undefined;
    const agent = parseDefaultValue(raw.agent);
    const model = parseDefaultValue(raw.model);
    const effort = parseDefaultValue(raw.effort);
    if (agent === undefined || model === undefined || effort === undefined) return undefined;
    return { agent, model, effort };
}

// The PUT /devices/:id/defaults answer, or a live `box_defaults` frame (whose `kind` is ignored).
export function parseBoxDefaultsState(raw: unknown): (Required<BoxDefaultsPatch> & { device_id: number }) | undefined {
    if (!isObject(raw) || typeof raw.device_id !== "number" || !Number.isFinite(raw.device_id)) return undefined;
    const agent = parseDefaultValue(raw.default_agent);
    const model = parseDefaultValue(raw.default_model);
    const effort = parseDefaultValue(raw.default_effort);
    if (agent === undefined || model === undefined || effort === undefined) return undefined;
    return { device_id: raw.device_id, default_agent: agent, default_model: model, default_effort: effort };
}

type DeviceParseResult = { device: DeviceDTO; reasons: [] } | { reasons: string[] };

function parseDevice(raw: unknown): DeviceParseResult {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { reasons: ["not_object"] };

    const device = raw as Record<string, unknown>;
    const reasons: string[] = [];
    if (typeof device.device_id !== "number" || !Number.isFinite(device.device_id)) reasons.push("invalid_device_id");
    if (typeof device.kind !== "string") reasons.push("invalid_kind");
    if (typeof device.connected !== "boolean") reasons.push("invalid_connected");
    if (device.name !== undefined && typeof device.name !== "string") reasons.push("invalid_name");
    // null: a device that has never connected (an agent box enrolled but not yet online).
    if (device.last_seen_at !== undefined && device.last_seen_at !== null && typeof device.last_seen_at !== "number") {
        reasons.push("invalid_last_seen_at");
    }
    if (typeof device.is_self !== "boolean") reasons.push("invalid_is_self");
    if (reasons.length > 0) return { reasons };

    // A malformed or missing `status` never rejects the device — the sheet just shows no usage.
    const status = parseBoxStatus(device.status);
    // Likewise `defaults`: absent on an old journal, dropped when malformed.
    const defaults = parseBoxDefaults(device.defaults);
    const avatar = device.kind === "agent" ? parseBoxAvatar(device.avatar) : undefined;
    return {
        device: {
            device_id: device.device_id,
            kind: device.kind,
            name: device.name,
            last_seen_at: device.last_seen_at ?? undefined,
            connected: device.connected,
            is_self: device.is_self,
            ...(avatar !== undefined ? { avatar } : {}),
            ...(device.wakeable === true ? { wakeable: true } : {}),
            ...(typeof device.tag_char === "string" || device.tag_char === null ? { tag_char: device.tag_char } : {}),
            ...(typeof device.created_at === "number" ? { created_at: device.created_at } : {}),
            ...(typeof device.lag === "number" ? { lag: device.lag } : {}),
            ...(status ? { status } : {}),
            ...(defaults ? { defaults } : {}),
        } as DeviceDTO,
        reasons: [],
    };
}

export async function loadMatronConfig(): Promise<MatronConfig> {
    const electron = electronBridge();
    if (electron) {
        const result = await electron.initialise();
        return result.config ?? {};
    }

    // Bounded: start-up waits on this, and a request that never answers (a network that accepts the
    // connection and then goes quiet) would otherwise hold the app on its loading screen for good.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONFIG_FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(`${process.env.PUBLIC_PATH ?? ""}config.json`, {
            cache: "no-store",
            signal: controller.signal,
        });
        if (!response.ok) return {};
        return (await response.json()) as MatronConfig;
    } catch {
        return {};
    } finally {
        clearTimeout(timer);
    }
}

/** How long start-up waits for config.json before carrying on without it. */
export const CONFIG_FETCH_TIMEOUT_MS = 5_000;

/**
 * The most attachments the journal takes on one item or comment; a write with more is refused
 * (HTTP 400). Mirrors the journal's own limit, so a client that has more to send splits them.
 */
export const JOURNAL_ATTACHMENTS_MAX = 20;

/**
 * The longest item or comment body the journal takes, in UTF-16 code units (JavaScript string
 * length, the journal's own measure); a longer one is refused (HTTP 400 `body_too_long`).
 */
export const JOURNAL_BODY_MAX = 32768;

/** What to tell the user when a reply is over the journal's length limit. */
export function bodyTooLongMessage(max: number = JOURNAL_BODY_MAX): string {
    return `Too long to send: a reply takes at most ${max.toLocaleString("en-US")} characters. Split it into several replies, or attach the text as a file.`;
}

function messageForCode(code: string | undefined, status: number): string {
    return knownErrorMessage(code) ?? `The journal server returned HTTP ${status}.`;
}

/** The sentence for a journal error code this client knows, or undefined for any other code. */
export function knownErrorMessage(code: string | undefined): string | undefined {
    switch (code) {
        case "coordinator_unavailable":
            return "Your Coordinator isn't available right now. Try again later.";
        case "bad_credentials":
            return "The username or password is incorrect.";
        case "bad_password":
            return "That password is incorrect.";
        case "weak_password":
            return "Use at least 8 characters.";
        case "bad_email":
            return "Enter a valid email address.";
        case "email_taken":
            return "Another account already uses that address.";
        case "invalid_token":
            return "This link has expired or has already been used. Ask for a new one.";
        case "bad_code":
            return "That code didn't work. Check your authenticator app and try again.";
        case "two_factor_ticket_invalid":
            return "Sign-in timed out. Enter your password again.";
        case "two_factor_unavailable":
            return "This server isn't set up for two-factor sign-in.";
        case "no_pending_setup":
            return "That setup expired. Start again.";
        case "two_factor_required":
            return "This server requires two-factor sign-in, so it can't be turned off.";
        case "locked_out":
            return "Too many failed attempts. Try again later.";
        case "rate_limited":
            return "Too many sign-in attempts. Try again in a minute.";
        case "unauthenticated":
            return "This device session is no longer valid.";
        case "forbidden":
            return "This device is not allowed to perform that action.";
        case "approval_required":
            return "This needs your approval key. Approve it on your iPhone or Mac.";
        case "approval_invalid":
            return "Your approval didn't check out. Approve it again on your iPhone or Mac.";
        case "not_found":
            return "The requested item was not found.";
        case "too_large":
            return "File too large.";
        case "empty":
            return "That file is empty.";
        case "bad_model":
            return "The journal did not accept that model.";
        case "bad_effort":
            return "The journal did not accept that effort level.";
        case "bad_agent":
            return "The journal did not accept that agent.";
        case "not_agent_device":
            return "That device is not an agent box.";
        default:
            return undefined;
    }
}

/** One row of GET /users, or undefined for anything malformed. */
export function parseJournalUser(raw: unknown): JournalUser | undefined {
    if (typeof raw !== "object" || raw === null) return undefined;
    const user = raw as Record<string, unknown>;
    if (typeof user.id !== "number" || typeof user.name !== "string") return undefined;
    return {
        id: user.id,
        name: user.name,
        email: typeof user.email === "string" && user.email ? user.email : null,
        is_admin: user.is_admin === true,
    };
}

export class JournalApi {
    private devicesRequest?: { promise: Promise<unknown>; controller: AbortController };

    public constructor(
        public readonly serverUrl: string,
        private token?: string,
    ) {}

    /**
     * `platform: "web"` tells the journal this sign-in is a browser session.
     * The journal keeps it with the device and never changes it: a browser
     * session cannot hold a full-strength approval key, which lives in a
     * phone's or Mac's secure hardware. A journal that predates the field
     * ignores it.
     */
    public login(username: string, password: string, deviceName: string): Promise<LoginResponse> {
        return this.json<LoginResponse>("/login", {
            method: "POST",
            authenticated: false,
            body: { username, password, device_name: deviceName, platform: "web" },
        });
    }

    /** POST /login/2fa: trade the sign-in ticket from /login and a code for a token. */
    public loginTwoFactor(ticket: string, code: string): Promise<TwoFactorLoginResponse> {
        return this.json<TwoFactorLoginResponse>("/login/2fa", {
            method: "POST",
            authenticated: false,
            body: { ticket, code },
        });
    }

    /** POST /login/2fa/setup: a new secret for a user who must enrol before signing in. */
    public loginTwoFactorSetup(ticket: string): Promise<TwoFactorSetup> {
        return this.json<TwoFactorSetup>("/login/2fa/setup", {
            method: "POST",
            authenticated: false,
            body: { ticket },
        });
    }

    /** POST /login/2fa/enable: confirm that enrolment with a code; returns the token and recovery codes. */
    public loginTwoFactorEnable(ticket: string, code: string): Promise<LoginResponse & { recovery_codes: string[] }> {
        return this.json<LoginResponse & { recovery_codes: string[] }>("/login/2fa/enable", {
            method: "POST",
            authenticated: false,
            body: { ticket, code },
        });
    }

    public twoFactorStatus(): Promise<TwoFactorStatus> {
        return this.json<TwoFactorStatus>("/2fa");
    }

    public twoFactorSetup(password: string, code?: string): Promise<TwoFactorSetup> {
        return this.json<TwoFactorSetup>("/2fa/setup", {
            method: "POST",
            body: code === undefined ? { password } : { password, code },
        });
    }

    public twoFactorEnable(
        code: string,
        signOutOthers: boolean,
    ): Promise<{ recovery_codes: string[]; signed_out: number }> {
        return this.json("/2fa/enable", { method: "POST", body: { code, sign_out_others: signOutOthers } });
    }

    public async twoFactorDisable(password: string, code: string): Promise<void> {
        await this.json<unknown>("/2fa/disable", { method: "POST", body: { password, code } });
    }

    public twoFactorRecoveryCodes(password: string, code: string): Promise<{ recovery_codes: string[] }> {
        return this.json("/2fa/recovery-codes", { method: "POST", body: { password, code } });
    }

    public twoFactorPolicy(required: boolean): Promise<{ required: boolean }> {
        return this.json("/2fa/policy", { method: "PUT", body: { required } });
    }

    /**
     * POST /password: change this account's password, and optionally revoke the account's other
     * client devices (agent boxes are never signed out). A wrong current password is a 401
     * `bad_password`, which says nothing about this device's token. An older journal answers
     * without `signed_out`; that reads as 0.
     */
    public async changePassword(
        oldPassword: string,
        newPassword: string,
        signOutOthers: boolean,
    ): Promise<{ signed_out: number }> {
        const result = await this.json<{ signed_out?: unknown }>("/password", {
            method: "POST",
            body: { old_password: oldPassword, new_password: newPassword, sign_out_others: signOutOthers },
        });
        const signedOut = result?.signed_out;
        return { signed_out: typeof signedOut === "number" && signedOut > 0 ? signedOut : 0 };
    }

    // ── Password reset by email (no auth) and the account's address ─────────────────────────

    /** GET /password/forgot: whether this journal can mail reset links. An older journal (404) can't. */
    public async forgotPasswordEnabled(): Promise<boolean> {
        try {
            const result = await this.json<{ enabled?: unknown }>("/password/forgot", { authenticated: false });
            return result?.enabled === true;
        } catch (error) {
            if (error instanceof JournalApiError && error.status === 404) return false;
            throw error;
        }
    }

    /** POST /password/forgot: always `{ok:true}` for a well-formed ask, whether or not the account exists. */
    public async forgotPassword(identifier: string): Promise<void> {
        await this.json<unknown>("/password/forgot", { method: "POST", authenticated: false, body: { identifier } });
    }

    /** POST /password/reset: spend a reset link. Every client device of the account is signed out. */
    public async resetPassword(token: string, newPassword: string): Promise<{ signed_out: number }> {
        const result = await this.json<{ signed_out?: unknown }>("/password/reset", {
            method: "POST",
            authenticated: false,
            body: { token, new_password: newPassword },
        });
        const signedOut = result?.signed_out;
        return { signed_out: typeof signedOut === "number" && signedOut > 0 ? signedOut : 0 };
    }

    /** GET /account/email: this account's address, and whether the journal can mail reset links. */
    public async accountEmail(): Promise<AccountEmail> {
        const result = await this.json<{ email?: unknown; reset_by_email?: unknown }>("/account/email");
        return {
            email: typeof result?.email === "string" && result.email ? result.email : null,
            reset_by_email: result?.reset_by_email === true,
        };
    }

    /**
     * PUT /account/email: set (or, with null, remove) this account's address. Needs the current
     * password; a wrong one is a 401 `bad_password`, which says nothing about this device's token.
     */
    public async setAccountEmail(password: string, email: string | null): Promise<{ email: string | null }> {
        const result = await this.json<{ email?: unknown }>("/account/email", {
            method: "PUT",
            body: { password, email },
        });
        return { email: typeof result?.email === "string" && result.email ? result.email : null };
    }

    /** GET /users (admins): every account on the journal. */
    public async listUsers(): Promise<JournalUser[]> {
        const result = await this.json<{ users?: unknown }>("/users");
        return Array.isArray(result?.users) ? result.users.map(parseJournalUser).filter((u) => u !== undefined) : [];
    }

    /** PUT /users/:id/email (admins): set or (null) clear another account's address. */
    public async setUserEmail(userId: number, email: string | null): Promise<JournalUser | undefined> {
        const result = await this.json<{ user?: unknown }>(`/users/${encodeURIComponent(String(userId))}/email`, {
            method: "PUT",
            body: { email },
        });
        return parseJournalUser(result?.user);
    }

    /** GET /me: who this device belongs to (for the admin-only parts of Settings). */
    public me(): Promise<{ user: { id: number; name: string; is_admin: boolean } }> {
        return this.json("/me");
    }

    public snapshot(signal?: AbortSignal): Promise<SnapshotResponse> {
        return this.json<SnapshotResponse>("/snapshot", { signal });
    }

    public async devices(): Promise<DevicesResponse> {
        const request = this.devicesRequest ?? this.startDevicesRequest();
        const devicesCall = request.promise;
        // The request may outlive the transport-agnostic timeout (notably in Electron).
        void devicesCall.catch(() => undefined);

        let timeoutTimer: ReturnType<typeof setTimeout>;
        const timeoutReject = new Promise<never>((_resolve, reject) => {
            timeoutTimer = setTimeout(() => {
                if (this.devicesRequest === request) this.devicesRequest = undefined;
                void request.promise.catch(() => undefined);
                reject(new JournalApiError("timeout", 0));
                request.controller.abort();
            }, 10_000);
        });

        let raw: unknown;
        try {
            raw = await Promise.race([devicesCall, timeoutReject]);
        } finally {
            clearTimeout(timeoutTimer!);
        }

        if (typeof raw !== "object" || raw === null || Array.isArray(raw) || !("devices" in raw)) {
            throw new JournalApiError("The journal server returned a malformed devices response.", 200);
        }

        const rawDevices = (raw as { devices?: unknown }).devices;
        if (!Array.isArray(rawDevices)) {
            throw new JournalApiError("The journal server returned a malformed devices response.", 200);
        }

        const parsedDevices = rawDevices.map(parseDevice);
        const devices = parsedDevices.flatMap((parsed) => ("device" in parsed ? [parsed.device] : []));
        if (rawDevices.length > 0 && devices.length === 0) {
            throw new JournalApiError("The journal server returned a malformed devices response.", 200);
        }
        const rejected = parsedDevices.filter((parsed): parsed is { reasons: string[] } => !("device" in parsed));
        if (rejected.length > 0) {
            console.warn("matron:devices", {
                event: "partial_roster",
                rejected_count: rejected.length,
                reasons: rejected.map((item) => item.reasons),
            });
        }

        return { devices };
    }

    private startDevicesRequest(): { promise: Promise<unknown>; controller: AbortController } {
        const controller = new AbortController();
        const request = { promise: this.json<unknown>("/devices", { signal: controller.signal }), controller };
        this.devicesRequest = request;
        const clear = (): void => {
            if (this.devicesRequest === request) this.devicesRequest = undefined;
        };
        void request.promise.then(clear, clear);
        return request;
    }

    // First client-initiated REST POST (§ design "The answer call"). 200 -> {ok:true}, discarded;
    // 409 (already resolved elsewhere/expired) and 404 (row gone) surface as a typed
    // JournalApiError so the card can distinguish them by `.status`. Never sends `always_allow`.
    public async answerAgentSpawn(
        requestId: string,
        decision: "approve" | "deny",
        signal?: AbortSignal,
    ): Promise<void> {
        await this.json<{ ok: boolean }>("/agent-spawn/answer", {
            method: "POST",
            body: { request_id: requestId, decision },
            signal,
        });
    }

    // Answers one parked agent-chat ask — the ONLY path that resolves an agent-chat consent card
    // (a prompt_reply never reaches the parked row). Keyed on the room and the device the row is
    // filed under. Resolves to the server's `delivered` flag; 409 (no longer awaiting an answer)
    // and 404 (not this user's room) surface as a typed JournalApiError.
    public async answerAgentChat(
        roomId: string,
        targetDeviceId: number,
        decision: "approve" | "deny",
        signal?: AbortSignal,
    ): Promise<boolean> {
        const response = await this.json<{ delivered?: boolean }>("/agent-chat/answer", {
            method: "POST",
            body: { room_id: roomId, target_device_id: targetDeviceId, decision },
            signal,
        });
        return response?.delivered === true;
    }

    public async grants(direction = "out"): Promise<Grant[]> {
        return (await this.json<{ grants: Grant[] }>(`/grants?direction=${direction}`)).grants;
    }

    public async share(kind: "mission" | "project", id: string, body: ShareRequest): Promise<Grant> {
        return (
            await this.json<{ grant: Grant }>(`/${kind}s/${encodeURIComponent(id)}/shares`, { method: "POST", body })
        ).grant;
    }

    public async subjectShares(kind: "mission" | "project", id: string): Promise<Grant[]> {
        return (await this.subjectShareDetails(kind, id)).grants;
    }

    public subjectShareDetails(kind: "mission" | "project", id: string) {
        return this.json<{ grants: Grant[]; preview?: ProjectSharePreview }>(
            `/${kind}s/${encodeURIComponent(id)}/shares`,
        );
    }

    public async changeMissionShare(
        id: string,
        grant: string,
        level: "read" | "contribute",
        kind = "mission",
    ): Promise<Grant> {
        return (
            await this.json<{ grant: Grant }>(
                `/${kind}s/${encodeURIComponent(id)}/shares/${encodeURIComponent(grant)}`,
                {
                    method: "PATCH",
                    body: { level },
                },
            )
        ).grant;
    }

    public async removeMissionShare(id: string, grant: string, kind = "mission"): Promise<void> {
        await this.json(`/${kind}s/${encodeURIComponent(id)}/shares/${encodeURIComponent(grant)}`, {
            method: "DELETE",
        });
    }

    public async revokeGrant(id: string): Promise<void> {
        await this.json(`/grants/${encodeURIComponent(id)}`, { method: "DELETE" });
    }

    /** The journal's own target roster excludes guest-room twins, system rows and children.
     * Client rosters still include private boxes; only the journal can validate those at share time. */
    public async sessionShareCandidates(onAgents?: (agents: AgentRosterEntry[]) => void): Promise<string[]> {
        const { agents, conversations } = await this.json<{
            agents: AgentRosterEntry[];
            conversations: { id: string; agent_device_id?: number | null; kind?: string | null }[];
        }>("/roster");
        onAgents?.(agents);
        const boxes = new Set(agents.map((a) => a.device_id));
        return conversations
            .filter((c) => c.agent_device_id != null && boxes.has(c.agent_device_id) && !c.kind)
            .map((c) => c.id);
    }

    public async sessionShares(convoId?: string): Promise<SessionShare[]> {
        return (
            await this.json<{ session_shares: SessionShare[] }>(
                "/session-shares" + (convoId ? `?convo_id=${encodeURIComponent(convoId)}` : ""),
            )
        ).session_shares;
    }

    public async shareSession(convoId: string, contact: string): Promise<SessionShare> {
        return (
            await this.json<{ session_share: SessionShare }>("/session-shares", {
                method: "POST",
                body: { convo_id: convoId, contact },
            })
        ).session_share;
    }

    public async unshareSession(id: string): Promise<void> {
        await this.json(`/session-shares/${encodeURIComponent(id)}`, { method: "DELETE" });
    }

    public async answerSessionShare(id: string, decision: GrantAnswer["decision"]): Promise<SessionShare> {
        return (
            await this.json<{ session_share: SessionShare }>(`/session-shares/${encodeURIComponent(id)}/answer`, {
                method: "POST",
                body: { decision },
            })
        ).session_share;
    }

    public async personRoom(id: string): Promise<PersonRoom> {
        return (await this.json<{ person_room: PersonRoom }>(`/person-rooms/${encodeURIComponent(id)}`)).person_room;
    }

    public async answerPersonRoom(id: string, decision: GrantAnswer["decision"]): Promise<PersonRoom> {
        return (
            await this.json<{ person_room: PersonRoom }>(`/person-rooms/${encodeURIComponent(id)}/answer`, {
                method: "POST",
                body: { decision },
            })
        ).person_room;
    }

    /** GET /grants/:id — one share, as the caller's side reads it. */
    public async grant(grantId: string, signal?: AbortSignal): Promise<Grant> {
        const response = await this.json<{ grant: Grant }>(`/grants/${encodeURIComponent(grantId)}`, { signal });
        return response.grant;
    }

    // Answers a mission share or hand-over (client devices only). 409 (answered elsewhere,
    // expired, or the subject can no longer be handed over) and 404 surface as a JournalApiError.
    public async answerGrant(grantId: string, answer: GrantAnswer, signal?: AbortSignal): Promise<Grant> {
        const response = await this.json<{ grant: Grant }>(`/grants/${encodeURIComponent(grantId)}/answer`, {
            method: "POST",
            body: answer,
            signal,
        });
        return response.grant;
    }

    // ── Contacts, and contacts on other journals by invite link (client devices only) ──

    /** GET /contacts — the live contact rows. */
    public async contacts(signal?: AbortSignal, state?: Contact["state"]): Promise<Contact[]> {
        const response = await this.json<{ contacts?: Contact[] }>("/contacts" + (state ? `?state=${state}` : ""), {
            signal,
        });
        return Array.isArray(response.contacts) ? response.contacts : [];
    }

    /** Mutate a contact, including answering a pending request. */
    public async contactAction(
        id: string,
        action: "remove" | "block" | "unblock" | InviteAskDecision,
    ): Promise<Contact> {
        const answer = action === "approve" || action === "decline";
        const suffix = action === "remove" ? "" : answer ? "/answer" : "/" + action;
        const response = await this.json<{ contact: Contact }>(`/contacts/${encodeURIComponent(id)}${suffix}`, {
            method: action === "remove" ? "DELETE" : "POST",
            ...(answer ? { body: { decision: action } } : {}),
        });
        return response.contact;
    }

    /** POST /contacts/invites — mints an invite; the link comes back this once. */
    public createContactInvite(): Promise<{ invite: ContactInvite; link: string; web_link?: string }> {
        return this.json<{ invite: ContactInvite; link: string; web_link?: string }>("/contacts/invites", {
            method: "POST",
            body: {},
        });
    }

    /** GET /contacts/invites — the last 30 days' invites, newest first. */
    public async contactInvites(signal?: AbortSignal): Promise<ContactInvite[]> {
        const response = await this.json<{ invites?: ContactInvite[] }>("/contacts/invites", { signal });
        return Array.isArray(response.invites) ? response.invites : [];
    }

    /** DELETE /contacts/invites/:id — withdraws an open invite. */
    public async withdrawContactInvite(id: string): Promise<ContactInvite> {
        const response = await this.json<{ invite: ContactInvite }>(`/contacts/invites/${encodeURIComponent(id)}`, {
            method: "DELETE",
        });
        return response.invite;
    }

    /** POST /contacts/invites/open — who sent a link; changes nothing and sends nothing. */
    public openContactInvite(link: string): Promise<InviteOpened> {
        return this.json<InviteOpened>("/contacts/invites/open", { method: "POST", body: { link } });
    }

    /** POST /contacts/invites/accept — the user's consent to a link they opened. */
    public async acceptContactInvite(link: string): Promise<Contact> {
        const response = await this.json<{ contact: Contact }>("/contacts/invites/accept", {
            method: "POST",
            body: { link },
        });
        return response.contact;
    }

    /** POST /contacts/invites/asks/:id/answer — an agent's invite ask; approve returns the link once. */
    public answerInviteAsk(askId: string, decision: InviteAskDecision): Promise<InviteAskAnswer> {
        return this.json<InviteAskAnswer>(`/contacts/invites/asks/${encodeURIComponent(askId)}/answer`, {
            method: "POST",
            body: { decision },
        });
    }

    // ── Tracker: missions / milestones / items (all at journal root, Bearer-auth, user-global) ──

    /** GET /missions?state= — the mission list rows (counts + last-milestone digest baked in). */
    public missions(state?: TrackerMissionListState): Promise<{ missions: Mission[] }> {
        const query = state ? `?state=${encodeURIComponent(state)}` : "";
        return this.json<{ missions: Mission[] }>(`/missions${query}`);
    }

    /** GET /missions?scope=shared — the missions other people share with the signed-in user. */
    public sharedMissions(): Promise<{ missions: SharedMission[] }> {
        return this.json<{ missions: SharedMission[] }>("/missions?scope=shared");
    }

    /** GET /projects — every project, newest activity first, with mission rollups. */
    public projects(): Promise<{ projects: Project[] }> {
        return this.json<{ projects: Project[] }>("/projects");
    }

    public missionFiles(id: string, before?: string | null, signal?: AbortSignal) {
        const path = `/missions/${encodeTrackerId(id)}/files`;
        return this.json<ProjectFeedPage<ProjectFileRow>>(
            before ? `${path}?before=${encodeURIComponent(before)}` : path,
            { signal },
        );
    }

    /** GET /projects/:id — the project with its missions, needs-you items, recent milestones and sessions by box. */
    public project(id: string | number): Promise<ProjectDetail> {
        return this.json<ProjectDetail>(`/projects/${encodeTrackerId(id)}`);
    }

    /** POST /projects — a new project (the Projects home's "New project"). A blank body is left out. */
    public createProject(fields: { title: string; body?: string }, idemKey?: string): Promise<{ project: Project }> {
        const body: { title: string; body?: string } = { title: fields.title };
        if (fields.body?.trim()) body.body = fields.body;
        return this.json<{ project: Project }>("/projects", { method: "POST", body, ...idempotencyHeader(idemKey) });
    }

    /** PATCH /projects/:id — rename the project or change its description (409 once closed). */
    public patchProject(
        id: string | number,
        fields: FactsPatch & ProjectLook & { title?: string; body?: string; status?: string },
    ): Promise<{ project: Project }> {
        return this.json<{ project: Project }>(`/projects/${encodeTrackerId(id)}`, { method: "PATCH", body: fields });
    }

    /** POST /projects/:id/close — close the project with a summary; its missions stay as they are. */
    public closeProject(id: string | number, summary: string): Promise<{ project: Project }> {
        return this.json<{ project: Project }>(`/projects/${encodeTrackerId(id)}/close`, {
            method: "POST",
            body: { summary },
        });
    }

    public timelineProject(id: string | number): Promise<TimelineProjectSummary> {
        return this.json<TimelineProjectSummary>(`/timeline/projects/${encodeTrackerId(id)}`);
    }

    public timelineProjectHistory(
        id: string | number,
        before?: string | null,
        limit?: number,
    ): Promise<TimelineProjectHistoryPage> {
        const query = new URLSearchParams();
        if (before) query.set("before", before);
        if (limit !== undefined) query.set("limit", String(limit));
        const params = query.toString();
        const suffix = params ? `?${params}` : "";
        return this.json<TimelineProjectHistoryPage>(`/timeline/projects/${encodeTrackerId(id)}/history${suffix}`);
    }

    /** GET /timeline/weeks — weeks newest first from the current one; `before` a week key to page on. */
    public timelineWeeks(
        before?: string | null,
    ): Promise<{ weeks: TimelineWeekSummary[]; next_before: string | null }> {
        const query = before ? `?before=${encodeURIComponent(before)}` : "";
        return this.json<{ weeks: TimelineWeekSummary[]; next_before: string | null }>(`/timeline/weeks${query}`);
    }

    /** GET /timeline/weeks/:week — one week's story cards and the other projects that moved. */
    public timelineWeek(week: string): Promise<TimelineWeek> {
        return this.json<TimelineWeek>(`/timeline/weeks/${encodeURIComponent(week)}`);
    }

    /** GET /timeline/quiet or /timeline/long — "Went quiet" and "Open a long time": the top rows and a total. */
    public timelineList(kind: "quiet" | "long"): Promise<{ total: number; rows: TimelineListRow[] }> {
        return this.json<{ total: number; rows: TimelineListRow[] }>(`/timeline/${kind}`);
    }

    /** GET /timeline/finished — finished projects, newest first, paged by `before`. */
    public timelineFinished(before?: string | null): Promise<TimelineFinishedPage> {
        const query = before ? `?before=${encodeURIComponent(before)}` : "";
        return this.json<TimelineFinishedPage>(`/timeline/finished${query}`);
    }

    /** POST /projects/:id/merge — every mission of `id` moves to `into`, and `id` closes as merged. */
    public mergeProject(
        id: string | number,
        into: string | number,
        confirmShared?: boolean,
        sharedSeen?: (string | number)[],
    ): Promise<{ project: Project; merged: Project }> {
        return this.json<{ project: Project; merged: Project }>(`/projects/${encodeTrackerId(id)}/merge`, {
            method: "POST",
            body: {
                into,
                ...(confirmShared && { confirm_shared: true }),
                ...(sharedSeen && { shared_seen: sharedSeen }),
            },
        });
    }

    /** GET /projects/:id/feed — the next (older) page of one roll-up kind, from a `next_before` cursor. */
    public projectFeed<Row = unknown>(
        id: string | number,
        kind: ProjectFeedKind,
        before: string,
    ): Promise<ProjectFeedPage<Row>> {
        const query = new URLSearchParams({ kind, before });
        return this.json<ProjectFeedPage<Row>>(`/projects/${encodeTrackerId(id)}/feed?${query.toString()}`);
    }

    /** GET /missions/:id — full detail (mission + milestones newest-first + open items + convos). */
    public mission(id: string | number): Promise<MissionDetail> {
        return this.json<MissionDetail>(`/missions/${encodeTrackerId(id)}`);
    }

    /** GET /conversations/:id/missions — every mission the conversation is or was on, current
     *  first. A row spreads the mission flat beside the link fields; a nested `mission` object is
     *  accepted too, so either journal shape reads the same. */
    public async conversationMissions(convoId: string): Promise<ConversationMissionLink[]> {
        const body = await this.json<{ missions?: unknown }>(`/conversations/${encodeURIComponent(convoId)}/missions`);
        const rows = Array.isArray(body.missions) ? body.missions : [];
        return rows.flatMap((row): ConversationMissionLink[] => {
            if (!row || typeof row !== "object") return [];
            const record = row as Record<string, unknown>;
            const nested = record.mission && typeof record.mission === "object" ? record.mission : {};
            const mission = { ...record, ...nested } as Record<string, unknown>;
            if (typeof mission.id !== "string" || typeof mission.num !== "number") return [];
            const endedAt = typeof record.ended_at === "number" ? record.ended_at : null;
            return [
                {
                    ...(mission as unknown as Mission),
                    current: record.current === true,
                    active: typeof record.active === "boolean" ? record.active : endedAt == null,
                    how: typeof record.how === "string" ? record.how : null,
                    joined_at: typeof record.joined_at === "number" ? record.joined_at : null,
                    ended_at: endedAt,
                },
            ];
        });
    }

    /** GET /items — the filtered/sorted item list (`next_cursor` paginates; server clamps limit ≤500). */
    public items(filter: ItemsFilter = {}): Promise<{ items: TrackerItem[]; next_cursor: string | null }> {
        const query = new URLSearchParams();
        if (filter.convo) query.set("convo", filter.convo);
        if (filter.scope) query.set("scope", filter.scope);
        if (filter.docsShare) query.set("docs_share", "1");
        if (filter.state) query.set("state", filter.state);
        if (filter.kind) query.set("kind", typeof filter.kind === "string" ? filter.kind : filter.kind.join(","));
        if (filter.awaiting) query.set("awaiting", filter.awaiting);
        if (filter.label) query.set("label", filter.label);
        if (filter.sort) query.set("sort", filter.sort);
        if (filter.since !== undefined) query.set("since", String(filter.since));
        if (filter.limit !== undefined) query.set("limit", String(filter.limit));
        if (filter.cursor) query.set("cursor", filter.cursor);
        const suffix = query.toString();
        return this.json<{ items: TrackerItem[]; next_cursor: string | null }>(`/items${suffix ? `?${suffix}` : ""}`);
    }

    /** GET /items/:id — the item plus its comment thread (status rows carry `meta.from`/`meta.to`). */
    public item(id: string | number, signal?: AbortSignal): Promise<{ item: TrackerItem; comments: TrackerComment[] }> {
        return this.json<{ item: TrackerItem; comments: TrackerComment[] }>(`/items/${encodeTrackerId(id)}`, {
            signal,
        });
    }

    /** POST /items — file a new item from the user into a conversation. */
    public createItem(body: TrackerItemCreate, idemKey?: string): Promise<{ item: TrackerItem }> {
        return this.json<{ item: TrackerItem }>("/items", { method: "POST", body, ...idempotencyHeader(idemKey) });
    }

    /** POST /items/:id/rank — move an open task in the ordered list. */
    public rankItem(id: string | number, change: TrackerRankChange): Promise<{ item: TrackerItem }> {
        return this.json<{ item: TrackerItem }>(`/items/${encodeTrackerId(id)}/rank`, { method: "POST", body: change });
    }

    /** PATCH /items/:id — edit title/body/labels/links/awaiting or move the item to a mission. */
    public patchItem(id: string | number, body: ItemPatch): Promise<{ item: TrackerItem }> {
        return this.json<{ item: TrackerItem }>(`/items/${encodeTrackerId(id)}`, { method: "PATCH", body });
    }

    /** POST /items/:id/comments — a user comment flips awaiting→agent and reopens a closed item.
     *  With `action` + `reply_to` it is a tap on one of that comment's buttons. */
    public postItemComment(
        id: string | number,
        body: TrackerCommentWrite,
        idemKey?: string,
        signal?: AbortSignal,
    ): Promise<{ item: TrackerItem; comment: TrackerComment; link?: string; web_link?: string }> {
        return this.json<{ item: TrackerItem; comment: TrackerComment; link?: string; web_link?: string }>(
            `/items/${encodeTrackerId(id)}/comments`,
            {
                method: "POST",
                body,
                signal,
                ...idempotencyHeader(idemKey),
            },
        );
    }

    /** POST /items/:id/close — resolve the item (optional closing note). */
    public closeItem(
        id: string | number,
        body: { resolution: TrackerResolution; comment?: string },
        idemKey?: string,
    ): Promise<{ item: TrackerItem; comment: TrackerComment }> {
        return this.json<{ item: TrackerItem; comment: TrackerComment }>(`/items/${encodeTrackerId(id)}/close`, {
            method: "POST",
            body,
            ...idempotencyHeader(idemKey),
        });
    }

    /** POST /items/:id/reopen — reopen a closed item (optional note). */
    public reopenItem(
        id: string | number,
        body: { comment?: string } = {},
        idemKey?: string,
    ): Promise<{ item: TrackerItem; comment: TrackerComment }> {
        return this.json<{ item: TrackerItem; comment: TrackerComment }>(`/items/${encodeTrackerId(id)}/reopen`, {
            method: "POST",
            body,
            ...idempotencyHeader(idemKey),
        });
    }

    // ── Memories (journal /memories, spec 2026-09-27 memories; Bearer-auth, user-global) ──

    /** GET /memories — every memory, ordered by name (≤200 rows, no paging). */
    public memories(): Promise<{ memories: Memory[] }> {
        return this.json<{ memories: Memory[] }>("/memories");
    }

    /** PUT /memories/:name — upsert by name (201 created / 200 updated; the whole memory). */
    public putMemory(name: string, body: MemoryWrite): Promise<{ memory: Memory }> {
        return this.json<{ memory: Memory }>(`/memories/${encodeURIComponent(name)}`, { method: "PUT", body });
    }

    /** DELETE /memories/:name — the deleted row comes back. */
    public deleteMemory(name: string): Promise<{ memory: Memory }> {
        return this.json<{ memory: Memory }>(`/memories/${encodeURIComponent(name)}`, { method: "DELETE" });
    }

    // ── Notification settings (journal /notify, /coordinator; Bearer-auth, per user) ──

    /**
     * GET /notify — what may notify the user: the synced mode, event switches and per-conversation
     * overrides, plus this device's own level. Unvalidated (notifications.ts parses it); a journal
     * that predates the route answers 404, which throws a JournalApiError.
     */
    public async notifySettings(): Promise<unknown> {
        return this.json<unknown>("/notify");
    }

    public async webPushVapidKey(): Promise<unknown> {
        return this.json<unknown>("/push/web/vapid-key");
    }

    public async registerWebPush(body: Record<string, unknown>): Promise<unknown> {
        return this.json<unknown>("/push/web/register", { method: "POST", body });
    }

    /**
     * PUT /notify — changes any part of the settings: `mode`, `events`, this device's
     * `device_level`, or one conversation's `convo` level or mute (an explicit null clears it).
     * Answers the whole view, as GET does; client tokens only.
     */
    public async updateNotify(body: Record<string, unknown>): Promise<unknown> {
        return this.json<unknown>("/notify", { method: "PUT", body });
    }

    /**
     * GET /coordinator — `{convo_id, consent, transfer_consent, own_box_transfers}`: the user's Coordinator conversation (null for none)
     * and whether the Coordinator may answer chat and spawn asks. Unvalidated.
     */
    public async coordinator(): Promise<unknown> {
        return this.json<unknown>("/coordinator");
    }

    public async coordinatorRequests(
        id: string,
        beforeSeq?: number,
        limit = COORDINATOR_REQUEST_PAGE,
        signal?: AbortSignal,
    ): Promise<CoordinatorRequestSummary[] | undefined> {
        const query = new URLSearchParams({ limit: String(limit) });
        if (beforeSeq !== undefined) query.set("before_seq", String(beforeSeq));
        try {
            const { requests } = await this.json<{ requests: CoordinatorRequestSummary[] }>(
                `/convo/${encodeURIComponent(id)}/requests?${query}`,
                { signal },
            );
            if (!Array.isArray(requests)) throw new Error("Invalid requests response.");
            return requests;
        } catch (error) {
            if (error instanceof JournalApiError && error.status === 404) return undefined;
            throw error;
        }
    }

    public async coordinatorAnswers(
        id: string,
        seq: number,
        signal?: AbortSignal,
    ): Promise<CoordinatorRequestSummary[]> {
        const { answers } = await this.json<{ answers: CoordinatorRequestSummary[] }>(
            `/convo/${encodeURIComponent(id)}/requests/${seq}/answers`,
            { signal },
        );
        if (!Array.isArray(answers)) throw new Error("Invalid answers response.");
        return answers;
    }

    /** GET /approval-keys — `{enabled, journal, keys, requests}`. Unvalidated (parseApprovalKeyLock reads it). */
    public approvalKeys(): Promise<unknown> {
        return this.json<unknown>("/approval-keys");
    }

    /** POST /approvals/nonce — a single-use nonce for one signed statement, good for five minutes. */
    public approvalNonce(signal?: AbortSignal): Promise<{ nonce: string; expires_at: number }> {
        return this.json<{ nonce: string; expires_at: number }>("/approvals/nonce", { method: "POST", signal });
    }

    /**
     * POST /approval-keys/requests with `kind: 'passkey'` — asks for a passkey made in this browser
     * to be enrolled. An approval key on a phone or Mac has to approve the request.
     */
    public requestPasskey(body: {
        public_key: string;
        name: string;
        credential_id: string;
        rp_id: string;
        origin: string;
        synced: boolean;
    }): Promise<{ id: string }> {
        return this.json<{ id: string }>("/approval-keys/requests", {
            method: "POST",
            body: { ...body, kind: "passkey" },
        });
    }

    /**
     * POST /approval-keys/attach — the passkey's own proof that it is here, after a new sign-in.
     * The journal answers with an `attach_request` when a phone or Mac must approve the move first.
     */
    public attachApprovalKey(approval: object): Promise<{ attach_request?: { id?: string } }> {
        return this.json<{ attach_request?: { id?: string } }>("/approval-keys/attach", {
            method: "POST",
            body: { approval },
        });
    }

    /** POST /approval-keys/:key_id/revoke — removes a key, with a signed approval. */
    public revokeApprovalKey(keyId: string, approval: object): Promise<unknown> {
        return this.json<unknown>(`/approval-keys/${encodeURIComponent(keyId)}/revoke`, {
            method: "POST",
            body: { approval },
        });
    }

    /** PUT /coordinator {consent} — the Coordinator consent-approval switch. Unvalidated `{convo_id, consent}`. */
    public async putCoordinatorConsent(consent: boolean, signal?: AbortSignal): Promise<unknown> {
        return this.json<unknown>("/coordinator", { method: "PUT", body: { consent }, signal });
    }

    /**
     * PUT /coordinator {transfer_consent} — the switch for the Coordinator approving file transfers.
     * A separate request from `consent`: the journal refuses a PUT that changes two things at once
     * when the account has an approval key. Unvalidated `{convo_id, consent, transfer_consent}`.
     */
    public async putCoordinatorTransferConsent(transferConsent: boolean, signal?: AbortSignal): Promise<unknown> {
        return this.json<unknown>("/coordinator", {
            method: "PUT",
            body: { transfer_consent: transferConsent },
            signal,
        });
    }

    /**
     * PUT /coordinator {own_box_transfers} — the switch for the Coordinator approving file transfers
     * among the user's own boxes, its own sends included. A request of its own, like the others.
     */
    public async putCoordinatorOwnBoxTransfers(ownBoxTransfers: boolean): Promise<unknown> {
        return this.json<unknown>("/coordinator", { method: "PUT", body: { own_box_transfers: ownBoxTransfers } });
    }

    /**
     * PUT /coordinator {convo_id} — make a conversation the Coordinator, or clear it with null.
     * 404 for a conversation the user does not own. Unvalidated `{convo_id, consent}`.
     */
    public async putCoordinator(convoId: string | null): Promise<unknown> {
        return this.json<unknown>("/coordinator", { method: "PUT", body: { convo_id: convoId } });
    }

    /**
     * GET /usage/history?weeks=N — each account's weekly meters: the allowance left unused when
     * each recent week reset, and the week in progress. Unvalidated (boxes/history.ts parses it);
     * 404 on a journal without it.
     */
    public usageHistory(weeks: number): Promise<unknown> {
        return this.json<unknown>(`/usage/history?weeks=${encodeURIComponent(String(weeks))}&daily=1`);
    }

    /** GET /usage/tokens; `days` widens the detailed per-account rows (journals without it ignore it). */
    public usageTokens(days?: number): Promise<unknown> {
        return this.json<unknown>(days ? `/usage/tokens?days=${encodeURIComponent(String(days))}` : "/usage/tokens");
    }

    // ── Coordinator routines (journal /routines; 404 on the collection = a journal without them) ──

    /** GET /routines — `{routines}` by name. Unvalidated (routines.ts parses it). */
    public routines(): Promise<unknown> {
        return this.json<unknown>("/routines");
    }

    /** POST /routines — 201 `{routine}`; 409 `{blocked_by: 'name' | 'cap'}`, 400 for a bad field. */
    public createRoutine(body: Record<string, unknown>): Promise<unknown> {
        return this.json<unknown>("/routines", { method: "POST", body });
    }

    /** PATCH /routines/:key — any subset of the fields (never `name`); 200 `{routine}`. */
    public patchRoutine(key: string, body: Record<string, unknown>): Promise<unknown> {
        return this.json<unknown>(`/routines/${encodeURIComponent(key)}`, { method: "PATCH", body });
    }

    /** DELETE /routines/:key — 200 `{ok: true}`; 404 when it is already gone. */
    public deleteRoutine(key: string): Promise<unknown> {
        return this.json<unknown>(`/routines/${encodeURIComponent(key)}`, { method: "DELETE", body: {} });
    }

    /** POST /routines/:key/run — 202 `{accepted: true}` or `{delivered: false, reason}`. */
    public runRoutine(key: string): Promise<unknown> {
        return this.json<unknown>(`/routines/${encodeURIComponent(key)}/run`, { method: "POST", body: {} });
    }

    // ── New-chat defaults (journal /defaults; Bearer-auth, per user) ──

    /** GET /defaults — the user's default model and effort for new chats (null = box default). */
    public async defaults(): Promise<UserDefaults> {
        return this.userDefaults(await this.json<unknown>("/defaults"));
    }

    /**
     * PUT /defaults — change any subset of the defaults; a key left out is untouched and null
     * clears it. 400 `bad_model` / `bad_effort` throw a JournalApiError. Resolves to the full new state.
     */
    public async putDefaults(body: Partial<UserDefaults>): Promise<UserDefaults> {
        return this.userDefaults(await this.json<unknown>("/defaults", { method: "PUT", body }));
    }

    private userDefaults(raw: unknown): UserDefaults {
        const defaults = parseUserDefaults(raw);
        if (!defaults) throw new JournalApiError("The journal server returned malformed defaults.", 200);
        return defaults;
    }

    /**
     * PUT /devices/:id/defaults — change any subset of one agent box's defaults; a key left out is
     * untouched and null clears it (changing the agent without a model clears the model). 400
     * `bad_agent` / `bad_model` / `bad_effort` / `not_agent_device` and 404 (also a journal without
     * per-box defaults) throw a JournalApiError. Resolves to the box's full new state.
     */
    public async putBoxDefaults(
        deviceId: number,
        body: BoxDefaultsPatch,
    ): Promise<Required<BoxDefaultsPatch> & { device_id: number }> {
        const raw = await this.json<unknown>(`/devices/${encodeURIComponent(String(deviceId))}/defaults`, {
            method: "PUT",
            body,
        });
        const state = parseBoxDefaultsState(raw);
        if (!state) throw new JournalApiError("The journal server returned malformed box defaults.", 200);
        return state;
    }

    // ── Device admin (Settings → Devices; client tokens only, 404 = not yours or gone) ──

    /** POST /devices/:id/rename — the journal trims and sanitises the name and caps it at 40. */
    public async renameDevice(deviceId: number, name: string): Promise<void> {
        await this.json<unknown>(`/devices/${encodeURIComponent(String(deviceId))}/rename`, {
            method: "POST",
            body: { name },
        });
    }

    /** POST /devices/:id/tag — set the tag character, or clear it back to automatic with null. */
    public async setDeviceTag(deviceId: number, tagChar: string | null): Promise<void> {
        await this.json<unknown>(`/devices/${encodeURIComponent(String(deviceId))}/tag`, {
            method: "POST",
            body: { tag_char: tagChar },
        });
    }

    public async setBoxAvatar(deviceId: number, avatar: string | null): Promise<void> {
        await this.json<unknown>(`/devices/${encodeURIComponent(String(deviceId))}/avatar`, {
            method: "PUT",
            body: { avatar },
        });
    }

    /** POST /devices/:id/revoke — immediate and permanent; revoking this device signs it out. */
    public async revokeDevice(deviceId: number): Promise<void> {
        await this.json<unknown>(`/devices/${encodeURIComponent(String(deviceId))}/revoke`, {
            method: "POST",
            body: {},
        });
    }

    /** POST /pair/preview — who is asking to pair with a box's code. 404: unknown, expired or used. */
    public async pairPreview(pairCode: string): Promise<PairPreview> {
        const raw = await this.json<Record<string, unknown>>("/pair/preview", {
            method: "POST",
            body: { pair_code: pairCode },
        });
        if (typeof raw?.requester_ip !== "string" || typeof raw.expires_in !== "number") {
            throw new JournalApiError("The journal server returned a malformed pair preview.", 200);
        }
        return { requester_ip: raw.requester_ip, expires_in: raw.expires_in };
    }

    /** POST /pair/approve — bind the box's code to this user; 409 when already approved. */
    public async pairApprove(pairCode: string, agentName: string, tagChar: string | null): Promise<void> {
        await this.json<unknown>("/pair/approve", {
            method: "POST",
            body: { pair_code: pairCode, agent_name: agentName, ...(tagChar ? { tag_char: tagChar } : {}) },
        });
    }

    /** POST /link/start — mint (or replace) this device's sign-in code for a second device. */
    public async linkStart(): Promise<LinkStart> {
        const raw = await this.json<Record<string, unknown>>("/link/start", { method: "POST", body: {} });
        if (typeof raw?.link_code !== "string" || typeof raw.expires_in !== "number") {
            throw new JournalApiError("The journal server returned a malformed link code.", 200);
        }
        return { link_code: raw.link_code, expires_in: raw.expires_in };
    }

    /** POST /link/status — 404 when this device has no live code (expired or resolved). */
    public async linkStatus(): Promise<LinkStatus> {
        const raw = await this.json<Record<string, unknown>>("/link/status", { method: "POST", body: {} });
        const expiresIn = typeof raw?.expires_in === "number" ? raw.expires_in : 0;
        if (raw?.status === "waiting") return { status: "waiting", expires_in: expiresIn };
        if (raw?.status === "claimed" && typeof raw.device_name === "string" && typeof raw.requester_ip === "string") {
            return {
                status: "claimed",
                device_name: raw.device_name,
                requester_ip: raw.requester_ip,
                expires_in: expiresIn,
            };
        }
        throw new JournalApiError("The journal server returned a malformed link status.", 200);
    }

    /** POST /link/approve — 409: nothing claimed yet or already resolved; 404: expired. */
    public async linkApprove(linkCode: string): Promise<void> {
        await this.json<unknown>("/link/approve", { method: "POST", body: { link_code: linkCode } });
    }

    /** POST /link/deny — 404: expired. */
    public async linkDeny(linkCode: string): Promise<void> {
        await this.json<unknown>("/link/deny", { method: "POST", body: { link_code: linkCode } });
    }

    // ── Pinned desk chats (journal /pins; every route answers with the whole list) ──

    /** GET /pins — `{pins, limit}`; 404 on a journal without pins. */
    public pins(): Promise<unknown> {
        return this.json<unknown>("/pins");
    }

    /** PUT /pins — reorder; `order` names every pin exactly once. */
    public reorderPins(order: string[]): Promise<unknown> {
        return this.json<unknown>("/pins", { method: "PUT", body: { order } });
    }

    /** PUT /pins/:convo_id — create (label required) or edit. 409 `{detail:'pin_limit', limit}` when full. */
    public putPin(convoId: string, body: { label?: string; emoji?: string }): Promise<unknown> {
        return this.json<unknown>(`/pins/${encodeURIComponent(convoId)}`, { method: "PUT", body });
    }

    /** DELETE /pins/:convo_id — unpin; 404 when not pinned. */
    public deletePin(convoId: string): Promise<unknown> {
        return this.json<unknown>(`/pins/${encodeURIComponent(convoId)}`, { method: "DELETE" });
    }

    /** POST /pins/:convo_id/move — repoint the pin at another conversation; 409 'already_pinned'. */
    public movePin(convoId: string, toConvoId: string): Promise<unknown> {
        return this.json<unknown>(`/pins/${encodeURIComponent(convoId)}/move`, {
            method: "POST",
            body: { to_convo_id: toConvoId },
        });
    }

    /** POST /pins/:convo_id/dismiss — stop offering this successor. */
    public dismissPinSuccessor(convoId: string, successorId: string): Promise<unknown> {
        return this.json<unknown>(`/pins/${encodeURIComponent(convoId)}/dismiss`, {
            method: "POST",
            body: { successor_id: successorId },
        });
    }

    /** GET /labels — the user's own chat names and icons changed since a version. */
    public labels(since: number): Promise<{ changes: unknown[]; at: number }> {
        return this.json(`/labels?since=${since}`);
    }

    /** PUT /labels/:convo_id — the user's own name or icon for a chat; "" clears a part. */
    public putLabel(convoId: string, body: Partial<ChatLabel>): Promise<ChatLabel> {
        return this.json<ChatLabel>(`/labels/${encodeURIComponent(convoId)}`, { method: "PUT", body });
    }

    // ── User settings (journal /settings; 404 on a journal without them) ──

    /** GET /settings — the user's journal settings. */
    public settings(): Promise<Partial<Record<keyof UserSettings, unknown>>> {
        return this.json("/settings");
    }

    /** PATCH /settings — change any subset; the whole settings object comes back. */
    public patchSettings(
        body: Partial<UserSettings> & { people_chat?: PeopleChatMix },
        signal?: AbortSignal,
    ): Promise<Partial<Record<keyof UserSettings, unknown>>> {
        return this.json("/settings", {
            method: "PATCH",
            body,
            signal,
        });
    }

    /** POST /archive (archive or unarchive) or /unread-marks (mark unread or not) for up to 500 of
     *  the user's conversations. */
    public setSynced(name: SyncedSetName, convoIds: string[], on: boolean): Promise<{ changes?: unknown }> {
        const archive = name === "archive";
        return this.json<{ changes?: unknown }>(archive ? "/archive" : "/unread-marks", {
            method: "POST",
            body: { convo_ids: convoIds, [archive ? "archived" : "unread"]: on },
        });
    }

    // ── Coordinator briefings (journal /briefings, spec 2026-10-04 latest briefing) ──

    /** GET /briefings/latest — the latest briefing and refresh state; 404 on a journal without them. */
    public latestBriefing(): Promise<BriefingLatest> {
        return this.json<BriefingLatest>("/briefings/latest");
    }

    /**
     * POST /briefings/refresh — ask the Coordinator for a new briefing. 202 with the
     * GET /briefings/latest shape; 429 `{error:'rate_limited', retry_at}`, 409
     * `{blocked_by:'no_coordinator'}`, 503 `{error:'busy'}` throw a JournalApiError carrying the body.
     */
    public refreshBriefing(): Promise<BriefingLatest> {
        return this.json<BriefingLatest>("/briefings/refresh", { method: "POST" });
    }

    /** PATCH /missions/:id — edit the mission title/body, or move it to another project. */
    public patchMission(
        id: string | number,
        body: FactsPatch & {
            title?: string;
            body?: string;
            project?: string | number;
            kept_out?: boolean;
            shared_seen?: (string | number)[];
        },
        idemKey?: string,
    ): Promise<{ mission: Mission }> {
        return this.json<{ mission: Mission }>(`/missions/${encodeTrackerId(id)}`, {
            method: "PATCH",
            body,
            ...idempotencyHeader(idemKey),
        });
    }

    /** POST /missions/:id/close — close the mission with a summary (client CAN force over open items). */
    public closeMission(
        id: string | number,
        body: { summary: string },
        idemKey?: string,
    ): Promise<{ mission: Mission }> {
        return this.json<{ mission: Mission }>(`/missions/${encodeTrackerId(id)}/close`, {
            method: "POST",
            body,
            ...idempotencyHeader(idemKey),
        });
    }

    public messages(
        conversationId: string,
        beforeSeq?: number,
        limit = 80,
        signal?: AbortSignal,
    ): Promise<MessagesResponse> {
        const query = new URLSearchParams({ limit: String(limit) });
        if (beforeSeq !== undefined) query.set("before_seq", String(beforeSeq));
        return this.json<MessagesResponse>(
            `/convo/${encodeURIComponent(conversationId)}/messages?${query.toString()}`,
            { signal },
        );
    }

    /**
     * Full-text search over the signed-in user's message content (`GET /search`). The server
     * caps `limit` at 50 and rejects an empty or over-256-char query with 400; the caller
     * (client.searchMessages) gates on a trimmed non-empty query and treats a throw as no hits.
     */
    public search(query: string, limit = 20, signal?: AbortSignal): Promise<SearchResponse> {
        const params = new URLSearchParams({ q: query, limit: String(limit) });
        return this.json<SearchResponse>(`/search?${params.toString()}`, { signal });
    }

    /**
     * Search everything (`GET /search/all`): missions, items, memories and projects, best match
     * first, plus the conversations whose messages match. Same query rules as `search`.
     */
    public searchAll(query: string, limit = 30, signal?: AbortSignal): Promise<GlobalSearchResponse> {
        const params = new URLSearchParams({ q: query, limit: String(limit) });
        return this.json<GlobalSearchResponse>(`/search/all?${params.toString()}`, { signal });
    }

    /**
     * Find in chat: every message in one conversation matching `query`, newest first
     * (`GET /search?mode=recent&convo_id=…`). Hits carry only convo_id/seq/ts/sender. A journal
     * scoped to one conversation returns up to 500; one that predates the mode ignores it and
     * answers its ranked list (up to 50, best match first), so callers order by seq themselves.
     */
    public searchConversation(
        conversationId: string,
        query: string,
        limit = 500,
        signal?: AbortSignal,
    ): Promise<{ hits?: unknown }> {
        const params = new URLSearchParams({
            q: query,
            limit: String(limit),
            mode: "recent",
            convo_id: conversationId,
        });
        return this.json<{ hits?: unknown }>(`/search?${params.toString()}`, { signal });
    }

    /**
     * GET /lookup — which of `user`'s tracker rows carries number `num` (item, mission, milestone
     * or project). 404 when there is none, or the caller may not see it.
     */
    public lookup(user: string, num: number, signal?: AbortSignal): Promise<NumberLookup> {
        const params = new URLSearchParams({ user, num: String(num) });
        return this.json<NumberLookup>(`/lookup?${params.toString()}`, { signal });
    }

    public async media(mediaId: string, preview = false, signal?: AbortSignal): Promise<Blob> {
        // encodeURIComponent leaves "." and ".." intact, and as a whole path segment those would
        // resolve to a different journal path than /media/<id>. No real media id looks like that.
        if (mediaId === "" || mediaId === "." || mediaId === "..") throw new JournalApiError("Media not found", 404);
        const response = await this.request(`/media/${encodeURIComponent(mediaId)}${preview ? "/preview" : ""}`, {
            signal,
        });
        return new Blob([response.body], { type: inertMediaType(response.headers.get("content-type")) });
    }

    /**
     * GET /media/<id>/transcript — where the journal is with a voice note's words, transcribed at
     * upload: `{status: none|pending|done|failed, transcript?}`. `waitSeconds` long-polls while it is
     * still transcribing (the journal caps it at 30).
     */
    public mediaTranscript(
        mediaId: string,
        waitSeconds: number,
        signal?: AbortSignal,
    ): Promise<MediaTranscriptResponse> {
        if (mediaId === "" || mediaId === "." || mediaId === "..") {
            return Promise.reject(new JournalApiError("Media not found", 404));
        }
        const wait = Math.max(0, Math.min(30, Math.floor(waitSeconds)));
        return this.json<MediaTranscriptResponse>(`/media/${encodeURIComponent(mediaId)}/transcript?wait=${wait}`, {
            signal,
        });
    }

    public async uploadMedia(
        bytes: ArrayBuffer,
        contentType: string,
        signal?: AbortSignal,
        /** Uploaded fraction (0…1) as the bytes leave. Only reported where the browser can see
         *  upload progress; without it the upload still completes, just silently. */
        onProgress?: (fraction: number) => void,
    ): Promise<UploadMediaResponse> {
        const response = await this.request("/media", {
            method: "POST",
            rawBody: bytes,
            contentType,
            signal,
            onUploadProgress: onProgress,
        });
        const text = new TextDecoder().decode(response.body);
        let parsed: unknown;
        try {
            parsed = JSON.parse(text) as unknown;
        } catch {
            throw new JournalApiError("The journal server returned malformed JSON.", response.status);
        }
        if (
            typeof parsed !== "object" ||
            parsed === null ||
            Array.isArray(parsed) ||
            !("media_id" in parsed) ||
            typeof parsed.media_id !== "string" ||
            parsed.media_id.trim() === "" ||
            !("size" in parsed) ||
            typeof parsed.size !== "number" ||
            !Number.isFinite(parsed.size) ||
            !("content_type" in parsed) ||
            typeof parsed.content_type !== "string"
        ) {
            throw new JournalApiError("The journal server returned a malformed media response.", response.status);
        }
        return {
            media_id: parsed.media_id,
            size: parsed.size,
            content_type: parsed.content_type,
        };
    }

    /** Authenticated JSON transport for endpoints implemented in deferred screens. */
    public async json<T>(
        path: string,
        options: {
            method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
            body?: object;
            authenticated?: boolean;
            signal?: AbortSignal;
            cache?: RequestCache;
            headers?: Record<string, string>;
        } = {},
    ): Promise<T> {
        const response = await this.request(path, options);
        const text = new TextDecoder().decode(response.body);
        try {
            return JSON.parse(text) as T;
        } catch {
            throw new JournalApiError("The journal server returned malformed JSON.", response.status);
        }
    }

    /** Raw authenticated transport for deferred clients needing response headers
     * or a successful empty response. JSON endpoints normally use json(). */
    public async request(
        path: string,
        options: {
            method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
            body?: object;
            authenticated?: boolean;
            rawBody?: ArrayBuffer;
            contentType?: string;
            signal?: AbortSignal;
            headers?: Record<string, string>;
            cache?: RequestCache;
            onUploadProgress?: (fraction: number) => void;
        } = {},
    ): Promise<{ status: number; headers: Headers; body: ArrayBuffer }> {
        const method = options.method ?? "GET";
        const authenticated = options.authenticated ?? true;
        if (authenticated && !this.token) throw new JournalApiError("Not signed in.", 401, "unauthenticated");

        const jsonBody = options.rawBody === undefined && options.body ? JSON.stringify(options.body) : undefined;
        const body = options.rawBody ?? jsonBody;
        const zone = authenticated && deviceTimeZone();
        const extraHeaders = authenticated
            ? { ...ITEM_KINDS_HEADER, ...(zone && { "X-Matron-Time-Zone": zone }), ...options.headers }
            : options.headers;
        const electron = electronBridge();
        if (electron && options.rawBody !== undefined) {
            throw new JournalApiError(
                "Attachments aren't supported in the desktop build yet.",
                0,
                "electron_binary_unsupported",
            );
        }
        let status: number;
        let headers: Headers;
        let responseBody: ArrayBuffer;

        if (electron) {
            const response = await electron.journalRequest({
                serverUrl: this.serverUrl,
                path,
                method,
                token: authenticated ? this.token : undefined,
                body: jsonBody,
                headers: extraHeaders,
            });
            status = response.status;
            headers = new Headers(response.headers);
            responseBody = response.body;
        } else {
            const requestHeaders: Record<string, string> = {
                ...(options.rawBody !== undefined
                    ? options.contentType
                        ? { "Content-Type": options.contentType }
                        : {}
                    : jsonBody
                      ? { "Content-Type": "application/json" }
                      : {}),
                ...(authenticated ? { Authorization: `Bearer ${this.token}` } : {}),
                ...(extraHeaders ?? {}),
            };
            let response: Response;
            try {
                // fetch() cannot report upload progress, so a binary body whose caller wants it goes
                // over XMLHttpRequest instead; everything after the response is shared.
                response =
                    options.rawBody !== undefined && options.onUploadProgress && typeof XMLHttpRequest === "function"
                        ? await xhrRequest(endpointUrl(this.serverUrl, path), {
                              method,
                              headers: requestHeaders,
                              body: options.rawBody,
                              signal: options.signal,
                              onUploadProgress: options.onUploadProgress,
                          })
                        : await fetch(endpointUrl(this.serverUrl, path), {
                              method,
                              headers: requestHeaders,
                              ...(options.cache && { cache: options.cache }),
                              body,
                              signal: options.signal,
                          });
            } catch (error) {
                throw new JournalApiError(
                    error instanceof Error ? error.message : "Could not reach the journal server.",
                    0,
                );
            }
            status = response.status;
            headers = response.headers;
            responseBody = await response.arrayBuffer();
        }

        if (status < 200 || status >= 300) {
            let parsed: { error?: string; retry_after?: number } = {};
            try {
                const decoded: unknown = JSON.parse(new TextDecoder().decode(responseBody));
                if (typeof decoded === "object" && decoded !== null && !Array.isArray(decoded)) {
                    parsed = decoded as typeof parsed;
                }
            } catch {
                // Use the status-only fallback below.
            }
            throw new JournalApiError(
                messageForCode(parsed.error, status),
                status,
                parsed.error,
                parsed.retry_after,
                parsed as Record<string, unknown>,
            );
        }
        return { status, headers, body: responseBody };
    }
}
