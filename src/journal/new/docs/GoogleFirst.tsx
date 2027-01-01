/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useEffect, useEffectEvent, useState } from "react";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import { PillButton, Sheet } from "../primitives/primitives";
import { Frozen } from "./GoogleDialogs";
import { tapBusy, tapHeld, unknownOp, useGoogleDoc } from "./google-store";
import { Answer, OtherChange, ProblemNote } from "./google-ui";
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
    /** Nobody has it there any more. `copy`: there is a Google Doc for sure. */
    stopped: (copy: boolean) => void;
}) {
    const { store, state } = useGoogleDoc(client, account, doc.id);
    const [turn, next] = useState(0);
    const { value } = state;
    const files = [value?.file, ...(value?.older_files ?? [])].filter((file) => !!file);
    const left = files.find((file) => file.state !== "stopped");
    const busy = tapBusy(state.doc) || tapHeld(state.doc);
    const done = !!value && !left && !state.behind && !state.stale && !busy;
    const tell = useEffectEvent(() => stopped(!!files.length));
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
        <Sheet
            confirmation
            className="mn_DocsConfirm"
            title="Stop sharing on Google first"
            onClose={close}
            footer={
                <>
                    <PillButton variant="outline" onClick={close}>
                        Cancel
                    </PillButton>
                    <PillButton onClick={store.restart}>Check again</PillButton>
                </>
            }
        >
            {state.failed || state.ended || state.stale ? (
                <ProblemNote problem={unavailable} />
            ) : unknownOp(state.doc) ? (
                // With no Google Doc to stop, that is a copy nobody else can open: the owner needs no answer to go on.
                <ProblemNote
                    problem={{
                        text: "Google hasn’t confirmed its copy. If there is one, only you can open it.",
                    }}
                >
                    <Answer onClick={() => void store.resolve("doc", "start_again")}>Go on without it</Answer>
                </ProblemNote>
            ) : busy ? (
                <OtherChange tap={state.doc} store={store} />
            ) : (
                <p role="status">Checking the Google Doc…</p>
            )}
        </Sheet>
    );
}
