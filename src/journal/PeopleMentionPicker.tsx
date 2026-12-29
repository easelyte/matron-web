/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { editMentions, mentionQuery, trimMentions } from "./people-mentions";
import { agentName, peerOf } from "./people-chat-model";
import { Portrait } from "./people-portrait";
import type { PeopleChat, PeopleMention } from "./types";

export interface MentionPickerHandle {
    keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): boolean;
    edited(body: string): void;
    spans(body: string): PeopleMention[];
}

export interface MentionPickerProps {
    chat: PeopleChat;
    body: string;
    textarea: React.RefObject<HTMLTextAreaElement | null>;
    change: (body: string) => void;
    ref: React.Ref<MentionPickerHandle>;
}

export function PeopleMentionPicker({ chat, body, textarea, change, ref }: MentionPickerProps) {
    const id = useId();
    const [query, setQuery] = useState<ReturnType<typeof mentionQuery>>();
    const [active, setActive] = useState<number>();
    const draft = useRef({ body, mentions: [] as PeopleMention[] });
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
                reason: !agent.mine
                    ? `${agentName(agent)} · only ${peer} can ask it`
                    : chat.state !== "open"
                      ? waiting
                      : agent.state && agent.state !== "active"
                        ? unavailable
                        : undefined,
            })),
        { kind: "person" as const, ref: "peer", name: peer, mine: false, reason: undefined },
    ].filter((option) => !query?.text || option.name.toLowerCase().includes(query.text.toLowerCase()));
    const enabled = options.filter((option) => !option.reason);
    const current = active === undefined ? (options[0]?.reason ? undefined : enabled[0]) : enabled[active];
    const visible = Boolean(query && (options.length || (!chat.agents.length && chat.state !== "open")));

    function select(option: (typeof options)[number]): void {
        const input = textarea.current;
        if (!query || !input || option.reason) return;
        const end = input.selectionEnd;
        const text = `@${option.name}`;
        const suffix = body.slice(end);
        const insert = text + (suffix && /^\s/.test(suffix) ? "" : " ");
        const next = body.slice(0, query.start) + insert + suffix;
        const spans = editMentions(body, next, draft.current.mentions, [query.start, end]);
        spans.push({ kind: option.kind, ref: option.ref, start: query.start, len: text.length });
        draft.current = { body: next, mentions: spans };
        nextCaret.current = query.start + text.length + 1;
        setQuery(undefined);
        change(next);
    }

    useLayoutEffect(() => {
        if (draft.current.body !== body) {
            draft.current = { body, mentions: [] };
            setQuery(undefined);
        }
        const caret = nextCaret.current;
        if (caret !== undefined) {
            nextCaret.current = undefined;
            textarea.current?.focus();
            textarea.current?.setSelectionRange(caret, caret);
        }
    }, [body, textarea]);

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
            const mentions = editMentions(draft.current.body, next, draft.current.mentions, selection.current);
            selection.current = undefined;
            draft.current = { body: next, mentions };
            setActive(undefined);
            setQuery(mentionQuery(next, textarea.current?.selectionStart ?? next.length, mentions));
        },
        spans(text) {
            return draft.current.body === text ? trimMentions(text, draft.current.mentions) : [];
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

    if (!visible) return null;
    return (
        <div className="mj_PeoplePicker">
            <div className="mj_PeopleSectionHeading">Ask an agent</div>
            <div role="listbox" aria-label="Mentions" id={id}>
                {!chat.agents.length && chat.state !== "open" && <div role="status">{waiting}</div>}
                {options.map((option, index) => (
                    <div
                        id={`${id}-${index}`}
                        key={option.ref}
                        role="option"
                        aria-disabled={Boolean(option.reason)}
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
                                {option.reason ?? (option.mine ? "your agent · answers this message" : "Person")}
                            </small>
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
}
