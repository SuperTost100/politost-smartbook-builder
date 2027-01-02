// The fields of New book and Setup. The form lives in the page, so a line that closes keeps what was typed in it.
import { SUBJECT_AREAS, SUBJECT_PROFILES, inferSubjectArea, EXAM_KINDS, type BookOptions, type ExamKind, type FigureKind, type SubjectArea } from '@smartbuilder/domain';
import { slugify } from '../../lib/format';
import { AREA_LABEL, EXAM_LABEL, NUMBERS, examKindsOf, numberOk, wholeNumberIn, type Draft, type LangChoice, type NumberKey } from './form';

export interface BookForm {
  d: Draft;
  up: (patch: Partial<Draft>) => void;
  opt: <K extends keyof BookOptions>(key: K, value: BookOptions[K]) => void;
  num: (key: NumberKey, text: string) => void;
}

/** The handlers that change a draft, for either screen. */
export function formOf(d: Draft, set: (change: (d: Draft) => Draft) => void): BookForm {
  return {
    d,
    up: (patch) => set((cur) => ({ ...cur, ...patch })),
    opt: (key, value) => set((cur) => ({ ...cur, options: { ...cur.options, [key]: value } })),
    num: (key, text) => set((cur) => {
      const n = wholeNumberIn(text, NUMBERS[key][0], NUMBERS[key][1]);
      return { ...cur, numbers: { ...cur.numbers, [key]: text }, options: n === null ? cur.options : { ...cur.options, [key]: n } };
    }),
  };
}

// A Record over FigureKind, so a kind added to the domain table cannot be shown without a name here.
const KIND_LABEL: Record<FigureKind, string> = {
  plot: 'function plots', structure: 'molecule structures', levels: 'energy-level diagrams', orbitals: 'orbital boxes', cell: 'electrochemical cells', periodic: 'periodic table highlights', drawing: 'drawings (circuits, diagrams, sketches)', photo: 'photos',
};
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The field stops at `max`, the limit the service checks. Said once it is reached, so a cut paste does not go unnoticed. */
export function Full({ value, max }: { value: string; max: number }) {
  return value.length >= max ? <span className="ui-field__hint su-bad" role="status">This field is full. It takes at most {max.toLocaleString('en-GB')} characters.</span> : null;
}

/** In a line of Setup the line already shows the name, so the label stays for screen readers only. */
const label = (hidden?: boolean) => (hidden ? 'ui-sr' : 'ui-field__label');

function Resistor({ kind }: { kind: 'american' | 'european' }) {
  return (
    <svg width="64" height="22" viewBox="0 0 64 22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {kind === 'american' ? <path d="M2 11h10l3-7 6 14 6-14 6 14 6-14 3 7h18" /> : <><path d="M2 11h14M46 11h16" /><rect x="16" y="4" width="30" height="14" /></>}
    </svg>
  );
}

function Toggle({ label: text, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="su-toggle">
      <label className="ui-switch">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="ui-switch__track" aria-hidden="true" />
        <span>{text}</span>
      </label>
      {hint && <p className="ui-field__hint">{hint}</p>}
    </div>
  );
}

export function TitleField({ f, bare, autoFocus }: { f: BookForm; bare?: boolean; autoFocus?: boolean }) {
  return (
    <div className="ui-field">
      <label className={label(bare)} htmlFor="su-title">Title</label>
      {/* The file name follows the title of a new book until the author writes one. */}
      <input id="su-title" className="ui-input" value={f.d.title} onChange={(e) => f.up({ title: e.target.value, ...(f.d.slugTouched ? {} : { slug: slugify(e.target.value) }) })} placeholder="Analisi matematica 1" required autoFocus={autoFocus} maxLength={200} />
      <Full value={f.d.title} max={200} />
    </div>
  );
}

export function SubjectField({ f, bare }: { f: BookForm; bare?: boolean }) {
  return (
    <div className="ui-field">
      <label className={label(bare)} htmlFor="su-subject">Course or module</label>
      <input id="su-subject" className="ui-input" value={f.d.subject} onChange={(e) => f.up({ subject: e.target.value })} placeholder="Analisi matematica" required maxLength={120} />
      <Full value={f.d.subject} max={120} />
    </div>
  );
}

