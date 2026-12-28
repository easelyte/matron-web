/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from "node:util";

import { inertMediaType, JournalApi, JournalApiError } from "../../../src/journal/api";
import { MatronJournalClient } from "../../../src/journal/client";
import { JournalConnection } from "../../../src/journal/connection";
import { JournalDatabase } from "../../../src/journal/database";
import { isImageAttachment } from "../../../src/journal/tracker/ItemAttachments";
import { type Session } from "../../../src/journal/types";

const SESSION_KEY = "matron_journal_session_v1";

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token-a",
    deviceId: 7,
    userId: 2,
    username: "alice",
};

function fakeDatabase(): Record<string, jest.Mock> {
    return {
        expireToolLogs: jest.fn().mockResolvedValue(undefined),
        cursor: jest.fn().mockResolvedValue(1),
        conversations: jest.fn().mockResolvedValue([]),
        replaceWithSnapshot: jest.fn().mockResolvedValue(undefined),
        events: jest.fn().mockResolvedValue([]),
        outbox: jest.fn().mockResolvedValue([]),
        putHistory: jest.fn().mockResolvedValue(undefined),
        markLocallyRead: jest.fn().mockResolvedValue(undefined),
        reconcilePersistedOwnMessages: jest.fn().mockResolvedValue([]),
        reset: jest.fn().mockResolvedValue(undefined),
        close: jest.fn(),
    };
}

async function signedIn(): Promise<MatronJournalClient> {
    jest.spyOn(JournalDatabase, "open").mockResolvedValue(fakeDatabase() as unknown as JournalDatabase);
    jest.spyOn(JournalApi.prototype, "snapshot").mockResolvedValue({ seq: 2, conversations: [] });
    jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({ events: [] });
    jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
    jest.spyOn(JournalConnection.prototype, "stop").mockImplementation(() => undefined);
    localStorage.setItem(SESSION_KEY, JSON.stringify(SESSION));
    const client = new MatronJournalClient();
    await (client as unknown as { startSession(session: Session): Promise<void> }).startSession(SESSION);
    return client;
}

