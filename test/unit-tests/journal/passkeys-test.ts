/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { webcrypto } from "node:crypto";

import {
    accountStatement,
    canonicalJson,
    fingerprintOf,
    fromBase64Url,
    keyIdOf,
    parseAttestationObject,
    passkeyAnswers,
    passkeyFailureMessage,
    passkeyMaySign,
    PasskeyCancelled,
    promptDigest,
    readPasskeyView,
    readStoredPasskey,
    tapStatement,
    tapSubject,
    toBase64Url,
    writeStoredPasskey,
    type StoredPasskey,
} from "../../../src/journal/passkeys";

beforeAll(() => {
    // jsdom has no SubtleCrypto; the browser's is what the app uses.
    if (!globalThis.crypto?.subtle) {
        Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
    }
});

// ── CBOR, written by hand for the fixtures ──────────────────────────────────────────────────────
const head = (major: number, length: number): number[] =>
    length < 24
        ? [(major << 5) | length]
        : length < 256
          ? [(major << 5) | 24, length]
          : [(major << 5) | 25, length >> 8, length & 255];
const bytes = (value: number[]): number[] => [...head(2, value.length), ...value];
const text = (value: string): number[] => [...head(3, value.length), ...Array.from(value, (c) => c.charCodeAt(0))];
const int = (value: number): number[] => (value >= 0 ? head(0, value) : head(1, -1 - value));
const map = (entries: Array<[number[], number[]]>): number[] => [
    ...head(5, entries.length),
    ...entries.flatMap(([k, v]) => [...k, ...v]),
];

const X = Array.from({ length: 32 }, (_, i) => i + 1);
const Y = Array.from({ length: 32 }, (_, i) => 200 - i);
const CREDENTIAL_ID = Array.from({ length: 20 }, (_, i) => 0xa0 + i);

function attestation({
    flags = 0x45,
    alg = -7,
    id = CREDENTIAL_ID,
}: { flags?: number; alg?: number; id?: number[] } = {}): Uint8Array {
    const cose = map([
        [int(1), int(2)],
        [int(3), int(alg)],
        [int(-1), int(1)],
        [int(-2), bytes(X)],
        [int(-3), bytes(Y)],
    ]);
    const authData = [
        ...new Array<number>(32).fill(7), // rpIdHash
        flags,
        0,
        0,
        0,
        0, // signCount
        ...new Array<number>(16).fill(0), // aaguid
        id.length >> 8,
        id.length & 255,
        ...id,
        ...cose,
    ];
    return new Uint8Array(
        map([
            [text("fmt"), text("none")],
            [text("attStmt"), map([])],
            [text("authData"), bytes(authData)],
        ]),
    );
}

describe("encodings", () => {
    it("round-trips unpadded base64url", () => {
        const data = new Uint8Array([251, 255, 0, 62, 63]);
        expect(toBase64Url(data)).toBe("-_8APj8");
        expect([...fromBase64Url("-_8APj8")]).toEqual([...data]);
    });

    it("writes canonical JSON: sorted keys, no spaces, nested objects and null", () => {
        expect(canonicalJson({ b: 1, a: "x", c: { z: null, y: 'é"' } })).toBe(
            '{"a":"x","b":1,"c":{"y":"é\\"","z":null}}',
        );
        expect(() => canonicalJson({ a: 1.5 })).toThrow();
        expect(() => canonicalJson({ a: [1] })).toThrow();
        expect(() => canonicalJson({ a: true })).toThrow();
    });
});

