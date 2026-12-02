/*
  Scheletul paginii de Produse, cat se afla magazinul si planul lui. Aceleasi locuri ca pagina
  adevarata (antet, file, rand de filtre, lista), ca nimic sa nu sara cand vin datele. Pana pe
  02.12.2026 desena o grila de carduri mari, forma pe care pagina n-o mai avea de mult.
*/
export default function Loading() {
  return (
    <div className="animate-pulse p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <div className="h-6 w-24 rounded-lg bg-muted" />
          <div className="h-4 w-56 rounded-lg bg-muted" />
        </div>
        <div className="h-10 w-full rounded-lg bg-muted sm:w-80 lg:h-9" />
      </div>
      <div className="mt-5 flex gap-6 border-b border-border pb-2.5">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-5 w-20 rounded bg-muted" />
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <div className="h-10 w-full rounded-lg bg-muted sm:w-80 lg:h-9" />
        <div className="h-10 w-28 rounded-lg bg-muted lg:h-9" />
        <div className="h-10 w-28 rounded-lg bg-muted lg:h-9" />
      </div>
      <div className="mt-3 h-[560px] rounded-xl bg-muted" />
    </div>
  );
}
