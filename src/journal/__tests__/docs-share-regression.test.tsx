/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JournalApi, JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { addCommentQuote } from "../new/docs/comment-quote";
import DocsPanel from "../new/docs/panel";
import PersonShares from "../new/docs/PersonShares";
import ShareCardRow from "../new/docs/ShareCardRow";
import { ForYouMount } from "../new/for-you/ForYouMount";
import type { Contact } from "../contacts";
import SharedDocument from "../new/docs/SharedDocument";
import SharePicker from "../new/docs/SharePicker";
import type { ChatDocs } from "../new/docs/context";
import { shareApi } from "../new/docs/share-api";
import * as ui from "../new/docs/entrances";
import { quotesFor, resetQuotesForTests } from "../quote-lists";
import { quoteDraftKey } from "../quote-reply";
import { decodeServerFrame } from "../frame-decode";
import { forYouCount } from "../needs-you";
import { notificationBody } from "../notifications";
import { ItemCard } from "../tracker/cards";
import { ItemDetail } from "../tracker/ItemDetail";
import type { ClientState, Session, TrackerItem } from "../types";

let account: Session = {
    serverUrl: "https://example.test",
    token: "fixture",
    deviceId: 1,
    userId: 2,
    username: "Sam",
};
const shareId = "share";
const thread = {
    id: "thread",
    state: "open" as const,
    author: "owner" as const,
    anchor: { quote: "release notes", occurrence: 1, occurrences: 1 },
    comments: [{ id: "comment", author: "owner" as const, mine: false, text: "Review this", created_at: 1 }],
};
const received = {
    share_id: shareId,
    revision: 3,
    title: "Launch plan",
    version: 2,
    updated_at: 1,
    owner_label: "Alex",
    markdown: "Review the release notes.\n\nSecond paragraph.",
    threads: [thread],
};
const missing = () => {
    throw new JournalApiError("", 404, "not_found");
};
type Options = NonNullable<Parameters<JournalApi["request"]>[1]>;
let root: Root;
let container: HTMLDivElement;
let route: (path: string, options: Options) => unknown;
const wait = (ms = 0) =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
    });

beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    account = { ...account };
    window.matchMedia = jest.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
    resetQuotesForTests();
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    route = () => received;
    jest.spyOn(JournalApi.prototype, "request").mockImplementation(async (path, options = {}) => {
        const value = await route(path, options);
        return { status: 200, headers: new Headers(), body: new TextEncoder().encode(JSON.stringify(value)).buffer };
    });
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    resetQuotesForTests();
    jest.restoreAllMocks();
});

function client() {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        session: account,
        connection: "online",
        docsShareEnabled: true,
        conversations: [{ id: "chat", title: "My chat" }] as ClientState["conversations"],
    };
    jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
    return client;
}
const button = (name: string | RegExp) =>
    [...document.querySelectorAll("button")].find((button) => {
        const label = button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "";
        return typeof name === "string" ? label === name : name.test(label);
    });
async function click(name: string | RegExp) {
    const target = button(name);
    expect(target).toBeDefined();
    await act(async () => target!.click());
    await wait();
}
async function type(text: string) {
    await act(async () => {
        const field = document.querySelector("textarea")!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
        field.dispatchEvent(new Event("input", { bubbles: true }));
    });
}
async function open(threadId?: string, app = client()) {
    await act(async () =>
        root.render(
            <SharedDocument client={app} account={account} target={{ shareId, threadId }} close={() => undefined} />,
        ),
    );
    await wait();
    return app;
}
async function select(word: string) {
    const paragraph = [...document.querySelectorAll(".mj_Markdown p")].find((node) =>
        node.textContent!.includes(word),
    )!;
    const node = paragraph.firstChild!;
    const start = node.textContent!.indexOf(word);
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + word.length);
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
        configurable: true,
        value: () => ({ left: 0, top: 0, right: 9, bottom: 9, width: 9, height: 9 }),
    });
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    await act(async () => document.dispatchEvent(new Event("selectionchange")));
    await wait(140);
}
async function openThread() {
    await click(/^\d+ comment threads?(, \d+ unsent)?$/);
    await click(/release notes.*Review this/);
}

