/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { JournalApi, JournalApiError } from "../api";
import { MatronApp } from "../components";
import { MatronJournalClient, type LiveListener } from "../client";
import { loadChatsSkin } from "../chats-look";
import { setAllLooks } from "../look";
import type { ClientState, Conversation, JournalEvent, PeopleChat } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const at = new Date(2026, 5, 10, 14, 16).getTime();
const chat: PeopleChat = {
    id: "pr_test",
    convo_id: "chat",
    state: "open",
    role: "starter",
    updated_at: 1,
    people: [
        { name: "Sam", me: true },
        { name: "Priya", me: false },
    ],
    agents: [
        {
            ref: "pa_mine",
            name: "Claude",
            label: "Your agent",
            mine: true,
            state: "active",
            session: { convo_id: null, state: "none", kind: "claude" },
        },
        { ref: "r:pa_peer", name: "Priya's agent", mine: false },
    ],
};
const row = {
    id: "chat",
    title: "Priya",
    unread_count: 0,
    snippet: "",
    session_state: "done",
    created_at: 1,
    last_seq: 1,
    read_up_to_seq: 1,
    chat_kind: "people",
    people_chat: chat,
} as Conversation;
const event = (seq: number, sender: string, body: string, payload: JournalEvent["payload"] = {}): JournalEvent =>
    ({ seq, ts: at + seq, convo_id: "chat", type: "text", sender, payload: { body, ...payload } }) as JournalEvent;
const plan = event(2, "agent:chat", "Here's the plan.", {
    to: "own",
    agent_ref: "pa_mine",
    docs: [{ id: "cd_1" }],
});
const mine = {
    id: "cd_1",
    share_id: "sh_1",
    doc_id: "doc_1",
    yours: true,
    state: "open",
    role: "edit",
    title: "Launch plan",
    version: 3,
    updated_at: at,
    last_by: "my_agent",
};

let close: (() => Promise<void>) | undefined;
beforeAll(async () => void (await loadChatsSkin()));
beforeEach(() => setAllLooks("new"));
afterEach(async () => {
    await close?.();
    close = undefined;
    setAllLooks("current");
    localStorage.clear();
    jest.restoreAllMocks();
});

const encoded = (body: unknown) => ({
    status: 200,
    headers: new Headers(),
    body: new TextEncoder().encode(JSON.stringify(body)),
});

async function open(events: JournalEvent[], docs: object[], overrides: Partial<ClientState> = {}) {
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    const client = new MatronJournalClient();
    const internal = client as unknown as {
        state: ClientState;
        patch(patch: Partial<ClientState>): void;
        emitLive(call: (listener: LiveListener) => void): void;
    };
    jest.spyOn(client, "canReadTimeline", "get").mockReturnValue(true);
    internal.state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        connection: "online",
        peopleChatEnabled: true,
        peopleChatTo: true,
        docsShareEnabled: true,
        docsEditEnabled: true,
        features: { people_chat_session: 1 },
        conversations: [row],
        selectedConversationId: row.id,
        session: { serverUrl: "https://work.test", token: "test", username: "Sam", userId: 1, deviceId: 1 },
        events,
        ...overrides,
    };
    let list: object[] | Error = docs;
    let window: object | Error = new Error("no window");
    let choices: object | Error = { docs: [] };
    let posted: object | Error = { seq: 50 };
    const request = jest.spyOn(JournalApi.prototype, "request").mockImplementation(async (path, init) => {
        const answer =
            init?.method === "POST"
                ? posted
                : path === "/people-chats/pr_test/docs"
                  ? list
                  : path === "/people-chats/pr_test/docs/choices"
                    ? choices
                    : window;
        if (answer instanceof Error) throw answer;
        return encoded(answer === list ? { docs: list, incomplete: false } : answer) as never;
    });
    const settle = (ms = 30) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
    await act(async () => root.render(<MatronApp client={client} />));
    await settle();
    await settle();
    close = async () => {
        await act(async () => root.unmount());
        node.remove();
    };
    return {
        node,
        client,
        request,
        settle,
        reads: () => request.mock.calls.filter(([path]) => path === "/people-chats/pr_test/docs").length,
        answer: (next: object[] | Error) => void (list = next),
        chooses: (next: object[] | Error) => void (choices = next instanceof Error ? next : { docs: next }),
        posts: (next: object | Error) => void (posted = next),
        opens: (next: object | Error) => void (window = next),
        frame: async (frame: object) => {
            await act(async () => internal.emitLive((listener) => listener.frame?.(frame as never)));
        },
        patch: (patch: Partial<ClientState>) => act(async () => internal.patch(patch)),
        card: () => node.querySelector<HTMLElement>(".mj_ChatView_timeline .mn_DocCard"),
        header: () => node.querySelector<HTMLButtonElement>(".mj_ChatHeader .mn_DocsTrigger"),
        click: async (target: HTMLElement) => {
            await act(async () => target.click());
            await settle();
            await settle();
        },
    };
}

