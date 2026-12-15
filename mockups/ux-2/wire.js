/* UX round 2 wireframes: a book that is already written. One state object, drawn again after every action. */
(() => {
  'use strict';

  /* ---------- data, taken from the two real books of the audit ---------- */
  const BOOKS = {
    calc: { t: 'Calcolo Numerico (MATLAB)', src: '7 sources', wr: '26 sections, 88 questions', last: '22 Oct 2026', file: 'calcolo-numerico-matlab', size: '215 KB' },
    an1: { t: 'Analisi Matematica 1', src: '16 sources', wr: '56 sections, 1000 questions', last: '4 Dec 2026', file: 'analisi-1', size: '752 KB' },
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

  const KINDS = {
    diff: { t: 'Difficulty label inside the exercise text', short: 'difficulty label', sev: 'major', by: 'the format check',
      why: 'The exercise text starts with a label such as "(facile)". Difficulty has its own field, so the reader would show it twice.',
      fixes: 'Fix takes the label out of the text and puts it in the difficulty field. Nothing else in the exercise changes.' },
    comma: { t: 'A list written like a decimal number', short: 'decimal comma', sev: 'major', by: 'the format check',
      why: 'The reader shows "1,2" as the decimal number 1.2, but here it is a list of two values.',
      fixes: 'Fix writes "1, 2" with a space.' },
    figure: { t: 'Text and figure name the quantity differently', short: 'figure', sev: 'minor', by: 'the reviewer',
      fixes: 'Fix makes the smallest edit that follows the suggestion and adds no new claim.' },
    hyp: { t: 'Missing hypothesis', short: 'hypothesis', sev: 'minor', by: 'the reviewer',
      fixes: 'Fix makes the smallest edit that follows the suggestion and adds no new claim.' },
    you: { t: 'Reported by you', short: 'your report', sev: 'blocker', by: 'you',
      fixes: 'Fix makes the smallest edit that answers your report and adds no new claim.' },
  };
  const KORDER = ['you', 'diff', 'comma', 'figure', 'hyp'];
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
  const BASE = { calc: { fixed: 82, dismissed: 26, accepted: 0 }, an1: { fixed: 507, dismissed: 120, accepted: 9 } };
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

  /* [decision, recommendation] */
  const DEC = [
    ['In the books list, the books that need you come first, each as a card with its open points and one next action, and the books with nothing open take one line each.', 'Recommended: yes. Seven cards of the same height hide the books that need work.'],
    ['Questions are part of step 4, Write, next to Chapters, so the path keeps its six steps. The alternative is a seventh step, Practice, between Write and Review.', 'Recommended: inside Write, because questions are written, checked in Review and exported like the chapters.'],
    ['A tap or a click on a passage only selects it and shows its four actions under it (Edit, Sources, Report a problem, Rewrite with AI). The sources open only when you ask for them.', 'Recommended: yes. Today every tap on the phone opens the evidence sheet over the text.'],
    ['The sources of a passage open under the passage on desktop and phone (A), or beside the text on desktop, where they take the place of the chapter list, and as their own screen on the phone (B).', 'Recommended: A. It behaves the same on both screens, the chapter list stays where it is and the passage stays right above its sources.'],
    ['A source note says "Quote found in the source" where today it says "verified", names the file and the page, and has a button "This source doesn\'t say this" that sends the passage to Review.', 'Recommended: yes. "Verified" reads as "the source supports the passage", and the builder only checked that the quote exists.'],
    ['Every change the AI makes is applied at once when it passes the checks, and the passage stays marked "Changed by AI" with before and after and Undo until you press Keep. It waits for your Apply only when a check fails or you edited the section while the AI worked. Today a rewrite you ask for always waits.', 'Recommended: yes. Keep is never needed for the export, so the marks cost you nothing when you trust a change.'],
    ['While the AI works on a passage, the passage itself says so and is locked, and the job has one name on the passage, in the chapter list and in the top bar.', 'Recommended: yes.'],
    ['History lists every version of a section with who made it and how many passages changed, and each version opens as before and after and can be restored.', 'Recommended: yes.'],
    ['Questions are listed by chapter and topic, folded, so no list is longer than one topic and each topic shows its count against its target (A), or as one list with filters and 25 questions per page (B).', 'Recommended: A. It replaces the grid of topic cards and the list of 828 cards with one short table.'],
    ['A "Needs a look" row filters the questions that have a problem (text garbled, no solution, no topic, topic removed from the book), and a garbled question can be read again from the exam PDF with AI, one at a time or all at once.', 'Recommended: yes.'],
    ['Review groups the findings by kind of problem, so 17 findings of one kind get one answer (A), or by chapter with tick boxes (B). In both, nothing is ticked when the page opens.', 'Recommended: A, because most open findings are the same problem repeated.'],
    ['A finding has three answers, each explained on the page: Fix, Accept as it is, Dismiss. The final export waits until every finding has one, and a draft export is always possible. Today only blockers stop the export.', 'Recommended: yes. Nothing undecided goes into a final export, and a whole group takes one click to accept.'],
    ['Findings live only in Review, and Export shows their count and a link (A), or Export also lists the findings it waits for and lets you answer them there (B). In both, what the package check finds becomes a finding like the others.', 'Recommended: A, so there is one list in one place.'],
    ['The two checks are called "Check what changed" and "Check the whole book", each with one line that says what it reads.', 'Recommended: yes.'],
    ['Before you export, Export lists what changed since the last export, section by section, with before and after.', 'Recommended: yes.'],
  ];

  const SCREENS = [
    ['', 'books', 'list', 'Books'],
    ['calc', 'review', 'open', 'Review: 20 findings wait'],
    ['calc', 'review', 'finding', 'Review: one finding, before the fix'],
    ['calc', 'review', 'fixed', 'Review: the same finding, after the fix'],
    ['calc', 'write', 'read', 'Write: findings shown in the text'],
    ['calc', 'export', 'blocked', 'Export: waits for the findings'],
    ['calc', 'review', 'clear', 'Review: every finding answered'],
    ['an1', 'write', 'read', 'Write: reading a section'],
    ['an1', 'write', 'evidence', 'Write: the sources of a passage'],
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
  const VARS = { ev: ['Under', 'Beside'], q: ['By topic', 'One list'], r: ['By kind', 'By chapter'], x: ['Only in Review', 'Here too'] };

  /* ---------- state ---------- */
  let S;
  let timers = [];
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const D = (n) => `<button type="button" class="dm" data-act="dec" data-n="${n}" aria-label="Decision ${n}">D${n}</button>`;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const mock = (label, msg, cls = 'btn sm') => `<button type="button" class="${cls}" data-act="mock" data-msg="${esc(msg)}">${label}</button>`;

  function fresh() {
    return {
      screen: 'books', book: 'calc', v: { ev: 'a', q: 'a', r: 'a', x: 'a' },
      st: {}, view: 'marks',
      sec: '1.1', sel: null, ev: null, evn: null, edit: null, edited: false, report: false, hist: false, histOpen: null, prop: 'waiting',
      qfilter: null, qlist: 't', q: null, qfix: 'none', qpart: 'Statement', qpage: 1,
      rtab: 'wait', ropen: null, tick: {}, xopen: false,
      exp: { calc: 'none', an1: 'none' },
      open: { 'rk-diff': true, 'rc-1': true, qc6: true, 'qt6-0': true },
    };
  }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }
  function later(ms, fn) { timers.push(setTimeout(() => { fn(); render(); }, ms)); }

  /* ---------- what the state means ---------- */
  const xp = () => S.exp[S.book];
  const fs = (id) => S.st[id] || (id === 'r1' ? 'none' : 'open');
  const finds = () => (S.book === 'calc' ? FIND : fs('r1') === 'none' ? [] : [R1]);
  const findById = (id) => (id === 'r1' ? R1 : FIND.find((f) => f.id === String(id)));
  const inState = (...st) => finds().filter((f) => st.includes(fs(f.id)));
  function counts() {
    return { open: inState('open').length, working: inState('working').length, marked: inState('fixed').length };
  }
  function answered() {
    const b = BASE[S.book];
    return { fixed: b.fixed + inState('fixed', 'kept').length, dismissed: b.dismissed + inState('dismissed').length, accepted: b.accepted + inState('accepted').length };
  }
  const answeredSum = () => { const a = answered(); return a.fixed + a.dismissed + a.accepted; };
  const answeredLine = () => { const a = answered(); return `${a.fixed} fixed, ${a.dismissed} dismissed, ${a.accepted} accepted as they are`; };
  const changedAn = () => ['fixed', 'kept'].includes(fs('r1')) || S.edited || ['applied', 'kept'].includes(S.prop);
  function jobName() {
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
    const rv = c.working ? jobName() : c.open ? `${plural(c.open, 'finding waits', 'findings wait')} for your answer` : 'Every finding answered';
    let ex;
    if (xp() === 'done') ex = 'Exported today';
    else if (xp() === 'running') ex = 'Making the book file';
    else if (c.open || c.working) ex = 'Waits for Review';
    else if (b === 'an1') ex = changedAn() ? '1 section changed since 4 Dec' : 'Exported 4 Dec';
    else ex = 'Ready for the final export';
    const at = c.open || c.working ? 5 : xp() === 'done' || (b === 'an1' && !changedAn()) ? 0 : 6;
    return { st: ['Done', BOOKS[b].src, 'Approved', BOOKS[b].wr, rv, ex], at };
  }
  function allAnswered() {
    FIND.forEach((f) => { S.st[f.id] = ['figure', 'hyp'].includes(f.k) ? 'accepted' : 'kept'; });
  }
  function moment() {
    const s = S.screen;
    if (s === 'books') return 'list';
    if (s === 'lost') return 'book';
    if (s === 'write') {
      if (S.book === 'calc') return 'read';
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
      if (!c.open && !c.working) return 'clear';
      if (c.marked) return 'fixed';
      return S.ropen != null ? 'finding' : 'open';
    }
    return xp() === 'done' ? 'done' : c.open || c.working ? 'blocked' : 'ready';
  }
  function varKey() {
    if (S.screen === 'write' && S.ev && !S.hist) return 'ev';
    if (S.screen === 'questions' && S.q == null && !S.qfilter) return 'q';
    if (S.screen === 'review' && S.rtab === 'wait' && counts().open) return 'r';
    if (S.screen === 'export' && moment() === 'blocked') return 'x';
    return null;
  }
  function preset(book, screen, m) {
    const v = S ? S.v : null;
    clearTimers();
    S = fresh();
    if (v) S.v = v;
    S.book = book === 'an1' ? 'an1' : 'calc';
    S.screen = screen;
    if (screen === 'write') {
      if (S.book === 'calc') S.sec = '4.3';
      else if (m === 'evidence') { S.sel = 'd1'; S.ev = 'd1'; }
      else if (m === 'edit') { S.sel = 'p2'; S.edit = 'p2'; }
      else if (m === 'report') { S.sel = 'p1'; S.report = true; }
      else if (m === 'working') S.st.r1 = 'working';
      else if (m === 'changed') S.st.r1 = 'fixed';
      else if (m === 'waiting') S.sec = '4.4';
      else if (m === 'history') { S.st.r1 = 'kept'; S.hist = true; S.histOpen = 0; }
    }
    if (screen === 'questions') {
      S.book = 'an1';
      if (m !== 'list') { S.qfilter = 'garbled'; S.qlist = 'g'; }
      if (m === 'open' || m === 'reread') S.q = 0;
      if (m === 'reread') S.qfix = 'changed';
    }
    if (screen === 'review' && S.book === 'calc') {
      if (m === 'finding' || m === 'fixed') { S.ropen = '17'; S.open['rk-hyp'] = true; S.open['rc-3'] = true; }
      if (m === 'fixed') S.st['17'] = 'fixed';
      if (m === 'clear') allAnswered();
    }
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
    return `<div class="chg"><div class="chg-h"><span class="tag inv">${o.state === 'waiting' ? 'Rewrite by AI, not applied' : 'Changed by AI'}</span><span>${o.head}</span>${o.mark === false ? '' : D(6)}${sw}</div>
      ${o.why ? `<div class="chg-why">${o.why}</div>` : ''}<div class="chg-b${o.small ? ' q' : ''}">${body}</div>${foot ? `<div class="chg-f">${foot}</div>` : ''}</div>`;
  }
  const fixHead = (f) => `today at 14:02, Claude Sonnet, ${f.k === 'you' ? 'fix for your report' : `fix for "${KINDS[f.k].t}"`}`;
  const fieldNote = (f) => (f.field ? `<p class="mut small" style="margin-top:6px">Difficulty field: ${f.field}</p>` : '');
  const fchange = (f, state, mark) => change({ key: `f:${f.id}`, before: f.b, after: f.a, head: fixHead(f), state, small: true, afterExtra: fieldNote(f), mark });

  function answers(ids, all) {
    const k = ids.join(','), n = ids.length;
    return `<button type="button" class="btn sm pri" data-act="fix" data-ids="${k}">${all && n > 1 ? `Fix all ${n}` : 'Fix'}</button>
      <button type="button" class="btn sm" data-act="answer" data-k="accepted" data-ids="${k}">${all && n > 1 ? 'Accept all as they are' : 'Accept as it is'}</button>
      <button type="button" class="btn sm" data-act="answer" data-k="dismissed" data-ids="${k}">${all && n > 1 ? 'Dismiss all' : 'Dismiss'}</button>`;
  }
  const working = (what) => `<div class="rowb"><span class="tag">AI working</span><b>${what}</b><span class="bar" role="progressbar" aria-label="${what}"></span></div>
    <p class="wnote">Mockup note: the work ends by itself after a few seconds when you started it with a button. <button type="button" class="lnk" data-act="finishNow">Show the result now</button></p>`;

  /* ---------- frame: top bar, path, end block ---------- */
  function top(inBook) {
    const job = jobName();
    const others = [['Chimica di base', 'Exported 4 Dec'], ['Fisica 1', 'Exported 2 Dec'], ['Analisi Matematica 2', 'Exported 2 Dec'], ['Industrie creative digitali', 'Step 3 of 6, Outline'], ['Algebra Lineare e Geometria', 'Step 3 of 6, Outline']];
    const sw = inBook ? `<button type="button" class="lnk" data-act="books">All books</button>
      <details class="swt"><summary><span>${esc(BOOKS[S.book].t)}</span></summary><div class="swt-m">
        ${['calc', 'an1'].map((k) => `<button type="button" data-act="book" data-k="${k}"><b>${esc(BOOKS[k].t)}</b><span>Opens at the step where the book stands</span></button>`).join('')}
        ${others.map(([t, s]) => `<button type="button" data-act="mock" data-msg="Mockup: this round draws Calcolo Numerico and Analisi Matematica 1."><b>${t}</b><span>${s}</span></button>`).join('')}
      </div></details>` : '';
    return `<header class="top"><div class="top-in"><span class="brand">Smart Builder</span>${sw}${job ? `<span class="busy-pill sp" role="status"><span class="bar" aria-hidden="true"></span>${job}</span>` : ''}</div></header>`;
  }
  function chrome(cur) {
    const { st, at } = status();
    const items = STEPS.map((nm, i) => {
      const n = i + 1;
      const cls = [n === cur ? 'cur' : '', at === 0 || n < at ? 'done' : '', n === at ? 'at' : ''].filter(Boolean).join(' ');
      return `<li class="${cls}"><button type="button" class="step" data-act="step" data-n="${n}"${n === cur ? ' aria-current="step"' : ''}><span class="n">${n}</span><span><span class="nm">${nm}</span><span class="st">${st[i]}</span></span></button></li>`;
    }).join('');
    const now = at ? `<b>This book is at step ${at} of 6, ${STEPS[at - 1]}:</b> ${st[at - 1].charAt(0).toLowerCase() + st[at - 1].slice(1)}.` : `<b>All six steps of this book are done.</b> ${S.book === 'an1' ? `One point is still open in Write: ${GARBLED}.` : 'It is exported and nothing waits for you.'}`;
    return `${top(true)}<nav class="path" aria-label="The steps of this book"><ol>${items}</ol><p class="path-now">${now}</p></nav>`;
  }
  const head = (n, title, job, right = '') => `<div class="head head-r"><div><p class="kick">Step ${n} of 6</p><h1>${title}</h1><p class="job">${job}</p></div>${right}</div>`;
  const end = (n, text, actions = '', wide = '') => `<section class="end" aria-label="Where step ${n} stands"><div class="end-t">${text}</div>${actions ? `<div class="end-a">${actions}</div>` : ''}${wide ? `<div style="grid-column:1/-1">${wide}</div>` : ''}</section>`;
  const nextStep = () => {
    const { st, at } = status();
    if (!at && S.book === 'an1') return [`<p>All six steps are done. One point is still open in Write: ${GARBLED}.</p>`, '<button type="button" class="btn pri" data-act="open" data-k="an1" data-s="garbled">See the garbled questions</button>'];
    if (!at) return ['<p>All six steps are done, and nothing waits for you in this book.</p>', '<button type="button" class="btn" data-act="books">Back to the books</button>'];
    return [`<p>Next: step ${at}, ${STEPS[at - 1]}. ${st[at - 1]}.</p>`, `<button type="button" class="btn pri" data-act="step" data-n="${at}">Go to ${STEPS[at - 1]}</button>`];
  };
  const writeSwitch = (cur) => `<div class="rowb">${seg('part', cur, [['write', 'Chapters'], ['questions', S.book === 'an1' ? 'Questions (1000)' : 'Questions (88)']], 'The two parts of Write')}${D(2)}</div>`;

  /* ---------- Books ---------- */
  function booksView() {
    const keep = S.book;
    const card = (o) => `<article class="card bk" data-title="${esc(o.t.toLowerCase())}"><div><h2>${esc(o.t)}</h2><p class="mut small">${o.facts}</p>
        <p class="bk-state">${o.state}</p>${o.pts.length ? `<ul class="bk-pts">${o.pts.map((p) => `<li>${p}</li>`).join('')}</ul>` : ''}</div>
      <div class="bk-a">${o.act}</div>
      ${det(`bk-${o.t}`, 'fold bk-more', 'More', `<div class="rowb">${mock('Setup', 'Mockup: Setup was drawn in round 1.')}${mock('Download the book file (.ptsb)', 'Mockup: this downloads the last exported file.')}${mock('Archive', 'Mockup: archiving asks you to confirm first.')}</div>`)}</article>`;
    const cards = [], lines = [];
    S.book = 'calc';
    let c = counts();
    const kinds = (k) => inState('open', 'working').filter((f) => f.k === k).length;
    if (c.open || c.working) {
      const pts = [];
      if (kinds('diff')) pts.push(`${plural(kinds('diff'), 'exercise starts', 'exercises start')} with a difficulty label such as "(facile)"`);
      if (kinds('comma')) pts.push('1 list in section 2.5 reads as a decimal number');
      const rv = kinds('figure') + kinds('hyp');
      if (rv) pts.push(`${plural(rv, 'note', 'notes')} from the reviewer, in ${rv === 2 ? 'sections 2.2 and 3.6' : kinds('figure') ? 'section 2.2' : 'section 3.6'}`);
      cards.push(card({ t: BOOKS.calc.t, facts: '7 sources, 26 sections, 88 questions, changed on 3 Dec', state: `<b>Step 5 of 6, Review.</b> ${plural(c.open + c.working, 'finding waits', 'findings wait')} for your answer, and the final export waits for them.`, pts,
        act: '<button type="button" class="btn pri" data-act="open" data-k="calc" data-s="review">Answer the findings</button><button type="button" class="btn sm" data-act="open" data-k="calc" data-s="write">Open the book</button>' }));
    } else if (xp() !== 'done') {
      cards.push(card({ t: BOOKS.calc.t, facts: '7 sources, 26 sections, 88 questions, changed today', state: '<b>Step 6 of 6, Export.</b> Every finding has an answer, and the book is ready for the final export.', pts: [],
        act: '<button type="button" class="btn pri" data-act="open" data-k="calc" data-s="export">Go to Export</button><button type="button" class="btn sm" data-act="open" data-k="calc" data-s="write">Open the book</button>' }));
    } else lines.push([BOOKS.calc.t, 'Exported today, 26 sections, 88 questions', 'calc']);
    cards.push(card({ t: 'Industrie creative digitali', facts: '1 deck with 27 slides, 3 linked pages, changed today', state: '<b>Step 3 of 6, Outline.</b> The outline waits for your approval.',
      pts: ['12 sections have no source material and need a choice', 'Slide 17 could not be read'],
      act: mock('Go to Outline', 'Mockup: this book was drawn in round 1.', 'btn pri') + mock('Open the book', 'Mockup: this book was drawn in round 1.') }));
    cards.push(card({ t: 'Algebra Lineare e Geometria', facts: '2 sources, changed on 19 Oct', state: '<b>Step 3 of 6, Outline.</b> The topics are mapped and the outline is not generated yet.', pts: [],
      act: mock('Generate outline', 'Mockup: generating the outline was drawn in round 1.', 'btn pri') + mock('Open the book', 'Mockup: this book was drawn in round 1.') }));
    S.book = 'an1';
    const garbled = GARBLED;
    const exported = xp() === 'done';
    if (changedAn() && !exported) {
      cards.push(card({ t: BOOKS.an1.t, facts: '16 sources, 56 sections, 1000 questions, changed today', state: '<b>Step 6 of 6, Export.</b> The book changed after the export of 4 Dec.',
        pts: ['1 section changed today, so the exported file has the older text', garbled],
        act: '<button type="button" class="btn pri" data-act="open" data-k="an1" data-s="export">Export again</button><button type="button" class="btn sm" data-act="open" data-k="an1" data-s="write">Open the book</button>' }));
    } else {
      cards.push(card({ t: BOOKS.an1.t, facts: `16 sources, 56 sections, 1000 questions, exported ${exported ? 'today' : 'on 4 Dec'}`, state: '<b>All six steps are done.</b> One point is still open in Write.', pts: [garbled],
        act: '<button type="button" class="btn pri" data-act="open" data-k="an1" data-s="garbled">See the garbled questions</button><button type="button" class="btn sm" data-act="open" data-k="an1" data-s="write">Open the book</button>' }));
    }
    S.book = keep;
    lines.push(['Chimica di base', 'Exported on 4 Dec, 77 sections, 246 questions'], ['Fisica 1', 'Exported on 2 Dec, 68 sections, 270 questions'], ['Analisi Matematica 2', 'Exported on 2 Dec, 53 sections, 256 questions']);
    const line = ([t, s, k]) => `<li class="bkline" data-title="${esc(t.toLowerCase())}"><b>${esc(t)}</b><span class="mut small">${s}</span>${k ? `<button type="button" class="btn sm" data-act="open" data-k="${k}" data-s="write">Open</button>` : mock('Open', 'Mockup: this round draws Calcolo Numerico and Analisi Matematica 1.')}</li>`;
    return `${top(false)}<main class="page narrow">
      <div class="head head-r"><div><h1>Books</h1><p class="job">The books that need you come first, each with what is open and the next thing to do.</p></div>${mock('New book', 'Mockup: New book was drawn in round 1.', 'btn pri')}</div>
      <div class="bk-tools"><input type="search" id="find" placeholder="Find a book" aria-label="Find a book"><span class="mut small">${cards.length + lines.length} books</span></div>
      <div class="sec-h" style="margin-top:0"><h2>Need you (${cards.length}) ${D(1)}</h2></div>
      ${cards.join('')}
      <div class="sec-h"><h2>Nothing open (${lines.length})</h2></div>
      <ul class="card">${lines.map(line).join('')}</ul>
      <p class="mut" id="nofind" hidden style="margin-top:16px">No book has that name.</p>
    </main>`;
  }

  /* ---------- Write: chapters ---------- */
  const curSec = () => SEC[S.book][S.sec];
  function rail() {
    const sec = curSec();
    const openBy = {};
    if (S.book === 'calc') inState('open', 'working').forEach((f) => { const c = f.s[0]; openBy[c] = (openBy[c] || 0) + 1; });
    const secTag = (num) => {
      if (S.book === 'calc') {
        const n = inState('open').filter((f) => f.s === num).length, m = inState('fixed').filter((f) => f.s === num).length, w = inState('working').filter((f) => f.s === num).length;
        return w ? '<span class="tag dash">AI working</span>' : n ? `<span class="tag">${plural(n, 'finding', 'findings')}</span>` : m ? `<span class="tag">${plural(m, 'change', 'changes')}</span>` : '';
      }
      if (num === '1.1') { const f = fs('r1'); return f === 'working' ? '<span class="tag dash">AI working</span>' : f === 'open' ? '<span class="tag">1 finding</span>' : f === 'fixed' ? '<span class="tag">1 change</span>' : ''; }
      if (num === '4.4') return S.prop === 'waiting' ? '<span class="tag">Rewrite waits</span>' : S.prop === 'applied' ? '<span class="tag">1 change</span>' : '';
      return '';
    };
    const items = CH[S.book].map(([n, t, secs]) => {
      const open = n === sec.ch && secs;
      const cnt = openBy[n] && !open ? `<span class="tag">${openBy[n]}</span>` : '';
      const target = Object.keys(SEC[S.book]).find((k) => SEC[S.book][k].ch === n) || '';
      const chBtn = `<button type="button" class="rch" data-act="sec" data-k="${target}" aria-expanded="${!!open}"><span class="cn">${n}</span><span class="ct">${esc(t)}</span>${cnt}</button>`;
      const list = open ? `<ul>${secs.map((s, i) => { const num = `${n}.${i + 1}`; return `<li><button type="button" class="rsec" data-act="sec" data-k="${SEC[S.book][num] ? num : ''}"${num === S.sec ? ' aria-current="true"' : ''}><span>${num}</span><span class="ct">${esc(s)}</span>${secTag(num)}</button></li>`; }).join('')}</ul>` : '';
      return `<li>${chBtn}${list}</li>`;
    }).join('');
    return `<nav class="rail" aria-label="Chapters"><div class="rail-h">Chapters</div><ul>${items}</ul></nav>`;
  }

  function evidence(p, side) {
    const sec = curSec();
    const notes = p.cites || [];
    const headRow = `<div class="under-h"><h3>Sources of "${esc(p.name)}" ${D(4)}</h3><button type="button" class="btn sm" data-act="evClose">Close</button></div>`;
    let body;
    if (!notes.length) {
      body = `<p>No source is cited for this passage. ${sec.notes} source notes were gathered for this section, and none of them is tied to it.</p>
        <div class="rowb">${mock('Rewrite it with its sources', 'Mockup: this asks the AI to write the passage again and cite the notes it uses.')}${mock('Add a source by hand', 'Mockup: this lets you pick a page of one of your files.')}</div>`;
    } else {
      body = notes.map((n, i) => {
        const x = NOTES[n];
        const tag = x.bad ? '<span class="tag dash">Text garbled</span>' : '<span class="tag">Quote found in the source</span>';
        return det(`note-${n}`, 'note', `<span class="cite" aria-hidden="true">${n}</span><span class="src">${esc(x.f)}, ${x.p}</span>${tag}${i === 0 ? D(5) : ''}`,
          `<div class="note-b"><blockquote>${esc(x.q)}</blockquote><div class="ph-img"><span>${x.p} of ${esc(x.f)}</span></div>
            <div class="rowb">${mock('Open the page', 'Mockup: this opens the page of the PDF.')}${mock("This source doesn't say this", 'Mockup: this adds a finding to Review, "the source does not support the passage".')}</div></div>`,
          S.evn ? S.evn === n : i === 0);
      }).join('');
      body = `<p class="small mut">${notes.length === 1 ? 'This passage cites 1 source note.' : `This passage cites ${notes.length} source notes. Each one opens on its own.`} "Quote found in the source" means the builder found these words in your file. It does not say that they support the passage.</p>${body}`;
    }
    if (!side) return `<div class="under" id="evbox">${headRow}${body}</div>`;
    return `<aside class="evp" id="evbox" aria-label="Sources of the passage"><button type="button" class="btn sm evp-back" data-act="evClose">&lsaquo; Back to the text</button>
      <div class="quote evp-q">${p.box ? `<b>${p.box}</b> ` : ''}${p.html || esc(passageText(p))}</div>${headRow}${body}</aside>`;
  }
  function passageText(p) {
    if (p.find) { const f = findById(p.find); return ['kept', 'fixed'].includes(fs(f.id)) ? f.a : f.b; }
    if (p.prop) return ['applied', 'kept'].includes(S.prop) ? A44 : B44;
    return '';
  }
  function fmark(f) {
    const k = KINDS[f.k];
    return `<div class="fmark"><div class="fmark-h"><span class="tag inv">1 finding</span><span class="tag">${k.sev}</span><b>${k.t}</b></div>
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
    if (st === 'working') {
      return `<div class="ps busy" id="ps-${p.id}"><div class="ps-t">${label}${text}</div><div class="pa">${working(jobName())}${D(7)}</div>
        <p class="mut small" style="margin-top:6px">This passage is locked until the fix is done. The rest of the section can still be edited.</p></div>`;
    }
    const sel = S.sel === p.id;
    const cites = (p.cites || []).length ? `<div class="small mut" style="margin-top:4px">Sources ${p.cites.map((n) => `<button type="button" class="cite" data-act="ev" data-p="${p.id}" data-n="${n}" aria-label="Source note ${n}">${n}</button>`).join('')}</div>` : '';
    let under = '';
    if (sel) {
      under += `<div class="pa"><button type="button" class="btn sm" data-act="edit" data-p="${p.id}">Edit</button><button type="button" class="btn sm" data-act="ev" data-p="${p.id}">Sources (${(p.cites || []).length})</button><button type="button" class="btn sm" data-act="report" data-p="${p.id}">Report a problem</button>${mock('Rewrite with AI', 'Mockup: the screen "Write: a rewrite that waits for you" shows the result of a rewrite.')}${D(3)}</div>`;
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
          <div class="fld"><label for="rh">How serious</label><select id="rh"><option>Blocker: must not be published</option><option>Major</option><option selected>Minor</option></select></div>
          <div class="rowb"><button type="button" class="btn pri" data-act="repFix">Add and fix now</button><button type="button" class="btn" data-act="repAdd">Add to Review</button></div>
          <p class="mut small">"Add and fix now" sends this section to Claude. The fix is applied when it passes the checks, and the passage then shows what changed.</p></div></div>`;
      }
      if (S.ev === p.id && S.v.ev === 'a') under += evidence(p, false);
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
      <div class="doc-h"><span class="sn">1.1</span><h1>History of this section ${D(8)}</h1></div>
      <p class="doc-meta">${plural(vers.length, 'version', 'versions')}, newest first. Each one says who made it and what changed.</p>
      <ul class="card" style="margin-top:14px">${list}</ul></div>`;
  }

  function writeView() {
    const sec = curSec(), b = S.book;
    const p = sec.ps.find((x) => x.id === S.ev);
    const side = p && S.v.ev === 'b';
    let meta = sec.meta;
    if (S.sec === '1.1') {
      if (['fixed', 'kept'].includes(fs('r1'))) meta = 'Last change: today at 14:02, fixed by AI for your report';
      else if (S.edited) meta = 'Last change: just now, edited by you';
    }
    if (S.sec === '4.4' && ['applied', 'kept'].includes(S.prop)) meta = 'Last change: just now, rewritten by AI';
    const title = S.sec === '4.4' ? 'Limiti di funzioni monotone' : SECT[S.sec];
    const nHist = S.sec === '1.1' ? 3 + (['fixed', 'kept'].includes(fs('r1')) ? 1 : 0) + (S.edited ? 1 : 0) : 0;
    const histBtn = S.sec === '1.1' ? `<button type="button" class="btn sm" data-act="hist">History (${nHist} versions)</button>` : mock('History', 'Mockup: History is drawn on section 1.1 of Analisi Matematica 1.');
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
    const here = b === 'calc' ? inState('open').filter((f) => f.s === S.sec).length : fs('r1') === 'open' && S.sec === '1.1' ? 1 : 0;
    const marks = b === 'calc' ? inState('fixed').filter((f) => f.s === S.sec).length : (fs('r1') === 'fixed' && S.sec === '1.1') || (S.prop === 'applied' && S.sec === '4.4') ? 1 : 0;
    if (c.working) e = end(4, `<p><b>The AI is working: ${jobName().toLowerCase()}.</b> You can go on reading, and the passage shows the result when it is done.</p>`);
    else if (S.sec === '4.4' && S.prop === 'waiting') e = end(4, '<p><b>1 rewrite by the AI waits for your choice in this section.</b> The book keeps the current text until you apply it.</p>', '<button type="button" class="btn pri" data-act="apply">Apply the rewrite</button><button type="button" class="lnk" data-act="discard">Discard it</button>');
    else if (here) e = end(4, `<p><b>${plural(here, 'finding is', 'findings are')} open in this section${b === 'calc' ? `, ${c.open} in the whole book` : ''}.</b> You can answer ${here === 1 ? 'it' : 'them'} here, at the passage, or in Review.</p>`, '<button type="button" class="btn pri" data-act="step" data-n="5">Go to Review</button>');
    else if (marks) e = end(4, `<p><b>${plural(marks, 'change', 'changes')} by the AI ${marks === 1 ? 'is' : 'are'} marked in this section.</b> ${marks === 1 ? 'It is' : 'They are'} already in the book, and the export does not wait for you to look.</p>${nextStep()[0]}`, nextStep()[1]);
    else { const [t, a] = nextStep(); e = end(4, `<p><b>Nothing is open in this section.</b> ${b === 'an1' ? '56 of 56' : '26 of 26'} sections are written.</p>${t}`, a); }
    const mob = det('railm', 'railm', `<span>Chapter ${sec.ch}, section ${S.sec}</span><span class="mut small sp">Change section</span>`, rail(), false);
    return `${chrome(4)}<main class="page">${head(4, 'Write', 'Read the book, edit a passage and see where each passage comes from.', writeSwitch('write'))}
      <div class="ws${side ? ' evb evopen' : ''}">${rail()}${mob}${doc}${side ? evidence(p, true) : ''}</div>${e}</main>`;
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
    return `<div class="sec-h" style="margin-top:16px"><h2>828 exercises by chapter and topic ${D(9)}</h2><span class="mut small">424 belong to a topic of the book</span></div>${groups}${out}`;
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
      <div class="rowb">${r.clean ? '<button type="button" class="btn sm pri" data-act="reread">Read again with AI</button>' : mock('Read again with AI', 'Mockup: reading again is drawn on question #1.', 'btn sm pri')}${D(10)}<span class="mut small">Sends the page of the exam PDF to Claude.</span></div></div>`;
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
    const needs = `<div class="card pad"><div class="rowb" style="margin-bottom:8px"><h2>Needs a look</h2>${D(10)}</div>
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
      body = `<div class="sec-h" style="margin-top:16px"><h2>828 exercises in one list ${D(9)}</h2></div>
        <div class="card pad" style="margin-bottom:10px"><div class="rowb"><select aria-label="Chapter"><option>All chapters</option></select><select aria-label="Topic"><option>All topics</option></select><select aria-label="Origin"><option>Any origin</option></select><select aria-label="Status"><option>Any status</option></select></div></div>
        ${qFlat(QL.g, 828, 'exercises')}`;
    }
    if (S.qfilter && S.q == null) e = end(4, '<p><b>546 of the 720 questions from past exams look garbled.</b> Reading them again sends the pages they come from, in 11 exam PDFs, to Claude. Each question then shows before and after, like every change by the AI.</p>', mock('Read these 546 again with AI', 'Mockup: reading all 546 is not drawn. Open question #1 to see one.', 'btn pri'));
    else if (S.q != null) e = '';
    else e = end(4, '<p><b>828 exercises and 172 exam questions.</b> 546 questions from past exams look garbled, and they go into the export as they are.</p>', '<button type="button" class="btn pri" data-act="qfilter" data-k="garbled">See the 546 garbled questions</button>');
    return `${chrome(4)}<main class="page">${head(4, 'Write', 'The questions of the book: exercises for each topic, and exam practice kept apart.', writeSwitch('questions'))}${tabs}${S.q == null ? needs : ''}${body}${e}</main>`;
  }

  /* ---------- Review ---------- */
  function fdetail(f) {
    const k = KINDS[f.k], st = fs(f.id);
    const where = `<div class="rowb"><b>${f.s} ${esc(SECT[f.s])}</b><span class="tag">${k.sev}</span><span class="mut small">Found by ${k.by}${f.on === 'today' ? ' today' : ` on ${f.on}`}</span><button type="button" class="lnk small" data-act="openText" data-id="${f.id}">Open in the text</button></div>`;
    if (st === 'working') return `${where}${working('Fixing this finding')}`;
    if (st === 'fixed') return `${where}${fchange(f, 'applied')}`;
    if (st === 'kept') return `${where}${fchange(f, 'reopen', false)}`;
    const reopen = st === 'accepted' || st === 'dismissed' ? `<p class="small"><b>${st === 'accepted' ? 'Accepted as it is' : 'Dismissed'} today.</b></p><div class="rowb"><button type="button" class="btn sm" data-act="undo" data-k="f:${f.id}">Open the finding again</button></div>` : '';
    return `${where}<div class="quote">${esc(f.q || f.b)}</div>
      <p><b>What is wrong.</b> ${f.msg ? esc(f.msg) : k.why}</p>${f.sug ? `<p><b>Suggested.</b> ${esc(f.sug)}</p>` : ''}
      ${reopen || `<p><b>What Fix does.</b> ${k.fixes}</p><div class="rowb">${answers([f.id])}${mock('I fixed it by hand', 'Mockup: this closes the finding as fixed by you.', 'lnk small')}</div>`}`;
  }
  function frow(f, o = {}) {
    const st = fs(f.id), open = S.ropen === f.id;
    const tag = st === 'working' ? '<span class="tag dash">AI working</span>' : st === 'fixed' ? '<span class="tag">Changed by AI</span>' : st === 'kept' ? '<span class="tag dash">fixed today</span>' : st === 'accepted' ? '<span class="tag dash">accepted today</span>' : st === 'dismissed' ? '<span class="tag dash">dismissed today</span>' : o.kind ? `<span class="tag dash">${KINDS[f.k].short}</span>` : '';
    const tick = o.tick ? `<label class="ck"><input type="checkbox" data-act="tick" data-id="${f.id}"${S.tick[f.id] ? ' checked' : ''} aria-label="Tick the finding in section ${f.s}"></label>` : '';
    return `<li class="row${open ? ' on' : ''}${o.tick ? ' tick' : ''}" id="f-${f.id}">${tick}<button type="button" class="row-b" data-act="ropen" data-id="${f.id}" aria-expanded="${open}"><span class="w">${f.s}</span><span class="t">${esc(st === 'fixed' || st === 'kept' ? f.a : f.q || f.b)}</span><span class="m">${tag}</span></button>${open ? `<div class="row-x">${fdetail(f)}</div>` : ''}</li>`;
  }
  function groupsByKind(withAnswers = true) {
    const wait = inState('open', 'working');
    return KORDER.filter((k) => wait.some((f) => f.k === k)).map((k) => {
      const fsK = wait.filter((f) => f.k === k), kd = KINDS[k], ids = fsK.filter((f) => fs(f.id) === 'open').map((f) => f.id);
      const secs = [...new Set(fsK.map((f) => f.s))];
      const top = fsK.length > 1 ? `<div class="g-x"><p class="small">${kd.why} ${kd.fixes}</p>${withAnswers && ids.length ? `<div class="rowb">${answers(ids, true)}</div>` : ''}</div>` : '';
      return det(`rk-${k}`, 'g', `<span class="gt">${kd.t}</span><span class="gc">${plural(fsK.length, 'finding', 'findings')}, ${kd.sev}, in ${secs.length === 1 ? 'section' : 'sections'} ${secs.join(', ')}</span>`,
        `<div class="g-b">${top}<ul class="rows">${fsK.map((f) => frow(f)).join('')}</ul></div>`, false);
    }).join('');
  }
  function groupsByChapter() {
    const wait = inState('open', 'working');
    const ticked = wait.filter((f) => S.tick[f.id] && fs(f.id) === 'open').map((f) => f.id);
    const barT = `<div class="card pad" style="margin-bottom:10px"><div class="rowb"><b>${ticked.length} ticked</b>
      <button type="button" class="btn sm pri" data-act="fix" data-ids="${ticked.join(',')}"${ticked.length ? '' : ' disabled'}>Fix</button>
      <button type="button" class="btn sm" data-act="answer" data-k="accepted" data-ids="${ticked.join(',')}"${ticked.length ? '' : ' disabled'}>Accept as they are</button>
      <button type="button" class="btn sm" data-act="answer" data-k="dismissed" data-ids="${ticked.join(',')}"${ticked.length ? '' : ' disabled'}>Dismiss</button>
      <span class="mut small">Nothing is ticked when the page opens.</span></div></div>`;
    const chs = [...new Set(wait.map((f) => f.s.split('.')[0]))];
    return barT + chs.map((c) => {
      const inC = wait.filter((f) => f.s.split('.')[0] === c), secs = [...new Set(inC.map((f) => f.s))];
      const title = S.book === 'calc' ? CH.calc.find((x) => String(x[0]) === c)[1] : CH.an1[0][1];
      const body = secs.map((s) => {
        const inS = inC.filter((f) => f.s === s), ids = inS.filter((f) => fs(f.id) === 'open').map((f) => f.id);
        return `<div class="g-x"><div class="rowb"><b>${s} ${esc(SECT[s])}</b><span class="mut small">${plural(inS.length, 'finding', 'findings')}</span><button type="button" class="lnk small" data-act="tickAll" data-ids="${ids.join(',')}">Tick ${ids.length === 1 ? 'it' : `all ${ids.length}`}</button></div></div><ul class="rows">${inS.map((f) => frow(f, { tick: true, kind: true })).join('')}</ul>`;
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
  function reviewView() {
    const c = counts(), wait = c.open + c.working, ans = answeredSum(), b = S.book;
    const check = `<div class="card pad"><div class="rowb" style="margin-bottom:6px"><h2>Check the book</h2>${D(14)}<span class="mut small">${b === 'calc' ? 'Last check: 3 Dec 2026, the format check after a change in 4.3' : 'Last check: 2 Dec 2026, the whole book'}</span></div>
      <div class="rowb">${mock('Check what changed', 'Mockup: the check itself is not drawn in this round.')}<span class="small mut" style="flex:1 1 260px">Reads only the passages that changed since the last check.</span></div>
      <div class="rowb" style="margin-top:6px">${mock('Check the whole book', 'Mockup: the check itself is not drawn in this round.')}<span class="small mut" style="flex:1 1 260px">Reads every section again and asks a second model about each finding. Meant for once, before the final export.</span></div>
      <div class="rowb" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--soft)">${mock('Add a finding', 'Mockup: this opens the same form as "Report a problem" in the text.')}<span class="small mut" style="flex:1 1 260px">${b === 'calc' ? 'Course alignment is not checked, because this book has no course program yet.' : 'Course alignment: checked on 2 Nov 2026. 45 of 45 program items have a section.'}</span></div></div>`;
    const tabs = seg('rtab', S.rtab, [['wait', `To answer (${wait})`], ['done', `Answered (${ans})`], ['all', `All (${wait + ans})`]], 'Which findings to show');
    const legend = `<div class="card pad small"><div class="rowb" style="margin-bottom:4px"><b>The three answers</b>${D(12)}</div>
      <p><b>Fix:</b> the AI makes the smallest edit, applies it when it passes the checks, and shows it before and after with Undo.</p>
      <p><b>Accept as it is:</b> the problem is real and the text stays. The finding goes into the export as accepted.</p>
      <p><b>Dismiss:</b> this is not a problem, and the checks stop raising it.</p></div>`;
    const marked = inState('fixed');
    const justNow = marked.length ? `<section class="card" style="margin-bottom:10px"><div class="sub"><div class="rowb"><h2>Fixed just now (${marked.length})</h2><span class="mut small">${marked.length === 1 ? 'The change is' : 'The changes are'} already in the book.</span><span class="sp rowb"><button type="button" class="btn sm" data-act="undo" data-k="f:all">Undo ${marked.length === 1 ? 'it' : `all ${marked.length}`}</button><button type="button" class="btn sm" data-act="keep" data-k="f:all">Keep ${marked.length === 1 ? 'it' : `all ${marked.length}`}</button></span></div></div><ul class="rows">${marked.map((f) => frow(f)).join('')}</ul></section>` : '';
    let list = '';
    if (S.rtab !== 'done') {
      list += justNow;
      if (wait) list += `<div class="sec-h" style="margin-top:14px"><h2>${plural(wait, 'finding waits', 'findings wait')} for your answer ${D(11)}</h2><span class="mut small">${inState('open', 'working').filter((f) => KINDS[f.k].sev === 'blocker').length} blockers, ${inState('open', 'working').filter((f) => KINDS[f.k].sev === 'major').length} major, ${inState('open', 'working').filter((f) => KINDS[f.k].sev === 'minor').length} minor</span></div>${S.v.r === 'a' ? groupsByKind() : groupsByChapter()}`;
      else if (!marked.length && S.rtab === 'wait') list += '<p class="card pad">No finding waits for your answer.</p>';
    }
    if (S.rtab !== 'wait') list += `<div class="sec-h" style="margin-top:${S.rtab === 'all' ? 20 : 14}px"><h2>${ans} answered</h2><span class="mut small">${answeredLine()}</span></div>${answeredGroups()}`;
    let e;
    const dOpen = inState('open').filter((f) => f.k === 'diff').map((f) => f.id);
    if (c.working) e = end(5, `<p><b>The AI is working: ${jobName().toLowerCase()}.</b> Each fix is applied when it passes the checks and then shows what changed.</p>`);
    else if (c.open) {
      const act = dOpen.length > 1 ? `<button type="button" class="btn pri" data-act="fix" data-ids="${dOpen.join(',')}">Fix all ${dOpen.length} difficulty labels</button>` : '<button type="button" class="btn pri" data-act="nextFinding">Open the next finding</button>';
      e = end(5, `<p><b>${plural(c.open, 'finding waits', 'findings wait')} for your answer.</b> The final export waits for ${c.open === 1 ? 'it' : 'them'}, and a draft export is possible now.</p><p>${dOpen.length > 1 ? `Next: the largest group. Fixing it sends ${plural(new Set(inState('open').filter((f) => f.k === 'diff').map((f) => f.s)).size, 'section', 'sections')} to Claude.` : 'Next: answer what is left.'}</p>`, act);
    } else e = end(5, `<p><b>Every finding has an answer.</b> ${ans} answered: ${answeredLine()}.</p>${nextStep()[0]}`, nextStep()[1]);
    return `${chrome(5)}<main class="page narrow">${head(5, 'Review', 'Every problem found in the book is here. Give each one an answer: fix it, accept it as it is, or dismiss it.')}
      ${legend}
      <div style="margin:16px 0 4px">${tabs}</div>${list}
      <div style="margin-top:20px">${check}</div>${e}</main>`;
  }

  /* ---------- Export ---------- */
  function exportView() {
    const c = counts(), b = S.book, bk = BOOKS[b], wait = c.open + c.working;
    const facts = `<div class="card pad"><h2 style="margin-bottom:8px">What goes into the book file</h2><dl class="facts">
      <dt>Chapters</dt><dd>${b === 'an1' ? '11 chapters, 56 sections' : '5 chapters, 26 sections'}</dd>
      <dt>Questions</dt><dd>${b === 'an1' ? '828 exercises and 172 exam questions' : '78 exercises and 10 exam questions'}</dd>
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
      const sum = KORDER.filter((k) => inState('open', 'working').some((f) => f.k === k)).map((k) => { const n = inState('open', 'working').filter((f) => f.k === k).length; return `<li class="row ph" style="color:inherit"><b>${n}</b> ${KINDS[k].t} <span class="mut">(${KINDS[k].sev})</span></li>`; }).join('');
      const gate = S.v.x === 'a'
        ? `<div class="card"><div class="sub"><div class="rowb"><h2>The final export waits for ${plural(wait, 'finding', 'findings')}</h2>${D(12)}${D(13)}</div><p class="small mut" style="margin-top:4px">Findings are answered in Review. This page only counts them.</p></div><ul class="rows">${sum}</ul></div>`
        : `<div class="sec-h" style="margin-top:0"><h2>The final export waits for ${plural(wait, 'finding', 'findings')} ${D(12)}${D(13)}</h2><span class="mut small">The same list as in Review. You can answer them here too.</span></div>${inState('fixed').length ? `<ul class="card" style="margin-bottom:10px">${inState('fixed').map((f) => frow(f)).join('')}</ul>` : ''}${groupsByKind()}`;
      body = `${gate}<div style="margin-top:16px">${facts}</div>`;
      e = end(6, `<p><b>The final export waits until every finding has an answer.</b> ${plural(wait, 'finding has', 'findings have')} none yet.</p><p>A draft export is possible now. It goes to the reader marked as a draft, with the findings as they are.</p>`, `<button type="button" class="btn pri" data-act="step" data-n="5">Go to Review</button>${draft}`);
    } else {
      let rows;
      if (b === 'an1') rows = [['1.1', 'Insiemi, operazioni sugli insiemi e simboli logici', '1 passage, fixed by AI today for your report']];
      else {
        const secs = [...new Set(inState('fixed', 'kept').map((f) => f.s))];
        rows = secs.map((s) => [s, SECT[s], `${plural(inState('fixed', 'kept').filter((f) => f.s === s).length, 'passage', 'passages')} fixed by AI today`]);
      }
      const chRows = rows.map(([s, t, w], i) => `<li class="row${S.xopen && i === 0 ? ' on' : ''}"><button type="button" class="row-b" data-act="${i === 0 ? 'xopen' : 'mock'}" data-msg="Mockup: the first row is drawn. The others open the same way." aria-expanded="${S.xopen && i === 0}"><span class="w">${s}</span><span class="t">${esc(t)}</span><span class="m"><span class="tag dash">${w}</span></span></button>
        ${S.xopen && i === 0 ? `<div class="row-x">${b === 'an1' ? change({ key: 'x', before: P1B, after: P1A, head: fixHead(R1), state: 'ro', mark: false }) : inState('fixed', 'kept').filter((f) => f.s === s).map((f) => fchange(f, 'ro', false)).join('')}</div>` : ''}</li>`).join('');
      const changes = `<div class="card"><div class="sub"><div class="rowb"><h2>Changed since the last export</h2>${D(15)}<span class="mut small">${bk.last}</span></div></div>${rows.length ? `<ul class="rows">${chRows}</ul>` : '<p class="sub mut">No text changed. Only answers to findings did.</p>'}</div>`;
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

  /* ---------- render and events ---------- */
  function view() {
    if (S.screen === 'books') return booksView();
    if (S.screen === 'lost') return lostView();
    if (S.screen === 'write') return writeView();
    if (S.screen === 'questions') return questionsView();
    if (S.screen === 'review') return reviewView();
    return exportView();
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
    const y = window.scrollY;
    $('#app').innerHTML = view();
    const vk = varKey(), box = $('#var');
    box.hidden = !vk;
    if (vk) box.querySelectorAll('button').forEach((b, i) => { b.innerHTML = `<b>${i ? 'B' : 'A'}</b> ${VARS[vk][i]}`; b.setAttribute('aria-pressed', String(b.dataset.var === S.v[vk])); });
    const i = currentEntry();
    $('#scr').innerHTML = SCREENS.map((e, k) => `<option value="${k}"${k === i ? ' selected' : ''}>${k + 1}. ${e[3]}</option>`).join('');
    history.replaceState(null, '', hash());
    window.scrollTo(0, top ? 0 : y);
  }
  function go(screen) {
    S.screen = screen;
    if (screen === 'write') { if (!SEC[S.book][S.sec]) S.sec = S.book === 'calc' ? '4.3' : '1.1'; S.hist = false; }
    if (screen === 'questions') S.book = 'an1';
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
  function openDec(n) {
    const dlg = $('#decisions');
    $('#dec-list').innerHTML = DEC.map(([d, r], i) => `<li id="dec-${i + 1}"${n === i + 1 ? ' class="hit"' : ''}><span class="dn">D${i + 1}</span><span>${esc(d)}<span class="rec">${esc(r)}</span></span></li>`).join('');
    if (!dlg.open) dlg.showModal();
    if (n) $(`#dec-${n}`).scrollIntoView({ block: 'center' });
  }
  function finishWork() {
    const w = inState('working');
    w.forEach((f) => { S.st[f.id] = 'fixed'; });
    if (w.length) toast(w.length === 1 ? `The fix is applied in ${w[0].s}. The passage shows what changed.` : `${w.length} fixes are applied. Each one shows what changed.`);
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
    book(el) { S.book = el.dataset.k; S.sec = S.book === 'calc' ? '4.3' : '1.1'; const { at } = status(); go(at === 5 ? 'review' : 'export'); return true; },
    open(el) {
      S.book = el.dataset.k; S.sec = S.book === 'calc' ? '4.3' : '1.1';
      if (el.dataset.s === 'garbled') { S.qfilter = 'garbled'; S.qlist = 'g'; S.q = null; go('questions'); } else go(el.dataset.s);
      return true;
    },
    step(el) {
      const n = Number(el.dataset.n);
      if (n <= 3) { toast('Mockup: Setup, Sources and Outline were drawn in round 1.'); return true; }
      go(['write', 'review', 'export'][n - 4]);
      return true;
    },
    part(el) {
      if (el.dataset.k === 'questions' && S.book === 'calc') { toast('Mockup: the questions are drawn on Analisi Matematica 1.'); return true; }
      go(el.dataset.k);
      return true;
    },
    sec(el) {
      const k = el.dataset.k;
      if (!k) { toast(`Mockup: this round draws ${S.book === 'calc' ? 'section 4.3' : 'sections 1.1 and 4.4'} of this book.`); return true; }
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
      if (el.dataset.p !== 'p1' || fs('r1') !== 'none') { toast('Mockup: reporting a problem is drawn on the first passage of section 1.1.'); return true; }
      S.report = !S.report; S.ev = null; S.edit = null;
    },
    reportClose() { S.report = false; },
    repAdd() { S.report = false; S.st.r1 = 'open'; toast('Added to Review as a blocker.'); },
    repFix() { S.report = false; S.sel = null; S.st.r1 = 'working'; later(2600, finishWork); },
    fix(el) { const ids = idsOf(el); if (!ids.length) return true; ids.forEach((id) => { S.st[id] = 'working'; delete S.tick[id]; }); later(2600, finishWork); },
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
    toReview(el) { S.ropen = el.dataset.id; S.rtab = 'wait'; const f = findById(el.dataset.id); S.open[`rk-${f.k}`] = true; S.open[`rc-${f.s[0]}`] = true; go('review'); return true; },
    openText(el) {
      const f = findById(el.dataset.id);
      if (f.id === 'r1') { S.sec = '1.1'; go('write'); return true; }
      if (f.s !== '4.3') { toast('Mockup: this round draws section 4.3 of this book. Open a finding of 4.3 to see it in the text.'); return true; }
      S.sec = '4.3'; go('write');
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
      S.ropen = f.id; S.rtab = 'wait'; S.open[`rk-${f.k}`] = true; S.open[`rc-${f.s[0]}`] = true;
      render();
      const row = $(`#f-${f.id}`);
      if (row) row.scrollIntoView({ block: 'center' });
      return true;
    },
    xopen() { S.xopen = !S.xopen; },
    doExport() { S.exp[S.book] = 'running'; later(2200, finishWork); },
    dec(el) { openDec(Number(el.dataset.n)); return true; },
    decisions() { openDec(0); return true; },
    closeDec() { $('#decisions').close(); return true; },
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
    else if (['calc', 'an1'].includes(a) && ['write', 'questions', 'review', 'export'].includes(s)) {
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
