import { badBody, jsonBody, respond } from "@/lib/comms-photos-route";
import { addEvent } from "@/lib/comms-photos-service";

// POST /api/comms-photos/events — create a centre event at a School.
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return badBody();
  return respond((session) => addEvent(session, body));
}
