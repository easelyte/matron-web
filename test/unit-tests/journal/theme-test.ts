/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { reloadLooks, setAllLooks, setLook } from "../../../src/journal/look";

type ThemeModule = typeof import("../../../src/journal/theme");

let theme: ThemeModule;
let systemPrefersDark = false;
let phone = false;
const mediaQueryListeners = new Set<() => void>();

const mediaQuery = {
    get matches(): boolean {
        return systemPrefersDark;
    },
    media: "(prefers-color-scheme: dark)",
    onchange: null,
    addEventListener: (_type: string, listener: () => void): void => {
        mediaQueryListeners.add(listener);
    },
    removeEventListener: (_type: string, listener: () => void): void => {
        mediaQueryListeners.delete(listener);
    },
    addListener: (): void => undefined,
    removeListener: (): void => undefined,
    dispatchEvent: (): boolean => true,
} as unknown as MediaQueryList;

function dispatchSystemTheme(dark: boolean): void {
    systemPrefersDark = dark;
    for (const listener of mediaQueryListeners) listener();
}

function bootstrapScript(): string {
    const html = readFileSync("src/index.html", "utf8");
    const script = html.match(/<script>([\s\S]*?)<\/script>/);
    if (!script) throw new Error("Missing inline theme bootstrap script");
    return script[1];
}

function darkCanvasFromStylesheet(source = readFileSync("src/journal/shell.pcss", "utf8")): string {
    const selector = '[data-theme="dark"]';
    const selectorStart = source.indexOf(selector);
    if (selectorStart < 0) throw new Error("Missing dark theme block");

    const openingBrace = source.indexOf("{", selectorStart + selector.length);
    if (openingBrace < 0) throw new Error("Missing opening brace for dark theme block");

    let depth = 0;
    let closingBrace = -1;
    for (let index = openingBrace; index < source.length; index += 1) {
        if (source[index] === "{") depth += 1;
        if (source[index] === "}") depth -= 1;
        if (depth === 0) {
            closingBrace = index;
            break;
        }
    }
    if (closingBrace < 0) throw new Error("Missing closing brace for dark theme block");

    const darkBlock = source.slice(openingBrace + 1, closingBrace).replace(/\/\*[\s\S]*?\*\//g, "");
    const canvas = darkBlock.match(/--mj-color-bg-canvas-default:\s*(#[0-9a-fA-F]{3,8})/)?.[1];
    if (!canvas) throw new Error("Missing dark canvas token");
    return canvas;
}

beforeAll(async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
    Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: jest.fn((query: string) =>
            query === "(max-width: 599px)" ? { ...mediaQuery, matches: phone } : mediaQuery,
        ),
    });

    theme = await import("../../../src/journal/theme");
});

beforeEach(() => {
    jest.restoreAllMocks();
    localStorage.clear();
    reloadLooks({ fresh: true });
    theme.setTheme(null);
    systemPrefersDark = false;
    phone = false;
    let themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!themeColor) {
        themeColor = document.createElement("meta");
        themeColor.name = "theme-color";
        document.head.append(themeColor);
    }
    themeColor.content = "#ffffff";
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.themeUser;
});

describe("theme preference state machine", () => {
    it.each(["light", "dark"] as const)("returns a stored %s preference", (preference) => {
        localStorage.setItem(theme.THEME_STORAGE_KEY, preference);
        expect(theme.getThemePref()).toBe(preference);
    });

    it.each(["blue", "null", ""])("rejects invalid stored preference %p", (preference) => {
        localStorage.setItem(theme.THEME_STORAGE_KEY, preference);
        expect(theme.getThemePref()).toBeNull();
    });

    it("persists explicit preferences and removes System instead of writing null", () => {
        const setItem = jest.spyOn(Storage.prototype, "setItem");
        const removeItem = jest.spyOn(Storage.prototype, "removeItem");

        expect(theme.setTheme("light")).toBe("light");
        expect(setItem).toHaveBeenCalledWith(theme.THEME_STORAGE_KEY, "light");
        expect(theme.setTheme("dark")).toBe("dark");
        expect(setItem).toHaveBeenCalledWith(theme.THEME_STORAGE_KEY, "dark");
        expect(theme.setTheme(null)).toBeNull();
        expect(removeItem).toHaveBeenCalledWith(theme.THEME_STORAGE_KEY);
        expect(setItem).not.toHaveBeenCalledWith(theme.THEME_STORAGE_KEY, "null");
    });

    it("applies explicit or System preferences and only follows OS changes in System", () => {
        theme.setTheme("light");
        expect(theme.applyTheme()).toBe("light");
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(document.documentElement.dataset.themeUser).toBe("light");
        expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe("#ffffff");

        dispatchSystemTheme(true);
        expect(document.documentElement.dataset.theme).toBe("light");

        theme.setTheme(null);
        dispatchSystemTheme(true);
        expect(document.documentElement.dataset.theme).toBe("dark");
        expect(document.documentElement.dataset.themeUser).toBeUndefined();
        expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe("#262421");

        dispatchSystemTheme(false);
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe("#ffffff");
    });

    it("survives denied storage, warns once, and applies explicit session preferences", () => {
        const securityError = new DOMException("denied", "SecurityError");
        jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
            throw securityError;
        });
        jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw securityError;
        });
        jest.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
            throw securityError;
        });
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);

        expect(theme.getThemePref()).toBeNull();
        expect(() => theme.applyTheme()).not.toThrow();
        expect(theme.setTheme("dark")).toBe("dark");
        expect(document.documentElement.dataset.theme).toBe("dark");
        dispatchSystemTheme(false);
        expect(document.documentElement.dataset.theme).toBe("dark");
        expect(theme.setTheme("light")).toBe("light");
        expect(document.documentElement.dataset.theme).toBe("light");
        dispatchSystemTheme(true);
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith("[theme] localStorage unavailable; preference will not persist");
    });

    it("applies validated preference changes from another tab", () => {
        window.dispatchEvent(
            new StorageEvent("storage", {
                key: theme.THEME_STORAGE_KEY,
                newValue: "dark",
                storageArea: localStorage,
            }),
        );
        expect(document.documentElement.dataset.theme).toBe("dark");
        expect(document.documentElement.dataset.themeUser).toBe("dark");

        systemPrefersDark = false;
        window.dispatchEvent(
            new StorageEvent("storage", {
                key: theme.THEME_STORAGE_KEY,
                newValue: "invalid",
                storageArea: localStorage,
            }),
        );
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(document.documentElement.dataset.themeUser).toBeUndefined();
    });
});

