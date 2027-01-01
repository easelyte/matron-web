/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PillButton, Sheet } from "../primitives/primitives";
import type { Session } from "../../types";
import { docPath } from "./doc-request";
import { unsentDrafts } from "./edit-drafts";
import { pageAt, usePage } from "./editor/save-state";

interface Deletable {
    id: string;
    title: string;
    version: number;
}

/** Deletes a document of the reader's own, after they have confirmed it: the same wherever it is open. */
export function useDeletion<T extends Deletable>(
    doc: T | undefined,
    /** `stale` where it has changed since the reader looked at it. */
    remove: (doc: T) => Promise<"stale" | void>,
    account: Session,
    /** Asks at once. */
    asked = false,
    /** What the question says goes with it, and what stays. */
    { sharedWith, google, comments }: { sharedWith?: string; google?: boolean; comments?: number } = {},
): {
    /** The reader is being asked, or it is on its way. */
    open: boolean;
    button: ReactNode;
    sheet: ReactNode;
    notice: ReactNode;
} {
    /** `unsaved`, `open`: the last words, or a choice between two versions, would go with it unseen. */
    const [state, setState] = useState<"unsaved" | "open" | "confirm" | "pending" | "failed">();
    /** The reader wants it gone with words that are not saved. */
    const [anyway, setAnyway] = useState(false);
    const [stale, setStale] = useState(false);
    const button = useRef<HTMLButtonElement>(null);
    const pending = useRef<T | undefined>(undefined);
    const path = docPath(doc?.id ?? "");
    const { forget, name } = usePage(path);
    /** The version with the reader's last words, which has to be here before they are asked. */
    const [wanted, want] = useState<number>();
    const [checking, setChecking] = useState(false);
    const { id, version } = doc ?? {};
    useLayoutEffect(() => {
        setStale(false);
        want(undefined);
        setState(undefined);
    }, [id]);
    useLayoutEffect(() => {
        pending.current = undefined;
        // Words that got saved after all are no reason to take the question away.
        setState((now) => (now === "unsaved" || now === "open" ? now : asked ? "confirm" : undefined));
    }, [asked, id, version]);
    useEffect(() => {
        if (wanted === undefined || version === undefined || version < wanted) return;
        want(undefined);
        setAnyway(false);
        setState("confirm");
    }, [wanted, version]);
    const start = async () => {
        const { settle } = pageAt(path);
        if (!settle) {
            // No page to type in, or not yet: words from an earlier one may wait on this device.
            if (unsentDrafts(account, path).length) return setState("unsaved");
            setAnyway(false);
            return setState("confirm");
        }
        setChecking(true);
        const saved = await settle();
        setChecking(false);
        if (saved !== undefined) return want(saved);
        setState(pageAt(path).save === "asked" ? "open" : "unsaved");
    };
    const run = useEffectEvent(async () => {
        if (!doc) return;
        pending.current = doc;
        setState("pending");
        try {
            const result = await remove(doc);
            // Nothing of it is worth keeping on this device either.
            if (!result) forget?.();
            if (pending.current !== doc) return;
            setState(undefined);
            if (result !== "stale") return;
            setStale(true);
            button.current?.focus({ preventScroll: true });
        } catch {
            if (pending.current === doc) setState("failed");
        }
    });
    const saving = checking || wanted !== undefined;
    const busy = state === "pending" || checking;
    const cancel = () => {
        want(undefined);
        setState(undefined);
    };
    // The reader's own title, which may be one of the words that are not saved.
    const title = name?.() || doc?.title;
    const warned = state === "unsaved" || state === "open";
    return {
        open: !!state,
        button: (
            <button
                ref={button}
                className="mn_DocsAction"
                type="button"
                aria-label="Delete document"
                disabled={saving}
                onClick={() => void start()}
            >
                Delete
            </button>
        ),
        sheet: state && doc && (
            <Sheet
                confirmation
                className="mn_DocsConfirm"
                title={warned ? "Not all saved" : "Delete document?"}
                busy={busy}
                onClose={cancel}
                footer={
                    <>
                        <PillButton variant="outline" disabled={busy} onClick={cancel}>
                            Cancel
                        </PillButton>
                        {warned ? (
                            <>
                                <PillButton
                                    className="mn_PillButton_danger"
                                    disabled={busy}
                                    onClick={() => {
                                        setAnyway(true);
                                        setState("confirm");
                                    }}
                                >
                                    Delete anyway
                                </PillButton>
                                {state === "unsaved" && (
                                    <PillButton disabled={busy} onClick={() => void start()}>
                                        Retry
                                    </PillButton>
                                )}
                            </>
                        ) : (
                            <PillButton className="mn_PillButton_danger" disabled={busy} onClick={() => void run()}>
                                {state === "failed" ? "Retry" : state === "pending" ? "Deleting…" : "Delete"}
                            </PillButton>
                        )}
                    </>
                }
            >
                <p className="mn_SheetText">
                    {state === "unsaved"
                        ? `Your last words in “${title}” aren’t saved yet.`
                        : state === "open"
                          ? `You haven’t chosen between two versions in “${title}” yet.`
                          : sharedWith
                            ? `${sharedWith} can’t open “${title}” any more.`
                            : `“${title}” goes to Recently deleted.`}
                    {!warned && google && " The Google copy stays in your Google Drive."}
                    {!warned && " You can restore the document for 30 days."}
                    {!warned && !!comments && " Comments don’t come back."}
                    {!warned && anyway && " Your last words in it aren’t saved."}
                </p>
                {state === "failed" && <p role="alert">Couldn’t delete this document.</p>}
            </Sheet>
        ),
        notice: stale && (
            <p className="mn_DocsLoading" role="alert">
                The document changed. Review it before deleting.
            </p>
        ),
    };
}
