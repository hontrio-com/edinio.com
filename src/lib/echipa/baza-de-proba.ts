import { bazaAbonamente, contNou, magazinNou } from "@/lib/abonament/baza-de-proba";
import type { BazaInMemorie, Rand } from "@/lib/probe/baza-in-memorie";
import { ROLURI_DE_SISTEM } from "@/lib/acces/permisiuni";
import type { Calitate } from "@/lib/acces/cerinte";
import type { CititorDeAdrese } from "./date";

/*
 * Baza de proba a ECHIPEI: tabelele din migratia rolurilor (docs/magazine-si-roluri/migratii/2027-02-17-roluri-in-baza.sql),
 * in memorie, cu regulile lor care conteaza pentru faptele echipei.
 *
 * ⚠ Regulile de aici sunt COPII ale celor din baza: o singura invitatie deschisa pe adresa intr-un magazin, amprenta
 * unica a jetonului, numele unic al unui rol propriu intr-un magazin, un om o singura data intr-o echipa. Cele
 * adevarate se probeaza pe baza (`scripts/tests/proba-roluri.sql`, `scripts/tests/proba-echipa.sql`).
 *
 * Identificatorii sunt in forma de UUID: faptele echipei resping tot ce nu arata a identificator, inainte de a
 * intreba baza.
 */

export const idCont = (n: number): string => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;
const idRol = (n: number): string => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
const idInvitatie = (n: number): string => `33333333-3333-4333-8333-${String(n).padStart(12, "0")}`;

export function bazaEchipei(): BazaInMemorie {
  const baza = bazaAbonamente();

  baza.tabel("roluri_magazin", {
    implicite: (b) => ({ id: idRol(b.numar()), business_id: null, cheie: null, nume: "", descriere: "", permisiuni: [] }),
    /* Indexul din baza e pe `lower(btrim(nume))`: aici il tine o coloana socotita la scriere. */
    inainteDeScriere: (nou) => { nou.nume_cheie = String(nou.nume ?? "").trim().toLowerCase(); },
    unice: [
      { nume: "roluri_magazin_cheie_key", coloane: ["cheie"], unde: (r) => r.business_id === null },
      { nume: "roluri_magazin_nume_key", coloane: ["business_id", "nume_cheie"], unde: (r) => r.business_id !== null },
    ],
  });

  baza.tabel("membri_magazin", {
    implicite: (b) => ({ stare: "activ", invitat_de: null, created_at: b.clipa() }),
    unice: [{ nume: "membri_magazin_pkey", coloane: ["business_id", "user_id"] }],
    legaturi: { roluri_magazin: "rol_id" },
  });

  baza.tabel("invitatii_magazin", {
    implicite: (b) => ({
      id: idInvitatie(b.numar()), invitat_de: null, acceptata_la: null, acceptata_de: null, revocata_la: null, created_at: b.clipa(),
    }),
    unice: [
      { nume: "invitatii_magazin_jeton_key", coloane: ["amprenta_jeton"] },
      {
        nume: "invitatii_magazin_deschisa_key",
        coloane: ["business_id", "email"],
        unde: (r) => r.acceptata_la === null && r.revocata_la === null,
      },
    ],
    verifica: (r) => (r.email === String(r.email ?? "").trim().toLowerCase() && r.email !== "" ? null : "invitatii_magazin_email_curat"),
  });

  baza.tabel("stare_membru", {
    implicite: () => ({ folosit_la: null, comenzi_vazute_la: null, notificari_vazute_la: null }),
    unice: [{ nume: "stare_membru_pkey", coloane: ["user_id", "business_id"] }],
  });

  baza.tabel("jurnal_magazin", { implicite: (b) => ({ id: b.numar(), created_at: b.clipa() }) });

  return baza;
}

export interface Scena {
  baza: BazaInMemorie;
  magazin: string;
  altMagazin: string;
  proprietar: string;
  /** Identificatorul fiecarui rol de sistem, dupa cheie (`administrator`, `manager`, ...). */
  rol: Record<string, string>;
  /** Un rol propriu al magazinului, cu voie la echipa si putine alte drepturi. */
  rolSefDeEchipa: string;
  /** Un rol propriu al ALTUI magazin. */
  rolStrain: string;
  /** Oamenii din echipa, dupa cheia rolului lor de sistem; `sef` are rolul propriu. */
  om: Record<string, string>;
  adrese: CititorDeAdrese;
  adresa: (contId: string) => string;
}

