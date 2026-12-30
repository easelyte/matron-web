/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useId, useLayoutEffect, useRef, useState } from "react";
import { copyText } from "../../clipboard";
import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import { PillButton, Sheet } from "../primitives/primitives";
import { editShareEnded, readEditDraft, watchEditDrafts, writeEditDraft, type EditDraft } from "./edit-drafts";
import { docPath, type ShareApi } from "./share-api";
import { recordShareEnd, useShareView, watchSharing } from "./share-view";
import type { DocVersion } from "./source";
import { useDocumentViewport } from "./document-viewport";
import "./document-edit.pcss";

const conflict = "There is a newer version. This is the new text. Yours is below.";
const locked = "Lines with a hidden private link can't be changed.";
const errors: Record<string, string> = {
    private_address: "Remove the private link or file path from your text.",
    edit_not_allowed: "You can comment on this document, not change it.",
    not_editable: "This document can't be edited here. You can comment on it.",
    share_paused: "Sharing is paused.",
    hidden_characters: "Your text holds invisible characters. Paste it as plain text.",
};

export function OwnerEditButton({
    client,
    account,
    id,
    title,
    share,
    updated,
}: {
    client: MatronJournalClient;
    account: Session;
    id: string;
    title: string;
    share?: string;
    updated: () => void;
}) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" className="mn_DocsAction" onClick={() => setOpen(true)}>
                Edit
            </button>
            {open && (
                <OwnerEditor
                    client={client}
                    account={account}
                    id={id}
                    title={title}
                    share={share}
                    close={() => setOpen(false)}
                    updated={updated}
                />
            )}
        </>
    );
}

function OwnerEditor({
    client,
    account,
    id,
    title,
    share,
    close,
    updated,
}: {
    client: MatronJournalClient;
    account: Session;
    id: string;
    title: string;
    share?: string;
    close: () => void;
    updated: () => void;
}) {
    const path = docPath(id);
    const view = useShareView<DocVersion>(client, account, path, {
        docId: id,
        enabled: (state) => state.docsEditEnabled === true,
        extra: (frame) => frame.kind === "docs" && (frame.op === "refresh" || frame.doc_id === id),
    });
    const doc = view.state.value;
    return (
        <DocumentEditor
            client={client}
            account={account}
            path={path}
            share={share}
            title={title}
            head={doc && { markdown: doc.markdown, base: doc.version }}
            unavailable={view.state.failed || view.state.ended}
            api={view.api}
            refresh={view.restart}
            close={close}
            saved={updated}
        />
    );
}

