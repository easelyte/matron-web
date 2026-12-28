// "Go to number": the shortcut that jumps to a tracker item, mission, milestone or project by its
// number. What a number names is looked up in number-lookup.tsx, which loads on demand.

import { useEffect } from "react";

import type { MatronJournalClient } from "./client";
import { isMacPlatform, modalDialogOpen } from "./jump-to-message";

/** True for the shortcut that opens the field: ⌘J on a Mac, Ctrl+J elsewhere. */
export function isGoToNumberShortcut(
    event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
    mac: boolean,
): boolean {
    if (event.altKey || event.shiftKey || event.key.toLowerCase() !== "j") return false;
    return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** Binds the shortcut for as long as the host is mounted; `enabled` false leaves the key alone. */
export function useGoToNumberShortcut(client: MatronJournalClient, enabled: boolean): void {
    useEffect(() => {
        if (!enabled) return undefined;
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.defaultPrevented || !isGoToNumberShortcut(event, isMacPlatform())) return;
            // A sheet or dialog owns the keyboard; Search would open beneath it.
            if (modalDialogOpen()) return;
            event.preventDefault();
            // Search does Go to as well: a number typed there comes up first and Enter opens it.
            client.openSearch();
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [client, enabled]);
}
