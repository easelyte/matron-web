/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import { deferred } from "../../lazy";
import type { ShareSurfaceProps } from "./ShareSurface";

export const ShareSurface = deferred<ShareSurfaceProps>(
    () => import(/* webpackChunkName: "share-sheet" */ "./ShareSurface").then((m) => m.ShareSurface),
    (props, failed) =>
        props.onClose ? (
            <button role={failed ? "alert" : "status"} onClick={props.onClose}>
                {failed ? "Unable to load sharing. Close" : "Loading sharing… Close"}
            </button>
        ) : (
            <span role={failed ? "alert" : "status"}>{failed ? "Unable to load sharing." : "Loading sharing…"}</span>
        ),
    false,
    true,
);
export const preloadSharing = (): void => {
    void ShareSurface.preload().catch(() => undefined);
};
