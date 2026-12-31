/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { decodeServerFrame } from "../frame-decode";
import { shellRequestKind } from "../shell-sw";
import type { JournalControlFrame } from "../types";
import { anchorFor, anchorRanges } from "../new/docs/share-anchor";
import { ShareRead } from "../new/docs/share-read";

const pending = <T>() => {
    let finish!: (value: T) => void;
    const promise = new Promise<T>((resolve) => (finish = resolve));
    return { finish, promise };
};
const tick = () => Promise.resolve();

it("anchors the second rendered occurrence across bold, links and list items", () => {
    const body = document.createElement("article");
    body.innerHTML = "<p>Review the plan</p><ul><li>Review <strong>the</strong></li><li><a>plan</a></li></ul>";
    const selected = document.createRange();
    selected.setStart(body.querySelector("strong")!.firstChild!, 0);
    selected.setEnd(body.querySelector("a")!.firstChild!, 4);
    const anchor = anchorFor(body, selected)!;
    expect(anchor.quote).toBe("the\nplan");
    expect(anchorRanges(body)(anchor)?.endContainer).toBe(selected.endContainer);

    selected.setStart(body.querySelector("li")!.firstChild!, 0);
    selected.setEnd(body.querySelector("strong")!.firstChild!, 3);
    const repeated = anchorFor(body, selected)!;
    expect(repeated).toEqual({ quote: "Review the", occurrence: 2, occurrences: 2 });
    body.querySelector("p")!.remove();
    expect(anchorRanges(body)(repeated)).toBeUndefined();
});

it("clears an open view immediately on end and rejects late answers", async () => {
    const next = pending<{ revision: number }>();
    const get = jest.fn().mockResolvedValueOnce({ revision: 1 }).mockReturnValueOnce(next.promise);
    const view = new ShareRead<{ revision: number }>(get, ({ revision }) => revision, jest.fn());
    view.refresh();
    await tick();
    view.refresh();
    view.refresh();
    expect(get).toHaveBeenCalledTimes(2);
    view.close(true);
    expect(view.snapshot()).toEqual({ ended: true });
    next.finish({ revision: 2 });
    await tick();
    expect(view.snapshot()).toEqual({ ended: true });
    expect(get).toHaveBeenCalledTimes(2);
});

it("keeps memory on network and 5xx failures, clears it on a 404, and ignores a closed read", async () => {
    const last = pending<{ revision: number }>();
    const get = jest
        .fn()
        .mockResolvedValueOnce({ revision: 1 })
        .mockRejectedValueOnce(new TypeError())
        .mockRejectedValueOnce(new JournalApiError("", 503))
        .mockRejectedValueOnce(new JournalApiError("", 404));
    const view = new ShareRead<{ revision: number }>(get, ({ revision }) => revision, jest.fn());
    view.refresh();
    await tick();
    for (let i = 0; i < 2; i++) {
        view.refresh();
        await tick();
        expect(view.snapshot()).toEqual({ value: { revision: 1 }, stale: true });
    }
    view.refresh();
    await tick();
    expect(view.snapshot()).toEqual({ ended: true });
    const closing = new ShareRead(
        () => last.promise,
        ({ revision }) => revision,
        jest.fn(),
    );
    closing.refresh();
    closing.close();
    last.finish({ revision: 4 });
    await tick();
    expect(closing.snapshot().value).toBeUndefined();
});

it("discards a response older than a live revision and coalesces refresh events", async () => {
    const old = pending<{ revision: number }>();
    const get = jest.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce({ revision: 4 });
    const view = new ShareRead<{ revision: number }>(get, ({ revision }) => revision, jest.fn());
    view.refresh();
    view.refresh(4);
    old.finish({ revision: 3 });
    await tick();
    expect(view.snapshot().value).toBeUndefined();
    await tick();
    expect(view.snapshot().value).toEqual({ revision: 4 });
});

it("doesn't read again for a change that the last read holds", async () => {
    const saved = pending<{ revision: number }>();
    const get = jest
        .fn()
        .mockReturnValueOnce(saved.promise)
        .mockResolvedValueOnce({ revision: 5 })
        .mockRejectedValueOnce(new TypeError())
        .mockResolvedValue({ revision: 6 });
    const view = new ShareRead<{ revision: number }>(get, ({ revision }) => revision, jest.fn());
    view.refresh();
    view.changed(4);
    saved.finish({ revision: 4 });
    await tick();
    view.changed(4);
    await tick();
    expect(get).toHaveBeenCalledTimes(1);
    view.changed(5);
    await tick();
    expect(view.snapshot().value).toEqual({ revision: 5 });
    view.changed(6);
    await tick();
    expect(view.snapshot().stale).toBe(true);
    view.changed(5);
    await tick();
    expect(view.snapshot()).toEqual({ value: { revision: 6 } });
    expect(get).toHaveBeenCalledTimes(4);
});

it("walks the rendered document once for all highlights", () => {
    const body = document.createElement("article");
    body.textContent = "Repeated passage.";
    const walk = jest.spyOn(document, "createTreeWalker");
    const find = anchorRanges(body);
    for (let i = 0; i < 100; i++)
        expect(find({ quote: "passage", occurrence: 1, occurrences: 1 })?.toString()).toBe("passage");
    expect(walk).toHaveBeenCalledTimes(1);
    walk.mockRestore();
});

it("enables sharing only when hello_ok negotiates the flag and accepts a live end frame", async () => {
    const client = new MatronJournalClient();
    const internal = client as unknown as { handleReady(hello: JournalControlFrame): Promise<void> };
    const hello = { kind: "control", op: "hello_ok" } as const;
    await internal.handleReady({ ...hello, features: { docs: true } });
    expect(client.getSnapshot().docsShareEnabled).toBeFalsy();
    await internal.handleReady({ ...hello, features: { docs: true, docs_share_v1: true } });
    expect(client.getSnapshot().docsShareEnabled).toBe(true);
    expect(client.getSnapshot().docsEditEnabled).toBe(false);
    await internal.handleReady({ ...hello, features: { docs: true, docs_share_v1: true, docs_edit_v1: true } });
    expect(client.getSnapshot().docsEditEnabled).toBe(true);
    await internal.handleReady(hello);
    expect(client.getSnapshot().docsShareEnabled).toBe(false);
    expect(client.getSnapshot().docsEditEnabled).toBe(false);
    const frame = { kind: "docs_share", op: "ended", share_id: "share", revision: 3 };
    expect(decodeServerFrame(frame)).toEqual({ ok: true, frame });
});

it("keeps a shared document fetch out of the service worker cache", () => {
    expect(
        shellRequestKind(
            {
                url: "https://example.test/docs/shared-with-me/share",
                method: "GET",
                mode: "cors",
            },
            "https://example.test/",
        ),
    ).toBeNull();
});

it("purges a paused copy and accepts the same share after it unlocks", async () => {
    const get = jest
        .fn()
        .mockResolvedValueOnce({ revision: 3 })
        .mockRejectedValueOnce(new JournalApiError("", 423, "share_paused"))
        .mockResolvedValueOnce({ revision: 4 });
    const view = new ShareRead<{ revision: number }>(get, ({ revision }) => revision, jest.fn());
    view.refresh();
    await tick();
    view.refresh(4);
    await tick();
    expect(view.snapshot()).toEqual({ paused: true });
    view.refresh();
    await tick();
    expect(view.snapshot()).toEqual({ value: { revision: 4 } });
});
