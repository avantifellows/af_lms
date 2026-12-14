import { withId } from "@/lib/comms-photos-route";
import { removePhoto } from "@/lib/comms-photos-service";

// DELETE /api/comms-photos/:id — soft-delete; files move to photos/deleted/.
export const DELETE = withId(removePhoto);
