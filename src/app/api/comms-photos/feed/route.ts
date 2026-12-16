import { NextResponse } from "next/server";

import { decodeCursor, feedTokenMatches, readFeed } from "@/lib/comms-photos-feed";

// GET /api/comms-photos/feed?cursor=… — the CRM's change feed of centre photos.
// Service token only (Authorization: Bearer $COMMS_PHOTOS_FEED_TOKEN); off when blank.
export async function GET(request: Request) {
  if (!feedTokenMatches(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const cursor = decodeCursor(new URL(request.url).searchParams.get("cursor"));
  if (cursor === false) return NextResponse.json({ error: "Invalid cursor" }, { status: 400 });
  try {
    return NextResponse.json(await readFeed(cursor), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("comms photos feed failed:", (err as Error)?.name);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