describe("Sign out", () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it("revokes this device on the journal before signing out locally", async () => {
        const client = await signedIn();
        const revoke = jest.spyOn(JournalApi.prototype, "revokeDevice").mockResolvedValue(undefined);

        await client.signOut();

        expect(revoke).toHaveBeenCalledWith(7);
        expect(client.getSnapshot().phase).toBe("signed-out");
        expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    });

    it("still signs out when the journal refuses or cannot be reached", async () => {
        const client = await signedIn();
        jest.spyOn(JournalApi.prototype, "revokeDevice").mockRejectedValue(new JournalApiError("offline", 0));

        await client.signOut();

        expect(client.getSnapshot().phase).toBe("signed-out");
    });

    it("does not wait on a journal that never answers", async () => {
        const client = await signedIn();
        jest.useFakeTimers();
        jest.spyOn(JournalApi.prototype, "revokeDevice").mockReturnValue(new Promise(() => undefined));

        const done = client.signOut();
        await jest.advanceTimersByTimeAsync(3000);
        await done;

        expect(client.getSnapshot().phase).toBe("signed-out");
    });

    // Sign out revokes this device's token on the journal. A change to a Coordinator approval
    // switch that has not been saved by then would be refused, so the switch would stay as it was.
    describe("with a Coordinator approval switch still saving", () => {
        const OFF = { auto_approve_coordinator_spawns: false };
        const ON = { auto_approve_coordinator_spawns: true };
        type Answer = { resolve(value: unknown): void; reject(error: Error): void };

        async function signedInWithSwitches(on: boolean): Promise<MatronJournalClient> {
            const client = await signedIn();
            jest.spyOn(JournalApi.prototype, "settings").mockResolvedValue({
                notices: true,
                auto_approve_coordinator_spawns: on,
            });
            jest.spyOn(JournalApi.prototype, "coordinator").mockResolvedValue({
                convo_id: null,
                consent: on,
                transfer_consent: on,
            } as never);
            await client.loadSettings();
            await client.loadCoordinatorConsent();
            return client;
        }

        // Each call waits here until the test answers it. Like fetch, a call given a signal is
        // rejected the moment that signal aborts; `abortable: false` is a build that cannot abort.
        function held(
            method: "patchSettings" | "putCoordinatorConsent" | "putCoordinatorTransferConsent",
            { abortable = true } = {},
        ): { calls: jest.SpyInstance; answers: Answer[] } {
            const answers: Answer[] = [];
            const calls = jest.spyOn(JournalApi.prototype, method).mockImplementation(
                ((_body: unknown, signal?: AbortSignal) =>
                    new Promise((resolve, reject) => {
                        answers.push({ resolve, reject });
                        if (abortable)
                            signal?.addEventListener("abort", () => reject(new JournalApiError("aborted", 0)));
                    })) as never,
            );
            return { calls, answers };
        }

        const revoked = (): jest.SpyInstance =>
            jest.spyOn(JournalApi.prototype, "revokeDevice").mockResolvedValue(undefined);

        const settle = async (): Promise<void> => {
            for (let i = 0; i < 20; i += 1) await Promise.resolve();
        };

        it("saves an auto-approval off before it revokes this device", async () => {
            const client = await signedInWithSwitches(true);
            const { calls, answers } = held("patchSettings");
            const revoke = revoked();

            const off = client.patchUserSettings(OFF);
            const done = client.signOut();
            await settle();
            expect(revoke).not.toHaveBeenCalled();
            expect(client.getSnapshot().phase).toBe("signed-in");

            answers[0].resolve({ notices: true, ...OFF });
            await done;

            await expect(off).resolves.toBe(true);
            expect(calls.mock.calls).toEqual([[OFF]]);
            expect(revoke).toHaveBeenCalledWith(7);
            expect(client.getSnapshot().phase).toBe("signed-out");
            expect(client.getSnapshot().connectionError).toBeUndefined();
        });

        it("sends an off that is waiting behind an earlier save before it revokes this device", async () => {
            const client = await signedInWithSwitches(false);
            const { calls, answers } = held("patchSettings");
            const revoke = revoked();

            void client.patchUserSettings(ON);
            const off = client.patchUserSettings(OFF);
            const done = client.signOut();
            await settle();
            answers[0].resolve({ notices: true, ...ON });
            await settle();
            expect(calls.mock.calls).toEqual([[ON, expect.any(AbortSignal)], [OFF]]);
            expect(revoke).not.toHaveBeenCalled();

            answers[1].resolve({ notices: true, ...OFF });
            await done;

            await expect(off).resolves.toBe(true);
            expect(calls.mock.invocationCallOrder[1]).toBeLessThan(revoke.mock.invocationCallOrder[0]);
            expect(client.getSnapshot().phase).toBe("signed-out");
        });

        it.each([
            ["consent", "putCoordinatorConsent", "setCoordinatorConsent", { consent: false }],
            [
                "transfers",
                "putCoordinatorTransferConsent",
                "setCoordinatorTransferConsent",
                { transfer_consent: false },
            ],
        ] as const)("sends a waiting %s off before it revokes this device", async (_key, put, set, stored) => {
            const client = await signedInWithSwitches(false);
            const { calls, answers } = held(put);
            const revoke = revoked();

            void client[set](true);
            void client[set](false);
            const done = client.signOut();
            await settle();
            answers[0].resolve({});
            await settle();
            expect(calls.mock.calls).toEqual([[true, expect.any(AbortSignal)], [false]]);
            expect(revoke).not.toHaveBeenCalled();

            answers[1].resolve(stored);
            await done;

            expect(calls.mock.invocationCallOrder[1]).toBeLessThan(revoke.mock.invocationCallOrder[0]);
            expect(client.getSnapshot().phase).toBe("signed-out");
            expect(client.getSnapshot().connectionError).toBeUndefined();
        });

        it.each([
            ["consent", "putCoordinatorConsent", "setCoordinatorConsent"],
            ["transfers", "putCoordinatorTransferConsent", "setCoordinatorTransferConsent"],
        ] as const)("stays signed in when a %s off could not be saved", async (key, put, set) => {
            const client = await signedInWithSwitches(true);
            const { answers } = held(put);
            const revoke = revoked();

            void client[set](false);
            const done = client.signOut();
            await settle();
            answers[0].reject(new JournalApiError("offline", 0));
            await done;

            expect(revoke).not.toHaveBeenCalled();
            expect(client.getSnapshot().phase).toBe("signed-in");
            expect(client.getSnapshot().signOutUnsaved).toEqual([key]);
        });

        it("stays signed in and names the switch when the auto-approval off could not be saved", async () => {
            const client = await signedInWithSwitches(true);
            const { answers } = held("patchSettings");
            const revoke = revoked();

            void client.patchUserSettings(OFF);
            const done = client.signOut();
            await settle();
            answers[0].reject(new JournalApiError("offline", 0));
            await done;

            expect(revoke).not.toHaveBeenCalled();
            expect(client.getSnapshot().phase).toBe("signed-in");
            expect(client.getSnapshot().signOutUnsaved).toEqual(["spawnApproval"]);

            client.dismissSignOutPrompt();
            expect(client.getSnapshot().signOutUnsaved).toBeUndefined();
            expect(client.getSnapshot().phase).toBe("signed-in");
        });

        it("waits only so long for the off, then stops and asks", async () => {
            const client = await signedInWithSwitches(true);
            held("patchSettings");
            const revoke = revoked();
            jest.useFakeTimers();

            void client.patchUserSettings(OFF);
            const done = client.signOut();
            await jest.advanceTimersByTimeAsync(2999);
            expect(client.getSnapshot().signOutUnsaved).toBeUndefined();
            await jest.advanceTimersByTimeAsync(1);
            await done;

            expect(revoke).not.toHaveBeenCalled();
            expect(client.getSnapshot().phase).toBe("signed-in");
            expect(client.getSnapshot().signOutUnsaved).toEqual(["spawnApproval"]);
        });

        it("Try again sends the off again and signs out once it is saved", async () => {
            const client = await signedInWithSwitches(true);
            const { calls, answers } = held("patchSettings");
            const revoke = revoked();
            void client.patchUserSettings(OFF);
            const stopped = client.signOut();
            await settle();
            answers[0].reject(new JournalApiError("offline", 0));
            await stopped;

            const done = client.retrySignOut();
            await settle();
            expect(calls.mock.calls).toEqual([[OFF], [OFF]]);
            // The prompt stays up while the retry is on its way.
            expect(client.getSnapshot().signOutUnsaved).toEqual(["spawnApproval"]);
            expect(revoke).not.toHaveBeenCalled();
            answers[1].resolve({ notices: true, ...OFF });
            await done;

            expect(revoke).toHaveBeenCalledWith(7);
            expect(client.getSnapshot().phase).toBe("signed-out");
            expect(client.getSnapshot().connectionError).toBeUndefined();
        });

        it("Try again only waits again for an off that is still on its way", async () => {
            const client = await signedInWithSwitches(true);
            const { calls, answers } = held("patchSettings");
            const revoke = revoked();
            jest.useFakeTimers();
            void client.patchUserSettings(OFF);
            const stopped = client.signOut();
            await jest.advanceTimersByTimeAsync(3000);
            await stopped;

            const done = client.retrySignOut();
            await jest.advanceTimersByTimeAsync(100);
            answers[0].resolve({ notices: true, ...OFF });
            await jest.advanceTimersByTimeAsync(0);
            await done;

            expect(calls.mock.calls).toEqual([[OFF]]);
            expect(revoke).toHaveBeenCalledWith(7);
            expect(client.getSnapshot().phase).toBe("signed-out");
        });

        it("Sign out anyway signs out and the sign-in page says what may still be on", async () => {
            const client = await signedInWithSwitches(true);
            const { answers } = held("patchSettings");
            const consent = held("putCoordinatorConsent");
            const revoke = revoked();
            void client.patchUserSettings(OFF);
            void client.setCoordinatorConsent(false);
            const stopped = client.signOut();
            await settle();
            answers[0].reject(new JournalApiError("offline", 0));
            consent.answers[0].reject(new JournalApiError("offline", 0));
            await stopped;
            expect(client.getSnapshot().signOutUnsaved).toEqual(["consent", "spawnApproval"]);

            await client.signOutAnyway();

            expect(revoke).toHaveBeenCalledWith(7);
            expect(client.getSnapshot().phase).toBe("signed-out");
            expect(client.getSnapshot().connectionError).toBe(
                "Coordinator approval of chats and spawns and Auto-approval may still be on. Sign in and check Settings.",
            );
        });

        // The three switches, each as "send this value" and the request it makes.
        const SWITCHES = [
            [
                "auto-approval",
                "patchSettings",
                (client: MatronJournalClient, on: boolean) => void client.patchUserSettings(on ? ON : OFF),
                (on: boolean) => (on ? ON : OFF),
            ],
            [
                "consent",
                "putCoordinatorConsent",
                (client: MatronJournalClient, on: boolean) => void client.setCoordinatorConsent(on),
                (on: boolean) => on,
            ],
            [
                "transfers",
                "putCoordinatorTransferConsent",
                (client: MatronJournalClient, on: boolean) => void client.setCoordinatorTransferConsent(on),
                (on: boolean) => on,
            ],
        ] as const;

        // The local database is wiped before the session's API is dropped: hold the wipe open.
        function heldWipe(client: MatronJournalClient): () => void {
            let finish: () => void = () => undefined;
            const database = (client as unknown as { database: { reset: jest.Mock } }).database;
            database.reset = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
            return () => finish();
        }

        it.each(SWITCHES)(
            "calls off an %s on that is still on its way when the session ends",
            async (_name, method, send, body) => {
                const client = await signedInWithSwitches(false);
                const { calls } = held(method);

                send(client, true);
                await settle();
                const signal = calls.mock.calls[0][1] as AbortSignal;
                expect(calls.mock.calls).toEqual([[body(true), expect.any(AbortSignal)]]);
                expect(signal.aborted).toBe(false);

                await client.logout();

                expect(signal.aborted).toBe(true);
            },
        );

        const READS = [
            [...SWITCHES[0], "settings"],
            [...SWITCHES[1], "coordinator"],
            [...SWITCHES[2], "coordinator"],
        ] as const;

        // The same browser signs in again and the journal says hello.
        async function signInAgain(client: MatronJournalClient): Promise<void> {
            const internals = client as unknown as {
                startSession(session: Session): Promise<void>;
                handleReady(hello?: unknown): Promise<void>;
            };
            localStorage.setItem(SESSION_KEY, JSON.stringify(SESSION));
            await internals.startSession(SESSION);
            await internals.handleReady({ coordinator_convo_id: null });
            await settle();
        }

        it.each(READS)(
            "reads nothing with the old token when sign-out cuts an %s on short",
            async (_name, method, send, _body, read) => {
                const client = await signedInWithSwitches(false);
                held(method);
                const finishWipe = heldWipe(client);
                send(client, true);
                await settle();
                const reads = jest.spyOn(JournalApi.prototype, read).mockClear();

                // The abort rejects the request at once, while the old session is still ending.
                const out = client.logout();
                await settle();
                expect(reads).not.toHaveBeenCalled();
                finishWipe();
                await out;
                await settle();
                expect(reads).not.toHaveBeenCalled();
            },
        );

        it.each(READS)(
            "reads the %s switch again when a build that cannot abort hears the old on after the next sign-in",
            async (_name, method, send, _body, read) => {
                const client = await signedInWithSwitches(false);
                const { answers } = held(method, { abortable: false });
                send(client, true);
                await settle();
                await client.logout();
                await signInAgain(client);
                const reads = jest.spyOn(JournalApi.prototype, read).mockClear();

                answers[0].resolve({});
                await settle();

                expect(reads).toHaveBeenCalledTimes(1);
            },
        );

        it.each(SWITCHES)("reads nothing when an old %s on is answered while signed out", async (...row) => {
            const [, method, send] = row;
            const client = await signedInWithSwitches(false);
            const { answers } = held(method, { abortable: false });
            send(client, true);
            await settle();
            await client.logout();
            const settings = jest.spyOn(JournalApi.prototype, "settings").mockClear();
            const coordinator = jest.spyOn(JournalApi.prototype, "coordinator").mockClear();

            answers[0].resolve({});
            await settle();

            expect(settings).not.toHaveBeenCalled();
            expect(coordinator).not.toHaveBeenCalled();
        });

        it.each(SWITCHES)(
            "does not send a waiting %s on once sign-out has begun, even before the session is gone",
            async (_name, method, send, body) => {
                const client = await signedInWithSwitches(true);
                const { calls, answers } = held(method);
                const finishWipe = heldWipe(client);

                send(client, false);
                send(client, true);
                await settle();
                const out = client.logout();
                await settle();
                answers[0].resolve({});
                await settle();

                expect(calls.mock.calls).toEqual([[body(false)]]);
                finishWipe();
                await out;
                await settle();
                expect(calls.mock.calls).toEqual([[body(false)]]);
            },
        );

        it.each(SWITCHES)("still sends a waiting %s off once sign-out has begun", async (_name, method, send, body) => {
            const client = await signedInWithSwitches(false);
            const { calls, answers } = held(method);
            const finishWipe = heldWipe(client);

            send(client, true);
            send(client, false);
            await settle();
            const out = client.logout();
            await settle();
            answers[0].resolve({});
            finishWipe();
            await out;
            await settle();

            expect(calls.mock.calls).toEqual([[body(true), expect.any(AbortSignal)], [body(false)]]);
        });

        it("signs out without asking when it was turning auto-approval on that failed", async () => {
            const client = await signedInWithSwitches(false);
            const { answers } = held("patchSettings");
            const revoke = revoked();

            void client.patchUserSettings(ON);
            const done = client.signOut();
            await settle();
            answers[0].reject(new JournalApiError("offline", 0));
            await done;

            expect(revoke).toHaveBeenCalledWith(7);
            expect(client.getSnapshot().phase).toBe("signed-out");
            expect(client.getSnapshot().connectionError).toBeUndefined();
        });

        it.each(SWITCHES)(
            "asks about an %s off made while Sign out waited for an earlier on that never answers",
            async (_name, method, send) => {
                const client = await signedInWithSwitches(false);
                held(method);
                const revoke = revoked();
                jest.useFakeTimers();

                send(client, true);
                const done = client.signOut();
                await jest.advanceTimersByTimeAsync(1000);
                send(client, false);
                await jest.advanceTimersByTimeAsync(2000);
                await done;

                expect(revoke).not.toHaveBeenCalled();
                expect(client.getSnapshot().phase).toBe("signed-in");
                expect(client.getSnapshot().signOutUnsaved).toHaveLength(1);
            },
        );

        it("waits for an off made on another switch while Sign out waited, within the same time", async () => {
            const client = await signedInWithSwitches(true);
            const transfers = held("putCoordinatorTransferConsent");
            held("patchSettings");
            const revoke = revoked();
            jest.useFakeTimers();

            void client.setCoordinatorTransferConsent(false);
            const done = client.signOut();
            await jest.advanceTimersByTimeAsync(1000);
            void client.patchUserSettings(OFF);
            transfers.answers[0].resolve({});
            await jest.advanceTimersByTimeAsync(1999);
            expect(revoke).not.toHaveBeenCalled();
            expect(client.getSnapshot().signOutUnsaved).toBeUndefined();
            await jest.advanceTimersByTimeAsync(1);
            await done;

            expect(revoke).not.toHaveBeenCalled();
            expect(client.getSnapshot().phase).toBe("signed-in");
            expect(client.getSnapshot().signOutUnsaved).toEqual(["spawnApproval"]);
        });

        it("does not ask about an off when a later on is what is still saving at the end of the wait", async () => {
            const client = await signedInWithSwitches(true);
            const { answers } = held("patchSettings");
            const revoke = revoked();
            jest.useFakeTimers();

            void client.patchUserSettings(OFF);
            const done = client.signOut();
            await jest.advanceTimersByTimeAsync(1000);
            void client.patchUserSettings(ON);
            answers[0].reject(new JournalApiError("offline", 0));
            await jest.advanceTimersByTimeAsync(2000);
            await done;

            expect(client.getSnapshot().signOutUnsaved).toBeUndefined();
            expect(revoke).toHaveBeenCalledWith(7);
        });

        it.each(READS)(
            "reads the %s switch again when an old off is answered after the next sign-in",
            async (_name, method, send, _body, read) => {
                const client = await signedInWithSwitches(true);
                const { answers } = held(method);
                send(client, false);
                await settle();
                await client.logout();
                await signInAgain(client);
                const reads = jest.spyOn(JournalApi.prototype, read).mockClear();

                answers[0].resolve({});
                await settle();

                expect(reads).toHaveBeenCalledTimes(1);
            },
        );

        it.each(READS)(
            "reads the %s switch again only after a newer change to it has finished saving",
            async (_name, method, send, _body, read) => {
                const client = await signedInWithSwitches(false);
                const { answers } = held(method, { abortable: false });
                send(client, true);
                await settle();
                await client.logout();
                jest.spyOn(JournalApi.prototype, "settings").mockResolvedValue({
                    notices: true,
                    auto_approve_coordinator_spawns: true,
                });
                jest.spyOn(JournalApi.prototype, "coordinator").mockResolvedValue({
                    convo_id: null,
                    consent: true,
                    transfer_consent: true,
                } as never);
                await signInAgain(client);
                await client.loadSettings();
                await client.loadCoordinatorConsent();
                const reads = jest.spyOn(JournalApi.prototype, read).mockClear();

                send(client, false);
                await settle();
                answers[0].resolve({});
                await settle();
                expect(reads).not.toHaveBeenCalled();

                expect(answers).toHaveLength(2);
                answers[1].reject(new JournalApiError("offline", 0));
                await settle();
                expect(reads).toHaveBeenCalledTimes(1);
            },
        );

        it("asks about an off on another switch that failed while Sign out still waited", async () => {
            const client = await signedInWithSwitches(true);
            const transfers = held("putCoordinatorTransferConsent");
            const settings = held("patchSettings");
            const revoke = revoked();

            void client.setCoordinatorTransferConsent(false);
            const done = client.signOut();
            await settle();
            void client.patchUserSettings(OFF);
            await settle();
            settings.answers[0].reject(new JournalApiError("offline", 0));
            await settle();
            transfers.answers[0].resolve({});
            await done;

            expect(revoke).not.toHaveBeenCalled();
            expect(client.getSnapshot().phase).toBe("signed-in");
            expect(client.getSnapshot().signOutUnsaved).toEqual(["spawnApproval"]);
        });

        it("does not ask about an off that failed when the switch was turned back on and saved meanwhile", async () => {
            const client = await signedInWithSwitches(true);
            const transfers = held("putCoordinatorTransferConsent");
            const settings = held("patchSettings");
            const revoke = revoked();

            void client.setCoordinatorTransferConsent(false);
            void client.patchUserSettings(OFF);
            const done = client.signOut();
            await settle();
            settings.answers[0].reject(new JournalApiError("offline", 0));
            await settle();
            void client.patchUserSettings(ON);
            await settle();
            settings.answers[1].resolve({ notices: true, ...ON });
            await settle();
            transfers.answers[0].resolve({});
            await done;

            expect(client.getSnapshot().signOutUnsaved).toBeUndefined();
            expect(revoke).toHaveBeenCalledTimes(1);
            expect(client.getSnapshot().phase).toBe("signed-out");
        });

        it("ends the session once when Sign out is asked for again while it waits", async () => {
            const client = await signedInWithSwitches(true);
            const { answers } = held("patchSettings");
            const revoke = revoked();

            void client.patchUserSettings(OFF);
            const first = client.signOut();
            const second = client.signOut();
            await settle();
            answers[0].resolve({ notices: true, ...OFF });
            await Promise.all([first, second]);

            expect(revoke).toHaveBeenCalledTimes(1);
            expect(client.getSnapshot().phase).toBe("signed-out");
        });

        it.each(READS)(
            "reads the %s switch once more when a change to it came and failed while the re-read was out",
            async (_name, method, send, _body, read) => {
                const client = await signedInWithSwitches(false);
                const { answers } = held(method, { abortable: false });
                send(client, true);
                await settle();
                await client.logout();
                jest.spyOn(JournalApi.prototype, "settings").mockResolvedValue({
                    notices: true,
                    auto_approve_coordinator_spawns: true,
                });
                jest.spyOn(JournalApi.prototype, "coordinator").mockResolvedValue({
                    convo_id: null,
                    consent: true,
                    transfer_consent: true,
                } as never);
                await signInAgain(client);
                await client.loadSettings();
                await client.loadCoordinatorConsent();
                let answerRead: (value: unknown) => void = () => undefined;
                const reads = jest
                    .spyOn(JournalApi.prototype, read)
                    .mockClear()
                    .mockImplementationOnce((() => new Promise((resolve) => (answerRead = resolve))) as never);

                answers[0].resolve({});
                await settle();
                expect(reads).toHaveBeenCalledTimes(1);
                send(client, false);
                await settle();
                answers[1].reject(new JournalApiError("offline", 0));
                await settle();
                expect(reads).toHaveBeenCalledTimes(1);

                answerRead({});
                await settle();
                expect(reads).toHaveBeenCalledTimes(2);
            },
        );

        it.each([SWITCHES[1], SWITCHES[2]])(
            "Try again sends the %s off again even when the switch already shows off",
            async (key, method, send, body) => {
                const client = await signedInWithSwitches(false);
                const { calls, answers } = held(method);
                const revoke = revoked();

                // The on is lost and the off behind it fails: the switch goes back to off, as last
                // confirmed, while the journal may have taken the on.
                send(client, true);
                send(client, false);
                const done = client.signOut();
                await settle();
                answers[0].reject(new JournalApiError("offline", 0));
                await settle();
                answers[1].reject(new JournalApiError("offline", 0));
                await done;
                expect(client.getSnapshot().signOutUnsaved).toEqual([key]);

                const again = client.retrySignOut();
                await settle();
                expect(calls.mock.calls).toHaveLength(3);
                expect(calls.mock.calls[2]).toEqual([body(false)]);
                expect(revoke).not.toHaveBeenCalled();
                answers[2].resolve({});
                await again;

                expect(revoke).toHaveBeenCalledTimes(1);
                expect(client.getSnapshot().phase).toBe("signed-out");
                expect(client.getSnapshot().connectionError).toBeUndefined();
            },
        );

        it("reads auto-approval once more when a change to another setting came while the re-read was out", async () => {
            const client = await signedInWithSwitches(false);
            const { answers } = held("patchSettings", { abortable: false });
            void client.patchUserSettings(ON);
            await settle();
            await client.logout();
            await signInAgain(client);
            await client.loadSettings();
            let answerRead: (value: unknown) => void = () => undefined;
            const reads = jest
                .spyOn(JournalApi.prototype, "settings")
                .mockClear()
                .mockImplementationOnce((() => new Promise((resolve) => (answerRead = resolve))) as never);

            answers[0].resolve({});
            await settle();
            expect(reads).toHaveBeenCalledTimes(1);
            void client.setNoticesSetting(false);
            await settle();

            // Not while that change is still saving: the read would be older than it too.
            answerRead({});
            await settle();
            expect(reads).toHaveBeenCalledTimes(1);
            answers[1].reject(new JournalApiError("offline", 0));
            await settle();
            expect(reads).toHaveBeenCalledTimes(2);
        });

        it("stops reading and shows the last answer when two old auto-approval saves are answered after the next sign-in", async () => {
            const client = await signedInWithSwitches(false);
            const { calls, answers } = held("patchSettings", { abortable: false });
            void client.patchUserSettings(ON);
            void client.patchUserSettings(OFF);
            await settle();
            await client.logout();
            await signInAgain(client);
            await client.loadSettings();
            // Every read from here on waits for the test, and is answered in the order it was sent.
            const pending: ((value: unknown) => void)[] = [];
            const reads = jest
                .spyOn(JournalApi.prototype, "settings")
                .mockClear()
                .mockImplementation((() => new Promise((resolve) => pending.push(resolve))) as never);

            answers[0].resolve({});
            await settle();
            expect(calls).toHaveBeenCalledTimes(2);
            answers[1].resolve({});
            await settle();
            for (let i = 0; i < 10 && pending.length; i += 1) {
                pending.shift()?.({ notices: true, auto_approve_coordinator_spawns: true });
                await settle();
            }

            expect(pending).toHaveLength(0);
            expect(reads.mock.calls.length).toBeLessThanOrEqual(2);
            expect(client.getSnapshot().userSettings?.auto_approve_coordinator_spawns).toBe(true);
        });

        it("still shows a notices save that was pending when the re-read was asked for", async () => {
            const client = await signedInWithSwitches(false);
            const { answers } = held("patchSettings", { abortable: false });
            void client.patchUserSettings(ON);
            await settle();
            await client.logout();
            await signInAgain(client);
            await client.loadSettings();
            const reads = jest
                .spyOn(JournalApi.prototype, "settings")
                .mockClear()
                .mockResolvedValue({ notices: false, auto_approve_coordinator_spawns: true });

            void client.setNoticesSetting(false);
            await settle();
            answers[0].resolve({});
            await settle();
            expect(reads).not.toHaveBeenCalled();

            answers[1].resolve({ notices: false, auto_approve_coordinator_spawns: true });
            await settle();
            expect(reads).toHaveBeenCalledTimes(1);
            expect(client.getSnapshot().userSettings).toMatchObject({
                notices: false,
                auto_approve_coordinator_spawns: true,
            });
        });

        it("runs one re-read at a time when two old requests are answered together", async () => {
            const client = await signedInWithSwitches(false);
            const consent = held("putCoordinatorConsent", { abortable: false });
            const transfers = held("putCoordinatorTransferConsent", { abortable: false });
            void client.setCoordinatorConsent(true);
            void client.setCoordinatorTransferConsent(true);
            await settle();
            await client.logout();
            await signInAgain(client);
            let answerRead: (value: unknown) => void = () => undefined;
            const reads = jest
                .spyOn(JournalApi.prototype, "coordinator")
                .mockClear()
                .mockImplementationOnce((() => new Promise((resolve) => (answerRead = resolve))) as never);

            consent.answers[0].resolve({});
            await settle();
            transfers.answers[0].resolve({});
            await settle();
            expect(reads).toHaveBeenCalledTimes(1);

            // The second answer came after the read was sent, so the same re-read reads once more.
            answerRead({});
            await settle();
            expect(reads).toHaveBeenCalledTimes(2);
        });

        it("Try again does not send an off again that was saved after the prompt came up", async () => {
            const client = await signedInWithSwitches(true);
            const { calls, answers } = held("patchSettings");
            const revoke = revoked();
            jest.useFakeTimers();

            void client.patchUserSettings(OFF);
            const done = client.signOut();
            await jest.advanceTimersByTimeAsync(3000);
            await done;
            expect(client.getSnapshot().signOutUnsaved).toEqual(["spawnApproval"]);
            answers[0].resolve({ notices: true, ...OFF });
            await jest.advanceTimersByTimeAsync(0);

            await client.retrySignOut();

            expect(calls).toHaveBeenCalledTimes(1);
            expect(revoke).toHaveBeenCalledTimes(1);
            expect(client.getSnapshot().phase).toBe("signed-out");
        });

        it("Sign out anyway does not warn about an off that was saved after the prompt came up", async () => {
            const client = await signedInWithSwitches(true);
            const { answers } = held("patchSettings");
            revoked();
            jest.useFakeTimers();

            void client.patchUserSettings(OFF);
            const done = client.signOut();
            await jest.advanceTimersByTimeAsync(3000);
            await done;
            answers[0].resolve({ notices: true, ...OFF });
            await jest.advanceTimersByTimeAsync(0);

            await client.signOutAnyway();

            expect(client.getSnapshot().phase).toBe("signed-out");
            expect(client.getSnapshot().connectionError).toBeUndefined();
        });

        it("signs the next session out even when the one before was still waiting to sign out", async () => {
            const client = await signedInWithSwitches(true);
            held("patchSettings");
            const revoke = revoked();

            void client.patchUserSettings(OFF);
            void client.signOut();
            await settle();
            await client.logout();
            await signInAgain(client);
            expect(client.getSnapshot().phase).toBe("signed-in");

            await client.signOut();

            expect(revoke).toHaveBeenCalledTimes(1);
            expect(client.getSnapshot().phase).toBe("signed-out");
        });

        it.each(SWITCHES)("does not send an %s on that was tapped while the session was ending", async (...row) => {
            const [, method, send, body] = row;
            const client = await signedInWithSwitches(true);
            const { calls, answers } = held(method);
            const finishWipe = heldWipe(client);

            send(client, false);
            await settle();
            const out = client.logout();
            await settle();
            send(client, true);
            await settle();
            finishWipe();
            await out;
            answers[0].resolve({});
            await settle();

            expect(calls.mock.calls).toEqual([[body(false)]]);
        });

        it("joins the sign-out that is already ending the session when asked again during the wipe", async () => {
            const client = await signedInWithSwitches(true);
            const revoke = revoked();
            const finishWipe = heldWipe(client);

            const first = client.signOut();
            await settle();
            const second = client.signOut();
            await settle();
            finishWipe();
            await Promise.all([first, second]);

            expect(revoke).toHaveBeenCalledTimes(1);
            expect(client.getSnapshot().phase).toBe("signed-out");
        });

        it.each(SWITCHES)("sends an %s on in the next session after a logout that failed", async (...row) => {
            const [, method, send, body] = row;
            const client = await signedInWithSwitches(false);
            const { calls } = held(method);
            const seen = (client as unknown as { seen: { reset(): void } }).seen;
            const reset = jest.spyOn(seen, "reset").mockImplementationOnce(() => {
                throw new Error("storage is unavailable");
            });
            await expect(client.logout()).rejects.toThrow("storage is unavailable");
            reset.mockRestore();
            await signInAgain(client);
            await client.loadSettings();
            await client.loadCoordinatorConsent();

            send(client, true);
            await settle();

            expect(calls.mock.calls).toEqual([[body(true), expect.any(AbortSignal)]]);
        });

        it("does not wait or ask for an off that already failed before Sign out", async () => {
            const client = await signedInWithSwitches(true);
            jest.spyOn(JournalApi.prototype, "patchSettings").mockRejectedValue(new JournalApiError("offline", 0));
            const revoke = revoked();

            await expect(client.patchUserSettings(OFF)).resolves.toBe(false);
            await client.signOut();

            expect(revoke).toHaveBeenCalledWith(7);
            expect(client.getSnapshot().phase).toBe("signed-out");
            expect(client.getSnapshot().connectionError).toBeUndefined();
        });
    });

    it("signs this tab out when another tab signs out", async () => {
        const client = await signedIn();

        localStorage.removeItem(SESSION_KEY);
        window.dispatchEvent(new StorageEvent("storage", { key: SESSION_KEY, newValue: null }));
        await Promise.resolve();

        expect(client.getSnapshot().phase).toBe("signed-out");
    });

    it("signs this tab out when another tab signs in as someone else", async () => {
        const client = await signedIn();

        const other = { ...SESSION, token: "token-b", userId: 3, username: "bob" };
        localStorage.setItem(SESSION_KEY, JSON.stringify(other));
        window.dispatchEvent(new StorageEvent("storage", { key: SESSION_KEY, newValue: JSON.stringify(other) }));
        await Promise.resolve();

        expect(client.getSnapshot().phase).toBe("signed-out");
    });

    it("keeps this tab signed in when the stored session is unchanged", async () => {
        const client = await signedIn();

        window.dispatchEvent(new StorageEvent("storage", { key: SESSION_KEY, newValue: JSON.stringify(SESSION) }));
        await Promise.resolve();

        expect(client.getSnapshot().phase).toBe("signed-in");
    });
});

