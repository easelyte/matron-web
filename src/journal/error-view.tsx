/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useLayoutEffect } from "react";
import { RefreshIcon } from "./icons";
import { reportChunkError } from "./chunk-error";
import { dismissBootSplash } from "./boot-splash";
import "./error-view.pcss";

export function ErrorView({
    page = false,
    retry,
    connection = true,
    problem,
    compact = false,
}: {
    page?: boolean;
    compact?: boolean;
    retry: () => void;
    connection?: boolean;
    problem?: "older-tab" | "storage";
}): React.ReactElement {
    useLayoutEffect(() => {
        if (page) dismissBootSplash();
    }, [page]);
    return (
        <div className={page ? "mn_ErrorPage" : "mn_ErrorInline"} data-look="new">
            <div className="mn_ErrorContent" role="alert">
                <RefreshIcon width={28} height={28} aria-hidden="true" />
                <strong>
                    {problem === "older-tab"
                        ? "Close your other Matron tabs"
                        : problem
                          ? "Couldn't open this browser's storage"
                          : page
                            ? "Something went wrong"
                            : "Couldn't load this part"}
                </strong>
                <span>
                    {problem === "older-tab"
                        ? "One of them runs an older version. Close it, and this one opens by itself."
                        : problem
                          ? "You're still signed in. Check that the device has free space, then reload."
                          : page
                            ? "Reload to try again."
                            : connection
                              ? "Check your connection and try again."
                              : "Try again."}
                </span>
                <button
                    className={compact ? "mn_ErrorButton mj_RetryButton" : "mn_ErrorButton"}
                    type="button"
                    onClick={retry}
                >
                    {page ? "Reload" : "Retry"}
                </button>
            </div>
        </div>
    );
}

export class AppErrorBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
    state = { failed: false };
    static getDerivedStateFromError(): { failed: boolean } {
        return { failed: true };
    }
    componentDidCatch(error: unknown): void {
        reportChunkError(error);
    }
    render(): React.ReactNode {
        return this.state.failed ? <ErrorView page retry={() => window.location.reload()} /> : this.props.children;
    }
}
