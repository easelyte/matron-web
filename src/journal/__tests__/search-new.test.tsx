/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { NewSearchScreen } from "../deferred-ui";
import { preloadDeferredUi } from "../lazy";
import { reloadLooks, setLook } from "../look";
import { buildSections, queryPattern, splitMarked, splitMatches } from "../new/search/model";
import { SearchCapsule } from "../new/primitives/primitives";
import { SettingsLayout } from "../new/settings/SettingsLayout";
import { SETTINGS_GROUPS } from "../new/settings/groups";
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
    it.each(["Generated", "Retitled"])("names Coordinator search rows by ID, not %s", (title) => {
        const sections = buildSections({
            filter: "all",
            number: null,
            coordinatorId: "c9",
            titles: [convo("c9", title), convo("other", title)],
            results: [],
            chats: [{ ...CHAT, title }],
        });
        expect(sections[0].rows.map((row) => row.title)).toEqual([{ plain: "Coordinator" }, { plain: title }]);
        expect(sections[1].rows[0].title).toEqual({ plain: "Coordinator" });
    });

    it("orders the sections as the design does and leaves empty ones out", () => {
        const sections = buildSections({
            filter: "all",
            number: {
                status: "found",
                hit: { kind: "mission", id: "ms_1", num: 20, title: "Proxy hardening" },
                num: 20,
            },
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
            number: { status: "found" as const, hit: { kind: "item" as const, id: "it_1", num: 12 }, num: 12 },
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
        expect(splitMatches("Restart Nginx now", queryPattern("nginx"))).toEqual(["Restart ", "Nginx", " now"]);
        expect(splitMatches("heartbeat", queryPattern("heart heartbeat"))).toEqual(["", "heartbeat", ""]);
        expect(splitMatches("a (b)", queryPattern("(b)"))).toEqual(["a ", "(b)", ""]);
        expect(queryPattern(" ")).toBeNull();
        expect(splitMatches("text", null)).toEqual(["text"]);
    });

    it("keeps a lone ** in a snippet as text instead of highlighting the rest", () => {
        expect(splitMarked("restarted **nginx** on box-a")).toEqual(["restarted ", "nginx", " on box-a"]);
        // A snippet cut short after an opening marker: nothing after it is a match.
        expect(splitMarked("restarted **nginx** and **prox")).toEqual(["restarted ", "nginx", " and **prox"]);
        expect(splitMarked("a ** b")).toEqual(["a ** b"]);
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
        const field = container.querySelector<HTMLInputElement>(".mn_Search_input")!;
        // No layout in jsdom, so nothing is measured and the full text stays.
        expect(field.placeholder).toBe("Search chats, items, missions and memories");
        expect(field.getAttribute("aria-label")).toBe("Search chats, items, missions and memories");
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
            number: {
                status: "found",
                hit: { kind: "mission", id: "ms_1", num: 20, title: "Proxy hardening" },
                num: 20,
            },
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

    it("says while Go to looks a number up, and when nothing carries it, without a No matches flash", () => {
        const empty = { titles: [], results: [], chats: [] };
        renderScreen({ query: "77", number: { status: "looking", num: 77 }, ...empty });
        expect(container.querySelector(".mn_Search_gotoNote")!.textContent).toBe("Looking up #77…");
        expect(container.textContent).not.toContain("No matches");

        renderScreen({ query: "77", number: { status: "none", num: 77 }, ...empty });
        expect(container.querySelector(".mn_Search_gotoNote")!.textContent).toBe("Nothing is numbered 77.");
        expect(container.textContent).not.toContain("No matches");

        renderScreen({ query: "77", number: { status: "failed", num: 77 }, ...empty });
        expect(container.querySelector(".mn_Search_gotoNote")!.textContent).toContain("Couldn't look up #77");

        // Under another chip Go to says nothing, and an empty answer is No matches again.
        act(() => container.querySelector<HTMLButtonElement>('.mn_Search_chip[data-filter="item"]')!.click());
        expect(container.querySelector(".mn_Search_gotoNote")).toBeNull();
        expect(container.textContent).toContain("No matches");
    });

    it("runs Go to on Enter under All only", () => {
        const props = renderScreen({ query: "12" });
        const enter = (): void =>
            act(() => {
                container
                    .querySelector(".mn_Search_input")!
                    .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            });
        enter();
        expect(props.onEnter).toHaveBeenCalledTimes(1);
        act(() => container.querySelector<HTMLButtonElement>('.mn_Search_chip[data-filter="memory"]')!.click());
        enter();
        expect(props.onEnter).toHaveBeenCalledTimes(1);
    });

    it("keeps the last results on screen, dimmed and busy, while new text is searched", () => {
        renderScreen({ status: "loading", stale: true });
        const region = container.querySelector(".mn_Search_results")!;
        expect(region.getAttribute("aria-busy")).toBe("true");
        expect(region.classList.contains("mn_Search_results_stale")).toBe(true);
        expect(headings()).toContain("Items");
        expect(container.querySelector(".mn_Search_status")).toBeNull();

        renderScreen({ status: "done" });
        expect(container.querySelector(".mn_Search_results")!.getAttribute("aria-busy")).toBe("false");
        expect(container.querySelector(".mn_Search_results_stale")).toBeNull();
    });

    it("says what it is doing: hint, searching, unavailable, nothing found", () => {
        renderScreen({ query: "" });
        expect(container.querySelector('[data-look="new"] .mn_EmptyState')?.textContent).toBe("Search everything");
        expect(container.querySelector('.mn_EmptyState svg[data-empty-icon="search"]')).not.toBeNull();
        expect(container.querySelector(".mn_Search_section")).toBeNull();

        renderScreen({ status: "loading", titles: [], results: [], chats: [] });
        expect(container.querySelector(".mn_Search_status")!.textContent).toBe("Searching…");

        renderScreen({ status: "failed", results: [], chats: [] });
        expect(container.querySelector(".mn_Search_notice")!.textContent).toBe("Search is unavailable right now.");
        // Titles matched in memory still show when the journal cannot be asked.
        expect(headings()).toEqual(["Chats"]);

        renderScreen({ query: "zzz", titles: [], results: [], chats: [] });
        expect(container.textContent).toContain("No matches");
        expect(container.querySelector('[data-look="new"] .mn_EmptyState')?.textContent).toBe("No matches");
        expect(container.querySelector('.mn_EmptyState svg[data-empty-icon="search"]')).not.toBeNull();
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

    it("keeps the last answer while the next query is in flight, then replaces it", () => {
        const client = makeClient();
        mount(client);
        expect(headings()).toContain("Items");
        const next = (globalSearch: ClientState["globalSearch"]): void =>
            act(() =>
                root.render(
                    <SearchMount
                        client={client}
                        state={{ ...client.getSnapshot(), globalSearchQuery: "nginx proxy", globalSearch }}
                    />,
                ),
            );
        next({ query: "nginx proxy", results: [], chats: [], loading: true, failed: false });
        expect(headings()).toEqual(expect.arrayContaining(["Items", "Missions", "Messages"]));
        expect(container.querySelector(".mn_Search_results")!.getAttribute("aria-busy")).toBe("true");
        expect(container.querySelector(".mn_Search_results_stale")).not.toBeNull();

        next({ query: "nginx proxy", results: [], chats: [], loading: false, failed: false });
        expect(headings()).toEqual([]);
        expect(container.textContent).toContain("No matches");
    });

    it("drops the last answer when the next search fails", () => {
        const client = makeClient();
        mount(client);
        act(() =>
            root.render(
                <SearchMount
                    client={client}
                    state={{
                        ...client.getSnapshot(),
                        globalSearchQuery: "nginx proxy",
                        globalSearch: { query: "nginx proxy", results: [], chats: [], loading: false, failed: true },
                    }}
                />,
            ),
        );
        expect(headings()).toEqual([]);
        expect(container.textContent).toContain("Search is unavailable right now.");
    });

    it("says when nothing carries a typed number", async () => {
        jest.useFakeTimers();
        const client = makeClient({
            globalSearchQuery: "77",
            globalSearch: { query: "77", results: [], chats: [], loading: false, failed: false },
            conversations: [],
        });
        jest.spyOn(client, "lookupNumber").mockResolvedValue({ status: "none" });
        mount(client);
        expect(container.querySelector(".mn_Search_gotoNote")!.textContent).toBe("Looking up #77…");
        expect(container.textContent).not.toContain("No matches");
        await act(async () => {
            jest.advanceTimersByTime(250);
        });
        jest.useRealTimers();
        expect(container.querySelector(".mn_Search_gotoNote")!.textContent).toBe("Nothing is numbered 77.");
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
        expect(container.querySelector<HTMLInputElement>("#global-search-input")?.placeholder).toBe(
            "Search chats, items, missions and memories",
        );
        expect(container.querySelector(".mn_SearchHost")).toBeNull();
        expect(container.querySelector(".mn_EmptyState")).toBeNull();
        expect(container.querySelector(".mj_TrackerPane_body")!.getAttribute("data-look")).toBeNull();
    });

    it.each([
        ["", "Search everything"],
        ["zzz", "No results"],
    ])("preserves the old empty search for %s", (query, title) => {
        const client = render();
        Object.assign(client.getSnapshot(), {
            globalSearchQuery: query,
            globalSearch: { query, results: [], chats: [], loading: false, failed: false },
        });
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
        expect(container.querySelector(".mj_TrackerEmpty_title")?.textContent).toBe(title);
        expect(container.querySelector(".mj_TrackerEmpty_hint")).not.toBeNull();
        expect(container.querySelector(".mn_EmptyState")).toBeNull();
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
        expect(container.querySelector(".mn_EmptyState")).toBeNull();
        expect(container.querySelector(".mj_SearchPage")).not.toBeNull();
    });
});

describe("SearchCapsule autocomplete", () => {
    it("leaves the browser's autocomplete alone unless a screen asks, as Search does", () => {
        act(() => root.render(<SearchCapsule value="" onChange={() => undefined} />));
        expect(container.querySelector("input")!.hasAttribute("autocomplete")).toBe(false);
        act(() =>
            root.render(
                <SearchScreen
                    query=""
                    onQueryChange={jest.fn()}
                    onEnter={jest.fn()}
                    onOpen={jest.fn()}
                    number={null}
                    titles={[]}
                    results={[]}
                    chats={[]}
                    status="done"
                />,
            ),
        );
        expect(container.querySelector(".mn_Search_input")!.getAttribute("autocomplete")).toBe("off");
    });
});

describe("one search field", () => {
    const sheet = (path: string): string => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const primitives = (): string => sheet("src/journal/new/primitives/primitives.pcss");

    it("gives every field one surface and one height", () => {
        const css = primitives();
        const surface = css.match(/input\.mj_FindInChat_input\.mj_FindInChat_input\s*\) \{([^}]*)\}/)?.[1];
        expect(surface).toMatch(/--mn-search-fill: var\(--matron-surface-card\)/);
        expect(surface).toMatch(/border: var\(--matron-border-hair\) solid var\(--mn-search-line\)/);
        expect(surface).toMatch(/border-radius: var\(--matron-radius-field\)/);
        const size = css.match(/input\.mn_SearchInput\.mn_SearchInput\s*\) \{([^}]*)\}/)?.[1];
        expect(size).toMatch(/height: var\(--matron-height-field\)/);
    });

    it("is the 44 touch target under 600, inside the frame and outside it, and never glass", () => {
        const css = primitives();
        for (const condition of ["@container shell (max-width: 599px)", "@media (max-width: 599px) {"]) {
            const at = css.indexOf(condition);
            expect(at).toBeGreaterThanOrEqual(0);
            expect(css.slice(at, css.indexOf("\n}\n", at))).toMatch(
                /input\.mn_SearchInput\.mn_SearchInput\s*\) \{\s*height: var\(--matron-height-glass\)/,
            );
        }
        expect(css).not.toMatch(/\.mn_SearchCapsule_field \.mn_SearchCapsule_box \{[^}]*(?:glass-blur|shadow-glass)/);
    });

    it("leaves the capsule's size and surface to the primitive on every screen", () => {
        for (const path of [
            "src/journal/new/search/search.pcss",
            "src/journal/new/settings/settings.pcss",
            "src/journal/new/for-you/for-you.pcss",
            "src/journal/new/memories/memories.pcss",
        ]) {
            for (const rule of sheet(path).matchAll(/([^{}]*\.mn_SearchCapsule_(?:box|input)[^{}]*)\{([^}]*)\}/g)) {
                expect(`${path}: ${rule[1].trim()} { ${rule[2]} }`).not.toMatch(
                    /(?:^|[\s;{])(?:height|min-height|border-radius|background|font-size):/,
                );
            }
        }
    });

    it("renders the same capsule in Settings and Search", () => {
        const groups = Object.fromEntries(SETTINGS_GROUPS.map((group) => [group.key, null])) as never;
        act(() => root.render(<SettingsLayout groups={groups} onClose={jest.fn()} onSignOut={jest.fn()} />));
        const settings = container.querySelector(".mn_SearchCapsule")!.className;
        act(() =>
            root.render(
                <SearchScreen
                    query=""
                    onQueryChange={jest.fn()}
                    onEnter={jest.fn()}
                    onOpen={jest.fn()}
                    number={null}
                    titles={[]}
                    results={[]}
                    chats={[]}
                    status="done"
                />,
            ),
        );
        expect(container.querySelector(".mn_SearchCapsule")!.className).toBe(settings);
        expect(settings).toBe("mn_SearchCapsule mn_SearchCapsule_field");
    });
});

describe("the new Search chunk", () => {
    it("stays out of the idle preload: it loads only when the look is on", () => {
        jest.useFakeTimers();
        const preload = jest.spyOn(NewSearchScreen, "preload");
        const cancel = preloadDeferredUi();
        jest.advanceTimersByTime(1000);
        expect(preload).not.toHaveBeenCalled();
        cancel();
        jest.useRealTimers();
    });
});
