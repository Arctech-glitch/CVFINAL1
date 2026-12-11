import { icons } from '../icons.js';
import { getAuthState, subscribeAuthState } from '../auth.js';
import { openAuthModal } from '../components/auth-modal.js';
import {
  deleteSavedCV,
  fetchSavedCVs,
  getCVAllowance,
  fetchSavedExtractions,
  fetchUserProfile,
  saveActiveCVToCloud,
  syncUserProfileToCloud,
} from '../cloud-api.js';
import {
  clearActiveCloudMeta,
  escapeHtml,
  loadActiveCloudMeta,
  loadSavedCV,
  mapBackendExtractToCVData,
  normalizeCVData,
  saveActiveCloudMeta,
  saveCVToStorage,
} from '../state.js';
import { getTemplateById } from '../templates.js';

function formatShortDate(iso) {
  if (!iso) return 'Just now';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Recently';
  return new Date(ts).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function renderSavedPage(root, navigate) {
  const scope=sessionSnapshot();let disposed=false;
  let loading = false;
  let busyAction = false;
  let allowance=null;
  let profile = null;
  let cvs = [];
  let extractions = [];
  let errorMsg = '';
  let successMsg = '';
  let lastLoadedUid = null;

  const loadCloudData = async (uid) => {
    loading = true;
    errorMsg = '';
    render();
    try {
      const [prof, cvList, extList, ent] = await Promise.all([
        fetchUserProfile(),
        fetchSavedCVs(),
        fetchSavedExtractions(),
        getCVAllowance(),
      ]);
      if(disposed||!sessionCurrent(scope))return;
      allowance=ent;
      profile = prof;
      cvs = cvList;
      extractions = extList;
      lastLoadedUid = uid;
    } catch (err) {
      errorMsg = err?.message || 'Unable to load cloud records from Firestore.';
    } finally {
      loading = false;
      render();
    }
  };

  const renderGuestView = () => `
    <div class="cv-saved-page">
      <div class="container">
        <div class="cv-saved-empty-hero cv-card cv-card--default cv-card--p-lg">
          <div class="cv-feature-icon-wrapper">${icons.cloud(24)}</div>
          <h1 class="cv-saved-title">Cloud Saved CVs</h1>
          <p class="cv-saved-subtitle">
            You are currently working in <strong>Guest Mode</strong>. Guest drafts are temporary; sign in to preserve your CV across sessions.
          </p>
          <p class="cv-saved-subtitle" style="margin-top:8px;">
            Sign in with a verified account to save multiple CVs to Cloud Firestore and access them anytime.
          </p>
          <div class="cv-saved-hero-actions">
            <button type="button" class="cv-btn cv-btn--primary cv-btn--md" id="saved-signin-btn">${icons.user(16)} Sign In / Create Account</button>
            <a href="#/editor/silicon-modern" class="cv-btn cv-btn--secondary cv-btn--md">Continue in Local Editor ${icons.arrowRight(16)}</a>
          </div>
        </div>
      </div>
    </div>`;

  const renderUnverifiedView = (user) => `
    <div class="cv-saved-page">
      <div class="container">
        <div class="cv-saved-empty-hero cv-card cv-card--default cv-card--p-lg">
          <div class="cv-feature-icon-wrapper">${icons.mail(24)}</div>
          <h1 class="cv-saved-title">Verify Your Email to Enable Cloud Saving</h1>
          <p class="cv-saved-subtitle">
            Signed in as <strong>${escapeHtml(user.email || user.name)}</strong>. Please verify your email address before saving or retrieving cloud CVs and extractions.
          </p>
          <div class="cv-saved-hero-actions">
            <button type="button" class="cv-btn cv-btn--primary cv-btn--md" id="saved-verify-btn">${icons.mail(16)} Check / Resend Verification</button>
            <a href="#/editor/silicon-modern" class="cv-btn cv-btn--secondary cv-btn--md">Continue in Local Editor</a>
          </div>
        </div>
      </div>
    </div>`;

  const renderVerifiedDashboard = (user) => {
    const activeLocal = loadSavedCV();
    const activeTpl = getTemplateById(activeLocal.templateId);
    const activeMeta = loadActiveCloudMeta();
    const isLinkedToCloud = Boolean(
      activeMeta.cloudCvId && activeMeta.localCvId === activeLocal.id
    );

    return `
      <div class="cv-saved-page">
        <div class="container">
          <div class="cv-saved-header">
            <div>
              <span class="cv-badge cv-badge--md cv-badge--accent">${icons.cloud(14)} Cloud Firestore Workspace</span>
              <h1 class="cv-saved-title">Saved CVs &amp; Account</h1><p>${allowance?escapeHtml(`CV creations: ${allowance.used}/${allowance.limit} · ${allowance.remaining} remaining`):""}</p>
              <p class="cv-saved-subtitle">Manage your cloud-saved resumes, profile details, and consented extraction records.</p>
            </div>
            <button type="button" class="cv-btn cv-btn--ghost cv-btn--sm" id="saved-refresh-btn" ${loading || busyAction ? 'disabled' : ''}>
              ${loading ? 'Refreshing...' : '↻ Refresh'}
            </button>
          </div>

          ${errorMsg
            ? `<div class="cv-auth-alert cv-auth-alert--error" style="margin-bottom:18px;" role="alert">${icons.alertCircle(18)}<span>${escapeHtml(errorMsg)}</span></div>`
            : ''}
          ${successMsg
            ? `<div class="cv-auth-alert cv-auth-alert--info" style="margin-bottom:18px;" role="status">${icons.checkCircle(18)}<span>${escapeHtml(successMsg)}</span></div>`
            : ''}

          <div class="cv-saved-top-grid">
            <div class="cv-card cv-card--default cv-saved-panel">
              <div class="cv-saved-panel__head">
                <h2 class="cv-saved-panel__title">Current Active Draft (Browser)</h2>
                <span class="cv-badge cv-badge--sm ${isLinkedToCloud ? 'cv-badge--success' : 'cv-badge--neutral'}">
                  ${isLinkedToCloud ? 'Linked to Cloud CV' : 'Local Draft'}
                </span>
              </div>
              <div class="cv-saved-draft-meta">
                <strong>${escapeHtml(activeLocal.title || 'Untitled Resume')}</strong>
                <span>• Template: ${escapeHtml(activeTpl.name)}</span>
              </div>
              <p class="cv-saved-hint">Saving to the cloud is always an intentional action. You can update the linked cloud CV or save a separate copy.</p>
              <div class="cv-saved-draft-actions">
                <button type="button" class="cv-btn cv-btn--primary cv-btn--sm" id="saved-save-current" ${busyAction ? 'disabled' : ''}>
                  ${icons.cloud(15)} ${isLinkedToCloud ? 'Update Linked Cloud CV' : 'Save Current CV to Cloud'}
                </button>
                <button type="button" class="cv-btn cv-btn--secondary cv-btn--sm" id="saved-save-copy" ${busyAction ? 'disabled' : ''}>
                  ${icons.copy(15)} Save as New Copy
                </button>
                <a href="#/editor/${encodeURIComponent(activeLocal.templateId)}" class="cv-btn cv-btn--ghost cv-btn--sm">Open Editor →</a>
              </div>
            </div>

            <div class="cv-card cv-card--default cv-saved-panel">
              <div class="cv-saved-panel__head">
                <h2 class="cv-saved-panel__title">User Profile</h2>
                <span class="cv-badge cv-badge--sm cv-badge--success">${icons.checkCircle(12)} Verified</span>
              </div>
              <form id="saved-profile-form" class="cv-saved-profile-form">
                <div class="cv-auth-field">
                  <label class="cv-auth-label" for="saved-prof-name">Display Name</label>
                  <input id="saved-prof-name" name="name" class="cv-auth-input" value="${escapeHtml(profile?.name || user.name || '')}" maxlength="120" ${busyAction ? 'disabled' : ''} />
                </div>
                <div class="cv-saved-profile-row">
                  <span class="cv-saved-muted">Email: <strong>${escapeHtml(profile?.email || user.email || '')}</strong></span>
                  <button type="submit" class="cv-btn cv-btn--secondary cv-btn--sm" ${busyAction ? 'disabled' : ''}>Update Profile</button>
                </div>
              </form>
            </div>
          </div>

          <section class="cv-saved-section">
            <div class="cv-saved-section__header">
              <h2 class="cv-saved-section__title">My Saved CVs (${cvs.length})</h2>
              <a href="#/templates" class="cv-btn cv-btn--outline cv-btn--sm">${icons.plus(14)} New from Template</a>
            </div>
            ${loading && !cvs.length
              ? `<div class="cv-card cv-card--default cv-saved-empty-card"><div class="cv-spinner"></div><span>Loading your saved CVs...</span></div>`
              : cvs.length === 0
                ? `<div class="cv-card cv-card--default cv-saved-empty-card">
                    ${icons.folder(28)}
                    <strong>No cloud CVs saved yet</strong>
                    <p>Click “Save Current CV to Cloud” above or use the “Save to Cloud” button in the editor header anytime.</p>
                  </div>`
                : `<div class="cv-saved-cards-grid">
                    ${cvs
                      .map((item) => {
                        const tpl = getTemplateById(item.templateId);
                        const title = item.cvData?.title || item.cvData?.personal?.fullName || 'Untitled Resume';
                        const isActive = activeMeta.cloudCvId === item.id && activeMeta.localCvId === item.cvData?.id;
                        return `
                          <div class="cv-card cv-card--default cv-saved-cv-card ${isActive ? 'cv-saved-cv-card--active' : ''}">
                            <div class="cv-saved-cv-card__top">
                              <span class="cv-badge cv-badge--sm cv-badge--accent">${escapeHtml(tpl.name)}</span>
                              ${item.extractionId ? `<span class="cv-badge cv-badge--sm cv-badge--neutral" title="Associated with consented extraction">Extracted</span>` : ''}
                            </div>
                            <h3 class="cv-saved-cv-card__title">${escapeHtml(title)}</h3>
                            <div class="cv-saved-cv-card__meta">
                              <span>Candidate: ${escapeHtml(item.cvData?.personal?.fullName || '—')}</span>
                              <span>Updated: ${escapeHtml(formatShortDate(item.updatedAt))}</span>
                            </div>
                            <div class="cv-saved-cv-card__actions">
                              <button type="button" class="cv-btn cv-btn--primary cv-btn--sm" data-open-cv="${escapeHtml(item.id)}" ${busyAction ? 'disabled' : ''}>
                                Open in Editor ${icons.arrowRight(14)}
                              </button>
                              <button type="button" class="cv-btn cv-btn--ghost cv-btn--sm cv-saved-del-btn" data-del-cv="${escapeHtml(item.id)}" title="Delete saved CV" ${busyAction ? 'disabled' : ''}>
                                ${icons.trash(15)}
                              </button>
                            </div>
                          </div>`;
                      })
                      .join('')}
                  </div>`}
          </section>

          <section class="cv-saved-section">
            <div class="cv-saved-section__header">
              <h2 class="cv-saved-section__title">Consented Extracted Records (${extractions.length})</h2>
              <a href="#/import" class="cv-btn cv-btn--ghost cv-btn--sm">Import Document →</a>
            </div>
            ${extractions.length === 0
              ? `<div class="cv-card cv-card--default cv-saved-empty-card cv-saved-empty-card--compact">
                  <p>No consented extractions stored. Extracted document facts are saved here only when you explicitly opt in during Document Import.</p>
                </div>`
              : `<div class="cv-saved-extractions-list">
                  ${extractions
                    .map((ext) => {
                      const person =
                        ext.reviewedData?.personal?.fullName ||
                        ext.extractedData?.name ||
                        'Sanitized Extraction';
                      const cat = ext.documentCategory || 'general';
                      return `
                        <div class="cv-card cv-card--default cv-saved-ext-row">
                          <div>
                            <div class="cv-saved-ext-row__title">
                              <strong>${escapeHtml(person)}</strong>
                              <span class="cv-badge cv-badge--sm cv-badge--neutral">${escapeHtml(cat)}</span>
                              <span class="cv-badge cv-badge--sm cv-badge--accent">${escapeHtml(ext.status || 'extracted')}</span>
                            </div>
                            <div class="cv-saved-muted">Saved ${escapeHtml(formatShortDate(ext.createdAt))}</div>
                          </div>
                          <button type="button" class="cv-btn cv-btn--secondary cv-btn--sm" data-open-ext="${escapeHtml(ext.id)}" ${busyAction ? 'disabled' : ''}>
                            Load into Editor ${icons.arrowRight(14)}
                          </button>
                        </div>`;
                    })
                    .join('')}
                </div>`}
          </section>
        </div>
      </div>`;
  };

  const bindEvents = (state) => {
    const signInBtn = root.querySelector('#saved-signin-btn');
    if (signInBtn) signInBtn.onclick = () => openAuthModal('login');

    const verifyBtn = root.querySelector('#saved-verify-btn');
    if (verifyBtn) verifyBtn.onclick = () => openAuthModal('account');

    if (!state.user || !state.user.emailVerified) return;

    const refreshBtn = root.querySelector('#saved-refresh-btn');
    if (refreshBtn) refreshBtn.onclick = () => loadCloudData(state.user.uid);

    const handleSave = async (saveAsNew) => {
      busyAction = true;
      errorMsg = '';
      successMsg = '';
      render();
      try {
        const saved = await saveActiveCVToCloud({ saveAsNew });
        successMsg = saveAsNew
          ? `Saved new cloud CV copy (“${saved.cvData?.title || 'Untitled'}”).`
          : `Saved “${saved.cvData?.title || 'Untitled'}” to your cloud account.`;
        cvs = await fetchSavedCVs();
      } catch (err) {
        errorMsg = err?.message || 'Could not save CV to Cloud Firestore.';
      } finally {
        busyAction = false;
        render();
      }
    };

    const saveCurrentBtn = root.querySelector('#saved-save-current');
    if (saveCurrentBtn) saveCurrentBtn.onclick = () => handleSave(false);

    const saveCopyBtn = root.querySelector('#saved-save-copy');
    if (saveCopyBtn) saveCopyBtn.onclick = () => handleSave(true);

    const profForm = root.querySelector('#saved-profile-form');
    if (profForm) {
      profForm.onsubmit = async (e) => {
        e.preventDefault();
        if (busyAction) return;
        const nameVal = String(new FormData(profForm).get('name') || '').trim();
        busyAction = true;
        errorMsg = '';
        successMsg = '';
        render();
        try {
          profile = await syncUserProfileToCloud({ name: nameVal });
          successMsg = 'User profile updated in Firestore.';
        } catch (err) {
          errorMsg = err?.message || 'Could not update profile.';
        } finally {
          busyAction = false;
          render();
        }
      };
    }

    root.querySelectorAll('[data-open-cv]').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.openCv;
        const found = cvs.find((c) => c.id === id);
        if (!found?.cvData) return;
        const normalized = normalizeCVData({ ...found.cvData, id: found.id, templateId: found.templateId });
        saveCVToStorage(normalized);
        saveActiveCloudMeta({
          cloudCvId: found.id,
          localCvId: normalized.id,
          extractionId: found.extractionId || null,
        });
        navigate(`#/editor/${normalized.templateId}`);
      };
    });

    root.querySelectorAll('[data-del-cv]').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.delCv;
        if (!id || busyAction) return;
        busyAction = true;
        errorMsg = '';
        successMsg = '';
        render();
        try {
          await deleteSavedCV(id);
          const meta = loadActiveCloudMeta();
          if (meta.cloudCvId === id) {
            clearActiveCloudMeta();
          }
          cvs = cvs.filter((c) => c.id !== id);
          successMsg = 'Saved CV removed from Cloud Firestore.';
        } catch (err) {
          errorMsg = err?.message || 'Could not delete saved CV.';
        } finally {
          busyAction = false;
          render();
        }
      };
    });

    root.querySelectorAll('[data-open-ext]').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.openExt;
        const ext = extractions.find((x) => x.id === id);
        if (!ext) return;
        const source = ext.reviewedData || ext.extractedData || {};
        const mapped = mapBackendExtractToCVData(source, source.templateId || 'silicon-modern');
        saveCVToStorage(mapped);
        saveActiveCloudMeta({
          cloudCvId: null,
          localCvId: mapped.id,
          extractionId: ext.id,
        });
        navigate(`#/editor/${mapped.templateId}`);
      };
    });
  };

  const render = () => {
    if(disposed||!sessionCurrent(scope))return;
    const state = getAuthState();
    if (!state.user) {
      root.innerHTML = renderGuestView();
    } else if (!state.user.emailVerified) {
      root.innerHTML = renderUnverifiedView(state.user);
    } else {
      root.innerHTML = renderVerifiedDashboard(state.user);
    }
    bindEvents(state);
  };

  const unsubscribe = subscribeAuthState((state) => {
    if (state.user?.emailVerified && state.user.uid !== lastLoadedUid && !loading) {
      loadCloudData(state.user.uid);
    } else {
      if (!state.user) {
        lastLoadedUid = null;
        profile = null;
        cvs = [];
        extractions = [];
      }
      render();
    }
  });

  render();
  return () => {disposed=true;unsubscribe();profile=null;cvs=[];extractions=[];};
}

import {sessionSnapshot,sessionCurrent} from '../session-security.js';
