import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  CopyObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export interface PageUpload {
  buffer: Buffer;
  mimeType: string;
  pageNumber: number;
}

export interface UploadedPage {
  s3_key: string;
  page_number: number;
  mime_type: string;
  byte_size: number;
}

const MIME_TO_EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "application/pdf": "pdf",
};

export function extensionFor(mimeType: string): string {
  const ext = MIME_TO_EXTENSION[mimeType];
  if (!ext) throw new Error(`No extension mapping for MIME type: ${mimeType}`);
  return ext;
}

let _client: S3Client | null = null;
function client(): S3Client {
  if (!_client) {
    _client = new S3Client({
      region: process.env.S3_DOCS_REGION || "ap-south-1",
      credentials: {
        accessKeyId: process.env.S3_DOCS_ACCESS_KEY_ID || "",
        secretAccessKey: process.env.S3_DOCS_SECRET_ACCESS_KEY || "",
      },
    });
  }
  return _client;
}

// Test-only hook: clear the cached client so a new one picks up updated env vars.
export function __resetS3ClientForTesting(): void {
  _client = null;
}

function bucket(): string {
  const b = process.env.S3_DOCS_BUCKET;
  if (!b) throw new Error("S3_DOCS_BUCKET is not set");
  return b;
}

function prefix(): string {
  const p = process.env.S3_DOCS_PREFIX;
  if (!p) throw new Error("S3_DOCS_PREFIX is not set");
  return p;
}

export function buildKey(opts: {
  studentId: number;
  documentType: string;
  documentUuid: string;
  pageNumber: number;
  extension: string;
}): string {
  return `${prefix()}/students/${opts.studentId}/${opts.documentType}/${opts.documentUuid}/page-${opts.pageNumber}.${opts.extension}`;
}

// Blended Learning Conversation photos: one object per photo, under the
// Student's photo prefix. Rows in blended_learning_conversation_photos point here.
export function blendedLearningPhotoPrefix(studentId: number): string {
  return `${prefix()}/blended-learning/photos/${studentId}/`;
}

// Blended Learning Call Recordings: the browser PUTs each straight to S3 under
// the Student's recordings prefix. A lifecycle rule expires them (ADR 0010).
export function blendedLearningRecordingPrefix(studentId: number): string {
  return `${prefix()}/blended-learning/recordings/${studentId}/`;
}

// Centre photos (lms-photos): originals and ~400px previews under photos/,
// keyed by a random id. Deleting a photo moves both into photos/deleted/,
// which a bucket lifecycle rule expires after 30 days (the undo window) and
// which the CRM's read-only key is denied.
export function commsPhotoKey(fileId: string, extension: string): string {
  return `${prefix()}/photos/${fileId}.${extension}`;
}

export function commsPhotoPreviewKey(fileId: string): string {
  return `${prefix()}/photos/preview/${fileId}.jpg`;
}

export function commsPhotoDeletedKey(s3Key: string): string {
  const live = `${prefix()}/photos/`;
  if (!s3Key.startsWith(live)) throw new Error("Not a centre photo key");
  return `${prefix()}/photos/deleted/${s3Key.slice(live.length)}`;
}

// Copy then delete. Throws if the copy fails, so the original is never lost.
export async function moveObject(fromKey: string, toKey: string): Promise<void> {
  const b = bucket();
  await client().send(
    new CopyObjectCommand({ Bucket: b, Key: toKey, CopySource: `${b}/${encodeURIComponent(fromKey).replace(/%2F/g, "/")}` }),
  );
  await client().send(new DeleteObjectCommand({ Bucket: b, Key: fromKey }));
}

// Sign a short-lived PUT URL. The browser must send exactly `contentType`.
export async function presignUpload(opts: {
  s3Key: string;
  contentType: string;
  ttlSeconds: number;
}): Promise<string> {
  return getSignedUrl(
    client(),
    new PutObjectCommand({ Bucket: bucket(), Key: opts.s3Key, ContentType: opts.contentType }),
    { expiresIn: opts.ttlSeconds, signableHeaders: new Set(["content-type"]) },
  );
}

export async function uploadObject(opts: {
  s3Key: string;
  body: Buffer;
  contentType: string;
}): Promise<void> {
  await client().send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: opts.s3Key,
      Body: opts.body,
      ContentType: opts.contentType,
    }),
  );
}