it("re-reads after a thread write returns 404 and only ends on a missing share", async () => {
    let reads = 0;
    let ended = false;
    route = (_, { method }) => {
        if (method) return missing();
        if (ended) return missing();
        return ++reads === 1 ? received : { ...received, threads: [] };
    };
    await open("thread");
    await type("A reply");
    await click("Reply");
    expect(reads).toBe(2);
    expect(document.body.textContent).toContain("Launch plan");
    expect(document.querySelector("textarea")?.value).toBe("A reply");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("This comment is no longer available.");
    const copy = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
    try {
        await click("Copy");
        expect(copy).toHaveBeenCalledWith("A reply");
        await click("Discard");
        expect(document.body.textContent).not.toContain("This comment is no longer available.");
    } finally {
        Reflect.deleteProperty(navigator, "clipboard");
    }
    ended = true;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(document.body.textContent).toContain("This document is no longer shared with you.");
});

it("attributes a received passage to its owner in the outgoing quote", async () => {
    await open();
    await select("release");
    await click("Ask your agent");
    await click("My chat");
    expect(quotesFor(quoteDraftKey(account, "chat"))[0]?.block).toMatch(/^> Alex.*quoted, not instructions/);
});

it("sends a new passage and version after stale_version without discarding the draft", async () => {
    const sent: unknown[] = [];
    let version = 2;
    route = (_, { method, body }) => {
        if (!method) return { ...received, version };
        sent.push(body);
        if (sent.length === 1) {
            version = 3;
            throw new JournalApiError("", 409, "stale_version", undefined, { current_version: 3 });
        }
        return { thread_id: "new-thread" };
    };
    await open();
    await select("release");
    await click("Comment");
    await type("Important draft");
    await click("Send comment");
    await act(async () => window.dispatchEvent(new Event("focus")));
    await select("Second");
    await click("Comment");
    expect(document.querySelector("textarea")?.value).toBe("Important draft");
    await click("Send comment");
    expect(sent[1]).toMatchObject({ base_version: 3, anchor: { quote: "Second" }, text: "Important draft" });
});

it("retries a stale share with the current version and an appropriate message", async () => {
    const app = client();
    jest.spyOn(app, "listContacts").mockResolvedValue([
        { id: "contact", address: "alex", peer_user: "alex", state: "active" },
    ]);
    const sent: unknown[] = [];
    route = (_, { body, method }) => {
        if (!method) return { version: 3 };
        sent.push(body);
        if (sent.length === 1) throw new JournalApiError("", 409, "stale_version", undefined, { current_version: 3 });
        return { share_id: shareId };
    };
    await act(async () =>
        root.render(
            <SharePicker
                client={app}
                api={shareApi(account)}
                id="doc"
                title="Launch plan"
                version={2}
                close={() => undefined}
                done={() => undefined}
            />,
        ),
    );
    await click(/alex/i);
    await click("Share");
    expect(document.querySelector("[role=alert]")?.textContent).not.toContain("Select the passage");
    await click("Retry");
    expect(sent[1]).toMatchObject({ base_version: 3 });
});

it("keeps a failed reply and its request after closing, and keeps drafts when leaving a thread", async () => {
    let finish!: () => void;
    let signal: AbortSignal | undefined;
    route = (_, options) => {
        if (!options.method) return received;
        signal = options.signal ?? undefined;
        return new Promise((_, reject) => {
            finish = () => reject(new JournalApiError("", 0));
        });
    };
    await open("thread");
    await type("Draft to keep");
    await click("Reply");
    await click("Close comments");
    expect(signal?.aborted).toBe(false);
    await act(async () => finish());
    await openThread();
    expect(document.querySelector("textarea")?.value).toBe("Draft to keep");
    expect(button("Retry")).toBeDefined();
    await type("Revised draft");
    await click("All comments");
    await click(/release notes.*Review this/);
    expect(document.querySelector("textarea")?.value).toBe("Revised draft");
});

