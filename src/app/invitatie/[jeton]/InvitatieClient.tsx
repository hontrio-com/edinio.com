"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, EyeOff, Loader2, LogOut, MailCheck, ShieldAlert, Users } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";
import { acceptaInvitatiaMea, inregistreazaInvitatul } from "@/lib/actions/invitatie.actions";
import { alegeMagazinul } from "@/lib/actions/magazin-curent.actions";
import { anuntaMagazinulAles, deschidePanoulDeLaCapat } from "@/components/dashboard/canal-magazin";

/*
 * Ecranul unei invitatii in echipa (etapa E8 din docs/magazine-si-roluri/PLAN.md). Pagina de server
 * (`page.tsx`) hotaraste STAREA; aici e doar ce vede si ce apasa omul in fiecare stare.
 */

interface Comune {
  jeton: string;
  magazin: string;
  rol: string;
  invitatDe: string;
  /** Adresa la care a fost trimisa invitatia. */
  email: string;
}

export type StareaPaginii =
  | { fel: "inchisa"; motiv: "negasita" | "expirata" | "revocata" | "folosita" }
  /** Invitatia a fost folosita chiar de omul logat: il ducem in magazin. */
  | { fel: "a-mea"; magazin: string; magazinId: string }
  | ({ fel: "nelogat" } & Comune)
  | ({ fel: "de-acceptat" } & Comune)
  | ({ fel: "alt-cont"; contulMeu: string } & Comune);

const INCHISA: Record<Extract<StareaPaginii, { fel: "inchisa" }>["motiv"], { titlu: string; text: string }> = {
  negasita: { titlu: "Invitația nu este valabilă", text: "Legătura nu duce la nicio invitație. Cere una nouă celui care te-a invitat." },
  expirata: { titlu: "Invitația a expirat", text: "O invitație e valabilă 7 zile. Cere una nouă celui care te-a invitat." },
  revocata: { titlu: "Invitația a fost retrasă", text: "Cel care te-a invitat a retras invitația. Dacă e o greșeală, cere-i una nouă." },
  folosita: { titlu: "Invitația a fost deja folosită", text: "O invitație se folosește o singură dată. Dacă ai acceptat-o tu, intră în cont și deschide panoul." },
};

/** Intra in magazinul in care a fost primit omul si deschide panoul de la capat. */
async function intraInMagazin(magazinId: string): Promise<void> {
  const ales = await alegeMagazinul(magazinId);
  if ("ok" in ales) anuntaMagazinulAles(ales.magazin);
  deschidePanoulDeLaCapat();
}

function Cadru({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">{children}</div>;
}

function Antet({ magazin, rol, invitatDe }: Pick<Comune, "magazin" | "rol" | "invitatDe">) {
  return (
    <div className="text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Users className="h-6 w-6" aria-hidden />
      </span>
      <h1 className="mt-4 text-xl font-bold tracking-tight text-foreground sm:text-2xl">
        Ai fost invitat în echipa magazinului {magazin}
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {invitatDe ? `${invitatDe} te-a invitat` : "Ai fost invitat"} să lucrezi în acest magazin, pe Edinio.
      </p>
      <p className="mt-4 inline-flex min-h-9 items-center rounded-full bg-muted px-4 text-sm font-medium text-foreground">
        Rolul tău: {rol}
      </p>
    </div>
  );
}

function Eroare({ text }: { text: string | null }) {
  if (!text) return null;
  return <p role="alert" className="mt-3 text-sm text-destructive">{text}</p>;
}

export function InvitatieClient({ stare }: { stare: StareaPaginii }) {
  if (stare.fel === "inchisa") {
    const { titlu, text } = INCHISA[stare.motiv];
    return (
      <Cadru>
        <div className="text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <ShieldAlert className="h-6 w-6" aria-hidden />
          </span>
          <h1 className="mt-4 text-xl font-bold tracking-tight text-foreground">{titlu}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{text}</p>
          <Link href="/dashboard" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "mt-6 min-h-11 w-full")}>
            Mergi în panou
          </Link>
        </div>
      </Cadru>
    );
  }
  if (stare.fel === "a-mea") return <InvitatiaMea magazin={stare.magazin} magazinId={stare.magazinId} />;
  if (stare.fel === "de-acceptat") return <DeAcceptat {...stare} />;
  if (stare.fel === "alt-cont") return <AltCont {...stare} />;
  return <Nelogat {...stare} />;
}

