/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

const path = (d: string) => <path d={d} />;
const circle = (cx: string, cy: string, r: string, filled = false) => (
    <circle cx={cx} cy={cy} r={r} fill={filled ? "currentColor" : undefined} stroke={filled ? "none" : undefined} />
);
const rect = (x: string, y: string, width: string, height: string, rx: string) => (
    <rect x={x} y={y} width={width} height={height} rx={rx} />
);

const warning = (
    <>
        {path("M12 4l9 15.5H3z")}
        {path("M12 10v4.2")}
        {circle("12", "16.8", ".6", true)}
    </>
);

export const prototypeDrawings = {
    mail: (
        <>
            {rect("3.5", "6", "17", "12", "2.5")}
            {path("M4 7.5l8 5.5 8-5.5")}
        </>
    ),
    alert: warning,
    arrdn: path("M12 5v13M6.5 12.5L12 18l5.5-5.5"),
    bell: (
        <>
            {path("M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z")}
            {path("M10 20.5a2 2 0 0 0 4 0")}
        </>
    ),
    bellx: (
        <>
            {path("M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z")}
            {path("M10 20.5a2 2 0 0 0 4 0M4 4l16 16")}
        </>
    ),
    boxes: (
        <>
            {path("M12 3l8 4.5v9L12 21l-8-4.5v-9z")}
            {path("M4 7.5l8 4.5 8-4.5M12 12v9")}
        </>
    ),
    brain: path(
        "M9 5a3 3 0 0 0-3 3 3 3 0 0 0-1.5 5.3A3.2 3.2 0 0 0 9 18.5V5zM15 5a3 3 0 0 1 3 3 3 3 0 0 1 1.5 5.3 3.2 3.2 0 0 1-4.5 5.2V5z",
    ),
    branch: (
        <>
            {circle("7", "6", "2")}
            {circle("7", "18", "2")}
            {circle("17", "9", "2")}
            {path("M7 8v8M17 11c0 4-4 3-8 5")}
        </>
    ),
    check: path("M5.5 12.5l4.2 4.2 8.8-9.4"),
    chevD: path("M6 9.5l6 6 6-6"),
    chevL: path("M14.5 6l-6 6 6 6"),
    chevR: path("M9.5 6l6 6-6 6"),
    chevU: path("M6 14.5l6-6 6 6"),
    clip: path(
        "M19.5 11.5l-7.6 7.6a4.5 4.5 0 0 1-6.4-6.4l7.6-7.6a3 3 0 0 1 4.3 4.3l-7.6 7.6a1.5 1.5 0 0 1-2.1-2.1l7-7",
    ),
    lock: (
        <>
            <rect x="5.5" y="10.5" width="13" height="9" rx="2.5" />
            <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
        </>
    ),
    clock: (
        <>
            {circle("12", "12", "8")}
            {path("M12 7.5V12l3 2")}
        </>
    ),
    compress: path("M5 9h5V4M19 9h-5V4M5 15h5v5M19 15h-5v5"),
    convos: path(
        "M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 4v-4h-.5A2.5 2.5 0 0 1 5 12.5z",
    ),
    agentRoom: (
        <>
            {path(
                "M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 4v-4h-.5A2.5 2.5 0 0 1 5 12.5z",
            )}
            {path("M8.5 9.5h7m-5-2-2 2 2 2m3-4 2 2-2 2")}
        </>
    ),
    copy: (
        <>
            {rect("8.5", "8.5", "11", "11", "2.5")}
            {path("M15.5 8.5V6.5A2 2 0 0 0 13.5 4.5h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2")}
        </>
    ),
    download: path("M9 3v9M5.5 9 9 12.5 12.5 9M3 15h12"),
    edit: path("M5 19l1-4 9.5-9.5a1.8 1.8 0 0 1 2.5 0l.5.5a1.8 1.8 0 0 1 0 2.5L9 18z"),
    expand: path("M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"),
    file: (
        <>
            {path("M7 3.5h7l4.5 4.5V20a.5.5 0 0 1-.5.5H7a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5z")}
            {path("M14 3.5V8h4.5")}
        </>
    ),
    flag: path("M6 20.5V4.5M6 5h11l-2.5 3.5L17 12H6"),
    folder: path(
        "M3.5 7.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z",
    ),
    gauge: (
        <>
            {path("M4.6 17a8.2 8.2 0 1 1 14.8 0")}
            {path("M12 14.2l3.4-4")}
            {circle("12", "14.4", "1.2", true)}
        </>
    ),
    gear: (
        <>
            {circle("12", "12", "3")}
            {path(
                "M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4L18 18M18 6l-1.6 1.6M7.6 16.4L6 18",
            )}
        </>
    ),
    globe: (
        <>
            {circle("12", "12", "8.5")}
            {path("M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5z")}
        </>
    ),
    grip: (
        <>
            {circle("9", "7", "1.1", true)}
            {circle("15", "7", "1.1", true)}
            {circle("9", "12", "1.1", true)}
            {circle("15", "12", "1.1", true)}
            {circle("9", "17", "1.1", true)}
            {circle("15", "17", "1.1", true)}
        </>
    ),
    hourglass: path("M7 4h10M7 20h10M8 4c0 4 4 5 4 8s-4 4-4 8M16 4c0 4-4 5-4 8s4 4 4 8"),
    image: (
        <>
            {rect("4", "5", "16", "14", "2.5")}
            {circle("9", "10", "1.6")}
            {path("M4.5 17l4.5-4.5 3.5 3.5 2.5-2.5 4.5 4.5")}
        </>
    ),
    link: (
        <>
            {path("M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1")}
            {path("M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1")}
        </>
    ),
    kind_c: (
        <>
            {path("M8 2.2l4.7 1.6v3.7c0 2.8-2 4.4-4.7 5.8-2.7-1.4-4.7-3-4.7-5.8V3.8z")}
            {path("M6 8l1.4 1.4L10.1 6.6")}
        </>
    ),
    kind_d: (
        <>
            {path("M8 2.5v10.8M4.5 13.5h7M2.8 4.7h10.4")}
            {path("M2.8 4.7L1.5 8.4a2 2 0 0 0 2.6 0zM13.2 4.7l1.3 3.7a2 2 0 0 1-2.6 0z")}
        </>
    ),
    kind_n: (
        <>
            {path("M1.8 8S4.2 3.8 8 3.8 14.2 8 14.2 8 11.8 12.2 8 12.2 1.8 8 1.8 8z")}
            {circle("8", "8", "1.9")}
        </>
    ),
    kind_q: (
        <>
            {circle("8", "8", "6")}
            {path("M6.4 6.4a1.7 1.7 0 1 1 2.4 1.5c-.5.3-.8.6-.8 1.2")}
            {circle("8", "11.3", ".55", true)}
        </>
    ),
    kind_t: (
        <>
            {rect("2.75", "2.75", "10.5", "10.5", "3")}
            {path("M5.6 8.2l1.7 1.7 3.1-3.5")}
        </>
    ),
    memories: (
        <>
            {path(
                "M9 5a3 3 0 0 0-3 3 3 3 0 0 0-1.5 5.3A3.2 3.2 0 0 0 9 18.5V5zM15 5a3 3 0 0 1 3 3 3 3 0 0 1 1.5 5.3 3.2 3.2 0 0 1-4.5 5.2V5z",
            )}
            {path("M9 11h2M15 11h-2")}
        </>
    ),
    mic: (
        <>
            {rect("9", "4", "6", "10", "3")}
            {path("M6 11.5a6 6 0 0 0 12 0M12 17.5V21")}
        </>
    ),
    more: (
        <>
            {circle("6", "12", "1.4", true)}
            {circle("12", "12", "1.3", true)}
            {circle("18", "12", "1.3", true)}
        </>
    ),
    pin: (
        <>
            {path("M9 4h6l-.8 5.2 3 3V14H6.8v-1.8l3-3z")}
            {path("M12 14v6")}
        </>
    ),
    pause: path("M9 6v12M15 6v12"),
    play: path("M8 5.5l10 6.5-10 6.5z"),
    plus: path("M12 5v14M5 12h14"),
    projects: (
        <>
            {path("M12 4l8 4-8 4-8-4z")}
            {path("M4 12l8 4 8-4")}
            {path("M4 16l8 4 8-4")}
        </>
    ),
    refresh: (
        <>
            {path("M19 12a7 7 0 1 1-2.1-5")}
            {path("M19 4.5V8h-3.5")}
        </>
    ),
    reply: (
        <>
            {path("m9 17-5-5 5-5")}
            {path("M20 18v-2a4 4 0 0 0-4-4H4")}
        </>
    ),
    scales: (
        <>
            {path("M12 4v15M7 19h10M5 7h14")}
            {path("M5 7l-2.5 6a3 3 0 0 0 5 0zM19 7l2.5 6a3 3 0 0 1-5 0z")}
        </>
    ),
    search: (
        <>
            {circle("11", "11", "6")}
            {path("M15.5 15.5L20 20")}
        </>
    ),
    send: path("M12 19V6M6.5 11.5L12 6l5.5 5.5"),
    shield: (
        <>
            {path("M12 3.5l7 2.4v5.6c0 4.2-3 6.6-7 8.5-4-1.9-7-4.3-7-8.5V5.9z")}
            {path("M9 12l2.2 2.2L15 9.8")}
        </>
    ),
    swap: path("M5 9h13l-3.5-3.5M19 15H6l3.5 3.5"),
    star: path("M12 4l2.4 5 5.5.7-4 3.8 1 5.5-4.9-2.7-4.9 2.7 1-5.5-4-3.8 5.5-.7z"),
    status_done: (
        <>
            {circle("8", "8", "6.2")}
            {path("M5.2 8.3l2 2 3.6-4.2")}
        </>
    ),
    status_fail: (
        <>
            {circle("8", "8", "6.2")}
            {path("M5.9 5.9l4.2 4.2M10.1 5.9l-4.2 4.2")}
        </>
    ),
    status_need: (
        <>
            {circle("8", "8", "6.2")}
            {circle("8", "8", "2.8", true)}
        </>
    ),
    status_work: (
        <>
            <circle cx="8" cy="8" r="6.2" opacity=".3" />
            <path className="spin" d="M8 1.8A6.2 6.2 0 0 1 14.2 8" />
        </>
    ),
    inlineStop: <rect width="16" height="16" rx="3" fill="currentColor" />,
    stop: rect("6.5", "6.5", "11", "11", "2.5"),
    tasks: (
        <>
            {rect("4.5", "4.5", "15", "15", "4")}
            {path("M8.5 12.2l2.4 2.4 4.6-5")}
        </>
    ),
    terminal: (
        <>
            {rect("3.5", "5", "17", "14", "2.5")}
            {path("M7.5 10l2.5 2-2.5 2M12.5 14.5h4")}
        </>
    ),
    trash: path("M5 7h14M10 7V5h4v2M7 7l.8 12h8.4L17 7M10 11v5M14 11v5"),
    users: (
        <>
            {circle("9", "9", "3")}
            {path("M3.5 18a5.5 5.5 0 0 1 11 0M16 7.5a2.7 2.7 0 0 1 0 5.2M17.5 14.2a5 5 0 0 1 3 4")}
        </>
    ),
    warn: warning,
    x: path("M6.5 6.5l11 11M17.5 6.5l-11 11"),
};

export type PrototypeIconName = keyof typeof prototypeDrawings;
