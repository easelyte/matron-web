/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** Keep the phone shell and reading sheets inside the visual viewport while typing. */
export function watchKeyboard(
    frame: HTMLElement,
    viewport: VisualViewport,
    phoneHomeScreen: boolean,
    phoneMax: number,
): () => void {
    // iOS shrinks the visual viewport for the keyboard, not necessarily the layout viewport.
    const update = (): void => {
        const { height, offsetTop, scale } = viewport;
        const coveredHeight = window.innerHeight - height;
        const occluded = scale === 1 && coveredHeight > 100;
        frame.toggleAttribute("data-keyboard-open", phoneHomeScreen && window.innerWidth <= phoneMax && occluded);
        frame.toggleAttribute("data-sheet-keyboard", occluded);
        frame.style.setProperty("--mn-keyboard-height", occluded ? `${height}px` : "");
        frame.style.setProperty("--mn-sheet-viewport-top", occluded ? `${offsetTop}px` : "");
        frame.style.setProperty(
            "--mn-sheet-viewport-bottom",
            occluded ? `${Math.max(0, coveredHeight - offsetTop)}px` : "",
        );
    };
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    update();
    return () => {
        viewport.removeEventListener("resize", update);
        viewport.removeEventListener("scroll", update);
        window.removeEventListener("resize", update);
    };
}