export const PERMISIUNI_SEF_DE_ECHIPA = ["panou.vede", "comenzi.vede", "echipa.vede", "echipa.administreaza"];

/**
 * Un magazin cu proprietar, cu cate un om pe fiecare rol de sistem si cu un „sef de echipa” pe un rol propriu, plus
 * un al doilea magazin (al altcuiva) cu un rol propriu al lui.
 */
export async function scenaEchipei(): Promise<Scena> {
  const baza = bazaEchipei();
  const proprietar = await contNou(baza, idCont(1), { full_name: "Ana Proprietar" });
  const altProprietar = await contNou(baza, idCont(2), { full_name: "Bogdan Vecin" });
  const magazin = await magazinNou(baza, proprietar, { store_name: "Casa Probei", business_name: "CASA PROBEI SRL" });
  const altMagazin = await magazinNou(baza, altProprietar, { store_name: "Vecinul", business_name: "VECINUL SRL" });

  const adrese = new Map<string, string>([[proprietar, "ana@proba.test"], [altProprietar, "bogdan@proba.test"]]);
  const rol: Record<string, string> = {};
  const om: Record<string, string> = {};
  let n = 10;
  for (const r of ROLURI_DE_SISTEM) {
    const { data } = await baza.from("roluri_magazin")
      .insert({ cheie: r.cheie, nume: r.nume, descriere: r.descriere, permisiuni: [...r.permisiuni] }).select("id").single();
    rol[r.cheie] = (data as { id: string }).id;
    const cont = await contNou(baza, idCont(n++), { full_name: `Om ${r.nume}` });
    await baza.from("membri_magazin").insert({ business_id: magazin, user_id: cont, rol_id: rol[r.cheie] });
    om[r.cheie] = cont;
    adrese.set(cont, `${r.cheie}@proba.test`);
  }

  const propriu = async (magazinId: string, nume: string, permisiuni: string[]): Promise<string> => {
    const { data } = await baza.from("roluri_magazin").insert({ business_id: magazinId, nume, permisiuni }).select("id").single();
    return (data as { id: string }).id;
  };
  const rolSefDeEchipa = await propriu(magazin, "Șef de echipă", PERMISIUNI_SEF_DE_ECHIPA);
  const rolStrain = await propriu(altMagazin, "Rolul vecinului", ["panou.vede"]);
  om.sef = await contNou(baza, idCont(n++), { full_name: "Om Șef" });
  await baza.from("membri_magazin").insert({ business_id: magazin, user_id: om.sef, rol_id: rolSefDeEchipa });
  adrese.set(om.sef, "sef@proba.test");

  return {
    baza, magazin, altMagazin, proprietar, rol, rolSefDeEchipa, rolStrain, om,
    adrese: async (ids) => new Map(ids.filter((id) => adrese.has(id)).map((id) => [id, adrese.get(id) as string])),
    adresa: (contId) => adrese.get(contId) ?? "",
  };
}

/** Calitatea unui om din scena, asa cum ar afla-o poarta: proprietar, sau membru cu rolul si permisiunile lui de acum. */
export function calitateaDinScena(s: Scena, contId: string): Calitate {
  if (contId === s.proprietar) return { fel: "proprietar" };
  const rand = s.baza.randuri("membri_magazin").find((m) => m.business_id === s.magazin && m.user_id === contId) as Rand | undefined;
  if (!rand) throw new Error(`omul ${contId} nu e in echipa scenei`);
  const rolul = s.baza.randuri("roluri_magazin").find((r) => r.id === rand.rol_id) as Rand;
  return {
    fel: "membru",
    rol: { id: String(rolul.id), cheie: (rolul.cheie as string | null) ?? null, nume: String(rolul.nume) },
    permisiuni: rolul.permisiuni as string[],
  };
}
