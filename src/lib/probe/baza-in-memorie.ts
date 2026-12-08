/*
 * O BAZA IN MEMORIE PENTRU PROBE, cu chipul clientului Supabase (PostgREST).
 *
 * ═══ DE CE EXISTA ═══
 *
 * Probele de pana acum foloseau clienti falsi care doar TIN MINTE ce li s-a cerut si raspund dintr-o lista pregatita.
 * Ajung pentru „s-a pus intrebarea corecta?”. Nu ajung pentru regulile care se intind pe mai multe citiri si scrieri
 * (un eveniment de plata citeste abonamentul, il scrie, apoi scrie contul si magazinul): acolo conteaza STAREA de dupa,
 * iar o lista de raspunsuri pregatite ar proba doar ca proba isi cunoaste raspunsurile.
 *
 * Aici scrierile chiar se intampla, filtrele chiar aleg randuri, iar regulile bazei care conteaza (unicitate,
 * verificari, declansatoare) se declara pe tabel si chiar opresc o scriere, cu codurile Postgres (23505, 23514).
 *
 * ═══ CE NU E ═══
 *
 * Nu e Postgres. Stie atat cat le trebuie probelor: `select` cu coloane numite sau `*`, filtrele `eq`, `neq`, `in`,
 * `is`, `not(..., "is", null)`, `not(..., "in", "(a,b)")`, `gt/gte/lt/lte`, `or("a.is.null,b.lt.x")` (numai formele
 * scrise la `or`), `order` (cu `nullsFirst`), `limit`, `range`, numaratoarea (`count`/`head`), `insert`, `update` si
 * `delete` cu `select` dupa ele, `upsert` cu `onConflict`, `single` si `maybeSingle`, si `rpc` pentru functiile
 * declarate cu `functie`. In `select`, o singura forma de legatura intre tabele: `alias:tabel(coloane)` spre UN rand
 * al altui tabel, printr-o coloana declarata in `legaturi` (cat ii trebuie portii ca sa citeasca rolul unui membru).
 * Cu `tabel!inner(coloane)` randul fara pereche nu se intoarce, iar filtrele pot privi `tabel.coloana` (cat ii trebuie
 * unui cron care isi alege platile dupa starea comenzii). Fara RLS, fara tranzactii. O regula a bazei descrisa aici e
 * o COPIE a celei din migratie: cea adevarata se probeaza pe baza (vezi `scripts/tests/proba-*.sql`), iar copia
 * trebuie tinuta la pas cu ea.
 */

export type Rand = Record<string, unknown>;
export interface EroareBaza {
  message: string;
  code: string;
}
export interface Raspuns {
  data: unknown;
  error: EroareBaza | null;
  count?: number | null;
}

export interface Unicitate {
  nume: string;
  coloane: readonly string[];
  /** Randurile intre care se cere unicitatea (un index partial). Fara ea: toate randurile cu valori nenule. */
  unde?: (rand: Rand) => boolean;
}

export interface DefinitieTabel {
  /** Valorile implicite ale coloanelor, la INSERT. Chemata pentru fiecare rand nou. */
  implicite?: (baza: BazaInMemorie) => Rand;
  unice?: readonly Unicitate[];
  /** Verificarile (CHECK). Intoarce numele verificarii cazute, sau `null`. */
  verifica?: (rand: Rand) => string | null;
  /** Declansator BEFORE INSERT OR UPDATE: poate schimba randul nou. `vechi` e `null` la INSERT. */
  inainteDeScriere?: (nou: Rand, vechi: Rand | null) => void;
  /** Declansator AFTER INSERT. */
  dupaInserare?: (nou: Rand, baza: BazaInMemorie) => void;
  /** Urmarea unei stergeri (cheile straine `on delete cascade`). */
  dupaStergere?: (sters: Rand, baza: BazaInMemorie) => void;
  /**
   * Legaturile spre alte tabele, pentru `select("..., alias:tabel(coloane)")`: numele tabelului tinta si coloana de
   * aici care ii tine `id`-ul. Un singur rand tinta (cheie straina), nu o lista.
   */
  legaturi?: Readonly<Record<string, string>>;
}

