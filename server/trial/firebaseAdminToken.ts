import { createSign } from 'node:crypto';

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

interface ServiceAccountCreds {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

let cachedServiceToken: CachedToken | null = null;

function parseServiceAccountFromEnv(): ServiceAccountCreds | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw || raw.length < 40) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ServiceAccountCreds>;
    if (
      typeof parsed.client_email === 'string' &&
      parsed.client_email.includes('@') &&
      typeof parsed.private_key === 'string' &&
      parsed.private_key.includes('PRIVATE KEY')
    ) {
      return {
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, '\n'),
        token_uri:
          typeof parsed.token_uri === 'string' && parsed.token_uri.startsWith('https://')
            ? parsed.token_uri
            : 'https://oauth2.googleapis.com/token',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function hasServiceAccountConfigured(): boolean {
  return parseServiceAccountFromEnv() !== null;
}

/**
 * Mints a short-lived Google OAuth2 access token with Cloud Datastore/Firestore scope
 * from FIREBASE_SERVICE_ACCOUNT_JSON (for trusted webhook & server-side writes), or
 * returns null if no service account credentials are configured.
 */
export async function getServerFirestoreAccessToken(): Promise<string | null> {
  const nowMs = Date.now();
  if (cachedServiceToken && cachedServiceToken.expiresAtMs > nowMs + 60_000) {
    return cachedServiceToken.accessToken;
  }

  const creds = parseServiceAccountFromEnv();
  if (!creds) {
    return null;
  }

  try {
    const nowSec = Math.floor(nowMs / 1000);
    const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claimSet = {
      iss: creds.client_email,
      sub: creds.client_email,
      aud: creds.token_uri || 'https://oauth2.googleapis.com/token',
      scope: 'https://www.googleapis.com/auth/datastore',
      iat: nowSec,
      exp: nowSec + 3600,
    };
    const claimB64 = Buffer.from(JSON.stringify(claimSet)).toString('base64url');
    const signingInput = `${headerB64}.${claimB64}`;

    const signer = createSign('RSA-SHA256');
    signer.update(signingInput, 'utf8');
    signer.end();
    const signatureB64 = signer.sign(creds.private_key).toString('base64url');
    const assertion = `${signingInput}.${signatureB64}`;

    const tokenUri = creds.token_uri || 'https://oauth2.googleapis.com/token';
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    });

    const resp = await fetch(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(6_000),
      body: body.toString(),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) return null;

    const ttlMs = Math.max(300, Math.min(3500, Number(json.expires_in) || 3500)) * 1000;
    cachedServiceToken = {
      accessToken: json.access_token,
      expiresAtMs: nowMs + ttlMs,
    };
    return cachedServiceToken.accessToken;
  } catch {
    return null;
  }
}

export function resetServerTokenCacheForTests(): void {
  cachedServiceToken = null;
}
