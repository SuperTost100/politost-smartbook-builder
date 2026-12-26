# Mockup feedback

Tost's verdicts on each mockup round of the redesign, newest round first. A decision he leaves open carries over to the next round.

## UX round 2: a book that is already written

Round 2 is in `ux-2/index.html`. Tost answered its six questions (Q1 to Q6 in the "Decisions" panel) on 2026-12-26 and chose the recommended option each time.

| Question | Screen | Verdict |
|---|---|---|
| Q1 Where the questions live | Write | Inside Write, which gets two views, Chapters and Questions. The path stays at six steps. |
| Q2 How Review groups findings | Review | By kind of problem (A), with one answer for a whole group. |
| Q3 What the final export waits for | Export | Every finding must be fixed, accepted as it is, or dismissed. |
| Q4 An AI rewrite he asks for | Write | Applied at once when it passes the checks, with before and after and Undo. |
| Q5 Fix while another fix job runs | Review | The new fix joins the queue. |
| Q6 The list of questions | Write | Folded by chapter and topic (A), with the count against the target. |

Nothing from round 2 is left open.

### Refreshed on 26 December 2026

The wireframes were redrawn after an audit of the live book "Tecnologie Digitali" on 2026-12-26, made while a fix job was running. The book has 13 chapters, 76 sections, 45 sources with 2481 pages, 240 exercises, 40 exam questions and 404 findings, of which 45 were open. The mockup shows it with these counts, but the names of its files, chapters and sections are placeholders. A fourth book, Algebra Lineare e Geometria, is an invented example of a book that stopped for the approval of chapter 1.

The round now has 31 screens: 9 are new, 4 changed, and the screen list in the bottom bar marks both. Each is drawn for desktop and phone.

The 15 decisions of the first version became 6 open questions and 17 notes. A note (N1 to N17) is a point drawn as recommended that needs no answer, and Tost can still ask for another way. Only Q2 and Q6 are drawn both ways, with the A and B switch in the bottom bar.

Which finding of this audit each screen answers:

| Finding of the audit | Screens | How |
|---|---|---|
| 1. Review has four actions that look alike, raw labels such as "blocker / verification / solution / open", and quotes cut inside a formula | Review: a fix job is running, Review: one finding in plain words, Review: 20 findings wait | Fix is the only filled button. The three checks and "Add a finding" sit in one block at the end, each with a line that says what it reads (N11). A finding says where it is, what is wrong, who found it and whether it is "Must fix", "Major" or "Minor", and its quote is shown as in the book (N12). |
| 2. Findings that were being fixed looked like the others and were still ticked | Review: a fix job is running, Books, Write: passages being fixed | Review has a "Being fixed" tab. A finding in the job has no tick box and no answer buttons, and no Fix button counts it. The card of the book and the chapter list show "AI working" and "in the queue" (N13). |
| 3. The Run screen lists "Fix 3 issues" without names, and the top bar and the Run screen name the job differently | Job: fixing 39 findings, Job: done | The page of a job opens from the line in the top bar and has the same name as that line (N8). It names the section or the exercise of every piece of work: in work now, next, done, could not be fixed. It says how much is left, and Pause and Stop say what they do (N14). |
| 4. Practice puts about 60 topic counters before the list | Questions: 828 exercises | The counters are folded by chapter and topic (A) or into one line above the list (B). This is open question Q6. |
| 5. Sources is 21 screens long, Setup 14 and Outline 12 | Sources: 45 files, folded, Setup: one line per group, Outline: 76 sections, folded | Each opens folded and keeps the structure of round 1 (N17). At 1440 by 900 they are 1.6, 1.2 and 1.5 screens long, and at 390 by 844 they are 2.5, 1.9 and 2.4. |
| 6. A book once waited 10 hours for the approval of chapter 1 without anyone seeing it | Books, Write: chapter 1 waits for your approval | The wait is written at the top of the card of the book, under the path and in the block with the next action, each time with how long it has lasted (N3). No alert goes to the phone, as Tost chose on 2026-12-26. |
| 7. The books list said "updated 17 hours ago" about a book that was changing and offered "Fix 45 issues" while they were being fixed | Books | The card names the running job and how far it is, the date is the last change of the text, and no button offers what the job is already doing (N2). |