const said = (element: HTMLElement | null): string | undefined => element?.textContent?.replaceAll("\u00a0", " ");

test.each([
    ["me", "v3 · You · 2:16 PM"],
    ["my_agent", "v3 · Claude · 2:16 PM"],
    ["peer", "v3 · Priya · 2:16 PM"],
    ["peer_agent", "v3 · Priya's agent · 2:16 PM"],
    ["other", "v3 · Edited earlier · 2:16 PM"],
])("the card says who changed it last: %s", async (last_by, line) => {
    const view = await open([plan], [{ ...mine, last_by }]);
    expect(said(view.card())).toBe(`Launch plan${line}`);
    expect(view.card()?.tagName).toBe("BUTTON");
});

test.each([
    ["mine_only", { ...mine, share_id: null, state: "mine_only" }, "Launch planv3 · Only you · 2:16 PM", "BUTTON"],
    ["ended", { id: "cd_1", share_id: "sh_1", yours: false, state: "ended" }, "DocumentNo longer shared", "DIV"],
    ["paused", { id: "cd_1", share_id: "sh_1", yours: false, state: "paused" }, "DocumentSharing is paused", "DIV"],
    [
        "unreachable",
        { id: "cd_1", share_id: "sh_1", yours: false, state: "unreachable" },
        "DocumentCan't be reached right now",
        "DIV",
    ],
])("the card of a document that is %s", async (_state, doc, words, tag) => {
    const view = await open([plan], [doc]);
    expect(said(view.card())).toBe(words);
    expect(view.card()?.tagName).toBe(tag);
    if (tag === "DIV") expect(view.header()).toBeNull();
});

test("a document that went with the chat says that the chat ended", async () => {
    const ended = { conversations: [{ ...row, people_chat: { ...chat, state: "ended" as const } }] };
    const view = await open([plan], [{ id: "cd_1", share_id: "sh_1", yours: false, state: "ended" }], ended);
    expect(said(view.card())).toBe("DocumentThe chat ended, so this is no longer shared.");
});

test("a document that can only be commented on says who can", async () => {
    const view = await open([plan], [{ ...mine, role: "comment" }]);
    expect(said(view.card())).toBe("Launch planv3 · Claude · 2:16 PM · Priya can comment");
    view.answer([{ ...mine, doc_id: undefined, yours: false, role: "comment", last_by: "peer" }]);
    await view.frame({ kind: "docs" });
    await view.settle(400);
    expect(said(view.card())).toBe("Launch planv3 · Priya · 2:16 PM · You can comment");
});

test("a full list of 100 documents is listed whole", async () => {
    const many = Array.from({ length: 100 }, (_, index) => ({ ...mine, id: `cd_${index + 1}`, title: `Doc ${index}` }));
    const view = await open([plan], many);
    await view.click(view.header()!);
    expect(view.header()?.textContent).toBe("100");
    expect(document.querySelectorAll('[role="menu"] [role="menuitem"]')).toHaveLength(100);
});

