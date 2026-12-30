/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useEffect, useRef, useState } from "react";

/**
 * The entries that were on screen, in a page someone could see. Loading a list, scrolling past
 * without stopping, or a browser that can't tell, never counts.
 */
export function useOnScreen(enabled: boolean, seen: (ids: string[]) => void) {
    const [root, setRoot] = useState<HTMLElement | null>(null);
    const report = useRef(seen);
    report.current = seen;
    useEffect(() => {
        if (!root || !enabled || typeof IntersectionObserver !== "function") return;
        const showing = new Set<string>();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const settle = () => {
            clearTimeout(timer);
            if (showing.size && document.visibilityState !== "hidden")
                timer = setTimeout(() => report.current([...showing]), 600);
        };
        const observer = new IntersectionObserver(
            (entries) => {
                for (const { target, isIntersecting, intersectionRatio, intersectionRect, rootBounds } of entries) {
                    const id = (target as HTMLElement).dataset.seen;
                    if (!id) continue;
                    // A long comment never fits: filling half the window is enough.
                    const enough =
                        intersectionRatio >= 0.6 || (!!rootBounds && intersectionRect.height >= rootBounds.height / 2);
                    if (isIntersecting && enough) showing.add(id);
                    else showing.delete(id);
                }
                settle();
            },
            { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] },
        );
        const watch = () => {
            showing.clear();
            observer.disconnect();
            root.querySelectorAll("[data-seen]").forEach((entry) => observer.observe(entry));
        };
        const changes = new MutationObserver(watch);
        changes.observe(root, { childList: true, subtree: false, attributes: true, attributeFilter: ["data-batch"] });
        watch();
        document.addEventListener("visibilitychange", settle);
        return () => {
            clearTimeout(timer);
            observer.disconnect();
            changes.disconnect();
            document.removeEventListener("visibilitychange", settle);
        };
    }, [root, enabled]);
    return setRoot;
}
