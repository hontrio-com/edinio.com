"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import type { OptinMonster as OptinMonsterIntreg } from "./OptinMonster";

/*
 * OptinMonster, adus la cerere.
 *
 * ⚠ DE CE EXISTA. Layoutul vitrinei e o componenta de server, iar ce importa el drept componenta de client
 * ajunge in ACELASI pachet de JavaScript, descarcat de fiecare magazin, cu sau fara OptinMonster (masurat la
 * butonul de contact, 22.11.2026). `next/dynamic` chemat dintr-o componenta de client desparte codul: layoutul
 * importa doar invelisul asta, iar pornirea scriptului sta in bucata ei, ceruta numai de magazinele care au
 * OptinMonster si numai dupa acordul vizitatorului (invelisul sta sub `ConsentGate`).
 *
 * `ssr: false`: componenta nu deseneaza nimic si nu are ce face pe server.
 */
const OptinMonster = dynamic(() => import("./OptinMonster").then((m) => m.OptinMonster), { ssr: false });

export function OptinMonsterLaCerere(props: ComponentProps<typeof OptinMonsterIntreg>) {
  return <OptinMonster {...props} />;
}
