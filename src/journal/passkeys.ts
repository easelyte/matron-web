/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Browser passkeys as approval keys: the parts that hold no client state. A passkey is a WebAuthn
// credential (ES256) that an approval key on a phone or Mac has approved for this account. It signs
// one thing from a browser: a tap on a question that needs the approval key, where the journal
// itself checks the tap. This file builds the statements, talks to the authenticator and reads the
// journal's answer about the account's keys.

import type { Session, TrackerComment, TrackerItem } from "./types";

// ── Encodings ────────────────────────────────────────────────────────────────────────────────

export function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let binary = "";
    for (const byte of view) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
    const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
}

function toHex(bytes: Uint8Array): string {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
    const copy = new Uint8Array(new ArrayBuffer(bytes.length));
    copy.set(bytes);
    return new Uint8Array(await crypto.subtle.digest("SHA-256", copy));
}

export async function sha256HexOfText(text: string): Promise<string> {
    return toHex(await sha256(new TextEncoder().encode(text)));
}

/**
 * RFC 8785 canonical JSON for the values a statement holds: strings, integers, null and objects of
 * those. Keys sort by UTF-16 code units (the default string order) and strings and integers are
 * written as JSON.stringify writes them, which is what the journal serialises back and compares.
 */
export function canonicalJson(value: unknown): string {
    if (value === null || typeof value === "string") return JSON.stringify(value);
    if (typeof value === "number") {
        if (!Number.isSafeInteger(value)) throw new Error("A statement holds only integers.");
        return JSON.stringify(value);
    }
    if (typeof value === "object" && !Array.isArray(value)) {
        const entries = Object.keys(value as object)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
        return `{${entries.join(",")}}`;
    }
    throw new Error("A statement holds only strings, integers, null and objects.");
}

// ── The attestation a browser hands back when it makes a credential ──────────────────────────

// Just enough CBOR for an attestation object and a COSE key: integers, byte and text strings,
// arrays and maps of definite length. Anything else is refused.
function readCbor(bytes: Uint8Array, start: number): { value: unknown; end: number } {
    if (start >= bytes.length) throw new Error("Truncated CBOR.");
    const major = bytes[start] >> 5;
    const info = bytes[start] & 0x1f;
    let offset = start + 1;
    let length: number;
    if (info < 24) length = info;
    else if (info === 24) length = bytes[offset++];
    else if (info === 25) {
        length = (bytes[offset] << 8) | bytes[offset + 1];
        offset += 2;
    } else if (info === 26) {
        length = bytes[offset] * 0x1000000 + ((bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]);
        offset += 4;
    } else throw new Error("Unsupported CBOR length.");
    if (offset > bytes.length || Number.isNaN(length)) throw new Error("Truncated CBOR.");
    switch (major) {
        case 0:
            return { value: length, end: offset };
        case 1:
            return { value: -1 - length, end: offset };
        case 2:
        case 3: {
            const end = offset + length;
            if (end > bytes.length) throw new Error("Truncated CBOR.");
            const slice = bytes.slice(offset, end);
            return { value: major === 2 ? slice : new TextDecoder().decode(slice), end };
        }
        case 4: {
            const list: unknown[] = [];
            for (let i = 0; i < length; i += 1) {
                const item = readCbor(bytes, offset);
                list.push(item.value);
                offset = item.end;
            }
            return { value: list, end: offset };
        }
        case 5: {
            const map = new Map<unknown, unknown>();
            for (let i = 0; i < length; i += 1) {
                const key = readCbor(bytes, offset);
                const entry = readCbor(bytes, key.end);
                map.set(key.value, entry.value);
                offset = entry.end;
            }
            return { value: map, end: offset };
        }
        default:
            throw new Error("Unsupported CBOR type.");
    }
}

