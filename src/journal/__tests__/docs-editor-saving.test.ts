/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../api";
import type { EditDraft } from "../new/docs/edit-drafts";
import type { PageState } from "../new/docs/editor/save-state";
import { LONGEST_MS, REST_MS, Sitting, type Head, type SittingOptions } from "../new/docs/editor/sitting";

const plan = "# Launch plan\n\nDoors open at 8.\n\nPriya looks after the photo wall.\n";
const flushed = () => jest.advanceTimersByTimeAsync(0);

/** A page, a server and a device around one sitting. */
function setup(options: Partial<SittingOptions> = {}, head: Head = { base: 3, markdown: plan }) {
    const page = {
        text: head.markdown,
        exact: true,
        clashes: 0,
        saved: () => ({ markdown: page.text, exact: page.exact, rounds: 0 }),
        take: jest.fn((text: string, clashes: unknown[]) => {
            page.text = text;
            page.clashes += clashes.length;
        }),
        quiet: (run: () => void) => run(),
    };
    const server = { ...head };
    const state: PageState = {};
    const device: { draft?: Omit<EditDraft, "at"> } = {};
    const put = jest.fn(async (body: Parameters<SittingOptions["put"]>[0]): Promise<number | undefined> => {
        if (body.base !== server.base) throw new JournalApiError("", 409, "stale_version");
        server.markdown = body.markdown;
        server.base = typeof body.base === "number" ? body.base + 1 : `${body.base}+`;
        return typeof server.base === "number" ? server.base : 9;
    });
    const refused = jest.fn();
    const sitting = new Sitting({
        head,
        page: page as unknown as SittingOptions["page"],
        put,
        read: async () => ({ ...server }),
        who: async () => "Priya",
        draft: (value) => void (device.draft = value),
        show: (next) => void Object.assign(state, next),
        saved: () => undefined,
        refused,
        joins: () => true,
        ...options,
    });
    const type = (from: string, to: string) => {
        expect(page.text).toContain(from);
        page.text = page.text.replace(from, to);
        sitting.typed();
    };
    return { page, server, state, device, put, refused, sitting, type };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it("saves soon after the page is left, not at every letter", async () => {
    const { type, sitting, put, state, device } = setup();
    type("at 8", "at 8:");
    type("at 8:", "at 8:30");
    expect(state.save).toBe("saving");
    await jest.advanceTimersByTimeAsync(REST_MS - 100);
    expect(put).not.toHaveBeenCalled();
    expect(device.draft?.markdown).toContain("8:30");
    sitting.left();
    await jest.advanceTimersByTimeAsync(1500);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][0]).toMatchObject({ base: 3, markdown: plan.replace("at 8", "at 8:30") });
    expect(state.save).toBe("saved");
    expect(device.draft).toBeUndefined();
});

it("saves who types without a pause, again and again", async () => {
    const { type, put, server, state } = setup();
    const letters = "abcdefghijklmnopqrstuvwxyz".repeat(2);
    for (let index = 0; index < letters.length; index++) {
        type("photo wall" + letters.slice(0, index), "photo wall" + letters.slice(0, index + 1));
        await jest.advanceTimersByTimeAsync(REST_MS / 2);
        if (index * (REST_MS / 2) < LONGEST_MS - REST_MS) expect(put).not.toHaveBeenCalled();
    }
    expect(put).toHaveBeenCalledTimes(3);
    expect(state.save).toBe("saving");
    await jest.advanceTimersByTimeAsync(REST_MS);
    expect(put).toHaveBeenCalledTimes(4);
    expect(server.markdown).toContain("photo wall" + letters);
    expect(state.save).toBe("saved");
});

