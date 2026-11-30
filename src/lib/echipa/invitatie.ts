import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { numeleMagazinului } from "@/lib/magazine-multiple/lista";
import { amprentaJetonului, eJeton } from "./jeton";

/*
 * CITIREA SI ACCEPTAREA UNEI INVITATII (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 5.6).
 *
 * Omul vine cu jetonul din e-mail. Din jeton se face amprenta, iar invitatia se cauta dupa ea, cu cheia de serviciu
 * (tabelul nu se citeste din browser fara `echipa.vede`, iar cel invitat nu e inca in echipa).
 *
 * Acceptarea o face baza, intr-o singura tranzactie (`accepta_invitatia_in_echipa`, din migratia etapei): verifica
 * invitatia, face omul membru si o marcheaza folosita. Aici se pregateste chemarea si se citeste raspunsul.
 */

type ClientBaza = SupabaseClient<Database>;

export type StareInvitatie = "deschisa" | "expirata" | "revocata" | "folosita";

export interface InvitatieCitita {
  stare: StareInvitatie;
  /** Adresa la care a fost trimisa: doar contul cu adresa asta o poate accepta. */
  email: string;
  magazinId: string;
  magazin: string;
  rol: string;
  /** Numele celui care a invitat; gol daca nu se mai stie. */
  invitatDe: string;
  /** Contul care a folosit-o, daca a fost folosita. */
  acceptataDe: string | null;
}

/** Invitatia cu jetonul dat, sau `null` daca jetonul nu e al niciunei invitatii (ori nu arata a jeton). */
export async function citesteInvitatia(admin: ClientBaza, jeton: unknown, acum: Date = new Date()): Promise<InvitatieCitita | null> {
  if (!eJeton(jeton)) return null;
  const { data: i } = await admin
    .from("invitatii_magazin")
    .select("email, business_id, rol_id, invitat_de, expira_la, acceptata_la, acceptata_de, revocata_la")
    .eq("amprenta_jeton", amprentaJetonului(jeton))
    .maybeSingle();
  if (!i) return null;

  const [{ data: magazin }, { data: rol }, { data: invitator }] = await Promise.all([
    admin.from("businesses").select("store_name, business_name").eq("id", i.business_id).maybeSingle(),
    admin.from("roluri_magazin").select("nume").eq("id", i.rol_id).maybeSingle(),
    i.invitat_de
      ? admin.from("users_profile").select("full_name").eq("id", i.invitat_de).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (!magazin || !rol) return null;

  const stare: StareInvitatie = i.revocata_la
    ? "revocata"
    : i.acceptata_la
      ? "folosita"
      : new Date(i.expira_la).getTime() <= acum.getTime()
        ? "expirata"
        : "deschisa";
  return {
    stare,
    email: i.email,
    magazinId: i.business_id,
    magazin: numeleMagazinului(magazin),
    rol: rol.nume,
    invitatDe: (invitator?.full_name ?? "").trim(),
    acceptataDe: i.acceptata_de,
  };
}

/** Ce a raspuns baza la acceptare. `eroare` = baza n-a raspuns sau a raspuns altceva decat se astepta. */
export type RezultatAcceptare =
  | { stare: "acceptata" | "deja_membru"; magazinId: string }
  | { stare: "negasita" | "revocata" | "folosita" | "expirata" | "alta_adresa" | "proprietar" | "eroare" };

const REFUZURI = new Set(["negasita", "revocata", "folosita", "expirata", "alta_adresa", "proprietar"]);

/**
 * Accepta invitatia pentru contul dat. `cont.email` e adresa CONTULUI, citita de server din sesiune: baza o compara
 * cu adresa la care a fost trimisa invitatia.
 */
export async function acceptaInvitatia(
  admin: ClientBaza,
  jeton: unknown,
  cont: { id: string; email: string | null | undefined },
): Promise<RezultatAcceptare> {
  if (!eJeton(jeton)) return { stare: "negasita" };
  if (!cont.email) return { stare: "alta_adresa" };
  const { data, error } = await admin.rpc("accepta_invitatia_in_echipa", {
    p_amprenta: amprentaJetonului(jeton),
    p_cont: cont.id,
    p_email: cont.email,
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) return { stare: "eroare" };
  const raspuns = data as { stare?: unknown; magazin?: unknown };
  if ((raspuns.stare === "acceptata" || raspuns.stare === "deja_membru") && typeof raspuns.magazin === "string") {
    return { stare: raspuns.stare, magazinId: raspuns.magazin };
  }
  if (typeof raspuns.stare === "string" && REFUZURI.has(raspuns.stare)) {
    return { stare: raspuns.stare as "negasita" | "revocata" | "folosita" | "expirata" | "alta_adresa" | "proprietar" };
  }
  return { stare: "eroare" };
}

/** Ce i se spune omului cand invitatia nu se poate accepta. */
export function mesajulRefuzului(stare: Exclude<RezultatAcceptare["stare"], "acceptata" | "deja_membru">): string {
  switch (stare) {
    case "revocata": return "Invitația a fost retrasă. Cere una nouă celui care te-a invitat.";
    case "folosita": return "Invitația a fost deja folosită.";
    case "expirata": return "Invitația a expirat. Cere una nouă celui care te-a invitat.";
    case "alta_adresa": return "Invitația a fost trimisă pe altă adresă de e-mail. Intră în contul cu adresa la care ai primit-o.";
    case "proprietar": return "Ești proprietarul acestui magazin: ai deja acces la tot.";
    case "negasita": return "Invitația nu mai este valabilă. Cere una nouă celui care te-a invitat.";
    default: return "Nu am putut accepta invitația. Încearcă din nou.";
  }
}
