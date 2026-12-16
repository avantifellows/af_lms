import { respond } from "@/lib/comms-photos-route";
import { studentPortraits } from "@/lib/comms-photos-service";

// GET /api/comms-photos/places/:kind/:id/students/:studentId — the student's
// portraits filed on this page, with short-lived links.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ kind: string; id: string; studentId: string }> },
) {
  const { kind, id, studentId } = await params;
  return respond((session) => studentPortraits(session, kind, id, studentId));
}
