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
import SharedDocument from "../new/docs/SharedDocument";
import SharePicker from "../new/docs/SharePicker";
import type { ChatDocs } from "../new/docs/context";
import { shareApi } from "../new/docs/share-api";
import * as ui from "../new/docs/entrances";
import { quotesFor, resetQuotesForTests } from "../quote-lists";
import { quoteDraftKey } from "../quote-reply";
import type { ClientState, Session } from "../types";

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
async function open(threadId?: string) {
    const app = client();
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
    await click(/comment threads?$/);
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
    ended = true;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(document.body.textContent).toContain("This document is no longer shared with you.");
});

it("attributes a received passage to its owner in the outgoing quote", async () => {
    await open();
    await select("release");
    await click("Ask Claude");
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
    return (reading: boolean) => act(async () => root.render(<DocsPanel docs={{ ...docs, reading }} narrow />));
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
                share = { ...share, share_id: "new-share" };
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
