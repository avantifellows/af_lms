import { notFound, redirect } from "next/navigation";
import { getServerSession } from "next-auth";

import { authOptions } from "@/lib/auth";
import { isCommsRole } from "@/lib/constants";
import { reachablePlaces, resolveCommsPhotosAccess } from "@/lib/comms-photos-access";
import { getCommsPhotosPermission } from "@/lib/permissions";
import PhotosShell from "@/components/comms-photos/PhotosShell";
import CommsPhotosPanel from "@/components/comms-photos/CommsPhotosPanel";

// One School's or centre's photos (lms-photos): /photos/school/:id, /photos/centre/:id.
export default async function PlacePhotosPage({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) redirect("/");
  const { kind, id } = await params;
  if (kind !== "school" && kind !== "centre") notFound();
  const access = await resolveCommsPhotosAccess(session, { place: { kind, id: Number(id) } });
  if (!access.ok) notFound();
  const showHome = !isCommsRole((await getCommsPhotosPermission(email))?.role);
  // /photos sends a user with one place straight back here, so no back arrow then.
  const back = access.reach.all || (await reachablePlaces(access.reach)).length > 1;
  return (
    <PhotosShell
      title={access.place.name}
      subtitle={kind === "centre" ? "Centre photos" : "School photos"}
      email={email}
      showHome={showHome}
      back={back}
    >
      <CommsPhotosPanel place={{ kind, id: access.place.id }} />
    </PhotosShell>
  );
}
