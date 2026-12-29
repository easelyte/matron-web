/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act } from "react";
import { readFileSync } from "node:fs";
import { createRoot, type Root } from "react-dom/client";
import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from "node:util";

import { JournalApiError } from "../api";
import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore, type TwoFactorChallenge } from "../client";
import { MatronApp } from "../components";
import { lookStorageKey, reloadLooks } from "../look";
import { prefetchSignIn, prefetchSignedIn, SIGNIN_CHUNK_TIMEOUT_MS, signInScreenLoader } from "../deferred-ui";
import type { SignInView } from "../new/signin/types";
import { FORGOT_CHECK_DEBOUNCE_MS } from "../PasswordReset";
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

it("links the transparent SVG favicon and PNG fallback", () => {
    const html = readFileSync("src/index.html", "utf8");
    expect(html).toMatch(/<link\s+rel="icon"\s+type="image\/png"[\s\S]*?icons\/mark-48\.png"/);
    expect(html).toMatch(/<link\s+rel="icon"\s+type="image\/svg\+xml"[\s\S]*?icons\/mark\.svg"/);
    expect(html).not.toContain("icons/24.png");
});

describe("sign-in screen", () => {
    it("offers a reload, not a password form, when the browser's storage will not open", async () => {
        const client = signedOutClient();
        (client as unknown as { state: ClientState }).state = { ...client.getSnapshot(), startProblem: "storage" };
        await render(client);
        expect(container.textContent).toContain("Couldn't open this browser's storage");
        expect(container.querySelector("input")).toBeNull();
        expect(container.querySelector("button")!.textContent).toBe("Reload");
    });

    it("asks to close the other tabs, not for a password, while one runs an older version", async () => {
        const client = signedOutClient();
        (client as unknown as { state: ClientState }).state = { ...client.getSnapshot(), startProblem: "older-tab" };
        await render(client);
        expect(container.textContent).toContain("Close your other Matron tabs");
        expect(container.querySelector("input")).toBeNull();
        expect(container.querySelector("button")!.textContent).toBe("Reload");
    });

    it("renders the current look by default", async () => {
        await render(signedOutClient());
        expect($(".mj_Login_column")).not.toBeNull();
        expect($("img.mj_Login_logo")?.getAttribute("src")).toBe("matron-logo.svg");
        expect($(".mn_SignIn_card")).toBeNull();
        expect($("[data-look=new]")).toBeNull();
    });

    it("renders the new card when the stored look is new", async () => {
        useNewLook();
        await render(signedOutClient());
        const page = $(".mn_SignInPage");
        expect(page?.getAttribute("data-look")).toBe("new");
        expect(page?.querySelector('span.mn_SignIn_logo.mn_BrandMark[role="img"]')?.getAttribute("aria-label")).toBe(
            "Matron",
        );
        expect(page?.querySelector("img.mn_SignIn_logo")).toBeNull();
        const css = readFileSync("src/journal/new/signin/signin-frame.pcss", "utf8");
        expect(css).toMatch(
            /\.mn_BrandMark\s*\{[^}]*background: currentColor;[^}]*mask: url\("[^"]*mark-transparent\.png"\)/,
        );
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
            expect($(".mn_SignIn_title")?.textContent).toBe("Forgot password?");
            expect(document.activeElement).toBe(field("mj_LoginForm_identifier"));
            await submitForm();
            expect(forgot).toHaveBeenCalledWith("https://chat.example.com", "alice");
            expect($(".mn_SignIn_title")?.textContent).toBe("Check your email");
            expect($(".mn_SignIn_message[role=status] svg")).not.toBeNull();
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

describe("loading the new sign-in look", () => {
    const VIEW: SignInView = {
        brand: "Matron",
        logo: "matron-logo.svg",
        fixedServer: false,
        autoFocus: true,
        server: "",
        onServer: () => undefined,
        username: "",
        onUsername: () => undefined,
        password: "",
        onPassword: () => undefined,
        busy: false,
        canSubmit: false,
        forgotEnabled: false,
        onForgot: () => undefined,
        onSubmit: () => undefined,
        step: null,
    };
    const CURRENT = <input id="current-look-field" aria-label="Current look" />;

    /** A chunk whose import is settled by the test: never, until resolve or reject is called. */
    function controlledChunk(): {
        load: jest.Mock;
        resolve: () => void;
        reject: () => void;
    } {
        const loaded = (): React.ReactElement => <div className="loaded-new-look" />;
        let settle: { resolve: (value: typeof loaded) => void; reject: (error: Error) => void } | undefined;
        const load = jest.fn(
            () =>
                new Promise<typeof loaded>((resolve, reject) => {
                    settle = { resolve, reject };
                }),
        );
        return {
            load,
            resolve: () => settle?.resolve(loaded),
            reject: () => settle?.reject(new Error("offline")),
        };
    }

    async function mount(Loader: ReturnType<typeof signInScreenLoader>): Promise<void> {
        await act(async () => root.render(<Loader view={VIEW} currentLook={CURRENT} />));
    }

    it("shows the card's frame, with the logo, the title and a Loading… status, while the chunk loads", async () => {
        const chunk = controlledChunk();
        await mount(signInScreenLoader(chunk.load));
        expect(chunk.load).toHaveBeenCalledTimes(1);
        const frame = $(".mn_SignInPage");
        expect(frame?.getAttribute("data-look")).toBe("new");
        expect(
            frame?.querySelector(".mn_SignIn_card span.mn_SignIn_logo.mn_BrandMark")?.getAttribute("aria-label"),
        ).toBe("Matron");
        expect(frame?.querySelector(".mn_SignIn_card h1")?.textContent).toBe("Sign in to Matron");
        expect(frame?.querySelector("[role=status]")?.textContent).toBe("Loading…");
        expect($("#current-look-field")).toBeNull();

        await act(async () => chunk.resolve());
        await settle();
        expect($(".loaded-new-look")).not.toBeNull();
        expect($(".mn_SignInPage")).toBeNull();
    });

    it("shows the current look when the chunk stalls past the timeout, and keeps it when the chunk arrives late", async () => {
        jest.useFakeTimers();
        const chunk = controlledChunk();
        await mount(signInScreenLoader(chunk.load));
        await act(async () => jest.advanceTimersByTime(SIGNIN_CHUNK_TIMEOUT_MS - 1));
        expect($(".mn_SignInPage")).not.toBeNull();
        await act(async () => jest.advanceTimersByTime(1));
        expect($(".mn_SignInPage")).toBeNull();
        const field = $<HTMLInputElement>("#current-look-field")!;
        field.focus();
        field.value = "12345";

        await act(async () => chunk.resolve());
        await settle();
        expect($(".loaded-new-look")).toBeNull();
        expect($("#current-look-field")).toBe(field);
        expect(document.activeElement).toBe(field);
        expect(field.value).toBe("12345");
    });

    it("shows the current look when the chunk fails, and does not swap when a retry succeeds", async () => {
        const chunk = controlledChunk();
        await mount(signInScreenLoader(chunk.load));
        await act(async () => chunk.reject());
        await settle();
        const field = $<HTMLInputElement>("#current-look-field")!;
        expect(field).not.toBeNull();
        field.focus();
        field.value = "half-typed";

        // Back online: lazy.tsx fetches the chunk again, and this time it arrives.
        await act(async () => window.dispatchEvent(new Event("online")));
        expect(chunk.load).toHaveBeenCalledTimes(2);
        await act(async () => chunk.resolve());
        await settle();
        expect($(".loaded-new-look")).toBeNull();
        expect($("#current-look-field")).toBe(field);
        expect(document.activeElement).toBe(field);
        expect(field.value).toBe("half-typed");
    });

    describe("prefetch at start-up", () => {
        const session = (): void =>
            localStorage.setItem(
                "matron_journal_session_v1",
                JSON.stringify({
                    serverUrl: "https://chat.example.com",
                    token: "t",
                    deviceId: 1,
                    userId: 2,
                    username: "alice",
                }),
            );

        it("prefetches signed-in skins only when restoring a saved session", () => {
            const preload = jest.fn().mockResolvedValue(undefined);
            expect(prefetchSignedIn(preload)).toBe(false);
            expect(preload).not.toHaveBeenCalled();
            session();
            expect(prefetchSignedIn(preload)).toBe(true);
            expect(preload).toHaveBeenCalledTimes(1);
            window.history.replaceState(null, "", "/app/reset-password");
            expect(prefetchSignedIn(preload)).toBe(false);
            expect(preload).toHaveBeenCalledTimes(1);
        });

        it("starts when signed out with the look saved as new", () => {
            useNewLook();
            const preload = jest.fn().mockResolvedValue(undefined);
            expect(prefetchSignIn(preload)).toBe(true);
            expect(preload).toHaveBeenCalledTimes(1);
        });

        it("starts when signed out with ?look.signin=new", () => {
            window.history.replaceState(null, "", "/app/?look.signin=new");
            reloadLooks({ fresh: true });
            const preload = jest.fn().mockResolvedValue(undefined);
            expect(prefetchSignIn(preload)).toBe(true);
        });

        it("does not start in the current look", () => {
            const preload = jest.fn().mockResolvedValue(undefined);
            expect(prefetchSignIn(preload)).toBe(false);
            expect(preload).not.toHaveBeenCalled();
        });

        it("does not start when signed in", () => {
            useNewLook();
            session();
            const preload = jest.fn().mockResolvedValue(undefined);
            expect(prefetchSignIn(preload)).toBe(false);
            expect(preload).not.toHaveBeenCalled();
        });
    });
});

describe("sign-in autofocus", () => {
    for (const look of ["current", "new"] as const) {
        it(`does not take focus from a field that has it (${look} look)`, async () => {
            if (look === "new") useNewLook();
            const outside = document.createElement("input");
            document.body.append(outside);
            outside.focus();
            await render(signedOutClient());
            expect(field("mj_LoginForm_server")).not.toBeNull();
            expect(document.activeElement).toBe(outside);
            outside.remove();
        });
    }
});
