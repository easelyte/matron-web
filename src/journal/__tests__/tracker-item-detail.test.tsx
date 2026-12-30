/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { FILE_VIEWER_OPEN } from "../files-link";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { JournalApi, JournalApiError } from "../api";
import { MatronJournalClient, type LiveListener } from "../client";
import { resetSessionStops } from "../coordinator-consent";
import { TaskSidebarDetail } from "../new/tasks/TaskSidebarDetail";
import { readQueueCard } from "../queued-release";
import type {
    JournalEvent,
    SpawnConsentRows,
    StatusSnapshot,
    TrackerComment,
    TrackerHandover,
    TrackerItem,
} from "../types";
import { DetailVariantContext } from "../tracker/detail-variant";
import { queuedReplyFixture, type QueuedReplyState } from "../../../fixtures/design/queued-item-data";
import { ItemDetail } from "../tracker/ItemDetail";
import { fakeSeen, type FakeSeen, trackerComment, trackerItem, trackerMission } from "./tracker-fixtures";

interface FakeClient {
    seen: FakeSeen;
    getSnapshot: jest.Mock;
    commentItem: jest.Mock;
    postTrackerComment: jest.Mock;
    closeTrackerItem: jest.Mock;
    reopenTrackerItem: jest.Mock;
    setItemLabels: jest.Mock;
    closeTrackerView: jest.Mock;
    selectConversation: jest.Mock;
    openTrackerLink: jest.Mock;
    openTrackerMission: jest.Mock;
    loadMissions: jest.Mock;
    loadItem: jest.Mock;
    spawnConsentRows: jest.Mock;
    answerSpawnConsent: jest.Mock;
    sendMessage: jest.Mock;
    canReplyToQueue: jest.Mock;
    readQueueEvents: jest.Mock;
    sendQueuedReply: jest.Mock;
    addLiveListener: jest.Mock;
    subscribe: jest.Mock;
    readItem: jest.Mock;
    refreshQueuedItem: jest.Mock;
    trackerItemRevision: jest.Mock;
}

function fakeClient(): FakeClient {
    return {
        seen: fakeSeen(),
        getSnapshot: jest.fn().mockReturnValue({ selectedConversationId: "c1", conversations: [] }),
        commentItem: jest.fn().mockResolvedValue(true),
        postTrackerComment: jest.fn().mockResolvedValue({ ok: true }),
        closeTrackerItem: jest.fn().mockResolvedValue(true),
        reopenTrackerItem: jest.fn().mockResolvedValue(true),
        setItemLabels: jest.fn().mockResolvedValue(true),
        closeTrackerView: jest.fn(),
        selectConversation: jest.fn().mockResolvedValue(undefined),
        openTrackerLink: jest.fn(),
        openTrackerMission: jest.fn(),
        loadMissions: jest.fn().mockResolvedValue(undefined),
        loadItem: jest.fn().mockResolvedValue(undefined),
        spawnConsentRows: jest.fn().mockResolvedValue({ request: null, outcome: null }),
        answerSpawnConsent: jest.fn().mockResolvedValue(undefined),
        sendMessage: jest.fn().mockResolvedValue(true),
        canReplyToQueue: jest.fn().mockReturnValue(false),
        readQueueEvents: jest.fn().mockResolvedValue([]),
        sendQueuedReply: jest.fn().mockReturnValue(true),
        addLiveListener: jest.fn().mockReturnValue(() => undefined),
        subscribe: jest.fn().mockReturnValue(() => undefined),
        readItem: jest.fn(),
        refreshQueuedItem: jest.fn(),
        trackerItemRevision: jest.fn().mockReturnValue("0:0"),
    };
}

async function mount(element: React.ReactElement): Promise<{ container: HTMLDivElement; root: Root }> {
    const container = document.createElement("div");
    document.body.append(container);
    let root!: Root;
    await act(async () => {
        root = createRoot(container);
        root.render(element);
    });
    return { container, root };
}

function menuLabels(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".mj_TrackerMenu_item")).map((node) => node.textContent ?? "");
}

async function openMenu(container: HTMLElement): Promise<void> {
    await act(async () => {
        container.querySelector<HTMLButtonElement>(".mj_TrackerMenu_button")!.click();
    });
}

