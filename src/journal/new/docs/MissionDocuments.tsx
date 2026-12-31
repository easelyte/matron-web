/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useState, useSyncExternalStore } from "react";

import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import { useLook } from "../../look";
import { isSubChat, type ClientState, type Conversation, type Mission, type Session } from "../../types";
import { BriefSection } from "../page/brief";
import { DocRow } from "./DocRow";
import { shareApi } from "./doc-request";
import type { DocSummary } from "./source";
import { YOUR_AGENT } from "../../agent-name";

const PREVIEW_COUNT = 5;

function canOpenDocs(state: ClientState, row: Conversation, num: number): boolean {
    return (
        state.docsEnabled === true &&
        row.mission_num === num &&
        row.session_state !== "done" &&
        row.session_state !== "closed" &&
        row.session_state !== "archived" &&
        !state.archivedIds.has(row.id) &&
        !isSubChat(row) &&
        row.chat_kind !== "people" &&
        !row.people_chat
    );
}

export default function MissionDocuments({
    account,
    client,
    mission,
}: {
    account: Session;
    client: MatronJournalClient;
    mission: Pick<Mission, "id" | "num">;
}): React.ReactElement | null {
    const [docs, setDocs] = useState<DocSummary[]>();
    const [failed, setFailed] = useState(false);
    const [attempt, retry] = useState(0);
    const [expanded, setExpanded] = useState(false);
    const { id, num } = mission;
    const chatsLook = useLook("chats");
    const chat = useSyncExternalStore(client.subscribe, () => {
        if (chatsLook !== "new") return undefined;
        const state = client.getSnapshot();
        let newest;
        for (const row of state.conversations) {
            if (canOpenDocs(state, row, num) && (!newest || row.created_at > newest.created_at)) newest = row;
        }
        return newest?.id;
    });

    useEffect(() => {
        const get = shareApi(account);
        let request: AbortController | undefined;
        let timer: number | undefined;
        function read() {
            request?.abort();
            const { signal } = (request = new AbortController());
            void get<{ docs?: DocSummary[] }>("/docs?mission=" + encodeURIComponent(id), { signal }).then(
                (result) => {
                    if (signal.aborted) return;
                    setDocs(Array.isArray(result?.docs) ? result.docs : undefined);
                    setFailed(false);
                },
                (error: unknown) => {
                    if (signal.aborted) return;
                    if (error instanceof JournalApiError && error.status === 404) {
                        setDocs(undefined);
                        setFailed(false);
                    } else setFailed(true);
                },
            );
        }
        // Keep the first mission paint independent of this secondary read.
        const frame = requestAnimationFrame(read);
        const stop = client.addLiveListener({
            frame: (event) => {
                if (
                    (event.kind === "control" && event.op === "hello_ok" && event.features?.docs === true) ||
                    (event.kind === "docs" &&
                        (event.op === "refresh" || (event.home?.kind === "mission" && event.home.id === id)))
                ) {
                    cancelAnimationFrame(frame);
                    request?.abort();
                    window.clearTimeout(timer);
                    timer = window.setTimeout(read, 60);
                }
            },
        });
        return () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(timer);
            request?.abort();
            stop();
        };
    }, [account, client, id, attempt]);

    if (!docs?.length && !failed) return null;
    const count = docs?.length ?? 0;
    return (
        <section className="mn_BriefSection mn_MissionDocs" aria-label="Documents">
            <BriefSection title="Documents" />
            {(expanded ? docs : docs?.slice(0, PREVIEW_COUNT))?.map((doc) => (
                <DocRow
                    key={doc.id}
                    doc={doc}
                    agent={doc.updated_by === "user" ? "You" : doc.updated_by === "agent" ? YOUR_AGENT : undefined}
                    onOpen={
                        chat
                            ? () => {
                                  const state = client.getSnapshot();
                                  const row = state.conversations.find(({ id }) => id === chat);
                                  if (row && canOpenDocs(state, row, num)) void client.openChatDocument(chat, doc.id);
                              }
                            : undefined
                    }
                />
            ))}
            {count > PREVIEW_COUNT && (
                <button
                    type="button"
                    className="mn_BriefMore"
                    aria-expanded={expanded}
                    onClick={() => setExpanded(!expanded)}
                >
                    {expanded ? "Show less" : `Show all ${count}`}
                </button>
            )}
            {failed && (
                <p className="mn_BriefEmpty" role="alert">
                    Couldn't load documents.{" "}
                    <button
                        type="button"
                        className="mn_BriefMore"
                        onClick={() => {
                            setFailed(false);
                            retry(attempt + 1);
                        }}
                    >
                        Retry
                    </button>
                </p>
            )}
        </section>
    );
}