describe("pre-paint bootstrap parity", () => {
    const cases = [
        { stored: "light", dark: true, expected: "light" },
        { stored: "dark", dark: false, expected: "dark" },
        { stored: "blue", dark: true, expected: "dark" },
        { stored: null, dark: false, expected: "light" },
    ] as const;

    describe.each([
        { look: "current", lightColor: "#ffffff", darkColor: "#262421" },
        { look: "new", lightColor: "#e6e4de", darkColor: "#0f141c" },
    ] as const)("$look shell look", ({ look, lightColor, darkColor }) => {
        let stylesheet: HTMLStyleElement;

        beforeEach(() => {
            stylesheet = document.createElement("style");
            stylesheet.textContent = readFileSync("src/design/matron-tokens.css", "utf8");
            document.head.append(stylesheet);
        });

        afterEach(() => {
            stylesheet.remove();
            window.history.replaceState(null, "", "/");
        });

        function expectTheme(expected: "light" | "dark", preference: string | null, bootstrap = false): void {
            expect(document.documentElement.dataset.theme).toBe(expected);
            expect(document.documentElement.dataset.themeUser).toBe(preference ?? undefined);
            expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(
                bootstrap
                    ? expected === "dark"
                        ? "#0f141c"
                        : "#e6e4de"
                    : expected === "dark"
                      ? darkColor
                      : lightColor,
            );
        }

        function expectRuntimeTheme(expected: "light" | "dark", expectedPreference: "light" | "dark" | null): void {
            // Reset the bootstrap output so a missing runtime update cannot pass by accident.
            document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content = "";
            delete document.documentElement.dataset.theme;
            delete document.documentElement.dataset.themeUser;
            const preference = theme.getThemePref();
            expect(preference).toBe(expectedPreference);
            expect(theme.applyTheme(preference)).toBe(expected);
            expectTheme(expected, expectedPreference);
        }

        it.each(cases)("resolves stored=$stored and OS-dark=$dark to $expected", ({ stored, dark, expected }) => {
            localStorage.setItem("matron-look.default-v2", "1");
            localStorage.setItem("matron-look.shell", look);
            if (stored !== null) localStorage.setItem(theme.THEME_STORAGE_KEY, stored);
            systemPrefersDark = dark;

            expect(() => new Function(bootstrapScript())()).not.toThrow();
            expectTheme(expected, stored === "light" || stored === "dark" ? stored : null, true);

            reloadLooks({ fresh: true });
            expectRuntimeTheme(expected, stored === "light" || stored === "dark" ? stored : null);
        });

        it("falls back to the OS preference when storage throws", () => {
            window.history.replaceState(null, "", `?look.shell=${look}`);
            jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
                throw new DOMException("denied", "SecurityError");
            });
            systemPrefersDark = true;

            expect(() => new Function(bootstrapScript())()).not.toThrow();
            expectTheme("dark", null, true);

            reloadLooks({ fresh: true });
            expectRuntimeTheme("dark", null);
        });
    });

    it.each([
        ["new", "#141a24", "#f7f5f0"],
        ["current", "#262421", "#ffffff"],
    ] as const)("uses new phone chrome at bootstrap and %s runtime chrome", (look, dark, light) => {
        phone = true;
        window.history.replaceState(null, "", `?look.shell=${look}`);
        reloadLooks({ fresh: true });
        const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!;
        const status = document.createElement("meta");
        status.name = "apple-mobile-web-app-status-bar-style";
        document.head.append(status);
        try {
            for (const [preference, color] of [
                ["dark", dark],
                ["light", light],
            ] as const) {
                localStorage.setItem(theme.THEME_STORAGE_KEY, preference);
                status.content = "black-translucent";
                new Function(bootstrapScript())();
                const expectedStatus = "default";
                expect(status.content).toBe(expectedStatus);
                expect(meta.content).toBe(preference === "dark" ? "#141a24" : "#f7f5f0");
                // The new shell keeps the pre-paint colour until tokens load; the old test shell uses its own colour.
                status.content = "";
                theme.applyTheme(preference);
                expect(meta.content).toBe(color);
                expect(status.content).toBe(expectedStatus);
            }
        } finally {
            status.remove();
            window.history.replaceState(null, "", "/");
        }
    });

    it("reads the phone page colour from the loaded tokens in both themes", () => {
        phone = true;
        setLook("shell", "new");
        const stylesheet = document.createElement("style");
        stylesheet.textContent = readFileSync("src/design/matron-tokens.css", "utf8");
        document.head.append(stylesheet);
        const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!;
        try {
            theme.setTheme("dark");
            expect(meta.content).toBe("#141a24");
            theme.setTheme("light");
            expect(meta.content).toBe("#f7f5f0");
        } finally {
            stylesheet.remove();
        }
    });

    it("updates the native chrome when the shell look changes without a theme change", () => {
        const stylesheet = document.createElement("style");
        stylesheet.textContent = readFileSync("src/design/matron-tokens.css", "utf8");
        document.head.append(stylesheet);
        const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!;
        try {
            theme.setTheme("dark");
            expect(meta.content).toBe("#262421");
            setLook("shell", "new");
            expect(meta.content).toBe("#0f141c");
            theme.setTheme("light");
            expect(meta.content).toBe("#e6e4de");
            setAllLooks("current");
            expect(meta.content).toBe("#ffffff");

            localStorage.setItem("matron-look.shell", "new");
            window.dispatchEvent(
                new StorageEvent("storage", {
                    key: "matron-look.shell",
                    newValue: "new",
                    storageArea: localStorage,
                }),
            );
            expect(meta.content).toBe("#e6e4de");
        } finally {
            stylesheet.remove();
        }
    });

    it("pins the storage key and valid values shared with the inline script", () => {
        const key = bootstrapScript().match(/localStorage\.getItem\("([^"]+)"\)/)?.[1];
        expect(key).toBe(theme.THEME_STORAGE_KEY);
        expect(theme.THEME_VALUES).toEqual(["light", "dark"]);
    });
});

