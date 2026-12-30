/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The client's passkey steps against a fake journal and a fake authenticator: what it asks the
// browser for, what it sends, and what each answer changes.

import { webcrypto } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers";

import { cardWrite } from "../agent-spawn-card";
import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import {
    fromBase64Url,
    PasskeyCancelled,
    readStoredPasskey,
    toBase64Url,
    writeStoredPasskey,
    type PasskeyView,
} from "../passkeys";
import type { ClientState, Session, TrackerComment, TrackerItem } from "../types";
import { trackerComment, trackerItem } from "./tracker-fixtures";

const KEY_ID = "7734f909e9f544078132cf4d9007db7ffc0b4a36a266f3e0488477995ee3552f";
const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "t",
    deviceId: 12,
    userId: 4,
    username: "Alice",
};
const READY: PasskeyView = {
    offered: true,
    hasDeviceKey: true,
    journal: "journal.example",
    phase: "ready",
    key: { keyId: KEY_ID, name: "Chrome on Mac", fingerprint: "7734f909", credentialId: "AAEC" },
};
const phone = { key_id: "a".repeat(64), kind: "enclave", device_id: 3, revoked_at: null };
const passkeyRow = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    key_id: KEY_ID,
    kind: "passkey",
    credential_id: "AAEC",
    origin: window.location.origin,
    name: "Chrome on Mac",
    device_id: 12,
    revoked_at: null,
    suspended_at: null,
    ...over,
});
const keysAnswer = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    enabled: true,
    journal: "journal.example",
    keys: [phone],
    requests: [],
    attach_requests: [],
    kinds: ["enclave", "passkey"],
    ...over,
});

function fakeApi(over: Record<string, unknown> = {}): Record<string, jest.Mock> {
    return {
        me: jest.fn().mockResolvedValue({ user: { id: 4, name: "alice", is_admin: false } }),
        approvalNonce: jest.fn().mockResolvedValue({ nonce: "n".repeat(43), expires_at: 1 }),
        approvalKeys: jest.fn().mockResolvedValue(keysAnswer({ keys: [phone, passkeyRow()] })),
        postItemComment: jest.fn().mockResolvedValue({ item: undefined, comment: {} }),
        attachApprovalKey: jest.fn().mockResolvedValue({ key: {} }),
        revokeApprovalKey: jest.fn().mockResolvedValue({ key: {} }),
        requestPasskey: jest.fn().mockResolvedValue({ id: "kr_1" }),
        ...over,
    } as Record<string, jest.Mock>;
}

function clientWith(api: Record<string, unknown>, state: Partial<ClientState> = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { api: unknown }).api = api;
    (client as unknown as { state: ClientState }).state = { ...client.getSnapshot(), session: SESSION, ...state };
    return client;
}

const credentials = { create: jest.fn(), get: jest.fn() };

function assertion(): unknown {
    return {
        response: {
            signature: new Uint8Array([0x30, 0x06, 1, 2, 3]).buffer,
            authenticatorData: new Uint8Array(37).fill(9).buffer,
            clientDataJSON: new TextEncoder().encode('{"type":"webauthn.get"}').buffer,
        },
    };
}

