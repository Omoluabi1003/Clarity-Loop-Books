import { ArrowRight, BriefcaseBusiness, Compass, Feather, Heart, Rainbow, UserRound } from "@/lib/icons";
import { templates } from "@/lib/templates";
import type { BookTemplate } from "@/lib/types";

const icons = { Compass, Heart, Feather, BriefcaseBusiness, UserRound, Rainbow };
export function TemplateSelector({ onSelect }: { onSelect: (template: BookTemplate) => void }) {
  return <section className="templates-section" id="templates">
    <div className="section-heading"><div><p className="eyebrow">TEMPLATES</p><h2>Start from a template</h2></div></div>
    <div className="template-grid">{templates.map((template) => { const Icon = icons[template.icon as keyof typeof icons] ?? Compass; return <button className="template-card" key={template.id} onClick={() => onSelect(template)}><span className="template-icon"><Icon size={22} /></span><span><small>{template.eyebrow}</small><strong>{template.name}</strong><p>{template.description}</p></span><span className="template-arrow"><ArrowRight size={18} /></span></button>; })}</div>
  </section>;
}
