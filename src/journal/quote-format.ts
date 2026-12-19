/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Reply with a quote: how a message becomes a quote, the markdown it sends, and adding and
 * removing quotes (quote-reply.ts has the lists and the send). Only the lazily loaded Reply controls use this, so it stays out of the first load:
 * each quote carries its finished block, and a send just joins them.
 */

import { useSyncExternalStore } from "react";
import { joinQuoted, MAX_QUOTES, type Quote, quotesFor, setQuotes, subscribeQuotes } from "./quote-reply";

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

/**
 * Drops a message's own quote blocks (its lines starting with `>`, outside code fences), so
 * replying to a reply quotes what that message said, not what it quoted.
 */
export function withoutQuoteBlocks(markdown: string): string {
    let fence: string | null = null;
    const kept: string[] = [];
    for (const line of markdown.split(/\r\n?|\n/)) {
        const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
        if (fence) {
            if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
        } else if (marker) fence = marker;
        else if (/^ {0,3}>/.test(line)) continue;
        kept.push(line);
    }
    return kept.join("\n");
}

/**
 * One line of quoted text, escaped so the markdown renderer shows it as written: every character
 * that could start markdown inline (emphasis, code, links, images, html, tables, strikethrough,
 * entities) gets a backslash, and so does a line start that would open a block (heading, quote,
 * list, rule, setext underline). Leading spaces go, so an indent never turns into a code block.
 */
export function escapeQuoteLine(line: string): string {
    let out = line
        .trim()
        .replace(/[\\`*[\]<>|~]/g, "\\$&")
        .replace(/(^|[^\p{L}\p{N}])_|_(?=$|[^\p{L}\p{N}])/gu, (match) => match.replace("_", "\\_"))
        .replace(/&(?=#?[0-9A-Za-z]+;)/g, "\\&")
        .replace(/!(?=\\\[)/g, "\\!");
    out = out
        .replace(/^#/, "\\#")
        .replace(/^([-+])(?=\s|$)/, "\\$1")
        .replace(/^(\d+)([.)])(?=\s|$)/, "$1\\$2")
        .replace(/^([-=])(?=[-=\s]*$)/, "\\$1");
    return out;
}

/** Link text can't hold brackets or line breaks; a name with them keeps the rest. */
const linkText = (text: string): string =>
    text
        .replace(/[[\]\\]/g, "")
        .replace(/\s+/g, " ")
        .trim();

/** A quote's markdown block: the linked attribution, a blank quote line, the escaped text. */
function quoteBlock(quote: Omit<Quote, "key" | "block">): string {
    const lines = quote.text.split("\n").map((line) => (line.trim() ? `> ${escapeQuoteLine(line)}` : ">"));
    const head = `> [${linkText(`${quote.author}, ${quote.time}`)}](${quoteLink(quote.convoId, quote.seq)})`;
    return [head, ">", ...lines].join("\n");
}

/** The message text a send carries: each quote as a markdown quote block, a blank line, the typed text. */
export const formatQuotedMessage = joinQuoted;

export function makeQuote(fields: Omit<Quote, "key" | "text" | "block"> & { text: string }): Quote | null {
    const text = quoteExcerpt(fields.text, fields.passage ? PASSAGE_CHARS : WHOLE_MESSAGE_CHARS);
    if (!text) return null;
    const quote = { ...fields, text };
    return { ...quote, key: `${fields.seq}:${text}`, block: quoteBlock(quote) };
}

// ---- adding and removing (the Reply controls and the chips) ----

const NONE: readonly Quote[] = [];

/** Adds a quote to its conversation: "duplicate" when it is already there, "full" at MAX_QUOTES. */
export function addQuote(quote: Quote): "added" | "duplicate" | "full" {
    const list = quotesFor(quote.draft);
    if (list.some((entry) => entry.key === quote.key)) return "duplicate";
    if (list.length >= MAX_QUOTES) return "full";
    setQuotes(quote.draft, [...list, quote]);
    return "added";
}

export function removeQuote(draft: string, key: string): void {
    const list = quotesFor(draft);
    if (!list.some((entry) => entry.key === key)) return;
    setQuotes(
        draft,
        list.filter((entry) => entry.key !== key),
    );
}

export function useQuotes(draft: string | undefined): readonly Quote[] {
    return useSyncExternalStore(
        subscribeQuotes,
        () => quotesFor(draft),
        () => NONE,
    );
}
