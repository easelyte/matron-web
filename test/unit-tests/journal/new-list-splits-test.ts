/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act } from "react";
import { createRoot } from "react-dom/client";

import { ChannelsScreen } from "../../../src/journal/new/channels/ChannelsScreen";
import { ProjectsScreen } from "../../../src/journal/new/projects/ProjectsScreen";
import { SettingsLayout } from "../../../src/journal/new/settings/SettingsLayout";
import type { SettingsGroupKey } from "../../../src/journal/new/settings/groups";

describe("new look persisted list splits", () => {
    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });
    let room = 1100;
    let container: HTMLDivElement;
    beforeEach(() => {
        localStorage.clear();
        room = 1100;
        jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => room);
        container = document.createElement("div");
        document.body.append(container);
    });
    afterEach(() => {
        container.remove();
        jest.restoreAllMocks();
        localStorage.clear();
    });

    const projects = (layout: "wide" | "stacked" | "phone" = "wide") =>
        React.createElement(ProjectsScreen, {
            now: 0,
            weeks: [],
            weekPages: {},
            onLoadWeek: jest.fn(),
            quiet: undefined,
            long: undefined,
            finished: undefined,
            onRetry: jest.fn(),
            projects: [],
            missions: [],
            page: { kind: "all" },
            onPage: jest.fn(),
            onOpenProject: jest.fn(),
            onOpenMission: jest.fn(),
            layout,
            detail: "Project detail",
        });

    const cases = [
        {
            name: "channels",
            screen: () =>
                React.createElement(ChannelsScreen, {
                    rows: [],
                    selectedId: null,
                    now: 0,
                    onOpen: jest.fn(),
                    detail: null,
                }),
            grid: ".mn_Ch",
            width: "--mn-channels-list",
            initial: 435,
            narrowRoom: 696,
        },
        {
            name: "projects",
            screen: () => projects(),
            grid: ".mn_Px",
            width: "--mn-projects-side",
            initial: 234,
            narrowRoom: 760,
        },
        {
            name: "settings",
            screen: () =>
                React.createElement(SettingsLayout, {
                    groups: {} as Record<SettingsGroupKey, React.ReactNode>,
                    onClose: jest.fn(),
                    onSignOut: jest.fn(),
                }),
            grid: ".mn_SetGrid",
            width: "--mn-set-nav-width",
            initial: 170,
            narrowRoom: 600,
        },
    ];

    it.each(cases)(
        "$name resizes, persists, clamps temporarily and restores",
        async ({ name, screen, grid, width, initial, narrowRoom }) => {
            let root = createRoot(container);
            const render = async () => act(async () => root.render(screen()));
            const shown = () => container.querySelector<HTMLElement>(grid)!.style.getPropertyValue(width);
            await render();
            expect(shown()).toBe(`${initial}px`);
            const divider = container.querySelector('[role="separator"]')!;
            await act(async () => {
                divider.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: initial }));
                divider.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: initial + 150 }));
                divider.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
            });
            expect(shown()).toBe(`${initial + 150}px`);
            expect(localStorage.getItem(`matron-list-width.${name}`)).toBe(String(initial + 150));
            await act(async () => root.unmount());
            root = createRoot(container);
            await render();
            expect(shown()).toBe(`${initial + 150}px`);
            room = narrowRoom;
            await act(async () => window.dispatchEvent(new Event("resize")));
            expect(Number.parseInt(shown())).toBe(room - 417);
            expect(localStorage.getItem(`matron-list-width.${name}`)).toBe(String(initial + 150));
            room = 1100;
            await act(async () => window.dispatchEvent(new Event("resize")));
            expect(shown()).toBe(`${initial + 150}px`);
            await act(async () => root.unmount());
        },
    );

    it.each(["stacked", "phone"] as const)("projects has no divider on %s", async (layout) => {
        const root = createRoot(container);
        await act(async () => root.render(projects(layout)));
        expect(container.querySelector('[role="separator"]')).toBeNull();
        await act(async () => root.unmount());
    });
});
