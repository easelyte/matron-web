/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { act, useState, useSyncExternalStore } from "react";
import { DocShareAskWindow } from "../deferred-ui";
import type { Feedback } from "../feedback";
import { forYouCount } from "../needs-you";
import { DocsSourceContext, type ChatDocs } from "../new/docs/context";
import DocsController from "../new/docs/controller";
import { DOC_GOOGLE_ASK } from "../new/docs/doc-asks";
import type { GoogleOp } from "../new/docs/google-api";
import { deletedTitle, start } from "../new/docs/google-cards";
import { leaveForGoogle, returnedDoc } from "../new/docs/google-return";
import { FeedbackHost } from "../new/chats/FeedbackHost";
import type { DocSummary } from "../new/docs/source";
import { ForYouMount } from "../new/for-you/ForYouMount";
import { ItemCard } from "../tracker/cards";
import { ItemDetail } from "../tracker/ItemDetail";
import { SHARE_DOC, type ClientState, type TrackerItem } from "../types";
import { googleJournal, type GoogleSample } from "../../../fixtures/design/google-share";
import { googleHarness, googleTestSetup, plain, type GoogleHarness } from "./docs-google-harness";

let h: GoogleHarness;
beforeEach(() => {
    googleTestSetup();
    h = googleHarness();
    jest.spyOn(h.client, "loadApprovalKeys").mockResolvedValue(undefined);
});
afterEach(async () => {
    await h.close();
    jest.restoreAllMocks();
    window.history.replaceState(null, "", "/");
});

const ask = {
    id: "it_ask",
    num: 7,
    kind: "question",
    state: "open",
    awaiting: "user",
    resolution: null,
    title: 'Share "Spring launch proposal" with maya@bloom.example as a Google Doc?',
    body: "Your assistant (Claude) asks you to share this document with `maya@bloom.example` as a Google Doc.",
    actions: [SHARE_DOC, "Decline"],
    labels: [],
    links: [],
    attachments: [],
    has_image: false,
    rank: 0,
    comment_count: 0,
    last_comment_at: null,
    created_at: 1,
    updated_at: 1,
    closed_at: null,
    created_by: "agent",
    mission_id: null,
    mission_num: null,
    origin_convo_id: "chat",
    origin_convo_title: "Bloom Bakery",
    origin_device_id: 1,
    supersedes: null,
    consent: DOC_GOOGLE_ASK,
    google_share_ask: { doc_id: "doc", account_id: "acct_1", email: "maya@bloom.example" },
} as unknown as TrackerItem;
const card = (id: string, title = "Spring launch proposal") => ({ id, doc_id: "doc", title, alert_revision: 1 });

function Screen() {
    const state = useSyncExternalStore(h.client.subscribe, h.client.getSnapshot);
    return (
        <>
            <ForYouMount client={h.client} state={state} />
            {state.docShareAsk && <DocShareAskWindow client={h.client} ask={state.docShareAsk} />}
        </>
    );
}
function Notices() {
    const [feedback, show] = useState<Feedback>();
    const state = useSyncExternalStore(h.client.subscribe, h.client.getSnapshot);
    return <FeedbackHost client={h.client} state={state} feedback={feedback} show={show} />;
}
const begin = () =>
    act(async () =>
        start(h.client, (update) => (h.client as unknown as { patch(s: Partial<ClientState>): void }).patch(update)),
    );
async function open(sample: Partial<GoogleSample>, inboxItems: TrackerItem[] = [], cards: object[] = []) {
    h.journal = googleJournal({
        docId: "doc",
        title: "Spring launch proposal",
        now: Date.now(),
        version: 4,
        ...sample,
    });
    h.journal.state.cards = cards;
    await h.patch({ inboxItems });
    await begin();
    await act(async () => h.root.render(<Screen />));
    await h.wait(30);
    await h.wait(30);
}
const row = (text: string) =>
    [...document.querySelectorAll("li")].find((entry) => entry.textContent?.includes(text)) as HTMLElement;

it("lists new feedback from every page, counts it, and opens the review", async () => {
    h.before = (method, path) => {
        if (path === "/docs/google-feedback-cards")
            return { status: 200, body: { cards: [card("one")], next_cursor: "a b" } };
        if (path === "/docs/google-feedback-cards?cursor=a%20b")
            return { status: 200, body: { cards: [{ ...card("two", "Menu"), doc_id: "menu" }], next_cursor: null } };
    };
    await open({ sent: 2, feedback: true });
    expect(row("New feedback on Spring launch proposal")).toBeDefined();
    expect(row("New feedback on Menu")).toBeDefined();
    expect(forYouCount(h.client.getSnapshot())).toBe(2);
    await h.click("New feedback on Spring launch proposal");
    await h.wait(30);
    expect(h.dialog()).toContain("Can the medium package include the window posters?");
});