async function sha256Base64Url(text: string): Promise<string> {
    return toBase64Url(new Uint8Array(await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

const question = (over: Partial<TrackerItem> = {}): TrackerItem =>
    trackerItem({
        id: "it_9",
        num: 9,
        kind: "question",
        title: "Merge the release?",
        body: "Tests are green.",
        actions: ["Merge", "Hold"],
        awaiting: "user",
        step_up: true,
        subject: { op: "merge", commit: "abc1234" },
        ...over,
    });

beforeAll(() => {
    if (!globalThis.crypto?.subtle)
        Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
    Object.defineProperty(navigator, "credentials", { value: credentials, configurable: true });
    Object.defineProperty(window, "PublicKeyCredential", {
        value: function PublicKeyCredential() {},
        configurable: true,
    });
});

beforeEach(() => {
    localStorage.clear();
    credentials.create.mockReset();
    credentials.get.mockReset().mockResolvedValue(assertion());
    writeStoredPasskey(SESSION, { keyId: KEY_ID, name: "Chrome on Mac" });
});

afterEach(() => jest.useRealTimers());

describe("a tap signed by the passkey", () => {
    it("signs the statement's hash and sends the approval with the tap", async () => {
        const api = fakeApi();
        const client = clientWith(api, { passkey: READY });
        const item = question();
        expect(await client.tapItem({ item, comment: null, label: "Merge" }, "idem-1")).toBe(true);

        const [num, body, key] = api.postItemComment.mock.calls[0] as [number, Record<string, unknown>, string];
        expect(num).toBe(9);
        expect(key).toBe("idem-1");
        expect(body).toMatchObject({ action: "Merge", body: "Merge" });
        const approval = body.approval as { statement: string; signature: string; webauthn: Record<string, string> };
        expect(Object.keys(approval).sort()).toEqual(["signature", "statement", "webauthn"]);
        expect(Object.keys(approval.webauthn).sort()).toEqual(["authenticator_data", "client_data_json"]);
        const statement = JSON.parse(approval.statement) as Record<string, unknown>;
        expect(statement).toMatchObject({
            v: 1,
            type: "item_tap",
            journal: "journal.example",
            // The account's name as the journal holds it, not as it was typed at sign-in.
            user: "alice",
            key_id: KEY_ID,
            nonce: "n".repeat(43),
            subject: { op: "merge", commit: "abc1234" },
            item: { id: "it_9", num: 9, reply_to: null },
            action: "Merge",
        });
        expect(approval.signature).toBe(toBase64Url(new Uint8Array([0x30, 0x06, 1, 2, 3])));

        const request = (credentials.get.mock.calls[0] as [CredentialRequestOptions])[0].publicKey!;
        expect(toBase64Url(request.challenge as Uint8Array)).toBe(await sha256Base64Url(approval.statement));
        expect(request.userVerification).toBe("required");
        expect(request.rpId).toBe(window.location.hostname);
        expect(request.allowCredentials).toHaveLength(1);
        expect([...(request.allowCredentials![0].id as Uint8Array)]).toEqual([...fromBase64Url("AAEC")]);
    });

    it("answers a follow-up question with reply_to and that comment's subject", async () => {
        const api = fakeApi();
        const client = clientWith(api, { passkey: READY });
        const comment: TrackerComment = trackerComment({
            id: "cm_q",
            author: "agent",
            body: "Deploy now?",
            actions: ["Deploy", "Wait"],
            step_up: true,
            subject: { op: "deploy" },
        });
        await client.tapItem({ item: question({ step_up: false, subject: null }), comment, label: "Deploy" }, "k");
        const body = (api.postItemComment.mock.calls[0] as [number, Record<string, unknown>])[1];
        expect(body).toMatchObject({ action: "Deploy", reply_to: "cm_q" });
        expect(body.body).toBeUndefined();
        const statement = JSON.parse((body.approval as { statement: string }).statement) as Record<string, unknown>;
        expect(statement.subject).toEqual({ op: "deploy" });
        expect(statement.item).toEqual({ id: "it_9", num: 9, reply_to: "cm_q" });
    });

    it.each([
        ["a consent request", question({ consent: "spawn" })],
        ["a tap that shows a secret", question({ subject: { op: "view_secret", box: "box-a", secret: "s" } })],
    ])("never signs %s: the tap goes unsigned, as before", async (_what, item) => {
        const api = fakeApi();
        const client = clientWith(api, { passkey: READY });
        await client.tapItem({ item, comment: null, label: "Merge" }, "k");
        expect(credentials.get).not.toHaveBeenCalled();
        expect(api.approvalNonce).not.toHaveBeenCalled();
        expect((api.postItemComment.mock.calls[0] as [number, Record<string, unknown>])[1].approval).toBeUndefined();
    });

    it.each(["needs_attach", "awaiting_attach", "awaiting_enrol", "suspended", "none"] as const)(
        "signs nothing while the passkey is %s",
        async (phase) => {
            const api = fakeApi();
            const client = clientWith(api, { passkey: { ...READY, phase } });
            await client.tapItem({ item: question(), comment: null, label: "Merge" }, "k");
            expect(credentials.get).not.toHaveBeenCalled();
            expect(api.approvalNonce).not.toHaveBeenCalled();
        },
    );

    it("sends nothing when the passkey prompt is closed", async () => {
        credentials.get.mockRejectedValue(new DOMException("no", "NotAllowedError"));
        const api = fakeApi();
        const client = clientWith(api, { passkey: READY });
        expect(await client.tapItem({ item: question(), comment: null, label: "Merge" }, "k")).toBe(false);
        expect(api.postItemComment).not.toHaveBeenCalled();
        expect(client.getSnapshot().trackerError).toBe("The passkey prompt was closed, so nothing was sent.");
        expect(client.getSnapshot().passkeyBusy).toBe(false);
    });

    it("stops offering the passkey on an item whose box checks approvals itself", async () => {
        const refused = new JournalApiError("Forbidden", 403, "key_kind_not_allowed", undefined, {
            error: "key_kind_not_allowed",
            detail: "box_lacks_passkey_support",
        });
        const api = fakeApi({ postItemComment: jest.fn().mockRejectedValue(refused) });
        const client = clientWith(api, { passkey: READY });
        expect(await client.tapItem({ item: question(), comment: null, label: "Merge" }, "k")).toBe(false);
        expect(client.getSnapshot().trackerError).toBe(
            "This box checks approvals itself, so this one needs your iPhone or Mac.",
        );
        expect(client.getSnapshot().passkeyRefusedItems?.has("it_9")).toBe(true);
        // The next tap on it is not signed.
        credentials.get.mockClear();
        await client.tapItem({ item: question(), comment: null, label: "Merge" }, "k2");
        expect(credentials.get).not.toHaveBeenCalled();
    });

    it("reads the keys again when the journal says the passkey is suspended", async () => {
        const suspended = new JournalApiError("Forbidden", 403, "key_suspended", undefined, { error: "key_suspended" });
        const api = fakeApi({
            postItemComment: jest.fn().mockRejectedValue(suspended),
            approvalKeys: jest.fn().mockResolvedValue(keysAnswer({ keys: [phone, passkeyRow({ suspended_at: 5 })] })),
        });
        const client = clientWith(api, { passkey: READY });
        await client.tapItem({ item: question(), comment: null, label: "Merge" }, "k");
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(client.getSnapshot().trackerError).toContain("suspended");
        expect(client.getSnapshot().passkey?.phase).toBe("suspended");
    });
});

describe("the time limit on a tap signed by the passkey", () => {
    const tap = (client: MatronJournalClient): Promise<boolean> =>
        cardWrite((signal, offClock) =>
            client.tapItem({ item: question(), comment: null, label: "Merge" }, "k", signal, offClock),
        );
    // The hashing runs on real threads, so these wait on Node's own clock, not the faked one.
    const settle = async (): Promise<void> => {
        for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => nextTurn(resolve));
    };
    const until = async (called: jest.Mock): Promise<void> => {
        for (let wait = 0; wait < 200 && called.mock.calls.length === 0; wait++) await settle();
        expect(called).toHaveBeenCalled();
    };
    const later = async (ms: number): Promise<void> => {
        jest.advanceTimersByTime(ms);
        document.dispatchEvent(new Event("visibilitychange"));
        await settle();
    };
    let approve!: (answer: unknown) => void;

    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ["nextTick", "queueMicrotask"] });
        credentials.get.mockReturnValue(new Promise((resolve) => (approve = resolve)));
    });

    it("sends after a prompt that stayed open for a minute, with the connection gone for part of it", async () => {
        const api = fakeApi();
        const sent = tap(clientWith(api, { passkey: READY }));
        await until(credentials.get);
        const online = jest.spyOn(navigator, "onLine", "get").mockReturnValue(false);
        window.dispatchEvent(new Event("offline"));
        await later(60_000);
        expect(credentials.get.mock.calls[0][0].signal.aborted).toBe(false);
        online.mockRestore();
        approve(assertion());
        await expect(sent).resolves.toBe(true);
        expect(api.postItemComment).toHaveBeenCalledTimes(1);
    });

    it("gives the write after the prompt ten seconds of its own", async () => {
        const api = fakeApi({ postItemComment: jest.fn().mockReturnValue(new Promise(() => undefined)) });
        const failed = jest.fn();
        tap(clientWith(api, { passkey: READY })).catch(failed);
        await until(credentials.get);
        await later(9_000);
        approve(assertion());
        await until(api.postItemComment);
        await later(9_999);
        expect(failed).not.toHaveBeenCalled();
        await later(1);
        expect(failed).toHaveBeenCalledTimes(1);
    });

    it("fails the write, not the prompt, when the connection is still gone", async () => {
        const api = fakeApi();
        const client = clientWith(api, { passkey: READY });
        const failed = jest.fn();
        tap(client).catch(failed);
        await until(credentials.get);
        const online = jest.spyOn(navigator, "onLine", "get").mockReturnValue(false);
        approve(assertion());
        await until(failed);
        online.mockRestore();
        expect(failed).toHaveBeenCalledTimes(1);
        expect(api.postItemComment).not.toHaveBeenCalled();
        expect(client.getSnapshot().passkeyBusy).toBe(false);
    });

    it("gives up on a stalled nonce after ten seconds, without a prompt", async () => {
        const api = fakeApi({ approvalNonce: jest.fn().mockReturnValue(new Promise(() => undefined)) });
        const client = clientWith(api, { passkey: READY });
        const failed = jest.fn();
        tap(client).catch(failed);
        await until(api.approvalNonce);
        await later(9_999);
        expect(failed).not.toHaveBeenCalled();
        await later(1);
        expect(failed).toHaveBeenCalledTimes(1);
        expect(credentials.get).not.toHaveBeenCalled();
        expect(client.getSnapshot().passkeyBusy).toBe(false);
    });

    it("hands the caller why a closed prompt or a suspended passkey sent nothing", async () => {
        credentials.get.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
        const refused = new JournalApiError("Forbidden", 403, "key_suspended");
        const api = fakeApi({ postItemComment: jest.fn().mockRejectedValue(refused) });
        const client = clientWith(api, { passkey: READY });
        await expect(tap(client)).rejects.toBeInstanceOf(PasskeyCancelled);
        expect(api.postItemComment).not.toHaveBeenCalled();
        credentials.get.mockResolvedValueOnce(assertion());
        await expect(tap(client)).rejects.toBe(refused);
        expect(client.getSnapshot().trackerError).toBeUndefined();
    });
});