describe("ItemDetail", () => {
    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    describe("queued replies", () => {
        let view: Awaited<ReturnType<typeof mount>>;
        const item = trackerItem({ origin_convo_id: "origin" });
        const now = 100_000;
        const client = fakeClient();
        let listener: LiveListener;
        const subscriptions = new Set<() => void>();
        const connectionChanged = () => subscriptions.forEach((notify) => notify());

        async function show(
            state: QueuedReplyState = "queued",
            batch: boolean | "all" = false,
            media = false,
            sidebar = false,
        ): Promise<JournalEvent> {
            const { card, comment, events } = queuedReplyFixture(item, now, state);
            if (batch) {
                card.payload.actions = [
                    { id: "send", label: "⚡ Send all now", intent: "primary" },
                    ...(batch === true ? [{ id: "send_one", label: "⚡ Send just this one" }] : []),
                    { id: "cancel", label: "Cancel" },
                ];
            }
            if (media)
                comment.attachments.push({ blob_ref: "example-file", mime: "text/plain", name: "notes.txt", size: 12 });
            client.getSnapshot.mockReturnValue({
                conversations: [{ id: item.origin_convo_id, agent_device_id: 1, participants: [1, 2] }],
                agents: [
                    { device_id: 1, name: "alice" },
                    { device_id: 2, name: "bob" },
                ],
            });
            client.canReplyToQueue.mockReturnValue(true);
            client.readQueueEvents.mockResolvedValue(events);
            client.readItem.mockResolvedValue({ item, comments: [{ ...comment, withdrawn_at: now }] });
            client.addLiveListener.mockImplementation((callbacks: LiveListener) => {
                listener = callbacks;
                return () => undefined;
            });
            client.subscribe.mockImplementation((fn: () => void) => {
                subscriptions.add(fn);
                return () => subscriptions.delete(fn);
            });
            view = await mount(
                <DetailVariantContext.Provider value="new">
                    {sidebar ? (
                        <TaskSidebarDetail
                            num={item.num}
                            revision={0}
                            client={client as unknown as MatronJournalClient}
                            onBack={jest.fn()}
                            onClose={jest.fn()}
                        />
                    ) : (
                        <ItemDetail
                            item={item}
                            comments={[comment]}
                            client={client as unknown as MatronJournalClient}
                            onBack={jest.fn()}
                        />
                    )}
                </DetailVariantContext.Provider>,
            );
            return card;
        }

        const release = (card: JournalEvent, action: string): void =>
            listener.queuedRelease?.({
                ...card,
                seq: card.seq + 10,
                type: "prompt_reply",
                payload: {
                    kind: "queued_release",
                    prompt_id: card.payload.prompt_id,
                    action,
                    released: readQueueCard(card)?.items.map(({ id }) => id),
                },
            });
        const line = () => view.container.querySelector(".mj_ItemReplyDelivery");
        const status = () => line()?.querySelector('[role="status"]')?.textContent;
        const actions = () => [...(line()?.querySelectorAll("button") ?? [])].map((button) => button.textContent);
        const input = () => view.container.querySelector("textarea")!;
        const text = async (value: string): Promise<void> =>
            act(async () => {
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), value);
                input().dispatchEvent(new Event("input", { bubbles: true }));
            });
        const buttonFor = (label: string) =>
            [...view.container.querySelectorAll("button")].find(
                (node) => node.textContent === label || node.getAttribute("aria-label") === label,
            );
        const click = async (label: string): Promise<void> => {
            const button = buttonFor(label);
            expect(button).toBeDefined();
            await act(async () => button!.click());
        };

        afterEach(async () => {
            await act(async () => view.root.unmount());
            view.container.remove();
            jest.useRealTimers();
            jest.clearAllMocks();
            client.refreshQueuedItem.mockReset();
            client.readItem.mockReset();
            client.trackerItemRevision.mockReturnValue("0:0");
        });

        it.each([
            ["Send all now", "send"],
            ["Send now", "send_one"],
            ["Cancel", "cancel"],
        ])("uses the bridge choice for %s and reconciles a late release", async (label, choice) => {
            const card = await show("queued", true, true);
            expect(line()?.textContent).toContain("Queued: the agent is mid-turn and hasn't seen this yet");
            expect(line()?.textContent).not.toContain("Edit");
            jest.useFakeTimers();
            buttonFor(label)!.focus();
            await click(label);
            expect(document.activeElement).toBe(line()?.querySelector('[role="status"]'));
            expect(client.sendQueuedReply).toHaveBeenCalledWith(readQueueCard(card), choice, undefined);
            expect(status()).toBe(choice === "cancel" ? "Cancelling…" : "Sending now…");
            expect(actions()).toEqual([]);
            expect(line()?.querySelector(".mj_PromptHeader .mj_AttachmentChip_spinner")).not.toBeNull();
            await act(async () => jest.advanceTimersByTime(20_000));
            expect(line()?.textContent).toContain("Still queued.");
            await act(async () => release(card, "cancel"));
            expect(status()).toBe("Cancelled: not sent to the agent");
            expect(client.refreshQueuedItem).toHaveBeenCalledWith(item.num);
            expect(client.sendQueuedReply).toHaveBeenCalledTimes(1);
        });

        it("uses the bridge's batch label when only Send all and Cancel are advertised", async () => {
            const card = await show("queued", "all");
            await click("Send all now");
            expect(client.sendQueuedReply).toHaveBeenCalledWith(readQueueCard(card), "send", undefined);
        });

        it("relabels an earlier send when another reply arrives and hides send for an uncertain queue", async () => {
            const card = await show();
            const sibling: JournalEvent = {
                ...card,
                seq: card.seq + 1,
                payload: {
                    ...card.payload,
                    prompt_id: "second-queue",
                    item: undefined,
                    items: [{ id: "second-entry", text: "Another queued reply" }],
                    actions: [{ id: "send", label: "Send all now" }, { id: "send_one" }],
                },
            };
            const oldSend = buttonFor("Send now");
            expect(oldSend?.value).toBe("send");
            await act(async () => {
                listener.queuedRelease?.(sibling);
                oldSend!.click();
            });
            expect(client.sendQueuedReply).not.toHaveBeenCalled();
            expect(buttonFor("Send now")).toBeUndefined();
            expect(buttonFor("Send all now")?.value).toBe("send");
            await act(async () => release(sibling, "cancel"));
            expect(buttonFor("Send now")?.value).toBe("send");
            await act(async () =>
                listener.queuedRelease?.({
                    ...sibling,
                    seq: sibling.seq + 1,
                    payload: { ...sibling.payload, prompt_id: "other-queue", items: [] },
                }),
            );
            expect(buttonFor("Send now")).toBeUndefined();
            expect(buttonFor("Send all now")).toBeUndefined();
            expect(buttonFor("Cancel")).toBeDefined();
        });

        it("settles an item reply included in a sibling card's batch release", async () => {
            const card = await show();
            await act(async () =>
                listener.queuedRelease?.({
                    ...card,
                    seq: card.seq + 1,
                    type: "prompt_reply",
                    payload: {
                        kind: "queued_release",
                        prompt_id: "second-queue",
                        action: "send",
                        released: ["second-entry", "example-entry"],
                    },
                }),
            );
            expect(line()).toBeNull();
        });

        it("ignores a joined bridge's item card and releases", async () => {
            const card = await show();
            const sender = "agent:bob";
            const peer = { ...card, sender, seq: card.seq + 2 };
            await act(async () => {
                release({ ...card, sender }, "expired");
                release(
                    { ...card, sender, seq: card.seq + 1, payload: { ...card.payload, prompt_id: undefined } },
                    "cancel",
                );
                listener.queuedRelease?.(peer);
            });
            expect(buttonFor("Edit and resend")).toBeUndefined();
            await click("Cancel");
            expect(client.sendQueuedReply).toHaveBeenCalledWith(readQueueCard(card), "cancel", undefined);
        });

        it("refreshes the open task sidebar after a cross-device withdrawal is confirmed", async () => {
            const { comment } = queuedReplyFixture(item, now, "queued");
            const chosen = { ...item, actions: ["Use this wording"], chosen_action: "Use this wording" };
            const stale = { item: chosen, comments: [{ ...comment, action: chosen.chosen_action }] };
            client.readItem.mockResolvedValueOnce({ item: { ...chosen, chosen_action: null }, comments: [] });
            const card = await show("queued", false, false, true);
            await click("Use this wording");
            client.readItem.mockResolvedValueOnce(stale);
            await act(async () => {
                client.trackerItemRevision.mockReturnValue("0:1");
                connectionChanged();
            });
            client.refreshQueuedItem.mockImplementation(() => {
                client.trackerItemRevision.mockReturnValue("0:2");
                connectionChanged();
            });
            client.readItem.mockResolvedValueOnce(stale).mockResolvedValue({
                item: { ...chosen, chosen_action: null },
                comments: [{ ...stale.comments[0], withdrawn_at: now }],
            });
            jest.useFakeTimers();
            expect(view.container.textContent).toContain("You chose: Use this wording");
            await act(async () => release(card, "cancel"));
            expect(client.refreshQueuedItem).not.toHaveBeenCalled();
            expect(view.container.textContent).toContain("You chose: Use this wording");
            await act(async () => jest.advanceTimersByTimeAsync(250));
            expect(client.refreshQueuedItem).toHaveBeenCalledTimes(1);
            expect(view.container.textContent).not.toContain("You chose: Use this wording");
            expect(buttonFor("Use this wording")?.disabled).toBe(false);
        });

        it.each(["retry", "hold expiry"])("recovers from a failed edit cancellation after %s", async (recovery) => {
            const card = await show();
            jest.useFakeTimers();
            await text("My prior draft");
            await click("Edit");
            await text("New wording");
            client.sendQueuedReply.mockReturnValueOnce(false);
            await click("Cancel");
            expect(line()?.textContent).toContain("Could not cancel the edit.");
            expect(input().value).toBe("New wording");
            client.sendQueuedReply.mockClear();
            if (recovery === "hold expiry") await act(async () => jest.advanceTimersByTime(600_000));
            await click("Cancel");
            if (recovery === "hold expiry") expect(client.sendQueuedReply).not.toHaveBeenCalled();
            else expect(client.sendQueuedReply).toHaveBeenCalledWith(readQueueCard(card), "edit_cancel");
            expect(input().value).toBe("My prior draft");
        });

        it("recovers the prior draft when cancelling an edit", async () => {
            const card = await show();
            await text("My prior draft");
            expect(line()?.querySelector(".mj_PromptHeader")?.textContent).toBe("Queued message");
            expect(actions()).toEqual(["Edit", "Send now", "Cancel"]);
            await click("Edit");
            expect(input().value).toBe("Please send alice the draft release notes.");
            expect(status()).toBe("Queued: the agent is mid-turn and hasn't seen this yet");
            expect(actions()).toEqual(["Cancel"]);
            await click("Cancel");
            expect(client.sendQueuedReply.mock.calls).toEqual([
                [readQueueCard(card), "edit"],
                [readQueueCard(card), "edit_cancel"],
            ]);
            expect(input().value).toBe("My prior draft");
        });

        it("opens a cancelled reply in the composer without sending a bridge hold", async () => {
            await show("cancelled");
            expect(status()).toBe("Cancelled: not sent to the agent");
            expect(actions()).toEqual(["Edit"]);
            await click("Edit");
            expect(input().value).toBe("Please send alice the draft release notes.");
            expect(status()).toBe("Cancelled: not sent to the agent");
            expect(actions()).toEqual(["Cancel"]);
            await click("Cancel");
            expect(client.sendQueuedReply).not.toHaveBeenCalled();
            expect(input().value).toBe("");
            expect(actions()).toEqual(["Edit"]);
        });

        it("waits for withdrawal and retries a replacement with the same idempotency key", async () => {
            const card = await show();
            jest.useFakeTimers();
            client.readItem.mockResolvedValueOnce({ item, comments: [] });
            client.postTrackerComment.mockResolvedValueOnce({ ok: false, reason: "Connection lost." });
            await text("My prior draft");
            await click("Edit");
            await text("New wording");
            await click("Send reply");
            expect(status()).toBe("Cancelling…");
            expect(client.postTrackerComment).not.toHaveBeenCalled();
            await act(async () => release(card, "cancel"));
            expect(client.readItem).toHaveBeenCalledTimes(1);
            expect(client.postTrackerComment).not.toHaveBeenCalled();
            await act(async () => jest.advanceTimersByTimeAsync(250));
            const first = client.postTrackerComment.mock.calls[0];
            expect(first).toEqual([item.num, { body: "New wording", replaces: "example-reply" }, expect.any(String)]);
            expect(input().value).toBe("New wording");
            await click("Retry the reply");
            expect(client.postTrackerComment.mock.calls[1]).toEqual(first);
            expect(input().value).toBe("My prior draft");
        });

        it("preserves the edit when the hold ends and an automatic send wins", async () => {
            const card = await show();
            jest.useFakeTimers();
            await click("Edit");
            await text("New wording");
            await act(async () => jest.advanceTimersByTime(600_000));
            expect(line()?.textContent).toContain("The hold ended.");
            await act(async () => release(card, "send"));
            await click("Send reply");
            expect(input().value).toBe("New wording");
            expect(client.postTrackerComment).not.toHaveBeenCalled();
        });

        it("resends expired text as a separate comment", async () => {
            await show("expired");
            expect(line()?.textContent).toContain("Not delivered: the session ended before the agent got it");
            await click("Edit and resend");
            await click("Send reply");
            expect(client.postTrackerComment).toHaveBeenCalledWith(
                item.num,
                { body: "Please send alice the draft release notes." },
                expect.any(String),
            );
            expect(client.sendQueuedReply).not.toHaveBeenCalled();
        });

        it("blocks cached expiry during reconnect and preserves an edit if history says it was sent", async () => {
            const card = await show("expired");
            const disconnect = () => {
                client.canReplyToQueue.mockReturnValue(false);
                connectionChanged();
            };
            let finishHistory!: (rows: JournalEvent[]) => void;
            const reconnect = () => {
                client.readQueueEvents.mockReturnValueOnce(
                    new Promise<JournalEvent[]>((resolve) => {
                        finishHistory = resolve;
                    }),
                );
                client.canReplyToQueue.mockReturnValue(true);
                connectionChanged();
            };
            await act(async () => disconnect());
            await act(async () => reconnect());
            expect(buttonFor("Edit and resend")).toBeUndefined();
            await act(async () => finishHistory([]));
            await click("Edit and resend");
            await text("New wording");
            await act(async () => disconnect());
            await act(async () => reconnect());
            await click("Send reply");
            expect(client.postTrackerComment).not.toHaveBeenCalled();
            await act(async () =>
                finishHistory([
                    {
                        ...card,
                        seq: card.seq + 2,
                        type: "prompt_reply",
                        payload: {
                            kind: "queued_release",
                            prompt_id: card.payload.prompt_id,
                            action: "send",
                            released: ["example-entry"],
                        },
                    },
                ]),
            );
            expect(line()?.textContent).toContain("The original was sent.");
            expect(input().value).toBe("New wording");
            await click("Send reply");
            expect(client.postTrackerComment).not.toHaveBeenCalled();
        });

        it("retries a transient history failure while staying online", async () => {
            client.readQueueEvents.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("Connection lost"));
            const card = await show();
            expect(client.readQueueEvents).toHaveBeenCalledTimes(3);
            await click("Cancel");
            expect(client.sendQueuedReply).toHaveBeenCalledWith(readQueueCard(card), "cancel", undefined);
        });

        it("pages past the latest history window for an older reply card", async () => {
            const { card } = queuedReplyFixture(item, now, "queued");
            const latest = Array.from({ length: 80 }, (_, index): JournalEvent => ({
                ...card,
                seq: 800 + index,
                ts: now + index,
                type: "text",
                payload: { body: "Later context" },
            }));
            client.readQueueEvents
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce(latest)
                .mockResolvedValueOnce([card]);
            await show();
            expect(client.readQueueEvents).toHaveBeenLastCalledWith(
                card.convo_id,
                expect.objectContaining({ before: 800 }),
            );
            expect(line()?.textContent).toContain("Send now");
        });

        it("suppresses actions offline and folds a cross-device release from reconnect history", async () => {
            const card = await show();
            await act(async () => {
                client.canReplyToQueue.mockReturnValue(false);
                connectionChanged();
            });
            expect(line()?.querySelector("button")).toBeNull();
            const settled = queuedReplyFixture(item, now, "cancelled").events;
            await act(async () => {
                client.readQueueEvents.mockResolvedValue(settled);
                client.canReplyToQueue.mockReturnValue(true);
                connectionChanged();
            });
            expect(client.readQueueEvents).toHaveBeenLastCalledWith(card.convo_id, expect.any(Object));
            expect(line()?.textContent).toContain("Cancelled: not sent to the agent");
        });
    });

    describe("secure entry", () => {
        const href = "https://box-a.example.com/secret?token=fixture";
        const request = trackerItem({
            kind: "question",
            state: "open",
            created_by: "agent",
            labels: ["secret"],
            origin_convo_id: "fixture-origin",
            links: [{ title: "Enter secret", url: href }],
        });
        let view: Awaited<ReturnType<typeof mount>>;
        const originalFetch = globalThis.fetch;
        const fetch = jest.fn();
        const response = (data: unknown, status = 200) => ({ status, json: async () => data });
        const metadata = { token: "fixture", label: "Webhook secret", context: "Verify incoming events." };

        beforeEach(() => {
            fetch.mockReset();
            globalThis.fetch = fetch;
            jest.spyOn(window, "open").mockReturnValue(null);
        });

        afterEach(async () => {
            await act(async () => view?.root.unmount());
            view?.container.remove();
            globalThis.fetch = originalFetch;
            jest.restoreAllMocks();
        });

        async function show(
            item = request,
            origins: string[] | null = ["https://box-a.example.com"],
            variant: "new" | "current" = "new",
        ) {
            const client = fakeClient();
            client.getSnapshot.mockReturnValue({
                conversations: [],
                phase: origins === null ? "loading" : "signed-in",
                config: origins === null ? {} : { secret_viewer_origins: origins },
            });
            view = await mount(
                <DetailVariantContext.Provider value={variant}>
                    <ItemDetail
                        item={item}
                        comments={[]}
                        client={client as unknown as MatronJournalClient}
                        onBack={jest.fn()}
                    />
                </DetailVariantContext.Provider>,
            );
            return client;
        }

        function button(label: string, parent: ParentNode = document): HTMLButtonElement {
            return [...parent.querySelectorAll("button")].find((node) => node.textContent === label)!;
        }

        async function click(label: string): Promise<void> {
            await act(async () => button(label).click());
        }

        function enter(field: HTMLInputElement, value: string): void {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
            field.dispatchEvent(new Event("input", { bubbles: true }));
        }

        it.each([
            ["unconfigured origin", {}, [], "new"],
            ["task", { kind: "task" }, ["https://box-a.example.com"], "new"],
            ["wrong title", { links: [{ title: "Enter Secret", url: href }] }, ["https://box-a.example.com"], "new"],
            ["current look", {}, ["https://box-a.example.com"], "current"],
            ["closed", { state: "closed" }, ["https://box-a.example.com"], "new"],
            ["user-created", { created_by: "user" }, ["https://box-a.example.com"], "new"],
            ["wrong label", { labels: ["Secret"] }, ["https://box-a.example.com"], "new"],
            ["no origin", { origin_convo_id: "" }, ["https://box-a.example.com"], "new"],
            ["contributed", { contributor: {} }, ["https://box-a.example.com"], "new"],
            ...[
                "https://alice@box-a.example.com/secret?token=fixture",
                "https://box-a.example.com/l/fixture",
                "https://box-a.example.com/secret",
            ].map((url) => [url, { links: [{ title: "Enter secret", url }] }, ["https://box-a.example.com"], "new"]),
        ] as Array<[string, Partial<TrackerItem>, string[], "new" | "current"]>)(
            "keeps the existing browser link for %s",
            async (_reason, overrides, origins, variant) => {
                await show({ ...request, ...overrides }, origins, variant);
                expect(button("Enter secret")).toBeUndefined();
                const link = view.container.querySelector<HTMLAnchorElement>(".mj_TrackerLinks a")!;
                expect(link.href).toBe(overrides.links?.[0].url ?? href);
                expect(link.target).toBe("_blank");
                expect(link.rel).toBe("noreferrer noopener");
                if (_reason === "unconfigured origin") {
                    expect(view.container.querySelector(".mn_SecretClarify p")?.textContent).toBe(
                        "For questions only. The secret goes in the browser form.",
                    );
                }
                expect(fetch).not.toHaveBeenCalled();
            },
        );

        it.each(["https://", href.replace("https:", "http:")])(
            "skips a malformed or insecure secret link without using a later link for the sheet",
            async (url) => {
                await show({ ...request, links: [{ title: "Enter secret", url }] });
                expect(view.container.querySelector(".mj_TrackerLinks")).toBeNull();
                await act(async () => view.root.unmount());
                view.container.remove();
                await show({ ...request, links: [{ title: "Enter secret", url }, ...request.links] });
                expect(button("Enter secret")).toBeUndefined();
                expect(view.container.querySelector<HTMLAnchorElement>(".mj_TrackerLinks a")?.href).toBe(href);
                expect(fetch).not.toHaveBeenCalled();
            },
        );

        it("opens clarification separately, focuses the field and the opener, and clears on request", async () => {
            fetch.mockResolvedValue(response(metadata));
            await show();
            expect(view.container.querySelector(".mj_TrackerComposer textarea")).toBeNull();
            expect(view.container.textContent).toContain(
                "Goes straight to box-a.example.com. Never through chat or the tracker.",
            );
            expect(view.container.querySelector(".mn_SecretClarify p")?.textContent).toBe(
                "For questions only. The secret goes in the secure sheet.",
            );
            expect(button("Ask a question").getAttribute("aria-expanded")).toBe("false");
            const frames: FrameRequestCallback[] = [];
            jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
            await click("Ask a question");
            expect(button("Ask a question").getAttribute("aria-expanded")).toBe("true");
            expect(document.activeElement).toBe(view.container.querySelector(".mj_TrackerComposer textarea"));

            const opener = button("Enter secret");
            opener.focus();
            await act(async () => {
                opener.click();
                opener.click();
            });
            expect(fetch).toHaveBeenCalledTimes(1);
            const dialog = document.querySelector('[role="dialog"]')!;
            expect(dialog.querySelector(".mn_Sheet_title")?.textContent).toBe("Enter secret");
            expect(dialog.querySelector(".mn_Sheet_body .mn_SecretEntry_requestTitle")?.textContent).toBe(
                metadata.label,
            );
            expect(dialog.textContent).toContain("Agent’s explanation (not checked by the bridge)");
            expect(dialog.textContent).toContain("Verify incoming events.");
            const field = dialog.querySelector<HTMLInputElement>('input[type="password"]')!;
            await act(async () => frames.splice(0).forEach((frame) => frame(0)));
            expect(document.activeElement).toBe(field);
            expect(button("Send").disabled).toBe(true);
            await act(async () => enter(field, "  fixture value  "));
            expect(button("Send").disabled).toBe(false);
            await click("Clear");
            expect(field.value).toBe("");
            await act(async () => enter(field, "fixture value"));
            await click("Cancel");
            expect(field.value).toBe("");
            expect(document.querySelector('[role="dialog"]')).toBeNull();
            expect(document.activeElement).toBe(opener);
        });

        it("keeps the first tap in the sheet and retries a delayed metadata failure", async () => {
            let fail!: (error: Error) => void;
            fetch
                .mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
                .mockResolvedValueOnce(response(metadata));
            const fallbackDoc = document.implementation.createHTMLDocument();
            const navigate = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
            const tab = { opener: window, document: fallbackDoc, location: { href: "about:blank" } };
            const open = jest.mocked(window.open).mockReturnValue(tab as unknown as Window);
            await show();
            await click("Enter secret");
            expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Opening the request…");
            await act(async () => fail(new TypeError("fetch failed")));
            expect(navigate).not.toHaveBeenCalled();
            expect(open).not.toHaveBeenCalled();
            expect(document.querySelector('[role="alert"]')?.textContent).toContain("Check your connection");
            const link = document.querySelector('[role="dialog"] a');
            expect(link).toMatchObject({ href, target: "_blank", textContent: "Open in browser instead" });
            await click("Try again");
            expect(fetch).toHaveBeenCalledTimes(2);
            expect(document.querySelector('[role="dialog"] input[type="password"]')).not.toBeNull();
            expect(open).not.toHaveBeenCalled();
        });

        it.each([true, false])("waits for config after the first tap (trusted: %s)", async (trusted) => {
            fetch.mockResolvedValue(response(metadata));
            const client = await show(request, null);
            expect(button("Enter secret")).toBeDefined();
            await click("Enter secret");
            expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Opening the request…");
            expect(document.querySelector(".mj_TrackerLinks a")).toBeNull();
            expect(fetch).not.toHaveBeenCalled();
            await act(async () => {
                client.getSnapshot.mockReturnValue({
                    ...client.getSnapshot(),
                    phase: "signed-in",
                    config: trusted ? { secret_viewer_origins: ["https://box-a.example.com"] } : {},
                });
                for (const [notify] of client.subscribe.mock.calls) notify();
            });
            expect(window.open).not.toHaveBeenCalled();
            if (trusted) {
                expect(fetch).toHaveBeenCalledTimes(1);
                expect(document.querySelector('[role="dialog"] input[type="password"]')).not.toBeNull();
            } else {
                expect(fetch).not.toHaveBeenCalled();
                expect(document.querySelector('[role="dialog"] a')).toMatchObject({
                    href,
                    textContent: "Open in browser instead",
                });
            }
        });

        it.each([
            [502, "Couldn't reach the box that asked. Check your connection and try again."],
            [400, "The box answered with an error (HTTP 400)."],
            [413, "That value is too big to send. Give the agent a file path instead."],
        ])("lets the user retry a failed opening (HTTP %s)", async (code, copy) => {
            fetch.mockResolvedValueOnce(response({}, code)).mockResolvedValueOnce(response(metadata));
            await show();
            await click("Enter secret");
            const dialog = document.querySelector('[role="dialog"]')!;
            expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(copy);
            expect(dialog.querySelector("input")).toBeNull();
            const browserLink = dialog.querySelector("a");
            expect(browserLink).toMatchObject({ href, textContent: "Open in browser instead" });
            document.activeElement?.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }),
            );
            expect(document.activeElement).toBe(browserLink);
            await click("Try again");
            expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "GET"]);
            expect(dialog.querySelector('input[type="password"]')).toBe(document.activeElement);
        });

        it("updates the expiry, then rechecks and clears a value when the request expires", async () => {
            await show();
            jest.useFakeTimers({ doNotFake: ["requestAnimationFrame", "performance"] });
            try {
                fetch
                    .mockResolvedValueOnce(response({ ...metadata, expires_at: Date.now() + 61_000 }))
                    .mockResolvedValueOnce(response({ code: "expired" }, 410));
                await click("Enter secret");
                const dialog = document.querySelector('[role="dialog"]')!;
                const field = dialog.querySelector<HTMLInputElement>('input[type="password"]')!;
                await act(async () => enter(field, "fixture value"));
                expect(dialog.textContent).toContain("Expires in 2 minutes.");
                await act(async () => jest.advanceTimersByTime(1_001));
                expect(dialog.textContent).toContain("Expires in less than a minute.");
                expect(fetch).toHaveBeenCalledTimes(1);
                await act(async () => jest.advanceTimersByTime(59_999));
                expect(fetch).toHaveBeenCalledTimes(2);
                expect(dialog.textContent).toContain("This request has expired. Ask the agent to request it again.");
                expect(dialog.textContent).not.toContain("Expires in");
                expect(field.value).toBe("");
            } finally {
                jest.useRealTimers();
            }
        });

        it("keeps the value on recoverable failure, checks state before sending again, and clears on success", async () => {
            fetch
                .mockResolvedValueOnce(response(metadata))
                .mockResolvedValueOnce(response({}, 502))
                .mockResolvedValueOnce(response(metadata))
                .mockResolvedValueOnce(response({ ok: true }));
            const client = await show();
            await click("Enter secret");
            const field = document.querySelector<HTMLInputElement>('input[type="password"]')!;
            await act(async () => enter(field, "  fixture value  "));
            await click("Send");
            expect(document.querySelector('[role="alert"]')?.textContent).toBe(
                "Couldn't reach the box that asked. Check your connection and try again.",
            );
            expect(field.value).toBe("  fixture value  ");
            expect(fetch).toHaveBeenCalledTimes(2);
            await click("Send");
            expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "POST", "GET", "POST"]);
            expect(JSON.parse(fetch.mock.calls[3][1].body).value).toBe("  fixture value  ");
            expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
                "Sent securely to box-a.example.com.",
            );
            expect(field.value).toBe("");
            expect(client.postTrackerComment).not.toHaveBeenCalled();
        });

        it("keeps the active sheet across a close marker and clears it when switching items", async () => {
            fetch.mockResolvedValue(response(metadata));
            const client = await show();
            await click("Enter secret");
            const field = document.querySelector<HTMLInputElement>('input[type="password"]')!;
            await act(async () => enter(field, "fixture value"));
            const rerender = (item: TrackerItem) =>
                act(async () =>
                    view.root.render(
                        <DetailVariantContext.Provider value="new">
                            <ItemDetail
                                item={item}
                                comments={[]}
                                client={client as unknown as MatronJournalClient}
                                onBack={jest.fn()}
                            />
                        </DetailVariantContext.Provider>,
                    ),
                );
            await rerender({ ...request, state: "closed" });
            expect(field.isConnected).toBe(true);
            await rerender({ ...request, id: "another-item", num: request.num + 1 });
            expect(field.value).toBe("");
            expect(document.querySelector('[role="dialog"]')).toBeNull();
        });

        it("clears the value and offers the original form after a transport failure with a pending request", async () => {
            fetch
                .mockResolvedValueOnce(response(metadata))
                .mockRejectedValueOnce(new TypeError("fetch failed"))
                .mockResolvedValueOnce(response(metadata));
            await show();
            await click("Enter secret");
            const dialog = document.querySelector('[role="dialog"]')!;
            const field = dialog.querySelector<HTMLInputElement>('input[type="password"]')!;
            await act(async () => enter(field, "fixture value"));
            await click("Send");
            expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "POST", "GET"]);
            expect(field.value).toBe("");
            expect(dialog.querySelector("input")).toBeNull();
            expect(dialog.querySelector("a")).toMatchObject({ href, rel: "noreferrer noopener" });
            expect(window.open).not.toHaveBeenCalled();
        });

        it("aborts a pending send and clears its field when the page is hidden", async () => {
            let resolvePost!: (result: ReturnType<typeof response>) => void;
            fetch.mockResolvedValueOnce(response(metadata)).mockReturnValueOnce(
                new Promise((resolve) => {
                    resolvePost = resolve;
                }),
            );
            await show();
            await click("Enter secret");
            const field = document.querySelector<HTMLInputElement>('input[type="password"]')!;
            await act(async () => enter(field, "fixture value"));
            await click("Send");
            expect(field.disabled).toBe(true);
            expect(button("Cancel").disabled).toBe(true);
            const onEscape = jest.fn();
            document.addEventListener("keydown", onEscape);
            try {
                expect(document.activeElement).toBe(document.querySelector(".mn_Sheet_title"));
                expect(document.querySelector('[aria-disabled="true"]')?.getAttribute("href")).toBeNull();
                document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
                expect(onEscape).not.toHaveBeenCalled();
                expect(field.isConnected).toBe(true);
            } finally {
                document.removeEventListener("keydown", onEscape);
            }
            await act(async () => window.dispatchEvent(new Event("pagehide")));
            expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
            expect(field.value).toBe("");
            await act(async () => resolvePost(response({ ok: true })));
            expect(button("Send").disabled).toBe(true);
            expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("Sent securely");
        });
    });

    describe("comment copy", () => {
        const attachment = { blob_ref: "fixture-file", mime: "text/plain", name: "notes.txt", size: 12 };
        let view: { container: HTMLDivElement; root: Root };
        let clipboardDescriptor: PropertyDescriptor | undefined;
        let writeText: jest.Mock;

        beforeEach(() => {
            clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
            writeText = jest.fn().mockResolvedValue(undefined);
            Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
        });

        afterEach(async () => {
            if (view) {
                await act(async () => view.root.unmount());
                view.container.remove();
            }
            jest.useRealTimers();
            if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
            else Reflect.deleteProperty(navigator, "clipboard");
        });

        async function show(comment: TrackerComment): Promise<void> {
            view = await mount(
                <ItemDetail
                    item={trackerItem()}
                    comments={[comment]}
                    client={fakeClient() as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
        }

        function copyButton(): HTMLButtonElement {
            const button = view.container.querySelector<HTMLButtonElement>(".mj_TrackerComment_copy");
            expect(button).not.toBeNull();
            expect(button?.getAttribute("aria-label")).toBe("Copy comment");
            return button!;
        }

        it.each(["current", "new"] as const)("copies item and comment code fences in the %s look", async (variant) => {
            view = await mount(
                <DetailVariantContext.Provider value={variant}>
                    <ItemDetail
                        item={trackerItem({ body: "```\nhttps://example.com/item\n```" })}
                        comments={[trackerComment({ body: "```\nhttps://example.com/comment\n```" })]}
                        client={fakeClient() as unknown as MatronJournalClient}
                        onBack={jest.fn()}
                    />
                </DetailVariantContext.Provider>,
            );
            for (const surface of ["item", "comment"]) {
                const selector = surface === "item" ? ".mj_TrackerItemBody" : ".mj_TrackerComment";
                const button = view.container.querySelector<HTMLButtonElement>(`${selector} [aria-label="Copy code"]`);
                await act(async () => button!.click());
                expect(writeText).toHaveBeenLastCalledWith(`https://example.com/${surface}`);
            }
        });

        it.each(["text", ""])("renders a consent reason (%s fence) as a literal quote", async (language) => {
            const reason = "**literal** [link](https://example.com)\nSecond line";
            const body =
                "**Why, in Coordinator's words:**\n\n" +
                "```" +
                language +
                "\n" +
                reason +
                "\n```\n\n" +
                "```js\nconst sample = 1;\n```";
            view = await mount(
                <ItemDetail
                    item={trackerItem({ body, labels: ["consent"] })}
                    comments={[trackerComment({ body: "```text\nComment code\n```" })]}
                    client={fakeClient() as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
            const quote = view.container.querySelector("blockquote.mj_LiteralQuote")!;
            expect(quote.textContent).toBe(reason);
            expect(quote.children).toHaveLength(0);
            expect(view.container.querySelectorAll('[aria-label="Copy code"]')).toHaveLength(2);
        });

        it("copies markdown minus trailing line breaks without appending attachments and briefly confirms", async () => {
            const body = " \n**Bold** and [link](https://example.com)\n\n```ts\nconst n = 1;\n```";
            await show(trackerComment({ body: body + "\r\n\n", attachments: [attachment] }));
            const button = copyButton();
            expect(button.textContent).toBe("Copy");
            jest.useFakeTimers();
            await act(async () => button.click());
            expect(writeText).toHaveBeenCalledTimes(1);
            expect(writeText).toHaveBeenCalledWith(body);
            expect(button.textContent).toBe("Copied");
            await act(async () => jest.advanceTimersByTime(1_500));
            expect(button.textContent).toBe("Copy");
        });

        it.each(["", " \n\t "])("offers no copy action for an empty body (%j), even with attachments", async (body) => {
            await show(trackerComment({ body, attachments: [attachment] }));
            expect(view.container.querySelector(".mj_TrackerComment_copy")).toBeNull();
            expect(writeText).not.toHaveBeenCalled();
        });

        it("copies the note under a status row without the derived status text", async () => {
            await show(
                trackerComment({
                    kind: "status",
                    body: "  Finished **today**.\n",
                    meta: { to: { state: "closed", resolution: "done", awaiting: null } },
                }),
            );
            expect(view.container.querySelector(".mj_TrackerStatusRow")).not.toBeNull();
            const button = copyButton();
            await act(async () => button.click());
            expect(writeText).toHaveBeenCalledWith("  Finished **today**.");
            expect(button.textContent).toBe("Copied");
        });

        it("shows Copy failed when neither clipboard method succeeds", async () => {
            writeText.mockRejectedValue(new Error("Clipboard unavailable"));
            await show(trackerComment());
            const button = copyButton();
            await act(async () => button.click());
            expect(button.textContent).toBe("Copy failed");
        });

        it("clears the confirmation timer on unmount", async () => {
            await show(trackerComment());
            jest.useFakeTimers();
            const setTimer = jest.spyOn(globalThis, "setTimeout");
            const clearTimer = jest.spyOn(globalThis, "clearTimeout");
            await act(async () => copyButton().click());
            const timerIndex = setTimer.mock.calls.findIndex(([, delay]) => delay === 1_500);
            expect(timerIndex).toBeGreaterThanOrEqual(0);
            const timer = setTimer.mock.results[timerIndex].value;
            await act(async () => view.root.unmount());
            expect(clearTimer).toHaveBeenCalledWith(timer);
            setTimer.mockRestore();
            clearTimer.mockRestore();
        });
    });

    it("reports the open item as seen through its newest comment, and lets it go on close", async () => {
        const client = fakeClient();
        const asClient = client as unknown as MatronJournalClient;
        const item = trackerItem({ id: "it_9" });
        const { root } = await mount(<ItemDetail item={item} comments={[]} client={asClient} onBack={jest.fn()} />);
        expect(client.seen.setItemOnScreen).toHaveBeenLastCalledWith("it_9", 0);

        const comments = [
            trackerComment({ id: "cm_1", created_at: 5_000 }),
            trackerComment({ id: "cm_2", created_at: 9_000 }),
            trackerComment({ id: "cm_3", created_at: 7_000 }),
        ];
        await act(async () => {
            root.render(<ItemDetail item={item} comments={comments} client={asClient} onBack={jest.fn()} />);
        });
        expect(client.seen.setItemOnScreen).toHaveBeenLastCalledWith("it_9", 9_000);
        expect(client.seen.removeItem).not.toHaveBeenCalled();

        await act(async () => root.unmount());
        expect(client.seen.removeItem).toHaveBeenCalledWith("it_9");
    });

    it("opens For you at the latest comment once per item and leaves an empty thread at the top", async () => {
        const client = fakeClient() as unknown as MatronJournalClient;
        const item = trackerItem({ id: "it_1" });
        const other = trackerItem({ id: "it_2", num: 2 });
        const empty = trackerItem({ id: "it_3", num: 3 });
        const comment = trackerComment();
        const scroll = (container: HTMLElement): HTMLDivElement =>
            container.querySelector<HTMLDivElement>(".mj_TrackerDetail_scroll")!;
        const height = jest.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(1200);
        const viewport = jest.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(400);
        const detail = (selected: TrackerItem, comments: TrackerComment[]): React.ReactElement => (
            <DetailVariantContext.Provider value="new">
                <ItemDetail item={selected} comments={comments} client={client} onBack={jest.fn()} openAtLatest />
            </DetailVariantContext.Provider>
        );
        try {
            const { root, container } = await mount(detail(item, [comment]));
            expect(scroll(container).scrollTop).toBe(800);

            const next = trackerComment({ id: "cm_new" });
            height.mockReturnValue(1300);
            await act(async () => root.render(detail(item, [comment, next])));
            expect(scroll(container).scrollTop).toBe(900);

            scroll(container).scrollTop = 100;
            height.mockReturnValue(1400);
            await act(async () => root.render(detail(item, [comment, next, trackerComment({ id: "cm_latest" })])));
            expect(scroll(container).scrollTop).toBe(100);

            await act(async () => root.render(detail(other, [comment])));
            expect(scroll(container).scrollTop).toBe(1000);

            await act(async () => root.render(detail(empty, [])));
            expect(scroll(container).scrollTop).toBe(0);
            await act(async () => root.render(detail(empty, [comment])));
            expect(scroll(container).scrollTop).toBe(0);
            await act(async () => root.unmount());
        } finally {
            height.mockRestore();
            viewport.mockRestore();
        }
    });

    it.each(["focusin", "scroll"])("cancels the deferred For you opening scroll on %s", async (event) => {
        const client = fakeClient() as unknown as MatronJournalClient;
        const height = jest.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(1200);
        const viewport = jest.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(400);
        const frames = new Map<number, FrameRequestCallback>();
        let nextFrame = 0;
        const request = jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
            frames.set(++nextFrame, callback);
            return nextFrame;
        });
        const cancel = jest.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => void frames.delete(id));
        const { root, container } = await mount(
            <DetailVariantContext.Provider value="new">
                <ItemDetail
                    item={trackerItem()}
                    comments={[trackerComment()]}
                    client={client}
                    onBack={jest.fn()}
                    openAtLatest
                />
            </DetailVariantContext.Provider>,
        );
        try {
            const pane = container.querySelector<HTMLDivElement>(".mj_TrackerDetail_scroll")!;
            expect(pane.scrollTop).toBe(800);
            await act(async () => pane.dispatchEvent(new Event("scroll")));
            expect(frames.size).toBeGreaterThan(0);

            await act(async () => {
                if (event === "focusin") container.querySelector("textarea")!.focus();
                pane.scrollTop = 100;
                if (event === "scroll") pane.dispatchEvent(new Event("scroll"));
                for (const frame of frames.values()) frame(0);
            });
            expect(pane.scrollTop).toBe(100);
        } finally {
            await act(async () => root.unmount());
            height.mockRestore();
            viewport.mockRestore();
            request.mockRestore();
            cancel.mockRestore();
        }
    });

    it("shows the needs-you status pill for an open awaiting-user item", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ state: "open", awaiting: "user" })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        const pill = container.querySelector(".mj_TrackerStatusPill");
        expect(pill?.textContent).toBe("Needs you");
        expect(pill?.classList.contains("mj_TrackerStatusPill_needsyou")).toBe(true);
    });

    it("shows the closed resolution pill for a closed item", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ state: "closed", awaiting: null, resolution: "done", kind: "task" })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        expect(container.querySelector(".mj_TrackerStatusPill")?.textContent).toBe("Closed · Done");
    });

    it("new item menu moves to an open mission via PATCH", async () => {
        const client = new MatronJournalClient();
        const originalFetch = globalThis.fetch;
        const bytes = new TextEncoder().encode("{}");
        const fetchMock = jest
            .fn()
            .mockResolvedValue({ status: 200, headers: new Headers(), arrayBuffer: async () => bytes.buffer });
        globalThis.fetch = fetchMock;
        (client as unknown as { api: unknown }).api = new JournalApi("https://journal.example", "token");
        const mission = trackerMission({ num: 42, title: "Target mission" });
        jest.spyOn(client, "getSnapshot").mockReturnValue({
            ...client.getSnapshot(),
            conversations: [],
            missions: [mission, trackerMission({ num: 43, state: "closed", title: "Closed mission" })],
        });
        jest.spyOn(client, "loadMissions").mockResolvedValue(undefined);
        const { container, root } = await mount(
            <DetailVariantContext.Provider value="new">
                <ItemDetail item={trackerItem({ kind: "task" })} comments={[]} client={client} onBack={jest.fn()} />
            </DetailVariantContext.Provider>,
        );
        try {
            await openMenu(container);
            expect(menuLabels(container)).toEqual([
                "Mark done",
                "Dismiss",
                "Route elsewhere",
                "Move to mission…",
                "Copy link",
            ]);
            await act(async () =>
                [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
                    .find((x) => x.textContent === "Move to mission…")!
                    .click(),
            );
            const dialog = document.querySelector('[role="dialog"]')!;
            expect(dialog.textContent).not.toContain("Closed mission");
            await act(async () =>
                [...dialog.querySelectorAll<HTMLButtonElement>("button")]
                    .find((x) => x.textContent?.includes("Target mission"))!
                    .click(),
            );
            expect(fetchMock).toHaveBeenCalledTimes(1);
            const [url, request] = fetchMock.mock.calls[0];
            expect(String(url)).toBe("https://journal.example/items/1");
            expect(request.method).toBe("PATCH");
            expect(JSON.parse(request.body)).toEqual({ mission: 42 });
        } finally {
            globalThis.fetch = originalFetch;
            await act(async () => root.unmount());
            container.remove();
        }
    });
    it("offers Mark done and Dismiss for a task", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ kind: "task", awaiting: "agent" })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        await openMenu(container);
        expect(menuLabels(container)).toEqual(["Mark done", "Dismiss", "Route elsewhere"]);
    });

    it("offers only Dismiss for a question until the user has replied", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ kind: "question", awaiting: "user" })}
                comments={[trackerComment({ author: "agent" })]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        await openMenu(container);
        expect(menuLabels(container)).toEqual(["Dismiss", "Route elsewhere"]);
    });

    it("unlocks Mark answered for a question once a user comment exists", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ kind: "question", awaiting: "user" })}
                comments={[trackerComment({ author: "user" })]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        await openMenu(container);
        expect(menuLabels(container)).toEqual(["Mark answered", "Dismiss", "Route elsewhere"]);
    });

    it("offers Reverse, Mark decided and Dismiss for a decision", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ kind: "decision", awaiting: "user" })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        await openMenu(container);
        expect(menuLabels(container)).toEqual(["Reverse", "Mark decided", "Dismiss", "Route elsewhere"]);
    });

    it("offers Reopen for a closed item", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ state: "closed", awaiting: null, resolution: "done", kind: "task" })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        await openMenu(container);
        expect(menuLabels(container)).toEqual(["Reopen", "Route elsewhere"]);
    });

    it("offers no Reopen for a closed consent item", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({
                    state: "closed",
                    awaiting: null,
                    resolution: "decided",
                    kind: "decision",
                    links: [{ url: "matron://consent/spawn/sp_1", title: "Spawn request" }],
                })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        expect(container.querySelector(".mj_TrackerMenu_button")).toBeNull();
        expect(client.reopenTrackerItem).not.toHaveBeenCalled();
    });

    it("still offers Reopen for a closed item whose links are not consent links", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({
                    state: "closed",
                    awaiting: null,
                    resolution: "done",
                    kind: "task",
                    links: [{ url: "https://example.com/pull/1" }, { url: "matron://item/4" }],
                })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        await openMenu(container);
        expect(menuLabels(container)).toEqual(["Reopen", "Route elsewhere"]);
    });

    it("routes a resolve click through client.closeTrackerItem", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ num: 12, kind: "task", awaiting: "agent" })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        await openMenu(container);
        await act(async () => {
            Array.from(container.querySelectorAll<HTMLButtonElement>(".mj_TrackerMenu_item"))
                .find((node) => node.textContent === "Mark done")!
                .click();
        });

        expect(client.closeTrackerItem).toHaveBeenCalledWith(12, "done");
    });

    it("sends a reply through client.postTrackerComment", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ num: 12 })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        const textarea = container.querySelector<HTMLTextAreaElement>(".mj_TrackerComposer_input")!;
        const setValue = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
        await act(async () => {
            setValue.call(textarea, "on it, deploying now");
            textarea.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
            container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click();
        });

        expect(client.postTrackerComment).toHaveBeenCalledWith(
            12,
            { body: "on it, deploying now" },
            expect.any(String),
        );
    });

    // F1: a failed send keeps the draft; retrying the SAME text must reuse the idempotency key so the
    // server can dedupe a comment that committed before its response was lost. New text → new key.
    it("reuses the idempotency key across retries of the same draft, mints a new one when it changes", async () => {
        const client = fakeClient();
        client.postTrackerComment.mockResolvedValue({ ok: false }); // every send fails → draft (and key) persist
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ num: 12 })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        const textarea = container.querySelector<HTMLTextAreaElement>(".mj_TrackerComposer_input")!;
        const setValue = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
        const type = async (text: string): Promise<void> => {
            await act(async () => {
                setValue.call(textarea, text);
                textarea.dispatchEvent(new Event("input", { bubbles: true }));
            });
        };
        const clickSend = async (): Promise<void> => {
            await act(async () => {
                container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click();
            });
        };

        await type("please retry cleanly");
        await clickSend();
        await clickSend(); // retry of identical text
        const key1a = client.postTrackerComment.mock.calls[0][2];
        const key1b = client.postTrackerComment.mock.calls[1][2];
        expect(key1a).toBe(key1b);

        await type("actually a different comment");
        await clickSend();
        const key2 = client.postTrackerComment.mock.calls[2][2];
        expect(key2).not.toBe(key1a);
    });

    // F2: a failed send (mutator resolves false) must NOT clear the composer — the typed text is the
    // user's only copy, and destroying it on offline/auth/5xx is silent data loss.
    it("keeps the reply draft intact when the send fails", async () => {
        const client = fakeClient();
        client.postTrackerComment.mockResolvedValue({ ok: false });
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ num: 12 })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        const textarea = container.querySelector<HTMLTextAreaElement>(".mj_TrackerComposer_input")!;
        const setValue = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
        await act(async () => {
            setValue.call(textarea, "important context I do not want to lose");
            textarea.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
            container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click();
        });

        expect(client.postTrackerComment).toHaveBeenCalledWith(
            12,
            { body: "important context I do not want to lose" },
            expect.any(String),
        );
        expect(container.querySelector<HTMLTextAreaElement>(".mj_TrackerComposer_input")!.value).toBe(
            "important context I do not want to lose",
        );
    });

    // F6: a matron://item deep link inside the item body must render as an activatable in-app link
    // (tap → openTrackerLink), not be stripped/inert as it was before the handler was threaded in.
    it("renders a matron://item link in the body as an activatable in-app link", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ num: 12, body: "follow up on [item thirty-four](matron://item/34)" })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        const link = container.querySelector<HTMLAnchorElement>(".mj_TrackerItemBody a.mj_TrackerLink");
        expect(link).not.toBeNull();
        expect(link?.textContent).toBe("item thirty-four");

        await act(async () => {
            link!.click();
        });
        expect(client.openTrackerLink).toHaveBeenCalledWith("item", 34);
    });

    // F4: a malformed tracker URL the renderer rejects (num 0 / out-of-range) must NOT leak a live
    // custom-scheme href to the browser. The URL transform and the anchor parser share one predicate,
    // so a rejected link is sanitized to an inert anchor, never emitted as `matron://…`.
    it("renders an invalid matron:// link inert, not as a live custom-scheme href", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ num: 12, body: "bad [zero](matron://item/0)" })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        expect(container.querySelector(".mj_TrackerItemBody a.mj_TrackerLink")).toBeNull();
        const anchor = container.querySelector<HTMLAnchorElement>(".mj_TrackerItemBody a");
        // Either no anchor, or an anchor whose href was stripped — never a live matron:// URL.
        expect(anchor?.getAttribute("href") ?? "").not.toContain("matron:");
    });

    it("renders a status comment as a centered derived line with its note beneath as a comment card", async () => {
        const client = fakeClient();
        const to: StatusSnapshot = { state: "closed", resolution: "done", awaiting: null };
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ state: "closed", awaiting: null, resolution: "done" })}
                comments={[
                    trackerComment({
                        id: "cm_status",
                        kind: "status",
                        author: "agent",
                        body: "Shipped in the **morning** build.",
                        meta: { to },
                    }),
                ]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        const thread = container.querySelector(".mj_TrackerThread")!;
        const statusRow = thread.querySelector(".mj_TrackerStatusRow");
        expect(statusRow?.textContent).toBe("Agent closed this as done");
        // The line stays the bare transition; the note is NOT folded into it.
        expect(statusRow?.textContent).not.toContain("Shipped");

        const card = thread.querySelector(".mj_TrackerComment");
        expect(card).not.toBeNull();
        expect(card?.classList.contains("mj_TrackerComment_agent")).toBe(true);
        expect(card?.querySelector(".mj_TrackerComment_author")?.textContent).toBe("Agent");
        expect(card?.querySelector(".mj_TrackerComment_time")?.textContent).toBeTruthy();
        expect(card?.querySelector(".mj_TrackerProse strong")?.textContent).toBe("morning");
        // Line first, card second.
        expect(Array.from(thread.children).map((node) => node.className)).toEqual([
            "mj_TrackerStatusRow",
            "mj_TrackerComment mj_TrackerComment_agent",
        ]);
    });

    it("styles a user's closing note card with the user class", async () => {
        const client = fakeClient();
        const from: StatusSnapshot = { state: "closed", resolution: "done", awaiting: null };
        const to: StatusSnapshot = { state: "open", resolution: null, awaiting: "agent" };
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ state: "open", awaiting: "agent" })}
                comments={[
                    trackerComment({
                        id: "cm_reopen",
                        kind: "status",
                        author: "user",
                        body: "Not fixed",
                        meta: { from, to },
                    }),
                ]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        expect(container.querySelector(".mj_TrackerStatusRow")?.textContent).toBe("You reopened this");
        const card = container.querySelector(".mj_TrackerComment_user");
        expect(card?.querySelector(".mj_TrackerComment_author")?.textContent).toBe("You");
        expect(card?.querySelector(".mj_TrackerProse")?.textContent).toBe("Not fixed");
    });

    it("makes links in a closing note clickable: bare matron://item opens the item, https opens a tab", async () => {
        const client = fakeClient();
        const to: StatusSnapshot = { state: "closed", resolution: "cancelled", awaiting: null };
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ state: "closed", awaiting: null, resolution: "cancelled" })}
                comments={[
                    trackerComment({
                        id: "cm_status",
                        kind: "status",
                        author: "agent",
                        body: "Duplicate: the steps are on #68 (matron://item/68). See https://example.com/run",
                        meta: { to },
                    }),
                ]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        const card = container.querySelector(".mj_TrackerComment")!;
        const itemLink = card.querySelector<HTMLAnchorElement>("a.mj_TrackerLink");
        expect(itemLink?.textContent).toBe("matron://item/68");
        expect(itemLink?.getAttribute("href")).toBe("matron://item/68");
        await act(async () => {
            itemLink!.click();
        });
        expect(client.openTrackerLink).toHaveBeenCalledWith("item", 68);

        const external = card.querySelector<HTMLAnchorElement>('a[href="https://example.com/run"]');
        expect(external?.getAttribute("target")).toBe("_blank");
    });

    it("renders only the centered line for a status comment with an empty body", async () => {
        const client = fakeClient();
        const to: StatusSnapshot = { state: "closed", resolution: "done", awaiting: null };
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({ state: "closed", awaiting: null, resolution: "done" })}
                comments={[
                    trackerComment({ id: "cm_status", kind: "status", author: "agent", body: "  \n", meta: { to } }),
                ]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        const thread = container.querySelector(".mj_TrackerThread")!;
        expect(thread.children).toHaveLength(1);
        expect(thread.querySelector(".mj_TrackerStatusRow")?.textContent).toBe("Agent closed this as done");
        expect(thread.querySelector(".mj_TrackerComment")).toBeNull();
    });

    it("renders a status comment with no displayable transition but a note as just the card", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <ItemDetail
                item={trackerItem()}
                comments={[
                    trackerComment({
                        id: "cm_status",
                        kind: "status",
                        author: "agent",
                        body: "Context note",
                        meta: null,
                    }),
                ]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );

        const thread = container.querySelector(".mj_TrackerThread")!;
        expect(thread.querySelector(".mj_TrackerStatusRow")).toBeNull();
        expect(thread.querySelector(".mj_TrackerComment .mj_TrackerProse")?.textContent).toBe("Context note");
    });

    describe("comment author", () => {
        const heads = (container: HTMLElement): string[][] =>
            Array.from(container.querySelectorAll(".mj_TrackerComment_head")).map((head) =>
                Array.from(head.querySelectorAll(".mj_TrackerComment_author, .mj_TrackerComment_convo")).map(
                    (node) => node.textContent ?? "",
                ),
            );

        it("heads each agent comment with the box and conversation that wrote it", async () => {
            const client = fakeClient();
            client.getSnapshot.mockReturnValue({
                selectedConversationId: "c1",
                conversations: [{ id: "c-b", title: "Renamed chat" }],
                agents: [{ device_id: 7, name: "box-c" }],
            });
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({})}
                    comments={[
                        trackerComment({
                            author: "agent",
                            id: "1",
                            device_name: "box-a",
                            convo_id: "c-a",
                            convo_title: "Audit",
                        }),
                        // The loaded conversation's title wins over the one on the comment.
                        trackerComment({
                            author: "agent",
                            id: "2",
                            device_name: "box-b",
                            convo_id: "c-b",
                            convo_title: "Old name",
                        }),
                        // No session named: the box alone.
                        trackerComment({ author: "agent", id: "3", device_name: "box-b" }),
                        // A journal from before the fields: the roster names the writing device.
                        trackerComment({ author: "agent", id: "4", device_id: 7 }),
                        // Nothing names it.
                        trackerComment({ author: "agent", id: "5", device_id: 99 }),
                        trackerComment({ id: "6", author: "user", device_name: "box-a", convo_id: "c-a" }),
                    ]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
            expect(heads(container)).toEqual([
                ["box-a", "Audit"],
                ["box-b", "Renamed chat"],
                ["box-b"],
                ["box-c"],
                ["Agent"],
                ["You"],
            ]);
        });

        it("opens the writing conversation from the header", async () => {
            const client = fakeClient();
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({})}
                    comments={[
                        trackerComment({
                            author: "agent",
                            device_name: "box-a",
                            convo_id: "c-a",
                            convo_title: "Audit",
                        }),
                    ]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
            await act(async () => {
                container.querySelector<HTMLButtonElement>(".mj_TrackerComment_convo")!.click();
            });
            expect(client.closeTrackerView).toHaveBeenCalled();
            expect(client.selectConversation).toHaveBeenCalledWith("c-a");
        });
    });

    describe("route-elsewhere label", () => {
        it("sets the route-elsewhere label from the menu when unset", async () => {
            const client = fakeClient();
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({ num: 12, labels: [] })}
                    comments={[]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
            await openMenu(container);
            expect(menuLabels(container)).toContain("Route elsewhere");
            await act(async () => {
                Array.from(container.querySelectorAll<HTMLButtonElement>(".mj_TrackerMenu_item"))
                    .find((node) => node.textContent === "Route elsewhere")!
                    .click();
            });
            expect(client.setItemLabels).toHaveBeenCalledWith(12, ["route-elsewhere"]);
        });

        it("clears the label via a Handle-here toggle and renders the actionable chip, not a raw label", async () => {
            const client = fakeClient();
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({ num: 12, labels: ["urgent", "route-elsewhere"] })}
                    comments={[]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
            // The reserved label renders as its own accented chip, and the raw "route-elsewhere"
            // string never appears as a plain label.
            const chip = container.querySelector(".mj_TrackerLabel_routeElsewhere");
            expect(chip?.textContent).toContain("Handle elsewhere");
            const rawLabels = Array.from(container.querySelectorAll(".mj_TrackerLabel"))
                .filter((n) => !n.classList.contains("mj_TrackerLabel_routeElsewhere"))
                .map((n) => n.textContent);
            expect(rawLabels).toEqual(["urgent"]);
            // The toggle now reads "Handle here" and removes the label, preserving the others.
            await openMenu(container);
            expect(menuLabels(container)).toContain("Handle here");
            await act(async () => {
                Array.from(container.querySelectorAll<HTMLButtonElement>(".mj_TrackerMenu_item"))
                    .find((node) => node.textContent === "Handle here")!
                    .click();
            });
            expect(client.setItemLabels).toHaveBeenCalledWith(12, ["urgent"]);
        });
    });
    it("opens a Files deep-link chip in-app and keeps other link chips as new tabs", async () => {
        const client = fakeClient();
        const filesUrl = `${window.location.origin}/#files=${encodeURIComponent("/root/a/plan.md")}`;
        const { container } = await mount(
            <ItemDetail
                item={trackerItem({
                    links: [
                        { url: filesUrl, title: "plan" },
                        { url: "https://github.com/easelyte/matron-web/pull/1", title: "PR" },
                    ],
                })}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );
        const [filesChip, prChip] = Array.from(container.querySelectorAll<HTMLAnchorElement>(".mj_TrackerLinkChip"));
        const openedPaths: string[] = [];
        const onViewerOpen = (event: Event): void =>
            void openedPaths.push((event as CustomEvent<{ path: string }>).detail.path);
        window.addEventListener(FILE_VIEWER_OPEN, onViewerOpen);
        const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });

        await act(async () => {
            filesChip.dispatchEvent(click);
        });
        window.removeEventListener(FILE_VIEWER_OPEN, onViewerOpen);
        window.history.replaceState(null, "", "/");

        expect(filesChip.hasAttribute("target")).toBe(false);
        expect(click.defaultPrevented).toBe(true);
        expect(openedPaths).toEqual(["/root/a/plan.md"]);
        expect(prChip.getAttribute("target")).toBe("_blank");
    });

    describe("origin line", () => {
        it("falls back to the journal-supplied origin title for a conversation not in the loaded list", async () => {
            const client = fakeClient();
            client.getSnapshot.mockReturnValue({ selectedConversationId: "c-here", conversations: [] });
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({ origin_convo_id: "c-old", origin_convo_title: "Auth refactor" })}
                    comments={[]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
            expect(container.querySelector(".mj_TrackerOrigin")?.textContent).toBe("Opened from Auth refactor");
        });

        it("prefers the live conversation title over the one on the item", async () => {
            const client = fakeClient();
            client.getSnapshot.mockReturnValue({
                selectedConversationId: "c-here",
                conversations: [{ id: "c-old", title: "Renamed chat" }],
            });
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({ origin_convo_id: "c-old", origin_convo_title: "Auth refactor" })}
                    comments={[]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
            expect(container.querySelector(".mj_TrackerOrigin")?.textContent).toBe("Opened from Renamed chat");
        });

        it("reads 'Conversation' when neither source has a title (an older journal)", async () => {
            const client = fakeClient();
            client.getSnapshot.mockReturnValue({ selectedConversationId: "c-here", conversations: [] });
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({ origin_convo_id: "c-old", origin_convo_title: null })}
                    comments={[]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
            expect(container.querySelector(".mj_TrackerOrigin")?.textContent).toBe("Opened from Conversation");
        });
    });
});

