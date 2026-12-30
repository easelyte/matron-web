/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useState } from "react";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import { Sheet } from "../primitives/primitives";
import { Frozen, GoogleDialogs, type Dialog } from "./GoogleDialogs";
import { useGoogleDoc } from "./google-store";
import { ProblemNote } from "./google-ui";
import { movedText, unavailable } from "./google-words";
import { GoogleStop } from "./GoogleVersions";

/** What a For you card opens: the client's feedback, or the way out once the document is deleted. */
export default function GoogleCard({
    client,
    account,
    docId,
    title,
    close,
}: {
    client: MatronJournalClient;
    account: Session;
    docId: string;
    title: string;
    close: () => void;
}) {
    const { store, state } = useGoogleDoc(client, account, docId);
    const [dialog, setDialog] = useState<Dialog>("review");
    const [moved, setMoved] = useState(false);
    const { value } = state;
    const file = value?.file;
    const show = (next?: Dialog) => (next ? setDialog(next) : close());
    const fix = (next: Dialog) => () => setDialog(next);
    const done = () => {
        close();
        void client.loadInbox();
    };
    // A deleted draft leaves nothing to do but stop, one Google Doc at a time.
    const left =
        value?.version === null && [file, ...(value.older_files ?? [])].find((f) => f && f.state !== "stopped");
    if (left && !moved)
        return (
            <Frozen store={store} file={left} version={0} moved={() => setMoved(true)}>
                {(file) => <GoogleStop store={store} file={file} deleted close={close} stopped={done} />}
            </Frozen>
        );
    if (moved || !value || value.version === null || !file || file.state === "stopped") {
        const gone = state.ended || value;
        return (
            <Sheet confirmation title={title} className="mn_DocShare_picker mn_Google_sheet" onClose={close}>
                {moved || gone || state.failed ? (
                    <ProblemNote
                        problem={
                            moved
                                ? { text: movedText }
                                : gone
                                  ? { text: "This Google Doc is no longer shared." }
                                  : unavailable
                        }
                        fix={{ retry: store.refresh }}
                    />
                ) : (
                    <p role="status">Checking the Google Doc…</p>
                )}
            </Sheet>
        );
    }
    return (
        <GoogleDialogs
            client={client}
            account={account}
            store={store}
            docId={docId}
            title={title}
            version={value.version}
            file={file}
            dialog={dialog}
            show={show}
            moved={() => setMoved(true)}
            fix={{
                reconnect: fix("access"),
                connect: fix("access"),
                access: fix("access"),
                review: fix("review"),
                stop: fix("stop"),
                copy: fix("copy"),
            }}
        />
    );
}
