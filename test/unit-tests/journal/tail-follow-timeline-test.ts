/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../../../src/journal/client";
import { MatronApp } from "../../../src/journal/components";
import { newestSeq } from "../../../src/journal/stay-reading";
import type { ClientState, Conversation, JournalEvent, Session } from "../../../src/journal/types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token",
    deviceId: 1,
    userId: 2,
    username: "tester",
};

const conversation = (id: string): Conversation => ({
    id,
    title: id,
    session_state: "running",
    last_seq: 0,
    unread_count: 0,
    snippet: "",
    created_at: 0,
    read_up_to_seq: 0,
});

interface ClientInternals {
    state: ClientState;
    patch(update: Partial<ClientState>): void;
}

function signedInClient(): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as ClientInternals).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [conversation("c1"), conversation("c2")],
        selectedConversationId: "c1",
        events: [],
        pendingMessages: [],
        connection: "online",
    };
    return client;
}

/** What the client patches on a send: the tick, and the tail as it stands. */
function sent(client: MatronJournalClient): Partial<ClientState> {
    const { sendTick, events } = client.getSnapshot();
    return { sendTick: sendTick + 1, sendAfterSeq: newestSeq(events) };
}

function patchClient(client: MatronJournalClient, update: Partial<ClientState>): void {
    (client as unknown as ClientInternals).patch(update);
}

async function renderClient(client: MatronJournalClient): Promise<{ container: HTMLDivElement; root: Root }> {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(React.createElement(MatronApp, { client })));
    return { container, root };
}

function setScrollMetrics(node: HTMLDivElement, scrollTop: number): void {
    Object.defineProperties(node, {
        scrollHeight: { configurable: true, value: 1000 },
        clientHeight: { configurable: true, value: 100 },
        scrollTop: { configurable: true, value: scrollTop, writable: true },
    });
}

