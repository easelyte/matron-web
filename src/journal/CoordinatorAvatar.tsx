/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useSyncExternalStore } from "react";

import type { MatronJournalClient } from "./client";

import { deferred } from "./lazy";

const Picture = deferred<React.ComponentProps<typeof import("./Avatar").Avatar>>(
    () => import("./Avatar").then((module) => module.Avatar),
    ({ fallback }) => fallback,
    false,
);

const noSubscription = (): (() => void) => () => undefined;

/** Decorative wherever the surrounding control or sender line already names the Coordinator. */
export function CoordinatorAvatar({
    client,
    picture = false,
    fallback: Glyph,
}: {
    client?: MatronJournalClient;
    /** Its picture even where the user gave the Coordinator an emoji. */
    picture?: boolean;
    fallback: (props: React.SVGProps<SVGSVGElement>) => React.ReactElement;
}): React.ReactElement {
    const mediaId = useSyncExternalStore(
        client?.subscribe ?? noSubscription,
        () => client?.getSnapshot().userSettings?.coordinator_avatar,
    );
    const emoji = useSyncExternalStore(client?.subscribe ?? noSubscription, () => {
        const state = client?.getSnapshot();
        return state?.chatLabels?.get(state.coordinatorConvoId ?? "")?.emoji;
    });
    if (emoji && !picture) return <span className="mn_OwnIcon">{emoji}</span>;
    const fallback = <Glyph aria-hidden="true" />;
    return client && mediaId ? <Picture client={client} mediaId={mediaId} fallback={fallback} /> : fallback;
}
