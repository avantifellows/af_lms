import { respond } from "@/lib/comms-photos-route";
import { placeOverview } from "@/lib/comms-photos-service";

// GET /api/comms-photos/places/:kind/:id — a School's or centre's students (for
// portraits) and events. kind is "school" or "centre".
export async function GET(_request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  return respond((session) => placeOverview(session, kind, id));
}