test("a new version changes the card where it is, and the list is read once for many frames", async () => {
    const view = await open([plan, event(3, "user:Sam", "thanks", { to: "own" })], [mine]);
    const place = view.card();
    expect(view.reads()).toBe(1);
    view.answer([{ ...mine, version: 4, last_by: "peer" }]);
    const frame = { kind: "docs", op: "changed", home: { kind: "chat", id: "work" }, doc_id: "doc_1", version: 4 };
    await view.frame(frame);
    await view.frame(frame);
    await view.frame({ kind: "docs_share", op: "refresh" });
    await view.settle(400);
    expect(view.reads()).toBe(2);
    expect(said(view.card())).toContain("v4 · Priya");
    expect(view.card()).toBe(place);
    const rows = [...view.node.querySelectorAll(".mj_PeopleMessage")];
    expect(rows.findIndex((item) => item.contains(place))).toBe(1);
});

test("a message, a changed line and a new connection read the list again", async () => {
    const view = await open([plan], [mine]);
    await view.settle(300);
    await view.patch({ events: [plan, event(4, "user:Sam", "Shared a document.", { docs: [{ id: "cd_2" }] })] });
    await view.settle(50);
    expect(view.reads()).toBe(2);
    await view.settle(300);
    await view.patch({ connection: "offline" as never });
    await view.patch({ connection: "online" });
    await view.settle(50);
    expect(view.reads()).toBe(3);
});

test("a document that is no longer shared keeps its title while the app knows it, and hidden characters are not drawn", async () => {
    const theirs = { ...mine, doc_id: undefined, yours: false, title: "Launch\u202e plan\u200b" };
    const view = await open([plan], [theirs]);
    expect(said(view.card())).toContain("Launch plan");
    view.answer(new Error("offline"));
    await view.frame({ kind: "docs_share", op: "ended", share_id: "sh_1", revision: 2 });
    expect(said(view.card())).toBe("Launch planNo longer shared");
    expect(view.card()?.tagName).toBe("DIV");
    expect(view.header()).toBeNull();
    view.answer([{ id: "cd_1", share_id: "sh_1", yours: false, state: "ended" }]);
    await view.frame({ kind: "docs_share", op: "refresh" });
    await view.settle(400);
    expect(said(view.card())).toBe("Launch planNo longer shared");
});

test("a list that can't be read keeps the last one, a refused one doesn't", async () => {
    const view = await open([plan], [mine]);
    view.answer(new Error("offline"));
    await view.frame({ kind: "docs_share", op: "refresh" });
    await view.settle(350);
    expect(said(view.card())).toContain("Launch plan");
    view.answer(new JournalApiError("not found", 404, "not_found"));
    await view.frame({ kind: "docs_share", op: "refresh" });
    await view.settle(350);
    expect(said(view.card())).toBe("DocumentCan't be reached right now");
});

test("words the journal put in for a document are left out, the reader's own are not", async () => {
    const auto = event(5, "user:Sam", "Shared a document.", { docs: [{ id: "cd_1" }], auto_body: true, to: "peer" });
    const view = await open([auto], [mine]);
    expect(view.node.querySelector(".mj_ChatView_timeline")?.textContent).not.toContain("Shared a document.");
    expect(view.card()).not.toBeNull();
    expect(view.card()?.closest("li")?.dataset.self).toBe("true");
    await close?.();
    // Where nothing draws the card, the words stay.
    view.request.mockClear();
    const old = await open([auto], [mine], { features: {} });
    expect(old.node.querySelector(".mj_ChatView_timeline")?.textContent).toContain("Shared a document.");
    expect(old.card()).toBeNull();
    expect(old.reads()).toBe(0);
});