it("shows a card's title as plain text on one line", async () => {
    await open({ sent: 2 }, [], [card("one", "<img src=x onerror=alert(1)>\n**Bold**\u202e")]);
    expect(document.querySelector("img")).toBeNull();
    expect(row("New feedback on").textContent).toContain("<img src=x onerror=alert(1)> **Bold**");
});

it("stops at a page that points back to itself", async () => {
    let reads = 0;
    h.before = (method, path) => {
        if (!path.startsWith("/docs/google-feedback-cards")) return;
        reads++;
        return { status: 200, body: { cards: [card("one")], next_cursor: "same" } };
    };
    await open({ sent: 2 });
    expect(reads).toBe(2);
    expect(forYouCount(h.client.getSnapshot())).toBe(1);
});

it("offers only the way out once the document is deleted, one Google Doc at a time", async () => {
    await open({ sent: 4 }, [], [card("one", deletedTitle)]);
    h.journal.state.deleted = true;
    const { file } = h.journal.state;
    h.journal.state.older = [{ ...file!, file_id: "g_0", copied_version: 2 }];
    h.journal.state.file = { ...file!, state: "stopped" };
    await h.click(deletedTitle);
    await h.wait(30);
    expect(h.dialog()).toContain("This draft was deleted. Stop sharing its Google Doc.");
    await h.click("Stop sharing");
    await h.finish();
    expect(h.sent("DELETE", /google$/)[0].body).toMatchObject({ file_id: "g_0" });
});

it("shows the agent's whole question, and who shares it, without saying the document or address twice", async () => {
    await open({}, [ask]);
    const question = row("as a Google Doc?");
    expect(question.textContent!.split("maya@bloom.example")).toHaveLength(2);
    expect(question.className).toContain("mn_FyRow_whole");
    expect(h.sent("GET", /history$/)).toHaveLength(0);
    expect(plain(question.textContent)).toContain("From Studio · Maya can comment");
    expect(question.textContent).toContain("Decline");
});

it("opens the Google side of Share for the question, filled in, without answering it", async () => {
    const post = jest.spyOn(h.client, "postTrackerComment");
    await open({}, [ask]);
    await h.click(SHARE_DOC);
    await h.wait(50);
    expect(post).not.toHaveBeenCalled();
    expect(h.dialog()).toContain("maya@bloom.example");
    await h.click("Create and share");
    expect(h.sent("POST", /google$/)[0].body).toMatchObject({
        account_id: "acct_1",
        people: [{ email: "maya@bloom.example", role: "commenter" }],
    });
});

const askEvent = {
    kind: "journal" as const,
    type: "item",
    sender: "journal",
    convo_id: "chat",
    seq: 1,
    ts: 1,
    payload: { ...ask, item_id: ask.id, action: "created", by: "agent", google_share_ask: undefined },
};
it.each([
    ["For you", true],
    ["its own page", true],
    ["its own page", false],
    ["the chat", true],
    ["the chat", false],
])("declines from %s with nothing beside the answer (in the inbox: %s)", async (surface, listed) => {
    const posted: unknown[] = [];
    (h.client as unknown as { api: object }).api = {
        postItemComment: async (_: number, body: object) => {
            posted.push(body);
            return { item: { ...ask, state: "closed" }, comment: null };
        },
    };
    await open({}, listed ? [ask] : []);
    if (surface !== "For you")
        await act(async () =>
            h.root.render(
                surface === "the chat" ? (
                    <ItemCard client={h.client} event={askEvent as never} />
                ) : (
                    <ItemDetail client={h.client} item={ask} comments={[]} onBack={() => undefined} />
                ),
            ),
        );
    await h.click("Decline");
    await h.wait(20);
    expect(posted).toEqual([{ action: "Decline" }]);
});

it("shows nothing about Google when the journal stops offering it", async () => {
    await open({ sent: 2 }, [ask], [card("one")]);
    expect(row("New feedback on")).toBeDefined();
    await h.patch({ googleDocsEnabled: false });
    await h.wait(20);
    expect(row("New feedback on")).toBeUndefined();
    expect(row("as a Google Doc?")).toBeUndefined();
    expect(forYouCount({ ...h.client.getSnapshot(), inboxItems: [] })).toBe(0);
});

it("keeps the cards when a later read fails, and follows a live change", async () => {
    await open({ sent: 2 }, [], [card("one")]);
    h.before = () => {
        throw new TypeError("Failed to fetch");
    };
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 2 });
    await h.wait(20);
    expect(row("New feedback on")).toBeDefined();
    h.before = undefined;
    h.journal.state.cards = [];
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 3 });
    await h.wait(20);
    expect(row("New feedback on")).toBeUndefined();
});

