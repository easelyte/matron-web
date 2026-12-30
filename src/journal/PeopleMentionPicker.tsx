/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { completePeopleMentions, editMentions, mentionQuery, namesPerson, sameApostrophes } from "./people-mentions";
import { agentName, checkPeopleChatText, peerOf, sessionDrafts } from "./people-chat-model";
import { capitalised, ownAgentName, ownAgentReady } from "./people-chat-to";
import { CloseIcon } from "./icons";
import { Portrait } from "./people-portrait";
import type { MatronJournalClient } from "./client";
import {
    type DraftRecipient,
    readDraftRecipient,
    readPeopleMentions,
    rememberPeopleMentions,
    writePeopleMentions,
} from "./people-mention-drafts";
import type { MessageTo, PendingMessage, PeopleChat, PeopleMention } from "./types";

export interface MentionPickerHandle {
    keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): boolean;
    edited(body: string): void;
    send(body: string): Promise<boolean>;
    recall(body: string, walking: boolean): void;
    sent(): void;
}

/** Who the next message is for. Absent on a journal where every message is for the other person. */
export interface PeopleRecipient {
    to: MessageTo;
    change: (to: MessageTo) => void;
    /** Called by a tap on a message; `undo` takes that back when the tap began a text selection. */
    reply: React.RefObject<((undo?: boolean) => void) | null>;
}

export interface PeoplePickerProps {
    client: MatronJournalClient;
    chat: PeopleChat;
    disabled: boolean;
    refused?: PendingMessage;
    recipient?: PeopleRecipient;
}

export interface MentionPickerProps extends PeoplePickerProps {
    sending: React.RefObject<Set<string>>;
    body: string;
    textarea: React.RefObject<HTMLTextAreaElement | null>;
    change: (body: string) => void;
    ref: React.Ref<MentionPickerHandle>;
}

const rank = (option: { kind: string; mine: boolean }): number => (option.mine ? 0 : option.kind === "person" ? 1 : 2);