type Operatie = "select" | "insert" | "update" | "delete" | "upsert";

interface Cadere {
  tabel: string;
  operatie: Operatie;
  mesaj: string;
  ramase: number;
}

function compara(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1; // NULL la urma, ca in Postgres la ordonarea crescatoare
  if (b === null || b === undefined) return -1;
  return (a as string | number) < (b as string | number) ? -1 : 1;
}

/**
 * Ordinea a doua valori intr-un `order`. Fara `nullsFirst`, ca in Postgres: NULL la urma la crescator, primul la
 * descrescator. Cu `nullsFirst` spus anume, randurile cu NULL stau unde s-a cerut, oricare ar fi sensul.
 */
function comparaLaOrdonare(a: unknown, b: unknown, o: { crescator: boolean; nuleIntai?: boolean }): number {
  const nulA = a === null || a === undefined;
  const nulB = b === null || b === undefined;
  if (o.nuleIntai !== undefined && (nulA || nulB)) {
    if (nulA && nulB) return 0;
    return nulA === o.nuleIntai ? -1 : 1;
  }
  return (o.crescator ? 1 : -1) * compara(a, b);
}

/** Conditiile unui `or(...)`, despartite la virgulele din afara ghilimelelor (o valoare poate contine virgule). */
function bucatiDeOr(conditii: string): string[] {
  const bucati: string[] = [];
  let inGhilimele = false;
  let curenta = "";
  for (const ch of conditii) {
    if (ch === '"') inGhilimele = !inGhilimele;
    if (ch === "," && !inGhilimele) { bucati.push(curenta); curenta = ""; } else curenta += ch;
  }
  bucati.push(curenta);
  return bucati.map((b) => b.trim()).filter(Boolean);
}

/** Coloanele unui `select`, despartite la virgulele din afara parantezelor (o legatura isi are coloanele ei). */
function bucatiDeSelect(coloane: string): string[] {
  const bucati: string[] = [];
  let adancime = 0;
  let curenta = "";
  for (const ch of coloane) {
    if (ch === "(") adancime++;
    if (ch === ")") adancime--;
    if (ch === "," && adancime === 0) { bucati.push(curenta); curenta = ""; } else curenta += ch;
  }
  bucati.push(curenta);
  return bucati.map((b) => b.trim()).filter(Boolean);
}

export class BazaInMemorie {
  private readonly tabele = new Map<string, Rand[]>();
  private readonly definitii = new Map<string, DefinitieTabel>();
  private readonly caderi: Cadere[] = [];
  private readonly functii = new Map<string, (argumente: Rand, baza: BazaInMemorie) => unknown>();
  private readonly caderiFunctii = new Map<string, { mesaj: string; ramase: number }>();
  private urmatorul = 0;
  /** Fiecare interogare dusa la capat, in ordine: pentru probele care numara citirile sau scrierile. */
  readonly jurnal: { tabel: string; operatie: Operatie }[] = [];

  /** Declara un tabel si regulile lui. */
  tabel(nume: string, definitie: DefinitieTabel = {}): this {
    this.tabele.set(nume, []);
    this.definitii.set(nume, definitie);
    return this;
  }

  /** Un numar care creste la fiecare chemare: pentru identificatori si pentru ceasul randurilor noi. */
  numar(): number {
    return ++this.urmatorul;
  }

  /** O clipa care creste cu fiecare rand nou, ca „cel mai vechi” si „cel mai nou” sa aiba mereu un raspuns. */
  clipa(): string {
    return new Date(Date.UTC(2026, 0, 1) + this.numar() * 1000).toISOString();
  }

  /** Clientul de dat codului probat (se toarna la tipul cerut acolo unde e chemat). */
  from(tabel: string): Interogare {
    if (!this.tabele.has(tabel)) throw new Error(`baza de proba nu are tabelul „${tabel}”`);
    return new Interogare(this, tabel);
  }

