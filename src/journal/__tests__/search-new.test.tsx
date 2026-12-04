/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { buildSections, splitMatches } from "../new/search/model";
import { SearchMount } from "../new/search/SearchMount";
import { SearchScreen, type SearchScreenProps } from "../new/search/SearchScreen";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState, Conversation, GlobalSearchChat, GlobalSearchResult, NumberLookupOutcome } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function result(over: Partial<GlobalSearchResult>): GlobalSearchResult {
    return {
        kind: "item",
        id: "it_1",
        num: 12,
        name: null,
        title: "Pick the nginx timeout",
        state: "open",
        mission_num: null,
        why: "exact",
        field: "title",
        snippet: null,
        ...over,
    };
}

const RESULTS: GlobalSearchResult[] = [
    result({}),
    result({ kind: "mission", id: "ms_1", num: 20, title: "Proxy hardening", snippet: "…the **nginx** reload" }),
    result({ kind: "project", id: "pj_1", num: 30, title: "Platform launch", why: "similar" }),
    result({ kind: "memory", id: "proxy-timeouts", num: null, name: "proxy-timeouts", title: "Keep it at 120s" }),
];

const CHAT: GlobalSearchChat = {
    convo_id: "c9",
    title: "deploy",
    count: 3,
    exact: true,
    live: false,
    top: { seq: 7, ts: 1, sender: "agent:box-a", excerpt: "restarted **nginx** on box-a" },
};

function convo(id: string, title: string, snippet = ""): Conversation {
    return { id, title, snippet, last_seq: 1, unread_count: 0, created_at: 1 } as unknown as Conversation;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    jest.useRealTimers();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    window.localStorage.clear();
    reloadLooks({ fresh: true });
    jest.restoreAllMocks();
});

const headings = (): string[] =>
    [...container.querySelectorAll(".mn_Search_sectionTitle")].map((h) => h.textContent ?? "");
const rowNamed = (text: string): HTMLButtonElement =>
    [...container.querySelectorAll<HTMLButtonElement>(".mn_Search_row")].find((row) =>
        row.textContent?.includes(text),
    )!;

describe("search model", () => {
    it("orders the sections as the design does and leaves empty ones out", () => {
        const sections = buildSections({
            filter: "all",
            number: { hit: { kind: "mission", id: "ms_1", num: 20, title: "Proxy hardening" }, num: 20 },
            titles: [convo("c1", "nginx rollout")],
            results: RESULTS,
            chats: [CHAT],
        });
        expect(sections.map((s) => s.title)).toEqual([
            "Go to",
            "Chats",
            "Items",
            "Missions",
            "Projects",
            "Memories",
            "Messages",
        ]);
        expect(buildSections({ filter: "all", number: null, titles: [], results: [], chats: [] })).toEqual([]);
    });

    it("narrows to one kind, and shows Go to under All only", () => {
        const input = {
            number: { hit: { kind: "item" as const, id: "it_1", num: 12 }, num: 12 },
            titles: [convo("c1", "nginx rollout")],
            results: RESULTS,
            chats: [CHAT],
        };
        expect(buildSections({ ...input, filter: "memory" }).map((s) => s.key)).toEqual(["memory"]);
        expect(buildSections({ ...input, filter: "chats" }).map((s) => s.key)).toEqual(["chats"]);
        expect(buildSections({ ...input, filter: "messages" }).map((s) => s.key)).toEqual(["messages"]);
    });

    it("tags fuzzy hits with how they were found, and only those", () => {
        const rows = buildSections({ filter: "all", number: null, titles: [], results: RESULTS, chats: [] }).flatMap(
            (s) => s.rows,
        );
        expect(rows.map((r) => r.why)).toEqual([null, null, "similar meaning", null]);
    });

    it("splits plain text at the query's words, longest first, ignoring case", () => {
        expect(splitMatches("Restart Nginx now", "nginx")).toEqual(["Restart ", "Nginx", " now"]);
        expect(splitMatches("heartbeat", "heart heartbeat")).toEqual(["", "heartbeat", ""]);
        expect(splitMatches("a (b)", "(b)")).toEqual(["a ", "(b)", ""]);
        expect(splitMatches("text", " ")).toEqual(["text"]);
    });
});

