import { withIdAndBody } from "@/lib/comms-photos-route";
import { tagStudents } from "@/lib/comms-photos-service";

// PUT /api/comms-photos/:id/students — the students tagged in an event photo.
export const PUT = withIdAndBody(tagStudents);