describe("setting the passkey up on a new sign-in", () => {
    const needsAttach: PasskeyView = { ...READY, phase: "needs_attach" };

    it("signs attach_key for its own key and waits when the journal asks for a phone or Mac", async () => {
        jest.useFakeTimers();
        const asked = keysAnswer({
            keys: [phone, passkeyRow({ device_id: null })],
            attach_requests: [{ id: "ar_1", key_id: KEY_ID, device: { id: 12 } }],
        });
        const api = fakeApi({
            attachApprovalKey: jest.fn().mockResolvedValue({ key: {}, attach_request: { id: "ar_1" } }),
            approvalKeys: jest.fn().mockResolvedValue(asked),
        });
        const client = clientWith(api, { passkey: needsAttach });
        expect(await client.attachPasskey()).toBe(true);
        const approval = (api.attachApprovalKey.mock.calls[0] as [{ statement: string }])[0];
        expect(JSON.parse(approval.statement)).toMatchObject({
            type: "account",
            user: "alice",
            key_id: KEY_ID,
            subject: { op: "attach_key", key_id: KEY_ID },
        });
        expect(client.getSnapshot().passkey?.phase).toBe("awaiting_attach");

        // The phone approves: the next read finds the passkey on this device, and the reads stop.
        api.approvalKeys.mockResolvedValue(keysAnswer({ keys: [phone, passkeyRow()] }));
        await jest.advanceTimersByTimeAsync(3000);
        expect(client.getSnapshot().passkey?.phase).toBe("ready");
        const reads = api.approvalKeys.mock.calls.length;
        await jest.advanceTimersByTimeAsync(10000);
        expect(api.approvalKeys.mock.calls.length).toBe(reads);
    });

    it("does nothing unless the passkey needs setting up", async () => {
        const api = fakeApi();
        const client = clientWith(api, { passkey: READY });
        await client.attachPasskey();
        expect(credentials.get).not.toHaveBeenCalled();
        expect(api.attachApprovalKey).not.toHaveBeenCalled();
    });
});