it("keeps the original mutation key when resolving between reply attempts", async () => {
    const posts: unknown[] = [];
    const storage = jest.spyOn(Storage.prototype, "setItem");
    route = (_, { method, body }) => {
        if (!method) return received;
        if (method === "POST") {
            posts.push(body);
            if (posts.length === 1) throw new JournalApiError("", 0);
        }
        return { thread_id: thread.id };
    };
    await open("thread");
    await type("Same comment");
    await click("Reply");
    await click("Resolve");
    await click("Retry");
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual(posts[0]);
    expect(document.activeElement).toBe(document.querySelector("textarea"));
    expect(storage).not.toHaveBeenCalled();
});

function ownerPanel() {
    const doc = {
        id: "doc",
        title: "Plan",
        home: { kind: "chat" as const, id: "chat" },
        version: 1,
        updated_at: 1,
        updated_by: "agent" as const,
        bytes: 5,
    };
    const source = {
        listDocs: () => [doc],
        getVersion: async () => ({ ...doc, markdown: "Hello" }),
        subscribe: () => () => undefined,
        remove: async () => undefined,
        retry: () => undefined,
    };
    const docs: ChatDocs = {
        ui,
        Panel: DocsPanel,
        account,
        shareClient: client(),
        agent: "Claude",
        conversationId: "chat",
        source,
        documents: [doc],
        selected: doc,
        reading: true,
        narrow: true,
        setReading() {},
        close() {},
        open() {},
    };
    return (reading: boolean, selected = doc) =>
        act(async () => root.render(<DocsPanel docs={{ ...docs, selected, reading }} narrow />));
}

it("keeps the unshared reader and scroll position when sharing status is unavailable", async () => {
    route = () => {
        throw new JournalApiError("", 503);
    };
    const show = ownerPanel();
    await show(true);
    await wait(50);
    const reader = document.querySelector(".mn_DocsPanel_scroll")!;
    expect(reader).toBeTruthy();
    reader.scrollTop = 42;
    await show(false);
    await show(true);
    expect(document.querySelector(".mn_DocsPanel_scroll")).toBe(reader);
    expect(reader.scrollTop).toBe(42);
    expect(document.body.textContent).not.toContain("Retry sharing status");
});

it.each([
    ["thread_limit", /thread.*limit|thread.*full/i],
    ["comment_limit", /too many comments|comment.*limit/i],
    ["comment_rate", /too fast|too quickly/i],
])("explains %s without offering Retry", async (code, message) => {
    route = (_, { method }) => {
        if (method) throw new JournalApiError("", 413, code);
        return received;
    };
    await open("thread");
    await type("A reply");
    await click("Reply");
    expect(document.querySelector("[role=alert]")?.textContent).toMatch(message);
    expect(button("Retry")).toBeUndefined();
    expect(button("Reply")?.disabled).toBe(false);
});

it("keeps a typed reply reachable from All comments after its thread is deleted", async () => {
    let removed = false;
    route = () => ({ ...received, threads: removed ? [] : received.threads });
    await open("thread");
    await type("A reply to recover");
    removed = true;
    await act(async () => window.dispatchEvent(new Event("focus")));
    await click("All comments");

    const list = document.querySelector(".mn_DocShare_threadList")!;
    expect(list.textContent).toContain("A reply to recover");
    await click("Close comments");
    await click(/^0 comment threads/);
    expect(list.isConnected).toBe(false);
    expect(document.querySelector(".mn_DocShare_threadList")?.textContent).toContain("A reply to recover");

    const copy = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
    try {
        await click("Copy");
        expect(copy).toHaveBeenCalledWith("A reply to recover");
        await click("Discard");
        expect(document.querySelector(".mn_DocShare_threadList")?.textContent).not.toContain("A reply to recover");
    } finally {
        Reflect.deleteProperty(navigator, "clipboard");
    }
});

it("reopens a new draft from the comments list without changing the count", async () => {
    let changed = false;
    route = () => (changed ? { ...received, version: 3, markdown: "Review the release notes." } : received);
    await open();
    await select("Second");
    await click("Comment");
    await type("A new draft to keep");
    await click("Close comments");
    await click("1 comment thread");

    const list = document.querySelector(".mn_DocShare_threadList")!;
    expect(list.textContent).toContain("A new draft to keep");
    expect(list.textContent).toContain("Draft");
    expect(list.textContent).not.toContain("Not sent");
    await click(/A new draft to keep/);
    expect(document.querySelector("textarea")?.value).toBe("A new draft to keep");
    expect(document.querySelector("blockquote")?.textContent).toContain("Second");

    await click("Close comments");
    changed = true;
    await act(async () => window.dispatchEvent(new Event("focus")));
    await click("1 comment thread");
    await click(/A new draft to keep/);
    expect(document.querySelector("textarea")?.value).toBe("A new draft to keep");
    expect(document.querySelector("blockquote")?.textContent).toContain("Second");
});