export function DocumentEditor({
    client,
    account,
    path,
    share,
    title,
    head,
    owner,
    unavailable,
    api,
    refresh,
    close,
    saved,
}: {
    client: MatronJournalClient;
    account: Session;
    path: string;
    share?: string;
    title: string;
    head?: Pick<EditDraft, "base" | "markdown">;
    owner?: string;
    unavailable?: boolean;
    api: ShareApi;
    refresh: () => void;
    close: () => void;
    saved: () => void;
}) {
    const [draft, setDraft] = useState(() => readEditDraft(account, path));
    const [error, fail] = useState("");
    const [lockedBase, setLockedBase] = useState<EditDraft["base"]>();
    const [stale, setStale] = useState(false);
    const [copied, setCopied] = useState(false);
    const [busy, setBusy] = useState(false);
    const writing = useRef<AbortController | undefined>(undefined);
    const viewport = useDocumentViewport();
    const yoursId = useId();
    const newer = !!head && !!draft && head.base !== draft.base;
    const markdown = draft?.markdown ?? head?.markdown;
    const yours = newer ? draft.markdown : draft?.previous;
    const lifecycle = useRef({ close, share });
    lifecycle.current = { close, share };

    useLayoutEffect(() => {
        watchEditDrafts(client);
        const ended = () => {
            writing.current?.abort();
            writeEditDraft(account, path);
            lifecycle.current.close();
        };
        if (editShareEnded(account, lifecycle.current.share)) ended();
        const stop = watchSharing(
            client,
            account,
            (frame) => {
                if (frame?.op === "ended" && frame.share_id === lifecycle.current.share) ended();
            },
            () => {
                writing.current?.abort();
                lifecycle.current.close();
            },
            undefined,
            undefined,
            (state) => state.docsEditEnabled === true,
        );
        return () => {
            stop();
            writing.current?.abort();
        };
    }, [client, account, path]);

    function update(value?: EditDraft) {
        setDraft(value);
        writeEditDraft(account, path, value);
    }

    async function save() {
        if (!head || markdown === undefined || newer || stale || writing.current) return;
        const mutation = draft?.mutation ?? crypto.randomUUID();
        const { base } = head;
        const request = new AbortController();
        writing.current = request;
        setBusy(true);
        fail("");
        update({ base, markdown, share, mutation, previous: draft?.previous });
        try {
            await api(path, {
                method: "PUT",
                body: {
                    ...(typeof base === "number" ? { base_version: base } : { base }),
                    markdown,
                    mutation_key: mutation,
                },
                signal: request.signal,
            });
            if (request.signal.aborted) return;
            update();
            saved();
            close();
        } catch (failure) {
            if (request.signal.aborted) return;
            const code = failure instanceof JournalApiError ? failure.code : undefined;
            const status = failure instanceof JournalApiError ? failure.status : undefined;
            if (code === "stale_version") {
                setStale(true);
                refresh();
            } else if (status === 404 && owner && share) {
                recordShareEnd(account, share);
                refresh();
            } else if (code === "locked_text" && owner) {
                setLockedBase(base);
                fail(`This part holds a hidden private link, so only ${owner} can change it. You can comment on it.`);
            } else if (status === 413) {
                fail(
                    owner
                        ? "The document is too long. Hidden links count too."
                        : "The document is too long. The limit is 48 KB.",
                );
            } else if (status === 423) {
                fail(errors.share_paused);
            } else {
                fail(
                    (code && errors[code]) ||
                        (owner && (status === 503 || failure instanceof TypeError)
                            ? `${owner}'s server can't be reached right now. Your text is still here.`
                            : "Couldn’t save the document. Your text is still here."),
                );
            }
        } finally {
            writing.current = undefined;
            if (!request.signal.aborted) setBusy(false);
        }
    }

    return (
        <Sheet
            className="mn_DocEditor"
            title={`Edit ${title}`}
            onClose={close}
            busy={busy}
            footer={
                <>
                    <PillButton variant="outline" disabled={busy} onClick={close}>
                        Cancel
                    </PillButton>
                    {newer ? (
                        <PillButton
                            disabled={busy}
                            onClick={() => {
                                fail("");
                                setStale(false);
                                update({ ...head, share, previous: draft.markdown });
                            }}
                        >
                            Edit the new text
                        </PillButton>
                    ) : (
                        <PillButton disabled={!head || !draft || busy || stale} onClick={() => void save()}>
                            {busy ? "Saving…" : "Save"}
                        </PillButton>
                    )}
                </>
            }
        >
            <div className="mn_DocEditor_fields" ref={viewport}>
                {newer && <p role="alert">{conflict}</p>}
                {error ? (
                    <p role="alert">{error}</p>
                ) : (
                    owner && head && lockedBase === head.base && <p className="mn_SheetText">{locked}</p>
                )}
                {(unavailable || (stale && !newer)) && (
                    <p role="status">
                        {unavailable ? "Couldn’t load the document." : "The document changed."}{" "}
                        <button type="button" className="mn_DocsAction" onClick={refresh}>
                            Read again
                        </button>
                    </p>
                )}
                {newer ? (
                    <textarea key="newer" aria-label="New Markdown source" readOnly value={head.markdown} />
                ) : markdown === undefined ? (
                    !unavailable && <p role="status">Loading document…</p>
                ) : (
                    <textarea
                        key="source"
                        aria-label="Markdown source"
                        value={markdown}
                        readOnly={busy || stale || !head}
                        onChange={(event) => {
                            if (!head) return;
                            fail("");
                            update({ base: head.base, markdown: event.target.value, share, previous: draft?.previous });
                        }}
                    />
                )}
                {yours !== undefined && (
                    <div className="mn_DocEditor_yours">
                        <div className="mn_DocEditor_yoursBar">
                            <label htmlFor={yoursId}>Yours</label>
                            <PillButton
                                variant="outline"
                                onClick={() => {
                                    void copyText(yours).then((ok) => {
                                        if (ok) setCopied(true);
                                        else fail("Couldn’t copy your text. Select it to copy it.");
                                    });
                                }}
                            >
                                Copy my text
                            </PillButton>
                            {copied && <span role="status">Copied</span>}
                        </div>
                        <textarea id={yoursId} readOnly value={yours} />
                    </div>
                )}
            </div>
        </Sheet>
    );
}
