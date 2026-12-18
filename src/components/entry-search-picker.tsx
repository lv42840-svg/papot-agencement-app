"use client";

import { useEffect, useId, useState } from "react";
import { searchEntryOptions, type EntryLinkOption } from "@/lib/entries/link-options";

export function EntrySearchPicker({
  label,
  value,
  options,
  placeholder,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: EntryLinkOption[];
  placeholder: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const selected = options.find((option) => option.id === value);
  const allMatches = searchEntryOptions(options, query);
  const matches = allMatches.slice(0, 40);
  const expanded = open && !disabled;

  useEffect(() => {
    if (expanded && active >= 0)
      document.getElementById(id + "-" + active)?.scrollIntoView?.({ block: "nearest" });
  }, [active, expanded, id]);

  function close() {
    setOpen(false);
    setQuery("");
    setActive(-1);
  }

  function choose(id: string) {
    onChange(id);
    close();
  }

  return (
    <div className="entrySearchPicker">
      <label htmlFor={id}>{label}</label>
      <div className="entrySearchInput">
        <input
          id={id}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? id + "-options" : undefined}
          aria-activedescendant={expanded && active >= 0 ? id + "-" + active : undefined}
          autoComplete="off"
          value={open ? query : (selected?.label ?? "")}
          placeholder={placeholder}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={close}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              if (expanded) event.preventDefault();
              close();
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              if (matches.length)
                setActive((index) =>
                  event.key === "ArrowDown"
                    ? (index + 1) % matches.length
                    : index <= 0
                      ? matches.length - 1
                      : index - 1,
                );
            } else if (event.key === "Enter" && expanded) {
              event.preventDefault();
              if (active >= 0 && matches[active]) choose(matches[active].id);
              else if (allMatches.length === 1) choose(matches[0].id);
            }
          }}
        />
        {value ? (
          <button
            type="button"
            disabled={disabled}
            aria-label={`Effacer : ${label}`}
            onClick={() => choose("")}
          >
            ×
          </button>
        ) : null}
      </div>
      {expanded ? (
        <div className="entrySearchResults">
          <ul role="listbox" aria-label={label} id={id + "-options"}>
            {matches.map((option, index) => (
              <li
                key={option.id}
                id={id + "-" + index}
                role="option"
                aria-selected={value === option.id}
                className={index === active ? "isActive" : undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(option.id)}
              >
                {option.label}
              </li>
            ))}
          </ul>
          {!matches.length ? <small role="status">Aucun résultat.</small> : null}
          {allMatches.length > matches.length ? <small>Précise ta recherche.</small> : null}
        </div>
      ) : null}
      <style jsx>{`
        .entrySearchPicker {
          min-width: 0;
          display: grid;
          gap: 0.35rem;
        }
        .entrySearchPicker > label {
          font-weight: 600;
        }
        .entrySearchInput {
          display: flex;
          gap: 0.35rem;
        }
        .entrySearchInput > input {
          flex: 1;
          min-width: 0;
          width: 100%;
          min-height: 44px;
          padding: 0.5rem 0.65rem;
          font-size: 16px;
        }
        .entrySearchInput > button {
          padding: 0.3rem 0.6rem;
        }
        .entrySearchResults {
          background: white;
          color: #17212b;
          border: 1px solid #cbd5e1;
          border-radius: 0.4rem;
          overflow: hidden;
        }
        ul {
          list-style: none;
          padding: 0;
          margin: 0;
          max-height: 15rem;
          overflow: auto;
        }
        li {
          padding: 0.65rem 0.75rem;
          cursor: pointer;
          overflow-wrap: anywhere;
        }
        li:hover,
        li.isActive,
        li[aria-selected="true"] {
          background: #e6eef7;
        }
        small {
          display: block;
          padding: 0.45rem 0.75rem;
        }
      `}</style>
    </div>
  );
}