describe("parseAttestationObject", () => {
    it("reads the 65-byte point, the credential id and the backup-eligible flag", () => {
        const made = parseAttestationObject(attestation());
        expect(made.publicKey.length).toBe(65);
        expect(made.publicKey[0]).toBe(4);
        expect([...made.publicKey.slice(1, 33)]).toEqual(X);
        expect([...made.publicKey.slice(33)]).toEqual(Y);
        expect([...made.credentialId]).toEqual(CREDENTIAL_ID);
        expect(made.backupEligible).toBe(false);
        expect(parseAttestationObject(attestation({ flags: 0x4d })).backupEligible).toBe(true);
    });

    it("reads a long credential id", () => {
        const id = Array.from({ length: 300 }, (_, i) => i & 255);
        expect([...parseAttestationObject(attestation({ id })).credentialId]).toEqual(id);
    });

    it("refuses anything but an ES256 key, and data with no credential", () => {
        expect(() => parseAttestationObject(attestation({ alg: -257 }))).toThrow("Not an ES256 key.");
        expect(() => parseAttestationObject(attestation({ flags: 0x05 }))).toThrow();
        expect(() => parseAttestationObject(new Uint8Array([0xa0]))).toThrow();
        expect(() => parseAttestationObject(attestation().slice(0, 90))).toThrow();
    });

    it("names a key by the SHA-256 of its point", async () => {
        const keyId = await keyIdOf(parseAttestationObject(attestation()).publicKey);
        expect(keyId).toMatch(/^[0-9a-f]{64}$/);
        expect(fingerprintOf(keyId)).toBe(keyId.slice(0, 8));
    });
});

// The journal protocol's own worked example (docs/protocol.md, "The statement").
const KEY_ID = "7734f909e9f544078132cf4d9007db7ffc0b4a36a266f3e0488477995ee3552f";
const BASE = {
    journal: "journal.example",
    user: "alice",
    keyId: KEY_ID,
    nonce: "q83vEjRWeJq83vEjRWeJq83vEjRWeJq83vEjRWeJq8k",
    signedAt: 1790000000000,
};
const ITEM = {
    id: "it_abc123",
    num: 7,
    title: "Deploy box-a",
    body: "Roll out the new build?",
    step_up: true,
    subject: { box: "box-a" },
    consent: null,
};

describe("statements", () => {
    it("hashes the words the user was shown", async () => {
        expect(await promptDigest({ item: ITEM, comment: null })).toBe(
            "ed21b0d465a1c26c16a5800898c5e792473adf2eb04fd99cdbe015cd80200702",
        );
        expect(
            await promptDigest({ item: ITEM, comment: { id: "cm_1", body: "Rotate the staging credentials?" } }),
        ).toBe("b433cef943063e09fe67140575a6012897118d3306f202abfd28c800a24b2b37");
    });

    it("builds the protocol's item_tap statement byte for byte", async () => {
        expect(await tapStatement(BASE, { item: ITEM, comment: null, label: "Approve" })).toBe(
            '{"action":"Approve","item":{"id":"it_abc123","num":7,"reply_to":null},"journal":"journal.example","key_id":"7734f909e9f544078132cf4d9007db7ffc0b4a36a266f3e0488477995ee3552f","nonce":"q83vEjRWeJq83vEjRWeJq83vEjRWeJq83vEjRWeJq8k","prompt_digest":"ed21b0d465a1c26c16a5800898c5e792473adf2eb04fd99cdbe015cd80200702","signed_at":1790000000000,"subject":{"box":"box-a"},"type":"item_tap","user":"alice","v":1}',
        );
    });

    it("builds the protocol's follow-up tap: the comment's words, the item's subject", async () => {
        const comment = { id: "cm_def456", body: "Also restart the service?", step_up: false, subject: null };
        expect(await tapStatement(BASE, { item: ITEM, comment, label: " Yes " })).toBe(
            '{"action":"Yes","item":{"id":"it_abc123","num":7,"reply_to":"cm_def456"},"journal":"journal.example","key_id":"7734f909e9f544078132cf4d9007db7ffc0b4a36a266f3e0488477995ee3552f","nonce":"q83vEjRWeJq83vEjRWeJq83vEjRWeJq83vEjRWeJq8k","prompt_digest":"3b4138bc5f9e4d49f9eb9ca5640a6dd12589651e605f13d7086e42a8509819ef","signed_at":1790000000000,"subject":{"box":"box-a"},"type":"item_tap","user":"alice","v":1}',
        );
    });

    it("signs a marked comment's own subject, and {} when none was given", () => {
        const marked = { step_up: true, subject: { op: "deploy" } };
        expect(tapSubject({ item: ITEM, comment: marked })).toEqual({ op: "deploy" });
        expect(tapSubject({ item: ITEM, comment: { step_up: true, subject: null } })).toEqual({});
        expect(tapSubject({ item: { ...ITEM, subject: null }, comment: null })).toEqual({});
    });

    it("builds an account statement with exactly the eight common fields", () => {
        expect(accountStatement(BASE, { op: "attach_key", key_id: KEY_ID })).toBe(
            `{"journal":"journal.example","key_id":"${KEY_ID}","nonce":"${BASE.nonce}","signed_at":1790000000000,"subject":{"key_id":"${KEY_ID}","op":"attach_key"},"type":"account","user":"alice","v":1}`,
        );
    });
});