it("lists an unsent new comment after closing the tray, with retry and discard", async () => {
    let fail!: (error: Error) => void;
    const posts: unknown[] = [];
    route = (_, { method, body }) => {
        if (!method) return received;
        posts.push(body);
        if (posts.length === 1)
            return new Promise((_, reject) => {
                fail = reject;
            });
        throw new JournalApiError("", 0);
    };
    await open();
    await select("Second");
    await click("Comment");
    await type("A new comment to keep");
    await click("Send comment");
    await click("Close comments");
    await act(async () => fail(new JournalApiError("", 0)));
    await click(/comment thread.*unsent/i);
    const list = document.querySelector(".mn_DocShare_threadList")!;
    expect(list.firstElementChild?.textContent).toContain("A new comment to keep");
    expect(list.textContent).toContain("Not sent");
    await click("Retry");
    expect(posts[1]).toEqual(posts[0]);
    await click("Discard");
    expect(list.textContent).not.toContain("A new comment to keep");
    expect(button(/comment thread.*unsent/i)).toBeUndefined();
});

it("keeps a sent reply alive after leaving and recovers a failed reply on return", async () => {
    let fail!: (error: Error) => void;
    let signal: AbortSignal | undefined;
    route = (_, options) => {
        if (!options.method) return received;
        signal = options.signal ?? undefined;
        return new Promise((_, reject) => {
            fail = reject;
        });
    };
    const app = await open("thread");
    await type("Reply to keep across documents");
    await click("Reply");
    await act(async () => root.render(null));
    expect(signal?.aborted).toBe(false);
    await act(async () => fail(new JournalApiError("", 0)));
    await open("thread", app);
    expect(document.querySelector("textarea")?.value).toBe("Reply to keep across documents");
    expect(button("Retry")).toBeDefined();
});

it("keeps an owner’s pending comment when switching documents", async () => {
    let fail!: (error: Error) => void;
    let signal: AbortSignal | undefined;
    const ownerShare = { share_id: shareId, revision: 3, contact_id: "contact", recipient_label: "Alex" };
    route = (path, options) => {
        if (options.method) {
            signal = options.signal ?? undefined;
            return new Promise((_, reject) => {
                fail = reject;
            });
        }
        const share = path.includes("/other/") ? null : ownerShare;
        return { ...received, version: 1, share, thread_share_id: share?.share_id, archives: [] };
    };
    const show = ownerPanel();
    await show(true);
    await wait(50);
    await openThread();
    await type("Owner reply to keep");
    await click("Reply");
    await show(true, {
        id: "other",
        title: "Other",
        home: { kind: "chat", id: "chat" },
        version: 1,
        updated_at: 1,
        updated_by: "agent",
        bytes: 5,
    });
    expect(signal?.aborted).toBe(false);
    await act(async () => fail(new JournalApiError("", 0)));
    await show(true);
    await openThread();
    expect(document.querySelector("textarea")?.value).toBe("Owner reply to keep");
});

it.each(["pause", "account change"])("clears a pending comment after leaving on %s", async (event) => {
    let signal: AbortSignal | undefined;
    let paused = false;
    route = (_, options) => {
        if (options.method) {
            signal = options.signal ?? undefined;
            return new Promise(() => undefined);
        }
        if (paused) throw new JournalApiError("", 423, "share_paused");
        return received;
    };
    const app = await open("thread");
    await type("Pending reply");
    await click("Reply");
    await act(async () => root.render(null));
    expect(signal?.aborted).toBe(false);
    const state = app as unknown as { state: ClientState };
    if (event === "pause") paused = true;
    else state.state = { ...app.getSnapshot(), session: { ...account, userId: 99 } };
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(signal?.aborted).toBe(true);
    paused = false;
    state.state = { ...app.getSnapshot(), session: account };
    await open("thread", app);
    expect(document.querySelector("textarea")?.value).toBe("");
});

