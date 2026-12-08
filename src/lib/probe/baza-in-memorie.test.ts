import test from "node:test";
import assert from "node:assert/strict";

import { BazaInMemorie } from "./baza-in-memorie";

/*
 * Baza in memorie a probelor trebuie sa se poarte ca PostgREST acolo unde se sprijina probele pe ea. Daca ea ar minti
 * (un filtru care nu filtreaza, o unicitate care nu opreste), probele construite deasupra ar trece pe cod stricat.
 */

function baza() {
  const b = new BazaInMemorie();
  b.tabel("lucruri", {
    implicite: (x) => ({ id: `l${x.numar()}`, nume: null, grup: null, nota: 0, creat: x.clipa() }),
    unice: [
      { nume: "lucruri_nume_key", coloane: ["nume"] },
      { nume: "lucruri_grup_activ_key", coloane: ["grup"], unde: (r) => r.nota === 10 },
    ],
    verifica: (r) => ((r.nota as number) < 0 ? "lucruri_nota_check" : null),
    inainteDeScriere: (nou, vechi) => { if (vechi) nou.creat = vechi.creat; },
  });
  return b;
}

test("select: filtrele aleg randuri, coloanele cerute sunt singurele intoarse", async () => {
  const b = baza();
  await b.from("lucruri").insert([{ nume: "a", grup: "x", nota: 1 }, { nume: "b", grup: "x", nota: 2 }, { nume: "c", grup: null, nota: 3 }]);

  const { data: toate } = await b.from("lucruri").select("nume");
  assert.deepEqual(toate, [{ nume: "a" }, { nume: "b" }, { nume: "c" }]);

  const { data: grupX } = await b.from("lucruri").select("nume, nota").eq("grup", "x");
  assert.deepEqual(grupX, [{ nume: "a", nota: 1 }, { nume: "b", nota: 2 }]);

  assert.deepEqual((await b.from("lucruri").select("nume").in("nume", ["a", "c", "z"])).data, [{ nume: "a" }, { nume: "c" }]);
  assert.deepEqual((await b.from("lucruri").select("nume").is("grup", null)).data, [{ nume: "c" }]);
  assert.deepEqual((await b.from("lucruri").select("nume").not("grup", "is", null)).data, [{ nume: "a" }, { nume: "b" }]);
  assert.deepEqual((await b.from("lucruri").select("nume").gte("nota", 2).lt("nota", 3)).data, [{ nume: "b" }]);
});

test("⚠ `neq` nu intoarce randurile cu NULL, ca in SQL", async () => {
  const b = baza();
  await b.from("lucruri").insert([{ nume: "a", grup: "x" }, { nume: "b", grup: "y" }, { nume: "c", grup: null }]);
  assert.deepEqual((await b.from("lucruri").select("nume").neq("grup", "x")).data, [{ nume: "b" }]);
});

test("ordine, limita si interval", async () => {
  const b = baza();
  await b.from("lucruri").insert([{ nume: "a", nota: 2 }, { nume: "b", nota: 3 }, { nume: "c", nota: 1 }]);
  assert.deepEqual((await b.from("lucruri").select("nume").order("nota", { ascending: false })).data, [{ nume: "b" }, { nume: "a" }, { nume: "c" }]);
  assert.deepEqual((await b.from("lucruri").select("nume").order("nota").limit(1)).data, [{ nume: "c" }]);
  assert.deepEqual((await b.from("lucruri").select("nume").order("nota").range(1, 2)).data, [{ nume: "a" }, { nume: "b" }]);
  /* Randurile noi au clipe crescatoare: „cel mai vechi” are mereu un raspuns. */
  assert.deepEqual((await b.from("lucruri").select("nume").order("creat", { ascending: true }).limit(1).maybeSingle()).data, { nume: "a" });
});

test("`single` si `maybeSingle`: unul, niciunul, mai multe", async () => {
  const b = baza();
  await b.from("lucruri").insert([{ nume: "a", grup: "x" }, { nume: "b", grup: "x" }]);
  assert.deepEqual((await b.from("lucruri").select("nume").eq("nume", "a").single()).data, { nume: "a" });
  assert.deepEqual(await b.from("lucruri").select("nume").eq("nume", "z").maybeSingle(), { data: null, error: null });
  assert.equal((await b.from("lucruri").select("nume").eq("nume", "z").single()).error?.code, "PGRST116");
  assert.equal((await b.from("lucruri").select("nume").eq("grup", "x").maybeSingle()).error?.code, "PGRST116");
});

