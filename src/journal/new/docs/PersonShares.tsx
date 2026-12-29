/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { lazy, Suspense, useState } from "react";
import type { MatronJournalClient } from "../../client";
import { contactName, isRemoteContact, type Contact } from "../../contacts";
import { formatClockTime } from "../../date-format";
import { FileIcon } from "../../icons";
import type { Session } from "../../types";
import { Sheet } from "../primitives/primitives";
import { sharedRoot, type SharedSummary } from "./share-api";
import { shareRevision, useShareView } from "./share-view";
import "./docs-share.pcss";

const SharedDocument = lazy(() => import("./SharedDocument"));

export default function PersonShares({
    contact,
    client,
    account,
    close,
    onChat,
}: {
    contact: Contact;
    client: MatronJournalClient;
    account: Session;
    close: () => void;
    onChat?: () => void;
}) {
    const [selected, select] = useState<string>();
    const [pages, setPages] = useState<string[]>([]);
    const cursor = pages.at(-1);
    const { state, refresh } = useShareView<{ shares: SharedSummary[]; next_cursor: string | null }>(
        client,
        account,
        sharedRoot + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
        {
            invalidate: (_, frame) => frame.op === "ended",
        },
    );
    const name = contactName(contact);
    const address = (isRemoteContact(contact) ? contact.address : contact.peer_user).toLowerCase();
    const shares = (state.value?.shares ?? []).filter(
        (row) => row.owner_label.toLowerCase() === address && !shareRevision(account, row.share_id)?.ended,
    );
    return (
        <>
            <Sheet className="mn_DocShare_picker mn_DocShare_contactPicker" confirmation title={name} onClose={close}>
                <section aria-label="Shared with you">
                    <h3>Shared with you</h3>
                    {state.stale && <p role="status">Not up to date</p>}
                    {state.failed ? (
                        <button type="button" className="mn_DocsAction" onClick={refresh}>
                            Retry
                        </button>
                    ) : null}
                    <div className="mn_DocShare_contacts">
                        {shares.map((share) => (
                            <button
                                key={share.share_id}
                                type="button"
                                className="mn_DocShare_contact"
                                onClick={() => select(share.share_id)}
                            >
                                <FileIcon aria-hidden />
                                <span>
                                    <strong>{share.title}</strong>
                                    <small>
                                        v{share.version} ·{" "}
                                        <time dateTime={new Date(share.updated_at).toISOString()}>
                                            {formatClockTime(share.updated_at)}
                                        </time>
                                    </small>
                                </span>
                            </button>
                        ))}
                        {state.value && !shares.length && !state.value.next_cursor && <p>No shared documents.</p>}
                        {!state.value && !state.failed && <p role="status">Loading shared documents…</p>}
                        {cursor && (
                            <button
                                type="button"
                                className="mn_DocsAction"
                                onClick={() => setPages(pages.slice(0, -1))}
                            >
                                Previous documents
                            </button>
                        )}
                        {state.value?.next_cursor && (
                            <button
                                type="button"
                                className="mn_DocsAction"
                                onClick={() => {
                                    const next = state.value?.next_cursor;
                                    if (next) setPages([...pages, next]);
                                }}
                            >
                                Show more
                            </button>
                        )}
                    </div>
                </section>
            </Sheet>
            {selected && (
                <Suspense fallback={null}>
                    <SharedDocument
                        client={client}
                        account={account}
                        target={{ shareId: selected }}
                        close={() => select(undefined)}
                        onChat={() => {
                            close();
                            onChat?.();
                        }}
                    />
                </Suspense>
            )}
        </>
    );
}
