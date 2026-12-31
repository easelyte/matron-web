/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * A people chat where the reader's own agent is a session (`&peopleChat=session-…`): two people
 * change one document, each through their own agent (`doc`), or make a price list and ask the
 * other's agent for more (`price`). These are Sam's side; `doc-priya` and `price-priya` are the same
 * moment on Priya's. In `woken` the agent asks before its first step, right after its session was
 * started again; in `refused` one of its steps was refused; in `ended` the chat is over. `price-more` has three requests in a row. `far` sends files to someone on
 * another server. `parts` is the work of ./harmony, for the comparison with a normal chat.
 */

import type { MatronJournalClient } from "../../src/journal/client";
import type { ClientState, Conversation, JournalEvent, PeopleChatSession } from "../../src/journal/types";
import { CHATS_DEMO_NOW } from "./chats-demo";
import { HARMONY_WORK } from "./harmony";
import { peopleChatFixture } from "./people-chat";

const MINUTE = 60_000;
const WORK = "session-chat";
type Payload = JournalEvent["payload"];

/** Answers the chat's own routes from `answers`, by path and method. */
function serve(chat: string, answers: Record<string, unknown>): void {
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        const prefix = `/people-chats/${chat}`;
        const method = init?.method ?? "GET";
        const elsewhere = answers[`${method} ${url.pathname}`];
        if (!elsewhere && !url.pathname.startsWith(prefix)) return fetch(input, init);
        const route = elsewhere ? `${method} ${url.pathname}` : `${method} ${url.pathname.slice(prefix.length)}`;
        document.documentElement.dataset.peopleRequest = route;
        const body = answers[route];
        return new Response(JSON.stringify(body ?? { error: "not_found" }), {
            status: body ? 200 : 404,
            headers: { "Content-Type": "application/json" },
        });
    };
}

