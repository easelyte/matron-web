/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { JournalApi } from "../../api";
import type { Session } from "../../types";

export const docPath = (id: string) => "/docs/" + encodeURIComponent(id);

/** Calls the journal's document routes. Apart from share-api, so that small first readers need no more than this. */
export function shareApi(account: Session) {
    const api = new JournalApi(account.serverUrl, account.token);
    return async function request<T>(
        path: string,
        {
            method,
            body,
            signal,
        }: { method?: "POST" | "PUT" | "PATCH" | "DELETE"; body?: object; signal?: AbortSignal } = {},
    ): Promise<T> {
        const response = await api.request(path, { method, body, signal, cache: "no-store" });
        return response.status === 204 ? (undefined as T) : JSON.parse(new TextDecoder().decode(response.body));
    };
}