describe("what a passkey may sign", () => {
    it("signs a step-up question, on the item or on a follow-up", () => {
        expect(passkeyMaySign({ item: ITEM, comment: null })).toBe(true);
        expect(passkeyMaySign({ item: { ...ITEM, step_up: false }, comment: { step_up: true, subject: null } })).toBe(
            true,
        );
        expect(passkeyMaySign({ item: { ...ITEM, step_up: false }, comment: null })).toBe(false);
    });

    it("never signs a consent request", () => {
        expect(passkeyMaySign({ item: { ...ITEM, consent: "spawn" }, comment: null })).toBe(false);
        expect(passkeyMaySign({ item: { ...ITEM, consent: "chat" }, comment: null })).toBe(false);
    });

    it("never signs a tap that shows a secret, on the item or on the comment it answers", () => {
        const secret = { op: "view_secret", box: "box-a", secret: "s1" };
        expect(passkeyMaySign({ item: { ...ITEM, subject: secret }, comment: null })).toBe(false);
        expect(passkeyMaySign({ item: ITEM, comment: { step_up: true, subject: secret } })).toBe(false);
        // An unmarked follow-up on a secret item is signed over the item's subject.
        expect(passkeyMaySign({ item: { ...ITEM, subject: secret }, comment: { step_up: false, subject: null } })).toBe(
            false,
        );
    });

    it("answers only when the passkey is ready and the journal has not refused the item", () => {
        const key = { keyId: KEY_ID, name: "Chrome on Mac", fingerprint: "7734f909", credentialId: "AAEC" };
        const view = { offered: true, hasDeviceKey: true, journal: "journal.example", key };
        const target = { item: ITEM, comment: null };
        // Ready, but the journal did not say which credential holds the key: it cannot sign.
        expect(
            passkeyAnswers({ passkey: { ...view, phase: "ready", key: { ...key, credentialId: undefined } } }, target),
        ).toBe(false);
        expect(passkeyAnswers({ passkey: { ...view, phase: "ready" } }, target)).toBe(true);
        expect(passkeyAnswers({ passkey: { ...view, phase: "needs_attach" } }, target)).toBe(false);
        expect(passkeyAnswers({ passkey: { ...view, phase: "suspended" } }, target)).toBe(false);
        expect(passkeyAnswers({}, target)).toBe(false);
        expect(
            passkeyAnswers({ passkey: { ...view, phase: "ready" }, passkeyRefusedItems: new Set([ITEM.id]) }, target),
        ).toBe(false);
    });
});

