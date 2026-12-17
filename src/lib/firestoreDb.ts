import {
  doc,
  getDocFromServer,
  getFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { app } from './firebase';

const typedFirebaseConfig = firebaseConfig as typeof firebaseConfig & {
  firestoreDatabaseId?: string;
};

const databaseId = typedFirebaseConfig.firestoreDatabaseId || '(default)';

// Use getFirestore(app, databaseId) so Firebase v13 uses Fetch Streams + built-in
// experimentalAutoDetectLongPolling rather than forcing legacy XHR long-polling.
export const db: Firestore = getFirestore(app, databaseId);

let connectionValidated = false;

async function isFirestoreEndpointReachable(): Promise<boolean> {
  if (typeof fetch === 'undefined') return true;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch('https://firestore.googleapis.com/$discovery/rest?version=v1', {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
    });
    void res.body?.cancel().catch(() => {});
    return res.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function validateFirestoreConnection(): Promise<void> {
  if (connectionValidated) return;
  connectionValidated = true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (!typedFirebaseConfig.apiKey || !typedFirebaseConfig.projectId) {
    console.error('Please check your Firebase configuration.');
    return;
  }

  // Avoid triggering Firestore SDK's internal 10s Watch stream timeout console.error
  // when the user's network/VPN/firewall cannot reach firestore.googleapis.com at all.
  const reachable = await isFirestoreEndpointReachable();
  if (!reachable) return;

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
    void validateFirestoreConnection();
  }, 250);
}
