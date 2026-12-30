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
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from "@/lib/icons";
import { useState } from "react";
import { STUDIO_MODULES } from "@/lib/studio-catalog";

const moduleDetails = {
  manuscript: {
    purpose: "Analyze a manuscript you already have.",
    icon: FileSearch,
    actions: [
      ["Upload manuscript", "Prepare the file for review."],
      ["Analyze sample", "Review one chapter or excerpt."],
      ["View report", "Structure, repetition, and fixes."],
    ],
  },
  fiction: {
    purpose: "Characters, plot, and continuity in one place.",
    icon: BookOpenText,
    actions: [
      ["Create story bible", "World, rules, and themes."],
      ["Build characters", "Goals, wounds, and arcs."],
      ["Start plot board", "Beats and scenes in order."],
    ],
  },
  adaptation: {
    purpose: "Turn a book into screen-ready material.",
    icon: Clapperboard,
    actions: [
      ["Create logline", "One pitch-ready line."],
      ["Build beat sheet", "Visual beats and turning points."],
      ["Generate treatment", "Tone, structure, and direction."],
    ],
  },
  cover: {
    purpose: "A cover brief that fits your genre.",
    icon: ImageIcon,
    actions: [
      ["Create cover brief", "Look, type, and palette."],
      ["Preview cover", "Full size and thumbnail."],
      ["Upload cover", "Quality checks, then publishing."],
    ],
  },
  author_success_hub: {
    purpose: "Position, launch, and sell your book.",
    icon: TrendingUp,
    actions: [["Open Author Success Hub", "Your book-to-market plan."], ["Preview marketability", "Launch signals and priorities."], ["Build launch assets", "Reviews, channels, 90 days."]],
  },
  publishing: {
    purpose: "Files, metadata, and copy, ready to publish.",
    icon: PackageCheck,
    actions: [
      ["Check readiness", "Quality, cover, metadata, files."],
      ["Generate metadata", "Title, categories, keywords."],
      ["Export package", "PDF, DOCX, and launch assets."],
    ],
  },
} as const;

type ModuleId = keyof typeof moduleDetails;

export function StudioDirectory({ onOpenAuthorSuccess }: { onOpenAuthorSuccess?: () => void }) {
  const [selectedModule, setSelectedModule] = useState<ModuleId | null>(null);
  const [selectedAction, setSelectedAction] = useState<string | null>(null);
  const selectedStudio = selectedModule ? STUDIO_MODULES.find((item) => item.id === selectedModule) : null;
  const details = selectedModule ? moduleDetails[selectedModule] : null;

  const openModule = (id: string) => {
    if (id === "author_success_hub" && onOpenAuthorSuccess) { onOpenAuthorSuccess(); return; }
    setSelectedModule(id as ModuleId);
    setSelectedAction(null);
  };

  const closeModule = () => {
    setSelectedModule(null);
    setSelectedAction(null);
  };

  return (
    <section className="studio-directory studio-dark-surface" id="specialized-studios" aria-label="Specialized publishing studios">
      <div className="page-shell">
        {selectedStudio && details ? (
          <div className="module-workspace" aria-live="polite">
            <button className="module-back-button" type="button" onClick={closeModule}>
              <ArrowLeft size={15} /> Back to studios
            </button>
            <div className="module-workspace-hero">
              <span className="module-workspace-icon"><details.icon size={28} /></span>
              <div>
                <p className="eyebrow"><Sparkles size={13} /> {selectedStudio.eyebrow}</p>
                <h2 className="studio-dark-heading">{selectedStudio.title}</h2>
                <p className="studio-dark-body">{details.purpose}</p>
              </div>
              <span className="module-status"><i /> Workspace ready</span>
            </div>

            <div className="module-workspace-grid">
              <div className="module-action-list studio-contrast-panel">
                <p className="module-kicker">Choose a starting action</p>
                {details.actions.map(([label, description], index) => (
                  <button
                    className={selectedAction === label ? "active" : ""}
                    type="button"
                    onClick={() => setSelectedAction(label)}
                    key={label}
                    aria-pressed={selectedAction === label}
                  >
                    <span>0{index + 1}</span>
                    <span><strong>{label}</strong><small>{description}</small></span>
                    <ArrowUpRight size={16} />
                  </button>
                ))}
              </div>

              <aside className="module-activity-panel studio-contrast-panel">
                <p className="module-kicker">Active workspace</p>
                {selectedAction ? (
                  <>
                    <span className="activity-mark"><CheckCircle2 size={22} /></span>
                    <h3 className="studio-readable-card-title">{selectedAction}</h3>
                    <p>{details.actions.find(([label]) => label === selectedAction)?.[1]}</p>
                    <div className="module-placeholder-note locked-feature-card">
                      <ShieldCheck size={17} />
                      <span><strong>Coming in the next release</strong><small>Your studio record stays intact.</small></span>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="activity-mark"><details.icon size={22} /></span>
                    <h3 className="studio-readable-card-title">Your {selectedStudio.title} desk</h3>
                    <p>Pick an action to begin.</p>
                    <ul>{selectedStudio.outputs.map((output) => <li key={output}><CheckCircle2 size={13} /> {output}</li>)}</ul>
                  </>
                )}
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