export function PeopleMentionPicker({
    chat,
    client,
    disabled,
    refused,
    recipient,
    sending,
    body,
    textarea,
    change,
    ref,
}: MentionPickerProps) {
    const id = useId();
    const session = client.getSnapshot().session;
    const convoId = chat.convo_id;
    const [query, setQuery] = useState<ReturnType<typeof mentionQuery>>();
    const [active, setActive] = useState<number>();
    const [error, setError] = useState<string>();
    const draft = useRef({ body: "", mentions: [] as PeopleMention[] });
    const mine = chat.agents.find((agent) => agent.mine && agent.state !== "removed");
    const agent = mine && { name: agentName(mine), ref: mine.ref };
    const selection = useRef<readonly [number, number] | undefined>(undefined);
    const nextCaret = useRef<number | undefined>(undefined);
    const peer = peerOf(chat).name;
    const unavailable = "Your agent can't join right now: none of your computers can run it.";
    const waiting = `Your agent can join once ${peer} opens the chat.`;
    const own = ownAgentName(chat);
    const ready = ownAgentReady(chat);
    const saved = useRef<DraftRecipient>({ base: "peer" });
    const beforeTap = useRef<MessageTo>(undefined);
    const options = [
        ...[...chat.agents]
            .sort((a, b) => Number(b.mine) - Number(a.mine))
            .map((agent) => ({
                kind: "agent" as const,
                ref: agent.ref,
                name: agentName(agent),
                mine: agent.mine,
                blocked:
                    !agent.mine ||
                    agent.state === "removed" ||
                    chat.state !== "open" ||
                    // With nobody to pick, the box stays on the other person.
                    !!(recipient && !ready),
                reason: !agent.mine
                    ? `only ${peer} can ask it`
                    : chat.state !== "open"
                      ? waiting
                      : agent.state && agent.state !== "active"
                        ? unavailable
                        : undefined,
            })),
        { kind: "person" as const, ref: "peer", name: peer, mine: false, blocked: false, reason: undefined },
    ]
        .filter(
            (option) =>
                !query?.text ||
                sameApostrophes(option.name).toLowerCase().includes(sameApostrophes(query.text).toLowerCase()),
        )
        // The two that can be picked come before the other person's agent.
        .sort((a, b) => (recipient ? rank(a) - rank(b) : 0));
    const enabled = options.filter((option) => !option.blocked);
    const current = active === undefined ? (options[0]?.blocked ? undefined : enabled[0]) : enabled[active];
    const visible = Boolean(!disabled && query && (options.length || (!chat.agents.length && chat.state !== "open")));

    const named = (text: string): boolean =>
        namesPerson(text, peer, [...chat.agents.map(agentName), `${peer}'s agent`]);

    /** Works out who the text in the box is for, and says so on the line above it. */
    function settle(text: string): void {
        if (!recipient) return;
        const { current } = saved;
        if (!text) {
            current.base = ready ? "own" : "peer";
            if (current.pick === "own") current.pick = undefined;
        }
        recipient.change(current.pick ?? (current.base === "own" && named(text) ? "peer" : current.base));
    }

    function save(text: string): void {
        if (session)
            writePeopleMentions(session, convoId, text, draft.current.mentions, recipient && { ...saved.current });
    }

    function choose(pick: MessageTo | undefined): void {
        saved.current.pick = pick;
        settle(body);
        save(body);
    }

    function select(option: (typeof options)[number]): void {
        const input = textarea.current;
        if (!query || !input || option.blocked) return;
        const end = input.selectionEnd;
        const text = `@${option.name}`;
        const suffix = body.slice(end);
        const insert = text + (suffix && /^\s/.test(suffix) ? "" : " ");
        const next = body.slice(0, query.start) + insert + suffix;
        const spans = editMentions(body, next, draft.current.mentions, [query.start, end]);
        spans.push({ kind: option.kind, ref: option.ref, start: query.start, len: text.length });
        draft.current = { body: next, mentions: spans };
        if (recipient) saved.current.pick = option.kind === "person" ? "peer" : "own";
        save(next);
        nextCaret.current = query.start + text.length + 1;
        setQuery(undefined);
        change(next);
    }

    useLayoutEffect(() => {
        if (draft.current.body !== body) {
            draft.current = { body, mentions: session ? readPeopleMentions(session, convoId, body) : [] };
            if (session && body) saved.current = readDraftRecipient(session, convoId);
            setQuery(undefined);
        }
        settle(body);
        const caret = nextCaret.current;
        if (caret !== undefined) {
            nextCaret.current = undefined;
            textarea.current?.focus();
            textarea.current?.setSelectionRange(caret, caret);
        }
    }, [body, convoId, session, textarea, ready, !recipient]);

    useEffect(() => {
        if (!session || !refused || body || sending.current.has(convoId)) return;
        const drafts = sessionDrafts(session);
        const unsent = drafts.read(convoId);
        if (!unsent.ok || unsent.text) return;
        draft.current = { body: refused.body, mentions: refused.mentions ?? [] };
        // The box says what it said when this was sent.
        const { to = "peer" } = refused;
        saved.current = { base: to, pick: to === "own" && named(refused.body) ? to : undefined };
        save(refused.body);
        change(refused.body);
        drafts.persist(convoId);
        setError(refused.errorMessage);
        if (drafts.durability(convoId) === "ok") void client.dismissAttachment(refused.localId);
    }, [body, change, client, convoId, refused, sending, session]);

    useEffect(() => {
        const input = textarea.current;
        if (!input) return;
        const beforeInput = (event: Event): void => {
            const type = (event as InputEvent).inputType;
            const start = input.selectionStart;
            const end = input.selectionEnd;
            selection.current =
                start === end && type === "deleteContentBackward"
                    ? [Math.max(0, start - 1), end]
                    : start === end && type === "deleteContentForward"
                      ? [start, end + 1]
                      : [start, end];
        };
        const close = (): void => setQuery(undefined);
        input.addEventListener("beforeinput", beforeInput);
        input.addEventListener("blur", close);
        input.addEventListener("pointerdown", close);
        return () => {
            input.removeEventListener("beforeinput", beforeInput);
            input.removeEventListener("blur", close);
            input.removeEventListener("pointerdown", close);
        };
    }, [textarea]);

    useLayoutEffect(() => {
        const input = textarea.current;
        if (!input || !visible) return;
        input.setAttribute("role", "combobox");
        input.setAttribute("aria-expanded", "true");
        input.setAttribute("aria-controls", id);
        input.setAttribute("aria-autocomplete", "list");
        if (current) input.setAttribute("aria-activedescendant", `${id}-${options.indexOf(current)}`);
        return () => {
            for (const attr of ["role", "aria-expanded", "aria-controls", "aria-autocomplete", "aria-activedescendant"])
                input.removeAttribute(attr);
        };
    }, [id, visible, current, options]);

    useImperativeHandle(ref, () => ({
        edited(next) {
            setError(undefined);
            const mentions = editMentions(draft.current.body, next, draft.current.mentions, selection.current);
            selection.current = undefined;
            draft.current = { body: next, mentions };
            settle(next);
            save(next);
            setActive(undefined);
            setQuery(mentionQuery(next, textarea.current?.selectionStart ?? next.length, mentions));
        },
        async send(text) {
            const error = checkPeopleChatText(text);
            setError(error);
            if (error) return false;
            const explicit = draft.current.body === text ? draft.current.mentions : [];
            const mentions = completePeopleMentions(text, explicit, agent);
            const ok = await (recipient
                ? client.sendMessage(text, convoId, mentions, recipient.to)
                : client.sendMessage(text, convoId, ...(mentions.length ? ([mentions] as const) : [])));
            if (ok && session) rememberPeopleMentions(session, convoId, text.trim(), mentions);
            if (!ok) setError("Couldn't send the message. Try again when you're connected.");
            return ok;
        },
        recall(text, walking) {
            draft.current = {
                body: text,
                mentions: session ? readPeopleMentions(session, convoId, text, walking) : [],
            };
            setQuery(undefined);
        },
        sent() {
            if (!session) return;
            if (sessionDrafts(session).read(convoId).text) return;
            writePeopleMentions(session, convoId, "", []);
            saved.current.pick = undefined;
            settle("");
        },
        keyDown(event) {
            if (!visible) return false;
            const key = event.key;
            if (key === "Escape" || key === "ArrowLeft" || key === "ArrowRight" || key === "Home" || key === "End") {
                setQuery(undefined);
                if (key !== "Escape") return false;
                event.stopPropagation();
            } else if (key === "ArrowDown" || key === "ArrowUp") {
                if (!enabled.length) return false;
                const down = key === "ArrowDown";
                const currentIndex = current ? enabled.indexOf(current) : down ? -1 : 0;
                setActive((currentIndex + (down ? 1 : enabled.length - 1)) % enabled.length);
            } else if (
                current &&
                !event.shiftKey &&
                !event.altKey &&
                !event.metaKey &&
                !event.ctrlKey &&
                (key === "Enter" || key === "Tab")
            ) {
                select(current);
            } else {
                return false;
            }
            event.preventDefault();
            return true;
        },
    }));

    useImperativeHandle(recipient?.reply, () => (undo) => {
        if (undo) return choose(beforeTap.current);
        beforeTap.current = saved.current.pick;
        choose("peer");
        textarea.current?.focus();
    });

    return (
        <>
            {error && (
                <div className="mj_ConnectionError" role="alert">
                    {capitalised(error)}
                </div>
            )}
            {recipient && (
                <div className="mj_PeopleRecipient">
                    <span role="status" dir="auto">
                        To {recipient.to === "own" ? own : peer}
                    </span>
                    {(ready || recipient.to === "own") && (
                        <button
                            type="button"
                            aria-label={recipient.to === "own" ? undefined : `Back to ${own}`}
                            // The keyboard stays up while the box has the focus.
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => {
                                if (recipient.to === "peer") return choose("own");
                                choose("peer");
                                textarea.current?.focus();
                            }}
                        >
                            {recipient.to === "own" ? `Talk to ${peer}` : <CloseIcon />}
                        </button>
                    )}
                </div>
            )}
            {visible && (
                <div className="mj_PeoplePicker">
                    <div className="mj_PeopleSectionHeading">{recipient ? "Send to" : "Ask an agent"}</div>
                    <div role="listbox" aria-label="Mentions" id={id}>
                        {!chat.agents.length && chat.state !== "open" && <div role="status">{waiting}</div>}
                        {options.map((option, index) => (
                            <div
                                id={`${id}-${index}`}
                                key={option.ref}
                                role="option"
                                aria-disabled={option.blocked}
                                aria-selected={option === current}
                                className="mj_PeoplePickerRow"
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => select(option)}
                            >
                                <Portrait
                                    name={option.name}
                                    agent={option.kind === "agent"}
                                    starter={option.mine === (chat.role === "starter")}
                                />
                                <span className="mj_PeopleIdentity">
                                    <strong dir="auto">{option.name}</strong>
                                    <small>
                                        {option.reason ??
                                            (recipient
                                                ? option.mine
                                                    ? "your agent"
                                                    : "gets a notification"
                                                : option.mine
                                                  ? "your agent · answers this message"
                                                  : "Person")}
                                    </small>
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </>
    );
}
