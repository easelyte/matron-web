/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MatronJournalClient } from "../../client";
import type { ServerFrame, Session } from "../../types";
import { cardsRoot, sharedRoot, type ShareCard, type SharedSummary } from "./share-api";
import { shareRevision, useShareView } from "./share-view";

type Rows = { cards: ShareCard; shares: SharedSummary };
type Lists = { [K in keyof Rows]?: Map<string, Rows[K]> };
const lists = new WeakMap<Session, Lists>();
export const partialShares = "Some documents couldn't be loaded";

export function useShareList<K extends keyof Rows>(
    client: MatronJournalClient,
    account: Session | undefined,
    key: K,
    extra?: (frame: ServerFrame) => boolean,
) {
    const path = key === "cards" ? cardsRoot : sharedRoot;
    const { state, refresh } = useShareView<{ rows: Map<string, Rows[K]>; incomplete: boolean }>(
        client,
        account,
        path,
        {
            async load(api, signal) {
                const incoming = new Map<string, Rows[K]>();
                const cursors = new Set<string>();
                let incomplete = false;
                let cursor: string | null = null;
                do {
                    if (cursor) cursors.add(cursor);
                    const page: Record<K, Rows[K][]> & { incomplete?: boolean; next_cursor: string | null } = await api(
                        path + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
                        { signal },
                    );
                    incomplete ||= !!page.incomplete;
                    for (const row of page[key]) incoming.set("id" in row ? row.id : row.share_id, row);
                    cursor = page.next_cursor;
                    if (cursor && cursors.has(cursor)) {
                        incomplete = true;
                        break;
                    }
                } while (cursor && !signal.aborted);
                if (signal.aborted || !account) return { rows: incoming, incomplete };
                const cached = lists.get(account);
                const rows = new Map(incomplete ? cached?.[key] : undefined);
                incoming.forEach((value, id) => rows.set(id, value));
                rows.forEach((row, id) => {
                    if (shareRevision(account, row.share_id)?.ended) rows.delete(id);
                });
                lists.set(account, { ...cached, [key]: rows });
                return { rows, incomplete };
            },
            removeEnded(value, shareId) {
                const rows = new Map(value.rows);
                for (const [id, row] of rows) if (row.share_id === shareId) rows.delete(id);
                return { ...value, rows };
            },
            extra,
        },
    );
    return { state, refresh, rows: state.value?.rows, incomplete: state.value?.incomplete };
}