describe("adding and removing", () => {
    // An attestation object for an ES256 credential: fmt none, authData with flags UP|UV|BE|AT.
    function attestationObject(): ArrayBuffer {
        const cose = [
            0xa5,
            0x01,
            0x02,
            0x03,
            0x26,
            0x20,
            0x01,
            0x21,
            0x58,
            0x20,
            ...new Array<number>(32).fill(1),
            0x22,
            0x58,
            0x20,
            ...new Array<number>(32).fill(2),
        ];
        const authData = [
            ...new Array<number>(32).fill(7),
            0x4d,
            0,
            0,
            0,
            0,
            ...new Array<number>(16).fill(0),
            0,
            3,
            0xaa,
            0xbb,
            0xcc,
            ...cose,
        ];
        const bytes = [
            0xa1,
            0x68,
            ...Array.from("authData", (c) => c.charCodeAt(0)),
            0x58,
            authData.length,
            ...authData,
        ];
        return new Uint8Array(bytes).buffer;
    }

    it("makes an ES256 passkey for exactly this host and asks the journal to enrol it", async () => {
        localStorage.clear();
        credentials.create.mockResolvedValue({ response: { attestationObject: attestationObject() } });
        const api = fakeApi({
            approvalKeys: jest.fn().mockImplementation(async () =>
                keysAnswer({
                    requests: [{ id: "kr_1", key_id: readStoredPasskey(SESSION)?.keyId, kind: "passkey" }],
                }),
            ),
        });
        const client = clientWith(api, { passkey: { ...READY, phase: "none", key: undefined } });
        expect(await client.enrolPasskey("  Work laptop  ")).toBe(true);

        const options = (credentials.create.mock.calls[0] as [CredentialCreationOptions])[0].publicKey!;
        expect(options.pubKeyCredParams).toEqual([{ type: "public-key", alg: -7 }]);
        expect(options.authenticatorSelection).toEqual({ residentKey: "preferred", userVerification: "required" });
        expect(options.attestation).toBe("none");
        expect(options.rp.id).toBe(window.location.hostname);

        const sent = (api.requestPasskey.mock.calls[0] as [Record<string, unknown>])[0];
        expect(sent).toMatchObject({
            name: "Work laptop",
            credential_id: toBase64Url(new Uint8Array([0xaa, 0xbb, 0xcc])),
            rp_id: window.location.hostname,
            origin: window.location.origin,
            synced: true,
        });
        expect(fromBase64Url(sent.public_key as string)).toHaveLength(65);
        const stored = readStoredPasskey(SESSION)!;
        expect(stored).toMatchObject({ name: "Work laptop", requestId: "kr_1" });
        expect(client.getSnapshot().passkey).toMatchObject({ phase: "awaiting_enrol", key: { keyId: stored.keyId } });
    });

    it("says what is missing when the account has no key on a phone or Mac", async () => {
        localStorage.clear();
        credentials.create.mockResolvedValue({ response: { attestationObject: attestationObject() } });
        const refused = new JournalApiError("Conflict", 409, "native_key_required", undefined, {
            error: "native_key_required",
        });
        const api = fakeApi({ requestPasskey: jest.fn().mockRejectedValue(refused) });
        const client = clientWith(api, { passkey: { ...READY, phase: "none", key: undefined } });
        expect(await client.enrolPasskey("Work laptop")).toBe(false);
        expect(client.getSnapshot().passkeyError).toContain("iPhone or Mac first");
        expect(readStoredPasskey(SESSION)).toBeUndefined();
    });

    it("does not offer to make one on a journal that does not enrol passkeys", async () => {
        localStorage.clear();
        const client = clientWith(fakeApi(), { passkey: { ...READY, offered: false, phase: "none", key: undefined } });
        expect(await client.enrolPasskey("Work laptop")).toBe(false);
        expect(credentials.create).not.toHaveBeenCalled();
    });

    it("removes itself with its own signature and forgets the passkey", async () => {
        const api = fakeApi({
            approvalKeys: jest.fn().mockResolvedValue(keysAnswer({ keys: [phone, passkeyRow({ revoked_at: 9 })] })),
        });
        const client = clientWith(api, { passkey: READY });
        expect(await client.removePasskey()).toBe(true);
        const [keyId, approval] = api.revokeApprovalKey.mock.calls[0] as [string, { statement: string }];
        expect(keyId).toBe(KEY_ID);
        expect(JSON.parse(approval.statement).subject).toEqual({ op: "revoke_key", key_id: KEY_ID });
        expect(readStoredPasskey(SESSION)).toBeUndefined();
        expect(client.getSnapshot().passkey?.phase).toBe("none");
        expect(client.getSnapshot().passkeyError).toBeUndefined();
    });

    it("drops a request that ran out, and says so", async () => {
        writeStoredPasskey(SESSION, { keyId: KEY_ID, name: "Chrome on Mac", requestId: "kr_1" });
        const client = clientWith(fakeApi({ approvalKeys: jest.fn().mockResolvedValue(keysAnswer()) }));
        await client.loadApprovalKeys();
        expect(client.getSnapshot().passkey).toMatchObject({ phase: "none", gone: "expired" });
        expect(client.getSnapshot().passkeyError).toContain("ran out");
        expect(readStoredPasskey(SESSION)).toBeUndefined();
    });
});

