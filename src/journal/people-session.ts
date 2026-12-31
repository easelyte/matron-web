/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The session behind a people chat: the reader's own agent there is an ordinary session of theirs,
 * with a conversation of its own that is in no list. Its work (steps, questions, the queue) is drawn
 * between the messages it was done for, by the parts any chat draws it with. What it says goes into
 * the people chat itself, so its own text stays out. The other person has none of this.
 */

import { useEffect, useMemo, useRef, useState } from "react";

import { JournalApi } from "./api";
import type { ChatsSkin } from "./chats-look";
import { hasOwnSession, type MatronJournalClient } from "./client";
import type { TimelineRow } from "./components";
import { capitalised } from "./people-chat-to";
import { foldReleasedActions, readQueueCard } from "./queued-release";
import { assembleTurns, bridgeTextKind, eventToStep, isOperatorEvent, markStopped, type Turn } from "./turn-assembly";
import { enforceToolLogTtl } from "./types";
import type { ClientState, Conversation, JournalEvent, PeopleChat } from "./types";

const PAGE = 200;

export interface OwnSession {
    /** Its conversation; absent until it has started once. */
    convo?: Conversation;
    running: boolean;
    /** Which agent it is. */
    kind?: string | null;
    /** What the timeline draws from: the chat with its session's events and what is live now. */
    state: ClientState;
}

/** Every event of the sessions in `rows` from `since` on, oldest first. */
function useSessionEvents(
    client: MatronJournalClient,
    session: ClientState["session"],
    rows: readonly Conversation[],
    since: number | undefined,
): Record<string, JournalEvent[]> {
    const [stored, setStored] = useState<Record<string, JournalEvent[]>>({});
    // Pages from before what this device has stored, read as the reader goes back.
    const [older, setOlder] = useState<Record<string, JournalEvent[]>>({});
    const read = useRef(0);
    const applied = useRef(0);
    const asked = useRef(new Set<string>());
    const ids = rows.map(({ id }) => id).join("\n");
    const newest = rows.map((row) => row.last_seq).join();
    useEffect(() => {
        const run = ++read.current;
        for (const id of ids ? ids.split("\n") : [])
            void client.conversationEvents(id).then((events) => {
                // A slower read never takes back what a later one showed.
                if (run < applied.current) return;
                applied.current = run;
                setStored((now) => ({ ...now, [id]: events }));
            });
    }, [client, ids, newest]);
    useEffect(() => {
        if (!session || since === undefined) return;
        const api = new JournalApi(session.serverUrl, session.token);
        for (const [id, events] of Object.entries(stored)) {
            const first = (older[id] ?? events)[0]?.seq;
            // A first page that isn't full is all there is.
            if (events.length < PAGE || first === undefined || first <= since) continue;
            const key = `${id}:${first}`;
            if (asked.current.has(key)) continue;
            asked.current.add(key);
            void api.messages(id, first, PAGE).then(
                ({ events: page }) => {
                    if (page.length)
                        setOlder((now) => ({
                            ...now,
                            [id]: [...page.map((event) => enforceToolLogTtl(event)), ...(now[id] ?? [])].sort(
                                (a, b) => a.seq - b.seq,
                            ),
                        }));
                },
                () => void asked.current.delete(key),
            );
        }
    }, [session, since, stored, older]);
    return useMemo(
        () => Object.fromEntries(Object.entries(stored).map(([id, events]) => [id, [...(older[id] ?? []), ...events]])),
        [stored, older],
    );
}

/** Two conversations as one, oldest first; a sequence number is unique to its reader, so ties keep one order. */
export function mergeEvents(chat: JournalEvent[], work: Iterable<JournalEvent>): JournalEvent[] {
    const since = chat[0]?.seq;
    if (since === undefined) return chat;
    const seen = new Set<number>();
    const added = [...work].filter(({ seq }) => seq > since && !seen.has(seq) && seen.add(seq));
    return added.length ? [...chat, ...added].sort((a, b) => a.seq - b.seq) : chat;
}

