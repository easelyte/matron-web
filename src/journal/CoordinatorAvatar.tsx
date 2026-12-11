/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useState, useSyncExternalStore } from "react";

import type { MatronJournalClient } from "./client";
import { CoordinatorIcon } from "./new/shell/rail-icons";

import "./CoordinatorAvatar.pcss";

const noSubscription = (): (() => void) => () => undefined;

/** Decorative wherever the surrounding control or sender line already names the Coordinator. */
export function CoordinatorAvatar({
    client,
    fallback: Glyph = CoordinatorIcon,
}: {
    client?: MatronJournalClient;
    fallback?: (props: React.SVGProps<SVGSVGElement>) => React.ReactElement;
}): React.ReactElement {
    const mediaId = useSyncExternalStore(
        client?.subscribe ?? noSubscription,
        () => client?.getSnapshot().userSettings?.coordinator_avatar,
    );
    const fallback = <Glyph aria-hidden="true" />;
    return client && mediaId ? (
        <CoordinatorPicture key={mediaId} client={client} mediaId={mediaId} fallback={fallback} />
    ) : (
        fallback
    );
}

function CoordinatorPicture({
    client,
    mediaId,
    fallback,
}: {
    client: MatronJournalClient;
    mediaId: string;
    fallback: React.ReactElement;
}): React.ReactElement {
    const [url, setUrl] = useState<string>();
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (failed) return;
        const { ready, release } = client.acquireCoordinatorAvatar(mediaId);
        let active = true;
        void ready.then(
            (src) => {
                if (active) setUrl(src);
            },
            () => {
                if (active) setFailed(true);
            },
        );
        return () => {
            active = false;
            release();
        };
    }, [client, mediaId, failed]);

    return url && !failed ? (
        <img className="mj_CoordinatorImage" src={url} alt="" onError={() => setFailed(true)} />
    ) : (
        fallback
    );
}
