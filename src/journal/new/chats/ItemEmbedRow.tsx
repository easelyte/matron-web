/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { KindGlyph } from "../primitives/primitives";
import { kindLabel } from "../../tracker/format";
import type { TrackerItemKind } from "../../types";

export function ItemEmbedRow({
    kind,
    num,
    title,
    consent,
    open,
    status,
}: {
    kind: TrackerItemKind;
    num: number;
    title: string;
    consent: unknown;
    open: () => void;
    status: React.ReactNode;
}): React.ReactElement {
    const handover = consent === "handover";
    const Row = handover ? "button" : "div";
    const Title = handover ? "span" : "button";
    return (
        <Row
            type={handover ? "button" : undefined}
            className="mj_TrackerCard_row"
            onClick={handover ? open : undefined}
        >
            <span className="mj_TrackerCard_glyph" aria-hidden="true">
                <KindGlyph kind={kind} />
            </span>
            <span className="mj_TrackerCard_num">
                <span className="mj_ItemEmbed_kind">{handover ? "Item" : kindLabel(kind)} · </span>
                {handover ? (
                    `#${num}`
                ) : (
                    <a
                        href={`matron://item/${num}`}
                        onClick={(event) => {
                            event.preventDefault();
                            open();
                        }}
                    >
                        #{num}
                    </a>
                )}
            </span>
            {handover && <span className="mj_ItemEmbed_offer">Handover offer</span>}
            <Title
                type={handover ? undefined : "button"}
                className="mj_TrackerCard_title"
                onClick={handover ? undefined : open}
            >
                {title || kindLabel(kind)}
            </Title>
            {status}
        </Row>
    );
}

export function itemEmbedClass(consent: unknown): string {
    if (consent === "transfer") return "";
    return consent === "handover" ? " mj_ItemEmbed mj_ItemEmbed_handover" : " mj_ItemEmbed";
}
