import { StudentEvaluation, User, EvaluationSignatureScope } from '../types';
import { calculateUTeMGrade } from '../constants';
import { UTEM_PORTFOLIO_SCHEMES, UTEM_WEEKLY_ASSESSMENTS, WeeklyAssessmentConfig, CourseAssessmentPart } from '../constants/utemWblRubrics';
import { StorageService } from '../services/storage';

const UTEM_LOGO_RELATIVE_PATH = '/assets/aistudio/LogoJawiUTeM_blue-011_dbc33ed6.png';

const getOriginHref = (): string => {
  try {
    return `${window.location.origin}/`;
  } catch {
    return '/';
  }
};

const getUtemLogoUrl = (): string => {
  try {
    return `${window.location.origin}${UTEM_LOGO_RELATIVE_PATH}`;
  } catch {
    return UTEM_LOGO_RELATIVE_PATH;
  }
};

const getDigitalSignaturePrintStyles = (): string => `
  * {
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .sig-digital-wrap {
    margin: 6px 0 6px 0;
  }
  .sig-canvas-display {
    min-height: 62px;
    height: 62px;
    border-bottom: 1px dashed #64748b;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    padding: 2px 4px;
    background: #ffffff;
    border-radius: 4px 4px 0 0;
    transition: box-shadow 0.25s ease, background-color 0.25s ease;
  }
  .sig-canvas-display.sig-just-saved {
    background-color: #ecfdf5 !important;
    box-shadow: 0 0 0 2px #10b981;
  }
  .sig-canvas-display img.sig-img {
    max-height: 56px;
    max-width: 100%;
    object-fit: contain;
    display: block;
  }
  .sig-empty-hint {
    font-size: 7.5pt;
    color: #94a3b8;
    font-style: italic;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .sig-tools {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 5px;
    background: transparent !important;
    color: inherit !important;
    padding: 0 !important;
    margin-bottom: 0 !important;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .sig-tool-btn {
    background: #eff6ff;
    color: #1e3a8a;
    border: 1px solid #bfdbfe;
    border-radius: 4px;
    padding: 4px 9px;
    font-size: 10px;
    font-weight: 700;
    cursor: pointer;
    line-height: 1.2;
  }
  .sig-tool-btn:hover {
    background: #dbeafe;
  }
  .sig-tool-btn.clear-btn {
    background: #fef2f2;
    color: #b91c1c;
    border-color: #fecaca;
  }
  .sig-tool-btn.clear-btn:hover {
    background: #fee2e2;
  }
  .sig-modal-backdrop {
    display: none;
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.65);
    z-index: 99999;
    align-items: center;
    justify-content: center;
    padding: 16px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .sig-modal-backdrop.open {
    display: flex;
  }
  .sig-modal-card {
    background: #ffffff;
    color: #0f172a;
    border-radius: 14px;
    width: 100%;
    max-width: 500px;
    padding: 20px;
    box-shadow: 0 24px 55px rgba(0, 0, 0, 0.32);
    position: relative;
    z-index: 100000;
  }
  .sig-modal-title {
    font-size: 15px;
    font-weight: 800;
    color: #1e3a8a;
    margin: 0 0 4px 0;
  }
  .sig-modal-sub {
    font-size: 11.5px;
    color: #475569;
    margin: 0 0 12px 0;
  }
  .sig-draw-pad {
    width: 100%;
    height: 175px;
    border: 2px dashed #94a3b8;
    border-radius: 8px;
    background: #ffffff;
    cursor: crosshair;
    touch-action: none;
    display: block;
    user-select: none;
    -webkit-user-select: none;
  }
  .sig-modal-error {
    display: none;
    margin-top: 8px;
    padding: 7px 10px;
    border-radius: 6px;
    background: #fef2f2;
    border: 1px solid #fecaca;
    color: #b91c1c;
    font-size: 11px;
    font-weight: 600;
  }
  .sig-modal-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    margin-top: 14px;
    gap: 8px;
  }
  .sig-modal-btn {
    border: none;
    border-radius: 7px;
    padding: 8px 14px;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
    line-height: 1.2;
  }
  .sig-modal-btn:active {
    transform: scale(0.98);
  }
  @media print {
    .no-print,
    .no-print-bar,
    .sig-hide-print,
    .sig-tools,
    .sig-empty-hint,
    .sig-modal-backdrop,
    .sig-toast {
      display: none !important;
    }
    .sig-canvas-display.sig-just-saved {
      background-color: #ffffff !important;
      box-shadow: none !important;
    }
  }
  .sig-toast {
    position: fixed;
    bottom: 20px;
    right: 20px;
    background: #065f46;
    color: #ffffff;
    padding: 10px 16px;
    border-radius: 10px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 12px;
    font-weight: 700;
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.25);
    z-index: 100001;
    display: none;
  }
`;

export interface SignaturePersistContext {
  evaluationId?: string;
  studentId?: string;
  studentMatric?: string;
  courseCode: string;
  scope: EvaluationSignatureScope;
  weekNumber?: number;
  trainerName?: string;
  lecturerName?: string;
}

