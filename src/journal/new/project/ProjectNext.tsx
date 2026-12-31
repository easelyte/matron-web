/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { JournalApi, JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import { ErrorView } from "../../error-view";
import { CloseIcon } from "../../icons";
import { snippetText } from "../../plain-text";
import type { Session } from "../../types";
import { BriefSection } from "../page/brief";
import { FeedbackToast, PillButton } from "../primitives/primitives";

type Action = "start" | "dismiss";
type Suggestion = {
    id: string;
    mission_id: string;
    title: string;
    body: string;
    attempt?: { action: Action; key: string; busy: boolean };
};
type Props = {
    client?: MatronJournalClient;
    projectId: string;
    next?: string | null;
    retryNext?: () => void;
};

const unsubscribe = () => () => {};

export function ProjectNext(props: Props): React.ReactElement {
    const { client } = props;
    const session = useSyncExternalStore(client?.subscribe ?? unsubscribe, () => {
        const state = client?.getSnapshot();
        return state?.features?.project_suggestions_v1 === true ? state.session : undefined;
    });
    return <Next key={`${session && client?.sessionGeneration}:${props.projectId}`} {...props} session={session} />;
}

function Next({ client, projectId, next, retryNext, session }: Props & { session?: Session }): React.ReactElement {
    const generation = client?.sessionGeneration;
    const rows = useRef<Suggestion[]>([]);
    const api = useRef<JournalApi>(undefined);
    const refresh = useRef<() => void>(undefined);
    const [items, setItems] = useState(rows.current);
    const [notice, setNotice] = useState<string>();

    function publish(items: Suggestion[]) {
        rows.current = items;
        setItems(items);
    }

    useEffect(() => {
        if (!client || !session) return;
        const journal = new JournalApi(session.serverUrl, session.token);
        api.current = journal;
        const scope = new AbortController();
        let timer: number | undefined;
        let reading = false;
        let dirty = true;
        let protectedRows: Suggestion[] = [];
        const read = async () => {
            if (reading || !dirty || scope.signal.aborted || generation !== client.sessionGeneration) return;
            dirty = false;
            reading = true;
            try {
                const { items } = await journal.json<{ items: Suggestion[] }>(
                    `/projects/${encodeURIComponent(projectId)}/suggestions?limit=3`,
                    { signal: scope.signal },
                );
                if (scope.signal.aborted || dirty || generation !== client.sessionGeneration) return;
                // Keep rows the user is acting on while the server's update arrives.
                const kept = rows.current.filter((row) => row.attempt?.busy || protectedRows.includes(row));
                for (const item of items) {
                    const previous = rows.current.find(
                        (row) => row.id === item.id && row.mission_id === item.mission_id,
                    );
                    if (kept.length < 3 && !kept.some((row) => row.id === item.id)) kept.push(previous ?? item);
                }
                protectedRows = [];
                publish(kept);
            } catch {
                // A failed refresh keeps the last list until the next update.
            } finally {
                reading = false;
                if (dirty && timer === undefined) void read();
            }
        };
        const schedule = () => {
            dirty = true;
            if (timer !== undefined) return;
            protectedRows = rows.current.filter((item) => item.attempt?.busy);
            timer = window.setTimeout(() => {
                timer = undefined;
                void read();
            }, 250);
        };
        refresh.current = schedule;
        const stop = client.addLiveListener({
            frame: (frame) => {
                if (
                    frame.kind === "journal"
                        ? frame.type === "item" || frame.type === "mission"
                        : frame.kind === "control" && frame.op === "hello_ok"
                )
                    schedule();
            },
        });
        void read();
        return () => {
            stop();
            clearTimeout(timer);
            scope.abort();
            api.current = refresh.current = undefined;
        };
    }, [client, generation, projectId, session]);

    async function actOn(item: Suggestion, action: Action) {
        const journal = api.current;
        if (!journal || item.attempt?.busy || !rows.current.includes(item) || generation !== client?.sessionGeneration)
            return;
        const attempt = (item.attempt ??= { action, key: crypto.randomUUID(), busy: false });
        attempt.busy = true;
        publish([...rows.current]);
        try {
            await journal.request(`/items/${encodeURIComponent(item.id)}/suggestion`, {
                method: "POST",
                body: { action: attempt.action, mission_id: item.mission_id, mutation_key: attempt.key },
            });
        } catch (error) {
            if (journal !== api.current || generation !== client?.sessionGeneration) return;
            if (!(error instanceof JournalApiError) || error.status !== 409) {
                attempt.busy = false;
                publish([...rows.current]);
                return;
            }
            const current = error.body?.item as
                { state: string; mission_id: string; mission_state: string; labels: string[] } | undefined;
            setNotice(
                current?.state === "open" &&
                    current.mission_id === item.mission_id &&
                    current.mission_state === "open" &&
                    current.labels &&
                    !current.labels.includes("suggested")
                    ? "Already started"
                    : "This task moved or closed",
            );
        }
        if (journal !== api.current || generation !== client?.sessionGeneration) return;
        publish(rows.current.filter((row) => row !== item));
        refresh.current?.();
    }

    const sentence = next?.trim();
    return (
        <>
            {(sentence || retryNext || items.length > 0) && (
                <section className="mn_BriefSection mn_PjNext">
                    <BriefSection title="Next" note={items.length ? "suggested" : undefined} />
                    {retryNext ? <ErrorView retry={retryNext} /> : sentence && <p>{sentence}</p>}
                    {items.length > 0 && (
                        <ul className="mn_PjSuggestions">
                            {items.map((item) => {
                                const { attempt } = item;
                                const retry = attempt && !attempt.busy;
                                const label = retry ? `Retry ${attempt.action}` : attempt?.busy ? "Working…" : "Start";
                                const line = snippetText(item.body);
                                return (
                                    <li key={item.id}>
                                        <div>
                                            <div className="mn_DoneRow_title">{item.title}</div>
                                            {line && <div className="mn_BriefEmpty">{line}</div>}
                                        </div>
                                        <div className="mn_PjSuggestionActions">
                                            <PillButton
                                                variant="outline"
                                                disabled={attempt?.busy}
                                                className={retry ? "mj_RetryButton" : undefined}
                                                onClick={() => void actOn(item, "start")}
                                            >
                                                {label}
                                            </PillButton>
                                            {!retry && (
                                                <button
                                                    type="button"
                                                    className="mn_IconButton"
                                                    aria-label={`Dismiss ${item.title}`}
                                                    disabled={attempt?.busy}
                                                    onClick={() => void actOn(item, "dismiss")}
                                                >
                                                    <CloseIcon aria-hidden="true" />
                                                </button>
                                            )}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>
            )}
            {notice && <FeedbackToast feedback={{ message: notice }} onExpire={() => setNotice(undefined)} />}
        </>
    );
}