/** What the journal needs to know about a credential that was just made. */
export interface NewCredential {
    /** The 65-byte uncompressed P-256 point, `0x04 ‖ X ‖ Y`. */
    publicKey: Uint8Array;
    credentialId: Uint8Array;
    /** The authenticator's backup-eligible flag: the credential can be synced to a cloud account. */
    backupEligible: boolean;
}

/**
 * Reads the public key, credential id and backup-eligible flag out of an attestation object
 * (`AuthenticatorAttestationResponse.attestationObject`). Throws for anything but an ES256 key.
 */
export function parseAttestationObject(attestationObject: Uint8Array): NewCredential {
    const top = readCbor(attestationObject, 0).value;
    const authData = top instanceof Map ? top.get("authData") : undefined;
    if (!(authData instanceof Uint8Array) || authData.length < 55) throw new Error("No authenticator data.");
    const flags = authData[32];
    if ((flags & 0x40) === 0) throw new Error("The authenticator sent no credential.");
    const idLength = (authData[53] << 8) | authData[54];
    const idEnd = 55 + idLength;
    if (idLength === 0 || idEnd > authData.length) throw new Error("Bad credential id.");
    const credentialId = authData.slice(55, idEnd);
    const cose = readCbor(authData, idEnd).value;
    if (!(cose instanceof Map)) throw new Error("No public key.");
    const x = cose.get(-2);
    const y = cose.get(-3);
    // kty 2 (EC2), alg -7 (ES256), crv 1 (P-256).
    if (cose.get(1) !== 2 || cose.get(3) !== -7 || cose.get(-1) !== 1) throw new Error("Not an ES256 key.");
    if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) {
        throw new Error("Not an ES256 key.");
    }
    const publicKey = new Uint8Array(65);
    publicKey[0] = 0x04;
    publicKey.set(x, 1);
    publicKey.set(y, 33);
    return { publicKey, credentialId, backupEligible: (flags & 0x08) !== 0 };
}

/** A key's id: the lowercase hex SHA-256 of its 65-byte point. Its first 8 characters are the fingerprint. */
export async function keyIdOf(publicKey: Uint8Array): Promise<string> {
    return toHex(await sha256(publicKey));
}

export function fingerprintOf(keyId: string): string {
    return keyId.slice(0, 8);
}

// ── Statements ───────────────────────────────────────────────────────────────────────────────

interface StatementBase {
    journal: string;
    user: string;
    keyId: string;
    nonce: string;
    signedAt: number;
}

/** The canonical string of an `account` statement. */
export function accountStatement(base: StatementBase, subject: Record<string, string>): string {
    return canonicalJson({
        v: 1,
        type: "account",
        journal: base.journal,
        user: base.user,
        key_id: base.keyId,
        nonce: base.nonce,
        signed_at: base.signedAt,
        subject,
    });
}

/** The question a tap answers: the item's own buttons, or one follow-up comment's. */
export interface TapTarget {
    item: Pick<TrackerItem, "id" | "num" | "title" | "body" | "step_up" | "subject" | "consent">;
    /** The comment whose button was tapped; null for the item's own buttons. */
    comment: Pick<TrackerComment, "id" | "body" | "step_up" | "subject"> | null;
    /** The button's label, as the tap sends it. */
    label: string;
}

/** As much of a question as decides whether a passkey may answer it. */
export interface GateTarget {
    item: Pick<TrackerItem, "id" | "step_up" | "subject" | "consent">;
    comment: Pick<TrackerComment, "step_up" | "subject"> | null;
}

/**
 * The subject a tap is signed over: the answered comment's own when that comment is marked,
 * otherwise the item's, and `{}` when none was given.
 */
export function tapSubject(target: GateTarget): Record<string, string> {
    const subject = target.comment?.step_up === true ? target.comment.subject : target.item.subject;
    return subject && typeof subject === "object" ? subject : {};
}

/**
 * The hash of the words the user was shown: the item's title and body for its own buttons, the
 * comment's body for a follow-up question. It is taken over the text this app is showing, never
 * re-read, so a question that changed since is refused by the journal instead of signed unread.
 */
