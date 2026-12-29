/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * What the tracker keeps in this browser: the reply being typed on each item (across a reload or a
 * Back), and the note that says a list or thread is a kept copy and how old it is.
 */

import { readFileSync } from "node:fs";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { ItemDetail } from "../tracker/ItemDetail";
import {
    loadedAgo,
    MAX_ITEM_DRAFT_BYTES,
    MAX_ITEM_DRAFTS,
    readItemDraft,
    readItemDraftEntry,
    saveItemDraft,
} from "../tracker/offline";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState, Session } from "../types";
import { fakeSeen, trackerItem } from "./tracker-fixtures";

const ALICE: Session = { serverUrl: "https://journal.example", token: "t", deviceId: 1, userId: 2, username: "alice" };
const BOB: Session = { ...ALICE, userId: 3, username: "bob" };

function fakeClient() {
    return {
        seen: fakeSeen(),
        sessionGeneration: 1,
        getSnapshot: jest.fn().mockReturnValue({ selectedConversationId: "c1", conversations: [] }),
        postTrackerComment: jest.fn().mockResolvedValue({ ok: true }),
        uploadTrackerAttachment: jest.fn(),
        closeTrackerItem: jest.fn().mockResolvedValue(true),
        reopenTrackerItem: jest.fn().mockResolvedValue(true),
        closeTrackerView: jest.fn(),
        selectConversation: jest.fn().mockResolvedValue(undefined),
        openTrackerLink: jest.fn(),
        openTrackerView: jest.fn(),
        loadInbox: jest.fn().mockResolvedValue(undefined),
        loadItem: jest.fn().mockResolvedValue(undefined),
        loadMissions: jest.fn().mockResolvedValue(undefined),
        loadMission: jest.fn().mockResolvedValue(undefined),
        loadBriefing: jest.fn().mockResolvedValue(undefined),
        loadMemories: jest.fn().mockResolvedValue(undefined),
        loadProjects: jest.fn().mockResolvedValue(undefined),
        loadProject: jest.fn().mockResolvedValue(undefined),
        setInboxContextWanted: jest.fn(),
        openTrackerItem: jest.fn(),
        openTrackerMission: jest.fn(),
        openTrackerProject: jest.fn(),
    };
}

const roots = new Set<Root>();

async function mount(element: React.ReactElement): Promise<{ container: HTMLDivElement; root: Root }> {
    const container = document.createElement("div");
    document.body.append(container);
    let root!: Root;
    await act(async () => {
        root = createRoot(container);
        roots.add(root);
        root.render(element);
    });
    return { container, root };
}

async function openItem(
    client: ReturnType<typeof fakeClient>,
    id: string,
    session: Session | undefined = ALICE,
): Promise<{ container: HTMLDivElement; root: Root }> {
    return mount(
        <ItemDetail
            item={trackerItem({ id, num: 12 })}
            comments={[]}
            client={client as unknown as MatronJournalClient}
            onBack={jest.fn()}
            session={session}
        />,
    );
}

const input = (container: HTMLElement): HTMLTextAreaElement =>
    container.querySelector<HTMLTextAreaElement>(".mj_TrackerComposer_input")!;

async function type(container: HTMLElement, text: string): Promise<void> {
    const textarea = input(container);
    const setValue = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
        setValue.call(textarea, text);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => localStorage.clear());

afterEach(() => {
    act(() => roots.forEach((root) => root.unmount()));
    roots.clear();
    document.body.innerHTML = "";
    jest.restoreAllMocks();
});

