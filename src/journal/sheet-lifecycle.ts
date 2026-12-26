/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useRef, type RefObject } from "react";

/** Escape closes the sheet; the mounted flag keeps a late response from touching an unmounted sheet. */
export function useSheetLifecycle(onClose: () => void): RefObject<boolean> {
    const mountedRef = useRef(true);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    useEffect(() => {
        mountedRef.current = true;
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            onCloseRef.current();
        };
        document.addEventListener("keydown", onKeyDown);
        return () => {
            mountedRef.current = false;
            document.removeEventListener("keydown", onKeyDown);
        };
    }, []);
    return mountedRef;
}
