# Status

Smart Builder 0.8.0 alpha, as of 22 December 2026.

## What works today

The whole pipeline runs from sources to an approved `.ptsb` that the Smartbook reader opens: Prepare, course program, outline, drafting with evidence, practice, review and fix, alignment with the program, validation and export. [How a book is made](docs/WORKFLOW.md) describes each step.

The owner's instance holds five real books: Analisi Matematica 1, Fisica 1, Chimica di base, Algebra lineare e geometria and Calcolo numerico (MATLAB). Analisi 1 is the one taken furthest: all 11 chapters were written by 8 October, with no open review issue and an approved export. It was built from 4 sets of notes, 11 years of PoliTo written exams and a 521-page quiz collection (1,063 pages in all). Its first chapter run in early October showed what the pipeline did and cost then:

| Step | Result on Analisi 1 |
|---|---|
| Prepare | 16 files read, 174 exam exercises split into 83 sessions, 720 quiz items stored, 32 topics. *Studio di funzione* appears in 74 of 83 sessions |
| Plan | 11 chapters and 44 sections in teaching order, with deep sections where the exams concentrate |
| Generate (chapter 6) | 3 sections and an introduction (36k characters), 12 numbered formulas, 2 figures, 2 interactive graphs, 1 Python example, 8 exam questions re-read from page images, 6 generated exercises |
| Review and correction | The reviewer found real errors, such as the order of infinitesimals stated backwards. Three rounds of *Fix selected issues* closed every blocker |
| Export | Approved `.ptsb` of 61 KB that opens in the reader with all sections working and 0 formula errors |

Prepare took about 25 minutes on that run, one chapter 11 minutes and three correction rounds about 15 minutes.

### Acceptance run of 11 November

A one-chapter Elettrotecnica book was built on a clean data folder with the default model routes and local evidence, from Markdown notes, an exam file and a pasted program, with the outline trimmed to one chapter by hand. The full report is not in the repository. Its first part, which ran Prepare, Program, Plan and most of Generate, measured this:

- The four sections (881, 961, 810 and 657 words) had correct formulas and worked examples, and the Bode magnitude and phase were drawn from plot specs on a logarithmic frequency axis with the right curve.
- Both drawn circuits had the right topology. The writer's self-check corrected two of the three sections it ran on.
- A solution planted with a factor of 2π missing was caught three ways: by the independent solver, by the Python recomputation in the sandbox, and by a note that part b of the same solution used the right value.
- Exam sessions were read with one call each instead of one per question, and a small Codex call carried about 11.7k input tokens, 29% less than the 16.5k measured before the lean Codex home.
- The run stopped in Generate when the Codex 5-hour window filled. It surfaced problems that the next pull request fixed, among them exam text stored with a literal `\n`, Markdown exam files that did not split, a solutions heading with a qualifier, questions left behind by a deleted source, sentences about "the notes" in the book text, a renamed symbol, and 26 failed calls in 27 seconds on a provider at its limit.

The second part ran on the code of PR #84, with the same data folder and the same routes. It went through Review, Fix, a second Review, Check alignment and an approved export, and measured this:

- **The loop converged in one fix round.** After the second Review the book had no open issue, and the approved export passed the validator with no finding.
- **Cost of the chapter.** The whole chapter took 93 successful model calls and about 1.26M input tokens, and Generate took 72 of those calls and 1.01M. The checks of the 40 exercises and exam questions were 47% of Generate's input, more than drafting and the first chapter review together.
- **The convergence came from lint and the solution checks.** The chapter review reported no issue in either round. It did not see the stray word a fix had left at the end of an exam solution, the symbol `f_t` where the papers write `f_c`, or the wrong cut-off label in a circuit figure.
- **What the run covers.** It is one small chapter of an electrical engineering book with three sections, so the number of rounds and the cost say little about a larger book.

The problems this run found were fixed afterwards in PR #84 and PR #86. Neither fix has been through a second real run.

## What 0.4.0 added

- **Figures for any subject.** A book has a subject area, and the area decides which figure kinds the writer may use. Anything the builder has no drawer for is a drawing, written by an illustrator model as Typst or schemdraw code, compiled offline, repaired and checked once against its own picture. Function plots take logarithmic axes, and every figure is shown on the reader's light plate in dark mode. See [Figures](docs/WORKFLOW.md#5-figures).
- **Electronics.** Circuits, logic networks, timing diagrams, Karnaugh maps and block diagrams as drawings, circuit symbols in the American or the European style, Bode plots as two plots on the same log axis, and the symbols the exam papers use (`f_c`, `v_{out}`) passed to the writer.
- **Drafting.** The sections of a chapter are written in order, the text comes back outside JSON, the writer checks its own section once, and a worked example is asked for only where the section teaches a method.
- **Review and fix loop.** A review of changed text reports only blockers and majors. Fixes apply directly, after guards. A review says when it left nothing serious open.
- **Cost.** Exam sessions are read in one call, numeric answers are recomputed in a sandbox, only exams are classified, and Codex and web calls run in lean private homes.
- **Screens.** Book setup (course program, subject area, figure policy, circuit symbols, generation options), Sources (the exam split result with Split with AI), Review (alignment with the program), Connections (usage per provider, Codex usage windows) and the Manuscript's figure dialog and **Add figure**.
- **Existing books.** They need no migration. A book without a subject area gets one inferred from its subject and title, and figures stored before 0.4.0 look right on the light plate. A Markdown exam file prepared before 0.4.0 keeps the questions it was split into, because Prepare reuses the questions of a file that has any and does not split it again. To get the new split, delete the file and upload it again, or press **Split with AI** on it, which replaces its questions but is refused when any of them was edited or checked. A deleted file takes its questions with it, except the ones you edited and the ones a chapter uses that were already read from the pages. Those stay in the book without a source, and the new upload stores its own copies of them.