describe("timeline tail following", () => {
    let rendered: { container: HTMLDivElement; root: Root } | undefined;
    let callbacks: Map<number, FrameRequestCallback>;
    let nextFrame: number;

    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    beforeEach(() => {
        callbacks = new Map();
        nextFrame = 1;
        jest.spyOn(globalThis, "requestAnimationFrame").mockImplementation((callback) => {
            const handle = nextFrame++;
            callbacks.set(handle, callback);
            return handle;
        });
        jest.spyOn(globalThis, "cancelAnimationFrame").mockImplementation((handle) => {
            callbacks.delete(handle);
        });
    });

    afterEach(async () => {
        if (rendered) {
            await act(async () => rendered?.root.unmount());
            rendered.container.remove();
            rendered = undefined;
        }
        jest.restoreAllMocks();
    });

    const flushFrames = async (): Promise<void> => {
        const queued = [...callbacks.values()];
        callbacks.clear();
        await act(async () => queued.forEach((callback) => callback(performance.now())));
    };

    it("shows the jump button only when not following and re-follows on click", async () => {
        rendered = await renderClient(signedInClient());
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 0);

        expect(rendered.container.querySelector(".mj_JumpToBottom")).toBeNull();
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();

        const jump = rendered.container.querySelector<HTMLButtonElement>(".mj_JumpToBottom");
        expect(jump).not.toBeNull();
        await act(async () => jump?.click());
        expect(panel.scrollTop).toBe(1000);
        expect(rendered.container.querySelector(".mj_JumpToBottom")).toBeNull();
    });

    it("does not force-follow incoming events while scrolled up", async () => {
        const client = signedInClient();
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 0);
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();

        const incoming: JournalEvent = {
            seq: 1,
            convo_id: "c1",
            ts: 1,
            sender: "agent:test",
            type: "text",
            payload: { text: "incoming" },
        };
        await act(async () => patchClient(client, { events: [incoming] }));

        expect(panel.scrollTop).toBe(0);
        expect(rendered.container.querySelector(".mj_JumpToBottom")).not.toBeNull();
    });

    const textEvent = (seq: number, sender: string, text: string): JournalEvent => ({
        seq,
        convo_id: "c1",
        ts: seq,
        sender,
        type: "text",
        payload: { text },
    });

    const sentLine = (): string | null | undefined =>
        rendered?.container.querySelector(".mj_JumpToBottom_sent")?.textContent;

    it("a sendTick bump at the bottom cancels a pending stale frame and follows", async () => {
        const client = signedInClient();
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 900);

        panel.dispatchEvent(new Event("scroll"));
        expect(callbacks.size).toBe(1);
        await act(async () => patchClient(client, sent(client)));
        await flushFrames();

        expect(callbacks.size).toBe(0);
        expect(panel.scrollTop).toBe(1000);
        expect(rendered.container.querySelector(".mj_JumpToBottom")).toBeNull();
    });

    it("a sendTick bump from a scrolled-up place stays put and shows the sent pill", async () => {
        const client = signedInClient();
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 0);
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")).toBeNull();

        await act(async () =>
            patchClient(client, {
                events: [textEvent(1, "agent:test", "earlier"), textEvent(2, "user:tester", "a question")],
            }),
        );
        await act(async () => patchClient(client, sent(client)));
        await flushFrames();

        expect(panel.scrollTop).toBe(0);
        const pill = (): HTMLButtonElement | null =>
            rendered!.container.querySelector<HTMLButtonElement>(".mj_JumpToBottom_pill");
        expect(pill()?.textContent).toBe("Sent ✓ · Jump to latest ↓");
        expect(pill()?.getAttribute("aria-label")).toBe("Jump to latest");
        expect(sentLine()?.trim()).toBe("Sent.");
        expect(rendered.container.querySelectorAll(".mj_JumpToBottom")).toHaveLength(1);

        // Replies are counted; the reader's own messages are not.
        await act(async () =>
            patchClient(client, {
                events: [
                    textEvent(1, "agent:test", "earlier"),
                    textEvent(2, "user:tester", "a question"),
                    textEvent(3, "agent:test", "an answer"),
                    textEvent(4, "user:tester", "a follow-up"),
                ],
            }),
        );
        expect(panel.scrollTop).toBe(0);
        expect(pill()?.textContent).toBe("Sent ✓ · 1 new reply · Jump to latest ↓");
        expect(pill()?.getAttribute("aria-label")).toBe("Jump to latest, 1 new reply");
        expect(sentLine()?.trim()).toBe("Sent.");

        await act(async () => pill()?.click());
        expect(panel.scrollTop).toBe(1000);
        expect(rendered.container.querySelector(".mj_JumpToBottom")).toBeNull();
    });

    it("stays put when the send comes before the scroll handler's frame", async () => {
        const client = signedInClient();
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 0);
        panel.dispatchEvent(new Event("scroll"));
        // The frame that would stop following has not run yet.
        await act(async () => patchClient(client, sent(client)));
        await flushFrames();

        expect(panel.scrollTop).toBe(0);
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")).not.toBeNull();
    });

    it("reads out a second send while the pill is up", async () => {
        const client = signedInClient();
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 0);
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();
        await act(async () => patchClient(client, sent(client)));
        const first = sentLine();
        await act(async () => patchClient(client, sent(client)));
        expect(sentLine()?.trim()).toBe("Sent.");
        expect(sentLine()).not.toBe(first);
    });

    it("clears the sent pill when the reader scrolls to the bottom by hand", async () => {
        const client = signedInClient();
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 0);
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();
        await act(async () => patchClient(client, sent(client)));
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")).not.toBeNull();

        panel.scrollTop = 900;
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();
        expect(rendered.container.querySelector(".mj_JumpToBottom")).toBeNull();

        // Scrolling up again brings back the plain button, not the pill.
        panel.scrollTop = 0;
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();
        expect(rendered.container.querySelector(".mj_JumpToBottom")).not.toBeNull();
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")).toBeNull();
    });

    it("clears the sent pill when the timeline no longer overflows", async () => {
        const client = signedInClient();
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 0);
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();
        await act(async () => patchClient(client, sent(client)));
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")).not.toBeNull();

        // The window grows taller than the transcript: nothing to scroll, so the reader is at the
        // bottom, and the next send follows.
        Object.defineProperty(panel, "clientHeight", { configurable: true, value: 1000 });
        await act(async () => patchClient(client, { events: [textEvent(1, "agent:test", "a reply")] }));
        expect(rendered.container.querySelector(".mj_JumpToBottom")).toBeNull();
        expect(sentLine()).toBe("");
    });

    it("takes the sent pill away when the send fails", async () => {
        const client = signedInClient();
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 0);
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();
        const pending = { localId: "p1", convoId: "c1", body: "", createdAt: 1, kind: "file" as const };
        await act(async () =>
            patchClient(client, {
                ...sent(client),
                pendingMessages: [{ ...pending, attachState: "sending" }],
            }),
        );
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")).not.toBeNull();

        await act(async () => patchClient(client, { pendingMessages: [{ ...pending, attachState: "error" }] }));
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")).toBeNull();
        expect(rendered.container.querySelector(".mj_JumpToBottom")).not.toBeNull();
        expect(panel.scrollTop).toBe(0);

        // Retried from further up (the retry counts as a send while the message still shows its
        // error), it fails again: the pill goes again.
        await act(async () => patchClient(client, sent(client)));
        await act(async () => patchClient(client, { pendingMessages: [{ ...pending, attachState: "uploading" }] }));
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")).not.toBeNull();
        await act(async () => patchClient(client, { pendingMessages: [{ ...pending, attachState: "error" }] }));
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")).toBeNull();
    });

    it("takes the sent pill away when a later file of a tray send fails", async () => {
        const client = signedInClient();
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 0);
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();
        const file = new File(["x"], "notes.txt");
        await act(async () =>
            patchClient(client, {
                ...sent(client),
                composerAttachments: { c1: [{ id: "f2", file, state: "uploading" }] },
            }),
        );
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")).not.toBeNull();

        await act(async () =>
            patchClient(client, { composerAttachments: { c1: [{ id: "f2", file, state: "failed", error: "No." }] } }),
        );
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")).toBeNull();
        expect(panel.scrollTop).toBe(0);
    });

    it("counts a reply that lands before the send renders", async () => {
        const client = signedInClient();
        patchClient(client, { events: [textEvent(1, "agent:test", "earlier")] });
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 0);
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();
        // The send and a fast reply reach the store in one go, before the timeline renders.
        await act(async () =>
            patchClient(client, {
                ...sent(client),
                events: [textEvent(1, "agent:test", "earlier"), textEvent(2, "agent:test", "a fast reply")],
            }),
        );
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")?.textContent).toBe(
            "Sent ✓ · 1 new reply · Jump to latest ↓",
        );
    });

    it("keeps the place after own-send from further up while an older-history page is pending", async () => {
        const client = signedInClient();
        let resolveHistory!: () => void;
        const historyPage = new Promise<void>((resolve) => (resolveHistory = resolve));
        jest.spyOn(client, "loadOlderHistory").mockImplementation(() => {
            patchClient(client, { loadingHistory: true });
            return historyPage.then(() => {
                const older: JournalEvent = {
                    seq: 1,
                    convo_id: "c1",
                    ts: 1,
                    sender: "agent:test",
                    type: "text",
                    payload: { text: "older" },
                };
                patchClient(client, { events: [older, latest], loadingHistory: false });
            });
        });
        const latest: JournalEvent = { ...textEvent(5, "agent:test", "latest"), ts: 5 };
        patchClient(client, { events: [latest] });
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 100);
        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();

        await act(async () => rendered?.container.querySelector<HTMLButtonElement>(".mj_LoadHistory")?.click());
        await act(async () => patchClient(client, sent(client)));
        expect(panel.scrollTop).toBe(100);

        await act(async () => {
            resolveHistory();
            await historyPage;
        });

        expect(panel.scrollTop).toBe(100);
        // The older page is not a new reply.
        expect(rendered.container.querySelector(".mj_JumpToBottom_pill")?.textContent).toBe(
            "Sent ✓ · Jump to latest ↓",
        );
    });

    it("a conversation switch forces follow and a pre-switch frame cannot flip it off", async () => {
        const client = signedInClient();
        rendered = await renderClient(client);
        const panel = rendered.container.querySelector<HTMLDivElement>(".mj_ChatView_messagePanel")!;
        setScrollMetrics(panel, 0);

        panel.dispatchEvent(new Event("scroll"));
        await flushFrames();
        expect(rendered.container.querySelector(".mj_JumpToBottom")).not.toBeNull();

        panel.scrollTop = 0;
        panel.dispatchEvent(new Event("scroll"));
        const staleCallbacks = [...callbacks.values()];
        await act(async () => patchClient(client, { selectedConversationId: "c2", events: [] }));
        await act(async () => staleCallbacks.forEach((callback) => callback(performance.now())));

        expect(panel.scrollTop).toBe(1000);
        expect(rendered.container.querySelector(".mj_JumpToBottom")).toBeNull();
    });
});
