/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useState } from "react";
import type { MatronJournalClient } from "../../client";
import { DocSharePicker } from "../../deferred-ui";
import type { Session } from "../../types";
import type { GoogleFile } from "./google-api";
import type { GoogleStore } from "./google-store";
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
    if (!file) return null;
    switch (dialog) {
        case "review":
            return (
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
            );
        case "send":
            return <GoogleSend {...shared} file={file} reviewed={reviewed === version} review={() => show("review")} />;
        case "agree":
            return <GoogleAgree {...shared} file={file} review={() => show("review")} />;
        case "stop":
        case "copy":
            return (
                <GoogleStop
                    store={store}
                    file={file}
                    copy={dialog === "copy"}
                    close={close}
                    stopped={() => show(dialog === "copy" ? "share" : undefined)}
                />
            );
    }
    return null;
}
