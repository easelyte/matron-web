/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * What the other person asks of the reader's own agent. Their words reach it only when the reader says
 * yes: on the card under a message that names the agent, or from the menu of any other message of theirs.
 */

import React, { useCallback, useMemo } from "react";

import { promptStatus } from "./agent-spawn-card";
import { JournalApiError } from "./api";
import { cleanPeopleChatText } from "./clean-text";
import { useFeedback } from "./feedback";
import { PromptPeopleGlyph } from "./icons";
import { messageAuthor, peerOf, peopleChatError } from "./people-chat-model";
import { ownAgentName } from "./people-chat-to";
import { Row } from "./people-chat-row";
import { useTap } from "./people-own-answer";
import type { JournalEvent, PeopleChat } from "./types";

/** The most messages one answer is for. */
const ASKS_MAX = 5;

export type AnswerAsks = (seqs: number[], decision: "yes" | "no") => Promise<void>;

/** The messages that wait for an answer, by the one their card is under: those written in a row share it. */
export function askCards(chat: PeopleChat, shown: readonly JournalEvent[]): Map<number, JournalEvent[]> {
    const cards = new Map<number, JournalEvent[]>();
    const open = new Set(chat.asks?.map(({ seq }) => seq));
    if (!open.size) return cards;
    let run: JournalEvent[] = [];
    const flush = (): void => {
        if (run.length) cards.set(run.at(-1)!.seq, run);
        run = [];
    };
    for (const event of shown) {
        if (!isTheirs(chat, event)) flush();
        else if (open.has(event.seq) && run.push(event) === ASKS_MAX) flush();
    }
    flush();
    return cards;
}

/** Whether the other person wrote it themselves. */
export function isTheirs(chat: PeopleChat, event: JournalEvent): boolean {
    if (event.type !== "text" || event.sender === "journal") return false;
    const { mine, agent } = messageAuthor(chat, event);
    return !mine && !agent;
}

/** Answers for the reader. One already given on another device is no failure: it is said, and the chat read again. */
export function useAnswerAsks(
    send: (method: "GET" | "POST", path: string, body?: object) => Promise<unknown>,
    apply: (after: PeopleChat) => void,
): AnswerAsks {
    const feedback = useFeedback();
    return useCallback(
        async (seqs, decision) => {
            const answer = (out: unknown): void => apply((out as { people_chat: PeopleChat }).people_chat);
            try {
                answer(await send("POST", "/asks", { seqs, decision }));
            } catch (error) {
                if (!(error instanceof JournalApiError) || error.code !== "decided") throw error;
                feedback?.({ message: "Already answered." });
                answer(await send("GET", ""));
            }
        },
        [send, apply, feedback],
    );
}

export function askError(error: unknown, chat: PeopleChat): string {
    if (error instanceof JournalApiError) {
        if (error.code === "no_agent") return "Your agent isn't set up in this chat.";
        if (error.code === "not_found") return "This message is no longer there.";
    }
    return peopleChatError(error, peerOf(chat).name).message;
}

export const AskCard = React.memo(function AskCard({
    chat,
    asks,
    answer,
}: {
    chat: PeopleChat;
    asks: JournalEvent[];
    /** Absent while nothing can be sent. */
    answer?: AnswerAsks;
}): React.ReactElement {
    const [busy, error, tap] = useTap((reason) => askError(reason, chat));
    const seqs = useMemo(() => asks.map(({ seq }) => seq), [asks]);
    const several = asks.length > 1;
    const button = (label: string, decision: "yes" | "no", of: number[], main = false): React.ReactElement => (
        <button
            type="button"
            className={main ? "mj_PromptOption_affirmative" : undefined}
            disabled={busy || !answer}
            onClick={() => tap(() => answer!(of, decision))}
        >
            {label}
        </button>
    );
    return (
        <Row>
            <div className="mj_PromptCard mj_AskCard mj_PeopleAgentCard mj_PeopleAsk">
                <div className="mj_PromptHeader">
                    <span className="mj_PromptLabel" dir="auto">
                        {peerOf(chat).name} asks {ownAgentName(chat)}
                    </span>
                </div>
                {several &&
                    asks.map(({ seq, payload }) => (
                        <div key={seq} role="group" aria-labelledby={`mj-ask-${seq}`}>
                            <div className="mj_PromptBody">
                                <blockquote className="mj_PromptQuestion" id={`mj-ask-${seq}`} dir="auto">
                                    {cleanPeopleChatText(String(payload.body ?? ""))}
                                </blockquote>
                            </div>
                            <div className="mj_PromptOptions">
                                {button("Yes", "yes", [seq])}
                                {button("No", "no", [seq])}
                            </div>
                        </div>
                    ))}
                <div className="mj_PromptOptions">
                    {button(several ? `Yes to these ${asks.length}` : "Yes, do it", "yes", seqs, true)}
                    {!several && button("No", "no", seqs)}
                </div>
                <div className="mj_PromptBody">
                    <span className="mj_PromptGlyph" aria-hidden="true">
                        <PromptPeopleGlyph />
                    </span>
                    <small>{several ? "Only these messages, one time" : "Only this message, one time"}</small>
                </div>
                {error && promptStatus("failed", error)}
            </div>
        </Row>
    );
});