describe("ItemDetail origin line", () => {
    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    it("follows a rename of the origin conversation without remounting", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({
            selectedConversationId: "c-here",
            conversations: [{ id: "c-old", title: "Old name" }],
        });
        const item = trackerItem({ origin_convo_id: "c-old" });
        const detail = (): React.ReactElement => (
            <ItemDetail
                item={item}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />
        );
        const { container, root } = await mount(detail());
        expect(container.querySelector(".mj_TrackerOrigin")?.textContent).toBe("Opened from Old name");

        // The client replaces its conversation list on a rename and re-renders the pane.
        client.getSnapshot.mockReturnValue({
            selectedConversationId: "c-here",
            conversations: [{ id: "c-old", title: "New name" }],
        });
        await act(async () => {
            root.render(detail());
        });
        expect(container.querySelector(".mj_TrackerOrigin")?.textContent).toBe("Opened from New name");
    });

    describe("buttons on a follow-up comment", () => {
        const question = trackerComment({
            id: "ic_q",
            author: "agent",
            body: "Merge it?",
            actions: ["Merge", "Screenshot first"],
            chosen_action: null,
        });
        const buttons = (container: HTMLElement): HTMLButtonElement[] =>
            Array.from(container.querySelectorAll<HTMLButtonElement>(".mj_TrackerAction"));

        it("draws a comment's buttons under that comment, and none on a comment that offers none", async () => {
            const client = fakeClient();
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({ state: "open", awaiting: "user" })}
                    comments={[trackerComment({ id: "ic_plain", author: "agent", body: "FYI", actions: [] }), question]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );

            const cards = Array.from(container.querySelectorAll(".mj_TrackerComment"));
            expect(cards[0].querySelector(".mj_TrackerActions")).toBeNull();
            expect(buttons(cards[1] as HTMLElement).map((b) => b.textContent)).toEqual(["Merge", "Screenshot first"]);
            expect(buttons(container).every((b) => b.getAttribute("aria-pressed") === "false")).toBe(true);
        });

        it("draws nothing for a comment from a journal that predates comment actions", async () => {
            const client = fakeClient();
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem()}
                    comments={[trackerComment({ author: "agent", body: "Merge it?" })]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
            expect(container.querySelector(".mj_TrackerActions")).toBeNull();
        });

        it("a tap posts the label as the answer to that comment", async () => {
            const client = fakeClient();
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({ num: 12, state: "open", awaiting: "user" })}
                    comments={[question]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );

            await act(async () => {
                buttons(container)[1].click();
            });

            expect(client.commentItem).toHaveBeenCalledTimes(1);
            const [num, body, key] = client.commentItem.mock.calls[0];
            expect(num).toBe(12);
            expect(body).toEqual({ action: "Screenshot first", reply_to: "ic_q" });
            expect(typeof key).toBe("string");
        });

        it("a failed tap reuses its idempotency key on the retry; a sent one does not", async () => {
            const client = fakeClient();
            client.commentItem.mockResolvedValueOnce(false);
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({ state: "open", awaiting: "user" })}
                    comments={[question]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );

            for (let i = 0; i < 3; i += 1) {
                await act(async () => {
                    buttons(container)[0].click();
                });
            }

            const keys = client.commentItem.mock.calls.map((call) => call[2]);
            expect(keys[1]).toBe(keys[0]);
            expect(keys[2]).not.toBe(keys[1]);
        });

        it("does not replay a failed tap's key once another answer has been sent", async () => {
            const client = fakeClient();
            client.commentItem.mockResolvedValueOnce(false);
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({ state: "open", awaiting: "user" })}
                    comments={[question]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );

            // "Merge" fails, "Screenshot first" is sent, then "Merge" again: a new answer, a new key.
            for (const index of [0, 1, 0]) {
                await act(async () => {
                    buttons(container)[index].click();
                });
            }

            const keys = client.commentItem.mock.calls.map((call) => call[2]);
            expect(client.commentItem.mock.calls.map((call) => call[1].action)).toEqual([
                "Merge",
                "Screenshot first",
                "Merge",
            ]);
            expect(new Set(keys).size).toBe(3);
        });

        it("marks the chosen button, and only on the comment it answers", async () => {
            const client = fakeClient();
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({ state: "open", awaiting: "agent" })}
                    comments={[
                        { ...question, chosen_action: "Merge" },
                        trackerComment({
                            id: "ic_tap",
                            author: "user",
                            body: "Merge",
                            action: "Merge",
                            reply_to: "ic_q",
                        }),
                        trackerComment({ id: "ic_q2", author: "agent", body: "Now?", actions: ["Merge", "Later"] }),
                    ]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );

            const pressed = buttons(container).map((b) => [b.textContent, b.getAttribute("aria-pressed")]);
            expect(pressed).toEqual([
                ["Merge", "true"],
                ["Screenshot first", "false"],
                ["Merge", "false"],
                ["Later", "false"],
            ]);
            expect(container.querySelectorAll(".mj_TrackerAction_chosen")).toHaveLength(1);
            // Still open, so the answer can be changed.
            expect(buttons(container).every((b) => !b.disabled)).toBe(true);
        });

        it("keeps the buttons as a record on a closed item, without letting them be tapped", async () => {
            const client = fakeClient();
            const { container } = await mount(
                <ItemDetail
                    item={trackerItem({ state: "closed", resolution: "done", awaiting: null })}
                    comments={[{ ...question, chosen_action: "Merge" }]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );

            expect(buttons(container).every((b) => b.disabled)).toBe(true);
            expect(container.querySelector(".mj_TrackerAction_chosen")?.textContent).toBe("Merge");
            await act(async () => {
                buttons(container)[1].click();
            });
            expect(client.commentItem).not.toHaveBeenCalled();
        });
    });
});

