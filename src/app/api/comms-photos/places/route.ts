import { respond } from "@/lib/comms-photos-route";
import { photoPlaces } from "@/lib/comms-photos-service";

// GET /api/comms-photos/places — the Schools and centres whose photos the user can open.
export async function GET() {
  return respond((session) => photoPlaces(session));
}
