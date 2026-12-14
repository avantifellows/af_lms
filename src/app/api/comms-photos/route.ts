import { badBody, jsonBody, respond } from "@/lib/comms-photos-route";
import { recordUpload } from "@/lib/comms-photos-service";

// POST /api/comms-photos — record an uploaded portrait or event photo.
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return badBody();
  return respond((session) => recordUpload(session, body));
}
