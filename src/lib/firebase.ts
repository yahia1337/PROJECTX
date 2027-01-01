import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  Auth,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  inMemoryPersistence,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import appletFirebaseConfig from '../../firebase-applet-config.json';

const envApiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim();
const rawEnvAuthDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
const envAuthDomain =
  rawEnvAuthDomain?.toLowerCase() === 'projectx-yahia1337.wasmer.app'
    ? typeof window !== 'undefined' && window.location.hostname.toLowerCase() === 'projectx-fluentra.wasmer.app'
      ? 'projectx-fluentra.wasmer.app'
      : appletFirebaseConfig.authDomain
    : rawEnvAuthDomain;
const envProjectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim();
const envAppId = import.meta.env.VITE_FIREBASE_APP_ID?.trim();

const hasCustomEnvConfig = Boolean(envApiKey && envAuthDomain && envProjectId && envAppId);

const resolvedFirebaseConfig = hasCustomEnvConfig
  ? {
      apiKey: envApiKey,
      authDomain: envAuthDomain,
      projectId: envProjectId,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || `${envProjectId}.firebasestorage.app`,
      messagingSenderId:
        import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() ||
        (envProjectId === appletFirebaseConfig.projectId ? appletFirebaseConfig.messagingSenderId : ''),
      appId: envAppId,
    }
  : {
      ...appletFirebaseConfig,
      ...(envAuthDomain ? { authDomain: envAuthDomain } : {}),
    };

const resolvedDatabaseId = hasCustomEnvConfig
  ? import.meta.env.VITE_FIREBASE_DATABASE_ID?.trim() ||
    (envProjectId === appletFirebaseConfig.projectId
      ? appletFirebaseConfig.firestoreDatabaseId
      : '(default)')
  : appletFirebaseConfig.firestoreDatabaseId;

const app = getApps().length > 0 ? getApp() : initializeApp(resolvedFirebaseConfig);

export const activeFirebaseConfig = {
  projectId: resolvedFirebaseConfig.projectId,
  authDomain: resolvedFirebaseConfig.authDomain,
};

export const db = getFirestore(app, resolvedDatabaseId);

function createAuthInstance(): Auth {
  try {
    return initializeAuth(app, {
      persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence,
        inMemoryPersistence,
      ],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
}

export const auth = createAuthInstance();
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isQuotaError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.toLowerCase().includes('quota exceeded');
}

export function sanitizeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  window.setTimeout(() => {
    void testConnection();
  }, 2_000);
}
