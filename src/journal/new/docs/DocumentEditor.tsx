/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useId, useLayoutEffect, useRef, useState } from "react";
import { copyText } from "../../clipboard";
import { formatMessageTime } from "../../room-sender";
import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import { PillButton, Sheet } from "../primitives/primitives";
import { editShareEnded, openEditDraft, watchEditDrafts, writeEditDraft, type EditDraft } from "./edit-drafts";
import { docPath, type ShareApi } from "./share-api";
import { useShareView, watchSharing } from "./share-view";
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
    updated,
}: {
    client: MatronJournalClient;
    account: Session;
    id: string;
    title: string;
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
                    close={() => setOpen(false)}
                    updated={updated}
                />
            )}
        </>
    );
}

export function OwnerEditor({
    client,
    account,
    id,
    title,
    close,
    updated,
}: {
    client: MatronJournalClient;
    account: Session;
    id: string;
    title: string;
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
            title={doc?.title ?? title}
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
    readOnly,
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
    readOnly?: boolean;
    api: ShareApi;
    refresh: () => void;
    close: () => void;
    saved: () => void;
}) {
    const [draft, setDraft] = useState<EditDraft>();
    const [restored, setRestored] = useState<EditDraft>();
    const [opened, setOpened] = useState<Awaited<ReturnType<typeof openEditDraft>>>();
    const [preferred, setPreferred] = useState<string>();
    const [error, fail] = useState("");
    const [lockedBase, setLockedBase] = useState<EditDraft["base"]>();
    const [review, setReview] = useState(false);
    const [busy, setBusy] = useState(false);
    const writing = useRef<AbortController | undefined>(undefined);
    const viewport = useDocumentViewport();
    const newer = !!head && !!draft && head.base !== draft.base;
    const comparing = !readOnly && review && newer && !busy;
    const waiting = !readOnly && review && !newer;
    const markdown = draft?.markdown ?? head?.markdown;
    const previous = draft?.previous ?? [];
    const ownTexts =
        (comparing || readOnly) && draft && (!draft.clean || !previous.length)
            ? [draft.markdown, ...previous]
            : previous;
    const lifecycle = useRef({ close, share });
    lifecycle.current = { close, share };

    useLayoutEffect(() => {
        let closed = false;
        let release: (() => void) | undefined;
        watchEditDrafts(client);
        void openEditDraft(client, account, path, preferred).then((next) => {
            if (closed) return next.release();
            release = next.release;
            setOpened(next);
            setDraft(next.draft);
            setRestored(next.draft);
        });
        const revoked = () => {
            writing.current?.abort();
            lifecycle.current.close();
        };
        if (editShareEnded(account, lifecycle.current.share)) revoked();
        const stop = watchSharing(
            client,
            account,
            (frame) => {
                if (frame?.op === "ended" && frame.share_id === lifecycle.current.share) revoked();
            },
            revoked,
            undefined,
            undefined,
            (state) => state.docsEditEnabled === true,
        );
        return () => {
            closed = true;
            release?.();
            stop();
            writing.current?.abort();
        };
    }, [client, account, path, preferred]);

    function update(value?: EditDraft) {
        setDraft(value);
        if (opened) void writeEditDraft(client, account, path, opened.id, value);
    }

    function complete() {
        update();
        saved();
        close();
    }

    useLayoutEffect(() => {
        if (!busy && newer && draft.mutation && draft.markdown === head.markdown) complete();
    });

    function startFromHead() {
        if (!head || !draft) return;
        fail("");
        setReview(false);
        setRestored(undefined);
        update({
            ...head,
            share,
            clean: true,
            previous: draft.clean ? previous : [draft.markdown, ...previous],
            at: Date.now(),
        });
    }

    async function save() {
        if (!head || !draft || readOnly || writing.current) return;
        if (newer) {
            fail("");
            setReview(true);
            return;
        }
        const { markdown } = draft;
        const mutation = draft?.mutation ?? crypto.randomUUID();
        const { base } = head;
        const request = new AbortController();
        writing.current = request;
        setBusy(true);
        fail("");
        update({ ...draft, mutation, at: Date.now() });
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
            complete();
        } catch (failure) {
            if (request.signal.aborted) return;
            const code = failure instanceof JournalApiError ? failure.code : undefined;
            const status = failure instanceof JournalApiError ? failure.status : undefined;
            if (code === "stale_version") {
                setReview(true);
                refresh();
            } else if (status === 404 || code === "edit_not_allowed" || code === "not_editable") {
                fail(errors[code ?? ""] ?? "Couldn’t save the document. Your text is still here.");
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
                    {comparing ? (
                        <PillButton onClick={startFromHead}>Edit the new text</PillButton>
                    ) : (
                        !readOnly && (
                            <PillButton
                                disabled={!head || !draft || !opened || busy || waiting || (draft.clean && !newer)}
                                onClick={() => void save()}
                            >
                                {busy ? "Saving…" : "Save"}
                            </PillButton>
                        )
                    )}
                </>
            }
        >
            <div className="mn_DocEditor_fields" ref={viewport}>
                {comparing ? (
                    <p role="alert">{conflict}</p>
                ) : (
                    newer &&
                    !busy &&
                    !readOnly && (
                        <p className="mn_SheetText">There is a newer version. You'll see both when you save.</p>
                    )
                )}
                {readOnly ? (
                    <p className="mn_SheetText">{errors.edit_not_allowed}</p>
                ) : error ? (
                    <p role="alert">{error}</p>
                ) : (
                    owner && head && lockedBase === head.base && <p className="mn_SheetText">{locked}</p>
                )}
                {(unavailable || waiting) && (
                    <p role="status">
                        {unavailable ? "Couldn’t load the document." : "The document changed."}{" "}
                        <button type="button" className="mn_DocsAction" onClick={refresh}>
                            Read again
                        </button>
                    </p>
                )}
                {!!opened && opened.available.length > 1 && (
                    <select
                        aria-label="Unsent drafts"
                        value={opened.source}
                        disabled={busy}
                        onChange={(event) => {
                            setOpened(undefined);
                            setReview(false);
                            fail("");
                            setPreferred(event.target.value);
                        }}
                    >
                        {opened.available.map(([id, value]) => (
                            <option key={id} value={id}>
                                {value.at ? formatMessageTime(value.at) : "Unsent text"} ·{" "}
                                {value.markdown.trim().slice(0, 40)}
                            </option>
                        ))}
                    </select>
                )}
                {restored && !comparing && (
                    <p className="mn_SheetText">
                        {restored.at ? `Your unsent text from ${formatMessageTime(restored.at)}.` : "Your unsent text."}{" "}
                        {!!head && !readOnly && (
                            <button type="button" className="mn_DocsAction" disabled={busy} onClick={startFromHead}>
                                Start from the document
                            </button>
                        )}
                    </p>
                )}
                {comparing ? (
                    <textarea key="newer" aria-label="New Markdown source" readOnly value={head.markdown} />
                ) : !opened || markdown === undefined ? (
                    !unavailable && <p role="status">Loading document…</p>
                ) : (
                    !readOnly && (
                        <textarea
                            key="source"
                            aria-label="Markdown source"
                            autoFocus={!markdown}
                            value={markdown}
                            readOnly={busy || waiting || !head}
                            onChange={(event) => {
                                if (!head) return;
                                fail("");
                                update({
                                    base: draft?.base ?? head.base,
                                    markdown: event.target.value,
                                    share,
                                    previous,
                                    at: Date.now(),
                                });
                            }}
                        />
                    )
                )}
                {ownTexts.map((text, index) => (
                    <OwnText key={index} text={text} label={index ? "Earlier text" : "Yours"} />
                ))}
            </div>
        </Sheet>
    );
}

function OwnText({ text, label }: { text: string; label: string }) {
    const id = useId();
    const [copyStatus, setCopyStatus] = useState("");
    return (
        <div className="mn_DocEditor_yours">
            <div className="mn_DocEditor_yoursBar">
                <label htmlFor={id}>{label}</label>
                <PillButton
                    variant="outline"
                    onClick={() =>
                        void copyText(text).then((ok) =>
                            setCopyStatus(ok ? "Copied" : "Couldn’t copy your text. Select it to copy it."),
                        )
                    }
                >
                    Copy my text
                </PillButton>
                {copyStatus && <span role="status">{copyStatus}</span>}
            </div>
            <textarea id={id} readOnly value={text} />
        </div>
    );
}
