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

import type { JournalEvent } from "./types";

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
    /** The quote as the sent text carries it: its markdown quote block (quote-lists.ts). */
    block: string;
}

export const MAX_QUOTES = 3;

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

export interface QuotedSend {
    text: string;
    sent: readonly Quote[];
    /** Clears the quotes the send took, once the message is safely queued. */
    drop: () => void;
}

type ReplyRequest = { event: JournalEvent; origin?: HTMLElement };

/**
 * The lists themselves live with the Reply controls (quote-lists.ts), which fill this in when
 * they load. A quote only comes from those controls, so until then there is none to send or clear.
 */
export const quoteLists: {
    account: string;
    send?: (draft: string | undefined, typed: string) => QuotedSend;
    removeLast?: (draft: string) => boolean;
    clear?: () => void;
    reply?: (request: ReplyRequest) => void;
    /** Replies made while the layer's chunk is still loading. */
    pending: ReplyRequest[];
} = { account: "", pending: [] };

/** Deliver Reply to the layer, or queue it until the layer has loaded. */
export function requestQuoteReply(event: JournalEvent, origin?: HTMLElement): void {
    const request = { event, origin };
    if (quoteLists.reply) quoteLists.reply(request);
    else quoteLists.pending.push(request);
}

export function replyFromMenu(event: JournalEvent): void {
    requestQuoteReply(event);
}

/**
 * What a send carries: the quotes waiting in `draft` and the typed text, or the typed text alone
 * when it is a slash command (the quotes then stay for the next message).
 */
export const quotedSend = (draft: string | undefined, typed: string): QuotedSend =>
    quoteLists.send?.(draft, typed) ?? { text: typed, sent: [], drop: () => undefined };

/** Removes the newest quote (Esc in the field); false when there is none. */
export const removeLastQuote = (draft: string): boolean => quoteLists.removeLast?.(draft) ?? false;

/** Signing out or into another account empties every list. */
export function syncQuoteAccount(session: QuoteAccount | null | undefined): void {
    const next = accountKey(session);
    if (next === quoteLists.account) return;
    // Leaving an account empties its lists; arriving from none (the page's first sync) has none to empty.
    if (quoteLists.account) quoteLists.clear?.();
    quoteLists.account = next;
}
