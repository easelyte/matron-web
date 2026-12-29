/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { JournalApi, JournalApiError } from "./api";
import type { MatronJournalClient } from "./client";
import { contactName, sortContacts, type Contact } from "./contacts";
import { DeviceSheet } from "./DevicesSettings";
import { PromptPeopleGlyph } from "./icons";
import { PillButton, PopoverMenu } from "./new/primitives/primitives";
import { PrototypeIcon } from "./new/prototype-icon";
import {
    checkPeopleChatText,
    cleanPeopleChatText,
    firstMessageDraftEvents,
    peerOf,
    sessionDrafts,
} from "./people-chat-model";
import { Portrait } from "./people-portrait";
import type { PeopleChat, Session } from "./types";
import { useMinuteClock } from "./use-minute-clock";
import "./people-chat.pcss";

export function PeopleNewMenu({
    anchor,
    client,
    close,
    agent,
}: {
    anchor: React.RefObject<HTMLButtonElement | null>;
    client: MatronJournalClient;
    close: () => void;
    agent: () => void;
}) {
    const [picking, setPicking] = useState(false);
    if (picking) return <PeopleChatStart client={client} close={close} />;
    const rect = anchor.current?.getBoundingClientRect();
    if (!rect) return null;
    return (
        <PopoverMenu
            at={{ x: rect.right, y: rect.bottom }}
            align="end"
            anchor={anchor}
            variant="glass"
            className="mj_PeopleNewMenu"
            heading="New"
            label="New chat"
            onClose={(reason) => {
                if (reason === "select") return;
                close();
                if (reason !== "outside") anchor.current?.focus();
            }}
            items={[
                { label: "Chat with an agent", icon: <PrototypeIcon name="agentRoom" />, onSelect: agent },
                { label: "Chat with a person…", icon: <PromptPeopleGlyph />, onSelect: () => setPicking(true) },
            ]}
        />
    );
}

const attemptedStarts = new Map<string, { body: string; id: string }>();
type Cooldown = { until?: number; message: string };
const contactCooldowns = new WeakMap<Session, Map<string, Cooldown>>();

function startAttemptKey(session: Session, contact: Contact): string {
    return `matron:people-start:${encodeURIComponent(session.serverUrl)}:${session.userId}:${session.deviceId}:${encodeURIComponent(contact.id)}`;
}

function firstMessageId(key: string, body: string): string {
    let saved = attemptedStarts.get(key);
    try {
        saved ??= JSON.parse(localStorage.getItem(key) ?? "null") ?? undefined;
    } catch {
        // The in-memory attempt still covers retries in this page.
    }
    if (saved?.body === body && typeof saved.id === "string") return saved.id;
    const id = crypto.randomUUID();
    attemptedStarts.set(key, { body, id });
    try {
        localStorage.setItem(key, JSON.stringify({ body, id }));
    } catch {
        // The in-memory copy stays available.
    }
    return id;
}

function clearFirstMessageId(key: string, id: string): void {
    if (attemptedStarts.get(key)?.id === id) attemptedStarts.delete(key);
    try {
        if (JSON.parse(localStorage.getItem(key) ?? "null")?.id === id) localStorage.removeItem(key);
    } catch {
        // A retained id can still be deduplicated.
    }
}

async function latestOwnMessage(api: JournalApi, session: Session, convoId: string): Promise<string | undefined> {
    const limit = 80;
    let before: number | undefined;
    for (;;) {
        const { events } = await api.messages(convoId, before, limit);
        const own = events
            .filter((event) => event.type === "text" && event.sender === `user:${session.username}`)
            .sort((a, b) => b.seq - a.seq)[0];
        if (own) return typeof own.payload.body === "string" ? own.payload.body : undefined;
        if (events.length < limit) return;
        const oldest = Math.min(...events.map((event) => event.seq));
        if (before !== undefined && oldest >= before) return;
        before = oldest;
    }
}