const renderSignatureSlotHtml = (
  slotId: string,
  roleLabel: string,
  initialDataUrl?: string,
  syncGroup?: string,
  sigRole?: 'trainer' | 'lecturer'
): string => {
  const safeSrc = initialDataUrl && initialDataUrl.startsWith('data:image/') ? initialDataUrl : '';
  const safeRole = roleLabel.replace(/'/g, "\\'");
  const grp = syncGroup || '';
  const inferredRole = sigRole || (grp === 'trainer' || grp === 'lecturer' ? grp : (slotId.includes('trainer') ? 'trainer' : slotId.includes('lecturer') ? 'lecturer' : ''));
  const syncSuffix = grp ? ' (Semua Minggu)' : '';
  return `
    <div id="sig-slot-wrap-${slotId}" class="sig-digital-wrap" data-sig-slot="${slotId}" data-sig-group="${grp}" data-sig-role="${inferredRole}">
      <div id="sig-display-${slotId}" class="sig-canvas-display">
        <img
          id="sig-img-${slotId}"
          src="${safeSrc}"
          alt="Tandatangan Digital ${roleLabel}"
          class="sig-img"
          style="display: ${safeSrc ? 'block' : 'none'};"
        />
        <span
          id="sig-empty-${slotId}"
          class="sig-empty-hint"
          style="display: ${safeSrc ? 'none' : 'inline'};"
        >
          Ruangan Tandatangan Digital (${roleLabel})
        </span>
      </div>
      <div class="sig-tools sig-hide-print">
        <button type="button" class="sig-tool-btn" onclick="window.__openSigModal('${slotId}', '${safeRole}', '${grp}')">
          ✍️ Lukis Sign${syncSuffix}
        </button>
        <button type="button" class="sig-tool-btn" onclick="document.getElementById('sig-file-${slotId}').click()">
          📤 Upload Sign${syncSuffix}
        </button>
        <button type="button" class="sig-tool-btn clear-btn" onclick="window.__clearSigSlot('${slotId}', '${grp}')">
          Padam
        </button>
        <input
          type="file"
          id="sig-file-${slotId}"
          accept="image/png,image/jpeg,image/webp"
          style="display:none"
          onchange="window.__uploadSigSlot('${slotId}', this, '${grp}')"
        />
      </div>
    </div>
  `;
};

const getDigitalSignaturePrintScript = (persistContext?: SignaturePersistContext): string => {
  const serializedContext = persistContext ? JSON.stringify(persistContext).replace(/</g, '\\u003c') : 'null';
  return `
  <div id="sig-toast" class="sig-toast sig-hide-print"></div>
  <div id="sig-modal-backdrop" class="sig-modal-backdrop sig-hide-print" style="display:none;">
    <div id="sig-modal-card" class="sig-modal-card">
      <h4 id="sig-modal-title" class="sig-modal-title">Tandatangan Digital</h4>
      <p id="sig-modal-sub" class="sig-modal-sub">Lukis tandatangan anda di kanvas di bawah atau muat naik gambar tandatangan, kemudian tekan <strong>Simpan Tandatangan</strong>.</p>
      <canvas id="sig-draw-canvas" class="sig-draw-pad" width="460" height="175"></canvas>
      <div id="sig-modal-error" class="sig-modal-error">
        Sila lukis tandatangan anda pada kanvas di atas dahulu, atau pilih "Upload Gambar" untuk memuat naik imej tandatangan.
      </div>
      <div class="sig-modal-actions">
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button id="sig-btn-clear" type="button" class="sig-modal-btn" style="background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;" onclick="window.__clearSigCanvas()">Padam Kanvas</button>
          <button id="sig-btn-upload" type="button" class="sig-modal-btn" style="background:#eff6ff;color:#1e3a8a;border:1px solid #bfdbfe;" onclick="window.__triggerModalUpload()">📤 Upload Gambar</button>
          <input id="sig-modal-file" type="file" accept="image/png,image/jpeg,image/webp" style="display:none;" onchange="window.__handleModalFileUpload(this)" />
        </div>
        <div style="display:flex;gap:8px;">
          <button id="sig-btn-cancel" type="button" class="sig-modal-btn" style="background:#e2e8f0;color:#334155;" onclick="window.__closeSigModal()">Batal</button>
          <button id="sig-btn-save" type="button" class="sig-modal-btn" style="background:#1e3a8a;color:#ffffff;" onclick="window.__applySigCanvas()">Simpan Tandatangan</button>
        </div>
      </div>
    </div>
  </div>
  <script>
    (function() {
      var activeSlotId = null;
      var activeSyncGroup = '';
      var drawing = false;
      var hasDrawn = false;
      var toastTimer = null;
      var backdrop = document.getElementById('sig-modal-backdrop');
      var card = document.getElementById('sig-modal-card');
      var titleEl = document.getElementById('sig-modal-title');
      var subEl = document.getElementById('sig-modal-sub');
      var errorEl = document.getElementById('sig-modal-error');
      var toastEl = document.getElementById('sig-toast');
      var canvas = document.getElementById('sig-draw-canvas');
      var modalFileInput = document.getElementById('sig-modal-file');
      var ctx = canvas ? canvas.getContext('2d') : null;

      function showToast(msg) {
        if (!toastEl) return;
        toastEl.textContent = msg;
        toastEl.style.display = 'block';
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(function() {
          toastEl.style.display = 'none';
        }, 3200);
      }

      function hideError() {
        if (errorEl) errorEl.style.display = 'none';
      }

      function showError() {
        if (errorEl) errorEl.style.display = 'block';
      }

      function setupCtx() {
        if (!ctx) return;
        ctx.strokeStyle = '#0f2454';
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
      }

      function getCoordsFromClient(clientX, clientY) {
        var rect = canvas.getBoundingClientRect();
        var scaleX = rect.width > 0 ? (canvas.width / rect.width) : 1;
        var scaleY = rect.height > 0 ? (canvas.height / rect.height) : 1;
        return {
          x: (clientX - rect.left) * scaleX,
          y: (clientY - rect.top) * scaleY
        };
      }

      function startStroke(clientX, clientY) {
        if (!ctx || !canvas) return;
        setupCtx();
        var pt = getCoordsFromClient(clientX, clientY);
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(pt.x + 0.1, pt.y + 0.1);
        ctx.stroke();
        drawing = true;
        hasDrawn = true;
        hideError();
      }

      function moveStroke(clientX, clientY) {
        if (!drawing || !ctx || !canvas) return;
        var pt = getCoordsFromClient(clientX, clientY);
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
      }

      function endStroke() {
        drawing = false;
      }

      if (canvas && ctx) {
        if (window.PointerEvent) {
          canvas.addEventListener('pointerdown', function(e) {
            e.preventDefault();
            startStroke(e.clientX, e.clientY);
          });
          canvas.addEventListener('pointermove', function(e) {
            if (!drawing) return;
            e.preventDefault();
            moveStroke(e.clientX, e.clientY);
          });
          window.addEventListener('pointerup', endStroke);
          window.addEventListener('pointercancel', endStroke);
        } else {
          canvas.addEventListener('mousedown', function(e) {
            e.preventDefault();
            startStroke(e.clientX, e.clientY);
          });
          canvas.addEventListener('mousemove', function(e) {
            if (!drawing) return;
            e.preventDefault();
            moveStroke(e.clientX, e.clientY);
          });
          window.addEventListener('mouseup', endStroke);

          canvas.addEventListener('touchstart', function(e) {
            if (!e.touches || !e.touches[0]) return;
            e.preventDefault();
            startStroke(e.touches[0].clientX, e.touches[0].clientY);
          }, { passive: false });
          canvas.addEventListener('touchmove', function(e) {
            if (!drawing || !e.touches || !e.touches[0]) return;
            e.preventDefault();
            moveStroke(e.touches[0].clientX, e.touches[0].clientY);
          }, { passive: false });
          window.addEventListener('touchend', endStroke);
        }
      }

      if (backdrop) {
        backdrop.addEventListener('click', function(e) {
          if (e.target === backdrop) {
            window.__closeSigModal();
          }
        });
      }

      if (card) {
        card.addEventListener('click', function(e) {
          e.stopPropagation();
        });
      }

      window.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && backdrop && backdrop.style.display !== 'none') {
          window.__closeSigModal();
        }
      });

      function setSingleSlotSignature(slotId, dataUrl, highlight, scrollIntoView) {
        var img = document.getElementById('sig-img-' + slotId);
        var empty = document.getElementById('sig-empty-' + slotId);
        var displayBox = document.getElementById('sig-display-' + slotId);
        var slotWrap = document.getElementById('sig-slot-wrap-' + slotId);
        if (!img || !empty) return;
        if (dataUrl) {
          img.src = dataUrl;
          img.style.display = 'block';
          empty.style.display = 'none';
          if (highlight && displayBox) {
            displayBox.classList.add('sig-just-saved');
            setTimeout(function() {
              displayBox.classList.remove('sig-just-saved');
            }, 1800);
          }
          if (scrollIntoView && slotWrap && slotWrap.scrollIntoView) {
            try {
              slotWrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } catch (err) {}
          }
        } else {
          img.removeAttribute('src');
          img.style.display = 'none';
          empty.style.display = 'inline';
        }
      }

      var persistContext = ${serializedContext};

      function resolveSigRole(slotId, syncGroup) {
        if (syncGroup === 'trainer' || syncGroup === 'lecturer') return syncGroup;
        if (slotId) {
          var wrap = document.getElementById('sig-slot-wrap-' + slotId);
          var attr = wrap ? wrap.getAttribute('data-sig-role') : '';
          if (attr === 'trainer' || attr === 'lecturer') return attr;
          if (slotId.indexOf('trainer') !== -1) return 'trainer';
          if (slotId.indexOf('lecturer') !== -1) return 'lecturer';
        }
        return '';
      }

      function updateStatusBadge(role, hasSig) {
        var badge = document.getElementById('sig-status-badge-' + role);
        if (!badge) return;
        if (hasSig) {
          badge.style.background = '#059669';
          badge.style.color = '#ffffff';
          badge.textContent = role === 'trainer' ? '✓ Sign JI Kekal Disimpan' : '✓ Sign Pensyarah Kekal Disimpan';
        } else {
          badge.style.background = 'rgba(255,255,255,0.16)';
          badge.style.color = '#e2e8f0';
          badge.textContent = role === 'trainer' ? 'Sign JI: Belum' : 'Sign Pensyarah: Belum';
        }
      }

      function persistSignatureToParent(slotId, syncGroup, dataUrl) {
        var role = resolveSigRole(slotId, syncGroup);
        if (!role) return false;
        updateStatusBadge(role, Boolean(dataUrl));
        if (!persistContext) return false;
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage({
              type: 'WBL_SAVE_EVALUATION_SIGNATURE',
              context: persistContext,
              role: role,
              signatureDataUrl: dataUrl || null
            }, window.location.origin);
            return true;
          }
        } catch (err) {
          console.warn('Unable to post signature to opener:', err);
        }
        return false;
      }

      function applySignatureToTarget(slotId, syncGroup, dataUrl, highlightAndScroll) {
        var persisted = persistSignatureToParent(slotId, syncGroup, dataUrl);
        if (syncGroup) {
          var wraps = document.querySelectorAll('[data-sig-group="' + syncGroup + '"]');
          var count = 0;
          var primarySlot = slotId;
          for (var i = 0; i < wraps.length; i++) {
            var sid = wraps[i].getAttribute('data-sig-slot');
            if (!sid) continue;
            if (!primarySlot) primarySlot = sid;
            setSingleSlotSignature(sid, dataUrl, Boolean(dataUrl), sid === primarySlot && highlightAndScroll);
            count++;
          }
          if (dataUrl && count > 1) {
            showToast(persisted
              ? '✓ Tandatangan diterapkan ke semua ' + count + ' ruangan & disimpan kekal untuk Penyelaras!'
              : '✓ Tandatangan digital diterapkan secara automatik pada semua ' + count + ' ruangan penilaian!');
          } else if (dataUrl) {
            showToast(persisted
              ? '✓ Tandatangan digital berjaya disimpan kekal dalam borang untuk Penyelaras.'
              : '✓ Tandatangan digital berjaya diletakkan pada borang.');
          } else {
            showToast(persisted ? 'Tandatangan dipadam & dikemaskini dalam borang.' : 'Tandatangan dipadam.');
          }
        } else if (slotId) {
          setSingleSlotSignature(slotId, dataUrl, highlightAndScroll, highlightAndScroll);
          if (dataUrl) {
            showToast(persisted
              ? '✓ Tandatangan digital berjaya disimpan kekal dalam borang untuk Penyelaras.'
              : '✓ Tandatangan digital berjaya diletakkan pada borang.');
          } else {
            showToast(persisted ? 'Tandatangan dipadam & dikemaskini dalam borang.' : 'Tandatangan dipadam.');
          }
        }
      }

      function processImageFile(file, targetSlotId, targetSyncGroup, closeModalAfter) {
        if (!file || (!targetSlotId && !targetSyncGroup)) return;
        var reader = new FileReader();
        reader.onload = function() {
          var img = new Image();
          img.onload = function() {
            var maxW = 440, maxH = 160;
            var ratio = Math.min(maxW / img.width, maxH / img.height, 1);
            var w = Math.max(1, Math.round(img.width * ratio));
            var h = Math.max(1, Math.round(img.height * ratio));
            var off = document.createElement('canvas');
            off.width = w;
            off.height = h;
            var octx = off.getContext('2d');
            if (octx) {
              octx.clearRect(0, 0, w, h);
              octx.drawImage(img, 0, 0, w, h);
              var dataUrl = off.toDataURL('image/png');
              if (closeModalAfter) {
                window.__closeSigModal();
              }
              applySignatureToTarget(targetSlotId, targetSyncGroup, dataUrl, true);
            }
          };
          img.src = String(reader.result || '');
        };
        reader.readAsDataURL(file);
      }

      window.__openSigModal = function(slotId, label, syncGroup) {
        activeSlotId = slotId || '';
        activeSyncGroup = syncGroup || '';
        drawing = false;
        hasDrawn = false;
        hideError();
        if (titleEl) {
          titleEl.textContent = 'Tandatangan Digital — ' + label;
        }
        if (subEl) {
          subEl.innerHTML = activeSyncGroup
            ? 'Lukis tandatangan anda sekali di bawah atau muat naik gambar sign. Selepas tekan <strong>Simpan Tandatangan</strong>, sign akan terus dipaparkan pada <strong>semua minggu penilaian</strong>.'
            : 'Lukis tandatangan anda di kanvas di bawah atau muat naik gambar tandatangan, kemudian tekan <strong>Simpan Tandatangan</strong>.';
        }
        if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (backdrop) {
          backdrop.classList.add('open');
          backdrop.style.display = 'flex';
        }
      };

      window.__closeSigModal = function() {
        drawing = false;
        if (backdrop) {
          backdrop.classList.remove('open');
          backdrop.style.display = 'none';
        }
        activeSlotId = null;
        activeSyncGroup = '';
      };

      window.__clearSigCanvas = function() {
        if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
        hasDrawn = false;
        hideError();
      };

      window.__applySigCanvas = function() {
        if (!canvas) return;
        if (!hasDrawn) {
          showError();
          return;
        }
        var targetSlot = activeSlotId;
        var targetGroup = activeSyncGroup;
        var dataUrl = canvas.toDataURL('image/png');
        window.__closeSigModal();
        if (targetSlot || targetGroup) {
          applySignatureToTarget(targetSlot, targetGroup, dataUrl, true);
        }
      };

      window.__triggerModalUpload = function() {
        if (modalFileInput) modalFileInput.click();
      };

      window.__handleModalFileUpload = function(input) {
        var file = input && input.files && input.files[0];
        var targetSlot = activeSlotId;
        var targetGroup = activeSyncGroup;
        if (file && (targetSlot || targetGroup)) {
          processImageFile(file, targetSlot, targetGroup, true);
        }
        if (input) input.value = '';
      };

      window.__clearSigSlot = function(slotId, syncGroup) {
        applySignatureToTarget(slotId, syncGroup || '', '', false);
      };

      window.__uploadSigSlot = function(slotId, input, syncGroup) {
        var file = input && input.files && input.files[0];
        if (file) {
          processImageFile(file, slotId, syncGroup || '', false);
        }
        if (input) input.value = '';
      };
    })();
  </script>
`;
};

export const generateEvaluationPrint = (
  evaluation: StudentEvaluation,
  language: 'ms' | 'en' = 'ms'
) => {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert(language === 'ms' 
      ? "Tetingkap pop-up telah disekat. Sila benarkan pop-up pada pelayar web anda." 
      : "Pop-up blocked. Please allow pop-ups for this site.");
    return;
  }

  const scores = evaluation.scores || {
    taskKnowledge: 0, workQuality: 0, problemSolving: 0, toolCompetency: 0,
    punctuality: 0, communication: 0, workEthics: 0, adaptability: 0,
    logbookQuality: 0, reflectionQuality: 0
  };

  const statusBadge = () => {
    if (evaluation.status === 'verified_by_lecturer') {
      return `
        <div class="status-box status-verified">
          <span class="status-icon">✓</span>
          <strong>${language === 'ms' ? 'DISAHKAN OLEH PENSYARAH KURSUS' : 'VERIFIED BY COURSE LECTURER'}</strong>
          <div style="font-size: 8.5pt; margin-top: 2px;">
            ${evaluation.verifiedAt ? new Date(evaluation.verifiedAt).toLocaleString('ms-MY', { dateStyle: 'medium', timeStyle: 'short' }) : ''}
          </div>
        </div>
      `;
    }
    if (evaluation.status === 'submitted_by_trainer') {
      return `
        <div class="status-box status-submitted">
          <strong>${language === 'ms' ? 'TELAH DINILAI JURULATIH (MENUNGGU PENGESAHAN PENSYARAH)' : 'EVALUATED BY TRAINER (PENDING LECTURER VERIFICATION)'}</strong>
          <div style="font-size: 8.5pt; margin-top: 2px;">
            ${evaluation.submittedAt ? new Date(evaluation.submittedAt).toLocaleString('ms-MY', { dateStyle: 'medium', timeStyle: 'short' }) : ''}
          </div>
        </div>
      `;
    }
    if (evaluation.status === 'revision_requested') {
      return `
        <div class="status-box status-revision">
          <strong>${language === 'ms' ? 'SEMAKAN SEMULA DIPERLUKAN' : 'REVISION REQUESTED'}</strong>
        </div>
      `;
    }
    return `
      <div class="status-box status-draft">
        <strong>${language === 'ms' ? 'DRAF PENILAIAN' : 'DRAFT EVALUATION'}</strong>
      </div>
    `;
  };

  const utemLogoUrl = getUtemLogoUrl();
  const originHref = getOriginHref();

  const htmlContent = `
    <!DOCTYPE html>
    <html lang="ms">
    <head>
      <meta charset="UTF-8">
      <base href="${originHref}">
      <title>Borang Penilaian Prestasi Industri Pelajar - ${evaluation.studentName} (${evaluation.courseCode})</title>
      <style>
        ${getDigitalSignaturePrintStyles()}
        @page {
          size: A4;
          margin: 12mm 15mm;
        }

        body {
          font-family: 'Times New Roman', Times, serif;
          font-size: 10pt;
          line-height: 1.35;
          color: #111827;
          background: #ffffff;
          margin: 0;
          padding: 0;
        }

        .no-print-bar {
          background: #1e3a8a;
          color: #ffffff;
          padding: 10px 20px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 12px;
          position: sticky;
          top: 0;
          z-index: 1000;
          box-shadow: 0 2px 8px rgba(0,0,0,0.15);
        }

        .btn-print {
          background: #ffffff;
          color: #1e3a8a;
          border: none;
          padding: 6px 16px;
          border-radius: 6px;
          font-weight: bold;
          cursor: pointer;
        }

        .container {
          max-width: 210mm;
          margin: 0 auto;
          padding: 15px 25px;
        }

        .header-table {
          width: 100%;
          border-bottom: 2.5px solid #1e3a8a;
          padding-bottom: 8px;
          margin-bottom: 12px;
        }

        .utem-logo {
          width: 138px;
          max-width: 138px;
          height: auto;
          display: block;
          object-fit: contain;
        }

        .header-title {
          text-align: center;
          vertical-align: middle;
        }

        .univ-name {
          font-size: 13pt;
          font-weight: bold;
          color: #1e3a8a;
          letter-spacing: 0.5px;
          margin: 0;
          text-transform: uppercase;
        }

        .faculty-name {
          font-size: 10.5pt;
          font-weight: bold;
          color: #374151;
          margin: 2px 0 0 0;
        }

        .program-name {
          font-size: 9pt;
          color: #4b5563;
          margin: 2px 0 0 0;
        }

        .doc-title-banner {
          background: #1e3a8a;
          color: #ffffff;
          text-align: center;
          padding: 5px;
          font-size: 11pt;
          font-weight: bold;
          letter-spacing: 0.8px;
          margin: 10px 0;
          text-transform: uppercase;
          border-radius: 3px;
        }

        .info-card {
          width: 100%;
          border: 1px solid #9ca3af;
          border-collapse: collapse;
          margin-bottom: 12px;
          font-size: 9pt;
        }

        .info-card td {
          padding: 4px 8px;
          border: 1px solid #d1d5db;
        }

        .info-label {
          background: #f3f4f6;
          font-weight: bold;
          width: 22%;
          color: #374151;
        }

        .info-val {
          width: 28%;
          color: #111827;
        }

        .status-box {
          padding: 6px 12px;
          border-radius: 4px;
          text-align: center;
          margin-bottom: 12px;
          font-size: 9.5pt;
        }

        .status-verified {
          background: #ecfdf5;
          border: 1.5px solid #059669;
          color: #065f46;
        }

        .status-submitted {
          background: #eff6ff;
          border: 1.5px solid #2563eb;
          color: #1e40af;
        }

        .status-revision {
          background: #fffbeb;
          border: 1.5px solid #d97706;
          color: #92400e;
        }

        .status-draft {
          background: #f3f4f6;
          border: 1.5px solid #9ca3af;
          color: #4b5563;
        }

        .section-header {
          background: #e5e7eb;
          font-weight: bold;
          font-size: 9.5pt;
          padding: 5px 8px;
          border-top: 1px solid #9ca3af;
          border-bottom: 1px solid #9ca3af;
          margin-top: 10px;
          color: #1f2937;
        }

        .rubric-table {
          width: 100%;
          border-collapse: collapse;
          margin-bottom: 10px;
          font-size: 8.5pt;
        }

        .rubric-table th, .rubric-table td {
          border: 1px solid #9ca3af;
          padding: 4px 6px;
        }

        .rubric-table th {
          background: #f9fafb;
          font-weight: bold;
          text-align: center;
          color: #1f2937;
        }

        .score-val {
          text-align: center;
          font-weight: bold;
          font-size: 10pt;
        }

        .subtotal-row {
          background: #f3f4f6;
          font-weight: bold;
        }

        .grand-total-box {
          background: #eff6ff;
          border: 2px solid #1e3a8a;
          padding: 8px 12px;
          margin: 12px 0;
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-radius: 4px;
        }

        .grand-score {
          font-size: 16pt;
          font-weight: bold;
          color: #1e3a8a;
        }

        .grand-grade {
          font-size: 16pt;
          font-weight: bold;
          color: #059669;
          background: #ffffff;
          padding: 2px 10px;
          border-radius: 4px;
          border: 1px solid #10b981;
        }

        .comment-box {
          border: 1px solid #9ca3af;
          padding: 6px 10px;
          min-height: 45px;
          font-size: 9pt;
          background: #fafafa;
          margin-bottom: 8px;
        }

        .signature-grid {
          display: flex;
          justify-content: space-between;
          gap: 20px;
          margin-top: 15px;
          page-break-inside: avoid;
        }

        .sig-block {
          width: 48%;
          border: 1px solid #9ca3af;
          padding: 8px 12px;
          font-size: 8.5pt;
          border-radius: 3px;
        }

        .sig-title {
          font-weight: bold;
          border-bottom: 1px solid #d1d5db;
          padding-bottom: 3px;
          margin-bottom: 6px;
          color: #1e3a8a;
          text-transform: uppercase;
        }

        .sig-line {
          height: 35px;
          border-bottom: 1px dashed #6b7280;
          margin-bottom: 4px;
        }

        .footer-note {
          font-size: 7.5pt;
          color: #6b7280;
          text-align: center;
          margin-top: 15px;
          border-top: 1px solid #e5e7eb;
          padding-top: 5px;
        }

        @media print {
          .no-print-bar {
            display: none !important;
          }
          body {
            background: #ffffff;
          }
          .container {
            padding: 0;
          }
        }
      </style>
    </head>
    <body>
      <div class="no-print-bar">
        <span><strong>Borang Penilaian Prestasi Industri Pelajar (WBL)</strong> • ${evaluation.studentName} (${evaluation.courseCode})</span>
        <button class="btn-print" onclick="window.print()">CETAK / SIMPAN SEBAGAI PDF</button>
      </div>

      <div class="container">
        <!-- Header with Logo -->
        <table class="header-table">
          <tr>
            <td style="width: 145px; vertical-align: middle;">
              <img src="${utemLogoUrl}" alt="Logo Rasmi UTeM" class="utem-logo" />
            </td>
            <td class="header-title">
              <h1 class="univ-name">UNIVERSITI TEKNIKAL MALAYSIA MELAKA</h1>
              <h2 class="faculty-name">FAKULTI PENGURUSAN TEKNOLOGI DAN TEKNOUSAHAWANAN (FPTT)</h2>
              <p class="program-name">PROGRAM WORK-BASED LEARNING (WBL) 2u2i • SESI AKADEMIK 2026/2027</p>
            </td>
            <td style="width: 90px; text-align: right; vertical-align: top; font-size: 8pt; color: #4b5563;">
              <strong>FPTT-WBL-EVAL</strong><br/>
              Sem. 7 / 8
            </td>
          </tr>
        </table>

        <!-- Document Title Banner -->
        <div class="doc-title-banner">
          BORANG PENILAIAN PRESTASI INDUSTRI PELAJAR (INDUSTRY PERFORMANCE EVALUATION FORM)
        </div>

        <!-- Verification Status Banner -->
        ${statusBadge()}

        <!-- Student & Course Info Card -->
        <table class="info-card">
          <tr>
            <td class="info-label">Nama Pelajar:</td>
            <td class="info-val"><strong>${evaluation.studentName}</strong></td>
            <td class="info-label">Kod & Nama Kursus:</td>
            <td class="info-val"><strong>${evaluation.courseCode}</strong> - ${evaluation.courseName}</td>
          </tr>
          <tr>
            <td class="info-label">No. Matrik:</td>
            <td class="info-val font-mono">${evaluation.studentMatric}</td>
            <td class="info-label">Pensyarah Kursus:</td>
            <td class="info-val">${evaluation.lecturerName || 'Penyelaras Kursus FPTT'}</td>
          </tr>
          <tr>
            <td class="info-label">Program Pengajian:</td>
            <td class="info-val">${evaluation.studentProgram}</td>
            <td class="info-label">Jurulatih Industri:</td>
            <td class="info-val"><strong>${evaluation.trainerName}</strong> (${evaluation.trainerPosition || 'Jurulatih Industri'})</td>
          </tr>
          <tr>
            <td class="info-label">Syarikat Penempatan:</td>
            <td class="info-val" colspan="3">${evaluation.companyName} ${evaluation.companyAddress ? `• ${evaluation.companyAddress}` : ''}</td>
          </tr>
        </table>

        <!-- RUBRIC TABLE -->
        <!-- Part A: Kemahiran Teknikal -->
        <div class="section-header">BAHAGIAN A: KEMAHIRAN TEKNIKAL & PELAKSANAAN TUGASAN (40 MARKAH)</div>
        <table class="rubric-table">
          <thead>
            <tr>
              <th style="width: 6%;">No.</th>
              <th style="width: 58%; text-align: left;">Kriteria Penilaian Prestasi Industri</th>
              <th style="width: 18%;">Skala Rubrik</th>
              <th style="width: 18%;">Markah Diperoleh</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="text-align: center;">1.</td>
              <td>
                <strong>Pengetahuan & Pemahaman Tugasan Kerja (Task Knowledge)</strong><br/>
                <span style="color: #6b7280; font-size: 7.5pt;">Memahami prinsip, skop kerja, dan konsep teori yang diaplikasikan dalam tugasan harian industri.</span>
              </td>
              <td style="text-align: center;">0 - 10</td>
              <td class="score-val">${scores.taskKnowledge || 0} / 10</td>
            </tr>
            <tr>
              <td style="text-align: center;">2.</td>
              <td>
                <strong>Kualiti & Ketepatan Hasil Kerja (Work Quality & Accuracy)</strong><br/>
                <span style="color: #6b7280; font-size: 7.5pt;">Menghasilkan kerja yang teliti, memenuhi standard kualiti industri, serta meminimumkan kesilapan.</span>
              </td>
              <td style="text-align: center;">0 - 10</td>
              <td class="score-val">${scores.workQuality || 0} / 10</td>
            </tr>
            <tr>
              <td style="text-align: center;">3.</td>
              <td>
                <strong>Keupayaan Menyelesaikan Masalah & Inisiatif (Problem Solving & Initiative)</strong><br/>
                <span style="color: #6b7280; font-size: 7.5pt;">Mampu menganalisis isu operasi dan mencadangkan penyelesaian secara proaktif tanpa bergantung sepenuhnya.</span>
              </td>
              <td style="text-align: center;">0 - 10</td>
              <td class="score-val">${scores.problemSolving || 0} / 10</td>
            </tr>
            <tr>
              <td style="text-align: center;">4.</td>
              <td>
                <strong>Kecekapan Penggunaan Alatan, Sistem & Teknologi (Tools & Systems Competency)</strong><br/>
                <span style="color: #6b7280; font-size: 7.5pt;">Cekap mengendalikan perisian, mesin, sistem IT atau alatan kerja khusus yang digunakan organisasi.</span>
              </td>
              <td style="text-align: center;">0 - 10</td>
              <td class="score-val">${scores.toolCompetency || 0} / 10</td>
            </tr>
            <tr class="subtotal-row">
              <td colspan="3" style="text-align: right; padding-right: 12px;">SUBJUMLAH BAHAGIAN A (MAKSIMUM 40 MARKAH):</td>
              <td class="score-val" style="color: #1e3a8a;">${evaluation.technicalSubtotal || 0} / 40</td>
            </tr>
          </tbody>
        </table>

        <!-- Part B: Kemahiran Insaniah -->
        <div class="section-header">BAHAGIAN B: KEMAHIRAN INSANIAH & PROFESIONALISME (40 MARKAH)</div>
        <table class="rubric-table">
          <thead>
            <tr>
              <th style="width: 6%;">No.</th>
              <th style="width: 58%; text-align: left;">Kriteria Penilaian Prestasi Industri</th>
              <th style="width: 18%;">Skala Rubrik</th>
              <th style="width: 18%;">Markah Diperoleh</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="text-align: center;">1.</td>
              <td>
                <strong>Disiplin, Kedatangan & Ketepatan Masa (Punctuality & Attendance)</strong><br/>
                <span style="color: #6b7280; font-size: 7.5pt;">Mematuhi waktu kerja, hadir secara konsisten, menepati masa mesyuarat dan penyerahan tugasan.</span>
              </td>
              <td style="text-align: center;">0 - 10</td>
              <td class="score-val">${scores.punctuality || 0} / 10</td>
            </tr>
            <tr>
              <td style="text-align: center;">2.</td>
              <td>
                <strong>Komunikasi & Kerjasama Berpasukan (Communication & Teamwork)</strong><br/>
                <span style="color: #6b7280; font-size: 7.5pt;">Berkomunikasi secara sopan dan jelas, berkolaborasi dengan rakan sekerja serta menerima bimbingan.</span>
              </td>
              <td style="text-align: center;">0 - 10</td>
              <td class="score-val">${scores.communication || 0} / 10</td>
            </tr>
            <tr>
              <td style="text-align: center;">3.</td>
              <td>
                <strong>Etika Kerja, Integriti & Pematuhan SOP Keselamatan (Ethics & Safety Compliance)</strong><br/>
                <span style="color: #6b7280; font-size: 7.5pt;">Amanah menjaga kerahsiaan data syarikat, mematuhi peraturan keselamatan dan kod etika organisasi.</span>
              </td>
              <td style="text-align: center;">0 - 10</td>
              <td class="score-val">${scores.workEthics || 0} / 10</td>
            </tr>
            <tr>
              <td style="text-align: center;">4.</td>
              <td>
                <strong>Kebolehsuaian & Sikap Terhadap Pembelajaran (Adaptability & Willingness to Learn)</strong><br/>
                <span style="color: #6b7280; font-size: 7.5pt;">Bersikap terbuka terhadap maklum balas, cepat menyesuaikan diri dengan budaya kerja syarikat.</span>
              </td>
              <td style="text-align: center;">0 - 10</td>
              <td class="score-val">${scores.adaptability || 0} / 10</td>
            </tr>
            <tr class="subtotal-row">
              <td colspan="3" style="text-align: right; padding-right: 12px;">SUBJUMLAH BAHAGIAN B (MAKSIMUM 40 MARKAH):</td>
              <td class="score-val" style="color: #1e3a8a;">${evaluation.softSkillsSubtotal || 0} / 40</td>
            </tr>
          </tbody>
        </table>

        <!-- Part C: Buku Log Latihan -->
        <div class="section-header">BAHAGIAN C: BUKU LOG LATIHAN & DOKUMENTASI (20 MARKAH)</div>
        <table class="rubric-table">
          <thead>
            <tr>
              <th style="width: 6%;">No.</th>
              <th style="width: 58%; text-align: left;">Kriteria Penilaian Prestasi Industri</th>
              <th style="width: 18%;">Skala Rubrik</th>
              <th style="width: 18%;">Markah Diperoleh</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="text-align: center;">1.</td>
              <td>
                <strong>Konsistensi & Ketelitian Rekod Buku Log Harian (Logbook Regularity)</strong><br/>
                <span style="color: #6b7280; font-size: 7.5pt;">Merekod aktiviti setiap hari secara teratur, lengkap dengan masa kerja dan deskripsi tugasan.</span>
              </td>
              <td style="text-align: center;">0 - 10</td>
              <td class="score-val">${scores.logbookQuality || 0} / 10</td>
            </tr>
            <tr>
              <td style="text-align: center;">2.</td>
              <td>
                <strong>Refleksi Mingguan & Kemahiran Diperoleh (Weekly Reflection & Learning Outcomes)</strong><br/>
                <span style="color: #6b7280; font-size: 7.5pt;">Menghuraikan kemahiran teknikal yang diperoleh dan cabaran industri yang berjaya ditangani.</span>
              </td>
              <td style="text-align: center;">0 - 10</td>
              <td class="score-val">${scores.reflectionQuality || 0} / 10</td>
            </tr>
            <tr class="subtotal-row">
              <td colspan="3" style="text-align: right; padding-right: 12px;">SUBJUMLAH BAHAGIAN C (MAKSIMUM 20 MARKAH):</td>
              <td class="score-val" style="color: #1e3a8a;">${evaluation.logbookSubtotal || 0} / 20</td>
            </tr>
          </tbody>
        </table>

        <!-- GRAND TOTAL SCORE & GRADE BANNER -->
        <div class="grand-total-box">
          <div>
            <div style="font-size: 9pt; text-transform: uppercase; color: #4b5563; font-weight: bold;">
              Jumlah Keseluruhan Markah (Bahagian A + B + C):
            </div>
            <div class="grand-score">
              ${evaluation.totalScore || 0} <span style="font-size: 11pt; color: #4b5563;">/ 100 MARKAH</span>
            </div>
          </div>
          <div style="text-align: right;">
            <div style="font-size: 9pt; text-transform: uppercase; color: #4b5563; font-weight: bold; margin-bottom: 2px;">
              Gred Penilaian UTeM:
            </div>
            <span class="grand-grade">
              GRED ${evaluation.grade || 'A'}
            </span>
          </div>
        </div>

        <!-- Ulasan Jurulatih Industri -->
        <div style="margin-top: 8px;">
          <strong style="font-size: 8.5pt; color: #374151;">ULASAN & CADANGAN JURULATIH INDUSTRI:</strong>
          <div class="comment-box">
            ${evaluation.trainerComments ? `"${evaluation.trainerComments}"` : 'Tiada ulasan tambahan diberikan.'}
            ${evaluation.trainerRecommendation ? `<br/><strong>Cadangan Kerjaya:</strong> ${evaluation.trainerRecommendation}` : ''}
          </div>
        </div>

        <!-- Ulasan Pensyarah Kursus (Jika ada) -->
        ${evaluation.lecturerComments ? `
          <div style="margin-top: 6px;">
            <strong style="font-size: 8.5pt; color: #1e3a8a;">ULASAN & PENGESAHAN PENSYARAH KURSUS (UTeM):</strong>
            <div class="comment-box" style="background: #eff6ff; border-color: #93c5fd;">
              "${evaluation.lecturerComments}"
            </div>
          </div>
        ` : ''}

        <!-- SIGNATURES BLOCK -->
        <div class="signature-grid">
          <!-- Industry Trainer Block -->
          <div class="sig-block">
            <div class="sig-title">PERAKUAN JURULATIH INDUSTRI (INDUSTRY COACH)</div>
            <p style="font-size: 7.5pt; color: #4b5563; margin-top: 0;">
              Saya memperakui bahawa penilaian ini dibuat secara objektif berdasarkan prestasi harian sebenar pelajar di organisasi.
            </p>
            ${renderSignatureSlotHtml('eval-trainer', 'Jurulatih Industri', evaluation.trainerSignature || StorageService.getFormSignatures({ studentId: evaluation.studentId, studentMatric: evaluation.studentMatric, courseCode: evaluation.courseCode, scope: 'comprehensive' })?.trainerSignature, undefined, 'trainer')}
            <div><strong>Nama:</strong> ${evaluation.trainerName}</div>
            <div><strong>Jawatan:</strong> ${evaluation.trainerPosition || 'Jurulatih Industri'}</div>
            <div><strong>Syarikat:</strong> ${evaluation.companyName}</div>
            <div><strong>Tarikh Penilaian:</strong> ${evaluation.submittedAt ? new Date(evaluation.submittedAt).toLocaleDateString('ms-MY') : '-'}</div>
            <div style="margin-top: 6px; font-size: 7.5pt; color: #9ca3af; text-align: center; border: 1px dashed #d1d5db; padding: 4px;">
              [ Cop Rasmi Syarikat / Organisasi Penempatan ]
            </div>
          </div>

          <!-- Course Lecturer Block -->
          <div class="sig-block">
            <div class="sig-title">PENGESAHAN PENSYARAH KURSUS (COURSE LECTURER)</div>
            <p style="font-size: 7.5pt; color: #4b5563; margin-top: 0;">
              Saya telah menyemak dan menentusahkan markah penilaian industri ini bagi tujuan penggredan akademik kursus WBL.
            </p>
            ${renderSignatureSlotHtml('eval-lecturer', 'Pensyarah Kursus', evaluation.lecturerSignature || StorageService.getFormSignatures({ studentId: evaluation.studentId, studentMatric: evaluation.studentMatric, courseCode: evaluation.courseCode, scope: 'comprehensive' })?.lecturerSignature, undefined, 'lecturer')}
            <div><strong>Nama Pensyarah:</strong> ${evaluation.verifiedByLecturerName || evaluation.lecturerName || 'Pensyarah Kursus FPTT'}</div>
            <div><strong>Jawatan:</strong> Pensyarah Kursus / Penyelaras WBL</div>
            <div><strong>Fakulti:</strong> FPTT, UTeM</div>
            <div><strong>Tarikh Pengesahan:</strong> ${evaluation.verifiedAt ? new Date(evaluation.verifiedAt).toLocaleDateString('ms-MY') : (evaluation.status === 'verified_by_lecturer' ? 'Disahkan' : 'Menunggu Pengesahan')}</div>
            <div style="margin-top: 6px; font-size: 7.5pt; color: #9ca3af; text-align: center; border: 1px dashed #d1d5db; padding: 4px;">
              [ Cop Rasmi Fakulti Pengurusan Teknologi & Teknousahawanan ]
            </div>
          </div>
        </div>

        <div class="footer-note">
          Dokumen rasmi dijana melalui Sistem Pengurusan Work-Based Learning (WBL) Fakulti Pengurusan Teknologi dan Teknousahawanan, Universiti Teknikal Malaysia Melaka (UTeM).
        </div>
      </div>
      ${getDigitalSignaturePrintScript({
        evaluationId: evaluation.id && !evaluation.id.startsWith('temp_') ? evaluation.id : undefined,
        studentId: evaluation.studentId,
        studentMatric: evaluation.studentMatric,
        courseCode: evaluation.courseCode,
        scope: 'comprehensive',
        trainerName: evaluation.trainerName,
        lecturerName: evaluation.verifiedByLecturerName || evaluation.lecturerName
      })}
    </body>
    </html>
  `;

  printWindow.document.open();
  printWindow.document.write(htmlContent);
  printWindow.document.close();
};

