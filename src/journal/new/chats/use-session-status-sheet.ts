/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useState, type ComponentType, type MouseEvent, type RefObject } from "react";
import { reportChunkError } from "../../chunk-error";
import { openingTap, type OpeningTap, useOpeningTapGuard } from "../../use-dismissable-popover";
import type { SessionStatusSheetProps } from "./SessionStatusSheet";

/** The avatar and Session status menu items share the lazy modal and its opening gesture guard. */
export function useSessionStatusSheet(tapRef: RefObject<OpeningTap | null>) {
    const [Sheet, setSheet] = useState<ComponentType<SessionStatusSheetProps>>();
    const [open, setOpen] = useState(false);
    useOpeningTapGuard(open, tapRef);
    const close = (): void => setOpen(false);
    const show = (event: MouseEvent, opener: HTMLElement | null): void => {
        tapRef.current = openingTap(event);
        // Safari does not focus buttons on tap. The focus trap must know its opener.
        opener?.focus({ preventScroll: true });
        setOpen(true);
        if (!Sheet) {
            void import(/* webpackChunkName: "session-status-sheet" */ "./SessionStatusSheet").then(
                (module) => setSheet(() => module.SessionStatusSheet),
                (error) => {
                    close();
                    reportChunkError(error);
                },
            );
        }
    };
    return { Sheet, open, show, close };
}