The audit also asked that no screen need the whole book for its first view, because Tost often works on a link of 2 to 10 Mbit/s. The "Decisions" panel now ends with "What each screen loads first", which lists for every screen what it loads at once and what waits until he opens it.

How the old decision numbers map to the new markers:

| Old | New | What happened |
|---|---|---|
| D1 | N1 | Drawn as recommended |
| D2 | Q1 | Still open |
| D3 | N4 | Drawn as recommended |
| D4 | N5 | Drawn as recommended. Variant B, the sources beside the text, is no longer drawn |
| D5 | N6 | Drawn as recommended |
| D6 | N7 and Q4 | Fixes are a note. What happens to a rewrite that Tost asks for is open |
| D7 | N8 | Drawn as recommended |
| D8 | N9 | Drawn as recommended |
| D9 | Q6 | Still open, drawn both ways |
| D10 | N10 | Drawn as recommended |
| D11 | Q2 | Still open, drawn both ways |
| D12 | Q3 | Still open |
| D13 | N15 | Drawn as recommended. Variant B, the findings listed in Export too, is no longer drawn |
| D14 | N11 | Drawn as recommended, now with three checks |
| D15 | N16 | Drawn as recommended |

Q5 (what Fix does while another fix job is running) is new, and so are N2, N3, N12, N13, N14 and N17.

### What round 2 changed

Round 2 draws the screens a written book needs: the books list, the chapters and the questions in Write, Review, Export and the page of a job. Besides the two books of the refresh it uses Calcolo Numerico (MATLAB), with 20 findings that wait for an answer, and Analisi Matematica 1, with 1000 questions.

How the round 1 verdicts were applied (the Q numbers in the left column are the questions of round 1, and the markers in the right column are those of round 2):

| Round 1 verdict | Where round 2 applies it |
|---|---|
| Q1 A numbered path with one next action per screen | Every screen of a book has the six steps at the top, a line that says at which step the book stands, and one block at the end with the next action. The step where the book stands has a ring, also while you look at another step. |
| Q1 Each book's card carries its open points | The books list puts the books that need you first, each as a card with its open points and one button for the next action. The other books take one line each (N1). |
| Q4 AI work starts from a button that says what is sent where | The buttons that start AI work say what they send: "Fixing it sends 4 sections to Claude", "Sends the page of the exam PDF to Claude". |
| Q7 One name for one thing | A running job has one name in the top bar, on the card of the book, on the step, in the chapter list, on the passage and in Review (N8). The checks are "Check what changed", "Check the whole book" and "Check against the course program" (N11). |
| Q9 On the phone a detail opens as its own screen | A question opens as its own screen on the phone, and the chapter list folds to one line. |
| Q10 Today's look stays | Grey boxes, no colours and no font work, as in round 1. The step names are unchanged, and the questions are drawn inside Write (Q1). |

Which findings of the earlier audit each screen answers (F1 to F24 are the findings of the audit of a written book, made on 2026-12-15):

