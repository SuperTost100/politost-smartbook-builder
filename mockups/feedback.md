# Mockup feedback

Tost's verdicts on each mockup round of the redesign, newest round first. A decision he leaves open carries over to the next round.

## UX round 2: a book that is already written

Round 2 is in `ux-2/index.html` and waits for Tost's verdicts on its 15 decisions (D1 to D15 in the "Decisions" panel), so this section has no verdict table yet.

### What round 2 changed

Round 2 draws the screens a written book needs: the books list, the chapters and the questions in Write, Review and Export. It uses two real books, Calcolo Numerico (MATLAB) with 20 findings that wait for an answer and Analisi Matematica 1 with 1000 questions, and every screen is drawn for desktop and phone.

How the round 1 verdicts were applied:

| Verdict | Where round 2 applies it |
|---|---|
| Q1 A numbered path with one next action per screen | Every screen of a book has the six steps at the top, a line that says at which step the book stands, and one block at the end with the next action. The step where the book stands has a ring, also while you look at another step. |
| Q1 Each book's card carries its open points | The books list puts the books that need you first, each as a card with its open points and one button for the next action. The other books take one line each (D1). |
| Q4 AI work starts from a button that says what is sent where | The buttons that start AI work say what they send: "Fixing it sends 4 sections to Claude", "Sends the page of the exam PDF to Claude". |
| Q7 One name for one thing | A running job has one name in the top bar, on the step, in the chapter list and on the passage (D7). The two checks are "Check what changed" and "Check the whole book" (D14). |
| Q9 On the phone a detail opens as its own screen | A question, and the sources of a passage in variant B, open as their own screen on the phone. The chapter list folds to one line. |
| Q10 Today's look stays | Grey boxes, no colours and no font work, as in round 1. The step names are unchanged, and the questions are drawn inside Write (D2). |

Which audit findings each screen answers (F1 to F24 are the findings of the audit of a written book, made on 2026-12-15):

| Screen | Audit findings | How |
|---|---|---|
| Books list | F15, F19 | The card says the step, the open points and the next action, so finished books no longer look alike, and the counts add up (D1). Picking a book opens it at the step where it stands. |
| Write, chapters | F2, F11, F18, F23 | A tap selects a passage and shows four labelled actions, and the sources open only on request (D3, D4). A source note says "Quote found in the source" with the file and the page, and can be marked "This source doesn't say this" (D5). The section tools have labels and the keyboard hint is gone. The source marks sit under their passage. |
| Write, a change by the AI | F3, F4, F13 | The passage says "AI working" and is locked while the AI works (D7). The result is marked "Changed by AI" and shows the rendered text before and after, compared by whole words, with Undo and Keep (D6). History lists the versions and opens each one the same way (D8). |
| Write, questions | F1, F7, F17 | The 828 exercises are folded by chapter and topic (A) or shown as one list of 25 per page (B) (D9). "Needs a look" filters the garbled, unsolved and unassigned questions and the ones whose topic was removed from the book (D10). A question opens beside the list on desktop and as its own screen on the phone. |
| Review | F5, F6, F16 | Findings are grouped by kind of problem (A) or by chapter (B), one line each, and nothing is ticked when the page opens (D11). The three answers are explained at the top (D12), the two checks have plain names (D14), and each finding has "Open in the text". A fixed finding shows what changed, and no revision ID appears. |
| Export | F9 | Findings live in Review, and Export shows their count with a link (A) or lists them too (B) (D13). The final export waits until every finding has an answer, while a draft export is always possible (D12). Export lists what changed since the last export (D15). |
| Book not found | F14 | The page says the book was not found and offers the books list. |

Round 2 answers four findings only in part. For F8 each section ends with links to the previous and the next section, but the reader preview is not drawn. For F12 the chapter list shows only the sections of the current chapter, which shortens the way to the text, but the keyboard path was not tested. F14 has no drawing for an unknown chapter in the preview, and F16 has none for the Run list.

Five findings are left for a later round because their screens are not in this one: F10 (graphs and code examples edited as JSON), F20 (the figure dialog), F21 (Connections), F22 (the phone top bar outside a book) and F24 (the Run page).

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
