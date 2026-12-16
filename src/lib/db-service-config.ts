export interface DbServiceConfig {
  baseUrl: string;
  headers: {
    "Content-Type": "application/json";
    Authorization: string;
  };
}

export function getDbServiceConfig(): DbServiceConfig | null {
  const baseUrl = process.env.DB_SERVICE_URL?.replace(/\/+$/, "");
  const token = process.env.DB_SERVICE_TOKEN;
  if (!baseUrl || !token) return null;

  return {
    baseUrl,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
  };
}

/** `DB_SERVICE_URL` as set; throws when it is not. For the exam-record and exam-occurrence clients. */
export function requireDbServiceUrl(): string {
  const url = process.env.DB_SERVICE_URL;
  if (!url) throw new Error("DB_SERVICE_URL is not set");
  return url;
}

/** The DB Service's bearer token and JSON headers; throws when `DB_SERVICE_TOKEN` is not set. */
export function dbServiceJsonHeaders(): HeadersInit {
  const token = process.env.DB_SERVICE_TOKEN;
  if (!token) throw new Error("DB_SERVICE_TOKEN is not set");
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    accept: "application/json",
  };
}
