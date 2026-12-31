"use client";

import {
  ArrowLeft,
  ArrowUpRight,
  BookOpenText,
  CheckCircle2,
  Clapperboard,
  FileSearch,
  ImageIcon,
  PackageCheck,
  Sparkles,
  TrendingUp,
} from "@/lib/icons";
import { useState } from "react";
import { STUDIO_MODULES } from "@/lib/studio-catalog";
import type { CreationPathId } from "@/lib/types";

// Every action on a desk either opens a real surface that exists today
// or is not offered as an action at all. What a desk cannot do yet is
// written under the desk as a plain note. Nothing here claims a
// workspace is ready when its actions only end at a promise (audit
// item L3).
type DeskRoute = "chapters" | "export" | "publishing" | "upload" | "fictionPath" | "adaptationPath";

const moduleDetails = {
  manuscript: {
    purpose: "Analyze a manuscript you already have.",
    icon: FileSearch,
    actions: [
      { label: "Upload manuscript", description: "Bring a finished draft in for review.", route: "upload" },
      { label: "Review in Chapter Studio", description: "Quality and originality checks sit beside your chapters.", route: "chapters" },
    ] as Array<{ label: string; description: string; route: DeskRoute }>,
    note: "A separate manuscript review report is not built yet. Uploading a manuscript and the checks inside Chapter Studio are the working tools today.",
  },
  fiction: {
    purpose: "Characters, plot, and continuity in one place.",
    icon: BookOpenText,
    actions: [
      { label: "Start a fiction book", description: "A new fiction project with its own blueprint.", route: "fictionPath" },
      { label: "Open Chapter Studio", description: "Write and revise your chapters in the studio.", route: "chapters" },
    ] as Array<{ label: string; description: string; route: DeskRoute }>,
    note: "A story bible, character builder, and plot board are not built yet. Fiction books are written in the same Chapter Studio as every other book today.",
  },
  adaptation: {
    purpose: "Turn a book into screen-ready material.",
    icon: Clapperboard,
    actions: [
      { label: "Start a screen adaptation", description: "A new adaptation project, from logline to treatment.", route: "adaptationPath" },
    ] as Array<{ label: string; description: string; route: DeskRoute }>,
    note: "Logline, beat sheet, and treatment are built inside a screen adaptation project. There is no one-tap convert button for an existing book yet.",
  },
  cover: {
    purpose: "A cover brief that fits your genre.",
    icon: ImageIcon,
    actions: [
      { label: "Open Cover Studio", description: "Design, generate, or upload your cover.", route: "export" },
    ] as Array<{ label: string; description: string; route: DeskRoute }>,
    note: "Cover Studio opens inside the Export Center today. It is the same working studio the export flow uses.",
  },
  author_success_hub: {
    purpose: "Position, launch, and sell your book.",
    icon: TrendingUp,
    actions: [
      { label: "Open Author Success Hub", description: "Your book-to-market plan.", route: "publishing" },
    ] as Array<{ label: string; description: string; route: DeskRoute }>,
    note: "",
  },
  publishing: {
    purpose: "Files, metadata, and copy, ready to publish.",
    icon: PackageCheck,
    actions: [
      { label: "Check readiness and export", description: "Readiness checks, then PDF and DOCX files.", route: "export" },
      { label: "Open Publishing Center", description: "Positioning, launch plan, and market assets for your book.", route: "publishing" },
    ] as Array<{ label: string; description: string; route: DeskRoute }>,
    note: "",
  },
} as const;

type ModuleId = keyof typeof moduleDetails;

interface Props {
  onOpenAuthorSuccess?: () => void;
  onOpenChapters?: () => void;
  onOpenExport?: () => void;
  onCreatePath?: (path: CreationPathId) => void;
}