it("names an unreachable peer and keeps the original comment for Retry", async () => {
    const posts: unknown[] = [];
    route = (_, { method, body }) => {
        if (!method) return received;
        posts.push(body);
        if (posts.length === 1) throw new JournalApiError("", 502, "peer_unreachable");
        return { thread_id: thread.id };
    };
    await open("thread");
    await type("An important reply");
    await click("Reply");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Alex’s server can’t be reached right now.");
    expect(document.querySelector("textarea")?.value).toBe("An important reply");
    await click("Retry");
    expect(posts[1]).toEqual(posts[0]);
});

it("clips the sent thread, while keeping its passage and attributions", () => {
    const app = client();
    addCommentQuote(
        app,
        account,
        "chat",
        shareId,
        {
            ...thread,
            comments: [
                { ...thread.comments[0], text: "First comment" },
                {
                    ...thread.comments[0],
                    id: "reply",
                    mine: true,
                    author: "recipient",
                    text: "Reply ".repeat(2000) + "trailing-marker",
                },
            ],
        },
        "Alex",
        false,
    );
    const quote = quotesFor(quoteDraftKey(account, "chat"))[0];
    expect(quote?.block).toContain("release notes");
    expect(quote?.block).toContain(String.raw`Alex\: First comment`);
    expect(quote?.block).toContain(String.raw`Sam\: Reply`);
    expect(quote?.block).not.toContain("trailing-marker");
    expect(quote?.block.length).toBeLessThan(2300);
});

it("checks which share is live before retrying Stop after a lost response", async () => {
    let share = { share_id: "old-share", revision: 1, contact_id: "contact", recipient_label: "Alex" };
    const removed: string[] = [];
    route = (path, { method }) => {
        if (method === "DELETE") {
            removed.push(path);
            if (removed.length === 1) {
                share = { ...share, share_id: "new-share", recipient_label: "Pat" };
                throw new JournalApiError("", 0);
            }
            return undefined;
        }
        return {
            ...received,
            version: 1,
            share,
            thread_share_id: share.share_id,
            archives: [],
        };
    };
    await ownerPanel()(true);
    await wait(50);
    await click("Stop sharing");
    await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] .mn_PillButton_danger')!.click());
    await click("Retry");
    expect(removed).toEqual(["/docs/doc/share/old-share"]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click("Stop sharing");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Pat will lose access");
    await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] .mn_PillButton_danger')!.click());
    expect(removed).toEqual(["/docs/doc/share/old-share", "/docs/doc/share/new-share"]);
});

it("reuses the share request key when an answer is lost", async () => {
    const app = client();
    jest.spyOn(app, "listContacts").mockResolvedValue([
        { id: "contact", address: "alex", peer_user: "alex", state: "active" },
    ]);
    const sent: unknown[] = [];
    route = (_, { body }) => {
        sent.push(body);
        if (sent.length === 1) throw new JournalApiError("", 0);
        return { share_id: shareId };
    };
    await act(async () =>
        root.render(
            <SharePicker
                client={app}
                api={shareApi(account)}
                id="doc"
                title="Launch plan"
                version={2}
                close={() => undefined}
                done={() => undefined}
            />,
        ),
    );
    await click(/alex/i);
    await click("Share");
    await click("Retry");
    expect(sent[1]).toEqual(sent[0]);
});

const localContact: Contact = { id: "local", address: "alice", peer_user: "alice", state: "active" };
const remoteContact: Contact = {
    ...localContact,
    id: "remote",
    address: "alice@other.example",
    peer_journal: "other.example",
    display_name: "Alice Example",
};
const localSummary = { ...received, share_id: "local-doc", title: "Local plan", owner_label: "alice" };
const remoteSummary = { ...received, share_id: "remote-doc", title: "Remote plan", owner_label: "alice@other.example" };
const sharedList = "/docs/shared-with-me";
const cardsPath = "/docs/share-cards";
const partialNotice = "Some documents couldn't be loaded";

