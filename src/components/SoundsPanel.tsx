import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Copy, CornerDownLeft, Play, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hint } from "@/components/ui/tooltip";
import { reportUsage } from "@/lib/usage";
import { cn } from "@/lib/utils";
import { previewSound, stopPreview } from "../strudel/preview";
import { getPackStatus, registerSamplePacks, subscribeToPackStatus } from "../strudel/samples";
import { filterSounds, soundExpression, useSounds, type Sound, type SoundCode, type SoundKind } from "../strudel/sounds";

interface SoundsPanelProps {
  /** Whether this is the sidebar view on show */
  active: boolean;
  /** Puts a sound into the code at the cursor, with the number of its variation */
  onInsert: (sound: SoundCode, n: number) => void;
  onOpenSettings: () => void;
}

const FILTERS: { kind: SoundKind | "all"; label: string }[] = [
  { kind: "all", label: "All" },
  { kind: "machine", label: "Drum machines" },
  { kind: "sample", label: "Samples" },
  { kind: "synth", label: "Synths" },
  { kind: "folder", label: "Your folders" },
];

/** Every row, heading or sound, has this height in pixels, so that where one is can be worked out */
const ROW_HEIGHT = 26;
/** Rows drawn above and below what is in view */
const SPARE_ROWS = 8;

const COLLAPSED_KEY = "strudel-desktop.collapsedSoundGroups";

function loadCollapsed(): Set<string> {
  try {
    const stored = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored : []);
  } catch {
    return new Set();
  }
}

/** Tells groups apart, since a folder can have the name of a pack */
const groupKey = (sound: Sound) => `${sound.kind}:${sound.group}`;

interface Heading {
  heading: string;
  key: string;
  open: boolean;
  count: number;
}
type Row = Heading | { sound: Sound; index: number };

/** The sounds with a heading above each group, and only the heading of a collapsed one */
function toRows(sounds: Sound[], collapsed: Set<string>): { rows: Row[]; listed: Sound[] } {
  const rows: Row[] = [];
  const listed: Sound[] = [];
  let heading: Heading | null = null;
  for (const sound of sounds) {
    const key = groupKey(sound);
    if (!heading || heading.key !== key) {
      heading = { heading: sound.group, key, open: !collapsed.has(key), count: 0 };
      rows.push(heading);
    }
    heading.count++;
    if (!heading.open) continue;
    rows.push({ sound, index: listed.length });
    listed.push(sound);
  }
  return { rows, listed };
}

