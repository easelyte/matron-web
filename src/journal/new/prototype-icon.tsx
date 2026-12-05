/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { registerPrototypeIcon } from "../adaptive-icon";
import { prototypeDrawings, type PrototypeIconName } from "./prototype-drawings";

export type { PrototypeIconName };

// Cache the proposal's centred drawing bounds, independently of the control's size.
const centredBoxes = new Map<PrototypeIconName, string>();

export function PrototypeIcon({
    name,
    children: _children,
    ref,
    ...props
}: React.SVGProps<SVGSVGElement> & { name: PrototypeIconName }): React.ReactElement {
    const kind = name.startsWith("kind_");
    const status = name.startsWith("status_");
    const fixed = kind || status || name === "download" || name === "inlineStop";
    const center = (svg: SVGSVGElement | null): void => {
        if (typeof ref === "function") ref(svg);
        else if (ref) ref.current = svg;
        if (!svg || fixed || typeof svg.getBBox !== "function") return;
        let box = centredBoxes.get(name);
        if (!box) {
            const sample = svg.cloneNode(true) as SVGSVGElement;
            sample.removeAttribute("class");
            sample.setAttribute("viewBox", "0 0 24 24");
            sample.style.cssText = "position:absolute;left:-9999px;top:0;width:24px;height:24px;visibility:hidden";
            document.body.appendChild(sample);
            try {
                const bb = sample.getBBox();
                if (bb.width || bb.height) {
                    box = `${(bb.x + bb.width / 2 - 12).toFixed(3)} ${(bb.y + bb.height / 2 - 12).toFixed(3)} 24 24`;
                    centredBoxes.set(name, box);
                }
            } catch {
                // Engines without SVG geometry support keep the default 24-unit box.
            } finally {
                sample.remove();
            }
        }
        if (box) svg.setAttribute("viewBox", box);
    };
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
