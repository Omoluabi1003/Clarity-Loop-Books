import { BrandMark } from "@/components/BrandMark";
import {
  ArrowLeft,
  ArrowRight,
  BookOpenText,
  Check,
  CheckCircle2,
  Clapperboard,
  FileSearch,
  Lightbulb,
  PackageCheck,
  PenTool,
  Presentation,
  Sparkles,
  UploadCloud,
  X,
} from "@/lib/icons";
import { AnimatePresence, motion } from "framer-motion";
import { useMemo, useState } from "react";
import type { AIAssistanceLevel, BookForm, BookTemplate, ChapterSizePreference, ConfirmedCreativeIntent, CreationPathId, CreativeIntentReport, UploadedManuscript } from "@/lib/types";
import { ManuscriptIntakeError, manuscriptFormatLabel, readManuscriptFile } from "@/lib/manuscript-intake";
import { buildConfirmedCreativeIntent, diagnoseCreativeIntent } from "@/lib/creative-intent-diagnostic";
import { BOOK_TYPES } from "@/lib/studio-catalog";
import { BOOK_LANGUAGES } from "@/lib/book-language";
import { CREATION_PATH_CONFIG, type CreationFieldSection } from "@/lib/creation-paths";

const baseForm: BookForm = {
  projectType: "idea", sourceText: "", sourceUrl: "", language: "en", title: "", subtitle: "", authorName: "", authorBio: "", synopsis: "", authorEmail: "", authorWebsite: "", publisherCredit: "ETL GIS Consulting LLC", idea: "", genre: "Self-Help", targetAudience: "", tone: "Encouraging and clear", writingStyle: "Practical and story-led", chapterCount: 10, targetPageCount: 180, wordsPerPage: 275, chapterSizePreference: "auto", customChapterWords: 2500, aiAssistanceLevel: "guided", coverDirection: "",
};

const pathIcons = {
  lightbulb: Lightbulb,
  nonfiction: BookOpenText,
  fiction: PenTool,
  upload: FileSearch,
  screen: Clapperboard,
  publishing: PackageCheck,
  pitch: Presentation,
};

const titleFields = ["workingTitle", "title", "storyTitle", "projectTitle", "sourceTitle", "bookTitle"];
const authorFields = ["creatorName", "authorName"];

const fieldSectionDetails: { id: CreationFieldSection; label: string; description: string }[] = [
  { id: "identity", label: "Identity", description: "" },
  { id: "origin", label: "Origin", description: "" },
  { id: "creative_direction", label: "Creative direction", description: "" },
  { id: "audience_promise", label: "Audience promise", description: "" },
  { id: "output_goal", label: "Output goal", description: "" },
];

interface Props {
  initialTemplate?: BookTemplate | null;
  initialPath?: CreationPathId;
  onClose: () => void;
  onCreate: (form: BookForm) => Promise<void>;
}

function firstValue(data: Record<string, string>, keys: string[]) {
  return keys.map((key) => data[key]?.trim()).find(Boolean) || "";
}