describe("SearchScreen", () => {
    function renderScreen(props: Partial<SearchScreenProps> = {}): SearchScreenProps {
        const full: SearchScreenProps = {
            query: "nginx",
            onQueryChange: jest.fn(),
            onEnter: jest.fn(),
            onOpen: jest.fn(),
            number: null,
            titles: [convo("c1", "nginx rollout", "restarted it")],
            results: RESULTS,
            chats: [CHAT],
            status: "done",
            ...props,
        };
        act(() => root.render(<SearchScreen {...full} />));
        return full;
    }

    it("renders the sections, highlights the matches and tags a fuzzy hit", () => {
        renderScreen();
        expect(container.querySelector('[data-look="new"]')).not.toBeNull();
        expect(headings()).toEqual(["Chats", "Items", "Missions", "Projects", "Memories", "Messages"]);
        const marks = [...container.querySelectorAll(".mn_Search_mark")].map((m) => m.textContent);
        // The title filter's words, the journal's markers in a snippet and in a message excerpt.
        expect(marks).toEqual(expect.arrayContaining(["nginx"]));
        expect(rowNamed("nginx rollout").querySelector(".mn_Search_rowTitle .mn_Search_mark")!.textContent).toBe(
            "nginx",
        );
        expect(rowNamed("Proxy hardening").querySelector(".mn_Search_meta")!.textContent).toBe("…the nginx reload");
        expect(rowNamed("Platform launch").querySelector(".mn_Search_why")!.textContent).toBe("similar meaning");
        expect(rowNamed("#12 Pick").querySelector(".mn_Search_why")).toBeNull();
        expect(rowNamed("#12 Pick").querySelector(".mn_Search_meta")!.textContent).toBe("Item · Open");
        expect(rowNamed("deploy · 3 messages").querySelector(".mn_Search_meta")!.textContent).toBe(
            "restarted nginx on box-a",
        );
    });

    it("narrows with the chips", () => {
        renderScreen();
        const chip = container.querySelector<HTMLButtonElement>('.mn_Search_chip[data-filter="memory"]')!;
        expect(chip.textContent).toBe("Memories");
        act(() => chip.click());
        expect(chip.getAttribute("aria-selected")).toBe("true");
        expect(headings()).toEqual(["Memories"]);
    });

    it("shows a Go to row for a number", () => {
        const props = renderScreen({
            query: "20",
            number: { hit: { kind: "mission", id: "ms_1", num: 20, title: "Proxy hardening" }, num: 20 },
            titles: [],
            results: [],
            chats: [],
        });
        expect(headings()).toEqual(["Go to"]);
        const row = rowNamed("#20 Proxy hardening");
        expect(row.querySelector(".mn_Search_meta")!.textContent).toBe("Mission");
        act(() => row.click());
        expect(props.onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: "number", num: 20 }));
    });

    it("says what it is doing: hint, searching, unavailable, nothing found", () => {
        renderScreen({ query: "" });
        expect(container.textContent).toContain("Search everything");
        expect(container.querySelector(".mn_Search_section")).toBeNull();

        renderScreen({ status: "loading", titles: [], results: [], chats: [] });
        expect(container.querySelector(".mn_Search_status")!.textContent).toBe("Searching…");

        renderScreen({ status: "failed", results: [], chats: [] });
        expect(container.querySelector(".mn_Search_notice")!.textContent).toBe("Search is unavailable right now.");
        // Titles matched in memory still show when the journal cannot be asked.
        expect(headings()).toEqual(["Chats"]);

        renderScreen({ query: "zzz", titles: [], results: [], chats: [] });
        expect(container.textContent).toContain("No matches");
        expect(container.textContent).toContain("Nothing for “zzz”.");
    });

    it("focuses the field, runs Go to on Enter, clears on Escape and moves with the arrow keys", () => {
        const props = renderScreen();
        const input = container.querySelector<HTMLInputElement>(".mn_Search_input")!;
        expect(document.activeElement).toBe(input);

        act(() => {
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });
        expect(props.onEnter).toHaveBeenCalledTimes(1);

        act(() => {
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        });
        const rows = container.querySelectorAll<HTMLButtonElement>(".mn_Search_row");
        expect(document.activeElement).toBe(rows[0]);
        act(() => {
            rows[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        });
        expect(document.activeElement).toBe(rows[1]);
        act(() => {
            rows[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
            rows[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
        });
        expect(document.activeElement).toBe(input);

        // Escape clears the text and stays in the field: the app's Escape (closing the pane) never sees it.
        const appEscape = jest.fn();
        document.addEventListener("keydown", appEscape);
        act(() => {
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        });
        document.removeEventListener("keydown", appEscape);
        expect(props.onQueryChange).toHaveBeenCalledWith("");
        expect(appEscape).not.toHaveBeenCalled();
    });

    it("leaves Escape on an empty field to the app", () => {
        renderScreen({ query: "" });
        const appEscape = jest.fn();
        document.addEventListener("keydown", appEscape);
        act(() => {
            container
                .querySelector(".mn_Search_input")!
                .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        });
        document.removeEventListener("keydown", appEscape);
        expect(appEscape).toHaveBeenCalled();
    });
});

describe("SearchMount on the client", () => {
    function makeClient(overrides: Partial<ClientState> = {}): MatronJournalClient {
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            globalSearchQuery: "nginx",
            globalSearch: { query: "nginx", results: RESULTS, chats: [CHAT], loading: false, failed: false },
            conversations: [convo("c1", "nginx rollout")],
            ...overrides,
        };
        jest.spyOn(client, "searchEverything").mockResolvedValue(undefined);
        return client;
    }

    function mount(client: MatronJournalClient): void {
        act(() => root.render(<SearchMount client={client} state={client.getSnapshot()} />));
    }

    it("opens every kind of row through the same client call as the current page", () => {
        const client = makeClient();
        const openItem = jest.spyOn(client, "openTrackerItem").mockImplementation(() => undefined);
        const openMission = jest.spyOn(client, "openTrackerMission").mockImplementation(() => undefined);
        const openProject = jest.spyOn(client, "openTrackerProject").mockImplementation(() => undefined);
        const openMemory = jest.spyOn(client, "openTrackerMemory").mockImplementation(() => undefined);
        const select = jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        const openChat = jest.spyOn(client, "openGlobalSearchChat").mockImplementation(() => undefined);
        mount(client);

        act(() => rowNamed("#12 Pick").click());
        expect(openItem).toHaveBeenCalledWith(12);
        act(() => rowNamed("#20 Proxy").click());
        expect(openMission).toHaveBeenCalledWith(20);
        act(() => rowNamed("#30 Platform").click());
        expect(openProject).toHaveBeenCalledWith(30);
        act(() => rowNamed("proxy-timeouts").click());
        expect(openMemory).toHaveBeenCalledWith("proxy-timeouts");
        act(() => rowNamed("nginx rollout").click());
        expect(select).toHaveBeenCalledWith("c1");
        act(() => rowNamed("deploy · 3 messages").click());
        expect(openChat).toHaveBeenCalledWith(CHAT);
    });

    it("types into the client's query and searches after the debounce", () => {
        jest.useFakeTimers();
        const client = makeClient();
        const setQuery = jest.spyOn(client, "setGlobalSearchQuery");
        mount(client);
        act(() => jest.advanceTimersByTime(250));
        expect(client.searchEverything).toHaveBeenCalledWith("nginx");
        const input = container.querySelector<HTMLInputElement>(".mn_Search_input")!;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        act(() => {
            setter.call(input, "nginx proxy");
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(setQuery).toHaveBeenCalledWith("nginx proxy");
        jest.useRealTimers();
    });

    it("shows the Go to row for a bare number and opens it on Enter", async () => {
        jest.useFakeTimers();
        const client = makeClient({
            globalSearchQuery: "#20",
            globalSearch: { query: "#20", results: [], chats: [], loading: false, failed: false },
            conversations: [],
        });
        const found: NumberLookupOutcome = {
            status: "found",
            hit: { kind: "mission", id: "ms_1", num: 20, title: "Proxy hardening" },
        };
        jest.spyOn(client, "lookupNumber").mockResolvedValue(found);
        const openHit = jest.spyOn(client, "openNumberHit").mockReturnValue(true);
        mount(client);
        await act(async () => {
            jest.advanceTimersByTime(250);
        });
        jest.useRealTimers();
        expect(headings()).toEqual(["Go to"]);
        await act(async () => {
            container
                .querySelector(".mn_Search_input")!
                .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });
        expect(openHit).toHaveBeenCalledWith(found.hit, 20);
        openHit.mockClear();
        act(() => rowNamed("#20 Proxy hardening").click());
        expect(openHit).toHaveBeenCalledWith(found.hit, 20);
    });

    it("never shows results for an earlier query under new text", () => {
        const client = makeClient({ globalSearchQuery: "nginx proxy" });
        mount(client);
        expect(container.querySelector(".mn_Search_status")!.textContent).toBe("Searching…");
        expect(headings()).toEqual([]);
    });
});

describe("TrackerPane with the Search look switch", () => {
    function render(): MatronJournalClient {
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            trackerView: { open: true, view: "search" },
            globalSearchQuery: "nginx",
            globalSearch: { query: "nginx", results: RESULTS, chats: [], loading: false, failed: false },
            inboxItems: [],
            missions: [],
        } as ClientState;
        jest.spyOn(client, "loadInbox").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadMissions").mockResolvedValue(undefined as never);
        jest.spyOn(client, "searchEverything").mockResolvedValue(undefined);
        return client;
    }

    it("shows the current Search page by default", () => {
        const client = render();
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
        expect(container.querySelector(".mj_SearchPage")).not.toBeNull();
        expect(container.querySelector(".mn_SearchHost")).toBeNull();
        expect(container.querySelector(".mj_TrackerPane_body")!.getAttribute("data-look")).toBeNull();
    });

    it("loads the new Search when look.search is new, and goes back when set to current", async () => {
        setLook("search", "new");
        const client = render();
        await act(async () => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
        // The chunk resolves on a later tick.
        for (let i = 0; i < 5 && !container.querySelector(".mn_SearchHost"); i++) {
            await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
        }
        expect(container.querySelector(".mn_SearchHost")).not.toBeNull();
        expect(container.querySelector(".mj_SearchPage")).toBeNull();
        expect(headings()).toEqual(["Items", "Missions", "Projects", "Memories"]);
        await act(async () => setLook("search", "current"));
        expect(container.querySelector(".mn_SearchHost")).toBeNull();
        expect(container.querySelector(".mj_SearchPage")).not.toBeNull();
    });
});