function InvitatiaMea({ magazin, magazinId }: { magazin: string; magazinId: string }) {
  const [lucreaza, setLucreaza] = useState(false);
  return (
    <Cadru>
      <div className="text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <MailCheck className="h-6 w-6" aria-hidden />
        </span>
        <h1 className="mt-4 text-xl font-bold tracking-tight text-foreground">Faci deja parte din echipa magazinului {magazin}</h1>
        <p className="mt-2 text-sm text-muted-foreground">Ai acceptat invitația. Poți deschide panoul magazinului.</p>
        <Button size="lg" className="mt-6 min-h-11 w-full" disabled={lucreaza} onClick={() => { setLucreaza(true); void intraInMagazin(magazinId); }}>
          {lucreaza && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          Deschide panoul
        </Button>
      </div>
    </Cadru>
  );
}

function DeAcceptat({ jeton, magazin, rol, invitatDe, email }: Comune) {
  const [lucreaza, setLucreaza] = useState(false);
  const [eroare, setEroare] = useState<string | null>(null);

  async function accepta() {
    setLucreaza(true);
    setEroare(null);
    const raspuns = await acceptaInvitatiaMea(jeton);
    if ("error" in raspuns) { setEroare(raspuns.error); setLucreaza(false); return; }
    await intraInMagazin(raspuns.magazin);
  }

  return (
    <Cadru>
      <Antet magazin={magazin} rol={rol} invitatDe={invitatDe} />
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Ești în contul <span className="font-medium text-foreground break-all">{email}</span>.
      </p>
      <Button size="lg" className="mt-4 min-h-11 w-full" disabled={lucreaza} onClick={accepta}>
        {lucreaza && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        Acceptă invitația
      </Button>
      <Eroare text={eroare} />
      <p className="mt-4 text-center text-xs text-muted-foreground">
        După ce accepți, vezi în panoul magazinului ce ține de rolul tău. Poți pleca oricând din echipă, din Setări.
      </p>
    </Cadru>
  );
}

function AltCont({ magazin, rol, invitatDe, email, contulMeu }: Comune & { contulMeu: string }) {
  return (
    <Cadru>
      <Antet magazin={magazin} rol={rol} invitatDe={invitatDe} />
      <div className="mt-6 rounded-xl bg-muted p-4 text-sm text-foreground">
        <p>
          Invitația a fost trimisă pe adresa <span className="font-medium break-all">{email}</span>, iar tu ești în contul{" "}
          <span className="font-medium break-all">{contulMeu}</span>.
        </p>
        <p className="mt-2 text-muted-foreground">Ieși din cont și intră cu adresa la care ai primit invitația. Te aducem înapoi aici.</p>
      </div>
      <form action="/api/auth/iesire" method="post" className="mt-4">
        <Button type="submit" variant="outline" size="lg" className="min-h-11 w-full">
          <LogOut className="h-4 w-4" aria-hidden />
          Ieși din cont
        </Button>
      </form>
    </Cadru>
  );
}

const REGULI_PAROLA: { text: string; trece: (p: string) => boolean }[] = [
  { text: "Minim 8 caractere", trece: (p) => p.length >= 8 },
  { text: "O literă mare", trece: (p) => /[A-Z]/.test(p) },
  { text: "Un număr", trece: (p) => /[0-9]/.test(p) },
];

function Nelogat({ jeton, magazin, rol, invitatDe, email }: Comune) {
  const [nume, setNume] = useState("");
  const [parola, setParola] = useState("");
  const [arata, setArata] = useState(false);
  const [acord, setAcord] = useState(false);
  const [lucreaza, setLucreaza] = useState(false);
  const [eroare, setEroare] = useState<string | null>(null);

  const parolaBuna = REGULI_PAROLA.every((r) => r.trece(parola));
  const gata = nume.trim().length >= 2 && parolaBuna && acord;

  async function trimite(e: React.FormEvent) {
    e.preventDefault();
    if (!gata || lucreaza) return;
    setLucreaza(true);
    setEroare(null);
    const raspuns = await inregistreazaInvitatul(jeton, { nume, parola });
    if ("error" in raspuns) { setEroare(raspuns.error); setLucreaza(false); return; }
    await intraInMagazin(raspuns.magazin);
  }

  return (
    <Cadru>
      <Antet magazin={magazin} rol={rol} invitatDe={invitatDe} />

      <div className="mt-6 rounded-xl bg-muted p-4">
        <p className="text-sm font-medium text-foreground">Ai deja un cont Edinio?</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Intră în contul cu adresa <span className="font-medium text-foreground break-all">{email}</span>. Te aducem înapoi la invitație.
        </p>
        <Link href="/login" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "mt-3 min-h-11 w-full bg-card")}>
          Intră în cont
        </Link>
      </div>

      <form onSubmit={trimite} className="mt-6 space-y-4" noValidate>
        <div>
          <p className="text-sm font-medium text-foreground">Nu ai cont? Fă-ți unul acum</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Contul se face pe adresa <span className="font-medium text-foreground break-all">{email}</span>, la care ai primit invitația.
          </p>
        </div>

        <div>
          <label htmlFor="invitatie-nume" className="mb-1.5 block text-sm font-medium text-foreground">Numele tău</label>
          <Input
            id="invitatie-nume"
            value={nume}
            onChange={(e) => setNume(e.target.value)}
            autoComplete="name"
            maxLength={80}
            placeholder="Prenume și nume"
            className="h-11"
          />
        </div>

        <div>
          <label htmlFor="invitatie-parola" className="mb-1.5 block text-sm font-medium text-foreground">Parola</label>
          <div className="relative">
            <Input
              id="invitatie-parola"
              type={arata ? "text" : "password"}
              value={parola}
              onChange={(e) => setParola(e.target.value)}
              autoComplete="new-password"
              maxLength={200}
              placeholder="Alege o parolă sigură"
              className="h-11 pr-12"
            />
            <button
              type="button"
              onClick={() => setArata((v) => !v)}
              aria-label={arata ? "Ascunde parola" : "Arată parola"}
              className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-muted-foreground hover:text-foreground"
            >
              {arata ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
            </button>
          </div>
          {parola !== "" && (
            <ul className="mt-2 space-y-1">
              {REGULI_PAROLA.map((r) => (
                <li key={r.text} className={cn("text-xs", r.trece(parola) ? "text-primary" : "text-muted-foreground")}>
                  {r.trece(parola) ? "✓" : "○"} {r.text}
                </li>
              ))}
            </ul>
          )}
        </div>

        <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-sm text-muted-foreground">
          <input
            type="checkbox"
            checked={acord}
            onChange={(e) => setAcord(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-border accent-primary"
          />
          <span>
            Sunt de acord cu{" "}
            <Link href="/termeni" target="_blank" className="text-primary hover:underline">Termenii și condițiile</Link>{" "}
            și cu{" "}
            <Link href="/confidentialitate" target="_blank" className="text-primary hover:underline">Politica de confidențialitate</Link>
          </span>
        </label>

        <Button type="submit" size="lg" className="min-h-11 w-full" disabled={!gata || lucreaza}>
          {lucreaza && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          Creează contul și acceptă invitația
        </Button>
        <Eroare text={eroare} />
      </form>
    </Cadru>
  );
}
