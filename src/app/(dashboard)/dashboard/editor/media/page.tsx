import { redirect } from "next/navigation";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { createClient } from "@/lib/supabase/server";
import { magazinulCurent } from "@/lib/acces/magazin-curent";
import { MediaLibraryClient } from "@/components/editor/MediaLibraryClient";

export const metadata = { title: "Biblioteca Media" };

export default async function MediaLibraryPage() {
  const user = await getCachedUser();
  if (!user) redirect("/login");
  /* Biblioteca e a magazinului in care lucreaza omul; pagina i-l da componentei, care il trimite la fiecare fapta. */
  const { data: magazin } = await magazinulCurent(await createClient(), user.id, "media.vede");
  if (!magazin) redirect("/onboarding/details");
  return <MediaLibraryClient businessId={magazin.id} />;
}
