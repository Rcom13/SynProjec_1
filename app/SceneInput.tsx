"use client";

import { useState, type KeyboardEvent, type RefObject } from "react";
import { activeImageReference } from "./scene-references";

type PickerImage = { number: number; name: string; data: string };

export default function SceneInput({
  value,
  onChange,
  field,
  enabled,
  images,
  placeholder,
  id = "idea",
  hintId = "scene-reference-hint",
  pickerLabel = "引用当前镜头的图片",
  maxLength = 800,
  rows,
}: {
  value: string;
  onChange: (value: string) => void;
  field: RefObject<HTMLTextAreaElement | null>;
  enabled: boolean;
  images: PickerImage[];
  placeholder: string;
  id?: string;
  hintId?: string;
  pickerLabel?: string;
  maxLength?: number;
  rows?: number;
}) {
  const [query, setQuery] =
    useState<ReturnType<typeof activeImageReference>>(null);
  const [highlight, setHighlight] = useState(0);
  const visible = enabled && query !== null;
  const matches = visible
    ? images.filter(({ number }) => String(number).startsWith(query.digits))
    : [];
  const selected = matches[highlight] ?? matches[0];

  function updatePicker(input: HTMLTextAreaElement) {
    setQuery(
      enabled && input.selectionStart === input.selectionEnd
        ? activeImageReference(input.value, input.selectionStart)
        : null,
    );
    setHighlight(0);
  }

  function insert(number: number) {
    if (!query) return;
    const after = value.slice(query.end);
    const token = `@图片${number}${/^[\s、，。！？：；,.!?:;）)]/.test(after) ? "" : " "}`;
    const next = value.slice(0, query.start) + token + after;
    if (next.length > maxLength) return;
    onChange(next);
    setQuery(null);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(
        query.start + token.length,
        query.start + token.length,
      );
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!visible || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setQuery(null);
    } else if (
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      matches.length
    ) {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setHighlight(
        (index) => (index + delta + matches.length) % matches.length,
      );
    } else if (event.key === "Enter" && selected && !event.shiftKey) {
      event.preventDefault();
      insert(selected.number);
    }
  }

  return (
    <div className="scene-input">
      <textarea
        id={id}
        ref={field}
        value={value}
        maxLength={maxLength}
        rows={rows}
        placeholder={placeholder}
        required
        onChange={(event) => {
          onChange(event.target.value);
          updatePicker(event.target);
        }}
        onClick={(event) => updatePicker(event.currentTarget)}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => {
          if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
            updatePicker(event.currentTarget);
        }}
        onBlur={() => setQuery(null)}
        aria-autocomplete={enabled ? "list" : undefined}
        aria-controls={
          visible && matches.length ? `${id}-reference-options` : undefined
        }
        aria-activedescendant={
          selected ? `${id}-reference-${selected.number}` : undefined
        }
        aria-describedby={enabled ? hintId : undefined}
      />
      {visible && (
        <div className="scene-image-picker">
          {matches.length ? (
            <div
              id={`${id}-reference-options`}
              role="listbox"
              aria-label={pickerLabel}
            >
              {matches.map((image) => (
                <button
                  key={image.number}
                  type="button"
                  tabIndex={-1}
                  role="option"
                  id={`${id}-reference-${image.number}`}
                  aria-selected={selected?.number === image.number}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insert(image.number)}
                >
                  <img src={image.data} alt="" />
                  <span>
                    <strong>图片{image.number}</strong>
                    <small>{image.name}</small>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p role="status">
              {images.length
                ? "没有匹配的图片编号。"
                : "添加参考图片后，可在这里选择。"}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