  /** @internal Randul din `tinta` de care e legat `rand` (din `tabel`), cu coloanele cerute; `null` daca nu exista. */
  legat(tabel: string, tinta: string, rand: Rand, coloane: string[]): Rand | null {
    const coloana = this.definitii.get(tabel)?.legaturi?.[tinta];
    if (!coloana) throw new Error(`baza de proba: „${tabel}” nu are o legatura declarata spre „${tinta}”`);
    if (!this.tabele.has(tinta)) throw new Error(`baza de proba nu are tabelul „${tinta}”`);
    const gasit = (this.tabele.get(tinta) ?? []).find((r) => r.id === rand[coloana]);
    if (!gasit) return null;
    if (coloane.includes("*")) return { ...gasit };
    const ales: Rand = {};
    for (const c of coloane) {
      if (!(c in gasit)) throw new Error(`baza de proba: coloana „${c}” nu exista in „${tinta}”`);
      ales[c] = gasit[c];
    }
    return ales;
  }

  /** Randurile unui tabel, copiate: proba le poate citi fara sa le strice. */
  randuri(tabel: string): Rand[] {
    return (this.tabele.get(tabel) ?? []).map((r) => ({ ...r }));
  }

  /** Urmatoarele `deCateOri` interogari de felul acesta raspund cu o eroare, ca o baza care nu raspunde. */
  cade(tabel: string, operatie: Operatie, mesaj = "baza a cazut", deCateOri = 1): void {
    this.caderi.push({ tabel, operatie, mesaj, ramase: deCateOri });
  }

  /** Declara o functie a bazei, de chemat cu `rpc`. Ce intoarce corpul ajunge in `data`. */
  functie(nume: string, corp: (argumente: Rand, baza: BazaInMemorie) => unknown): this {
    this.functii.set(nume, corp);
    return this;
  }

  /** Urmatoarele `deCateOri` chemari ale functiei raspund cu o eroare. */
  cadeFunctia(nume: string, mesaj = "functia a cazut", deCateOri = 1): void {
    this.caderiFunctii.set(nume, { mesaj, ramase: deCateOri });
  }

  /** `rpc(nume, argumente)`: cheama o functie declarata cu `functie`. */
  rpc(nume: string, argumente: Rand = {}): Promise<Raspuns> {
    const corp = this.functii.get(nume);
    if (!corp) throw new Error(`baza de proba nu are functia „${nume}”`);
    const cadere = this.caderiFunctii.get(nume);
    if (cadere && cadere.ramase > 0) {
      cadere.ramase--;
      return Promise.resolve({ data: null, error: { message: cadere.mesaj, code: "XX000" }, count: null });
    }
    return Promise.resolve({ data: corp(argumente, this), error: null, count: null });
  }