export function promptDigest(target: Pick<TapTarget, "item" | "comment">): Promise<string> {
    const words = target.comment
        ? { body: target.comment.body ?? "" }
        : { body: target.item.body ?? "", title: target.item.title };
    return sha256HexOfText(canonicalJson(words));
}

/** The canonical string of an `item_tap` statement. */
export async function tapStatement(base: StatementBase, target: TapTarget): Promise<string> {
    return canonicalJson({
        v: 1,
        type: "item_tap",
        journal: base.journal,
        user: base.user,
        key_id: base.keyId,
        nonce: base.nonce,
        signed_at: base.signedAt,
        subject: tapSubject(target),
        item: { id: target.item.id, num: target.item.num, reply_to: target.comment ? target.comment.id : null },
        action: target.label.trim(),
        prompt_digest: await promptDigest(target),
    });
}

/**
 * Whether a tap that needs the approval key is one a passkey is allowed to sign. Never a consent
 * request (those take a `consent` statement, which a passkey cannot sign) and never a tap that
 * shows a secret: only the box checks that one, and a browser page is no place for the secret.
 * The journal can still refuse a tap this allows (a box that checks approvals itself).
 */
export function passkeyMaySign(target: GateTarget): boolean {
    if (target.item.consent) return false;
    if (target.item.step_up !== true && target.comment?.step_up !== true) return false;
    return tapSubject(target).op !== "view_secret";
}

/** The signed approval a passkey sends: the statement, the DER signature and the WebAuthn data. */
export interface PasskeyApproval {
    statement: string;
    signature: string;
    webauthn: { authenticator_data: string; client_data_json: string };
}

// ── The authenticator ────────────────────────────────────────────────────────────────────────

/** Whether this browser can make and use a passkey at all (not in the desktop shell, not over plain http). */
export function passkeysAvailable(): boolean {
    return (
        typeof window !== "undefined" &&
        window.isSecureContext !== false &&
        typeof window.PublicKeyCredential === "function" &&
        typeof navigator.credentials?.create === "function" &&
        typeof navigator.credentials?.get === "function" &&
        !(window as Window & { electron?: unknown }).electron
    );
}

/** Thrown when the user closed the browser's passkey prompt, or it timed out. */
export class PasskeyCancelled extends Error {
    public constructor() {
        super("The passkey prompt was closed.");
    }
}

/** Runs a prompt that waits for the person, not the network, outside a send's time limit. */
export type OffClock = <T>(prompt: () => Promise<T>) => Promise<T>;

function cancelled(error: unknown): boolean {
    return error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "AbortError");
}

const PROMPT_TIMEOUT_MS = 120_000;

/**
 * Asks the browser to make a passkey for this page: ES256 only, user verification required, no
 * attestation, and a relying-party id that is exactly this page's host, so no sibling site can ask
 * for it. The user handle is random: a second browser that shares a synced authenticator gets its
 * own credential instead of replacing the first one's.
 */
export async function createPasskey(username: string, exclude: readonly string[] = []): Promise<NewCredential> {
    let credential: Credential | null;
    try {
        credential = await navigator.credentials.create({
            publicKey: {
                rp: { id: window.location.hostname, name: "Matron" },
                user: { id: crypto.getRandomValues(new Uint8Array(16)), name: username, displayName: username },
                challenge: crypto.getRandomValues(new Uint8Array(32)),
                pubKeyCredParams: [{ type: "public-key", alg: -7 }],
                authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
                attestation: "none",
                timeout: PROMPT_TIMEOUT_MS,
                // The account's passkeys for this site: an authenticator that holds one is not given another.
                excludeCredentials: exclude.map((id) => ({ type: "public-key" as const, id: fromBase64Url(id) })),
            },
        });
    } catch (error) {
        if (cancelled(error)) throw new PasskeyCancelled();
        throw error;
    }
    const response = (credential as PublicKeyCredential | null)?.response as
        AuthenticatorAttestationResponse | undefined;
    if (!response?.attestationObject) throw new Error("The browser returned no passkey.");
    return parseAttestationObject(new Uint8Array(response.attestationObject));
}