## What 0.4.1 fixed

0.4.1 changes no feature. It holds one line of text on Sources and the fixes from CodeRabbit's review of the pull requests that 0.4.0 merged before they were reviewed.

- **An excluded source leaves the evidence too.** When you exclude a source after its evidence was gathered, its quotes and pages are no longer sent to the writer, and an index or split task still queued for it is skipped. The cost: the evidence reader's summary is left out of the writer's packet while such a source is excluded, because nothing records which sources the summary drew on, so the section is written from the quotes of the other sources. A copy already uploaded to NotebookLM stays in the notebook until you delete it there.
- **Stricter check of uploaded SVG files.** An SVG that hides a `script`, `foreignObject` or embedding element behind a namespace prefix, or uses an element name with a character outside ASCII, is refused.
- **Fixes can no longer drop a figure or one of two identical headings.** A figure block is deleted only when a figure problem is open. A fix or correction that removes one of two equal headings, formula keys or images is refused, and so is a correction that deletes a whole paragraph.
- **Text around the metadata of a model answer is no longer lost.** An answer with text before or after its metadata JSON is sent to the repair turn instead of being accepted with the text dropped.
- **Two exam turns of one day stay two sessions.** A generic heading takes "Turno" and its letter or number from its own line, so Turno A and Turno B are not merged as duplicates. The session name of an exam file with a printed turn changes the next time that file is split.
- **Remove figure removes only the block you opened.** A picture that sits in two blocks stays in the other one. The request now needs the block index, which only the web app sends.
- **Smaller corrections.** A drawing is not added after a block you removed while it was being drawn, a graph is shown as visible only when a point lies in the x and y range together, `x^0.5` stays as written in a caption, and a unit such as km/h or L is no longer reported as a mismatch against an SI value.
- **Sources and the figure dialog.** Sources says that adding a file or a link starts Prepare by itself and that Prepare reads it with the AI models. The figure dialog now says when another tab removed the open figure, and keeps the redraw notice when the drawing became an image.

## What 0.5.0 alpha changed

From this release the version carries a stage name, so 0.5.0 alpha is the first alpha. The earlier releases keep their names. The change itself is about the formatting of the text a model writes.

- **Headings come out at the right level.** A section heading a model wrote as `##` or `####` is corrected to `###` by the builder when the text is stored, so you no longer fix them by hand. Code, `:::` blocks and display math are left alone.
- **Display math is laid out by code.** There is no blank line inside a `$$` formula, and a display formula that follows a sentence directly gets blank lines around it.
- **Lint reports the text as it is stored.** Before, a `math-mixed` note could describe the model's raw answer after the builder had already fixed it. Now every note is about the text you see.
- **Formatting notes are settled without a model.** *Fix selected issues* closes the formatting notes (`math-mixed`, `math-blank-line` and `heading-level`) by formatting the text in code, so a fix that holds only such notes makes no model call. When it holds other notes too, the model is not asked about the formatting ones. Before, a model acted on notes about text that was already right and could damage a formula.
- **A fix touches only what you chose.** A fix of a heading note does not lay out the math of the same section, and a fix of a math note does not change headings. Text you typed and did not select stays as typed.
- **A book that is already written can be repaired.** `npm run normalize-text -- --project <id> --dry-run` lists what the formatter would change. Without `--dry-run` it writes the changes. It skips sections you edited by hand, unless you pass `--include-hand-edits`.
- **What the formatter cannot repair:** words that a fix model already changed, such as a deleted comma or a duplicated line. Those stay as they are until you correct them.

## What 0.5.1 alpha fixed

These changes came from five validation notes on three exam solutions, where "Fix with AI" was refused and the text had to be corrected by hand.

- **A numbered formula block in a question is unwrapped by code.** A model sometimes wrote `:::formula{...}` inside a solution, which exercises do not allow. The formatter now removes the wrapper and keeps the math as display math, so the `formula-malformed` note of a question closes with no model call.
- **A note about an unknown formula reference may change words.** The editor gets the numbered formulas of the book with their labels, and either points the reference at one of them or writes plain words. Before, any such fix was refused for changing a word.
- **The end-of-proof sign is read as one symbol.** `∎` and `$\square$` (also `\blacksquare`, `\Box`, `\qed`) no longer count as a changed word.
- **Validate closes the notes it no longer finds.** A `compile:` note whose finding is gone after a hand edit becomes fixed the next time you press Validate or export, so it stops holding back **Approve and export**.

## What 0.6.0 added

