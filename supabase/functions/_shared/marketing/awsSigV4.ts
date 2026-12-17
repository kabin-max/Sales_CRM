/**
 * Minimal AWS Signature Version 4 helper built on Web Crypto so Bedrock (and S3
 * presigning for a future MinIO/S3 media store) work identically in Deno Edge
 * Functions and Node without SDKs.
 *
 * Same implementation as ../hrms/awsSigV4.ts, kept as a separate copy so the
 * marketing functions bundle on their own (as the identity modules do).
 */

const enc = new TextEncoder();

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string | null;
}

export function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const raw = typeof data === 'string' ? enc.encode(data) : data;
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  return toHex(await globalThis.crypto.subtle.digest('SHA-256', copy));
}

export async function hmacSha256(key: Uint8Array | string, data: string): Promise<Uint8Array> {
  const rawKey = typeof key === 'string' ? enc.encode(key) : key;
  const buf = new Uint8Array(rawKey.byteLength);
  buf.set(rawKey);
  const k = await globalThis.crypto.subtle.importKey('raw', buf, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', k, enc.encode(data)));
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function canonicalUriFor(pathname: string, service: string): string {
  const parts = pathname.split('/');
  if (service === 's3') {
    // S3 signs the single-encoded URI path as sent on the wire.
    return parts.map((seg) => rfc3986Encode(decodeURIComponent(seg))).join('/') || '/';
  }
  return parts.map((seg) => rfc3986Encode(seg)).join('/') || '/';
}

function canonicalQueryFor(url: URL): string {
  const pairs: Array<[string, string]> = [];
  url.searchParams.forEach((v, k) => pairs.push([rfc3986Encode(k), rfc3986Encode(v)]));
  pairs.sort(([ak, av], [bk, bv]) => (ak === bk ? av.localeCompare(bv) : ak.localeCompare(bk)));
  return pairs.map(([k, v]) => `${k}=${v}`).join('&');
}

export async function signedAwsFetch(params: {
  url: string;
  method?: string;
  service: 'ses' | 'textract' | 'bedrock' | 's3';
  region: string;
  credentials: AwsCredentials;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  now?: Date;
  fetch?: FetchLike;
}): Promise<Response> {
  const method = (params.method ?? 'POST').toUpperCase();
  const parsed = new URL(params.url);
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const bodyPayload = params.body ?? '';
  const payloadHash = await sha256Hex(bodyPayload);

  const lowerHeaders: Record<string, string> = {
    host: parsed.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.credentials.sessionToken) {
    lowerHeaders['x-amz-security-token'] = params.credentials.sessionToken;
  }
  const passHeaders: Record<string, string> = {
    'X-Amz-Date': amzDate,
    'X-Amz-Content-Sha256': payloadHash,
    ...(params.credentials.sessionToken ? { 'X-Amz-Security-Token': params.credentials.sessionToken } : {}),
  };
  for (const [k, v] of Object.entries(params.headers ?? {})) {
    lowerHeaders[k.toLowerCase()] = v.trim();
    passHeaders[k] = v.trim();
  }

  const sortedNames = Object.keys(lowerHeaders).sort();
  const canonicalHeaders = sortedNames.map((k) => `${k}:${lowerHeaders[k]}\n`).join('');
  const signedHeaders = sortedNames.join(';');
  const canonicalRequest = [
    method,
    canonicalUriFor(parsed.pathname, params.service),
    canonicalQueryFor(parsed),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${params.region}/${params.service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonicalRequest)].join('\n');
  const kDate = await hmacSha256(`AWS4${params.credentials.secretAccessKey}`, dateStamp);
  const kRegion = await hmacSha256(kDate, params.region);
  const kService = await hmacSha256(kRegion, params.service);
  const kSigning = await hmacSha256(kService, 'aws4_request');
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  passHeaders.Authorization = `AWS4-HMAC-SHA256 Credential=${params.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  let fetchBody: BodyInit | undefined;
  if (params.body !== undefined) {
    if (typeof params.body === 'string') {
      fetchBody = params.body;
    } else {
      const copy = new Uint8Array(params.body.byteLength);
      copy.set(params.body);
      fetchBody = copy;
    }
  }

  return (params.fetch ?? fetch)(params.url, {
    method,
    headers: passHeaders,
    body: method === 'GET' || method === 'HEAD' || method === 'DELETE' ? undefined : fetchBody,
    // A hung AWS call must not hold the request forever.
    ...(typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? { signal: AbortSignal.timeout(90_000) } : {}),
  });
}