describe("a read that is out when it no longer matters", () => {
    it.each([
        ["Google sharing goes off", [{ googleDocsEnabled: false }]],
        ["the account changes", [{ session: undefined }]],
        ["it goes off and on again", [{ googleDocsEnabled: false }, { googleDocsEnabled: true }]],
    ])("stops when %s", async (_, changes: Partial<ClientState>[]) => {
        await open({}, [ask]);
        const reads: AbortSignal[] = [];
        let answer: (page: { status: number; body: unknown }) => void = () => undefined;
        const paths: string[] = [];
        h.before = (method, path, { signal }) => {
            paths.push(path);
            reads.push(signal!);
            return new Promise((resolve) => (answer = resolve));
        };
        await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 2 });
        expect(paths).toEqual(["/docs/google-feedback-cards"]);
        for (const change of changes) await h.patch(change);
        expect(reads[0].aborted).toBe(true);
        // Its answer was already here, with more to ask for.
        await act(async () => answer({ status: 200, body: { cards: [card("one")], next_cursor: "more" } }));
        await h.wait(20);
        expect(paths).toHaveLength(1);
        expect(h.client.getSnapshot().googleForYou?.cards ?? []).toEqual([]);
    });
});

it("comes back from signing in to the chat it left, and to nothing on an ordinary visit", async () => {
    const select = jest.spyOn(h.client, "selectConversation").mockResolvedValue(undefined);
    await open({ sent: 2 });
    expect(select).not.toHaveBeenCalled();
    await h.close();

    h = googleHarness();
    const again = jest.spyOn(h.client, "selectConversation").mockResolvedValue(undefined);
    leaveForGoogle("https://accounts.google.com/o", "doc", "op_1", "chat");
    window.history.replaceState(null, "", "/?google_return=1");
    await open({ sent: 2 });
    expect(again).toHaveBeenCalledWith("chat", {
        documentTarget: { chat: "chat", doc: "doc", done: expect.any(Function) },
    });
    expect(window.location.search).toBe("");
    expect(returnedDoc()).toMatchObject({ doc: "doc", op: "op_1" });
});

describe("back from Google with nothing to open", () => {
    const connected = "Google is connected. Open the document to share it.";
    const unsure = "Couldn’t confirm the Google sign-in. Open the document to check.";
    /** A company account is connected all along; `ended` is how this sign-in went. */
    const back = async (inbox: TrackerItem[] = [], ended: Partial<GoogleOp> | null = { state: "succeeded" }) => {
        window.history.replaceState(null, "", "/app/?google_return=1");
        h.before = (_, path) =>
            path !== "/google/ops/op_1"
                ? undefined
                : ended
                  ? { status: 200, body: { op: { op_id: "op_1", kind: "connect_account", ...ended } } }
                  : { status: 404, body: { error: "not_found" } };
        await open({ sent: 2 }, inbox);
        expect(window.location.pathname + window.location.search).toBe("/app/");
    };
    const notice = async () => {
        await act(async () => h.root.render(<Notices />));
        return h.text();
    };
    const still = () => undefined;
    const host = { current: null };
    /** The chat that is opened, over the documents it has. */
    function Chat({ docs }: { docs: string[] }) {
        const source = {
            listDocs: () => documents,
            getVersion: async () => undefined,
            subscribe: () => () => undefined,
            remove: async () => undefined,
            retry: () => undefined,
        };
        const [value] = useState({ source, enabled: true });
        const [documents] = useState(() => docs.map((id) => ({ id, title: id, version: 2 }) as DocSummary));
        const [published, publish] = useState<ChatDocs>();
        return (
            <DocsSourceContext.Provider value={value}>
                <DocsController
                    client={h.client}
                    conversationId="chat"
                    account={h.account}
                    streamAgentName={() => "Claude"}
                    closeNeighbours={still}
                    neighboursOpen={false}
                    host={host}
                    publish={publish}
                />
                <output>{published?.selected?.id}</output>
            </DocsSourceContext.Provider>
        );
    }
    const leave = (chat: string | null) => leaveForGoogle("https://accounts.google.com/o", "doc", "op_1", chat);
    beforeEach(() => {
        Object.assign(h.client, { database: { events: async () => [], outbox: async () => [] } });
        jest.spyOn(h.client, "selectConversation");
        jest.spyOn(h.client, "loadOlderHistory").mockResolvedValue(undefined);
    });

    it("says nothing for sure when this tab no longer knows which sign-in it was", async () => {
        await back();
        expect(h.client.selectConversation).not.toHaveBeenCalled();
        expect(await notice()).toContain(unsure);
    });

    it.each([
        ["was turned down", { state: "failed" }],
        ["ended with no known outcome", { state: "partial" }],
        ["isn't known any more", null],
    ] as const)("doesn't say so after a sign-in that %s, though another account is connected", async (_, ended) => {
        leave("gone");
        await back([], ended);
        const text = await notice();
        expect(text).toContain(unsure);
        expect(text).not.toContain("is connected");
    });

    it.each([
        ["the document", ["other"], "", connected],
        ["any document", [], "", connected],
        ["nothing missing", ["other", "doc"], "doc", undefined],
    ])("says so in a chat without %s", async (_, docs, selected, words) => {
        leave("chat");
        await back();
        await act(async () => h.root.render(<Chat docs={docs} />));
        await h.wait(20);
        expect(document.querySelector("output")!.textContent).toBe(selected);
        const text = await notice();
        if (words) expect(text).toContain(words);
        else expect(text).not.toContain("connected");
    });

    it("waits for a sign-in that is still being finished", async () => {
        leave("gone");
        const op: Partial<GoogleOp> = { state: "claimed" };
        await back([], op);
        expect(await notice()).not.toContain("Google sign-in");
        op.state = "succeeded";
        await h.wait(1000);
        expect(h.text()).toContain(connected);
    });

    it("says so when the chat itself is gone", async () => {
        leave("gone");
        await back();
        expect(await notice()).toContain(connected);
    });

    it("says so when the question is gone, and opens it when it is there", async () => {
        leave(null);
        await back([{ ...ask, google_share_ask: { ...ask.google_share_ask!, doc_id: "other" } }]);
        await h.patch({ connection: "online" });
        await h.wait(20);
        expect(h.client.getSnapshot().docShareAsk).toBeUndefined();
        expect(await notice()).toContain(connected);
        await h.close();
        sessionStorage.clear();

        h = googleHarness();
        const review = jest.spyOn(h.client, "reviewDocShare");
        leave(null);
        await back([ask]);
        await h.patch({ connection: "online" });
        await h.wait(20);
        expect(review).toHaveBeenCalledTimes(1);
        expect(h.client.getSnapshot().docShareAsk).toMatchObject({ doc_id: "doc" });
        expect(await notice()).not.toContain("connected");
    });
});

