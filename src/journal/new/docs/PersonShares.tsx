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
    const { state, refresh } = useShareView<SharedSummary[]>(client, account, sharedRoot, {
        async load(api, signal) {
            const shares: SharedSummary[] = [];
            let cursor: string | null = null;
            do {
                const page: { shares: SharedSummary[]; next_cursor: string | null } = await api(
                    sharedRoot + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
                    { signal },
                );
                shares.push(...page.shares);
                cursor = page.next_cursor;
            } while (cursor && !signal.aborted);
            return shares;
        },
        invalidate: (_, frame) => frame.op === "ended",
    });
    const address = (isRemoteContact(contact) ? contact.address : contact.peer_user).toLowerCase();
    const shares = (state.value ?? []).filter(
        (row) => row.owner_label.toLowerCase() === address && !shareRevision(account, row.share_id)?.ended,
    );
    return (
        <>
            <Sheet
                className="mn_DocShare_picker mn_DocShare_contactPicker"
                confirmation
                title={contactName(contact)}
                onClose={close}
            >
                <section aria-label="Shared with you">
                    <h3>Shared with you</h3>
                    {state.stale && <p role="status">Not up to date</p>}
                    {state.failed && (
                        <button type="button" className="mn_DocsAction" onClick={refresh}>
                            Retry
                        </button>
                    )}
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
                        {state.value && !shares.length && <p>No shared documents.</p>}
                        {!state.value && !state.failed && <p role="status">Loading shared documents…</p>}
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
