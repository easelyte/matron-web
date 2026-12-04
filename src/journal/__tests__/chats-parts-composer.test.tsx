/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ChatsLookContext } from "../chats-look";
import * as skin from "../new/chats/skin";
import { VoiceNoteBar } from "../voice-recorder";
import { voiceNoteSessionFor, type VoiceNoteSnapshot } from "../voice-note-session";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("new Chats composer parts", () => {
    it("loads the scoped composer accessories stylesheet with the skin", () => {
        expect(readFileSync(join(__dirname, "../new/chats/skin.ts"), "utf8")).toContain(
            'import "./composer-parts.pcss";',
        );
    });

    it.each([true, false])("gates the app-wide voice note look root (skin on: %s)", (on) => {
        const client = { sessionGeneration: 0 };
        const session = voiceNoteSessionFor(client);
        const snapshot: VoiceNoteSnapshot = {
            ...session.getSnapshot(),
            state: "recording",
            showsIndicator: true,
            elapsedMs: 7000,
            target: {
                key: "conversation:alice",
                kind: "conversation",
                contextKey: "alice",
                title: "alice",
                persistent: true,
            },
        };
        const snapshotSpy = jest.spyOn(session, "getSnapshot").mockReturnValue(snapshot);
        const host = document.createElement("div");
        document.body.appendChild(host);
        const root = createRoot(host);
        try {
            act(() =>
                root.render(
                    <ChatsLookContext.Provider value={on ? skin : undefined}>
                        <VoiceNoteBar client={client} onOpen={jest.fn()} />
                    </ChatsLookContext.Provider>,
                ),
            );
            const bar = host.querySelector(".mj_VoiceNoteBar")!;
            expect(bar.getAttribute("data-look")).toBe(on ? "new" : null);
            expect(bar.getAttribute("role")).toBe("region");
            expect(bar.getAttribute("aria-label")).toBe("Voice note");
            expect(bar.querySelector('[aria-label="Cancel voice note"]')).not.toBeNull();
            expect(bar.querySelector('[aria-label="Send voice note"]')).not.toBeNull();
            expect(bar.textContent).toContain("0:07");
            if (!on) expect(bar.getAttributeNames().sort()).toEqual(["aria-label", "class", "role"]);
        } finally {
            act(() => root.unmount());
            host.remove();
            snapshotSpy.mockRestore();
        }
    });
});
