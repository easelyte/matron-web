/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The title beside a tracker link. Agents sometimes link a real number that is not the one they
// meant, and a bare `#412` gives the reader no way to tell. So every tracker link in rendered
// markdown that does not already name its target shows what its number really is: its kind and
// title. A link whose text carries the right title gets no chip. A link whose text names a
// different title keeps the plain chip and says so in its tooltip; a number that does not exist
// gets a plain "not found" chip. Neither is flagged in red: the record is real, or just unknown.

import React, { useContext, useEffect, useState } from "react";

import type { ItemRefKind } from "./new/chats/item-ref";
import type { NumberLookupOutcome } from "./types";

/** Looks a link up: `user` from a `/u/<name>/<n>` link, or null for an own-number link. */
export type TrackerLinkInfo = (user: string | null, num: number) => Promise<NumberLookupOutcome>;

/** Provided where markdown renders for the signed-in user (MatronJournalClient.trackerLinkInfo). */
export const TrackerLinkInfoContext = React.createContext<TrackerLinkInfo | undefined>(undefined);

const STOPWORDS = new Set([
    "a",
    "an",
    "the",
    "of",
    "to",
    "for",
    "and",
    "or",
    "on",
    "in",
    "at",
    "by",
    "with",
    "from",
    "is",
    "it",
    "this",
    "that",
    "item",
    "one",
    "new",
]);

// Words a link label uses without naming anything ("click here", "read more").
const GENERIC = new Set([
    "here",
    "click",
    "read",
    "more",
    "see",
    "link",
    "open",
    "view",
    "details",
    "this",
    "that",
    "it",
]);

// An address in a title is one word, compared whole and as written (paths are case-sensitive): its
// pieces (https, the host, the path's words) would otherwise match any other title that carries an
// address on the same site.
const URL_IN_TITLE_RE = /[a-z][a-z0-9+.-]*:\/\/[^\s<>"'[\]]+/giu;

// The address as written, without what wraps or follows it: a full stop, a trailing slash, or a
// closing parenthesis it did not open ("(see https://…)"). A trailing "..." becomes "…": cut short.
function trimAddress(text: string): string {
    let t = text;
    // One character at a time, so "..." is seen wherever it ends up last: "(https://…/pull/1...)"
    // and "https://…/pull/1...," are both cut short.
    for (;;) {
        if (t.endsWith("...")) t = `${t.slice(0, -3)}…`;
        else if (/[.,;:!?/]$/u.test(t)) t = t.slice(0, -1);
        else if (t.endsWith(")") && t.split("(").length < t.split(")").length) t = t.slice(0, -1);
        else return t;
    }
}

function plainWords(text: string): string[] {
    return text
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
}

function tokens(text: string): string[] {
    const plain = text.normalize("NFKD").replace(/\p{M}+/gu, "");
    const out: string[] = [];
    let last = 0;
    for (const m of plain.matchAll(URL_IN_TITLE_RE)) {
        out.push(...plainWords(plain.slice(last, m.index)));
        out.push(trimAddress(m[0]));
        last = m.index + m[0].length;
    }
    out.push(...plainWords(plain.slice(last)));
    return out;
}

const isAddress = (t: string): boolean => t.includes("://");

// The same address, or one cut short with an ellipsis and the address it starts: ".../pull/1" is
// not ".../pull/10", ".../pu…" is.
function sameAddress(t: string, x: string | undefined): boolean {
    return t === x || (t.endsWith("…") && !!x && isAddress(x) && x.startsWith(t.slice(0, -1)));
}

function sameWord(a: string, b: string): boolean {
    if (a === b) return true;
    if (isAddress(a) || isAddress(b)) return false;
    return Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a));
}

/**
 * Does a title written in a link name this record? The same rule the bridge checks agents' links
 * with: a prefix (the last word possibly cut short), an abbreviation, or a paraphrase that keeps
 * most of the words passes; a title about something else does not, and neither does one naming an
 * address the record's title does not have.
 */
export function titleMatches(written: string, actual: string): boolean {
    const w = tokens(written);
    const a = tokens(actual);
    if (!w.length || !a.length) return false;
    // An address names one thing: every address written must be in the title.
    if (!w.every((t) => !isAddress(t) || a.some((x) => sameAddress(t, x)))) return false;
    const atPosition = (t: string, i: number): boolean =>
        isAddress(t) ? sameAddress(t, a[i]) : t === a[i] || (i === w.length - 1 && a[i].startsWith(t));
    if (w.length <= a.length && w.every(atPosition)) return true;
    // Most of the written words appear in the title (each address already does).
    const content = w.filter((t) => !STOPWORDS.has(t));
    const words = content.length ? content : w;
    const hits = words.filter((t) => isAddress(t) || a.some((x) => sameWord(t, x))).length;
    return hits >= Math.min(2, words.length) && hits / words.length >= 0.6;
}

/**
 * Does a link's text say which record it means? A number does, an address does, and so do two or
 * more words beyond the stopwords and pointing words ("here", "read more").
 */
function claims(written: { num: number | null; title: string }): boolean {
    const words = tokens(written.title);
    return (
        written.num !== null ||
        words.some(isAddress) ||
        words.filter((t) => !STOPWORDS.has(t) && !GENERIC.has(t)).length >= 2
    );
}

