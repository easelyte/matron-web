/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { completePeopleMentions, editMentions, mentionQuery, sameApostrophes } from "./people-mentions";
import { agentName, checkPeopleChatText, peerOf, sessionDrafts } from "./people-chat-model";
import { Portrait } from "./people-portrait";
import type { MatronJournalClient } from "./client";
import { readPeopleMentions, rememberPeopleMentions, writePeopleMentions } from "./people-mention-drafts";
import type { PendingMessage, PeopleChat, PeopleMention } from "./types";

export interface MentionPickerHandle {
    keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): boolean;
    edited(body: string): void;
    send(body: string): Promise<boolean>;
    recall(body: string, walking: boolean): void;
    sent(): void;
}

export interface MentionPickerProps {
    chat: PeopleChat;
    client: MatronJournalClient;
    disabled: boolean;
    refused?: PendingMessage;
    sending: React.RefObject<Set<string>>;
    body: string;
    textarea: React.RefObject<HTMLTextAreaElement | null>;
    change: (body: string) => void;
    ref: React.Ref<MentionPickerHandle>;
}

export function PeopleMentionPicker({
    chat,
    client,
    disabled,
    refused,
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
    const options = [
        ...[...chat.agents]
            .sort((a, b) => Number(b.mine) - Number(a.mine))
            .map((agent) => ({
                kind: "agent" as const,
                ref: agent.ref,
                name: agentName(agent),
                mine: agent.mine,
                blocked: !agent.mine || agent.state === "removed" || chat.state !== "open",
                reason: !agent.mine
                    ? `only ${peer} can ask it`
                    : chat.state !== "open"
                      ? waiting
                      : agent.state && agent.state !== "active"
                        ? unavailable
                        : undefined,
            })),
        { kind: "person" as const, ref: "peer", name: peer, mine: false, blocked: false, reason: undefined },
    ].filter(
        (option) =>
            !query?.text ||
            sameApostrophes(option.name).toLowerCase().includes(sameApostrophes(query.text).toLowerCase()),
    );
    const enabled = options.filter((option) => !option.blocked);
    const current = active === undefined ? (options[0]?.blocked ? undefined : enabled[0]) : enabled[active];
    const visible = Boolean(!disabled && query && (options.length || (!chat.agents.length && chat.state !== "open")));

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
        if (session) writePeopleMentions(session, convoId, next, spans);
        nextCaret.current = query.start + text.length + 1;
        setQuery(undefined);
        change(next);
    }

    useLayoutEffect(() => {
        if (draft.current.body !== body) {
            draft.current = { body, mentions: session ? readPeopleMentions(session, convoId, body) : [] };
            setQuery(undefined);
        }
        const caret = nextCaret.current;
        if (caret !== undefined) {
            nextCaret.current = undefined;
            textarea.current?.focus();
            textarea.current?.setSelectionRange(caret, caret);
        }
    }, [body, convoId, session, textarea]);

    useEffect(() => {
        if (!session || !refused || body || sending.current.has(convoId)) return;
        const drafts = sessionDrafts(session);
        const saved = drafts.read(convoId);
        if (!saved.ok || saved.text) return;
        const mentions = refused.mentions ?? [];
        draft.current = { body: refused.body, mentions };
        writePeopleMentions(session, convoId, refused.body, mentions);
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
            if (session) writePeopleMentions(session, convoId, next, mentions);
            setActive(undefined);
            setQuery(mentionQuery(next, textarea.current?.selectionStart ?? next.length, mentions));
        },
        async send(text) {
            const error = checkPeopleChatText(text);
            setError(error);
            if (error) return false;
            const explicit = draft.current.body === text ? draft.current.mentions : [];
            const mentions = completePeopleMentions(text, explicit, agent);
            const ok = await client.sendMessage(text, convoId, ...(mentions.length ? ([mentions] as const) : []));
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
            if (!sessionDrafts(session).read(convoId).text) writePeopleMentions(session, convoId, "", []);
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

    return (
        <>
            {error && (
                <div className="mj_ConnectionError" role="alert">
                    {error}
                </div>
            )}
            {visible && (
                <div className="mj_PeoplePicker">
                    <div className="mj_PeopleSectionHeading">Ask an agent</div>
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
                                            (option.mine ? "your agent · answers this message" : "Person")}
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
