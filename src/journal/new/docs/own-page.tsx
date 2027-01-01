/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useState, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../../client";
import { exceedsMarkdownRenderLimit } from "../../markdown";
import type { Session } from "../../types";
import { OwnerEditor } from "./DocumentEditor";
import { hasEditDraft } from "./edit-drafts";
import type { PageEdit } from "./editor/EditorPage";
import { docPath } from "./share-api";
import { useShareView } from "./share-view";
import type { DocVersion } from "./source";

/** The reader's own document: typed in on its page, with the Markdown window for what a page can't do. */
export function useOwnPage({
    client,
    editing,
    account,
    id,
    title,
    updated,
    unsent,
}: {
    client: MatronJournalClient;
    /** Whether documents can be edited here. */
    editing: boolean;
    account: Session;
    /** Undefined for somebody else's document. */
    id?: string;
    title: string;
    updated: () => void;
    /** See `PageEdit`. */
    unsent?: PageEdit["unsent"];
}) {
    const [open, setOpen] = useState(false);
    const [failed, setFailed] = useState(false);
    const path = docPath(id ?? "");
    const joins = useSyncExternalStore(client.subscribe, () => client.getSnapshot().features?.docs_join_saves === true);
    // Journals that take a title from their owner's app came with the list of all documents.
    const named = useSyncExternalStore(client.subscribe, () => client.getSnapshot().features?.docs_list_v1 === true);
    // The text with its private links, which what the other person reads and every shared answer leave out.
    const view = useShareView<DocVersion>(client, account, editing && id ? path : undefined, {
        docId: id,
        enabled: (state) => state.docsEditEnabled === true,
        extra: (frame) => frame.kind === "docs" && (frame.op === "refresh" || frame.doc_id === id),
    });
    const doc = view.state.value;
    const typable = !!doc && !failed && !exceedsMarkdownRenderLimit(doc.markdown);
    const changed = () => {
        view.restart();
        updated();
    };
    const edit: PageEdit | undefined = typable
        ? {
              client,
              account,
              path,
              head: { base: doc.version, markdown: doc.markdown, title: doc.title },
              joins,
              named,
              paused: open,
              unsent,
              markdown: () => setOpen(true),
              saved: changed,
              refused: changed,
              failed: () => setFailed(true),
          }
        : undefined;
    return {
        edit,
        /** Only where the page can't be typed in, or the Markdown window left something unsent. */
        button() {
            const unsent = !!id && hasEditDraft(account, path, false);
            if (!editing || (!unsent && (!doc || typable))) return null;
            return (
                <button type="button" className="mn_DocsAction" onClick={() => setOpen(true)}>
                    {typable ? "View unsent text" : "Edit"}
                </button>
            );
        },
        window: editing && id && open && (
            <OwnerEditor
                client={client}
                account={account}
                id={id}
                title={title}
                close={() => setOpen(false)}
                updated={changed}
            />
        ),
    };
}