describe("ItemDetail buttons on the item itself", () => {
    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    const question = (over: Partial<TrackerItem> = {}): TrackerItem =>
        trackerItem({
            num: 12,
            kind: "question",
            state: "open",
            awaiting: "user",
            body: "Which layout?",
            actions: ["Option A", "Option B"],
            chosen_action: null,
            ...over,
        });
    const itemButtons = (container: HTMLElement): HTMLButtonElement[] =>
        Array.from(container.querySelectorAll<HTMLButtonElement>(".mj_TrackerItemActions .mj_TrackerAction"));
    const detail = (client: FakeClient, item: TrackerItem, comments: TrackerComment[] = []): React.ReactElement => (
        <ItemDetail
            item={item}
            comments={comments}
            client={client as unknown as MatronJournalClient}
            onBack={jest.fn()}
        />
    );

    it("draws the item's buttons under the body, before the thread", async () => {
        const client = fakeClient();
        const { container } = await mount(
            detail(client, question(), [trackerComment({ id: "ic_1", author: "agent", body: "More context" })]),
        );

        expect(itemButtons(container).map((b) => b.textContent)).toEqual(["Option A", "Option B"]);
        expect(itemButtons(container).every((b) => b.getAttribute("aria-pressed") === "false" && !b.disabled)).toBe(
            true,
        );
        const group = container.querySelector(".mj_TrackerItemActions")!;
        const body = container.querySelector(".mj_TrackerItemBody")!;
        const thread = container.querySelector(".mj_TrackerThread")!;
        expect(body.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(group.compareDocumentPosition(thread) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("draws them while the item is with the agent too, so the answer can be changed", async () => {
        const client = fakeClient();
        const { container } = await mount(detail(client, question({ awaiting: "agent", chosen_action: "Option A" })));
        expect(itemButtons(container).map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
            ["Option A", "true"],
            ["Option B", "false"],
        ]);
        expect(itemButtons(container).every((b) => !b.disabled)).toBe(true);
    });

    it("draws none on an item that offers none, or on a journal that predates item actions", async () => {
        const client = fakeClient();
        const { container, root } = await mount(detail(client, question({ actions: [] })));
        expect(container.querySelector(".mj_TrackerItemActions")).toBeNull();
        await act(async () => root.render(detail(client, question({ actions: undefined }))));
        expect(container.querySelector(".mj_TrackerItemActions")).toBeNull();
    });

    it("hides them once the item is closed", async () => {
        const client = fakeClient();
        const { container } = await mount(
            detail(
                client,
                question({ state: "closed", resolution: "answered", awaiting: null, chosen_action: "Option B" }),
            ),
        );
        expect(container.querySelector(".mj_TrackerItemActions")).toBeNull();
    });

    it("a tap posts the label as the item's answer, with no reply_to", async () => {
        const client = fakeClient();
        const { container } = await mount(detail(client, question()));

        await act(async () => {
            itemButtons(container)[1].click();
        });

        expect(client.commentItem).toHaveBeenCalledTimes(1);
        const [num, body, key] = client.commentItem.mock.calls[0];
        expect(num).toBe(12);
        expect(body).toEqual({ action: "Option B", body: "Option B" });
        expect(typeof key).toBe("string");
    });

    it("marks the tap as chosen and disables every button while it is on its way", async () => {
        const client = fakeClient();
        let settle!: (ok: boolean) => void;
        client.commentItem.mockReturnValueOnce(new Promise<boolean>((resolve) => (settle = resolve)));
        const { container } = await mount(detail(client, question()));

        await act(async () => {
            itemButtons(container)[0].click();
        });
        expect(itemButtons(container).map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
        expect(itemButtons(container).every((b) => b.disabled)).toBe(true);

        await act(async () => settle(true));
        expect(itemButtons(container).every((b) => !b.disabled)).toBe(true);
    });

    it.each(["offline", "timeout", "background", "dropped", "5xx"] as const)(
        "keeps the tapped approval visible and the retry safe after %s",
        async (failure) => {
            jest.useFakeTimers();
            const online = jest.spyOn(navigator, "onLine", "get").mockReturnValue(failure !== "offline");
            const client = fakeClient();
            const never = new Promise<boolean>(() => undefined);
            client.commentItem.mockImplementation(() =>
                failure === "5xx" ? Promise.reject(new JournalApiError("unavailable", 503)) : never,
            );
            const item = question({ consent: "chat", labels: ["consent"], actions: ["Approve", "Decline"] });
            const yes = trackerComment({ author: "user", body: "Yes" });
            const hint = "This card needs a tap on Approve or Decline.";
            const { container, root } = await mount(
                <DetailVariantContext.Provider value="new">
                    {detail(client, item, [yes])}
                </DetailVariantContext.Provider>,
            );
            try {
                expect(container.textContent).toContain(hint);
                await act(async () => itemButtons(container)[0].click());
                expect(container.textContent).not.toContain(hint);
                if (failure === "timeout" || failure === "dropped" || failure === "background") {
                    expect(itemButtons(container).map((button) => [button.textContent, button.disabled])).toEqual([
                        ["Sending…", true],
                        ["Decline", true],
                    ]);
                    await act(async () => {
                        if (failure === "dropped") {
                            online.mockReturnValue(false);
                            window.dispatchEvent(new Event("offline"));
                        } else if (failure === "background") {
                            jest.setSystemTime(Date.now() + 10_000);
                            document.dispatchEvent(new Event("visibilitychange"));
                        } else jest.advanceTimersByTime(10_000);
                    });
                    expect(client.commentItem.mock.calls[0][3].aborted).toBe(true);
                }
                expect(container.querySelector('.mj_TrackerActions_keyNote[role="alert"]')?.textContent).toBe(
                    "Didn't send. Try again.",
                );
                expect(container.textContent).not.toContain(hint);
                expect(itemButtons(container).every((button) => !button.disabled)).toBe(true);
                if (failure === "offline") expect(client.commentItem).not.toHaveBeenCalled();
                const originalKey = client.commentItem.mock.calls[0]?.[2];
                online.mockReturnValue(true);
                client.commentItem.mockResolvedValueOnce(true);
                await act(async () => itemButtons(container)[0].click());
                if (originalKey) expect(client.commentItem.mock.lastCall[2]).toBe(originalKey);
                expect(container.textContent).not.toContain("Didn't send. Try again.");
            } finally {
                await act(async () => root.unmount());
                online.mockRestore();
                jest.useRealTimers();
            }
        },
    );

    it("reports an already answered card without offering a second answer", async () => {
        const client = fakeClient();
        client.commentItem.mockRejectedValue(
            new JournalApiError("conflict", 409, "conflict", undefined, {
                reason: "already_answered",
                message: "Already answered: this request was declined.",
            }),
        );
        const { container } = await mount(
            detail(client, question({ actions: ["Approve", "Decline"], consent: "chat" })),
        );
        await act(async () => itemButtons(container)[0].click());
        expect(itemButtons(container)).toHaveLength(0);
        expect(container.textContent).toContain("Already answered: this request was declined.");
        expect(container.textContent).not.toContain("Didn't send.");
    });

    it("tells a room approval's author to tap after a typed yes while the card waits", async () => {
        const client = fakeClient();
        const item = question({
            actions: ["Approve", "Decline"],
            consent: "chat",
            labels: ["consent"],
            origin_convo_id: "room",
            working: { state: "queued", since: Date.now(), until: Date.now() + 60_000 },
        });
        const comment = trackerComment({ author: "user", body: "Yes" });
        const { container, root } = await mount(detail(client, item, [comment]));
        expect(container.textContent).toContain("This card needs a tap on Approve or Decline.");
        expect(container.querySelector("textarea")?.placeholder).toBe("Tap to decide…");
        expect(container.querySelector(".mj_TrackerWorking")).toBeNull();
        expect(itemButtons(container).every((button) => !button.disabled)).toBe(true);
        expect(client.commentItem).not.toHaveBeenCalled();
        await act(async () => root.render(detail(client, { ...item, state: "closed" }, [comment])));
        expect(container.textContent).not.toContain("This card needs a tap on Approve or Decline.");
    });

    it("keeps a timed-out typed approval reply as a draft and retries it as text", async () => {
        jest.useFakeTimers();
        const client = fakeClient();
        client.postTrackerComment.mockReturnValueOnce(new Promise(() => undefined));
        const item = question({ actions: ["Approve", "Decline"], consent: "chat", labels: ["consent"] });
        const { container, root } = await mount(detail(client, item));
        try {
            const field = container.querySelector("textarea")!;
            const send = container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!;
            const setValue = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
            await act(async () => {
                setValue.call(field, "Yes");
                field.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await act(async () => send.click());
            await act(async () => jest.advanceTimersByTime(10_000));
            expect(field.value).toBe("Yes");
            expect(container.textContent).toContain("Didn't send. Try again.");
            await act(async () => send.click());
            const [first, retry] = client.postTrackerComment.mock.calls;
            expect(first[1]).toEqual({ body: "Yes" });
            expect(retry[2]).toBe(first[2]);
            expect(client.commentItem).not.toHaveBeenCalled();
        } finally {
            await act(async () => root.unmount());
            jest.useRealTimers();
        }
    });

    it("does nothing when the chosen button is tapped again", async () => {
        const client = fakeClient();
        const { container } = await mount(detail(client, question({ awaiting: "agent", chosen_action: "Option A" })));
        await act(async () => {
            itemButtons(container)[0].click();
        });
        expect(client.commentItem).not.toHaveBeenCalled();
    });

    it("never marks a label the item no longer offers", async () => {
        const client = fakeClient();
        const { container } = await mount(detail(client, question({ chosen_action: "Withdrawn" })));
        expect(container.querySelector(".mj_TrackerItemActions .mj_TrackerAction_chosen")).toBeNull();
    });

    it("a failed tap reuses its key on the retry; a different label gets a new one", async () => {
        const client = fakeClient();
        client.commentItem.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
        const { container } = await mount(detail(client, question()));

        for (const index of [0, 0, 1]) {
            await act(async () => {
                itemButtons(container)[index].click();
            });
        }

        const keys = client.commentItem.mock.calls.map((call) => call[2]);
        expect(keys[1]).toBe(keys[0]);
        expect(keys[2]).not.toBe(keys[1]);
    });

    it("never reuses one item's failed-tap key for the same label on another item", async () => {
        const client = fakeClient();
        client.commentItem.mockResolvedValueOnce(false);
        const { container, root } = await mount(detail(client, question({ id: "it_12", num: 12 })));
        await act(async () => {
            itemButtons(container)[0].click();
        });
        await act(async () => root.render(detail(client, question({ id: "it_13", num: 13 }))));
        await act(async () => {
            itemButtons(container)[0].click();
        });

        expect(client.commentItem.mock.calls.map((call) => call[0])).toEqual([12, 13]);
        expect(client.commentItem.mock.calls[1][2]).not.toBe(client.commentItem.mock.calls[0][2]);
    });

    it("keeps the item's buttons apart from a comment offering the same label", async () => {
        const client = fakeClient();
        const { container } = await mount(
            detail(client, question({ chosen_action: "Option A" }), [
                trackerComment({
                    id: "ic_q",
                    author: "agent",
                    body: "Sure?",
                    actions: ["Option A"],
                    chosen_action: null,
                }),
            ]),
        );
        expect(container.querySelectorAll(".mj_TrackerAction_chosen")).toHaveLength(1);
        await act(async () => {
            container.querySelector<HTMLButtonElement>(".mj_TrackerComment .mj_TrackerAction")!.click();
        });
        expect(client.commentItem.mock.calls[0][1]).toEqual({ action: "Option A", reply_to: "ic_q" });
    });
});

describe("ItemDetail context block", () => {
    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    const onMission = { mission_id: "ms_1", mission_num: 5 };

    function detail(client: FakeClient, item = trackerItem(onMission)): React.ReactElement {
        return (
            <ItemDetail
                item={item}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />
        );
    }

    it("names the mission by its short name from the missions list, and opens it on a tap", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({
            selectedConversationId: "c1",
            conversations: [],
            missions: [trackerMission({ id: "ms_1", num: 5, title: "Ship the tracker", name: "Tracker" })],
        });
        const { container } = await mount(detail(client));

        const row = container.querySelector<HTMLButtonElement>(".mj_TrackerContext_mission")!;
        expect(row.textContent).toBe("#5 Tracker");
        await act(async () => row.click());
        expect(client.openTrackerMission).toHaveBeenCalledWith(5);
        // Listed, so no refresh of the list.
        expect(client.loadMissions).not.toHaveBeenCalled();
    });

    it("falls back to the title when the mission has no short name", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({
            selectedConversationId: "c1",
            conversations: [],
            missions: [trackerMission({ id: "ms_1", num: 5, title: "Ship the tracker", name: null })],
        });
        const { container } = await mount(detail(client));
        expect(container.querySelector(".mj_TrackerContext_mission")?.textContent).toBe("#5 Ship the tracker");
    });

    it("reads 'Mission #N' for a mission not in the loaded list, and refreshes the list once", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({ selectedConversationId: "c1", conversations: [], missions: [] });
        const { container, root } = await mount(detail(client));

        expect(container.querySelector(".mj_TrackerContext_mission")?.textContent).toBe("Mission #5");
        expect(client.loadMissions).toHaveBeenCalledTimes(1);

        // The refreshed list still lacks it (closed, or hidden): no second refresh.
        client.getSnapshot.mockReturnValue({ selectedConversationId: "c1", conversations: [], missions: [] });
        await act(async () => root.render(detail(client)));
        expect(client.loadMissions).toHaveBeenCalledTimes(1);
    });

    it("does not refresh the missions list before it has loaded at all", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({ selectedConversationId: "c1", conversations: [] });
        await mount(detail(client));
        expect(client.loadMissions).not.toHaveBeenCalled();
    });

    it("draws no mission row, and refreshes nothing, for an item on no mission", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({ selectedConversationId: "c1", conversations: [], missions: [] });
        const { container } = await mount(detail(client, trackerItem()));
        expect(container.querySelector(".mj_TrackerContext_mission")).toBeNull();
        expect(client.loadMissions).not.toHaveBeenCalled();
    });

    it("keeps the mission row when the origin is the conversation being viewed", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({ selectedConversationId: "c1", conversations: [] });
        const { container } = await mount(detail(client, trackerItem({ ...onMission, origin_convo_id: "c1" })));
        expect(container.querySelector(".mj_TrackerOrigin")).toBeNull();
        expect(container.querySelector(".mj_TrackerContext_mission")?.textContent).toBe("Mission #5");
    });

    it("draws no conversation row for a granted item, which has no origin", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({ selectedConversationId: undefined, conversations: [] });
        const { container } = await mount(detail(client, trackerItem({ origin_convo_id: "" })));
        expect(container.querySelector(".mj_TrackerOrigin")).toBeNull();
        expect(container.querySelector(".mj_TrackerContext")).toBeNull();
    });

    it("labels the origin with its box and the bridge's topic", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({
            selectedConversationId: "c-here",
            conversations: [
                { id: "c-old", title: "Ship the tracker", auto_title: "[ab] auth refactor", agent_device_id: 7 },
            ],
            agents: [{ device_id: 7, name: "birch" }],
        });
        const { container } = await mount(detail(client, trackerItem({ origin_convo_id: "c-old" })));
        expect(container.querySelector(".mj_TrackerOrigin")?.textContent).toBe("Opened from birch · auth refactor");
    });

    it("names the box of an origin outside the loaded list from the item's origin device", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({
            selectedConversationId: "c-here",
            conversations: [],
            agents: [{ device_id: 7, name: "birch" }],
        });
        const { container } = await mount(
            detail(
                client,
                trackerItem({ origin_convo_id: "c-old", origin_convo_title: "Auth refactor", origin_device_id: 7 }),
            ),
        );
        expect(container.querySelector(".mj_TrackerOrigin")?.textContent).toBe("Opened from birch · Auth refactor");
    });

    it("names the box of a loaded legacy origin with no device from the item's origin device", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({
            selectedConversationId: "c-here",
            conversations: [{ id: "c-old", title: "Auth refactor", agent_device_id: null }],
            agents: [{ device_id: 7, name: "birch" }],
        });
        const { container } = await mount(
            detail(client, trackerItem({ origin_convo_id: "c-old", origin_device_id: 7 })),
        );
        expect(container.querySelector(".mj_TrackerOrigin")?.textContent).toBe("Opened from birch · Auth refactor");
    });

    it("opens the origin conversation on a tap", async () => {
        const client = fakeClient();
        client.getSnapshot.mockReturnValue({ selectedConversationId: "c-here", conversations: [] });
        const { container } = await mount(detail(client, trackerItem({ origin_convo_id: "c-old" })));

        await act(async () => container.querySelector<HTMLButtonElement>(".mj_TrackerOrigin")!.click());
        expect(client.closeTrackerView).toHaveBeenCalled();
        expect(client.selectConversation).toHaveBeenCalledWith("c-old");
    });

    it("updates the offer caption below the current owner and clears it when settled", async () => {
        const client = fakeClient();
        const item = trackerItem({ origin_convo_id: "c-old", origin_convo_title: "Original chat" });
        const handover: TrackerHandover = {
            state: "awaiting_user",
            to_convo_id: "c-target",
            to_convo_title: "Review changes",
            expires_at: Date.now() + 60_000,
        };
        const { container, root } = await mount(detail(client, item));
        expect(container.querySelector(".mj_TrackerHandover")).toBeNull();
        await act(async () => root.render(detail(client, { ...item, handover })));
        const caption = container.querySelector(".mj_TrackerHandover")!;
        expect(caption.textContent).toBe("Offered to Review changes · waiting for your OK");
        expect(caption.previousElementSibling?.textContent).toBe("Opened from Original chat");

        await act(async () => root.render(detail(client, { ...item, handover: { ...handover, state: "offered" } })));
        expect(container.querySelector(".mj_TrackerHandover")?.textContent).toBe(
            "Offered to Review changes · waiting for them to accept",
        );
        expect(container.querySelector(".mj_TrackerOrigin")?.textContent).toBe("Opened from Original chat");
        await act(async () => root.render(detail(client, { ...item, handover: null })));
        expect(container.querySelector(".mj_TrackerHandover")).toBeNull();
        await act(async () => root.unmount());
    });

    it.each([null, "", "   "])("shows an unnamed offer inside its owner's chat (title %p)", async (title) => {
        const client = fakeClient();
        const item = trackerItem({
            handover: {
                state: "offered",
                to_convo_id: "c-target",
                to_convo_title: title,
                expires_at: Date.now() + 60_000,
            },
        });
        const { container, root } = await mount(detail(client, item));
        expect(container.querySelector(".mj_TrackerOrigin")).toBeNull();
        expect(container.querySelector(".mj_TrackerHandover")?.textContent).toBe(
            "Offered to Conversation · waiting for them to accept",
        );
        await act(async () => root.unmount());
    });

    it("clears an offer that expires between render and the timer effect", async () => {
        jest.useFakeTimers();
        try {
            const client = fakeClient();
            const expiresAt = Date.now() + 1_000;
            const item = trackerItem({
                handover: {
                    state: "offered",
                    to_convo_id: "c-target",
                    to_convo_title: "Review changes",
                    expires_at: expiresAt,
                },
            });
            function ExpiringDetail(): React.ReactElement {
                React.useLayoutEffect(() => jest.setSystemTime(expiresAt), []);
                return detail(client, item);
            }
            const { container, root } = await mount(<ExpiringDetail />);
            await act(async () => jest.runOnlyPendingTimers());
            expect(container.querySelector(".mj_TrackerHandover")).toBeNull();
            await act(async () => root.unmount());
        } finally {
            jest.useRealTimers();
        }
    });

    it("removes an expired offer while the detail stays open", async () => {
        jest.useFakeTimers();
        try {
            const client = fakeClient();
            const item = trackerItem({
                handover: {
                    state: "offered",
                    to_convo_id: "c-target",
                    to_convo_title: "Review changes",
                    expires_at: Date.now() + 1_000,
                },
            });
            const { container, root } = await mount(detail(client, item));
            expect(container.querySelector(".mj_TrackerHandover")).not.toBeNull();
            await act(async () => jest.advanceTimersByTime(1_000));
            expect(container.querySelector(".mj_TrackerHandover")).toBeNull();
            expect(container.querySelector(".mj_TrackerContext")).toBeNull();
            await act(async () => root.unmount());
        } finally {
            jest.useRealTimers();
        }
    });
});

