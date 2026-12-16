import { NextResponse } from "next/server";
import { getServerSession, type Session } from "next-auth";

import { authOptions } from "./auth";
import type { Result } from "./comms-photos-service";

// Shared plumbing for the /api/comms-photos routes: session in, Result out.
// Responses are never cached: they carry short-lived signed photo links.

export async function respond(run: (session: Session | null) => Promise<Result>): Promise<NextResponse> {
  try {
    const session = await getServerSession(authOptions);
    const result = await run(session);
    return NextResponse.json(result.body, { status: result.status, headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("comms photos route failed:", (err as Error)?.name, (err as Error)?.message);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const badBody = (): NextResponse => NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

type IdCtx = { params: Promise<{ id: string }> };
type Run = (session: Session | null, id: string, body: Record<string, unknown>) => Promise<Result>;

// PATCH / PUT handler for an /:id route that takes a JSON body.
export function withIdAndBody(run: Run) {
  return async (request: Request, { params }: IdCtx) => {
    const { id } = await params;
    const body = await jsonBody(request);
    if (!body) return badBody();
    return respond((session) => run(session, id, body));
  };
}

// GET / DELETE handler for an /:id route.
export function withId(run: (session: Session | null, id: string) => Promise<Result>) {
  return async (_request: Request, { params }: IdCtx) => {
    const { id } = await params;
    return respond((session) => run(session, id));
  };
}