| Screen | Audit findings | How |
|---|---|---|
| Books list | F15, F19 | The card says the step, the open points and the next action, so finished books no longer look alike, and the counts add up (N1). Picking a book opens it at the step where it stands. |
| Write, chapters | F2, F11, F18, F23 | A tap selects a passage and shows four labelled actions, and the sources open only on request, under the passage (N4, N5). A source note says "Quote found in the source" with the file and the page, and can be marked "This source doesn't say this" (N6). The section tools have labels and the keyboard hint is gone. The source marks sit under their passage. |
| Write, a change by the AI | F3, F4, F13 | The passage says "AI working" and is locked while the AI works (N8). The result is marked "Changed by AI" and shows the rendered text before and after, compared by whole words, with Undo and Keep (N7). History lists the versions and opens each one the same way (N9). |
| Write, questions | F1, F7, F17 | The 828 exercises are folded by chapter and topic (A) or shown as one list of 25 per page (B) (Q6). "Needs a look" filters the garbled, unsolved and unassigned questions and the ones whose topic was removed from the book (N10). A question opens beside the list on desktop and as its own screen on the phone. |
| Review | F5, F6 | Findings are grouped by kind of problem (A) or by chapter (B), one line each, and nothing is ticked when the page opens (Q2). The three answers are explained at the top (Q3), the checks have plain names (N11), and each finding has "Open in the text". A fixed finding shows what changed, and no revision ID appears. |
| The page of a job | F16, F24 | The Run list and the Run page are drawn as the page of a job, with a name for every piece of work (N14). |
| Export | F9 | Findings live in Review, and Export shows their count with a link (N15). The final export waits until every finding has an answer, while a draft export is always possible (Q3). Export lists what changed since the last export (N16). |
| Book not found | F14 | The page says the book was not found and offers the books list. |

Round 2 answers three findings only in part. For F8 each section ends with links to the previous and the next section, but the reader preview is not drawn. For F12 the chapter list shows only the sections of the current chapter, which shortens the way to the text, but the keyboard path was not tested. F14 has no drawing for an unknown chapter in the preview.

Four findings are left for a later round because their screens are not in this one: F10 (graphs and code examples edited as JSON), F20 (the figure dialog), F21 (Connections) and F22 (the phone top bar outside a book).

## UX round 1: starting a book

Tost answered on 2026-12-15 with "yes to all", which accepts the recommendation written under each question. The questions and the decisions they refer to (D1 to D12) are in the "Decisions" panel of `ux-1/index.html`.

| Question | Screen | Verdict |
|---|---|---|
| Q1 (D1) Structure | Whole app | Direction A: a numbered path (Setup, Sources, Outline, Write, Review, Export) with one next action per screen. Each book's card in the books list also carries B's list of open points. |
| Q2 (D5) Cover pages | Sources | When a linked page only offers a document, the document is offered under the link. Only the pages the slide names are read by default, and "the whole report" is the other choice. |
| Q3 (D6, D7) Links that can't be read | Sources | A dead page offers an archived copy from the Internet Archive and asks before using it. For a site that blocks automated readers, Tost saves the page as PDF and adds the file to that link. |
| Q4 (D3) When AI work starts | Sources | Adding a file only reads it on this computer. AI reading, the NotebookLM upload and Map topics wait for one button that says what is sent where. |
| Q5 (D2) New book form | New book | Six questions (title, course, language, kind of course, how the exam works, the course program). Everything else sits under "More options" with defaults. |
| Q6 Humanities books | New book, writer | A "Humanities and social sciences" kind of book with its own rules, built as its own piece of work after the link feature and tested on the Mazali course. |
| Q7 (D4, D8) Reading state and one name | Sources, slide detail | Each slide and link shows what happened to it: read, text garbled, needs AI reading, or could not be read with the reason. The step is called "Map topics" everywhere. |
| Q8 (D9, D10, D11) Outline | Outline | Each section shows the slides and pages it comes from. A section with no material needs one of three choices before approval: add sources, allow outside material, or remove it. Edits save as you type. |
| Q9 (D12) Phone | Sources, outline | A slide opens as its own screen, the slides are a grid and the chapters fold. |
| Q10 The look | Whole app | Today's look stays while the structure changes. Issue #120 (the reader's new design) is its own round after the UX rounds close. |
| Q11 Next round | Manuscript, review, practice, books list | Drawn as round 2 while the link feature is built. |

Nothing from round 1 is left open.