export function useOwnSession(
    client: MatronJournalClient,
    state: ClientState,
    chat: PeopleChat,
): OwnSession | undefined {
    const known = state.features?.people_chat_session ? client.peopleSessions() : [];
    // An ended chat names no session any more, and still shows what its session did.
    const on =
        hasOwnSession(state, chat) ||
        (chat.state === "ended" && known.some((row) => row.people_chat_session === chat.id));
    const hidden = on ? known : [];
    // The rows are read anew with every frame: what is drawn from them changes when they do.
    const print = hidden.map((row) => `${row.id} ${row.last_seq} ${row.session_state}`).join();
    // A chat gets a new session when the last one's computer went away; the work of both stays.
    const rows = useMemo(
        () => hidden.filter((row) => row.people_chat_session === chat.id),
        [print, chat.id], // eslint-disable-line react-hooks/exhaustive-deps
    );
    const live = chat.agents.find((agent) => agent.mine)?.session?.convo_id;
    const convo = rows.find((row) => row.id === live);
    const events = useSessionEvents(client, state.session, rows, state.events[0]?.seq);
    const merged = useMemo(() => mergeEvents(state.events, Object.values(events).flat()), [state.events, events]);
    const conversations = useMemo(
        () => [...state.conversations, ...hidden],
        [state.conversations, print], // eslint-disable-line react-hooks/exhaustive-deps
    );
    if (!on) return;
    return {
        convo,
        running: convo?.session_state === "running",
        kind: rows.at(-1)?.agent_kind,
        state: {
            ...state,
            events: merged,
            conversations,
            textStreams: {},
            // What it is doing now, on screen or not.
            ...(convo && {
                activity: client.activities.get(convo.id),
                toolStreams: { ...client.toolStreams.get(convo.id) },
            }),
        },
    };
}

/** The journal takes the agents out of a chat that ended. Its session still says whose answers the reader's own are. */
export function withOwnAgent(chat: PeopleChat, kind: OwnSession["kind"], events: readonly JournalEvent[]): PeopleChat {
    if (chat.state !== "ended" || chat.agents.length || !kind) return chat;
    const ref = String(events.filter(({ payload }) => payload.agent_ref).at(-1)?.payload.agent_ref);
    return { ...chat, agents: [{ ref, name: capitalised(kind), mine: true, state: "active" }] };
}

/** What the session wrote or was told: in the chat itself already. */
function onlyWords(event: JournalEvent, skin: ChatsSkin | undefined): boolean {
    if (event.type !== "text") return false;
    if (isOperatorEvent(event)) return true;
    return !eventToStep(event) && !bridgeTextKind(String(event.payload.body ?? "")) && !skin?.quietSystemEvent(event);
}

/**
 * The session's work, one run per message of the chat it follows. Each run is opened by a stand-in
 * for that message, which says where it goes (`placeTurns`) and keeps its key as steps arrive.
 */
export function sessionTurns(
    events: readonly JournalEvent[],
    chatId: string,
    anchors: (event: JournalEvent) => boolean,
    running: boolean,
    skin?: ChatsSkin,
    /** Also what is never drawn, as the answer to a card. */
    all = events,
): Turn[] {
    const runs: JournalEvent[][] = [[]];
    const released = foldReleasedActions(all);
    for (const event of markStopped(events)) {
        if (event.convo_id !== chatId) {
            const queued = readQueueCard(event);
            // The message itself stands in the chat: its card says only that it waits, or what became of it.
            if (queued && released(queued) !== "send")
                runs.at(-1)!.push({ ...event, payload: { ...event.payload, in_chat: true } });
            else if (!queued && !onlyWords(event, skin)) runs.at(-1)!.push(event);
        } else if (anchors(event)) runs.push([{ ...event, type: "text", sender: "user:" }]);
    }
    return runs.flatMap((run, index) => {
        const turns = assembleTurns(run, skin && ((event) => skin.quietSystemEvent(event)), skin?.mediaMessage);
        // The newest run is where the step that runs now shows, before any has finished.
        return running && index === runs.length - 1 ? turns : turns.filter((turn) => turn.events.length);
    });
}

/** Puts the rows of `sessionTurns` under the messages they follow. */
export function placeTurns(
    chat: readonly TimelineRow[],
    work: readonly TimelineRow[],
    group: (rows: TimelineRow[]) => TimelineRow[] = (rows) => rows,
): TimelineRow[] {
    const after = new Map<number | undefined, TimelineRow[]>();
    let anchor: number | undefined;
    for (const row of work) {
        if (row.kind === "divider") continue;
        if (row.kind === "event" && row.event.sender === "user:") anchor = row.event.seq;
        else after.set(anchor, [...(after.get(anchor) ?? []), row]);
    }
    // Steps stay the card they are: a normal chat makes them one line where no answer follows,
    // and here the answer is always in the chat's own rows.
    const grouped = (rows: TimelineRow[]): TimelineRow[] =>
        rows.flatMap((row, index) => {
            if (row.kind === "turn") return [row];
            if (index && rows[index - 1].kind !== "turn") return [];
            const end = rows.findIndex((next, at) => at > index && next.kind === "turn");
            return group(rows.slice(index, end < 0 ? undefined : end));
        });
    const out: TimelineRow[] = [];
    let between = after.get(undefined);
    for (const row of [undefined, ...chat]) {
        if (row) out.push(between && row.kind === "event" ? { ...row, continuation: false } : row);
        if (row) between = row.kind === "event" ? after.get(row.event.seq) : undefined;
        if (between) out.push(...grouped(between));
    }
    return out;
}