describe("item reply drafts", () => {
    it("keeps a draft per item and per account, and forgets an empty one", () => {
        saveItemDraft(ALICE, "it_1", "first thoughts");
        saveItemDraft(ALICE, "it_2", "another");

        expect(readItemDraft(ALICE, "it_1")).toBe("first thoughts");
        expect(readItemDraft(ALICE, "it_2")).toBe("another");
        expect(readItemDraft(BOB, "it_1")).toBe("");
        expect(readItemDraft(undefined, "it_1")).toBe("");

        saveItemDraft(ALICE, "it_1", "   ");
        expect(readItemDraft(ALICE, "it_1")).toBe("");
        expect(readItemDraft(ALICE, "it_2")).toBe("another");
    });

    it("keeps a draft too long to store only until the page goes, and stores only the most recent few", () => {
        const long = "x".repeat(MAX_ITEM_DRAFT_BYTES + 1);
        saveItemDraft(ALICE, "it_long", "short");
        saveItemDraft(ALICE, "it_long", long);
        expect(readItemDraft(ALICE, "it_long")).toBe(long);
        expect(localStorage.length).toBe(0);
        saveItemDraft(ALICE, "it_long", "");
        expect(readItemDraft(ALICE, "it_long")).toBe("");

        const now = Date.now();
        for (let index = 0; index <= MAX_ITEM_DRAFTS; index += 1)
            saveItemDraft(ALICE, `it_${index}`, "draft", { now: now + index });
        expect(readItemDraft(ALICE, "it_0")).toBe("");
        expect(readItemDraft(ALICE, "it_1")).toBe("draft");
        expect(readItemDraft(ALICE, `it_${MAX_ITEM_DRAFTS}`)).toBe("draft");
    });

    it("carries on without storage", () => {
        jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new DOMException("full", "QuotaExceededError");
        });
        expect(() => saveItemDraft(ALICE, "it_1", "text")).not.toThrow();
        jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
            throw new DOMException("denied", "SecurityError");
        });
        // Kept until the page goes, so a Back still brings it back.
        expect(readItemDraft(ALICE, "it_1")).toBe("text");
        expect(readItemDraft(ALICE, "it_2")).toBe("");
        saveItemDraft(ALICE, "it_1", "");
        expect(readItemDraft(ALICE, "it_1")).toBe("");
    });

    it("forgets a draft nobody has typed in for two weeks", () => {
        const now = Date.now();
        saveItemDraft(ALICE, "it_1", "old thought");
        jest.spyOn(Date, "now").mockReturnValue(now + 15 * 24 * 60 * 60 * 1000);
        expect(readItemDraft(ALICE, "it_1")).toBe("");
        expect(localStorage.length).toBe(0);
    });

    it("brings over the drafts an earlier version kept with the chat drafts, once", () => {
        const carol: Session = { ...ALICE, userId: 77, username: "carol" };
        const old = `matron:draft:v2:${encodeURIComponent(carol.serverUrl)}:${carol.userId}:`;
        const now = Date.now();
        localStorage.setItem(`${old}item:it_timed`, `${now - 1000}\ntwo\nlines`);
        localStorage.setItem(`${old}item:it_stale`, `${now - 15 * 24 * 60 * 60 * 1000}\nstale`);
        localStorage.setItem(`${old}item%3Ait_plain`, "plain");
        localStorage.setItem(`${old}item:it_both`, `${now - 1000}\nolder`);
        saveItemDraft(carol, "it_both", "newer");
        localStorage.setItem(`${old}c1`, "a chat draft");

        expect(readItemDraftEntry(carol, "it_timed")).toEqual({ text: "two\nlines", at: now - 1000 });
        expect(readItemDraft(carol, "it_stale")).toBe("");
        expect(readItemDraft(carol, "it_plain")).toBe("plain");
        expect(readItemDraft(carol, "it_both")).toBe("newer");
        const left = Object.keys(localStorage).filter((key) => key.startsWith(old));
        expect(left).toEqual([`${old}c1`]);
    });

    it("leaves an earlier version's draft where it was when storage will not take it", () => {
        const dave: Session = { ...ALICE, userId: 78, username: "dave" };
        const old = `matron:draft:v2:${encodeURIComponent(dave.serverUrl)}:${dave.userId}:item:it_1`;
        const raw = `${Date.now() - 1000}\ntyped before`;
        localStorage.setItem(old, raw);
        const setItem = Storage.prototype.setItem;
        const full = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
            if (key.startsWith("matron:item-draft:")) throw new DOMException("full", "QuotaExceededError");
            setItem.call(this, key, value);
        });
        expect(readItemDraft(dave, "it_1")).toBe("typed before");
        expect(localStorage.getItem(old)).toBe(raw);
        // Sent or cleared: the old copy must not bring it back after a reload.
        full.mockRestore();
        saveItemDraft(dave, "it_1", "");
        expect(localStorage.getItem(old)).toBeNull();
        expect(readItemDraft(dave, "it_1")).toBe("");
    });

    it("brings the typed reply back after a reload or a Back, on that item only", async () => {
        const client = fakeClient();
        const first = await openItem(client, "it_1");
        await type(first.container, "half a thought");

        // Back, or a reload: the box is gone and comes back.
        await act(async () => first.root.unmount());
        roots.delete(first.root);
        const other = await openItem(client, "it_2");
        expect(input(other.container).value).toBe("");
        const again = await openItem(client, "it_1");
        expect(input(again.container).value).toBe("half a thought");
    });

    it("forgets the draft once the reply is sent", async () => {
        const client = fakeClient();
        const { container } = await openItem(client, "it_1");
        await type(container, "sent now");
        expect(readItemDraft(ALICE, "it_1")).toBe("sent now");

        await act(async () => container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());

        expect(client.postTrackerComment).toHaveBeenCalledTimes(1);
        expect(input(container).value).toBe("");
        expect(readItemDraft(ALICE, "it_1")).toBe("");
    });

    it("sends a reply again under the same id after a reload in the middle of sending it", async () => {
        const client = fakeClient();
        let finish: (outcome: { ok: boolean }) => void = () => undefined;
        client.postTrackerComment.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
        const first = await openItem(client, "it_1");
        await type(first.container, "did this go?");
        await act(async () => first.container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());
        const firstKey = client.postTrackerComment.mock.calls[0][2];
        expect(typeof firstKey).toBe("string");

        // The page is reloaded (a new client) before the outcome is known: the reply is still there.
        await act(async () => first.root.unmount());
        roots.delete(first.root);
        const reloaded = fakeClient();
        const again = await openItem(reloaded, "it_1");
        expect(input(again.container).value).toBe("did this go?");

        await act(async () => again.container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());
        expect(reloaded.postTrackerComment).toHaveBeenCalledTimes(1);
        expect(reloaded.postTrackerComment.mock.calls[0][2]).toBe(firstKey);
        finish({ ok: true });
    });

    it("keeps the id when the text is changed and changed back before a reload", async () => {
        const client = fakeClient();
        client.postTrackerComment.mockResolvedValueOnce({ ok: false, error: "Failed to fetch" });
        const first = await openItem(client, "it_1");
        await type(first.container, "same words");
        await act(async () => first.container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());
        await type(first.container, "same words, edited");
        await type(first.container, "same words ");
        await act(async () => first.root.unmount());
        roots.delete(first.root);

        const again = await openItem(client, "it_1");
        await act(async () => again.container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());

        expect(client.postTrackerComment.mock.calls[1][2]).toBe(client.postTrackerComment.mock.calls[0][2]);
    });

    it("empties a reopened box when the reply it shows turns out to have been sent", async () => {
        const client = fakeClient();
        let finish: (outcome: { ok: boolean }) => void = () => undefined;
        client.postTrackerComment.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
        const first = await openItem(client, "it_1");
        await type(first.container, "already on its way");
        await act(async () => first.container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());
        await act(async () => first.root.unmount());
        roots.delete(first.root);
        const again = await openItem(client, "it_1");
        expect(input(again.container).value).toBe("already on its way");

        await act(async () => finish({ ok: true }));

        expect(input(again.container).value).toBe("");
        expect(readItemDraft(ALICE, "it_1")).toBe("");

        // The same words typed afterwards are a new reply, under a new id.
        await type(again.container, "already on its way");
        await act(async () => again.container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());
        expect(client.postTrackerComment).toHaveBeenCalledTimes(2);
        expect(client.postTrackerComment.mock.calls[1][2]).not.toBe(client.postTrackerComment.mock.calls[0][2]);
    });

    it("gives an edited reply a new id", async () => {
        const client = fakeClient();
        client.postTrackerComment.mockResolvedValueOnce({ ok: false, error: "Failed to fetch" });
        const first = await openItem(client, "it_1");
        await type(first.container, "first wording");
        await act(async () => first.container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());
        await act(async () => first.root.unmount());
        roots.delete(first.root);

        const again = await openItem(client, "it_1");
        await type(again.container, "second wording");
        await act(async () => again.container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());

        expect(client.postTrackerComment.mock.calls[1][2]).not.toBe(client.postTrackerComment.mock.calls[0][2]);
    });

    it("does not let a send that finishes late take away a reply typed since", async () => {
        const client = fakeClient();
        let finish: (outcome: { ok: boolean }) => void = () => undefined;
        client.postTrackerComment.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
        const first = await openItem(client, "it_1");
        await type(first.container, "the first reply");
        await act(async () => first.container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());
        await act(async () => first.root.unmount());
        roots.delete(first.root);

        const again = await openItem(client, "it_1");
        await type(again.container, "something newer");
        await act(async () => finish({ ok: true }));

        expect(readItemDraft(ALICE, "it_1")).toBe("something newer");
        expect(input(again.container).value).toBe("something newer");
    });

    it("does not empty the box of another account that has the same item open", async () => {
        const client = fakeClient();
        let finish: (outcome: { ok: boolean }) => void = () => undefined;
        client.postTrackerComment.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
        const alice = await openItem(client, "it_1");
        await type(alice.container, "agreed");
        await act(async () => alice.container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());
        await act(async () => alice.root.unmount());
        roots.delete(alice.root);
        const bob = await openItem(client, "it_1", BOB);
        await type(bob.container, "agreed");

        await act(async () => finish({ ok: true }));

        expect(input(bob.container).value).toBe("agreed");
        expect(readItemDraft(BOB, "it_1")).toBe("agreed");
        expect(readItemDraft(ALICE, "it_1")).toBe("");
    });

    it("keeps the draft when the reply could not be sent", async () => {
        const client = fakeClient();
        client.postTrackerComment.mockResolvedValue({ ok: false, error: "Failed to fetch" });
        const { container } = await openItem(client, "it_1");
        await type(container, "not yet");

        await act(async () => container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());

        expect(input(container).value).toBe("not yet");
        expect(readItemDraft(ALICE, "it_1")).toBe("not yet");
    });
});