The four published books (Analisi 1, Fisica 1, Chimica di base and Analisi Matematica 2) had needed corrections by hand in the books repository (issue #128). This release makes the builder catch and fix those defects itself.

- **Lint rules from the audit of the published books.** They come with content-core 0.6.0 (#129).
- **Graphs.** A graph is drawn from a typed spec that quotes the section it illustrates, and it is linted from its data. Curves are broken at real jumps, an independent call checks each graph and a failed one is retried once. Text, colours and ticks are formatted in code (#130, #134, #136, #138, #143).
- **Review.** Each chapter is reviewed by several independent calls, and findings that repeat are merged in code. The sweep after the fixes is now an explicit choice (#133, #137, #140).
- **The exercise check was rebuilt** (#132, #139, #142, #147, #149, #150):
  - Three checker calls per exercise: a blind solve from the statement only, the requested items each with an exact quote from the solution, and a step audit.
  - Code decides. A missing quote is a missing answer, and Python recomputes every number the solution states.
  - Inconsistent data block an exercise. A mismatch gets one reconcile call, guarded in code, and one defect files one issue.
  - A figure placeholder in a solution is flagged in code.
  - The check knows the forms an answer must take: a graph described in full, a region named with its boundaries, a hypothesis written out.
- **How well it catches defects.** On a labelled set of real and injected defects, run with the real configuration (Sonnet as checker, gpt-6.1-sol as reviewer), it caught 38 of 38 real defects of the first set, 14 of 14 from the re-check and 108 of 108 injected ones, and blocked 1 of 129 clean exercises.
- **Fix.** A fix whose check fails is undone, and its issues reopen with the reason. The editor says for each problem whether the text has it and leaves correct text alone. A retry after an undone fix is written by the exercise writer's model, with the reason (#139, #149, #151). Every rewrite of a question is kept in a history.
- **Publishing.** `npm run publish-book` writes a book into politost-books through the export gate, with a manifest. `npm run backport` brings hand fixes from the books repository back into the builder, and only what the folder changed since its export (#131, #135, #141, #146).
- **cli-funnel 1.0.0** (#148).
- **Small fixes from the release check** (#154, #156, #157, #159). Book setup saves only the fields you changed and refuses a number outside its range; when another tab saved the same field, it asks which value to keep. An accepted graph finding is marked as accepted and can be opened again with "Stop accepting". The run screen names the kind of review and counts failed calls apart. The Practice list shows formulas. Tab stays inside every dialog, and focus returns to the button that opened it. On a phone, opening a question in Practice brings its editor into view.

**On the four books.** All 929 exercises and exam questions were checked again with the new check, and 38 were flagged. Every real defect among them was corrected by the builder's own fix and passed the check afterwards. The books were republished from the builder (politost-books PR #35) with no hand edit of an exercise.

**Known and open.** The reviewer model's weekly limit can pause the second opinion. Chimica still writes some formulas with plain digits.

## What 0.7.0 added

Definitions, theorems and the other statements of a book are now boxes, as the reader draws them, and the exam section of a chapter no longer counts sessions.

- **Boxes** (#163). The builder reads, numbers, lints, previews and writes the box blocks of content format 1.3 (`:::definition`, `:::theorem`, `:::proof`, `:::example`, `:::mistake`, `:::remark`), with content-core 0.7.2. A box is written without a number, and the compiler numbers it with the bold labels of its kind in the chapter. In a chapter with a box, theorems, propositions, corollaries and lemmas share one counter. A book with no box compiles to the same bytes as before and keeps format 1.1. Section prompts ask for boxes, so new and regenerated sections come out boxed, while exercises and the exam section keep bold labels. The preview and the Manuscript draw the six boxes as the reader does, with the numbers the compiler gives them. Only the block editor's live preview shows a box without a number, because the source has none.
- **Lint for boxes.** Rule `box` reports what content-core finds in a section's boxes (unclosed, bad attributes or kind, empty, nested, an exercise inside, a body that repeats the label): errors are blockers, a repeated label is major. Rule `image-plain-text` (major) flags a `$` or a LaTeX command in the caption or alt text of an image, which the reader shows as plain text (#163). Rule `box-cut` (major) flags a box whose closing `:::` is followed by a paragraph that starts with a lowercase letter, the sign of a box closed in the middle of a sentence. Three such boxes in a converted book were found by reading and fixed by hand. On a copy of the live data the rule finds nothing in the 353 current sections of the five books, which have 832 box endings followed by text.
- **Converting the existing books** (#164). `npm run convert-boxes -- --project <id> [--chapter <n>] [--write]` turns bold-label statements into boxes. Code finds the labels and writes the boxes, and Sonnet only says where a statement ends when code cannot. On a labelled set of 147 statements, 145 ends were right and both wrong ones were marked uncertain. A section is written only if undoing its boxes gives the text back and it gains no lint finding and no content-core problem. It is a dry run without `--write`, and with it each uncertain box opens a minor issue. See [How a book is made](docs/WORKFLOW.md).
- **Better box ends and a repair of converted books** (#166). A figure no longer stops a statement: the statement runs past it and the figure is written right after the box. An end never falls inside a sentence, so not before a block in lowercase, not after a block that ends with a colon, and not between a sentence and its formula. Colon labels (`**Errore tipico:** …`) and labels with a qualifier (`**Esempio svolto in ambiente acido.**`, whose qualifier becomes the title) are converted, and the body after a colon label now starts with a capital when its first word is an ordinary word (not `pH`, `kg` or `x`). The same command repairs a book converted before: a box cut by a figure or in the middle of a sentence is decided again and can only grow. On the labelled set, now 191 statements, 190 ends were right and the wrong one was marked uncertain. The dry run on the live books grows all 8 boxes found cut by a figure. A fix no longer writes a label twice, and rule `label-repeated` (major) reports a repeated label, which the formatter removes with no model call.
- **Formula references inside a link** (this release). A section of Analisi 1 had `([{{formula:@o-piccolo-definizione}}](ref:section/…))`, and the published chapter showed `[{{formula:@o-piccolo-definizione}}](ref:chapter/6#p3)` as raw text, with no finding from the lint or from Validate. The compiler resolves references in one pass, in which the section link is a single token, so the reference in its text was never reached. Rule `formula-in-link` (blocker) now flags such an internal `ref:` link in section and question text, and the formatter replaces the link with its text, math and code included, both when a model's text is stored and when a fix settles the note. Whatever the cause, a `{{formula:@` left where the reader reads references (not in math, code or block attributes) is now a blocker of rule `formula-unresolved`. It is reported on the section that wrote it, with the place in the compiled file, and `npm run validate-all` checks published books for it too. On a copy of the live data both find only that passage of Analisi 1, in chapter 6.
- **Filing a finding from outside** (this release). `POST /api/projects/:id/issues` with `{ nodeId, quote, message, suggestion?, severity?, category? }` stores an open issue of source `filed` on a section or an introduction, so a finding from a review of the published books or from a reader goes through **Fix selected issues** and its checks instead of a hand edit. The quote must lie inside one block of the section's current text, which is why it should be one sentence copied from the builder. The severity defaults to major and the category to `correctness`, and only the chapter review's categories are allowed. Since 0.7.1 the Manuscript and the Review page also file one (see below).
- **Fixes from the release check** (this release):
  - Box notes are in English and say what to do, without the "Box block:" prefix. An unclosed box now says that everything after it in the section is read as part of the box.
  - Two new major notes. `box-indented` flags a box line with spaces before `:::`, which the reader shows as text. `fence-stray` flags a closing `:::` that closes nothing. An indented `:::formula` or `:::image` needs no note, because the compiler writes those fences at the start of the line.
  - The Manuscript shows such an indented box as text, as the preview does.
  - The Manuscript shows the numbers the preview gives, also in a chapter that mixes boxes and bold labels: each chapter is compiled once and cut at its paragraphs.
  - A display formula, numbered or not, scrolls as a whole and takes keyboard focus, so a wide formula on a phone, in a box or not, can be scrolled with the arrow keys. Before, a numbered one took focus but its inner KaTeX element was the one that scrolled.
  - On a phone, Enter on a block closes the evidence sheet the click opened, so the editor is not under it.
  - Review says "Select the minor note" when there is one.
- **The exam section** (#162). "Come viene chiesto all'esame" says how often the exam asks the chapter with one word computed in code (*quasi sempre*, *spesso*, *a volte*, *raramente*) and never counts sessions or mentions the papers the book was made from. Rule `exam-stats` (major) flags such sentences in an exam section. A chapter needs at least two exam questions to get the section. `POST /api/projects/:id/exam-guides` writes the exam sections of a book again.
- **Numeric check fixes** (#161), from CodeRabbit's review after 0.6.0. A unit written with spaces (`m / s`) is compared, `1{,}500` no longer recurses without end, a rounded print matches only if every value its digits allow does, and each stated value of a name counts on its own. On the exercise check's set of 304 cases no verdict changed.

## What 0.7.1 added

This release fixes lint and compile defects found in the published books, adds a way to report a problem from the app, and closes the app leftovers of 0.7.0. It closes #167, #96 and #101.

- **Report a problem** (#170). In the Manuscript the author selects text and files a finding on it. On the Review page, **Add a finding** does the same. Either way the finding can be added to Review, or added and fixed at once.
- **Eight findings of CodeRabbit's catch-up review of 0.7.0** (#169).
- **Graph findings in Review** (#172). The findings from Validate about a graph show in Review as minor notes on the graph's section.
- **Back to editing** (#172, #96). The button returns to the section you came from.
- **A skipped fix** (#172) shows as a warning on the run, with its reason.
- **History** (#172, #101). Each entry shows what changed.
- **A refused section fix** (#172) is retried once with the writer's model when the checks refuse it.
- **A flaky test** (#172). The `program.spec.ts` test no longer fails at random.

Fixes from the release check of 0.7.1:

- **A chapter introduction shows whole in the Manuscript.** Its compiled text no longer starts with the chapter's front matter, which showed as a line "chapter: 1 title: …" and pushed the last paragraphs out.
- **Add a finding takes a sentence copied from the page.** Bold, italics, links, inline formulas and formula references may be pasted as the page shows them, and the finding stores the sentence as written in the source. A formula matches what the browser copies from it (its MathML and HTML text). A fragment of one sentence is stored as that sentence, as in the Manuscript, and two consecutive sentences as both. Text that is in more than one place, as written or as shown, is refused with a reason that says so, also when it is a whole sentence written twice. Text the page adds outside a sentence, such as a box label or a figure number, still does not match.
- **History shows what a Restore changed**, against the text it replaced, and snippets are plain text: a box reads as its label and title, and bold and italic markers are gone outside maths and code.
- **The toast after Add and fix now** says "The fix has started.", which is true also when the fix then waits.
- **The run card on a phone** puts its status badge under the title instead of past the card's edge.
- **Review's row of minor notes** says "all selected" only when every note can be selected, because graph notes have no checkbox.
- **Quotes and History read as the page does.** A formula reference in a quote shows as its number, such as "(1.10)", or as "(formula)" when the number is not known there, and a link shows as its text. History draws the maths of its snippets. The stored quote stays the source text.
- **Add a finding's hint** says that the sentence may also be two that follow each other.
- **Graph notes link to Extras.** In Review and in the Manuscript, **Open in Extras** opens the list of graphs, because Extras cannot open one graph by itself.
- **A run that fixes issues is titled "Fixing issues"** in the run drawer, on the Run page and in its list of runs, older runs included. A rewrite of a selection stays "Regenerating".
- **The Usage table of a run** puts the model under its provider and fades its right edge while more columns are hidden, as the book tabs do.
- **An issue whose quoted text has changed or left the section** says so on its card in the Manuscript and in Review: "The text has changed since this was reported." when its paragraph is still found by the start of the quote, and "The quoted text is no longer in the section." when it is not.

Fixes to the lint, the compiler and the text tools (#171):

- **A web link whose text is a formula reference** keeps its address. When the formula is in another chapter, the reference used to become a link to the formula inside the web link, and the web address was lost. It now reads as the formula's number, "(4.2)", inside the web link.
- **`fence-stray`** also flags the `:::` after a directive the reader does not know, such as `:::tip`, which the reader prints as text together with its closing line. The note names the directive.
- **A double quote inside a box title** is named as the cause of the `box` note, which says to write quotes as « ».
- **Two new major notes.** `proof-repeated` flags a second `:::proof` right after the proof of the same theorem, which the reader draws on its own. `box-heading` flags a Markdown heading inside a box. content-core accepts both, so the notes come from the builder.
- **`exam-stats` reads the book's language.** An English exam section gets English patterns only, written so that the exam format ("two papers of 90 minutes", "calculators are allowed in all exams") is not flagged.
- **Formula keys offered to the writer** are those of the sections in the outline, as the lint and the compiler count them. A section removed from the outline keeps its keys only for the check that a new formula does not take one of them.
- **A proposition and a theorem with the same old number** both become boxes. `convert-boxes` and the `box` note now tell box ids apart by kind, as the compiler does with references, so "Proposizione 8.1" and "Teorema 8.1" each follow their own box.
- **`normalize-text --chemistry`** turns chemical formulas written with plain digits into maths in prose and into Unicode in figure captions and alt text (see [How a book is made](docs/WORKFLOW.md)). On a copy of the live data it changes 100 formulas in prose and 130 in figure attributes in 38 sections of Chimica di base, with no wrong conversion found by reading all of them.

## What 0.8.0 added

The writer teaches before it states and puts the solution of each worked example in its own block, which the reader folds, the builder reads the links on a deck's slides, Sources shows what the builder really got from each file, and the bugs found by the UX audit of 15 December and the quality audit of 17 December are fixed. The chapter-writing changes are in this release as merged on 11 December (#181), with the solution block of 21 December (#199). The shorter sections tried in quality rounds 4 and 5 are not: only their word counter is (#194).

### Teaching, not just stating (#177, #181)

An outside council of three models read three published chapters and found them correct but hard to learn from: formalism before the problem, examples that skip the steps students fail on, caveats inside the main sentence, mistake boxes that preach, and chapters that repeat examples and drift in notation. These changes answer it. [How a book is made](docs/WORKFLOW.md) describes each one.

- **A teaching plan per chapter**, made by the planning model before the sections are written: each section's opening question, what it owns and uses, an anchor example, one real exam question to solve in full, concrete misconceptions, and the chapter's notation. It is stored in `chapter_plans` (migration 12).
- **Teaching rules for the writer**: the question first, plain words before each definition, stepped examples, mistake boxes that show the wrong lines, edge cases in a "Casi particolari" remark, and "In breve" at the end of a method section. The fix and review prompts put edge cases in that remark too, and the chapter introduction opens with the question the chapter answers.
- **A student pass after the self-check**: a cheap model reads the section knowing only its prerequisites and lists where it gets stuck, and the writer is asked to fix only those places. The patch goes through the self-check's guards, and one that keeps the paragraph count but replaces more than half the words of a paragraph the student did not flag is refused. Smaller edits to other paragraphs pass, and so does any change to a paragraph of fewer than four words (a formula or a label). New role `student` and book option `studentCheck`, on by default.
- **A minor lint rule**, `example-handwave`, for phrases that skip steps inside a worked example.
- **The register of a university textbook** (prompt version 28). The first version of the teaching rules (prompt version 27) asked for sentences of about 35 words at most, and the prose came out choppy and school-like: on 16 test sections it averaged 12 words per sentence, against 30 in the published books and 34 in professors' notes. The writer is now asked for the connected sentences, precise terms and full hypotheses of a university text, with no word count. The student reader's `dense` kind means a passage whose logic cannot be followed, not a long one, its patch no longer splits sentences, and the lint rule `sentence-long` is gone.
- **`npm run redraft`** writes chosen sections again on a copy of a data folder and saves the text and the task results, for comparing a prompt change with the published book.

### Worked solutions in their own block (#199)

- **The solution of a worked example in its own block** (content format 1.5, content-core 0.9.0, prompt version 29). An example that sets a problem gives the statement first and ends with the worked solution in a `:::solution` block, which the reader folds under a "Svolgimento" row. An example that only illustrates an idea has none. The lint, the formatter, the compiler and the guards of fixes read the solution's text as the rest of the box, and a fix that takes a solution out of its block is refused.
- **The preview folds proofs and solutions** as the reader does: closed at first under "Dimostrazione" or "Svolgimento", opened with Mostra. In the Manuscript a click on the folded row opens the fold and not the evidence.
- **`specVersion` 1.5 only where needed.** A book with at least one solution declares 1.5, a book with boxes and no solution keeps 1.3, and any other book 1.1.
- **Publish the reader first.** A reader older than content-core 0.9.0 refuses a `.ptsb` of format 1.5 whole, not just its solutions. So the reader built with content-core 0.9.0 must be live on the books site before any book with a `:::solution` is published there. Books published before this release have no solution and keep their old `specVersion`, so they open in either reader.

### Slide links and the new Sources screen (#185, #186)

Slide decks often link to material that is also part of the exam. Sources follows wireframe round 1, direction A (`mockups/ux-1/`), approved on 15 December.

- **Links on each slide.** When a PDF, Word or PowerPoint file is read, its link annotations and the addresses printed on each page are stored, with no model call and nothing fetched (migration 13). A rule ticks printed addresses and leaves out mail addresses, social and video sites, login pages, course platforms, home pages and links hidden behind words. The owner ticks the ones to read.
- **A read link is a source.** It becomes a theory source tied to its deck and slide, so Prepare, evidence and the writer use it like any other file. A cover page that offers a PDF offers the document, and the owner picks the pages the slide names, the whole document or neither. A dead link offers its copy at the Internet Archive, a blocked site accepts the owner's saved PDF, and a failed link can be read again.
- **Adding a file no longer starts a run.** The file is stored, its text read and its links found on this computer. AI work starts only from a button that says first what goes to which model: "Read N slides and M links" and "Map topics", the one name for the step that turns sources into topics.
- **What was read, slide by slide.** Each file is a card with a grid of its slides or pages: read, text garbled, image only, reading, could not be read, read with AI. A slide opens on its own screen with its image, text and links. Text broken by substituted glyphs is now detected, and `npm run eval:garbled` measures that check on a labelled set.
- **References** show the address of a read link when the link is marked public. A page read from the web is marked public unless the builder found a login wall, and the owner can clear the mark for each link.

### Fixes

- **Seven bugs from the UX audit** (#183). The Outline asks before unsaved edits are lost and offers no second start while it is being planned. On a phone, Practice jumps to the editor. Add link starts in Address and adds `https://` to a bare address. Uploading a file the book already has says so and starts nothing. An unknown book links back to All books. The books list counts only sections still in the outline.
- **The quality audit of 17 December** (#187 to #191, #193). A run cancelled while Retry or Resume was pressed no longer shows "Running" with nothing happening. Deleting an exercise deletes its review issues, so export is not blocked by a question that is gone. A forced chapter introduction that becomes a proposal keeps the lint issues of the author's text. A redraw that runs again after a restart reports the drawing it already made. Web pages are converted in a worker thread stopped after 10 s, so a broken page cannot freeze the service. `npm run backup` keeps a backup taken while the service writes, and always removes its snapshot. A book or source cannot be deleted while a task works on it. Web research refuses every MCP tool.
- **Found by the release check's testers.** Sources says "Printed on the slide" for an address the slide prints, names the model a run moves to when the first cannot answer, and says when Map topics waits for the author. A link to a video site is not read: its page holds only a player and the site's menus. Deleting a file names the sources read from its links that go with it. The book format's reasons for refusing an SVG are shown in English and in full. An archived book can be restored from All books. The Run review button in Review's empty state no longer starts a second review while one is under way.
- **Eight findings of CodeRabbit's catch-up review of 0.7.1** (#176).
- **The graph check no longer drops a correct graph by chance** (#175). On the live Chimica book three full `check-graphs` runs each failed one correct graph, a different one each time. A failed derivation is now confirmed by a second checker call made from scratch, and the graph fails only when both fail. A later derivation clears a trace whose data differed only when it compares that trace and matches, and a third call decides when the second compares nothing. The comparison also skips a single point where the checker's curve is undefined between two where it is defined (0/0, or log 0 at the equivalence point of a titration), and it holds a trace that fills a small part of the y window to 2% of its own values, so oil drawn with ρ = 900 beside mercury is caught. On a copy of the live data, Chimica, Fisica 1 and Analisi 2 (56 graphs):

  | | Before | After |
  |---|---|---|
  | Correct graphs failed | 2 of 280 checks in 5 full runs (a bond-length bar graph and the limits in the Gibbs graph) | 0 of 168 checks in 3 full runs |
  | Planted errors caught (15 errors in real graphs, 3 runs each) | 42 of 45: oil drawn with ρ = 900 passed every time | 45 of 45, each failed by both derivations |

  The bond-length graph of Chimica shows values its section does not state, so the check cannot verify them: 8 derivations in 9 answer "nothing to compare", and the ninth is overturned by its second derivation.
- **`normalize-text` leaves alone a section taken out of the outline** (#175), in every pass including `--chemistry`. It used to rewrite such a section, and the lint then opened an issue on it that nobody could fix, because the editor refuses to save a section that is not in the outline.
- **The catch-up review of the Sources screen** (#198). A page of a file left out of the book never goes to the vision model, even when the file is left out while its page renders. The docs say which steps upload files to NotebookLM and send page images to the AI tools. A later reading clears an old page or link failure, a cancelled Map topics stops waiting, and identifiers in code no longer count as broken words. A slide whose reading with AI failed says so, and the advice is to delete the file and add it again.
- **Found by the release check of 0.8.0.** Report a problem works on a book whose outline was never approved, because it looks the section up in the outline the Manuscript shows, as Validate's labels now do. A `:::solution` outside any example is a lint blocker, because the reader prints it as plain text.
- **Found by CodeRabbit's review of the release.** A chapter's practice leaves out the exam questions it holds from a source excluded since, so the refused page reading no longer fails the run. A fix of a section in an outline not approved yet stores the text as a section, not as a chapter introduction.
- **Small items of the release check.** These were fixed after the first preview:
  - **Export:** a refused draft names the section and the line in the author's own text, in English. Each export says which book format it wrote, a finding is listed once, and Approve and export is off with the reason until an outline is approved.
  - **Sources:** the last card names what is still unread. A link that no longer exists can be read again, a mail address can only be left out, a page read from a link opens its text, and a damaged PDF, Word or PowerPoint file is called damaged. A Word or PowerPoint file deleted while it is converted leaves no PDF behind.
  - **Manuscript:** the highlight of a block has the same space on both sides, a `:::` block left open says so while it is edited, and Report a problem stands beside the text or at the bottom of the window.
  - **Autosave:** a `:::` block or a formula that was saved on a pause before its closing line was typed no longer takes the text below it away. The next save used to replace that text too, and only History had it. This went back to the first autosave (#15).
  - **Keep my version**, when the section changed in another tab: a block that was changed there too is replaced only when it is the only change. Otherwise the draft is added and nothing is removed.
  - **Uploads:** one refused file no longer keeps the others of the same upload out, and the message names each file that was not added.
  - **Outline and Review:** saving over an approved outline says that it needs approval again. A review that waits says what for.
  - **Pages for a book, chapter, section or slide that does not exist** have their own title and a way back.
  - **Numbers of questions:** Practice names an exercise E1.1 and an exam question X2025-1, as Export and the reader do. Extras gives the number of the section a figure is in (#103).
  - **Two equal blocks:** Keep my version picks the one with the same blocks around it. When that does not tell them apart, the draft is added and nothing is removed.
  - **The open editor:** a block saved as two is not shown a second time under it, and the editor closes when a restored version no longer has its block. An emptied block says that it is not saved, and the markup of a figure says that its caption is changed in Edit figure.
  - **Report a problem** follows its line when the evidence closes or the page scrolls, and never covers it.
  - **Wide formulas** fade at the edge they scroll towards, as in the reader, and stay inside their card in History and Review.
  - **Phones and keyboard:** a phone shows no keyboard hints, the open tab stays in view, and Space closes the evidence it opened.
  - **Code in the text** counts as one error in Export for each block, not two.

### Dependencies and checks (#195, #199)

- **content-core 0.9.0** (content format 1.5) adds the `:::solution` block above. The rollout rule is in the same section.
- **content-core 0.8.0** (content format 1.4, no new syntax) checks every SVG figure. The builder runs the same check when a figure is uploaded or drawn, so the author learns it then and not at export, and it refuses an uploaded SVG nested more than 200 levels deep before that check parses it. Figures keep their name in `<title>` only, because a backslash in an attribute (a SMILES stereo bond, a LaTeX plot title) is refused. All 372 SVG files in the owner's data pass the new check.
- **cli-funnel 1.1.0.** Web research starts none of the owner's MCP servers (`strictMcp`), on top of refusing their tools.
- **Node.** jsdom, which content-core needs in Node, supports 24.15 or a newer 24, 22.22.2 or a newer 22, or 26 and up. `npm run doctor` checks the version before it loads anything else.

### Tools

- **An evaluation harness** (#178, #180) compares book sections blind against other versions and against texts written by people.
- **A word counter** (#194). `npm run redraft` reports each section's words of prose (`budgetWords`) next to the upper figure of its depth's range, as information. The builder does not shorten sections, because the two quality rounds that held sections to that figure (rounds 4 and 5) lost rigour the juries noticed. The evaluation harness keeps the code and reports of those rounds.

## What changed after 0.8.0: the redesign

Live on the owner's instance since 2 January 2027 (#215, pull requests #218 to #221, #223 and #226). The version number is still 0.8.0-alpha.

- **Six steps.** Every page of a book shows Setup, Sources, Outline, Write, Review and Export, what the book waits for and one next action. The list of books puts those that wait for the author first.
- **Setup, Sources and Outline** fold what is done and open what needs the author. A section without source material needs a choice before the outline is approved.
- **Write** has two views, Chapters and Questions. An AI rewrite is applied at once, with before and after, Undo and Keep. It waits for Apply when the section changed while the AI was writing, or when a check stops it, for example because it would cut more than a fifth of the section. Figures, code examples and graphs are in Extras, behind a link.
- **Review** groups the findings by kind of problem, and a group is answered together. A fix asked for while another fix job runs joins the queue. Each job has a page with its progress.
- **Export** makes the final book once the outline is approved, every finding has an answer and the package check has no errors, and it lists what changed since the last one. A draft needs none of these, only a file the reader can open.
- **Text that leaves the outline is kept.** Approving an outline without a written section names it and asks. Removed sections puts it back with its text, questions and history.
- **Two windows on the same text** never overwrite each other: the second save is refused, and both versions are on screen.

Migrations 18 to 20 only add tables and columns. A book needs no conversion.

## Decisions that still explain the design

- **Antigravity is a fallback.** Gemini through Antigravity took 4 to 5 minutes and about 90k input tokens per call, because the CLI runs a whole agent each time. Batch roles default to GPT-6-Luna.
- **Graphs ship as Plotly data.** The reader's `function` graphs understand only `x`, digits and `+ - * / ^`, so `sin(x)` draws nothing. The builder samples curves with a whitelisted evaluator and ships `plotly` graphs.
- **Exports contain only chapters with text.** Chapters keep their outline numbers, so formulas stay `6.x`. Links into chapters not yet written become plain text with a minor warning.
- **Missing official solutions are written and checked.** The writer solves the exam question and the reviewer checks it.
- **Unreadable exam questions leave the book** until you type the question in.
- **A solution is a blocker only when the independent result differs.** Gaps in the reasoning keep the severity the reviewer gives them.
- **Fixes apply directly.** On 7 October, fixes left as proposals never converged: 288 proposals were written, a later fix replaced 243 of them, and the loop used about 10M input tokens. Fixes now go through guards and a cheap check, and a fix that would remove more than a fifth of a section stays a proposal. On 11 November, reviews and fixes had used 75M of 132M input tokens on four books, which led to the narrower reviews of 0.4.0.
- **A review reads only what changed.** Every review used to re-read the whole chapter and report a different handful of old passages each time. On Fisica 1, about 80% of the issues in the second and third reviews were in text that earlier reviews had already read, so running a review never brought the count to zero.
- **Exam questions have no hints**, as in the real exam.

## Known limits

Not working or not tested:

- **Real exam papers of an electronics course** have not been through the splitter. It was tested on Analisi, Fisica and Chimica papers and on a paper written for the acceptance run.
- **A lab example you edit by hand ships unchecked.** An edited graph is checked again when you save it, but an example goes back to draft because running it needs the sandbox, and a draft example is exported.
- **The builder's look follows an older version of the reader's design.** The colours, type and figure plate follow the reader's tokens, but components added to the reader since then are not in the builder.
- **Four calls still return long text inside a JSON string**: the generated exercises, the written-out missing solution, the **Fix with AI** rewrite of a question, and the chapter introduction. A backslash before `n` or `t` in them could still be misread as a line break. The draft, its repair, the lab example, the fixes, the exam readers and the formatting repair of question text answer in plain text.
- **The reviewer does not read exam questions.** A wrong exam solution is found by the solution check, not by the chapter review.
- **DOCX, PPTX, Markdown and web links** pass their unit tests (LibreOffice conversion, safe fetch) but were not part of the real book runs. A Markdown exam paper was split in the acceptance run only.
- **Drawings and photos are checked by a model, not by a person.** A drawing can compile and still be wrong in a detail, so look at each one. In the acceptance run both circuits had the right wiring, and one had a doubled wire next to the input.
- **The sandbox for Python, MATLAB and drawings** cannot block the network on Node 24, and it caps memory only where `/proc` exists (Linux).
- **Quiz items** are examples of level and style, not book content, because the reader has no multiple-choice format. The Fisica quiz file splits into 573 items but has no answers: its right options are only highlighted in the PDF.
- **Outside research** is a per-section action ("Find outside sources") and not part of Generate. AI image generation is not implemented.
- **A book with Python on may get no lab example.** The picker chose none in the acceptance run, although a Python book is meant to get one per chapter.
- **The number of rounds to a clean review** was measured on Analisi (three rounds after the fix change) and on the small Elettrotecnica chapter (one fix round), and is not known for the other books yet.
- **The exam header clean-up knows a fixed list of labels**: Corso, Corso di Laurea, Prova, Durata, Nome e cognome, Matricola, Data, Docente and Anno accademico. A paper whose header table uses other labels keeps those cells at the end of the previous paper's last solution.
- **The new plain-text exam reader has not read a real session yet.** Its parser and its guard have tests, but the acceptance run used sessions read before the change.
- **The box converter finds labels only.** An unlabelled proof, such as a paragraph that starts "L'idea: …", stays a paragraph.
- **A converted statement can keep its bold label.** When two referenced statements of one kind in a section have the same number, the second stays a label, and `convert-boxes` lists it. A label that is the subject of its sentence (`**Errore tipico** è applicare …`) stays bold too, because the box would start in the middle of the sentence.
- **A figure is never inside a box.** The figure tools address a figure as a block of its own, so a statement that goes on past its figure gets the figure right after the box.
- **Interactive graphs are not drawn in the Builder.** Review and Extras show a graph's data and its checks. The curve itself is drawn only in the reader.
- **Write numbers sections from 1.1, and the reader counts the introduction of a chapter as 1.1.** The same section can therefore have two numbers.
- **Validate does not run `exam-stats`.** Validate and `npm run validate-all` lint the compiled book, which does not record which section is the exam section. The rule runs when a section is drafted, saved or fixed.
- **The NotebookLM login** on the owner's server lives in a Chrome profile that a cron job refreshes every 6 hours. If Google forces a new sign-in, repeat the steps in [Setup](docs/SETUP.md#notebooklm).

Small shortcuts, each with a comment in the code that says how to upgrade it: a proof is recognised by its box or its label (`pipeline/align.ts`), a symbol without a subscript is left out of the exam symbols (`pipeline/exam.ts`), a heading of an unusual shape is not shown to Split with AI (`pipeline/examSplit.ts`), a figure issue that quotes a paragraph counts as asking for a missing figure (`pipeline/review.ts`), and enrichment edits are told apart by comparing stored texts (`pipeline/enrich.ts`).

## Tests and CI

`npm test` runs 392 content tests (390 pass and 2 are skipped because they need two real books that are not in the repository), 1,346 service tests (in CI, 7 are skipped because they need LibreOffice or real course files) and 61 web tests. `npm run test:e2e` runs 343 Playwright tests against a real service with no model calls. GitHub CI runs typecheck, unit tests, the web build and the end-to-end tests on the Node version in `.nvmrc` (24).

The figure renderers have a snapshot test, and every code block in the drawing cheat sheets is compiled by a test, so a sheet cannot go stale.

## Dependencies

| What | Version |
|---|---|
| Node | 24 (`.nvmrc`). Supported: 24.15 or a newer 24, 22.22.2 or a newer 22, or 26 and up, as jsdom requires |
| TypeScript | 7.1 |
| Fastify | 5.12 |
| React, Vite | 19.3 and 8.4 |
| content-core | 0.10.0 (content format 1.6), which checks SVG assets with jsdom's DOMParser in Node |
| KaTeX | 0.19 |
| cli-funnel | 1.2.0 |
| numbl | 0.4.24 (the reader pins the same version) |
| MuPDF | 1.28 |
| Pyodide | 314.0 |
| Typst compiler (`typst-ts-node-compiler`) | 0.7.0, which bundles Typst 0.14.2 |
| resvg | 2.6.2 |
| openchemlib | 9.26 |

The Typst packages and Python wheels of drawn figures are pinned by SHA-256 in `scripts/fetch-figure-packages.mjs` and updated together with the compiler.

Model calls go through cli-funnel. When an answer fails validation on Claude Code, Codex or Antigravity, the repair turn continues the same conversation and sends only the problems. Antigravity runs over agy's ACP server (agy 1.5.0 or newer), so it reads images and is asked for JSON in the prompt instead of through `--json-schema`. Claude Code and Codex report their limits with a reset time, which sets how long a provider stays out of first place and how long the queue waits, and Codex's usage windows are read at most once a minute.

## Independent reviews

GPT-6.1-Sol reviewed each milestone of the first build through `codex exec`. The first review of the backend found 18 issues, one a blocker (Python isolation). The second confirmed 16 of the 18 fixes and found 15 new issues, no blocker, and all were fixed with regression tests. Pull requests since then are reviewed by CodeRabbit, which is asked for on each one.

## Running the owner's instance

The service runs on the devbox as the systemd user service `smartbuilder.service`, in LAN mode with the default data folder. It has been a service since 13 October, so it survives a reboot. After pulling a new version, restart it with `systemctl --user restart smartbuilder`, which rebuilds the web app first. The access token is in `~/.local/share/politost-smart-builder/lan-token` and the log is `service.log` in the same folder.
