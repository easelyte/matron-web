/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new Search screen's model: turns what the client holds (conversation titles filtered in
 * memory, the journal's `GET /search/all` hits, a Go to lookup) into the sections and rows the
 * screen draws. Pure, so the screen and its tests share it. The search itself is unchanged: the
 * same fields, the same request, the same order as the current Search page.
 */

import { displayRawTitle } from "../../SessionTag";
import { snippetText } from "../../plain-text";
import { snippetBeyondTitle } from "../../tracker/SearchPage";
import type {
    Conversation,
    GlobalSearchChat,
    GlobalSearchKind,
    GlobalSearchResult,
    NumberLookup,
    NumberLookupKind,
} from "../../types";

/** The kind chips, in the design's order. `chats` are conversation titles, `messages` their text. */
export type SearchFilter = "all" | "chats" | GlobalSearchKind | "messages";

export const SEARCH_FILTERS: ReadonlyArray<{ key: SearchFilter; label: string }> = [
    { key: "all", label: "All" },
    { key: "chats", label: "Chats" },
    { key: "item", label: "Items" },
    { key: "mission", label: "Missions" },
    { key: "project", label: "Projects" },
    { key: "memory", label: "Memories" },
    { key: "messages", label: "Messages" },
];

export type SearchSectionKey = "goto" | "chats" | GlobalSearchKind | "messages";
export type SearchRowIcon = "chat" | "item" | "mission" | "project" | "memory";

/** A piece of text with `**…**` match markers, or plain text to highlight the query's words in. */
export type SearchText = { marked: string } | { plain: string };

/** What a row opens, handed back to the mount, which turns it into a client call. */
export type SearchTarget =
    | { kind: "conversation"; id: string }
    | { kind: "chat"; chat: GlobalSearchChat }
    | { kind: "result"; result: GlobalSearchResult }
    | { kind: "number"; hit: NumberLookup; num: number };

export interface SearchRow {
    key: string;
    icon: SearchRowIcon;
    title: SearchText;
    meta: SearchText | null;
    /** How a fuzzy hit was found ("similar meaning"); strict matches carry none. */
    why: string | null;
    target: SearchTarget;
}

export interface SearchSection {
    key: SearchSectionKey;
    title: string;
    rows: SearchRow[];
}

/** How a hit was found, in words; the strict tiers need no label (as on the current page). */
export const WHY_LABEL: Readonly<Record<string, string>> = {
    stemmed: "similar words",
    similar: "similar meaning",
    some_words: "some words",
};

const KIND_TITLE: Record<GlobalSearchKind, string> = {
    item: "Items",
    mission: "Missions",
    project: "Projects",
    memory: "Memories",
};

const KIND_WORD: Record<GlobalSearchKind, string> = {
    item: "Item",
    mission: "Mission",
    project: "Project",
    memory: "Memory",
};

const NUMBER_WORD: Record<NumberLookupKind, string> = {
    item: "Item",
    mission: "Mission",
    milestone: "Milestone",
    project: "Project",
};

const NUMBER_ICON: Record<NumberLookupKind, SearchRowIcon> = {
    item: "item",
    mission: "mission",
    milestone: "mission",
    project: "project",
};

function sentence(text: string): string {
    const words = text.replace(/_/g, " ").trim();
    return words ? words[0].toUpperCase() + words.slice(1) : words;
}

/**
 * Go to for a query that is a bare number: `looking` while the journal is asked, `found` with what
 * carries the number, `none` when nothing does, `failed` when the journal could not be asked.
 */
export type GoToState =
    | { status: "looking"; num: number }
    | { status: "found"; num: number; hit: NumberLookup }
    | { status: "none"; num: number }
    | { status: "failed"; num: number };

/** The Go to row for a number the journal found. */
export function numberRow(hit: NumberLookup, num: number): SearchRow {
    const shown = hit.num ?? num;
    return {
        key: `goto:${shown}`,
        icon: NUMBER_ICON[hit.kind],
        title: { plain: hit.title ? `#${shown} ${hit.title}` : `#${shown}` },
        meta: { plain: NUMBER_WORD[hit.kind] },
        why: null,
        target: { kind: "number", hit, num },
    };
}