// An object's stored size and ETag, or null when there is no object at the key.
// For a single-part PUT into this SSE-S3 bucket the ETag is the object's MD5.
export async function headObject(
  s3Key: string,
): Promise<{ byteSize: number; etag: string | null; contentType: string | null } | null> {
  try {
    const head = await client().send(new HeadObjectCommand({ Bucket: bucket(), Key: s3Key }));
    return {
      byteSize: head.ContentLength ?? 0,
      etag: head.ETag ? head.ETag.replace(/"/g, "") : null,
      contentType: head.ContentType ?? null,
    };
  } catch (err) {
    if ((err as { name?: string } | null)?.name === "NotFound") return null;
    throw err;
  }
}

// An object's body as text, or null when there is no object at the key.
export async function getObjectText(s3Key: string): Promise<string | null> {
  try {
    const object = await client().send(new GetObjectCommand({ Bucket: bucket(), Key: s3Key }));
    return object.Body ? await object.Body.transformToString() : "";
  } catch (err) {
    if ((err as { name?: string } | null)?.name === "NoSuchKey") return null;
    throw err;
  }
}

// Thrown when uploadDocumentPages fails partway through. `uploaded` holds the
// keys that succeeded before the failure so the caller can clean them up.
export class S3UploadError extends Error {
  readonly uploaded: UploadedPage[];
  override readonly cause: unknown;
  constructor(message: string, uploaded: UploadedPage[], cause: unknown) {
    super(message);
    this.name = "S3UploadError";
    this.uploaded = uploaded;
    this.cause = cause;
  }
}

export async function uploadDocumentPages(opts: {
  studentId: number;
  documentType: string;
  documentUuid: string;
  pages: PageUpload[];
}): Promise<UploadedPage[]> {
  const uploaded: UploadedPage[] = [];
  const c = client();
  const b = bucket();

  // Sequential PUTs (not Promise.all) so the failure point is deterministic
  // and `uploaded` accurately reflects what's actually in S3.
  for (const page of opts.pages) {
    const extension = extensionFor(page.mimeType);
    const s3_key = buildKey({
      studentId: opts.studentId,
      documentType: opts.documentType,
      documentUuid: opts.documentUuid,
      pageNumber: page.pageNumber,
      extension,
    });
    try {
      await c.send(
        new PutObjectCommand({
          Bucket: b,
          Key: s3_key,
          Body: page.buffer,
          ContentType: page.mimeType,
        }),
      );
    } catch (err) {
      throw new S3UploadError(
        `Failed to upload page ${page.pageNumber} (${s3_key})`,
        uploaded,
        err,
      );
    }
    uploaded.push({
      s3_key,
      page_number: page.pageNumber,
      mime_type: page.mimeType,
      byte_size: page.buffer.byteLength,
    });
  }
  return uploaded;
}

// Sign a short-lived GET URL for a single S3 key. Used by the viewer route
// to hand the browser a direct link without proxying bytes through Lambda.
// `responseContentDisposition` is how a cross-origin link forces a save: the
// `download` attribute on <a> is ignored for cross-origin hrefs, so the
// attachment disposition has to come from S3 itself.
export async function presignDocumentPage(opts: {
  s3Key: string;
  ttlSeconds: number;
  responseContentType?: string;
  responseContentDisposition?: string;
}): Promise<string> {
  return getSignedUrl(
    client(),
    new GetObjectCommand({
      Bucket: bucket(),
      Key: opts.s3Key,
      ...(opts.responseContentType
        ? { ResponseContentType: opts.responseContentType }
        : {}),
      ...(opts.responseContentDisposition
        ? { ResponseContentDisposition: opts.responseContentDisposition }
        : {}),
    }),
    { expiresIn: opts.ttlSeconds },
  );
}

// --- Transient objects -------------------------------------------------------
//
// Bounce storage for bytes we must not proxy through Amplify's Lambda: SSR
// responses cap at ~5.7MB and API routes can't stream, so anything bigger
// (CMS-generated test PDFs, for one) 504s if we return it directly. Instead the
// route stages the bytes here, presigns a GET and 302s the browser to it.
//
// Everything under <prefix>/tmp/ is expired by a bucket lifecycle rule after a
// day. Nothing here is a record; never reference a transient key from the DB.
export function buildTransientKey(opts: {
  kind: string;
  id: string;
  extension: string;
}): string {
  return `${prefix()}/tmp/${opts.kind}/${opts.id}.${opts.extension}`;
}

export async function uploadTransientObject(opts: {
  s3Key: string;
  body: Buffer;
  contentType: string;
}): Promise<void> {
  await uploadObject(opts);
}

// Best-effort cleanup. Never throws; logs individual failures so a leaked
// object doesn't block the overall response path.
export async function deleteDocumentObjects(s3Keys: string[]): Promise<void> {
  const c = client();
  const b = bucket();
  for (const key of s3Keys) {
    try {
      await c.send(new DeleteObjectCommand({ Bucket: b, Key: key }));
    } catch (err) {
      console.error(`S3 delete failed for key ${key}:`, err);
    }
  }
}
