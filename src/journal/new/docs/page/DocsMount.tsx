/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useContext, useEffect, useState } from "react";

import type { MatronJournalClient } from "../../../client";
import type { ClientState, Session } from "../../../types";
import { useMinuteClock } from "../../../use-minute-clock";
import { MoreNavigationContext } from "../../shell/routes";
import type { SharedSummary } from "../share-api";
import { partialShares, useShareList } from "../share-list";
import { leavePages } from "../editor/save-state";
import { shareRevision } from "../share-view";
import { useShareWrites } from "../share-write";
import { DocsScreen } from "./DocsScreen";
import { DeletedDocs } from "./DeletedDocs";
import { type DeletedDocument, type DocsRow, docsRows, type OwnDocument } from "./model";
import { RowDeletion } from "./RowDeletion";
import { OpenDocument } from "./OpenDocument";
import { useOwnDocuments } from "./own-documents";

/** The lists as last read, so that coming back to the page shows them at once. */
const known = new WeakMap<Session, { own?: OwnDocument[]; shares?: SharedSummary[] }>();

/** The Docs page on the live client: the reader's own documents and the ones shared with them. */
export default function DocsMount({
    client,
    state,
}: {
    client: MatronJournalClient;
    state: ClientState;
}): React.ReactElement | null {
    const account = state.session ?? undefined;
    // The journal can come back without the page.
    const listed = state.features?.docs_list_v1 === true;
    useEffect(() => {
        if (!listed) client.closeTrackerView();
    }, [client, listed]);
    const closeTo = useContext(MoreNavigationContext)?.closeTo;
    const sharing = state.docsShareEnabled === true;
    const open = state.trackerView?.selectedDoc;
    const list = useOwnDocuments(client, listed ? account : undefined);
    const received = useShareList(client, listed && sharing ? account : undefined, "shares");
    const cached = account && known.get(account);
    const own = list.state.value?.rows ?? cached?.own;
    const shares = sharing
        ? (received.rows ? [...received.rows.values()] : cached?.shares)?.filter(
              ({ share_id }) => !account || !shareRevision(account, share_id)?.ended,
          )
        : undefined;
    useEffect(() => {
        if (account) known.set(account, { own, shares });
    });

    /** Deleted here: they leave the list before it is read again. */
    const [gone, setGone] = useState<string[]>([]);
    const creating = useShareWrites()();
    const [typing, setTyping] = useState<string>();
    useEffect(() => {
        // The document has taken it: opened again later, it is there to be read.
        if (typing && open?.id === typing) setTyping(undefined);
    }, [typing, open]);
    const start = (): void => {
        const mutation_key = crypto.randomUUID();
        // The same request goes again after a failure: the journal then answers with the document it made.
        void creating.run(
            creating.retry ??
                (async (signal) => {
                    const { doc } = await list.api!<{ doc: { id: string } }>("/docs", {
                        method: "POST",
                        body: { mutation_key },
                        signal,
                    });
                    if (signal.aborted) return;
                    setTyping(doc.id);
                    client.openTrackerView({ view: "docs", doc: { id: doc.id } });
                    list.refresh();
                }),
        );
    };

    const retry = (): void => {
        list.refresh();
        received.refresh();
    };
    const failed = list.state.failed || list.state.ended;
    const sharesFailed = sharing && (received.state.failed || received.state.ended);
    const status =
        (own || failed) && (shares || !sharing || sharesFailed)
            ? own || shares
                ? undefined
                : { text: "Couldn't load documents", retry }
            : { text: "Loading…" };
    const partial = failed || sharesFailed || list.state.value?.incomplete || received.incomplete;
    const stale = list.state.stale || received.state.stale;
    const now = useMinuteClock();
    const [asked, ask] = useState<DocsRow>();
    const [trash, setTrash] = useState(false);
    const [deleted, setDeleted] = useState<DeletedDocument[]>([]);
    const { api } = list;
    useEffect(() => {
        if (!api) return;
        const request = new AbortController();
        void api<{ docs: DeletedDocument[] }>("/docs/deleted", { signal: request.signal }).then(
            ({ docs }) => setDeleted(docs),
            () => undefined,
        );
        return () => request.abort();
    }, [api, gone]);
    const rows = docsRows(own?.filter(({ doc_id }) => !gone.includes(doc_id)) ?? [], shares ?? [], now, {
        chatName: (id) => state.conversations.find((chat) => chat.id === id)?.title,
        chat: (id) => void client.selectConversation(id),
        mission: (num) => client.openTrackerMission(num),
        project: (num) => client.openTrackerProject(num),
    });
    const row = open && rows.find(({ doc }) => doc.id === open.id && doc.shared === open.shared);
    if (!listed) return null;
    const showList = (): void => client.openTrackerView({ view: "docs" });
    return (
        <>
            <DocsScreen
                now={now}
                onDelete={ask}
                deleted={deleted.length}
                onDeleted={() => leavePages(() => setTrash(true))}
                trash={
                    trash
                        ? (stacked) => (
                              <DeletedDocs
                                  docs={deleted}
                                  now={now}
                                  stacked={stacked}
                                  onRestore={({ doc_id }) => {
                                      void list.api!(`/docs/deleted/${encodeURIComponent(doc_id)}/restore`, {
                                          method: "POST",
                                      }).then(() => {
                                          setDeleted((docs) => docs.filter((doc) => doc.doc_id !== doc_id));
                                          setGone((ids) => ids.filter((id) => id !== doc_id));
                                          list.refresh();
                                      });
                                  }}
                                  back={() => setTrash(false)}
                              />
                          )
                        : undefined
                }
                rows={rows}
                status={status}
                notice={
                    creating.error
                        ? creating.retry
                            ? { text: "Couldn't create the document", retry: start }
                            : { text: creating.error }
                        : status || !(partial || stale)
                          ? undefined
                          : {
                                text: partial
                                    ? partialShares
                                    : "Couldn't refresh documents, so they may be out of date.",
                                retry,
                            }
                }
                sharing={sharing}
                selected={row?.key}
                onOpen={({ doc }) => leavePages(() => client.openTrackerView({ view: "docs", doc }))}
                onNew={state.docsEditEnabled && list.api ? () => leavePages(start) : undefined}
                document={
                    open && account
                        ? (stacked) => (
                              <OpenDocument
                                  key={`${open.shared} ${open.id}`}
                                  client={client}
                                  account={account}
                                  state={state}
                                  doc={open}
                                  row={row}
                                  beside={!stacked}
                                  typing={typing === open.id}
                                  close={() => (closeTo ? closeTo(showList) : showList())}
                                  onDeleted={() => {
                                      setGone((ids) => [...ids, open.id]);
                                      if (closeTo) closeTo(showList);
                                      else showList();
                                      list.refresh();
                                  }}
                              />
                          )
                        : undefined
                }
            />
            {asked?.own && account && (
                <RowDeletion
                    account={account}
                    key={asked.key}
                    doc={asked.own}
                    close={() => ask(undefined)}
                    remove={async ({ id, version }) => {
                        await list.api!(`/docs/${encodeURIComponent(id)}`, {
                            method: "DELETE",
                            body: { base_version: version, mutation_key: crypto.randomUUID() },
                        });
                        setGone((ids) => [...ids, id]);
                    }}
                />
            )}
        </>
    );
}
