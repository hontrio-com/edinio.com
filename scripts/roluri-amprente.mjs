#!/usr/bin/env node
/*
  AMPRENTELE ROLURILOR: baza spune ce spune codul? (etapa E6 din docs/magazine-si-roluri/PLAN.md)

  Dupa ce bucata generata a migratiei rolurilor e rulata pe o baza, intrebarea e daca a ajuns acolo intreaga: toate
  rolurile de sistem, toate regulile pentru membri, toata harta coloanelor din setari. Scriptul tipareste patru
  amprente socotite din COD si interogarea care le socoteste pe aceleasi din BAZA. Se ruleaza interogarea si se
  compara: patru potriviri = baza e la zi cu sursa.

      npm run roluri-amprente

  Fara acces la baza: scriptul doar tipareste. Interogarea se ruleaza de cine are baza la indemana. Socoteala sta in
  `src/lib/acces/roluri-amprente.ts`, iar proba `permisiuni.test.ts` tine minte amprentele bazei pe care s-a aplicat.
*/
const { INTEROGARE_AMPRENTE, amprenteRoluri } = await import("../src/lib/acces/roluri-amprente.ts");

console.log(JSON.stringify(amprenteRoluri(), null, 2));
console.log("\n-- Interogarea care socoteste aceleasi amprente din baza:\n");
console.log(INTEROGARE_AMPRENTE);
