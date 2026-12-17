import { initializeApp } from 'firebase/app';
import type { Auth, GoogleAuthProvider, User } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/tasks.readonly',
] as const;

const typedFirebaseConfig = firebaseConfig as typeof firebaseConfig & {
  firestoreDatabaseId?: string;
};

export const app = initializeApp(typedFirebaseConfig);

// In-memory cache ONLY for Google Workspace OAuth access token (never localStorage/sessionStorage)
let cachedWorkspaceToken: string | null = null;
let isSigningIn = false;
let authInstance: Auth | null = null;
let authClientPromise: Promise<{ auth: Auth; provider: GoogleAuthProvider }> | null = null;

async function getAuthClient(): Promise<{ auth: Auth; provider: GoogleAuthProvider }> {
  if (!authClientPromise) {
    authClientPromise = import('firebase/auth').then((mod) => {
      const auth = mod.getAuth(app);
      authInstance = auth;
      const provider = new mod.GoogleAuthProvider();
      for (const scope of WORKSPACE_SCOPES) {
        provider.addScope(scope);
      }
      provider.setCustomParameters({ prompt: 'select_account' });
      return { auth, provider };
    });
  }
  return authClientPromise;
}

export function getWorkspaceAccessToken(): string | null {
  return cachedWorkspaceToken;
}

export function clearWorkspaceAccessToken(): void {
  cachedWorkspaceToken = null;
}

export function subscribeAuth(
  onUpdate: (state: { authReady: boolean; user: User | null; workspaceToken: string | null }) => void
): () => void {
  let cancelled = false;
  let unsubscribeNative: (() => void) | null = null;

  const timer = window.setTimeout(() => {
    void (async () => {
      try {
        const [{ onAuthStateChanged }, { auth }] = await Promise.all([
          import('firebase/auth'),
          getAuthClient(),
        ]);
        if (cancelled) return;
        unsubscribeNative = onAuthStateChanged(auth, (user) => {
          if (!user) {
            cachedWorkspaceToken = null;
            onUpdate({ authReady: true, user: null, workspaceToken: null });
            return;
          }
          if (!isSigningIn) {
            onUpdate({ authReady: true, user, workspaceToken: cachedWorkspaceToken });
          }
        });
      } catch (err) {
        console.error('Auth initialization error:', err);
        if (!cancelled) {
          onUpdate({ authReady: true, user: null, workspaceToken: null });
        }
      }
    })();
  }, 120);

  return () => {
    cancelled = true;
    window.clearTimeout(timer);
    if (unsubscribeNative) unsubscribeNative();
  };
}

export async function signInWithGoogle(): Promise<{
  user: User;
  accessToken: string | null;
}> {
  isSigningIn = true;
  try {
    const [{ signInWithPopup, GoogleAuthProvider: ProviderCtor }, { auth, provider }] =
      await Promise.all([import('firebase/auth'), getAuthClient()]);
    const result = await signInWithPopup(auth, provider);
    const credential = ProviderCtor.credentialFromResult(result);
    const accessToken = credential?.accessToken ?? null;
    cachedWorkspaceToken = accessToken;
    return { user: result.user, accessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogle(): Promise<void> {
  cachedWorkspaceToken = null;
  const [{ signOut }, { auth }] = await Promise.all([
    import('firebase/auth'),
    getAuthClient(),
  ]);
  await signOut(auth);
}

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
  const currentUser = authInstance?.currentUser ?? null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
