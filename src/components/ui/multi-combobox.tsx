"use client";

// Multi-select version of `Combobox` (same look: popover with a search box,
// clear "X" on the right). Picking an option ticks it and keeps the list
// open; the field shows the picked options as small chips.
import * as React from "react";
import { ChevronDownIcon, XIcon, PlusIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import type { ComboboxOption } from "@/components/ui/combobox";

export interface MultiComboboxProps {
  values: string[];
  onChange: (values: string[]) => void;
  options: ComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  className?: string;
  disabled?: boolean;
  /** Most options that can be picked; the rest are greyed out once reached. */
  max?: number;
  /** Show the clear "X" while something is picked. Default true. */
  allowClear?: boolean;
  /**
   * Adds a create row (e.g. "Custom days"). The typed text goes to `onCreate`, which
   * returns the value to add (it is ticked at once) or null to refuse it.
   */
  onCreate?: (text: string) => string | null;
  createRowLabel?: string;
  /** Heading above the input shown after picking the create row. */
  createTitle?: string;
  createInputPlaceholder?: string;
  id?: string;
  "data-testid"?: string;
}

export function MultiCombobox({
  values,
  onChange,
  options,
  placeholder = "Select...",
  searchPlaceholder = "Search...",
  emptyText = "No results found.",
  className,
  disabled,
  max,
  allowClear = true,
  onCreate,
  createRowLabel = "Other — add a new one",
  createTitle = "Add a new one",
  createInputPlaceholder = "Type a value...",
  id,
  "data-testid": testId,
}: MultiComboboxProps) {
  const [open, setOpen] = React.useState(false);
  const [creatingNew, setCreatingNew] = React.useState(false);
  const [newValue, setNewValue] = React.useState("");
  const searchRef = React.useRef<HTMLInputElement>(null);

  const selected = values.map((v) => options.find((o) => o.value === v) ?? { value: v, label: v });
  const full = max !== undefined && values.length >= max;

  React.useEffect(() => {
    if (open) { setCreatingNew(false); setNewValue(""); }
  }, [open]);

  // Same two-frame delay as Combobox: mounting the list before the popover
  // is positioned makes the browser scroll the page to the top.
  const [listReady, setListReady] = React.useState(false);
  React.useEffect(() => {
    if (!open) { setListReady(false); return; }
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setListReady(true)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [open]);
  React.useEffect(() => {
    if (open && listReady && !creatingNew) searchRef.current?.focus({ preventScroll: true });
  }, [open, listReady, creatingNew]);

  const toggle = (v: string) => {
    if (values.includes(v)) onChange(values.filter((x) => x !== v));
    else if (!full) onChange([...values, v]);
  };

  const confirmCreate = () => {
    if (!onCreate || !newValue.trim()) return;
    const v = onCreate(newValue.trim());
    if (v === null) return;
    if (!values.includes(v) && !full) onChange([...values, v]);
    setCreatingNew(false);
    setNewValue("");
  };

  return (
    <div className={cn("relative", className)} data-testid={testId}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          id={id}
          disabled={disabled}
          className={cn(
            "flex min-h-9 w-full items-center gap-2 rounded-lg border bg-background px-2 py-1 text-left text-sm text-foreground outline-none transition-colors",
            "hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50",
            allowClear && selected.length ? "pr-14" : "pr-8",
          )}
        >
          {selected.length ? (
            <span className="flex min-w-0 flex-1 flex-wrap gap-1">
              {selected.map((o) => (
                <span key={o.value} className="max-w-full truncate rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                  {o.label}
                </span>
              ))}
            </span>
          ) : (
            <span className="flex-1 truncate px-1 text-muted-foreground">{placeholder}</span>
          )}
        </PopoverTrigger>

        <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 shrink-0 text-muted-foreground opacity-50" />

        {allowClear && selected.length > 0 && !disabled && (
          <button
            type="button"
            aria-label="Clear selection"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onChange([]); }}
            className="absolute right-8 top-1/2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground outline-none hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        )}

        <PopoverContent align="start" initialFocus={false} className="w-(--anchor-width) min-w-56 p-0">
          {creatingNew ? (
            <div className="p-3">
              <p className="mb-2 text-xs font-medium text-foreground">{createTitle}</p>
              <div className="flex gap-1.5">
                <Input
                  ref={(el) => el?.focus({ preventScroll: true })}
                  value={newValue}
                  onChange={(e) => setNewValue(e.target.value)}
                  placeholder={createInputPlaceholder}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") confirmCreate();
                    if (e.key === "Escape") setCreatingNew(false);
                  }}
                />
                <Button type="button" size="sm" onClick={confirmCreate} disabled={!newValue.trim()}>Add</Button>
              </div>
              <button type="button" onClick={() => setCreatingNew(false)}
                className="mt-2 text-xs text-muted-foreground outline-none hover:text-foreground">
                ← Back to list
              </button>
            </div>
          ) : !listReady ? (
            <div className="h-24" aria-hidden />
          ) : (
            <Command>
              <CommandInput ref={searchRef} placeholder={searchPlaceholder} />
              <CommandList>
                <CommandEmpty>{emptyText}</CommandEmpty>
                <CommandGroup>
                  {options.map((opt) => {
                    const checked = values.includes(opt.value);
                    return (
                      <CommandItem
                        key={opt.value}
                        value={opt.label}
                        disabled={opt.disabled || (!checked && full)}
                        data-checked={checked}
                        onSelect={() => toggle(opt.value)}
                      >
                        {opt.icon}
                        <span className="truncate">{opt.label}</span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
                {onCreate && !full && (
                  <CommandGroup forceMount>
                    <CommandItem forceMount value={`__create__${createRowLabel}`} onSelect={() => setCreatingNew(true)} className="text-muted-foreground">
                      <PlusIcon className="size-4" />
                      <span>{createRowLabel}</span>
                    </CommandItem>
                  </CommandGroup>
                )}
              </CommandList>
              {max !== undefined && (
                <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">{values.length} of {max} picked</p>
              )}
            </Command>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
