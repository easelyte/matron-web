/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Code splitting for UI that first paint does not need: settings, the tracker, the Coordinator
 * sheets, the per-chat tasks pane. Each one is its own chunk, fetched after sign-in once the
 * browser is idle (preloadDeferredUi), so by the time someone opens it the code is already there
 * and it mounts in the same frame, exactly as before. Only a very early open, or a slow network,
 * shows the fallback: the frame of the sheet or pane, without content, until the chunk arrives.
 */

import React, { Component, Suspense, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";

import { reportChunkError } from "./chunk-error";
import { getLook } from "./look";
import { ErrorView } from "./error-view";

const registry: DeferredComponent<unknown>[] = [];

/** A chunk that could not be fetched. Other render errors are not caught here. */
class DeferredLoadError extends Error {}

/**
 * Where a chunk stands: not asked for yet, in flight, here, or failed. A failed chunk stays
 * "failed" while it is fetched again, until that fetch succeeds.
 */
export type DeferredStatus = "idle" | "loading" | "loaded" | "failed";

export type DeferredComponent<P> = ((props: P) => React.ReactElement) & {
    /** Fetches the chunk now. Safe to call repeatedly; a failed fetch is retried on the next call. */
    preload: () => Promise<ComponentType<P>>;
    /** The chunk's status now; `subscribe` calls back on each change. */
    status: () => DeferredStatus;
    subscribe: (onChange: () => void) => () => void;
};

/**
 * A component whose code loads on demand. `fallback` renders in its place while the chunk is in
 * flight, and again with `failed` set if it could not be fetched (offline), so a sheet still has
 * its frame and a way to close. Pass false for idlePreload when the chunk is opt-in (only a look
 * switch shows it): it is then fetched on first use, not by every session at idle.
 *
 * A failed chunk is fetched again when the browser comes back online. If that succeeds, a copy
 * showing the failed fallback mounts the real component in its place.
 */
export function deferred<P extends object>(
    load: () => Promise<ComponentType<P>>,
    fallback: (props: P, failed: boolean, retry: () => void) => ReactNode,
    idlePreload = true,
    inlineError = false,
): DeferredComponent<P> {
    let loaded: ComponentType<P> | undefined;
    let pending: Promise<ComponentType<P>> | undefined;
    let status: DeferredStatus = "idle";
    const listeners = new Set<() => void>();
    const setStatus = (next: DeferredStatus): void => {
        if (next === status) return;
        status = next;
        for (const listener of [...listeners]) listener();
    };
    const retry = (): void => {
        preload().catch(() => undefined);
    };
    const preload = (): Promise<ComponentType<P>> => {
        if (pending) return pending;
        if (status === "idle") setStatus("loading");
        pending = load().then(
            (component) => {
                if (typeof window !== "undefined") window.removeEventListener("online", retry);
                loaded = component;
                setStatus("loaded");
                return component;
            },
            (error: unknown) => {
                pending = undefined;
                reportChunkError(error);
                setStatus("failed");
                if (typeof window !== "undefined") {
                    window.removeEventListener("online", retry);
                    window.addEventListener("online", retry, { once: true });
                }
                throw new DeferredLoadError(String(error));
            },
        );
        return pending;
    };
    const subscribe = (onChange: () => void): (() => void) => {
        listeners.add(onChange);
        return () => listeners.delete(onChange);
    };
    const getStatus = (): DeferredStatus => status;

    function Deferred(props: P): React.ReactElement {
        const current = useSyncExternalStore(subscribe, getStatus, getStatus);
        // Chosen once per mount: the real component when its chunk is already here (the usual
        // case, after the idle preload), else a lazy wrapper for this mount. Never swapped while
        // mounted, which would remount it and lose its state, unless this mount's fetch failed
        // and the chunk has arrived since (fetched again by another mount, or on coming online).
        const [mount] = useState(() => {
            const state = { failed: false, Resolved: loaded };
            state.Resolved ??= React.lazy(async () => {
                try {
                    return { default: await preload() };
                } catch (error) {
                    state.failed = true;
                    throw error;
                }
            });
            return state as { failed: boolean; Resolved: ComponentType<P> };
        });
        const Resolved = mount.failed && loaded ? loaded : mount.Resolved;
        return (
            <LoadBoundary
                fallback={
                    inlineError && getLook("shell") === "new" ? (
                        <ErrorView retry={retry} />
                    ) : (
                        fallback(props, true, retry)
                    )
                }
                loaded={current === "loaded"}
            >
                <Suspense fallback={fallback(props, false, retry)}>
                    <Resolved {...props} />
                </Suspense>
            </LoadBoundary>
        );
    }
    Deferred.preload = preload;
    Deferred.status = getStatus;
    Deferred.subscribe = subscribe;
    if (idlePreload) registry.push(Deferred as DeferredComponent<unknown>);
    return Deferred;
}

/** A deferred component's chunk status, kept current. */
export function useDeferredStatus(component: Pick<DeferredComponent<unknown>, "status" | "subscribe">): DeferredStatus {
    return useSyncExternalStore(component.subscribe, component.status, component.status);
}

/** Fetches every deferred chunk in the background once the browser is idle. */
export function preloadDeferredUi(): () => void {
    const run = (): void => {
        for (const component of registry) component.preload().catch(() => undefined);
    };
    if (typeof window.requestIdleCallback === "function") {
        const handle = window.requestIdleCallback(run, { timeout: 3000 });
        return () => window.cancelIdleCallback(handle);
    }
    const handle = window.setTimeout(run, 1000);
    return () => window.clearTimeout(handle);
}

interface LoadBoundaryProps {
    fallback: ReactNode;
    /** Whether the chunk is here: a failed fetch that later succeeds mounts the children again. */
    loaded: boolean;
    children: ReactNode;
}

interface LoadBoundaryState {
    error?: unknown;
    loaded: boolean;
}

class LoadBoundary extends Component<LoadBoundaryProps, LoadBoundaryState> {
    public state: LoadBoundaryState = { loaded: this.props.loaded };

    public static getDerivedStateFromError(error: unknown): Partial<LoadBoundaryState> {
        return { error };
    }

    public static getDerivedStateFromProps(
        props: LoadBoundaryProps,
        state: LoadBoundaryState,
    ): Partial<LoadBoundaryState> | null {
        if (props.loaded === state.loaded) return null;
        // The chunk arrived after this copy's fetch failed: try the children again.
        const retry = props.loaded && state.error instanceof DeferredLoadError;
        return retry ? { loaded: true, error: undefined } : { loaded: props.loaded };
    }

    public render(): ReactNode {
        const { error } = this.state;
        if (error === undefined) return this.props.children;
        // Anything but a failed fetch is a real bug: let it reach the boundaries above.
        if (!(error instanceof DeferredLoadError)) throw error;
        return this.props.fallback;
    }
}