describe("the Coordinator lock", () => {
    it("is not turned on by a passkey alone", async () => {
        const client = clientWith(
            fakeApi({ approvalKeys: jest.fn().mockResolvedValue(keysAnswer({ keys: [passkeyRow()] })) }),
        );
        await client.loadApprovalKeys();
        expect(client.getSnapshot().approvalKeyLock).toBe(false);
    });
});

describe("which credential signs", () => {
    it("asks for the credential the journal has on record for the key, not one remembered here", async () => {
        // An entry left by an older build, with a credential id that is not this key's.
        localStorage.setItem(
            `mj_passkey:${encodeURIComponent(SESSION.serverUrl)}:${SESSION.userId}`,
            JSON.stringify({ keyId: KEY_ID, credentialId: "c3RhbGU", name: "Chrome on Mac" }),
        );
        const api = fakeApi({
            approvalKeys: jest
                .fn()
                .mockResolvedValue(keysAnswer({ keys: [phone, passkeyRow({ credential_id: "anVybmFs" })] })),
        });
        const client = clientWith(api);
        await client.loadApprovalKeys();
        await client.tapItem({ item: question(), comment: null, label: "Merge" }, "k");
        const request = (credentials.get.mock.calls[0] as [CredentialRequestOptions])[0].publicKey!;
        expect(toBase64Url(request.allowCredentials![0].id as Uint8Array)).toBe("anVybmFs");
    });

    it("signs nothing when the journal does not say which credential holds the key", async () => {
        const api = fakeApi();
        const client = clientWith(api, { passkey: { ...READY, key: { ...READY.key!, credentialId: undefined } } });
        // The buttons are not offered in that state; a tap sent anyway carries no approval.
        await client.tapItem({ item: question(), comment: null, label: "Merge" }, "k");
        expect(credentials.get).not.toHaveBeenCalled();
        expect(api.approvalNonce).not.toHaveBeenCalled();
        expect((api.postItemComment.mock.calls[0] as [number, Record<string, unknown>])[1].approval).toBeUndefined();
    });

    it("uses a passkey the account already has for this site, then sets it up like any other", async () => {
        localStorage.clear();
        const api = fakeApi({
            approvalKeys: jest.fn().mockResolvedValue(keysAnswer({ keys: [phone, passkeyRow({ device_id: null })] })),
        });
        const client = clientWith(api);
        await client.loadApprovalKeys();
        expect(client.getSnapshot().passkey).toMatchObject({
            phase: "none",
            existing: [{ keyId: KEY_ID, name: "Chrome on Mac", fingerprint: "7734f909", credentialId: "AAEC" }],
        });
        client.usePasskey("f".repeat(64)); // not one of the account's: ignored
        expect(readStoredPasskey(SESSION)).toBeUndefined();
        api.approvalKeys.mockRejectedValue(new JournalApiError("offline", 0));
        client.usePasskey(KEY_ID);
        // Shown as this browser's at once, even though the read that follows fails.
        expect(client.getSnapshot().passkey).toMatchObject({ phase: "needs_attach", key: { keyId: KEY_ID } });
        api.approvalKeys.mockResolvedValue(keysAnswer({ keys: [phone, passkeyRow({ device_id: null })] }));
        await client.loadApprovalKeys();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(client.getSnapshot().passkey).toMatchObject({ phase: "needs_attach", key: { credentialId: "AAEC" } });
        expect(credentials.get).not.toHaveBeenCalled();
    });
});