/** One page that says what it is, for the picture of a file. */
function pricePage(): string {
    const words = "BT /F 28 Tf 40 330 Td (Price list) Tj ET";
    const objects = [
        "<</Type/Catalog/Pages 2 0 R>>",
        "<</Type/Pages/Kids[3 0 R]/Count 1>>",
        "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>",
        `<</Length ${words.length}>>stream\n${words}\nendstream`,
        "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ].map((object, index) => `${index + 1} 0 obj${object}endobj\n`);
    const file = `%PDF-1.4\n${objects.join("")}trailer<</Root 1 0 R/Size 6>>\n%%EOF`;
    return URL.createObjectURL(new Blob([file], { type: "application/pdf" }));
}

export function peopleSessionFixture(client: MatronJournalClient, state: ClientState, variant: string): void {
    const priya = variant.endsWith("-priya");
    const scene = variant.replace("session-", "").replace("-priya", "");
    peopleChatFixture(state, priya ? "to-priya" : "to-sam", false);
    const row = state.conversations[0];
    const chat = row.people_chat!;
    const id = row.id;
    const [me, peer] = priya ? ["Priya", "Sam"] : ["Sam", "Priya"];
    const session: PeopleChatSession = { convo_id: WORK, state: "ready", kind: priya ? "codex" : "claude" };
    chat.agents[0] = { ...chat.agents[0], name: priya ? "Codex" : "Claude", session };
    state.features = { ...state.features, people_chat_session: 1 };
    // The agent can't be reached from the chat, and the document can only be commented on.
    const away = scene === "away";
    if (away) session.state = "unavailable";
    state.docsShareEnabled = true;
    state.docsEditEnabled = true;

    // As in the drawing: the talk began at 2:02 PM.
    const start = new Date(CHATS_DEMO_NOW);
    start.setHours(14, 2, 0, 0);
    const at = (minute: number): number => start.getTime() + (minute - 2) * MINUTE;
    const chatEvents: JournalEvent[] = [];
    const workEvents: JournalEvent[] = [];
    let seq = 0;
    const say = (minute: number, sender: string, body: string, payload: Payload = {}): number => {
        chatEvents.push({
            convo_id: id,
            seq: ++seq,
            ts: at(minute),
            type: "text",
            sender,
            payload: { body, ...payload },
        });
        return seq;
    };
    const work = (minute: number, type: string, payload: Payload): void => {
        workEvents.push({ convo_id: WORK, seq: ++seq, ts: at(minute), type, sender: "agent:session", payload });
    };
    const step = (minute: number, words: string, command: string): void => {
        work(minute, "text", { body: words });
        work(minute, "tool_output", { command, exit_code: 0, output: "" });
    };
    const folded = { via: "user", to: "own", notice: { kind: "chat.own_agent", weight: "fold" } };
    const theirs = { via: "agent", agent: { ref: "r:pa_peer" } };
    const mine = { agent_ref: "pa_local", to: "own" };
    const doc = (version: number, by: string): Payload => ({
        silent: true,
        notice: { kind: "chat.doc", weight: "fold" },
        doc: { id: "cd_plan", version, by },
    });
    const plan = {
        id: "cd_plan",
        share_id: "sh_plan",
        ...(priya ? {} : { doc_id: "doc_plan" }),
        yours: !priya,
        state: "open",
        role: away ? "comment" : "edit",
        title: "Launch plan",
        version: 3,
        updated_at: at(16),
        last_by: priya ? "peer_agent" : "my_agent",
    };
    const documents: object[] = [];

    if (scene === "doc" || away) {
        documents.push(plan);
        const words = "Here's the plan. Change anything you like.";
        if (priya) {
            say(2, "person:Sam", "Write a launch plan for us", folded);
            say(4, "person:Sam", words, { ...theirs, to: "own", docs: [{ id: "cd_plan" }] });
            say(11, "user:Priya", "add our prices to it", { to: "own" });
            say(12, "agent:chat", "Your prices are in, under Packages.", mine);
            say(16, "journal", "Sam changed a document.", doc(3, "peer_agent"));
        } else {
            say(2, "user:Sam", "Write a launch plan for us", { to: "own" });
            step(3, "Read your notes.", "cat notes.md");
            step(3, "Wrote the plan.", "matron docs create");
            say(4, "agent:chat", words, { ...mine, docs: [{ id: "cd_plan" }] });
            say(12, "journal", "Priya changed a document.", doc(2, "peer_agent"));
            say(15, "user:Sam", "make the intro shorter", { to: "own" });
            if (away)
                say(15, "journal", "Claude couldn't answer. It may be offline.", {
                    ask_seq: seq,
                    notice: "chat.timeout",
                });
            else say(16, "agent:chat", "Done, it's two lines now.", mine);
        }
    }

    if (scene.startsWith("price")) {
        const list = { blob_ref: "price-list", name: "price-list.pdf", mime: "application/pdf", size: 210_000 };
        const answer = "Here is the price list: 24 products, prices in euros.";
        const more = "Looks good! Can your agent add photos and send it again?";
        if (priya) {
            say(2, "person:Sam", "Make a PDF of prices.xlsx", folded);
            say(4, "person:Sam", answer, { ...theirs, to: "own", files: [{ id: "cf_1", ...list }] });
            say(8, "user:Priya", more, { to: "peer" });
        } else {
            say(2, "user:Sam", "Make a PDF of prices.xlsx", { to: "own" });
            step(3, "Read prices.xlsx.", "read prices.xlsx");
            step(3, "Made the PDF.", "make price-list.pdf");
            step(3, "Checked the pages.", "check price-list.pdf");
            say(4, "agent:chat", answer, { ...mine, files: [{ id: "cf_1", ...list }] });
            const theirWords = { via: "user", to: "peer" };
            const asks = [say(8, "person:Priya", more, theirWords)];
            if (scene === "price-more") {
                asks.push(say(9, "person:Priya", "Your agent can use the ones from May.", theirWords));
                asks.push(say(9, "person:Priya", "And ask Sam's agent for the logo.", theirWords));
            }
            chat.asks = asks.map((asked) => ({ seq: asked }));
        }
    }

    const other = chat.people.find((person) => !person.me)!;
    // Files reach only somebody on the same server.
    other.address = scene === "far" ? `${other.name.toLowerCase()}@matron.example` : undefined;
    if (scene === "far") {
        const file = { blob_ref: "price-list", name: "price-list.pdf", mime: "application/pdf", size: 210_000 };
        if (priya) {
            const line = "price-list.pdf is ready. Your Matron can't open files here yet.";
            say(4, "person:Sam", `Here are our prices.\n${line}`, { via: "user", to: "peer" });
        } else {
            say(4, "user:Sam", "Here are our prices.", { to: "peer", files: [{ id: "cf_1", ...file }] });
            state.composerAttachments = {
                [id]: [{ id: "tray", file: new File(["costs"], "costs.csv", { type: "text/csv" }), state: "staged" }],
            };
        }
    }

    if (scene === "woken") {
        const line = { kind: "resume", summary: "Session resumed" };
        const options = [
            { label: "Allow", value: "perm:1:allow" },
            { label: "Deny", value: "perm:1:deny" },
        ];
        say(2, `user:${me}`, "put last year's budget in the plan", { to: "own" });
        work(3, "text", { body: "⏳ Session was idle — auto-resuming it now…", notice: line });
        work(3, "prompt", {
            question: `${chat.agents[0].name} used private files for this. Change “Launch plan”? ${peer} can see it.`,
            options,
        });
    }

    if (scene === "refused") {
        documents.push(plan);
        say(2, "user:Sam", "Write a launch plan for us", { to: "own" });
        work(3, "tool_output", { command: "cat notes.md", exit_code: 1, denied: true, output: "" });
        work(3, "text", { body: "📄", step: { tool: "mcp__ask-user__docs_create", description: "Launch plan" } });
        say(4, "agent:chat", "Here's the plan. I couldn't read your notes.", { ...mine, docs: [{ id: "cd_plan" }] });
        say(6, "user:Sam", "check the numbers", { to: "own" });
        work(7, "tool_output", { command: "cat prices.md", exit_code: 0, output: "" });
        work(7, "tool_output", { command: "cat costs.md", exit_code: 1, output: "" });
        say(8, "agent:chat", "I could not find the costs.", mine);
    }

    if (scene === "ended") {
        // The journal lists no agents and no titles any more.
        chat.state = "ended";
        chat.agents = [];
        documents.push({ id: "cd_plan", share_id: "sh_plan", yours: false, state: "ended" });
        say(4, "person:Sam", "Here's the plan. Change anything you like.", { ...theirs, docs: [{ id: "cd_plan" }] });
        say(11, "user:Priya", "add our prices to it", { to: "own" });
        work(12, "text", {
            body: "📄",
            step: { tool: "mcp__ask-user__docs_shared_edit", description: "Launch plan" },
        });
        say(12, "agent:chat", "Your prices are in, under Packages.", mine);
        say(20, "journal", "Sam ended the chat.", { notice: "chat.ended" });
    }

    if (scene === "parts") {
        const { ask, steps, answer, file, thanks, mine: own, more, stopped } = HARMONY_WORK;
        say(2, "user:Sam", ask, { to: "own" });
        for (const [words, command] of steps) step(3, words, command);
        say(4, "agent:chat", answer, { ...mine, files: [{ id: "cf_1", ...file }] });
        say(5, "user:Sam", thanks, { to: "own", files: [{ id: "cf_2", ...own }] });
        say(6, "user:Sam", more, { to: "own" });
        work(7, "tool_output", stopped);
    }

    state.events = chatEvents;
    row.snippet = String(chatEvents.at(-1)?.payload.body ?? "");
    row.last_ts = chatEvents.at(-1)?.ts;
    const hidden: Conversation = {
        ...row,
        id: WORK,
        title: `Chat with ${peer}`,
        chat_kind: undefined,
        people_chat: undefined,
        people_chat_session: chat.id,
        session_state: scene === "woken" ? "waiting" : "done",
        agent_kind: session.kind,
        last_seq: seq,
    };
    client.peopleSessions = () => [hidden];
    client.conversationEvents = async (convo) => (convo === WORK ? workEvents : []);
    client.mediaUrl = async () => pricePage();
    const text = {
        title: plan.title,
        markdown:
            "# Launch plan\n\nWe open on Monday 15 June, with one page and one price list.\n\n## Packages\n\n- Small, €19\n- Large, €49\n\n## Before we open\n\n1. Check every photo\n2. Send the price list",
        version: plan.version,
        updated_at: plan.updated_at,
        threads: [],
    };
    const received = {
        ...text,
        share_id: plan.share_id,
        revision: 1,
        owner_label: peer,
        role: plan.role,
        last_by: "owner_agent",
        ...(away ? {} : { editable: true, base: "v3" }),
    };
    const share = { share_id: plan.share_id, contact_id: "ct_1", revision: 1, recipient_label: peer, role: plan.role };
    serve(chat.id, {
        "GET /docs/shared-with-me/sh_plan": received,
        "GET /docs/doc_plan/sharing": { ...text, share, thread_share_id: "sh_plan", revision: 1, archives: [] },
        "GET /docs": { docs: documents, incomplete: false },
        "GET /docs/choices": {
            docs: [
                { doc_id: "doc_plan", title: "Launch plan", version: 3, updated_at: at(16) },
                { doc_id: "doc_budget", title: "Budget", version: 1, updated_at: at(1), shared_with: "Alex" },
            ],
        },
    });
    document.title = `${me} and ${peer}`;
}
