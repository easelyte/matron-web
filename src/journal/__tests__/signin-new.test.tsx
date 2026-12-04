/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from "node:util";

import { JournalApiError } from "../api";
import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore, type TwoFactorChallenge } from "../client";
import { MatronApp } from "../components";
import { getLook, LOOK_SCREENS, lookStorageKey, reloadLooks } from "../look";
import { FORGOT_CHECK_DEBOUNCE_MS } from "../PasswordReset";
import { LOOK_SWITCHES, LookSwitches } from "../SettingsSheet";
import type { ClientState, Conversation, MatronConfig, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const CHALLENGE: TwoFactorChallenge = {
    kind: "code",
    serverUrl: "https://chat.example.com",
    username: "alice",
    ticket: "t".repeat(64),
};

function signedOutClient(config: MatronConfig = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = { ...client.getSnapshot(), phase: "signed-out", config };
    return client;
}

const SESSION: Session = { serverUrl: "https://chat.example", token: "t", deviceId: 85, userId: 2, username: "alice" };
const CONVERSATION: Conversation = {
    id: "c1",
    title: "One",
    session_state: "idle",
    last_seq: 1,
    unread_count: 0,
    snippet: "",
    created_at: 1,
    read_up_to_seq: 1,
};

/** Signed in with no chat open: the welcome screen. */
function welcomeClient(): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [CONVERSATION],
        selectedConversationId: undefined,
        events: [],
        pendingMessages: [],
        connection: "online",
        archivedIds: new Set(),
        pinnedIds: pinnedStore.read(SESSION).ids,
        favoriteIds: favoriteStore.read(SESSION).ids,
        unreadOverrideIds: unreadStore.read(SESSION).ids,
    };
    const older = (): jest.Mock => jest.fn().mockRejectedValue(new JournalApiError("Not found", 404, "not_found"));
    (client as unknown as { api: Record<string, unknown> }).api = {
        twoFactorStatus: older(),
        accountEmail: older(),
    };
    return client;
}

function type(input: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
}

let root: Root;
let container: HTMLDivElement;

const $ = <T extends Element = HTMLElement>(selector: string): T | null => container.querySelector<T>(selector);
const field = (id: string): HTMLInputElement | null => $<HTMLInputElement>(`#${id}`);
const submit = (): HTMLButtonElement => $<HTMLButtonElement>("button[type=submit]")!;

/** Lets the new look's chunk (a dynamic import) resolve and mount. */
async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve());
}

async function render(client: MatronJournalClient): Promise<void> {
    await act(async () => root.render(<MatronApp client={client} />));
    await settle();
}

async function submitForm(): Promise<void> {
    await act(async () => {
        $("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
}

function useNewLook(): void {
    localStorage.setItem(lookStorageKey("signin"), "new");
    reloadLooks({ fresh: true });
}

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
    Object.defineProperty(globalThis, "TextDecoder", { value: NodeTextDecoder, configurable: true });
    Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
    });
});

beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", "/app/");
    reloadLooks({ fresh: true });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    localStorage.clear();
    window.history.replaceState(null, "", "/app/");
    reloadLooks({ fresh: true });
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe("sign-in look switch", () => {
    it("is a look key with a switch in Settings → Appearance", () => {
        expect(LOOK_SCREENS).toContain("signin");
        expect(LOOK_SWITCHES.map((entry) => entry.screen)).toContain("signin");
    });

    it("the Appearance switch toggles the stored look", async () => {
        await act(async () => root.render(<LookSwitches />));
        const toggle = (): HTMLButtonElement => $<HTMLButtonElement>('button[data-setting="look-signin"]')!;
        expect(toggle().getAttribute("aria-checked")).toBe("false");

        await act(async () => toggle().click());
        expect(localStorage.getItem(lookStorageKey("signin"))).toBe("new");
        expect(getLook("signin")).toBe("new");
        expect(toggle().getAttribute("aria-checked")).toBe("true");

        await act(async () => toggle().click());
        expect(localStorage.getItem(lookStorageKey("signin"))).toBeNull();
        expect(getLook("signin")).toBe("current");
    });
});

