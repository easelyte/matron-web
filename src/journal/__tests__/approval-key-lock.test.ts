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

    it("shares one read between overlapping callers", async () => {
        const approvalKeys = jest.fn().mockResolvedValue({ enabled: true, keys: [] });
        const client = clientWith({ approvalKeys });
        const first = client.loadApprovalKeys();
        expect(client.loadApprovalKeys()).toBe(first);
        await first;
        expect(approvalKeys).toHaveBeenCalledTimes(1);
        expect(client.getSnapshot().approvalSetupEligible).toBe(true);
    });

    it.each([
        ["enabled with no keys", { enabled: true, keys: [] }, false, true],
        ["enabled with revoked keys", { enabled: true, keys: [{ key_id: "a", revoked_at: 5 }] }, false, true],
        [
            "live detached key",
            { enabled: true, keys: [{ key_id: "a", revoked_at: null, device_id: null }] },
            true,
            false,
        ],
        ["disabled", { enabled: false, keys: [] }, false, false],
        ["legacy", { keys: [] }, false, false],
        ["malformed row", { enabled: true, keys: [null] }, false, false],
        ["missing key ID", { enabled: true, keys: [{ revoked_at: 5 }] }, false, false],
        ["missing revocation", { enabled: true, keys: [{ key_id: "a" }] }, true, false],
        ["malformed revocation", { enabled: true, keys: [{ key_id: "a", revoked_at: "5" }] }, false, false],
        ["malformed list", { enabled: true, keys: null }, undefined, undefined],
    ])("handles %s", async (_description, response, lock, eligible) => {
        const client = clientWith(
            { approvalKeys: jest.fn().mockResolvedValue(response) },
            { approvalSetupEligible: true },
        );
        await client.loadApprovalKeys();
        expect(client.getSnapshot().approvalKeyLock).toBe(lock);
        expect(client.getSnapshot().approvalSetupEligible).toBe(eligible);
    });

    it.each([401, 423, 404, 0])("clears the invitation on read failure (%i)", async (status) => {
        const approvalKeys = jest.fn().mockRejectedValue(new JournalApiError("Unavailable", status));
        const client = clientWith({ approvalKeys }, { approvalSetupEligible: true, approvalKeyLock: true });
        await client.loadApprovalKeys();
        expect(client.getSnapshot().approvalSetupEligible).toBeUndefined();
        expect(client.getSnapshot().approvalKeyLock).toBe(status !== 404);
        expect(approvalKeys).toHaveBeenCalledTimes(status === 404 ? 1 : 2);
    });

    it("hides the invitation while a failed read is retried", async () => {
        let finishRetry!: (value: unknown) => void;
        const approvalKeys = jest
            .fn()
            .mockRejectedValueOnce(new Error("offline"))
            .mockImplementationOnce(() => new Promise((resolve) => (finishRetry = resolve)));
        const client = clientWith({ approvalKeys }, { approvalSetupEligible: true });
        const read = client.loadApprovalKeys();
        await Promise.resolve();
        await Promise.resolve();
        expect(client.getSnapshot().approvalSetupEligible).toBeUndefined();
        finishRetry({ enabled: true, keys: [] });
        await read;
        expect(client.getSnapshot().approvalSetupEligible).toBe(true);
    });

    it("drops the old response after signing out and starting a read for another account", async () => {
        let answer!: (value: unknown) => void;
        const client = clientWith(
            { approvalKeys: jest.fn(() => new Promise((resolve) => (answer = resolve))) },
            { approvalSetupEligible: true },
        );
        const oldRead = client.loadApprovalKeys();
        await Promise.resolve();
        await client.logout();
        expect(client.getSnapshot().approvalSetupEligible).toBeUndefined();
        (client as unknown as { api: unknown }).api = {
            approvalKeys: jest.fn().mockResolvedValue({ enabled: true, keys: [{ key_id: "a", revoked_at: null }] }),
        };
        await client.loadApprovalKeys();
        answer({ enabled: true, keys: [] });
        await oldRead;
        expect(client.getSnapshot().approvalKeyLock).toBe(true);
        expect(client.getSnapshot().approvalSetupEligible).toBe(false);
    });

    it("queues a shared refresh behind a read that started before the return", async () => {
        let answer!: (value: unknown) => void;
        const approvalKeys = jest
            .fn()
            .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
            .mockResolvedValueOnce({ enabled: true, keys: [{ key_id: "a", revoked_at: null }] });
        const client = clientWith({ approvalKeys });
        const beforeReturn = client.loadApprovalKeys();
        await Promise.resolve();

        const refresh = client.loadApprovalKeys(true);
        expect(client.loadApprovalKeys(true)).toBe(refresh);
        expect(client.loadApprovalKeys()).toBe(refresh);
        expect(approvalKeys).toHaveBeenCalledTimes(1);

        answer({ enabled: true, keys: [] });
        await beforeReturn;
        expect(client.getSnapshot().approvalSetupEligible).toBeUndefined();
        await refresh;
        expect(approvalKeys).toHaveBeenCalledTimes(2);
        expect(client.getSnapshot().approvalSetupEligible).toBe(false);
    });

    it("blocks approval-key refreshes while logout waits for the database reset", async () => {
        let finishReset!: () => void;
        const reset = jest.fn(() => new Promise<void>((resolve) => (finishReset = resolve)));
        const approvalKeys = jest.fn().mockResolvedValue({ enabled: true, keys: [] });
        const client = clientWith({ approvalKeys }, { approvalSetupEligible: true });
        (client as unknown as { database: unknown }).database = { reset, close: jest.fn() };

        const logout = client.logout();
        try {
            expect(reset).toHaveBeenCalledTimes(1);
            await client.loadApprovalKeys(true);
            expect(approvalKeys).not.toHaveBeenCalled();
            expect(client.getSnapshot().approvalSetupEligible).toBeUndefined();
        } finally {
            finishReset();
            await logout;
        }
    });

    it("refreshes after an invalid approval even when a read is already in flight", async () => {
        let answer!: (value: unknown) => void;
        const approvalKeys = jest
            .fn()
            .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
            .mockResolvedValueOnce({ enabled: true, keys: [{ key_id: "a", revoked_at: null }] });
        const client = clientWith({
            approvalKeys,
            putCoordinator: jest
                .fn()
                .mockRejectedValue(new JournalApiError("invalid approval", 400, "approval_invalid")),
        });
        const oldRead = client.loadApprovalKeys();
        await Promise.resolve();
        await client.setCoordinator(null);
        await client.loadApprovalKeys();
        answer({ enabled: true, keys: [] });
        await oldRead;
        expect(approvalKeys).toHaveBeenCalledTimes(2);
        expect(client.getSnapshot().approvalSetupEligible).toBe(false);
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
        answer({ enabled: true, keys: [] });
        await read;
        expect(client.getSnapshot().approvalKeyLock).toBe(true);
        expect(client.getSnapshot().approvalSetupEligible).toBe(false);
    });
});