test("numaratoarea: `head` intoarce doar numarul; altfel si randurile", async () => {
  const b = baza();
  await b.from("lucruri").insert([{ nume: "a", grup: "x" }, { nume: "b", grup: "x" }, { nume: "c", grup: "y" }]);
  assert.deepEqual(await b.from("lucruri").select("id", { count: "exact", head: true }).eq("grup", "x"), { data: null, error: null, count: 2 });
  const cuRanduri = await b.from("lucruri").select("nume", { count: "exact" }).limit(1);
  assert.equal(cuRanduri.count, 3, "numarul e al tuturor randurilor potrivite, nu al paginii");
  assert.deepEqual(cuRanduri.data, [{ nume: "a" }]);
});

test("insert: valorile implicite, `select` dupa, si verificarile care opresc scrierea", async () => {
  const b = baza();
  const { data } = await b.from("lucruri").insert({ nume: "a" }).select("id, nume, nota").single();
  assert.deepEqual(data, { id: "l1", nume: "a", nota: 0 });

  const dublura = await b.from("lucruri").insert({ nume: "a" });
  assert.equal(dublura.error?.code, "23505");
  assert.match(dublura.error?.message ?? "", /lucruri_nume_key/);

  assert.equal((await b.from("lucruri").insert({ nume: "b", nota: -1 })).error?.code, "23514");
  assert.equal(b.randuri("lucruri").length, 1, "o scriere refuzata nu lasa nimic in urma");

  /* O lista se scrie toata sau deloc. */
  assert.equal((await b.from("lucruri").insert([{ nume: "c" }, { nume: "c" }])).error?.code, "23505");
  assert.equal(b.randuri("lucruri").length, 1);
});

test("⚠ unicitatea partiala priveste doar randurile din index, iar NULL nu se ciocneste cu NULL", async () => {
  const b = baza();
  await b.from("lucruri").insert([{ nume: "a", grup: "x", nota: 10 }, { nume: "b", grup: "x", nota: 1 }]);
  assert.equal((await b.from("lucruri").insert({ nume: "c", grup: "x", nota: 10 })).error?.code, "23505", "al doilea rand din index, cu acelasi grup");
  assert.equal((await b.from("lucruri").insert({ nume: "d", grup: null, nota: 10 })).error, null);
  assert.equal((await b.from("lucruri").insert({ nume: "e", grup: null, nota: 10 })).error, null, "doua NULL-uri nu sunt dubluri");
  assert.equal((await b.from("lucruri").insert({ nume: null })).error, null);
  assert.equal((await b.from("lucruri").insert({ nume: null })).error, null);
});

test("update: schimba doar randurile filtrate, trece prin declansator si prin unicitate", async () => {
  const b = baza();
  await b.from("lucruri").insert([{ nume: "a", grup: "x" }, { nume: "b", grup: "y" }]);
  const creatInainte = b.randuri("lucruri")[0].creat;

  const { data } = await b.from("lucruri").update({ nota: 5, creat: "alta-clipa" }).eq("nume", "a").select("nume, nota").maybeSingle();
  assert.deepEqual(data, { nume: "a", nota: 5 });
  assert.equal(b.randuri("lucruri")[0].creat, creatInainte, "declansatorul a pus la loc campul pe care codul n-are voie sa-l schimbe");
  assert.equal(b.randuri("lucruri")[1].nota, 0, "randul nefiltrat a ramas neatins");

  assert.equal((await b.from("lucruri").update({ nume: "b" }).eq("nume", "a")).error?.code, "23505");
  assert.equal(b.randuri("lucruri")[0].nume, "a", "o schimbare refuzata nu se aplica");
  assert.deepEqual((await b.from("lucruri").update({ nota: 7 }).eq("nume", "nu-exista").select("nume")).data, []);
});

test("delete: scoate randurile filtrate si cheama urmarea stergerii", async () => {
  const b = new BazaInMemorie();
  b.tabel("parinti", { dupaStergere: (sters, x) => x.sterge("copii", (c) => c.parinte === sters.id) });
  b.tabel("copii");
  await b.from("parinti").insert([{ id: "p1" }, { id: "p2" }]);
  await b.from("copii").insert([{ id: "c1", parinte: "p1" }, { id: "c2", parinte: "p2" }]);
  await b.from("parinti").delete().eq("id", "p1");
  assert.deepEqual(b.randuri("parinti"), [{ id: "p2" }]);
  assert.deepEqual(b.randuri("copii"), [{ id: "c2", parinte: "p2" }]);
});