  /** @internal */
  executa(q: Interogare): Raspuns {
    const tabel = q.numeTabel;
    const cadere = this.caderi.find((c) => c.tabel === tabel && c.operatie === q.operatie && c.ramase > 0);
    if (cadere) {
      cadere.ramase--;
      return { data: null, error: { message: cadere.mesaj, code: "XX000" }, count: null };
    }
    q.verificaLegaturile();
    this.jurnal.push({ tabel, operatie: q.operatie });

    const randuri = this.tabele.get(tabel) as Rand[];
    const definitie = this.definitii.get(tabel) as DefinitieTabel;
    const potrivite = () => randuri.filter((r) => q.filtre.every((f) => f(r)));

    if (q.operatie === "select") {
      let gasite = potrivite();
      for (const o of [...q.ordine].reverse()) {
        gasite = [...gasite].sort((a, b) => comparaLaOrdonare(a[o.coloana], b[o.coloana], o));
      }
      const total = gasite.length;
      if (q.interval) gasite = gasite.slice(q.interval[0], q.interval[1] + 1);
      if (q.limita !== null) gasite = gasite.slice(0, q.limita);
      if (q.doarNumar) return { data: null, error: null, count: total };
      return q.incheie(gasite, q.numara ? total : undefined);
    }

    if (q.operatie === "insert") {
      const noi: Rand[] = [];
      for (const brut of q.valori) {
        const rand: Rand = { ...(definitie.implicite?.(this) ?? {}), ...brut };
        definitie.inainteDeScriere?.(rand, null);
        const eroare = this.incalca(definitie, rand, [...randuri, ...noi], null);
        if (eroare) return { data: null, error: eroare, count: null };
        noi.push(rand);
      }
      randuri.push(...noi);
      for (const rand of noi) definitie.dupaInserare?.(rand, this);
      return q.coloane === null ? { data: null, error: null } : q.incheie(noi);
    }

    if (q.operatie === "upsert") {
      /* `insert ... on conflict (coloane) do update`: randul care are aceleasi valori pe coloanele numite se schimba, altfel se adauga. */
      const atinse: Rand[] = [];
      for (const brut of q.valori) {
        const vechi = randuri.find((r) => q.peConflict.every((c) => r[c] === brut[c]));
        if (vechi) {
          const nou: Rand = { ...vechi, ...brut };
          definitie.inainteDeScriere?.(nou, vechi);
          const eroare = this.incalca(definitie, nou, randuri.filter((r) => r !== vechi), vechi);
          if (eroare) return { data: null, error: eroare, count: null };
          Object.assign(vechi, nou);
          atinse.push(vechi);
        } else {
          const rand: Rand = { ...(definitie.implicite?.(this) ?? {}), ...brut };
          definitie.inainteDeScriere?.(rand, null);
          const eroare = this.incalca(definitie, rand, randuri, null);
          if (eroare) return { data: null, error: eroare, count: null };
          randuri.push(rand);
          definitie.dupaInserare?.(rand, this);
          atinse.push(rand);
        }
      }
      return q.coloane === null ? { data: null, error: null } : q.incheie(atinse);
    }

    if (q.operatie === "update") {
      const tinta = potrivite();
      const schimbate: Rand[] = [];
      for (const vechi of tinta) {
        const nou: Rand = { ...vechi, ...q.valori[0] };
        definitie.inainteDeScriere?.(nou, vechi);
        const altele = randuri.filter((r) => r !== vechi && !tinta.includes(r)).concat(schimbate);
        const eroare = this.incalca(definitie, nou, altele, vechi);
        if (eroare) return { data: null, error: eroare, count: null };
        schimbate.push(nou);
      }
      tinta.forEach((vechi, i) => Object.assign(vechi, schimbate[i]));
      return q.coloane === null ? { data: null, error: null } : q.incheie(tinta);
    }

    const sterse = potrivite();
    this.tabele.set(tabel, randuri.filter((r) => !sterse.includes(r)));
    for (const rand of sterse) definitie.dupaStergere?.(rand, this);
    return q.coloane === null ? { data: null, error: null } : q.incheie(sterse);
  }

  /** Scoate randuri direct, fara declansatoare: pentru urmarile unei stergeri (`on delete cascade`). */
  sterge(tabel: string, care: (rand: Rand) => boolean): void {
    this.tabele.set(tabel, (this.tabele.get(tabel) ?? []).filter((r) => !care(r)));
  }

  /** Schimba randuri direct, fara verificari: pentru declansatoarele scrise in probe. */
  schimba(tabel: string, care: (rand: Rand) => boolean, cu: Rand): void {
    for (const rand of this.tabele.get(tabel) ?? []) if (care(rand)) Object.assign(rand, cu);
  }

