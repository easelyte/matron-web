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
 * "Opus, 14:02" above the quote. The quoted text is escaped, so it reads as it did in the message:
 * a `#`, `>`, list marker, backtick or bracket in it stays a character, never markdown.
 *
 * The lists are keyed by account (server and user) and conversation, and emptied when the account
 * changes or signs out, so one account never sees or sends another's quotes.
 */

import { useSyncExternalStore } from "react";

export interface Quote {
    /** Identifies the quote in its conversation's list: the message and the quoted text. */
    key: string;
    /** The list it belongs to: the account and the conversation (quoteDraftKey). */
    draft: string;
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
    /** The quote as the sent text carries it: its markdown quote block (quote-format.ts). */
    block: string;
}

export const MAX_QUOTES = 3;
const EMPTY: readonly Quote[] = [];

/** The message text a send carries: each quote's block, a blank line, then the typed text. */
export function joinQuoted(quotes: readonly Quote[], body: string): string {
    const typed = body.trim();
    return [...quotes.map((quote) => quote.block), ...(typed ? [typed] : [])].join("\n\n");
}

/** A slash command goes out as typed: quotes would hide it from the agent's command handling. */
export const isCommandText = (typed: string): boolean => typed.trimStart().startsWith("/");

/**
 * What a send carries: the quotes waiting in `draft` and the typed text, or the typed text alone
 * when it is a slash command (the quotes then stay for the next message). `sent` is the quotes it
 * took, for clearQuotes once the message is safely queued.
 */
export function quotedSend(draft: string | undefined, typed: string): { text: string; sent: readonly Quote[] } {
    const waiting = quotesFor(draft);
    if (!waiting.length || isCommandText(typed)) return { text: typed, sent: EMPTY };
    return { text: joinQuoted(waiting, typed), sent: waiting };
}

// ---- the per-conversation lists ----

const lists = new Map<string, readonly Quote[]>();
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((listener) => listener());
let account = "";

interface QuoteAccount {
    serverUrl: string;
    userId: number;
}
const accountKey = (session: QuoteAccount | null | undefined): string =>
    session ? `${session.serverUrl}\u0000${session.userId}` : "";

/** The list for a conversation of the signed-in account; undefined when signed out. */
export function quoteDraftKey(
    session: QuoteAccount | null | undefined,
    convoId: string | undefined,
): string | undefined {
    return session && convoId ? `${accountKey(session)}\u0000${convoId}` : undefined;
}

/** Signing out or into another account empties every list. */
export function syncQuoteAccount(session: QuoteAccount | null | undefined): void {
    const next = accountKey(session);
    if (next === account) return;
    account = next;
    if (!lists.size) return;
    lists.clear();
    emit();
}

export function quotesFor(draft: string | undefined): readonly Quote[] {
    return (draft && lists.get(draft)) || EMPTY;
}

/** Adds a quote to its conversation: "duplicate" when it is already there, "full" at MAX_QUOTES. */
export function addQuote(quote: Quote): "added" | "duplicate" | "full" {
    const list = quotesFor(quote.draft);
    if (list.some((entry) => entry.key === quote.key)) return "duplicate";
    if (list.length >= MAX_QUOTES) return "full";
    lists.set(quote.draft, [...list, quote]);
    emit();
    return "added";
}

export function removeQuote(draft: string, key: string): void {
    const list = quotesFor(draft);
    if (!list.some((entry) => entry.key === key)) return;
    lists.set(
        draft,
        list.filter((entry) => entry.key !== key),
    );
    emit();
}

/** Removes the newest quote (Esc in the field); false when there is none. */
export function removeLastQuote(draft: string): boolean {
    const list = quotesFor(draft);
    if (!list.length) return false;
    lists.set(draft, list.slice(0, -1));
    emit();
    return true;
}

/** After a send: drops the quotes it carried, keeping any added while it was in flight. */
export function clearQuotes(draft: string, sent: readonly Quote[] = quotesFor(draft)): void {
    const list = quotesFor(draft);
    const next = list.filter((entry) => !sent.includes(entry));
    if (next.length === list.length) return;
    lists.set(draft, next);
    emit();
}

const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

export function useQuotes(draft: string | undefined): readonly Quote[] {
    return useSyncExternalStore(
        subscribe,
        () => quotesFor(draft),
        () => EMPTY,
    );
}

export function resetQuotesForTests(): void {
    account = "";
    lists.clear();
    emit();
}