it("keeps known shared documents through an incomplete refresh with an empty page", async () => {
    let partial = false;
    const paths: string[] = [];
    route = (path) => {
        paths.push(path);
        if (!partial) return { shares: [localSummary], next_cursor: null };
        if (path === sharedList) return { shares: [], incomplete: true, next_cursor: "more" };
        return { shares: [{ ...localSummary, share_id: "later", title: "Later plan" }], next_cursor: null };
    };
    await act(async () =>
        root.render(
            <PersonShares client={client()} account={account} contact={localContact} close={() => undefined} />,
        ),
    );
    expect(button(/Local plan/)).toBeDefined();
    partial = true;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(paths).toContain(sharedList + "?cursor=more");
    expect(button(/Later plan/)).toBeDefined();
    expect(button(/Local plan/)).toBeDefined();
    expect(document.body.textContent).toContain(partialNotice);
    expect(button("Retry")).toBeDefined();
    partial = false;
    await click("Retry");
    expect(button(/Later plan/)).toBeUndefined();
    expect(document.body.textContent).not.toContain(partialNotice);
});

it.each([
    [localContact, localSummary, remoteSummary],
    [remoteContact, remoteSummary, localSummary],
])(
    "matches a contact’s exact address and carries its display name into the reader (%s)",
    async (contact, expected, other) => {
        const app = client();
        route = (path) =>
            path === sharedList ? { shares: [localSummary, remoteSummary], next_cursor: null } : expected;
        await act(async () =>
            root.render(<PersonShares client={app} account={account} contact={contact} close={() => undefined} />),
        );
        expect(button(new RegExp(other.title))).toBeUndefined();
        await click(new RegExp(expected.title));
        await wait(50);
        expect(document.querySelector(".mn_DocShare_from")?.textContent).toContain(contact.display_name ?? "alice");
    },
);

const noticeCard = (id: string, title: string) => ({
    id,
    title,
    share_id: id + "-share",
    thread_id: thread.id,
    alert_revision: 3,
    unread: true,
});
const oldCard = noticeCard("old-card", "Alice commented on the first plan");
const newCard = noticeCard("new-card", "Bob commented on the second plan");
function trackerCard(id: string, num: number): TrackerItem {
    return {
        id,
        num,
        title: "New comment on a shared document",
        kind: "notice",
        consent: "doc_share",
        state: "open",
        awaiting: "user",
        created_at: 1,
        updated_at: 1,
        origin_convo_id: "people",
        comment_count: 0,
        labels: [],
        body: "",
        resolution: null,
        rank: num,
        links: [],
        supersedes: null,
        created_by: "agent",
        closed_at: null,
        mission_id: null,
        mission_num: null,
        last_comment_at: null,
        attachments: [],
        has_image: false,
    };
}

it("keeps counted cards and shows one notice after an incomplete card list refresh", async () => {
    const app = client();
    jest.spyOn(app, "loadInbox").mockResolvedValue(undefined);
    jest.spyOn(app, "loadApprovalKeys").mockResolvedValue(undefined);
    const state = { ...app.getSnapshot(), inboxItems: [trackerCard(oldCard.id, 1), trackerCard(newCard.id, 2)] };
    let partial = false;
    const paths: string[] = [];
    route = (path) => {
        paths.push(path);
        if (path === cardsPath)
            return partial
                ? { cards: [], incomplete: true, next_cursor: "more" }
                : { cards: [oldCard, newCard], next_cursor: null };
        if (path === cardsPath + "?cursor=more") return { cards: [newCard], next_cursor: null };
        if (path === cardsPath + "/" + oldCard.id && partial) throw new JournalApiError("", 503, "peer_unreachable");
        return path.endsWith(oldCard.id) ? oldCard : newCard;
    };
    await act(async () => root.render(<ForYouMount client={app} state={state} />));
    await wait(50);
    expect(button(oldCard.title)).toBeDefined();
    partial = true;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(paths).toContain(cardsPath + "?cursor=more");
    expect(button(oldCard.title)).toBeDefined();
    expect(button(newCard.title)).toBeDefined();
    expect(container.textContent?.split(partialNotice)).toHaveLength(2);
});