/**
 * Signs `statement` with the passkey: the WebAuthn challenge is the SHA-256 of the statement
 * string, so the authenticator's signature covers the nonce and everything else in it. Only the
 * named credential may answer, and only with user verification.
 */
export async function signWithPasskey(
    credentialId: string,
    statement: string,
    signal?: AbortSignal,
): Promise<PasskeyApproval> {
    const challenge = await sha256(new TextEncoder().encode(statement));
    signal?.throwIfAborted();
    let credential: Credential | null;
    try {
        credential = await navigator.credentials.get({
            signal,
            publicKey: {
                rpId: window.location.hostname,
                challenge,
                allowCredentials: [{ type: "public-key", id: fromBase64Url(credentialId) }],
                userVerification: "required",
                timeout: PROMPT_TIMEOUT_MS,
            },
        });
    } catch (error) {
        if (cancelled(error)) throw new PasskeyCancelled();
        throw error;
    }
    const response = (credential as PublicKeyCredential | null)?.response as AuthenticatorAssertionResponse | undefined;
    if (!response?.signature) throw new Error("The browser returned no signature.");
    return {
        statement,
        signature: toBase64Url(response.signature),
        webauthn: {
            authenticator_data: toBase64Url(response.authenticatorData),
            client_data_json: toBase64Url(response.clientDataJSON),
        },
    };
}

// ── What this browser remembers ──────────────────────────────────────────────────────────────

/**
 * Which of the account's passkeys is this browser's: its key id, and the name it was given. Nothing
 * here is secret, and nothing here says which credential signs: that comes from the journal's own
 * record of the key, so the credential asked for always matches the key a statement names. It
 * outlives a sign-out, because the passkey does.
 */
export interface StoredPasskey {
    keyId: string;
    name: string;
    /** Set until the key has been seen on the account: the request a phone or Mac must approve. */
    requestId?: string;
}

function storageKey(session: Pick<Session, "serverUrl" | "userId">): string {
    return `mj_passkey:${encodeURIComponent(session.serverUrl)}:${session.userId}`;
}

export function readStoredPasskey(session: Pick<Session, "serverUrl" | "userId">): StoredPasskey | undefined {
    try {
        const parsed = JSON.parse(localStorage.getItem(storageKey(session)) ?? "null") as Partial<StoredPasskey> | null;
        if (
            !parsed ||
            typeof parsed.keyId !== "string" ||
            !/^[0-9a-f]{64}$/.test(parsed.keyId) ||
            typeof parsed.name !== "string"
        ) {
            return undefined;
        }
        return {
            keyId: parsed.keyId,
            name: parsed.name,
            ...(typeof parsed.requestId === "string" ? { requestId: parsed.requestId } : {}),
        };
    } catch {
        return undefined;
    }
}

export function writeStoredPasskey(
    session: Pick<Session, "serverUrl" | "userId">,
    passkey: StoredPasskey | undefined,
): void {
    try {
        if (passkey) localStorage.setItem(storageKey(session), JSON.stringify(passkey));
        else localStorage.removeItem(storageKey(session));
    } catch {
        // Without storage the passkey cannot be found again after a reload; nothing else breaks.
    }
}

// ── The journal's answer about the account's keys ────────────────────────────────────────────

/**
 * Where this browser's passkey stands:
 * - `none`: this browser has no passkey for the account;
 * - `awaiting_enrol`: made here, waiting for a phone or Mac to approve it;
 * - `needs_attach`: enrolled, but not yet used on this sign-in;
 * - `awaiting_attach`: this sign-in asked to use it, waiting for a phone or Mac to approve that;
 * - `ready`: it can sign from this sign-in;
 * - `suspended`: the journal stopped it until a phone or Mac confirms or removes it.
 */