describe("the account a question names", () => {
    async function openAsk(accounts: (journal: GoogleHarness["journal"]) => void) {
        await open({}, [ask]);
        accounts(h.journal);
        await h.click(SHARE_DOC);
        await h.wait(50);
    }

    it("is the only one offered", async () => {
        await openAsk(({ state }) => state.accounts.push({ ...state.accounts[0], id: "acct_2", company: "Atelier" }));
        await h.click("From Studio, hello@studio.example");
        expect(h.text()).not.toContain("Atelier");
        expect(h.text()).not.toContain("Connect another account");
    });

    it.each(["gone", "disconnected"])("is asked for again when it is %s, and no other takes its place", async (how) => {
        await openAsk(({ state }) => {
            const other = { ...state.accounts[0], id: "acct_2", company: "Atelier" };
            state.accounts =
                how === "gone" ? [other] : [{ ...state.accounts[0], state: "disconnected" as never }, other];
        });
        expect(h.dialog()).toContain("The Google account this question is for isn’t connected any more.");
        expect(h.button("Create and share")).toBeUndefined();
        await h.click("Connect Google");
        expect(h.sent("POST", /connect$/)).toHaveLength(1);
    });
});

it("is off, and asks for nothing, unless the journal offers it", async () => {
    h.journal = googleJournal({ docId: "doc", title: "Spring launch proposal", now: Date.now(), version: 4 });
    h.journal.state.cards = [card("c1")];
    const google = () => h.journal.state.log.filter(({ path }) => /google/.test(path));
    const ready = async (features: object) => {
        const internal = h.client as unknown as { handleReady(hello: object): Promise<void> };
        await act(async () => internal.handleReady({ kind: "control", op: "hello_ok", features }));
        await h.wait(50);
    };
    await h.patch({ googleDocsEnabled: false });
    await ready({ docs: true, docs_share_v1: true });
    expect(h.client.getSnapshot().googleDocsEnabled).toBe(false);
    expect(google()).toHaveLength(0);
    await ready({ docs: true, google_docs_share_v1: true });
    expect(h.client.getSnapshot().googleDocsEnabled).toBe(true);
    expect(google().length).toBeGreaterThan(0);
    await ready({ docs: true });
    expect(h.client.getSnapshot().googleDocsEnabled).toBe(false);
});
