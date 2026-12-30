/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { MatronJournalClient } from "../../client";
import { DocSharePicker } from "../../deferred-ui";
import type { Session } from "../../types";
import type { GoogleFile, OlderFile } from "./google-api";
import { tapHeld, type GoogleStore } from "./google-store";
import GoogleReview from "./GoogleReview";
import { GoogleSend, type Fixes } from "./GoogleSend";
import { GoogleAgree, GoogleStop } from "./GoogleVersions";

export type Dialog = "share" | "access" | "review" | "send" | "agree" | "stop" | "copy";

/** The windows about one Google Doc, opened from its line or from a For you card. */
export function GoogleDialogs({
    client,
    account,
    store,
    docId,
    title,
    version,
    file,
    tabs = false,
    dialog,
    show,
    moved,
    fix,
    edit,
    reviewClosed,
}: {
    client: MatronJournalClient;
    account: Session;
    store: GoogleStore;
    docId: string;
    title?: string;
    version: number;
    file?: GoogleFile;
    /** Contacts are offered beside Google. */
    tabs?: boolean;
    dialog?: Dialog;
    show: (dialog?: Dialog) => void;
    /** A confirmation closed itself, because what it was about changed. */
    moved: () => void;
    fix: Fixes;
    /** Opens the draft to change it first; absent where there is no draft to go to. */
    edit?: () => void;
    reviewClosed?: () => void;
}) {
    /** The version whose draft and replies were looked at; Send doesn't go back to Review for it. */
    const [reviewed, setReviewed] = useState<number>();
    const close = () => show();
    const shared = { client, account, store, version, fix, close };
    if (dialog === "share" || dialog === "access")
        return (
            <DocSharePicker
                client={client}
                id={docId}
                title={title}
                version={version}
                google={{ first: true, only: dialog === "access" || !tabs }}
                close={close}
                done={close}
            />
        );
    if (dialog === "review")
        return file ? (
            <GoogleReview
                {...shared}
                docId={docId}
                file={file}
                close={() => {
                    close();
                    reviewClosed?.();
                }}
                edit={edit}
                send={() => {
                    setReviewed(version);
                    show("send");
                }}
            />
        ) : null;
    if (!dialog) return null;
    const review = () => show("review");
    return (
        <Frozen key={dialog} store={store} file={file} version={version} moved={moved}>
            {(file, version) =>
                dialog === "send" ? (
                    <GoogleSend
                        {...shared}
                        file={file}
                        version={version}
                        reviewed={reviewed === version}
                        review={review}
                        // The line keeps a lost request. From For you there is no line, so Review does.
                        lost={edit ? close : review}
                    />
                ) : dialog === "agree" ? (
                    <GoogleAgree {...shared} file={file} review={review} />
                ) : (
                    <GoogleStop
                        store={store}
                        file={file}
                        copy={dialog === "copy"}
                        close={close}
                        stopped={() => show(dialog === "copy" ? "share" : undefined)}
                    />
                )
            }
        </Frozen>
    );
}

/** What a confirmation is about, from when it opens. If that changes first, it closes and nothing goes out. */
export function Frozen<T extends OlderFile>({
    store,
    file,
    version,
    moved,
    children,
}: {
    store: GoogleStore;
    file?: T;
    version: number;
    moved: () => void;
    children: (file: T, version: number) => ReactNode;
}) {
    const target = JSON.stringify([
        file?.file_id,
        file?.state,
        file?.copied_version,
        file?.people,
        file?.anyone,
        version,
    ]);
    const [first] = useState({ target, file, version });
    // A request already made, or one whose answer was lost, keeps its window: that change may be its own.
    const { doc } = store.snapshot();
    const stale = target !== first.target && !doc?.sending && !tapHeld(doc);
    const tell = useRef(moved);
    tell.current = moved;
    useEffect(() => {
        if (stale) tell.current();
    }, [stale]);
    return first.file && children(first.file, first.version);
}