describe("media blob types", () => {
    it.each([
        ["image/png", "image/png"],
        ["IMAGE/JPEG; charset=binary", "image/jpeg"],
        ["audio/mp4", "audio/mp4"],
        ["audio/webm;codecs=opus", "audio/webm;codecs=opus"],
        ["video/mp4", "video/mp4"],
        ["image/svg+xml", "application/octet-stream"],
        ["text/html", "application/octet-stream"],
        ["application/xhtml+xml", "application/octet-stream"],
        ["text/xml", "application/octet-stream"],
        ["application/pdf", "application/octet-stream"],
        ["", "application/octet-stream"],
        [null, "application/octet-stream"],
    ])("keeps only a type that can never run as a page: %p", (sent, kept) => {
        expect(inertMediaType(sent)).toBe(kept);
    });

    it("types a fetched blob with the inert type, whatever the journal sent", async () => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
        const body = new NodeTextEncoder().encode("<svg/>");
        const fetchMock = jest.fn().mockResolvedValue({
            status: 200,
            headers: new Headers({ "Content-Type": "image/svg+xml" }),
            arrayBuffer: async () => body.buffer,
        });
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const blob = await new JournalApi("https://journal.example", "token").media("m1");

        expect(blob.type).toBe("application/octet-stream");
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/media/m1");
    });

    it.each(["", ".", ".."])("refuses a media id that is not a single path segment: %p", async (mediaId) => {
        const fetchMock = jest.fn();
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        await expect(new JournalApi("https://journal.example", "token").media(mediaId)).rejects.toMatchObject({
            status: 404,
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("shows an SVG tracker attachment as a file, not an inline image", () => {
        const attachment = { blob_ref: "b", name: "logo.svg", mime: "image/svg+xml", size: 10 };
        expect(isImageAttachment(attachment as Parameters<typeof isImageAttachment>[0])).toBe(false);
        expect(isImageAttachment({ ...attachment, mime: "image/png" } as Parameters<typeof isImageAttachment>[0])).toBe(
            true,
        );
    });
});