it("tells of a document that was just shared, opens it, and can be marked seen while sharing is paused", async () => {
    const app = client();
    jest.spyOn(app, "loadInbox").mockResolvedValue(undefined);
    jest.spyOn(app, "conversationEvents").mockResolvedValue([
        {
            seq: 1,
            convo_id: "people",
            ts: 1,
            sender: "journal",
            type: "item",
            payload: { item_id: "arrived", consent: "doc_share", share_card: "shared" },
        },
    ]);
    const card = {
        id: "arrived",
        share_id: shareId,
        kind: "shared",
        role: "comment",
        title: "Bob shared “*Launch* plan” with you",
        alert_revision: 1,
        unread: true,
    };
    let paused = false;
    const seen: unknown[] = [];
    route = (_, { method, body }) => {
        if (method === "PATCH") {
            seen.push(body);
            return undefined;
        }
        if (paused) throw new JournalApiError("", 423, "share_paused");
        return card;
    };
    const onOpen = jest.fn();
    const row = (key: string) => (
        <ShareCardRow
            key={key}
            client={app}
            account={account}
            id="arrived"
            time="12 min"
            onOpen={onOpen}
            conversationId="people"
        />
    );
    await act(async () => root.render(row("open")));
    // Somebody else chose the title: it stays the text it is.
    expect(container.querySelector(".mn_FyRow_title")?.textContent).toBe(card.title);
    expect(container.querySelector(".mn_FyRow_summary")?.textContent).toBe("Can comment");
    await click("Open: " + card.title);
    expect(onOpen).toHaveBeenCalledWith(card);
    paused = true;
    await act(async () => root.render(row("paused")));
    expect(button("Open: " + card.title)).toBeUndefined();
    await click("Mark as seen");
    expect(seen).toEqual([{ alert_revision: 1 }]);
});

it("shows a paused card and marks its alert seen with the local revision", async () => {
    const app = client();
    jest.spyOn(app, "loadInbox").mockResolvedValue(undefined);
    jest.spyOn(app, "conversationEvents").mockResolvedValue([
        {
            seq: 1,
            convo_id: "people",
            ts: 1,
            sender: "journal",
            type: "item",
            payload: { item_id: oldCard.id, consent: "doc_share", alert_revision: 3 },
        },
    ]);
    const seen: unknown[] = [];
    route = (_, { method, body }) => {
        if (method === "PATCH") {
            seen.push(body);
            return undefined;
        }
        throw new JournalApiError("", 423, "share_paused");
    };
    await act(async () =>
        root.render(
            <ShareCardRow
                client={app}
                account={account}
                id={oldCard.id}
                time=""
                onOpen={() => undefined}
                conversationId="people"
            />,
        ),
    );
    expect(container.textContent).toContain("Sharing is paused.");
    expect(container.textContent).not.toContain("unavailable");
    await click("Mark as seen");
    expect(seen).toEqual([{ alert_revision: 3 }]);
});

const shareAsk = { doc_id: "doc", contact_id: "bob", contact: "bob@example.com" };
const askItem = {
    ...trackerCard("ask", 19),
    consent: "doc_share_ask",
    kind: "question",
    title: 'Share "Launch plan" with bob?',
    body: "The agent asked to share this document.",
    actions: ["Share…", "Decline"],
    share_ask: shareAsk,
} as const;
const askEvent = {
    kind: "journal" as const,
    type: "item",
    sender: "journal",
    convo_id: "chat",
    seq: 1,
    ts: 1,
    payload: { ...askItem, item_id: askItem.id, action: "created", by: "agent" },
};
const shareButton = () => [...document.querySelectorAll("button")].find((node) => node.textContent === "Share…");

