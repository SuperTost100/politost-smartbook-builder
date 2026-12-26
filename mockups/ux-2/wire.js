/* UX round 2 wireframes: a book that is already written. Refreshed on 26 Dec 2026 with the audit of a live book.
   One state object, drawn again after every action. */
(() => {
  'use strict';

  /* ---------- data, taken from the real books of the two audits ---------- */
  const BOOKS = {
    calc: { t: 'Calcolo Numerico (MATLAB)', src: '7 sources', wr: '26 sections, 88 questions', last: '22 Oct 2026', file: 'calcolo-numerico-matlab', size: '215 KB', ch: '5 chapters, 26 sections', q: '78 exercises and 10 exam questions', nq: 88, nsec: 26, def: '4.3', drawn: 'section 4.3' },
    an1: { t: 'Analisi Matematica 1', src: '16 sources', wr: '56 sections, 1000 questions', last: '4 Dec 2026', file: 'analisi-1', size: '752 KB', ch: '11 chapters, 56 sections', q: '828 exercises and 172 exam questions', nq: 1000, nsec: 56, def: '1.1', drawn: 'sections 1.1 and 4.4' },
    /* The live book of the audit of 26 Dec 2026. Its counts are real. Its chapter, section and file names are placeholders. */
    td: { t: 'Tecnologie Digitali', src: '45 sources', wr: '76 sections, 280 questions', ch: '13 chapters, 76 sections', q: '240 exercises and 40 exam questions', nq: 280, nsec: 76, def: '7.2', drawn: 'section 7.2' },
    alg: { t: 'Algebra Lineare e Geometria', src: '2 sources', wr: '5 of 31 sections', ch: '7 chapters, 31 sections', q: 'no questions yet', nq: 0, nsec: 31, def: '1.1', drawn: 'section 1.1' },
  };
  const STEPS = ['Setup', 'Sources', 'Outline', 'Write', 'Review', 'Export'];

  const CH = {
    calc: [[1, 'Introduzione a MATLAB'], [2, 'Aritmetica di macchina ed errori'], [3, 'Sistemi lineari'],
      [4, 'Autovalori', ['Fondamenti su autovalori e autovettori', 'Potenze, esponenziale e quoziente di Rayleigh', 'Raggio spettrale e cerchi di Gershgorin', 'Condizionamento del calcolo degli autovalori', 'Metodo delle potenze e potenze inverse', 'Metodo QR', 'Autovalori in MATLAB']],
      [5, 'Decomposizione ai valori singolari']],
    an1: [[1, 'Numeri reali', ['Insiemi, operazioni sugli insiemi e simboli logici', 'Insiemi numerici e intervalli', 'Valore assoluto', 'Maggioranti, minoranti ed estremi', "Principio dell'estremo superiore", "Come viene chiesto all'esame"]],
      [2, 'Numeri complessi'], [3, 'Funzioni reali'],
      [4, 'Limiti e successioni', ['Intorni e punti notevoli', 'Definizione di limite', 'Teoremi sui limiti', 'Limiti di funzioni monotone', 'Algebra dei limiti e forme indeterminate', 'Successioni e sottosuccessioni', "Come viene chiesto all'esame"]],
      [5, 'Continuità'], [6, 'Limiti notevoli e confronto asintotico'], [7, 'Calcolo differenziale'], [8, 'Formula di Taylor e studio di funzione'],
      [9, 'Calcolo integrale'], [10, 'Integrali impropri'], [11, 'Equazioni differenziali']],
  };
  const SECT = { '1.2': 'Vettori e matrici', '2.1': 'Numeri in virgola mobile', '2.2': 'Errori di rappresentazione', '2.5': 'Condizionamento di un problema', '3.6': 'Fattorizzazione di Cholesky', '4.3': 'Raggio spettrale e cerchi di Gershgorin', '1.1': 'Insiemi, operazioni sugli insiemi e simboli logici' };
  CH.td = [[1, 'Segnali analogici e digitali'], [2, 'Campionamento'], [3, 'Quantizzazione'], [4, 'Rappresentazione binaria dei numeri'], [5, 'Algebra di Boole e porte logiche'], [6, 'Reti combinatorie'],
    [7, 'Reti sequenziali', ['Latch SR', 'Flip-flop D e registri', 'Flip-flop JK e T', 'Contatori', 'Macchine a stati finiti', 'Sintesi di una rete sequenziale', "Come viene chiesto all'esame"]],
    [8, 'Codifica di sorgente'], [9, 'Codifica di canale'], [10, 'Audio digitale'], [11, 'Immagini digitali'], [12, 'Video digitale'], [13, 'Reti e protocolli']];
  const TD_SECS = [5, 6, 6, 6, 7, 6, 7, 5, 6, 5, 6, 6, 5];
  CH.alg = [[1, 'Vettori e spazi vettoriali', ['Vettori nel piano e nello spazio', 'Spazi vettoriali', 'Sottospazi', 'Dipendenza lineare e basi', 'Dimensione']],
    [2, 'Matrici'], [3, 'Sistemi lineari'], [4, 'Applicazioni lineari'], [5, 'Determinante'], [6, 'Autovalori e diagonalizzazione'], [7, 'Geometria analitica nello spazio']];
  const SECT_TD = { '2.3': 'Teorema del campionamento', '3.2': 'Errore di quantizzazione', '4.5': 'Complemento a due', '5.3': 'Mappe di Karnaugh', '7.2': 'Flip-flop D e registri', '7.4': 'Contatori',
    '8.1': 'Entropia di una sorgente', '8.3': 'Codici di Huffman', '9.4': 'Codici di Hamming', '10.3': 'Compressione con perdita', '11.4': 'Compressione JPEG', '12.2': 'Compensazione del moto' };
  const sname = (s) => (S.book === 'td' ? SECT_TD[s] : S.book === 'alg' ? CH.alg[0][2][Number(s.split('.')[1]) - 1] : SECT[s]) || '';

  const KINDS = {
    diff: { t: 'Difficulty label inside the exercise text', short: 'difficulty label', sev: 'major', by: 'the format check',
      why: 'The exercise text starts with a label such as "(facile)". Difficulty has its own field, so the reader would show it twice.',
      fixes: 'Fix takes the label out of the text and puts it in the difficulty field. Nothing else in the exercise changes.' },
    comma: { t: 'A list written like a decimal number', short: 'decimal comma', sev: 'major', by: 'the format check',
      why: 'The reader shows "1,2" as the decimal number 1.2, but here it is a list of two values.',
      fixes: 'Fix writes "1, 2" with a space.' },
    figure: { t: 'Text and figure disagree', short: 'figure', sev: 'minor', by: 'the reviewer',
      why: 'The text and the figure give different names or values for the same thing.',
      fixes: 'Fix makes the smallest edit that follows the suggestion and adds no new claim.' },
    hyp: { t: 'Missing hypothesis', short: 'hypothesis', sev: 'minor', by: 'the reviewer',
      why: 'The statement holds only under a hypothesis that the text does not state.',
      fixes: 'Fix makes the smallest edit that follows the suggestion and adds no new claim.' },
    you: { t: 'Reported by you', short: 'your report', sev: 'blocker', by: 'you',
      why: 'Problems you reported in the text.',
      fixes: 'Fix makes the smallest edit that answers your report and adds no new claim.' },
    sol: { t: 'The solution does not match the exercise', short: 'solution', sev: 'blocker', by: 'the solution check',
      why: 'The solution check solved the exercise again and got a different result from the written solution.',
      fixes: 'Fix solves the exercise again, rewrites the solution and runs the solution check on it.' },
    ftext: { t: 'Formula written partly as text', short: 'formula', sev: 'major', by: 'the format check',
      why: 'Part of a formula is typed as plain words, so the reader shows half of it as text.',
      fixes: 'Fix writes the whole formula as a formula. No value changes.' },
    step: { t: 'A worked example skips a step', short: 'skipped step', sev: 'minor', by: 'the reviewer',
      why: 'A worked example jumps over a step that a student needs to follow it.',
      fixes: 'Fix writes the missing step and changes nothing else.' },
  };
  const KORDER = ['you', 'sol', 'diff', 'comma', 'ftext', 'figure', 'hyp', 'step'];
  /* How serious a finding is, in the words the screens use. */
  const SEVL = { blocker: 'Must fix', major: 'Major', minor: 'Minor' };
  const dq = (s, d, t) => ({ s, k: 'diff', on: d, b: t });
  const FIND = [
    dq('1.2', '1 Dec', '1. (facile) Scrivere i comandi per creare il vettore riga dei numeri pari da 2 a 20 e quello dei suoi elementi in ordine inverso.'),
    dq('1.2', '1 Dec', '2. (facile) Creare con linspace 11 punti in [−1, 1] e calcolare il passo h.'),
    dq('1.2', '1 Dec', '3. (media) Costruire, usando eye, ones e diag, la matrice 5×5 con 4 sulla diagonale e 1 sulle due codiagonali adiacenti.'),
    dq('1.2', '1 Dec', '4. (media) Data A = magic(4), estrarre la sottomatrice formata dalle ultime due righe e dalle prime due colonne e porre a zero la diagonale principale.'),
    dq('1.2', '1 Dec', '5. (difficile) Spiegare perché, per x = 0:0.5:2, il comando x^2 dà errore, mentre x.^2 dà 0 0.25 1 2.25 4.'),
    dq('2.1', '1 Dec', '1. (facile) Normalizza in base 10 i numeri 0.00052 e −345.6, indicando s, p e q.'),
    dq('2.1', '1 Dec', '2. (facile) Scrivi 0.75 e 5.25 in forma normalizzata in base 2.'),
    dq('2.1', '1 Dec', '3. (media) Per F(10, 4, −5, 5) calcola #F, m e M.'),
    dq('2.1', '1 Dec', '4. (media) Per F(2, 3, −1, 2), calcola la distanza tra 1 e il successivo numero di macchina e verifica che vale β^(1−t).'),
    dq('2.1', '1 Dec', '5. (difficile) Mostra che in F(β, t, L, U) la distanza tra due numeri consecutivi positivi con esponente q è β^(q−t).'),
    { s: '2.2', k: 'figure', on: '22 Oct', b: "L'errore oscilla a dente di sega tra −½·10⁻³ e +½·10⁻³.", a: "L'errore con segno oscilla a dente di sega tra −½·10⁻³ e +½·10⁻³.",
      msg: "La quantità descritta è x − fl(x), cioè l'errore con segno. Il testo e la didascalia la chiamano «errore assoluto», che invece è sempre non negativo.",
      sug: 'Chiamare la curva «errore con segno» nel testo e nella didascalia, oppure rappresentare |x − fl(x)| con valori non negativi.' },
    { s: '2.5', k: 'comma', on: '1 Dec', b: 'i=1,2', a: 'i=1, 2' },
    dq('2.5', '1 Dec', '1. (facile) Calcolare K per f(x) = x³ e per f(x) = eˣ in x = 20. Quale delle due è più sensibile alle perturbazioni relative?'),
    dq('2.5', '1 Dec', '2. (media) Per f(x) = cos x calcolare K(x) e individuare i punti in cui il problema è mal condizionato.'),
    dq('2.5', '1 Dec', '3. (media) Dati x₁ = 1.2345 e x₂ = −1.2340, calcolare K per la somma e dire quante cifre decimali ci si può aspettare di perdere.'),
    dq('2.5', '1 Dec', "4. (difficile) Mostrare che per il quoziente y = x₁/x₂ l'errore relativo soddisfa, al primo ordine, E(y) ≤ |ε₁| + |ε₂|."),
    { s: '3.6', k: 'hyp', on: '22 Oct', b: 'La matrice AᵀA è simmetrica definita positiva, quindi formalmente si potrebbe applicare Cholesky.', a: 'Se A ha rango massimo per colonne, la matrice AᵀA è simmetrica definita positiva e formalmente si potrebbe applicare Cholesky.',
      msg: "AᵀA è definita positiva solo se A ha rango massimo per colonne. Se A è a rango ridotto, è semidefinita positiva e chol(A'*A) non può fattorizzarla. La stessa affermazione compare nella sezione QR.",
      sug: "Aggiungere l'ipotesi di rango massimo per colonne in entrambi i passaggi." },
    dq('4.3', '3 Dec', "1. (facile) Calcolare ρ(A) e ‖A‖₂ per A = (2 1; 1 2) e verificarne l'uguaglianza."),
    dq('4.3', '3 Dec', '2. (media) Disegnare a mano i cerchi riga e colonna di A = (5 1 0; 1 −2 1; 0 2 1). Dire quali gruppi sono disgiunti e quanti autovalori contengono.'),
    dq('4.3', '3 Dec', '3. (difficile) Dimostrare che una matrice a diagonale dominante in senso stretto per righe è invertibile usando il teorema di Gershgorin.'),
  ].map((f, i) => {
    const m = f.k === 'diff' ? f.b.match(/ \((facile|media|difficile)\)/) : null;
    return { ...f, id: String(i + 1), a: m ? f.b.replace(m[0], '') : f.a, field: m ? m[1] : '' };
  });
  const P1B = 'Tutto il corso di Analisi 1 è scritto nel linguaggio degli insiemi e della logica: domini, immagini, intervalli, estremi e limiti si definiscono con questi strumenti. Questa sezione fissa le operazioni e i simboli che useremo ovunque.';
  const P1A = 'Tutto il corso di Analisi 1 è scritto nel linguaggio degli insiemi e della logica: domini, immagini, intervalli, estremi e limiti si definiscono con questi strumenti. Questa sezione fissa le operazioni tra insiemi e i simboli logici che useremo ovunque: i quantificatori ∀, ∃, ∃! e i connettivi ¬, ∧, ∨, ⇒, ⇔.';
  const R1 = { id: 'r1', s: '1.1', k: 'you', on: 'today', b: P1B, a: P1A, q: 'Questa sezione fissa le operazioni e i simboli che useremo ovunque.',
    msg: 'La frase è vaga: "i simboli" non dice quali. Nomina i quantificatori e i connettivi logici introdotti nella sezione.' };

  /* The findings of Tecnologie Digitali while a fix job runs: 404 in all, 359 answered before the job and 45 open when it started.
     The job took 39 of the 45. 27 are fixed (3 are drawn here), 3 are in work, 8 wait in the queue and 1 could not be fixed. 6 were left out of it. */
  const tf = (id, s, k, init, o) => ({ id, s, k, init, on: 'today', ...o });
  const TDF = [
    tf('t1', '7.2', 'ftext', 'working', { job: 1, b: 'Il tempo di setup deve rispettare tsu minore o uguale a Tclk − tpd.', a: 'Il tempo di setup deve rispettare tsu ≤ Tclk − tpd.' }),
    tf('t2', '7.2', 'hyp', 'working', { job: 1, b: "Un flip-flop D campiona l'ingresso sul fronte di salita del clock.", a: "Un flip-flop D attivo sul fronte di salita campiona l'ingresso su quel fronte del clock.",
      msg: 'Vale solo per i flip-flop attivi sul fronte di salita. La sezione 7.3 introduce anche quelli attivi sul fronte di discesa.', sug: 'Precisare «attivo sul fronte di salita».' }),
    tf('t3', '5.3', 'sol', 'working', { job: 1, ex: 109, b: 'Soluzione: f = A + B̄C.', a: 'Soluzione: f = AB + B̄C.' }),
    tf('t4', '7.4', 'ftext', 'queued', { job: 1, b: 'Per contare fino a N servono n flip-flop, con n maggiore o uguale a log2 di N.' }),
    tf('t5', '7.4', 'step', 'queued', { job: 1, b: 'Dalla tabella delle transizioni si ricavano subito le equazioni di eccitazione.' }),
    tf('t6', '8.1', 'hyp', 'queued', { job: 1, b: "L'entropia è massima quando i simboli sono equiprobabili.", msg: "Manca l'ipotesi di sorgente senza memoria." }),
    tf('t7', '8.3', 'sol', 'queued', { job: 1, ex: 141, b: 'Soluzione: lunghezza media L = 2,2 bit per simbolo.' }),
    tf('t8', '10.3', 'figure', 'queued', { job: 1, b: 'Come mostra la figura, la soglia di mascheramento sale attorno al tono a 1 kHz.' }),
    tf('t9', '10.3', 'ftext', 'queued', { job: 1, b: 'Il bitrate vale R = fc per n per il numero di canali.' }),
    tf('t10', '10.3', 'step', 'queued', { job: 1, b: 'Si ottiene quindi un rapporto di compressione di circa 11 a 1.' }),
    tf('t11', '12.2', 'sol', 'queued', { job: 1, ex: 203, b: 'Soluzione: il vettore di moto è (3, −2) pixel.' }),
    tf('t12', '8.1', 'you', 'open', { b: "L'entropia misura l'informazione media di una sorgente.", msg: 'Manca un esempio numerico con probabilità non uniformi.' }),
    tf('t13', '12.2', 'you', 'open', { b: 'La compensazione del moto riduce la ridondanza temporale tra fotogrammi vicini.', msg: 'La frase ripete la definizione già data nella sezione 12.1.' }),
    tf('t14', '5.3', 'sol', 'open', { ex: 112, b: 'Soluzione: f = ĀB̄ + AC.',
      msg: 'La soluzione scritta non copre i mintermini m₂ e m₆ della funzione f(A, B, C) = Σm(0, 1, 2, 5, 6, 7). La forma minima ha tre termini, per esempio f = ĀB̄ + BC̄ + AC.',
      raw: 'blocker / verification / solution / open', rawq: 'Soluzione: $f = \\overline{A}\\,\\overline{B} + A' }),
    tf('t15', '3.2', 'figure', 'open', { b: 'La figura mostra la caratteristica di un quantizzatore a 16 livelli.', msg: 'La figura disegna 8 livelli, il testo ne conta 16.' }),
    tf('t16', '10.3', 'figure', 'open', { b: 'Nella figura la frequenza è in scala lineare.', msg: "L'asse delle frequenze della figura è in scala logaritmica." }),
    tf('t17', '11.4', 'figure', 'open', { b: 'La figura riporta la matrice di quantizzazione 8×8.', msg: 'La didascalia della figura parla di blocchi 16×16.' }),
    tf('t18', '9.4', 'hyp', 'open', { job: 1, b: 'Un codice di Hamming corregge un errore per parola.', msg: 'Vale se la parola contiene al più un errore. Con due errori il codice sbaglia la correzione.',
      failed: 'The rewritten passage still left out the hypothesis, twice, so the text did not change.' }),
    tf('t19', '3.2', 'ftext', 'fixed', { job: 1, b: 'Con n bit il rapporto segnale-rumore vale circa SNR = 6,02 per n + 1,76 dB.', a: 'Con n bit il rapporto segnale-rumore vale circa SNR = 6,02·n + 1,76 dB.' }),
    tf('t20', '4.5', 'sol', 'fixed', { job: 1, ex: 64, b: 'Soluzione: −37 in complemento a due su 8 bit è 11011010.', a: 'Soluzione: −37 in complemento a due su 8 bit è 11011011.' }),
    tf('t21', '2.3', 'hyp', 'fixed', { job: 1, b: 'Un segnale si ricostruisce senza errore se fc ≥ 2·fmax.', a: 'Un segnale a banda limitata si ricostruisce senza errore se fc > 2·fmax.' }),
  ];
  /* Fixes of this job that are counted and not drawn. */
  const JOB_BASE = 24;
  const BASE = { calc: { fixed: 82, dismissed: 26, accepted: 0 }, an1: { fixed: 507, dismissed: 120, accepted: 9 }, td: { fixed: 291 + JOB_BASE, dismissed: 52, accepted: 16 }, alg: { fixed: 0, dismissed: 0, accepted: 0 } };
  const OLD = {
    calc: {
      fixed: [['Formula written partly as text', 33], ['Correctness', 24], ['Solution does not match the exercise', 14], ['Missing hypothesis', 4], ['Link to a section that does not exist', 3], ['Clarity', 2], ['Figure', 1], ['Code example does not run', 1]],
      dismissed: [['Box closed in the wrong place', 8], ['Correctness', 6], ['Figure', 5], ['Coverage', 4], ['Missing hypothesis', 2], ['Not in the sources', 1]],
      accepted: [],
    },
    an1: {
      fixed: [['Blockers', 102], ['Major', 185], ['Minor', 220]],
      dismissed: [['Blockers', 11], ['Major', 58], ['Minor', 51]],
      accepted: [['Worked example skips steps ("Con un ragionamento analogo"), in 1.4', 1], ['Worked example skips steps ("si verifica facilmente"), in 1.4', 1], ['Exam question X2018-4 uses the same numbers in the same order as X2018-3', 1], ['Other findings from the reviews of November', 6]],
    },
    td: {
      fixed: [['Must fix', 71], ['Major', 148], ['Minor', 96]],
      dismissed: [['Must fix', 4], ['Major', 21], ['Minor', 27]],
      accepted: [['Minor notes about wording, accepted on 25 Dec', 16]],
    },
    alg: { fixed: [], dismissed: [], accepted: [] },
  };

  const B44 = "In generale un limite può non esistere. Per le funzioni monotone, invece, l'esistenza dei limiti unilateri è garantita, e il loro valore si legge direttamente sull'insieme dei valori assunti dalla funzione. Per le definizioni di funzione crescente e decrescente si veda la sezione Funzioni limitate e monotone, massimi e minimi. Per l'estremo superiore e inferiore si veda Maggioranti, minoranti ed estremi.";
  const A44 = "In generale un limite può non esistere, ma per le funzioni monotone i limiti unilateri esistono sempre e il loro valore si legge sull'insieme dei valori assunti dalla funzione. Per le definizioni di funzione crescente e decrescente si veda Funzioni limitate e monotone, massimi e minimi. Per l'estremo superiore e inferiore si veda Maggioranti, minoranti ed estremi.";
  const SEC = {
    an1: {
      '1.1': { ch: 1, notes: 13, meta: 'Last change: 1 Dec 2026, converted to the new book format', ps: [
        { id: 'p1', name: 'Tutto il corso di Analisi 1…', find: 'r1' },
        { h: 'Insiemi e operazioni' },
        { id: 'p2', name: 'Un insieme è una collezione di oggetti…', cites: [],
          html: 'Un <b>insieme</b> è una collezione di oggetti, detti <b>elementi</b>. Si scrive x ∈ A se x appartiene ad A, e x ∉ A altrimenti. Un insieme si descrive elencando gli elementi, come in {1, 2, 3}, oppure con una proprietà, come in {x ∈ ℝ : x² &lt; 4}, che si legge "l\'insieme degli x reali tali che x² &lt; 4". L\'insieme senza elementi è l\'<b>insieme vuoto</b> ∅.',
          md: 'Un **insieme** è una collezione di oggetti, detti **elementi**. Si scrive $x\\in A$ se $x$ appartiene ad $A$, e $x\\notin A$ altrimenti. Un insieme si descrive elencando gli elementi, come in $\\{1,2,3\\}$, oppure con una proprietà, come in $\\{x\\in\\mathbb{R} : x^2<4\\}$, che si legge "l\'insieme degli $x$ reali tali che $x^2<4$". L\'insieme senza elementi è l\'**insieme vuoto** $\\emptyset$.' },
        { id: 'd1', name: 'Definizione 1.1 (inclusione)', box: 'Definizione 1.1', title: 'inclusione', cites: [8],
          html: "A ⊆ B se e solo se ogni elemento di A appartiene a B, cioè ∀x ∈ A, x ∈ B. Si scrive A ⊂ B se l'inclusione è stretta, cioè A ⊆ B e A ≠ B. Due insiemi sono uguali se e solo se A ⊆ B e B ⊆ A." },
        { id: 'd2', name: 'Definizione 1.2 (operazioni)', box: 'Definizione 1.2', title: 'operazioni', cites: [3, 4, 5, 7, 6],
          html: 'Siano A, B sottoinsiemi di un insieme ambiente X.<ul><li><b>Unione</b>: A ∪ B = {x : x ∈ A oppure x ∈ B}.</li><li><b>Intersezione</b>: A ∩ B = {x : x ∈ A e x ∈ B}. Se A ∩ B = ∅ gli insiemi si dicono disgiunti.</li><li><b>Differenza</b>: A ∖ B = {x : x ∈ A e x ∉ B}.</li><li><b>Complementare</b>: Aᶜ = X ∖ A, cioè gli elementi dell\'ambiente che non stanno in A.</li></ul>' },
        { more: '14 more passages of this section are not drawn.' },
      ] },
      '4.4': { ch: 4, notes: 6, meta: 'Last change: today at 13:41, edited by you', ps: [
        { h: 'Perché serve un teorema sulle funzioni monotone' },
        { id: 'w1', name: 'In generale un limite può non esistere…', prop: true, cites: [] },
        { h: 'Enunciato' },
        { id: 't1', name: 'Teorema 4.6 (limiti unilateri delle funzioni monotone)', box: 'Teorema 4.6', title: 'limiti unilateri delle funzioni monotone', cites: [],
          html: 'Sia f definita e monotona in un intorno destro (rispettivamente sinistro) di x₀. Allora esiste il limite destro (rispettivamente sinistro) di f in x₀, finito o infinito, ed è un estremo superiore o inferiore dei valori di f su quell\'intorno.' },
        { more: '14 more passages of this section are not drawn.' },
      ] },
    },
    calc: {
      '4.3': { ch: 4, notes: 9, meta: 'Last change: 3 Dec 2026, layout fixed by the builder', ps: [
        { h: 'Raggio spettrale' },
        { id: 'c1', name: 'Nel metodo delle potenze e nel metodo QR…', cites: [],
          html: "Nel metodo delle potenze e nel metodo QR servono due informazioni sugli autovalori di A: quanto sono grandi e dove si trovano nel piano complesso. Il raggio spettrale risponde alla prima domanda, i cerchi di Gershgorin alla seconda. Entrambi si ottengono senza risolvere l'equazione caratteristica." },
        { id: 'c2', name: 'Definizione (raggio spettrale)', box: 'Definizione 4.5', title: 'raggio spettrale', cites: [],
          html: "Data A ∈ ℝⁿˣⁿ con autovalori λ₁, …, λₙ, il suo raggio spettrale è il modulo dell'autovalore di massimo modulo: ρ(A) = max { |λᵢ| : λᵢ autovalore di A }." },
        { more: 'The middle of this section is not drawn.' },
        { h: 'Esercizi' },
        { id: 'e1', name: 'Esercizio 1', find: '18', cites: [] },
        { id: 'e2', name: 'Esercizio 2', find: '19', cites: [] },
        { id: 'e3', name: 'Esercizio 3', find: '20', cites: [] },
      ] },
    },
    td: {
      '7.2': { ch: 7, notes: 11, meta: 'Last change: today at 14:58, fixed by AI', ps: [
        { h: 'Dal latch al flip-flop' },
        { id: 'k1', name: 'Un flip-flop D campiona…', find: 't2', cites: [] },
        { id: 'k2', name: 'Definizione 7.3 (registro a n bit)', box: 'Definizione 7.3', title: 'registro a n bit', cites: [],
          html: 'Un registro a n bit è formato da n flip-flop D che condividono lo stesso clock. A ogni fronte attivo memorizza la parola presente sugli ingressi D₀, …, Dₙ₋₁.' },
        { h: 'Vincoli di tempo' },
        { id: 'k3', name: 'Il tempo di setup…', find: 't1', cites: [] },
        { more: '14 more passages of this section are not drawn.' },
      ] },
    },
    alg: {
      '1.1': { ch: 1, notes: 7, meta: 'Written yesterday at 23:40 by Claude Sonnet, not approved yet', ps: [
        { h: 'Segmenti orientati e vettori' },
        { id: 'a1', name: 'Un vettore del piano…', cites: [],
          html: "Un <b>vettore</b> del piano o dello spazio è una classe di segmenti orientati che hanno la stessa direzione, lo stesso verso e la stessa lunghezza. Fissata un'origine O, ogni vettore si rappresenta con un solo segmento che parte da O." },
        { id: 'a2', name: 'Definizione 1.1 (somma di vettori)', box: 'Definizione 1.1', title: 'somma di vettori', cites: [],
          html: 'La somma u + v è il vettore che si ottiene applicando v nel punto finale di u, cioè con la regola del parallelogramma.' },
        { more: '11 more passages of this section are not drawn.' },
      ] },
    },
  };
  const NOTES = {
    8: { f: 'RiassuntoAnalisi1.pdf', p: 'page iv', q: 'Definizione 1.0.1. Un sottoinsieme I di R (I ⊆ R) è un intervallo se ∀a, b ∈ I con a < b segue che: {x ∈ R : a ≤ x ≤ b} ⊆ I (cioè non ha buchi)' },
    3: { f: 'RiassuntoAnalisi1.pdf', p: 'page 1', q: 'Definizione 1.1.3. Un insieme A si dice illimitato se non è limitato; in questo caso non importa se lo è sia superiormente che inferiormente o solo da un lato.' },
    4: { f: 'RiassuntoAnalisi1.pdf', p: 'page 17', q: "Questa operazione è detta composizione di funzioni. Il dominio di g deve essere un sottoinsieme di B (dom(g) ⊆ B) perché la composizione di funzioni abbia senso." },
    5: { f: 'RiassuntoAnalisi1.pdf', p: 'page 25', q: '4.1.1 Punti interni. Definizione 4.1.2. Diciamo che x₀ è un punto interno ad A se esiste un intorno I di x₀ tale che I ⊆ A.' },
    7: { f: 'Teoria Analisi 1 by ponzy.pdf', p: 'page 3', bad: true, q: ', qualunge wek che whet allora e ha esattamenten radici distinte . Possiamo calcolarlo conti (cos/+:n Teor . uni . del limite .' },
    6: { f: 'RiassuntoAnalisi1.pdf', p: 'page 26', q: '4.1.3 Punti di accumulazione. Definizione 4.1.4. Diciamo che x₀ è un punto di accumulazione per A se ogni intorno di x₀ contiene punti di A diversi da x₀.' },
  };

  /* Questions of Analisi Matematica 1: [chapter, title, [[topic, questions, drafts, target]]] */
  const QCH = [
    [1, 'Numeri reali', [['Insiemi numerici e intervalli di R', 3, 0, 3], ['Valore assoluto e sue proprietà', 8, 5, 3], ['Maggioranti, minoranti, massimo, minimo ed estremi', 8, 5, 3], ["Principio dell'estremo superiore e dell'estremo inferiore", 3, 0, 3]]],
    [2, 'Numeri complessi', [['Numeri complessi: forme e operazioni', 39, 36, 3], ['Radici n-esime e polinomi nel campo complesso', 5, 2, 3]]],
    [3, 'Funzioni reali', [['Funzioni: generalità, immagine e iniettività', 8, 5, 3], ['Grafico, composizione e funzione inversa', 11, 8, 3], ['Simmetrie, periodicità e funzioni particolari', 6, 3, 3], ['Funzioni limitate, monotonia e punti di massimo e minimo', 6, 3, 3]]],
    [4, 'Limiti e successioni', [['Intorni e punti notevoli in R', 3, 0, 3], ['Limiti di funzioni e successioni: definizione', 6, 3, 3], ['Successioni e sottosuccessioni', 10, 7, 3], ['Teoremi sui limiti: unicità, permanenza del segno e confronto', 5, 2, 3]]],
    [5, 'Continuità', [['Continuità di una funzione e punti di discontinuità', 7, 1, 6], ['Teoremi sulle funzioni continue: esistenza degli zeri e Weierstrass', 7, 4, 3]]],
    [6, 'Limiti notevoli e confronto asintotico', [['Limiti notevoli, infiniti, infinitesimi e confronto asintotico', 27, 21, 6]]],
    [7, 'Calcolo differenziale', [['Derivata di una funzione e retta tangente', 19, 16, 3], ['Punti di non derivabilità', 9, 3, 6], ['Teoremi di Fermat, Rolle e Lagrange', 10, 7, 3], ["Teorema di de l'Hôpital", 5, 2, 3]]],
    [8, 'Formula di Taylor e studio di funzione', [['Polinomio e formula di Taylor, serie di Maclaurin', 13, 10, 3], ['Studio di funzione: caratterizzazione dei punti critici', 11, 5, 6]]],
    [9, 'Calcolo integrale', [['Integrali indefiniti e tecniche di integrazione', 7, 4, 3], ['Integrali definiti: definizione, integrabilità e proprietà', 49, 46, 3], ['Teorema fondamentale del calcolo integrale', 22, 19, 3]]],
    [10, 'Integrali impropri', [['Integrali impropri di prima e seconda specie', 55, 52, 3]]],
    [11, 'Equazioni differenziali', [['Equazioni differenziali: generalità e problema di Cauchy', 3, 0, 3], ['Equazioni differenziali del primo ordine: lineari e a variabili separabili', 24, 21, 3], ['Equazioni differenziali lineari del secondo ordine a coefficienti costanti', 15, 12, 3]]],
  ];
  const QL = {
    g: [
      { n: 1, st: 'draft', or: 'authentic', d: 'medio', g: 1, src: 'Simulazione 1, question 1', t: '1. La derivata della funzione f(x) = 3√ e4x cos8 x è: a) 1 3 1 3√ e8x cos16 x (32e4x sin7 x) b) 1 3 1 3√ e8x cos16 x (e4x cos8 x −e4x sin7 x) c) 1 3 e4x 3√ e8x cos16 x (c…', clean: 'La derivata della funzione f(x) = ∛(e⁴ˣ cos⁸x) è:' },
      { n: 2, st: 'draft', or: 'authentic', d: 'facile', g: 1, src: 'Simulazione 1, question 2', t: '2. Sia z = 6 −i. Allora w = z2 −z vale a) w = 29 −13i b) w = 29 −11i c) w = 37 −13i d) w = 37 −11i e) nessuna delle altre risposte' },
      { n: 3, st: 'draft', or: 'authentic', d: 'facile', g: 1, src: 'Simulazione 1, question 3', t: '3. lim x→+∞ sin 1 x −2 x2 = a) ∄ b) 0 c) +∞ d) 1 e) nessuna delle altre risposte è corretta' },
      { n: 4, st: 'draft', or: 'authentic', d: 'medio', g: 1, src: 'Simulazione 1, question 4', t: '4. Quanti sono gli zeri della funzione f(x) = x9 + 4x + 3 a) uno solo positivo b) uno solo negativo c) 2 d) 9 e) 9, uno solo dei quali negativi' },
      { n: 5, st: 'draft', or: 'authentic', d: 'facile', g: 1, src: 'Simulazione 1, question 5', t: '5. Sapendo che f(0) = 4, f ′(0) = 3 e posto h(x) = √ f(x), quanto vale h′(0) a) 2 b) 0 c) 3 d) 3 8 e) 3 4' },
      { n: 6, st: 'draft', or: 'authentic', d: 'medio', g: 1, src: 'Simulazione 1, question 6', t: '6. lim n→+∞ ( cos 2n2 n3 + 1 )arctan n = a) 1 b) π 2 c) e d) 0 e) ∞' },
    ],
    t: [
      { n: 3, st: 'draft', or: 'authentic', d: 'facile', g: 1, src: 'Simulazione 1, question 3', t: '3. lim x→+∞ sin 1 x −2 x2 = a) ∄ b) 0 c) +∞ d) 1 e) nessuna delle altre risposte è corretta' },
      { n: 6, st: 'draft', or: 'authentic', d: 'medio', g: 1, src: 'Simulazione 1, question 6', t: '6. lim n→+∞ ( cos 2n2 n3 + 1 )arctan n = a) 1 b) π 2 c) e d) 0 e) ∞' },
      { n: 721, st: 'verified', or: 'generated', d: 'facile', src: 'Written by the builder for chapter 6', t: 'Calcolare il limite lim x→0 sin(5x) / tan(3x).' },
      { n: 722, st: 'verified', or: 'generated', d: 'facile', src: 'Written by the builder for chapter 6', t: 'Calcolare il limite lim x→0 ln(1 + 4x) / (e^(2x) − 1).' },
      { n: 723, st: 'verified', or: 'generated', d: 'medio', src: 'Written by the builder for chapter 6', t: "Determinare l'ordine di infinitesimo e la parte principale, rispetto al campione φ(x) = x, della funzione f(x) = √(1 + x²) − cos x per x → 0." },
      { n: 724, st: 'verified', or: 'generated', d: 'medio', src: 'Written by the builder for chapter 6', t: 'Calcolare il limite lim x→+∞ (x² + 3x ln x) / e^√x.' },
    ],
  };
  const GARBLED = '546 questions from past exams look garbled';
  const QTOPIC = 'Limiti notevoli, infiniti, infinitesimi e confronto asintotico';

  /* The open questions: [question, why the first option is recommended, [[option, what it means]]]. The first option is the recommended one. */
  const QS = [
    ['Where do the questions of a book live?', 'Questions are written, checked in Review and exported like the chapters.', [
      ['A, inside Write', 'Step 4, Write, has two parts, Chapters and Questions, and the path keeps its six steps.'],
      ['B, a seventh step', 'Practice becomes its own step between Write and Review, as the Practice tab is today.']]],
    ['How does Review group the findings that wait for your answer?', 'In the audited books most open findings were one problem repeated, such as 17 difficulty labels among 20 findings.', [
      ['A, by kind of problem', 'Findings of one kind sit together and take one answer for the whole group.'],
      ['B, by chapter and section', 'Findings follow the order of the book, and you tick the ones to answer together.']]],
    ['What does the final export wait for?', 'Nothing undecided goes into a final book, and a whole group takes one click to accept. A draft export is possible at any time with all three options.', [
      ['A, every finding', 'Each finding needs one of the three answers: fixed, accepted as it is, or dismissed.'],
      ['B, only "Must fix" findings', 'As today. Major and minor findings can stay without an answer.'],
      ['C, "Must fix" and major findings', 'Minor findings can stay without an answer.']]],
    ['What happens to a rewrite that you ask for, with "Regenerate section" or "Rewrite with AI"?', 'Fixes are already applied this way, and Undo brings the old text back in one click.', [
      ['A, it is applied at once', 'When it passes the checks it goes into the book, marked "Changed by AI" with before and after and Undo. It waits for your Apply only when a check fails or you edited the section meanwhile.'],
      ['B, it always waits', 'As today. Nothing changes in the book until you press Apply.']]],
    ['What does Fix do while another fix job is running?', 'No button is dead while a job runs, and two jobs never change the book at the same time.', [
      ['A, it joins the queue', 'The findings are added to the running job, which fixes them after the ones it already has.'],
      ['B, it is switched off', 'Fix waits until the job ends, and the button says so.']]],
    ['How is the list of questions laid out?', 'It takes the place of the grid of topic counters, which today pushes the list 1.5 screens down on desktop and 6 on the phone.', [
      ['A, folded by chapter and topic', 'Each topic is one line with its count against its target, and its questions open under it.'],
      ['B, one list with filters', '25 questions per page, with the topic counters folded into one line above the list.']]],
  ];
  /* Drawn as recommended. None of these needs an answer. */
  const NS = [
    'Books list: the books that need you come first, each as a card with its open points and one next action. The books with nothing open take one line each.',
    'Books list: a card says what is happening now. While a job runs it shows the name of the job and how far it is, the date is the last change of the text, and no button offers what the job is already doing. (Audit of 26 Dec, finding 7.)',
    'A book that stopped for your approval says so in three places: at the top of its card, under the path and in the block with the next action, each with the time it has waited. No alert goes to the phone, as you chose on 26 Dec. (Finding 6.)',
    'Write: a tap or a click on a passage only selects it and shows four actions under it: Edit, Sources, Report a problem, Rewrite with AI.',
    'Write: the sources of a passage open under the passage, on desktop and on the phone. The variant that opened them beside the text is no longer drawn.',
    'Write: a source note says "Quote found in the source", names the file and the page, and has a button "This source doesn\'t say this" that sends the passage to Review.',
    'A fix by the AI is applied when it passes the checks, as today. The passage stays marked "Changed by AI" with before and after and Undo until you press Keep, and the export never waits for Keep.',
    'A job has one name everywhere: in the top bar, on the card of the book, in the chapter list, on the passage and in Review. A passage the AI is working on is locked, and the rest of the section can be edited.',
    'Write: History lists every version of a section with who made it and how many passages changed. Each version opens as before and after and can be restored.',
    'Questions: a "Needs a look" row filters the questions with a problem, and a garbled question can be read again from the exam PDF with AI.',
    'Review has one kind of filled button, the fix. The three checks sit in one block at the end, each with a line that says what it reads: "Check what changed", "Check the whole book" and "Check against the course program". "Add a finding" is in the same block. While a fix job runs the checks are off, and the block says why. (Finding 1.)',
    'Review: a finding is written in plain words. It says where it is, what is wrong, who found it and how serious it is: Must fix, Major or Minor. The quote is shown as in the book and never ends inside a formula. (Finding 1.)',
    'Review: the findings that a job is fixing have their own tab. They have no tick box and no answer buttons, and no Fix button counts them. The card of the book and the chapter list show the same state. (Finding 2.)',
    'The page of a job takes the place of the Run screen and opens from the line in the top bar. Its title is the name of the job. It counts findings, where the Run screen counts tasks, and it names the section or the exercise of every piece of work: in work now, next, done, could not be fixed. Pause and Stop say what they do. Steps, model usage and earlier jobs are folded. (Finding 3.)',
    'Export: findings are answered only in Review, and Export shows their count with a link. The variant that listed them in Export too is no longer drawn. What the package check finds becomes a finding like the others.',
    'Export: before you export, the page lists what changed since the last export, section by section, with before and after.',
    'A long book opens folded. Sources shows the totals and the files that need you, and the other files take one line each, grouped by role. Setup shows one line per group of settings with its current values. Outline shows one line per chapter, and a title field opens only for the section you edit. The structure of round 1 is unchanged. (Finding 5.)',
  ];
  /* What a screen asks the service for before it shows anything, and what waits until you open it. */
  const LOAD = {
    books: ['Books', 'One short answer for all books: the title, the step, the open points and the running job of each.', 'Nothing else. No chapter, finding or export is loaded for this list.'],
    write: ['Write, chapters', 'The chapter titles with their counts, and the text of the one section you open.', 'The sections of another chapter, the sources of a passage, History and the reader view.'],
    questions: ['Write, questions', 'The counts per chapter and topic, and the counts of "Needs a look".', 'The questions of a topic when you open it, 25 at a time, and the exam page of a question when you open the question.'],
    review: ['Review', 'The counts per tab and per group, and the line of the running job.', 'The findings of a group when you open it, 25 at a time, and the text of a finding when you open it.'],
    export: ['Export', 'The counts and the titles of the sections that changed.', 'Before and after of a section, and the earlier exports.'],
    run: ['The page of a job', 'The name of the job, its counts and the pieces in work now.', 'The rest of the queue, the done list, the steps, model usage and the earlier jobs.'],
    sources: ['Sources', 'The totals per role and the files that need you.', 'The file list of a role when you open it, the pages of a file when you open the file, and the image of a page only for the page you look at.'],
    setup: ['Setup', 'The current values, one line per group.', 'The items of the course program.'],
    outline: ['Outline', 'The chapter titles with their section counts, and the coverage totals.', 'The sections of a chapter when you open it.'],
    lost: ['A book that cannot be found', 'Only the message.', 'Nothing.'],
  };

  /* [book, screen, moment, label, 'new' or 'changed' in the refresh of 26 Dec 2026] */
  const SCREENS = [
    ['', 'books', 'list', 'Books', 'changed'],
    ['td', 'review', 'job', 'Review: a fix job is running', 'new'],
    ['td', 'review', 'jobfinding', 'Review: one finding in plain words', 'new'],
    ['td', 'run', 'running', 'Job: fixing 39 findings', 'new'],
    ['td', 'run', 'done', 'Job: done, 1 finding could not be fixed', 'new'],
    ['td', 'write', 'fixing', 'Write: passages being fixed', 'new'],
    ['alg', 'write', 'gate', 'Write: chapter 1 waits for your approval', 'new'],
    ['td', 'sources', 'long', 'Sources: 45 files, folded', 'new'],
    ['td', 'setup', 'long', 'Setup: one line per group', 'new'],
    ['td', 'outline', 'long', 'Outline: 76 sections, folded', 'new'],
    ['calc', 'review', 'open', 'Review: 20 findings wait', 'changed'],
    ['calc', 'review', 'finding', 'Review: one finding, before the fix'],
    ['calc', 'review', 'fixed', 'Review: the same finding, after the fix'],
    ['calc', 'write', 'read', 'Write: findings shown in the text'],
    ['calc', 'export', 'blocked', 'Export: waits for the findings', 'changed'],
    ['calc', 'review', 'clear', 'Review: every finding answered'],
    ['an1', 'write', 'read', 'Write: reading a section'],
    ['an1', 'write', 'evidence', 'Write: the sources of a passage', 'changed'],
    ['an1', 'write', 'edit', 'Write: editing a passage'],
    ['an1', 'write', 'report', 'Write: reporting a problem'],
    ['an1', 'write', 'working', 'Write: the AI is fixing a passage'],
    ['an1', 'write', 'changed', 'Write: what the AI changed, with Undo'],
    ['an1', 'write', 'waiting', 'Write: a rewrite that waits for you'],
    ['an1', 'write', 'history', 'Write: history of a section'],
    ['an1', 'questions', 'list', 'Questions: 828 exercises'],
    ['an1', 'questions', 'filtered', 'Questions: filtered, text garbled'],
    ['an1', 'questions', 'open', 'Questions: one question open'],
    ['an1', 'questions', 'reread', 'Questions: read again with AI'],
    ['an1', 'export', 'ready', 'Export: ready'],
    ['an1', 'export', 'done', 'Export: done'],
    ['', 'lost', 'book', 'A book that cannot be found'],
  ];
  /* The screens each book has in this round. */
  const HAS = { calc: ['write', 'review', 'export'], an1: ['write', 'questions', 'review', 'export'], td: ['write', 'review', 'run', 'sources', 'setup', 'outline'], alg: ['write'] };
  const VARS = { q: ['By topic', 'One list'], r: ['By kind', 'By chapter'] };

  /* ---------- state ---------- */
  let S;
  let timers = [];
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const Q = (n) => `<button type="button" class="dm q" data-act="dec" data-k="q" data-n="${n}" aria-label="Open question ${n}">Q${n}</button>`;
  const N = (n) => `<button type="button" class="dm" data-act="dec" data-k="n" data-n="${n}" aria-label="Note ${n}">N${n}</button>`;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const mock = (label, msg, cls = 'btn sm') => `<button type="button" class="${cls}" data-act="mock" data-msg="${esc(msg)}">${label}</button>`;

  function fresh() {
    return {
      screen: 'books', book: 'calc', v: { q: 'a', r: 'a' },
      st: {}, view: 'marks',
      sec: '1.1', sel: null, ev: null, evn: null, edit: null, edited: false, report: false, hist: false, histOpen: null, prop: 'waiting',
      qfilter: null, qlist: 't', q: null, qfix: 'none', qpart: 'Statement', qpage: 1,
      rtab: 'wait', ropen: null, tick: {}, xopen: false,
      exp: { calc: 'none', an1: 'none' },
      job: 'running', joined: {}, gate: 'waiting', oedit: false, osec: null,
      open: { 'rk-diff': true, 'rc-1': true, qc6: true, 'qt6-0': true },
    };
  }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }
  function later(ms, fn) { timers.push(setTimeout(() => { fn(); render(); }, ms)); }

  /* ---------- what the state means ---------- */
  const xp = () => S.exp[S.book];
  const findById = (id) => (id === 'r1' ? R1 : [...FIND, ...TDF].find((f) => f.id === String(id)));
  const fs = (id) => S.st[id] || (id === 'r1' ? 'none' : findById(id).init || 'open');
  const finds = () => (S.book === 'calc' ? FIND : S.book === 'td' ? TDF : S.book === 'an1' && fs('r1') !== 'none' ? [R1] : []);
  const inState = (...st) => finds().filter((f) => st.includes(fs(f.id)));
  /* "working" counts every finding a job holds: in work now or in its queue. */
  function counts() {
    return { open: inState('open').length, working: inState('working', 'queued').length, marked: inState('fixed').length };
  }
  /* The fix job of Tecnologie Digitali. It stands still until a button moves it. */
  const inJob = () => inState('working', 'queued');
  const jobActive = () => S.book === 'td' && ['running', 'paused'].includes(S.job) && inJob().length > 0;
  const jobSet = (f) => f.job || S.joined[f.id];
  const tdFixed = () => JOB_BASE + TDF.filter((f) => jobSet(f) && ['fixed', 'kept'].includes(fs(f.id))).length;
  const tdFailed = () => TDF.filter((f) => f.failed && fs(f.id) === 'open');
  const jobTotal = () => tdFixed() + tdFailed().length + TDF.filter((f) => ['working', 'queued'].includes(fs(f.id))).length;
  function tdFinish() {
    TDF.forEach((f) => { if (['working', 'queued'].includes(fs(f.id))) S.st[f.id] = 'fixed'; });
    S.job = 'done';
  }
  function answered() {
    const b = BASE[S.book];
    return { fixed: b.fixed + inState('fixed', 'kept').length, dismissed: b.dismissed + inState('dismissed').length, accepted: b.accepted + inState('accepted').length };
  }
  const answeredSum = () => { const a = answered(); return a.fixed + a.dismissed + a.accepted; };
  const answeredLine = () => { const a = answered(); return `${a.fixed} fixed, ${a.dismissed} dismissed, ${a.accepted} accepted as they are`; };
  const changedAn = () => ['fixed', 'kept'].includes(fs('r1')) || S.edited || ['applied', 'kept'].includes(S.prop);
  function jobName() {
    if (S.book === 'td') return jobActive() ? `Fixing ${plural(jobTotal(), 'finding', 'findings')}` : '';
    if (S.book === 'alg') return S.gate === 'approved' ? 'Writing 26 sections' : '';
    const w = inState('working');
    if (w.length) {
      const secs = [...new Set(w.map((f) => f.s))];
      return `Fixing ${plural(w.length, 'finding', 'findings')}${secs.length === 1 ? ` in ${secs[0]}` : ''}`;
    }
    if (S.qfix === 'working') return 'Reading question #1 again';
    if (xp() === 'running') return 'Making the book file';
    return '';
  }
  function status() {
    const c = counts(), b = S.book;
    if (b === 'alg') {
      const w = S.gate === 'approved';
      return { st: ['Done', BOOKS.alg.src, 'Approved', w ? 'Writing 26 sections' : 'Chapter 1 waits for your approval', 'After writing', 'After review'], at: 4, waits: !w };
    }
    const wait = c.open ? `${plural(c.open, 'finding waits', 'findings wait')} for your answer` : '';
    const rv = c.working ? jobName() : wait || 'Every finding answered';
    let ex;
    if (xp() === 'done') ex = 'Exported today';
    else if (xp() === 'running') ex = 'Making the book file';
    else if (c.open || c.working) ex = 'Waits for Review';
    else if (b === 'an1') ex = changedAn() ? '1 section changed since 4 Dec' : 'Exported 4 Dec';
    else ex = 'Ready for the final export';
    const at = c.open || c.working ? 5 : xp() === 'done' || (b === 'an1' && !changedAn()) ? 0 : 6;
    return { st: ['Done', BOOKS[b].src, 'Approved', BOOKS[b].wr, rv, ex], at, more: c.working && wait ? `, and ${wait}` : '' };
  }
  function allAnswered() {
    FIND.forEach((f) => { S.st[f.id] = ['figure', 'hyp'].includes(f.k) ? 'accepted' : 'kept'; });
  }
  function moment() {
    const s = S.screen, b = S.book;
    if (s === 'books') return 'list';
    if (s === 'lost') return 'book';
    if (['sources', 'setup', 'outline'].includes(s)) return 'long';
    if (s === 'run') return jobActive() ? (S.job === 'paused' ? 'paused' : 'running') : S.job === 'stopped' ? 'stopped' : 'done';
    if (s === 'write') {
      if (b === 'calc') return 'read';
      if (b === 'td') return inJob().some((f) => f.s === S.sec) ? 'fixing' : 'read';
      if (b === 'alg') return S.gate === 'approved' ? 'writing' : 'gate';
      if (S.hist) return 'history';
      if (S.sec === '4.4' && S.prop === 'waiting') return 'waiting';
      const f = fs('r1');
      if (f === 'working') return 'working';
      if (f === 'fixed') return 'changed';
      if (S.report) return 'report';
      if (S.edit) return 'edit';
      if (S.ev) return 'evidence';
      return 'read';
    }
    if (s === 'questions') return S.q != null ? (S.qfix === 'changed' ? 'reread' : 'open') : S.qfilter ? 'filtered' : 'list';
    const c = counts();
    if (s === 'review') {
      if (b === 'td' && jobActive()) return S.ropen != null ? 'jobfinding' : 'job';
      if (!c.open && !c.working) return 'clear';
      if (c.marked) return 'fixed';
      return S.ropen != null ? 'finding' : 'open';
    }
    return xp() === 'done' ? 'done' : c.open || c.working ? 'blocked' : 'ready';
  }
  /* The open question that has two drawings on this screen, if any. */
  function varKey() {
    if (S.screen === 'questions' && S.q == null && !S.qfilter) return 'q';
    if (S.screen === 'review' && S.rtab === 'wait' && counts().open) return 'r';
    return null;
  }
  function preset(book, screen, m) {
    const v = S ? S.v : null;
    clearTimers();
    S = fresh();
    if (v) S.v = v;
    S.book = BOOKS[book] ? book : 'calc';
    S.screen = screen;
    if (screen === 'questions') S.book = 'an1';
    S.sec = BOOKS[S.book].def;
    if (screen === 'write' && S.book === 'an1') {
      if (m === 'evidence') { S.sel = 'd1'; S.ev = 'd1'; }
      else if (m === 'edit') { S.sel = 'p2'; S.edit = 'p2'; }
      else if (m === 'report') { S.sel = 'p1'; S.report = true; }
      else if (m === 'working') S.st.r1 = 'working';
      else if (m === 'changed') S.st.r1 = 'fixed';
      else if (m === 'waiting') S.sec = '4.4';
      else if (m === 'history') { S.st.r1 = 'kept'; S.hist = true; S.histOpen = 0; }
    }
    if (screen === 'questions') {
      if (m !== 'list') { S.qfilter = 'garbled'; S.qlist = 'g'; }
      if (m === 'open' || m === 'reread') S.q = 0;
      if (m === 'reread') S.qfix = 'changed';
    }
    if (screen === 'review' && S.book === 'calc') {
      if (m === 'finding' || m === 'fixed') { S.ropen = '17'; S.open['rk-hyp'] = true; S.open['rc-3'] = true; }
      if (m === 'fixed') S.st['17'] = 'fixed';
      if (m === 'clear') allAnswered();
    }
    if (screen === 'review' && S.book === 'td' && m === 'jobfinding') { S.ropen = 't14'; S.open['rk-sol'] = true; S.open['rc-5'] = true; }
    if (screen === 'run' && m === 'done') tdFinish();
    if (screen === 'export') {
      if (S.book === 'an1') { S.st.r1 = 'kept'; S.xopen = m !== 'done'; }
      else if (m !== 'blocked') allAnswered();
      if (m === 'done') S.exp[S.book] = 'done';
    }
  }

  /* ---------- small pieces ---------- */
  const det = (key, cls, summary, body, def) => `<details class="${cls}" data-open="${key}"${(key in S.open ? S.open[key] : def) ? ' open' : ''}><summary>${summary}</summary>${body}</details>`;
  const seg = (act, cur, opts, label) => `<span class="seg2" role="group" aria-label="${label}">${opts.map(([k, t]) => `<button type="button" data-act="${act}" data-k="${k}" aria-pressed="${k === cur}">${t}</button>`).join('')}</span>`;

  /* Whole words only, so a change never splits a word. */
  function diff(a, b) {
    const A = a.split(' '), B = b.split(' '), m = A.length, n = B.length;
    const L = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = [];
    const push = (t, w) => { const last = out[out.length - 1]; if (last && last[0] === t) last[1] += ' ' + w; else out.push([t, w]); };
    let i = 0, j = 0;
    while (i < m && j < n) {
      if (A[i] === B[j]) { push('=', A[i]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) push('-', A[i++]); else push('+', B[j++]);
    }
    while (i < m) push('-', A[i++]);
    while (j < n) push('+', B[j++]);
    return out.map(([t, w]) => (t === '=' ? esc(w) : t === '-' ? `<del>${esc(w)}</del>` : `<ins>${esc(w)}</ins>`)).join(' ');
  }

  /* The one way a change by the AI is shown, in the text, in Review, in Questions and in Export. */
  function change(o) {
    const sides = S.view === 'sides' || o.sidesOnly;
    const body = sides
      ? `<div class="ba"><div><b>Before</b>${esc(o.before)}</div><div><b>After</b>${esc(o.after)}${o.afterExtra || ''}</div></div>`
      : `${diff(o.before, o.after)}${o.afterExtra || ''}`;
    const sw = o.sidesOnly ? '' : `<span class="sp">${seg('view', S.view, [['marks', 'Marked changes'], ['sides', 'Before and after']], 'How the change is shown')}</span>`;
    let foot = '';
    if (o.state === 'applied') foot = `<button type="button" class="btn sm" data-act="undo" data-k="${o.key}">Undo</button><button type="button" class="btn sm" data-act="keep" data-k="${o.key}">Keep</button><span class="mut small">The change is already in the book. Keep only takes this mark away.</span>`;
    if (o.state === 'waiting') foot = '<button type="button" class="btn sm pri" data-act="apply">Apply</button><button type="button" class="btn sm" data-act="discard">Discard</button><span class="mut small">The book has the text marked as before until you apply.</span>';
    if (o.state === 'reopen') foot = `<button type="button" class="btn sm" data-act="undo" data-k="${o.key}">Undo and open the finding again</button>`;
    return `<div class="chg"><div class="chg-h"><span class="tag inv">${o.state === 'waiting' ? 'Rewrite by AI, not applied' : 'Changed by AI'}</span><span>${o.head}</span>${o.mark === false ? '' : o.state === 'waiting' ? Q(4) : N(7)}${sw}</div>
      ${o.why ? `<div class="chg-why">${o.why}</div>` : ''}<div class="chg-b${o.small ? ' q' : ''}">${body}</div>${foot ? `<div class="chg-f">${foot}</div>` : ''}</div>`;
  }
  const fixHead = (f) => `today at 14:02, Claude Sonnet, ${f.k === 'you' ? 'fix for your report' : `fix for "${KINDS[f.k].t}"`}`;
  const fieldNote = (f) => (f.field ? `<p class="mut small" style="margin-top:6px">Difficulty field: ${f.field}</p>` : '');
  const fchange = (f, state, mark) => (f.a ? change({ key: `f:${f.id}`, before: f.b, after: f.a, head: fixHead(f), state, small: true, afterExtra: fieldNote(f), mark })
    : '<p class="wnote">Mockup note: the text after this fix is not drawn. A drawn one is in the list of fixes of the job.</p>');

  function answers(ids, all) {
    const k = ids.join(','), n = ids.length, many = all && n > 1;
    const fix = jobActive() ? (many ? `Add all ${n} to the fix job` : 'Add to the fix job') : many ? `Fix all ${n}` : 'Fix';
    return `<button type="button" class="btn sm pri" data-act="fix" data-ids="${k}">${fix}</button>
      <button type="button" class="btn sm" data-act="answer" data-k="accepted" data-ids="${k}">${many ? 'Accept all as they are' : 'Accept as it is'}</button>
      <button type="button" class="btn sm" data-act="answer" data-k="dismissed" data-ids="${k}">${many ? 'Dismiss all' : 'Dismiss'}</button>`;
  }
  const working = (what) => `<div class="rowb"><span class="tag">AI working</span><b>${what}</b><span class="bar" role="progressbar" aria-label="${what}"></span></div>
    <p class="wnote">Mockup note: the work ends by itself after a few seconds when you started it with a button. <button type="button" class="lnk" data-act="finishNow">Show the result now</button></p>`;

  /* ---------- frame: top bar, path, end block ---------- */
  function top(inBook) {
    const job = inBook ? jobName() : '';
    const others = [['Chimica di base', 'Exported 4 Dec'], ['Fisica 1', 'Exported 2 Dec'], ['Analisi Matematica 2', 'Exported 2 Dec'], ['Industrie creative digitali', 'Step 3 of 6, Outline']];
    const sw = inBook ? `<button type="button" class="lnk" data-act="books">All books</button>
      <details class="swt"><summary><span>${esc(BOOKS[S.book].t)}</span></summary><div class="swt-m">
        ${['td', 'alg', 'calc', 'an1'].map((k) => `<button type="button" data-act="book" data-k="${k}"${k === S.book ? ' aria-current="true"' : ''}><b>${esc(BOOKS[k].t)}</b><span>Opens at the step where the book stands</span></button>`).join('')}
        ${others.map(([t, s]) => `<button type="button" data-act="mock" data-msg="Mockup: this round draws four books: Tecnologie Digitali, Algebra Lineare e Geometria, Calcolo Numerico and Analisi Matematica 1."><b>${t}</b><span>${s}</span></button>`).join('')}
      </div></details>` : '';
    const far = job && S.book === 'td' ? `, ${tdFixed()} of ${jobTotal()}` : '';
    const paused = S.book === 'td' && S.job === 'paused';
    const pill = job ? `<button type="button" class="busy-pill sp" data-act="job"${S.screen === 'run' ? ' aria-current="page"' : ''} aria-label="${job}${far}. See the job">${paused ? '<span class="tag">Paused</span>' : '<span class="bar" aria-hidden="true"></span>'}${job}${far}</button>` : '';
    return `<header class="top"><div class="top-in"><span class="brand">Smart Builder</span>${sw}${pill}</div></header>`;
  }
  function chrome(cur) {
    const { st, at, waits, more } = status();
    const items = STEPS.map((nm, i) => {
      const n = i + 1;
      const cls = [n === cur ? 'cur' : '', at === 0 || n < at ? 'done' : '', n === at ? 'at' : ''].filter(Boolean).join(' ');
      return `<li class="${cls}"><button type="button" class="step" data-act="step" data-n="${n}"${n === cur ? ' aria-current="step"' : ''}><span class="n">${n}</span><span><span class="nm">${nm}</span><span class="st">${st[i]}</span></span></button></li>`;
    }).join('');
    let now = at ? `<b>This book is at step ${at} of 6, ${STEPS[at - 1]}:</b> ${st[at - 1].charAt(0).toLowerCase() + st[at - 1].slice(1)}${more || ''}.` : `<b>All six steps of this book are done.</b> ${S.book === 'an1' ? `One point is still open in Write: ${GARBLED}.` : 'It is exported and nothing waits for you.'}`;
    now = `<p class="path-now">${now}</p>`;
    /* A book that stopped for the owner says so right under the path, on every screen of the book. */
    if (waits) now = `<div class="waitb" role="status"><span class="tag inv">Waits for you</span><span><b>This book stopped at step ${at} of 6, ${STEPS[at - 1]}.</b> Chapter 1 has waited for your approval since yesterday at 23:40, and nothing else is written until you approve it.</span>${N(3)}<button type="button" class="btn sm" data-act="toEnd">Go to the approval</button></div>`;
    return `${top(true)}<nav class="path" aria-label="The steps of this book"><ol>${items}</ol>${now}</nav>`;
  }
  const head = (n, title, job, right = '') => `<div class="head head-r"><div><p class="kick">Step ${n} of 6</p><h1>${title}</h1><p class="job">${job}</p></div>${right}</div>`;
  const end = (n, text, actions = '', wide = '') => `<section class="end" aria-label="Where step ${n} stands"><div class="end-t">${text}</div>${actions ? `<div class="end-a">${actions}</div>` : ''}${wide ? `<div style="grid-column:1/-1">${wide}</div>` : ''}</section>`;
  const nextStep = () => {
    const { st, at } = status();
    if (!at && S.book === 'an1') return [`<p>All six steps are done. One point is still open in Write: ${GARBLED}.</p>`, '<button type="button" class="btn pri" data-act="open" data-k="an1" data-s="garbled">See the garbled questions</button>'];
    if (!at) return ['<p>All six steps are done, and nothing waits for you in this book.</p>', '<button type="button" class="btn" data-act="books">Back to the books</button>'];
    return [`<p>Next: step ${at}, ${STEPS[at - 1]}. ${st[at - 1]}.</p>`, `<button type="button" class="btn pri" data-act="step" data-n="${at}">Go to ${STEPS[at - 1]}</button>`];
  };
  const writeSwitch = (cur) => `<div class="rowb">${seg('part', cur, [['write', 'Chapters'], ['questions', BOOKS[S.book].nq ? `Questions (${BOOKS[S.book].nq})` : 'Questions']], 'The two parts of Write')}${Q(1)}</div>`;

  /* ---------- Books ---------- */
  function booksView() {
    const keep = S.book;
    const card = (o) => `<article class="card bk${o.waits ? ' waits' : ''}" data-title="${esc(o.t.toLowerCase())}">${o.flag ? `<div class="bk-flag">${o.flag}</div>` : ''}<div><h2>${esc(o.t)}</h2><p class="mut small">${o.facts}</p>
        <p class="bk-state">${o.state}</p>${o.pts && o.pts.length ? `<ul class="bk-pts">${o.pts.map((p) => `<li>${p}</li>`).join('')}</ul>` : ''}</div>
      <div class="bk-a">${o.act}</div>
      ${det(`bk-${o.t}`, 'fold bk-more', 'More', `<div class="rowb">${mock('Setup', 'Mockup: Setup opens as drawn in round 1. A long book is drawn on Tecnologie Digitali.')}${mock('Download the book file (.ptsb)', 'Mockup: this downloads the last exported file.')}${mock('Archive', 'Mockup: archiving asks you to confirm first.')}</div>`)}</article>`;
    const openBtn = (k, s, label, cls = 'btn sm') => `<button type="button" class="${cls}" data-act="open" data-k="${k}" data-s="${s}">${label}</button>`;
    const need = [], busy = [], lines = [];

    /* A new book that stopped after chapter 1. It comes first, because nothing moves until the owner acts. */
    if (S.gate !== 'approved') {
      need.push(card({ t: BOOKS.alg.t, waits: true, facts: '2 sources, 31 sections planned, 5 written yesterday at 23:40',
        flag: `<span class="tag inv">Waits for your approval</span><span>since yesterday at 23:40, for 15 hours</span>${N(3)}`,
        state: '<b>Stopped at step 4 of 6, Write.</b> Chapter 1 is written. The other 26 sections are not written until you approve it.',
        act: openBtn('alg', 'write', 'Read and approve chapter 1', 'btn pri') }));
    } else {
      busy.push(card({ t: BOOKS.alg.t, facts: '2 sources, 31 sections planned, 5 written',
        flag: '<span class="tag">AI working</span><span>Writing 26 sections: chapter 2 of 7 is in work</span>',
        state: '<b>Step 4 of 6, Write.</b> You approved chapter 1 today. Nothing waits for you.', act: openBtn('alg', 'write', 'Open the book') }));
    }

    /* The book of the audit: a job is changing it while some findings wait for the owner. */
    S.book = 'td';
    let c = counts();
    const act = jobActive(), open = inState('open'), bad = tdFailed().length;
    const kindN = (k) => open.filter((f) => f.k === k && !f.failed).length;
    const tdFlag = act ? `<span class="tag">${S.job === 'paused' ? 'Paused' : 'AI working'}</span><span>${jobName()}: ${tdFixed()} of ${jobTotal()} fixed</span>${prog(tdFixed(), jobTotal(), 'sm')}${N(2)}` : '';
    const tdFacts = `45 sources, 76 sections, 280 questions, text last changed ${act ? '2 minutes ago by the fix job' : 'today'}`;
    if (c.open) {
      const pts = [];
      if (kindN('sol')) pts.push(`${plural(kindN('sol'), 'solution does', 'solutions do')} not match ${kindN('sol') === 1 ? 'its exercise' : 'their exercises'}`);
      if (kindN('you')) pts.push(`${plural(kindN('you'), 'problem', 'problems')} reported by you today`);
      if (kindN('figure')) pts.push(`${plural(kindN('figure'), 'note', 'notes')} about a figure`);
      const rest = open.filter((f) => !f.failed && !['sol', 'you', 'figure'].includes(f.k)).length;
      if (rest) pts.push(plural(rest, 'other finding', 'other findings'));
      if (bad) pts.push(`${plural(bad, 'finding', 'findings')} that the AI could not fix`);
      need.push(card({ t: BOOKS.td.t, facts: tdFacts, flag: tdFlag,
        state: `<b>Step 5 of 6, Review.</b> ${plural(c.open, 'finding waits', 'findings wait')} for your answer.${act ? ` The other ${inJob().length} open findings are in the fix job, so no button here offers to fix them.` : ''}`, pts,
        act: openBtn('td', 'review', c.open === 1 ? 'Answer the finding' : `Answer the ${c.open} findings`, 'btn pri') + (act ? openBtn('td', 'run', 'See the job') : '') + openBtn('td', 'write', 'Open the book') }));
    } else if (act) {
      busy.push(card({ t: BOOKS.td.t, facts: tdFacts, flag: tdFlag, state: '<b>Step 5 of 6, Review.</b> Nothing waits for you.', act: openBtn('td', 'run', 'See the job') + openBtn('td', 'write', 'Open the book') }));
    } else lines.push([BOOKS.td.t, 'Every finding answered, not exported yet', 'td']);

    S.book = 'calc';
    c = counts();
    const kinds = (k) => inState('open', 'working').filter((f) => f.k === k).length;
    if (c.open || c.working) {
      const pts = [];
      if (kinds('diff')) pts.push(`${plural(kinds('diff'), 'exercise starts', 'exercises start')} with a difficulty label such as "(facile)"`);
      if (kinds('comma')) pts.push('1 list in section 2.5 reads as a decimal number');
      const rv = kinds('figure') + kinds('hyp');
      if (rv) pts.push(`${plural(rv, 'note', 'notes')} from the reviewer, in ${rv === 2 ? 'sections 2.2 and 3.6' : kinds('figure') ? 'section 2.2' : 'section 3.6'}`);
      need.push(card({ t: BOOKS.calc.t, facts: '7 sources, 26 sections, 88 questions, text last changed on 3 Dec',
        flag: c.working ? `<span class="tag">AI working</span><span>${jobName()}</span>` : '',
        state: `<b>Step 5 of 6, Review.</b> ${plural(c.open + c.working, 'finding waits', 'findings wait')} for your answer, and the final export waits for them.`, pts,
        act: openBtn('calc', 'review', 'Answer the findings', 'btn pri') + openBtn('calc', 'write', 'Open the book') }));
    } else if (xp() !== 'done') {
      need.push(card({ t: BOOKS.calc.t, facts: '7 sources, 26 sections, 88 questions, text last changed today', state: '<b>Step 6 of 6, Export.</b> Every finding has an answer, and the book is ready for the final export.',
        act: openBtn('calc', 'export', 'Go to Export', 'btn pri') + openBtn('calc', 'write', 'Open the book') }));
    } else lines.push([BOOKS.calc.t, 'Exported today, 26 sections, 88 questions', 'calc']);

    need.push(card({ t: 'Industrie creative digitali', facts: '1 deck with 27 slides, 3 linked pages, text last changed today', state: '<b>Step 3 of 6, Outline.</b> The outline waits for your approval.',
      pts: ['12 sections have no source material and need a choice', 'Slide 17 could not be read'],
      act: mock('Go to Outline', 'Mockup: this book was drawn in round 1.', 'btn pri') + mock('Open the book', 'Mockup: this book was drawn in round 1.') }));

    S.book = 'an1';
    const exported = xp() === 'done';
    if (changedAn() && !exported) {
      need.push(card({ t: BOOKS.an1.t, facts: '16 sources, 56 sections, 1000 questions, text last changed today', state: '<b>Step 6 of 6, Export.</b> The book changed after the export of 4 Dec.',
        pts: ['1 section changed today, so the exported file has the older text', GARBLED],
        act: openBtn('an1', 'export', 'Export again', 'btn pri') + openBtn('an1', 'write', 'Open the book') }));
    } else {
      need.push(card({ t: BOOKS.an1.t, facts: `16 sources, 56 sections, 1000 questions, exported ${exported ? 'today' : 'on 4 Dec'}`, state: '<b>All six steps are done.</b> One point is still open in Write.', pts: [GARBLED],
        act: openBtn('an1', 'garbled', 'See the garbled questions', 'btn pri') + openBtn('an1', 'write', 'Open the book') }));
    }
    S.book = keep;
    lines.push(['Chimica di base', 'Exported on 4 Dec, 77 sections, 246 questions'], ['Fisica 1', 'Exported on 2 Dec, 68 sections, 270 questions'], ['Analisi Matematica 2', 'Exported on 2 Dec, 53 sections, 256 questions']);
    const line = ([t, s, k]) => `<li class="bkline" data-title="${esc(t.toLowerCase())}"><b>${esc(t)}</b><span class="mut small">${s}</span>${k ? openBtn(k, 'write', 'Open') : mock('Open', 'Mockup: this round draws four books: Tecnologie Digitali, Algebra Lineare e Geometria, Calcolo Numerico and Analisi Matematica 1.')}</li>`;
    return `${top(false)}<main class="page narrow">
      <div class="head head-r"><div><h1>Books</h1><p class="job">The books that need you come first, each with what is open and the next thing to do.</p></div>${mock('New book', 'Mockup: New book was drawn in round 1.', 'btn pri')}</div>
      <div class="bk-tools"><input type="search" id="find" placeholder="Find a book" aria-label="Find a book"><span class="mut small">${need.length + busy.length + lines.length} books</span></div>
      <div class="sec-h" style="margin-top:0"><h2>Need you (${need.length}) ${N(1)}</h2></div>
      ${need.join('')}
      ${busy.length ? `<div class="sec-h"><h2>Working, nothing for you (${busy.length})</h2></div>${busy.join('')}` : ''}
      <div class="sec-h"><h2>Nothing open (${lines.length})</h2></div>
      <ul class="card">${lines.map(line).join('')}</ul>
      <p class="mut" id="nofind" hidden style="margin-top:16px">No book has that name.</p>
    </main>`;
  }

  /* ---------- Write: chapters ---------- */
  const curSec = () => SEC[S.book][S.sec];
  function rail() {
    const sec = curSec(), b = S.book;
    const byFinds = b === 'calc' || b === 'td';
    /* The strongest state among the findings of a section or a chapter: the AI at work, then the queue, then what waits for the owner. */
    const tagOf = (list, short) => {
      const n = (...st) => list.filter((f) => st.includes(fs(f.id))).length;
      if (n('working')) return '<span class="tag dash">AI working</span>';
      if (n('queued')) return '<span class="tag dash">in the queue</span>';
      if (n('open')) return `<span class="tag">${short ? n('open') : plural(n('open'), 'finding', 'findings')}</span>`;
      if (n('fixed') && !short) return `<span class="tag">${plural(n('fixed'), 'change', 'changes')}</span>`;
      return '';
    };
    const secTag = (num) => {
      if (byFinds) return tagOf(finds().filter((f) => f.s === num));
      if (b === 'alg') return '';
      if (num === '1.1') { const f = fs('r1'); return f === 'working' ? '<span class="tag dash">AI working</span>' : f === 'open' ? '<span class="tag">1 finding</span>' : f === 'fixed' ? '<span class="tag">1 change</span>' : ''; }
      if (num === '4.4') return S.prop === 'waiting' ? '<span class="tag">Rewrite waits</span>' : S.prop === 'applied' ? '<span class="tag">1 change</span>' : '';
      return '';
    };
    const chTag = (n) => {
      if (byFinds) return tagOf(finds().filter((f) => f.s.split('.')[0] === String(n)), true);
      if (b === 'alg' && n > 1) return `<span class="tag dash">${S.gate !== 'approved' ? 'not written' : n === 2 ? 'AI working' : 'in the queue'}</span>`;
      return '';
    };
    const items = CH[b].map(([n, t, secs]) => {
      const open = n === sec.ch && secs;
      const target = Object.keys(SEC[b]).find((k) => SEC[b][k].ch === n) || '';
      const chBtn = `<button type="button" class="rch" data-act="sec" data-k="${target}" aria-expanded="${!!open}"><span class="cn">${n}</span><span class="ct">${esc(t)}</span>${open ? '' : chTag(n)}</button>`;
      const list = open ? `<ul>${secs.map((s, i) => { const num = `${n}.${i + 1}`; return `<li><button type="button" class="rsec" data-act="sec" data-k="${SEC[b][num] ? num : ''}"${num === S.sec ? ' aria-current="true"' : ''}><span>${num}</span><span class="ct">${esc(s)}</span>${secTag(num)}</button></li>`; }).join('')}</ul>` : '';
      return `<li>${chBtn}${list}</li>`;
    }).join('');
    return `<nav class="rail" aria-label="Chapters"><div class="rail-h">Chapters</div><ul>${items}</ul></nav>`;
  }

  function evidence(p) {
    const sec = curSec();
    const notes = p.cites || [];
    const headRow = `<div class="under-h"><h3>Sources of "${esc(p.name)}" ${N(5)}</h3><button type="button" class="btn sm" data-act="evClose">Close</button></div>`;
    let body;
    if (!notes.length) {
      body = `<p>No source is cited for this passage. ${sec.notes} source notes were gathered for this section, and none of them is tied to it.</p>
        <div class="rowb">${mock('Rewrite it with its sources', 'Mockup: this asks the AI to write the passage again and cite the notes it uses.')}${mock('Add a source by hand', 'Mockup: this lets you pick a page of one of your files.')}</div>`;
    } else {
      body = notes.map((n, i) => {
        const x = NOTES[n];
        const tag = x.bad ? '<span class="tag dash">Text garbled</span>' : '<span class="tag">Quote found in the source</span>';
        return det(`note-${n}`, 'note', `<span class="cite" aria-hidden="true">${n}</span><span class="src">${esc(x.f)}, ${x.p}</span>${tag}${i === 0 ? N(6) : ''}`,
          `<div class="note-b"><blockquote>${esc(x.q)}</blockquote><div class="ph-img"><span>${x.p} of ${esc(x.f)}</span></div>
            <div class="rowb">${mock('Open the page', 'Mockup: this opens the page of the PDF.')}${mock("This source doesn't say this", 'Mockup: this adds a finding to Review, "the source does not support the passage".')}</div></div>`,
          S.evn ? S.evn === n : i === 0);
      }).join('');
      body = `<p class="small mut">${notes.length === 1 ? 'This passage cites 1 source note.' : `This passage cites ${notes.length} source notes. Each one opens on its own.`} "Quote found in the source" means the builder found these words in your file. It does not say that they support the passage.</p>${body}`;
    }
    return `<div class="under" id="evbox">${headRow}${body}</div>`;
  }
  function passageText(p) {
    if (p.find) { const f = findById(p.find); return ['kept', 'fixed'].includes(fs(f.id)) ? f.a || f.b : f.b; }
    if (p.prop) return ['applied', 'kept'].includes(S.prop) ? A44 : B44;
    return '';
  }
  function fmark(f) {
    const k = KINDS[f.k];
    return `<div class="fmark"><div class="fmark-h"><span class="tag inv">1 finding</span><span class="tag">${SEVL[k.sev]}</span><b>${k.t}</b></div>
      ${f.msg ? `<p class="small">${esc(f.msg)}</p>` : ''}
      <div class="rowb">${answers([f.id])}<button type="button" class="lnk small" data-act="toReview" data-id="${f.id}">See it in Review</button></div></div>`;
  }
  function passage(p) {
    if (p.h) return `<h2 class="ps-h">${p.h}</h2>`;
    if (p.more) return `<div class="bars" aria-hidden="true"><i></i><i style="width:93%"></i><i style="width:97%"></i><i style="width:58%"></i></div><p class="wnote">Mockup note: ${p.more}</p>`;
    const f = p.find ? findById(p.find) : null;
    const st = f ? fs(f.id) : '';
    if (st === 'fixed') return `<div class="ps" id="ps-${p.id}">${fchange(f, 'applied')}</div>`;
    if (p.prop && (S.prop === 'waiting' || S.prop === 'applied')) {
      return `<div class="ps" id="ps-${p.id}">${change({ key: 'prop', before: B44, after: A44, state: S.prop,
        head: 'Regenerate section, asked today at 13:38, Claude Sonnet. 1 passage differs and 17 stay the same',
        why: S.prop === 'waiting' ? 'This rewrite was not applied by itself because you edited section 4.4 while the AI was writing. Your edit is in the text marked as before.' : '' })}</div>`;
    }
    const text = p.html || esc(passageText(p));
    const label = p.box ? `<span class="bl">${p.box} <i>${p.title}</i></span>` : '';
    if (st === 'working' || st === 'queued') {
      const line = S.book === 'td' ? `<span class="tag">${st === 'queued' ? 'In the queue' : 'AI working'}</span><b>${jobName()}</b><button type="button" class="lnk small" data-act="job">See the job</button>` : working(jobName());
      return `<div class="ps busy" id="ps-${p.id}"><div class="ps-t">${label}${text}</div><div class="pa">${line}${N(8)}</div>
        <p class="mut small" style="margin-top:6px">This passage is locked until the fix is done. The rest of the section can still be edited.</p></div>`;
    }
    const sel = S.sel === p.id;
    const cites = (p.cites || []).length ? `<div class="small mut" style="margin-top:4px">Sources ${p.cites.map((n) => `<button type="button" class="cite" data-act="ev" data-p="${p.id}" data-n="${n}" aria-label="Source note ${n}">${n}</button>`).join('')}</div>` : '';
    let under = '';
    if (sel) {
      under += `<div class="pa"><button type="button" class="btn sm" data-act="edit" data-p="${p.id}">Edit</button><button type="button" class="btn sm" data-act="ev" data-p="${p.id}">Sources (${(p.cites || []).length})</button><button type="button" class="btn sm" data-act="report" data-p="${p.id}">Report a problem</button>${mock('Rewrite with AI', 'Mockup: the screen "Write: a rewrite that waits for you" shows the result of a rewrite.')}${N(4)}</div>`;
      if (S.edit === p.id) {
        under += `<div class="under"><div class="under-h"><h3>Editing this passage</h3><span class="mut small">Saved as you type</span></div>
          <textarea rows="6" aria-label="Text of the passage">${esc(p.md || passageText(p))}</textarea>
          <p class="mut small">Formulas are written between $ signs. The passage above shows the result as you type.</p>
          <div class="rowb"><button type="button" class="btn sm pri" data-act="editDone">Done</button></div></div>`;
      }
      if (S.report && f) {
        under += `<div class="under"><div class="under-h"><h3>Report a problem</h3><button type="button" class="btn sm" data-act="reportClose">Close</button></div><div class="form">
          <div class="fld"><span class="lab">Sentence</span><div class="quote">${esc(f.q)}</div><p class="hint">Select other words in the passage to report a different sentence.</p></div>
          <div class="fld"><label for="rw">What is wrong</label><textarea id="rw" rows="3">${esc(f.msg)}</textarea></div>
          <div class="fld"><label for="rs">Suggestion (optional)</label><input type="text" id="rs"></div>
          <div class="fld"><label for="rh">How serious</label><select id="rh"><option>Must fix: must not be published</option><option>Major</option><option selected>Minor</option></select></div>
          <div class="rowb"><button type="button" class="btn pri" data-act="repFix">Add and fix now</button><button type="button" class="btn" data-act="repAdd">Add to Review</button></div>
          <p class="mut small">"Add and fix now" sends this section to Claude. The fix is applied when it passes the checks, and the passage then shows what changed.</p></div></div>`;
      }
      if (S.ev === p.id) under += evidence(p);
    }
    return `<div class="ps${p.box ? ' box' : ''}${sel ? ' sel' : ''}" id="ps-${p.id}"><div class="ps-t" tabindex="0" role="button" aria-expanded="${sel}" data-act="sel" data-p="${p.id}">${label}${text}</div>${cites}${st === 'open' ? fmark(f) : ''}${under}</div>`;
  }

  function historyView() {
    const vers = [];
    if (['fixed', 'kept'].includes(fs('r1'))) vers.push({ d: 'Today, 14:02', who: 'Fixed by AI', by: 'Claude Sonnet', what: '1 passage changed, for your report "La frase è vaga…"', diff: true });
    if (S.edited) vers.push({ d: 'Today, 13:55', who: 'Edited by you', by: '', what: '1 passage changed' });
    vers.push({ d: '1 Dec 2026, 21:42', who: 'Converted by the builder', by: 'no AI', what: 'New book format: 2 definitions and 1 proposition became boxes. No words changed.' },
      { d: '2 Nov 2026, 11:18', who: 'Fixed by AI', by: 'GPT Luna', what: '2 passages changed, for findings of the first review' },
      { d: '2 Nov 2026, 09:17', who: 'Written by AI', by: 'Claude Sonnet', what: 'First version of the section' });
    const list = vers.map((v, i) => {
      const open = S.histOpen === i && v.diff;
      return `<li class="ver"><div class="ver-h"><b>${v.d}</b><span class="tag${i === 0 ? ' inv' : ''}">${v.who}</span>${v.by ? `<span class="mut small">${v.by}</span>` : ''}${i === 0 ? '<span class="mut small">This is the text in the book now</span>' : ''}</div>
        <p>${v.what}</p>
        <div class="rowb">${v.diff ? `<button type="button" class="btn sm" data-act="histOpen" data-k="${i}" aria-expanded="${open}">${open ? 'Hide what changed' : 'See what changed'}</button>` : mock('See what changed', 'Mockup: only the newest change is drawn. The others open the same way.')}
          ${i === 0 ? '' : mock('Restore this version', 'Mockup: restoring makes a new version on top, so nothing is lost.')}</div>
        ${open ? change({ key: 'f:r1', before: P1B, after: P1A, head: 'Passage 1 of 19', state: 'ro', mark: false }) : ''}</li>`;
    }).join('');
    return `<div class="doc"><div class="rowb" style="margin-bottom:10px"><button type="button" class="btn sm" data-act="histClose">&lsaquo; Back to the text</button></div>
      <div class="doc-h"><span class="sn">1.1</span><h1>History of this section ${N(9)}</h1></div>
      <p class="doc-meta">${plural(vers.length, 'version', 'versions')}, newest first. Each one says who made it and what changed.</p>
      <ul class="card" style="margin-top:14px">${list}</ul></div>`;
  }

  function writeView() {
    const sec = curSec(), b = S.book;
    const p = sec.ps.find((x) => x.id === S.ev);
    let meta = sec.meta;
    if (b === 'an1' && S.sec === '1.1') {
      if (['fixed', 'kept'].includes(fs('r1'))) meta = 'Last change: today at 14:02, fixed by AI for your report';
      else if (S.edited) meta = 'Last change: just now, edited by you';
    }
    if (b === 'an1' && S.sec === '4.4' && ['applied', 'kept'].includes(S.prop)) meta = 'Last change: just now, rewritten by AI';
    const title = b === 'an1' && S.sec === '4.4' ? 'Limiti di funzioni monotone' : sname(S.sec);
    const hasHist = b === 'an1' && S.sec === '1.1';
    const nHist = 3 + (['fixed', 'kept'].includes(fs('r1')) ? 1 : 0) + (S.edited ? 1 : 0);
    const histBtn = hasHist ? `<button type="button" class="btn sm" data-act="hist">History (${nHist} versions)</button>` : mock('History', 'Mockup: History is drawn on section 1.1 of Analisi Matematica 1.');
    const chList = CH[b].find((c) => c[0] === sec.ch)[2];
    const i = Number(S.sec.split('.')[1]);
    const prev = i > 1 ? `${sec.ch}.${i - 1} ${chList[i - 2]}` : `Introduction to chapter ${sec.ch}`;
    const next = i < chList.length ? `${sec.ch}.${i + 1} ${chList[i]}` : `Chapter ${sec.ch + 1}`;
    const doc = S.hist ? historyView() : `<article class="doc">
        <div class="doc-h"><span class="sn">${S.sec}</span><h1>${esc(title)}</h1></div>
        <p class="doc-meta">${meta}</p>
        <div class="tools">${mock('See it as in the reader', 'Mockup: the reader view has the same chapter list and the same links to the previous and next section.')}${histBtn}${mock('Regenerate section', 'Mockup: the screen "Write: a rewrite that waits for you" shows the result of a rewrite.')}${mock('Add figures with AI', 'Mockup: figures are left for a later round.')}</div>
        ${sec.ps.map(passage).join('')}
        <div class="secnav">${mock(`&lsaquo; Previous: ${esc(prev)}`, 'Mockup: this round draws one section of each chapter.', 'btn')}${mock(`Next: ${esc(next)} &rsaquo;`, 'Mockup: this round draws one section of each chapter.', 'btn')}</div>
      </article>`;
    /* the end block */
    let e;
    const c = counts();
    const mine = finds().filter((f) => f.s === S.sec);
    const here = mine.filter((f) => fs(f.id) === 'open').length;
    const locked = mine.filter((f) => ['working', 'queued'].includes(fs(f.id))).length;
    const marks = mine.filter((f) => fs(f.id) === 'fixed').length + (b === 'an1' && S.prop === 'applied' && S.sec === '4.4' ? 1 : 0);
    if (b === 'alg' && S.gate !== 'approved') {
      e = end(4, `<p><b>Chapter 1 is written and waits for your approval.</b> ${N(3)} It has waited since yesterday at 23:40. The other 6 chapters, with 26 sections, are not written until you approve it.</p>
        <p>Approving sends the outline and your 2 sources to Claude, one chapter after the other. The book stops here because "Wait for my approval of chapter 1" is on in Setup.</p>`,
      `<button type="button" class="btn pri" data-act="approveCh1">Approve chapter 1 and write the rest</button>${mock('Ask for changes to chapter 1', 'Mockup: this opens "Report a problem" for the whole chapter. The book keeps waiting.')}`);
    } else if (b === 'alg') e = end(4, '<p><b>The AI is working: writing 26 sections.</b> You approved chapter 1 today. Each chapter shows in the chapter list when it is written.</p>');
    else if (c.working && b === 'td') {
      e = end(4, `<p><b>The AI is working: ${jobName().toLowerCase()}.</b> ${locked ? `${plural(locked, 'passage', 'passages')} of this section ${locked === 1 ? 'is' : 'are'} locked until the fix is done. ` : ''}You can read and edit the rest.</p>`,
        '<button type="button" class="btn" data-act="job">See the job</button>');
    } else if (c.working) e = end(4, `<p><b>The AI is working: ${jobName().toLowerCase()}.</b> You can go on reading, and the passage shows the result when it is done.</p>`);
    else if (b === 'an1' && S.sec === '4.4' && S.prop === 'waiting') e = end(4, '<p><b>1 rewrite by the AI waits for your choice in this section.</b> The book keeps the current text until you apply it.</p>', '<button type="button" class="btn pri" data-act="apply">Apply the rewrite</button><button type="button" class="lnk" data-act="discard">Discard it</button>');
    else if (here) e = end(4, `<p><b>${plural(here, 'finding is', 'findings are')} open in this section${b === 'an1' ? '' : `, ${c.open} in the whole book`}.</b> You can answer ${here === 1 ? 'it' : 'them'} here, at the passage, or in Review.</p>`, '<button type="button" class="btn pri" data-act="step" data-n="5">Go to Review</button>');
    else if (marks) e = end(4, `<p><b>${plural(marks, 'change', 'changes')} by the AI ${marks === 1 ? 'is' : 'are'} marked in this section.</b> ${marks === 1 ? 'It is' : 'They are'} already in the book, and the export does not wait for you to look.</p>${nextStep()[0]}`, nextStep()[1]);
    else { const [t, a] = nextStep(); e = end(4, `<p><b>Nothing is open in this section.</b> ${BOOKS[b].nsec} of ${BOOKS[b].nsec} sections are written.</p>${t}`, a); }
    const mob = det('railm', 'railm', `<span>Chapter ${sec.ch}, section ${S.sec}</span><span class="mut small sp">Change section</span>`, rail(), false);
    return `${chrome(4)}<main class="page">${head(4, 'Write', 'Read the book, edit a passage and see where each passage comes from.', writeSwitch('write'))}
      <div class="ws">${rail()}${mob}${doc}</div>${e}</main>`;
  }

  /* ---------- Write: questions ---------- */
  const qFixed = (r) => !!r.clean && ['changed', 'kept'].includes(S.qfix);
  const qtags = (r) => `<span class="tag${r.st === 'draft' ? ' dash' : ''}">${r.st}</span><span class="tag dash">${r.or}</span><span class="tag dash">${r.d}</span>${r.g && !qFixed(r) ? '<span class="tag">text garbled</span>' : ''}`;
  const qrow = (r, i, list) => `<li class="row${S.q === i && S.qlist === list ? ' on' : ''}"><button type="button" class="row-b" data-act="q" data-k="${i}" data-l="${list}"><span class="w">#${r.n}</span><span class="t">${esc(qFixed(r) ? r.clean : r.t)}</span><span class="m">${qtags(r)}</span></button></li>`;
  function qByTopic() {
    const groups = QCH.map(([n, t, topics]) => {
      const tot = topics.reduce((a, x) => a + x[1], 0), dr = topics.reduce((a, x) => a + x[2], 0);
      const inner = topics.map(([name, q, d, tg], i) => {
        const drawn = name === QTOPIC;
        const rows = drawn ? `<ul class="rows">${QL.t.map((r, k) => qrow(r, k, 't')).join('')}<li class="row ph">${mock('Show the other 21 questions of this topic', 'Mockup: the rest of the topic opens in the same list.', 'lnk')}</li></ul>`
          : `<ul class="rows"><li class="row ph">Mockup note: the questions of this topic are not drawn. Open "${QTOPIC}" in chapter 6.</li></ul>`;
        return det(`qt${n}-${i}`, 'g in', `<span class="gt">${esc(name)}</span><span class="gc">${plural(q, 'question', 'questions')}, ${plural(d, 'draft', 'drafts')}</span><span class="tgt">target ${tg}, ${q >= tg ? 'met' : `${tg - q} missing`}</span>`, rows, false);
      }).join('');
      return det(`qc${n}`, 'g', `<span class="gt">${n} ${esc(t)}</span><span class="gc">${plural(tot, 'question', 'questions')} in ${plural(topics.length, 'topic', 'topics')}, ${plural(dr, 'draft', 'drafts')}</span>`, `<div class="g-b" style="border-top:0">${inner}</div>`, false);
    }).join('');
    const out = det('qcx', 'g', '<span class="gt">No topic</span><span class="gc">404 questions, all drafts from past exams</span>', '<div class="g-x"><p class="small">These questions were imported before the topics were mapped again, so they belong to no topic of the book.</p><div class="rowb">' + mock('Match them to topics with AI', 'Mockup: this sends the text of the 404 questions and the list of topics to Claude.') + '</div></div>', false)
      + det('qcy', 'g', '<span class="gt">Topics removed from the book</span><span class="gc">20 questions in 2 topics</span>', `<div class="g-x"><p class="small">Course alignment took the sections "Principio di induzione e coefficiente binomiale" (3 questions) and "Criteri del rapporto e della radice" (17 questions) out of the book on 2 Nov. Their questions stay out of the export until you put the sections back.</p><div class="rowb">${mock('Put the sections back', 'Mockup: course alignment is in Review.')}</div></div>`, false);
    return `<div class="sec-h" style="margin-top:16px"><h2>828 exercises by chapter and topic ${Q(6)}</h2><span class="mut small">424 belong to a topic of the book</span></div>${groups}${out}`;
  }
  function qFlat(rows, total, label) {
    const pages = Math.ceil(total / 25), from = (S.qpage - 1) * 25 + 1, to = Math.min(total, S.qpage * 25);
    const body = S.qpage === 1 ? `${rows.map((r, i) => qrow(r, i, 'g')).join('')}<li class="row ph">Mockup note: the other ${25 - rows.length} rows of this page are not drawn.</li>` : '<li class="row ph">Mockup note: only page 1 has real rows.</li>';
    return `<div class="card"><ul class="rows">${body}</ul>
      <div class="pager"><span>${from} to ${to} of ${total} ${label}</span><span class="rowb"><button type="button" class="btn sm" data-act="page" data-k="-1"${S.qpage === 1 ? ' disabled' : ''}>Previous</button><span>Page ${S.qpage} of ${pages}</span><button type="button" class="btn sm" data-act="page" data-k="1"${S.qpage === pages ? ' disabled' : ''}>Next</button></span></div></div>`;
  }
  function qEditor() {
    const list = QL[S.qlist], r = list[S.q];
    const where = S.qlist === 'g' ? (S.qfilter ? `${S.q + 1} of 546 in "Text looks garbled"` : `${S.q + 1} of 828`) : `${S.q + 1} of 27 in this topic`;
    let state = '';
    if (r.g && S.qfix === 'working') state = `<div class="warn">${working('Reading question #1 again')}</div>`;
    else if (r.clean && S.qfix === 'changed') state = change({ key: 'q', before: r.t, after: r.clean, sidesOnly: true, small: true, state: 'applied', head: 'today at 14:05, Claude Sonnet, read again from page 1 of the exam PDF',
      afterExtra: '<div class="bars" aria-hidden="true" style="max-width:260px"><i></i><i></i><i></i><i></i><i></i></div><span class="mut small">Mockup note: the five answers a) to e) are not drawn.</span>' });
    else if (r.g && S.qfix !== 'kept') state = `<div class="warn"><p><b>The text looks garbled.</b> The formulas lost their layout when the PDF was read, so the reader would show the text below as it is.</p>
      <div class="rowb">${r.clean ? '<button type="button" class="btn sm pri" data-act="reread">Read again with AI</button>' : mock('Read again with AI', 'Mockup: reading again is drawn on question #1.', 'btn sm pri')}${N(10)}<span class="mut small">Sends the page of the exam PDF to Claude.</span></div></div>`;
    const text = qFixed(r) ? r.clean : r.t;
    const part = S.qpart === 'Statement' ? `<textarea rows="5" aria-label="Statement">${esc(text)}</textarea>` : `<p class="quote mut">${S.qpart === 'Hint' ? 'No hint yet.' : r.or === 'authentic' ? 'No solution yet. The exam PDF has no answer key.' : 'Mockup note: the solution is not drawn.'}</p>`;
    return `<section class="card qed" id="qed">
      <div class="qed-h"><div class="rowb"><button type="button" class="btn sm qback" data-act="qClose">&lsaquo; Back to the list</button><h2>Question #${r.n}</h2><span class="mut small">${where}</span></div>
        <div class="rowb"><button type="button" class="btn sm" data-act="qNav" data-k="-1"${S.q === 0 ? ' disabled' : ''}>&lsaquo; Previous</button><button type="button" class="btn sm" data-act="qNav" data-k="1"${S.q === list.length - 1 ? ' disabled' : ''}>Next &rsaquo;</button></div></div>
      <div class="rowb">${qtags(r)}<span class="mut small">${r.src}</span></div>
      ${state}
      <div class="qcols"><div><p class="pane-t">${r.or === 'authentic' ? 'In the exam PDF' : 'Where it comes from'}</p>${r.or === 'authentic' ? `<div class="ph-img"><span>${r.src.split(',')[0]}, page 1</span></div>` : '<p class="quote mut">The builder wrote this exercise for chapter 6 and checked its solution.</p>'}</div>
        <div><p class="pane-t">Text</p>${seg('qpart', S.qpart, [['Statement', 'Statement'], ['Hint', 'Hint'], ['Solution', 'Solution']], 'Part of the question')}<div style="margin-top:8px">${part}</div></div></div>
      <div class="rowb">${mock('Mark as verified', 'Mockup: a verified question no longer counts as a draft.')}${mock('Change topic', 'Mockup: this opens the list of topics.')}${mock('Take out of the book', 'Mockup: the question stays here and is left out of the export.')}</div>
    </section>`;
  }
  function questionsView() {
    const chips = [['garbled', 'Text looks garbled', 546], ['nosol', 'No solution', 52], ['notopic', 'No topic', 404], ['removed', 'Topic removed from the book', 20]];
    const needs = `<div class="card pad"><div class="rowb" style="margin-bottom:8px"><h2>Needs a look</h2>${N(10)}</div>
      <div class="chips">${chips.map(([k, t, n]) => `<button type="button" class="chip" data-act="qfilter" data-k="${k}" aria-pressed="${S.qfilter === k}">${t} <b>${n}</b></button>`).join('')}${S.qfilter ? '<button type="button" class="lnk" data-act="qfilter" data-k="">Show all 828</button>' : ''}</div></div>`;
    const tabs = `<div class="rowb" style="margin-bottom:12px">${seg('qtab', 'ex', [['ex', 'Exercises (828)'], ['exam', 'Exam practice (172)']], 'Kind of question')}<span class="mut small">108 verified, 720 drafts taken from past exams as they were</span></div>`;
    let body, e;
    if (S.q != null) {
      const list = QL[S.qlist];
      body = `<div class="qsplit"><div class="card qlist"><ul class="rows">${list.map((r, i) => qrow(r, i, S.qlist)).join('')}</ul></div>${qEditor()}</div>`;
    } else if (S.qfilter) {
      body = `<div class="sec-h" style="margin-top:16px"><h2>546 questions look garbled</h2><span class="mut small">All of them come from the past exams</span></div>${qFlat(QL.g, 546, 'questions')}`;
    } else if (S.v.q === 'a') body = qByTopic();
    else {
      body = `<div class="sec-h" style="margin-top:16px"><h2>828 exercises in one list ${Q(6)}</h2></div>
        <div class="card pad" style="margin-bottom:10px"><div class="rowb"><select aria-label="Chapter"><option>All chapters</option></select><select aria-label="Topic"><option>All topics</option></select><select aria-label="Origin"><option>Any origin</option></select><select aria-label="Status"><option>Any status</option></select></div></div>
        ${det('qcov', 'g', `<span class="gt">Questions per topic</span><span class="gc">${QCH.reduce((a, x) => a + x[2].length, 0)} topics, all at their target or above</span>`, '<div class="g-x"><p class="small">Mockup note: the counter of each topic opens here, one line per topic. Variant A draws them.</p></div>', false)}
        <div style="margin-top:10px">${qFlat(QL.g, 828, 'exercises')}</div>`;
    }
    if (S.qfilter && S.q == null) e = end(4, '<p><b>546 of the 720 questions from past exams look garbled.</b> Reading them again sends the pages they come from, in 11 exam PDFs, to Claude. Each question then shows before and after, like every change by the AI.</p>', mock('Read these 546 again with AI', 'Mockup: reading all 546 is not drawn. Open question #1 to see one.', 'btn pri'));
    else if (S.q != null) e = '';
    else e = end(4, '<p><b>828 exercises and 172 exam questions.</b> 546 questions from past exams look garbled, and they go into the export as they are.</p>', '<button type="button" class="btn pri" data-act="qfilter" data-k="garbled">See the 546 garbled questions</button>');
    return `${chrome(4)}<main class="page">${head(4, 'Write', 'The questions of the book: exercises for each topic, and exam practice kept apart.', writeSwitch('questions'))}${tabs}${S.q == null ? needs : ''}${body}${e}</main>`;
  }

  /* ---------- Review ---------- */
  function fdetail(f) {
    const k = KINDS[f.k], st = fs(f.id);
    const place = f.ex ? `Exercise ${f.ex}, in ${f.s} ${esc(sname(f.s))}` : `${f.s} ${esc(sname(f.s))}`;
    const where = `<div class="rowb"><b>${place}</b><span class="tag">${SEVL[k.sev]}</span><span class="mut small">Found by ${k.by}${f.on === 'today' ? ' today' : ` on ${f.on}`}</span><button type="button" class="lnk small" data-act="openText" data-id="${f.id}">Open in the text</button></div>`;
    const wrong = `<div class="quote">${esc(f.q || f.b)}</div>
      <p><b>What is wrong.</b> ${f.msg ? esc(f.msg) : k.why}</p>${f.sug ? `<p><b>Suggested.</b> ${esc(f.sug)}</p>` : ''}
      ${f.raw ? `<p class="wnote">Mockup note: today this finding is labelled "${f.raw}", and its quote stops inside the formula: ${esc(f.rawq)} ${N(12)}</p>` : ''}`;
    if (st === 'working' || st === 'queued') {
      if (S.book !== 'td') return `${where}${working('Fixing this finding')}`;
      return `${where}${wrong}<p><b>${st === 'working' ? 'The AI is fixing it now.' : 'It waits in the queue of the fix job.'}</b> It has no answer buttons until the job is done with it. ${N(13)}</p>
        <div class="rowb"><button type="button" class="btn sm" data-act="job">See the job</button>${st === 'queued' ? `<button type="button" class="btn sm" data-act="unqueue" data-id="${f.id}">Take it out of the job</button>` : ''}</div>`;
    }
    if (st === 'fixed') return `${where}${fchange(f, 'applied')}`;
    if (st === 'kept') return `${where}${fchange(f, 'reopen', false)}`;
    const reopen = st === 'accepted' || st === 'dismissed' ? `<p class="small"><b>${st === 'accepted' ? 'Accepted as it is' : 'Dismissed'} today.</b></p><div class="rowb"><button type="button" class="btn sm" data-act="undo" data-k="f:${f.id}">Open the finding again</button></div>` : '';
    const failed = f.failed && st === 'open' ? `<p><b>The AI could not fix it.</b> ${f.failed}</p>` : '';
    return `${where}${wrong}${failed}
      ${reopen || `<p><b>What Fix does.</b> ${k.fixes}</p><div class="rowb">${answers([f.id])}${jobActive() ? Q(5) : ''}${mock('I fixed it by hand', 'Mockup: this closes the finding as fixed by you.', 'lnk small')}</div>`}`;
  }
  function frow(f, o = {}) {
    const st = fs(f.id), open = S.ropen === f.id;
    const tag = st === 'working' ? '<span class="tag">Being fixed</span>' : st === 'queued' ? '<span class="tag dash">In the queue</span>' : st === 'fixed' ? '<span class="tag">Changed by AI</span>' : st === 'kept' ? '<span class="tag dash">fixed today</span>'
      : st === 'accepted' ? '<span class="tag dash">accepted today</span>' : st === 'dismissed' ? '<span class="tag dash">dismissed today</span>' : f.failed ? '<span class="tag">Could not be fixed</span>' : o.kind ? `<span class="tag dash">${KINDS[f.k].short}</span>` : '';
    const tick = o.tick ? `<label class="ck"><input type="checkbox" data-act="tick" data-id="${f.id}"${S.tick[f.id] ? ' checked' : ''} aria-label="Tick the finding in ${f.ex ? `exercise ${f.ex}` : `section ${f.s}`}"></label>` : '';
    return `<li class="row${open ? ' on' : ''}${o.tick ? ' tick' : ''}" id="f-${f.id}">${tick}<button type="button" class="row-b" data-act="ropen" data-id="${f.id}" aria-expanded="${open}"><span class="w">${f.ex ? `Ex. ${f.ex}` : f.s}</span><span class="t">${esc((st === 'fixed' || st === 'kept') && f.a ? f.a : f.q || f.b)}</span><span class="m">${tag}</span></button>${open ? `<div class="row-x">${fdetail(f)}</div>` : ''}</li>`;
  }
  /* Only the findings that wait for an answer. The ones a job holds are in their own tab. */
  function groupsByKind() {
    const wait = inState('open');
    return KORDER.filter((k) => wait.some((f) => f.k === k)).map((k) => {
      const fsK = wait.filter((f) => f.k === k), kd = KINDS[k], ids = fsK.map((f) => f.id);
      const secs = [...new Set(fsK.map((f) => f.s))];
      const top = fsK.length > 1 ? `<div class="g-x"><p class="small">${kd.why} ${kd.fixes}</p><div class="rowb">${answers(ids, true)}</div></div>` : '';
      return det(`rk-${k}`, 'g', `<span class="gt">${kd.t}</span><span class="gc">${plural(fsK.length, 'finding', 'findings')}, ${SEVL[kd.sev].toLowerCase()}, in ${secs.length === 1 ? 'section' : 'sections'} ${secs.join(', ')}</span>`,
        `<div class="g-b">${top}<ul class="rows">${fsK.map((f) => frow(f)).join('')}</ul></div>`, false);
    }).join('');
  }
  function groupsByChapter() {
    const wait = inState('open');
    const ticked = wait.filter((f) => S.tick[f.id] && fs(f.id) === 'open').map((f) => f.id);
    const barT = `<div class="card pad" style="margin-bottom:10px"><div class="rowb"><b>${ticked.length} ticked</b>
      <button type="button" class="btn sm pri" data-act="fix" data-ids="${ticked.join(',')}"${ticked.length ? '' : ' disabled'}>Fix</button>
      <button type="button" class="btn sm" data-act="answer" data-k="accepted" data-ids="${ticked.join(',')}"${ticked.length ? '' : ' disabled'}>Accept as they are</button>
      <button type="button" class="btn sm" data-act="answer" data-k="dismissed" data-ids="${ticked.join(',')}"${ticked.length ? '' : ' disabled'}>Dismiss</button>
      <span class="mut small">Nothing is ticked when the page opens.</span></div></div>`;
    const chs = [...new Set(wait.map((f) => f.s.split('.')[0]))].sort((x, y) => x - y);
    return barT + chs.map((c) => {
      const inC = wait.filter((f) => f.s.split('.')[0] === c), secs = [...new Set(inC.map((f) => f.s))];
      const title = CH[S.book].find((x) => String(x[0]) === c)[1];
      const body = secs.map((s) => {
        const inS = inC.filter((f) => f.s === s), ids = inS.filter((f) => fs(f.id) === 'open').map((f) => f.id);
        return `<div class="g-x"><div class="rowb"><b>${s} ${esc(sname(s))}</b><span class="mut small">${plural(inS.length, 'finding', 'findings')}</span><button type="button" class="lnk small" data-act="tickAll" data-ids="${ids.join(',')}">Tick ${ids.length === 1 ? 'it' : `all ${ids.length}`}</button></div></div><ul class="rows">${inS.map((f) => frow(f, { tick: true, kind: true })).join('')}</ul>`;
      }).join('');
      return det(`rc-${c}`, 'g', `<span class="gt">${c} ${esc(title)}</span><span class="gc">${plural(inC.length, 'finding', 'findings')} in ${secs.length === 1 ? 'section' : 'sections'} ${secs.join(', ')}</span>`, `<div class="g-b">${body}</div>`, false);
    }).join('');
  }
  function answeredGroups() {
    const a = answered(), old = OLD[S.book];
    const grp = (key, title, n, sts) => {
      const mine = inState(...sts);
      const rows = `${mine.map((f) => frow(f, { kind: true })).join('')}${old[key].map(([t, c]) => `<li class="row"><button type="button" class="row-b" data-act="mock" data-msg="Mockup: older findings open the same way, with what changed."><span class="w">${c}</span><span class="t">${esc(t)}</span><span class="m"></span></button></li>`).join('')}`;
      return n ? det(`ra-${key}`, 'g', `<span class="gt">${title}</span><span class="gc">${plural(n, 'finding', 'findings')}${mine.length ? `, ${mine.length} today` : ''}</span>`, `<div class="g-b"><ul class="rows">${rows}</ul></div>`, false) : '';
    };
    return grp('fixed', 'Fixed', a.fixed, ['fixed', 'kept']) + grp('dismissed', 'Dismissed', a.dismissed, ['dismissed']) + grp('accepted', 'Accepted as they are', a.accepted, ['accepted']);
  }
  /* The running job, as Review shows it. */
  function jobCard() {
    if (!counts().working) return '';
    if (S.book !== 'td') return `<section class="card pad jobc" style="margin-bottom:10px">${working(jobName())}</section>`;
    const now = inState('working').length, q = inState('queued').length, bad = tdFailed().length;
    return `<section class="card pad jobc" style="margin-bottom:10px"><div class="rowb"><span class="tag inv">${S.job === 'paused' ? 'Paused' : 'AI working'}</span><b>${jobName()}</b>${N(13)}<button type="button" class="btn sm sp" data-act="job">See the job</button></div>
      ${prog(tdFixed(), jobTotal())}
      <p class="small">${tdFixed()} fixed, ${now} being fixed now, ${q} in the queue${bad ? `, ${bad} could not be fixed` : ''}.</p>
      <p class="small mut">A finding in the job has no tick box and no answer buttons, and no Fix button counts it.</p></section>`;
  }
  function reviewView() {
    const c = counts(), wait = c.open, inj = c.working, ans = answeredSum(), b = S.book;
    const tab = S.rtab === 'job' && !inj ? 'wait' : S.rtab;
    const chk = (label, line, can = true) => `<div class="rowb" style="margin-top:6px">${inj || !can ? `<button type="button" class="btn sm" disabled>${label}</button>` : mock(label, 'Mockup: the check itself is not drawn in this round.')}<span class="small mut" style="flex:1 1 260px">${line}</span></div>`;
    const program = { calc: ['This book has no course program yet. Add it in Setup to use this check.', false], an1: ['Compares the book with the 45 items of the course program. Last run on 2 Nov 2026: every item has a section.', true], td: ['Compares the book with the 38 items of the course program. Last run on 25 Dec 2026: every item has a section.', true] }[b];
    const last = { calc: 'Last check: 3 Dec 2026, what changed in 4.3', an1: 'Last check: 2 Dec 2026, the whole book', td: 'Last check: today at 11:05, what changed' }[b];
    const check = `<div class="card pad"><div class="rowb" style="margin-bottom:6px"><h2>Check the book</h2>${N(11)}<span class="mut small">${last}</span></div>
      ${inj ? '<p class="small"><b>The checks wait until the fix job ends,</b> because the text is changing.</p>' : ''}
      ${chk('Check what changed', 'Reads only the passages that changed since the last check.')}
      ${chk('Check the whole book', 'Reads every section again and asks a second model about each finding. Meant for once, before the final export.')}
      ${chk('Check against the course program', program[0], program[1])}
      <div class="rowb" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--soft)">${mock('Add a finding', 'Mockup: this opens the same form as "Report a problem" in the text.')}<span class="small mut" style="flex:1 1 260px">For a problem you saw yourself. It opens the same form as "Report a problem" in the text.</span></div></div>`;
    const tabs = seg('rtab', tab, [['wait', `To answer (${wait})`], ...(inj ? [['job', `Being fixed (${inj})`]] : []), ['done', `Answered (${ans})`], ['all', `All (${wait + inj + ans})`]], 'Which findings to show');
    const legend = det('legend', 'fold', `<span>The three answers: Fix, Accept as it is, Dismiss</span>${Q(3)}`, `<div class="card pad small">
      <p><b>Fix:</b> the AI makes the smallest edit, applies it when it passes the checks, and shows it before and after with Undo.</p>
      <p><b>Accept as it is:</b> the problem is real and the text stays. The finding goes into the export as accepted.</p>
      <p><b>Dismiss:</b> this is not a problem, and the checks stop raising it.</p></div>`, false);
    const marked = inState('fixed');
    const more = b === 'td' ? JOB_BASE : 0, nfix = marked.length + more;
    const justNow = nfix ? `<section class="card" style="margin-bottom:10px"><div class="sub"><div class="rowb"><h2>${b !== 'td' ? 'Fixed just now' : jobActive() ? 'Fixed by the job so far' : 'Fixed by the job'} (${nfix})</h2><span class="mut small">${nfix === 1 ? 'The change is' : 'The changes are'} already in the book.</span><span class="sp rowb"><button type="button" class="btn sm" data-act="undo" data-k="f:all">Undo ${nfix === 1 ? 'it' : `all ${nfix}`}</button><button type="button" class="btn sm" data-act="keep" data-k="f:all">Keep ${nfix === 1 ? 'it' : `all ${nfix}`}</button></span></div></div><ul class="rows">${marked.map((f) => frow(f)).join('')}${more ? `<li class="row ph">${mock(`Show the other ${more} fixes`, 'Mockup: the other fixes open in the same list, 25 at a time.', 'lnk')}</li>` : ''}</ul></section>` : '';
    const sev = (s) => inState('open').filter((f) => KINDS[f.k].sev === s).length;
    const waitList = wait ? `<div class="sec-h" style="margin-top:14px"><h2>${plural(wait, 'finding waits', 'findings wait')} for your answer ${Q(2)}</h2><span class="mut small">${[['blocker', 'must fix'], ['major', 'major'], ['minor', 'minor']].filter(([k]) => sev(k)).map(([k, l]) => `${sev(k)} ${l}`).join(', ')}</span></div>${S.v.r === 'a' ? groupsByKind() : groupsByChapter()}` : '';
    const jobRows = (st, title) => { const r = inState(st); return r.length ? `<div class="sub"><h2>${title} (${r.length})</h2></div><ul class="rows">${r.map((f) => frow(f, { kind: true })).join('')}</ul>` : ''; };
    const jobList = inj ? `<section class="card" style="margin-bottom:10px">${jobRows('working', 'Being fixed now')}${jobRows('queued', 'In the queue')}</section>` : '';
    let list = '';
    if (tab === 'wait' || tab === 'all') {
      list += b === 'td' ? jobCard() + waitList + (wait ? '<div style="height:16px"></div>' : '') + justNow : justNow + waitList;
      if (!wait && !nfix && !inj) list += '<p class="card pad">No finding waits for your answer.</p>';
    }
    if (tab === 'job') list += jobCard() + jobList;
    if (tab === 'all' && inj) list += `<div class="sec-h" style="margin-top:20px"><h2>${inj} in the fix job</h2></div>${jobList}`;
    if (tab === 'done' || tab === 'all') list += `<div class="sec-h" style="margin-top:${tab === 'all' ? 20 : 14}px"><h2>${ans} answered</h2><span class="mut small">${answeredLine()}</span></div>${answeredGroups()}`;
    let e;
    const dOpen = inState('open').filter((f) => f.k === 'diff').map((f) => f.id);
    if (inj && b === 'td') {
      e = end(5, `<p><b>The AI is working: ${jobName().toLowerCase()}.</b> ${tdFixed()} are fixed so far, and each fix shows what changed.</p>${wait ? `<p>Meanwhile ${plural(wait, 'finding waits', 'findings wait')} for your answer.</p>` : ''}`,
        `${wait ? '<button type="button" class="btn pri" data-act="nextFinding">Open the next finding</button>' : ''}<button type="button" class="btn sm" data-act="job">See the job</button>`);
    } else if (inj) e = end(5, `<p><b>The AI is working: ${jobName().toLowerCase()}.</b> Each fix is applied when it passes the checks and then shows what changed.</p>`);
    else if (c.open) {
      const act = dOpen.length > 1 ? `<button type="button" class="btn pri" data-act="fix" data-ids="${dOpen.join(',')}">Fix all ${dOpen.length} difficulty labels</button>` : '<button type="button" class="btn pri" data-act="nextFinding">Open the next finding</button>';
      e = end(5, `<p><b>${plural(c.open, 'finding waits', 'findings wait')} for your answer.</b> The final export waits for ${c.open === 1 ? 'it' : 'them'}, and a draft export is possible now.</p><p>${dOpen.length > 1 ? `Next: the largest group. Fixing it sends ${plural(new Set(inState('open').filter((f) => f.k === 'diff').map((f) => f.s)).size, 'section', 'sections')} to Claude.` : 'Next: answer what is left.'}</p>`, act);
    } else e = end(5, `<p><b>Every finding has an answer.</b> ${ans} answered: ${answeredLine()}.</p>${nextStep()[0]}`, nextStep()[1]);
    return `${chrome(5)}<main class="page narrow">${head(5, 'Review', 'Every problem found in the book is here. Give each one an answer: fix it, accept it as it is, or dismiss it.')}
      ${legend}
      <div style="margin:10px 0 12px">${tabs}</div>${list}
      <div style="margin-top:20px">${check}</div>${e}</main>`;
  }

  /* ---------- Export ---------- */
  function exportView() {
    const c = counts(), b = S.book, bk = BOOKS[b], wait = c.open + c.working;
    const facts = `<div class="card pad"><h2 style="margin-bottom:8px">What goes into the book file</h2><dl class="facts">
      <dt>Chapters</dt><dd>${bk.ch}</dd>
      <dt>Questions</dt><dd>${bk.q}</dd>
      <dt>Findings</dt><dd>${answeredLine()}${wait ? `, ${wait} without an answer` : ''}</dd>
      <dt>Last export</dt><dd>${bk.last}, final export</dd></dl></div>`;
    const draft = mock('Export a draft', 'Mockup: a draft file is made from the book as it is now, marked as a draft.');
    let body, e;
    if (xp() === 'done') {
      const olds = b === 'an1' ? [['4 Dec 2026, 13:32', 'final'], ['2 Dec 2026, 08:14', 'final'], ['2 Dec 2026, 08:04', 'final']] : [['22 Oct 2026, 13:43', 'final'], ['22 Oct 2026, 12:59', 'draft'], ['22 Oct 2026, 12:47', 'draft']];
      body = `<div class="card pad"><h2 style="margin-bottom:8px">Exported today at 14:10</h2><dl class="facts"><dt>File</dt><dd class="mono">${bk.file}-20261215-1410.ptsb</dd><dt>Size</dt><dd>${bk.size}</dd><dt>Kind</dt><dd>Final export</dd></dl>
        <div class="rowb" style="margin-top:10px">${mock('Download the book file', 'Mockup: this downloads the .ptsb file for the reader.', 'btn')}</div></div>
        ${det('exold', 'g', `<span class="gt">Earlier exports</span><span class="gc">${b === 'an1' ? 28 : 3}</span>`, `<div class="g-b"><ul class="rows">${olds.map(([d, k]) => `<li class="row"><button type="button" class="row-b" data-act="mock" data-msg="Mockup: this downloads that file."><span class="w">${k}</span><span class="t">${d}</span><span class="m"></span></button></li>`).join('')}${b === 'an1' ? '<li class="row ph">' + mock('Show the 25 older exports', 'Mockup: the older exports open in the same list.', 'lnk') + '</li>' : ''}</ul></div>`, false)}`;
      e = end(6, `<p><b>The book is exported.</b> The file has the text as it is now.</p><p>${b === 'an1' ? `One point is still open in Write: ${GARBLED}.` : 'Nothing waits for you in this book.'}</p>`, '<button type="button" class="btn" data-act="books">Back to the books</button>');
    } else if (wait) {
      const sum = KORDER.filter((k) => inState('open', 'working').some((f) => f.k === k)).map((k) => { const n = inState('open', 'working').filter((f) => f.k === k).length; return `<li class="row ph" style="color:inherit"><b>${n}</b> ${KINDS[k].t} <span class="mut">(${SEVL[KINDS[k].sev].toLowerCase()})</span></li>`; }).join('');
      const gate = `<div class="card"><div class="sub"><div class="rowb"><h2>The final export waits for ${plural(wait, 'finding', 'findings')}</h2>${Q(3)}${N(15)}</div><p class="small mut" style="margin-top:4px">Findings are answered in Review. This page only counts them.</p></div><ul class="rows">${sum}</ul></div>`;
      body = `${gate}<div style="margin-top:16px">${facts}</div>`;
      e = end(6, `<p><b>The final export waits until every finding has an answer.</b> ${plural(wait, 'finding has', 'findings have')} none yet.</p><p>A draft export is possible now. It goes to the reader marked as a draft, with the findings as they are.</p>`, `<button type="button" class="btn pri" data-act="step" data-n="5">Go to Review</button>${draft}`);
    } else {
      let rows;
      if (b === 'an1') rows = [['1.1', 'Insiemi, operazioni sugli insiemi e simboli logici', '1 passage, fixed by AI today for your report']];
      else {
        const secs = [...new Set(inState('fixed', 'kept').map((f) => f.s))];
        rows = secs.map((s) => [s, sname(s), `${plural(inState('fixed', 'kept').filter((f) => f.s === s).length, 'passage', 'passages')} fixed by AI today`]);
      }
      const chRows = rows.map(([s, t, w], i) => `<li class="row${S.xopen && i === 0 ? ' on' : ''}"><button type="button" class="row-b" data-act="${i === 0 ? 'xopen' : 'mock'}" data-msg="Mockup: the first row is drawn. The others open the same way." aria-expanded="${S.xopen && i === 0}"><span class="w">${s}</span><span class="t">${esc(t)}</span><span class="m"><span class="tag dash">${w}</span></span></button>
        ${S.xopen && i === 0 ? `<div class="row-x">${b === 'an1' ? change({ key: 'x', before: P1B, after: P1A, head: fixHead(R1), state: 'ro', mark: false }) : inState('fixed', 'kept').filter((f) => f.s === s).map((f) => fchange(f, 'ro', false)).join('')}</div>` : ''}</li>`).join('');
      const changes = `<div class="card"><div class="sub"><div class="rowb"><h2>Changed since the last export</h2>${N(16)}<span class="mut small">${bk.last}</span></div></div>${rows.length ? `<ul class="rows">${chRows}</ul>` : '<p class="sub mut">No text changed. Only answers to findings did.</p>'}</div>`;
      const acc = OLD[b].accepted.length || inState('accepted').length
        ? det('exacc', 'g', `<span class="gt">Findings accepted as they are</span><span class="gc">${answered().accepted}, they go into the book unchanged</span>`, `<div class="g-b"><ul class="rows">${inState('accepted').map((f) => `<li class="row ph" style="color:inherit"><b>${f.s}</b> ${KINDS[f.k].t}</li>`).join('')}${OLD[b].accepted.map(([t, n]) => `<li class="row ph" style="color:inherit">${n > 1 ? `<b>${n}</b> ` : ''}${esc(t)}</li>`).join('')}</ul></div>`, false) : '';
      body = `<div class="stack">${changes}${facts}${acc}</div>`;
      e = xp() === 'running'
        ? end(6, `<p><b>Making the book file.</b></p><div style="margin-top:8px">${working('Making the book file')}</div>`)
        : end(6, '<p><b>The book is ready for the final export.</b> Every finding has an answer.</p><p>The export makes the book file for the reader from the text as it is now.</p>', `<button type="button" class="btn pri" data-act="doExport">Export the book</button>${draft}`);
    }
    return `${chrome(6)}<main class="page narrow">${head(6, 'Export', 'Make the book file that the reader app opens.')}${body}${e}</main>`;
  }

  function lostView() {
    return `${top(false)}<main class="page narrow"><div class="card pad" style="margin-top:24px;display:grid;gap:10px">
      <h1>This book can't be found</h1>
      <p>The link may be old, or the book was archived. Loading the page again will not bring it back.</p>
      <div class="rowb"><button type="button" class="btn pri" data-act="books">Back to the books</button>${mock('See archived books', 'Mockup: archived books are not drawn in this round.')}</div></div></main>`;
  }

  /* ---------- a job: what the AI does now, how much is left and what the owner can do ---------- */
  const prog = (done, total, cls = '') => `<div class="prog${cls ? ` ${cls}` : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}" aria-label="${done} of ${total} findings fixed"><span style="width:${total ? Math.round((done / total) * 100) : 0}%"></span></div>`;
  /* The findings of one section or one exercise are one piece of work for the job. */
  function pieces(list) {
    const m = new Map();
    list.forEach((f) => { const k = f.ex ? `e${f.ex}` : f.s; if (!m.has(k)) m.set(k, []); m.get(k).push(f); });
    return [...m.values()];
  }
  function runView() {
    const act = jobActive(), paused = act && S.job === 'paused';
    const now = pieces(inState('working')), next = pieces(inState('queued')), bad = tdFailed();
    const done = pieces(TDF.filter((f) => jobSet(f) && ['fixed', 'kept'].includes(fs(f.id))));
    const fixed = tdFixed(), total = jobTotal(), nNow = inState('working').length, nNext = inState('queued').length, wait = counts().open;
    const left = Math.max(1, Math.round(((nNow + nNext) * 41) / 27));
    const jr = (fl, right) => {
      const f = fl[0], kinds = [...new Set(fl.map((x) => KINDS[x.k].t))].join('; ');
      return `<li class="jrow"><div class="jr-m"><b>${f.ex ? `Exercise ${f.ex}` : `${f.s} ${esc(sname(f.s))}`}</b><span class="small">${f.ex ? `In ${f.s} ${esc(sname(f.s))}. ` : ''}${plural(fl.length, 'finding', 'findings')}: ${esc(kinds)}</span></div><div class="jr-a">${right}</div></li>`;
    };
    const text = (f) => `<button type="button" class="lnk" data-act="openText" data-id="${f.id}">Open in the text</button>`;
    const steps = ['Checking the fix', 'Solving the exercise again'];
    const box = (title, rows) => `<section class="card"><div class="sub"><h2>${title}</h2></div><ul class="rows">${rows}</ul></section>`;
    const sum = [nNow ? `${nNow} being fixed now` : '', nNext ? `${nNext} in the queue` : '', bad.length ? `${bad.length} could not be fixed` : ''].filter(Boolean).join(', ');
    const pace = paused ? 'Paused today at 15:01. Nothing new starts until you resume.'
      : act ? `Started today at 14:20 from Review. 27 findings were fixed in the first 41 minutes, so about ${left} minutes are left at this pace.`
        : `Started today at 14:20 from Review${S.job === 'stopped' ? ' and stopped by you' : ''}.`;
    const ctl = act ? `<div class="rowb">${paused ? '<button type="button" class="btn pri" data-act="resume">Resume</button>' : '<button type="button" class="btn" data-act="pause">Pause</button>'}<button type="button" class="btn" data-act="stopJob">Stop the job</button></div>
      <p class="mut small">Pause finishes what is in work now and starts nothing new. Stop does the same and gives the ${plural(nNext, 'finding', 'findings')} in the queue back to Review. What is fixed stays fixed, and each fix keeps its Undo.</p>
      <p class="mut small">You can close this page or the browser, and the job goes on.</p>` : '';
    const card = `<section class="card pad jobc"><div class="rowb"><span class="tag inv">${act ? (paused ? 'Paused' : 'Running') : S.job === 'stopped' ? 'Stopped' : 'Done'}</span><b>${fixed} of ${total} findings fixed</b>${N(14)}</div>
      ${prog(fixed, total)}${sum ? `<p>${sum.charAt(0).toUpperCase() + sum.slice(1)}.</p>` : ''}<p class="mut small">${pace}</p>${ctl}</section>`;
    const nowS = now.length ? box(`In work now (${now.length})`, now.map((fl, i) => jr(fl, `<span class="tag dash">${paused ? 'Finishing' : steps[i % 2]}</span>${text(fl[0])}`)).join('')) : '';
    const badS = bad.length ? box(`Could not be fixed (${bad.length})`, bad.map((f) => `<li class="jrow"><div class="jr-m"><b>${f.s} ${esc(sname(f.s))}</b><span class="small">${KINDS[f.k].t}. ${f.failed} The finding waits for your answer in Review.</span></div><div class="jr-a"><button type="button" class="btn sm" data-act="retry" data-id="${f.id}">Try again</button><button type="button" class="lnk" data-act="toReview" data-id="${f.id}">Open in Review</button></div></li>`).join('')) : '';
    const nextS = next.length ? det('job-next', 'g', `<span class="gt">Next</span><span class="gc">${plural(nNext, 'finding', 'findings')} in ${next.length} sections and exercises</span>`, `<div class="g-b"><ul class="rows">${next.map((fl) => jr(fl, text(fl[0]))).join('')}</ul></div>`, true) : '';
    const doneS = det('job-done', 'g', `<span class="gt">Done</span><span class="gc">${fixed} findings fixed in ${13 + done.length} sections and exercises</span>`,
      `<div class="g-b"><ul class="rows">${done.map((fl) => jr(fl, `<button type="button" class="lnk" data-act="toReview" data-id="${fl[0].id}">See what changed</button>`)).join('')}<li class="row ph">${mock('Show the other 13', 'Mockup: the rest of the list loads here, 25 rows at a time.', 'lnk')}</li></ul></div>`, false);
    const u = act ? ['60 of 83', 34, '412 000', '61 000', 26, '388 000', '22 000'] : ['83 of 83', 47, '566 000', '84 000', 36, '531 000', '30 000'];
    const usage = det('job-use', 'g', `<span class="gt">Steps and model usage</span><span class="gc">${u[0]} steps done</span>`, `<div class="g-b"><div class="g-x"><p class="small">A step is one call to a model: writing a fix, checking it, or solving an exercise again. Today the Run screen and the top bar count these steps, each under another name.</p></div>
      <ul class="rows"><li class="row ph" style="color:inherit"><b>Claude Sonnet</b>, writes the fixes: ${u[1]} calls, ${u[2]} tokens in, ${u[3]} out</li><li class="row ph" style="color:inherit"><b>Claude Opus</b>, checks the fixes and solves the exercises again: ${u[4]} calls, ${u[5]} tokens in, ${u[6]} out</li></ul></div>`, false);
    const old = [['Today, 11:05', 'Checking what changed', 'Done, 31 new findings'], ['25 Dec, 19:40', 'Writing 76 sections', 'Done, 2 warnings'], ['24 Dec, 22:10', 'Map topics', 'Done, 61 topics'], ['24 Dec, 21:30', 'Reading 45 files', 'Done, 15 pages not read']];
    const earlier = det('job-old', 'g', '<span class="gt">Earlier jobs of this book</span><span class="gc">13</span>', `<div class="g-b"><ul class="rows">${old.map(([d, t, r]) => `<li class="row"><button type="button" class="row-b" data-act="mock" data-msg="Mockup: an earlier job opens as this page does, with its own lists."><span class="w">${d}</span><span class="t">${t}</span><span class="m"><span class="tag dash">${r}</span></span></button></li>`).join('')}<li class="row ph">${mock('Show the 9 older jobs', 'Mockup: the older jobs load here.', 'lnk')}</li></ul></div>`, false);
    const endT = act ? `<p><b>${paused ? 'The job is paused.' : 'The job goes on by itself.'}</b> ${wait ? `Meanwhile ${plural(wait, 'finding waits', 'findings wait')} for your answer in Review.` : 'Nothing waits for you in this book.'}</p>`
      : `<p><b>${S.job === 'stopped' ? 'You stopped the job' : 'The job is done'}: ${fixed} findings fixed${bad.length ? `, ${bad.length} could not be fixed` : ''}.</b> Each fix is marked "Changed by AI" in Review and in the text, with Undo.</p><p>${wait ? `${plural(wait, 'finding waits', 'findings wait')} for your answer.` : 'Every finding has an answer.'}</p>`;
    const note = act ? '<p class="wnote" style="margin-top:14px">Mockup note: this job stands still. <button type="button" class="lnk" data-act="finishNow">Show it when it is done</button></p>' : '';
    return `${chrome(0)}<main class="page narrow"><div class="head"><h1>Fixing ${plural(total, 'finding', 'findings')}</h1><p class="job">${act ? 'What the AI is doing in this book, how much is left and what you can do.' : 'What the AI did in this job.'}</p></div>
      <div class="stack">${card}${nowS}${badS}${nextS}${doneS}${usage}${earlier}</div>${note}
      <section class="end" aria-label="What to do next"><div class="end-t">${endT}</div><div class="end-a"><button type="button" class="btn pri" data-act="step" data-n="5">Go to Review</button></div></section></main>`;
  }

  /* ---------- Sources, Setup and Outline of a long book: the structure of round 1, folded ---------- */
  const placeholders = '<p class="wnote" style="margin-top:14px">Mockup note: the counts of this book are the real ones of the audit. The names of its files, chapters and sections are placeholders.</p>';
  function sourcesLong() {
    const pad = (n) => String(n).padStart(2, '0');
    const fileMsg = 'Mockup: a file opens as drawn in round 1, with its pages, its links and the Include switch. On the phone it opens as its own screen.';
    const file = (name, pages, tag = '<span class="tag dash">read</span>') => `<li class="row"><button type="button" class="row-b" data-act="mock" data-msg="${fileMsg}"><span class="w">${pages} p.</span><span class="t">${name}</span><span class="m">${tag}</span></button></li>`;
    const group = (key, role, n, pages, note, rows, rest) => det(`so-${key}`, 'g', `<span class="gt">${role}</span><span class="gc">${n} files, ${pages} pages, ${note}</span>`,
      `<div class="g-b"><ul class="rows">${rows}<li class="row ph">${mock(`Show the other ${rest} files`, 'Mockup: the rest of the list loads here.', 'lnk')}</li></ul></div>`, false);
    const theory = [52, 71, 64, 80, 58, 73, 64, 61, 77, 69].map((p, i) => file(`TD_lezione_${pad(i + 1)}.pdf`, p, i === 6 ? '<span class="tag">12 pages need AI reading</span>' : undefined)).join('');
    const exer = [38, 44, 41, 47, 36].map((p, i) => file(`TD_esercitazione_${pad(i + 1)}.pdf`, p)).join('');
    const exams = [24, 26, 22, 8, 25].map((p, i) => file(`TD_esame_${2021 + Math.floor(i / 2)}_${pad((i % 2) + 1)}.pdf`, p, i === 3 ? '<span class="tag">3 pages could not be read</span>' : undefined)).join('');
    const img = [17, 18, 19, 20, 21, 22, 35, 36, 37, 48, 49, 50];
    const pmap = `<div class="pmap" role="img" aria-label="64 pages: 52 read, 12 need AI reading">${Array.from({ length: 64 }, (_, i) => `<span${img.includes(i + 1) ? ' class="img"' : ''}>${i + 1}</span>`).join('')}</div>
      <p class="small mut" style="margin-top:6px">Solid border: read. Dashed border: an image that needs AI reading.</p>`;
    const sum = `<section class="card pad"><p class="big">45 files, 2481 pages. 2 files need you. ${N(17)}</p><dl class="facts">
      <dt>Read</dt><dd>2466 pages in 45 files</dd>
      <dt>Need AI reading</dt><dd>12 pages in 1 file</dd>
      <dt>Could not be read</dt><dd>3 pages in 1 file</dd>
      <dt>Links</dt><dd>37 found in 9 files: 31 read, 6 not chosen</dd>
      <dt>Topics</dt><dd>61, mapped on 24 Dec from all 45 files</dd></dl>
      <div class="bk-tools" style="margin:12px 0 0"><input type="search" placeholder="Find a file" aria-label="Find a file"></div></section>`;
    const need = `<section class="card"><div class="sub"><h2>Need you (2)</h2></div>
      <div class="sub"><div class="rowb"><b>TD_lezione_07.pdf</b><span class="mut small">Theory, 64 pages</span></div>
        <p style="margin:6px 0 8px">12 pages are images of circuit diagrams, and the PDF has no text for them. The other 52 pages are read.</p>
        <div class="rowb">${mock('Read 12 pages with AI', 'Mockup: reading with AI was drawn in round 1.')}<span class="mut small">Sends the images of 12 pages to Claude.</span></div>
        ${det('so-pages', 'fold', 'See the 64 pages', pmap, false)}</div>
      <div class="sub"><div class="rowb"><b>TD_esame_2022_02.pdf</b><span class="mut small">Exams, 8 pages</span></div>
        <p style="margin:6px 0 8px">3 pages could not be read: the scan is too faint, also for the AI reading. The other 5 pages are read.</p>
        <div class="rowb">${mock('Add a better copy', 'Mockup: this opens the file chooser and keeps the new file tied to this one.')}${mock('Leave these 3 pages out', 'Mockup: the pages stay out of the book and this file no longer needs you.')}</div></div></section>`;
    const groups = group('theory', 'Theory', 28, 1904, '1 needs you', theory, 18) + group('exer', 'Exercises', 9, 385, 'all read', exer, 4) + group('exams', 'Exams', 8, 192, '1 needs you', exams, 3);
    const add = `<div class="rowb">${mock('Add more files', 'Mockup: adding files was drawn in round 1.')}${mock('Add a link by hand', 'Mockup: adding a link by hand opens the same dialog as today.')}</div>`;
    const [t, a] = nextStep();
    return `${chrome(2)}<main class="page narrow">${head(2, 'Sources', 'Add your course material and check what the builder could read.')}
      <div class="stack">${sum}${need}<div>${groups}</div>${add}</div>${placeholders}
      ${end(2, `<p><b>45 files are in and the topics are mapped.</b> 2 files still need you. You can settle them now or leave them, because the book is written from the pages that were read.</p>${t}`, a)}</main>`;
  }
  function setupLong() {
    const row = (key, label, value, body) => det(`su-${key}`, 'g in flat', `<span class="gt">${label}</span><span class="gc">${value}</span>`, `<div class="g-x">${body}</div>`, false);
    const txt = (label, value, hint = '') => `<div class="fld"><label>${label}<input type="text" value="${esc(value)}"></label>${hint ? `<p class="hint">${hint}</p>` : ''}</div>`;
    const num = (label, value) => `<div class="fld"><label>${label}<input type="text" inputmode="numeric" value="${value}" style="max-width:90px"></label></div>`;
    const ck = (label, on, hint) => `<label class="ck"><input type="checkbox"${on ? ' checked' : ''}><span><b>${label}</b>${hint ? `<br><span class="mut small">${hint}</span>` : ''}</span></label>`;
    const pick = (label, opts, cur) => `<div class="fld"><label>${label}<select>${opts.map((o) => `<option${o === cur ? ' selected' : ''}>${o}</option>`).join('')}</select></label></div>`;
    const items = ['Segnali analogici e digitali', 'Teorema del campionamento', 'Quantizzazione uniforme e rumore di quantizzazione', 'Rappresentazione dei numeri in base 2', 'Algebra di Boole', 'Mappe di Karnaugh'];
    const six = row('title', 'Title', 'Tecnologie Digitali', txt('Title', 'Tecnologie Digitali'))
      + row('course', 'Course or module', 'Tecnologie Digitali', txt('Course or module', 'Tecnologie Digitali'))
      + row('lang', 'Book language', 'Italian', pick('Book language', ['Italian', 'English', 'Other'], 'Italian'))
      + row('kind', 'Kind of course', 'Electronics', pick('Kind of course', ['Humanities and social sciences', 'Mathematics', 'Physics', 'Chemistry', 'Electronics', 'Computer science', 'Mechanics', 'Other'], 'Electronics') + '<p class="hint">It sets which figures the writer may draw and what the practice questions look like.</p>')
      + row('exam', 'How the exam works', 'Written with exercises, multiple choice', `${ck('Written, exercises', true)}${ck('Written, open questions', false)}${ck('Multiple choice', true)}${ck('Oral', false)}${ck('Project or paper', false)}`)
      + row('prog', 'Course program', '38 items, read on 24 Dec', `<ul class="rows" style="background:var(--paper);border:1.5px solid var(--line);border-radius:4px">${items.map((t, i) => `<li class="row ph" style="color:inherit"><b>${i + 1}</b> ${t}</li>`).join('')}<li class="row ph">${mock('Show the other 32 items', 'Mockup: the rest of the program loads here.', 'lnk')}</li></ul><div class="rowb">${mock('Read the program again', 'Mockup: this sends the program text to Claude, as drawn in round 1.')}</div>`);
    const more = row('about', 'About the book', 'Authors: Tost. File name: tecnologie-digitali', txt('Authors', 'Tost') + txt('File name', 'tecnologie-digitali', 'Names the exported file. Lowercase letters, digits and hyphens.'))
      + row('readers', 'Readers', 'Not filled in', txt('Who reads the book', '') + txt('What they need it for', ''))
      + row('content', 'What goes in the book', 'Your material only, figures, graphs of functions, no code examples', `${ck('Use verified outside material', false, 'Lets the writer explain beyond your sources when the claim can be verified.')}${ck('Figures', true, 'Tables and diagrams where the text is hard to follow without one.')}${ck('Graphs of functions', true)}${ck('Code examples', false)}`)
      + row('practice', 'Practice', '3 questions per topic, 6 per topic that exams ask often', num('Questions per topic', 3) + num('Questions per topic that exams ask often', 6))
      + row('gates', 'Approvals', 'The outline and chapter 1 wait for you', `${ck('Wait for my approval of the outline', true, 'Nothing is written before you approve it.')}${ck('Wait for my approval of chapter 1', true, 'The other chapters are written after you approve the first. While a book waits, its card and its Write step say so.')}`)
      + row('ai', 'AI usage', 'Pause when Claude usage runs out, 2 reviewer reads per chapter', pick('When Claude usage runs out', ['Continue on the fallback model', 'Pause until it resets'], 'Pause until it resets') + num('Reviewer reads per chapter', 2));
    return `${chrome(1)}<main class="page narrow">${head(1, 'Setup', 'What the builder knows about this course. Open a line to change it.')}
      <div class="stack"><section class="card"><div class="sub"><div class="rowb"><h2>The six answers</h2>${N(17)}</div></div>${six}</section>
      <section class="card"><div class="sub"><h2>More options</h2></div>${more}</section></div>
      ${end(1, '<p><b>Setup is done.</b> Changes apply to everything written after you save them. What is already written stays as it is.</p>', mock('Save changes', 'Mockup: nothing changed, so there is nothing to save.', 'btn pri'))}</main>`;
  }
  function outlineLong() {
    const src = ['TD_lezione_13.pdf, pages 4 to 19', 'TD_lezione_13.pdf, pages 20 to 41', 'TD_lezione_14.pdf, pages 2 to 24', 'TD_lezione_14.pdf, pages 25 to 52', 'TD_lezione_15.pdf, pages 3 to 38', 'TD_lezione_15.pdf, pages 39 to 60', 'TD_esame_2021_01.pdf to TD_esame_2023_02.pdf, 8 files'];
    const chs = CH.td.map(([n, t, secs]) => {
      const cnt = TD_SECS[n - 1];
      const body = secs ? `<ul>${secs.map((s, i) => {
        const id = `${n}.${i + 1}`, ed = S.oedit && S.osec === id;
        const title = ed ? `<span class="t"><input type="text" value="${esc(s)}" aria-label="Title of section ${id}"></span><button type="button" class="btn sm" data-act="osec" data-k="">Done</button>`
          : `<span class="t">${esc(s)}</span>${S.oedit ? `<button type="button" class="btn sm" data-act="osec" data-k="${id}" aria-label="Edit the title of section ${id}">Edit</button>` : ''}`;
        return `<li class="osec"><span class="w">${id}</span>${title}<span class="src">Source: ${src[i]}</span></li>`;
      }).join('')}</ul>` : `<ul class="rows"><li class="row ph">Mockup note: the ${cnt} sections of this chapter are not drawn. Open chapter 7.</li></ul>`;
      return det(`oc${n}`, 'g', `<span class="gt">${n} ${esc(t)}</span><span class="gc">${cnt} sections, all with source material</span>`, `<div class="g-b">${body}</div>`, false);
    }).join('');
    const cov = `<section class="card pad"><p class="big">76 of 76 sections have source material. ${N(17)}</p>
      <p class="small">Course program: 38 of 38 items have a section. Topics: 61 of 61 are in a section.</p>
      <div class="bk-tools" style="margin:12px 0 0"><input type="search" placeholder="Find a chapter or a section" aria-label="Find a chapter or a section"></div></section>`;
    const [t, a] = nextStep();
    const e = S.oedit ? end(3, '<p><b>The outline is open for editing.</b> Each section has an Edit button, one title field opens at a time, and changes are saved as you type.</p><p>Approve the outline again when you are done.</p>', '<button type="button" class="btn pri" data-act="oedit">Approve outline</button>')
      : end(3, `<p><b>Outline approved on 24 Dec: 13 chapters, 76 sections.</b> The book is written from it.</p>${t}`, `${a}<button type="button" class="btn sm" data-act="oedit">Back to editing</button>`);
    return `${chrome(3)}<main class="page narrow">${head(3, 'Outline', 'The chapters and sections of the book, and the sources each section comes from.')}
      <div class="stack">${cov}<div>${chs}</div></div>${placeholders}${e}</main>`;
  }

  /* ---------- render and events ---------- */
  function view() {
    const v = { books: booksView, lost: lostView, write: writeView, questions: questionsView, review: reviewView, run: runView, sources: sourcesLong, setup: setupLong, outline: outlineLong }[S.screen];
    return (v || exportView)();
  }
  function currentEntry() {
    const m = moment();
    const inBook = S.screen !== 'books' && S.screen !== 'lost';
    let i = SCREENS.findIndex((e) => e[1] === S.screen && e[2] === m && (!inBook || e[0] === S.book));
    if (i < 0) i = SCREENS.findIndex((e) => e[1] === S.screen && e[0] === S.book);
    if (i < 0) i = SCREENS.findIndex((e) => e[1] === S.screen);
    return Math.max(i, 0);
  }
  function hash() {
    if (S.screen === 'books' || S.screen === 'lost') return `#${S.screen}`;
    const vk = varKey();
    return `#${S.book}/${S.screen}/${moment()}${vk ? `/${S.v[vk]}` : ''}`;
  }
  function render(top) {
    if (S.book === 'td' && ['running', 'paused'].includes(S.job) && !inJob().length) S.job = 'done';
    const y = window.scrollY;
    $('#app').innerHTML = view();
    const vk = varKey(), box = $('#var');
    box.hidden = !vk;
    if (vk) box.querySelectorAll('button').forEach((b, i) => { b.innerHTML = `<b>${i ? 'B' : 'A'}</b> ${VARS[vk][i]}`; b.setAttribute('aria-pressed', String(b.dataset.var === S.v[vk])); });
    const i = currentEntry();
    $('#scr').innerHTML = SCREENS.map((e, k) => `<option value="${k}"${k === i ? ' selected' : ''}>${k + 1}. ${e[3]}${e[4] ? ` (${e[4]})` : ''}</option>`).join('');
    history.replaceState(null, '', hash());
    window.scrollTo(0, top ? 0 : y);
  }
  function go(screen) {
    S.screen = screen;
    if (screen === 'questions') S.book = 'an1';
    if (screen === 'write') { if (!SEC[S.book][S.sec]) S.sec = BOOKS[S.book].def; S.hist = false; }
    render(true);
  }
  function jump(k) {
    const e = SCREENS[k];
    if (!e) return;
    preset(e[0], e[1], e[2]);
    render(true);
  }
  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { t.hidden = true; }, 3600);
  }
  function openDec(kind, n) {
    const dlg = $('#decisions');
    const hit = (k, i) => (kind === k && n === i + 1 ? ' class="hit"' : '');
    const qs = QS.map(([q, why, opts], i) => `<li id="dec-q${i + 1}"${hit('q', i)}><span class="dn">Q${i + 1}</span><span><b>${esc(q)}</b><ul class="dopts">${opts.map(([l, t], k) => `<li><b>${esc(l)}${k ? '' : ' (recommended)'}:</b> ${esc(t)}</li>`).join('')}</ul><span class="rec">Why A: ${esc(why)}</span></span></li>`).join('');
    const ns = NS.map((t, i) => `<li id="dec-n${i + 1}"${hit('n', i)}><span class="dn">N${i + 1}</span><span>${esc(t)}</span></li>`).join('');
    const load = Object.entries(LOAD).map(([k, [nm, first, later]]) => `<li${k === S.screen ? ' class="hit"' : ''}><b>${esc(nm)}${k === S.screen ? ' (this screen)' : ''}.</b> First: ${esc(first)}<span class="rec">When you ask for it: ${esc(later)}</span></li>`).join('');
    $('#dec-body').innerHTML = `<p class="mut">Six questions are open. Each has its options and a recommendation, and Q2 and Q6 are drawn both ways: the A and B switch in the bottom bar shows them. Answer by number, for example "Q3 B". The Q and N markers on the wireframes point here.</p>
      <h3>Open questions (${QS.length})</h3><ol class="dec-list">${qs}</ol>
      <h3>Drawn as recommended (${NS.length})</h3><p class="mut">These need no answer. Say so if you want one of them done another way.</p><ol class="dec-list">${ns}</ol>
      <h3>What each screen loads first</h3><p class="mut">For a link of 2 to 10 Mbit/s: no screen waits for the whole book. It shows its first view from one small answer, and the rest loads when you open it. While a job runs, a screen gets only the new counts and never the lists again.</p><ul class="load-list">${load}</ul>`;
    if (!dlg.open) dlg.showModal();
    const t = n ? $(`#dec-${kind}${n}`) : null;
    if (t) t.scrollIntoView({ block: 'center' }); else dlg.scrollTop = 0;
  }
  function finishWork() {
    const w = inState('working', 'queued');
    const tdJob = S.book === 'td' && ['running', 'paused'].includes(S.job);
    w.forEach((f) => { S.st[f.id] = 'fixed'; });
    if (tdJob) { S.job = 'done'; toast(`The job is done: ${tdFixed()} findings fixed${tdFailed().length ? `, ${tdFailed().length} could not be fixed` : ''}.`); }
    else if (w.length) toast(w.length === 1 ? `The fix is applied in ${w[0].s}. The passage shows what changed.` : `${w.length} fixes are applied. Each one shows what changed.`);
    if (S.qfix === 'working') { S.qfix = 'changed'; toast('Question #1 was read again. It shows before and after.'); }
    if (xp() === 'running') { S.exp[S.book] = 'done'; toast('The book file is ready.'); }
  }
  const idsOf = (el) => (el.dataset.ids || '').split(',').filter(Boolean);
  function setMany(k, to) {
    const ids = k === 'f:all' ? inState('fixed').map((f) => f.id) : [k.slice(2)];
    ids.forEach((id) => { S.st[id] = to; });
    return ids.length;
  }

  const ACT = {
    books() { S.screen = 'books'; render(true); return true; },
    book(el) { S.book = el.dataset.k; S.sec = BOOKS[S.book].def; const { at } = status(); go(at === 4 ? 'write' : at === 5 ? 'review' : 'export'); return true; },
    open(el) {
      S.book = el.dataset.k; S.sec = BOOKS[S.book].def;
      if (el.dataset.s === 'garbled') { S.qfilter = 'garbled'; S.qlist = 'g'; S.q = null; go('questions'); } else go(el.dataset.s);
      return true;
    },
    step(el) {
      const n = Number(el.dataset.n), b = S.book;
      if (n <= 3) {
        if (b === 'td') { go(['setup', 'sources', 'outline'][n - 1]); return true; }
        toast('Mockup: Setup, Sources and Outline of a short book were drawn in round 1. A long book is drawn on Tecnologie Digitali.');
        return true;
      }
      if (b === 'alg' && n > 4) { toast('Mockup: this step opens when the book is written.'); return true; }
      if (b === 'td' && n === 6) { toast('Mockup: Export is drawn on Calcolo Numerico and Analisi Matematica 1.'); return true; }
      go(['write', 'review', 'export'][n - 4]);
      return true;
    },
    part(el) {
      if (el.dataset.k === 'questions' && S.book !== 'an1') { toast('Mockup: the questions are drawn on Analisi Matematica 1.'); return true; }
      go(el.dataset.k);
      return true;
    },
    sec(el) {
      const k = el.dataset.k;
      if (!k) { toast(`Mockup: this round draws ${BOOKS[S.book].drawn} of this book.`); return true; }
      S.sec = k; S.sel = null; S.ev = null; S.edit = null; S.report = false; S.hist = false; S.open.railm = false;
      render(true);
      return true;
    },
    sel(el) {
      const id = el.dataset.p;
      if (S.sel === id) { S.sel = null; S.ev = null; S.edit = null; S.report = false; } else { S.sel = id; S.ev = null; S.edit = null; S.report = false; }
    },
    ev(el) {
      const n = el.dataset.n ? Number(el.dataset.n) : null;
      if (S.ev === el.dataset.p && (n === null || n === S.evn || (!S.evn && n === curSec().ps.find((x) => x.id === S.ev).cites[0]))) { S.ev = null; return; }
      S.sel = el.dataset.p; S.ev = el.dataset.p; S.evn = el.dataset.n ? Number(el.dataset.n) : null; S.edit = null; S.report = false; if (S.evn) Object.keys(S.open).forEach((k) => { if (k.startsWith('note-')) delete S.open[k]; }); },
    evClose() { S.ev = null; },
    edit(el) { S.edit = S.edit === el.dataset.p ? null : el.dataset.p; S.ev = null; S.report = false; },
    editDone() { S.edit = null; S.edited = true; toast('Saved. History keeps the text from before your edit.'); },
    report(el) {
      if (S.book !== 'an1' || el.dataset.p !== 'p1' || fs('r1') !== 'none') { toast('Mockup: reporting a problem is drawn on the first passage of section 1.1.'); return true; }
      S.report = !S.report; S.ev = null; S.edit = null;
    },
    reportClose() { S.report = false; },
    repAdd() { S.report = false; S.st.r1 = 'open'; toast('Added to Review as "Must fix".'); },
    repFix() { S.report = false; S.sel = null; S.st.r1 = 'working'; later(2600, finishWork); },
    fix(el) {
      const ids = idsOf(el);
      if (!ids.length) return true;
      /* While a fix job runs, Fix adds the findings to its queue (open question 5, option A). */
      if (jobActive()) {
        ids.forEach((id) => { S.st[id] = 'queued'; S.joined[id] = true; delete S.tick[id]; });
        if (ids.includes(S.ropen)) S.ropen = null;
        toast(`${plural(ids.length, 'finding', 'findings')} joined the fix job. It now fixes ${jobTotal()} findings.`);
        return false;
      }
      ids.forEach((id) => { S.st[id] = 'working'; delete S.tick[id]; });
      later(2600, finishWork);
      return false;
    },
    answer(el) {
      const ids = idsOf(el);
      ids.forEach((id) => { S.st[id] = el.dataset.k; delete S.tick[id]; });
      if (ids.includes(S.ropen)) S.ropen = null;
      toast(`${plural(ids.length, 'finding', 'findings')} ${el.dataset.k === 'accepted' ? 'accepted as ' + (ids.length === 1 ? 'it is' : 'they are') : 'dismissed'}. You can open ${ids.length === 1 ? 'it' : 'them'} again under Answered.`);
    },
    undo(el) {
      const k = el.dataset.k;
      if (k === 'prop') { S.prop = 'discarded'; toast('Undone. The section has the text from before the rewrite.'); return; }
      if (k === 'q') { S.qfix = 'none'; toast('Undone. The question has its old text.'); return; }
      const n = setMany(k, 'open');
      toast(n === 1 ? 'Undone. The text is as before and the finding is open again.' : `${n} fixes undone. The findings are open again.`);
    },
    keep(el) {
      const k = el.dataset.k;
      if (k === 'prop') { S.prop = 'kept'; return; }
      if (k === 'q') { S.qfix = 'kept'; return; }
      setMany(k, 'kept');
      if (k !== 'f:all' && S.ropen === k.slice(2)) S.ropen = null;
    },
    apply() { S.prop = 'applied'; toast('The rewrite is in the book. Undo takes it out again.'); },
    discard() { S.prop = 'discarded'; toast('The rewrite is discarded. The text did not change.'); },
    finishNow() { clearTimers(); finishWork(); },
    view(el) { S.view = el.dataset.k; },
    hist() { S.hist = true; S.histOpen = null; render(true); return true; },
    histClose() { S.hist = false; render(true); return true; },
    histOpen(el) { const k = Number(el.dataset.k); S.histOpen = S.histOpen === k ? null : k; },
    toReview(el) { const f = findById(el.dataset.id); S.ropen = f.id; S.rtab = ['working', 'queued'].includes(fs(f.id)) ? 'job' : 'wait'; S.open[`rk-${f.k}`] = true; S.open[`rc-${f.s.split('.')[0]}`] = true; go('review'); return true; },
    openText(el) {
      const f = findById(el.dataset.id);
      if (!SEC[S.book][f.s]) { toast(`Mockup: this round draws ${BOOKS[S.book].drawn} of this book. Open a finding of that section to see it in the text.`); return true; }
      S.sec = f.s; go('write');
      return true;
    },
    qtab(el) { if (el.dataset.k === 'exam') toast('Mockup: exam practice has the same list. This round draws the exercises.'); return true; },
    qpart(el) { S.qpart = el.dataset.k; },
    qfilter(el) {
      const k = el.dataset.k;
      if (k && k !== 'garbled') { toast('Mockup: this round draws the filter "Text looks garbled".'); return true; }
      S.qfilter = k && S.qfilter !== k ? k : null; S.qlist = S.qfilter ? 'g' : 't'; S.q = null; S.qpage = 1; S.qfix = 'none';
      render(true);
      return true;
    },
    q(el) { S.q = Number(el.dataset.k); S.qlist = el.dataset.l; S.qpart = 'Statement'; if (S.qfix !== 'kept') S.qfix = 'none'; render(true); return true; },
    qNav(el) { S.q += Number(el.dataset.k); S.qpart = 'Statement'; if (S.qfix !== 'kept') S.qfix = 'none'; },
    qClose() { S.q = null; render(true); return true; },
    reread() { S.qfix = 'working'; later(2400, finishWork); },
    page(el) { S.qpage += Number(el.dataset.k); },
    rtab(el) { S.rtab = el.dataset.k; S.ropen = null; },
    ropen(el) { S.ropen = S.ropen === el.dataset.id ? null : el.dataset.id; },
    tick(el) { S.tick[el.dataset.id] = el.checked; },
    tickAll(el) { idsOf(el).forEach((id) => { S.tick[id] = true; }); },
    nextFinding() {
      const f = inState('open')[0];
      S.ropen = f.id; S.rtab = 'wait'; S.open[`rk-${f.k}`] = true; S.open[`rc-${f.s.split('.')[0]}`] = true;
      render();
      const row = $(`#f-${f.id}`);
      if (row) row.scrollIntoView({ block: 'center' });
      return true;
    },
    xopen() { S.xopen = !S.xopen; },
    doExport() { S.exp[S.book] = 'running'; later(2200, finishWork); },
    dec(el) { openDec(el.dataset.k, Number(el.dataset.n)); return true; },
    decisions() { openDec('', 0); return true; },
    closeDec() { $('#decisions').close(); return true; },
    job() {
      if (S.book !== 'td') { toast('Mockup: the page of a job is drawn on Tecnologie Digitali.'); return true; }
      go('run');
      return true;
    },
    pause() { S.job = 'paused'; toast('Paused. The work in hand finishes, and nothing new starts.'); },
    resume() { S.job = 'running'; },
    stopJob() {
      inState('working').forEach((f) => { S.st[f.id] = 'fixed'; });
      const q = inState('queued');
      q.forEach((f) => { S.st[f.id] = 'open'; });
      S.job = 'stopped';
      toast(`Stopped. ${tdFixed()} findings are fixed, and ${plural(q.length, 'finding waits', 'findings wait')} for your answer in Review again.`);
    },
    unqueue(el) { S.st[el.dataset.id] = 'open'; S.ropen = null; toast('Taken out of the job. The finding waits for your answer again.'); },
    retry(el) { S.st[el.dataset.id] = 'queued'; if (!jobActive()) S.job = 'running'; toast('The finding is in the queue of the job again.'); },
    approveCh1() { S.gate = 'approved'; toast('Chapter 1 is approved. The AI writes the other 26 sections now.'); },
    toEnd() { const e = $('.end'); if (e) e.scrollIntoView({ block: 'center' }); return true; },
    oedit() { S.oedit = !S.oedit; S.osec = null; S.open.oc7 = true; },
    osec(el) { S.osec = el.dataset.k || null; },
    mock(el) { toast(el.dataset.msg); return true; },
    prev() { jump((currentEntry() - 1 + SCREENS.length) % SCREENS.length); return true; },
    next() { jump((currentEntry() + 1) % SCREENS.length); return true; },
  };

  document.addEventListener('click', (ev) => {
    const vb = ev.target.closest('[data-var]');
    if (vb) {
      const vk = varKey();
      if (vk && S.v[vk] !== vb.dataset.var) { S.v[vk] = vb.dataset.var; render(); }
      return;
    }
    const el = ev.target.closest('[data-act]');
    if (!el || el.disabled) {
      if (ev.target.id === 'decisions') {
        const r = ev.target.getBoundingClientRect();
        if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) ev.target.close();
      }
      return;
    }
    const fn = ACT[el.dataset.act];
    if (!fn) return;
    if (el.tagName === 'BUTTON' && el.closest('summary')) ev.preventDefault();
    if (!fn(el)) render();
  });
  document.addEventListener('keydown', (ev) => {
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches && ev.target.matches('.ps-t[data-act]')) {
      ev.preventDefault();
      const id = ev.target.dataset.p;
      ev.target.click();
      const again = $(`#ps-${id} .ps-t`);
      if (again) again.focus();
    }
  });
  document.addEventListener('change', (ev) => {
    if (ev.target.id === 'scr') jump(Number(ev.target.value));
  });
  document.addEventListener('input', (ev) => {
    if (ev.target.id !== 'find') return;
    const q = ev.target.value.trim().toLowerCase();
    let shown = 0;
    document.querySelectorAll('[data-title]').forEach((x) => { x.hidden = !x.dataset.title.includes(q); if (!x.hidden) shown++; });
    $('#nofind').hidden = shown > 0;
  });
  document.addEventListener('toggle', (ev) => {
    const k = ev.target.dataset && ev.target.dataset.open;
    if (k) S.open[k] = ev.target.open;
  }, true);

  function fromHash() {
    const [a, s, m, v] = location.hash.replace('#', '').split('/');
    S = null;
    if (a === 'lost') preset('', 'lost', 'book');
    else if (HAS[a] && HAS[a].includes(s)) {
      preset(a, s, m || '');
      const vk = varKey();
      if (vk && (v === 'a' || v === 'b')) S.v[vk] = v;
    } else preset('', 'books', 'list');
    render(true);
  }
  window.addEventListener('hashchange', fromHash);

  const bar = $('#mbar');
  const setBar = () => document.documentElement.style.setProperty('--bar-h', `${bar.offsetHeight}px`);
  new ResizeObserver(setBar).observe(bar);
  setBar();
  fromHash();
})();