describe("readPasskeyView", () => {
    const stored: StoredPasskey = { keyId: KEY_ID, name: "Chrome on Mac" };
    const phone = { key_id: "a".repeat(64), kind: "enclave", device_id: 3, revoked_at: null };
    const passkey = {
        key_id: KEY_ID,
        kind: "passkey",
        credential_id: "AAEC",
        origin: "https://chat.example",
        name: "Work laptop",
        device_id: 12,
        revoked_at: null,
        suspended_at: null,
    };
    const answer = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
        enabled: true,
        journal: "journal.example",
        keys: [phone],
        requests: [],
        attach_requests: [],
        kinds: ["enclave", "passkey"],
        ...over,
    });

    it("offers passkeys only when the journal lists the kind and the browser can make one", () => {
        expect(readPasskeyView(answer(), undefined, 12, true)).toEqual({
            offered: true,
            hasDeviceKey: true,
            journal: "journal.example",
            phase: "none",
        });
        expect(readPasskeyView(answer({ kinds: ["enclave"] }), undefined, 12, true)?.offered).toBe(false);
        // A journal that predates kinds.
        expect(
            readPasskeyView({ enabled: true, journal: "journal.example", keys: [], requests: [] }, undefined, 12, true),
        ).toEqual({
            offered: false,
            hasDeviceKey: false,
            journal: "journal.example",
            phase: "none",
        });
        expect(readPasskeyView(answer(), undefined, 12, false)?.offered).toBe(false);
        expect(readPasskeyView(answer({ enabled: false, journal: null }), undefined, 12, true)?.offered).toBe(false);
        expect(readPasskeyView({ keys: "x" }, undefined, 12, true)).toBeUndefined();
    });

    it("does not count a passkey as the phone or Mac key behind it", () => {
        expect(readPasskeyView(answer({ keys: [passkey] }), stored, 12, true)?.hasDeviceKey).toBe(false);
        expect(
            readPasskeyView(answer({ keys: [{ ...phone, revoked_at: 5 }] }), undefined, 12, true)?.hasDeviceKey,
        ).toBe(false);
        // A journal that predates kinds sends keys with no kind: those are phone or Mac keys.
        expect(
            readPasskeyView(answer({ keys: [{ key_id: "b".repeat(64), revoked_at: null }] }), undefined, 12, true)
                ?.hasDeviceKey,
        ).toBe(true);
    });

    it("waits for the first approval while the request is listed, and gives up when it is gone", () => {
        const pending = answer({ requests: [{ id: "kr_1", key_id: KEY_ID, kind: "passkey" }] });
        expect(readPasskeyView(pending, stored, 12, true)).toMatchObject({
            phase: "awaiting_enrol",
            key: { keyId: KEY_ID, name: "Chrome on Mac", fingerprint: "7734f909" },
        });
        expect(readPasskeyView(answer(), stored, 12, true)).toMatchObject({ phase: "none", gone: "expired" });
    });

    it("is ready on the device the passkey is attached to, with the name the journal holds", () => {
        expect(readPasskeyView(answer({ keys: [phone, passkey] }), stored, 12, true)).toMatchObject({
            phase: "ready",
            key: { name: "Work laptop" },
        });
    });

    it("needs setting up on another sign-in, and waits once that has been asked for this device", () => {
        const keys = [phone, { ...passkey, device_id: null }];
        expect(readPasskeyView(answer({ keys }), stored, 12, true)?.phase).toBe("needs_attach");
        expect(readPasskeyView(answer({ keys: [phone, { ...passkey, device_id: 9 }] }), stored, 12, true)?.phase).toBe(
            "needs_attach",
        );
        const asked = (device: number): Record<string, unknown> =>
            answer({ keys, attach_requests: [{ id: "ar_1", key_id: KEY_ID, device: { id: device } }] });
        expect(readPasskeyView(asked(12), stored, 12, true)?.phase).toBe("awaiting_attach");
        // Another sign-in's request is not this one's.
        expect(readPasskeyView(asked(13), stored, 12, true)?.phase).toBe("needs_attach");
    });

    it("takes the credential from the journal's record of the key", () => {
        const at = (keys: unknown[]): unknown =>
            readPasskeyView(answer({ keys }), stored, 12, true, "https://chat.example")?.key;
        expect(at([phone, passkey])).toMatchObject({ credentialId: "AAEC" });
        expect(at([phone, { ...passkey, credential_id: undefined }])).not.toHaveProperty("credentialId");
        expect(at([phone, { ...passkey, credential_id: "not base64url!" }])).not.toHaveProperty("credentialId");
    });

    it("lists the account's live passkeys for this site when the browser has none of its own", () => {
        const other = { ...passkey, key_id: "c".repeat(64), origin: "https://other.example", credential_id: "BBBB" };
        const view = readPasskeyView(
            answer({
                keys: [
                    phone,
                    passkey,
                    other,
                    { ...passkey, key_id: "d".repeat(64), credential_id: "CCCC", revoked_at: 4 },
                ],
            }),
            undefined,
            12,
            true,
            "https://chat.example",
        );
        expect(view?.existing).toEqual([
            { keyId: KEY_ID, name: "Work laptop", fingerprint: "7734f909", credentialId: "AAEC" },
        ]);
        expect(view?.siteCredentials).toEqual(["AAEC"]);
        // A suspended one is not offered, but an authenticator that holds it is still not given another.
        const suspended = readPasskeyView(
            answer({ keys: [phone, { ...passkey, suspended_at: 9 }] }),
            undefined,
            12,
            true,
            "https://chat.example",
        );
        expect(suspended?.existing).toBeUndefined();
        expect(suspended?.siteCredentials).toEqual(["AAEC"]);
    });

    it("says suspended before anything else, and gone once revoked", () => {
        expect(
            readPasskeyView(answer({ keys: [phone, { ...passkey, suspended_at: 99 }] }), stored, 12, true)?.phase,
        ).toBe("suspended");
        expect(
            readPasskeyView(answer({ keys: [phone, { ...passkey, revoked_at: 99 }] }), stored, 12, true),
        ).toMatchObject({
            phase: "none",
            gone: "removed",
        });
    });
});

