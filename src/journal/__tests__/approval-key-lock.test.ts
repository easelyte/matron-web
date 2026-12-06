/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { COORDINATOR_LOCKED, needsApproval, parseApprovalKeyLock } from "../coordinator-consent";
import type { ClientState } from "../types";

describe("parseApprovalKeyLock", () => {
    it("is true with a live key and false with none or only revoked ones", () => {
        expect(parseApprovalKeyLock({ keys: [{ key_id: "a", revoked_at: null }] })).toBe(true);
        expect(parseApprovalKeyLock({ keys: [{ key_id: "a" }] })).toBe(true);
        expect(parseApprovalKeyLock({ keys: [{ key_id: "a", revoked_at: 5 }] })).toBe(false);
        expect(parseApprovalKeyLock({ enabled: true, keys: [] })).toBe(false);
    });

    it("counts a key live exactly while it is not revoked, as the journal does (no expiry)", () => {
        // GET /approval-keys as the journal answers it: {enabled, journal, keys, requests}.
        const key = {
            key_id: "a".repeat(64),
            public_key: "BAAA",
            alg: "ES256",
            name: "Phone",
            device_id: 7,
            enrolled_via: "password",
            created_at: 1,
            revoked_at: null,
        };
        expect(parseApprovalKeyLock({ enabled: true, journal: "chat.example", keys: [key], requests: [] })).toBe(true);
        // Keys switched off on the journal still fail closed: a guarded change needs a signature.
        expect(parseApprovalKeyLock({ enabled: false, journal: null, keys: [key], requests: [] })).toBe(true);
        expect(
            parseApprovalKeyLock({
                enabled: true,
                journal: "chat.example",
                keys: [{ ...key, revoked_at: 2 }],
                requests: [{ id: "r", key_id: "b".repeat(64), name: "Laptop", created_at: 3 }],
            }),
        ).toBe(false);
    });

    it("is undefined for an answer it cannot read", () => {
        expect(parseApprovalKeyLock(null)).toBeUndefined();
        expect(parseApprovalKeyLock({ keys: "x" })).toBeUndefined();
    });
});

describe("needsApproval", () => {
    it("matches the journal's approval refusals only", () => {
        expect(needsApproval(new JournalApiError("x", 403, "approval_required"))).toBe(true);
        expect(needsApproval(new JournalApiError("x", 400, "approval_invalid"))).toBe(true);
        expect(needsApproval(new JournalApiError("x", 403, "forbidden"))).toBe(false);
        expect(needsApproval(undefined)).toBe(false);
    });
});

function clientWith(api: Record<string, unknown>, state: Partial<ClientState> = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { api: unknown }).api = api;
    (client as unknown as { state: ClientState }).state = { ...client.getSnapshot(), ...state };
    return client;
}

describe("client approval-key lock", () => {
    it("loads the lock from GET /approval-keys", async () => {
        const client = clientWith({ approvalKeys: jest.fn().mockResolvedValue({ keys: [{ revoked_at: null }] }) });
        await client.loadApprovalKeys();
        expect(client.getSnapshot().approvalKeyLock).toBe(true);
    });

    it("treats a journal without the route as having no keys, and keeps what it knew on a blip", async () => {
        const missing = clientWith({
            approvalKeys: jest.fn().mockRejectedValue(new JournalApiError("Not found", 404, "not_found")),
        });
        await missing.loadApprovalKeys();
        expect(missing.getSnapshot().approvalKeyLock).toBe(false);

        const blip = clientWith(
            { approvalKeys: jest.fn().mockRejectedValue(new Error("offline")) },
            { approvalKeyLock: true },
        );
        await blip.loadApprovalKeys();
        expect(blip.getSnapshot().approvalKeyLock).toBe(true);
    });

    it("clears the earlier failure when a new check starts, and keeps the lock it already knew", async () => {
        const pending = new Promise(() => undefined);
        const approvalKeys = jest.fn().mockRejectedValue(new Error("offline"));
        const client = clientWith({ approvalKeys }, { approvalKeyLock: true });
        await client.loadApprovalKeys();
        expect(client.getSnapshot().approvalKeysError).toBe("Couldn't check approval keys.");

        approvalKeys.mockReturnValue(pending);
        void client.loadApprovalKeys();
        expect(client.getSnapshot().approvalKeysError).toBeUndefined();
        expect(client.getSnapshot().approvalKeyLock).toBe(true);
    });

    it("locks when a consent switch's write is refused for want of an approval", async () => {
        const client = clientWith(
            {
                putCoordinatorTransferConsent: jest
                    .fn()
                    .mockRejectedValue(new JournalApiError("needs approval", 403, "approval_required")),
            },
            { coordinatorTransferConsent: { enabled: false } },
        );
        (client as unknown as { coordinatorTransferConfirmed: boolean }).coordinatorTransferConfirmed = false;
        await client.setCoordinatorTransferConsent(true);
        expect(client.getSnapshot().approvalKeyLock).toBe(true);
        expect(client.getSnapshot().coordinatorTransferConsent).toEqual({ enabled: false, error: undefined });
    });

    it("locks when changing the Coordinator is refused for want of an approval", async () => {
        const client = clientWith({
            putCoordinator: jest
                .fn()
                .mockRejectedValue(new JournalApiError("needs approval", 403, "approval_required")),
        });
        expect(await client.setCoordinator(null)).toBe(COORDINATOR_LOCKED);
        expect(client.getSnapshot().approvalKeyLock).toBe(true);
    });

    it("drops an older answer that arrives after a newer one", async () => {
        const answers: Array<(value: unknown) => void> = [];
        const approvalKeys = jest.fn(() => new Promise((resolve) => answers.push(resolve)));
        const client = clientWith({ approvalKeys });
        const older = client.loadApprovalKeys();
        const newer = client.loadApprovalKeys();
        answers[1]({ keys: [{ revoked_at: null }] });
        await newer;
        answers[0]({ keys: [] });
        await older;
        expect(client.getSnapshot().approvalKeyLock).toBe(true);
    });

    it("keeps a lock from an approval refusal over a read that started before it", async () => {
        let answer!: (value: unknown) => void;
        const client = clientWith({
            approvalKeys: jest.fn(() => new Promise((resolve) => (answer = resolve))),
            putCoordinator: jest
                .fn()
                .mockRejectedValue(new JournalApiError("needs approval", 403, "approval_required")),
        });
        const read = client.loadApprovalKeys();
        expect(await client.setCoordinator(null)).toBe(COORDINATOR_LOCKED);
        answer({ keys: [] });
        await read;
        expect(client.getSnapshot().approvalKeyLock).toBe(true);
    });
});
