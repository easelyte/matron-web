/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useRef, useState } from "react";
import type { MatronJournalClient } from "../../client";
import { formatMessageTime } from "../../room-sender";
import { CheckIcon } from "../../icons";
import type { ServerFrame, Session } from "../../types";
import { PillButton, Sheet } from "../primitives/primitives";
import { docPath, type OwnerSharing } from "./share-api";
import { useShareView } from "./share-view";
import { useShareWrites } from "./share-write";
import { DocumentPaper } from "./version-body";
import "./docs-share.pcss";

type Version = { version: number; title: string; updated_at: number; by_name: string };
export type Preview = Version & { markdown: string; private: boolean };

export default function DocumentHistory({
    client,
    account,
    id,
    title,
    version,
    head,
    close,
    changed,
}: {
    client: MatronJournalClient;
    account: Session;
    id: string;
    title: string;
    version: number;
    head?: Preview;
    close: () => void;
    changed: () => void;
}) {
    const path = docPath(id);
    const versionsPath = path + "/versions";
    const policy = {
        docId: id,
        enabled: () => client.getSnapshot().docsEditEnabled === true,
        extra: (frame: ServerFrame) => frame.kind === "docs" && (frame.op === "refresh" || frame.doc_id === id),
    };
    const list = useShareView<{ versions: Version[] }>(client, account, versionsPath, policy);
    const items = list.state.value?.versions;
    const current = Math.max(version, items?.[0]?.version ?? 0);
    const [choice, choose] = useState<number>();
    const selected = choice ?? current;
    const item = items?.find((item) => item.version === selected);
    const retained = !!item;
    const chosen = item && `${item.by_name} · ${formatMessageTime(item.updated_at)}`;
    const read = useShareView<Preview>(
        client,
        account,
        retained && head?.version !== selected ? versionsPath + "/" + selected : undefined,
        policy,
    );
    const preview = retained && (head?.version === selected ? head : read.state.value);
    const [confirm, setConfirm] = useState<number>();
    const sharing = useShareView<OwnerSharing>(
        client,
        account,
        confirm !== undefined ? path + "/sharing" : undefined,
        policy,
    );
    const share = sharing.state.value?.share;
    const write = useShareWrites({
        refresh: list.restart,
        staleMessage: "The document changed. Review the current version before going back.",
    })();
    const body = useRef<HTMLDivElement>(null);
    const goingBack = confirm !== undefined;
    const heading = useRef<HTMLHeadingElement>(null);
    const previousStage = useRef(goingBack);
    useLayoutEffect(() => {
        if (previousStage.current !== goingBack) heading.current?.focus({ preventScroll: true });
        previousStage.current = goingBack;
    }, [goingBack]);
    function leave() {
        if (goingBack) {
            write.reset();
            setConfirm(undefined);
        } else close();
    }
    const ready = preview && selected !== current && !read.state.stale && !list.state.stale;
    const reviewed = confirm === current && sharing.state.value?.version === current && !sharing.state.stale;
    return (
        <Sheet
            confirmation
            className="mn_DocShare_picker mn_DocShare_sharePicker mn_DocHistory"
            title={goingBack ? "Go back to this version?" : "Version history"}
            titleRef={heading}
            busy={!!write.busy}
            onClose={leave}
            footer={
                goingBack ? (
                    <>
                        <PillButton variant="outline" disabled={!!write.busy} onClick={leave}>
                            Cancel
                        </PillButton>
                        <PillButton
                            disabled={!!write.busy || (!write.retry && (!ready || !reviewed || write.stale))}
                            onClick={() => {
                                if (write.retry) return void write.run();
                                if (!reviewed || !ready) return;
                                const payload = { base_version: confirm, mutation_key: crypto.randomUUID() };
                                void write.run(async (signal) => {
                                    await list.api(versionsPath + "/" + selected + "/restore", {
                                        method: "POST",
                                        body: payload,
                                        signal,
                                    });
                                    if (!signal.aborted) {
                                        changed();
                                        close();
                                    }
                                });
                            }}
                        >
                            {write.retry ? "Retry" : "Go back"}
                        </PillButton>
                    </>
                ) : (
                    ready && <PillButton onClick={() => setConfirm(current)}>Go back to this version</PillButton>
                )
            }
        >
            {goingBack ? (
                <>
                    <p className="mn_SheetText">
                        This makes a new version with the text from {item ? formatMessageTime(item.updated_at) : "then"}
                        . Nothing is deleted.
                    </p>
                    {share && (
                        <p className="mn_SheetText">
                            {preview && preview.private
                                ? `This version is private. Going back to it stops sharing with ${share.recipient_label}.`
                                : `${share.recipient_label} sees it right away.`}
                        </p>
                    )}
                    {write.error ? (
                        <p role="alert">{write.error}</p>
                    ) : current !== confirm || (sharing.state.value && sharing.state.value.version !== confirm) ? (
                        <p role="alert">The document changed. Review the current version before going back.</p>
                    ) : sharing.state.failed || sharing.state.stale || sharing.state.ended || sharing.state.paused ? (
                        <p role="alert">
                            Couldn’t check sharing.{" "}
                            <button type="button" onClick={sharing.refresh}>
                                Retry
                            </button>
                        </p>
                    ) : (
                        !sharing.state.value && <p role="status">Checking sharing…</p>
                    )}
                </>
            ) : (
                <>
                    <p className="mn_SheetText">{title}</p>
                    {items ? (
                        <>
                            <ol>
                                {items.map((item) => (
                                    <li key={item.version}>
                                        <button
                                            type="button"
                                            className="mn_DocShare_contact"
                                            aria-pressed={selected === item.version}
                                            onClick={() => choose(item.version)}
                                        >
                                            <span>
                                                <strong>{item.by_name}</strong>
                                                <small>{formatMessageTime(item.updated_at)}</small>
                                            </span>
                                            {selected === item.version && <CheckIcon aria-hidden />}
                                        </button>
                                    </li>
                                ))}
                            </ol>
                            {preview ? (
                                <section
                                    aria-label={`Read-only preview: ${chosen}`}
                                    className="mn_DocHistory_preview mn_DocsPanel_paper"
                                >
                                    <p className="mn_SheetText">Preview · {chosen}</p>
                                    <DocumentPaper version={preview} body={body} />
                                </section>
                            ) : !retained || read.state.ended ? (
                                <p role="status">This version is no longer available.</p>
                            ) : read.state.failed ? (
                                <p role="alert">
                                    Couldn’t load the preview.{" "}
                                    <button type="button" onClick={read.refresh}>
                                        Retry
                                    </button>
                                </p>
                            ) : (
                                <p role="status">Loading preview…</p>
                            )}
                        </>
                    ) : list.state.failed || list.state.ended ? (
                        <p role="alert">
                            Couldn’t load the versions.{" "}
                            <button type="button" onClick={list.refresh}>
                                Retry
                            </button>
                        </p>
                    ) : (
                        <p role="status">Loading…</p>
                    )}
                </>
            )}
        </Sheet>
    );
}
