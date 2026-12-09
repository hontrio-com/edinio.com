import { raspunsPictogramaMagazin } from "@/lib/storefront/pictograma-magazin";

/**
 * `/apple-touch-icon-precomposed.png` pe domeniul propriu al magazinului (proxy-ul il rescrie aici, vezi `PICTOGRAME_DIN_OFICIU`):
 * trimite la pictograma MAGAZINULUI, iar fara ea raspunde 404. Niciodata pictograma Edinio din `public/`.
 * Vezi `lib/storefront/pictograma-magazin.ts`.
 */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return raspunsPictogramaMagazin(slug);
}
