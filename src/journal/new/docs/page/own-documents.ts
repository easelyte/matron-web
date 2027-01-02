/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MatronJournalClient } from "../../../client";
import type { Session } from "../../../types";
import { readPages } from "../share-list";
import { useShareView } from "../share-view";
import type { DeletedDocument, OwnDocument } from "./model";

/** Every document of the reader's own, read again whenever one changes or is shared. */
export function useOwnDocuments(client: MatronJournalClient, account: Session | undefined) {
    return useShareView<{ rows: OwnDocument[]; incomplete: boolean }>(client, account, "/docs?scope=mine", {
        enabled: (state) => state.features?.docs_list_v1 === true,
        extra: (frame) => frame.kind === "docs",
        load: (api, signal) => readPages<OwnDocument>(api, "/docs?scope=mine", "docs", signal),
    });
}

/** What the reader can still bring back, read again whenever that changes. */
export function useDeletedDocuments(client: MatronJournalClient, account: Session | undefined) {
    return useShareView<{ docs: DeletedDocument[] }>(client, account, "/docs/deleted", {
        enabled: (state) => state.features?.docs_deleted_v1 === true,
        extra: (frame) => frame.kind === "docs_deleted",
    });
}
