import { Command, CornerDownLeft } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { filterPaletteActions, type PaletteAction } from "@/lib/studio-v2";

interface Props {
  open: boolean;
  actions: PaletteAction[];
  onClose: () => void;
  onRun: (action: PaletteAction) => void;
}

/** Cmd+K / Ctrl+K command palette for the studio. Fuzzy filter over the
    action registry, arrow keys and Enter to run, Esc to close. */
export function CommandPalette({ open, actions, onClose, onRun }: Props) {
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const results = useMemo(() => filterPaletteActions(actions, query), [actions, query]);

  /* Reset for each opening during render (the React docs pattern for
     adjusting state when a prop changes), not in an effect. */
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setQuery(""); setHighlighted(0); }
  }

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open ]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${highlighted}"]`)?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);

  if (!open) return null;

  const runHighlighted = () => {
    const action = results[highlighted] || results[0];
    if (action) onRun(action);
  };

  return <div className="palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
      <div className="palette-input-row">
        <Command size={17} />
        <input ref={inputRef} value={query} onChange={(event) => { setQuery(event.target.value); setHighlighted(0); }} placeholder="Type a command or search chapters" aria-label="Search commands"
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") { event.preventDefault(); setHighlighted((value) => Math.min(value + 1, Math.max(0, results.length - 1))); }
            else if (event.key === "ArrowUp") { event.preventDefault(); setHighlighted((value) => Math.max(value - 1, 0)); }
            else if (event.key === "Enter") { event.preventDefault(); runHighlighted(); }
            else if (event.key === "Escape") { event.preventDefault(); onClose(); }
          }} />
        <kbd>esc</kbd>
      </div>
      <div className="palette-results" ref={listRef} role="listbox" aria-label="Commands">
        {results.length === 0 && <p className="palette-empty">No commands match &ldquo;{query}&rdquo;.</p>}
        {results.map((action, index) => <button key={action.id} type="button" role="option" aria-selected={index === highlighted} data-index={index}
          className={`palette-item${index === highlighted ? " highlighted" : ""}`}
          onMouseEnter={() => setHighlighted(index)}
          onClick={() => onRun(action)}>
          <span className="palette-item-label">{action.label}</span>
          <span className="palette-item-hint">{action.hint}</span>
        </button>)}
      </div>
      <footer className="palette-footer"><span><CornerDownLeft size={12} /> Enter to run</span><span>Arrow keys to move</span><span>Esc to close</span></footer>
    </section>
  </div>;
}
