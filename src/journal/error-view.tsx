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
    olderTab = false,
}: {
    page?: boolean;
    retry: () => void;
    connection?: boolean;
    olderTab?: boolean;
}): React.ReactElement {
    useLayoutEffect(() => {
        if (page) dismissBootSplash();
    }, [page]);
    return (
        <div className={page ? "mn_ErrorPage" : "mn_ErrorInline"} data-look="new">
            <div className="mn_ErrorContent" role="alert">
                <RefreshIcon width={28} height={28} aria-hidden="true" />
                <strong>
                    {olderTab
                        ? "Close your other Matron tabs"
                        : page
                          ? "Something went wrong"
                          : "Couldn't load this part"}
                </strong>
                <span>
                    {olderTab
                        ? "One of them runs an older version. Close or reload it, and this one opens by itself."
                        : page
                          ? "Reload to try again."
                          : connection
                            ? "Check your connection and try again."
                            : "Try again."}
                </span>
                <button className="mn_ErrorButton" type="button" onClick={retry}>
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
