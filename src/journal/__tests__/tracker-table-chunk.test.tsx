/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { MatronJournalClient } from "../client";
import { AttachmentChip } from "../tracker/ItemAttachments";
import { DetailVariantContext } from "../tracker/detail-variant";

let mockOffline = true;
jest.mock("../new/chats/FileCard", () => {
    if (mockOffline) throw new Error("ChunkLoadError");
    return { FileCard: () => <div>Loaded table card</div> };
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("keeps a usable attachment chip on a rejected card import and recovers online", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const uncaught = jest.fn();
    const root = createRoot(container, { onUncaughtError: uncaught, onCaughtError: () => undefined });
    const mediaUrl = jest.fn().mockResolvedValue("blob:table");
    const download = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    try {
        await act(async () =>
            root.render(
                <DetailVariantContext.Provider value="new">
                    <AttachmentChip
                        client={{ mediaUrl } as unknown as MatronJournalClient}
                        attachment={{ blob_ref: "table", name: "table.csv", mime: "text/csv", size: 100 }}
                    />
                </DetailVariantContext.Provider>,
            ),
        );
        expect(uncaught).not.toHaveBeenCalled();
        const chip = container.querySelector<HTMLButtonElement>(".mj_TrackerAttachmentChip")!;
        expect(chip.textContent).toContain("table.csv");
        await act(async () => chip.click());
        expect(download).toHaveBeenCalledTimes(1);
        mockOffline = false;
        await act(async () => window.dispatchEvent(new Event("online")));
        expect(container.textContent).toContain("Loaded table card");
    } finally {
        await act(async () => root.unmount());
        container.remove();
        download.mockRestore();
    }
});
