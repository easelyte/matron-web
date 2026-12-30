/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { MatronJournalClient } from "../../client";
import { ErrorView } from "../../error-view";
import { CloseIcon } from "../../icons";
import { snippetText } from "../../plain-text";
import type { ProjectDetail, TrackerItem } from "../../types";
import { BriefSection } from "../page/brief";
import { FeedbackToast, PillButton } from "../primitives/primitives";

type Action = {
    phase: "starting" | "failed" | "started" | "dismissing" | "dismissed";
    key?: string;
    commented?: boolean;
};

// Keep Start's retry key and completed comment across visits in the same session.
class SuggestionActions {
    private actions = new Map<string, Action>();
    private listeners = new Set<() => void>();

    public constructor(public readonly session: number) {}
    public snapshot = () => this.actions;
    public subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };
    public change(id: string, action?: Action) {
        this.actions = new Map(this.actions);
        if (action) this.actions.set(id, action);
        else this.actions.delete(id);
        for (const listener of this.listeners) listener();
    }
}

const actionsByClient = new WeakMap<MatronJournalClient, SuggestionActions>();
const noActions = new SuggestionActions(0);

function actionsFor(client?: MatronJournalClient): SuggestionActions {
    if (!client) return noActions;
    const session = client.sessionGeneration;
    const previous = actionsByClient.get(client);
    if (previous?.session === session) return previous;
    const actions = new SuggestionActions(session);
    actionsByClient.set(client, actions);
    return actions;
}

export function ProjectNext({
    client,
    detail,
    next,
    retryNext,
}: {
    client?: MatronJournalClient;
    detail: ProjectDetail;
    next?: string | null;
    retryNext?: () => void;
}): React.ReactElement | null {
    const { project, missions } = detail;
    const [items, setItems] = useState<TrackerItem[]>([]);
    const latestItems = useRef(items);
    const store = actionsFor(client);
    const actions = useSyncExternalStore(store.subscribe, store.snapshot);
    const [dismissFailed, setDismissFailed] = useState(false);

    useEffect(() => {
        if (!client) return;
        let active = true;
        const finished = [...store.snapshot()].filter(
            ([, action]) => action.phase === "started" || action.phase === "dismissed",
        );
        void client.fetchProjectSuggestions().then(
            (page) => {
                if (!active) return;
                for (const [id, action] of finished) {
                    if (store.snapshot().get(id) === action) store.change(id);
                }
                const suggestions = (page?.items ?? [])
                    .filter(
                        (item) => item.state === "open" && item.kind === "task" && item.labels?.includes("suggested"),
                    )
                    .sort((a, b) => b.created_at - a.created_at);
                latestItems.current = suggestions;
                setItems(suggestions);
            },
            () => {},
        );
        return () => {
            active = false;
        };
    }, [client, project, missions, store]);

    async function start(item: TrackerItem) {
        if (!client) return;
        const previous = store.snapshot().get(item.id);
        if (previous && previous.phase !== "failed") return;
        const generation = client.sessionGeneration;
        const action: Action = { ...previous, phase: "starting", key: previous?.key ?? crypto.randomUUID() };
        store.change(item.id, action);
        const commented =
            action.commented ||
            (await client.commentItem(item.num, { body: "Start this." }, action.key).catch(() => false));
        if (generation !== client.sessionGeneration) return;
        const labels = latestItems.current.find(({ id }) => id === item.id)?.labels ?? item.labels;
        const started =
            commented &&
            (await client
                .setItemLabels(
                    item.num,
                    labels.filter((label) => label !== "suggested"),
                )
                .catch(() => false));
        store.change(item.id, { ...action, commented, phase: started ? "started" : "failed" });
    }

    async function dismiss(item: TrackerItem) {
        if (!client) return;
        const previous = store.snapshot().get(item.id);
        if (previous && (previous.phase !== "failed" || previous.commented)) return;
        store.change(item.id, { phase: "dismissing" });
        const ok = await client.closeTrackerItem(item.num, "cancelled").catch(() => false);
        store.change(item.id, ok ? { phase: "dismissed" } : previous);
        if (!ok) setDismissFailed(true);
    }

    const open = new Set(missions.filter(({ state }) => state === "open").map(({ id }) => id));
    const visible = items
        .filter(
            ({ id, mission_id }) => mission_id && open.has(mission_id) && !actions.get(id)?.phase.startsWith("dismiss"),
        )
        .slice(0, 3);
    const sentence = next?.trim();
    return (
        <>
            {(sentence || retryNext || visible.length > 0) && (
                <section className="mn_BriefSection mn_PjNext">
                    <BriefSection title="Next" note={visible.length ? "suggested" : undefined} />
                    {retryNext ? <ErrorView retry={retryNext} /> : sentence && <p>{sentence}</p>}
                    {visible.length > 0 && (
                        <ul className="mn_PjSuggestions">
                            {visible.map((item) => {
                                const action = actions.get(item.id);
                                const phase = action?.phase;
                                const line = snippetText(item.body.trimStart().split(/\r?\n/, 1)[0]);
                                return (
                                    <li key={item.id}>
                                        <div>
                                            <div className="mn_DoneRow_title">{item.title}</div>
                                            {line && <div className="mn_BriefEmpty">{line}</div>}
                                            {phase === "failed" && (
                                                <div className="mn_BriefEmpty" role="alert">
                                                    Couldn't start.
                                                </div>
                                            )}
                                        </div>
                                        {phase === "started" ? (
                                            <span className="mn_BriefEmpty" role="status">
                                                Started
                                            </span>
                                        ) : (
                                            <div className="mn_PjSuggestionActions">
                                                <PillButton
                                                    variant="outline"
                                                    disabled={phase === "starting"}
                                                    onClick={() => void start(item)}
                                                >
                                                    {phase === "failed"
                                                        ? "Retry"
                                                        : phase === "starting"
                                                          ? "Starting…"
                                                          : "Start"}
                                                </PillButton>
                                                <button
                                                    type="button"
                                                    className="mn_IconButton"
                                                    aria-label={`Dismiss ${item.title}`}
                                                    disabled={phase === "starting" || action?.commented}
                                                    onClick={() => void dismiss(item)}
                                                >
                                                    <CloseIcon aria-hidden="true" />
                                                </button>
                                            </div>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>
            )}
            {dismissFailed && (
                <FeedbackToast
                    feedback={{ failed: true, message: "Couldn't dismiss the suggestion." }}
                    onExpire={() => setDismissFailed(false)}
                />
            )}
        </>
    );
}
