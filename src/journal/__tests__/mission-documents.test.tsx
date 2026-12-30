/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";

import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import MissionDocuments from "../new/docs/MissionDocuments";
import { shareApi } from "../new/docs/doc-request";
import type { ClientState, Conversation, ServerFrame, Session } from "../types";

jest.mock("../new/docs/doc-request", () => ({ shareApi: jest.fn() }));

const account: Session = {
    serverUrl: "https://example.com",
    token: "fixture",
    deviceId: 1,
    userId: 2,
    username: "alice",
};
const mission = { id: "mission-a", num: 7 };
const docs = Array.from({ length: 8 }, (_, i) => ({
    id: `doc-${i}`,
    title: `Trace ${i + 1}`,
    version: 3,
    updated_at: Date.UTC(2026, 5, 10, 10, 20),
    updated_by: "agent",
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

    function conversations(rows: Conversation[]) {
        (client as unknown as { patch(update: Partial<ClientState>): void }).patch({ conversations: rows });
    }

    async function paint() {
        await act(async () => {
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        });
    }

    beforeEach(() => {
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
        await act(async () => onFrame?.({ ...changed, home: { kind: "mission" as const, id: mission.id } }));
        expect(rendered.textContent).toBe("");
        expect(read).toHaveBeenCalledTimes(2);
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