describe("dark-canvas single-source drift guard", () => {
    it("keeps bootstrap and cold-start fallbacks aligned with the surface tokens", () => {
        const themeSource = readFileSync("src/journal/theme.ts", "utf8");
        const tokens = readFileSync("src/design/matron-tokens.css", "utf8");
        const newCanvas = tokens.match(
            /:root\[data-theme="dark"\]\s*\{[^}]*--matron-surface-sunken:\s*(#[0-9a-fA-F]{3,8});/,
        )?.[1];
        if (!newCanvas) throw new Error("Missing dark sunken surface token");

        const darkLiterals = (source: string): string[] =>
            [...source.matchAll(/resolved === "dark"\s*\?\s*"(#[0-9a-fA-F]{3,8})"/g)].map((match) =>
                match[1].toLowerCase(),
            );

        // The current look still mirrors shell.pcss; the new look mirrors the generated
        // tokens in the pre-paint script and cold-start fallback. Runtime prefers the actual token.
        const page = tokens.match(
            /:root\[data-theme="dark"\]\s*\{[^}]*--matron-surface-page:\s*(#[0-9a-fA-F]{3,8});/,
        )?.[1];
        if (!page) throw new Error("Missing dark page surface token");
        const currentCanvas = darkCanvasFromStylesheet().toLowerCase();
        expect(darkLiterals(bootstrapScript())).toEqual([page, newCanvas, currentCanvas]);
        // Runtime reads the token; before the stylesheet arrives it keeps the pre-paint colour.
        expect(darkLiterals(themeSource)).toEqual([currentCanvas]);
        expect(themeSource).toContain('getPropertyValue("--matron-surface-page")');
        expect(themeSource).toContain('getPropertyValue("--matron-surface-sunken")');
    });

    it("fails when the dark block omits the token even if it exists elsewhere", () => {
        const source = `
            :root { --mj-color-bg-canvas-default: #fff; }
            [data-theme="dark"] { --mj-color-text-primary: #e6e9ee; }
            .later { --mj-color-bg-canvas-default: #16191d; }
        `;

        expect(() => darkCanvasFromStylesheet(source)).toThrow("Missing dark canvas token");
    });

    it("fails when the dark canvas token is commented out", () => {
        const source = `
            [data-theme="dark"] {
                /* --mj-color-bg-canvas-default: #16191d; */
            }
        `;

        expect(() => darkCanvasFromStylesheet(source)).toThrow("Missing dark canvas token");
    });
});
