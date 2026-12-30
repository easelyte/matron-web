/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

const scopes = new WeakMap<Element, AbortSignal>();
const returnTargets = new WeakMap<AbortSignal, () => HTMLElement | null>();

/** The item detail exists only while it can show the shared record. */
export function bindSharedAttachmentScope(detail: HTMLElement, returnTarget: () => HTMLElement | null): () => void {
    const lifetime = new AbortController();
    scopes.set(detail, lifetime.signal);
    returnTargets.set(lifetime.signal, returnTarget);
    return () => lifetime.abort();
}

export function sharedAttachmentScope(opener?: HTMLElement): AbortSignal | undefined {
    const detail = opener?.closest(".mn_SharedItem");
    return detail ? scopes.get(detail) : undefined;
}

export function sharedAttachmentReturnTarget(scope?: AbortSignal): HTMLElement | null | undefined {
    if (scope?.aborted) return returnTargets.get(scope)?.();
}
