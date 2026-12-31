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
 * where nothing can be shared.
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
    const own: OwnDocument[] = [
        {
            doc_id: "opening-day",
            title: "Opening day",
            updated_at: now - 40 * MINUTE,
            by_name: "Sam",
            mission: { num: 4, title: "Summer menu" },
            project: { num: 2, title: "Launch" },
            convo_id: "chat-launch",
            share: { recipient_label: "Sam", role: "edit" },
        },
        {
            doc_id: "menu-wording",
            title: "Menu wording",
            updated_at: now - 2 * HOUR,
            by_name: "Claude",
            mission: { num: 4, title: "Summer menu" },
            convo_id: "chat-launch",
        },
        {
            doc_id: "invitations",
            title: "Invitations",
            updated_at: now - 3 * HOUR,
            by_name: "You",
            mission: { num: 5, title: "Opening day guest list, seating and name cards" },
            convo_id: "chat-launch",
            share: { recipient_label: "Priya", role: "comment" },
        },
        {
            doc_id: "supplier-list",
            title: "Supplier list",
            updated_at: now - DAY,
            by_name: "Claude",
            project: { num: 2, title: "Launch" },
            convo_id: "chat-launch",
        },
        { doc_id: "budget", title: "Budget", updated_at: now - 3 * DAY, by_name: "You", convo_id: "chat-launch" },
        {
            doc_id: "shopping-list",
            title: "Shopping list",
            updated_at: now - 5 * DAY,
            by_name: "Claude",
            convo_id: "chat-launch",
        },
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
        if (!first && init?.method === "POST") {
            own.unshift({ doc_id: "new", title: "Untitled", updated_at: Date.now(), by_name: "You", convo_id: null });
            return json({ doc: { id: "new", title: "Untitled", version: 1 } }, 201);
        }
        if (!first) return json({ docs: none ? [] : own, next_cursor: null });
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
            const full: Received = {
                ...share,
                markdown: text(share.title),
                threads: [],
                editable: true,
                base: "shown-3",
            };
            return json(full);
        }
        const doc = own.find((entry) => entry.doc_id === first);
        if (!doc) return json({ error: "not_found" }, 404);
        const version = { title: doc.title, version: 4, updated_at: doc.updated_at };
        if (second === "sharing")
            return json({
                ...version,
                markdown: text(doc.title),
                share: doc.share
                    ? { ...doc.share, share_id: `share-${doc.doc_id}`, contact_id: "ct_1", revision: 1 }
                    : null,
                thread_share_id: doc.share ? `share-${doc.doc_id}` : null,
                revision: doc.share ? 1 : null,
                threads: [],
                archives: [],
            });
        if (second === "versions" && third)
            return json({ ...version, by_name: doc.by_name, markdown: text(doc.title), private: false });
        return json({ ...version, markdown: doc.doc_id === "new" ? "" : text(doc.title) });
    };
    const on = params.get("docs-flag") !== "off";
    return {
        docsEnabled: true,
        docsShareEnabled: params.get("docs-share") !== "off",
        docsEditEnabled: true,
        // The chat the reader's own documents came from; its agent is the one a document's page asks.
        conversations: [
            {
                id: "chat-launch",
                title: "Summer menu",
                session_state: "waiting",
                last_seq: 0,
                unread_count: 0,
                snippet: "",
                created_at: now,
                read_up_to_seq: 0,
                agent_kind: "claude",
            } satisfies Conversation,
        ],
        features: { ...(on && { docs_list_v1: true }) } as ClientState["features"],
        inboxItems: inbox(),
        trackerView: { open: true, view: view === "for-you" ? "inbox" : "docs" },
    };
}
