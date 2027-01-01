/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef, useState } from "react";

import { JournalApiError } from "../../../api";
import { ChevronLeftIcon } from "../../../icons";
import { relativeAge } from "../../chats/model";
import { PillButton } from "../../primitives/primitives";
import { shareWriteFailure } from "../share-write";
import type { DeletedDocument } from "./model";

const DAY = 86_400_000;

/** The documents deleted in the last 30 days: the list's rows on a phone, its table on a wide window. */
export function DeletedDocs({
    docs,
    failed,
    now,
    stacked,
    retry,
    restore: bringBack,
    restored,
    back,
}: {
    /** None until they have been read. */
    docs?: readonly DeletedDocument[];
    failed: boolean;
    now: number;
    stacked: boolean;
    retry: () => void;
    restore: (id: string, body: { mutation_key: string }) => Promise<unknown>;
    /** It is out of this list: back in the other, or gone for good. */
    restored: (id: string) => void;
    back: () => void;
}): React.ReactElement {
    const page = useRef<HTMLElement>(null);
    // What had the keyboard has left the page with the list.
    useEffect(() => page.current?.focus({ preventScroll: true }), []);
    const [busy, setBusy] = useState<string>();
    const [problem, setProblem] = useState<string>();
    /** A lost answer leaves open whether it is back: the same request then says so again. */
    const keys = useRef(new Map<string, string>());
    const restore = async ({ id, title }: DeletedDocument): Promise<void> => {
        const mutation_key = keys.current.get(id) ?? crypto.randomUUID();
        keys.current.set(id, mutation_key);
        setBusy(id);
        setProblem(undefined);
        try {
            await bringBack(id, { mutation_key });
        } catch (failure) {
            const { status, error, retry } = shareWriteFailure(failure);
            setBusy(undefined);
            const full = failure instanceof JournalApiError && /_doc_limit$/.test(failure.code ?? "");
            setProblem(
                status === 404
                    ? `“${title}” can’t be restored any more.`
                    : full
                      ? error
                      : `Couldn’t restore “${title}”.${retry ? " Try again." : ""}`,
            );
            if (status !== 404) return;
        }
        keys.current.delete(id);
        setBusy(undefined);
        // Its button goes with the row.
        page.current?.focus({ preventScroll: true });
        restored(id);
    };
    const rows = (docs ?? []).map((doc) => {
        const days = Math.floor((now - doc.deleted_at) / DAY);
        const left = Math.max(1, Math.ceil((doc.expires_at - now) / DAY));
        // In days all along: the two numbers of a row add up.
        const age = days ? `${days}d` : relativeAge(now - doc.deleted_at);
        return {
            doc,
            ago: age === "now" ? "just now" : `${age} ago`,
            left: `${left} ${left === 1 ? "day" : "days"} left`,
            restore: (
                <PillButton
                    variant="outline"
                    aria-label={`Restore ${doc.title}`}
                    disabled={busy !== undefined}
                    onClick={() => void restore(doc)}
                >
                    Restore
                </PillButton>
            ),
        };
    });
    return (
        <section ref={page} className="mn_DocsList mn_DocsTrash" aria-label="Recently deleted" tabIndex={-1}>
            <header className="mj_ConversationListHeader">
                <button type="button" className="mn_DocsTrash_back" aria-label="Back to Docs" onClick={back}>
                    <ChevronLeftIcon aria-hidden />
                </button>
                <h1 className="mj_ConversationListTitle">Recently deleted</h1>
            </header>
            <p className="mn_DocsTrash_note">Kept for 30 days. A restored document is no longer shared.</p>
            <div className="mj_ConversationList">
                {problem && (
                    <p className="mj_ConversationListEmpty" role="alert">
                        {problem}
                    </p>
                )}
                {!docs || failed ? (
                    <p className="mj_ConversationListEmpty" role="status">
                        {failed ? (docs ? "Couldn't refresh this list" : "Couldn't load this list") : "Loading…"}{" "}
                        {failed && (
                            <button type="button" className="mj_RetryButton" onClick={retry}>
                                Retry
                            </button>
                        )}
                    </p>
                ) : null}
                {!docs ? null : rows.length === 0 ? (
                    <p className="mj_ConversationListEmpty" role="status">
                        Nothing deleted
                    </p>
                ) : stacked ? (
                    rows.map(({ doc, ago, left, restore }) => (
                        <div key={doc.id} className="mj_ConversationListItem_wrapper mn_DocsTrash_row">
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
                    <table className="mn_DocsTable">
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
                                <tr key={doc.id}>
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
