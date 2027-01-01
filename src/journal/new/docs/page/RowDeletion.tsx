/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useMemo, useRef } from "react";

import { useDeletion } from "../Deletion";
import type { OwnDocument } from "./model";

/** Asks about, and then deletes, a document of the list. */
export function RowDeletion({
    doc,
    remove,
    close,
}: {
    doc: OwnDocument;
    remove: (doc: { id: string; title: string; version: number }) => Promise<void>;
    close: () => void;
}) {
    const { doc_id: id, title, version = 1, share, google } = doc;
    const deletion = useDeletion(
        useMemo(() => ({ id, title, version }), [id, title, version]),
        remove,
        true,
        { sharedWith: share?.recipient_label, google },
    );
    const asked = useRef(false);
    useEffect(() => {
        if (deletion.open) asked.current = true;
        else if (asked.current) close();
    }, [deletion.open, close]);
    return deletion.sheet;
}