describe("ItemDetail spawn consent", () => {
    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    const spawnCard = (over: Record<string, unknown> = {}): JournalEvent => ({
        seq: 40,
        convo_id: "c1",
        ts: 1700000000000,
        sender: "agent:box-b",
        type: "permission_request",
        payload: {
            kind: "agent_spawn",
            request_id: "sp_1",
            from_name: "box-b",
            from_convo_title: "Fix the flaky tests",
            target_name: "box-a",
            workdir: "/srv/app",
            task: "Run the suite and fix flakes",
            topic: "Flake hunt",
            model: "opus",
            effort: "high",
            ...over,
        },
    });
    const consentItem = (over: Partial<TrackerItem> = {}): TrackerItem =>
        trackerItem({
            num: 31,
            kind: "question",
            title: "Start a session on box-a?",
            links: [{ url: "matron://consent/spawn/sp_1", title: "Spawn request" }],
            ...over,
        });
    const rows = (over: Partial<SpawnConsentRows> = {}): SpawnConsentRows => ({
        request: spawnCard(),
        outcome: null,
        ...over,
    });

    function render(client: FakeClient, item: TrackerItem): Promise<{ container: HTMLDivElement; root: Root }> {
        return mount(
            <ItemDetail
                item={item}
                comments={[]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );
    }

    const button = (container: HTMLElement, label: string): HTMLButtonElement | undefined =>
        Array.from(container.querySelectorAll<HTMLButtonElement>(".mj_TrackerConsent button")).find(
            (node) => node.textContent === label,
        );

    it("shows the card's own details inside the item, from the conversation that asked", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows());
        const { container } = await render(client, consentItem());

        expect(client.spawnConsentRows).toHaveBeenCalledWith("c1", "sp_1");
        const card = container.querySelector(".mj_TrackerConsent .mj_PromptCard_spawn")!;
        expect(card.querySelector(".mj_SpawnHeadline")?.textContent).toBe("Flake hunt");
        expect(card.querySelector(".mj_SpawnDetail_target .mj_SpawnDetail_value")?.textContent).toBe("box-a");
        expect(card.querySelector(".mj_SpawnDetail_folder .mj_SpawnDetail_value")?.textContent).toBe("/srv/app");
        expect(card.querySelector(".mj_SpawnDetail_runs .mj_SpawnDetail_value")?.textContent).toBe("opus · high");
        expect(card.querySelector(".mj_SpawnTask")?.textContent).toBe("Run the suite and fix flakes");
        expect(button(container, "Approve")).toBeDefined();
        expect(button(container, "Deny")).toBeDefined();
    });

    it("copies the permission card task without its trailing line breaks", async () => {
        const client = fakeClient();
        const task = "  Review the changes\n\n  and run the suite  ";
        client.spawnConsentRows.mockResolvedValue(rows({ request: spawnCard({ task: task + "\r\n" }) }));
        const writeText = jest.fn().mockResolvedValue(undefined);
        const previousClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
        const { container, root } = await mount(
            <DetailVariantContext.Provider value="new">
                <ItemDetail
                    item={consentItem()}
                    comments={[]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />
            </DetailVariantContext.Provider>,
        );
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
        try {
            const copy = container.querySelector<HTMLButtonElement>('[aria-label="Copy the task"]')!;
            await act(async () => copy.click());
            expect(writeText).toHaveBeenCalledWith(task);
        } finally {
            if (previousClipboard) Object.defineProperty(navigator, "clipboard", previousClipboard);
            else Reflect.deleteProperty(navigator, "clipboard");
            await act(async () => root.unmount());
            container.remove();
        }
    });

    it("sits between the links and the body while the card has not arrived", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows({ request: null }));
        const { container } = await render(client, consentItem({ body: "Box rules allow it." }));

        const order = Array.from(
            container.querySelectorAll(".mj_TrackerLinks, .mj_TrackerConsent, .mj_TrackerItemBody"),
        ).map((node) => node.className);
        expect(order).toEqual(["mj_TrackerLinks", "mj_TrackerConsent", expect.stringContaining("mj_TrackerItemBody")]);
    });

    it("leaves out the body that repeats the request once the card is drawn", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows());
        const { container } = await render(
            client,
            consentItem({ body: "**box-b** asks to start a new agent session on **box-a**." }),
        );

        expect(container.querySelector(".mj_TrackerConsent .mj_PromptCard_spawn")).not.toBeNull();
        expect(container.querySelector(".mj_TrackerItemBody")).toBeNull();
        expect(container.textContent).not.toContain("asks to start a new agent session");
    });

    it("keeps the body under a read-only card that shows no task", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows({ request: spawnCard({ task: "" }) }));
        const { container } = await render(client, consentItem({ body: "The task, as text." }));

        expect(container.querySelector(".mj_TrackerItemBody")?.textContent).toContain("The task, as text.");
    });

    it("approves through the client's consent answer for this item", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows());
        const { container } = await render(client, consentItem());

        await act(async () => button(container, "Approve")!.click());

        expect(client.answerSpawnConsent).toHaveBeenCalledWith(31, "sp_1", "approve", expect.any(AbortSignal));
    });

    it("shows sending while the answer is on its way", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows());
        client.answerSpawnConsent.mockReturnValue(new Promise(() => undefined));
        const { container } = await render(client, consentItem());

        await act(async () => button(container, "Deny")!.click());

        expect(container.querySelector(".mj_TrackerConsent .mj_PromptResolved_pending")?.textContent).toBe("Sending…");
        expect(button(container, "Approve")!.disabled).toBe(true);
    });

    it("replaces a spawn approval's tap hint with its sending or failure state", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows());
        let fail!: (error: Error) => void;
        client.answerSpawnConsent.mockReturnValue(new Promise<void>((_, reject) => (fail = reject)));
        const hint = "This card needs a tap on Approve or Decline.";
        const { container, root } = await mount(
            <ItemDetail
                item={consentItem({ consent: "spawn", awaiting: "user" })}
                comments={[trackerComment({ author: "user", body: "Yes" })]}
                client={client as unknown as MatronJournalClient}
                onBack={jest.fn()}
            />,
        );
        try {
            expect(container.textContent).toContain(hint);
            await act(async () => button(container, "Approve")!.click());
            expect(container.textContent).toContain("Sending…");
            expect(container.textContent).not.toContain(hint);
            await act(async () => fail(new JournalApiError("unavailable", 503)));
            expect(container.querySelector('[role="alert"] .mj_Error')?.textContent).toBe("Didn't send. Try again.");
            expect(container.textContent).not.toContain(hint);
        } finally {
            await act(async () => root.unmount());
        }
    });

    it("says what the user did once the journal closes the item after an accepted approval", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows());
        const { container, root } = await render(client, consentItem());
        await act(async () => button(container, "Approve")!.click());

        await act(async () => {
            root.render(
                <ItemDetail
                    item={consentItem({ state: "closed", awaiting: null, resolution: "decided" })}
                    comments={[]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
        });

        expect(container.querySelector(".mj_TrackerConsent .mj_PromptResolved_approved")?.textContent).toBe(
            "Approved. Starting the chat.",
        );
        expect(button(container, "Approve")).toBeUndefined();
    });

    it("reads a closed item with no outcome and no answer from here as answered elsewhere", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows());
        const { container } = await render(client, consentItem({ state: "closed", awaiting: null }));

        expect(container.querySelector(".mj_TrackerConsent .mj_PromptResolved_expired")?.textContent).toBe(
            "Already answered or timed out.",
        );
        expect(button(container, "Approve")).toBeUndefined();
    });

    it("shows the journal's outcome and opens a started session's room", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(
            rows({ outcome: { request_id: "sp_1", outcome: "started", room_id: "room_9" } }),
        );
        const { container } = await render(client, consentItem({ state: "closed", awaiting: null }));

        expect(container.querySelector(".mj_TrackerConsent .mj_PromptResolved_started .mj_Answered")?.textContent).toBe(
            "Started",
        );
        await act(async () => button(container, "Open")!.click());
        expect(client.closeTrackerView).toHaveBeenCalled();
        expect(client.selectConversation).toHaveBeenCalledWith("room_9", { suppressNotFound: true });
    });

    it("settles a 409 as already answered", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows());
        client.answerSpawnConsent.mockRejectedValue(new JournalApiError("Already resolved", 409));
        const { container } = await render(client, consentItem());

        await act(async () => button(container, "Deny")!.click());

        expect(container.querySelector(".mj_TrackerConsent .mj_PromptResolved_expired")?.textContent).toBe(
            "Already answered or timed out.",
        );
    });

    it("offers no buttons when the card has not reached this browser", async () => {
        const client = fakeClient();
        const { container } = await render(client, consentItem());

        const waiting = container.querySelector(".mj_TrackerConsent_waiting");
        expect(waiting?.textContent).toContain("hasn't reached this browser yet");
        expect(container.querySelectorAll(".mj_TrackerConsent button")).toHaveLength(0);
    });

    it("a waiting card in this browser answers on its own buttons; the item's Approve and Decline are not repeated", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows());
        const { container } = await render(client, consentItem({ actions: ["Approve", "Decline"] }));

        expect(container.querySelectorAll(".mj_TrackerConsent button")).toHaveLength(2);
        expect(container.querySelector(".mj_TrackerItemActions")).toBeNull();
    });

    it("offers neither the card's nor the item's buttons while the card read is in flight", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockReturnValue(new Promise(() => undefined));
        const { container } = await render(client, consentItem({ actions: ["Approve", "Decline"] }));

        expect(container.querySelector(".mj_TrackerItemActions")).toBeNull();
    });

    it("without the card, the item's own Approve and Decline answer it, and the note says so", async () => {
        const client = fakeClient();
        const { container } = await render(client, consentItem({ actions: ["Approve", "Decline"] }));

        expect(container.querySelector(".mj_TrackerConsent_waiting")?.textContent).toContain(
            "Approve or Decline below answers it as the card would.",
        );
        const labels = [...container.querySelectorAll(".mj_TrackerItemActions button")].map((b) => b.textContent);
        expect(labels).toEqual(["Approve", "Decline"]);
    });

    it("shows how the ask ended when only its outcome is here, with Open for a started session", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(
            rows({ request: null, outcome: { request_id: "sp_1", outcome: "started", room_id: "room_9" } }),
        );
        const { container } = await render(client, consentItem({ state: "closed", awaiting: null }));

        expect(container.querySelector(".mj_TrackerConsent_note")?.textContent).toBe("🚀 Spawned session started");
        await act(async () => button(container, "Open")!.click());
        expect(client.selectConversation).toHaveBeenCalledWith("room_9", { suppressNotFound: true });
        expect(button(container, "Approve")).toBeUndefined();
    });

    it("says a closed item's ask is no longer waiting when neither card nor outcome is here", async () => {
        const client = fakeClient();
        const { container } = await render(client, consentItem({ state: "closed", awaiting: null }));

        expect(container.querySelector(".mj_TrackerConsent_note")?.textContent).toBe(
            "This request is no longer waiting for an answer.",
        );
        expect(container.querySelectorAll(".mj_TrackerConsent button")).toHaveLength(0);
    });

    it("reads the ask again when the asking conversation moves", async () => {
        const client = fakeClient();
        const conversation = { id: "c1", title: "Fix the flaky tests", last_seq: 40 };
        client.getSnapshot.mockReturnValue({ selectedConversationId: "c2", conversations: [conversation] });
        const { container, root } = await render(client, consentItem());
        expect(container.querySelector(".mj_TrackerConsent_waiting")).not.toBeNull();

        client.spawnConsentRows.mockResolvedValue(rows());
        client.getSnapshot.mockReturnValue({
            selectedConversationId: "c2",
            conversations: [{ ...conversation, last_seq: 41 }],
        });
        await act(async () => {
            root.render(
                <ItemDetail
                    item={consentItem()}
                    comments={[]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
        });

        expect(client.spawnConsentRows).toHaveBeenCalledTimes(2);
        expect(button(container, "Approve")).toBeDefined();
    });

    it("offers no close while the ask waits, and the usual ones once its outcome is in", async () => {
        const client = fakeClient();
        client.spawnConsentRows.mockResolvedValue(rows());
        const waiting = await render(client, consentItem());
        expect(waiting.container.querySelector(".mj_TrackerMenu_button")).toBeNull();

        client.spawnConsentRows.mockResolvedValue(rows({ outcome: { request_id: "sp_1", outcome: "expired" } }));
        const done = await render(client, consentItem());
        await openMenu(done.container);
        expect(menuLabels(done.container)).toEqual(["Dismiss"]);
    });

    describe("answered by the Coordinator", () => {
        const decision = { kind: "spawn" as const, approved: true, reason: "Fine", askId: "sp_1" };

        afterEach(() => resetSessionStops());

        it("carries the badge and offers no Approve / Deny before the session starts", async () => {
            const client = fakeClient();
            client.spawnConsentRows.mockResolvedValue(rows({ coordinatorDecision: decision }));
            const { container } = await render(client, consentItem());

            const card = container.querySelector(".mj_TrackerConsent .mj_PromptCard_spawn")!;
            expect(card.querySelector(".mj_CoordinatorBadge_text")?.textContent).toBe("Approved automatically: Fine");
            expect(card.querySelector(".mj_PromptResolved_approved")?.textContent).toBe("Approved. Starting the chat.");
            expect(button(container, "Approve")).toBeUndefined();
            expect(button(container, "Deny")).toBeUndefined();
            expect(button(container, "Stop chat")).toBeUndefined();
        });

        it("names the Coordinator over a closed item's plain settle", async () => {
            const client = fakeClient();
            client.spawnConsentRows.mockResolvedValue(rows({ coordinatorDecision: { ...decision, approved: false } }));
            const { container } = await render(client, consentItem({ state: "closed", awaiting: null }));

            expect(container.querySelector(".mj_TrackerConsent .mj_CoordinatorBadge_text")?.textContent).toBe(
                "Declined automatically: Fine",
            );
            expect(container.querySelector(".mj_TrackerConsent .mj_PromptResolved_declined")?.textContent).toBe(
                "Denied",
            );
            expect(container.querySelector(".mj_TrackerConsent .mj_PromptResolved_expired")).toBeNull();
        });

        it("stops the spawned session, not the conversation that asked", async () => {
            const client = fakeClient();
            client.spawnConsentRows.mockResolvedValue(
                rows({
                    coordinatorDecision: decision,
                    outcome: { request_id: "sp_1", outcome: "started", room_id: "room_9", child_convo_id: "child-9" },
                }),
            );
            const { container } = await render(client, consentItem({ state: "closed", awaiting: null }));

            expect(
                container.querySelector(".mj_TrackerConsent .mj_PromptResolved_started .mj_Answered")?.textContent,
            ).toBe("Started");
            await act(async () => button(container, "Stop chat")!.click());

            expect(client.sendMessage).toHaveBeenCalledTimes(1);
            expect(client.sendMessage).toHaveBeenCalledWith("/stop", "child-9");
            expect(container.querySelector(".mj_TrackerConsent .mj_CoordinatorBadge_sent")?.textContent).toBe(
                "Stop sent to the chat",
            );
        });

        it("offers no Stop session for a spawn the Coordinator declined", async () => {
            const client = fakeClient();
            client.spawnConsentRows.mockResolvedValue(
                rows({
                    coordinatorDecision: { ...decision, approved: false },
                    outcome: { request_id: "sp_1", outcome: "started", child_convo_id: "child-9" },
                }),
            );
            const { container } = await render(client, consentItem({ state: "closed", awaiting: null }));

            expect(container.querySelector(".mj_TrackerConsent .mj_CoordinatorBadge")).not.toBeNull();
            expect(button(container, "Stop chat")).toBeUndefined();
        });
    });

    it("draws no spawn card for an agent-chat consent item", async () => {
        const client = fakeClient();
        const { container } = await render(
            client,
            trackerItem({ links: [{ url: "matron://consent/chat/room_1/7", title: "Chat request" }] }),
        );

        expect(client.spawnConsentRows).not.toHaveBeenCalled();
        expect(container.querySelector(".mj_TrackerConsent")).toBeNull();
    });
});

