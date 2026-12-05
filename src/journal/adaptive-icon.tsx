/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import type { PrototypeIconName } from "./new/prototype-icon";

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
    drawing?: PrototypeIconName;
    raw?: boolean;
}): React.ReactElement {
    const ref = useRef<SVGSVGElement>(null);
    const [newRenderer, setRenderer] = useState<Renderer>();
    useLayoutEffect(() => {
        const root = ref.current?.closest("[data-look]");
        const fresh = root?.getAttribute("data-look") === "new";
        if (!fresh || !drawing) {
            if (newRenderer) setRenderer(undefined);
            return;
        }
        if (newRenderer) return;
        let active = true;
        if (renderer) setRenderer(() => renderer);
        else
            void import("./new/prototype-icon").then((module) => {
                renderer = module.PrototypeIcon;
                if (active) setRenderer(() => renderer);
            });
        return () => {
            active = false;
        };
    });
    const New = newRenderer;
    return New && drawing ? (
        <New {...props} name={drawing} ref={ref} />
    ) : raw ? (
        <svg {...props} ref={ref} />
    ) : (
        <Icon {...props} ref={ref} />
    );
}