test("a card newer than the list is loading, not unreachable", async () => {
    const view = await open([plan], [mine]);
    await view.settle(300);
    let answer = (): void => undefined;
    const fresh = { ...mine, id: "cd_2", title: "Budget" };
    view.request.mockImplementationOnce(
        () => new Promise((resolve) => (answer = () => resolve(encoded({ docs: [mine, fresh] }) as never))),
    );
    await view.patch({ events: [plan, event(4, "agent:chat", "And the budget.", { docs: [{ id: "cd_2" }] })] });
    const last = () => said([...view.node.querySelectorAll<HTMLElement>(".mj_ChatView_timeline .mn_DocCard")].at(-1)!);
    expect(last()).toBe("DocumentLoading…");
    await view.settle(50);
    expect(last()).toBe("DocumentLoading…");
    await act(async () => answer());
    expect(last()).toContain("Budgetv3");
});

test("the header lists the documents that can be opened", async () => {
    const gone = { id: "cd_3", share_id: "sh_3", yours: false, state: "ended" };
    const theirs = { ...mine, id: "cd_2", share_id: "sh_2", yours: false, title: "Prices", last_by: "peer" };
    const view = await open([plan], [mine, theirs, gone]);
    expect(view.header()?.getAttribute("aria-label")).toBe("Docs, 2 in this chat");
    await view.click(view.header()!);
    const items = [...view.node.querySelectorAll<HTMLElement>(".mn_DocsMenu .mn_DocRow")].map(said);
    expect(items).toEqual(["Launch planv3 · Claude · 2:16 PM", "Pricesv3 · Priya · 2:16 PM"]);
});

const sharing = {
    title: "Launch plan",
    markdown: "# Launch\n\nIn June.",
    version: 3,
    updated_at: at,
    share: null,
    revision: null,
    thread_share_id: null as string | null,
    threads: [],
    archives: [] as object[],
};

test.each([
    ["was never shared", sharing],
    [
        "was shared before",
        {
            ...sharing,
            thread_share_id: "sh_0",
            revision: 4,
            archives: [{ share_id: "sh_0", ended_at: at, revision: 4 }],
        },
    ],
])("a document only the reader has opens, also when it %s", async (_words, answer) => {
    const view = await open([plan], [{ ...mine, share_id: null, state: "mine_only" }]);
    view.opens(answer);
    await view.click(view.card()!);
    expect(view.request.mock.calls.map(([path]) => path)).toContain("/docs/doc_1/sharing");
    const page = document.querySelector(".mn_DocShare_page");
    expect(page?.textContent).toContain("In June.");
    expect(page?.textContent).not.toContain("unavailable");
});

test("the other person's document opens through its share", async () => {
    const view = await open([plan], [{ ...mine, doc_id: undefined, yours: false, share_id: "sh_9" }]);
    await view.click(view.card()!);
    expect(view.request.mock.calls.map(([path]) => path)).toContain("/docs/shared-with-me/sh_9");
});

const reading = {
    share_id: "sh_9",
    revision: 1,
    owner_label: "Priya",
    title: "Launch\nplan",
    markdown: "# Launch\n\nIn June.",
    version: 3,
    updated_at: at,
    role: "edit",
    editable: true,
    base: "b",
    threads: [],
};

test.each([
    ["the other person's document", { ...mine, doc_id: undefined, yours: false, share_id: "sh_9" }, reading],
    ["the reader's own document", { ...mine, share_id: null, state: "mine_only" }, sharing],
])("%s can be changed by asking the agent of the chat, right in its window", async (_whose, doc, answer) => {
    const view = await open([plan], [doc]);
    const send = jest.spyOn(view.client, "sendMessage").mockResolvedValue(true);
    view.opens(answer);
    await view.click(view.card()!);
    const page = document.querySelector<HTMLElement>(".mn_DocShare_page")!;
    const box = page.querySelector<HTMLTextAreaElement>('[aria-label="Ask Claude to change this…"]')!;
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "add our prices");
        box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    send.mockResolvedValueOnce(false);
    await view.click(page.querySelector<HTMLElement>(".mj_ComposerSend")!);
    expect(page.textContent).toContain("Your text is still here.");
    await view.click(page.querySelector<HTMLElement>(".mj_ComposerSend")!);
    expect(document.body.textContent).not.toContain("Choose a chat");
    expect(send).toHaveBeenLastCalledWith(
        "> Document “Launch plan” · v3\n\nadd our prices",
        "chat",
        undefined,
        "own",
        expect.any(Function),
    );
    expect(page.textContent).toContain("Sent to Claude");
    await view.click([...page.querySelectorAll("button")].find((item) => item.textContent === "Open chat")!);
    expect(document.querySelector(".mn_DocShare_page")).toBeNull();
});

