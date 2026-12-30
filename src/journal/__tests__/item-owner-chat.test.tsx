/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { fixtureTrackerItem, type FixtureItems } from "../new/for-you/fixtures";
import { TrackerPane } from "../tracker/TrackerPane";
import type { AgentRosterEntry, ClientState, Conversation, TrackerItem } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ITEMS: FixtureItems = JSON.parse(readFileSync("test/fixtures/design/for-you/items.json", "utf8"));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    setLook("for-you", "new");
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    window.localStorage.clear();
    reloadLooks({ fresh: true });
});

const owner = { id: "convo-owner", title: "Offline sync plan", device_id: 4 } as unknown as Conversation;
const roster = [{ device_id: 4, name: "build-1" }] as unknown as AgentRosterEntry[];

function render(item: TrackerItem, extra: Partial<ClientState> = {}): MatronJournalClient {
    const opened = fixtureTrackerItem(ITEMS, 106)!;
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        inboxItems: [item],
        missions: [],
        trackerView: { view: "inbox", selectedItemId: item.num },
        trackerItem: { item, comments: opened.comments },
        ...extra,
    } as ClientState;
    jest.spyOn(client, "loadInbox").mockResolvedValue(undefined as never);
    jest.spyOn(client, "loadMissions").mockResolvedValue(undefined as never);
    jest.spyOn(client, "loadItem").mockResolvedValue(undefined as never);
    act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
    return client;
}

const fixture = (fields: Partial<TrackerItem> = {}): TrackerItem => ({
    ...fixtureTrackerItem(ITEMS, 106)!.item,
    origin_convo_id: "convo-owner",
    origin_device_id: 4,
    ...fields,
});
const head = () => container.querySelector(".mn_FyDetail .mj_TrackerDetail_head")!;
const facts = () => [...container.querySelectorAll(".mn_FyDetail .mj_TrackerFields dt")].map((dt) => dt.textContent);

describe("the owner chat in the item header", () => {
    it("links to the chat that filed the item: glyph, title, chevron, after the age", () => {
        render(fixture(), { conversations: [owner], agents: roster });
        const link = head().querySelector<HTMLButtonElement>("button.mn_FyOwnerChat")!;
        expect(link).not.toBeNull();
        expect(link.getAttribute("aria-label")).toBe("Open the chat Offline sync plan");
        expect(link.textContent).toBe("Offline sync plan");
        expect(link.classList.contains("mj_TrackerFields_link")).toBe(true);
        expect(link.firstElementChild!.classList.contains("mj_TrackerContext_glyph")).toBe(true);
        expect(link.lastElementChild!.classList.contains("mn_FyOwnerChat_chevron")).toBe(true);
        expect(link.previousElementSibling!.lastElementChild!.classList.contains("mj_TrackerItemHead_age")).toBe(true);
    });

    it("opens that conversation", () => {
        const client = render(fixture(), { conversations: [owner], agents: roster });
        const select = jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        const close = jest.spyOn(client, "closeTrackerView");
        act(() => head().querySelector<HTMLButtonElement>("button.mn_FyOwnerChat")!.click());
        expect(close).toHaveBeenCalled();
        expect(select).toHaveBeenCalledWith("convo-owner");
    });

    it("keeps only the box in the Origin fact, since the header names the chat", () => {
        render(fixture(), { conversations: [owner], agents: roster });
        expect(facts()).toEqual(["Mission", "Origin"]);
        const origin = container.querySelector(".mn_FyDetail .mj_TrackerFields_row:nth-child(2) dd")!;
        expect(origin.textContent).toBe("build-1");
        expect(origin.querySelector("button.mj_TrackerFields_link")).not.toBeNull();
    });

    it("reads as plain text when the chat is gone or not this account's, with the journal's title", () => {
        render(fixture({ origin_convo_title: "Old sync plan" }), { conversations: [], agents: roster });
        expect(head().querySelector("button.mn_FyOwnerChat")).toBeNull();
        const plain = head().querySelector("span.mn_FyOwnerChat")!;
        expect(plain.textContent).toBe("Old sync plan");
        expect(plain.classList.contains("mj_TrackerItemHead_age")).toBe(true);
        expect(plain.querySelector(".mn_FyOwnerChat_chevron")).toBeNull();
        // The Origin fact does not link to it either.
        const origin = container.querySelector(".mn_FyDetail .mj_TrackerFields_row:nth-child(2) dd")!;
        expect(origin.textContent).toBe("build-1");
        expect(origin.querySelector("button")).toBeNull();
    });

    it("names the chat in the Origin fact when no box is known", () => {
        render(fixture({ origin_device_id: undefined }), {
            conversations: [{ ...owner, device_id: 99 } as unknown as Conversation],
        });
        expect(facts()).toEqual(["Mission", "Origin"]);
        const origin = container.querySelector(".mn_FyDetail .mj_TrackerFields_row:nth-child(2) dd")!;
        expect(origin.textContent).toBe("Offline sync plan");
        expect(head().querySelector("button.mn_FyOwnerChat")!.textContent).toBe("Offline sync plan");
    });

    it("names no owner chat for an item shared with or granted to you (no origin)", () => {
        render(fixture({ origin_convo_id: "" }), { conversations: [owner], agents: roster });
        expect(head().querySelector(".mn_FyOwnerChat")).toBeNull();
        expect(facts()).toEqual(["Mission"]);
    });

    it("leaves the current look's detail as it was", () => {
        setLook("for-you", "current");
        render(fixture(), { conversations: [owner], agents: roster });
        expect(container.querySelector(".mn_FyOwnerChat")).toBeNull();
        expect(container.querySelector(".mj_TrackerOrigin")!.textContent).toBe(
            "Opened from build-1 · Offline sync plan",
        );
    });
});
