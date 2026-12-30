/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DocSharePicker } from "../../deferred-ui";
import { accessKey, type GoogleFile, type OlderFile } from "./google-api";
import { tapHeld, useOwnTap, type GoogleStore, type OwnTap } from "./google-store";
import GoogleReview from "./GoogleReview";
import type { Fixes } from "./google-ui";
import { GoogleSend } from "./GoogleSend";
import { GoogleAgree, GoogleStop } from "./GoogleVersions";

export type Dialog = "share" | "access" | "review" | "send" | "agree" | "stop" | "copy";

/** The window that gets past each problem. */
export const fixes = (show: (dialog: Dialog) => void): Fixes => ({
    reconnect: () => show("access"),
    connect: () => show("access"),
    access: () => show("access"),
    review: () => show("review"),
    stop: () => show("stop"),
    copy: () => show("copy"),
});

/** The windows about one Google Doc, opened from its line or from a For you card. */
export function GoogleDialogs({
    store,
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
    store: GoogleStore;
    title?: string;
    version: number;
    file?: GoogleFile;
    /** Contacts are offered beside Google. */
    tabs?: boolean;
    dialog?: Dialog;
    show: (dialog?: Dialog) => void;
    /** A confirmation closed itself, because what it was about changed. */
    moved: () => void;
    fix?: Fixes;
    /** Opens the draft to change it first; absent where there is no draft to go to. */
    edit?: () => void;
    reviewClosed?: () => void;
}) {
    /** The version whose draft and replies were looked at; Send doesn't go back to Review for it. */
    const [reviewed, setReviewed] = useState<number>();
    const close = () => show();
    const shared = { store, version, fix: { ...fixes(show), ...fix }, close };
    if (dialog === "share" || dialog === "access")
        return (
            <DocSharePicker
                client={store.client}
                id={store.docId}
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
        <Frozen
            key={dialog}
            store={store}
            file={file}
            // Stop is about the Google Doc and its people, whatever was drafted since.
            version={dialog === "send" || dialog === "agree" ? version : undefined}
            moved={moved}
        >
            {(file, tap, version = 0) =>
                dialog === "send" ? (
                    <GoogleSend
                        {...shared}
                        tap={tap}
                        file={file}
                        version={version}
                        reviewed={reviewed === version}
                        review={review}
                    />
                ) : dialog === "agree" ? (
                    <GoogleAgree {...shared} tap={tap} file={file} review={review} />
                ) : (
                    <GoogleStop
                        store={store}
                        tap={tap}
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

/** What a confirmation is about, from when it opens. If that changes first, it is gone at once and nothing goes out. */
export function Frozen<T extends OlderFile>({
    store,
    file,
    version,
    moved,
    children,
}: {
    store: GoogleStore;
    file?: T;
    /** The draft it is about too, and so the version they have. */
    version?: number;
    moved: () => void;
    children: (file: T, tap: OwnTap, version?: number) => ReactNode;
}) {
    const target =
        accessKey(file) + (version === undefined ? "" : JSON.stringify([version, file?.copied_version, file?.state]));
    const [first] = useState({ target, file, version });
    const tap = useOwnTap(store);
    // While its own request is out, or its answer lost, it stays: that change may be its own.
    const stale = target !== first.target && !(tap.own && (!tap.own.refused || tapHeld(tap.own)));
    const tell = useRef(moved);
    tell.current = moved;
    useEffect(() => {
        if (stale) tell.current();
    }, [stale]);
    return first.file && !stale && children(first.file, tap, first.version);
}
