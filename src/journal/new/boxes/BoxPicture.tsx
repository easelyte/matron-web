/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { createContext, useContext, useRef, useState, useSyncExternalStore } from "react";

import { Avatar } from "../../Avatar";
import { AVATAR_PICTURE_TYPES, prepareAvatarPicture } from "../../avatar-image";
import type { MatronJournalClient } from "../../client";
import { PillButton } from "../primitives/primitives";

export const BoxPictureClient = createContext<MatronJournalClient | undefined>(undefined);
const noSubscription = (): (() => void) => () => undefined;

function useBoxPicture(client: MatronJournalClient | undefined, id: number): string | null | undefined {
    return useSyncExternalStore(client?.subscribe ?? noSubscription, () => client?.getSnapshot().boxAvatars?.[id]);
}

export function BoxPicture({ id }: { id: number }): React.ReactElement {
    const client = useContext(BoxPictureClient);
    const picture = useBoxPicture(client, id);
    return <Avatar client={client} mediaId={picture} />;
}

export function BoxPicturePicker({ id }: { id: number }): React.ReactElement | null {
    const client = useContext(BoxPictureClient);
    const picture = useBoxPicture(client, id);
    const input = useRef<HTMLInputElement>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    if (!client || picture === undefined) return null;

    const save = async (file: File | null): Promise<void> => {
        setSaving(true);
        setError(undefined);
        try {
            await client.setBoxAvatar(id, file ? () => prepareAvatarPicture(file) : null);
        } catch (error) {
            setError(error instanceof Error ? error.message : "The picture change failed.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <section className="mn_BxSection" aria-label="Picture" aria-busy={saving}>
            <h4 className="mn_BxSection_title">Picture</h4>
            <div className="mn_BxPictureActions">
                <input
                    ref={input}
                    type="file"
                    accept={AVATAR_PICTURE_TYPES}
                    aria-label="Box picture"
                    hidden
                    disabled={saving}
                    onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file) void save(file);
                    }}
                />
                <PillButton variant="outline" disabled={saving} onClick={() => input.current?.click()}>
                    Choose…
                </PillButton>
                {picture !== null && (
                    <PillButton variant="outline" disabled={saving} onClick={() => void save(null)}>
                        Remove
                    </PillButton>
                )}
            </div>
            {error && (
                <p className="mn_BxNote mn_BxNote_error" role="alert">
                    {error}
                </p>
            )}
        </section>
    );
}