export function conversationRow(conversation: Conversation): SearchRow {
    return {
        key: `conversation:${conversation.id}`,
        icon: "chat",
        title: { plain: displayRawTitle(conversation.title.trim()) || "Untitled" },
        meta: conversation.snippet ? { plain: snippetText(conversation.snippet) } : null,
        why: null,
        target: { kind: "conversation", id: conversation.id },
    };
}

export function resultRow(result: GlobalSearchResult): SearchRow {
    const { kind, num, name } = result;
    const title = kind === "memory" ? (name ?? result.title) : num != null ? `#${num} ${result.title}` : result.title;
    const beyond = result.snippet ? snippetBeyondTitle(result.snippet, [name, result.title]) : null;
    const meta: SearchText | null = beyond
        ? { marked: beyond }
        : kind === "memory"
          ? name
              ? { plain: result.title }
              : null
          : { plain: result.state ? `${KIND_WORD[kind]} · ${sentence(result.state)}` : KIND_WORD[kind] };
    return {
        key: `${kind}:${result.id}`,
        icon: kind,
        title: { plain: title },
        meta,
        why: WHY_LABEL[result.why] ?? null,
        target: { kind: "result", result },
    };
}

export function chatRow(chat: GlobalSearchChat): SearchRow {
    const count = chat.count > 1 ? ` · ${chat.count} messages` : "";
    return {
        key: `chat:${chat.convo_id}`,
        icon: "chat",
        title: { plain: `${displayRawTitle(chat.title?.trim() || "") || "Untitled"}${count}` },
        meta: { marked: chat.top.excerpt },
        why: null,
        target: { kind: "chat", chat },
    };
}

/** True when a row in this section shows under the chosen chip. Go to shows under All only. */
export function sectionShown(filter: SearchFilter, section: SearchSectionKey): boolean {
    if (filter === "all") return true;
    return filter === section;
}

/** The page's sections, in the design's order, empty ones left out. */
export function buildSections({
    filter,
    number,
    titles,
    results,
    chats,
    coordinatorId,
}: {
    filter: SearchFilter;
    number: GoToState | null;
    titles: Conversation[];
    results: GlobalSearchResult[];
    chats: GlobalSearchChat[];
    coordinatorId?: string | null;
}): SearchSection[] {
    const sections: SearchSection[] = [];
    const add = (key: SearchSectionKey, title: string, rows: SearchRow[]): void => {
        if (rows.length > 0 && sectionShown(filter, key)) sections.push({ key, title, rows });
    };
    add("goto", "Go to", number?.status === "found" ? [numberRow(number.hit, number.num)] : []);
    add(
        "chats",
        "Chats",
        titles.map((conversation) => {
            const row = conversationRow(conversation);
            if (conversation.id === coordinatorId) row.title = { plain: "Coordinator" };
            return row;
        }),
    );
    for (const kind of ["item", "mission", "project", "memory"] as const) {
        add(kind, KIND_TITLE[kind], results.filter((result) => result.kind === kind).map(resultRow));
    }
    add(
        "messages",
        "Messages",
        chats.map((chat) => {
            const row = chatRow(chat);
            if (chat.convo_id === coordinatorId) row.title = { plain: "Coordinator" };
            return row;
        }),
    );
    return sections;
}

/**
 * The pattern that finds the query's words in plain text, built once per query (not per row):
 * case-insensitive, as the title filter matches them, longest word first so "heartbeat" wins over
 * "heart" at the same place. Null for a query with no words.
 */
export function queryPattern(query: string): RegExp | null {
    const words = query
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (words.length === 0) return null;
    words.sort((a, b) => b.length - a.length);
    return new RegExp(`(${words.join("|")})`, "i");
}

/** Splits plain text where the pattern matches, for highlighting: odd entries are matches. */
export function splitMatches(text: string, pattern: RegExp | null): string[] {
    return pattern ? text.split(pattern) : [text];
}

/**
 * Splits a journal snippet at its `**…**` match markers: odd entries are matches. The journal
 * pairs its markers, but a snippet cut short can end on a lone "**" (or the matched text itself
 * may hold one); that one is kept as literal text rather than highlighting everything after it.
 */
export function splitMarked(text: string): string[] {
    const parts = text.split("**");
    // An even count of parts means an odd count of markers: the last marker has no partner.
    if (parts.length % 2 === 0) {
        const tail = parts.pop()!;
        parts[parts.length - 1] += `**${tail}`;
    }
    return parts;
}