export interface CourseStudentGradeRecord {
  studentMatric: string;
  studentName: string;
  studentProgram: string;
  companyName: string;
  trainerName: string;
  technicalSubtotal: number;
  softSkillsSubtotal: number;
  logbookSubtotal: number;
  totalScore: number;
  grade: string;
  status: 'verified_by_lecturer' | 'submitted_by_trainer' | 'draft' | 'unassessed' | 'revision_requested';
  verifiedAt?: string;
}

export const generateCourseGradeSummaryPrint = (
  courseInfo: {
    courseCode: string;
    courseName: string;
    semester?: string;
    creditHours?: number;
    lecturerName: string;
    lecturerStaffId?: string;
    lecturerSignature?: string;
    coordinatorSignature?: string;
  },
  records: CourseStudentGradeRecord[],
  language: 'ms' | 'en' = 'ms'
) => {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert(language === 'ms' 
      ? "Tetingkap pop-up telah disekat. Sila benarkan pop-up pada pelayar web anda." 
      : "Pop-up blocked. Please allow pop-ups for this site.");
    return;
  }

  const verifiedRecords = records.filter(r => r.status === 'verified_by_lecturer');
  const avgScore = verifiedRecords.length > 0 
    ? (verifiedRecords.reduce((sum, r) => sum + r.totalScore, 0) / verifiedRecords.length).toFixed(1)
    : '0';

  const rowsHtml = records.map((r, i) => {
    const statusText = 
      r.status === 'verified_by_lecturer' ? '<span style="color:#059669;font-weight:bold;">Disahkan</span>' :
      r.status === 'submitted_by_trainer' ? '<span style="color:#d97706;font-weight:bold;">Menunggu Pensyarah</span>' :
      r.status === 'revision_requested' ? '<span style="color:#dc2626;font-weight:bold;">Semakan Semula</span>' :
      r.status === 'draft' ? '<span style="color:#4b5563;">Draf</span>' :
      '<span style="color:#9ca3af;font-style:italic;">Belum Dinilai</span>';

    return `
      <tr>
        <td style="text-align: center;">${i + 1}</td>
        <td><strong>${r.studentMatric}</strong></td>
        <td>
          <div style="font-weight: bold; color: #1e293b;">${r.studentName}</div>
          <div style="font-size: 8pt; color: #64748b;">${r.studentProgram || '-'}</div>
        </td>
        <td>
          <div style="font-size: 8.5pt;">${r.companyName || '-'}</div>
          <div style="font-size: 7.5pt; color: #64748b;">Jurulatih: ${r.trainerName || '-'}</div>
        </td>
        <td style="text-align: center;">${r.status !== 'unassessed' ? r.technicalSubtotal : '-'}</td>
        <td style="text-align: center;">${r.status !== 'unassessed' ? r.softSkillsSubtotal : '-'}</td>
        <td style="text-align: center;">${r.status !== 'unassessed' ? r.logbookSubtotal : '-'}</td>
        <td style="text-align: center; font-weight: bold; font-size: 10pt; color: #1e3a8a;">
          ${r.status !== 'unassessed' ? r.totalScore : '-'}
        </td>
        <td style="text-align: center; font-weight: bold; font-size: 10pt; color: #b45309;">
          ${r.status !== 'unassessed' ? r.grade : '-'}
        </td>
        <td style="text-align: center; font-size: 8.5pt;">${statusText}</td>
      </tr>
    `;
  }).join('');

  const utemLogoUrl = getUtemLogoUrl();
  const originHref = getOriginHref();

  const html = `
    <!DOCTYPE html>
    <html lang="ms">
    <head>
      <meta charset="UTF-8" />
      <base href="${originHref}" />
      <title>Ringkasan Markah Kursus WBL - ${courseInfo.courseCode}</title>
      <style>
        ${getDigitalSignaturePrintStyles()}
        @page { size: A4 landscape; margin: 12mm; }
        body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 9pt; color: #1e293b; margin: 0; padding: 10px; }
        .header { display: flex; align-items: center; justify-content: space-between; gap: 16px; border-bottom: 2px solid #1e3a8a; padding-bottom: 10px; margin-bottom: 12px; }
        .header-brand { display: flex; align-items: center; gap: 14px; }
        .header-logo { height: 56px; width: auto; object-fit: contain; display: block; }
        .header-title { font-size: 13pt; font-weight: 800; color: #1e3a8a; }
        .meta-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 6px; margin-bottom: 14px; }
        .meta-item { font-size: 8.5pt; }
        .meta-item strong { display: block; color: #475569; font-size: 7.5pt; text-transform: uppercase; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 15px; }
        th { background: #1e3a8a; color: white; padding: 6px 8px; font-size: 8.5pt; text-align: left; border: 1px solid #cbd5e1; }
        td { padding: 5px 8px; border: 1px solid #e2e8f0; }
        tr:nth-child(even) { background-color: #f8fafc; }
        .stats-bar { display: flex; gap: 20px; font-size: 8.5pt; background: #eff6ff; padding: 8px 12px; border-radius: 6px; border: 1px solid #bfdbfe; margin-bottom: 15px; }
        .sig-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 25px; page-break-inside: avoid; }
        .sig-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 14px; font-size: 8.5pt; }
        @media print {
          .no-print { display: none !important; }
          body { padding: 0; }
        }
      </style>
    </head>
    <body>
      <div class="no-print" style="margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; background: #1e3a8a; color: white; padding: 8px 16px; border-radius: 6px;">
        <span><strong>Ringkasan Markah Kursus WBL</strong> • ${courseInfo.courseCode} - ${courseInfo.courseName}</span>
        <button onclick="window.print()" style="padding: 6px 16px; background: #ffffff; color: #1e3a8a; border: none; border-radius: 6px; font-weight: bold; cursor: pointer;">
          CETAK / SIMPAN SEBAGAI PDF
        </button>
      </div>

      <div class="header">
        <div class="header-brand">
          <img src="${utemLogoUrl}" alt="Logo Rasmi UTeM" class="header-logo" />
          <div>
            <div style="font-size: 9pt; font-weight: bold; color: #1e3a8a;">UNIVERSITI TEKNIKAL MALAYSIA MELAKA (UTeM)</div>
            <div style="font-size: 8.5pt; color: #475569;">Fakulti Pengurusan Teknologi dan Teknousahawanan (FPTT)</div>
            <div class="header-title">SENARAI MARKAH & PENGGREDAN KURSUS WBL</div>
          </div>
        </div>
        <div style="text-align: right; font-size: 8.5pt; color: #64748b;">
          Tarikh Cetakan: ${new Date().toLocaleDateString('ms-MY', { dateStyle: 'long' })}
        </div>
      </div>

      <div class="meta-grid">
        <div class="meta-item">
          <strong>Kod & Nama Kursus</strong>
          ${courseInfo.courseCode} - ${courseInfo.courseName}
        </div>
        <div class="meta-item">
          <strong>Pensyarah Kursus</strong>
          ${courseInfo.lecturerName} ${courseInfo.lecturerStaffId ? `(${courseInfo.lecturerStaffId})` : ''}
        </div>
        <div class="meta-item">
          <strong>Semester / Jam Kredit</strong>
          ${courseInfo.semester || 'Semester 7'} • ${courseInfo.creditHours || 3} Jam Kredit
        </div>
        <div class="meta-item">
          <strong>Status Kohort</strong>
          ${records.length} Pelajar Dienrol (${verifiedRecords.length} Disahkan)
        </div>
      </div>

      <div class="stats-bar">
        <div><strong>Jumlah Pelajar Dienrol:</strong> ${records.length}</div>
        <div><strong>Telah Disahkan Pensyarah:</strong> ${verifiedRecords.length} / ${records.length}</div>
        <div><strong>Menunggu Pengesahan:</strong> ${records.filter(r => r.status === 'submitted_by_trainer').length}</div>
        <div><strong>Belum Dinilai Jurulatih:</strong> ${records.filter(r => r.status === 'unassessed').length}</div>
        <div><strong>Purata Markah Pelajar Disahkan:</strong> ${avgScore} / 100</div>
      </div>

      <table>
        <thead>
          <tr>
            <th style="width: 30px; text-align: center;">No.</th>
            <th style="width: 90px;">No. Matrik</th>
            <th>Nama Pelajar & Program</th>
            <th>Organisasi Latihan & Jurulatih</th>
            <th style="width: 65px; text-align: center;">Teknikal<br>(40m)</th>
            <th style="width: 65px; text-align: center;">Insaniah<br>(40m)</th>
            <th style="width: 65px; text-align: center;">Buku Log<br>(20m)</th>
            <th style="width: 65px; text-align: center;">Jumlah<br>(100m)</th>
            <th style="width: 50px; text-align: center;">Gred</th>
            <th style="width: 110px; text-align: center;">Status</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div class="sig-grid">
        <div class="sig-box">
          <div><strong>Disediakan & Disahkan oleh (Pensyarah Kursus):</strong></div>
          ${renderSignatureSlotHtml('summary-lecturer', 'Pensyarah Kursus', courseInfo.lecturerSignature)}
          <div><strong>${courseInfo.lecturerName}</strong></div>
          <div>Pensyarah Kursus ${courseInfo.courseCode}</div>
          <div>FPTT, Universiti Teknikal Malaysia Melaka</div>
        </div>
        <div class="sig-box">
          <div><strong>Disemak oleh (Penyelaras WBL / Wakil Industri):</strong></div>
          ${renderSignatureSlotHtml('summary-coordinator', 'Penyelaras WBL / Jurulatih Industri', courseInfo.coordinatorSignature)}
          <div><strong>Dr. Mohd Guzairy bin Abd Ghani</strong></div>
          <div>Penyelaras WBL / Timbalan Dekan Akademik</div>
          <div>FPTT, Universiti Teknikal Malaysia Melaka</div>
        </div>
      </div>
      ${getDigitalSignaturePrintScript()}
    </body>
    </html>
  `;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
};

