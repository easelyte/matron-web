/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { FeedbackHost } from "../new/chats/FeedbackHost";
import type { ClientState } from "../types";

type Props = { error?: string; seq: number; online: boolean };

function Host({ error, seq, online }: Props): React.ReactElement {
    const [feedback, show] = useState<React.ComponentProps<typeof FeedbackHost>["feedback"]>();
    return (
        <FeedbackHost
            client={{} as MatronJournalClient}
            state={{ connectionErrorSeq: seq } as ClientState}
            feedback={feedback}
            operationError={error}
            online={online}
            show={show}
        />
    );
}

describe("FeedbackHost", () => {
    let root: Root;
    let host: HTMLElement;
    const show = (props: Props): void => act(() => root.render(<Host {...props} />));
    const shown = (): boolean => Boolean(document.body.textContent?.includes("Could not archive"));

    beforeEach(() => {
        jest.useFakeTimers();
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        host = document.body.appendChild(document.createElement("div"));
        root = createRoot(host);
    });
    afterEach(() => {
        act(() => root.unmount());
        host.remove();
        jest.useRealTimers();
    });

    it("keeps a refused operation on screen through a short reconnect", () => {
        show({ error: "Could not archive", seq: 1, online: true });
        expect(shown()).toBe(true);
        show({ error: "Could not archive", seq: 1, online: false });
        expect(shown()).toBe(true);
        show({ error: "Could not archive", seq: 1, online: true });
        expect(shown()).toBe(true);
    });

    it("clears when the composer shows the error, and does not repeat it", () => {
        show({ error: "Could not archive", seq: 1, online: true });
        show({ seq: 1, online: true });
        expect(shown()).toBe(false);
        show({ error: "Could not archive", seq: 1, online: true });
        expect(shown()).toBe(false);
    });

    it("waits until the connection is back before showing a new error, and expires as usual", () => {
        show({ error: "Could not archive", seq: 2, online: false });
        expect(shown()).toBe(false);
        show({ error: "Could not archive", seq: 2, online: true });
        expect(shown()).toBe(true);
        act(() => void jest.advanceTimersByTime(60_000));
        expect(shown()).toBe(false);
    });
});
