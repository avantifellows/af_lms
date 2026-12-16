import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";

import { authOptions } from "@/lib/auth";
import { isCommsRole } from "@/lib/constants";
import { photoPlaces } from "@/lib/comms-photos-service";
import PhotosShell, { PhotosNotice } from "@/components/comms-photos/PhotosShell";
import PlacePicker from "@/components/comms-photos/PlacePicker";
import { getCommsPhotosPermission } from "@/lib/permissions";

// Centre photos home (lms-photos): pick a School or centre. The comms role lands here.
export default async function PhotosHomePage() {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) redirect("/");

  const showHome = !isCommsRole((await getCommsPhotosPermission(email))?.role);
  const result = await photoPlaces(session);
  if (result.status !== 200) {
    return (
      <PhotosShell title="Comms Photos" email={email} showHome={showHome}>
        <PhotosNotice>Your account ({email}) does not have access to centre photos. Please contact an administrator.</PhotosNotice>
      </PhotosShell>
    );
  }
  const { places } = result.body as { places: { kind: "school" | "centre"; id: number; name: string }[] };
  if (places.length === 1) redirect(`/photos/${places[0].kind}/${places[0].id}`);

  return (
    <PhotosShell title="Comms Photos" subtitle="Student portraits and centre event photos." email={email} showHome={showHome}>
      {places.length === 0 ? (
        <PhotosNotice>
          Photos are reached through a centre seat. You have none yet. <Link href="/dashboard">Back to the dashboard</Link>
        </PhotosNotice>
      ) : (
        <PlacePicker places={places} />
      )}
    </PhotosShell>
  );
}