it("saves only once the page is left where the server makes every save a version", async () => {
    const { type, sitting, put, device } = setup({ joins: () => false });
    type("at 8", "at 9");
    await jest.advanceTimersByTimeAsync(LONGEST_MS * 20);
    type("at 9", "at 10");
    await jest.advanceTimersByTimeAsync(LONGEST_MS * 20);
    expect(put).not.toHaveBeenCalled();
    expect(device.draft?.markdown).toContain("at 10");
    window.dispatchEvent(new Event("pagehide"));
    await flushed();
    expect(put).toHaveBeenCalledTimes(1);
    type("at 10", "at 11");
    sitting.left();
    sitting.back();
    await jest.advanceTimersByTimeAsync(LONGEST_MS);
    expect(put).toHaveBeenCalledTimes(1);
    sitting.left();
    await jest.advanceTimersByTimeAsync(1500);
    expect(put).toHaveBeenCalledTimes(2);
});

it("saves the last words of somebody who leaves during a save", async () => {
    let done = () => {};
    const { type, sitting, put, server } = setup({ joins: () => false });
    const save = put.getMockImplementation()!;
    put.mockImplementationOnce(async (...args) => {
        await new Promise<void>((resolve) => (done = resolve));
        return save(...args);
    });
    type("at 8", "at 9");
    void sitting.flush();
    type("at 9", "at 10");
    sitting.left();
    await jest.advanceTimersByTimeAsync(3000);
    done();
    await jest.advanceTimersByTimeAsync(3000);
    expect(server.markdown).toContain("at 10");
});

it("does not try at every letter while saving fails", async () => {
    const { type, put } = setup();
    put.mockRejectedValue(new TypeError("offline"));
    for (let index = 0; index < 40; index++) {
        type("photo wall", "photo wall ");
        await jest.advanceTimersByTimeAsync(REST_MS / 2);
    }
    expect(put.mock.calls.length).toBeLessThanOrEqual(3);
});

it("saves after a pause while the caret stays in the page, and right away when the app is hidden", async () => {
    const { type, put } = setup();
    type("at 8", "at 9");
    await jest.advanceTimersByTimeAsync(REST_MS);
    expect(put).toHaveBeenCalledTimes(1);
    type("at 9", "at 10");
    window.dispatchEvent(new Event("pagehide"));
    await flushed();
    expect(put).toHaveBeenCalledTimes(2);
});

it("takes in a newer version without touching what is being typed", async () => {
    const { type, sitting, page, put, server } = setup();
    type("at 8", "at 8:30");
    Object.assign(server, { base: 4, markdown: plan.replace("photo wall", "photo wall and the music") });
    sitting.head({ ...server });
    await flushed();
    expect(page.text).toBe(plan.replace("at 8", "at 8:30").replace("photo wall", "photo wall and the music"));
    expect(page.clashes).toBe(0);
    await sitting.flush();
    expect(put.mock.calls[0][0]).toMatchObject({ base: 4, markdown: page.text });
});

it("keeps the typed line and offers the other one where both changed it", async () => {
    const { type, sitting, page } = setup();
    type("at 8", "at 8:30");
    sitting.head({ base: 4, markdown: plan.replace("at 8", "at 9") });
    await flushed();
    expect(page.text).toContain("at 8:30");
    expect(page.clashes).toBe(1);
    expect(page.take.mock.calls[0]).toEqual([
        page.text,
        [expect.objectContaining({ theirs: ["Doors open at 9."] })],
        "Priya",
    ]);
});

it("reads, merges and saves again when somebody saved first", async () => {
    const { type, sitting, server, put } = setup();
    Object.assign(server, { base: 4, markdown: plan.replace("photo wall", "cake") });
    type("at 8", "at 8:30");
    expect(await sitting.flush()).toBe(true);
    expect(put).toHaveBeenCalledTimes(2);
    expect(server.markdown).toBe(plan.replace("at 8", "at 8:30").replace("photo wall", "cake"));
});