describe("ItemDetail multi-select questions", () => {
    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    const labels = ["Docs", "Billing", "Search"];
    const question = (over: Partial<TrackerItem> = {}): TrackerItem =>
        trackerItem({
            id: "it_12",
            num: 12,
            kind: "question",
            state: "open",
            awaiting: "user",
            body: "Which areas should the next release cover?",
            actions: labels,
            multi_select: true,
            chosen_action: null,
            chosen_actions: [],
            ...over,
        });
    const followUp = (over: Partial<TrackerComment> = {}): TrackerComment =>
        trackerComment({
            id: "ic_q",
            author: "agent",
            body: "Which checks should run?",
            actions: ["Unit", "Lint", "Visual"],
            multi_select: true,
            chosen_action: null,
            chosen_actions: [],
            ...over,
        });
    const detail = (client: FakeClient, item: TrackerItem, comments: TrackerComment[] = []): React.ReactElement => (
        <ItemDetail
            item={item}
            comments={comments}
            client={client as unknown as MatronJournalClient}
            onBack={jest.fn()}
        />
    );
    const boxes = (scope: Element): HTMLInputElement[] =>
        Array.from(scope.querySelectorAll<HTMLInputElement>(".mj_TrackerCheck_box"));
    const send = (scope: Element): HTMLButtonElement =>
        scope.querySelector<HTMLButtonElement>(".mj_TrackerChecklist_send")!;
    const itemList = (container: HTMLElement): Element => container.querySelector(".mj_TrackerItemActions")!;
    const tick = async (box: HTMLInputElement): Promise<void> => {
        await act(async () => {
            box.click();
        });
    };

    it("draws the item's labels as tick rows with a Send, not as one-tap buttons", async () => {
        const client = fakeClient();
        const { container } = await mount(detail(client, question()));

        const list = itemList(container);
        expect(list.classList.contains("mj_TrackerChecklist")).toBe(true);
        expect(Array.from(list.querySelectorAll(".mj_TrackerCheck_label")).map((n) => n.textContent)).toEqual(labels);
        expect(boxes(list).every((box) => !box.checked && !box.disabled)).toBe(true);
        expect(container.querySelector(".mj_TrackerAction")).toBeNull();
        expect(send(list).disabled).toBe(true);
    });

    it("enables Send once one is ticked and posts every ticked label in offered order", async () => {
        const client = fakeClient();
        const { container } = await mount(detail(client, question()));
        const list = itemList(container);

        await tick(boxes(list)[2]);
        expect(send(list).disabled).toBe(false);
        await tick(boxes(list)[0]);
        await act(async () => {
            send(list).click();
        });

        expect(client.commentItem).toHaveBeenCalledTimes(1);
        const [num, body, key] = client.commentItem.mock.calls[0];
        expect(num).toBe(12);
        expect(body).toEqual({ selected: ["Docs", "Search"] });
        expect(typeof key).toBe("string");
    });

    it("ticks every label with Select all, then unticks them all with Unselect all, sending nothing", async () => {
        const client = fakeClient();
        const { container } = await mount(detail(client, question()));
        const list = itemList(container);
        const toggle = (): HTMLButtonElement => list.querySelector<HTMLButtonElement>(".mj_TrackerChecklist_all")!;

        await tick(boxes(list)[1]);
        expect(toggle().textContent).toBe("Select all");
        await act(async () => {
            toggle().click();
        });
        expect(boxes(list).every((box) => box.checked)).toBe(true);
        expect(toggle().textContent).toBe("Unselect all");
        expect(send(list).disabled).toBe(false);
        expect(client.commentItem).not.toHaveBeenCalled();

        await act(async () => {
            toggle().click();
        });
        expect(boxes(list).some((box) => box.checked)).toBe(false);
        expect(toggle().textContent).toBe("Select all");
        expect(send(list).disabled).toBe(true);
    });

    it("disables Send again when every tick is taken off", async () => {
        const client = fakeClient();
        const { container } = await mount(detail(client, question()));
        const list = itemList(container);
        await tick(boxes(list)[1]);
        await tick(boxes(list)[1]);
        expect(send(list).disabled).toBe(true);
    });

    it("shows the latest answer ticked and chosen, and sends only a changed selection", async () => {
        const client = fakeClient();
        const { container } = await mount(
            detail(client, question({ awaiting: "agent", chosen_action: "Docs", chosen_actions: ["Docs", "Billing"] })),
        );
        const list = itemList(container);

        expect(boxes(list).map((box) => box.checked)).toEqual([true, true, false]);
        expect(Array.from(list.querySelectorAll(".mj_TrackerCheck_chosen")).map((n) => n.textContent)).toEqual([
            "Docs",
            "Billing",
        ]);
        expect(send(list).disabled).toBe(true);

        await tick(boxes(list)[1]);
        await tick(boxes(list)[2]);
        await act(async () => {
            send(list).click();
        });
        expect(client.commentItem.mock.calls[0][1]).toEqual({ selected: ["Docs", "Search"] });
    });

    it("resets the ticks to the answer the journal hands back", async () => {
        const client = fakeClient();
        const { container, root } = await mount(detail(client, question()));
        await tick(boxes(itemList(container))[0]);
        await act(async () =>
            root.render(detail(client, question({ chosen_action: "Billing", chosen_actions: ["Billing"] }))),
        );
        expect(boxes(itemList(container)).map((box) => box.checked)).toEqual([false, true, false]);
    });

    it("disables the rows and Send while the answer is on its way", async () => {
        const client = fakeClient();
        let settle!: (ok: boolean) => void;
        client.commentItem.mockReturnValueOnce(new Promise<boolean>((resolve) => (settle = resolve)));
        const { container } = await mount(detail(client, question()));
        const list = itemList(container);
        await tick(boxes(list)[0]);
        await act(async () => {
            send(list).click();
        });
        expect(boxes(list).every((box) => box.disabled)).toBe(true);
        expect(send(list).disabled).toBe(true);
        await act(async () => settle(true));
        expect(boxes(list).every((box) => !box.disabled)).toBe(true);
    });

    it("a failed send reuses its key for the same ticks; another selection gets a new one", async () => {
        const client = fakeClient();
        client.commentItem.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
        const { container } = await mount(detail(client, question()));
        const list = itemList(container);

        await tick(boxes(list)[0]);
        await act(async () => send(list).click());
        await act(async () => send(list).click());
        await tick(boxes(list)[1]);
        await act(async () => send(list).click());

        const keys = client.commentItem.mock.calls.map((call) => call[2]);
        expect(client.commentItem.mock.calls.map((call) => call[1].selected)).toEqual([
            ["Docs"],
            ["Docs"],
            ["Docs", "Billing"],
        ]);
        expect(keys[1]).toBe(keys[0]);
        expect(keys[2]).not.toBe(keys[1]);
    });

    it("hides the item's list once the item is closed", async () => {
        const client = fakeClient();
        const { container } = await mount(
            detail(
                client,
                question({ state: "closed", resolution: "answered", awaiting: null, chosen_actions: ["Docs"] }),
            ),
        );
        expect(container.querySelector(".mj_TrackerChecklist")).toBeNull();
    });

    it("leaves a one-tap item's buttons as they are", async () => {
        const client = fakeClient();
        const { container } = await mount(
            detail(client, question({ multi_select: undefined, chosen_actions: undefined, chosen_action: "Billing" })),
        );
        expect(container.querySelector(".mj_TrackerChecklist")).toBeNull();
        const buttons = Array.from(
            container.querySelectorAll<HTMLButtonElement>(".mj_TrackerItemActions .mj_TrackerAction"),
        );
        expect(buttons.map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
            ["Docs", "false"],
            ["Billing", "true"],
            ["Search", "false"],
        ]);
    });

    it("answers a follow-up comment's multi-select question with reply_to", async () => {
        const client = fakeClient();
        const { container } = await mount(detail(client, question({ actions: [] }), [followUp()]));
        const card = container.querySelector(".mj_TrackerComment")!;

        await tick(boxes(card)[0]);
        await tick(boxes(card)[2]);
        await act(async () => {
            send(card).click();
        });
        expect(client.commentItem.mock.calls[0][1]).toEqual({ selected: ["Unit", "Visual"], reply_to: "ic_q" });
    });

    it("shows the sent answer, not unsent ticks, once the item closes", async () => {
        const client = fakeClient();
        const answered = followUp({ chosen_action: "Unit", chosen_actions: ["Unit"] });
        const { container, root } = await mount(detail(client, question({ actions: [] }), [answered]));
        await tick(boxes(container.querySelector(".mj_TrackerComment")!)[1]);
        await act(async () =>
            root.render(
                detail(client, question({ actions: [], state: "closed", resolution: "answered", awaiting: null }), [
                    answered,
                ]),
            ),
        );
        expect(boxes(container.querySelector(".mj_TrackerComment")!).map((box) => box.checked)).toEqual([
            true,
            false,
            false,
        ]);
    });

    it("keeps a follow-up's ticks as a record on a closed item, with no Send", async () => {
        const client = fakeClient();
        const { container } = await mount(
            detail(client, question({ actions: [], state: "closed", resolution: "answered", awaiting: null }), [
                followUp({ chosen_action: "Unit", chosen_actions: ["Unit", "Lint"] }),
            ]),
        );
        const card = container.querySelector(".mj_TrackerComment")!;
        expect(boxes(card).map((box) => [box.checked, box.disabled])).toEqual([
            [true, true],
            [true, true],
            [false, true],
        ]);
        expect(send(card)).toBeNull();
    });
});
