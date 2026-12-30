/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act, useState } from "react";
import { createRoot } from "react-dom/client";

import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { setLook } from "../look";
import { DocsSourceContext, type ChatDocs } from "../new/docs/context";
import DocsController from "../new/docs/controller";
import { NO_DOCS, noneDocsSource, type DocSummary } from "../new/docs/source";
import MissionDocuments from "../new/docs/MissionDocuments";
import { shareApi } from "../new/docs/doc-request";
import type { ClientState, Conversation, ServerFrame, Session } from "../types";

jest.mock("../new/docs/doc-request", () => ({ shareApi: jest.fn() }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const account: Session = {
    serverUrl: "https://example.com",
    token: "fixture",
    deviceId: 1,
    userId: 2,
    username: "alice",
};
const mission = { id: "mission-a", num: 7 };
const docs: DocSummary[] = Array.from({ length: 8 }, (_, i) => ({
    id: `doc-${i}`,
    title: `Trace ${i + 1}`,
    version: 3,
    updated_at: Date.UTC(2026, 5, 10, 10, 20),
    updated_by: "agent",
    home: { kind: "mission", id: mission.id },
    bytes: 12,
}));
const chat = (id: string, created_at: number, mission_num: number): Conversation => ({
    id,
    created_at,
    mission_num,
    title: id,
    last_seq: 0,
    unread_count: 0,
    read_up_to_seq: 0,
    snippet: "",
    session_state: "idle",
});

describe("mission documents", () => {
    const client = new MatronJournalClient();
    const read = jest.fn();
    const rendered = document.createElement("div");
    let root: ReturnType<typeof createRoot>;
    let onFrame: ((frame: ServerFrame) => void) | undefined;

    function patch(update: Partial<ClientState>) {
        client["patch"](update);
    }

    function conversations(rows: Conversation[]) {
        patch({ conversations: rows });
    }

    async function paint() {
        await act(async () => {
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        });
    }

    beforeEach(() => {
        setLook("chats", "new");
        patch({ docsEnabled: true, archivedIds: new Set() });
        (shareApi as jest.Mock).mockReturnValue(read);
        read.mockReset().mockResolvedValue({ docs });
        jest.spyOn(client, "addLiveListener").mockImplementation(({ frame }) => {
            onFrame = frame;
            return () => {
                onFrame = undefined;
            };
        });
        document.body.append(rendered);
        root = createRoot(rendered);
    });

    afterEach(() => {
        act(() => root.unmount());
        rendered.remove();
        setLook("chats", "current");
        jest.restoreAllMocks();
    });

    it("reads after mounting, opens the newest current chat, and reacts to a matching docs frame", async () => {
        conversations([chat("older", 1, 7), chat("newest", 2, 7), chat("elsewhere", 3, 9)]);
        const open = jest.spyOn(client, "openChatDocument").mockResolvedValue();
        act(() => root.render(<MissionDocuments account={account} client={client} mission={mission} />));
        expect(read).not.toHaveBeenCalled();
        await paint();
        expect(read).toHaveBeenCalledTimes(1);
        expect(read.mock.calls[0][0]).toBe("/docs?mission=mission-a");
        expect(rendered.querySelectorAll(".mn_DocRow")).toHaveLength(5);
        act(() => rendered.querySelector<HTMLButtonElement>(".mn_BriefMore")!.click());
        expect(rendered.querySelectorAll(".mn_DocRow")).toHaveLength(8);
        act(() => rendered.querySelector<HTMLButtonElement>("button.mn_DocRow")!.click());
        expect(open).toHaveBeenCalledWith("newest", "doc-0");
        act(() => conversations([chat("elsewhere", 3, 9)]));
        expect(rendered.querySelectorAll("button.mn_DocRow")).toHaveLength(0);
        const changed = { kind: "docs", op: "changed", doc_id: "doc-0", version: 4 } as const;
        act(() => onFrame?.({ ...changed, home: { kind: "mission" as const, id: "elsewhere" } }));
        expect(read).toHaveBeenCalledTimes(1);
        read.mockResolvedValue({ docs: [] });
        await act(async () => {
            onFrame?.({ ...changed, home: { kind: "mission" as const, id: mission.id } });
            await new Promise((resolve) => setTimeout(resolve, 80));
        });
        expect(rendered.textContent).toBe("");
        expect(read).toHaveBeenCalledTimes(2);
    });

    it("offers only open top-level chats on the current mission and rechecks the target on tap", async () => {
        const eligible = chat("eligible", 1, mission.num);
        const ineligible = [
            { ...chat("closed", 2, mission.num), session_state: "done" },
            chat("archived", 3, mission.num),
            { ...chat("child", 4, mission.num), parent_convo_id: "eligible" },
            { ...chat("people", 5, mission.num), chat_kind: "people" as const },
        ];
        patch({ archivedIds: new Set(["archived"]), conversations: [eligible, ...ineligible] });
        const open = jest.spyOn(client, "openChatDocument").mockResolvedValue();
        act(() => root.render(<MissionDocuments account={account} client={client} mission={mission} />));
        await paint();
        const button = rendered.querySelector<HTMLButtonElement>("button.mn_DocRow")!;
        act(() => button.click());
        expect(open).toHaveBeenLastCalledWith("eligible", "doc-0");

        // Tap the existing button before React has rendered the new snapshot.
        act(() => {
            conversations([{ ...eligible, mission_num: 9 }, ...ineligible]);
            button.click();
        });
        expect(open).toHaveBeenCalledTimes(1);
        expect(rendered.querySelectorAll("button.mn_DocRow")).toHaveLength(0);
        expect(rendered.querySelectorAll(".mn_DocRow")).toHaveLength(5);
    });

    it("coalesces matching changes and reconnects, and cancels a queued refresh on departure", async () => {
        act(() => root.render(<MissionDocuments account={account} client={client} mission={mission} />));
        await paint();
        jest.useFakeTimers();
        try {
            const changed = {
                kind: "docs",
                op: "changed",
                doc_id: "doc-0",
                version: 4,
                home: { kind: "mission", id: mission.id },
            } as const;
            act(() => {
                for (let i = 0; i < 10; i++) onFrame?.(changed);
                onFrame?.({ kind: "docs", op: "refresh" });
                onFrame?.({ kind: "control", op: "hello_ok", features: { docs: true } });
            });
            expect(read).toHaveBeenCalledTimes(1);
            await act(async () => jest.advanceTimersByTimeAsync(100));
            expect(read).toHaveBeenCalledTimes(2);
            act(() => {
                onFrame?.(changed);
                root.render(null);
            });
            await act(async () => jest.advanceTimersByTimeAsync(100));
            expect(read).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    });

    it("shows a retry for an error and hides the section for a missing route", async () => {
        read.mockRejectedValueOnce(new Error("Unavailable")).mockRejectedValueOnce(
            new JournalApiError("Not found", 404),
        );
        act(() => root.render(<MissionDocuments account={account} client={client} mission={mission} />));
        await paint();
        expect(rendered.textContent).toContain("Couldn't load documents.");
        act(() => rendered.querySelector("button")!.click());
        await paint();
        expect(rendered.textContent).toBe("");
        expect(read).toHaveBeenCalledTimes(2);
    });
});

describe("document links", () => {
    const client = new MatronJournalClient();
    const chatId = "garden";
    const source = { ...noneDocsSource, listDocs: (id: string) => (id === chatId ? docs : NO_DOCS) };

    function connect() {
        client["patch"]({ session: account, conversations: [chat(chatId, 1, mission.num)] });
        jest.replaceProperty(client as unknown as { database: object }, "database", {});
        jest.spyOn(client, "loadOlderHistory").mockResolvedValue();
        jest.spyOn(client as never, "refreshSelectedConversation").mockResolvedValue(undefined as never);
    }

    afterEach(() => jest.restoreAllMocks());

    it("clears a pending target when switching chats or opening another screen", async () => {
        connect();
        await client.openChatDocument(chatId, "doc-0");
        const pending = client.getSnapshot().documentTarget;
        expect(pending?.chat).toBe(chatId);
        await client.selectConversation("other");
        expect(client.getSnapshot().documentTarget).toBeUndefined();
        await client.openChatDocument(chatId, "doc-0");
        client.openOpsView();
        expect(client.getSnapshot().documentTarget).toBeUndefined();
    });

    it("opens only in the destination controller and closes the competing pane", async () => {
        connect();
        const container = document.body.appendChild(document.createElement("div"));
        const root = createRoot(container);
        const publish = jest.fn<void, [ChatDocs | undefined]>();
        const host = { current: container };
        function Chat({ id }: { id: string }) {
            const [neighboursOpen, setOpen] = useState(true);
            return (
                <DocsSourceContext.Provider value={{ enabled: true, source }}>
                    <DocsController
                        client={client}
                        conversationId={id}
                        account={account}
                        streamAgentName={() => "Claude"}
                        closeNeighbours={() => setOpen(false)}
                        neighboursOpen={neighboursOpen}
                        host={host}
                        publish={publish}
                    />
                </DocsSourceContext.Provider>
            );
        }
        try {
            await client.openChatDocument(chatId, "doc-0");
            act(() => root.render(<Chat key="other" id="other" />));
            expect(client.getSnapshot().documentTarget?.chat).toBe(chatId);
            act(() => root.render(<Chat key={chatId} id={chatId} />));
            expect(publish.mock.lastCall?.[0]?.selected?.id).toBe("doc-0");
            expect(publish.mock.lastCall?.[0]?.reading).toBe(true);
            expect(client.getSnapshot().documentTarget).toBeUndefined();
        } finally {
            act(() => root.unmount());
            container.remove();
        }
    });
});