it("leaves the page alone when its own save comes back", async () => {
    const { type, sitting, server, page, put } = setup();
    type("at 8", "at 8:30");
    await sitting.flush();
    type("photo wall", "photo wall.");
    sitting.head({ ...server });
    await flushed();
    expect(page.take).not.toHaveBeenCalled();
    await sitting.flush();
    expect(put.mock.calls[1][0].base).toBe(4);
});

it("reads the next base of somebody else's document before the next save", async () => {
    const { type, sitting, server, put } = setup({}, { base: "shown-3", markdown: plan });
    type("at 8", "at 8:30");
    expect(await sitting.flush()).toBe(true);
    type("at 8:30", "at 8:45");
    expect(await sitting.flush()).toBe(true);
    expect(put.mock.calls.map(([body]) => body.base)).toEqual(["shown-3", "shown-3+"]);
    expect(server.markdown).toContain("8:45");
});

it("never sends a page it can't write down exactly, and keeps it on the device", async () => {
    const { type, sitting, page, put, state, device } = setup();
    page.exact = false;
    type("at 8", "at 8:30");
    expect(await sitting.flush()).toBe(false);
    await jest.advanceTimersByTimeAsync(REST_MS * 5);
    expect(put).not.toHaveBeenCalled();
    expect(state.save).toBe("markdown");
    expect(state.error).toContain("Edit as Markdown");
    expect(device.draft?.markdown).toContain("8:30");
    expect(await sitting.close()).toBe(false);
    expect(put).not.toHaveBeenCalled();
    expect(device.draft?.markdown).toContain("8:30");
});

it("tries the same save again after a lost connection", async () => {
    const { type, sitting, put, state } = setup();
    put.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    type("at 8", "at 8:30");
    expect(await sitting.flush()).toBe(false);
    expect(state.save).toBe("failed");
    await jest.advanceTimersByTimeAsync(30_000);
    expect(put.mock.calls[1]).toEqual(put.mock.calls[0]);
    expect(state.save).toBe("saved");
});

it("tells the screen when the reader may no longer change the document", async () => {
    const { type, sitting, put, refused, device, state } = setup();
    put.mockRejectedValue(new JournalApiError("", 403, "edit_not_allowed"));
    type("at 8", "at 8:30");
    expect(await sitting.flush()).toBe(false);
    expect(refused).toHaveBeenCalled();
    expect(state.error).toContain("not change it");
    expect(device.draft?.markdown).toContain("8:30");
});

it("saves the last words when the page closes, also those typed during a save", async () => {
    const { type, sitting, server, put } = setup();
    let answer: (() => void) | undefined;
    const send = put.getMockImplementation()!;
    put.mockImplementationOnce(async (body) => {
        await new Promise<void>((done) => (answer = done));
        return send(body);
    });
    type("at 8", "at 8:30");
    void sitting.flush();
    await flushed();
    type("photo wall", "music");
    const closed = sitting.close();
    answer!();
    expect(await closed).toBe(true);
    expect(server.markdown).toBe(plan.replace("at 8", "at 8:30").replace("photo wall", "music"));
});

it("keeps the words on the device when the page closes without a connection, and takes them up again", async () => {
    const first = setup();
    first.put.mockRejectedValue(new TypeError("Failed to fetch"));
    first.type("at 8", "at 8:30");
    expect(await first.sitting.close()).toBe(false);
    const draft = first.device.draft!;
    const again = setup({}, { base: 5, markdown: plan.replace("photo wall", "cake") });
    again.sitting.resume(draft);
    expect(again.page.text).toBe(plan.replace("at 8", "at 8:30").replace("photo wall", "cake"));
    await jest.advanceTimersByTimeAsync(1500);
    expect(again.server.markdown).toBe(again.page.text);
});

it("does nothing more once the document is gone", async () => {
    const { type, sitting, put } = setup();
    type("at 8", "at 8:30");
    sitting.stop();
    await jest.advanceTimersByTimeAsync(REST_MS * 2);
    expect(await sitting.close()).toBe(false);
    expect(put).not.toHaveBeenCalled();
});
