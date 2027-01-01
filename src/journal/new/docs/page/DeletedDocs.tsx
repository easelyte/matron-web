/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { ChevronLeftIcon } from "../../../icons";
import { relativeAge } from "../../chats/model";
import { PillButton } from "../../primitives/primitives";
import type { DeletedDocument } from "./model";

const DAY = 86_400_000;
const KEPT_DAYS = 30;

/** The documents deleted in the last 30 days: the list's rows on a phone, its table on a wide window. */
export function DeletedDocs({
    docs,
    now,
    stacked,
    onRestore,
    back,
}: {
    docs: readonly DeletedDocument[];
    now: number;
    stacked: boolean;
    onRestore: (doc: DeletedDocument) => void;
    back: () => void;
}): React.ReactElement {
    const rows = docs.map((doc) => {
        const days = Math.floor((now - doc.deleted_at) / DAY);
        const left = Math.max(1, KEPT_DAYS - days);
        // In days all along: the two numbers of a row add up.
        const age = days ? `${days}d` : relativeAge(now - doc.deleted_at);
        return {
            doc,
            ago: age === "now" ? "just now" : `${age} ago`,
            left: `${left} ${left === 1 ? "day" : "days"} left`,
            restore: (
                <PillButton variant="outline" aria-label={`Restore ${doc.title}`} onClick={() => onRestore(doc)}>
                    Restore
                </PillButton>
            ),
        };
    });
    return (
        <section className="mn_DocsList mn_DocsTrash" aria-label="Recently deleted">
            <header className="mj_ConversationListHeader">
                <button type="button" className="mn_DocsTrash_back" aria-label="Back to Docs" onClick={back}>
                    <ChevronLeftIcon aria-hidden />
                </button>
                <h1 className="mj_ConversationListTitle">Recently deleted</h1>
            </header>
            <p className="mn_DocsTrash_note">Kept for 30 days. A restored document is no longer shared.</p>
            <div className="mj_ConversationList">
                {rows.length === 0 ? (
                    <p className="mj_ConversationListEmpty" role="status">
                        Nothing deleted
                    </p>
                ) : stacked ? (
                    rows.map(({ doc, ago, left, restore }) => (
                        <div key={doc.doc_id} className="mj_ConversationListItem_wrapper mn_DocsTrash_row">
                            <div className="mj_ConversationListItem mn_ChatRow">
                                <span className="mn_ChatRow_text">
                                    <span className="mn_ChatRow_title mn_DocRow_line">
                                        <span className="mn_ChatRow_titleLabel">{doc.title}</span>
                                    </span>
                                    <span className="mn_ChatRow_meta mn_DocRow_line">
                                        <span className="mn_ChatRow_box">
                                            Deleted {ago} · {left}
                                        </span>
                                    </span>
                                </span>
                            </div>
                            {restore}
                        </div>
                    ))
                ) : (
                    <table className="mn_BxTable mn_DocsTable">
                        <thead>
                            <tr>
                                <th scope="col">Name</th>
                                <th scope="col">Deleted</th>
                                <th scope="col">Time left</th>
                                <th scope="col" aria-label="Restore" />
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(({ doc, ago, left, restore }) => (
                                <tr key={doc.doc_id}>
                                    <th scope="row">{doc.title}</th>
                                    <td>{ago}</td>
                                    <td>{left}</td>
                                    <td>{restore}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </section>
    );
}
