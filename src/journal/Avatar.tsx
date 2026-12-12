/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useState } from "react";

import type { MatronJournalClient } from "./client";

import "./Avatar.pcss";

/** The surrounding control or sender line already names the person or box. */
export function Avatar({
    client,
    mediaId,
    fallback = null,
}: {
    client?: MatronJournalClient;
    mediaId?: string | null;
    fallback?: React.ReactNode;
}): React.ReactNode {
    return client && mediaId ? (
        <AvatarPicture key={mediaId} client={client} mediaId={mediaId} fallback={fallback} />
    ) : (
        fallback
    );
}

function AvatarPicture({
    client,
    mediaId,
    fallback,
}: {
    client: MatronJournalClient;
    mediaId: string;
    fallback: React.ReactNode;
}): React.ReactNode {
    const [url, setUrl] = useState<string>();
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (failed) return;
        const { ready, release } = client.avatarPreviewStore(createAvatarPreviews).acquire(mediaId);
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
        <img className="mj_AvatarImage" src={url} alt="" onError={() => setFailed(true)} />
    ) : (
        fallback
    );
}

interface AvatarPreview {
    users: number;
    controller: AbortController;
    ready: Promise<string | undefined>;
    url?: string;
}

export type LoadAvatarPreview = (mediaId: string, signal: AbortSignal) => Promise<Blob> | undefined;
export interface AvatarPreviewStore {
    acquire(mediaId: string): { ready: Promise<string | undefined>; release: () => void };
    clear(): void;
}

/** Visible avatars share an authenticated preview until its last user leaves. */
function createAvatarPreviews(load: LoadAvatarPreview): AvatarPreviewStore {
    const previews = new Map<string, AvatarPreview>();
    return {
        acquire(mediaId) {
            let preview = previews.get(mediaId);
            if (!preview) {
                const controller = new AbortController();
                const created: AvatarPreview = {
                    users: 0,
                    controller,
                    ready: Promise.resolve()
                        .then(() => {
                            if (!controller.signal.aborted) return load(mediaId, controller.signal);
                        })
                        .then((blob) => {
                            if (blob && !controller.signal.aborted) {
                                created.url = URL.createObjectURL(blob);
                                return created.url;
                            }
                        }),
                };
                previews.set(mediaId, created);
                preview = created;
            }
            ++preview.users;
            return {
                ready: preview.ready,
                release: () => {
                    if (--preview.users > 0 || previews.get(mediaId) !== preview) return;
                    preview.controller.abort();
                    if (preview.url) URL.revokeObjectURL(preview.url);
                    previews.delete(mediaId);
                },
            };
        },
        clear() {
            for (const { controller, url } of previews.values()) {
                controller.abort();
                if (url) URL.revokeObjectURL(url);
            }
            previews.clear();
        },
    };
}
