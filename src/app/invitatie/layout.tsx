import "../globals.css";
import type { Metadata } from "next";
import { fontAplicatie } from "../fonturi";

/*
 * Invelisul paginii unei invitatii in echipa (etapa E8 din docs/magazine-si-roluri/PLAN.md).
 *
 * ⚠ AICI NU SE PUNE NICIUN SCRIPT STRAIN (masurare, pixeli, banner): adresa paginii poarta jetonul invitatiei, iar un
 * script tert incarcat aici l-ar vedea. De aceea pagina nu sta in grupul `(auth)`, care isi incarca masurarea.
 * `referrer: "no-referrer"`: adresa cu jetonul nu pleaca mai departe nici la apasarea unei legaturi.
 */
export const metadata: Metadata = {
  title: "Invitație în echipă",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function InvitatieLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${fontAplicatie.variable} zona-aplicatie min-h-screen bg-background`}>{children}</div>;
}