describe("when the read after a step fails", () => {
    const down = (): jest.Mock => jest.fn().mockRejectedValue(new JournalApiError("offline", 0));

    it("still waits for the phone or Mac after the journal took a new passkey, and reads again", async () => {
        jest.useFakeTimers();
        localStorage.clear();
        const cose = [
            0xa5,
            1,
            2,
            3,
            0x26,
            0x20,
            1,
            0x21,
            0x58,
            0x20,
            ...new Array<number>(32).fill(1),
            0x22,
            0x58,
            0x20,
            ...new Array<number>(32).fill(2),
        ];
        const authData = [
            ...new Array<number>(32).fill(7),
            0x45,
            0,
            0,
            0,
            0,
            ...new Array<number>(16).fill(0),
            0,
            3,
            1,
            2,
            3,
            ...cose,
        ];
        const attestationObject = new Uint8Array([
            0xa1,
            0x68,
            ...Array.from("authData", (c) => c.charCodeAt(0)),
            0x58,
            authData.length,
            ...authData,
        ]).buffer;
        credentials.create.mockResolvedValue({ response: { attestationObject } });
        const api = fakeApi({ approvalKeys: down() });
        const client = clientWith(api, { passkey: { ...READY, phase: "none", key: undefined } });
        expect(await client.enrolPasskey("Work laptop")).toBe(true);
        const stored = readStoredPasskey(SESSION)!;
        expect(client.getSnapshot().passkey).toMatchObject({
            phase: "awaiting_enrol",
            key: { keyId: stored.keyId, fingerprint: stored.keyId.slice(0, 8) },
        });
        const reads = api.approvalKeys.mock.calls.length;
        await jest.advanceTimersByTimeAsync(3000);
        expect(api.approvalKeys.mock.calls.length).toBeGreaterThan(reads);
    });

    it("waits for the phone or Mac after a 202 on attach, and is ready after a 200", async () => {
        const waiting = clientWith(
            fakeApi({
                approvalKeys: down(),
                attachApprovalKey: jest.fn().mockResolvedValue({ key: {}, attach_request: { id: "ar_1" } }),
            }),
            { passkey: { ...READY, phase: "needs_attach" } },
        );
        await waiting.attachPasskey();
        expect(waiting.getSnapshot().passkey?.phase).toBe("awaiting_attach");
        (waiting as unknown as { api: unknown }).api = undefined; // stop its reads
        const here = clientWith(fakeApi({ approvalKeys: down() }), { passkey: { ...READY, phase: "needs_attach" } });
        await here.attachPasskey();
        expect(here.getSnapshot().passkey?.phase).toBe("ready");
    });

    it("stops offering a removed passkey", async () => {
        const client = clientWith(fakeApi({ approvalKeys: down() }), { passkey: READY });
        expect(await client.removePasskey()).toBe(true);
        expect(client.getSnapshot().passkey).toMatchObject({ phase: "none" });
        expect(client.getSnapshot().passkey?.key).toBeUndefined();
        expect(readStoredPasskey(SESSION)).toBeUndefined();
    });
});
