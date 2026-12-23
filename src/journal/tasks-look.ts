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

import { useEffect } from "react";

import { deferred, useDeferredStatus } from "./lazy";
import { useLook } from "./look";

/**
 * Loads the skin only while the look is on. A failed fetch retries when the browser comes back
 * online (lazy.tsx). The same readiness check supplies the pane's components.
 */
export function makeTasksLook<T>(load: () => Promise<T>) {
    let parts: T | undefined;
    const skin = deferred<object>(
        async () => {
            parts = await load();
            return () => null;
        },
        () => null,
        false,
    );

    function useSkin() {
        const look = useLook("tasks");
        const status = useDeferredStatus(skin);
        useEffect(() => {
            if (look === "new") skin.preload().catch(() => undefined);
        }, [look]);
        return {
            requested: look === "new",
            loading: look === "new" && (status === "idle" || status === "loading"),
            parts: look === "new" && status === "loaded" ? parts : undefined,
        };
    }

    return Object.assign(() => useSkin().parts !== undefined, { preload: skin.preload, useSkin });
}

export const useTasksLook = makeTasksLook(() => import(/* webpackChunkName: "tasks-skin" */ "./new/tasks/skin"));
