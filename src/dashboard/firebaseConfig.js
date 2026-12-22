/**
 * Default Firebase Web App configuration for JSI FieldOps.
 *
 * You can either:
 *   1. Paste your Firebase config directly inside the app under
 *      Import / Export -> Firebase (stored locally in the browser/device), OR
 *   2. Fill in DEFAULT_FIREBASE_CONFIG below so every build connects automatically.
 *
 * Find these values in Firebase Console -> Project Settings -> General -> Your apps -> Web app.
 */

export const FIREBASE_SDK_VERSION = '11.6.1';
export const DEFAULT_FIREBASE_WORKSPACE_ID = 'jsi-fieldops-sync-v1';

/**
 * Web Push (FCM) VAPID public key from Firebase Console ->
 * Project Settings -> Cloud Messaging -> Web Push certificates.
 * Public keys are safe for client-side use; keep the matching private key secret.
 */
export const DEFAULT_FIREBASE_VAPID_KEY =
  'BPL-uYREvizhZ9pOWsD2rl_IhbX1xovPuSYCIQShl7KSCgPUC75rmQRR7d3Rw-pTnIossTI786dcYl3x5rSJ0E8';

export const DEFAULT_FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: 'jsi-chat.firebaseapp.com',
  projectId: 'jsi-chat',
  storageBucket: 'jsi-chat.firebasestorage.app',
  messagingSenderId: '834975796426',
  appId: '1:834975796426:web:38978596ad37d1ffd6f833',
  measurementId: ''
};