export type PasskeyPhase = "none" | "awaiting_enrol" | "needs_attach" | "awaiting_attach" | "ready" | "suspended";

export interface PasskeyView {
    /** The journal can enrol passkeys (`kinds` lists `passkey`) and this browser can make one. */
    offered: boolean;
    /** The account has a live approval key on a phone or Mac, which a passkey needs behind it. */
    hasDeviceKey: boolean;
    /** The host statements must name; null while approval keys are off on the journal. */
    journal: string | null;
    phase: PasskeyPhase;
    /**
     * This browser's passkey, in every phase but `none`. `credentialId` (unpadded base64url) is the
     * journal's record of which credential holds the key; absent until the key is enrolled.
     */
    key?: { keyId: string; name: string; fingerprint: string; credentialId?: string };
    /**
     * With no passkey of this browser's: the account's live passkeys made for this site, which an
     * authenticator here may hold already (a synced passkey, or this browser after its storage was
     * cleared). One of them can be used here instead of making another.
     */
    existing?: Array<{ keyId: string; name: string; fingerprint: string; credentialId: string }>;
    /** The credential ids of the account's live passkeys for this site. */
    siteCredentials?: string[];
    /** The stored passkey is no longer on the account (removed, or its request ran out). */
    gone?: "removed" | "expired";
}

