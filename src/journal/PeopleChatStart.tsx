/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { JournalApi, JournalApiError } from "./api";
import type { MatronJournalClient } from "./client";
import { sessionDrafts } from "./composer-drafts";
import { contactName, sortContacts, type Contact } from "./contacts";
import { DeviceSheet } from "./DevicesSettings";
import { PromptPeopleGlyph } from "./icons";
import { PillButton, PopoverMenu } from "./new/primitives/primitives";
import { PrototypeIcon } from "./new/prototype-icon";
import { checkPeopleChatText, firstMessageDraftEvents, peerOf } from "./people-chat-model";
import { Portrait } from "./people-portrait";
import type { PeopleChat } from "./types";
import "./people-chat.pcss";

export function PeopleNewMenu({
    anchor,
    close,
    agent,
    person,
}: {
    anchor: React.RefObject<HTMLButtonElement | null>;
    close: () => void;
    agent: () => void;
    person: () => void;
}) {
    const rect = anchor.current?.getBoundingClientRect();
    if (!rect) return null;
    return (
        <PopoverMenu
            at={{ x: rect.right, y: rect.bottom }}
            align="end"
            anchor={anchor}
            variant="glass"
            heading="New"
            label="New chat"
            onClose={(reason) => {
                if (reason === "select") return;
                close();
                if (reason !== "outside") anchor.current?.focus();
            }}
            items={[
                { label: "Chat with an agent", icon: <PrototypeIcon name="agentRoom" />, onSelect: agent },
                { label: "Chat with a person…", icon: <PromptPeopleGlyph />, onSelect: person },
            ]}
        />
    );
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
        if (!session || !contact || !online || pending.current || !state.peopleChatEnabled) return;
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
            let chat = liveChat(contact);
            let created = false;
            if (!chat) {
                const api = new JournalApi(session.serverUrl, session.token);
                const res = await api.request("/people-chats", {
                    method: "POST",
                    body: { contact: contact.id, ...(submitted && { body }) },
                });
                chat = (JSON.parse(new TextDecoder().decode(res.body)) as { people_chat?: PeopleChat }).people_chat;
                created = res.status === 201;
            }
            if (!chat?.convo_id) throw new Error("Missing people chat in response");
            if (client.getSnapshot().session !== session) return;

            if (!created && submitted) {
                // A 200 can return an existing chat without appending the first message.
                // Keep the text alongside any draft already in that chat.
                const prior = drafts.read(chat.convo_id).text;
                drafts.setDraft(chat.convo_id, prior && prior !== body ? `${prior}\n\n${body}` : body);
                drafts.persist(chat.convo_id);
                firstMessageDraftEvents(session).dispatchEvent(new Event(chat.convo_id));
            }
            if (created || drafts.durability(chat.convo_id) === "ok") drafts.clear(keyOf(contact), body);
            openChat(chat);
        } catch (failure) {
            if (client.getSnapshot().session === session) setError(startError(failure, contact));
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
                    {error && <p role="alert">{error}</p>}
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
                        <PillButton disabled={!online || busy} type="submit">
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