// The sounds view of the sidebar: everything that can be played with s("..."),
// to search, hear and put into the code. Only the rows in view are drawn, since
// there are around a thousand.
export function SoundsPanel({ active, onInsert, onOpenSettings }: SoundsPanelProps) {
  const sounds = useSounds(active);
  const packs = useSyncExternalStore(subscribeToPackStatus, getPackStatus);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<SoundKind | "all">("all");
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  /** Groups collapsed in the results of this search. Each search starts with all of them open, so no match is hidden. */
  const [collapsedResults, setCollapsedResults] = useState(new Set<string>());
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  /** The variation chosen of the selected sound, counted from 0 as in the code */
  const [variation, setVariation] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(600);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const wasActive = useRef(active);
  const previewCount = useRef(0);
  const id = useId();

  const matches = useMemo(() => filterSounds(sounds, kind, query), [sounds, kind, query]);
  const searching = query.trim() !== "";
  const collapsedNow = searching ? collapsedResults : collapsed;
  const { rows, listed } = useMemo(() => toRows(matches, collapsedNow), [matches, collapsedNow]);
  /** Where the selected sound is in the list, or -1 if its group is collapsed */
  const selectedIndex = listed.findIndex((sound) => sound.key === selectedKey);
  const selected = matches.find((sound) => sound.key === selectedKey);
  // A sound can be replaced by one with fewer files while it is selected
  const n = selected ? Math.min(variation, selected.variations - 1) : 0;

  useEffect(() => {
    // Not when the app starts on this view, as typing should go to the editor then
    if (active && !wasActive.current) searchRef.current?.focus();
    if (!active) stopPreview();
    wasActive.current = active;
  }, [active]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => list.clientHeight && setHeight(list.clientHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const scrollTo = (top: number) => {
    if (listRef.current) listRef.current.scrollTop = top;
    setScrollTop(top);
  };
  const search = (next: string) => {
    // Enter should play the best match, not what was selected before typing
    if (next.trim()) setSelectedKey(null);
    setQuery(next);
    setCollapsedResults(new Set());
    scrollTo(0);
  };
  const toggleGroup = (key: string) => {
    const next = new Set(collapsedNow);
    if (!next.delete(key)) next.add(key);
    if (searching) return setCollapsedResults(next);
    setCollapsed(next);
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
  };

  const select = (sound: Sound, nextVariation = 0) => {
    setSelectedKey(sound.key);
    setVariation(nextVariation);
    setError(null);
    setCopied(false);
  };
  const preview = async (sound: Sound, nextVariation: number) => {
    const count = ++previewCount.current;
    setError(null);
    // Most sounds start at once, and the button should not flicker for those
    const slow = setTimeout(() => count === previewCount.current && setLoading(true), 250);
    let problem: string | null = null;
    try {
      await previewSound(sound.key, nextVariation);
      void reportUsage("sound_previewed");
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    }
    clearTimeout(slow);
    if (count !== previewCount.current) return;
    setLoading(false);
    setError(problem);
  };

  /** Selects the sound at a place in the list and brings it into view */
  const goTo = (index: number) => {
    const target = Math.max(0, Math.min(listed.length - 1, index));
    const sound = listed[target];
    if (!sound) return;
    if (sound.key !== selectedKey) select(sound);
    const row = rows.findIndex((entry) => "sound" in entry && entry.index === target);
    // The heading comes along when the first sound under it is selected
    const top = (row - ("heading" in rows[row - 1] ? 1 : 0)) * ROW_HEIGHT;
    const bottom = (row + 1) * ROW_HEIGHT;
    const visible = listRef.current?.clientHeight || height;
    if (top < scrollTop) scrollTo(top);
    else if (bottom > scrollTop + visible) scrollTo(bottom - visible);
  };
  const step = (by: number) => {
    if (!selected || selected.variations < 2) return;
    const next = (n + by + selected.variations) % selected.variations;
    select(selected, next);
    preview(selected, next);
  };
  const insert = () => selected && onInsert(selected, n);
  const copy = () => {
    if (!selected) return;
    navigator.clipboard.writeText(soundExpression(selected, n)).then(
      () => setCopied(true),
      () => setError("Could not copy to the clipboard.")
    );
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
    const inSearch = event.target === searchRef.current;
    const page = Math.max(1, Math.floor(height / ROW_HEIGHT) - 1);
    const actions: Record<string, (() => void) | undefined> = {
      ArrowDown: () => goTo(selectedIndex + 1),
      ArrowUp: () => goTo(selectedIndex < 0 ? 0 : selectedIndex - 1),
      PageDown: () => goTo(selectedIndex + page),
      PageUp: () => goTo(selectedIndex - page),
      // These move the cursor while it is in the search box
      Home: inSearch ? undefined : () => goTo(0),
      End: inSearch ? undefined : () => goTo(listed.length - 1),
      ArrowLeft: inSearch ? undefined : () => step(-1),
      ArrowRight: inSearch ? undefined : () => step(1),
      Enter: () => {
        if (event.shiftKey) return insert();
        // Straight from typing, the first match is the one that is meant
        const sound = selected ?? listed[0];
        if (!sound) return;
        if (!selected) goTo(0);
        preview(sound, selected ? n : 0);
      },
      Escape: () => {
        search("");
        searchRef.current?.focus();
      },
    };
    const action = actions[event.key];
    if (!action) return;
    action();
    event.preventDefault();
  };

  const firstRow = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - SPARE_ROWS);
  const drawn = rows.slice(firstRow, Math.ceil((scrollTop + height) / ROW_HEIGHT) + SPARE_ROWS);
  const optionId = (index: number) => `${id}-${index}`;
  // Scrolled away from, the selected row is not drawn and cannot be pointed at
  const activeOption = drawn.some((row) => "sound" in row && row.index === selectedIndex) ? optionId(selectedIndex) : undefined;

  return (
    <div data-pane="sounds" className="flex min-h-0 flex-1 flex-col" hidden={!active}>
      <div className="flex shrink-0 flex-col gap-2 px-2 pt-2 pb-1.5" onKeyDown={onKeyDown}>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-faint" />
          <Input
            ref={searchRef}
            className="h-7 rounded-sm px-7 text-xs shadow-none md:text-xs"
            role="combobox"
            aria-label="Search sounds"
            aria-expanded
            aria-autocomplete="list"
            aria-controls={`${id}-list`}
            aria-activedescendant={activeOption}
            placeholder="Search sounds"
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(event) => search(event.target.value)}
          />
          {query && (
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-0.5 right-0.5"
              aria-label="Clear search"
              onClick={() => {
                search("");
                searchRef.current?.focus();
              }}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-0.5 px-2 pb-1.5" role="group" aria-label="Kind of sound">
        {FILTERS.map((filter) => (
          <Button
            key={filter.kind}
            variant="ghost"
            className={cn(
              "h-6 px-2 font-normal afterhours:rounded-full",
              filter.kind === kind && "bg-highlight-surface text-highlight hover:bg-highlight-surface hover:text-highlight"
            )}
            aria-pressed={filter.kind === kind}
            onClick={() => {
              setKind(filter.kind);
              scrollTo(0);
            }}
          >
            {filter.label}
          </Button>
        ))}
      </div>

      {packs.failed.length > 0 && (
        <div className="shrink-0 border-t border-hairline px-3 py-2 text-xs leading-normal text-muted-foreground" role="status">
          <p>
            Some sounds are missing, because these packs could not be loaded:{" "}
            {packs.failed.map(({ title }) => title).join(", ")}. You may be offline.
          </p>
          <Button className="mt-1.5" disabled={packs.loading} onClick={() => registerSamplePacks(packs.failed)}>
            {packs.loading ? "Trying..." : "Try Again"}
          </Button>
        </div>
      )}

      <div
        ref={listRef}
        id={`${id}-list`}
        className="relative min-h-0 flex-1 overflow-y-auto border-t border-hairline outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset"
        role="listbox"
        aria-label="Sounds"
        aria-activedescendant={activeOption}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        <div className="relative" role="presentation" style={{ height: rows.length * ROW_HEIGHT }}>
          {drawn.map((row, offset) => {
            const style = { top: (firstRow + offset) * ROW_HEIGHT, height: ROW_HEIGHT };
            if ("heading" in row) {
              const Chevron = row.open ? ChevronDown : ChevronRight;
              return (
                <button
                  key={`heading-${row.key}`}
                  className="group absolute inset-x-0 flex items-center gap-1.5 border-b border-hairline bg-secondary px-2 text-left text-xs font-semibold text-foreground select-none focus-visible:-outline-offset-2"
                  aria-expanded={row.open}
                  style={style}
                  // Leaves the focus in the search box or the list, for the arrow keys
                  onMouseDown={(event) => event.preventDefault()}
                  // The list would take these as playing the selected sound
                  onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && event.stopPropagation()}
                  onClick={() => toggleGroup(row.key)}
                >
                  <Chevron className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
                  <span className="truncate">{row.heading}</span>
                  <span className="ml-auto shrink-0 font-normal text-muted-foreground">{row.count}</span>
                </button>
              );
            }
            const { sound, index } = row;
            const names = [sound.name, ...sound.aliases].join(", ");
            return (
              <div
                key={sound.key}
                id={optionId(index)}
                className={cn(
                  "absolute inset-x-0 flex cursor-default items-center gap-2 pr-2 pl-7 text-xs select-none",
                  sound === selected
                    ? "bg-highlight-surface text-highlight"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
                role="option"
                aria-selected={sound === selected}
                aria-label={sound.hint ? `${sound.name}, ${sound.hint}` : sound.name}
                aria-setsize={listed.length}
                aria-posinset={index + 1}
                style={style}
                title={names}
                onClick={() => {
                  const same = sound === selected;
                  if (!same) select(sound);
                  preview(sound, same ? n : 0);
                }}
              >
                <span className="truncate font-mono">{sound.label}</span>
                {sound.hint && <span className="truncate text-faint">{sound.hint}</span>}
                {sound.variations > 1 && <span className="ml-auto shrink-0 text-faint">{sound.variations}</span>}
              </div>
            );
          })}
        </div>
        {matches.length === 0 && (
          <div className="flex flex-col items-start gap-3 px-3 py-2 text-xs leading-normal text-muted-foreground">
            {packs.loading ? (
              <p>Loading sounds...</p>
            ) : kind === "folder" && !query.trim() ? (
              <>
                <p>You have not added any sample folders yet, or they have no sounds in them.</p>
                <Button onClick={onOpenSettings}>Open Settings...</Button>
              </>
            ) : query.trim() ? (
              <>
                <p className="wrap-anywhere">No sounds match "{query.trim()}".</p>
                {kind !== "all" && <Button onClick={() => setKind("all")}>Search All Sounds</Button>}
              </>
            ) : (
              <p>There are no sounds here.</p>
            )}
          </div>
        )}
      </div>

      {selected && (
        <div className="shrink-0 border-t border-hairline px-3 py-2" role="region" aria-label="Selected sound">
          <div className="flex h-6 items-center gap-1">
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground" title={selected.name}>
              {selected.name}
            </span>
            {selected.variations > 1 && (
              <div className="-mr-1 flex shrink-0 items-center" role="group" aria-label="Variation">
                <Hint label="Previous variation" shortcut="Left">
                  <Button variant="ghost" size="icon" aria-label="Previous variation" onClick={() => step(-1)}>
                    <ChevronLeft />
                  </Button>
                </Hint>
                <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
                  {n + 1} of {selected.variations}
                </span>
                <Hint label="Next variation" shortcut="Right">
                  <Button variant="ghost" size="icon" aria-label="Next variation" onClick={() => step(1)}>
                    <ChevronRight />
                  </Button>
                </Hint>
              </div>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Hint label="Play this sound" shortcut="Enter">
              <Button className="px-2" onClick={() => preview(selected, n)}>
                <Play className="size-3.5" />
                {loading ? "Loading" : "Play"}
              </Button>
            </Hint>
            <Hint label="Put it in the code at the cursor" shortcut="Shift+Enter">
              <Button className="px-2" onClick={insert}>
                <CornerDownLeft className="size-3.5" />
                Insert
              </Button>
            </Hint>
            <Hint label="Copy the code for it">
              <Button className="px-2" onClick={copy}>
                <Copy className="size-3.5" />
                <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
              </Button>
            </Hint>
          </div>
          {error && (
            <p className="mt-1.5 text-xs leading-normal text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