export function NewBookWizard({ initialTemplate, initialPath = "start_from_idea", onClose, onCreate }: Props) {
  const path = CREATION_PATH_CONFIG[initialPath];
  const Icon = pathIcons[path.icon];
  const genreOptions = path.projectType === "fiction" ? BOOK_TYPES.fiction : path.projectType === "screenplay" || path.projectType === "movie_pitch_pack" ? BOOK_TYPES.special : BOOK_TYPES.nonfiction;
  const initialData = useMemo(() => {
    const data: Record<string, string> = {};
    if (initialTemplate) data.genre = initialTemplate.genre;
    return data;
  }, [initialTemplate]);
  const [step, setStep] = useState(1);
  const [direction, setDirection] = useState(1);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState<Record<string, string>>(initialData);
  const [manuscript, setManuscript] = useState<UploadedManuscript | null>(null);
  const [manuscriptError, setManuscriptError] = useState("");
  const [manuscriptReading, setManuscriptReading] = useState(false);
  const [identityForm, setIdentityForm] = useState<BookForm | null>(null);
  const [identityReport, setIdentityReport] = useState<CreativeIntentReport | null>(null);
  const [intentAdjustments, setIntentAdjustments] = useState<Partial<ConfirmedCreativeIntent>>({});
  const [form, setForm] = useState<BookForm>(() => ({
    ...baseForm,
    projectType: path.projectType,
    genre: initialTemplate?.genre || genreOptions[0],
    targetAudience: initialTemplate?.targetAudience || "",
    tone: initialTemplate?.tone || baseForm.tone,
    writingStyle: initialTemplate?.writingStyle || baseForm.writingStyle,
    chapterCount: initialTemplate?.chapterCount || baseForm.chapterCount,
    targetPageCount: initialTemplate?.targetPageCount || baseForm.targetPageCount,
  }));

  const update = <K extends keyof BookForm>(key: K, value: BookForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const updateData = (name: string, value: string) => {
    setData((current) => ({ ...current, [name]: value }));
    if (name === "targetAudience") setForm((current) => ({ ...current, targetAudience: value }));
    if (name === "genre") setForm((current) => ({ ...current, genre: value }));
    if (name === "screenTone") setForm((current) => ({ ...current, tone: value }));
  };
  const goTo = (nextStep: number) => { setDirection(nextStep > step ? 1 : -1); setStep(nextStep); setError(""); };

  // The Upload Manuscript path reads the file here, in the browser, the
  // moment it is picked. Only a file that was actually read counts as an
  // upload source; a refused file clears the field and says why, in plain
  // words, and creates nothing.
  const handleManuscriptFile = async (file: File | undefined) => {
    if (!file) return;
    setManuscriptReading(true);
    setManuscriptError("");
    setManuscript(null);
    try {
      const intake = await readManuscriptFile(file);
      setManuscript(intake);
      updateData("uploadFile", intake.fileName);
    } catch (caught) {
      setManuscriptError(caught instanceof ManuscriptIntakeError ? caught.message : "That file could not be read. Nothing was created from this file.");
      updateData("uploadFile", "");
    } finally {
      setManuscriptReading(false);
    }
  };

  const requiredMissing = path.stepOne.fields.filter((field) => field.required && !data[field.name]?.trim());
  const hasUploadSource = path.id !== "upload_manuscript" || Boolean(data.uploadFile?.trim() || data.sourceLink?.trim());

  const next = () => {
    if (step === 1 && manuscriptReading) {
      setError("Wait for the manuscript to finish reading before continuing.");
      return;
    }
    if (step === 1 && (requiredMissing.length || !hasUploadSource)) {
      const message = !hasUploadSource
        ? "Add a manuscript file or a source link so the editorial review has material to analyze."
        : `Complete ${requiredMissing.slice(0, 2).map((field) => field.label.toLowerCase()).join(" and ")} before continuing.`;
      setError(message);
      return;
    }
    if (step === 2 && !form.targetAudience.trim()) {
      setError(`Add ${path.audience.label.toLowerCase()} before moving into creative direction.`);
      return;
    }
    goTo(Math.min(4, step + 1));
  };

  const canonicalIdea = path.stepOne.fields
    .filter((field) => !titleFields.includes(field.name) && !authorFields.includes(field.name) && field.name !== "subtitle" && field.name !== "uploadFile")
    .map((field) => `${field.label}: ${data[field.name] || "Not provided"}`)
    .join("\n\n");

  const submit = async () => {
    const title = firstValue(data, titleFields) || "Untitled project";
    const authorName = firstValue(data, authorFields) || "Creator name needed";
    const derived: BookForm = {
      ...form,
      projectType: path.projectType,
      title,
      subtitle: data.subtitle || "",
      authorName,
      idea: canonicalIdea,
      sourceUrl: data.sourceLink || "",
      // An uploaded manuscript that was read carries its full text, which
      // BookStudio preserves as the book's originalManuscript, and its
      // chapters, which become the book's chapters. The old behaviour, a
      // line naming the file while the content was thrown away, is gone.
      sourceText: manuscript ? manuscript.text : canonicalIdea,
      uploadedManuscript: manuscript || undefined,
      // The genre is the one the author picked (the step one genre field
      // or the step two genre select, which both write the genre value).
      // Format, adaptation format, and publishing platform answers are
      // not genres and must never replace it silently (audit item B8).
      genre: data.genre || form.genre,
    };
    setError("");
    setIdentityForm(derived);
    setIdentityReport(diagnoseCreativeIntent(derived));
    setIntentAdjustments({
      bookType: derived.genre,
      tone: derived.tone,
      narrativeMode: diagnoseCreativeIntent(derived).narrativeMode,
      readerExperience: diagnoseCreativeIntent(derived).readerExperience,
      emotionalPromise: diagnoseCreativeIntent(derived).emotionalPromise,
      chapterNamingStyle: diagnoseCreativeIntent(derived).chapterNamingStyle,
    });
  };

  const createFromIdentity = async (skip = false) => {
    if (!identityForm) return;
    setWorking(true);
    setError("");
    const confirmedCreativeIntent = buildConfirmedCreativeIntent(identityForm, { ...intentAdjustments, skipped: skip });
    const confirmedForm = { ...identityForm, genre: confirmedCreativeIntent.bookType, tone: confirmedCreativeIntent.tone, confirmedCreativeIntent };
    try {
      await onCreate(confirmedForm);
    } catch {
      setError(`We could not create the ${path.output.primaryLabel.toLowerCase()}. Please try again.`);
      setWorking(false);
    }
  };

  const previewValues = [
    firstValue(data, ["desiredOutcome", "centralThesis", "mainCharacter", "analysisGoal", "sourceSummary", "bookDescription", "premise"]),
    data.targetAudience || form.targetAudience,
    firstValue(data, ["frameworkOrMethod", "centralConflict", "screenTone", "launchGoal", "whyNow", "readerOrViewerImpact"]),
    step >= 3 ? `${form.tone} · ${form.writingStyle}` : "",
  ];

  const stepOneSections = fieldSectionDetails
    .map((section) => ({ ...section, fields: path.stepOne.fields.filter((field) => field.section === section.id) }))
    .filter((section) => section.fields.length > 0);

  return (
    <div className={`creation-studio-overlay studio-accent-${path.accent}`} role="dialog" aria-modal="true" aria-label={`${path.label} setup studio`}>
      <header className="creation-studio-header">
        <button type="button" className="studio-brand" onClick={onClose} aria-label="Close creation studio">
          <BrandMark />
          <span><strong>Clarity Loop</strong><small>CREATION ATELIER</small></span>
        </button>
        <div className="studio-path-identity"><Icon size={15} /><span>{path.shortLabel}</span><i /><small><b>Studio Mode</b></small></div>
        <button type="button" className="studio-close" onClick={onClose} aria-label="Close creation studio"><X size={20} /></button>
      </header>

      {identityReport && identityForm && <div className="book-identity-overlay" role="dialog" aria-modal="true" aria-label="Book Identity Report"><section className="book-identity-card"><header><div><p className="eyebrow"><Sparkles size={14} /> BOOK IDENTITY REPORT</p><h2>Here is what Clarity Loop understood.</h2><p>Check it, adjust it, or skip to the blueprint.</p></div><button type="button" onClick={() => { setIdentityReport(null); setIdentityForm(null); }} aria-label="Close identity report"><X size={18} /></button></header>{identityReport.warnings.length > 0 && <div className="identity-warning">{identityReport.warnings.join(" ")}</div>}<div className="identity-grid"><label><span>Selected book type</span><select value={intentAdjustments.bookType} onChange={(event) => setIntentAdjustments((current) => ({ ...current, bookType: event.target.value }))}>{[...BOOK_TYPES.nonfiction, ...BOOK_TYPES.fiction, ...BOOK_TYPES.special].map((type) => <option key={type}>{type}</option>)}</select></label><label><span>Detected creative mode</span><input value={identityReport.detectedCreativeMode.replaceAll("_", " ")} disabled /></label><label><span>Tone</span><input value={intentAdjustments.tone || ""} onChange={(event) => setIntentAdjustments((current) => ({ ...current, tone: event.target.value }))} /></label><label><span>Narrative mode</span><input value={intentAdjustments.narrativeMode || ""} onChange={(event) => setIntentAdjustments((current) => ({ ...current, narrativeMode: event.target.value }))} /></label><label className="identity-wide"><span>Reader experience</span><textarea value={intentAdjustments.readerExperience || ""} onChange={(event) => setIntentAdjustments((current) => ({ ...current, readerExperience: event.target.value }))} /></label><label className="identity-wide"><span>Emotional promise</span><textarea value={intentAdjustments.emotionalPromise || ""} onChange={(event) => setIntentAdjustments((current) => ({ ...current, emotionalPromise: event.target.value }))} /></label><label className="identity-wide"><span>Chapter naming style</span><input value={intentAdjustments.chapterNamingStyle || ""} onChange={(event) => setIntentAdjustments((current) => ({ ...current, chapterNamingStyle: event.target.value }))} /></label></div><div className="identity-readout"><span><small>Recommended structure</small><strong>{identityReport.structuralRecommendation}</strong></span><span><small>Content to avoid</small><strong>{identityReport.contentToAvoid.slice(0, 3).join(" · ")}</strong></span><span><small>Generation confidence</small><strong>{identityReport.generationConfidence}%</strong></span></div><footer><button type="button" className="studio-back-button" disabled={working} onClick={() => createFromIdentity(true)}>Skip confirmation</button><button type="button" className="studio-primary-button" disabled={working} onClick={() => createFromIdentity(false)}><CheckCircle2 size={16} /> {working ? "Building your blueprint…" : "Approve creative direction"}</button></footer>{error && <p className="studio-form-error">{error}</p>}</section></div>}
      <div className="creation-studio-shell">
        <div className="studio-background-motif" aria-hidden="true"><span /><span /><span /><i /></div>
        <aside className="creation-studio-aside">
          <div className={`path-motif motif-${path.motif}`} aria-hidden="true"><span /><span /><span /><Icon size={34} /></div>
          <p className="eyebrow">{path.label.toUpperCase()}</p>
          <h2>{path.headline}</h2>
          <p className="studio-support">{path.support}</p>
          <ol className="studio-progress">
            {path.steps.map((label, index) => {
              const number = index + 1;
              return (
                <li className={step === number ? "active" : step > number ? "done" : ""} key={label}>
                  <button type="button" onClick={() => number < step && goTo(number)} disabled={number > step} aria-current={step === number ? "step" : undefined}>
                    <span>{step > number ? <Check size={13} /> : number}</span>
                    <em><small>0{number}</small>{label}</em>
                  </button>
                </li>
              );
            })}
          </ol>
          
        </aside>

        <main className="creation-studio-main">
          <div className="studio-stage-bar">
            <span>Stage 0{step} <i /> {path.steps[step - 1]}</span>
            <div><b style={{ width: `${step * 25}%` }} /></div>
            <small>{step * 25}% framed</small>
          </div>

          <div className="studio-workspace studio-workspace-grid">
            <section className="studio-stage-shell studio-form-panel studio-form-canvas">
              <AnimatePresence mode="wait" custom={direction}>
                <motion.div
                  key={step}
                  className="studio-step"
                  custom={direction}
                  initial={{ opacity: 0, x: direction * 24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: direction * -18 }}
                  transition={{ duration: .24, ease: "easeOut" }}
                >
                  {step === 1 && <>
                    <div className="studio-step-heading"><p className="eyebrow">SOURCE ROOM</p><h1>{path.stepOne.title}</h1></div>
                    <div className="studio-form-sections">
                      {stepOneSections.map((section, sectionIndex) => (
                        <section className="studio-form-section" key={section.id} aria-labelledby={`studio-section-${section.id}`}>
                          <header className="studio-section-header">
                            <span>0{sectionIndex + 1}</span>
                            <div><h2 id={`studio-section-${section.id}`}>{section.label}</h2></div>
                          </header>
                          <div className="studio-field-grid path-field-grid">
                            {section.fields.map((field) => (
                              <label className={field.span === "half" || (!field.span && field.type === "text") ? "field-half" : "studio-field-full field-full"} key={field.name}>
                                <span>{field.label}{field.required && <b>Required</b>}</span>
                                {field.type === "textarea" ? (
                                  <textarea required={field.required} aria-required={field.required} value={data[field.name] || ""} onChange={(event) => updateData(field.name, event.target.value)} placeholder={field.placeholder} />
                                ) : field.type === "file" ? (
                                  <span className={`studio-file-drop ${data[field.name] ? "has-file" : ""}`}>
                                    <input type="file" accept=".docx,.txt,.md,.markdown" aria-label={field.label} onChange={(event) => { void handleManuscriptFile(event.target.files?.[0]); event.target.value = ""; }} />
                                    <UploadCloud size={24} />
                                    <strong>{manuscriptReading ? "Reading your manuscript..." : data[field.name] || "Choose a manuscript or drop it here"}</strong>
                                    <small>{field.hint || field.placeholder}</small>
                                    {manuscriptError && <small className="studio-file-error" role="alert">{manuscriptError}</small>}
                                  </span>
                                ) : (
                                  <input type={field.type === "url" ? "url" : "text"} required={field.required} aria-required={field.required} value={data[field.name] || ""} onChange={(event) => updateData(field.name, event.target.value)} placeholder={field.placeholder} />
                                )}
                                {field.hint && field.type !== "file" && <small>{field.hint}</small>}
                              </label>
                            ))}
                          </div>
                        </section>
                      ))}
                    </div>
                    {manuscript && <section className="studio-manuscript-report" aria-label="Manuscript structure report">
                      <header><CheckCircle2 size={16} /><div><h2>Manuscript read</h2><p>{manuscript.fileName} · {manuscriptFormatLabel(manuscript.format)} · {manuscript.wordCount.toLocaleString()} words · {manuscript.chapters.length} chapter{manuscript.chapters.length === 1 ? "" : "s"}</p></div></header>
                      <ol>
                        {manuscript.chapters.map((chapter, index) => <li key={index}><span>Chapter {index + 1}</span><strong>{chapter.title}</strong></li>)}
                      </ol>
                      {manuscript.notices.map((notice) => <p className="manuscript-note" key={notice}>{notice}</p>)}
                      {manuscript.skipped.map((item) => <p className="manuscript-note manuscript-skipped" key={item}>{item}</p>)}
                      <p className="manuscript-note">The full text is preserved as the book&rsquo;s original manuscript, and these chapters become the book&rsquo;s chapters, word for word.</p>
                    </section>}
                  </>}

                  {step === 2 && <>
                    <div className="studio-step-heading"><p className="eyebrow">POSITIONING ROOM</p><h1>{path.audience.title}</h1></div>
                    <div className="studio-form-sections">
                      <section className="studio-form-section" aria-labelledby="audience-promise-heading">
                        <header className="studio-section-header"><span>01</span><div><h2 id="audience-promise-heading">Audience promise</h2></div></header>
                        <label className="studio-field studio-field-full"><span>{path.audience.label}<b>Required</b></span><textarea required aria-required="true" value={form.targetAudience} onChange={(event) => update("targetAudience", event.target.value)} placeholder={path.audience.placeholder} /></label>
                      </section>
                      <section className="studio-form-section" aria-labelledby="market-position-heading">
                        <header className="studio-section-header"><span>02</span><div><h2 id="market-position-heading">Market position</h2></div></header>
                        <label className="studio-field studio-field-full"><span>{path.audience.genreLabel}</span><select value={form.genre} onChange={(event) => update("genre", event.target.value)}>{genreOptions.map((genre) => <option key={genre}>{genre}</option>)}</select><small>{path.audience.genreHint}</small></label>
                        
                      </section>
                    </div>
                  </>}

                  {step === 3 && <>
                    <div className="studio-step-heading"><p className="eyebrow">DIRECTION ROOM</p><h1>{path.voice.title}</h1></div>
                    <div className="studio-form-sections">
                      <section className="studio-form-section" aria-labelledby="creative-direction-heading">
                        <header className="studio-section-header"><span>01</span><div><h2 id="creative-direction-heading">Creative direction</h2></div></header>
                        <div className="studio-field-grid path-field-grid">
                          <label className="studio-field field-half"><span>{path.voice.toneLabel}</span><input value={form.tone} onChange={(event) => update("tone", event.target.value)} placeholder="Describe the emotional register" /></label>
                          <label className="studio-field field-half"><span>{path.voice.styleLabel}</span><input value={form.writingStyle} onChange={(event) => update("writingStyle", event.target.value)} placeholder="Describe the creative or editorial approach" /></label>
                          <label className="studio-field field-half"><span>Book language</span><select value={form.language || "en"} onChange={(event) => update("language", event.target.value)}>{BOOK_LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.label}</option>)}</select><small>The AI writes the blueprint and chapters in this language. The studio fallback writer only writes English, and its drafts are labelled that way.</small></label>
                          <label className="studio-field studio-field-full field-full"><span>{path.voice.directionLabel}<b>Optional</b></span><textarea value={form.coverDirection} onChange={(event) => update("coverDirection", event.target.value)} placeholder={path.voice.directionPlaceholder} /></label>
                        </div>
                      </section>
                      <section className="studio-form-section" aria-labelledby="collaboration-heading">
                        <header className="studio-section-header"><span>02</span><div><h2 id="collaboration-heading">Studio collaboration</h2></div></header>
                        <p className="studio-field-label">AI collaboration level</p>
                        <div className="studio-assistance-grid">
                      {([[
                        "full", "Studio leads", "Clarity Loop proposes the structure and fills creative gaps."], ["guided", "Co-create", "You make key decisions while the studio develops the plan."], ["assistive", "Creator leads", "The studio organizes and polishes the direction you provide."]
                      ] as [AIAssistanceLevel, string, string][]).map(([value, label, copy]) => (
                        <button type="button" className={form.aiAssistanceLevel === value ? "selected" : ""} onClick={() => update("aiAssistanceLevel", value)} key={value}><span>{form.aiAssistanceLevel === value && <Check size={12} />}</span><strong>{label}</strong><small>{copy}</small></button>
                      ))}
                        </div>
                      </section>
                    </div>
                  </>}

                  {step === 4 && <>
                    <div className="studio-step-heading"><p className="eyebrow">PRODUCTION ROOM</p><h1>{path.output.title}</h1></div>
                    <div className="studio-form-sections">
                      <section className="studio-form-section" aria-labelledby="output-goal-heading">
                        <header className="studio-section-header"><span>01</span><div><h2 id="output-goal-heading">Output goal</h2></div></header>
                        <div className="production-controls">
                          <label><span>Number of sections / chapters</span><div className="studio-number-control"><button type="button" aria-label="Decrease chapter count" onClick={() => update("chapterCount", Math.max(5, form.chapterCount - 1))}>−</button><strong aria-live="polite">{form.chapterCount}</strong><button type="button" aria-label="Increase chapter count" onClick={() => update("chapterCount", Math.min(30, form.chapterCount + 1))}>+</button></div></label>
                          <label><span>Target page count</span><input type="number" min="40" max="600" value={form.targetPageCount} onChange={(event) => update("targetPageCount", Number(event.target.value))} /></label>
                          <label><span>Words per page</span><input type="number" min="250" max="300" value={form.wordsPerPage} onChange={(event) => update("wordsPerPage", Number(event.target.value))} /></label>
                        </div>
                      </section>
                      <section className="studio-form-section" aria-labelledby="publishing-assets-heading">
                        <header className="studio-section-header"><span>02</span><div><h2 id="publishing-assets-heading">Publishing assets</h2></div></header>
                        <p className="studio-field-label">Production cadence</p>
                        <div className="studio-size-options">
                      {([['short', 'Concise'], ['medium', 'Standard'], ['long', 'Expansive'], ['auto', 'Studio decides']] as [ChapterSizePreference, string][]).map(([value, label]) => <button type="button" className={form.chapterSizePreference === value ? "selected" : ""} onClick={() => update("chapterSizePreference", value)} key={value}><CheckCircle2 size={14} />{label}</button>)}
                        </div>
                        <div className="studio-plan-summary"><span><small>Estimated manuscript</small><strong>{(form.targetPageCount * form.wordsPerPage).toLocaleString()} words</strong></span><i /><span><small>Average section</small><strong>{Math.round((form.targetPageCount * form.wordsPerPage) / form.chapterCount).toLocaleString()} words</strong></span><i /><span><small>Studio deliverable</small><strong>{path.shortLabel} blueprint</strong></span></div>
                      </section>
                    </div>
                  </>}
                </motion.div>
              </AnimatePresence>

              {error && <motion.p className="studio-form-error" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}>{error}</motion.p>}
              <div className="studio-footer-actions studio-actions-row">
                <button type="button" className="studio-back-button" onClick={() => step === 1 ? onClose() : goTo(step - 1)}><ArrowLeft size={16} /> {step === 1 ? "Exit studio" : "Back"}</button>
                {step < 4 ? <button type="button" className="studio-primary-button" onClick={next}>Continue to {path.steps[step]} <ArrowRight size={16} /></button> : <button type="button" className="studio-primary-button" onClick={submit} disabled={working}><Sparkles size={16} /> {working ? "Building the studio plan…" : path.output.primaryLabel}</button>}
              </div>
            </section>

            <aside className="studio-preview-panel studio-live-preview">
              <div className="preview-header"><span><Sparkles size={13} /> LIVE STUDIO READ</span><small>Updates as you write</small></div>
              <div className={`preview-art preview-art-${path.motif}`} aria-hidden="true"><Icon size={25} /><span>{firstValue(data, titleFields) || path.shortLabel}</span></div>
              <div className="preview-intro"><small>CREATIVE SIGNALS</small><h3>{firstValue(data, titleFields) || "Your direction is taking shape."}</h3><p>{path.output.promise}</p></div>
              <div className="preview-modules">
                {path.preview.map((label, index) => <article key={label}><span>0{index + 1}</span><div><small>{label}</small><p>{previewValues[index] || path.previewEmpty[index]}</p></div></article>)}
              </div>
              
            </aside>
          </div>
        </main>
      </div>
    </div>
  );
}
