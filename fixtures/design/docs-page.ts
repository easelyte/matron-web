/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MatronJournalClient } from "../../src/journal/client";
import type { OwnDocument } from "../../src/journal/new/docs/page/model";
import type { Received, ShareCard, SharedSummary } from "../../src/journal/new/docs/share-api";
import type { ClientState, Conversation, Session, TrackerItem } from "../../src/journal/types";

/*
 * The Docs page's sample account. `?view=docs|for-you` picks the page; `?docs-empty=1` has no
 * documents at all, `?docs-flag=off` is a journal that can't list them, and `?docs-share=off` one
 * where nothing can be shared. Documents can be edited: `fixture-doc-save` saves one as somebody
 * else, `fixture-doc-request` and `fixture-doc-kept` tell what was asked for and every text a
 * document can go back to.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CARD = "it_doc_shared";

const launchPlan = `# Launch plan

We open the summer menu on Monday 22 June. This page has what is decided and what is left.

## Before we open

- [x] Agree the menu with the kitchen
- [x] Book the photographer
- [ ] Send the invitations

## Who does what

| What | Who | By |
| --- | --- | --- |
| Photos | Priya | Friday 12 June |
| Invitations | Sam | Monday 15 June |
| Posters | Priya | Thursday 18 June |

## On the day

Doors open at 8. Sam welcomes people, Priya looks after the photo wall.

> Keep it small: one menu, one photo wall.`;

const openingDay = `# Opening day

Monday 22 June. Doors open at 8, the kitchen starts at 6.

## Before the doors open

- [x] Print the summer menu
- [ ] Hang the photo wall
- [ ] Put the posters in the window

## Who is where

| When | Sam | Priya |
| --- | --- | --- |
| 6:00 | Kitchen | Photo wall |
| 8:00 | Door | Photos |
| 10:00 | Counter | Posters |

## If it rains

The tables move inside and the photo wall goes beside the counter.`;

export function docsPageState(client: MatronJournalClient, account: Session, view: string): Partial<ClientState> {
    const params = new URLSearchParams(location.search);
    const now = Date.now();
    const none = params.has("docs-empty");
    const launch = { num: 2, title: "Café launch" };
    const own: OwnDocument[] = [
        {
            doc_id: "opening-day",
            title: "Opening day",
            updated_at: now - 40 * MINUTE,
            by_name: "Sam",
            mission: { num: 4, title: "Summer menu" },
            project: launch,
            convo_id: "chat-launch",
            share: { recipient_label: "Sam", role: "edit" },
            google: true,
            comments: 1,
        },
        {
            doc_id: "menu-wording",
            title: "Menu wording",
            updated_at: now - 2 * HOUR,
            by_name: "Claude",
            mission: { num: 4, title: "Summer menu" },
            project: launch,
            convo_id: "chat-menu",
        },
        {
            doc_id: "invitations",
            title: "Invitations",
            updated_at: now - 3 * HOUR,
            by_name: "You",
            mission: { num: 5, title: "Opening day guest list, seating and name cards" },
            project: launch,
            convo_id: "chat-guests",
            share: { recipient_label: "Priya", role: "comment" },
            google: true,
            google_people: ["Priya"],
        },
        {
            doc_id: "supplier-list",
            title: "Supplier list",
            updated_at: now - DAY,
            by_name: "Claude",
            project: launch,
            convo_id: "chat-kitchen",
        },
        { doc_id: "budget", title: "Budget", updated_at: now - 3 * DAY, by_name: "You", convo_id: "chat-kitchen" },
        {
            doc_id: "shopping-list",
            title: "Shopping list",
            updated_at: now - 5 * DAY,
            by_name: "Claude",
            mission: { num: 6, title: "Kitchen set-up" },
            project: launch,
            convo_id: "chat-kitchen",
        },
        {
            doc_id: "staff-rota",
            title: "Staff rota for the first four weeks, with holidays",
            updated_at: now - 9 * DAY,
            by_name: "Maya",
            project: { num: 3, title: "Team" },
            convo_id: "chat-rota",
            share: { recipient_label: "Maya", role: "edit" },
        },
    ];
    const bin = [
        { doc_id: "old-menu", title: "Spring menu", deleted_at: now - 2 * DAY },
        { doc_id: "playlist", title: "Songs for the evening", deleted_at: now - 6 * DAY },
        { doc_id: "paint", title: "Paint colours", deleted_at: now - 19 * DAY },
    ];
    const received = (
        share_id: string,
        title: string,
        owner_label: string,
        age: number,
        last_by: SharedSummary["last_by"],
    ): SharedSummary => ({
        share_id,
        title,
        owner_label,
        last_by,
        updated_at: now - age,
        version: 3,
        revision: 1,
        role: "edit",
    });
    const shares = [
        received("launch-plan", "Launch plan", "Priya", 12 * MINUTE, "owner"),
        received("poster-text", "Poster text", "Sam", 5 * HOUR, "owner_agent"),
        received("photo-day", "Photo day", "Priya", 2 * DAY, "owner"),
    ];
    const text = (title: string): string =>
        title === "Launch plan" ? launchPlan : title === "Opening day" ? openingDay : `# ${title}\n\nNothing here yet.`;

    // Saves of one sitting (`sitting`) are one version, as in the journal.
    type Text = { title: string; markdown: string; sitting?: string; version: number; updated_at: number };
    const heads = new Map<string, Text>();
    const kept = new Map<string, string[]>();
    const head = (id: string, title: string, updated_at: number, version: number): Text => {
        const now = heads.get(id) ?? { title, markdown: id === "new" ? "" : text(title), version, updated_at };
        heads.set(id, now);
        return now;
    };
    const save = (id: string, before: Text, next: Pick<Text, "title" | "markdown" | "sitting">): Text => {
        const texts = kept.get(id) ?? [];
        if (!next.sitting || next.sitting !== before.sitting) texts.push(before.markdown);
        kept.set(id, texts);
        const after = { ...next, version: before.version + 1, updated_at: Date.now() };
        heads.set(id, after);
        window.dispatchEvent(
            new CustomEvent("fixture-doc-kept", { detail: { id, texts: [...texts, after.markdown] } }),
        );
        return after;
    };
    const frame = (next: object): void =>
        void (client as unknown as { handleFrame: (next: object) => Promise<void> }).handleFrame(next);
    const tell = (id: string): void =>
        shares.some((share) => share.share_id === id)
            ? frame({ kind: "docs_share", op: "changed", share_id: id, revision: heads.get(id)!.version })
            : frame({ kind: "docs", op: "changed", doc_id: id });
    window.addEventListener("fixture-doc-save", (event) => {
        const { id, from, to, title, sitting } = (event as CustomEvent<Record<string, string>>).detail;
        const before = heads.get(id)!;
        save(id, before, {
            title: title ?? before.title,
            markdown: from ? before.markdown.replace(from, to) : before.markdown,
            sitting,
        });
        tell(id);
    });

    const item = (id: string, num: number, age: number, rest: Partial<TrackerItem>): TrackerItem =>
        ({
            id,
            num,
            kind: "question",
            state: "open",
            awaiting: "user",
            body: "",
            created_at: now - age,
            updated_at: now - age,
            comment_count: 0,
            labels: [],
            ...rest,
        }) as unknown as TrackerItem;
    let seen = false;
    const inbox = (): TrackerItem[] => [
        ...(seen
            ? []
            : [item(CARD, 3, 12 * MINUTE, { kind: "notice", title: "Document shared", consent: "doc_share" })]),
        item("it_photos", 2, 50 * MINUTE, {
            title: "Which photo goes on the poster?",
            body: "The summer menu poster needs one photo by Thursday.",
            actions: ["The long table", "The garden"],
        } as Partial<TrackerItem>),
        item("it_invites", 1, 3 * HOUR, {
            title: "Send the invitations on Friday?",
            body: "The list has everyone from last year.",
            actions: ["Send", "Wait"],
        } as Partial<TrackerItem>),
    ];
    const card: ShareCard = {
        id: CARD,
        share_id: "launch-plan",
        kind: "shared",
        role: "edit",
        title: "Priya shared “Launch plan” with you",
        alert_revision: 1,
        unread: true,
    };
    const patch = (next: Partial<ClientState>): void =>
        (client as unknown as { patch: (state: Partial<ClientState>) => void }).patch(next);
    client.loadInbox = async () => patch({ inboxItems: inbox() });
    client.openTrackerView = (next) =>
        patch({ trackerView: { open: true, view: next?.view, ...(next?.doc && { selectedDoc: next.doc }) } });
    client.selectConversation = async (id) => {
        document.documentElement.dataset.openedChat = id;
    };
    client.listContacts = async () => [];

    const fetch = window.fetch.bind(window);
    const json = (body: unknown, status = 200): Response => Response.json(body, { status });
    window.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        if (url.origin !== account.serverUrl) return fetch(input, init);
        const [, root, first, second, third] = url.pathname.split("/");
        if (root !== "docs") return json({});
        const method = init?.method ?? "GET";
        const sent = typeof init?.body === "string" ? JSON.parse(init.body) : {};
        window.dispatchEvent(
            new CustomEvent("fixture-doc-request", { detail: { method, path: url.pathname, body: sent } }),
        );
        if (!first && init?.method === "POST") {
            own.unshift({ doc_id: "new", title: "Untitled", updated_at: Date.now(), by_name: "You", convo_id: null });
            return json({ doc: { id: "new", title: "Untitled", version: 1 } }, 201);
        }
        if (!first) return json({ docs: none ? [] : own, next_cursor: null });
        if (first === "deleted") {
            if (second) bin.splice(0, bin.length, ...bin.filter((doc) => doc.doc_id !== second));
            return json({ docs: bin });
        }
        if (first === "share-cards") {
            if (init?.method === "PATCH") {
                seen = true;
                return new Response(null, { status: 204 });
            }
            return second ? json(card) : json({ cards: seen ? [] : [card], next_cursor: null });
        }
        if (first === "shared-with-me") {
            if (!second) return json({ shares: none ? [] : shares, next_cursor: null });
            const share = shares.find((entry) => entry.share_id === second);
            if (!share) return json({ error: "not_found" }, 404);
            const now = head(second, share.title, share.updated_at, share.version);
            if (method === "PUT") {
                if (sent.base !== `shown-${now.version}`) return json({ error: "stale_version" }, 409);
                const { version } = save(second, now, { ...sent, title: now.title });
                Object.assign(share, { version, revision: version, last_by: "you", updated_at: Date.now() });
                return json({ version, revision: version });
            }
            const { sitting: _, ...shown } = now;
            const full: Received = {
                ...share,
                ...shown,
                threads: [],
                editable: true,
                base: `shown-${now.version}`,
                joins_saves: true,
            };
            return json(full);
        }
        const doc = own.find((entry) => entry.doc_id === first);
        if (!doc) return json({ error: "not_found" }, 404);
        const current = head(first, doc.title, doc.updated_at, 4);
        if (method === "PUT") {
            if (sent.base_version !== current.version) return json({ error: "stale_version" }, 409);
            const { sitting: _, ...saved } = save(first, current, { title: current.title, ...sent });
            Object.assign(doc, { title: saved.title, updated_at: saved.updated_at, by_name: "You" });
            return json({ doc: { id: first, ...saved } });
        }
        const { sitting: _, markdown, ...version } = current;
        if (second === "sharing")
            return json({
                ...version,
                markdown,
                share: doc.share
                    ? { ...doc.share, share_id: `share-${doc.doc_id}`, contact_id: "ct_1", revision: 1 }
                    : null,
                thread_share_id: doc.share ? `share-${doc.doc_id}` : null,
                revision: doc.share ? 1 : null,
                threads: doc.comments
                    ? [
                          {
                              id: "thread-wall",
                              state: "open",
                              author: "recipient",
                              anchor: { quote: "Hang the photo wall", occurrence: 1, occurrences: 1 },
                              comments: [
                                  {
                                      id: "comment-wall",
                                      author: "recipient",
                                      mine: false,
                                      text: "I can do this on Sunday.",
                                      created_at: now - HOUR,
                                  },
                              ],
                          },
                      ]
                    : [],
                archives: [],
            });
        if (second === "versions" && third) return json({ ...version, by_name: doc.by_name, markdown, private: false });
        return json({ ...version, markdown });
    };
    const on = params.get("docs-flag") !== "off";
    return {
        docsEnabled: true,
        docsShareEnabled: params.get("docs-share") !== "off",
        docsEditEnabled: true,
        // The chat the reader's own documents came from; its agent is the one a document's page asks.
        conversations: Object.entries({
            "chat-launch": "Opening plans",
            "chat-menu": "Words for the menu",
            "chat-guests": "Guest list",
            "chat-kitchen": "Kitchen orders",
            "chat-rota": "Who works when",
        }).map(([id, title]): Conversation => ({
            id,
            title,
            session_state: "waiting",
            last_seq: 0,
            unread_count: 0,
            snippet: "",
            created_at: now,
            read_up_to_seq: 0,
            agent_kind: "claude",
        })),
        features: { docs_join_saves: true, ...(on && { docs_list_v1: true }) } as ClientState["features"],
        inboxItems: inbox(),
        trackerView: { open: true, view: view === "for-you" ? "inbox" : "docs" },
    };
}
