/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useContext, useEffect, useEffectEvent, useState } from "react";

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
import { type DeletedDocument, docsRows, type OwnDocument } from "./model";
import { RowDeletion } from "./RowDeletion";
import { OpenDocument } from "./OpenDocument";
import { useDeletedDocuments, useOwnDocuments } from "./own-documents";

/** The lists as last read, so that coming back to the page shows them at once. */
const known = new WeakMap<Session, { own?: OwnDocument[]; shares?: SharedSummary[]; deleted?: DeletedDocument[] }>();
/** The address of Recently deleted stands where a document's would, so that Back leads out of it as out of one. */
const TRASH = "deleted";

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
    const selected = state.trackerView?.selectedDoc;
    const trash = selected?.id === TRASH && !selected.shared;
    const open = trash ? undefined : selected;
    const list = useOwnDocuments(client, listed ? account : undefined);
    const received = useShareList(client, listed && sharing ? account : undefined, "shares");
    const cached = account && known.get(account);
    /** What left a list here, by the answer that still had it. It is out of it at once, before that is read again. */
    const [left, setLeft] = useState<ReadonlyMap<string, unknown>>(new Map());
    const leave = (list: unknown, id: string): void => setLeft((now) => new Map(now).set(id, list));
    const stays = (list: unknown, id: string): boolean => !left.has(id) || left.get(id) !== list;
    const own = (list.state.value?.rows ?? cached?.own)?.filter(({ doc_id }) => stays(list.state.value, doc_id));
    const kept = state.features?.docs_deleted_v1 === true;
    const bin = useDeletedDocuments(client, listed && kept ? account : undefined);
    const now = useMinuteClock();
    const deleted = kept
        ? (bin.state.value?.docs ?? cached?.deleted)?.filter(
              ({ id, expires_at }) => expires_at > now && stays(bin.state.value, id),
          )
        : undefined;
    const shares = sharing
        ? (received.rows ? [...received.rows.values()] : cached?.shares)?.filter(
              ({ share_id }) => !account || !shareRevision(account, share_id)?.ended,
          )
        : undefined;
    useEffect(() => {
        if (account) known.set(account, { own, shares, deleted });
    });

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
    /** The row whose deletion is being asked about. */
    const [asked, ask] = useState<string>();
    const rows = docsRows(own ?? [], shares ?? [], now, {
        chatName: (id) => state.conversations.find((chat) => chat.id === id)?.title,
        chat: (id) => leavePages(() => void client.selectConversation(id)),
        mission: (num) => leavePages(() => client.openTrackerMission(num)),
        project: (num) => leavePages(() => client.openTrackerProject(num)),
    });
    const row = open && rows.find(({ doc }) => doc.id === open.id && doc.shared === open.shared);
    // As the list has it now, which may be newer than when its menu opened.
    const asking = rows.find(({ key }) => key === asked);
    const showList = (): void => client.openTrackerView({ view: "docs" });
    const close = (): void => (closeTo ? closeTo(showList) : showList());
    const gone = trash && listed && !kept;
    const leaveTrash = useEffectEvent(close);
    useEffect(() => {
        // The journal came back without Recently deleted.
        if (gone) leaveTrash();
    }, [gone]);
    if (!listed) return null;
    const removed = (id: string): void => {
        leave(list.state.value, id);
        list.restart();
        bin.restart();
    };
    return (
        <>
            <DocsScreen
                now={now}
                onDelete={({ key }) => ask(key)}
                deleted={deleted?.length}
                onDeleted={() => leavePages(() => client.openTrackerView({ view: "docs", doc: { id: TRASH } }))}
                trash={
                    trash && kept && account
                        ? (stacked) => (
                              <DeletedDocs
                                  docs={deleted}
                                  failed={!!(bin.state.failed || bin.state.ended || bin.state.stale)}
                                  now={now}
                                  stacked={stacked}
                                  retry={bin.refresh}
                                  restore={(id, body) =>
                                      bin.api!(`/docs/deleted/${encodeURIComponent(id)}/restore`, {
                                          method: "POST",
                                          body,
                                      })
                                  }
                                  restored={(id) => {
                                      leave(bin.state.value, id);
                                      bin.restart();
                                      list.restart();
                                  }}
                                  back={close}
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
                                  close={close}
                                  onDeleted={() => {
                                      removed(open.id);
                                      close();
                                  }}
                              />
                          )
                        : undefined
                }
            />
            {asking?.own && account && list.api && (
                <RowDeletion
                    key={asking.key}
                    client={client}
                    account={account}
                    api={list.api}
                    doc={asking.own}
                    changed={list.restart}
                    deleted={() => removed(asking.key)}
                    close={() => ask(undefined)}
                />
            )}
        </>
    );
}
