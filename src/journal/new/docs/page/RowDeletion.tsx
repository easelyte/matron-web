/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useRef } from "react";

import type { MatronJournalClient } from "../../../client";
import type { Session } from "../../../types";
import { type Removal, removeDocument, useDeletion } from "../Deletion";
import type { ShareApi } from "../share-api";
import type { OwnDocument } from "./model";

/** Asks about a document of the list, and then deletes it. */
export function RowDeletion({
    client,
    account,
    api,
    doc: { doc_id: id, title, version },
    changed,
    deleted,
    close,
}: {
    client: MatronJournalClient;
    account: Session;
    api: ShareApi;
    doc: OwnDocument;
    /** The list is behind: somebody has changed the document since. */
    changed: () => void;
    deleted: () => void;
    close: () => void;
}): React.ReactNode {
    const removal = useRef<Removal>(undefined);
    return useDeletion(
        { id, title, version },
        async (doc) => {
            const result = await removeDocument(api, removal, doc);
            if (result === "stale") changed();
            else if (!result) deleted();
            return result;
        },
        client,
        account,
        { asked: true, closed: close, refresh: changed },
    ).sheet;
}