test("a document's window has no box for an agent once the chat has ended", async () => {
    const ended = { conversations: [{ ...row, people_chat: { ...chat, state: "ended" as const } }] };
    const view = await open([plan], [{ ...mine, share_id: null, state: "mine_only" }]);
    view.opens(sharing);
    await view.click(view.card()!);
    expect(document.querySelector(".mn_DocMessage")).not.toBeNull();
    await view.patch(ended);
    expect(document.querySelector(".mn_DocMessage")).toBeNull();
});

test.each([
    [[mine], "This ends the chat for you and Priya. Priya can no longer open the documents shared here."],
    [
        [{ ...mine, doc_id: undefined, yours: false }],
        "This ends the chat for you and Priya. You can no longer open the documents Priya shared here.",
    ],
    [[], "This ends the chat for you and Priya."],
])("ending the chat says what becomes of its documents", async (docs, words) => {
    const view = await open([plan], docs);
    await view.click(button("End chat"));
    expect(document.querySelector("#mj-people-block-body")?.textContent).toBe(words);
});

const changed = (seq: number, id: string, version: number, by = "peer"): JournalEvent =>
    event(seq, "journal", "Priya changed a document.", {
        silent: true,
        notice: { kind: "chat.doc", weight: "fold" },
        doc: { id, version, by },
    });
const talk = (seq: number, body: string, via: "user" | "agent" = "user"): JournalEvent =>
    event(seq, "person:Priya", body, { via, to: "own", notice: { kind: "chat.own_agent", weight: "fold" } });
const prices = { ...mine, id: "cd_2", share_id: "sh_2", title: "Prices" };

test.each([
    ["one change", [changed(5, "cd_1", 2)], [mine], "Priya changed “Launch plan”"],
    ["her agent's change", [changed(5, "cd_1", 2, "peer_agent")], [mine], "Priya changed “Launch plan”"],
    [
        "a change among messages",
        [talk(5, "add prices"), changed(6, "cd_1", 2), talk(7, "Done.", "agent"), changed(8, "cd_1", 3)],
        [mine],
        "Priya changed “Launch plan”",
    ],
    ["two documents", [changed(5, "cd_1", 2), changed(6, "cd_2", 5)], [mine, prices], "Priya changed 2 documents"],
    ["messages alone", [talk(5, "hi"), talk(6, "Hello.", "agent")], [mine], "Priya and their agent · 2 messages"],
    ["a title nobody knows", [changed(5, "cd_1", 2)], [], "Priya changed a document"],
])("the folded line says %s", async (_what, events, docs, words) => {
    const view = await open([plan, ...events, event(9, "user:Sam", "thanks", { to: "own" })], docs);
    const lines = [...view.node.querySelectorAll(".mj_SystemGroup summary > span")];
    expect(lines.map((line) => line.textContent)).toEqual([words]);
});

test("the opened line shows a change as one small row", async () => {
    const view = await open([plan, talk(5, "add prices"), changed(6, "cd_1", 2)], [mine]);
    const fold = view.node.querySelector<HTMLDetailsElement>(".mj_SystemGroup")!;
    await act(async () => {
        fold.open = true;
        fold.dispatchEvent(new Event("toggle"));
    });
    const rows = [...fold.querySelectorAll("ol > li")];
    expect(rows).toHaveLength(2);
    expect(rows[1].textContent).toBe("Launch plan · v2 · 2:16 PM");
    expect(rows[1].querySelector(".mj_QuietLine")).not.toBeNull();
});

