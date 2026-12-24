/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { narrowHeaderItems } from "../new/chats/ChatScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the header's ⋯ items for actions that left the row", () => {
    let container: HTMLDivElement;
    let root: Root;
    const sendMessage = jest.fn(async () => true);
    const client = { sendMessage } as unknown as MatronJournalClient;
    const picked: string[] = [];
    const pick = (run: () => void): void => {
        picked.push("pick");
        run();
    };
    const menu = {
        openDialog: jest.fn((run: () => void) => run()),
        openMedia: jest.fn(),
        openRooms: jest.fn(),
        openUsage: jest.fn(),
    };

    beforeEach(() => {
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
        picked.length = 0;
        jest.clearAllMocks();
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    const items = (hidden: string[], phone = false, extra = {}): string[] => {
        const items = narrowHeaderItems(client, "c1", hidden, true, phone, 2, extra)?.(pick, menu);
        act(() =>
            root.render(<>{items && Object.values(items).map((item, index) => <div key={index}>{item}</div>)}</>),
        );
        return [...container.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent ?? "");
    };
    const click = (name: string): void =>
        act(() =>
            [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
                .find((item) => item.textContent === name)!
                .click(),
        );

    it("lists nothing while every action is in the row", () => {
        expect(items([])).toEqual([]);
    });

    it("returns the desktop's folded rows and their actions", () => {
        const onTasks = jest.fn();
        const open = jest.fn();
        expect(
            items(["gauge", "tasks", "media", "compact", "rooms", "mission"], false, {
                onTasks,
                mission: { label: "Mission #12 · Release", open },
            }),
        ).toEqual([
            "Media, files & links",
            "Session status",
            "Tasks and decisions",
            "Mission #12 · Release",
            "Rooms · 2",
            "Compact context",
        ]);
        // Each item runs the same handler as the button it stands in for.
        click("Tasks and decisions");
        expect(onTasks).toHaveBeenCalledTimes(1);
        click("Mission #12 · Release");
        expect(open).toHaveBeenCalledTimes(1);
        click("Compact context");
        expect(sendMessage).toHaveBeenCalledWith("/snap-compact", "c1");
        click("Session status");
        expect(menu.openUsage).toHaveBeenCalledTimes(1);
        click("Rooms · 2");
        expect(menu.openRooms).toHaveBeenCalledTimes(1);
    });

    it("keeps the box and subtitle fields out of the menu (Session status lists them)", () => {
        expect(items(["box", "agent", "model", "folder", "col1", "col2"])).toEqual([]);
    });

    it("labels the folded phone rows and opens Tasks through the menu dialog handler", () => {
        const onTasks = jest.fn();
        const actions = { onTasks };
        expect(items(["rooms", "compact", "media", "gauge", "tasks"], true, actions)).toEqual([
            "Media",
            "Session status",
            "Tasks and decisions",
            "Rooms · 2",
            "Compact context",
        ]);
        click("Tasks and decisions");
        expect(onTasks).toHaveBeenCalledTimes(1);
        expect(menu.openDialog).toHaveBeenCalledWith(onTasks);
        click("Media");
        expect(menu.openMedia).toHaveBeenCalledTimes(1);
        click("Session status");
        expect(menu.openUsage).toHaveBeenCalledTimes(1);
        expect(items(["compact", "tasks"], true, actions)).toEqual(["Tasks and decisions", "Compact context"]);
    });
});