describe("a kept copy's age", () => {
    it("is said in plain words", () => {
        const now = 10 * 24 * 3_600_000;
        expect(loadedAgo(now - 20_000, now)).toBe("less than a minute");
        expect(loadedAgo(now - 60_000, now)).toBe("1 minute");
        expect(loadedAgo(now - 5 * 60_000, now)).toBe("5 minutes");
        expect(loadedAgo(now - 3_600_000, now)).toBe("1 hour");
        expect(loadedAgo(now - 5 * 3_600_000, now)).toBe("5 hours");
        expect(loadedAgo(now - 24 * 3_600_000, now)).toBe("1 day");
        expect(loadedAgo(now - 3 * 24 * 3_600_000, now)).toBe("3 days");
        // A clock that moved backwards never reads as the future.
        expect(loadedAgo(now + 60_000, now)).toBe("less than a minute");
    });

    const paneState = (over: Partial<ClientState>): ClientState => over as unknown as ClientState;

    it("is shown on a For you list that could not be refreshed", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <TrackerPane
                client={client as unknown as MatronJournalClient}
                state={paneState({
                    trackerView: { open: true, view: "inbox" },
                    inboxItems: [trackerItem({ num: 12, title: "Review the plan" })],
                    inboxLoadedAt: Date.now() - 5 * 60_000,
                    inboxError: "Failed to fetch",
                })}
            />,
        );

        const notice = container.querySelector(".mj_TrackerStaleNotice");
        expect(notice?.textContent).toContain("Showing what was loaded 5 minutes ago.");
        expect(container.textContent).toContain("Review the plan");
        client.loadInbox.mockClear();
        await act(async () => notice!.querySelector<HTMLButtonElement>("button")!.click());
        expect(client.loadInbox).toHaveBeenCalledTimes(1);
    });

    it("is shown on an item thread that could not be refreshed", async () => {
        const client = fakeClient();
        const { container } = await mount(
            <TrackerPane
                client={client as unknown as MatronJournalClient}
                state={paneState({
                    trackerView: { open: true, view: "inbox", selectedItemId: 12 },
                    trackerItem: { item: trackerItem({ num: 12, title: "Review the plan" }), comments: [] },
                    trackerItemLoadedAt: Date.now() - 2 * 3_600_000,
                    itemLoadError: { id: "12", message: "Failed to fetch" },
                })}
            />,
        );

        expect(container.querySelector(".mj_TrackerStaleNotice")?.textContent).toContain(
            "Showing what was loaded 2 hours ago.",
        );
        expect(container.textContent).toContain("Review the plan");
        // The note comes straight before the item's page, the pairing the stylesheet sizes so the
        // reply box stays in view under the note.
        const notice = container.querySelector(".mj_TrackerStaleNotice");
        expect(notice?.parentElement?.classList.contains("mj_TrackerPane_body")).toBe(true);
        expect(notice?.nextElementSibling?.classList.contains("mj_TrackerDetail")).toBe(true);
        expect(readFileSync("src/journal/tracker/tracker-pane.pcss", "utf8")).toMatch(
            /\.mj_TrackerPane_body > \.mj_TrackerStaleNotice \+ :is\(\.mj_TrackerDetail, \.mn_ItemSkin\) \{\s*flex: 1 1 0;\s*height: auto;/,
        );
    });
});
