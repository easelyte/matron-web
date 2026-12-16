/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts the new Memories screen on the live client: hands it the loaded memories and the open
 * one, and turns taps into the same client calls the current Memories view makes. Shown in place
 * of the current view when `look.memories` is `new` (see TrackerPane, which loads this module only
 * then).
 */

import React, { useMemo } from "react";

import type { MatronJournalClient } from "../../client";
import { scopeSuggestions } from "../../tracker/memory-scope";
import type { ClientState } from "../../types";
import { MemoriesScreen } from "./MemoriesScreen";

export function MemoriesMount({
    client,
    state,
    visible,
}: {
    client: MatronJournalClient;
    state: ClientState;
    visible: boolean;
}): React.ReactElement {
    const generation = client.sessionGeneration;
    const source = useMemo(
        () => ({
            listDevices: () => client.listDevices(),
            boxMemoryRequest: (...args: Parameters<MatronJournalClient["boxMemoryRequest"]>) =>
                client.sessionGeneration === generation
                    ? client.boxMemoryRequest(...args)
                    : Promise.resolve({ ok: false, origin: "teardown", code: "aborted" } as const),
        }),
        [client, generation],
    );
    const memories = state.memories;
    const agents = state.agents;
    const suggestions = useMemo(
        () =>
            scopeSuggestions(
                memories ?? [],
                (agents ?? []).map((agent) => agent.name),
            ),
        [memories, agents],
    );
    const reload = (): void => void client.loadMemories();
    const listStatus =
        memories === undefined
            ? state.memoriesError
                ? { title: "Couldn't load memories", retry: reload }
                : { title: "Loading…" }
            : undefined;
    // As in the current look: a failed refresh keeps the loaded list, so say it may be out of date.
    const notices =
        memories !== undefined && state.memoriesError
            ? [{ text: "Couldn't refresh memories, so they may be out of date.", retry: reload }]
            : [];

    return (
        <MemoriesScreen
            key={generation}
            boxNotes={source}
            visible={visible}
            memories={memories}
            selectedName={state.trackerView?.selectedMemoryName}
            now={Date.now()}
            writer={client}
            suggestions={suggestions}
            onOpen={(name) => client.openTrackerMemory(name)}
            onNew={() => client.openTrackerMemory("")}
            onClose={() => client.closeTrackerMemory()}
            onCreated={(name) => client.openTrackerMemory(name)}
            listStatus={listStatus}
            notices={notices}
        />
    );
}

export default MemoriesMount;
