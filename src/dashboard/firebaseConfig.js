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
  'BDgHdis5Ix2hZc95eg15JiY2uxzx0yh5xBv_b5B3kavEEoBRiymJfGw6_PdOHjNJWthQ3gdrxBfnRO8a4ztqCWs';

export const DEFAULT_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyA02G5yiEoKzNqS0_0qwsrA8gJ1owkJzCk',
  authDomain: 'jchat-chat.firebaseapp.com',
  projectId: 'jchat-chat',
  storageBucket: 'jchat-chat.firebasestorage.app',
  messagingSenderId: '792770180288',
  appId: '1:792770180288:web:6601192089c94a48fe6925',
  measurementId: 'G-SPHC6B2LY3'
};
