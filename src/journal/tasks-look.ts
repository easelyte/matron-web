/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new tasks look (`look.tasks`): the item detail and item rows outside For you in the new
 * look, and the chat's task sidebar that opens an item inside it. A skin over the current
 * components: their markup switches through DetailVariantContext, and the styles and the pieces
 * only the new look draws are their own chunk (new/tasks/skin.tsx), fetched only while the switch
 * is on.
 *
 * Until that chunk is here, and if it cannot be fetched, everything keeps today's look and
 * behaviour, so new markup never shows without its styles.
 */

import type React from "react";
import { useEffect } from "react";

import { deferred, useDeferredStatus } from "./lazy";
import { useLook } from "./look";

type SkinComponent = React.ComponentType<object>;

/**
 * The hook for a given loader of the skin chunk; the app's loads new/tasks/skin.tsx. It says
 * whether the look is on and its chunk loaded, and starts the fetch when the switch turns on. A
 * failed fetch is tried again when the browser comes back online (lazy.tsx).
 */
export function makeTasksLook(
    load: () => Promise<SkinComponent>,
): (() => boolean) & { preload: () => Promise<SkinComponent> } {
    // Opt-in: fetched only while the switch is on, never at idle.
    const skin = deferred<object>(load, () => null, false);
    function useTasksLook(): boolean {
        const look = useLook("tasks");
        const status = useDeferredStatus(skin);
        useEffect(() => {
            if (look === "new") skin.preload().catch(() => undefined);
        }, [look]);
        return look === "new" && status === "loaded";
    }
    return Object.assign(useTasksLook, { preload: skin.preload });
}

export const useTasksLook = makeTasksLook(() =>
    import(/* webpackChunkName: "tasks-skin" */ "./new/tasks/skin").then((module) => module.TasksSkin),
);