describe("what this browser remembers", () => {
    const session = { serverUrl: "https://journal.example", userId: 4 };
    afterEach(() => localStorage.clear());

    it("keeps one passkey per journal and account, and drops a record it cannot read", () => {
        const record: StoredPasskey = { keyId: KEY_ID, name: "Chrome on Mac", requestId: "kr_1" };
        writeStoredPasskey(session, record);
        expect(readStoredPasskey(session)).toEqual(record);
        expect(readStoredPasskey({ ...session, userId: 5 })).toBeUndefined();
        expect(readStoredPasskey({ ...session, serverUrl: "https://other.example" })).toBeUndefined();
        writeStoredPasskey(session, undefined);
        expect(readStoredPasskey(session)).toBeUndefined();
        localStorage.setItem(
            `mj_passkey:${encodeURIComponent(session.serverUrl)}:4`,
            '{"keyId":"nope","credentialId":"AAEC","name":"x"}',
        );
        expect(readStoredPasskey(session)).toBeUndefined();
    });
});

describe("passkeyFailureMessage", () => {
    const refusal = (code: string, body: Record<string, unknown> = {}): unknown => ({ code, body });

    it("says a box that checks approvals itself needs the phone or Mac", () => {
        expect(passkeyFailureMessage(refusal("key_kind_not_allowed", { detail: "box_lacks_passkey_support" }))).toBe(
            "This box checks approvals itself, so this one needs your iPhone or Mac.",
        );
        expect(passkeyFailureMessage(refusal("key_kind_not_allowed"))).toBe(
            "A passkey can't approve this. Approve it on your iPhone or Mac.",
        );
    });

    it("has a sentence for a suspended passkey, a changed question and a closed prompt", () => {
        expect(passkeyFailureMessage(refusal("key_suspended"))).toContain("suspended");
        expect(passkeyFailureMessage(refusal("approval_invalid", { reason: "mismatch" }))).toContain("changed");
        expect(passkeyFailureMessage(refusal("approval_invalid", { reason: "nonce" }))).toBe(
            "That took too long. Tap again.",
        );
        expect(passkeyFailureMessage(new PasskeyCancelled())).toContain("nothing was sent");
        expect(passkeyFailureMessage(refusal("native_key_required"))).toContain("iPhone or Mac first");
    });

    it("leaves failures that are not about the passkey to their ordinary message", () => {
        expect(passkeyFailureMessage(refusal("rate_limited"))).toBeUndefined();
        expect(passkeyFailureMessage(new Error("offline"))).toBeUndefined();
    });
});
