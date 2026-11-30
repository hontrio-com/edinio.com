/*
 * CE TRIMITE PAGINA UNUI UTILIZATOR DIN ADMIN cand se apasa „Salveaza modificarile” (etapa E5 din
 * docs/magazine-si-roluri/PLAN.md).
 *
 * Pagina are doua campuri, planul si rolul, si un singur buton. Planul aratat e cel mai bun dintre abonamentele
 * magazinelor omului, iar ruta (`api/admin/users/[id]/plan`) scrie planul primit pe TOATE magazinele lui.
 *
 * ⚠ Cat timp un cont avea un singur magazin, a retrimite planul neschimbat nu strica nimic. Cu mai multe magazine pe
 * planuri diferite (unul Ultra, unul Basic), planul retrimis la o simpla schimbare de ROL le-ar fi ridicat pe toate la
 * cel mai bun, pe tacute si fara plata. De aceea pleaca numai ce s-a schimbat cu adevarat.
 */

export interface StareCont {
  plan: string;
  role: string;
}

/** Campurile schimbate fata de ce era pe pagina; gol cand nu s-a schimbat nimic. */
export function schimbariDeCont(inainte: StareCont, acum: StareCont): { plan?: string; role?: string } {
  return {
    ...(acum.plan !== inainte.plan ? { plan: acum.plan } : {}),
    ...(acum.role !== inainte.role ? { role: acum.role } : {}),
  };
}
