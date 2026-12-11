import { getValidIdToken } from './auth.js';
import {
  loadActiveCloudMeta,
  loadSavedCV,
  saveActiveCloudMeta,
  saveCVToStorage,
} from './state.js';

async function authorizedJsonFetch(url, { method = 'GET', body } = {}) {
  const scope=sessionSnapshot();
  const token = await getValidIdToken();
  assertSession(scope);
  if (!token) {
    const err = new Error('Please sign in to access cloud features.');
    err.code = 'auth/missing-token';
    throw err;
  }

  const {controller,release}=scopedController();
  let res;try{res=await fetch(url, {
    signal:controller.signal,
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });}finally{release();}
  assertSession(scope);

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const err = new Error(data?.error || 'Cloud request failed.');
    err.code = data?.code || 'cloud/request-failed';
    err.status = res.status;
    throw err;
  }

  assertSession(scope);
  return data;
}

export async function fetchUserProfile() {
  const data = await authorizedJsonFetch('/api/user');
  return data.profile;
}

export async function syncUserProfileToCloud(payload = {}) {
  const data = await authorizedJsonFetch('/api/user', {
    method: 'POST',
    body: payload,
  });
  return data.profile;
}

export async function fetchSavedCVs() {
  const data = await authorizedJsonFetch('/api/cvs');
  return Array.isArray(data.cvs) ? data.cvs : [];
}

export async function fetchSavedCVById(cvId) {
  const data = await authorizedJsonFetch(`/api/cvs?id=${encodeURIComponent(cvId)}`);
  return data.cv;
}

export async function createSavedCV({ cvData, extractionId = null }) {
  const data = await authorizedJsonFetch('/api/cvs', {
    method: 'POST',
    body: { cvData, extractionId },
  });
  return data.cv;
}

export async function updateSavedCV(cvId, { cvData, extractionId }) {
  const data = await authorizedJsonFetch(`/api/cvs?id=${encodeURIComponent(cvId)}`, {
    method: 'PUT',
    body: { cvData, ...(extractionId !== undefined ? { extractionId } : {}) },
  });
  return data.cv;
}

export async function deleteSavedCV(cvId) {
  return authorizedJsonFetch(`/api/cvs?id=${encodeURIComponent(cvId)}`, {
    method: 'DELETE',
  });
}

/**
 * Intentionally saves the user's current active local CV to Firestore.
 * Updates the linked cloud CV when editing the same opened CV, or creates a new record otherwise.
 */
export async function saveActiveCVToCloud({ saveAsNew = false } = {}) {
  // Allow any pending 220ms editor debounce to flush to localStorage first
  const scope=sessionSnapshot();
  await new Promise((r) => setTimeout(r, 240));
  assertSession(scope);
  const currentCV = loadSavedCV();
  const meta = loadActiveCloudMeta();

  const sameDraft = Boolean(meta.localCvId && meta.localCvId === currentCV.id);
  const extractionId = sameDraft ? meta.extractionId || null : null;

  let savedRecord;
  if (!saveAsNew && sameDraft && meta.cloudCvId) {
    savedRecord = await updateSavedCV(meta.cloudCvId,{cvData:currentCV,extractionId});
  } else {
    savedRecord = await createSavedCV({ cvData: currentCV, extractionId });
  }

  assertSession(scope);
  if (savedRecord?.cvData) {
    saveCVToStorage(savedRecord.cvData);
    saveActiveCloudMeta({
      cloudCvId: savedRecord.id,
      localCvId: savedRecord.cvData.id,
      extractionId: savedRecord.extractionId || null,
    });
  }

  return savedRecord;
}

export async function persistConsentedExtraction({
  consentAccepted,
  extractedData,
  documentCategory,
  durationMs,
}) {
  const data = await authorizedJsonFetch('/api/extractions', {
    method: 'POST',
    body: {
      consentAccepted: consentAccepted === true,
      extractedData,
      documentCategory,
      durationMs,
    },
  });
  return data.extraction;
}

export async function updatePersistedExtractionReview(
  extractionId,
  { consentAccepted, reviewedData }
) {
  const data = await authorizedJsonFetch(
    `/api/extractions?id=${encodeURIComponent(extractionId)}`,
    {
      method: 'PATCH',
      body: {
        consentAccepted: consentAccepted === true,
        reviewedData,
      },
    }
  );
  return data.extraction;
}

export async function fetchSavedExtractions() {
  const data = await authorizedJsonFetch('/api/extractions');
  return Array.isArray(data.extractions) ? data.extractions : [];
}

import {sessionSnapshot,assertSession,scopedController} from './session-security.js';
export async function getCVAllowance(){return (await authorizedJsonFetch('/api/cvs?allowance=1')).allowance;}
