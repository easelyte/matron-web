/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { SignOutUnsavedSheet } from "../SignOutPrompt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SignOutUnsavedSheet", () => {
    let host: HTMLDivElement;
    let root: Root;
    const client = {
        retrySignOut: jest.fn().mockResolvedValue(undefined),
        signOutAnyway: jest.fn().mockResolvedValue(undefined),
        dismissSignOutPrompt: jest.fn(),
    };
    const button = (action: string): HTMLButtonElement =>
        document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`) as HTMLButtonElement;

    beforeEach(async () => {
        jest.clearAllMocks();
        host = document.body.appendChild(document.createElement("div"));
        root = createRoot(host);
        await act(async () => {
            root.render(
                <SignOutUnsavedSheet
                    client={client as unknown as MatronJournalClient}
                    switches={["transfers", "spawnApproval"]}
                />,
            );
        });
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        host.remove();
    });

    it("names the switches that may still be on", () => {
        const dialog = document.querySelector('[role="alertdialog"]');
        expect(dialog?.textContent).toContain("Not signed out yet");
        expect(dialog?.textContent).toContain(
            "Coordinator approval of file transfers and Auto-approval may still be on: turning them off was not saved.",
        );
    });

    it("says it for a single switch", async () => {
        await act(async () => {
            root.render(
                <SignOutUnsavedSheet client={client as unknown as MatronJournalClient} switches={["consent"]} />,
            );
        });
        expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
            "Coordinator approval of chats and spawns may still be on: turning it off was not saved.",
        );
    });

    it("Try again saves again and signs out", async () => {
        await act(async () => button("sign-out-retry").click());
        expect(client.retrySignOut).toHaveBeenCalledTimes(1);
        expect(client.signOutAnyway).not.toHaveBeenCalled();
    });

    it("Sign out anyway signs out as it is", async () => {
        await act(async () => button("sign-out-anyway").click());
        expect(client.signOutAnyway).toHaveBeenCalledTimes(1);
        expect(client.retrySignOut).not.toHaveBeenCalled();
    });

    it("Escape closes the prompt and signs nobody out", async () => {
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(client.dismissSignOutPrompt).toHaveBeenCalledTimes(1);
        expect(client.signOutAnyway).not.toHaveBeenCalled();
    });

    it("gives the buttons back when a choice fails", async () => {
        client.signOutAnyway.mockRejectedValueOnce(new Error("storage is unavailable"));
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        await act(async () => button("sign-out-anyway").click());

        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
        expect(button("sign-out-anyway").disabled).toBe(false);
        expect(button("sign-out-retry").disabled).toBe(false);
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(client.dismissSignOutPrompt).toHaveBeenCalledTimes(1);
    });

    it("Escape does nothing once Try again is under way", async () => {
        let finish: () => void = () => undefined;
        client.retrySignOut.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
        await act(async () => button("sign-out-retry").click());
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(client.dismissSignOutPrompt).not.toHaveBeenCalled();

        await act(async () => finish());
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(client.dismissSignOutPrompt).toHaveBeenCalledTimes(1);
    });
});
