/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { ItemDetail } from "../tracker/ItemDetail";
import type { DisplayMode, SpawnConsentRows } from "../types";
import { fakeSeen, trackerComment, trackerItem } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ItemDetail on a request the Coordinator approved by itself", () => {
    let root: Root | undefined;
    let container: HTMLDivElement | undefined;
    afterEach(async () => {
        if (root) await act(async () => root!.unmount());
        container?.remove();
        root = undefined;
        container = undefined;
    });

    async function thread(mode: DisplayMode, rows: SpawnConsentRows): Promise<string> {
        const client = {
            seen: fakeSeen(),
            spawnConsentRows: jest.fn().mockResolvedValue(rows),
            getSnapshot: jest.fn().mockReturnValue({
                selectedConversationId: "c1",
                conversations: [],
                userSettings: { notices: true, display_mode: mode },
            }),
        };
        container = document.createElement("div");
        document.body.append(container);
        await act(async () => {
            root = createRoot(container!);
            root.render(
                <ItemDetail
                    item={trackerItem({ links: [{ url: "matron://consent/spawn/r1", label: "Request" }] as never })}
                    comments={[
                        trackerComment({ id: "cm_1", author: "agent", body: "Spawned the helper." }),
                        trackerComment({ id: "cm_2", author: "user", body: "Thanks", created_at: 2 }),
                    ]}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />,
            );
        });
        return container.querySelector(".mj_TrackerThread")?.textContent ?? "";
    }

    const approved = (outcome: SpawnConsentRows["outcome"] = null): SpawnConsentRows => ({
        request: null,
        outcome,
        coordinatorDecision: { kind: "spawn", approved: true, reason: "", askId: "r1" },
    });

    it.each(["quiet", "standard"] as const)("hides the agent's reply in %s mode", async (mode) => {
        const text = await thread(mode, approved());
        expect(text).not.toContain("Spawned the helper.");
        expect(text).toContain("Thanks");
    });

    it("shows it in Developer mode", async () => {
        expect(await thread("developer", approved())).toContain("Spawned the helper.");
    });

    it("shows it when the request failed", async () => {
        expect(await thread("quiet", approved({ outcome: "failed" }))).toContain("Spawned the helper.");
    });
});