export function startError(error: unknown, contact: Contact): string {
    if (error instanceof JournalApiError) {
        const { body, code, status } = error;
        if (typeof body?.message === "string") return body.message;
        if (body?.detail === "cooldown") return `You can ask ${contactName(contact)} again tomorrow.`;
        if (code === "federation_off" || code === "unknown_op")
            return `${contactName(contact)}'s Matron can't take people chats yet.`;
        if (contact.state === "blocked" || code === "blocked" || body?.blocked_by === "blocked")
            return `Unblock ${contactName(contact)} in Settings → People to start a chat.`;
        if (status === 404) return "This contact is unavailable. Check your contacts in Settings → People.";
    }
    return "Couldn’t start the chat. Check your connection and try again.";
}

export function PeopleChatStart({
    client,
    initial,
    close,
    opened,
}: {
    client: MatronJournalClient;
    initial?: Contact;
    close: () => void;
    opened?: () => void;
}) {
    const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
    const session = state.session;
    const online = state.connection === "online";
    const [contacts, setContacts] = useState<Contact[]>();
    const [contact, setContact] = useState(initial);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [refusal, setRefusal] = useState<{ contact: string; cooldown: Cooldown }>();
    const cooldown =
        contact &&
        ((refusal?.contact === contact.id ? refusal?.cooldown : undefined) ??
            (session && contactCooldowns.get(session)?.get(contact.id)));
    const now = useMinuteClock(cooldown?.until ? undefined : 0);
    const coolingDown = !!cooldown && (cooldown.until === undefined || cooldown.until > now);
    const pending = useRef(false);
    const drafts = sessionDrafts(session);
    const keyOf = (row: Contact): string => `people-invite:${row.id}`;
    const [body, setBody] = useState(() => (initial ? drafts.read(keyOf(initial)).text : ""));
    const textarea = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        if (initial || !online || !state.peopleChatEnabled || !session) return;
        let active = true;
        setFailed(false);
        void client.listContacts().then(
            (rows) => {
                if (active) setContacts(sortContacts(rows.filter((row) => row.state === "active" && !row.key_changed)));
            },
            () => {
                if (active) setFailed(true);
            },
        );
        return () => {
            active = false;
        };
    }, [client, initial, online, state.peopleChatEnabled, session, attempt]);

    useEffect(() => {
        if (contact && !initial) textarea.current?.focus();
    }, [contact, initial]);

    function liveChat(person: Contact): PeopleChat | undefined {
        return client.getSnapshot().conversations.find((row) => {
            const chat = row.people_chat;
            if (!chat || chat.state === "ended") return false;
            const peer = peerOf(chat);
            return (peer.address ?? peer.name) === person.address;
        })?.people_chat;
    }

    function openChat(chat: PeopleChat): void {
        void client.selectConversation(chat.convo_id, { suppressNotFound: true });
        opened?.();
        close();
    }

    function pick(person: Contact): void {
        const draft = drafts.read(keyOf(person)).text;
        const existing = liveChat(person);
        if (existing && !draft.trim()) {
            openChat(existing);
            return;
        }
        setContact(person);
        setBody(draft);
    }

    async function start(): Promise<void> {
        if (!session || !contact || !online || pending.current || coolingDown || !state.peopleChatEnabled) return;
        const submitted = body.trim();
        const invalid = submitted ? checkPeopleChatText(body) : undefined;
        if (invalid) {
            setError(invalid);
            return;
        }
        pending.current = true;
        setBusy(true);
        setError(undefined);
        try {
            const api = new JournalApi(session.serverUrl, session.token);
            let chat = liveChat(contact);
            const attemptKey = startAttemptKey(session, contact);
            const localId = submitted ? firstMessageId(attemptKey, body) : undefined;
            let firstMessage: "posted" | "not_posted" | undefined;
            if (!chat || submitted) {
                const res = await api.request("/people-chats", {
                    method: "POST",
                    body: {
                        contact: contact.id,
                        ...(submitted && { body, local_id: localId }),
                    },
                });
                const result = JSON.parse(new TextDecoder().decode(res.body)) as {
                    people_chat?: PeopleChat;
                    first_message?: "posted" | "not_posted";
                };
                chat = result.people_chat;
                firstMessage = result.first_message;
            }
            if (!chat?.convo_id) throw new Error("Missing people chat in response");
            const convoId = chat.convo_id;
            let preserve = !!submitted && firstMessage !== "posted";
            if (preserve && firstMessage === undefined) {
                // Older journals do not return a receipt. A failed history read leaves the draft recoverable.
                const newest = await latestOwnMessage(api, session, convoId).catch(() => undefined);
                preserve = newest === undefined || cleanPeopleChatText(newest) !== cleanPeopleChatText(body);
            }
            if (client.getSnapshot().session !== session) return;

            if (preserve) {
                const prior = drafts.read(convoId).text;
                drafts.setDraft(
                    convoId,
                    prior && prior !== body
                        ? `${prior}

${body}`
                        : body,
                );
                drafts.persist(convoId);
                firstMessageDraftEvents(session).dispatchEvent(new Event(convoId));
            }
            if (!preserve || drafts.durability(convoId) === "ok") {
                drafts.clear(keyOf(contact), body);
                if (localId) clearFirstMessageId(attemptKey, localId);
            }
            openChat(chat);
        } catch (failure) {
            if (client.getSnapshot().session === session) {
                const message = startError(failure, contact);
                if (
                    failure instanceof JournalApiError &&
                    failure.status === 409 &&
                    failure.body?.detail === "cooldown"
                ) {
                    const until = failure.body.retry_at;
                    const cooldown = {
                        until: typeof until === "number" && Number.isFinite(until) ? until : undefined,
                        message,
                    };
                    if (cooldown.until !== undefined) {
                        let map = contactCooldowns.get(session);
                        if (!map) contactCooldowns.set(session, (map = new Map()));
                        map.set(contact.id, cooldown);
                    }
                    setRefusal({ contact: contact.id, cooldown });
                } else {
                    setError(message);
                }
            }
        } finally {
            pending.current = false;
            setBusy(false);
        }
    }

    if (!session || !state.peopleChatEnabled) return null;
    const name = contact && contactName(contact);
    return (
        <DeviceSheet
            id="mj-people-start"
            title={name ? `Message ${name}` : "Chat with a person"}
            className="mj_PeopleStart"
            showClose
            look="new"
            onClose={() => {
                if (!pending.current) close();
            }}
            onSubmit={() => {
                if (contact) void start();
            }}
        >
            {!online && <p role="status">You’re offline. Connect to start a chat.</p>}
            {contact ? (
                <>
                    <label className="mj_PeopleIdentity">
                        First message
                        <textarea
                            ref={textarea}
                            rows={3}
                            data-autofocus
                            value={body}
                            readOnly={busy}
                            placeholder={`Message ${name}`}
                            onChange={(event) => {
                                const next = event.target.value;
                                drafts.setDraft(keyOf(contact), next);
                                drafts.persist(keyOf(contact));
                                setBody(next);
                                setError(undefined);
                            }}
                        />
                    </label>
                    {(coolingDown || error) && <p role="alert">{coolingDown ? cooldown.message : error}</p>}
                    <div className="mj_PeopleBanner_actions">
                        {!initial && (
                            <PillButton
                                variant="outline"
                                disabled={busy}
                                onClick={() => {
                                    setError(undefined);
                                    setContact(undefined);
                                }}
                            >
                                Back
                            </PillButton>
                        )}
                        <PillButton disabled={!online || busy || coolingDown} type="submit">
                            {busy ? "Opening…" : body.trim() && !liveChat(contact) ? "Send and open chat" : "Open chat"}
                        </PillButton>
                    </div>
                </>
            ) : contacts?.length ? (
                <ul className="mj_PeopleContacts">
                    {contacts.map((row) => (
                        <li key={row.id}>
                            <button type="button" className="mj_PeoplePickerRow" onClick={() => pick(row)}>
                                <Portrait name={contactName(row)} />
                                <span className="mj_PeopleIdentity">
                                    <strong dir="auto">{contactName(row)}</strong>
                                    <small dir="auto">{row.address}</small>
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            ) : failed ? (
                <>
                    <p role="alert">Couldn’t load your contacts.</p>
                    <PillButton variant="outline" onClick={() => setAttempt(attempt + 1)}>
                        Retry
                    </PillButton>
                </>
            ) : contacts ? (
                <p>No contacts yet. In Settings → People, invite someone or open an invite link you received.</p>
            ) : online ? (
                <p role="status">Loading contacts…</p>
            ) : null}
        </DeviceSheet>
    );
}
