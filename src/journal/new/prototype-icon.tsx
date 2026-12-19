/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useCallback } from "react";
import { registerPrototypeIcon } from "../adaptive-icon";
import { prototypeDrawings, type PrototypeIconName } from "./prototype-drawings";

export type { PrototypeIconName };

// Cache the proposal's centred drawing bounds, independently of the control's size.
const centredBoxes = new Map<PrototypeIconName, string>();
// Icons mounted in this task whose drawing has no cached box yet, waiting for measureIcons.
const waiting = new Map<SVGSVGElement, PrototypeIconName>();
let measureQueued = false;

/**
 * Measures every icon that is waiting, in one layout. Each getBBox needs the document laid out,
 * and an icon mounting with the rest of a screen finds it dirty: measured one by one, the chat
 * list paid eight full style and layout passes on load and an opened chat eighteen more (about
 * half a second at 4x CPU throttling). Together they share one pass. Queued as a microtask, so it
 * still runs before the frame that first paints the icons. Exported for tests.
 */
export function measureIcons(): void {
    measureQueued = false;
    if (!waiting.size) return;
    const icons = [...waiting];
    waiting.clear();
    const samples = new Map<PrototypeIconName, SVGSVGElement>();
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;left:-9999px;top:0;width:24px;height:24px;visibility:hidden";
    for (const [svg, name] of icons) {
        if (centredBoxes.has(name) || samples.has(name)) continue;
        const sample = svg.cloneNode(true) as SVGSVGElement;
        sample.removeAttribute("class");
        sample.setAttribute("viewBox", "0 0 24 24");
        sample.style.cssText = "position:absolute;left:0;top:0;width:24px;height:24px";
        samples.set(name, sample);
        host.append(sample);
    }
    if (samples.size) {
        document.body.appendChild(host);
        try {
            for (const [name, sample] of samples) {
                const bb = sample.getBBox();
                if (bb.width || bb.height) {
                    centredBoxes.set(
                        name,
                        `${(bb.x + bb.width / 2 - 12).toFixed(3)} ${(bb.y + bb.height / 2 - 12).toFixed(3)} 24 24`,
                    );
                }
            }
        } catch {
            // Engines without SVG geometry support keep the default 24-unit box.
        } finally {
            host.remove();
        }
    }
    for (const [svg, name] of icons) {
        const box = centredBoxes.get(name);
        if (box) svg.setAttribute("viewBox", box);
    }
}

export function PrototypeIcon({
    name,
    children: _children,
    ref,
    ...props
}: React.SVGProps<SVGSVGElement> & { name: PrototypeIconName }): React.ReactElement {
    const kind = name.startsWith("kind_");
    const status = name.startsWith("status_");
    const fixed = kind || status || name === "download" || name === "inlineStop";
    // Stable per name: a new callback on each render would re-run on every re-render of every icon.
    const center = useCallback(
        (svg: SVGSVGElement | null): void => {
            if (typeof ref === "function") ref(svg);
            else if (ref) ref.current = svg;
            if (!svg || fixed || typeof svg.getBBox !== "function") return;
            const box = centredBoxes.get(name);
            if (box) {
                svg.setAttribute("viewBox", box);
                return;
            }
            waiting.set(svg, name);
            if (!measureQueued) {
                measureQueued = true;
                queueMicrotask(measureIcons);
            }
        },
        [name, ref, fixed],
    );
    return (
        <svg
            {...props}
            ref={center}
            viewBox={
                kind || status
                    ? "-2 -2 20 20"
                    : name === "download"
                      ? "0 0 18 18"
                      : name === "inlineStop"
                        ? "0 0 16 16"
                        : "0 0 24 24"
            }
            width={props.width ?? "1em"}
            height={props.height ?? "1em"}
            fill={name === "inlineStop" ? undefined : "none"}
            stroke={name === "inlineStop" ? undefined : "currentColor"}
            strokeWidth={name === "inlineStop" ? undefined : name === "download" ? "1.6" : "1.5"}
            style={props.className?.includes("mj_V6Icon") ? { ...props.style, strokeWidth: 1.5 } : props.style}
            strokeLinecap={name === "status_need" || name === "inlineStop" ? undefined : "round"}
            strokeLinejoin={(status && name !== "status_done") || name === "inlineStop" ? undefined : "round"}
            aria-hidden={props["aria-label"] ? undefined : true}
        >
            {prototypeDrawings[name]}
        </svg>
    );
}

// V6 icon names whose prototype drawing has another name; the same name otherwise.
const V6_ALIAS: Record<string, PrototypeIconName> = {
    chev: "chevD",
    pencil: "edit",
    history: "clock",
    dots: "more",
    chat: "convos",
    memory: "memories",
};

/** The prototype drawing for a name, or undefined where the prototype has none. */
PrototypeIcon.pick = (name: string): PrototypeIconName | undefined => {
    const picked = V6_ALIAS[name] ?? name;
    return picked in prototypeDrawings ? (picked as PrototypeIconName) : undefined;
};

registerPrototypeIcon(PrototypeIcon);
