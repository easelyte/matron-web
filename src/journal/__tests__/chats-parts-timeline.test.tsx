/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { ChatsLookContext } from "../chats-look";
import type { MatronJournalClient } from "../client";
import { CompactNudge } from "../compact-nudge";
import { EventContent, ToolStream } from "../components";
import {
    timelinePartsContext,
    timelinePartsEvents,
    timelinePartsToolStream,
} from "../new/chats/parts-fixtures-timeline";
import * as skin from "../new/chats/skin";
import type { JournalEvent } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("new Chats timeline parts", () => {
    it("loads the timeline stylesheet in the lazy skin chunk", () => {
        const skin = readFileSync(resolve(__dirname, "../new/chats/skin.ts"), "utf8");
        expect(skin).toContain('import "./timeline-parts.pcss";');
    });

    it("keeps the original notice markup until the skin is available", async () => {
        const client = { getSnapshot: () => ({ conversations: [] }) } as unknown as MatronJournalClient;
        const container = document.createElement("div");
        const root = createRoot(container);
        const event: JournalEvent = {
            seq: 1,
            convo_id: "example-chat",
            ts: 1,
            sender: "agent:example",
            type: "mission",
            payload: { action: "updated", num: 7, title: "Example mission" },
        };
        const render = (loaded: typeof skin | undefined) =>
            act(async () =>
                root.render(
                    <ChatsLookContext.Provider value={loaded}>
                        <EventContent client={client} event={event} answeredPromptReplies={new Map()} />
                    </ChatsLookContext.Provider>,
                ),
            );
        try {
            await render(undefined);
            expect(container.textContent).toContain("Mission #7 renamed");
            expect(container.textContent).not.toContain("Example mission");
            expect(container.querySelector(".mj_QuietNotice_text")).toBeNull();
            await render(skin);
            expect(container.querySelector(".mj_QuietNotice_text")?.textContent).toBe(
                "Mission #7 renamed · Example mission",
            );
            await render(undefined);
            expect(container.querySelector(".mj_QuietNotice_text")).toBeNull();
        } finally {
            await act(async () => root.unmount());
        }
    });

    it("provides renderable examples of the durable and live parts", async () => {
        const client = { getSnapshot: () => ({ conversations: [] }) } as unknown as MatronJournalClient;
        const container = document.createElement("div");
        const root = createRoot(container);
        try {
            await act(async () =>
                root.render(
                    <ChatsLookContext.Provider value={skin}>
                        <div data-look="new" className="mj_ChatView_body">
                            {timelinePartsEvents(Date.now(), "example-chat").map((event) => (
                                <EventContent
                                    key={event.seq}
                                    client={client}
                                    event={event}
                                    answeredPromptReplies={new Map()}
                                />
                            ))}
                            <ToolStream stream={timelinePartsToolStream} />
                            <CompactNudge context={timelinePartsContext} send={async () => undefined} />
                        </div>
                    </ChatsLookContext.Provider>,
                ),
            );
            // Match the prototype order without a CSS-only reorder that would leave tab order reversed.
            for (const card of [".mj_PromptCard_spawn", ".mj_PromptCard_chat"]) {
                const buttons = container.querySelectorAll(card + " .mj_PromptOptions button");
                expect([...buttons].map((button) => button.textContent)).toEqual(["Approve", "Decline"]);
            }
            const spawn = container.querySelector(".mj_PromptCard_spawn")!;
            expect(spawn.querySelector(".mj_PromptLabel")?.textContent).toBe("alice wants to start a session");
            expect(spawn.querySelector(".mj_SpawnDetail_from")).toBeNull();
            expect(spawn.querySelector(".mj_SpawnDetail_target .mn_ChatMeta_dot")).not.toBeNull();
            expect(spawn.querySelector(".mj_SpawnTask")?.textContent).toBeTruthy();
            for (const part of [
                "mj_ToolCard",
                "mj_LiveTool",
                "mj_DiffCard",
                "mj_QueuedReleaseCard",
                "mj_PromptCard_chat",
                "mj_PromptCard_spawn",
                "mj_QuietLine",
                "mj_CoordinatorNotice",
                "mj_CompactNudge",
            ]) {
                expect(container.querySelector("." + part)).not.toBeNull();
            }
        } finally {
            await act(async () => root.unmount());
        }
    });
});