test("o cadere pregatita raspunde cu eroare, de atatea ori cat i s-a cerut, si nu scrie nimic", async () => {
  const b = baza();
  b.cade("lucruri", "insert", "nu merge", 1);
  const cazut = await b.from("lucruri").insert({ nume: "a" });
  assert.deepEqual(cazut.error, { message: "nu merge", code: "XX000" });
  assert.equal(b.randuri("lucruri").length, 0);
  assert.equal((await b.from("lucruri").insert({ nume: "a" })).error, null, "a doua oara merge");

  b.cade("lucruri", "select", "citirea a cazut", 2);
  assert.equal((await b.from("lucruri").select("nume")).error?.message, "citirea a cazut");
  assert.equal((await b.from("lucruri").select("nume").maybeSingle()).error?.message, "citirea a cazut");
  assert.equal((await b.from("lucruri").select("nume")).error, null);
});

test("un tabel nedeclarat sau o coloana inexistenta strica proba zgomotos, nu tacut", async () => {
  const b = baza();
  assert.throws(() => b.from("altceva"), /nu are tabelul/);
  await b.from("lucruri").insert({ nume: "a" });
  await assert.rejects(async () => { await b.from("lucruri").select("nume, coloana_gresita"); }, /nu exista/);
});

test("jurnalul tine fiecare interogare dusa la capat, in ordine", async () => {
  const b = baza();
  await b.from("lucruri").insert({ nume: "a" });
  await b.from("lucruri").select("nume");
  await b.from("lucruri").update({ nota: 1 }).eq("nume", "a");
  assert.deepEqual(b.jurnal.map((j) => j.operatie), ["insert", "select", "update"]);
});

test("`rpc` cheama o functie declarata, cu argumentele ei si cu baza in fata; o cadere pregatita ii raspunde cu eroare", async () => {
  const b = baza().functie("cate_lucruri", (argumente, baza) => ({
    cate: baza.randuri("lucruri").filter((r) => r.nume !== argumente.fara).length,
  }));
  await b.from("lucruri").insert([{ nume: "a" }, { nume: "b" }, { nume: "c" }]);

  assert.deepEqual(await b.rpc("cate_lucruri", { fara: "b" }), { data: { cate: 2 }, error: null, count: null });
  assert.deepEqual((await b.rpc("cate_lucruri")).data, { cate: 3 }, "fara argumente");

  b.cadeFunctia("cate_lucruri", "functia a cazut");
  assert.deepEqual(await b.rpc("cate_lucruri"), { data: null, error: { message: "functia a cazut", code: "XX000" }, count: null });
  assert.equal((await b.rpc("cate_lucruri")).error, null, "a doua oara merge");

  assert.throws(() => b.rpc("alta_functie"), /nu are functia/, "o functie nedeclarata strica proba zgomotos");
});

test("`upsert` cu `onConflict`: randul care exista se schimba, cel nou se adauga, iar regulile tabelului raman in picioare", async () => {
  const b = new BazaInMemorie().tabel("stari", {
    implicite: () => ({ vazut: null, folosit: null }),
    unice: [{ nume: "stari_pkey", coloane: ["om", "magazin"] }],
    verifica: (r) => (r.magazin === "interzis" ? "stari_magazin_check" : null),
  });

  assert.equal((await b.from("stari").upsert({ om: "a", magazin: "m1", folosit: 1 }, { onConflict: "om,magazin" })).error, null);
  assert.deepEqual(b.randuri("stari"), [{ vazut: null, folosit: 1, om: "a", magazin: "m1" }], "rand nou, cu valorile implicite");

  /* Acelasi (om, magazin): se schimba doar coloanele trimise, restul raman. */
  await b.from("stari").upsert({ om: "a", magazin: "m1", vazut: 7 }, { onConflict: "om,magazin" });
  assert.deepEqual(b.randuri("stari"), [{ vazut: 7, folosit: 1, om: "a", magazin: "m1" }]);

  /* Alt magazin al aceluiasi om: rand nou. Si `select` dupa. */
  const r = await b.from("stari").upsert({ om: "a", magazin: "m2", folosit: 2 }, { onConflict: "om,magazin" }).select("magazin, folosit");
  assert.deepEqual(r.data, [{ magazin: "m2", folosit: 2 }]);
  assert.equal(b.randuri("stari").length, 2);

  /* Verificarile opresc si un upsert, iar o cadere pregatita ii raspunde cu eroare. */
  assert.equal((await b.from("stari").upsert({ om: "a", magazin: "interzis" }, { onConflict: "om,magazin" })).error?.code, "23514");
  b.cade("stari", "upsert", "scrierea a cazut");
  assert.equal((await b.from("stari").upsert({ om: "a", magazin: "m3" }, { onConflict: "om,magazin" })).error?.message, "scrierea a cazut");
  assert.equal(b.randuri("stari").length, 2);

  assert.throws(() => b.from("stari").upsert({ om: "a", magazin: "m4" }), /fara onConflict/);
  assert.deepEqual(b.jurnal.map((j) => j.operatie), ["upsert", "upsert", "upsert", "upsert"]);
});

