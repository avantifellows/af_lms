import { withId, withIdAndBody } from "@/lib/comms-photos-route";
import { editEvent, eventDetail, removeEvent } from "@/lib/comms-photos-service";

// GET /api/comms-photos/events/:id — the event and its photos.
export const GET = withId(eventDetail);

// PATCH /api/comms-photos/events/:id — name, date, description.
export const PATCH = withIdAndBody(editEvent);

// DELETE /api/comms-photos/events/:id — the event and all its photos.
export const DELETE = withId(removeEvent);