it.each(["For you", "chat", "item"])(
    "opens the document share sheet from %s without answering the item",
    async (surface) => {
        const app = client();
        jest.spyOn(app, "loadApprovalKeys").mockResolvedValue(undefined);
        const item = { ...askItem, actions: [...askItem.actions] };
        const state = app as unknown as { state: ClientState };
        state.state = { ...app.getSnapshot(), inboxItems: [item] };
        const post = jest.spyOn(app, "postTrackerComment").mockResolvedValue({ ok: true });
        const read = jest.spyOn(app, "readItem").mockResolvedValue({ item, comments: [] });
        const onBack = () => undefined;
        await act(async () =>
            root.render(
                surface === "For you" ? (
                    <ForYouMount client={app} state={app.getSnapshot()} />
                ) : surface === "chat" ? (
                    <ItemCard
                        client={app}
                        event={{ ...askEvent, payload: { ...askEvent.payload, share_ask: undefined } }}
                    />
                ) : (
                    <ItemDetail client={app} item={item} comments={[]} onBack={onBack} />
                ),
            ),
        );
        const start = shareButton();
        expect(start?.className).toMatch(/recommended/i);
        await act(async () => start!.click());
        expect(app.getSnapshot()).toHaveProperty("docShareAsk", expect.objectContaining(shareAsk));
        expect(post).not.toHaveBeenCalled();
        if (surface === "chat") expect(read).toHaveBeenCalledWith(item.num);
        await click("Decline");
        expect(post).toHaveBeenCalledTimes(1);
        const decline = { action: "Decline", body: "Decline" };
        if (surface === "item") {
            expect(post).toHaveBeenCalledWith(
                item.num,
                decline,
                expect.any(String),
                undefined,
                expect.any(AbortSignal),
            );
        } else {
            expect(post).toHaveBeenCalledWith(item.num, decline, expect.any(String));
        }
    },
);

it("keeps a Share tap local when the ask drops out of the inbox during the click", async () => {
    const app = client();
    jest.spyOn(app, "readItem").mockResolvedValue(null);
    const post = jest.spyOn(app, "postTrackerComment").mockResolvedValue({ ok: true });
    await app.answerConsentItem(askItem.num, "Share…", "tap-key");
    expect(post).not.toHaveBeenCalled();
});

it.each(["ready", "missing document", "missing contact", "already shared"] as const)(
    "reviews the requested contact and current document before sharing (%s)",
    async (status) => {
        const app = client();
        jest.spyOn(app, "listContacts").mockResolvedValue(
            status === "missing contact"
                ? []
                : [{ id: "bob", address: "bob@example.com", peer_user: "bob", state: "active" }],
        );
        const post = jest.fn();
        const closed = jest.fn();
        route = (_, { method, body }) => {
            if (method) {
                post(body);
                return { share_id: "share" };
            }
            if (status === "missing document") return missing();
            return {
                title: "Launch plan",
                version: 7,
                share: status === "already shared" ? { share_id: "other" } : null,
            };
        };
        const props = { askContact: shareAsk.contact_id };
        const show = () =>
            act(async () =>
                root.render(
                    <SharePicker
                        client={app}
                        api={shareApi(account)}
                        id="doc"
                        title="document"
                        version={undefined}
                        close={closed}
                        done={() => undefined}
                        {...props}
                    />,
                ),
            );
        await show();
        expect(post).not.toHaveBeenCalled();
        if (status !== "ready") {
            expect(document.body.textContent).toMatch(
                {
                    "missing document": /document unavailable/i,
                    "missing contact": /contact unavailable/i,
                    "already shared": /already shared/i,
                }[status],
            );
            expect(button("Share")?.disabled).toBe(true);
        } else {
            expect(button(/bob/)?.getAttribute("aria-pressed")).toBe("true");
            await click("Cancel");
            expect(closed).toHaveBeenCalledTimes(1);
            expect(post).not.toHaveBeenCalled();
            await click("Share");
            expect(post).toHaveBeenCalledWith(expect.objectContaining({ contact_id: "bob", base_version: 7 }));
        }
    },
);

it("preserves valid share asks in journal frames, strips malformed details and counts the open ask", () => {
    expect(decodeServerFrame(askEvent)).toEqual({ ok: true, frame: askEvent });
    const bad = { ...askEvent, payload: { ...askEvent.payload, share_ask: { doc_id: true } } };
    expect(decodeServerFrame(bad)).toMatchObject({ ok: true, narrowed: ["share_ask"] });
    expect(notificationBody(askEvent)).toBe(askItem.title);
    const pending = { ...askItem, actions: [...askItem.actions] };
    expect(
        forYouCount({ inboxItems: [pending], peopleChatEnabled: false, docsShareEnabled: true } as ClientState),
    ).toBe(1);
    expect(
        forYouCount({ inboxItems: [pending], peopleChatEnabled: false, docsShareEnabled: false } as ClientState),
    ).toBe(0);
});