export function LanguageField({ f, bare }: { f: BookForm; bare?: boolean }) {
  return (
    <fieldset className="su-fieldset">
      <legend className={label(bare)}>Book language</legend>
      <div className="ui-row su-choices" role="radiogroup" aria-label="Book language">
        {([['it', 'Italian'], ['en', 'English'], ['other', 'Other']] as [LangChoice, string][]).map(([v, l]) => (
          <label key={v} className="ui-check"><input type="radio" name="su-lang" checked={f.d.lang === v} onChange={() => f.up({ lang: v })} />{l}</label>
        ))}
        {f.d.lang === 'other' && <input id="su-lang-other" className="ui-input ui-input--sm su-lang-other" aria-label="Language name or code" value={f.d.otherLang} onChange={(e) => f.up({ otherLang: e.target.value })} placeholder="fr" maxLength={40} />}
        {f.d.lang === 'other' && <Full value={f.d.otherLang} max={40} />}
      </div>
    </fieldset>
  );
}

export const areaOf = (d: Draft): SubjectArea => d.options.subjectArea ?? inferSubjectArea(d.subject, d.title);

export function AreaField({ f, bare }: { f: BookForm; bare?: boolean }) {
  const chosen = f.d.options.subjectArea;
  const area = areaOf(f.d);
  const profile = SUBJECT_PROFILES[area];
  return (
    <div className="ui-field">
      <label className={label(bare)} htmlFor="su-area">Kind of course</label>
      <select id="su-area" className="ui-select su-area" value={chosen ?? ''} onChange={(e) => f.opt('subjectArea', e.target.value ? e.target.value as SubjectArea : undefined)} aria-describedby="su-area-hint">
        <option value="">Automatic ({AREA_LABEL[inferSubjectArea(f.d.subject, f.d.title)]})</option>
        {SUBJECT_AREAS.map((a) => <option key={a} value={a}>{AREA_LABEL[a]}</option>)}
      </select>
      <span id="su-area-hint" className="ui-field__hint">{chosen ? 'It sets which figures the writer may draw and which notation the outline settles.' : 'Automatic follows the course and the title, so editing either can change it. It sets which figures the writer may draw and which notation the outline settles.'}</span>
      <dl className="su-area-effects" aria-label={`What ${AREA_LABEL[area]} sets`}>
        <dt>Figure kinds</dt><dd>{upper(profile.figureKinds.map((k) => KIND_LABEL[k]).join(', '))}</dd>
        <dt>Notation hints</dt><dd>{upper(profile.notation)}</dd>
      </dl>
    </div>
  );
}

export function ExamFields({ f, bare }: { f: BookForm; bare?: boolean }) {
  const kinds = examKindsOf(f.d.options.examKinds);
  const toggle = (k: ExamKind, on: boolean) => f.opt('examKinds', examKindsOf(on ? [...kinds, k] : kinds.filter((x) => x !== k)));
  return (
    <>
      <fieldset className="su-fieldset">
        <legend className={label(bare)}>How the exam works</legend>
        <div className="ui-row su-choices">
          {EXAM_KINDS.map((k) => <label key={k} className="ui-check"><input type="checkbox" checked={kinds.includes(k)} onChange={(e) => toggle(k, e.target.checked)} />{EXAM_LABEL[k]}</label>)}
        </div>
      </fieldset>
      <div className="ui-field">
        <label className="ui-field__label" htmlFor="su-exam-notes">Anything else about the exam (optional)</label>
        <textarea id="su-exam-notes" className="ui-textarea" rows={2} maxLength={2000} value={f.d.options.examNotes ?? ''} onChange={(e) => f.opt('examNotes', e.target.value)} />
        <Full value={f.d.options.examNotes ?? ''} max={2000} />
      </div>
    </>
  );
}

export function AboutFields({ f }: { f: BookForm }) {
  const bad = !!f.d.slug && !/^[a-z0-9-]+$/.test(f.d.slug);
  return (
    <>
      <div className="ui-field">
        <label className="ui-field__label" htmlFor="su-authors">Authors</label>
        <input id="su-authors" className="ui-input" value={f.d.authors} onChange={(e) => f.up({ authors: e.target.value })} placeholder="Separate names with commas" />
      </div>
      <div className="ui-field">
        <label className="ui-field__label" htmlFor="su-slug">File name</label>
        <input id="su-slug" className="ui-input ui-input--mono" value={f.d.slug} onChange={(e) => f.up({ slug: e.target.value.toLowerCase(), slugTouched: true })} aria-invalid={bad} aria-describedby="su-slug-hint" maxLength={80} />
        <span id="su-slug-hint" className={`ui-field__hint${bad ? ' su-bad' : ''}`}>Lowercase letters, digits and hyphens. It names the exported file.</span>
        <Full value={f.d.slug} max={80} />
      </div>
    </>
  );
}

