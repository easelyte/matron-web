// "Go to number": jump to a tracker item, mission, milestone or project by its number. The four
// kinds share one per-user number space, so the journal is asked which kind a number names
// (client.lookupNumber) before anything opens. The same lookup puts an exact match at the top of
// the sidebar search when the query is just a number.

import React, { useEffect, useState } from "react";

import type { MatronJournalClient } from "./client";
import { isMacPlatform, modalDialogOpen } from "./jump-to-message";
import type { NumberLookup, NumberLookupKind, NumberLookupOutcome } from "./types";

// The dialog is deferred; number parsing, lookup and search rows still load with the sidebar.
export { GoToNumberDialog } from "./deferred-ui";

/** Keystrokes settle for this long before the search box asks the journal about a number. */
export const NUMBER_SEARCH_DEBOUNCE_MS = 200;

/** "412", "#412" or " # 412 " → 412; anything that is not just a positive number → null. */
export function parseTrackerNumber(text: string): number | null {
    const match = /^#?\s*([0-9]{1,15})$/.exec(text.trim());
    if (!match) return null;
    const num = Number(match[1]);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
}

const KIND_LABEL: Record<NumberLookupKind, string> = {
    item: "Item",
    mission: "Mission",
    milestone: "Milestone",
    project: "Project",
};

/** True for the shortcut that opens the field: ⌘J on a Mac, Ctrl+J elsewhere. */
export function isGoToNumberShortcut(
    event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
    mac: boolean,
): boolean {
    if (event.altKey || event.shiftKey || event.key.toLowerCase() !== "j") return false;
    return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** Binds the shortcut for as long as the host is mounted; `enabled` false leaves the key alone. */
export function useGoToNumberShortcut(client: MatronJournalClient, enabled: boolean): void {
    useEffect(() => {
        if (!enabled) return undefined;
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.defaultPrevented || !isGoToNumberShortcut(event, isMacPlatform())) return;
            // A sheet or dialog owns the keyboard; Search would open beneath it.
            if (modalDialogOpen()) return;
            event.preventDefault();
            // Search does Go to as well: a number typed there comes up first and Enter opens it.
            client.openSearch();
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [client, enabled]);
}

/**
 * Asks the journal what `num` is once the text has settled, and answers `undefined` until the
 * journal has spoken for the number held now: an answer for an earlier number never shows.
 */
export function useNumberLookup(client: MatronJournalClient, num: number | null): NumberLookupOutcome | undefined {
    const [answer, setAnswer] = useState<{ num: number; outcome: NumberLookupOutcome }>();

    useEffect(() => {
        if (num === null) return undefined;
        const controller = new AbortController();
        let current = true;
        const timer = setTimeout(() => {
            void client.lookupNumber(num, controller.signal).then((outcome) => {
                if (current) setAnswer({ num, outcome });
            });
        }, NUMBER_SEARCH_DEBOUNCE_MS);
        return () => {
            current = false;
            clearTimeout(timer);
            controller.abort();
        };
    }, [client, num]);

    return num !== null && answer?.num === num ? answer.outcome : undefined;
}

/** A milestone whose mission is unknown has nowhere to go. */
export const canOpen = (hit: NumberLookup): boolean => hit.kind !== "milestone" || Boolean(hit.mission);

/** The found row, shared by the dialog and the sidebar search. */
export function NumberHitRow({
    hit,
    num,
    onOpen,
}: {
    hit: NumberLookup;
    num: number;
    onOpen: () => void;
}): React.ReactElement {
    const label = `${KIND_LABEL[hit.kind]} #${hit.num ?? num}`;
    return (
        <button
            type="button"
            className="mj_SearchHit"
            aria-label={`Go to ${label}${hit.title ? `: ${hit.title}` : ""}`}
            onClick={onOpen}
        >
            <span className="mj_SearchHit_top">
                <span className="mj_SearchHit_title">{label}</span>
            </span>
            {hit.title ? <span className="mj_SearchHit_snippet">{hit.title}</span> : null}
        </button>
    );
}

/**
 * The exact match for a search that is just a number: one row, above the chat list, opening the
 * item, mission or project that carries it. Rows that merely mention the number still come from
 * the title filter and the message search below. Nothing renders for any other query, for a
 * number nothing carries, or when the journal cannot be asked.
 */
export function NumberSearchResult({
    client,
    query,
}: {
    client: MatronJournalClient;
    query: string;
}): React.ReactElement | null {
    const num = parseTrackerNumber(query);
    const outcome = useNumberLookup(client, num);

    if (num === null || outcome?.status !== "found" || !canOpen(outcome.hit)) return null;
    const { hit } = outcome;
    return (
        <div className="mj_SearchResults mj_NumberSearchResult" data-testid="number-search-result">
            <div className="mj_SearchResults_heading" role="presentation">
                Go to
            </div>
            <NumberHitRow hit={hit} num={num} onOpen={() => client.openNumberHit(hit, num)} />
        </div>
    );
}