describe("sign-in screen", () => {
    it("renders the current look by default", async () => {
        await render(signedOutClient());
        expect($(".mj_Login_column")).not.toBeNull();
        expect($(".mn_SignIn_card")).toBeNull();
        expect($("[data-look=new]")).toBeNull();
    });

    it("renders the new card when the stored look is new", async () => {
        useNewLook();
        await render(signedOutClient());
        const page = $(".mn_SignInPage");
        expect(page?.getAttribute("data-look")).toBe("new");
        expect(page?.querySelector(".mn_SignIn_card h1")?.textContent).toBe("Sign in to Matron");
        expect($(".mj_Login_column")).toBeNull();
        expect(container.querySelector("label[for=mj_LoginForm_server]")?.textContent).toContain("Server");
        expect(document.activeElement).toBe(field("mj_LoginForm_server"));
    });

    it("opens in the new look from ?look.signin=new", async () => {
        window.history.replaceState(null, "", "/app/?look.signin=new");
        reloadLooks({ fresh: true });
        await render(signedOutClient());
        expect($(".mn_SignIn_card")).not.toBeNull();
    });

    describe("in the new look", () => {
        beforeEach(useNewLook);

        it("keeps submit disabled until every visible field is filled, then calls login with them", async () => {
            const client = signedOutClient();
            const login = jest.spyOn(client, "login").mockResolvedValue(undefined);
            await render(client);
            expect(submit().disabled).toBe(true);
            await act(async () => type(field("mj_LoginForm_server")!, "https://chat.example.com"));
            await act(async () => type(field("mj_LoginForm_username")!, "   "));
            await act(async () => type(field("mj_LoginForm_password")!, "pw"));
            expect(submit().disabled).toBe(true);
            await act(async () => type(field("mj_LoginForm_username")!, "alice"));
            expect(submit().disabled).toBe(false);
            expect(submit().textContent).toBe("Sign in");
            await submitForm();
            expect(login).toHaveBeenCalledWith("https://chat.example.com", "alice", "pw");
        });

        it("says Signing in… while the request is out, and shows its error", async () => {
            const client = signedOutClient({ journal_server_url: "https://chat.example.com" });
            let fail: (error: Error) => void = () => undefined;
            jest.spyOn(client, "login").mockReturnValue(new Promise((_, reject) => (fail = reject)));
            await render(client);
            await act(async () => type(field("mj_LoginForm_username")!, "alice"));
            await act(async () => type(field("mj_LoginForm_password")!, "pw"));
            await submitForm();
            expect(submit().textContent).toBe("Signing in…");
            expect(submit().disabled).toBe(true);
            await act(async () => fail(new Error("Wrong password")));
            expect($(".mn_SignIn_card [role=alert]")?.textContent).toBe("Wrong password");
            expect(submit().disabled).toBe(false);
        });

        it("hides the server field and names the host when config fixes the server", async () => {
            const client = signedOutClient({ journal_server_url: "https://chat.example.com" });
            const login = jest.spyOn(client, "login").mockResolvedValue(undefined);
            await render(client);
            expect(field("mj_LoginForm_server")).toBeNull();
            expect($(".mn_SignIn_note")?.textContent).toBe("Signing in to chat.example.com");
            expect(document.activeElement).toBe(field("mj_LoginForm_username"));
            await act(async () => type(field("mj_LoginForm_username")!, "alice"));
            await act(async () => type(field("mj_LoginForm_password")!, "pw"));
            await submitForm();
            expect(login).toHaveBeenCalledWith("https://chat.example.com", "alice", "pw");
        });

        it("shows the privacy policy link when config has one", async () => {
            await render(signedOutClient({ privacy_policy_url: "https://example.com/privacy" }));
            expect($<HTMLAnchorElement>(".mn_SignIn_privacy")?.href).toBe("https://example.com/privacy");
        });

        it("offers Forgot password? and opens its step inside the card", async () => {
            jest.useFakeTimers();
            const client = signedOutClient({ journal_server_url: "https://chat.example.com" });
            jest.spyOn(client, "forgotPasswordEnabled").mockResolvedValue(true);
            const forgot = jest.spyOn(client, "forgotPassword").mockResolvedValue(undefined);
            await render(client);
            await act(async () => type(field("mj_LoginForm_username")!, "alice"));
            await act(async () => jest.advanceTimersByTime(FORGOT_CHECK_DEBOUNCE_MS));
            await settle();
            const link = $<HTMLButtonElement>("[data-action=forgot-password]");
            expect(link?.textContent).toBe("Forgot password?");
            await act(async () => link!.click());
            await settle();

            expect($(".mn_SignIn_card .mn_SignIn_step [data-forgot-step=ask]")).not.toBeNull();
            expect(field("mj_LoginForm_identifier")?.value).toBe("alice");
            await submitForm();
            expect(forgot).toHaveBeenCalledWith("https://chat.example.com", "alice");
            const back = [...container.querySelectorAll("button")].find((b) => b.textContent === "Back to sign in");
            await act(async () => back!.click());
            expect($(".mn_SignIn_form #mj_LoginForm_password")).not.toBeNull();
        });

        it("shows the two-factor step inside the card after a right password", async () => {
            const client = signedOutClient({ journal_server_url: "https://chat.example.com" });
            const login = jest.spyOn(client, "login").mockResolvedValue(CHALLENGE);
            await render(client);
            await act(async () => type(field("mj_LoginForm_username")!, "alice"));
            await act(async () => type(field("mj_LoginForm_password")!, "hunter22"));
            await submitForm();
            await settle();
            expect(login).toHaveBeenCalledWith("https://chat.example.com", "alice", "hunter22");
            expect($(".mn_SignIn_card .mn_SignIn_step [data-two-factor-step=code]")).not.toBeNull();
            expect(field("mj_LoginForm_password")).toBeNull();
            const back = [...container.querySelectorAll("button")].find((b) => b.textContent === "Back");
            await act(async () => back!.click());
            expect($(".mn_SignIn_form")).not.toBeNull();
        });
    });
});

describe("welcome screen", () => {
    it("renders the current look by default", async () => {
        await render(welcomeClient());
        expect($(".mj_HomePage_default h1")?.textContent).toBe("Welcome to Matron");
        expect($(".mn_Welcome")).toBeNull();
    });

    it("renders the new card under the same key", async () => {
        useNewLook();
        await render(welcomeClient());
        const welcome = $(".mn_Welcome");
        expect(welcome?.getAttribute("data-look")).toBe("new");
        expect(welcome?.querySelector(".mn_Welcome_card h1")?.textContent).toBe("Welcome to Matron");
        expect($(".mj_HomePage_default")).toBeNull();
    });
});