export function ReaderFields({ f }: { f: BookForm }) {
  return (
    <>
      <div className="ui-field">
        <label className="ui-field__label" htmlFor="su-aud">Audience</label>
        <textarea id="su-aud" className="ui-textarea" rows={2} value={f.d.audience} onChange={(e) => f.up({ audience: e.target.value })} placeholder="Primo anno di Ingegneria, nessuna base di analisi" maxLength={2000} />
        <Full value={f.d.audience} max={2000} />
      </div>
      <div className="ui-field">
        <label className="ui-field__label" htmlFor="su-goals">Goals</label>
        <textarea id="su-goals" className="ui-textarea" rows={3} value={f.d.goals} onChange={(e) => f.up({ goals: e.target.value })} placeholder="Passare l'esame scritto; capire le dimostrazioni principali" maxLength={4000} />
        <Full value={f.d.goals} max={4000} />
      </div>
    </>
  );
}

export function ContentFields({ f }: { f: BookForm }) {
  const o = f.d.options;
  return (
    <>
      <Toggle label="Use verified outside material" hint="Allow explanations that go beyond your sources, when they can be verified. Off keeps the book to your material." checked={o.outsideMaterial} onChange={(v) => f.opt('outsideMaterial', v)} />
      <Toggle label="Code examples" checked={o.ide} onChange={(v) => f.opt('ide', v)} />
      {o.ide && (
        <fieldset className="su-fieldset">
          <legend className="ui-field__label">Lab language</legend>
          <div className="ui-row su-choices" role="radiogroup" aria-label="Lab language">
            {([['python', 'Python'], ['matlab', 'MATLAB']] as const).map(([v, l]) => (
              <label key={v} className="ui-check"><input type="radio" name="su-lab" checked={o.labLanguage === v} onChange={() => f.opt('labLanguage', v)} />{l}</label>
            ))}
          </div>
          <p className="ui-field__hint">A MATLAB book gets up to one example per section, and the text writes commands as inline code. A Python book gets one example per chapter.</p>
        </fieldset>
      )}
      <Toggle label="Graphs" checked={o.graphs} onChange={(v) => f.opt('graphs', v)} />
      <Toggle label="Figures" checked={o.figures} onChange={(v) => f.opt('figures', v)} />
      <div className="su-sub">
        <fieldset className="su-fieldset" disabled={!o.figures}>
          <legend className="ui-field__label">How many figures</legend>
          <div className="ui-stack su-stack" role="radiogroup" aria-label="How many figures">
            {([
              ['helpful', 'Where they help', 'A figure when the text is hard to follow without one. Usually one or two per section.'],
              ['generous', 'Generous', 'Also for definitions and worked examples that a picture would make quicker to read. Up to 3 per section.'],
            ] as const).map(([v, l, d]) => (
              <label key={v} className="su-radio"><input type="radio" name="su-amount" checked={o.figurePolicy === v} onChange={() => f.opt('figurePolicy', v)} /><span><strong>{l}</strong><br /><span className="ui-muted">{d}</span></span></label>
            ))}
          </div>
        </fieldset>
        {SUBJECT_PROFILES[areaOf(f.d)].hasCircuits && (
          <fieldset className="su-fieldset" disabled={!o.figures}>
            <legend className="ui-field__label">Circuit symbols</legend>
            <div className="su-symbols" role="radiogroup" aria-label="Circuit symbols">
              {([['american', 'American', 'Zigzag resistor'], ['european', 'European', 'Rectangle resistor']] as const).map(([v, l, d]) => (
                <label key={v} className="su-sym"><input type="radio" name="su-sym" checked={o.circuitSymbols === v} onChange={() => f.opt('circuitSymbols', v)} /><Resistor kind={v} /><span><strong>{l}</strong><small>{d}</small></span></label>
              ))}
            </div>
            <p className="ui-field__hint">Applies to resistors, and to the other parts that have two symbol families. The course notes you uploaded are not redrawn.</p>
          </fieldset>
        )}
      </div>
      <fieldset className="su-fieldset">
        <legend className="ui-field__label">Sections outside the course program</legend>
        <div className="ui-row su-choices" role="radiogroup" aria-label="Sections outside the course program">
          {([['delete', 'Remove off-program sections'], ['mark', 'Keep them with a note']] as const).map(([v, l]) => (
            <label key={v} className="ui-check"><input type="radio" name="su-off" checked={o.offProgram === v} onChange={() => f.opt('offProgram', v)} />{l}</label>
          ))}
        </div>
        <p className="ui-field__hint">What the check against the course program does with a section the program does not ask for, when you apply it. Removed sections stay in the outline history. A kept section starts with a note that the exam does not ask it.</p>
      </fieldset>
    </>
  );
}

