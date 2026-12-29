/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useMemo, useState, type ReactNode } from "react";

const SVG_NS = "http://www.w3.org/2000/svg";

/** An `svg` block as an image address with its name, or null when it isn't a complete drawing. */
export function drawingFrom(source: string, addNamespace = true): { src: string; name: string } | null {
    const parsed = new DOMParser().parseFromString(source.trim(), "image/svg+xml");
    const root = parsed.documentElement;
    if (parsed.querySelector("parsererror") || root.localName !== "svg") return null;
    // A drawing written without the namespace is fine as inline HTML but blank as an image.
    if (root.namespaceURI !== SVG_NS) {
        if (root.namespaceURI !== null || !addNamespace) return null;
        return drawingFrom(source.trim().replace(/<svg\b/, `<svg xmlns="${SVG_NS}"`), false);
    }
    const title = [...root.children].find((child) => child.localName === "title")?.textContent?.trim();
    return {
        src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`,
        name: title || root.getAttribute("aria-label")?.trim() || "Drawing",
    };
}

/**
 * A drawing in a document. It is always an <img>: the browser then runs no script in it, follows no
 * link and loads nothing from outside. Anything that can't be drawn shows as its code instead.
 */
export function Drawing({ source, children }: { source: string; children: ReactNode }) {
    const drawing = useMemo(() => drawingFrom(source), [source]);
    const [failed, setFailed] = useState<string>();
    if (!drawing || failed === drawing.src) return children;
    return (
        <span className="mn_DocsDrawing">
            <img src={drawing.src} alt={drawing.name} onError={() => setFailed(drawing.src)} />
        </span>
    );
}
