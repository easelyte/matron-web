/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./icons";

type Renderer = typeof import("./new/prototype-icon").PrototypeIcon;
let renderer: Renderer | undefined;

/** New-only chunks register their renderer when loaded, before their first render. */
export function registerPrototypeIcon(value: Renderer): void {
    renderer = value;
}

/** Shared controls follow their nearest screen, including independently styled portals. */
export function AdaptiveIcon({
    drawing,
    raw,
    ...props
}: React.SVGProps<SVGSVGElement> & {
    /** A prototype drawing's name, or a V6 icon's name (the new look's module maps it, or declines). */
    drawing?: string;
    raw?: boolean;
}): React.ReactElement {
    const ref = useRef<SVGSVGElement>(null);
    const [newRenderer, setRenderer] = useState<Renderer>();
    useLayoutEffect(() => {
        if (!drawing || ref.current?.closest("[data-look]")?.getAttribute("data-look") !== "new")
            return setRenderer(undefined);
        if (renderer) return setRenderer(() => renderer);
        let active = true;
        // The module registers its renderer as it loads.
        void import("./new/prototype-icon").then(() => active && setRenderer(() => renderer));
        return () => {
            active = false;
        };
    });
    const New = newRenderer;
    const picked = New && drawing && New.pick(drawing);
    return New && picked ? (
        <New {...props} name={picked} ref={ref} />
    ) : raw ? (
        <svg {...props} ref={ref} />
    ) : (
        <Icon {...props} ref={ref} />
    );
}
