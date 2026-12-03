export const EXPECTED_FIREBASE_PROJECT_ID = 'cvforge-2c4c1';

export const CVFORGE_WEB_APP_CONFIG = Object.freeze({
  projectId: EXPECTED_FIREBASE_PROJECT_ID,
  authDomain: 'cvforge-2c4c1.firebaseapp.com',
  messagingSenderId: '905499661877',
  appId: '1:905499661877:web:11a39ae9bf39b33c09037c',
});

/**
 * Returns only public Firebase Web SDK configuration for CvForge-Web.
 * Never exposes service-account credentials or server secrets.
 */
export function getPublicAuthConfig(env = process.env) {
  const configuredProjectId = String(env.FIREBASE_PROJECT_ID || EXPECTED_FIREBASE_PROJECT_ID).trim();
  const apiKey = String(env.FIREBASE_WEB_API_KEY || '').trim();

  if (configuredProjectId !== EXPECTED_FIREBASE_PROJECT_ID) {
    return {
      configured: false,
      error: 'Firebase project configuration mismatch.',
    };
  }

  if (!apiKey) {
    return {
      configured: false,
    };
  }

  return {
    configured: true,
    firebaseConfig: {
      apiKey,
      authDomain: CVFORGE_WEB_APP_CONFIG.authDomain,
      projectId: CVFORGE_WEB_APP_CONFIG.projectId,
      messagingSenderId: CVFORGE_WEB_APP_CONFIG.messagingSenderId,
      appId: CVFORGE_WEB_APP_CONFIG.appId,
    },
  };
}