const button = (name: string): HTMLButtonElement => {
    const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
        (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
    );
    if (!found) throw new Error(`Missing button: ${name}`);
    return found;
};
const choice = { doc_id: "doc_1", title: "Launch plan", version: 3, updated_at: at };

test("+ offers the reader's documents, and a tap posts one at once", async () => {
    const view = await open([plan], [mine]);
    view.chooses([choice, { ...choice, doc_id: "doc_2", title: "Budget", shared_with: "Alex" }]);
    await view.click(button("Attach a file"));
    await view.click(document.querySelector<HTMLElement>('[role="menuitem"]:last-child')!);
    const sheet = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(sheet.textContent).toContain("Priya can open and change it.");
    const rows = [...sheet.querySelectorAll<HTMLButtonElement>(".mj_PeoplePickerRow")];
    expect(rows[1].textContent).toBe("BudgetShared with Alex");
    expect(rows[1].disabled).toBe(true);
    view.request.mockClear();
    view.posts(new Error("offline"));
    await view.click(rows[0]);
    expect(sheet.textContent).toContain("That didn’t go through. Try again.");
    view.posts({ seq: 51, doc: mine });
    await view.click(rows[0]);
    const posts = view.request.mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[0][0]).toBe("/people-chats/pr_test/docs");
    expect(posts[0][1]?.body).toEqual({ doc_id: "doc_1", to: "own", local_id: expect.any(String) });
    expect(posts[1][1]?.body).toEqual(posts[0][1]?.body);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
});

test("after a document to the other person the box is the agent's again", async () => {
    const view = await open([plan], [mine]);
    view.chooses([choice]);
    await view.click(button("Talk to Priya"));
    const to = () => view.node.querySelector(".mj_PeopleRecipient [role=status]")?.textContent;
    expect(to()).toBe("To Priya");
    await view.click(button("Attach a file"));
    await view.click(document.querySelector<HTMLElement>('[role="menuitem"]:last-child')!);
    await view.click(document.querySelector<HTMLElement>(".mj_PeoplePickerRow")!);
    expect(to()).toBe("To Claude");
});

test.each([
    [
        new JournalApiError("no", 409, "shared_elsewhere", undefined, { with: "Alex" }),
        "This is shared with Alex. A document can be shared with one person at a time.",
    ],
    [new JournalApiError("no", 409, "peer_unsupported"), "Priya's Matron can't open documents yet."],
    [new JournalApiError("no", 503, "peer_unreachable"), "Priya's Matron can't be reached right now. Try again."],
    [new JournalApiError("no", 403, "docs_off"), "Documents are turned off on this Matron."],
])("a document that can't be posted says why: %s", async (error, words) => {
    const view = await open([plan], [mine]);
    view.chooses([choice]);
    view.posts(error);
    await view.click(button("Attach a file"));
    await view.click(document.querySelector<HTMLElement>('[role="menuitem"]:last-child')!);
    await view.click(document.querySelector<HTMLElement>(".mj_PeoplePickerRow")!);
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(words);
});

test("no + where the reader has no session, or the chat is not open", async () => {
    await open([plan], [mine], { features: {} });
    expect(document.querySelector(".mj_ComposerAttach")).toBeNull();
});

test("what the other person's agent posts in the chat is not marked as for the reader, what it says to them is", async () => {
    const theirs = { via: "agent", agent: { ref: "r:pa_peer" } };
    const posted = event(1, "person:Priya", "Here's the plan.", { ...theirs, to: "own", docs: [{ id: "cd_1" }] });
    const asked = event(2, "person:Priya", "Which date?", { ...theirs, to: "peer" });
    // As the journal says it of a document that can only be commented on.
    const view = await open([posted, asked], [{ ...mine, doc_id: undefined, yours: false, role: "comment" }]);
    const row = (seq: number) => view.node.querySelector(`[data-event-id="${seq}"]`)!.textContent;
    expect(row(1)).toContain("Here's the plan.");
    expect(row(1)).not.toContain("For you");
    expect(row(2)).toContain("For you");
    expect(view.node.querySelector("button.mn_DocCard")).not.toBeNull();
});
