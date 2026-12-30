/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useRef } from "react";

export function useDocumentViewport() {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const scrim = ref.current?.closest<HTMLElement>(".mn_Sheet_scrim");
        const viewport = window.visualViewport;
        if (!scrim || !viewport) return;
        const size = () => {
            const keyboard = viewport.scale === 1 && window.innerHeight - viewport.height > 100;
            scrim.style.setProperty("--mn-doc-viewport", keyboard ? `${viewport.height}px` : "");
            scrim.style.setProperty("--mn-doc-viewport-top", keyboard ? `${viewport.offsetTop}px` : "");
        };
        size();
        viewport.addEventListener("resize", size);
        viewport.addEventListener("scroll", size);
        return () => {
            viewport.removeEventListener("resize", size);
            viewport.removeEventListener("scroll", size);
            scrim.style.removeProperty("--mn-doc-viewport");
            scrim.style.removeProperty("--mn-doc-viewport-top");
        };
    }, []);
    return ref;
}
