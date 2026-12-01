// Shared audit metadata helpers sent alongside DB Service writes for
// `student_exam_record_history`.

export interface DbServiceHistoryContext {
  source?: string;
  actorEmail?: string;
}

export function historyBodyFields(history?: DbServiceHistoryContext): Record<string, string> {
  const fields: Record<string, string> = {};
  if (history?.source) fields.history_source = history.source;
  if (history?.actorEmail) fields.history_actor_email = history.actorEmail;
  return fields;
}

export function withHistoryQuery(url: string, history?: DbServiceHistoryContext): string {
  const params = new URLSearchParams();
  if (history?.source) params.set("history_source", history.source);
  if (history?.actorEmail) params.set("history_actor_email", history.actorEmail);
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}