  private incalca(definitie: DefinitieTabel, rand: Rand, celelalte: Rand[], _vechi: Rand | null): EroareBaza | null {
    const verificare = definitie.verifica?.(rand);
    if (verificare) return { code: "23514", message: `new row violates check constraint "${verificare}"` };
    for (const u of definitie.unice ?? []) {
      if (u.unde && !u.unde(rand)) continue;
      if (u.coloane.some((c) => rand[c] === null || rand[c] === undefined)) continue;
      const dublura = celelalte.some((r) => (!u.unde || u.unde(r)) && u.coloane.every((c) => r[c] === rand[c]));
      if (dublura) return { code: "23505", message: `duplicate key value violates unique constraint "${u.nume}"` };
    }
    return null;
  }
}

/** Un lant de interogare. Se poate astepta direct (lista) sau incheia cu `single()` / `maybeSingle()`. */
export class Interogare implements PromiseLike<Raspuns> {
  operatie: Operatie = "select";
  readonly filtre: ((rand: Rand) => boolean)[] = [];
  coloane: string | null = null;
  numara = false;
  doarNumar = false;
  readonly ordine: { coloana: string; crescator: boolean; nuleIntai?: boolean }[] = [];
  /** Tabelele legate cerute cu `!inner` in `select`: randul fara pereche nu se intoarce (ca un `inner join`). */
  private readonly legateStrans = new Set<string>();
  /** Tabelele legate pe ale caror coloane s-a pus un filtru (`tabel.coloana`). */
  private readonly legateFiltrate = new Set<string>();
  limita: number | null = null;
  interval: [number, number] | null = null;
  valori: Rand[] = [];
  /** Coloanele din `onConflict`, la `upsert`. */
  peConflict: string[] = [];
  readonly numeTabel: string;
  private readonly baza: BazaInMemorie;
  private unul: "single" | "maybeSingle" | null = null;

  /* Campuri declarate pe rand, nu in parametrii constructorului: probele ruleaza cu Node care doar scoate tipurile,
     iar proprietatile-parametru cer generare de cod. */
  constructor(baza: BazaInMemorie, numeTabel: string) {
    this.baza = baza;
    this.numeTabel = numeTabel;
  }

