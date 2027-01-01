/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useState, type ComponentProps } from "react";
import type { MatronJournalClient } from "../../client";
import { formatClockTime } from "../../date-format";
import { deferred } from "../../lazy";
import type { Session } from "../../types";
import { Sheet } from "../primitives/primitives";
import type { Preview } from "./DocumentHistory";
import { docPath } from "./doc-request";
import { SaveWords } from "./editor/SaveLine";
import { useShareView } from "./share-view";

const History = deferred<ComponentProps<typeof import("./DocumentHistory").default>>(
    () => import(/* webpackChunkName: "docs-history" */ "./DocumentHistory").then((ui) => ui.default),
    ({ close }, failed) => (
        <Sheet confirmation title="Version history" onClose={close}>
            <p role="status">{failed ? "Couldn’t load version history." : "Loading…"}</p>
        </Sheet>
    ),
    false,
);

export function OwnerVersion({
    client,
    account,
    id,
    summary,
    fallback,
    changed,
}: {
    client: MatronJournalClient;
    account: Session;
    id: string;
    summary: { title: string; version: number; updated_at: number };
    fallback?: string;
    changed: () => void;
}) {
    const { version, title, updated_at } = summary;
    const [open, setOpen] = useState(false);
    const { state } = useShareView<Preview>(client, account, docPath(id) + "/versions/" + version, {
        docId: id,
        enabled: () => client.getSnapshot().docsEditEnabled === true,
    });
    const author = state.value?.by_name ?? fallback;
    return (
        <>
            <button
                type="button"
                className="mn_DocsAction mn_DocsVersion"
                title="Version history"
                onClick={() => setOpen(true)}
            >
                <SaveWords path={docPath(id)}>
                    {author && `${author} · `}
                    <time dateTime={new Date(updated_at).toISOString()}>{formatClockTime(updated_at)}</time>
                </SaveWords>
            </button>
            {open && (
                <History
                    client={client}
                    account={account}
                    id={id}
                    title={title}
                    version={version}
                    head={state.value}
                    close={() => setOpen(false)}
                    changed={changed}
                />
            )}
        </>
    );
}
