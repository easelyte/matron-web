/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef } from "react";

import { SLASH_LISTBOX_ID, slashRowId, type BotCommand, type PaletteSuggestion } from "./slash-palette";
import { SlashPaletteRow } from "./SlashPaletteRow";

/** What a message that begins with "/" can become. */
export function SlashCommandPalette({
    commands,
    suggestions,
    highlighted,
    onHighlight,
    onSelectCommand,
    onSelectSuggestion,
}: {
    commands: BotCommand[];
    suggestions: PaletteSuggestion[];
    highlighted: number | null;
    onHighlight: (index: number | null) => void;
    onSelectCommand: (command: BotCommand) => void;
    onSelectSuggestion: (suggestion: PaletteSuggestion) => void;
}): React.ReactElement {
    const highlightedRow = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (highlighted !== null) highlightedRow.current?.scrollIntoView({ block: "nearest" });
    }, [highlighted]);

    const rowProps = (
        index: number,
        onClick: () => void,
    ): React.HTMLAttributes<HTMLDivElement> & {
        ref?: React.Ref<HTMLDivElement>;
    } => ({
        className: `mj_SlashPalette_row${highlighted === index ? " mj_SlashPalette_row_highlighted" : ""}`,
        id: slashRowId(index),
        ref: highlighted === index ? highlightedRow : undefined,
        role: "option",
        "aria-selected": highlighted === index,
        onMouseEnter: () => onHighlight(index),
        onMouseDown: (event) => event.preventDefault(),
        onClick,
    });

    return (
        <div className="mj_SlashPalette" id={SLASH_LISTBOX_ID} role="listbox" aria-label="Suggestions">
            {suggestions.length > 0
                ? suggestions.map((suggestion, index) =>
                      suggestion.kind === "argument" ? (
                          <div
                              key={`arg:${suggestion.argument.value}`}
                              {...rowProps(index, () => onSelectSuggestion(suggestion))}
                          >
                              <span className="mj_SlashPalette_trigger">
                                  {suggestion.argument.label ?? suggestion.argument.value}
                              </span>
                              {suggestion.argument.summary && (
                                  <span className="mj_SlashPalette_summary">{suggestion.argument.summary}</span>
                              )}
                          </div>
                      ) : (
                          <div
                              key={`dir:${suggestion.path}-${index}`}
                              {...rowProps(index, () => onSelectSuggestion(suggestion))}
                          >
                              <span className="mj_SlashPalette_trigger">{suggestion.path}</span>
                          </div>
                      ),
                  )
                : commands.map((command, index) => (
                      <SlashPaletteRow
                          key={command.trigger}
                          command={command}
                          {...rowProps(index, () => onSelectCommand(command))}
                      />
                  ))}
        </div>
    );
}