export const generateCourseRubricPrint = (
  courseCode: string,
  language: 'ms' | 'en' = 'ms'
) => {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert(language === 'ms' 
      ? "Tetingkap pop-up telah disekat. Sila benarkan pop-up pada pelayar web anda." 
      : "Pop-up blocked. Please allow pop-ups for this site.");
    return;
  }

  const scheme = UTEM_PORTFOLIO_SCHEMES[courseCode] || UTEM_PORTFOLIO_SCHEMES['BTMT 3273(i)'];
  const weeklyAssessments = UTEM_WEEKLY_ASSESSMENTS[courseCode] || [];

  const partsHtml = (scheme?.parts || []).map((part, pIdx) => {
    const criteriaRows = part.criteria.map((c, cIdx) => `
      <tr style="background: ${cIdx % 2 === 0 ? '#ffffff' : '#f9fafb'};">
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; font-weight: bold; vertical-align: top; width: 22%;">
          ${c.title}
          ${c.clo ? `<div style="font-size: 7.5pt; color: #1e40af; font-weight: normal; margin-top: 2px;">${c.clo}</div>` : ''}
        </td>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; font-size: 8pt; vertical-align: top; width: 19.5%; color: #991b1b; background: #fef2f2;">
          <strong>Skor 1 (Lemah):</strong><br/>${c.levels[1]}
        </td>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; font-size: 8pt; vertical-align: top; width: 19.5%; color: #92400e; background: #fffbeb;">
          <strong>Skor 2 (Sederhana):</strong><br/>${c.levels[2]}
        </td>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; font-size: 8pt; vertical-align: top; width: 19.5%; color: #1e40af; background: #eff6ff;">
          <strong>Skor 3 (Baik):</strong><br/>${c.levels[3]}
        </td>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; font-size: 8pt; vertical-align: top; width: 19.5%; color: #065f46; background: #ecfdf5;">
          <strong>Skor 4 (Cemerlang):</strong><br/>${c.levels[4]}
        </td>
      </tr>
    `).join('');

    return `
      <div style="margin-top: 18px; page-break-inside: avoid;">
        <div style="background: #1e3a8a; color: #ffffff; padding: 6px 12px; font-weight: bold; font-size: 9.5pt; display: flex; justify-content: space-between; border-radius: 4px 4px 0 0;">
          <span>${part.partCode}: ${part.partTitle}</span>
          <span>Penilai: ${part.evaluator} (${part.weightagePercent}%)</span>
        </div>
        <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-top: none; padding: 6px 10px; font-size: 8pt; color: #475569; font-style: italic;">
          ${part.description}
        </div>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 8.5pt;">
          <thead>
            <tr style="background: #e2e8f0; text-align: left; font-size: 8pt; font-weight: bold;">
              <th style="padding: 5px 8px; border: 1px solid #cbd5e1;">Kriteria Pentaksiran</th>
              <th style="padding: 5px 8px; border: 1px solid #cbd5e1; color: #991b1b;">1 - Lemah (0-49%)</th>
              <th style="padding: 5px 8px; border: 1px solid #cbd5e1; color: #92400e;">2 - Sederhana (50-64%)</th>
              <th style="padding: 5px 8px; border: 1px solid #cbd5e1; color: #1e40af;">3 - Baik (65-79%)</th>
              <th style="padding: 5px 8px; border: 1px solid #cbd5e1; color: #065f46;">4 - Cemerlang (80-100%)</th>
            </tr>
          </thead>
          <tbody>
            ${criteriaRows}
          </tbody>
        </table>
      </div>
    `;
  }).join('');

  const weeklyRows = weeklyAssessments.map(w => `
    <tr style="border-bottom: 1px solid #e2e8f0;">
      <td style="padding: 6px 8px; border: 1px solid #cbd5e1; font-weight: bold; text-align: center; width: 70px;">
        Minggu ${w.week}
      </td>
      <td style="padding: 6px 8px; border: 1px solid #cbd5e1; width: 45%;">
        <strong>${w.taskTitle}</strong>
        <div style="font-size: 7.5pt; color: #1e40af; margin-top: 2px;">${w.cloStatement}</div>
        <ul style="margin: 4px 0 0 16px; padding: 0; font-size: 7.5pt; color: #475569;">
          ${w.taskHighlights.map(h => `<li>${h}</li>`).join('')}
        </ul>
      </td>
      <td style="padding: 6px 8px; border: 1px solid #cbd5e1; width: 38%; font-size: 7.5pt;">
        <ol style="margin: 0 0 0 16px; padding: 0;">
          ${w.areas.map(a => `<li>${a.title}</li>`).join('')}
        </ol>
      </td>
      <td style="padding: 6px 8px; border: 1px solid #cbd5e1; text-align: center; font-weight: bold; width: 65px;">
        ${w.maxMarks}m
      </td>
    </tr>
  `).join('');

  const utemLogoUrl = getUtemLogoUrl();
  const originHref = getOriginHref();

  const html = `
    <!DOCTYPE html>
    <html lang="ms">
    <head>
      <meta charset="UTF-8">
      <base href="${originHref}">
      <title>Rubrik & Skema Pemarkahan Rasmi WBL - ${scheme?.courseCode || courseCode}</title>
      <style>
        ${getDigitalSignaturePrintStyles()}
        @page { size: A4 portrait; margin: 10mm 12mm; }
        body { font-family: 'Times New Roman', Times, serif; font-size: 9pt; color: #0f172a; margin: 0; padding: 12px; }
        .no-print { background: #1e3a8a; color: white; padding: 8px 16px; display: flex; justify-content: space-between; align-items: center; font-family: sans-serif; font-size: 11px; margin-bottom: 15px; border-radius: 6px; }
        .btn-print { background: #f59e0b; color: #111827; border: none; padding: 6px 14px; border-radius: 4px; font-weight: bold; cursor: pointer; }
        .header { border-bottom: 2px solid #1e3a8a; padding-bottom: 8px; margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .header-logo { width: 132px; max-width: 132px; height: auto; object-fit: contain; display: block; }
        .title-box { text-align: center; flex: 1; }
        .univ { font-size: 11pt; font-weight: bold; color: #1e3a8a; margin: 0; text-transform: uppercase; }
        .faculty { font-size: 9.5pt; font-weight: bold; color: #334155; margin: 2px 0 0; }
        .sub { font-size: 8pt; color: #64748b; margin: 2px 0 0; }
        .course-banner { background: #f1f5f9; border: 1px solid #cbd5e1; padding: 8px 12px; border-radius: 6px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; }
        table.summary-tbl { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 8pt; }
        table.summary-tbl th, table.summary-tbl td { border: 1px solid #cbd5e1; padding: 4px 6px; }
        table.summary-tbl th { background: #f1f5f9; text-align: left; }
        .rubric-sig-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 16px; page-break-inside: avoid; }
        .rubric-sig-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 12px; font-size: 8pt; }
        @media print { .no-print { display: none !important; } body { padding: 0; } }
      </style>
    </head>
    <body>
      <div class="no-print">
        <span><strong>Rubrik & Panduan Pemarkahan Rasmi WBL FPTT UTeM</strong> • ${scheme?.courseCode} - ${scheme?.courseName}</span>
        <button class="btn-print" onclick="window.print()">CETAK / SIMPAN SEBAGAI PDF</button>
      </div>

      <div class="header">
        <div style="width: 136px;">
          <img src="${utemLogoUrl}" alt="Logo Rasmi UTeM" class="header-logo" />
        </div>
        <div class="title-box">
          <div class="univ">UNIVERSITI TEKNIKAL MALAYSIA MELAKA</div>
          <div class="faculty">FAKULTI PENGURUSAN TEKNOLOGI DAN TEKNOUSAHAWANAN (FPTT)</div>
          <div class="sub">PANDUAN RUBRIK & SKEMA PEMARKAHAN INDUSTRI PROGRAM WORK-BASED LEARNING (2u2i)</div>
        </div>
        <div style="text-align: right; font-size: 7.5pt; color: #64748b; width: 105px;">
          Lampiran Pentaksiran<br>Sesi 2026/2027
        </div>
      </div>

      <div class="course-banner">
        <div>
          <span style="background: #1e3a8a; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-family: monospace; font-size: 9pt;">
            ${scheme?.courseCode}
          </span>
          <strong style="font-size: 10pt; margin-left: 8px; color: #0f172a;">${scheme?.courseName}</strong>
          <span style="font-size: 8pt; color: #64748b; margin-left: 8px;">(${scheme?.creditHours || 3} Jam Kredit)</span>
        </div>
        <div style="font-size: 8.5pt; font-weight: bold; color: #1e40af;">
          Nisbah Penilai: ${scheme?.evaluatorRatio || 'JI: 60% | TPF: 40%'}
        </div>
      </div>

      <!-- Component Summary Table -->
      ${scheme?.componentsSummary && scheme.componentsSummary.length > 0 ? `
        <div style="font-weight: bold; font-size: 8.5pt; margin-bottom: 4px; color: #1e3a8a;">
          1. JADUAL PEMBERAT KOMPONEN & HASIL PEMBELAJARAN KURSUS (CLO / PLO):
        </div>
        <table class="summary-tbl">
          <thead>
            <tr>
              <th style="width: 25px; text-align: center;">No.</th>
              <th>Komponen Penilaian Prestasi Industri</th>
              <th>Domain Pembelajaran</th>
              <th>CLO / PLO</th>
              <th>Penilai Bertanggungjawab</th>
              <th style="width: 70px; text-align: center;">Pemberat (%)</th>
            </tr>
          </thead>
          <tbody>
            ${scheme.componentsSummary.map(c => `
              <tr>
                <td style="text-align: center;">${c.no}</td>
                <td><strong>${c.componentName}</strong></td>
                <td>${c.domain}</td>
                <td style="font-family: monospace; font-size: 7.5pt;">${c.clo} / ${c.plo}</td>
                <td>${c.evaluator}</td>
                <td style="text-align: center; font-weight: bold; color: #1e40af;">${c.weightPercent}%</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      ` : ''}

      <!-- Detailed Rubrics Parts -->
      <div style="font-weight: bold; font-size: 8.5pt; margin-top: 12px; margin-bottom: 4px; color: #1e3a8a;">
        2. RUBRIK PRESTASI MENGIKUT SKALA TAHAP PENCAPAIAN (SKOR 1 HINGGA 4):
      </div>
      ${partsHtml}

      <!-- Weekly Milestones if available -->
      ${weeklyRows ? `
        <div style="page-break-before: always; margin-top: 15px;">
          <div style="font-weight: bold; font-size: 9pt; margin-bottom: 6px; color: #1e3a8a;">
            3. PANDUAN PENTAKSIRAN TUGASAN MINGGUAN BUKU LOG (MINGGU 1 - 5):
          </div>
          <table class="summary-tbl">
            <thead>
              <tr style="background: #e2e8f0;">
                <th style="text-align: center;">Minggu</th>
                <th>Tugasan & Hasil Pembelajaran (CLO)</th>
                <th>Bidang Penilaian (Assessment Areas)</th>
                <th style="text-align: center;">Maks</th>
              </tr>
            </thead>
            <tbody>
              ${weeklyRows}
            </tbody>
          </table>
        </div>
      ` : ''}

      <!-- Digital Signature Verification Block -->
      <div class="rubric-sig-grid">
        <div class="rubric-sig-box">
          <div style="font-weight: bold; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; margin-bottom: 4px;">
            TANDATANGAN JURULATIH INDUSTRI (JI)
          </div>
          ${renderSignatureSlotHtml('rubric-trainer', 'Jurulatih Industri')}
          <div>Nama: __________________________________</div>
          <div>Tarikh: ________________</div>
        </div>
        <div class="rubric-sig-box">
          <div style="font-weight: bold; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; margin-bottom: 4px;">
            PENGESAHAN PENSYARAH KURSUS (TPF / UTeM)
          </div>
          ${renderSignatureSlotHtml('rubric-lecturer', 'Pensyarah Kursus')}
          <div>Nama: __________________________________</div>
          <div>Tarikh: ________________</div>
        </div>
      </div>

      <!-- Grading Scale -->
      <div style="margin-top: 15px; border-top: 1px solid #cbd5e1; padding-top: 8px; font-size: 7.5pt; color: #475569; display: flex; justify-content: space-between;">
        <div><strong>Skala Penggredan Rasmi UTeM:</strong> A+ (90-100) | A (80-89) | A- (75-79) | B+ (70-74) | B (65-69) | B- (60-64) | C+ (55-59) | C (50-54) | D (40-49) | E (0-39)</div>
        <div>Dokumen Rasmi FPTT UTeM • Work-Based Learning (WBL)</div>
      </div>
      ${getDigitalSignaturePrintScript()}
    </body>
    </html>
  `;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
};

export const generateWeeklyStudentAssessmentPrint = (
  evaluation: StudentEvaluation,
  weekConfig?: any,
  language: 'ms' | 'en' = 'ms'
) => {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert(language === 'ms' 
      ? "Tetingkap pop-up telah disekat. Sila benarkan pop-up pada pelayar web anda." 
      : "Pop-up blocked. Please allow pop-ups for this site.");
    return;
  }

  const wScores = evaluation.weeklyScores || {
    area1: Math.round((evaluation.scores?.taskKnowledge || 8) / 2.5),
    area2: Math.round((evaluation.scores?.workQuality || 8) / 2.5),
    area3: Math.round((evaluation.scores?.problemSolving || 8) / 2.5),
    total: 10
  };

  const weekNum = evaluation.weekNumber || 1;
  const total = wScores.total || (wScores.area1 + wScores.area2 + wScores.area3);
  const percent = Math.round((total / 12) * 100);

  const sectorLabels: Record<string, string> = {
    perkhidmatan: '🏢 Perkhidmatan (Services / IT / Agensi / Perbankan)',
    pembarangan: '🏪 Pembarangan (Merchandising / Runcit / FMCG / Stor)',
    perdagangan: '💼 Perdagangan & Pengedaran (Trade / Commerce / Logistik)',
    pembuatan: '🏭 Pembuatan & Kejuruteraan (Manufacturing / Production)',
    universal: '🌐 Universal (Semua Sektor Industri)'
  };
  const activeSector = evaluation.industrySector || 'universal';
  const sectorLabel = sectorLabels[activeSector] || '🌐 Universal (Semua Sektor Industri)';
  const matchedSectorGuide = weekConfig?.sectorGuides?.find((s: any) => s.sector === activeSector) || weekConfig?.sectorGuides?.[0];

  const utemLogoUrl = getUtemLogoUrl();
  const originHref = getOriginHref();

  const html = `
    <!DOCTYPE html>
    <html lang="ms">
    <head>
      <meta charset="UTF-8">
      <base href="${originHref}">
      <title>Borang Pentaksiran Hasil Kerja Mingguan - Minggu ${weekNum} - ${evaluation.studentName}</title>
      <style>
        ${getDigitalSignaturePrintStyles()}
        @page { size: A4 portrait; margin: 12mm 15mm; }
        body { font-family: 'Times New Roman', Times, serif; font-size: 9.5pt; color: #0f172a; margin: 0; padding: 15px; }
        .no-print { background: #1e3a8a; color: white; padding: 8px 16px; display: flex; justify-content: space-between; align-items: center; font-family: sans-serif; font-size: 11px; margin-bottom: 15px; border-radius: 6px; }
        .btn-print { background: #f59e0b; color: #111827; border: none; padding: 6px 14px; border-radius: 4px; font-weight: bold; cursor: pointer; }
        .header { border-bottom: 2px solid #1e3a8a; padding-bottom: 8px; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .header-logo { width: 136px; max-width: 136px; height: auto; object-fit: contain; display: block; }
        .title-box { text-align: center; flex: 1; }
        .univ { font-size: 11pt; font-weight: bold; color: #1e3a8a; margin: 0; text-transform: uppercase; }
        .faculty { font-size: 9pt; font-weight: bold; color: #334155; margin: 2px 0 0; }
        .doc-title { font-size: 10.5pt; font-weight: bold; color: #0f172a; margin: 4px 0 0; text-transform: uppercase; }
        .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px; font-size: 8.5pt; }
        .meta-card { border: 1px solid #cbd5e1; border-radius: 4px; padding: 8px; background: #f8fafc; }
        .task-box { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 10px; margin-bottom: 14px; }
        table.rubric-table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 8.5pt; }
        table.rubric-table th, table.rubric-table td { border: 1px solid #cbd5e1; padding: 6px 8px; }
        table.rubric-table th { background: #1e3a8a; color: white; }
        .sign-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 20px; page-break-inside: avoid; }
        .sign-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 12px; font-size: 8.5pt; }
        @media print { .no-print { display: none !important; } body { padding: 0; } }
      </style>
    </head>
    <body>
      <div class="no-print">
        <span>Pratonton Cetakan Borang Pentaksiran Mingguan • UTeM FPTT WBL</span>
        <button class="btn-print" onclick="window.print()">Cetak / Simpan PDF</button>
      </div>

      <div class="header">
        <div style="width: 140px;">
          <img src="${utemLogoUrl}" alt="Logo Rasmi UTeM" class="header-logo" />
        </div>
        <div class="title-box">
          <div class="univ">UNIVERSITI TEKNIKAL MALAYSIA MELAKA (UTeM)</div>
          <div class="faculty">FAKULTI PENGURUSAN TEKNOLOGI DAN TEKNOUSAHAWANAN (FPTT)</div>
          <div class="doc-title">BORANG PENTAKSIRAN HASIL KERJA MINGGUAN OLEH JURULATIH INDUSTRI (JI)</div>
          <div style="font-size: 8.5pt; color: #475569; margin-top: 2px;">
            PROGRAM SARJANA MUDA 2u2i WORK-BASED LEARNING (WBL)
          </div>
        </div>
        <div style="width: 82px; text-align: right; font-size: 7.5pt; color: #64748b;">
          <strong>FPTT-WBL</strong><br/>
          Minggu ${weekNum}
        </div>
      </div>

      <div class="meta-grid">
        <div class="meta-card">
          <div style="font-weight: bold; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; margin-bottom: 4px; color: #1e3a8a;">
            MAKLUMAT PELAJAR & PENEMPATAN
          </div>
          <div><strong>Nama Pelajar:</strong> ${evaluation.studentName}</div>
          <div><strong>No. Matrik:</strong> ${evaluation.studentMatric}</div>
          <div><strong>Program:</strong> ${evaluation.studentProgram || 'SARJANA MUDA TEKNOUSAHAWANAN (BTEC)'}</div>
          <div><strong>Syarikat Penempatan:</strong> ${evaluation.companyName}</div>
        </div>
        <div class="meta-card">
          <div style="font-weight: bold; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; margin-bottom: 4px; color: #1e3a8a;">
            MAKLUMAT KURSUS & MINGGU PENTAKSIRAN
          </div>
          <div><strong>Kursus:</strong> ${evaluation.courseCode} - ${evaluation.courseName}</div>
          <div><strong>Sektor Firma:</strong> <span style="background: #e0f2fe; color: #0369a1; padding: 1px 6px; border-radius: 4px; font-weight: bold;">${sectorLabel}</span></div>
          <div><strong>Minggu Pentaksiran:</strong> <span style="background: #fef08a; padding: 1px 6px; border-radius: 4px; font-weight: bold;">Minggu ${weekNum}</span></div>
          <div><strong>Tempoh Tarikh:</strong> ${evaluation.startDate || weekConfig?.startDate || '-'} hingga ${evaluation.endDate || weekConfig?.endDate || '-'}</div>
          <div><strong>Jurulatih Penilai (JI):</strong> ${evaluation.trainerName} (${evaluation.trainerPosition || 'Jurulatih Industri'})</div>
        </div>
      </div>

      <div class="task-box">
        <div style="font-weight: bold; color: #1e40af; font-size: 9.5pt;">
          ${evaluation.weeklyTaskTitle || weekConfig?.taskTitle || `Tugasan Pembelajaran Minggu ${weekNum}`}
        </div>
        ${weekConfig?.cloStatement ? `<div style="font-size: 8pt; color: #3b82f6; margin-top: 2px; font-weight: 600;">${weekConfig.cloStatement}</div>` : ''}
        ${matchedSectorGuide ? `
          <div style="margin-top: 6px; padding: 6px 8px; background: #ffffff; border: 1px solid #bfdbfe; border-radius: 4px; font-size: 8pt; color: #1e3a8a;">
            <strong>Aplikasi Sektor Firma:</strong> ${matchedSectorGuide.applicationGuide}
          </div>
        ` : ''}
        ${weekConfig?.taskHighlights ? `
          <ul style="margin: 6px 0 0 16px; padding: 0; font-size: 8pt; color: #334155;">
            ${weekConfig.taskHighlights.map((h: string) => `<li>${h}</li>`).join('')}
          </ul>
        ` : ''}
      </div>

      <table class="rubric-table">
        <thead>
          <tr>
            <th style="width: 50px; text-align: center;">No.</th>
            <th>Bidang Pentaksiran Mingguan (Assessment Areas)</th>
            <th style="width: 140px; text-align: center;">Rubrik Prestasi</th>
            <th style="width: 90px; text-align: center;">Skor (Maks: 4)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="text-align: center; font-weight: bold;">1</td>
            <td>
              <strong>${weekConfig?.areas?.[0]?.title || 'Penguasaan konsep dan metodologi kerja industri'}</strong>
              ${matchedSectorGuide?.areaInterpretations?.area1 ? `
                <div style="font-size: 7.5pt; color: #475569; margin-top: 3px; background: #f8fafc; padding: 2px 6px; border-left: 2px solid #3b82f6;">
                  <em>Fokus Sektor (${matchedSectorGuide.sectorName.split(' ')[0]}): ${matchedSectorGuide.areaInterpretations.area1}</em>
                </div>
              ` : ''}
            </td>
            <td style="text-align: center; font-size: 8pt;">
              ${wScores.area1 === 4 ? '<span style="color: #065f46; font-weight: bold;">Cemerlang (Skor 4)</span>' : 
                wScores.area1 === 3 ? '<span style="color: #1e40af; font-weight: bold;">Baik (Skor 3)</span>' :
                wScores.area1 === 2 ? '<span style="color: #92400e; font-weight: bold;">Sederhana (Skor 2)</span>' :
                '<span style="color: #991b1b; font-weight: bold;">Lemah (Skor 1)</span>'}
            </td>
            <td style="text-align: center; font-weight: bold; font-size: 11pt;">${wScores.area1} / 4</td>
          </tr>
          <tr>
            <td style="text-align: center; font-weight: bold;">2</td>
            <td>
              <strong>${weekConfig?.areas?.[1]?.title || 'Kualiti hasil kerja, ketepatan analisis dan pematuhan SOP'}</strong>
              ${matchedSectorGuide?.areaInterpretations?.area2 ? `
                <div style="font-size: 7.5pt; color: #475569; margin-top: 3px; background: #f8fafc; padding: 2px 6px; border-left: 2px solid #3b82f6;">
                  <em>Fokus Sektor (${matchedSectorGuide.sectorName.split(' ')[0]}): ${matchedSectorGuide.areaInterpretations.area2}</em>
                </div>
              ` : ''}
            </td>
            <td style="text-align: center; font-size: 8pt;">
              ${wScores.area2 === 4 ? '<span style="color: #065f46; font-weight: bold;">Cemerlang (Skor 4)</span>' : 
                wScores.area2 === 3 ? '<span style="color: #1e40af; font-weight: bold;">Baik (Skor 3)</span>' :
                wScores.area2 === 2 ? '<span style="color: #92400e; font-weight: bold;">Sederhana (Skor 2)</span>' :
                '<span style="color: #991b1b; font-weight: bold;">Lemah (Skor 1)</span>'}
            </td>
            <td style="text-align: center; font-weight: bold; font-size: 11pt;">${wScores.area2} / 4</td>
          </tr>
          <tr>
            <td style="text-align: center; font-weight: bold;">3</td>
            <td>
              <strong>${weekConfig?.areas?.[2]?.title || 'Etika profesionalisme, inisiatif kendiri dan buku log'}</strong>
              ${matchedSectorGuide?.areaInterpretations?.area3 ? `
                <div style="font-size: 7.5pt; color: #475569; margin-top: 3px; background: #f8fafc; padding: 2px 6px; border-left: 2px solid #3b82f6;">
                  <em>Fokus Sektor (${matchedSectorGuide.sectorName.split(' ')[0]}): ${matchedSectorGuide.areaInterpretations.area3}</em>
                </div>
              ` : ''}
            </td>
            <td style="text-align: center; font-size: 8pt;">
              ${wScores.area3 === 4 ? '<span style="color: #065f46; font-weight: bold;">Cemerlang (Skor 4)</span>' : 
                wScores.area3 === 3 ? '<span style="color: #1e40af; font-weight: bold;">Baik (Skor 3)</span>' :
                wScores.area3 === 2 ? '<span style="color: #92400e; font-weight: bold;">Sederhana (Skor 2)</span>' :
                '<span style="color: #991b1b; font-weight: bold;">Lemah (Skor 1)</span>'}
            </td>
            <td style="text-align: center; font-weight: bold; font-size: 11pt;">${wScores.area3} / 4</td>
          </tr>
          <tr style="background: #f8fafc; font-weight: bold;">
            <td colspan="3" style="text-align: right; padding-right: 12px; font-size: 9pt;">
              JUMLAH MARKAH MINGGUAN (MAKSIMUM: 12 MARKAH):
            </td>
            <td style="text-align: center; font-size: 12pt; color: #1e3a8a; background: #e0f2fe;">
              ${total} / 12 (${percent}%)
            </td>
          </tr>
        </tbody>
      </table>

      <div style="border: 1px solid #cbd5e1; border-radius: 4px; padding: 10px; margin-bottom: 12px; background: #fafafa;">
        <div style="font-weight: bold; color: #1e3a8a; margin-bottom: 4px; font-size: 8.5pt;">
          ULASAN & BIMBINGAN JURULATIH INDUSTRI (JI):
        </div>
        <div style="font-style: italic; color: #334155; font-size: 9pt; min-height: 40px;">
          "${evaluation.trainerComments || 'Pelajar menunjukkan komitmen yang baik dalam melaksanakan tugasan mingguan di premis industri, menepati masa dan proaktif dalam penyelesaian tugasan.'}"
        </div>
        ${evaluation.trainerRecommendation ? `
          <div style="font-size: 8.5pt; color: #065f46; margin-top: 6px; font-weight: 600;">
            Cadangan / Syor: ${evaluation.trainerRecommendation}
          </div>
        ` : ''}
      </div>

      <div class="sign-grid">
        <div class="sign-box">
          <div style="font-weight: bold; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 4px;">
            Tandatangan Jurulatih Industri (JI):
          </div>
          ${renderSignatureSlotHtml('weekly-trainer', 'Jurulatih Industri', evaluation.trainerSignature || StorageService.getFormSignatures({ studentId: evaluation.studentId, studentMatric: evaluation.studentMatric, courseCode: evaluation.courseCode, scope: 'weekly' })?.trainerSignature, undefined, 'trainer')}
          <div>Nama: <strong>${evaluation.trainerName}</strong></div>
          <div>Jawatan: ${evaluation.trainerPosition || 'Jurulatih Industri'}</div>
          <div>Tarikh: ${evaluation.submittedAt ? new Date(evaluation.submittedAt).toLocaleDateString('ms-MY') : new Date().toLocaleDateString('ms-MY')}</div>
        </div>
        <div class="sign-box">
          <div style="font-weight: bold; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 4px;">
            Pengesahan Pensyarah Kursus / Fakulti (TPF):
          </div>
          ${renderSignatureSlotHtml('weekly-lecturer', 'Pensyarah Kursus', evaluation.lecturerSignature || StorageService.getFormSignatures({ studentId: evaluation.studentId, studentMatric: evaluation.studentMatric, courseCode: evaluation.courseCode, scope: 'weekly' })?.lecturerSignature, undefined, 'lecturer')}
          <div>Nama: <strong>${evaluation.verifiedByLecturerName || evaluation.lecturerName || 'Pensyarah Kursus FPTT'}</strong></div>
          <div>Fakulti: FPTT, Universiti Teknikal Malaysia Melaka</div>
          <div>Status: <span style="color: #065f46; font-weight: bold;">${evaluation.status === 'verified_by_lecturer' ? 'Disahkan' : 'Dalam Tindakan'}</span></div>
        </div>
      </div>

      <div style="margin-top: 25px; border-top: 1px solid #cbd5e1; padding-top: 6px; font-size: 7.5pt; color: #64748b; display: flex; justify-content: space-between;">
        <div>Borang Rasmi Pentaksiran Hasil Kerja Mingguan • FPTT UTeM</div>
        <div>Dicetak melalui Sistem Pengurusan WBL FPTT • ${new Date().toLocaleString('ms-MY')}</div>
      </div>
      ${getDigitalSignaturePrintScript({
        evaluationId: evaluation.id && !evaluation.id.startsWith('temp_') ? evaluation.id : undefined,
        studentId: evaluation.studentId,
        studentMatric: evaluation.studentMatric,
        courseCode: evaluation.courseCode,
        scope: 'weekly',
        weekNumber: evaluation.weekNumber,
        trainerName: evaluation.trainerName,
        lecturerName: evaluation.verifiedByLecturerName || evaluation.lecturerName
      })}
    </body>
    </html>
  `;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
};

export const getSoftSkillsRubricPart = (courseCode: string): {
  courseCode: string;
  courseName: string;
  part: CourseAssessmentPart;
} => {
  const normalizedCode = courseCode.includes('(i)') ? courseCode : `${courseCode}(i)`;
  const scheme =
    UTEM_PORTFOLIO_SCHEMES[courseCode] ||
    UTEM_PORTFOLIO_SCHEMES[normalizedCode] ||
    UTEM_PORTFOLIO_SCHEMES['BTMT 3273(i)'];

  const matchedPart =
    scheme.parts.find(
      (p) =>
        p.partTitle.toLowerCase().includes('kemahiran insaniah') ||
        p.partTitle.toLowerCase().includes('soft skill') ||
        p.partTitle.toLowerCase().includes('sahsiah')
    ) ||
    scheme.parts.find((p) => p.partCode === 'Bahagian B') ||
    scheme.parts[0];

  return {
    courseCode: scheme.courseCode || courseCode,
    courseName: scheme.courseName || courseCode,
    part: matchedPart
  };
};

export interface MultiWeekPrintParams {
  student: {
    studentId: string;
    studentName: string;
    studentMatric: string;
    studentProgram: string;
    companyName: string;
  };
  course: {
    courseCode: string;
    courseName: string;
    jiWeightPercent: number;
    lecturerName: string;
    lecturerStaffId?: string;
  };
  trainer: {
    trainerName: string;
    trainerPosition?: string;
    trainerCompany?: string;
  };
  weekConfigs: WeeklyAssessmentConfig[];
  evaluationsByWeek: Record<number, StudentEvaluation | undefined>;
  initialTrainerSignature?: string;
  initialLecturerSignature?: string;
  language?: 'ms' | 'en';
}

export const generateMultiWeekAssessmentPrint = (params: MultiWeekPrintParams) => {
  const {
    student,
    course,
    trainer,
    weekConfigs,
    evaluationsByWeek,
    initialTrainerSignature,
    initialLecturerSignature,
    language = 'ms'
  } = params;

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert(
      language === 'ms'
        ? 'Tetingkap pop-up telah disekat. Sila benarkan pop-up pada pelayar web anda.'
        : 'Pop-up blocked. Please allow pop-ups for this site.'
    );
    return;
  }

  const utemLogoUrl = getUtemLogoUrl();
  const originHref = getOriginHref();
  const totalWeeks = weekConfigs.length;

  // Resolve persisted trainer/lecturer signature from StorageService + evaluated weeks + fallback
  const savedWeeklyFormSigs = StorageService.getFormSignatures({
    studentId: student.studentId,
    studentMatric: student.studentMatric,
    courseCode: course.courseCode,
    scope: 'weekly'
  });

  const resolvedTrainerSig =
    savedWeeklyFormSigs?.trainerSignature ||
    weekConfigs.map((w) => evaluationsByWeek[w.week]?.trainerSignature).find(Boolean) ||
    initialTrainerSignature;
  const resolvedLecturerSig =
    savedWeeklyFormSigs?.lecturerSignature ||
    weekConfigs.map((w) => evaluationsByWeek[w.week]?.lecturerSignature).find(Boolean) ||
    initialLecturerSignature;

  let evaluatedWeeksCount = 0;
  let totalRawMarks = 0;

  const summaryRowsHtml = weekConfigs
    .map((wc) => {
      const ev = evaluationsByWeek[wc.week];
      const hasScore = Boolean(ev && ev.weeklyScores);
      const a1 = ev?.weeklyScores?.area1 ?? 0;
      const a2 = ev?.weeklyScores?.area2 ?? 0;
      const a3 = ev?.weeklyScores?.area3 ?? 0;
      const wkTotal = hasScore ? (ev?.weeklyScores?.total ?? a1 + a2 + a3) : 0;
      const wkPct = hasScore ? Math.round((wkTotal / 12) * 100) : 0;
      const wkGrade = hasScore ? calculateUTeMGrade(wkPct).grade : '-';

      if (hasScore) {
        evaluatedWeeksCount++;
        totalRawMarks += wkTotal;
      }

      const statusBadge =
        ev?.status === 'verified_by_lecturer'
          ? '<span style="color:#065f46;font-weight:bold;">Disahkan Pensyarah</span>'
          : ev?.status === 'submitted_by_trainer'
          ? '<span style="color:#1d4ed8;font-weight:bold;">Dihantar JI</span>'
          : hasScore
          ? '<span style="color:#b45309;font-weight:bold;">Draf</span>'
          : '<span style="color:#94a3b8;font-style:italic;">Belum Dinilai</span>';

      return `
        <tr>
          <td style="text-align:center;font-weight:bold;">Minggu ${wc.week}</td>
          <td style="font-size:8pt;">
            <strong>${wc.taskTitle}</strong>
            <div style="color:#64748b;font-size:7.5pt;">${wc.startDate || '-'} hingga ${wc.endDate || '-'}</div>
          </td>
          <td style="text-align:center;">${hasScore ? `${a1}/4` : '-'}</td>
          <td style="text-align:center;">${hasScore ? `${a2}/4` : '-'}</td>
          <td style="text-align:center;">${hasScore ? `${a3}/4` : '-'}</td>
          <td style="text-align:center;font-weight:bold;color:#1e3a8a;">${hasScore ? `${wkTotal}/12 (${wkPct}%)` : '-'}</td>
          <td style="text-align:center;font-weight:bold;color:#065f46;">${wkGrade}</td>
          <td style="text-align:center;font-size:8pt;">${statusBadge}</td>
        </tr>
      `;
    })
    .join('');

  const maxCourseMarks = totalWeeks * 12;
  const avgRaw = evaluatedWeeksCount > 0 ? totalRawMarks / evaluatedWeeksCount : 0;
  const overallPercent = evaluatedWeeksCount > 0 ? Math.round((avgRaw / 12) * 100) : 0;
  const overallGrade = evaluatedWeeksCount > 0 ? calculateUTeMGrade(overallPercent) : { grade: '-', status: 'Belum Dinilai', pointer: 0 };
  const jiWeightedMark =
    evaluatedWeeksCount > 0
      ? ((totalRawMarks / (evaluatedWeeksCount * 12)) * course.jiWeightPercent).toFixed(1)
      : '0.0';

  const sectorLabels: Record<string, string> = {
    perkhidmatan: '🏢 Perkhidmatan (Services / IT / Agensi / Perbankan)',
    pembarangan: '🏪 Pembarangan (Merchandising / Runcit / FMCG / Stor)',
    perdagangan: '💼 Perdagangan & Pengedaran (Trade / Commerce / Logistik)',
    pembuatan: '🏭 Pembuatan & Kejuruteraan (Manufacturing / Production)',
    universal: '🌐 Universal (Semua Sektor Industri)'
  };

  const scoreBandHtml = (score?: number) => {
    if (!score) return '<span style="color:#94a3b8;font-style:italic;">Belum Dinilai</span>';
    if (score === 4) return '<span style="color:#065f46;font-weight:bold;">Cemerlang (Skor 4)</span>';
    if (score === 3) return '<span style="color:#1e40af;font-weight:bold;">Baik (Skor 3)</span>';
    if (score === 2) return '<span style="color:#92400e;font-weight:bold;">Sederhana (Skor 2)</span>';
    return '<span style="color:#991b1b;font-weight:bold;">Lemah (Skor 1)</span>';
  };

  const weeklyPagesHtml = weekConfigs
    .map((wc) => {
      const ev = evaluationsByWeek[wc.week];
      const hasScore = Boolean(ev && ev.weeklyScores);
      const a1 = hasScore ? ev?.weeklyScores?.area1 : undefined;
      const a2 = hasScore ? ev?.weeklyScores?.area2 : undefined;
      const a3 = hasScore ? ev?.weeklyScores?.area3 : undefined;
      const wkTotal = hasScore ? (ev?.weeklyScores?.total ?? (a1 || 0) + (a2 || 0) + (a3 || 0)) : 0;
      const wkPct = hasScore ? Math.round((wkTotal / 12) * 100) : 0;
      const activeSector = ev?.industrySector || 'universal';
      const sectorLabel = sectorLabels[activeSector] || sectorLabels.universal;
      const matchedSectorGuide =
        wc.sectorGuides?.find((s) => s.sector === activeSector) || wc.sectorGuides?.[0];

      return `
        <div class="week-page">
          <div class="header">
            <div style="width: 140px;">
              <img src="${utemLogoUrl}" alt="Logo Rasmi UTeM" class="header-logo" />
            </div>
            <div class="title-box">
              <div class="univ">UNIVERSITI TEKNIKAL MALAYSIA MELAKA (UTeM)</div>
              <div class="faculty">FAKULTI PENGURUSAN TEKNOLOGI DAN TEKNOUSAHAWANAN (FPTT)</div>
              <div class="doc-title">BORANG PENTAKSIRAN HASIL KERJA MINGGUAN OLEH JURULATIH INDUSTRI (JI)</div>
              <div style="font-size: 8.5pt; color: #475569; margin-top: 2px;">
                PROGRAM SARJANA MUDA 2u2i WORK-BASED LEARNING (WBL) • MINGGU ${wc.week} DARIPADA ${totalWeeks}
              </div>
            </div>
            <div style="width: 85px; text-align: right; font-size: 7.5pt; color: #64748b;">
              <strong>FPTT-WBL</strong><br/>
              Minggu ${wc.week}/${totalWeeks}
            </div>
          </div>

          <div class="meta-grid">
            <div class="meta-card">
              <div class="meta-card-title">MAKLUMAT PELAJAR & PENEMPATAN</div>
              <div><strong>Nama Pelajar:</strong> ${student.studentName}</div>
              <div><strong>No. Matrik:</strong> ${student.studentMatric}</div>
              <div><strong>Program:</strong> ${student.studentProgram || 'SARJANA MUDA TEKNOUSAHAWANAN (BTEC)'}</div>
              <div><strong>Syarikat Penempatan:</strong> ${student.companyName}</div>
            </div>
            <div class="meta-card">
              <div class="meta-card-title">MAKLUMAT KURSUS & MINGGU PENTAKSIRAN</div>
              <div><strong>Kursus:</strong> ${course.courseCode} - ${course.courseName}</div>
              <div><strong>Sektor Firma:</strong> <span style="background:#e0f2fe;color:#0369a1;padding:1px 6px;border-radius:4px;font-weight:bold;">${sectorLabel}</span></div>
              <div><strong>Minggu Pentaksiran:</strong> <span style="background:#fef08a;padding:1px 6px;border-radius:4px;font-weight:bold;">Minggu ${wc.week}</span></div>
              <div><strong>Tempoh Tarikh:</strong> ${wc.startDate || '-'} hingga ${wc.endDate || '-'}</div>
              <div><strong>Jurulatih Penilai (JI):</strong> ${ev?.trainerName || trainer.trainerName} (${ev?.trainerPosition || trainer.trainerPosition || 'Jurulatih Industri'})</div>
            </div>
          </div>

          <div class="task-box">
            <div style="font-weight: bold; color: #1e40af; font-size: 9.5pt;">
              ${ev?.weeklyTaskTitle || wc.taskTitle}
            </div>
            ${wc.cloStatement ? `<div style="font-size: 8pt; color: #3b82f6; margin-top: 2px; font-weight: 600;">${wc.cloStatement}</div>` : ''}
            ${matchedSectorGuide ? `
              <div style="margin-top: 6px; padding: 6px 8px; background: #ffffff; border: 1px solid #bfdbfe; border-radius: 4px; font-size: 8pt; color: #1e3a8a;">
                <strong>Aplikasi Sektor Firma:</strong> ${matchedSectorGuide.applicationGuide}
              </div>
            ` : ''}
            ${wc.taskHighlights && wc.taskHighlights.length > 0 ? `
              <ul style="margin: 6px 0 0 16px; padding: 0; font-size: 8pt; color: #334155;">
                ${wc.taskHighlights.map((h) => `<li>${h}</li>`).join('')}
              </ul>
            ` : ''}
          </div>

          <table class="rubric-table">
            <thead>
              <tr>
                <th style="width: 45px; text-align: center;">No.</th>
                <th>Bidang Pentaksiran Mingguan (Assessment Areas)</th>
                <th style="width: 135px; text-align: center;">Rubrik Prestasi</th>
                <th style="width: 85px; text-align: center;">Skor (Maks: 4)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style="text-align: center; font-weight: bold;">1</td>
                <td>
                  <strong>${wc.areas?.[0]?.title || 'Penguasaan konsep dan metodologi kerja industri'}</strong>
                  ${matchedSectorGuide?.areaInterpretations?.area1 ? `
                    <div style="font-size: 7.5pt; color: #475569; margin-top: 3px; background: #f8fafc; padding: 2px 6px; border-left: 2px solid #3b82f6;">
                      <em>Fokus Sektor: ${matchedSectorGuide.areaInterpretations.area1}</em>
                    </div>
                  ` : ''}
                </td>
                <td style="text-align: center; font-size: 8pt;">${scoreBandHtml(a1)}</td>
                <td style="text-align: center; font-weight: bold; font-size: 11pt;">${hasScore ? `${a1} / 4` : '- / 4'}</td>
              </tr>
              <tr>
                <td style="text-align: center; font-weight: bold;">2</td>
                <td>
                  <strong>${wc.areas?.[1]?.title || 'Kualiti hasil kerja, ketepatan analisis dan pematuhan SOP'}</strong>
                  ${matchedSectorGuide?.areaInterpretations?.area2 ? `
                    <div style="font-size: 7.5pt; color: #475569; margin-top: 3px; background: #f8fafc; padding: 2px 6px; border-left: 2px solid #3b82f6;">
                      <em>Fokus Sektor: ${matchedSectorGuide.areaInterpretations.area2}</em>
                    </div>
                  ` : ''}
                </td>
                <td style="text-align: center; font-size: 8pt;">${scoreBandHtml(a2)}</td>
                <td style="text-align: center; font-weight: bold; font-size: 11pt;">${hasScore ? `${a2} / 4` : '- / 4'}</td>
              </tr>
              <tr>
                <td style="text-align: center; font-weight: bold;">3</td>
                <td>
                  <strong>${wc.areas?.[2]?.title || 'Etika profesionalisme, inisiatif kendiri dan buku log'}</strong>
                  ${matchedSectorGuide?.areaInterpretations?.area3 ? `
                    <div style="font-size: 7.5pt; color: #475569; margin-top: 3px; background: #f8fafc; padding: 2px 6px; border-left: 2px solid #3b82f6;">
                      <em>Fokus Sektor: ${matchedSectorGuide.areaInterpretations.area3}</em>
                    </div>
                  ` : ''}
                </td>
                <td style="text-align: center; font-size: 8pt;">${scoreBandHtml(a3)}</td>
                <td style="text-align: center; font-weight: bold; font-size: 11pt;">${hasScore ? `${a3} / 4` : '- / 4'}</td>
              </tr>
              <tr style="background: #f8fafc; font-weight: bold;">
                <td colspan="3" style="text-align: right; padding-right: 12px; font-size: 9pt;">
                  JUMLAH MARKAH MINGGU ${wc.week} (MAKSIMUM: 12 MARKAH):
                </td>
                <td style="text-align: center; font-size: 11.5pt; color: #1e3a8a; background: #e0f2fe;">
                  ${hasScore ? `${wkTotal} / 12 (${wkPct}%)` : 'Belum Dinilai'}
                </td>
              </tr>
            </tbody>
          </table>

          <div style="border: 1px solid #cbd5e1; border-radius: 4px; padding: 9px 10px; margin-bottom: 12px; background: #fafafa;">
            <div style="font-weight: bold; color: #1e3a8a; margin-bottom: 4px; font-size: 8.5pt;">
              ULASAN & BIMBINGAN JURULATIH INDUSTRI (JI) — MINGGU ${wc.week}:
            </div>
            <div style="font-style: italic; color: #334155; font-size: 8.5pt; min-height: 30px;">
              ${ev?.trainerComments ? `"${ev.trainerComments}"` : 'Tiada ulasan direkodkan bagi minggu ini.'}
            </div>
            ${ev?.trainerRecommendation ? `
              <div style="font-size: 8pt; color: #065f46; margin-top: 5px; font-weight: 600;">
                Cadangan / Syor: ${ev.trainerRecommendation}
              </div>
            ` : ''}
          </div>

          <div class="sign-grid">
            <div class="sign-box">
              <div style="font-weight: bold; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 4px;">
                Tandatangan Jurulatih Industri (JI) — Minggu ${wc.week}:
              </div>
              ${renderSignatureSlotHtml(`multi-trainer-w${wc.week}`, 'Jurulatih Industri', ev?.trainerSignature || resolvedTrainerSig, 'trainer')}
              <div>Nama: <strong>${ev?.trainerName || trainer.trainerName}</strong></div>
              <div>Jawatan: ${ev?.trainerPosition || trainer.trainerPosition || 'Jurulatih Industri'}</div>
              <div>Tarikh: ${ev?.submittedAt ? new Date(ev.submittedAt).toLocaleDateString('ms-MY') : new Date().toLocaleDateString('ms-MY')}</div>
            </div>
            <div class="sign-box">
              <div style="font-weight: bold; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 4px;">
                Pengesahan Pensyarah Kursus (TPF) — Minggu ${wc.week}:
              </div>
              ${renderSignatureSlotHtml(`multi-lecturer-w${wc.week}`, 'Pensyarah Kursus', ev?.lecturerSignature || resolvedLecturerSig, 'lecturer')}
              <div>Nama: <strong>${ev?.verifiedByLecturerName || course.lecturerName || 'Pensyarah Kursus FPTT'}</strong></div>
              <div>Fakulti: FPTT, Universiti Teknikal Malaysia Melaka</div>
              <div>Status: <span style="color: #065f46; font-weight: bold;">${ev?.status === 'verified_by_lecturer' ? 'Disahkan' : hasScore ? 'Menunggu Pengesahan' : 'Belum Dinilai'}</span></div>
            </div>
          </div>

          <div class="page-footer">
            <div>Borang Rasmi Pentaksiran Mingguan (Minggu ${wc.week}/${totalWeeks}) • ${course.courseCode} • FPTT UTeM</div>
            <div>Pelajar: ${student.studentName} (${student.studentMatric})</div>
          </div>
        </div>
      `;
    })
    .join('');

  const html = `
    <!DOCTYPE html>
    <html lang="ms">
    <head>
      <meta charset="UTF-8">
      <base href="${originHref}">
      <title>Borang Pentaksiran ${totalWeeks} Minggu - ${student.studentName} (${course.courseCode})</title>
      <style>
        ${getDigitalSignaturePrintStyles()}
        @page { size: A4 portrait; margin: 11mm 14mm; }
        body { font-family: 'Times New Roman', Times, serif; font-size: 9.5pt; color: #0f172a; margin: 0; padding: 14px; background: #f1f5f9; }
        .top-toolbar {
          position: sticky;
          top: 0;
          z-index: 1000;
          background: linear-gradient(90deg, #0f172a, #1e3a8a);
          color: #ffffff;
          padding: 10px 16px;
          border-radius: 10px;
          margin: 0 auto 14px auto;
          max-width: 210mm;
          display: flex;
          flex-wrap: wrap;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          box-shadow: 0 4px 16px rgba(15, 23, 42, 0.25);
        }
        .toolbar-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
        .tb-btn {
          border: none;
          border-radius: 6px;
          padding: 7px 11px;
          font-size: 11px;
          font-weight: 800;
          cursor: pointer;
        }
        .tb-btn-sign-ji { background: #38bdf8; color: #0f172a; }
        .tb-btn-upload-ji { background: #e0f2fe; color: #0c4a6e; }
        .tb-btn-sign-lec { background: #34d399; color: #064e3b; }
        .tb-btn-print { background: #f59e0b; color: #111827; padding: 7px 14px; }
        .doc-sheet, .week-page {
          background: #ffffff;
          max-width: 210mm;
          margin: 0 auto 16px auto;
          padding: 16px 20px;
          border-radius: 6px;
          box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);
          box-sizing: border-box;
        }
        .week-page { page-break-before: always; }
        .header { border-bottom: 2px solid #1e3a8a; padding-bottom: 8px; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .header-logo { width: 136px; max-width: 136px; height: auto; object-fit: contain; display: block; }
        .title-box { text-align: center; flex: 1; }
        .univ { font-size: 11pt; font-weight: bold; color: #1e3a8a; margin: 0; text-transform: uppercase; }
        .faculty { font-size: 9pt; font-weight: bold; color: #334155; margin: 2px 0 0; }
        .doc-title { font-size: 10.5pt; font-weight: bold; color: #0f172a; margin: 4px 0 0; text-transform: uppercase; }
        .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px; font-size: 8.5pt; }
        .meta-card { border: 1px solid #cbd5e1; border-radius: 4px; padding: 8px; background: #f8fafc; }
        .meta-card-title { font-weight: bold; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; margin-bottom: 4px; color: #1e3a8a; }
        .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
        .kpi-card { border: 1px solid #bfdbfe; background: #eff6ff; border-radius: 6px; padding: 8px 10px; text-align: center; }
        .kpi-label { font-size: 7.5pt; color: #475569; text-transform: uppercase; font-weight: bold; }
        .kpi-val { font-size: 12pt; font-weight: bold; color: #1e3a8a; margin-top: 2px; }
        .task-box { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 9px 10px; margin-bottom: 12px; }
        table.rubric-table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 8.5pt; }
        table.rubric-table th, table.rubric-table td { border: 1px solid #cbd5e1; padding: 5px 7px; }
        table.rubric-table th { background: #1e3a8a; color: white; }
        .sign-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-top: 14px; page-break-inside: avoid; }
        .sign-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 9px 12px; font-size: 8.5pt; }
        .page-footer { margin-top: 16px; border-top: 1px solid #cbd5e1; padding-top: 5px; font-size: 7.5pt; color: #64748b; display: flex; justify-content: space-between; }
        @media print {
          body { padding: 0; background: #ffffff; }
          .top-toolbar { display: none !important; }
          .doc-sheet, .week-page {
            box-shadow: none;
            border-radius: 0;
            margin: 0;
            padding: 0;
            max-width: none;
          }
        }
      </style>
    </head>
    <body>
      <div class="top-toolbar sig-hide-print">
        <div>
          <div style="font-weight:800;font-size:13px;">Borang Pentaksiran ${totalWeeks} Minggu • ${course.courseCode}</div>
          <div style="font-size:11px;color:#bfdbfe;display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:2px;">
            <span>Sign sekali — kekal disimpan dalam borang untuk cetakan/muat turun Penyelaras.</span>
            <span id="sig-status-badge-trainer" style="padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;background:${resolvedTrainerSig ? '#059669' : 'rgba(255,255,255,0.16)'};color:${resolvedTrainerSig ? '#ffffff' : '#e2e8f0'};">
              ${resolvedTrainerSig ? '✓ Sign JI Kekal Disimpan' : 'Sign JI: Belum'}
            </span>
            <span id="sig-status-badge-lecturer" style="padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;background:${resolvedLecturerSig ? '#059669' : 'rgba(255,255,255,0.16)'};color:${resolvedLecturerSig ? '#ffffff' : '#e2e8f0'};">
              ${resolvedLecturerSig ? '✓ Sign Pensyarah Kekal Disimpan' : 'Sign Pensyarah: Belum'}
            </span>
          </div>
        </div>
        <div class="toolbar-actions">
          <button type="button" class="tb-btn tb-btn-sign-ji" onclick="window.__openSigModal('multi-trainer-summary', 'Jurulatih Industri (Semua ${totalWeeks} Minggu)', 'trainer')">
            ✍️ Sign Sekali JI (${totalWeeks} Minggu)
          </button>
          <button type="button" class="tb-btn tb-btn-upload-ji" onclick="document.getElementById('sig-file-multi-trainer-summary').click()">
            📤 Upload Sign JI
          </button>
          <button type="button" class="tb-btn tb-btn-sign-lec" onclick="window.__openSigModal('multi-lecturer-summary', 'Pensyarah Kursus (Semua ${totalWeeks} Minggu)', 'lecturer')">
            ✍️ Sign Sekali Pensyarah
          </button>
          <button type="button" class="tb-btn tb-btn-print" onclick="window.print()">
            🖨️ Cetak / Simpan PDF
          </button>
        </div>
      </div>

      <!-- PAGE 1: RINGKASAN KEPUTUSAN 5 MINGGU -->
      <div class="doc-sheet">
        <div class="header">
          <div style="width: 140px;">
            <img src="${utemLogoUrl}" alt="Logo Rasmi UTeM" class="header-logo" />
          </div>
          <div class="title-box">
            <div class="univ">UNIVERSITI TEKNIKAL MALAYSIA MELAKA (UTeM)</div>
            <div class="faculty">FAKULTI PENGURUSAN TEKNOLOGI DAN TEKNOUSAHAWANAN (FPTT)</div>
            <div class="doc-title">RINGKASAN KEPUTUSAN PENTAKSIRAN ${totalWeeks} MINGGU JURULATIH INDUSTRI</div>
            <div style="font-size: 8.5pt; color: #475569; margin-top: 2px;">
              PROGRAM SARJANA MUDA 2u2i WORK-BASED LEARNING (WBL) • SESI AKADEMIK 2026/2027
            </div>
          </div>
          <div style="width: 85px; text-align: right; font-size: 7.5pt; color: #64748b;">
            <strong>FPTT-WBL</strong><br/>
            ${totalWeeks} Minggu
          </div>
        </div>

        <div class="meta-grid">
          <div class="meta-card">
            <div class="meta-card-title">MAKLUMAT PELAJAR & SYARIKAT</div>
            <div><strong>Nama Pelajar:</strong> ${student.studentName}</div>
            <div><strong>No. Matrik:</strong> ${student.studentMatric}</div>
            <div><strong>Program:</strong> ${student.studentProgram || 'SARJANA MUDA TEKNOUSAHAWANAN (BTEC)'}</div>
            <div><strong>Syarikat Penempatan:</strong> ${student.companyName}</div>
          </div>
          <div class="meta-card">
            <div class="meta-card-title">MAKLUMAT KURSUS & PENILAI</div>
            <div><strong>Kursus:</strong> ${course.courseCode} - ${course.courseName}</div>
            <div><strong>Jurulatih Industri (JI):</strong> ${trainer.trainerName} (${trainer.trainerPosition || 'Jurulatih Industri'})</div>
            <div><strong>Pensyarah Kursus:</strong> ${course.lecturerName} ${course.lecturerStaffId ? `(${course.lecturerStaffId})` : ''}</div>
            <div><strong>Tarikh Cetakan:</strong> ${new Date().toLocaleDateString('ms-MY', { dateStyle: 'long' })}</div>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">Minggu Dinilai</div>
            <div class="kpi-val">${evaluatedWeeksCount} / ${totalWeeks}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Jumlah Markah</div>
            <div class="kpi-val">${totalRawMarks} / ${maxCourseMarks}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Purata & Gred UTeM</div>
            <div class="kpi-val">${overallPercent}% (${overallGrade.grade})</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Sumbangan JI (${course.jiWeightPercent}%)</div>
            <div class="kpi-val">${jiWeightedMark} / ${course.jiWeightPercent}%</div>
          </div>
        </div>

        <table class="rubric-table">
          <thead>
            <tr>
              <th style="width: 68px; text-align: center;">Minggu</th>
              <th>Tugasan Mingguan & Tempoh Tarikh</th>
              <th style="width: 52px; text-align: center;">B1</th>
              <th style="width: 52px; text-align: center;">B2</th>
              <th style="width: 52px; text-align: center;">B3</th>
              <th style="width: 92px; text-align: center;">Markah</th>
              <th style="width: 44px; text-align: center;">Gred</th>
              <th style="width: 95px; text-align: center;">Status</th>
            </tr>
          </thead>
          <tbody>
            ${summaryRowsHtml}
          </tbody>
        </table>

        <div class="sign-grid">
          <div class="sign-box">
            <div style="font-weight: bold; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 4px;">
              Perakuan & Tandatangan Jurulatih Industri (JI):
            </div>
            ${renderSignatureSlotHtml('multi-trainer-summary', 'Jurulatih Industri', resolvedTrainerSig, 'trainer')}
            <div>Nama: <strong>${trainer.trainerName}</strong></div>
            <div>Jawatan: ${trainer.trainerPosition || 'Jurulatih Industri'}</div>
            <div>Syarikat: ${trainer.trainerCompany || student.companyName}</div>
            <div>Tarikh: ${new Date().toLocaleDateString('ms-MY')}</div>
          </div>
          <div class="sign-box">
            <div style="font-weight: bold; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 4px;">
              Pengesahan Pensyarah Kursus (TPF / UTeM):
            </div>
            ${renderSignatureSlotHtml('multi-lecturer-summary', 'Pensyarah Kursus', resolvedLecturerSig, 'lecturer')}
            <div>Nama: <strong>${course.lecturerName || 'Pensyarah Kursus FPTT'}</strong></div>
            <div>Fakulti: FPTT, Universiti Teknikal Malaysia Melaka</div>
            <div>Tarikh: ${new Date().toLocaleDateString('ms-MY')}</div>
          </div>
        </div>

        <div class="page-footer">
          <div>Ringkasan Keputusan Pentaksiran ${totalWeeks} Minggu • ${course.courseCode} • FPTT UTeM</div>
          <div>Dicetak melalui Sistem Pengurusan WBL FPTT • ${new Date().toLocaleString('ms-MY')}</div>
        </div>
      </div>

      <!-- PAGES 2+: BORANG TERPERINCI SETIAP MINGGU -->
      ${weeklyPagesHtml}

      ${getDigitalSignaturePrintScript({
        studentId: student.studentId,
        studentMatric: student.studentMatric,
        courseCode: course.courseCode,
        scope: 'weekly',
        trainerName: trainer.trainerName,
        lecturerName: course.lecturerName
      })}
    </body>
    </html>
  `;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
};

export const generateSoftSkillsAssessmentPrint = (
  evaluation: StudentEvaluation,
  language: 'ms' | 'en' = 'ms'
) => {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert(
      language === 'ms'
        ? 'Tetingkap pop-up telah disekat. Sila benarkan pop-up pada pelayar web anda.'
        : 'Pop-up blocked. Please allow pop-ups for this site.'
    );
    return;
  }

  const utemLogoUrl = getUtemLogoUrl();
  const originHref = getOriginHref();
  const { part } = getSoftSkillsRubricPart(evaluation.courseCode);
  const criteria = part?.criteria || [];
  const rubricScores = evaluation.rubricScores || {};
  const maxMarks = evaluation.softSkillsMaxMarks || criteria.reduce((sum, c) => sum + (c.maxScore || 4), 0) || 24;
  const weightPercent = evaluation.softSkillsWeightPercent || part?.weightagePercent || 20;

  const savedSoftSkillsSigs = StorageService.getFormSignatures({
    studentId: evaluation.studentId,
    studentMatric: evaluation.studentMatric,
    courseCode: evaluation.courseCode,
    scope: 'soft_skills'
  });
  const resolvedSoftTrainerSig = evaluation.trainerSignature || savedSoftSkillsSigs?.trainerSignature;
  const resolvedSoftLecturerSig = evaluation.lecturerSignature || savedSoftSkillsSigs?.lecturerSignature;

  const hasAnyScore = Object.keys(rubricScores).length > 0;
  const rawTotal = criteria.reduce((sum, c) => sum + (Number(rubricScores[c.id]) || 0), 0);
  const percentage = hasAnyScore && maxMarks > 0 ? Math.round((rawTotal / maxMarks) * 100) : 0;
  const weightedMark = hasAnyScore && maxMarks > 0 ? ((rawTotal / maxMarks) * weightPercent).toFixed(1) : '0.0';
  const gradeObj = hasAnyScore ? calculateUTeMGrade(percentage) : { grade: '-', status: 'Belum Dinilai', pointer: 0 };

  const bandBadge = (score?: number) => {
    if (!score) return '<span style="color:#94a3b8;font-style:italic;">Belum Dinilai</span>';
    if (score === 4) return '<span style="color:#065f46;font-weight:bold;">Cemerlang (Skor 4)</span>';
    if (score === 3) return '<span style="color:#1e40af;font-weight:bold;">Baik (Skor 3)</span>';
    if (score === 2) return '<span style="color:#92400e;font-weight:bold;">Sederhana (Skor 2)</span>';
    return '<span style="color:#991b1b;font-weight:bold;">Lemah (Skor 1)</span>';
  };

  const rowsHtml = criteria
    .map((c, idx) => {
      const sc = Number(rubricScores[c.id]) || 0;
      const descriptor = sc >= 1 && sc <= 4 ? c.levels[sc as 1 | 2 | 3 | 4] : '';
      return `
        <tr>
          <td style="text-align:center;font-weight:bold;vertical-align:top;">${idx + 1}</td>
          <td style="vertical-align:top;">
            <strong>${c.title}</strong>
            ${descriptor ? `
              <div style="font-size:7.5pt;color:#475569;margin-top:3px;background:#f8fafc;padding:3px 6px;border-left:2px solid #2563eb;">
                <em>Tahap Dicapai (Skor ${sc}): ${descriptor}</em>
              </div>
            ` : `
              <div style="font-size:7.5pt;color:#64748b;margin-top:2px;">
                Skala: 1 (Lemah) • 2 (Sederhana) • 3 (Baik) • 4 (Cemerlang)
              </div>
            `}
          </td>
          <td style="text-align:center;font-size:8pt;vertical-align:middle;">${bandBadge(sc || undefined)}</td>
          <td style="text-align:center;font-weight:bold;font-size:11pt;vertical-align:middle;">${sc ? `${sc} / ${c.maxScore || 4}` : `- / ${c.maxScore || 4}`}</td>
        </tr>
      `;
    })
    .join('');

  const html = `
    <!DOCTYPE html>
    <html lang="ms">
    <head>
      <meta charset="UTF-8">
      <base href="${originHref}">
      <title>Borang Penilaian Soft Skills - ${evaluation.studentName} (${evaluation.courseCode})</title>
      <style>
        ${getDigitalSignaturePrintStyles()}
        @page { size: A4 portrait; margin: 12mm 15mm; }
        body { font-family: 'Times New Roman', Times, serif; font-size: 9.5pt; color: #0f172a; margin: 0; padding: 15px; }
        .no-print { background: #1e3a8a; color: white; padding: 8px 16px; display: flex; justify-content: space-between; align-items: center; font-family: sans-serif; font-size: 11px; margin-bottom: 15px; border-radius: 6px; }
        .btn-print { background: #f59e0b; color: #111827; border: none; padding: 6px 14px; border-radius: 4px; font-weight: bold; cursor: pointer; }
        .header { border-bottom: 2px solid #1e3a8a; padding-bottom: 8px; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .header-logo { width: 136px; max-width: 136px; height: auto; object-fit: contain; display: block; }
        .title-box { text-align: center; flex: 1; }
        .univ { font-size: 11pt; font-weight: bold; color: #1e3a8a; margin: 0; text-transform: uppercase; }
        .faculty { font-size: 9pt; font-weight: bold; color: #334155; margin: 2px 0 0; }
        .doc-title { font-size: 10.5pt; font-weight: bold; color: #0f172a; margin: 4px 0 0; text-transform: uppercase; }
        .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px; font-size: 8.5pt; }
        .meta-card { border: 1px solid #cbd5e1; border-radius: 4px; padding: 8px; background: #f8fafc; }
        .desc-box { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 9px 10px; margin-bottom: 12px; font-size: 8.5pt; }
        table.rubric-table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 8.5pt; }
        table.rubric-table th, table.rubric-table td { border: 1px solid #cbd5e1; padding: 6px 8px; }
        table.rubric-table th { background: #1e3a8a; color: white; }
        .sign-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 18px; page-break-inside: avoid; }
        .sign-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 12px; font-size: 8.5pt; }
        @media print { .no-print { display: none !important; } body { padding: 0; } }
      </style>
    </head>
    <body>
      <div class="no-print">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span><strong>Borang Penilaian Soft Skills (Kemahiran Insaniah)</strong> • ${evaluation.studentName} (${evaluation.courseCode})</span>
          <span id="sig-status-badge-trainer" style="padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;background:${resolvedSoftTrainerSig ? '#059669' : 'rgba(255,255,255,0.16)'};color:${resolvedSoftTrainerSig ? '#ffffff' : '#e2e8f0'};">
            ${resolvedSoftTrainerSig ? '✓ Sign JI Kekal Disimpan' : 'Sign JI: Belum'}
          </span>
          <span id="sig-status-badge-lecturer" style="padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;background:${resolvedSoftLecturerSig ? '#059669' : 'rgba(255,255,255,0.16)'};color:${resolvedSoftLecturerSig ? '#ffffff' : '#e2e8f0'};">
            ${resolvedSoftLecturerSig ? '✓ Sign Pensyarah Kekal Disimpan' : 'Sign Pensyarah: Belum'}
          </span>
        </div>
        <button class="btn-print" onclick="window.print()">Cetak / Simpan PDF</button>
      </div>

      <div class="header">
        <div style="width: 140px;">
          <img src="${utemLogoUrl}" alt="Logo Rasmi UTeM" class="header-logo" />
        </div>
        <div class="title-box">
          <div class="univ">UNIVERSITI TEKNIKAL MALAYSIA MELAKA (UTeM)</div>
          <div class="faculty">FAKULTI PENGURUSAN TEKNOLOGI DAN TEKNOUSAHAWANAN (FPTT)</div>
          <div class="doc-title">BORANG PENILAIAN KEMAHIRAN INSANIAH (SOFT SKILLS) INDUSTRI</div>
          <div style="font-size: 8.5pt; color: #475569; margin-top: 2px;">
            PROGRAM SARJANA MUDA 2u2i WORK-BASED LEARNING (WBL)
          </div>
        </div>
        <div style="width: 82px; text-align: right; font-size: 7.5pt; color: #64748b;">
          <strong>FPTT-WBL</strong><br/>
          Soft Skills (${weightPercent}%)
        </div>
      </div>

      <div class="meta-grid">
        <div class="meta-card">
          <div style="font-weight: bold; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; margin-bottom: 4px; color: #1e3a8a;">
            MAKLUMAT PELAJAR & PENEMPATAN
          </div>
          <div><strong>Nama Pelajar:</strong> ${evaluation.studentName}</div>
          <div><strong>No. Matrik:</strong> ${evaluation.studentMatric}</div>
          <div><strong>Program:</strong> ${evaluation.studentProgram || 'SARJANA MUDA TEKNOUSAHAWANAN (BTEC)'}</div>
          <div><strong>Syarikat Penempatan:</strong> ${evaluation.companyName}</div>
        </div>
        <div class="meta-card">
          <div style="font-weight: bold; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; margin-bottom: 4px; color: #1e3a8a;">
            MAKLUMAT KURSUS & PENILAI
          </div>
          <div><strong>Kursus:</strong> ${evaluation.courseCode} - ${evaluation.courseName}</div>
          <div><strong>Komponen Rasmi:</strong> ${part?.partCode || 'Bahagian B'} (Pemberat ${weightPercent}%)</div>
          <div><strong>Jurulatih Industri (JI):</strong> ${evaluation.trainerName} (${evaluation.trainerPosition || 'Jurulatih Industri'})</div>
          <div><strong>Pensyarah Kursus:</strong> ${evaluation.verifiedByLecturerName || evaluation.lecturerName || 'Pensyarah Kursus FPTT'}</div>
        </div>
      </div>

      <div class="desc-box">
        <div style="font-weight: bold; color: #1e40af; font-size: 9pt;">
          ${part?.partTitle || 'Borang Penilaian Kemahiran Insaniah & Etika Profesional'}
        </div>
        <div style="color: #334155; margin-top: 2px;">
          ${part?.description || 'Dinilai oleh Jurulatih Industri (JI) berasaskan pemerhatian sikap, etika, komunikasi, kerja berpasukan dan disiplin pelajar di industri.'}
        </div>
      </div>

      <table class="rubric-table">
        <thead>
          <tr>
            <th style="width: 45px; text-align: center;">No.</th>
            <th>Kriteria Penilaian Kemahiran Insaniah (Soft Skills)</th>
            <th style="width: 135px; text-align: center;">Tahap Prestasi</th>
            <th style="width: 85px; text-align: center;">Skor (Maks: 4)</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
          <tr style="background: #f8fafc; font-weight: bold;">
            <td colspan="3" style="text-align: right; padding-right: 12px; font-size: 9pt;">
              JUMLAH MARKAH SOFT SKILLS (MAKSIMUM: ${maxMarks} MARKAH):
            </td>
            <td style="text-align: center; font-size: 11.5pt; color: #1e3a8a; background: #e0f2fe;">
              ${hasAnyScore ? `${rawTotal} / ${maxMarks} (${percentage}%)` : `- / ${maxMarks}`}
            </td>
          </tr>
          <tr style="background: #ecfdf5; font-weight: bold;">
            <td colspan="3" style="text-align: right; padding-right: 12px; font-size: 9pt; color: #065f46;">
              SUMBANGAN MARKAH PEMBERAT KURSUS (${weightPercent}%) & GRED UTeM:
            </td>
            <td style="text-align: center; font-size: 11pt; color: #065f46;">
              ${hasAnyScore ? `${weightedMark} / ${weightPercent}% (${gradeObj.grade})` : `- / ${weightPercent}%`}
            </td>
          </tr>
        </tbody>
      </table>

      <div style="border: 1px solid #cbd5e1; border-radius: 4px; padding: 10px; margin-bottom: 10px; background: #fafafa;">
        <div style="font-weight: bold; color: #1e3a8a; margin-bottom: 4px; font-size: 8.5pt;">
          ULASAN & CADANGAN JURULATIH INDUSTRI (JI):
        </div>
        <div style="font-style: italic; color: #334155; font-size: 9pt; min-height: 36px;">
          ${evaluation.trainerComments ? `"${evaluation.trainerComments}"` : 'Tiada ulasan tambahan direkodkan.'}
        </div>
        ${evaluation.trainerRecommendation ? `
          <div style="font-size: 8.5pt; color: #065f46; margin-top: 6px; font-weight: 600;">
            Cadangan / Syor: ${evaluation.trainerRecommendation}
          </div>
        ` : ''}
      </div>

      ${evaluation.lecturerComments ? `
        <div style="border: 1px solid #93c5fd; border-radius: 4px; padding: 8px 10px; margin-bottom: 10px; background: #eff6ff;">
          <div style="font-weight: bold; color: #1e3a8a; margin-bottom: 3px; font-size: 8.5pt;">
            ULASAN PENGESAHAN PENSYARAH KURSUS (UTeM):
          </div>
          <div style="font-style: italic; color: #1e293b; font-size: 8.5pt;">
            "${evaluation.lecturerComments}"
          </div>
        </div>
      ` : ''}

      <div class="sign-grid">
        <div class="sign-box">
          <div style="font-weight: bold; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 4px;">
            Tandatangan Jurulatih Industri (JI):
          </div>
          ${renderSignatureSlotHtml('softskills-trainer', 'Jurulatih Industri', resolvedSoftTrainerSig, undefined, 'trainer')}
          <div>Nama: <strong>${evaluation.trainerName}</strong></div>
          <div>Jawatan: ${evaluation.trainerPosition || 'Jurulatih Industri'}</div>
          <div>Tarikh: ${evaluation.submittedAt ? new Date(evaluation.submittedAt).toLocaleDateString('ms-MY') : new Date().toLocaleDateString('ms-MY')}</div>
        </div>
        <div class="sign-box">
          <div style="font-weight: bold; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 4px;">
            Pengesahan Pensyarah Kursus / Fakulti (TPF):
          </div>
          ${renderSignatureSlotHtml('softskills-lecturer', 'Pensyarah Kursus', resolvedSoftLecturerSig, undefined, 'lecturer')}
          <div>Nama: <strong>${evaluation.verifiedByLecturerName || evaluation.lecturerName || 'Pensyarah Kursus FPTT'}</strong></div>
          <div>Fakulti: FPTT, Universiti Teknikal Malaysia Melaka</div>
          <div>Status: <span style="color: #065f46; font-weight: bold;">${evaluation.status === 'verified_by_lecturer' ? 'Disahkan' : hasAnyScore ? 'Dalam Tindakan' : 'Belum Dinilai'}</span></div>
        </div>
      </div>

      <div style="margin-top: 20px; border-top: 1px solid #cbd5e1; padding-top: 6px; font-size: 7.5pt; color: #64748b; display: flex; justify-content: space-between;">
        <div>Borang Rasmi Penilaian Soft Skills (Kemahiran Insaniah) • ${evaluation.courseCode} • FPTT UTeM</div>
        <div>Dicetak melalui Sistem Pengurusan WBL FPTT • ${new Date().toLocaleString('ms-MY')}</div>
      </div>
      ${getDigitalSignaturePrintScript({
        evaluationId: evaluation.id && !evaluation.id.startsWith('temp_') ? evaluation.id : undefined,
        studentId: evaluation.studentId,
        studentMatric: evaluation.studentMatric,
        courseCode: evaluation.courseCode,
        scope: 'soft_skills',
        trainerName: evaluation.trainerName,
        lecturerName: evaluation.verifiedByLecturerName || evaluation.lecturerName
      })}
    </body>
    </html>
  `;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
};