function validCredentialId(value: unknown): value is string {
    return typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rows(value: unknown): Array<Record<string, unknown>> {
    return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** A live key that is not a passkey: one on a phone or Mac. A journal that predates kinds sends none. */
export function isLiveDeviceKey(key: Record<string, unknown>): boolean {
    return key.revoked_at == null && (key.kind === undefined || key.kind === "enclave");
}

/**
 * Reads GET /approval-keys for this browser: whether passkeys are offered, and where the stored
 * passkey stands on the device this sign-in is. Undefined for an answer it cannot read.
 */
export function readPasskeyView(
    raw: unknown,
    stored: StoredPasskey | undefined,
    deviceId: number,
    available: boolean = passkeysAvailable(),
    origin: string = window.location.origin,
): PasskeyView | undefined {
    if (!isRecord(raw) || !Array.isArray(raw.keys)) return undefined;
    const keys = rows(raw.keys);
    const journal = typeof raw.journal === "string" && raw.journal ? raw.journal : null;
    const offered = available && journal !== null && Array.isArray(raw.kinds) && raw.kinds.includes("passkey");
    const site = keys.filter(
        (row) =>
            row.kind === "passkey" &&
            row.revoked_at == null &&
            row.origin === origin &&
            typeof row.key_id === "string" &&
            validCredentialId(row.credential_id),
    );
    const base = {
        offered,
        hasDeviceKey: keys.some(isLiveDeviceKey),
        journal,
        ...(site.length ? { siteCredentials: site.map((row) => row.credential_id as string) } : {}),
    };
    if (!stored) {
        const existing = site
            .filter((row) => row.suspended_at == null)
            .map((row) => ({
                keyId: row.key_id as string,
                name: typeof row.name === "string" ? row.name : "",
                fingerprint: fingerprintOf(row.key_id as string),
                credentialId: row.credential_id as string,
            }));
        return { ...base, phase: "none", ...(offered && existing.length ? { existing } : {}) };
    }
    const key: NonNullable<PasskeyView["key"]> = {
        keyId: stored.keyId,
        name: stored.name,
        fingerprint: fingerprintOf(stored.keyId),
    };
    const row = keys.find((candidate) => candidate.key_id === stored.keyId);
    if (!row) {
        const waiting = rows(raw.requests).some((request) => request.key_id === stored.keyId);
        if (waiting) return { ...base, phase: "awaiting_enrol", key };
        // Not enrolled and no live request: it ran out, or was never approved.
        return { ...base, phase: "none", gone: "expired" };
    }
    if (row.revoked_at != null || row.kind !== "passkey") return { ...base, phase: "none", gone: "removed" };
    if (typeof row.name === "string" && row.name) key.name = row.name;
    if (validCredentialId(row.credential_id)) key.credentialId = row.credential_id;
    if (row.suspended_at != null) return { ...base, phase: "suspended", key };
    if (row.device_id === deviceId) return { ...base, phase: "ready", key };
    const asked = rows(raw.attach_requests).some(
        (request) => request.key_id === stored.keyId && isRecord(request.device) && request.device.id === deviceId,
    );
    return { ...base, phase: asked ? "awaiting_attach" : "needs_attach", key };
}

/** Whether this browser's passkey can answer `target` now: it is ready, and nothing rules the tap out. */
export function passkeyAnswers(
    state: { passkey?: PasskeyView; passkeyRefusedItems?: ReadonlySet<string> },
    target: GateTarget,
): boolean {
    return (
        state.passkey?.phase === "ready" &&
        // Without the journal's word on which credential holds the key, nothing can be signed.
        !!state.passkey.key?.credentialId &&
        passkeyMaySign(target) &&
        state.passkeyRefusedItems?.has(target.item.id) !== true
    );
}

// ── What to say when a step fails ────────────────────────────────────────────────────────────

/** A refusal that means the list of keys this app holds is out of date. */
export function passkeyStateChanged(code: string | undefined, reason: unknown): boolean {
    return (
        code === "key_suspended" ||
        (code === "approval_invalid" &&
            (reason === "wrong_device" || reason === "revoked_key" || reason === "unknown_key"))
    );
}

/**
 * The sentence for a failed passkey step, or undefined for a failure that is not about the
 * passkey (offline, a rate limit, an expired session), which keeps its ordinary message.
 */
export function passkeyFailureMessage(error: unknown): string | undefined {
    if (error instanceof PasskeyCancelled) return "The passkey prompt was closed, so nothing was sent.";
    if (error instanceof DOMException) {
        if (error.name === "InvalidStateError") {
            return "This authenticator already holds a passkey for this account. Use that one instead.";
        }
        if (error.name === "SecurityError") return "This browser won't use a passkey on this page.";
        return "Your browser couldn't use the passkey. Try again, or approve on your iPhone or Mac.";
    }
    const failure = error as { code?: unknown; body?: Record<string, unknown> } | null;
    const code = typeof failure?.code === "string" ? failure.code : undefined;
    const body = failure?.body ?? {};
    switch (code) {
        case "key_kind_not_allowed":
            return body.detail === "box_lacks_passkey_support"
                ? "This box checks approvals itself, so this one needs your iPhone or Mac."
                : "A passkey can't approve this. Approve it on your iPhone or Mac.";
        case "key_suspended":
            return "Your passkey is suspended. Confirm or remove it on your iPhone or Mac.";
        case "native_key_required":
            return "Add an approval key on your iPhone or Mac first. A passkey needs one to approve it.";
        case "passkeys_disabled":
        case "approval_keys_disabled":
            return "This server isn't set up for passkeys.";
        case "origin_not_allowed":
            return "This server doesn't allow passkeys made on this site.";
        case "key_exists":
            return "That passkey is already enrolled. Remove it from your authenticator and try again.";
        case "passkey_needs_browser":
            return "Sign out and sign in again, then add the passkey: this sign-in started before passkeys were available.";
        case "full_tier_from_browser":
            return "A browser can't hold that kind of approval key.";
        case "approval_invalid":
            switch (body.reason) {
                case "mismatch":
                    return "The question changed while you were approving. Read it again, then tap.";
                case "nonce":
                    return "That took too long. Tap again.";
                case "wrong_device":
                    return "Your passkey isn't set up on this sign-in yet.";
                case "revoked_key":
                case "unknown_key":
                    return "This browser's passkey was removed from your account.";
                default:
                    return "Your passkey's approval didn't check out. Try again, or approve on your iPhone or Mac.";
            }
        default:
            return undefined;
    }
}
