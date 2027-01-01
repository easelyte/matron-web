/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useEffect, useEffectEvent, useState } from "react";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import { Sheet } from "../primitives/primitives";
import { Frozen } from "./GoogleDialogs";
import { tapBusy, useGoogleDoc } from "./google-store";
import { ProblemNote } from "./google-ui";
import { unavailable } from "./google-words";
import { GoogleStop } from "./GoogleVersions";

/** Takes a document back from everyone who has it in Google Docs, one Google Doc at a time, before it is deleted. */
export default function GoogleFirst({
    client,
    account,
    doc,
    close,
    stopped,
}: {
    client: MatronJournalClient;
    account: Session;
    doc: { id: string; title: string };
    close: () => void;
    /** Nobody has it there any more. */
    stopped: () => void;
}) {
    const { store, state } = useGoogleDoc(client, account, doc.id);
    const [turn, next] = useState(0);
    const { value } = state;
    const left = value && [value.file, ...(value.older_files ?? [])].find((file) => file && file.state !== "stopped");
    const done = !!value && !left && !state.behind && !state.stale && !tapBusy(state.doc);
    const tell = useEffectEvent(stopped);
    useEffect(() => {
        if (done) tell();
    }, [done]);
    if (left)
        return (
            <Frozen key={`${left.file_id} ${turn}`} store={store} file={left} moved={() => next(turn + 1)}>
                {(file, tap) => (
                    <GoogleStop
                        store={store}
                        tap={tap}
                        file={file}
                        before={doc.title}
                        close={close}
                        stopped={() => undefined}
                    />
                )}
            </Frozen>
        );
    return (
        <Sheet confirmation className="mn_DocsConfirm" title="Stop sharing on Google first" onClose={close}>
            {state.failed || state.ended ? (
                <ProblemNote problem={unavailable} fix={{ retry: store.refresh }} />
            ) : (
                <p role="status">Checking the Google Doc…</p>
            )}
        </Sheet>
    );
}