export function StudioDirectory({ onOpenAuthorSuccess, onOpenChapters, onOpenExport, onCreatePath }: Props) {
  const [selectedModule, setSelectedModule] = useState<ModuleId | null>(null);
  const selectedStudio = selectedModule ? STUDIO_MODULES.find((item) => item.id === selectedModule) : null;
  const details = selectedModule ? moduleDetails[selectedModule] : null;

  const openModule = (id: string) => {
    if (id === "author_success_hub" && onOpenAuthorSuccess) { onOpenAuthorSuccess(); return; }
    setSelectedModule(id as ModuleId);
  };

  const runRoute = (route: DeskRoute) => {
    if (route === "chapters" && onOpenChapters) { onOpenChapters(); return; }
    if (route === "export" && onOpenExport) { onOpenExport(); return; }
    if (route === "publishing" && onOpenAuthorSuccess) { onOpenAuthorSuccess(); return; }
    if (route === "upload" && onCreatePath) { onCreatePath("upload_manuscript"); return; }
    if (route === "fictionPath" && onCreatePath) { onCreatePath("fiction_book"); return; }
    if (route === "adaptationPath" && onCreatePath) { onCreatePath("screen_adaptation"); return; }
  };

  const routeAvailable = (route: DeskRoute) => {
    if (route === "chapters") return Boolean(onOpenChapters);
    if (route === "export") return Boolean(onOpenExport);
    if (route === "publishing") return Boolean(onOpenAuthorSuccess);
    return Boolean(onCreatePath);
  };

  return (
    <section className="studio-directory studio-dark-surface" id="specialized-studios" aria-label="Specialized publishing studios">
      <div className="page-shell">
        {selectedStudio && details ? (
          <div className="module-workspace" aria-live="polite">
            <button className="module-back-button" type="button" onClick={() => setSelectedModule(null)}>
              <ArrowLeft size={15} /> Back to studios
            </button>
            <div className="module-workspace-hero">
              <span className="module-workspace-icon"><details.icon size={28} /></span>
              <div>
                <p className="eyebrow"><Sparkles size={13} /> {selectedStudio.eyebrow}</p>
                <h2 className="studio-dark-heading">{selectedStudio.title}</h2>
                <p className="studio-dark-body">{details.purpose}</p>
              </div>
            </div>

            <div className="module-workspace-grid">
              <div className="module-action-list studio-contrast-panel">
                <p className="module-kicker">Choose a starting action</p>
                {details.actions.map(({ label, description, route }, index) => (
                  routeAvailable(route) ? (
                    <button type="button" onClick={() => runRoute(route)} key={label}>
                      <span>0{index + 1}</span>
                      <span><strong>{label}</strong><small>{description}</small></span>
                      <ArrowUpRight size={16} />
                    </button>
                  ) : (
                    <p className="module-action-unavailable" key={label}>
                      <span>0{index + 1}</span>
                      <span><strong>{label}</strong><small>Open a book first, then this action is available here.</small></span>
                    </p>
                  )
                ))}
              </div>

              <aside className="module-activity-panel studio-contrast-panel">
                <p className="module-kicker">On this desk</p>
                <span className="activity-mark"><details.icon size={22} /></span>
                <h3 className="studio-readable-card-title">Your {selectedStudio.title} desk</h3>
                <p>Pick an action to open the working surface.</p>
                <ul>{selectedStudio.outputs.map((output) => <li key={output}><CheckCircle2 size={13} /> {output}</li>)}</ul>
                {details.note && <p className="module-plain-note">{details.note}</p>}
              </aside>
            </div>
          </div>
        ) : (
          <>
            <div className="directory-heading">
              <div><p className="eyebrow">MORE STUDIOS</p><h2 className="studio-dark-heading" id="studio-directory-title">Specialized studios</h2></div>

            </div>
            <div className="studio-module-grid">
              {STUDIO_MODULES.map((item) => (
                <article key={item.id}>
                  <p className="eyebrow">{item.eyebrow}</p>
                  <h3 className="studio-readable-card-title">{item.title}</h3>
                  <p className="studio-readable-card-body">{item.description}</p>

                  <button type="button" onClick={() => openModule(item.id)} aria-label={`Explore ${item.title}`}>
                    <span className="studio-text-button-on-dark">Explore module</span> <ArrowUpRight size={14}/>
                  </button>
                </article>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