function NumberField({ f, k, id, text, hint, narrow }: { f: BookForm; k: NumberKey; id: string; text: string; hint?: string; narrow?: boolean }) {
  const bad = !numberOk(f.d.numbers, k);
  const [lo, hi] = NUMBERS[k];
  return (
    <div className="ui-field">
      <label className="ui-field__label" htmlFor={id}>{text}</label>
      <input id={id} type="number" min={lo} max={hi} step={1} className={`ui-input${narrow ? ' su-narrow' : ''}`} value={f.d.numbers[k]} onChange={(e) => f.num(k, e.target.value)}
        aria-invalid={bad} aria-describedby={[bad && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined} />
      {bad && <span id={`${id}-error`} className="ui-field__hint su-bad">Enter a whole number from {lo} to {hi}.</span>}
      {hint && <p id={`${id}-hint`} className="ui-field__hint">{hint}</p>}
    </div>
  );
}

export function PracticeFields({ f }: { f: BookForm }) {
  return (
    <div className="su-two">
      <NumberField f={f} k="exercisesPerTopic" id="su-ept" text="Questions per topic" />
      <NumberField f={f} k="exercisesPerHotTopic" id="su-eph" text="Questions per topic that exams ask often" />
    </div>
  );
}

export function ApprovalFields({ f }: { f: BookForm }) {
  return (
    <>
      <Toggle label="Wait for my approval of the outline" hint="Writing waits until you approve the outline. With this off, it still waits when a section has no source material." checked={f.d.options.outlineGate} onChange={(v) => f.opt('outlineGate', v)} />
      <Toggle label="Wait for my approval of chapter 1" hint="Chapters after the first wait until you approve chapter 1." checked={f.d.options.firstChapterGate} onChange={(v) => f.opt('firstChapterGate', v)} />
    </>
  );
}

export function UsageFields({ f }: { f: BookForm }) {
  return (
    <>
      <fieldset className="su-fieldset">
        <legend className="ui-field__label">When Claude usage runs out</legend>
        <div className="ui-stack su-stack" role="radiogroup" aria-label="When Claude usage runs out">
          {([
            [false, 'Continue on the fallback model', 'The work goes on with the fallback model of each job, as set in Connections. The wording can change from one section to the next.'],
            [true, 'Pause until it resets', 'A usage limit stops the job, and it starts again by itself when the Claude window resets. Choose this when the book must keep one voice.'],
          ] as const).map(([v, l, d]) => (
            <label key={l} className="su-radio"><input type="radio" name="su-quota" checked={f.d.options.noClaudeFallback === v} onChange={() => f.opt('noClaudeFallback', v)} /><span><strong>{l}</strong><br /><span className="ui-muted">{d}</span></span></label>
          ))}
        </div>
        <p className="ui-field__hint">With this choice, the jobs that start on Claude never use their fallback for this book, whatever the fallbacks in Connections say. A usage limit pauses the job until it resets, and the page of the job says when. Any other failure, such as a timeout, is retried and then stops the task.</p>
      </fieldset>
      <NumberField f={f} k="reviewSamples" id="su-samples" text="Reviewer reads per chapter" narrow hint="How many independent reviewer calls read a whole chapter, in its first review and once more after the fixes of that review. Each call finds a different part of the errors: in a test on known errors, 2 calls found 6 to 9 of 9 and 3 calls found 8 or 9. The cross review adds one call on another model. Use 3 for a book that must be clean; each extra call costs about 95k input tokens of the reviewer's model per chapter." />
    </>
  );
}