const TEXT_RE =
    /^(?:(?:item|mission|milestone|project|question|task|decision|notice)\s+)?#([1-9][0-9]{0,14})(?![\p{L}\p{N}])(.*)$/iu;

/** The number and title written in a link's text: "#12 Title", "item #12: Title", "Title". */
export function writtenLink(text: string): { num: number | null; title: string } {
    // A link whose text is a URL (an autolinked `matron://item/68` or `/u/…` link) names no
    // title: it is a bare link.
    if (/^[a-z][a-z0-9+.-]*:\/\/\S*$/i.test(text.trim())) return { num: null, title: "" };
    const plain = text.replace(/[*_`~]+/g, " ").trim();
    const match = TEXT_RE.exec(plain);
    const title = (match ? match[2] : plain)
        .trim()
        .replace(/^[\s:–—\-·|,.(]+/u, "")
        .replace(/\)+$/u, "")
        .trim()
        .replace(/^["'“‘«]+|["'”’»]+$/gu, "")
        .trim();
    return { num: match ? Number(match[1]) : null, title };
}

interface TrackerLinkProps {
    user: string | null;
    num: number;
    linkText: string;
    /** The record pill of the new look; without it the link keeps its text and gets a chip. */
    ItemRef?: React.ComponentType<{ num?: number; title?: string; kind?: ItemRefKind }>;
    anchor: React.AnchorHTMLAttributes<HTMLAnchorElement>;
    children?: React.ReactNode;
}

/**
 * A tracker link: what its number points at. A record the journal names (kind and title) is its
 * pill, once, in place of the link's words. Anything else keeps the link's words: a number that
 * cannot be resolved gets a quiet "not found" chip; a lookup that failed, or has not answered yet,
 * adds nothing. Where the link's words differ from the record's title, the difference is the
 * link's tooltip, so keyboard focus can reveal it as well.
 */
export function TrackerLink({ user, num, linkText, ItemRef, anchor, children }: TrackerLinkProps): React.ReactElement {
    const info = useContext(TrackerLinkInfoContext);
    const [outcome, setOutcome] = useState<NumberLookupOutcome | null>(null);

    useEffect(() => {
        if (!info) return;
        let live = true;
        info(user, num).then(
            (result) => {
                if (live) setOutcome(result);
            },
            () => {
                if (live) setOutcome({ status: "failed" });
            },
        );
        return () => {
            live = false;
        };
    }, [info, user, num]);

    if (ItemRef && outcome?.status === "found" && outcome.hit.title) {
        return (
            // The glyph says the kind only to the eye, so the link's name says it in words.
            <a {...anchor} aria-label={`${outcome.hit.kind} #${num} ${outcome.hit.title}`}>
                <ItemRef num={num} title={outcome.hit.title} kind={outcome.hit.kind} />
            </a>
        );
    }
    const target = legacyTarget(outcome, num, linkText);
    return (
        <a {...anchor} title={target?.hint ?? anchor.title}>
            {target?.label
                ? withTail(children, <span className="mj_TrackerLinkTarget">{target.label}</span>)
                : children}
        </a>
    );
}

/** The link's words as a head that wraps and a tail, its last word and the chip, that does not. */
function withTail(children: React.ReactNode, chip: React.ReactElement): React.ReactNode {
    const nodes = React.Children.toArray(children);
    const last = nodes.pop();
    const [, head = "", word = last] = typeof last === "string" ? (/^([^]*\s)?(\S*)$/u.exec(last) ?? []) : [];
    return (
        <>
            {nodes.length || head ? (
                <span className="mj_TrackerLinkHead">
                    {nodes}
                    {head}
                </span>
            ) : null}
            <span className="mj_TrackerLinkTail">
                {word}
                {chip}
            </span>
        </>
    );
}

function legacyTarget(
    outcome: NumberLookupOutcome | null,
    num: number,
    linkText: string,
): { label: string | null; hint?: string } | null {
    if (!outcome || outcome.status === "failed") return null;
    if (outcome.status === "none") {
        return { label: "not found", hint: `#${num} does not exist, or is not visible to you` };
    }
    const { kind, title } = outcome.hit;
    const written = writtenLink(linkText);
    const wrongNumber = written.num !== null && written.num !== num;
    if (!title) {
        return wrongNumber
            ? { label: kind, hint: `This link says #${written.num} but goes to #${num}.` }
            : { label: kind };
    }
    // The link already says what it points at: a chip would only repeat it. A label like "here" or
    // a lone word that happens to start the title says nothing, so it keeps the chip.
    const claimed = claims(written);
    if (!wrongNumber && claimed && written.title && titleMatches(written.title, title)) return null;
    // Link text that names something ("#12 Some title", or a few words) and does not match gets
    // the difference in the tooltip only; a label like "here" or "read more" is no claim at all.
    let hint = title;
    if (wrongNumber) hint = `This link says #${written.num} but goes to #${num}, the ${kind} "${title}".`;
    else if (claimed && written.title) hint = `#${num} is not "${written.title}": it is the ${kind} "${title}".`;
    return { label: `${kind} · ${title}`, hint };
}
