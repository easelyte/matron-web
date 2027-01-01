/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useMemo, useRef, useState } from "react";

import { PillButton, Sheet } from "../../primitives/primitives";
import type { Session } from "../../../types";
import { useDeletion } from "../Deletion";
import type { OwnDocument } from "./model";

interface Props {
    account: Session;
    doc: OwnDocument;
    remove: (doc: { id: string; title: string; version: number }) => Promise<void>;
    close: () => void;
}

/** Asks about, and then deletes, a document of the list. Who has it on Google has to lose that first. */
export function RowDeletion({ account, doc, remove, close }: Props) {
    const people = doc.google_people ?? [];
    const [stopped, setStopped] = useState(people.length === 0);
    if (stopped) return <Question account={account} doc={doc} remove={remove} close={close} />;
    const who = people.length === 1 ? people[0] : `${people.slice(0, -1).join(", ")} and ${people.at(-1)}`;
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
                    <PillButton className="mn_PillButton_danger" onClick={() => setStopped(true)}>
                        Stop sharing
                    </PillButton>
                </>
            }
        >
            <p className="mn_SheetText">
                {who} can still open “{doc.title}” in Google Docs. Stop sharing it there, then you can delete it here.
            </p>
        </Sheet>
    );
}

function Question({ account, doc, remove, close }: Props) {
    const { doc_id: id, title, version = 1, share, google, comments } = doc;
    const deletion = useDeletion(
        useMemo(() => ({ id, title, version }), [id, title, version]),
        remove,
        account,
        true,
        { sharedWith: share?.recipient_label, google, comments },
    );
    const asked = useRef(false);
    useEffect(() => {
        if (deletion.open) asked.current = true;
        else if (asked.current) close();
    }, [deletion.open, close]);
    return deletion.sheet;
}