  select(coloane = "*", optiuni?: { count?: string; head?: boolean }): this {
    this.coloane = coloane;
    if (optiuni?.count) this.numara = true;
    if (optiuni?.head) this.doarNumar = true;
    /* `tabel!inner(coloane)`: randul fara pereche in tabelul legat nu se intoarce. */
    if (this.operatie === "select") {
      for (const c of bucatiDeSelect(coloane)) {
        const stransa = /^(?:(\w+):)?(\w+)!inner\(/.exec(c);
        if (!stransa) continue;
        const [, alias, tinta] = stransa;
        /* Legatura nedeclarata strica proba de la `select`, nu abia la primul rand. */
        this.baza.legat(this.numeTabel, tinta, {}, ["*"]);
        /* Cu alias, PostgREST cere ALIASUL in filtru: forma aceea nu e stiuta aici, deci filtrul pe tabelul legat cade. */
        if (!alias) this.legateStrans.add(tinta);
        this.filtre.push((r) => this.baza.legat(this.numeTabel, tinta, r, ["*"]) !== null);
      }
    }
    return this;
  }
  insert(valori: Rand | Rand[]): this {
    this.operatie = "insert";
    this.valori = Array.isArray(valori) ? valori : [valori];
    this.coloane = null;
    return this;
  }
  upsert(valori: Rand | Rand[], optiuni?: { onConflict?: string }): this {
    const coloane = (optiuni?.onConflict ?? "").split(",").map((c) => c.trim()).filter(Boolean);
    /* Fara `onConflict`, PostgREST foloseste cheia primara, pe care baza de proba nu o stie: se cere numita. */
    if (coloane.length === 0) throw new Error(`baza de proba: upsert pe „${this.numeTabel}” fara onConflict`);
    this.operatie = "upsert";
    this.valori = Array.isArray(valori) ? valori : [valori];
    this.peConflict = coloane;
    this.coloane = null;
    return this;
  }
  update(valori: Rand): this {
    this.operatie = "update";
    this.valori = [valori];
    this.coloane = null;
    return this;
  }
  delete(): this {
    this.operatie = "delete";
    this.coloane = null;
    return this;
  }

  /**
   * Valoarea pe care o priveste un filtru. `tabel.coloana` citeste din randul legat (declarat in `legaturi`): fara
   * rand legat nu e nicio valoare. Filtrul pe tabelul legat se primeste numai cu `tabel!inner(...)` in `select`
   * (`verificaLegaturile`): altfel PostgREST ar goli legatura, nu ar scoate randul, iar baza de proba ar minti.
   */
  private valoarea(r: Rand, coloana: string): unknown {
    const punct = coloana.indexOf(".");
    if (punct < 0) return r[coloana];
    const camp = coloana.slice(punct + 1);
    const legat = this.baza.legat(this.numeTabel, coloana.slice(0, punct), r, [camp]);
    return legat ? legat[camp] : undefined;
  }
  private cuFiltru(coloana: string, trece: (v: unknown) => boolean): this {
    const punct = coloana.indexOf(".");
    if (punct > 0) this.legateFiltrate.add(coloana.slice(0, punct));
    this.filtre.push((r) => trece(this.valoarea(r, coloana)));
    return this;
  }
  /** @internal Un filtru pe `tabel.coloana` fara `tabel!inner(...)` in `select` strica proba zgomotos. */
  verificaLegaturile(): void {
    for (const tinta of this.legateFiltrate) {
      if (this.operatie !== "select" || !this.legateStrans.has(tinta)) {
        throw new Error(`baza de proba: filtrul pe „${tinta}.…” cere „${tinta}!inner(...)” in select`);
      }
    }
  }

  eq(coloana: string, valoare: unknown): this {
    return this.cuFiltru(coloana, (v) => v === valoare);
  }
  /** Ca in SQL: `NULL <> x` nu e adevarat, deci randurile cu NULL nu trec. */
  neq(coloana: string, valoare: unknown): this {
    return this.cuFiltru(coloana, (v) => v !== null && v !== undefined && v !== valoare);
  }
  in(coloana: string, valori: readonly unknown[]): this {
    return this.cuFiltru(coloana, (v) => valori.includes(v));
  }
  is(coloana: string, valoare: null | boolean): this {
    return this.cuFiltru(coloana, (v) => (v ?? null) === valoare);
  }
  /**
   * `not(coloana, "is", null)` si `not(coloana, "in", "(a,b)")`. Ca in SQL, `NULL NOT IN (...)` nu e adevarat: randurile
   * cu NULL nu trec. Valorile listei se compara ca text (asa le scrie PostgREST in adresa).
   */
  not(coloana: string, operator: string, valoare: unknown): this {
    if (operator === "is" && valoare === null) return this.cuFiltru(coloana, (v) => v !== null && v !== undefined);
    const lista = operator === "in" && typeof valoare === "string" ? /^\((.*)\)$/.exec(valoare) : null;
    if (!lista) throw new Error(`baza de proba nu stie not(${coloana}, ${operator}, ...)`);
    const valori = lista[1].split(",").map((x) => x.trim().replace(/^"(.*)"$/, "$1"));
    return this.cuFiltru(coloana, (v) => v !== null && v !== undefined && !valori.includes(String(v)));
  }
  /**
   * `or("a.is.null,b.lt.x")`: trece randul care indeplineste MACAR una dintre conditii. Stie numai `coloana.is.null`
   * si `coloana.<gt|gte|lt|lte>.<valoare>` (valoarea poate sta intre ghilimele duble), pe coloanele tabelului citit.
   * Orice alta forma (paranteze, `and(...)`, alt operator, coloana altui tabel) strica proba zgomotos.
   */
  or(conditii: string): this {
    const probe = bucatiDeOr(conditii).map((c): ((r: Rand) => boolean) => {
      const m = /^(\w+)\.(is|gt|gte|lt|lte)\.(.+)$/.exec(c);
      if (!m) throw new Error(`baza de proba nu stie or(${c})`);
      const [, coloana, operator, brut] = m;
      if (operator === "is") {
        if (brut !== "null") throw new Error(`baza de proba nu stie or(${c})`);
        return (r) => (r[coloana] ?? null) === null;
      }
      const text = /^"(.*)"$/.exec(brut)?.[1] ?? brut;
      const bun = { gt: (x: number) => x > 0, gte: (x: number) => x >= 0, lt: (x: number) => x < 0, lte: (x: number) => x <= 0 }[operator as "gt" | "gte" | "lt" | "lte"];
      return (r) => {
        const v = r[coloana];
        if (v === null || v === undefined) return false;
        return bun(compara(v, typeof v === "number" ? Number(text) : text));
      };
    });
    if (probe.length === 0) throw new Error("baza de proba: or() fara nicio conditie");
    this.filtre.push((r) => probe.some((p) => p(r)));
    return this;
  }
  gt(coloana: string, valoare: unknown): this { return this.cuComparatie(coloana, valoare, (c) => c > 0); }
  gte(coloana: string, valoare: unknown): this { return this.cuComparatie(coloana, valoare, (c) => c >= 0); }
  lt(coloana: string, valoare: unknown): this { return this.cuComparatie(coloana, valoare, (c) => c < 0); }
  lte(coloana: string, valoare: unknown): this { return this.cuComparatie(coloana, valoare, (c) => c <= 0); }
  private cuComparatie(coloana: string, valoare: unknown, bun: (c: number) => boolean): this {
    return this.cuFiltru(coloana, (v) => v !== null && v !== undefined && bun(compara(v, valoare)));
  }

  order(coloana: string, optiuni: { ascending?: boolean; nullsFirst?: boolean } = {}): this {
    this.ordine.push({
      coloana, crescator: optiuni.ascending !== false,
      ...(optiuni.nullsFirst === undefined ? {} : { nuleIntai: optiuni.nullsFirst }),
    });
    return this;
  }
  limit(n: number): this {
    this.limita = n;
    return this;
  }
  range(deLa: number, panaLa: number): this {
    this.interval = [deLa, panaLa];
    return this;
  }

  single(): Promise<Raspuns> {
    this.unul = "single";
    return Promise.resolve(this.baza.executa(this));
  }
  maybeSingle(): Promise<Raspuns> {
    this.unul = "maybeSingle";
    return Promise.resolve(this.baza.executa(this));
  }
  then<A = Raspuns, B = never>(
    bine?: ((r: Raspuns) => A | PromiseLike<A>) | null,
    rau?: ((motiv: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve(this.baza.executa(this)).then(bine, rau);
  }

  /** @internal Alege coloanele cerute si aplica `single` / `maybeSingle`. */
  incheie(randuri: Rand[], total?: number): Raspuns {
    const cerute = bucatiDeSelect(this.coloane ?? "*");
    const alese = randuri.map((r) => {
      const rand: Rand = cerute.includes("*") ? { ...r } : {};
      for (const c of cerute) {
        if (c === "*") continue;
        const legatura = /^(?:(\w+):)?(\w+)(?:!inner)?\((.*)\)$/.exec(c);
        if (legatura) {
          const [, alias, tinta, coloane] = legatura;
          rand[alias ?? tinta] = this.baza.legat(this.numeTabel, tinta, r, bucatiDeSelect(coloane));
          continue;
        }
        if (!(c in r)) throw new Error(`baza de proba: coloana „${c}” nu exista in „${this.numeTabel}”`);
        rand[c] = r[c];
      }
      return rand;
    });
    const count = total === undefined ? undefined : total;
    if (this.unul === null) return { data: alese, error: null, ...(count === undefined ? {} : { count }) };
    if (alese.length === 1) return { data: alese[0], error: null };
    if (alese.length === 0 && this.unul === "maybeSingle") return { data: null, error: null };
    return {
      data: null,
      error: { code: "PGRST116", message: `JSON object requested, multiple (or no) rows returned (${alese.length})` },
    };
  }
}
