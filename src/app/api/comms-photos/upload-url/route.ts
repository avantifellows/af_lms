import { badBody, jsonBody, respond } from "@/lib/comms-photos-route";
import { issueUploadUrls } from "@/lib/comms-photos-service";

// POST /api/comms-photos/upload-url — presigned PUTs for a photo and its preview.
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return badBody();
  return respond((session) => issueUploadUrls(session, body));
}