test("`or`: trece randul care indeplineste macar una dintre conditii; formele nestiute strica proba", async () => {
  const b = baza();
  await b.from("lucruri").insert([
    { nume: "a", grup: null, nota: 1 },
    { nume: "b", grup: "2026-12-06T08:00:00.000Z", nota: 2 },
    { nume: "c", grup: "2026-12-06T12:00:00.000Z", nota: 3 },
  ]);
  const nume = async (q: PromiseLike<{ data: unknown }>) => ((await q).data as { nume: string }[]).map((r) => r.nume).join("");

  /* Forma cronurilor: „niciodata, ori mai demult de”. Valoarea sta intre ghilimele (are doua puncte si un punct). */
  assert.equal(await nume(b.from("lucruri").select("nume").or('grup.is.null,grup.lt."2026-12-06T09:00:00.000Z"')), "ab");
  /* `or` se leaga cu `si` de celelalte filtre. */
  assert.equal(await nume(b.from("lucruri").select("nume").gte("nota", 2).or('grup.is.null,grup.lt."2026-12-06T09:00:00.000Z"')), "b");
  /* Numerele se compara ca numere, nu ca text; cele patru comparatii. */
  assert.equal(await nume(b.from("lucruri").select("nume").or("nota.gte.3,nota.lt.2")), "ac");
  assert.equal(await nume(b.from("lucruri").select("nume").or("nota.lte.1,nota.gt.2")), "ac");
  await b.from("lucruri").insert({ nume: "d", grup: null, nota: 10 });
  assert.equal(await nume(b.from("lucruri").select("nume").or("nota.gt.9")), "d", "10 > 9 ca numar (ca text ar fi mai mic)");
  /* Ca in SQL: o comparatie cu NULL nu e adevarata. */
  assert.equal(await nume(b.from("lucruri").select("nume").or('grup.gt."2026-12-06T09:00:00.000Z"')), "c");
  /* O virgula dintre ghilimele tine de valoare, nu desparte conditiile. */
  assert.equal(await nume(b.from("lucruri").select("nume").or('nume.gt."b,",nota.lt.2')), "acd");

  for (const nestiuta of ["nume.eq.a", "and(nota.gt.1,nota.lt.3)", "nota.is.true", "altul.grup.is.null", "nota"]) {
    assert.throws(() => b.from("lucruri").select("nume").or(nestiuta), /baza de proba nu stie or\(/, nestiuta);
  }
  assert.throws(() => b.from("lucruri").select("nume").or(" , "), /or\(\) fara nicio conditie/);
});

test("`not(coloana, \"in\", \"(a,b)\")`: NULL nu trece, ca in SQL; alta forma strica proba", async () => {
  const b = baza();
  await b.from("lucruri").insert([{ nume: "a", grup: "x", nota: 1 }, { nume: "b", grup: "y", nota: 2 }, { nume: "c", grup: null, nota: 3 }]);

  assert.deepEqual((await b.from("lucruri").select("nume").not("grup", "in", "(x,z)")).data, [{ nume: "b" }], "randul cu NULL a trecut");
  assert.deepEqual((await b.from("lucruri").select("nume").not("grup", "in", '("x","y")')).data, []);
  assert.deepEqual((await b.from("lucruri").select("nume").not("grup", "in", "(z)")).data, [{ nume: "a" }, { nume: "b" }]);
  /* Valorile listei sunt text (asa stau in adresa): un numar din rand se compara ca text. */
  assert.deepEqual((await b.from("lucruri").select("nume").not("nota", "in", "(1, 3)")).data, [{ nume: "b" }]);

  assert.throws(() => b.from("lucruri").select("nume").not("grup", "eq", "x"), /baza de proba nu stie not\(grup, eq/);
  assert.throws(() => b.from("lucruri").select("nume").not("grup", "in", ["x"]), /baza de proba nu stie not\(grup, in/);
  assert.throws(() => b.from("lucruri").select("nume").not("grup", "in", "x,y"), /baza de proba nu stie not\(grup, in/);
  assert.throws(() => b.from("lucruri").select("nume").not("grup", "is", true), /baza de proba nu stie not\(grup, is/);
});

test("ordonarea cu `nullsFirst`: NULL sta unde s-a cerut; nespus, la urma la crescator si primul la descrescator", async () => {
  const b = baza();
  await b.from("lucruri").insert([{ nume: "a", grup: "m" }, { nume: "b", grup: null }, { nume: "c", grup: "k" }, { nume: "d", grup: null }]);
  const ordinea = async (optiuni?: { ascending?: boolean; nullsFirst?: boolean }) =>
    ((await b.from("lucruri").select("nume").order("grup", optiuni)).data as { nume: string }[]).map((r) => r.nume).join("");

  assert.equal(await ordinea(), "cabd");
  assert.equal(await ordinea({ ascending: false }), "bdac");
  assert.equal(await ordinea({ ascending: true, nullsFirst: true }), "bdca");
  assert.equal(await ordinea({ ascending: false, nullsFirst: false }), "acbd");
  assert.equal(await ordinea({ ascending: true, nullsFirst: false }), "cabd");
  assert.equal(await ordinea({ ascending: false, nullsFirst: true }), "bdac");
  /* Cu limita: „cele niciodata atinse intai” chiar le aduce pe ele. */
  assert.deepEqual((await b.from("lucruri").select("nume").order("grup", { ascending: true, nullsFirst: true }).limit(3)).data, [{ nume: "b" }, { nume: "d" }, { nume: "c" }]);
});

test("⚠ `tabel!inner(coloane)`: randul fara pereche nu se intoarce, iar filtrele pe `tabel.coloana` aleg dupa randul legat", async () => {
  const b = new BazaInMemorie()
    .tabel("comenzi", { implicite: () => ({ stare: null, metoda: null }) })
    .tabel("plati", { implicite: () => ({ comanda_id: null, suma: 0 }), legaturi: { comenzi: "comanda_id" } });
  await b.from("comenzi").insert([
    { id: "c1", stare: "noua", metoda: "card" }, { id: "c2", stare: "anulata", metoda: "card" }, { id: "c3", stare: null, metoda: "ramburs" },
  ]);
  await b.from("plati").insert([
    { id: "p1", comanda_id: "c1", suma: 10 }, { id: "p2", comanda_id: "c2", suma: 20 }, { id: "p3", comanda_id: "c3", suma: 30 },
    { id: "p4", comanda_id: null, suma: 40 }, { id: "p5", comanda_id: "c9", suma: 50 },
  ]);
  const iduri = async (q: PromiseLike<{ data: unknown }>) => ((await q).data as { id: string }[]).map((r) => r.id).join(" ");

  /* Fara `!inner`, randul fara pereche vine cu legatura goala; cu `!inner`, nu mai vine deloc. */
  assert.deepEqual((await b.from("plati").select("id, comenzi(stare)").gte("suma", 30)).data, [
    { id: "p3", comenzi: { stare: null } }, { id: "p4", comenzi: null }, { id: "p5", comenzi: null },
  ]);
  assert.deepEqual((await b.from("plati").select("id, comenzi!inner(stare)")).data, [
    { id: "p1", comenzi: { stare: "noua" } }, { id: "p2", comenzi: { stare: "anulata" } }, { id: "p3", comenzi: { stare: null } },
  ]);
  assert.deepEqual((await b.from("plati").select("*, comenzi!inner(metoda)").eq("id", "p3")).data, [
    { comanda_id: "c3", suma: 30, id: "p3", comenzi: { metoda: "ramburs" } },
  ]);

  /* Filtrele pe tabelul legat, cu aceleasi reguli despre NULL ca pe tabelul citit. */
  const cuComanda = () => b.from("plati").select("id, comenzi!inner(stare, metoda)");
  assert.equal(await iduri(cuComanda().eq("comenzi.metoda", "card")), "p1 p2");
  assert.equal(await iduri(cuComanda().neq("comenzi.stare", "anulata")), "p1", "NULL <> 'anulata' nu e adevarat");
  assert.equal(await iduri(cuComanda().not("comenzi.stare", "in", "(anulata,inchisa)")), "p1", "NULL NOT IN (...) nu e adevarat");
  assert.equal(await iduri(cuComanda().in("comenzi.stare", ["noua", "anulata"])), "p1 p2");
  assert.equal(await iduri(cuComanda().is("comenzi.stare", null)), "p3");
  assert.equal(await iduri(cuComanda().not("comenzi.stare", "is", null)), "p1 p2");
  assert.equal(await iduri(cuComanda().gte("comenzi.metoda", "d")), "p3");
  /* Filtrele pe cele doua tabele se leaga cu `si`. */
  assert.equal(await iduri(cuComanda().eq("comenzi.metoda", "card").gt("suma", 10)), "p2");
  /* Numaratoarea priveste randurile ramase dupa legatura. */
  assert.equal((await b.from("plati").select("id, comenzi!inner(stare)", { count: "exact", head: true })).count, 3);

  /* Cu alias, legatura stransa tot scoate randul fara pereche, iar rezultatul poarta aliasul. */
  assert.deepEqual((await b.from("plati").select("id, c:comenzi!inner(stare)").lte("suma", 10)).data, [{ id: "p1", c: { stare: "noua" } }]);
});

test("⚠ un filtru pe tabelul legat fara `!inner`, pe o scriere ori spre o legatura nedeclarata strica proba zgomotos", async () => {
  const b = new BazaInMemorie()
    .tabel("comenzi", { implicite: () => ({ stare: null }) })
    .tabel("plati", { implicite: () => ({ comanda_id: null, suma: 0 }), legaturi: { comenzi: "comanda_id" } });
  await b.from("comenzi").insert({ id: "c1", stare: "noua" });
  await b.from("plati").insert({ id: "p1", comanda_id: "c1", suma: 10 });
  const cere = /filtrul pe „comenzi\.…” cere „comenzi!inner\(\.\.\.\)” in select/;

  /* PostgREST, fara `!inner`, ar goli legatura in loc sa scoata randul: baza de proba nu ghiceste, cade. */
  await assert.rejects(async () => { await b.from("plati").select("id, comenzi(stare)").eq("comenzi.stare", "noua"); }, cere);
  await assert.rejects(async () => { await b.from("plati").select("id").eq("comenzi.stare", "noua"); }, cere);
  /* Cu alias, PostgREST cere aliasul in filtru: forma aceea nu e stiuta aici. */
  await assert.rejects(async () => { await b.from("plati").select("id, c:comenzi!inner(stare)").eq("comenzi.stare", "noua"); }, cere);
  /* O scriere nu se filtreaza dupa alt tabel. */
  await assert.rejects(async () => { await b.from("plati").update({ suma: 1 }).eq("comenzi.stare", "noua"); }, cere);
  await assert.rejects(async () => { await b.from("plati").update({ suma: 1 }).eq("comenzi.stare", "noua").select("id, comenzi!inner(stare)"); }, cere);
  await assert.rejects(async () => { await b.from("plati").delete().eq("comenzi.stare", "noua"); }, cere);
  assert.deepEqual(b.randuri("plati"), [{ comanda_id: "c1", suma: 10, id: "p1" }], "o interogare refuzata a scris totusi");
  assert.deepEqual(b.jurnal.map((j) => `${j.tabel}:${j.operatie}`), ["comenzi:insert", "plati:insert"], "o interogare refuzata a ajuns in jurnal");

  /* Legatura nedeclarata cade de la `select`, chiar si pe un tabel gol. */
  assert.throws(() => b.from("comenzi").select("id, plati!inner(suma)"), /„comenzi” nu are o legatura declarata spre „plati”/);
  /* O coloana care nu exista in tabelul legat cade si ea. */
  await assert.rejects(async () => { await b.from("plati").select("id, comenzi!inner(stare)").eq("comenzi.nu_exista", 1); }, /coloana „nu_exista” nu exista in „comenzi”/);
});
