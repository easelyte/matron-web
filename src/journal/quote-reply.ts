/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Reply with a quote: the quotes waiting above a conversation's composer, and the text they add to
 * the message when it is sent.
 *
 * A quote is a whole message (Reply on a message) or a passage selected inside one. Each
 * conversation keeps its own list, up to MAX_QUOTES, for as long as the page is open: switching
 * chats keeps each chat's quotes, a send takes them with it.
 *
 * On send the message text is plain markdown: one quote block per quote, then a blank line, then
 * the typed text. A block starts with the attribution — who wrote the message and when — linked to
 * the message (`matron://convo/<id>#seq-<seq>`), then the quoted text:
 *
 *     > [Opus, 14:02](matron://convo/c1#seq-42)
 *     >
 *     > The build is ready.
 *
 *     Ship it.
 *
 * The link is for the agent: it names the conversation and the message's sequence number. The app
 * renders it as plain text (it activates only bare `matron://convo/<id>` links), so readers see
 * "Opus, 14:02" above the quote.
 */

import { useSyncExternalStore } from "react";

export interface Quote {
    /** Identifies the quote in its conversation's list: the message and the quoted text. */
    key: string;
    convoId: string;
    seq: number;
    /** Who wrote the message, as the sent text names them. */
    author: string;
    /** Who wrote it, as the chip shows it ("You" for your own messages). */
    label: string;
    /** When it was written, as the timeline shows it. */
    time: string;
    /** The quoted text: the passage, or the start of the whole message. */
    text: string;
    passage: boolean;
}

export const MAX_QUOTES = 3;
/** A whole message quotes at most this many characters; a selected passage quotes as selected. */
export const WHOLE_MESSAGE_CHARS = 280;
/** A selected passage is capped too, so one huge selection can't swamp the message. */
export const PASSAGE_CHARS = 2000;

/** Collapses runs of blank lines and cuts the text at a word boundary, with an ellipsis. */
export function quoteExcerpt(text: string, max: number): string {
    const clean = text
        .replace(/\r\n?/g, "\n")
        .replace(/[^\S\n]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    if (clean.length <= max) return clean;
    const cut = clean.slice(0, max);
    const space = cut.search(/\s\S*$/);
    return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:]+$/, "")}…`;
}

/** The link to a message the agent can read: its conversation and its sequence number. */
export function quoteLink(convoId: string, seq: number): string {
    return `matron://convo/${encodeURIComponent(convoId)}#seq-${seq}`;
}

/** Link text can't hold brackets or line breaks; a name with them keeps the rest. */
const linkText = (text: string): string =>
    text
        .replace(/[[\]\\]/g, "")
        .replace(/\s+/g, " ")
        .trim();

/** The message text a send carries: each quote as a markdown quote block, a blank line, the typed text. */
export function formatQuotedMessage(quotes: readonly Quote[], body: string): string {
    const blocks = quotes.map((quote) => {
        const lines = quote.text.split("\n").map((line) => (line.trim() ? `> ${line.trimEnd()}` : ">"));
        const head = `> [${linkText(`${quote.author}, ${quote.time}`)}](${quoteLink(quote.convoId, quote.seq)})`;
        return [head, ">", ...lines].join("\n");
    });
    const typed = body.trim();
    return [...blocks, ...(typed ? [typed] : [])].join("\n\n");
}

export function makeQuote(fields: Omit<Quote, "key" | "text"> & { text: string }): Quote | null {
    const text = quoteExcerpt(fields.text, fields.passage ? PASSAGE_CHARS : WHOLE_MESSAGE_CHARS);
    if (!text) return null;
    return { ...fields, text, key: `${fields.seq}:${text}` };
}

// ---- the per-conversation lists ----

const lists = new Map<string, readonly Quote[]>();
const listeners = new Set<() => void>();
const EMPTY: readonly Quote[] = [];
const emit = (): void => listeners.forEach((listener) => listener());

export function quotesFor(convoId: string | undefined): readonly Quote[] {
    return (convoId && lists.get(convoId)) || EMPTY;
}

/** Adds a quote to its conversation: "duplicate" when it is already there, "full" at MAX_QUOTES. */
export function addQuote(quote: Quote): "added" | "duplicate" | "full" {
    const list = quotesFor(quote.convoId);
    if (list.some((entry) => entry.key === quote.key)) return "duplicate";
    if (list.length >= MAX_QUOTES) return "full";
    lists.set(quote.convoId, [...list, quote]);
    emit();
    return "added";
}

export function removeQuote(convoId: string, key: string): void {
    const list = quotesFor(convoId);
    if (!list.some((entry) => entry.key === key)) return;
    lists.set(
        convoId,
        list.filter((entry) => entry.key !== key),
    );
    emit();
}

/** Removes the newest quote (Esc in the field); false when there is none. */
export function removeLastQuote(convoId: string): boolean {
    const list = quotesFor(convoId);
    if (!list.length) return false;
    lists.set(convoId, list.slice(0, -1));
    emit();
    return true;
}

/** After a send: drops the quotes it carried, keeping any added while it was in flight. */
export function clearQuotes(convoId: string, sent: readonly Quote[] = quotesFor(convoId)): void {
    const list = quotesFor(convoId);
    const next = list.filter((entry) => !sent.includes(entry));
    if (next.length === list.length) return;
    lists.set(convoId, next);
    emit();
}

const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

export function useQuotes(convoId: string | undefined): readonly Quote[] {
    return useSyncExternalStore(
        subscribe,
        () => quotesFor(convoId),
        () => EMPTY,
    );
}

export function resetQuotesForTests(): void {
    lists.clear();
    emit();
}
