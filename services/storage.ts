
import { User, Company, Application, UserRole, AdConfig, UserActivity, Notification, WeeklyLogbook, DailyLogEntry, CourseLecturerAssignment, StudentEvaluation, EvaluationStatus, CourseAnnouncement, CourseAnnouncementReadReceipt, WBLMessage, WBLConversation, PsmCaseStudyWeeklyLog, PsmLogbookStatus, TrainerCV, TrainerCVStatus, EvaluationSignatureScope, PersistedFormSignature } from '../types';
import { COORDINATOR_ACCOUNT, DEFAULT_WBL_COURSES, calculateUTeMGrade } from '../constants';
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore, collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot, query, writeBatch, getDoc, getDocs } from 'firebase/firestore';
import { IDBDocStorage } from './idbStorage';
import {
  getStudentPlacementStatus,
  isValidCompanyName,
  normalizeText,
  normalizeMatric,
  cleanPersonName,
  resolveEnrolledStudentIdentity
} from '../utils/wblRemindersAndEnrollment';
import { DEFAULT_PLACED_STUDENTS } from '../constants/wblPlacementData';

const MANUAL_ENROLL_OVERRIDE_KEY = 'wbl_manual_enrolled_map';
const MANUAL_UNENROLL_OVERRIDE_KEY = 'wbl_manual_unenrolled_map';
let isAutoEnrollRunning = false;
let autoEnrollSyncTimer: ReturnType<typeof setTimeout> | null = null;

const readOverrideMap = (key: string): Record<string, string[]> => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const writeOverrideMap = (key: string, map: Record<string, string[]>) => {
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {}
};

const STORAGE_KEYS = {
  USERS: 'wbl_users',
  COMPANIES: 'wbl_companies',
  APPLICATIONS: 'wbl_applications',
  SESSION: 'wbl_session',
  AD_CONFIG: 'wbl_ad_config',
  ACTIVITIES: 'wbl_activities',
  NOTIFICATIONS: 'wbl_notifications',
  LOGBOOKS: 'wbl_weekly_logbooks',
  COURSE_ASSIGNMENTS: 'wbl_course_lecturer_assignments',
  EVALUATIONS: 'wbl_student_evaluations',
  COURSE_ANNOUNCEMENTS: 'wbl_course_announcements',
  WBL_CONVERSATIONS: 'wbl_conversations',
  WBL_MESSAGES: 'wbl_messages',
  PSM_CASE_STUDY_LOGS: 'wbl_psm_case_study_logs',
  TRAINER_CVS: 'wbl_trainer_cvs',
  EVALUATION_SIGNATURES: 'wbl_evaluation_signatures'
};

const firebaseConfig = {
  apiKey: "AIzaSyAPAspAMGl6eevn__-mc-EW8ZKGw9J09dY",
  authDomain: "wblfptt.firebaseapp.com",
  projectId: "wblfptt",
  storageBucket: "wblfptt.firebasestorage.app",
  messagingSenderId: "293839705020",
  appId: "1:293839705020:web:452106a8d873256fc711b9",
  measurementId: "G-DCP1822ZES"
};

let db: any = null;
let unsubscribeListeners: (() => void)[] = [];
let inMemoryUsers: User[] = [];
let inMemoryApplications: Application[] = [];
let inMemoryLogbooks: WeeklyLogbook[] = [];
let inMemoryCourseAssignments: CourseLecturerAssignment[] = [];
let inMemoryEvaluations: StudentEvaluation[] = [];
let inMemoryAnnouncements: CourseAnnouncement[] = [];
let inMemoryConversations: WBLConversation[] = [];
let inMemoryMessages: WBLMessage[] = [];
let inMemoryPsmLogs: PsmCaseStudyWeeklyLog[] = [];
let inMemoryTrainerCVs: TrainerCV[] = [];
let inMemoryEvaluationSignatures: PersistedFormSignature[] = [];

const stripHeavyFields = (obj: any): any => {
  if (!obj || typeof obj !== 'object') return obj;
  const clone = { ...obj };
  if (typeof clone.application_letter_image === 'string' && clone.application_letter_image.length > 50000) {
    clone.application_letter_image = 'idb_stored';
  }
  if (typeof clone.reply_form_image === 'string' && clone.reply_form_image.length > 50000) {
    clone.reply_form_image = 'idb_stored';
  }
  if (typeof clone.offer_letter_image === 'string' && clone.offer_letter_image.length > 50000) {
    clone.offer_letter_image = 'idb_stored';
  }
  if (typeof clone.profile_image === 'string' && clone.profile_image.length > 5000) {
    clone.profile_image = 'idb_stored';
  }
  return clone;
};

const safeSaveLocalStorage = (key: string, data: any) => {
  try {
    let payload = data;
    if (Array.isArray(data)) {
      payload = data.map(item => stripHeavyFields(item));
    } else if (data && typeof data === 'object') {
      payload = stripHeavyFields(data);
    }
    localStorage.setItem(key, JSON.stringify(payload));
  } catch (e) {
    console.warn(`localStorage quota exceeded for ${key}, running aggressive quota relief:`, e);
    try {
      // 1. Trim activities in storage to 25 items
      try {
        const rawActs = localStorage.getItem(STORAGE_KEYS.ACTIVITIES);
        if (rawActs) {
          const acts = JSON.parse(rawActs);
          if (acts.length > 25) {
            localStorage.setItem(STORAGE_KEYS.ACTIVITIES, JSON.stringify(acts.slice(0, 25)));
          }
        }
      } catch {}

      // 2. Trim notifications in storage to 25 items
      try {
        const rawNotifs = localStorage.getItem(STORAGE_KEYS.NOTIFICATIONS);
        if (rawNotifs) {
          const notifs = JSON.parse(rawNotifs);
          if (notifs.length > 25) {
            localStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(notifs.slice(0, 25)));
          }
        }
      } catch {}

      // 3. Offload any heavy user profile image from data to IDB if saving USERS
      let stripped = data;
      if (Array.isArray(data)) {
        stripped = data.map(item => {
          const s = stripHeavyFields(item);
          if (s.profile_image && s.profile_image.length > 200) {
            IDBDocStorage.saveDocument(`${s.id}_profile_image`, s.profile_image).catch(() => {});
            s.profile_image = 'idb_stored';
          }
          return s;
        });
      } else if (data && typeof data === 'object') {
        stripped = stripHeavyFields(data);
      }

      localStorage.setItem(key, JSON.stringify(stripped));
    } catch (err2) {
      console.warn(`Secondary quota relief failed for ${key}, executing emergency cleanup:`, err2);
      try {
        localStorage.removeItem(STORAGE_KEYS.ACTIVITIES);
        localStorage.removeItem(STORAGE_KEYS.NOTIFICATIONS);

        let minimal = data;
        if (Array.isArray(data)) {
          minimal = data.map(item => {
            const s = stripHeavyFields(item);
            if (s.profile_image) s.profile_image = 'idb_stored';
            return s;
          });
        }
        localStorage.setItem(key, JSON.stringify(minimal));
      } catch (err3) {
        console.error(`Emergency save failed for ${key}. Data retained in memory:`, err3);
      }
    }
  }
};

const hydrateUsersFromIDB = async () => {
  try {
    const docs = await IDBDocStorage.getAllDocuments();
    let updated = false;
    inMemoryUsers = inMemoryUsers.map(user => {
      let userCopy = { ...user };
      const profileKey = `${user.id}_profile_image`;
      if (docs[profileKey] && (!userCopy.profile_image || userCopy.profile_image === 'idb_stored')) {
        userCopy.profile_image = docs[profileKey];
        updated = true;
      }
      return userCopy;
    });
    if (updated) {
      notifyListeners();
    }
  } catch (err) {
    console.warn('Failed to hydrate users from IndexedDB:', err);
  }
};

const cleanAndMigrateLocalStorage = async () => {
  try {
    const rawUsers = localStorage.getItem(STORAGE_KEYS.USERS);
    if (rawUsers) {
      const users: User[] = JSON.parse(rawUsers);
      let modified = false;
      const filteredUsers = users.filter(u => {
        if (!u.name) return true;
        return true;
      });
      for (const u of filteredUsers) {
        if (u.profile_image && u.profile_image.startsWith('data:') && u.profile_image.length > 5000) {
          try {
            await IDBDocStorage.saveDocument(`${u.id}_profile_image`, u.profile_image);
            u.profile_image = 'idb_stored';
            modified = true;
          } catch (e) {
            console.warn('Failed to migrate user photo to IDB:', e);
          }
        }
      }
      if (modified) {
        safeSaveLocalStorage(STORAGE_KEYS.USERS, filteredUsers);
        inMemoryUsers = filteredUsers;
      }
    }
  } catch (e) {
    console.warn('cleanAndMigrateLocalStorage error:', e);
  }

  // Keep evaluations and logbooks clean and consistent

  // Disentangle and fix any messages from Hisham that were linked to Muhamad Amirul bin Razali
  try {
    const rawConvs = localStorage.getItem(STORAGE_KEYS.WBL_CONVERSATIONS);
    const rawMsgs = localStorage.getItem(STORAGE_KEYS.WBL_MESSAGES);
    let convs: WBLConversation[] = rawConvs ? JSON.parse(rawConvs) : [];
    let msgs: WBLMessage[] = rawMsgs ? JSON.parse(rawMsgs) : [];
    let convsModified = false;
    let msgsModified = false;

    // 1. Find if there are messages from Hisham
    const hishamMsgs = msgs.filter(m => 
      (m.senderName && m.senderName.toLowerCase().includes('hisham')) ||
      m.senderId === 'hisham_trainer' || m.senderId === 'hisham'
    );

    // Ensure a dedicated direct conversation for Hisham exists
    let hishamConv = convs.find(c => c.id === 'conv_direct_hisham' || (
      c.type === 'direct' && Object.values(c.participantNames || {}).some(n => n.toLowerCase().includes('hisham'))
    ));

    if (hishamMsgs.length > 0) {
      if (!hishamConv) {
        const now = new Date().toISOString();
        const latestHishamMsg = hishamMsgs[hishamMsgs.length - 1];
        hishamConv = {
          id: 'conv_direct_hisham',
          type: 'direct',
          title: 'En. Hisham & Dr. Mohd Guzairy',
          participantIds: ['hisham_trainer', 'coordinator_guzairy', 'coordinator'],
          participantRoles: {
            'hisham_trainer': UserRole.TRAINER,
            'coordinator_guzairy': UserRole.COORDINATOR,
            'coordinator': UserRole.COORDINATOR
          },
          participantNames: {
            'hisham_trainer': latestHishamMsg.senderName || 'En. Hisham bin Ahmad',
            'coordinator_guzairy': 'Dr. Mohd Guzairy bin Abd Ghani',
            'coordinator': 'Penyelaras WBL FPTT'
          },
          participantCompanies: {
            'hisham_trainer': latestHishamMsg.senderCompany || 'Industri Rakan WBL',
            'coordinator_guzairy': 'FPTT UTeM',
            'coordinator': 'Penyelaras WBL FPTT'
          },
          lastMessageSnippet: latestHishamMsg.content.slice(0, 80),
          lastMessageAt: latestHishamMsg.createdAt || now,
          lastSenderName: latestHishamMsg.senderName,
          createdAt: hishamMsgs[0]?.createdAt || now,
          updatedAt: latestHishamMsg.createdAt || now
        };
        convs.unshift(hishamConv);
        convsModified = true;
      }

      // Check each Hisham message: if it is pointing to a conversation that is associated with "Amirul" or "Razali", or is in a trio/group where it got stuck
      msgs.forEach(m => {
        const isFromHisham = m.senderName && m.senderName.toLowerCase().includes('hisham');
        if (isFromHisham && m.conversationId !== hishamConv?.id) {
          const parentConv = convs.find(c => c.id === m.conversationId);
          const isStuckWithAmirul = parentConv && (
            (parentConv.title && (parentConv.title.includes('Amirul') || parentConv.title.includes('Razali'))) ||
            (parentConv.relatedStudentName && (parentConv.relatedStudentName.includes('Amirul') || parentConv.relatedStudentName.includes('Razali')))
          );
          if (isStuckWithAmirul || parentConv?.id === 'conv_trio_faris') {
            m.conversationId = hishamConv!.id;
            msgsModified = true;
          }
        }
      });
    }

    // 2. Clean up any conversation that had legacy demo names (Faris, Amirul, Razali)
    convs.forEach(c => {
      if (c.relatedStudentName && (c.relatedStudentName.toLowerCase().includes('faris') || c.relatedStudentName.toLowerCase().includes('amirul') || c.relatedStudentName.toLowerCase().includes('razali'))) {
        c.relatedStudentName = 'aaron';
        c.relatedStudentMatric = '123456';
        c.relatedStudentId = '51515bde-267d-43a0-9c43-a31919d77933';
        if (c.title && (c.title.includes('Faris') || c.title.includes('Amirul') || c.title.includes('Razali'))) {
          c.title = 'Perbincangan Pelatih - aaron (CYCLE PROCESS)';
        }
        convsModified = true;
      }
      // If a Direct conversation has relatedStudentName, remove it (direct chats must not show "Pelatih: ...")
      if (c.type === 'direct' && c.relatedStudentName) {
        c.relatedStudentName = undefined;
        c.relatedStudentId = undefined;
        c.relatedStudentMatric = undefined;
        convsModified = true;
      }
      // If a conversation is titled or involves Hisham, ensure it doesn't have relatedStudentName of Amirul
      const mentionsHisham = (c.title && c.title.toLowerCase().includes('hisham')) ||
        Object.values(c.participantNames || {}).some(n => n.toLowerCase().includes('hisham'));
      if (mentionsHisham && c.relatedStudentName && (c.relatedStudentName.includes('Amirul') || c.relatedStudentName.includes('Razali'))) {
        c.relatedStudentName = undefined;
        c.type = 'direct';
        c.title = 'En. Hisham & Penyelaras WBL';
        convsModified = true;
      }
    });

    // 3. Purge any fabricated demo logbooks from localStorage to strictly keep real active records (5 pelajar)
    const rawStoredLogs = localStorage.getItem(STORAGE_KEYS.LOGBOOKS);
    if (rawStoredLogs) {
      try {
        const storedLogs: WeeklyLogbook[] = JSON.parse(rawStoredLogs);
        const filteredLogs = storedLogs.filter(l => {
          const sName = (l.studentName || '').toLowerCase();
          const sMatric = (l.studentMatric || '').toLowerCase();
          if (sName.includes('faris') || sName.includes('amirul') || sName.includes('razali') || sName.includes('aina farhana') || sMatric === 'b032110045') {
            return false;
          }
          return true;
        });
        if (filteredLogs.length !== storedLogs.length) {
          safeSaveLocalStorage(STORAGE_KEYS.LOGBOOKS, filteredLogs);
          inMemoryLogbooks = filteredLogs;
        }
      } catch (e) {
        console.warn('Logbook migration check warning:', e);
      }
    }

    if (convsModified) {
      safeSaveLocalStorage(STORAGE_KEYS.WBL_CONVERSATIONS, convs);
      inMemoryConversations = convs;
    }
    if (msgsModified) {
      safeSaveLocalStorage(STORAGE_KEYS.WBL_MESSAGES, msgs);
      inMemoryMessages = msgs;
    }
  } catch (e) {
    console.warn('Disentangle Hisham and Amirul messages error:', e);
  }

  try {
    const rawActs = localStorage.getItem(STORAGE_KEYS.ACTIVITIES);
    if (rawActs) {
      const acts = JSON.parse(rawActs);
      if (acts.length > 40) {
        safeSaveLocalStorage(STORAGE_KEYS.ACTIVITIES, acts.slice(0, 40));
      }
    }
  } catch {}

  // Initialize intake for student users if missing
  try {
    const rawUsers = localStorage.getItem(STORAGE_KEYS.USERS);
    if (rawUsers) {
      const uList = JSON.parse(rawUsers);
      if (Array.isArray(uList)) {
        let uModified = false;
        uList.forEach((u: any) => {
          if (u.role === UserRole.STUDENT && !u.intake) {
            u.intake = 'Ambilan 1';
            uModified = true;
          }
        });
        if (uModified) {
          safeSaveLocalStorage(STORAGE_KEYS.USERS, uList);
          inMemoryUsers = uList;
        }
      }
    }
  } catch {}

  try {
    const rawNotifs = localStorage.getItem(STORAGE_KEYS.NOTIFICATIONS);
    if (rawNotifs) {
      const notifs = JSON.parse(rawNotifs);
      if (notifs.length > 40) {
        safeSaveLocalStorage(STORAGE_KEYS.NOTIFICATIONS, notifs.slice(0, 40));
      }
    }
  } catch {}

  try {
    const rawAssignments = localStorage.getItem(STORAGE_KEYS.COURSE_ASSIGNMENTS);
    if (rawAssignments) {
      const assignments: CourseLecturerAssignment[] = JSON.parse(rawAssignments);
      const unique = new Map<string, CourseLecturerAssignment>();
      let modified = false;
      assignments.forEach(ca => {
        const normKey = (ca.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, ' ').trim().toUpperCase();
        if (!normKey) return;
        if (!unique.has(normKey)) {
          unique.set(normKey, ca);
        } else {
          modified = true;
          const existing = unique.get(normKey)!;
          if (new Date(ca.updatedAt || 0).getTime() > new Date(existing.updatedAt || 0).getTime()) {
            unique.set(normKey, ca);
          }
        }
      });
      if (modified) {
        const deduped = Array.from(unique.values());
        safeSaveLocalStorage(STORAGE_KEYS.COURSE_ASSIGNMENTS, deduped);
        inMemoryCourseAssignments = deduped;
      }
    }
  } catch {}
};

const hydrateAppsFromIDB = async () => {
  try {
    const docs = await IDBDocStorage.getAllDocuments();
    let updated = false;
    inMemoryApplications = inMemoryApplications.map(app => {
      let appCopy = { ...app };
      const appLetKey = `${app.id}_app_letter`;
      const replyKey = `${app.id}_reply_form`;
      const offerKey = `${app.id}_offer_letter`;

      if (docs[appLetKey] && (!appCopy.application_letter_image || appCopy.application_letter_image === 'idb_stored')) {
        appCopy.application_letter_image = docs[appLetKey];
        updated = true;
      }
      if (docs[replyKey] && (!appCopy.reply_form_image || appCopy.reply_form_image === 'idb_stored')) {
        appCopy.reply_form_image = docs[replyKey];
        updated = true;
      }
      if (docs[offerKey] && (!appCopy.offer_letter_image || appCopy.offer_letter_image === 'idb_stored')) {
        appCopy.offer_letter_image = docs[offerKey];
        updated = true;
      }
      return appCopy;
    });
    if (updated) {
      notifyListeners();
    }
  } catch (err) {
    console.warn('Failed to hydrate apps from IndexedDB:', err);
  }
};

const initFirebase = () => {
  try {
    const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();
    db = getFirestore(app);
    setupRealtimeListeners();
  } catch (e) {
    console.error('Firebase init failed', e);
  }
};

const setupRealtimeListeners = () => {
  if (!db) return;
  unsubscribeListeners.forEach(unsub => unsub());
  unsubscribeListeners = [];

  const syncCollection = (colName: string, storageKey: string) => {
    const q = query(collection(db, colName));
    const unsub = onSnapshot(q, (snapshot) => {
      const data: any[] = [];
      snapshot.forEach((doc) => {
        data.push(doc.data());
      });
      if (!snapshot.empty || snapshot.metadata.fromCache === false) {
        if (colName === 'users') {
          const firestoreUsers = data as User[];
          const userMap = new Map<string, User>();
          // Preserve local inMemoryUsers
          inMemoryUsers.forEach(u => {
            if (u && u.id) userMap.set(u.id, u);
          });
          // Merge with Firestore data
          firestoreUsers.forEach(fUser => {
            if (!fUser || !fUser.id) return;
            const localUser = userMap.get(fUser.id);
            userMap.set(fUser.id, {
              ...localUser,
              ...fUser,
              password: fUser.password || localUser?.password || '123456',
              profile_image: (fUser.profile_image && fUser.profile_image !== 'idb_stored') ? fUser.profile_image : localUser?.profile_image,
              is_active: fUser.is_active !== undefined ? fUser.is_active : (localUser?.is_active ?? true),
              is_approved: fUser.is_approved !== undefined ? fUser.is_approved : (localUser?.is_approved ?? true),
            });
          });
          inMemoryUsers = Array.from(userMap.values());
          safeSaveLocalStorage(storageKey, inMemoryUsers);
        } else if (colName === 'applications') {
          const firestoreApps = data as Application[];
          inMemoryApplications = firestoreApps.map(fApp => {
            const localApp = inMemoryApplications.find(a => a.id === fApp.id);
            return {
              ...fApp,
              application_letter_image: (fApp.application_letter_image && fApp.application_letter_image !== 'idb_stored') ? fApp.application_letter_image : localApp?.application_letter_image,
              reply_form_image: (fApp.reply_form_image && fApp.reply_form_image !== 'idb_stored') ? fApp.reply_form_image : localApp?.reply_form_image,
              offer_letter_image: (fApp.offer_letter_image && fApp.offer_letter_image !== 'idb_stored') ? fApp.offer_letter_image : localApp?.offer_letter_image,
            };
          });
          safeSaveLocalStorage(storageKey, inMemoryApplications);
        } else if (colName === 'course_assignments') {
          const rawAssignments = data as CourseLecturerAssignment[];
          const uniqueMap = new Map<string, CourseLecturerAssignment>();
          rawAssignments.forEach(ca => {
            const cleanKey = (ca.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, ' ').trim().toUpperCase();
            if (!uniqueMap.has(cleanKey)) {
              uniqueMap.set(cleanKey, ca);
            } else {
              const prev = uniqueMap.get(cleanKey)!;
              if (new Date(ca.updatedAt || 0).getTime() >= new Date(prev.updatedAt || 0).getTime()) {
                uniqueMap.set(cleanKey, ca);
              }
            }
          });
          const deduplicated = Array.from(uniqueMap.values());
          inMemoryCourseAssignments = deduplicated;
          safeSaveLocalStorage(storageKey, deduplicated);
        } else if (colName === 'student_evaluations') {
          inMemoryEvaluations = data as StudentEvaluation[];
          safeSaveLocalStorage(storageKey, data);
        } else if (colName === 'weekly_logbooks') {
          inMemoryLogbooks = data as WeeklyLogbook[];
          safeSaveLocalStorage(storageKey, data);
        } else if (colName === 'wbl_conversations') {
          inMemoryConversations = data as WBLConversation[];
          safeSaveLocalStorage(storageKey, data);
        } else if (colName === 'wbl_messages') {
          inMemoryMessages = data as WBLMessage[];
          safeSaveLocalStorage(storageKey, data);
        } else if (colName === 'trainer_cvs') {
          inMemoryTrainerCVs = data as TrainerCV[];
          safeSaveLocalStorage(storageKey, data);
        } else if (colName === 'evaluation_signatures') {
          inMemoryEvaluationSignatures = data as PersistedFormSignature[];
          safeSaveLocalStorage(storageKey, data);
        } else {
          safeSaveLocalStorage(storageKey, data);
        }
        notifyListeners();

        // Trigger safe background auto-enroll & orphan UUID cleanup once core collections sync from Firestore
        if (colName === 'users' || colName === 'applications' || colName === 'course_assignments') {
          if (autoEnrollSyncTimer) clearTimeout(autoEnrollSyncTimer);
          autoEnrollSyncTimer = setTimeout(() => {
            if (inMemoryUsers.some((u) => u.role === UserRole.STUDENT)) {
              StorageService.autoEnrollPlacedStudentsAllCourses({ notifyNew: false }).catch(() => {});
            }
          }, 250);
        }
      }
    }, (error) => {
        console.error(`Sync Error for ${colName}:`, error);
    });
    unsubscribeListeners.push(unsub);
  };

  syncCollection('users', STORAGE_KEYS.USERS);
  syncCollection('companies', STORAGE_KEYS.COMPANIES);
  syncCollection('applications', STORAGE_KEYS.APPLICATIONS);
  syncCollection('activities', STORAGE_KEYS.ACTIVITIES);
  syncCollection('notifications', STORAGE_KEYS.NOTIFICATIONS);
  syncCollection('weekly_logbooks', STORAGE_KEYS.LOGBOOKS);
  syncCollection('course_announcements', STORAGE_KEYS.COURSE_ANNOUNCEMENTS);
  syncCollection('course_assignments', STORAGE_KEYS.COURSE_ASSIGNMENTS);
  syncCollection('student_evaluations', STORAGE_KEYS.EVALUATIONS);
  syncCollection('wbl_conversations', STORAGE_KEYS.WBL_CONVERSATIONS);
  syncCollection('wbl_messages', STORAGE_KEYS.WBL_MESSAGES);
  syncCollection('psm_case_study_logs', STORAGE_KEYS.PSM_CASE_STUDY_LOGS);
  syncCollection('trainer_cvs', STORAGE_KEYS.TRAINER_CVS);
  syncCollection('evaluation_signatures', STORAGE_KEYS.EVALUATION_SIGNATURES);
  
  const unsubAd = onSnapshot(doc(db, 'settings', 'ad_config'), (snapshot) => {
    if (snapshot.exists()) {
      safeSaveLocalStorage(STORAGE_KEYS.AD_CONFIG, snapshot.data());
      notifyListeners();
    }
  });
  unsubscribeListeners.push(unsubAd);
};

const listeners: (() => void)[] = [];
const notifyListeners = () => {
  listeners.forEach(l => l());
};

const generateId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return Date.now().toString(36) + Math.random().toString(36).substr(2);
};

const sanitizeForFirebase = (obj: any): any => {
  if (obj === undefined) return null;
  if (obj === null) return null;
  if (Array.isArray(obj)) return obj.map(v => sanitizeForFirebase(v));
  if (typeof obj === 'object') {
    const clean: any = {};
    for (const key in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        clean[key] = sanitizeForFirebase(obj[key]);
      }
    }
    return clean;
  }
  return obj;
};

const getCurrentUser = (): User | null => {
  try {
    const session = localStorage.getItem(STORAGE_KEYS.SESSION);
    if (!session) return null;
    const user = JSON.parse(session);
    if (user && user.profile_image === 'idb_stored') {
      const full = inMemoryUsers.find(u => u.id === user.id);
      if (full?.profile_image && full.profile_image !== 'idb_stored') {
        user.profile_image = full.profile_image;
      }
    }
    return user;
  } catch {
    return null;
  }
};

const isCoordinator = () => {
  const user = getCurrentUser();
  if (!user) return false;
  return user.username === COORDINATOR_ACCOUNT.username || user.role === UserRole.COORDINATOR;
};

const isJKWBL = () => {
  const user = getCurrentUser();
  return user?.is_jkwbl === true;
};

const hasSystemAccess = () => isCoordinator() || isJKWBL();

const init = () => {
  if (!localStorage.getItem(STORAGE_KEYS.USERS)) safeSaveLocalStorage(STORAGE_KEYS.USERS, []);
  if (!localStorage.getItem(STORAGE_KEYS.COMPANIES)) safeSaveLocalStorage(STORAGE_KEYS.COMPANIES, []);
  if (!localStorage.getItem(STORAGE_KEYS.APPLICATIONS)) safeSaveLocalStorage(STORAGE_KEYS.APPLICATIONS, []);
  if (!localStorage.getItem(STORAGE_KEYS.NOTIFICATIONS)) safeSaveLocalStorage(STORAGE_KEYS.NOTIFICATIONS, []);
  if (!localStorage.getItem(STORAGE_KEYS.LOGBOOKS)) safeSaveLocalStorage(STORAGE_KEYS.LOGBOOKS, []);
  if (!localStorage.getItem(STORAGE_KEYS.COURSE_ASSIGNMENTS)) safeSaveLocalStorage(STORAGE_KEYS.COURSE_ASSIGNMENTS, []);
  if (!localStorage.getItem(STORAGE_KEYS.EVALUATIONS)) safeSaveLocalStorage(STORAGE_KEYS.EVALUATIONS, []);
  
  const rawAd = localStorage.getItem(STORAGE_KEYS.AD_CONFIG);
  if (!rawAd) {
    safeSaveLocalStorage(STORAGE_KEYS.AD_CONFIG, { items: [], isEnabled: false });
  }

  try {
    inMemoryUsers = JSON.parse(localStorage.getItem(STORAGE_KEYS.USERS) || '[]');
  } catch {
    inMemoryUsers = [];
  }

  try {
    inMemoryApplications = JSON.parse(localStorage.getItem(STORAGE_KEYS.APPLICATIONS) || '[]');
  } catch {
    inMemoryApplications = [];
  }

  try {
    inMemoryLogbooks = JSON.parse(localStorage.getItem(STORAGE_KEYS.LOGBOOKS) || '[]');
  } catch {
    inMemoryLogbooks = [];
  }

  try {
    inMemoryCourseAssignments = JSON.parse(localStorage.getItem(STORAGE_KEYS.COURSE_ASSIGNMENTS) || '[]');
  } catch {
    inMemoryCourseAssignments = [];
  }

  try {
    inMemoryEvaluations = JSON.parse(localStorage.getItem(STORAGE_KEYS.EVALUATIONS) || '[]');
  } catch {
    inMemoryEvaluations = [];
  }

  try {
    inMemoryTrainerCVs = JSON.parse(localStorage.getItem(STORAGE_KEYS.TRAINER_CVS) || '[]');
  } catch {
    inMemoryTrainerCVs = [];
  }

  cleanAndMigrateLocalStorage();
  hydrateUsersFromIDB();
  hydrateAppsFromIDB();

  initFirebase();
};

init();

export const StorageService = {
  subscribe: (callback: () => void) => {
    listeners.push(callback);
    return () => {
      const index = listeners.indexOf(callback);
      if (index > -1) listeners.splice(index, 1);
    };
  },

  isCloudEnabled: () => !!db,

  getAdConfig: (): AdConfig => {
    const data = localStorage.getItem(STORAGE_KEYS.AD_CONFIG);
    return data ? JSON.parse(data) : { items: [], isEnabled: false };
  },

  updateAdConfig: async (config: AdConfig): Promise<void> => {
    if (!isCoordinator()) throw new Error('Hanya Penyelaras boleh mengemaskini iklan.');
    if (db) await setDoc(doc(db, 'settings', 'ad_config'), sanitizeForFirebase(config));
    safeSaveLocalStorage(STORAGE_KEYS.AD_CONFIG, config);
    notifyListeners();
  },

  uploadLocalToCloud: async () => {
    if (!hasSystemAccess()) throw new Error('Akses Ditolak.');
    if (!db) throw new Error('Cloud tidak disambungkan');
    const batch = writeBatch(db);
    StorageService.getUsers().forEach(u => u.id && batch.set(doc(db, 'users', u.id), sanitizeForFirebase(u)));
    StorageService.getCompanies().forEach(c => c.id && batch.set(doc(db, 'companies', c.id), sanitizeForFirebase(c)));
    StorageService.getApplications().forEach(a => {
      if (a.id) {
        const payload = stripHeavyFields(a);
        batch.set(doc(db, 'applications', a.id), sanitizeForFirebase(payload));
      }
    });
    StorageService.getCourseAssignments().forEach(ca => {
      if (ca.id) {
        batch.set(doc(db, 'course_assignments', ca.id), sanitizeForFirebase(ca));
      }
    });
    StorageService.getEvaluations().forEach(ev => {
      if (ev.id) {
        batch.set(doc(db, 'student_evaluations', ev.id), sanitizeForFirebase(ev));
      }
    });
    await batch.commit();
  },

  login: async (username: string, password: string): Promise<User | null> => {
    const cleanInput = (username || '').trim();
    const cleanPass = (password || '').trim();

    if (!cleanInput || !cleanPass) return null;

    // 1. Coordinator account check
    const isCoordUser = 
      cleanInput.toLowerCase() === COORDINATOR_ACCOUNT.username.toLowerCase() ||
      cleanInput.toLowerCase() === COORDINATOR_ACCOUNT.email.toLowerCase();
    
    if (isCoordUser && cleanPass === COORDINATOR_ACCOUNT.password) {
      const user = {
        ...COORDINATOR_ACCOUNT,
        last_login_at: new Date().toISOString(),
        last_activity_at: new Date().toISOString()
      } as unknown as User;
      safeSaveLocalStorage(STORAGE_KEYS.SESSION, user);
      
      try {
        await StorageService.logActivity(
          user.id || 'coordinator-id',
          user.username,
          user.role,
          user.name,
          'login',
          'Telah log masuk ke dalam sistem.',
          'Logged into the system.'
        );
      } catch (e) {
        console.warn('Failed to log coordinator login:', e);
      }
      
      return user;
    }

    const cleanId = cleanInput.toLowerCase();
    const cleanDigits = cleanInput.replace(/[^0-9]/g, '');

    const isUserMatch = (u: User) => {
      if (!u) return false;
      if (u.username && u.username.trim().toLowerCase() === cleanId) return true;
      if (u.matric_no && u.matric_no.trim().toLowerCase() === cleanId) return true;
      if (u.email && u.email.trim().toLowerCase() === cleanId) return true;
      if (u.staff_id && u.staff_id.trim().toLowerCase() === cleanId) return true;
      if (cleanDigits.length >= 6 && u.ic_no && u.ic_no.replace(/[^0-9]/g, '') === cleanDigits) return true;
      return false;
    };

    const isPasswordMatch = (userPass: string | undefined, inputPass: string) => {
      if (!userPass) return false;
      const uP = userPass.trim();
      const iP = inputPass.trim();
      if (uP === iP) return true;
      // Case-insensitive tolerance for common reset patterns (e.g. Utem@2026 vs utem@2026)
      if (uP.toLowerCase() === iP.toLowerCase()) return true;
      return false;
    };

    // 2. Check local users
    let users = StorageService.getUsers();
    let user = users.find(u => isUserMatch(u));

    // 3. Cloud fallback: If user not found locally OR password does not match locally, check Firestore live!
    if ((!user || !isPasswordMatch(user.password, cleanPass)) && db) {
      try {
        const usersSnapshot = await getDocs(collection(db, 'users'));
        const cloudUsers: User[] = [];
        usersSnapshot.forEach(docSnap => {
          cloudUsers.push({ ...(docSnap.data() as User), id: docSnap.id });
        });

        const cloudMatch = cloudUsers.find(u => isUserMatch(u));
        if (cloudMatch) {
          user = cloudMatch;
          // Synchronize in-memory & local storage
          const userMap = new Map<string, User>();
          inMemoryUsers.forEach(u => userMap.set(u.id, u));
          cloudUsers.forEach(u => {
            const prev = userMap.get(u.id);
            userMap.set(u.id, {
              ...prev,
              ...u,
              password: u.password || prev?.password || '123456',
              profile_image: (u.profile_image && u.profile_image !== 'idb_stored') ? u.profile_image : prev?.profile_image,
              is_active: u.is_active !== undefined ? u.is_active : (prev?.is_active ?? true),
              is_approved: u.is_approved !== undefined ? u.is_approved : (prev?.is_approved ?? true),
            });
          });
          inMemoryUsers = Array.from(userMap.values());
          safeSaveLocalStorage(STORAGE_KEYS.USERS, inMemoryUsers);
          users = inMemoryUsers;
          notifyListeners();
        }
      } catch (cloudErr) {
        console.warn('Live Cloud auth check notice:', cloudErr);
      }
    }

    if (!user) {
      return null;
    }

    // Verify Password
    if (!isPasswordMatch(user.password, cleanPass)) {
      throw new Error('Kata laluan tidak sah. Sila semak semula huruf besar/kecil atau hubungi Penyelaras WBL.');
    }

    // Verify Account Status
    if (user.is_approved === false) {
      throw new Error('Akaun masih menunggu kelulusan daripada Penyelaras WBL.');
    }

    if (user.is_active === false) {
      throw new Error('Akaun anda telah dinyahaktifkan/digantung. Sila hubungi Penyelaras WBL.');
    }

    // Successful login: update timestamps
    user.last_login_at = new Date().toISOString();
    user.last_activity_at = new Date().toISOString();

    const uIdx = inMemoryUsers.findIndex(u => u.id === user!.id);
    if (uIdx !== -1) {
      inMemoryUsers[uIdx] = user;
    } else {
      inMemoryUsers.push(user);
    }
    safeSaveLocalStorage(STORAGE_KEYS.USERS, inMemoryUsers);
    safeSaveLocalStorage(STORAGE_KEYS.SESSION, stripHeavyFields(user));

    if (db) {
      try {
        await setDoc(doc(db, 'users', user.id), sanitizeForFirebase(stripHeavyFields(user)), { merge: true });
      } catch (e) {
        console.warn('Firebase login sync notice:', e);
      }
    }

    try {
      await StorageService.logActivity(
        user.id,
        user.username,
        user.role,
        user.name,
        'login',
        'Telah log masuk ke dalam sistem.',
        'Logged into the system.'
      );
    } catch (e) {
      console.warn('Failed to log user login:', e);
    }

    notifyListeners();
    return user;
  },

  logout: () => localStorage.removeItem(STORAGE_KEYS.SESSION),
  getCurrentUser,

  getUsers: (): User[] => {
    if (inMemoryUsers && inMemoryUsers.length > 0) {
      return inMemoryUsers;
    }
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEYS.USERS) || '[]');
      inMemoryUsers = data;
      return inMemoryUsers;
    } catch {
      return [];
    }
  },
  
  createUser: async (user: Omit<User, 'id'>): Promise<User> => {
    const users = StorageService.getUsers();
    if (users.some(u => u.username === user.username)) throw new Error('Username sudah wujud');
    const newUser = { ...user, id: generateId(), is_approved: user.role === UserRole.STUDENT } as User;
    
    if (newUser.profile_image && newUser.profile_image !== 'idb_stored') {
      if (newUser.profile_image.length > 5000) {
        await IDBDocStorage.saveDocument(`${newUser.id}_profile_image`, newUser.profile_image);
      }
    }

    inMemoryUsers.push(newUser);
    safeSaveLocalStorage(STORAGE_KEYS.USERS, inMemoryUsers);
    notifyListeners();

    if (db) {
      try {
        const firebaseUser = stripHeavyFields(newUser);
        await setDoc(doc(db, 'users', newUser.id), sanitizeForFirebase(firebaseUser));
      } catch (e) {
        console.warn('Firebase create user sync notice:', e);
      }
    }
    return newUser as User;
  },

  updateUser: async (updatedUser: User): Promise<User> => {
    updatedUser.last_activity_at = new Date().toISOString();

    if (updatedUser.profile_image && updatedUser.profile_image !== 'idb_stored') {
      if (updatedUser.profile_image.length > 5000) {
        await IDBDocStorage.saveDocument(`${updatedUser.id}_profile_image`, updatedUser.profile_image);
      }
    } else if (!updatedUser.profile_image) {
      await IDBDocStorage.deleteDocument(`${updatedUser.id}_profile_image`);
    }

    const idx = inMemoryUsers.findIndex(u => u.id === updatedUser.id);
    if (idx !== -1) {
      inMemoryUsers[idx] = updatedUser;
    } else {
      inMemoryUsers.push(updatedUser);
    }
    safeSaveLocalStorage(STORAGE_KEYS.USERS, inMemoryUsers);
    notifyListeners();

    if (db) {
      try {
        const firebaseUser = stripHeavyFields(updatedUser);
        await setDoc(doc(db, 'users', updatedUser.id), sanitizeForFirebase(firebaseUser), { merge: true });
      } catch (e) {
        console.warn('Firebase user sync notice:', e);
      }
    }
    
    const curSession = getCurrentUser();
    if (curSession && curSession.id === updatedUser.id) {
      safeSaveLocalStorage(STORAGE_KEYS.SESSION, stripHeavyFields(updatedUser));
    }

    // Identify update type for elegant logging
    let actType = 'profile_update';
    let msgMs = 'Telah mengemaskini maklumat profil.';
    let msgEn = 'Updated profile information.';

    if (updatedUser.role === UserRole.STUDENT) {
      msgMs = 'Telah mengemaskini maklumat pelajar / resume.';
      msgEn = 'Updated student/resume information.';
    } else if (updatedUser.role === UserRole.LECTURER) {
      msgMs = 'Telah mengemaskini maklumat pensyarah.';
      msgEn = 'Updated lecturer information.';
    }

    try {
      await StorageService.logActivity(
        updatedUser.id,
        updatedUser.username,
        updatedUser.role,
        updatedUser.name,
        actType,
        msgMs,
        msgEn
      );
    } catch (e) {
      console.warn('Failed to log update user activity:', e);
    }

    return updatedUser;
  },

  deleteUser: async (id: string): Promise<void> => {
    inMemoryUsers = inMemoryUsers.filter(u => u.id !== id);
    safeSaveLocalStorage(STORAGE_KEYS.USERS, inMemoryUsers);
    await IDBDocStorage.deleteDocument(`${id}_profile_image`);
    notifyListeners();
    if (db) {
      try {
        await deleteDoc(doc(db, 'users', id));
      } catch (e) {
        console.warn('Firebase delete user notice:', e);
      }
    }
  },

  resetUserPassword: async (userId: string, newPassword: string): Promise<User> => {
    const cur = getCurrentUser();
    if (!hasSystemAccess()) throw new Error('Hanya Penyelaras WBL yang berkuasa menetapkan semula kata laluan pengguna.');
    const cleanPass = (newPassword || '').trim();
    if (!cleanPass || cleanPass.length < 4) {
      throw new Error('Kata laluan baharu mestilah sekurang-kurangnya 4 aksara.');
    }

    let users = StorageService.getUsers();
    let idx = users.findIndex(u => u.id === userId || u.username === userId || u.matric_no === userId);

    if (idx === -1 && db) {
      try {
        const docSnap = await getDoc(doc(db, 'users', userId));
        if (docSnap.exists()) {
          const cloudU = { ...(docSnap.data() as User), id: docSnap.id };
          users.push(cloudU);
          idx = users.length - 1;
        }
      } catch (e) {
        console.warn('Could not fetch user by doc ID from Firestore:', e);
      }
    }

    if (idx === -1) throw new Error('Pengguna tidak ditemui.');

    const targetUser: User = { 
      ...users[idx], 
      password: cleanPass, 
      is_active: true, 
      is_approved: true, // Resetting password by coordinator immediately authorizes and activates account
      last_activity_at: new Date().toISOString()
    };
    users[idx] = targetUser;
    inMemoryUsers = [...users];
    safeSaveLocalStorage(STORAGE_KEYS.USERS, inMemoryUsers);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'users', targetUser.id), sanitizeForFirebase(stripHeavyFields(targetUser)), { merge: true });
      } catch (e) {
        console.warn('Firebase password reset sync notice:', e);
      }
    }

    const now = new Date().toISOString();
    try {
      await StorageService.createNotification({
        recipient_id: targetUser.id,
        recipient_role: targetUser.role,
        sender_name: cur?.name || 'Penyelaras WBL',
        title_ms: 'Kata Laluan Akaun Anda Telah Ditetapkan Semula',
        title_en: 'Your Account Password Has Been Reset',
        message_ms: `Penyelaras WBL (${cur?.name || 'Penyelaras'}) telah menetapkan semula kata laluan akaun anda (${targetUser.username}). Kata laluan baharu: ${cleanPass}`,
        message_en: `WBL Coordinator has reset your account password (${targetUser.username}). New password: ${cleanPass}`,
        is_read: false,
        created_at: now
      });
    } catch {}

    if (cur) {
      await StorageService.logActivity(
        cur.id,
        cur.username,
        cur.role,
        cur.name,
        'user_password_reset',
        `Penyelaras menetapkan semula kata laluan akaun untuk ${targetUser.name} (${targetUser.username} - ${targetUser.role}). Kata laluan baharu: ${cleanPass}`,
        `Coordinator reset password for user ${targetUser.name} (${targetUser.username} - ${targetUser.role}). New password: ${cleanPass}`
      );
    }

    return targetUser;
  },

  requestPasswordReset: async (identifier: string, note?: string): Promise<void> => {
    const cleanId = identifier.trim().toLowerCase();
    const users = StorageService.getUsers();
    const matched = users.find(u => 
      u.username.toLowerCase() === cleanId || 
      (u.email && u.email.toLowerCase() === cleanId) || 
      (u.matric_no && u.matric_no.toLowerCase() === cleanId) ||
      (u.ic_no && u.ic_no.replace(/[^0-9]/g, '') === cleanId.replace(/[^0-9]/g, ''))
    );

    const now = new Date().toISOString();
    const reqName = matched ? matched.name : identifier;
    const reqRole = matched ? matched.role : 'Pengguna';
    const reqUsername = matched ? matched.username : identifier;

    await StorageService.createNotification({
      recipient_id: 'coordinator',
      recipient_role: UserRole.COORDINATOR,
      sender_name: reqName,
      title_ms: `Permohonan Lupa Kata Laluan: ${reqName}`,
      title_en: `Password Reset Request: ${reqName}`,
      message_ms: `Pengguna ${reqName} (${reqUsername} • ${reqRole}) memohon bantuan penetapan semula kata laluan kerana terlupa. Catatan: ${note || 'Sila reset kata laluan ke akaun ini.'}`,
      message_en: `User ${reqName} (${reqUsername} • ${reqRole}) requested password reset. Note: ${note || 'Forgot password.'}`,
      is_read: false,
      created_at: now
    });
  },

  toggleUserActiveStatus: async (userId: string): Promise<User> => {
    if (!hasSystemAccess()) throw new Error('Hanya Penyelaras WBL yang berkuasa mengubah status akaun.');
    const users = StorageService.getUsers();
    const idx = users.findIndex(u => u.id === userId);
    if (idx === -1) throw new Error('Pengguna tidak ditemui.');

    const newStatus = users[idx].is_active === false;
    const targetUser = { ...users[idx], is_active: newStatus };
    users[idx] = targetUser;
    inMemoryUsers = [...users];
    safeSaveLocalStorage(STORAGE_KEYS.USERS, users);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'users', targetUser.id), sanitizeForFirebase(stripHeavyFields(targetUser)), { merge: true });
      } catch (e) {
        console.warn('Firebase status toggle sync notice:', e);
      }
    }

    return targetUser;
  },

  getCompanies: (): Company[] => JSON.parse(localStorage.getItem(STORAGE_KEYS.COMPANIES) || '[]'),
  
  createCompany: async (company: Omit<Company, 'id'>): Promise<Company> => {
    const user = getCurrentUser();
    const timestamp = new Date().toISOString();
    const isAutoApproved = user?.role === UserRole.COORDINATOR || user?.is_jkwbl;

    const newCompany: Company = { 
      ...company, 
      id: generateId(), 
      is_approved: isAutoApproved,
      created_at: timestamp, 
      updated_at: timestamp 
    } as Company;

    const companies = StorageService.getCompanies();
    companies.push(newCompany);
    safeSaveLocalStorage(STORAGE_KEYS.COMPANIES, companies);
    notifyListeners();

    if (db) await setDoc(doc(db, 'companies', newCompany.id), sanitizeForFirebase(newCompany));

    if (user) {
      user.last_activity_at = timestamp;
      const users = StorageService.getUsers();
      const uIdx = users.findIndex(u => u.id === user.id);
      if (uIdx !== -1) {
        users[uIdx] = user;
        safeSaveLocalStorage(STORAGE_KEYS.USERS, users);
      }
      safeSaveLocalStorage(STORAGE_KEYS.SESSION, stripHeavyFields(user));
      if (db) {
        await setDoc(doc(db, 'users', user.id), sanitizeForFirebase(stripHeavyFields(user)), { merge: true });
      }
      
      try {
        await StorageService.logActivity(
          user.id,
          user.username,
          user.role,
          user.name,
          'company_create',
          `Telah mencadangkan / menambah syarikat baharu: ${newCompany.company_name}.`,
          `Proposed / added a new company: ${newCompany.company_name}.`
        );
      } catch (e) {
        console.warn('Failed to log company creation activity:', e);
      }
    }

    return newCompany;
  },

  bulkCreateCompanies: async (companies: Omit<Company, 'id'>[]): Promise<void> => {
    if (!hasSystemAccess()) throw new Error('Akses Ditolak.');
    if (companies.length === 0) return;
    
    const timestamp = new Date().toISOString();
    const existing = StorageService.getCompanies();
    const newItems = companies.map(c => ({
        ...c,
        id: generateId(),
        is_approved: true,
        created_at: timestamp,
        updated_at: timestamp
    }));

    const updatedTotal = [...existing, ...newItems];
    safeSaveLocalStorage(STORAGE_KEYS.COMPANIES, updatedTotal);
    notifyListeners();

    if (db) {
        const batch = writeBatch(db);
        newItems.forEach(c => {
            batch.set(doc(db, 'companies', c.id), sanitizeForFirebase(c));
        });
        await batch.commit();
    }
  },

  bulkApproveCompanies: async (): Promise<void> => {
    if (!hasSystemAccess()) throw new Error('Akses Ditolak.');
    const companies = StorageService.getCompanies();
    const timestamp = new Date().toISOString();
    
    const updatedCompanies = companies.map(c => ({
      ...c,
      is_approved: true,
      updated_at: timestamp
    }));
    
    safeSaveLocalStorage(STORAGE_KEYS.COMPANIES, updatedCompanies);
    notifyListeners();

    if (db) {
        try {
            const batch = writeBatch(db);
            updatedCompanies.forEach(c => {
                batch.set(doc(db, 'companies', c.id), sanitizeForFirebase(c), { merge: true });
            });
            await batch.commit();
        } catch (e) {
            console.error("Gagal sinkron kelulusan ke cloud:", e);
        }
    }
  },

  repairCompanyData: async (): Promise<void> => {
    await StorageService.bulkApproveCompanies();
  },

  updateCompany: async (updatedCompany: Company): Promise<Company> => {
    const companies = StorageService.getCompanies();
    const idx = companies.findIndex(c => c.id === updatedCompany.id);
    if (idx !== -1) {
        companies[idx] = updatedCompany;
        safeSaveLocalStorage(STORAGE_KEYS.COMPANIES, companies);
        notifyListeners();
    }
    if (db) await setDoc(doc(db, 'companies', updatedCompany.id), sanitizeForFirebase(updatedCompany), { merge: true });
    return updatedCompany;
  },

  deleteCompany: async (id: string): Promise<void> => {
    const companies = StorageService.getCompanies().filter(c => c.id !== id);
    safeSaveLocalStorage(STORAGE_KEYS.COMPANIES, companies);
    notifyListeners();
    if (db) await deleteDoc(doc(db, 'companies', id));
  },

  getApplications: (): Application[] => inMemoryApplications,
  
  createApplication: async (app: Omit<Application, 'id'>): Promise<Application> => {
    const user = getCurrentUser();
    const timestamp = new Date().toISOString();
    const newApp = { ...app, id: generateId() } as Application;

    if (newApp.application_letter_image && newApp.application_letter_image !== 'idb_stored') {
      await IDBDocStorage.saveDocument(`${newApp.id}_app_letter`, newApp.application_letter_image);
    }
    if (newApp.reply_form_image && newApp.reply_form_image !== 'idb_stored') {
      await IDBDocStorage.saveDocument(`${newApp.id}_reply_form`, newApp.reply_form_image);
    }
    if (newApp.offer_letter_image && newApp.offer_letter_image !== 'idb_stored') {
      await IDBDocStorage.saveDocument(`${newApp.id}_offer_letter`, newApp.offer_letter_image);
    }

    inMemoryApplications.push(newApp);
    safeSaveLocalStorage(STORAGE_KEYS.APPLICATIONS, inMemoryApplications);
    notifyListeners();

    if (db) {
      try {
        const firebasePayload = stripHeavyFields(newApp);
        await setDoc(doc(db, 'applications', newApp.id), sanitizeForFirebase(firebasePayload));
      } catch (e) {
        console.warn('Firebase sync notice (saved locally in IndexedDB):', e);
      }
    }

    if (user) {
      user.last_activity_at = timestamp;
      const users = StorageService.getUsers();
      const uIdx = users.findIndex(u => u.id === user.id);
      if (uIdx !== -1) {
        users[uIdx] = user;
        safeSaveLocalStorage(STORAGE_KEYS.USERS, users);
      }
      safeSaveLocalStorage(STORAGE_KEYS.SESSION, user);
      if (db) {
        try {
          await setDoc(doc(db, 'users', user.id), sanitizeForFirebase(user), { merge: true });
        } catch (e) {
          console.warn('Firebase user sync notice:', e);
        }
      }

      await StorageService.logActivity(
        user.id,
        user.username,
        user.role,
        user.name,
        'apply',
        `Telah memohon latihan industri di: ${newApp.company_name}.`,
        `Applied for industrial training at: ${newApp.company_name}.`
      );
    }
    return newApp;
  },

  updateApplication: async (updatedApp: Application): Promise<Application> => {
    if (updatedApp.application_letter_image && updatedApp.application_letter_image !== 'idb_stored') {
      await IDBDocStorage.saveDocument(`${updatedApp.id}_app_letter`, updatedApp.application_letter_image);
    } else if (!updatedApp.application_letter_image) {
      await IDBDocStorage.deleteDocument(`${updatedApp.id}_app_letter`);
    }

    if (updatedApp.reply_form_image && updatedApp.reply_form_image !== 'idb_stored') {
      await IDBDocStorage.saveDocument(`${updatedApp.id}_reply_form`, updatedApp.reply_form_image);
    } else if (!updatedApp.reply_form_image) {
      await IDBDocStorage.deleteDocument(`${updatedApp.id}_reply_form`);
    }

    if (updatedApp.offer_letter_image && updatedApp.offer_letter_image !== 'idb_stored') {
      await IDBDocStorage.saveDocument(`${updatedApp.id}_offer_letter`, updatedApp.offer_letter_image);
    } else if (!updatedApp.offer_letter_image) {
      await IDBDocStorage.deleteDocument(`${updatedApp.id}_offer_letter`);
    }

    const idx = inMemoryApplications.findIndex(a => a.id === updatedApp.id);
    const oldApp = idx !== -1 ? inMemoryApplications[idx] : null;

    if (idx !== -1) {
      inMemoryApplications[idx] = updatedApp;
    } else {
      inMemoryApplications.push(updatedApp);
    }

    safeSaveLocalStorage(STORAGE_KEYS.APPLICATIONS, inMemoryApplications);
    notifyListeners();

    if (db) {
      try {
        const firebasePayload = stripHeavyFields(updatedApp);
        await setDoc(doc(db, 'applications', updatedApp.id), sanitizeForFirebase(firebasePayload), { merge: true });
      } catch (e) {
        console.warn('Firebase cloud sync notice (saved locally in IndexedDB):', e);
      }
    }

    // Track user action
    const user = getCurrentUser();
    const timestamp = new Date().toISOString();

    if (user) {
      user.last_activity_at = timestamp;
      const users = StorageService.getUsers();
      const uIdx = users.findIndex(u => u.id === user.id);
      if (uIdx !== -1) {
        users[uIdx] = user;
        safeSaveLocalStorage(STORAGE_KEYS.USERS, users);
      }
      safeSaveLocalStorage(STORAGE_KEYS.SESSION, user);
      if (db) {
        try {
          await setDoc(doc(db, 'users', user.id), sanitizeForFirebase(user), { merge: true });
        } catch (e) {
          console.warn('Firebase user sync notice:', e);
        }
      }

      // Detect what changed to log a descriptive message
      let msgMs = `Telah mengemaskini permohonan latihan industri untuk pelajar ${updatedApp.student_name}.`;
      let msgEn = `Updated industrial training application for student ${updatedApp.student_name}.`;
      let actType = 'application_update';

      if (oldApp) {
        if (oldApp.reply_form_image !== updatedApp.reply_form_image && updatedApp.reply_form_image) {
          actType = 'reply_form_upload';
          msgMs = `Telah memuat naik Borang Maklum Balas (Reply Form) untuk ${updatedApp.company_name}.`;
          msgEn = `Uploaded Reply Form for ${updatedApp.company_name}.`;
        } else if (oldApp.offer_letter_image !== updatedApp.offer_letter_image && updatedApp.offer_letter_image) {
          actType = 'offer_letter_upload';
          msgMs = `Telah memuat naik Surat Tawaran (Offer Letter) dari ${updatedApp.company_name}.`;
          msgEn = `Uploaded Offer Letter from ${updatedApp.company_name}.`;
        } else if (oldApp.application_status !== updatedApp.application_status) {
          actType = 'application_status_update';
          msgMs = `Telah menukar status permohonan ${updatedApp.student_name} di ${updatedApp.company_name} kepada "${updatedApp.application_status}".`;
          msgEn = `Changed application status for ${updatedApp.student_name} at ${updatedApp.company_name} to "${updatedApp.application_status}".`;
        } else if (oldApp.faculty_supervisor_id !== updatedApp.faculty_supervisor_id && updatedApp.faculty_supervisor_id) {
          actType = 'supervisor_assign';
          msgMs = `Telah menugaskan ${updatedApp.faculty_supervisor_name} sebagai Penyelia Fakulti untuk ${updatedApp.student_name}.`;
          msgEn = `Assigned ${updatedApp.faculty_supervisor_name} as Faculty Supervisor for ${updatedApp.student_name}.`;
        } else if (oldApp.reply_form_verified !== updatedApp.reply_form_verified) {
          actType = 'application_verification';
          msgMs = `Telah ${updatedApp.reply_form_verified ? 'mengesahkan' : 'membatalkan pengesahan'} Borang Maklum Balas untuk ${updatedApp.student_name}.`;
          msgEn = `${updatedApp.reply_form_verified ? 'Verified' : 'Unverified'} Reply Form for ${updatedApp.student_name}.`;
        }
      }

      await StorageService.logActivity(
        user.id,
        user.username,
        user.role,
        user.name,
        actType,
        msgMs,
        msgEn
      );
    }

    // Auto-enroll placed student into ALL WBL courses once placement is approved
    if (
      updatedApp.application_status === 'Diluluskan' &&
      isValidCompanyName(updatedApp.company_name)
    ) {
      try {
        const allUsers = StorageService.getUsers();
        const matchedStudent = allUsers.find(
          (u) =>
            u.role === UserRole.STUDENT &&
            (u.id === updatedApp.student_id ||
              (updatedApp.student_id && normalizeMatric(u.matric_no) === normalizeMatric(updatedApp.student_id)) ||
              (updatedApp.created_by && normalizeText(u.username) === normalizeText(updatedApp.created_by)))
        );
        if (matchedStudent) {
          await StorageService.autoEnrollPlacedStudentsAllCourses({
            targetStudentIds: [matchedStudent.id],
            notifyNew: true
          });
        }
      } catch (err) {
        console.warn('Auto-enrollment notice on application approval:', err);
      }
    }

    return updatedApp;
  },

  deleteApplication: async (id: string): Promise<void> => {
    inMemoryApplications = inMemoryApplications.filter(a => a.id !== id);
    safeSaveLocalStorage(STORAGE_KEYS.APPLICATIONS, inMemoryApplications);
    notifyListeners();

    await IDBDocStorage.deleteDocument(`${id}_app_letter`);
    await IDBDocStorage.deleteDocument(`${id}_reply_form`);
    await IDBDocStorage.deleteDocument(`${id}_offer_letter`);

    if (db) {
      try {
        await deleteDoc(doc(db, 'applications', id));
      } catch (e) {
        console.warn('Firebase delete application notice:', e);
      }
    }
  },

  setStudentPlacement: async ({
    student,
    company,
    targetApplicationId,
    deleteOtherChoices = true,
    supervisorId,
    performedBy
  }: {
    student: User;
    company: { company_name: string; company_state?: string; company_district?: string; company_address?: string };
    targetApplicationId?: string;
    deleteOtherChoices?: boolean;
    supervisorId?: string;
    performedBy?: User;
  }): Promise<{ placementApp: Application; deletedCount: number }> => {
    // 1. If supervisor is selected, update student record
    let updatedStudent = { ...student };
    if (supervisorId) {
      const users = StorageService.getUsers();
      const lecturer = users.find(u => u.id === supervisorId);
      if (lecturer) {
        updatedStudent = {
          ...updatedStudent,
          faculty_supervisor_id: lecturer.id,
          faculty_supervisor_name: lecturer.name,
          faculty_supervisor_staff_id: lecturer.staff_id || '',
          faculty_supervisor_email: lecturer.email || ''
        };
        await StorageService.updateUser(updatedStudent);
      }
    }

    // 2. Find or create the placement application
    const studentApps = inMemoryApplications.filter(a => 
      (a.student_id === student.matric_no || a.created_by === student.username)
    );

    let targetApp: Application | undefined;
    if (targetApplicationId) {
      targetApp = studentApps.find(a => a.id === targetApplicationId);
    }
    if (!targetApp) {
      targetApp = studentApps.find(a => a.company_name.trim().toLowerCase() === company.company_name.trim().toLowerCase());
    }

    let finalApp: Application;

    if (targetApp) {
      finalApp = {
        ...targetApp,
        company_name: company.company_name,
        company_state: company.company_state || targetApp.company_state,
        company_district: company.company_district || targetApp.company_district,
        application_status: 'Diluluskan',
        student_preferred: true,
        student_has_offer: true,
        reply_form_verified: true,
        faculty_supervisor_id: updatedStudent.faculty_supervisor_id || targetApp.faculty_supervisor_id,
        faculty_supervisor_name: updatedStudent.faculty_supervisor_name || targetApp.faculty_supervisor_name,
        faculty_supervisor_staff_id: updatedStudent.faculty_supervisor_staff_id || targetApp.faculty_supervisor_staff_id,
        faculty_supervisor_email: updatedStudent.faculty_supervisor_email || targetApp.faculty_supervisor_email
      };
      await StorageService.updateApplication(finalApp);
    } else {
      finalApp = await StorageService.createApplication({
        student_name: student.name,
        student_id: student.matric_no || '',
        student_email: student.email || '',
        student_program: student.program || '',
        company_name: company.company_name,
        company_state: company.company_state || 'Melaka',
        company_district: company.company_district || '',
        application_status: 'Diluluskan',
        student_preferred: true,
        student_has_offer: true,
        start_date: new Date().toISOString().split('T')[0],
        created_by: student.username,
        created_at: new Date().toISOString(),
        reply_form_verified: true,
        faculty_supervisor_id: updatedStudent.faculty_supervisor_id,
        faculty_supervisor_name: updatedStudent.faculty_supervisor_name,
        faculty_supervisor_staff_id: updatedStudent.faculty_supervisor_staff_id,
        faculty_supervisor_email: updatedStudent.faculty_supervisor_email
      });
    }

    // 3. Delete other choices if requested
    let deletedCount = 0;
    if (deleteOtherChoices) {
      const othersToDelete = inMemoryApplications.filter(a => 
        (a.student_id === student.matric_no || a.created_by === student.username) && 
        a.id !== finalApp.id
      );
      for (const other of othersToDelete) {
        await StorageService.deleteApplication(other.id);
        deletedCount++;
      }
    }

    // 3b. Auto-enroll newly placed student into ALL WBL courses
    try {
      await StorageService.autoEnrollPlacedStudentsAllCourses({
        targetStudentIds: [student.id],
        notifyNew: true
      });
    } catch (e) {
      console.warn('Auto-enroll notice during setStudentPlacement:', e);
    }

    // 4. Send notification to student
    try {
      await StorageService.createNotification({
        recipient_id: student.id || student.username,
        recipient_role: UserRole.STUDENT,
        title_ms: `Penetapan Rasmi Syarikat Penempatan WBL`,
        title_en: `Official WBL Placement Assignment`,
        message_ms: `Tahniah! Anda telah ditetapkan secara rasmi di syarikat ${company.company_name} oleh Penyelaras WBL dan telah didaftarkan secara automatik ke kesemua kursus WBL.${deletedCount > 0 ? ` Sebanyak ${deletedCount} permohonan pilihan lain telah dipadamkan.` : ''}`,
        message_en: `Congratulations! You have been officially assigned to ${company.company_name} by WBL Coordinator and automatically enrolled into all WBL courses.${deletedCount > 0 ? ` ${deletedCount} other application choices have been deleted.` : ''}`,
        is_read: false,
        created_at: new Date().toISOString(),
        sender_name: performedBy?.name || 'Penyelaras WBL',
        application_id: finalApp.id
      });
    } catch (e) {
      console.warn('Failed to send placement notification:', e);
    }

    // 5. Log activity
    if (performedBy) {
      try {
        await StorageService.logActivity(
          performedBy.id,
          performedBy.username,
          performedBy.role,
          performedBy.name,
          'placement_set_by_coordinator',
          `Menetapkan syarikat penempatan rasmi "${company.company_name}" untuk pelajar ${student.name} (${student.matric_no})${deletedCount > 0 ? ` dan memadam ${deletedCount} pilihan lain` : ''}.`,
          `Assigned official placement "${company.company_name}" for student ${student.name} (${student.matric_no})${deletedCount > 0 ? ` and deleted ${deletedCount} other choices` : ''}.`
        );
      } catch (e) {
        console.warn('Failed to log placement activity:', e);
      }
    }

    return { placementApp: finalApp, deletedCount };
  },

  deleteOtherStudentApplications: async (studentMatricOrUsername: string, keepAppId: string): Promise<number> => {
    const others = inMemoryApplications.filter(a => 
      (a.student_id === studentMatricOrUsername || a.created_by === studentMatricOrUsername) && 
      a.id !== keepAppId
    );
    for (const other of others) {
      await StorageService.deleteApplication(other.id);
    }
    return others.length;
  },

  getActivities: (): UserActivity[] => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEYS.ACTIVITIES) || '[]') as UserActivity[];
    } catch {
      return [];
    }
  },

  logActivity: async (
    userId: string,
    username: string,
    userRole: UserRole,
    name: string,
    type: string,
    description_ms: string,
    description_en: string
  ): Promise<void> => {
    const activities = StorageService.getActivities();
    const newActivity: UserActivity = {
      id: generateId(),
      userId,
      username,
      userRole,
      name,
      type,
      description_ms,
      description_en,
      timestamp: new Date().toISOString()
    };
    activities.unshift(newActivity);
    const trimmed = activities.slice(0, 40);
    safeSaveLocalStorage(STORAGE_KEYS.ACTIVITIES, trimmed);
    notifyListeners();
    if (db) {
      try {
        await setDoc(doc(db, 'activities', newActivity.id), sanitizeForFirebase(newActivity));
      } catch (e) {
        console.error('Failed to sync activity to cloud:', e);
      }
    }
  },

  getNotifications: (): Notification[] => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEYS.NOTIFICATIONS) || '[]') as Notification[];
    } catch {
      return [];
    }
  },

  createNotification: async (notif: Omit<Notification, 'id'>): Promise<Notification> => {
    const notifications = StorageService.getNotifications();
    const newNotif: Notification = {
      ...notif,
      id: generateId()
    };
    notifications.unshift(newNotif);
    const trimmed = notifications.slice(0, 40);
    safeSaveLocalStorage(STORAGE_KEYS.NOTIFICATIONS, trimmed);
    notifyListeners();
    if (db) {
      try {
        await setDoc(doc(db, 'notifications', newNotif.id), sanitizeForFirebase(newNotif));
      } catch (e) {
        console.error('Failed to sync notification to cloud:', e);
      }
    }
    return newNotif;
  },

  markNotificationAsRead: async (id: string): Promise<void> => {
    const notifications = StorageService.getNotifications();
    const idx = notifications.findIndex(n => n.id === id);
    if (idx !== -1) {
      notifications[idx].is_read = true;
      safeSaveLocalStorage(STORAGE_KEYS.NOTIFICATIONS, notifications);
      notifyListeners();
      if (db) {
        await setDoc(doc(db, 'notifications', id), { is_read: true }, { merge: true });
      }
    }
  },

  markAllNotificationsAsRead: async (recipientId: string): Promise<void> => {
    const notifications = StorageService.getNotifications();
    let updated = false;
    const updatedNotifications = notifications.map(n => {
      const isRecipient = n.recipient_id === recipientId || (recipientId === 'coordinator' && n.recipient_id === 'coordinator');
      if (isRecipient && !n.is_read) {
        n.is_read = true;
        updated = true;
      }
      return n;
    });
    if (updated) {
      safeSaveLocalStorage(STORAGE_KEYS.NOTIFICATIONS, updatedNotifications);
      notifyListeners();
      if (db) {
        const batch = writeBatch(db);
        updatedNotifications.forEach(n => {
          const isRecipient = n.recipient_id === recipientId || (recipientId === 'coordinator' && n.recipient_id === 'coordinator');
          if (isRecipient && n.is_read) {
            batch.set(doc(db, 'notifications', n.id), { is_read: true }, { merge: true });
          }
        });
        await batch.commit();
      }
    }
  },

  deleteNotification: async (id: string): Promise<void> => {
    const notifications = StorageService.getNotifications().filter(n => n.id !== id);
    safeSaveLocalStorage(STORAGE_KEYS.NOTIFICATIONS, notifications);
    notifyListeners();
    if (db) await deleteDoc(doc(db, 'notifications', id));
  },

  // ==================== DAILY & WEEKLY LOGBOOK MODULE ====================
  getWeeklyLogbooks: (): WeeklyLogbook[] => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.LOGBOOKS);
      if (raw) {
        const parsed = JSON.parse(raw) as WeeklyLogbook[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const cleanParsed = parsed.filter(l => {
            const sName = (l.studentName || '').toLowerCase();
            const sMatric = (l.studentMatric || '').toLowerCase();
            return !sName.includes('faris') && !sName.includes('amirul') && !sName.includes('razali') && !sName.includes('aina farhana') && sMatric !== 'b032110045';
          });
          if (cleanParsed.length > 0) {
            inMemoryLogbooks = cleanParsed;
            return cleanParsed;
          }
        }
      }
    } catch {}

    // Seed default logbooks from the 5 active student records if none exist locally
    if (inMemoryLogbooks.length === 0) {
      const realActiveLogs: WeeklyLogbook[] = [
        {
          id: 'a6d42d34-da5a-42f6-a0f0-9769e90e788f',
          studentId: '51515bde-267d-43a0-9c43-a31919d77933',
          studentName: 'aaron',
          studentMatric: '123456',
          studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
          companyName: 'CYCLE PROCESS SDN BHD',
          companyAddress: 'Perai, Pulau Pinang',
          weekNumber: 1,
          startDate: '2026-09-28',
          endDate: '2026-10-02',
          totalHours: 40,
          entries: [
            {
              id: 'entry_1790481046975_0',
              day: 'Isnin',
              date: '2026-09-28',
              startTime: '08:30',
              endTime: '17:30',
              department: 'ict',
              tasks: 'belajar guna software AWS dan konfigurasi sistem asas syarikat',
              learningOutcomes: 'dapat belajar benda baru mengenai perkhidmatan awan',
              toolsUsed: 'aws, docker',
              remarks: 'berjalan lancar'
            },
            {
              id: 'entry_1790481046975_1',
              day: 'Selasa',
              date: '2026-09-29',
              startTime: '08:30',
              endTime: '17:30',
              department: 'ict',
              tasks: 'menguji pipeline aplikasi dan semakan log operasi harian',
              learningOutcomes: 'memahami aliran kerja automasi industri',
              toolsUsed: 'aws, git',
              remarks: 'selesai mengikut jadual'
            },
            {
              id: 'entry_1790481046975_2',
              day: 'Rabu',
              date: '2026-09-30',
              startTime: '08:30',
              endTime: '17:30',
              department: 'ict',
              tasks: 'pengurusan dokumentasi teknikal dan latihan bersama pasukan ICT',
              learningOutcomes: 'meningkatkan kemahiran kolaborasi teknikal',
              toolsUsed: 'aws, excel',
              remarks: 'disemak oleh jurulatih'
            },
            {
              id: 'entry_1790481046975_3',
              day: 'Khamis',
              date: '2026-10-01',
              startTime: '08:30',
              endTime: '17:30',
              department: 'ict',
              tasks: 'analisis kestabilan pelayan dan pemantauan perkhidmatan dalam talian',
              learningOutcomes: 'kemahiran diagnostik insiden teknologi',
              toolsUsed: 'aws console',
              remarks: 'tiada ralat'
            },
            {
              id: 'entry_1790481046975_4',
              day: 'Jumaat',
              date: '2026-10-02',
              startTime: '08:30',
              endTime: '17:30',
              department: 'ict',
              tasks: 'rumusan mingguan dan penyerahan logbook kepada jurulatih industri',
              learningOutcomes: 'memahami standard pelaporan WBL universiti',
              toolsUsed: 'aws, portal wbl',
              remarks: 'logbook telah disahkan'
            }
          ],
          weeklySummary: 'Minggu pertama pendedahan operasi ICT di CYCLE PROCESS SDN BHD. Mempelajari pengurusan infrastruktur awan.',
          status: 'verified',
          submittedAt: '2026-09-27T04:03:56.104Z',
          verifiedByTrainerId: '3c83f639-c17c-4644-9cc4-b77421c2e6d3',
          trainerName: 'hisham',
          trainerPosition: 'Pengurus Operasi',
          trainerCompany: 'CYCLE PROCESS SDN BHD',
          trainerEmail: 'hisham@gmail.com',
          trainerPhone: '01875435554',
          trainerRating: 'cemerlang',
          trainerComments: 'terbaik pelajar ini, berdisiplin dan cepat belajar',
          verifiedAt: '2026-09-27T04:04:32.736Z',
          supervisorName: 'Fahrin',
          supervisorStaffId: '034567',
          supervisorComments: 'ok semua power, teruskan prestasi cemerlang',
          supervisorReviewedAt: '2026-09-27T04:11:42.315Z',
          createdAt: '2026-09-27T04:03:51.337Z',
          updatedAt: '2026-09-27T04:11:42.315Z'
        },
        {
          id: 'c66c8e9b-9c6b-42e3-9453-a7d22f3a19dc',
          studentId: '0b27c9ec-d003-4043-9fac-f2162ce675ef',
          studentName: 'NURUL IZZATI BINTI YUSRI',
          studentMatric: 'B062310215',
          studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
          companyName: 'PETRONAS Chemicals Marketing (Labuan) Ltd,',
          companyAddress: 'KL, Kuala Lumpur',
          weekNumber: 1,
          startDate: '2026-09-28',
          endDate: '2026-10-02',
          totalHours: 40,
          entries: [
            {
              id: 'entry_1790744886551_0',
              day: 'Isnin',
              date: '2026-09-28',
              startTime: '08:00',
              endTime: '17:00',
              department: 'Reporting & Planning execution',
              tasks: 'Attended staff card registration for CRIS ID and participated in an introduction session with the units within the department. Received reading materials on Introduction to Aromatics and MTBE.',
              learningOutcomes: 'Gained an initial understanding of the department structure and the roles of different units. Developed basic knowledge of Aromatics and MTBE, domestic demand, Inventory Monitoring.',
              toolsUsed: 'NA',
              remarks: ''
            },
            {
              id: 'entry_1790744886551_1',
              day: 'Selasa',
              date: '2026-09-29',
              startTime: '08:00',
              endTime: '17:00',
              department: 'Reporting & Planning execution',
              tasks: 'Collected the company laptop from ICT Department and created company email. Learned how to enter and update information in Excel worksheet for planning purposes.',
              learningOutcomes: 'Gained basic understanding of the planning process and how shipment-related information is recorded and organised in Excel.',
              toolsUsed: 'Company Laptop and Microsoft Excel',
              remarks: ''
            },
            {
              id: 'entry_1790744886551_2',
              day: 'Rabu',
              date: '2026-09-30',
              startTime: '08:00',
              endTime: '17:00',
              department: 'Reporting & Planning execution',
              tasks: 'Attended team meeting and observed team members presenting work. Received detailed introduction to reporting and planning execution processes.',
              learningOutcomes: 'Gained a better understanding of the team reporting and planning processes, as well as the different tasks performed on a daily, weekly and monthly basis.',
              toolsUsed: 'Microsoft Teams and Microsoft Excel',
              remarks: ''
            },
            {
              id: 'entry_1790744886551_3',
              day: 'Khamis',
              date: '2026-10-01',
              startTime: '08:00',
              endTime: '17:00',
              department: 'Reporting & Planning execution',
              tasks: 'Attended the November 2026 Sales Plan Finalization Discussion from 10:00 AM to 11:00 AM, followed by the HRPIB discussion from 11:00 AM to 12:00 PM.',
              learningOutcomes: 'Gained an understanding of professional meeting practices, effective communication and discussion skills in corporate environment.',
              toolsUsed: 'Microsoft Teams and Microsoft Excel',
              remarks: ''
            }
          ],
          weeklySummary: 'Pendedahan awal unit Reporting & Planning execution di PETRONAS Chemicals Marketing (Labuan) Ltd.',
          status: 'draft',
          trainerName: 'Noorul Shanida binti Ahmad Fadzil',
          trainerPosition: 'Head of Planning MAM Department',
          createdAt: '2026-09-30T05:45:19.849Z',
          updatedAt: '2026-10-01T05:42:20.894Z'
        },
        {
          id: '6c60c019-149e-4f4a-a03e-a6a9d938ac88',
          studentId: '8ad1aac5-d624-41c1-9607-e379b3c19e43',
          studentName: 'AUNI HAZIQAH BINTI HASWADI',
          studentMatric: 'B062310703',
          studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
          companyName: 'FERRY RICH SDN BHD',
          companyAddress: 'Melaka Tengah, Melaka',
          weekNumber: 1,
          startDate: '2026-09-28',
          endDate: '2026-10-02',
          totalHours: 40,
          entries: [
            {
              id: 'entry_1790729167504_0',
              day: 'Isnin',
              date: '2026-09-28',
              startTime: '08:30',
              endTime: '17:30',
              department: 'Pemasaran & Operasi',
              tasks: 'Sesi orientasi dan taklimat syarikat bersama pengurusan FERRY RICH SDN BHD.',
              learningOutcomes: 'Memahami visi perniagaan dan carta organisasi syarikat.',
              toolsUsed: 'Microsoft Office',
              remarks: ''
            },
            {
              id: 'entry_1790729167504_1',
              day: 'Selasa',
              date: '2026-09-29',
              startTime: '08:30',
              endTime: '17:30',
              department: 'Pemasaran & Operasi',
              tasks: 'Mempelajari sistem pengurusan inventori produk dan aliran jualan.',
              learningOutcomes: 'Kemahiran mengesan stok dan data transaksi produk.',
              toolsUsed: 'Sistem POS, Excel',
              remarks: ''
            },
            {
              id: 'entry_1790729167504_2',
              day: 'Rabu',
              date: '2026-09-30',
              startTime: '08:30',
              endTime: '17:30',
              department: 'Pemasaran & Operasi',
              tasks: 'Menjalankan semakan data pelanggan dan menyedia kempen promosi digital.',
              learningOutcomes: 'Pendedahan teknik pemasaran media sosial dan khidmat pelanggan.',
              toolsUsed: 'Canva, Meta Business Suite',
              remarks: ''
            },
            {
              id: 'entry_1790729167504_3',
              day: 'Khamis',
              date: '2026-10-01',
              startTime: '08:30',
              endTime: '17:30',
              department: 'Pemasaran & Operasi',
              tasks: 'Membantu penyelarasan pesanan jualan dan pengesahan pembayaran pelanggan.',
              learningOutcomes: 'Kemahiran ketelitian perakaunan asas dan pengurusan masa.',
              toolsUsed: 'Excel, Invoicing System',
              remarks: ''
            }
          ],
          weeklySummary: 'Perkembangan minggu pertama di FERRY RICH SDN BHD berjalan sangat lancar.',
          status: 'draft',
          createdAt: '2026-09-30T00:46:40.392Z',
          updatedAt: '2026-10-01T02:10:48.222Z'
        },
        {
          id: '22d36369-28f6-43ef-b350-068663226bc2',
          studentId: '59c1517d-2bbb-449e-aaea-b4bf6386db85',
          studentName: 'LAILA SURAYA BT ADNAN',
          studentMatric: 'B062310801',
          studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
          companyName: 'FERRY RICH SDN BHD',
          companyAddress: 'Melaka Tengah, Melaka',
          weekNumber: 1,
          startDate: '2026-09-28',
          endDate: '2026-10-02',
          totalHours: 40,
          entries: [
            {
              id: 'entry_1790644032781_0',
              day: 'Isnin',
              date: '2026-09-28',
              startTime: '08:30',
              endTime: '17:30',
              department: 'Database',
              tasks: 'Listed the advantages, functions, weaknesses, potential buyers, USP, and WIN products for Sabun Badang products.',
              learningOutcomes: 'Learned how to analyse products by identifying their advantages, functions, weaknesses, potential buyers, USP and evaluate product strengths from a marketing perspective.',
              toolsUsed: 'Excel',
              remarks: ''
            },
            {
              id: 'entry_1790644032781_1',
              day: 'Selasa',
              date: '2026-09-29',
              startTime: '08:30',
              endTime: '17:30',
              department: 'Database',
              tasks: 'Performed a SWOT analysis on various air freshener products by evaluating their strengths, weaknesses, opportunities, and potential threats in the market.',
              learningOutcomes: 'Gained knowledge in evaluating products and understanding market conditions through SWOT analysis.',
              toolsUsed: 'Excel',
              remarks: ''
            }
          ],
          weeklySummary: 'Analisis produk dan kajian pasaran bagi rangkaian produk syarikat.',
          status: 'draft',
          createdAt: '2026-09-29T01:09:04.551Z',
          updatedAt: '2026-09-30T01:44:41.717Z'
        },
        {
          id: '353b1ea7-634e-4381-a46f-b54ba003fa1e',
          studentId: '16589537-e73b-4c9b-8c6f-1802f9a92290',
          studentName: 'NOOR SUHAILA BINTI MOHAMED',
          studentMatric: 'B062310610',
          studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
          companyName: 'Amtis Solution Sdn.Bhd',
          companyAddress: 'Ayer Keroh, Melaka',
          weekNumber: 1,
          startDate: '2026-09-28',
          endDate: '2026-10-02',
          totalHours: 40,
          entries: [
            {
              id: 'entry_1790604681951_0',
              day: 'Isnin',
              date: '2026-09-28',
              startTime: '08:30',
              endTime: '18:00',
              department: 'Admin',
              tasks: 'Menyusun Fail Amtis Solution dan Pasa Technology Sdn.Bhd mengikut tahun, semakan fail September 2025-Ogos 2026 untuk audit tahunan, dan Key in Payment Voucher.',
              learningOutcomes: 'Memahami cara menyusun dan mengurus fail syarikat, semakan dokumen kewangan audit tahunan, serta proses merekodkan Payment Voucher secara tepat.',
              toolsUsed: 'Google Drive, Docker, Email, Excel, Trello',
              remarks: ''
            }
          ],
          weeklySummary: 'Pengurusan rekod pentadbiran dan dokumen audit syarikat Amtis Solution.',
          status: 'draft',
          createdAt: '2026-09-28T14:22:25.284Z',
          updatedAt: '2026-09-28T14:22:25.284Z'
        }
      ];

      inMemoryLogbooks = realActiveLogs;
      safeSaveLocalStorage(STORAGE_KEYS.LOGBOOKS, realActiveLogs);
      return realActiveLogs;
    }

    return inMemoryLogbooks;
  },

  getStudentLogbooks: (studentIdOrMatric: string): WeeklyLogbook[] => {
    const all = StorageService.getWeeklyLogbooks();
    return all.filter(l => l.studentId === studentIdOrMatric || l.studentMatric === studentIdOrMatric)
              .sort((a, b) => a.weekNumber - b.weekNumber);
  },

  getTrainerLogbooks: (trainerId: string, companyName?: string): WeeklyLogbook[] => {
    const all = StorageService.getWeeklyLogbooks();
    const cleanComp = (companyName || '').trim().toLowerCase();
    return all.filter(l => {
      if (l.verifiedByTrainerId === trainerId) return true;
      if (cleanComp && l.companyName && l.companyName.trim().toLowerCase() === cleanComp) return true;
      return false;
    }).sort((a, b) => b.weekNumber - a.weekNumber);
  },

  getLogbookById: (id: string): WeeklyLogbook | undefined => {
    const all = StorageService.getWeeklyLogbooks();
    return all.find(l => l.id === id);
  },

  saveWeeklyLogbook: async (logbookData: Partial<WeeklyLogbook> & { studentId: string; weekNumber: number }): Promise<WeeklyLogbook> => {
    const all = StorageService.getWeeklyLogbooks();
    const existingIndex = all.findIndex(l => 
      (logbookData.id && l.id === logbookData.id) || 
      (l.studentId === logbookData.studentId && l.weekNumber === logbookData.weekNumber)
    );

    const now = new Date().toISOString();
    let savedLogbook: WeeklyLogbook;

    if (existingIndex !== -1) {
      const existing = all[existingIndex];
      savedLogbook = {
        ...existing,
        ...logbookData,
        id: existing.id,
        updatedAt: now
      };
      all[existingIndex] = savedLogbook;
    } else {
      savedLogbook = {
        ...logbookData,
        id: logbookData.id || generateId(),
        studentId: logbookData.studentId,
        studentName: logbookData.studentName || '',
        studentMatric: logbookData.studentMatric || '',
        studentProgram: logbookData.studentProgram || '',
        companyName: logbookData.companyName || '',
        companyAddress: logbookData.companyAddress || '',
        weekNumber: logbookData.weekNumber,
        startDate: logbookData.startDate || new Date().toISOString().split('T')[0],
        endDate: logbookData.endDate || new Date().toISOString().split('T')[0],
        totalHours: logbookData.totalHours || 40,
        entries: logbookData.entries || [],
        weeklySummary: logbookData.weeklySummary || '',
        status: logbookData.status || 'draft',
        createdAt: now,
        updatedAt: now
      };
      all.push(savedLogbook);
    }

    inMemoryLogbooks = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.LOGBOOKS, all);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'weekly_logbooks', savedLogbook.id), sanitizeForFirebase(savedLogbook));
      } catch (err) {
        console.error('Failed to sync logbook to Firebase:', err);
      }
    }

    return savedLogbook;
  },

  submitWeeklyLogbook: async (id: string, trainerDetails?: { name?: string; email?: string; position?: string; company?: string; trainerId?: string }): Promise<WeeklyLogbook> => {
    const all = StorageService.getWeeklyLogbooks();
    const target = all.find(l => l.id === id);
    if (!target) throw new Error('Buku log tidak ditemui.');

    const now = new Date().toISOString();
    const updated: WeeklyLogbook = {
      ...target,
      status: 'submitted',
      submittedAt: now,
      updatedAt: now,
      trainerName: trainerDetails?.name || target.trainerName,
      trainerEmail: trainerDetails?.email || target.trainerEmail,
      trainerPosition: trainerDetails?.position || target.trainerPosition,
      trainerCompany: trainerDetails?.company || target.companyName,
      verifiedByTrainerId: trainerDetails?.trainerId || target.verifiedByTrainerId
    };

    const newAll = all.map(l => l.id === id ? updated : l);
    inMemoryLogbooks = [...newAll];
    safeSaveLocalStorage(STORAGE_KEYS.LOGBOOKS, newAll);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'weekly_logbooks', id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.error('Cloud sync error for logbook submit:', e);
      }
    }

    // Send notification to BOTH Industry Trainer (JI) AND Faculty Supervisor (Penyelia Fakulti)
    try {
      const allUsers = StorageService.getUsers();
      const allApps = StorageService.getApplications();
      const studentUser = allUsers.find(
        (u) =>
          u.id === updated.studentId ||
          (updated.studentMatric && normalizeMatric(u.matric_no) === normalizeMatric(updated.studentMatric))
      );
      const studentApp = allApps.find(
        (a) =>
          (updated.studentMatric && normalizeMatric(a.student_id) === normalizeMatric(updated.studentMatric)) ||
          (studentUser?.username && normalizeText(a.created_by) === normalizeText(studentUser.username))
      );

      // 1. Notify Industry Trainer(s)
      const trainerComp = normalizeText(updated.companyName);
      const matchedTrainers = allUsers.filter(
        (u) =>
          (u.role === UserRole.TRAINER || (u.role === UserRole.SUPERVISOR && Boolean(u.has_dual_role))) &&
          (u.id === (trainerDetails?.trainerId || updated.verifiedByTrainerId || studentUser?.industry_trainer_id) ||
            (Boolean(trainerComp) &&
              Boolean(u.company_affiliation) &&
              normalizeText(u.company_affiliation).includes(trainerComp)))
      );

      const trainerRecipients =
        matchedTrainers.length > 0
          ? matchedTrainers.map((t) => t.id)
          : [trainerDetails?.trainerId || 'trainer'];

      for (const recipientId of Array.from(new Set(trainerRecipients))) {
        await StorageService.createNotification({
          recipient_id: recipientId,
          recipient_role: UserRole.TRAINER,
          sender_name: updated.studentName,
          sender_matric: updated.studentMatric,
          title_ms: `Peringatan Pengesahan Buku Log - Minggu ${updated.weekNumber}`,
          title_en: `Logbook Verification Reminder - Week ${updated.weekNumber}`,
          message_ms: `Pelajar ${updated.studentName} (${updated.studentMatric}) telah menghantar Buku Log Mingguan Minggu ${updated.weekNumber} di ${updated.companyName}. Mohon pengesahan Jurulatih Industri.`,
          message_en: `Student ${updated.studentName} (${updated.studentMatric}) submitted Week ${updated.weekNumber} logbook at ${updated.companyName} for Industry Trainer verification.`,
          is_read: false,
          created_at: now
        });
      }

      // 2. Notify Faculty Supervisor (Penyelia Fakulti)
      const facultySupId =
        studentUser?.faculty_supervisor_id ||
        studentApp?.faculty_supervisor_id ||
        allUsers.find(
          (u) =>
            u.role === UserRole.LECTURER &&
            normalizeText(u.name) ===
              normalizeText(studentUser?.faculty_supervisor_name || studentApp?.faculty_supervisor_name)
        )?.id;

      if (facultySupId) {
        await StorageService.createNotification({
          recipient_id: facultySupId,
          recipient_role: UserRole.LECTURER,
          sender_name: updated.studentName,
          sender_matric: updated.studentMatric,
          title_ms: `Peringatan Semakan & Pengesahan Buku Log - Minggu ${updated.weekNumber}`,
          title_en: `Faculty Supervisor Logbook Verification - Week ${updated.weekNumber}`,
          message_ms: `Pelajar seliaan ${updated.studentName} (${updated.studentMatric}) telah menghantar Buku Log Minggu ${updated.weekNumber} di ${updated.companyName}. Mohon semakan & pengesahan Penyelia Fakulti.`,
          message_en: `Supervised student ${updated.studentName} (${updated.studentMatric}) submitted Week ${updated.weekNumber} logbook at ${updated.companyName} for Faculty Supervisor review.`,
          is_read: false,
          created_at: now
        });
      }
    } catch {}

    const currentUser = getCurrentUser();
    if (currentUser) {
      await StorageService.logActivity(
        currentUser.id,
        currentUser.username,
        currentUser.role,
        currentUser.name,
        'LOGBOOK_SUBMIT',
        `Menghantar Log Latihan Harian Minggu ${updated.weekNumber} untuk pengesahan jurulatih industri.`,
        `Submitted Daily Training Log for Week ${updated.weekNumber} for industry coach verification.`
      );
    }

    return updated;
  },

  verifyWeeklyLogbook: async (id: string, verification: {
    trainerName: string;
    trainerPosition: string;
    trainerCompany?: string;
    trainerComments: string;
    trainerRating?: 'cemerlang' | 'baik' | 'memuaskan' | 'perlu_bimbingan';
    verifiedByTrainerId?: string;
    trainerEmail?: string;
    trainerPhone?: string;
  }): Promise<WeeklyLogbook> => {
    const all = StorageService.getWeeklyLogbooks();
    const target = all.find(l => l.id === id);
    if (!target) throw new Error('Buku log tidak dijumpai.');

    const now = new Date().toISOString();
    const updated: WeeklyLogbook = {
      ...target,
      status: 'verified',
      verifiedAt: now,
      updatedAt: now,
      trainerName: verification.trainerName,
      trainerPosition: verification.trainerPosition,
      trainerCompany: verification.trainerCompany || target.companyName,
      trainerComments: verification.trainerComments,
      trainerRating: verification.trainerRating || 'cemerlang',
      verifiedByTrainerId: verification.verifiedByTrainerId,
      trainerEmail: verification.trainerEmail || target.trainerEmail,
      trainerPhone: verification.trainerPhone || target.trainerPhone,
      revisionNotes: undefined
    };

    const newAll = all.map(l => l.id === id ? updated : l);
    inMemoryLogbooks = [...newAll];
    safeSaveLocalStorage(STORAGE_KEYS.LOGBOOKS, newAll);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'weekly_logbooks', id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.error('Cloud sync error for logbook verify:', e);
      }
    }

    // Send notification to the student
    try {
      await StorageService.createNotification({
        recipient_id: updated.studentId,
        recipient_role: UserRole.STUDENT,
        sender_name: verification.trainerName,
        title_ms: `Logbook Minggu ${updated.weekNumber} Telah Disahkan!`,
        title_en: `Week ${updated.weekNumber} Logbook Verified!`,
        message_ms: `Tahniah! Jurulatih Industri (${verification.trainerName}) telah mengesahkan logbook harian anda bagi Minggu ${updated.weekNumber}. Ulasan: "${verification.trainerComments || 'Disahkan dengan jayanya'}"`,
        message_en: `Congratulations! Industry Coach (${verification.trainerName}) verified your Week ${updated.weekNumber} logbook. Feedback: "${verification.trainerComments || 'Verified successfully'}"`,
        is_read: false,
        created_at: now
      });
    } catch {}

    const currentUser = getCurrentUser();
    if (currentUser) {
      await StorageService.logActivity(
        currentUser.id,
        currentUser.username,
        currentUser.role,
        currentUser.name,
        'LOGBOOK_VERIFIED',
        `Mengesahkan Logbook Latihan Harian Minggu ${updated.weekNumber} bagi pelajar ${updated.studentName} (${updated.studentMatric}).`,
        `Verified Week ${updated.weekNumber} Daily Training Log for student ${updated.studentName} (${updated.studentMatric}).`
      );
    }

    return updated;
  },

  requestRevisionWeeklyLogbook: async (id: string, revisionNotes: string, trainerName: string): Promise<WeeklyLogbook> => {
    const all = StorageService.getWeeklyLogbooks();
    const target = all.find(l => l.id === id);
    if (!target) throw new Error('Buku log tidak dijumpai.');

    const now = new Date().toISOString();
    const updated: WeeklyLogbook = {
      ...target,
      status: 'revision',
      revisionNotes,
      updatedAt: now
    };

    const newAll = all.map(l => l.id === id ? updated : l);
    inMemoryLogbooks = [...newAll];
    safeSaveLocalStorage(STORAGE_KEYS.LOGBOOKS, newAll);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'weekly_logbooks', id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.error('Cloud sync error for logbook revision request:', e);
      }
    }

    // Send notification to student
    try {
      await StorageService.createNotification({
        recipient_id: updated.studentId,
        recipient_role: UserRole.STUDENT,
        sender_name: trainerName,
        title_ms: `Pembetulan Logbook Diperlukan - Minggu ${updated.weekNumber}`,
        title_en: `Logbook Revision Needed - Week ${updated.weekNumber}`,
        message_ms: `Jurulatih Industri (${trainerName}) meminta pembetulan bagi logbook Minggu ${updated.weekNumber}. Catatan: "${revisionNotes}"`,
        message_en: `Industry Coach (${trainerName}) requested revisions for Week ${updated.weekNumber} logbook. Notes: "${revisionNotes}"`,
        is_read: false,
        created_at: now
      });
    } catch {}

    return updated;
  },

  directVerifyWeeklyLogbook: async (id: string, trainer: {
    trainerId: string;
    trainerName: string;
    trainerPosition?: string;
    trainerCompany?: string;
    trainerEmail?: string;
    trainerPhone?: string;
    trainerRating?: 'cemerlang' | 'baik' | 'memuaskan' | 'perlu_bimbingan';
    trainerComments?: string;
  }): Promise<WeeklyLogbook> => {
    return StorageService.verifyWeeklyLogbook(id, {
      trainerName: trainer.trainerName,
      trainerPosition: trainer.trainerPosition || 'Jurulatih Industri (Industry Coach)',
      trainerCompany: trainer.trainerCompany,
      trainerComments: trainer.trainerComments?.trim() || 'Disahkan aktiviti harian dan kemahiran industri pelajar telah disemak, menepati sukatan latihan dan memuaskan.',
      trainerRating: trainer.trainerRating || 'cemerlang',
      verifiedByTrainerId: trainer.trainerId,
      trainerEmail: trainer.trainerEmail,
      trainerPhone: trainer.trainerPhone
    });
  },

  addSupervisorReview: async (id: string, review: {
    supervisorId: string;
    supervisorName: string;
    supervisorStaffId?: string;
    supervisorComments: string;
  }): Promise<WeeklyLogbook> => {
    const all = StorageService.getWeeklyLogbooks();
    const target = all.find(l => l.id === id);
    if (!target) throw new Error('Buku log tidak dijumpai.');

    const now = new Date().toISOString();
    const updated: WeeklyLogbook = {
      ...target,
      supervisorId: review.supervisorId,
      supervisorName: review.supervisorName,
      supervisorStaffId: review.supervisorStaffId,
      supervisorComments: review.supervisorComments,
      supervisorReviewedAt: now,
      updatedAt: now
    };

    const newAll = all.map(l => l.id === id ? updated : l);
    inMemoryLogbooks = [...newAll];
    safeSaveLocalStorage(STORAGE_KEYS.LOGBOOKS, newAll);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'weekly_logbooks', id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.error('Cloud sync error for supervisor review:', e);
      }
    }

    // Send notification to student
    try {
      await StorageService.createNotification({
        recipient_id: updated.studentId,
        recipient_role: UserRole.STUDENT,
        sender_name: review.supervisorName,
        title_ms: `Ulasan Penyelia Fakulti - Minggu ${updated.weekNumber}`,
        title_en: `Faculty Supervisor Review - Week ${updated.weekNumber}`,
        message_ms: `Penyelia Fakulti (${review.supervisorName}) telah menyemak logbook harian anda bagi Minggu ${updated.weekNumber} dan memberikan maklum balas pemantauan.`,
        message_en: `Faculty Supervisor (${review.supervisorName}) reviewed your Week ${updated.weekNumber} logbook and provided feedback.`,
        is_read: false,
        created_at: now
      });
    } catch {}

    const currentUser = getCurrentUser();
    if (currentUser) {
      await StorageService.logActivity(
        currentUser.id,
        currentUser.username,
        currentUser.role,
        currentUser.name,
        'SUPERVISOR_LOGBOOK_REVIEW',
        `Menyemak dan memberi ulasan pemantauan pada Logbook Minggu ${updated.weekNumber} bagi pelajar ${updated.studentName}.`,
        `Reviewed and commented on Week ${updated.weekNumber} Logbook for student ${updated.studentName}.`
      );
    }

    return updated;
  },

  sendTrainerVerificationReminder: async (logbookId: string, senderName: string): Promise<void> => {
    const all = StorageService.getWeeklyLogbooks();
    const target = all.find(l => l.id === logbookId);
    if (!target) throw new Error('Buku log tidak ditemui.');

    const now = new Date().toISOString();
    await StorageService.createNotification({
      recipient_id: target.verifiedByTrainerId || 'trainer',
      recipient_role: UserRole.TRAINER,
      sender_name: senderName,
      title_ms: `Peringatan: Pengesahan Logbook Diperlukan - Minggu ${target.weekNumber}`,
      title_en: `Reminder: Logbook Verification Needed - Week ${target.weekNumber}`,
      message_ms: `Peringatan daripada Penyelaras WBL (${senderName}): Sila buat pengesahan bagi Log Latihan Harian Minggu ${target.weekNumber} untuk pelajar ${target.studentName} (${target.studentMatric}) di ${target.companyName}.`,
      message_en: `Reminder from WBL Coordinator (${senderName}): Please verify Week ${target.weekNumber} Daily Training Log for ${target.studentName} at ${target.companyName}.`,
      is_read: false,
      created_at: now
    });
  },

  deleteWeeklyLogbook: async (id: string): Promise<void> => {
    const all = StorageService.getWeeklyLogbooks().filter(l => l.id !== id);
    inMemoryLogbooks = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.LOGBOOKS, all);
    notifyListeners();
    if (db) await deleteDoc(doc(db, 'weekly_logbooks', id));
  },

  // ==================== PSM 2 CASE STUDY WEEKLY LOGBOOK MODULE ====================
  getPsmCaseStudyLogs: (): PsmCaseStudyWeeklyLog[] => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.PSM_CASE_STUDY_LOGS);
      if (raw) {
        const parsed = JSON.parse(raw) as PsmCaseStudyWeeklyLog[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          inMemoryPsmLogs = parsed;
          return inMemoryPsmLogs;
        }
      }
    } catch (e) {
      console.warn('Error reading PSM case study logs from storage:', e);
    }

    if (inMemoryPsmLogs && inMemoryPsmLogs.length > 0) {
      return inMemoryPsmLogs;
    }

    // Seed Initial Active PSM 2 Case Study Logs (20-Week PSM II BTMU 4084 / BMMT 4994)
    const seedPsmLogs: PsmCaseStudyWeeklyLog[] = [
      {
        id: 'psm_aaron_w1',
        studentId: '51515bde-267d-43a0-9c43-a31919d77933',
        studentName: 'aaron',
        studentMatric: '123456',
        studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
        intake: 'Ambilan 1',
        companyName: 'CYCLE PROCESS SDN BHD',
        weekNumber: 1,
        startDate: '2026-09-28',
        endDate: '2026-10-02',
        caseTitle: 'Pengenalan Skop Kajian Kes & Pemetaan Aliran Kerja Sistem Pemprosesan Kitaran Industri',
        milestonePhase: 'Milestone 1: Pengenalan & Definisi Masalah Industri (M1 - M4)',
        problemStatement: 'Ketidakcekapan pemantauan masa nyata terhadap status barisan pengeluaran kitaran bahan mentah mengakibatkan kelewatan tindak balas 15% setiap shif.',
        methodologyActions: 'Sesi pemerhatian lapangan di barisan operasi Cycle Process Sdn Bhd dan temubual berstruktur bersama ketua seksyen pemprosesan.',
        keyFindings: 'Terdapat jurang komunikasi antara sistem log manual shif dan pelayan pangkalan data pusat.',
        technopreneurSolution: 'Mencadangkan pembinaan papan pemuka telemetri IoT berasaskan awan (AWS Serverless) untuk penjejakan status stesen kitaran masa nyata.',
        consultationHours: 2,
        evidenceUrl: 'https://drive.google.com/drive/folders/utem_wbl_psm2_aaron',
        studentReflection: 'Memahami cabaran integrasi sistem fizikal ke sistem digital serta standard keselamatan industri perkilangan.',
        status: 'completed',
        submittedAt: '2026-10-02T16:30:00.000Z',
        reviewedByTrainerId: 'hisham_trainer',
        trainerName: 'En. Hisham bin Ahmad',
        trainerPosition: 'Pengurus Operasi & Kejuruteraan',
        trainerCompany: 'CYCLE PROCESS SDN BHD',
        trainerStatus: 'verified',
        trainerRating: 'cemerlang',
        trainerComments: 'Isu yang dikenal pasti sangat tepat dengan cabaran semasa kilang kami. Cadangan penyelesaian berasaskan awan berpotensi dijimatkan kos operasi.',
        trainerReviewedAt: '2026-10-03T10:15:00.000Z',
        reviewedBySupervisorId: 'lecturer_fahrin',
        supervisorName: 'Fahrin',
        supervisorStaffId: 'STF-UTEM-008',
        supervisorStatus: 'verified',
        supervisorRating: 'cemerlang',
        supervisorComments: 'Metodologi kajian lapangan tersusun dengan baik. Pastikan penulisan Bab 1 mematuhi format Buku Panduan PSM UTeM dan rujukan APA terkini.',
        supervisorReviewedAt: '2026-10-04T14:20:00.000Z',
        createdAt: '2026-09-28T08:00:00.000Z',
        updatedAt: '2026-10-04T14:20:00.000Z'
      },
      {
        id: 'psm_aaron_w2',
        studentId: '51515bde-267d-43a0-9c43-a31919d77933',
        studentName: 'aaron',
        studentMatric: '123456',
        studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
        intake: 'Ambilan 1',
        companyName: 'CYCLE PROCESS SDN BHD',
        weekNumber: 2,
        startDate: '2026-10-05',
        endDate: '2026-10-09',
        caseTitle: 'Pengumpulan Data Metrik Masa Henti (Downtime) dan Analisis Punca Utama (Fishbone Diagram)',
        milestonePhase: 'Milestone 1: Pengenalan & Definisi Masalah Industri (M1 - M4)',
        problemStatement: 'Ketiadaan rekod analitik yang mengkategorikan jenis kegagalan sensor menyebabkan masa pembaikan (MTTR) berpanjangan melebihi 45 minit.',
        methodologyActions: 'Mengumpul 120 set rekod log ralat mesin dari fail arkib penyelenggaraan dan membina Gambar Rajah Ishikawa (Fishbone Diagram).',
        keyFindings: '62% punca masa henti berpunca daripada kelewatan penghantaran isyarat penderia analog ke pengawal PLC lama.',
        technopreneurSolution: 'Merangka modul mikropengawal ESP32 berpagar optocoupler untuk menyalurkan isyarat telemetri terus ke kluster pengkomputeran pinggir.',
        consultationHours: 3,
        evidenceUrl: 'https://drive.google.com/drive/folders/utem_wbl_psm2_aaron_w2',
        studentReflection: 'Belajar menganalisis punca kegagalan mekanikal dan menterjemahkannya kepada keperluan reka bentuk sistem teknikal.',
        status: 'reviewed_by_trainer',
        submittedAt: '2026-10-09T17:00:00.000Z',
        reviewedByTrainerId: 'hisham_trainer',
        trainerName: 'En. Hisham bin Ahmad',
        trainerPosition: 'Pengurus Operasi & Kejuruteraan',
        trainerCompany: 'CYCLE PROCESS SDN BHD',
        trainerStatus: 'verified',
        trainerRating: 'cemerlang',
        trainerComments: 'Data yang dikumpul sangat sahih. Pihak jurutera penyelenggaraan mengesahkan penemuan punca kegagalan isyarat PLC.',
        trainerReviewedAt: '2026-10-10T11:00:00.000Z',
        supervisorStatus: 'pending',
        createdAt: '2026-10-05T08:00:00.000Z',
        updatedAt: '2026-10-10T11:00:00.000Z'
      },
      {
        id: 'psm_izzati_w1',
        studentId: '0b27c9ec-d003-4043-9fac-f2162ce675ef',
        studentName: 'NURUL IZZATI BINTI YUSRI',
        studentMatric: 'B062310215',
        studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
        intake: 'Ambilan 1',
        companyName: 'PETRONAS Chemicals Marketing (Labuan) Ltd',
        weekNumber: 1,
        startDate: '2026-09-28',
        endDate: '2026-10-02',
        caseTitle: 'Kajian Kes Strategi Penyelarasan Rantaian Bekalan & Perancangan Jualan Produk Petrokimia Serantau',
        milestonePhase: 'Milestone 1: Pengenalan & Definisi Masalah Industri (M1 - M4)',
        problemStatement: 'Ketidakseimbangan ramalan permintaan pasaran serantau bulanan menyebabkan kelewatan penjadualan kargo penghantaran bagi pelanggan Asia Pasifik.',
        methodologyActions: 'Meneliti proses kerja perancangan pelan jualan November 2026 dan menyertai sesi perbincangan HRPIB mingguan bersama pasukan analitik PETRONAS.',
        keyFindings: 'Proses unjuran jualan semasa mengambil masa 5 hari kerja kerana bergantung kepada perbandingan lembaran Excel merentas 3 jabatan.',
        technopreneurSolution: 'Mencadangkan pembinaan model simulasi ramalan perniagaan pintar yang mengautomasi pemadanan kuota kargo kapal dengan komitmen jualan pelanggan.',
        consultationHours: 2.5,
        evidenceUrl: 'https://drive.google.com/drive/folders/psm2_petronas_izzati',
        studentReflection: 'Memahami kerumitan pematuhan standard rantaian bekalan antarabangsa dalam industri tenaga dan bahan kimia.',
        status: 'completed',
        submittedAt: '2026-10-02T16:00:00.000Z',
        reviewedByTrainerId: 'trainer_shanida',
        trainerName: 'Pn. Noorul Shanida binti Ahmad Fadzil',
        trainerPosition: 'Pengurus Perancangan & Pelaporan Jualan',
        trainerCompany: 'PETRONAS Chemicals Marketing (Labuan) Ltd',
        trainerStatus: 'verified',
        trainerRating: 'cemerlang',
        trainerComments: 'Analisis yang sangat komprehensif. Izzati menunjukkan pemahaman mendalam tentang logistik pasaran petrokimia antarabangsa.',
        trainerReviewedAt: '2026-10-03T09:30:00.000Z',
        reviewedBySupervisorId: 'coordinator_guzairy',
        supervisorName: 'Dr. Mohd Guzairy bin Abd Ghani',
        supervisorStaffId: 'STF-UTEM-001',
        supervisorStatus: 'verified',
        supervisorRating: 'cemerlang',
        supervisorComments: 'Sangat membanggakan. Penyelidikan menepati keperluan Sarjana Muda Teknousahawanan bertaraf industri tinggi. Teruskan ke fasa pemodelan.',
        supervisorReviewedAt: '2026-10-04T16:00:00.000Z',
        createdAt: '2026-09-28T08:00:00.000Z',
        updatedAt: '2026-10-04T16:00:00.000Z'
      },
      {
        id: 'psm_auni_w1',
        studentId: '8ad1aac5-d624-41c1-9607-e379b3c19e43',
        studentName: 'AUNI HAZIQAH BINTI HASWADI',
        studentMatric: 'B062310703',
        studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
        intake: 'Ambilan 1',
        companyName: 'FERRY RICH SDN BHD',
        weekNumber: 1,
        startDate: '2026-09-28',
        endDate: '2026-10-02',
        caseTitle: 'Analisis Pengalaman Pelanggan & Aliran Pembayaran Tiket Feri Melaka - Bengkalis',
        milestonePhase: 'Milestone 1: Pengenalan & Definisi Masalah Industri (M1 - M4)',
        problemStatement: 'Kesesakan kaunter fizikal semasa musim cuti umum kerana kadar penggunaan tempahan dalam talian masih di bawah 25%.',
        methodologyActions: 'Kajian selidik kepada 50 penumpang feri antarabangsa di Kompleks Imigresen Melaka dan audit masa giliran kaunter.',
        keyFindings: 'Kekurangan sokongan gerbang pembayaran tempatan (DuitNow QR & kad debit luar negara) menjadi penghalang utama penggunaan dalam talian.',
        technopreneurSolution: 'Merekabentuk cadangan integrasi gerbang pembayaran QR DuitNow merentas sempadan dan kios tempahan kendiri pintar di jeti.',
        consultationHours: 2,
        evidenceUrl: 'https://drive.google.com/drive/folders/psm2_ferryrich_auni',
        studentReflection: 'Mendapat pendedahan tentang cabaran pengurusan pelancongan maritim dan tingkah laku pengguna pelancong rentas sempadan.',
        status: 'submitted',
        submittedAt: '2026-10-02T17:15:00.000Z',
        trainerStatus: 'pending',
        supervisorStatus: 'pending',
        createdAt: '2026-09-28T08:00:00.000Z',
        updatedAt: '2026-10-02T17:15:00.000Z'
      },
      {
        id: 'psm_suhaila_w1',
        studentId: '16589537-e73b-4c9b-8c6f-1802f9a92290',
        studentName: 'NOOR SUHAILA BINTI MOHAMED',
        studentMatric: 'B062310610',
        studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
        intake: 'Ambilan 1',
        companyName: 'Amtis Solution Sdn.Bhd',
        weekNumber: 1,
        startDate: '2026-09-28',
        endDate: '2026-10-02',
        caseTitle: 'Kajian Penambahbaikan Pengurusan Dokumen Audit Digital & Kepatuhan Prosedur ISO Amtis Solution',
        milestonePhase: 'Milestone 1: Pengenalan & Definisi Masalah Industri (M1 - M4)',
        problemStatement: 'Penyimpanan fail audit manual memperlahankan semakan audit tahunan sebanyak 30 jam setiap suku tahun.',
        methodologyActions: 'Analisis aliran fail pentadbiran jabatan dan temu ramah pegawai pematuhan ISO syarikat.',
        keyFindings: 'Dokumen arkib tidak mempunyai metadata terindeks yang seragam.',
        technopreneurSolution: 'Membangunkan struktur pengindeksan digital automatik dengan tagging OCR untuk repositori dokumen selamat.',
        consultationHours: 2,
        evidenceUrl: 'https://drive.google.com/drive/folders/psm2_amtis_suhaila',
        studentReflection: 'Meningkatkan kemahiran pematuhan piawaian korporat dan tadbir urus fail teknologi maklumat.',
        status: 'completed',
        submittedAt: '2026-10-02T17:45:00.000Z',
        reviewedByTrainerId: 'trainer_amtis',
        trainerName: 'Pengurus Amtis Solution',
        trainerPosition: 'Pengurus Operasi',
        trainerCompany: 'Amtis Solution Sdn.Bhd',
        trainerStatus: 'verified',
        trainerRating: 'baik',
        trainerComments: 'Kajian yang relevan dan praktikal untuk mempercepatkan proses audit syarikat kami.',
        trainerReviewedAt: '2026-10-03T14:00:00.000Z',
        reviewedBySupervisorId: 'lecturer_fahrin',
        supervisorName: 'Fahrin',
        supervisorStaffId: 'STF-UTEM-008',
        supervisorStatus: 'verified',
        supervisorRating: 'cemerlang',
        supervisorComments: 'Cadangan teknousahawanan yang sangat baik dan bersesuaian dengan tahap PSM 2 WBL.',
        supervisorReviewedAt: '2026-10-04T11:30:00.000Z',
        createdAt: '2026-09-28T08:00:00.000Z',
        updatedAt: '2026-10-04T11:30:00.000Z'
      }
    ];

    inMemoryPsmLogs = seedPsmLogs;
    safeSaveLocalStorage(STORAGE_KEYS.PSM_CASE_STUDY_LOGS, seedPsmLogs);
    return seedPsmLogs;
  },

  getPsmCaseStudyLogsByStudent: (studentIdOrMatric: string): PsmCaseStudyWeeklyLog[] => {
    const all = StorageService.getPsmCaseStudyLogs();
    const cleanId = (studentIdOrMatric || '').toLowerCase().trim();
    return all.filter(l => 
      (l.studentId && l.studentId.toLowerCase().trim() === cleanId) ||
      (l.studentMatric && l.studentMatric.toLowerCase().trim() === cleanId)
    ).sort((a, b) => a.weekNumber - b.weekNumber);
  },

  getPsmCaseStudyLogById: (id: string): PsmCaseStudyWeeklyLog | undefined => {
    const all = StorageService.getPsmCaseStudyLogs();
    return all.find(l => l.id === id);
  },

  savePsmCaseStudyLog: async (logData: Partial<PsmCaseStudyWeeklyLog> & { studentId: string; weekNumber: number }): Promise<PsmCaseStudyWeeklyLog> => {
    const all = StorageService.getPsmCaseStudyLogs();
    const existingIndex = all.findIndex(l => 
      (logData.id && l.id === logData.id) || 
      (l.studentId === logData.studentId && l.weekNumber === logData.weekNumber)
    );

    const now = new Date().toISOString();
    let savedLog: PsmCaseStudyWeeklyLog;

    if (existingIndex !== -1) {
      savedLog = {
        ...all[existingIndex],
        ...logData,
        updatedAt: now
      };
      all[existingIndex] = savedLog;
    } else {
      savedLog = {
        id: logData.id || `psm_${logData.studentId}_w${logData.weekNumber}_${Date.now()}`,
        studentId: logData.studentId,
        studentName: logData.studentName || 'Pelajar WBL',
        studentMatric: logData.studentMatric || '',
        studentProgram: logData.studentProgram || 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
        intake: logData.intake || 'Ambilan 1',
        companyName: logData.companyName || 'Belum Ditetapkan',
        weekNumber: logData.weekNumber,
        startDate: logData.startDate || '2026-09-28',
        endDate: logData.endDate || '2026-10-02',
        caseTitle: logData.caseTitle || '',
        milestonePhase: logData.milestonePhase || 'Milestone 1: Pengenalan & Definisi Masalah Industri (M1 - M4)',
        problemStatement: logData.problemStatement || '',
        methodologyActions: logData.methodologyActions || '',
        keyFindings: logData.keyFindings || '',
        technopreneurSolution: logData.technopreneurSolution || '',
        consultationHours: logData.consultationHours || 2,
        evidenceUrl: logData.evidenceUrl || '',
        studentReflection: logData.studentReflection || '',
        status: logData.status || 'draft',
        createdAt: now,
        updatedAt: now
      };
      all.push(savedLog);
    }

    inMemoryPsmLogs = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.PSM_CASE_STUDY_LOGS, all);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'psm_case_study_logs', savedLog.id), sanitizeForFirebase(savedLog), { merge: true });
      } catch (err) {
        console.warn('Firebase sync warning for psm_case_study_logs:', err);
      }
    }

    return savedLog;
  },

  submitPsmCaseStudyLog: async (id: string): Promise<PsmCaseStudyWeeklyLog> => {
    const all = StorageService.getPsmCaseStudyLogs();
    const target = all.find(l => l.id === id);
    if (!target) throw new Error('Buku log Case Study PSM 2 tidak ditemui.');

    const now = new Date().toISOString();
    const updated: PsmCaseStudyWeeklyLog = {
      ...target,
      status: 'submitted',
      submittedAt: now,
      trainerStatus: 'pending',
      supervisorStatus: 'pending',
      updatedAt: now
    };

    const idx = all.findIndex(l => l.id === id);
    all[idx] = updated;
    inMemoryPsmLogs = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.PSM_CASE_STUDY_LOGS, all);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'psm_case_study_logs', id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.warn('Firebase submit error:', e);
      }
    }

    // Send notification STRICTLY to Faculty Supervisor (Penyelia Fakulti) ONLY — NOT to Industry Trainer
    try {
      const allUsers = StorageService.getUsers();
      const allApps = StorageService.getApplications();
      const studentUser = allUsers.find(
        (u) =>
          u.id === target.studentId ||
          (target.studentMatric && normalizeMatric(u.matric_no) === normalizeMatric(target.studentMatric))
      );
      const studentApp = allApps.find(
        (a) =>
          (target.studentMatric && normalizeMatric(a.student_id) === normalizeMatric(target.studentMatric)) ||
          (studentUser?.username && normalizeText(a.created_by) === normalizeText(studentUser.username))
      );

      const facultySupId =
        target.reviewedBySupervisorId ||
        studentUser?.faculty_supervisor_id ||
        studentApp?.faculty_supervisor_id ||
        allUsers.find(
          (u) =>
            u.role === UserRole.LECTURER &&
            normalizeText(u.name) ===
              normalizeText(studentUser?.faculty_supervisor_name || studentApp?.faculty_supervisor_name)
        )?.id;

      await StorageService.createNotification({
        recipient_id: facultySupId || 'supervisor',
        recipient_role: UserRole.LECTURER,
        sender_name: target.studentName,
        sender_matric: target.studentMatric,
        title_ms: `Peringatan Pengesahan Log Case Study PSM 2 - Minggu ${target.weekNumber}`,
        title_en: `PSM 2 Case Study Verification Reminder - Week ${target.weekNumber}`,
        message_ms: `Pelajar seliaan ${target.studentName} (${target.studentMatric}) telah menghantar Buku Log Case Study PSM 2 Minggu ${target.weekNumber} (${(target.caseTitle || '').slice(0, 60)}) untuk pengesahan Penyelia Fakulti.`,
        message_en: `Supervised student ${target.studentName} has submitted Week ${target.weekNumber} PSM 2 Case Study log for Faculty Supervisor verification.`,
        is_read: false,
        created_at: now
      });
    } catch {}

    return updated;
  },

  reviewPsmCaseStudyByTrainer: async (
    id: string, 
    review: { 
      trainerId: string; 
      trainerName: string; 
      trainerCompany?: string; 
      trainerPosition?: string; 
      trainerComments: string; 
      trainerStatus: 'verified' | 'revision'; 
      trainerRating?: 'cemerlang' | 'baik' | 'memuaskan' | 'perlu_bimbingan';
    }
  ): Promise<PsmCaseStudyWeeklyLog> => {
    const all = StorageService.getPsmCaseStudyLogs();
    const target = all.find(l => l.id === id);
    if (!target) throw new Error('Buku log Case Study PSM 2 tidak ditemui.');

    const now = new Date().toISOString();
    const isRevision = review.trainerStatus === 'revision';
    
    // Status resolution: if supervisor already verified and trainer verifies, it is 'completed'
    let finalStatus: PsmLogbookStatus = 'reviewed_by_trainer';
    if (isRevision) {
      finalStatus = 'revision';
    } else if (target.supervisorStatus === 'verified') {
      finalStatus = 'completed';
    }

    const updated: PsmCaseStudyWeeklyLog = {
      ...target,
      reviewedByTrainerId: review.trainerId,
      trainerName: review.trainerName,
      trainerCompany: review.trainerCompany || target.companyName,
      trainerPosition: review.trainerPosition,
      trainerComments: review.trainerComments,
      trainerStatus: review.trainerStatus,
      trainerRating: review.trainerRating || 'cemerlang',
      trainerReviewedAt: now,
      revisionNotes: isRevision ? review.trainerComments : target.revisionNotes,
      status: finalStatus,
      updatedAt: now
    };

    const idx = all.findIndex(l => l.id === id);
    all[idx] = updated;
    inMemoryPsmLogs = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.PSM_CASE_STUDY_LOGS, all);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'psm_case_study_logs', id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.warn('Firebase trainer review sync error:', e);
      }
    }

    try {
      await StorageService.createNotification({
        recipient_id: target.studentId,
        recipient_role: UserRole.STUDENT,
        sender_name: review.trainerName,
        title_ms: isRevision ? 'Pembetulan Case Study PSM 2 Diperlukan' : 'Semakan Jurulatih Industri Disahkan',
        title_en: isRevision ? 'PSM 2 Revision Requested' : 'Industry Trainer Review Verified',
        message_ms: isRevision 
          ? `Jurulatih Industri (${review.trainerName}) meminta pembetulan bagi Case Study Minggu ${target.weekNumber} (${target.studentName}).`
          : `Jurulatih Industri (${review.trainerName}) telah mengesahkan Case Study Minggu ${target.weekNumber} bagi ${target.studentName}.`,
        message_en: `Trainer ${review.trainerName} reviewed Week ${target.weekNumber} PSM 2 case study for ${target.studentName}.`,
        is_read: false,
        created_at: now
      });
    } catch {}

    return updated;
  },

  reviewPsmCaseStudyBySupervisor: async (
    id: string, 
    review: { 
      supervisorId: string; 
      supervisorName: string; 
      supervisorStaffId?: string; 
      supervisorComments: string; 
      supervisorStatus: 'verified' | 'revision'; 
      supervisorRating?: 'cemerlang' | 'baik' | 'memuaskan' | 'perlu_bimbingan';
    }
  ): Promise<PsmCaseStudyWeeklyLog> => {
    const all = StorageService.getPsmCaseStudyLogs();
    const target = all.find(l => l.id === id);
    if (!target) throw new Error('Buku log Case Study PSM 2 tidak ditemui.');

    const now = new Date().toISOString();
    const isRevision = review.supervisorStatus === 'revision';
    
    // Status resolution: if trainer already verified and supervisor verifies, it is 'completed'
    let finalStatus: PsmLogbookStatus = 'reviewed_by_supervisor';
    if (isRevision) {
      finalStatus = 'revision';
    } else if (target.trainerStatus === 'verified') {
      finalStatus = 'completed';
    }

    const updated: PsmCaseStudyWeeklyLog = {
      ...target,
      reviewedBySupervisorId: review.supervisorId,
      supervisorName: review.supervisorName,
      supervisorStaffId: review.supervisorStaffId,
      supervisorComments: review.supervisorComments,
      supervisorStatus: review.supervisorStatus,
      supervisorRating: review.supervisorRating || 'cemerlang',
      supervisorReviewedAt: now,
      revisionNotes: isRevision ? review.supervisorComments : target.revisionNotes,
      status: finalStatus,
      updatedAt: now
    };

    const idx = all.findIndex(l => l.id === id);
    all[idx] = updated;
    inMemoryPsmLogs = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.PSM_CASE_STUDY_LOGS, all);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'psm_case_study_logs', id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.warn('Firebase supervisor review sync error:', e);
      }
    }

    try {
      await StorageService.createNotification({
        recipient_id: target.studentId,
        recipient_role: UserRole.STUDENT,
        sender_name: review.supervisorName,
        title_ms: isRevision ? 'Bimbingan PSM 2: Pembetulan Diperlukan' : 'Bimbingan Akademik PSM 2 Disahkan',
        title_en: isRevision ? 'PSM 2 Revision Requested by Supervisor' : 'Supervisor Academic Review Verified',
        message_ms: isRevision 
          ? `Penyelia Fakulti (${review.supervisorName}) memberikan ulasan pembetulan bagi Case Study Minggu ${target.weekNumber} (${target.studentName}).`
          : `Penyelia Fakulti (${review.supervisorName}) telah mengesahkan semakan akademik Case Study Minggu ${target.weekNumber} bagi ${target.studentName}.`,
        message_en: `Supervisor ${review.supervisorName} reviewed Week ${target.weekNumber} PSM 2 case study for ${target.studentName}.`,
        is_read: false,
        created_at: now
      });
    } catch {}

    return updated;
  },

  deletePsmCaseStudyLog: async (id: string): Promise<void> => {
    const all = StorageService.getPsmCaseStudyLogs().filter(l => l.id !== id);
    inMemoryPsmLogs = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.PSM_CASE_STUDY_LOGS, all);
    notifyListeners();
    if (db) await deleteDoc(doc(db, 'psm_case_study_logs', id));
  },

  // ==================== COURSE LECTURER ASSIGNMENTS ====================
  getCourseAssignments: (): CourseLecturerAssignment[] => {
    let rawList: CourseLecturerAssignment[] = [];
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.COURSE_ASSIGNMENTS);
      if (raw) {
        const parsed = JSON.parse(raw) as CourseLecturerAssignment[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          rawList = parsed;
        }
      }
    } catch {}

    const users = StorageService.getUsers();
    const applications = StorageService.getApplications();
    const placedStudentUsers = users.filter(
      (u) =>
        u.role === UserRole.STUDENT &&
        u.is_active !== false &&
        getStudentPlacementStatus(u, applications).isPlaced
    );
    const defaultStudentIds = placedStudentUsers.map((s) => s.id);

    if (rawList.length === 0 && inMemoryCourseAssignments.length === 0) {
      const lecturers = users.filter(u => u.role === UserRole.LECTURER || u.role === UserRole.COORDINATOR || u.is_jkwbl);
      const defaultLecturer = lecturers[0] || {
        id: COORDINATOR_ACCOUNT.id,
        name: COORDINATOR_ACCOUNT.name,
        staff_id: 'UTEM-FPTT-01',
        email: COORDINATOR_ACCOUNT.email
      };

      const defaults: CourseLecturerAssignment[] = DEFAULT_WBL_COURSES.map((course, idx) => {
        const assignedLec = lecturers[idx % Math.max(1, lecturers.length)] || defaultLecturer;
        return {
          id: `assign_${course.code.replace(/[^a-zA-Z0-9]/g, '_')}`,
          courseCode: course.code,
          courseName: course.name_ms,
          lecturerId: assignedLec.id,
          lecturerName: assignedLec.name,
          lecturerStaffId: (assignedLec as any).staff_id || '',
          lecturerEmail: assignedLec.email || '',
          semester: course.semester,
          assignedStudentIds: [...defaultStudentIds],
          updatedAt: new Date().toISOString()
        };
      });

      inMemoryCourseAssignments = defaults;
      safeSaveLocalStorage(STORAGE_KEYS.COURSE_ASSIGNMENTS, defaults);
      return defaults;
    }

    const sourceList = rawList.length > 0 ? rawList : inMemoryCourseAssignments;
    
    // Deduplicate by normalized course code (e.g. "BTMT 3283", "BTMU 2103")
    const map = new Map<string, CourseLecturerAssignment>();
    sourceList.forEach(item => {
      const normKey = (item.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, ' ').trim().toUpperCase();
      if (!normKey) return;

      // Sync with user record if exists
      let syncedItem = { ...item };
      if (item.lecturerId) {
        const matchedUser = users.find(u => u.id === item.lecturerId);
        if (matchedUser) {
          syncedItem.lecturerName = matchedUser.name;
          if (matchedUser.email) syncedItem.lecturerEmail = matchedUser.email;
          if ((matchedUser as any).staff_id) syncedItem.lecturerStaffId = (matchedUser as any).staff_id;
        }
      }

      if (!map.has(normKey)) {
        map.set(normKey, syncedItem);
      } else {
        const prev = map.get(normKey)!;
        const prevTime = new Date(prev.updatedAt || 0).getTime();
        const currTime = new Date(syncedItem.updatedAt || 0).getTime();
        if (currTime >= prevTime) {
          map.set(normKey, syncedItem);
        }
      }
    });

    const deduplicated = Array.from(map.values());
    inMemoryCourseAssignments = deduplicated;
    safeSaveLocalStorage(STORAGE_KEYS.COURSE_ASSIGNMENTS, deduplicated);
    return deduplicated;
  },

  saveCourseAssignment: async (assignmentData: Partial<CourseLecturerAssignment> & { courseCode: string; lecturerId: string; lecturerName: string }): Promise<CourseLecturerAssignment> => {
    const all = StorageService.getCourseAssignments();
    const cleanTarget = (assignmentData.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, ' ').trim().toUpperCase();
    
    // Find lecturer from users to guarantee fresh verified name and details
    const users = StorageService.getUsers();
    const matchedLec = users.find(u => u.id === assignmentData.lecturerId) || 
                       users.find(u => u.name && u.name.toLowerCase() === assignmentData.lecturerName.toLowerCase());

    const lecturerName = matchedLec ? matchedLec.name : assignmentData.lecturerName;
    const lecturerEmail = (matchedLec ? matchedLec.email : assignmentData.lecturerEmail) || '';
    const lecturerStaffId = (matchedLec ? (matchedLec as any).staff_id : assignmentData.lecturerStaffId) || '';

    const now = new Date().toISOString();
    const canonicalId = assignmentData.id || `assign_${cleanTarget.replace(/[^a-zA-Z0-9]/g, '_')}`;

    // Collect obsolete docs with different IDs to delete from Cloud
    const obsoleteIds: string[] = [];
    const remaining = all.filter(a => {
      const aClean = (a.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, ' ').trim().toUpperCase();
      const isMatch = aClean === cleanTarget || a.id === assignmentData.id || a.id === canonicalId;
      if (isMatch && a.id && a.id !== canonicalId) {
        obsoleteIds.push(a.id);
      }
      return !isMatch;
    });

    const existingMatch = all.find(a => {
      const aClean = (a.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, ' ').trim().toUpperCase();
      return aClean === cleanTarget || a.id === assignmentData.id || a.id === canonicalId;
    });

    const saved: CourseLecturerAssignment = {
      id: canonicalId,
      courseCode: assignmentData.courseCode,
      courseName: assignmentData.courseName || existingMatch?.courseName || assignmentData.courseCode,
      lecturerId: matchedLec ? matchedLec.id : assignmentData.lecturerId,
      lecturerName: lecturerName,
      lecturerStaffId: lecturerStaffId,
      lecturerEmail: lecturerEmail,
      semester: assignmentData.semester || existingMatch?.semester || 'Semester 7',
      assignedStudentIds: assignmentData.assignedStudentIds !== undefined ? assignmentData.assignedStudentIds : (existingMatch?.assignedStudentIds || []),
      updatedAt: now
    };

    const updatedAll = [...remaining, saved];
    inMemoryCourseAssignments = updatedAll;
    safeSaveLocalStorage(STORAGE_KEYS.COURSE_ASSIGNMENTS, updatedAll);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'course_assignments', saved.id), sanitizeForFirebase(saved), { merge: true });
        // Delete obsolete duplicates
        for (const oldId of obsoleteIds) {
          try {
            await deleteDoc(doc(db, 'course_assignments', oldId));
          } catch {}
        }
      } catch (e) {
        console.warn('Firebase course assignment sync notice:', e);
      }
    }

    const cur = getCurrentUser();
    if (cur) {
      try {
        await StorageService.logActivity(
          cur.id,
          cur.username,
          cur.role,
          cur.name,
          'course_assignment_update',
          `Penyelaras menetapkan ${saved.lecturerName} sebagai Pensyarah Kursus bagi ${saved.courseCode}.`,
          `Coordinator assigned ${saved.lecturerName} as Course Lecturer for ${saved.courseCode}.`
        );
      } catch {}
    }

    return saved;
  },

  enrollStudentsInCourse: async (courseCode: string, studentIds: string[]): Promise<CourseLecturerAssignment> => {
    const all = StorageService.getCourseAssignments();
    const idx = all.findIndex(a => a.courseCode === courseCode);
    if (idx === -1) throw new Error('Kursus tidak ditemui.');

    const current = all[idx];
    const existingIds = new Set(current.assignedStudentIds || []);
    studentIds.forEach(id => existingIds.add(id));

    // Track manual enrollment overrides and clear any manual unenroll flags
    const manualEnrolled = readOverrideMap(MANUAL_ENROLL_OVERRIDE_KEY);
    const manualUnenrolled = readOverrideMap(MANUAL_UNENROLL_OVERRIDE_KEY);
    const enrolledSet = new Set(manualEnrolled[courseCode] || []);
    studentIds.forEach((id) => enrolledSet.add(id));
    manualEnrolled[courseCode] = Array.from(enrolledSet);
    if (manualUnenrolled[courseCode]) {
      manualUnenrolled[courseCode] = manualUnenrolled[courseCode].filter((id) => !studentIds.includes(id));
    }
    writeOverrideMap(MANUAL_ENROLL_OVERRIDE_KEY, manualEnrolled);
    writeOverrideMap(MANUAL_UNENROLL_OVERRIDE_KEY, manualUnenrolled);

    const updated: CourseLecturerAssignment = {
      ...current,
      assignedStudentIds: Array.from(existingIds),
      updatedAt: new Date().toISOString()
    };

    all[idx] = updated;
    inMemoryCourseAssignments = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.COURSE_ASSIGNMENTS, all);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'course_assignments', updated.id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.warn('Firebase course assignment sync notice:', e);
      }
    }

    // Send notifications to enrolled students
    const now = new Date().toISOString();
    const users = StorageService.getUsers();
    for (const sid of studentIds) {
      const studentUser = users.find(u => u.id === sid || u.matric_no === sid);
      if (studentUser) {
        try {
          await StorageService.createNotification({
            recipient_id: studentUser.id,
            recipient_role: UserRole.STUDENT,
            sender_name: 'Penyelaras WBL',
            title_ms: `Enrolmen Kursus: ${updated.courseCode}`,
            title_en: `Course Enrollment: ${updated.courseCode}`,
            message_ms: `Anda telah didaftarkan ke dalam kursus ${updated.courseCode} (${updated.courseName}). Pensyarah Kursus: ${updated.lecturerName}.`,
            message_en: `You have been enrolled in course ${updated.courseCode} (${updated.courseName}) by WBL Coordinator. Course Lecturer: ${updated.lecturerName}.`,
            is_read: false,
            created_at: now
          });
        } catch {}
      }
    }

    // Send notification to course lecturer
    try {
      await StorageService.createNotification({
        recipient_id: updated.lecturerId,
        recipient_role: UserRole.LECTURER,
        sender_name: 'Penyelaras WBL',
        title_ms: `Pelajar Baharu Dienrol - ${updated.courseCode}`,
        title_en: `New Students Enrolled - ${updated.courseCode}`,
        message_ms: `Penyelaras WBL telah mendaftarkan ${studentIds.length} orang pelajar baharu ke dalam kursus ${updated.courseCode} (${updated.courseName}).`,
        message_en: `WBL Coordinator enrolled ${studentIds.length} new students into course ${updated.courseCode}.`,
        is_read: false,
        created_at: now
      });
    } catch {}

    const cur = getCurrentUser();
    if (cur) {
      await StorageService.logActivity(
        cur.id,
        cur.username,
        cur.role,
        cur.name,
        'COURSE_ENROLLMENT_UPDATED',
        `Mendaftarkan ${studentIds.length} pelajar ke dalam kursus ${updated.courseCode} (${updated.courseName}).`,
        `Enrolled ${studentIds.length} students into course ${updated.courseCode}.`
      );
    }

    return updated;
  },

  enrollStudentsInAllCourses: async (studentIds: string[]): Promise<void> => {
    if (!studentIds || studentIds.length === 0) return;
    const allCourses = StorageService.getCourseAssignments();
    for (const course of allCourses) {
      await StorageService.enrollStudentsInCourse(course.courseCode, studentIds);
    }
  },

  /**
   * Automatically enrolls all students who have received company placement into ALL WBL courses,
   * cleans up orphaned/deleted UUIDs ("Pelajar WBL" ghost entries), migrates legacy UUIDs (e.g. Noor Suhaila),
   * and keeps unplaced / new-cohort students (unless manually enrolled) inside the "+ Enrol Pelajar Baharu" pool.
   */
  autoEnrollPlacedStudentsAllCourses: async (options?: {
    targetStudentIds?: string[];
    notifyNew?: boolean;
  }): Promise<{ changedCourses: number; newlyEnrolledPlacedCount: number }> => {
    if (isAutoEnrollRunning) {
      return { changedCourses: 0, newlyEnrolledPlacedCount: 0 };
    }
    isAutoEnrollRunning = true;

    try {
      const allCourses = StorageService.getCourseAssignments();
      if (allCourses.length === 0) {
        return { changedCourses: 0, newlyEnrolledPlacedCount: 0 };
      }

      const users = StorageService.getUsers();
      const applications = StorageService.getApplications();
      const studentUsers = users.filter((u) => u.role === UserRole.STUDENT);
      const hasLoadedStudentUsers = studentUsers.length > 0;

      const manualEnrolled = readOverrideMap(MANUAL_ENROLL_OVERRIDE_KEY);
      const manualUnenrolled = readOverrideMap(MANUAL_UNENROLL_OVERRIDE_KEY);

      // Build deduplicated list of all placed students to auto-enroll
      const placedCandidateMap = new Map<
        string,
        { canonicalId: string; dedupeKey: string; matric?: string; altIds: string[] }
      >();

      const officialCohortCleanNames = new Set(
        DEFAULT_PLACED_STUDENTS.map((d) => cleanPersonName(d.name)).filter(Boolean)
      );
      const officialCohortMatrics = new Set(
        DEFAULT_PLACED_STUDENTS.map((d) => normalizeMatric(d.matricNo)).filter(Boolean)
      );

      // 1. Placed students from Users collection
      for (const s of studentUsers) {
        const isInOfficialCohort =
          officialCohortCleanNames.has(cleanPersonName(s.name)) ||
          officialCohortMatrics.has(normalizeMatric(s.matric_no));
        if (s.is_active === false && !isInOfficialCohort) continue;
        if (options?.targetStudentIds && !options.targetStudentIds.includes(s.id)) continue;

        const placement = getStudentPlacementStatus(s, applications);
        if (!placement.isPlaced) continue;

        const resolved = resolveEnrolledStudentIdentity(s.id, users, applications);
        if (!resolved) continue;

        if (!placedCandidateMap.has(resolved.dedupeKey)) {
          placedCandidateMap.set(resolved.dedupeKey, {
            canonicalId: resolved.canonicalId,
            dedupeKey: resolved.dedupeKey,
            matric: resolved.studentMatric,
            altIds: [s.id, s.matric_no || '', resolved.canonicalId].filter(Boolean)
          });
        }
      }

      // 2. Placed students from approved/preferred Applications (handles cases where User doc was deleted/re-created)
      if (!options?.targetStudentIds) {
        for (const app of applications) {
          const statusOk = app.application_status === 'Diluluskan' || Boolean(app.student_preferred);
          if (!statusOk || !isValidCompanyName(app.company_name)) continue;

          const lookupKey = app.student_id || app.id;
          if (!lookupKey) continue;
          const resolved = resolveEnrolledStudentIdentity(lookupKey, users, applications);
          if (!resolved || !resolved.isPlaced) continue;

          if (!placedCandidateMap.has(resolved.dedupeKey)) {
            placedCandidateMap.set(resolved.dedupeKey, {
              canonicalId: resolved.canonicalId,
              dedupeKey: resolved.dedupeKey,
              matric: resolved.studentMatric,
              altIds: [lookupKey, resolved.canonicalId, resolved.studentMatric].filter(Boolean)
            });
          }
        }

        // 3. Guarantee Noor Suhaila Binti Mohamed (B062310610) is always restored if placed
        const suhailaResolved =
          resolveEnrolledStudentIdentity('B062310610', users, applications) ||
          resolveEnrolledStudentIdentity('16589537-e73b-4c9b-8c6f-1802f9a92290', users, applications);
        if (suhailaResolved && !placedCandidateMap.has(suhailaResolved.dedupeKey)) {
          placedCandidateMap.set(suhailaResolved.dedupeKey, {
            canonicalId: suhailaResolved.canonicalId,
            dedupeKey: suhailaResolved.dedupeKey,
            matric: suhailaResolved.studentMatric,
            altIds: [
              suhailaResolved.canonicalId,
              suhailaResolved.studentMatric,
              '16589537-e73b-4c9b-8c6f-1802f9a92290'
            ].filter(Boolean)
          });
        }
      }

      const placedCandidates = Array.from(placedCandidateMap.values());
      const now = new Date().toISOString();
      let changedCourses = 0;
      const newlyEnrolledStudentSet = new Set<string>();
      const updatedCourses: CourseLecturerAssignment[] = [];
      const modifiedCourses: CourseLecturerAssignment[] = [];

      for (const course of allCourses) {
        const code = course.courseCode;
        const manualKeepSet = new Set(manualEnrolled[code] || []);
        const manualSkipSet = new Set(manualUnenrolled[code] || []);

        const originalIds = course.assignedStudentIds || [];
        const seenKeys = new Set<string>();
        const nextIds: string[] = [];

        // Keep existing valid IDs, clean orphaned ghost UUIDs ("Pelajar WBL"), and drop unplaced legacy entries
        for (const sid of originalIds) {
          if (!hasLoadedStudentUsers) {
            if (!seenKeys.has(sid)) {
              seenKeys.add(sid);
              nextIds.push(sid);
            }
            continue;
          }

          const resolved = resolveEnrolledStudentIdentity(sid, users, applications);
          if (!resolved) {
            // Orphaned / deleted UUID with no matching student -> purge permanently!
            continue;
          }

          const isManuallyKept =
            manualKeepSet.has(sid) ||
            manualKeepSet.has(resolved.canonicalId) ||
            (Boolean(resolved.studentMatric) && manualKeepSet.has(resolved.studentMatric));

          if (!options?.targetStudentIds && !resolved.isPlaced && !isManuallyKept) {
            continue;
          }

          if (!seenKeys.has(resolved.dedupeKey)) {
            seenKeys.add(resolved.dedupeKey);
            nextIds.push(resolved.canonicalId);
          }
        }

        // Automatically ensure every placed student is enrolled in this course (unless manually unenrolled)
        for (const candidate of placedCandidates) {
          const isManuallySkipped = candidate.altIds.some((aid) => manualSkipSet.has(aid));
          if (isManuallySkipped) continue;

          if (!seenKeys.has(candidate.dedupeKey)) {
            seenKeys.add(candidate.dedupeKey);
            nextIds.push(candidate.canonicalId);
            newlyEnrolledStudentSet.add(candidate.canonicalId);
          }
        }

        const changed =
          nextIds.length !== originalIds.length ||
          nextIds.some((id, idx) => originalIds[idx] !== id);

        if (changed) {
          const updatedCourse: CourseLecturerAssignment = {
            ...course,
            assignedStudentIds: nextIds,
            updatedAt: now
          };
          updatedCourses.push(updatedCourse);
          modifiedCourses.push(updatedCourse);
          changedCourses += 1;
        } else {
          updatedCourses.push(course);
        }
      }

      if (changedCourses > 0) {
        inMemoryCourseAssignments = [...updatedCourses];
        safeSaveLocalStorage(STORAGE_KEYS.COURSE_ASSIGNMENTS, updatedCourses);
        notifyListeners();

        if (db) {
          for (const mc of modifiedCourses) {
            try {
              await setDoc(doc(db, 'course_assignments', mc.id), sanitizeForFirebase(mc), {
                merge: true
              });
            } catch (e) {
              console.warn('Firebase auto-enroll sync notice:', e);
            }
          }
        }

        if (options?.notifyNew && newlyEnrolledStudentSet.size > 0) {
          for (const sid of newlyEnrolledStudentSet) {
            try {
              await StorageService.createNotification({
                recipient_id: sid,
                recipient_role: UserRole.STUDENT,
                sender_name: 'Sistem WBL FPTT UTeM',
                title_ms: 'Auto-Enrolmen Kesemua Kursus WBL Berjaya',
                title_en: 'Automatic Enrollment in All WBL Courses',
                message_ms: `Tahniah! Memandangkan penempatan syarikat anda telah disahkan, anda telah didaftarkan secara automatik ke dalam kesemua ${allCourses.length} kursus WBL.`,
                message_en: `Since your company placement is confirmed, you have been automatically enrolled into all ${allCourses.length} WBL courses.`,
                is_read: false,
                created_at: now
              });
            } catch {}
          }
        }
      }

      return {
        changedCourses,
        newlyEnrolledPlacedCount: newlyEnrolledStudentSet.size
      };
    } finally {
      isAutoEnrollRunning = false;
    }
  },

  unenrollStudentFromCourse: async (courseCode: string, studentId: string): Promise<CourseLecturerAssignment> => {
    const all = StorageService.getCourseAssignments();
    const idx = all.findIndex(a => a.courseCode === courseCode);
    if (idx === -1) throw new Error('Kursus tidak ditemui.');

    const current = all[idx];
    const updatedStudentIds = (current.assignedStudentIds || []).filter(id => id !== studentId);

    // Record manual unenroll override so auto-sync respects coordinator's explicit removal
    const manualEnrolled = readOverrideMap(MANUAL_ENROLL_OVERRIDE_KEY);
    const manualUnenrolled = readOverrideMap(MANUAL_UNENROLL_OVERRIDE_KEY);
    const skipSet = new Set(manualUnenrolled[courseCode] || []);
    skipSet.add(studentId);
    manualUnenrolled[courseCode] = Array.from(skipSet);
    if (manualEnrolled[courseCode]) {
      manualEnrolled[courseCode] = manualEnrolled[courseCode].filter((id) => id !== studentId);
    }
    writeOverrideMap(MANUAL_ENROLL_OVERRIDE_KEY, manualEnrolled);
    writeOverrideMap(MANUAL_UNENROLL_OVERRIDE_KEY, manualUnenrolled);

    const updated: CourseLecturerAssignment = {
      ...current,
      assignedStudentIds: updatedStudentIds,
      updatedAt: new Date().toISOString()
    };

    all[idx] = updated;
    inMemoryCourseAssignments = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.COURSE_ASSIGNMENTS, all);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'course_assignments', updated.id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.warn('Firebase course assignment sync notice:', e);
      }
    }

    const cur = getCurrentUser();
    if (cur) {
      await StorageService.logActivity(
        cur.id,
        cur.username,
        cur.role,
        cur.name,
        'COURSE_STUDENT_UNENROLLED',
        `Mengeluarkan pelajar daripada kursus ${updated.courseCode} (${updated.courseName}).`,
        `Unenrolled student from course ${updated.courseCode}.`
      );
    }

    return updated;
  },

  getCourseEnrolledStudentIds: (courseCode: string): string[] => {
    const assignments = StorageService.getCourseAssignments();
    const match = assignments.find(a => a.courseCode === courseCode);
    return match?.assignedStudentIds || [];
  },

  sendTrainerEvaluationReminder: async (evaluationIdOrData: { studentName: string; studentMatric: string; courseCode: string; trainerId?: string; trainerName?: string; senderName: string }): Promise<void> => {
    const now = new Date().toISOString();
    try {
      await StorageService.createNotification({
        recipient_id: evaluationIdOrData.trainerId || 'trainer',
        recipient_role: UserRole.TRAINER,
        sender_name: evaluationIdOrData.senderName,
        title_ms: `Peringatan: Penilaian Prestasi Pelajar - ${evaluationIdOrData.studentName}`,
        title_en: `Reminder: Student Performance Evaluation - ${evaluationIdOrData.studentName}`,
        message_ms: `Peringatan daripada ${evaluationIdOrData.senderName}: Sila lengkapkan borang penilaian prestasi industri bagi pelajar ${evaluationIdOrData.studentName} (${evaluationIdOrData.studentMatric}) untuk kursus ${evaluationIdOrData.courseCode}.`,
        message_en: `Reminder from ${evaluationIdOrData.senderName}: Please complete the industrial performance evaluation form for student ${evaluationIdOrData.studentName} for course ${evaluationIdOrData.courseCode}.`,
        is_read: false,
        created_at: now
      });
    } catch {}

    const cur = getCurrentUser();
    if (cur) {
      await StorageService.logActivity(
        cur.id,
        cur.username,
        cur.role,
        cur.name,
        'EVALUATION_REMINDER_SENT',
        `Menghantar peringatan penilaian bagi pelajar ${evaluationIdOrData.studentName} (${evaluationIdOrData.courseCode}) kepada Jurulatih Industri.`,
        `Sent evaluation reminder for ${evaluationIdOrData.studentName}.`
      );
    }
  },

  deleteCourseAssignment: async (id: string): Promise<void> => {
    const all = StorageService.getCourseAssignments().filter(a => a.id !== id);
    inMemoryCourseAssignments = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.COURSE_ASSIGNMENTS, all);
    notifyListeners();
    if (db) await deleteDoc(doc(db, 'course_assignments', id));
  },

  // ==================== STUDENT EVALUATION MODULE ====================
  getEvaluations: (): StudentEvaluation[] => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.EVALUATIONS);
      if (raw) {
        const parsed = JSON.parse(raw) as StudentEvaluation[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          inMemoryEvaluations = parsed;
          return parsed;
        }
      }
    } catch {}

    // Seed default demo evaluations if empty
    if (inMemoryEvaluations.length === 0) {
      const demoEvals: StudentEvaluation[] = [
        {
          id: 'eval_demo_1',
          studentId: '51515bde-267d-43a0-9c43-a31919d77933',
          studentName: 'aaron',
          studentMatric: '123456',
          studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
          companyName: 'CYCLE PROCESS SDN BHD',
          companyAddress: 'Perai, Pulau Pinang',
          courseCode: 'BTMT 3283(i)',
          courseName: 'Analitik Perniagaan',
          lecturerId: 'coordinator_guzairy',
          lecturerName: 'Dr. Mohd Guzairy bin Abd Ghani',
          lecturerStaffId: 'FPTT-001',
          lecturerEmail: 'guzairy@utem.edu.my',
          trainerId: '3c83f639-c17c-4644-9cc4-b77421c2e6d3',
          trainerName: 'hisham',
          trainerPosition: 'Pengurus Operasi',
          trainerCompany: 'CYCLE PROCESS SDN BHD',
          trainerEmail: 'hisham@gmail.com',
          trainerPhone: '01875435554',
          scores: {
            taskKnowledge: 9,
            workQuality: 9,
            problemSolving: 9,
            toolCompetency: 8,
            punctuality: 10,
            communication: 9,
            workEthics: 9,
            adaptability: 9,
            logbookQuality: 8,
            reflectionQuality: 8
          },
          technicalSubtotal: 35,
          softSkillsSubtotal: 37,
          logbookSubtotal: 16,
          totalScore: 88,
          grade: 'A',
          trainerComments: 'Pelajar menunjukkan kemahiran teknikal yang sangat baik dalam operasi ICT dan konfigurasi awan. Berdisiplin tinggi.',
          trainerRecommendation: 'Disyorkan untuk pertimbangan serapan kerja industri selepas tamat pengajian.',
          submittedAt: '2026-09-20T10:00:00.000Z',
          status: 'submitted_by_trainer',
          createdAt: '2026-09-18T08:00:00.000Z',
          updatedAt: '2026-09-20T10:00:00.000Z'
        },
        {
          id: 'eval_demo_2',
          studentId: '0b27c9ec-d003-4043-9fac-f2162ce675ef',
          studentName: 'NURUL IZZATI BINTI YUSRI',
          studentMatric: 'B062310215',
          studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
          companyName: 'PETRONAS Chemicals Marketing (Labuan) Ltd,',
          companyAddress: 'KL, Kuala Lumpur',
          courseCode: 'BTMT 3273(i)',
          courseName: 'Keusahawanan Digital',
          lecturerId: 'coordinator_guzairy',
          lecturerName: 'Dr. Mohd Guzairy bin Abd Ghani',
          lecturerStaffId: 'FPTT-001',
          lecturerEmail: 'guzairy@utem.edu.my',
          trainerId: 'trainer_shanida',
          trainerName: 'Noorul Shanida binti Ahmad Fadzil',
          trainerPosition: 'Head of Planning MAM Department',
          trainerCompany: 'PETRONAS Chemicals Marketing (Labuan) Ltd,',
          trainerEmail: 'shanida@petronas.com',
          trainerPhone: '012-3849102',
          scores: {
            taskKnowledge: 9,
            workQuality: 10,
            problemSolving: 9,
            toolCompetency: 9,
            punctuality: 10,
            communication: 9,
            workEthics: 10,
            adaptability: 9,
            logbookQuality: 9,
            reflectionQuality: 8
          },
          technicalSubtotal: 37,
          softSkillsSubtotal: 38,
          logbookSubtotal: 17,
          totalScore: 92,
          grade: 'A+',
          trainerComments: 'Prestasi cemerlang dalam menguruskan inisiatif perniagaan digital syarikat dan berkolaborasi dalam pasukan kejuruteraan.',
          trainerRecommendation: 'Amat memuaskan dan memenuhi tahap kompetensi profesional.',
          submittedAt: '2026-09-15T14:30:00.000Z',
          status: 'verified_by_lecturer',
          lecturerComments: 'Tahniah kepada pelajar atas pencapaian cemerlang dalam kursus Keusahawanan Digital. Markah dan gred disahkan.',
          verifiedAt: '2026-09-16T11:00:00.000Z',
          verifiedByLecturerName: 'Dr. Mohd Guzairy bin Abd Ghani',
          createdAt: '2026-09-14T08:00:00.000Z',
          updatedAt: '2026-09-16T11:00:00.000Z'
        }
      ];

      inMemoryEvaluations = demoEvals;
      safeSaveLocalStorage(STORAGE_KEYS.EVALUATIONS, demoEvals);
      return demoEvals;
    }

    return inMemoryEvaluations;
  },

  getStudentEvaluations: (studentIdOrMatric: string): StudentEvaluation[] => {
    const all = StorageService.getEvaluations();
    return all.filter(e => e.studentId === studentIdOrMatric || e.studentMatric === studentIdOrMatric);
  },

  getStudentWeeklyEvaluations: (studentIdOrMatric: string, courseCode?: string): StudentEvaluation[] => {
    const all = StorageService.getEvaluations();
    return all.filter(e => {
      const isStudentMatch = e.studentId === studentIdOrMatric || e.studentMatric === studentIdOrMatric;
      const isCourseMatch = !courseCode || e.courseCode === courseCode;
      const isWeekly = e.evaluationType === 'weekly' || (e.weekNumber !== undefined && e.weekNumber !== null);
      return isStudentMatch && isCourseMatch && isWeekly;
    });
  },

  getLecturerEvaluations: (lecturerId: string, courseCode?: string): StudentEvaluation[] => {
    const all = StorageService.getEvaluations();
    return all.filter(e => {
      const matchesLec = e.lecturerId === lecturerId;
      const matchesCourse = !courseCode || e.courseCode === courseCode;
      return matchesLec && matchesCourse;
    });
  },

  getTrainerEvaluations: (trainerId: string, companyName?: string): StudentEvaluation[] => {
    const all = StorageService.getEvaluations();
    const cleanComp = (companyName || '').trim().toLowerCase();
    return all.filter(e => {
      if (e.trainerId === trainerId) return true;
      if (cleanComp && e.companyName && e.companyName.trim().toLowerCase() === cleanComp) return true;
      return false;
    });
  },

  saveEvaluation: async (evalData: Partial<StudentEvaluation> & { studentId: string; courseCode: string }): Promise<StudentEvaluation> => {
    const all = StorageService.getEvaluations();
    const isSoftSkills = evalData.evaluationType === 'soft_skills';
    const isWeekly = !isSoftSkills && (evalData.evaluationType === 'weekly' || (evalData.weekNumber !== undefined && evalData.weekNumber !== null));
    
    const existingIdx = all.findIndex(e => {
      if (evalData.id && e.id === evalData.id) return true;
      if (e.studentId === evalData.studentId && e.courseCode === evalData.courseCode) {
        if (isSoftSkills) {
          return e.evaluationType === 'soft_skills';
        }
        if (isWeekly) {
          return e.evaluationType !== 'soft_skills' && e.weekNumber === evalData.weekNumber;
        } else {
          return e.evaluationType !== 'soft_skills' && (!e.weekNumber || e.evaluationType === 'comprehensive');
        }
      }
      return false;
    });

    const now = new Date().toISOString();
    const scores = evalData.scores || {
      taskKnowledge: 8, workQuality: 8, problemSolving: 8, toolCompetency: 8,
      punctuality: 8, communication: 8, workEthics: 8, adaptability: 8,
      logbookQuality: 8, reflectionQuality: 8
    };

    let technicalSubtotal = (scores.taskKnowledge || 0) + (scores.workQuality || 0) + (scores.problemSolving || 0) + (scores.toolCompetency || 0);
    let softSkillsSubtotal = (scores.punctuality || 0) + (scores.communication || 0) + (scores.workEthics || 0) + (scores.adaptability || 0);
    let logbookSubtotal = (scores.logbookQuality || 0) + (scores.reflectionQuality || 0);
    let totalScore = technicalSubtotal + softSkillsSubtotal + logbookSubtotal;
    let grade = calculateUTeMGrade(totalScore).grade;

    // If weekly evaluation with weeklyScores (3 areas, max 12 marks)
    if (isWeekly && evalData.weeklyScores) {
      const a1 = Math.max(0, Math.min(4, Number(evalData.weeklyScores.area1) || 0));
      const a2 = Math.max(0, Math.min(4, Number(evalData.weeklyScores.area2) || 0));
      const a3 = Math.max(0, Math.min(4, Number(evalData.weeklyScores.area3) || 0));
      const weeklySum = a1 + a2 + a3;
      evalData.weeklyScores = {
        area1: a1,
        area2: a2,
        area3: a3,
        total: weeklySum
      };
      totalScore = Math.round((weeklySum / 12) * 100);
      grade = calculateUTeMGrade(totalScore).grade;
      technicalSubtotal = a1;
      softSkillsSubtotal = a2;
      logbookSubtotal = a3;
    }

    // If soft skills evaluation with rubricScores (e.g. 6 criteria x 4 = 24 marks)
    if (isSoftSkills && evalData.rubricScores) {
      const entries = Object.values(evalData.rubricScores);
      const maxMarks = evalData.softSkillsMaxMarks || Math.max(4, entries.length * 4);
      const rawSum = entries.reduce((sum, val) => sum + Math.max(0, Math.min(4, Number(val) || 0)), 0);
      softSkillsSubtotal = rawSum;
      totalScore = maxMarks > 0 ? Math.round((rawSum / maxMarks) * 100) : 0;
      grade = calculateUTeMGrade(totalScore).grade;
      technicalSubtotal = 0;
      logbookSubtotal = 0;
    }

    const sigScope: EvaluationSignatureScope = isSoftSkills ? 'soft_skills' : isWeekly ? 'weekly' : 'comprehensive';
    const existingFormSig = StorageService.getFormSignatures({
      studentId: evalData.studentId,
      studentMatric: evalData.studentMatric,
      courseCode: evalData.courseCode,
      scope: sigScope
    });

    let saved: StudentEvaluation;

    if (existingIdx !== -1) {
      const prev = all[existingIdx];
      saved = {
        ...prev,
        ...evalData,
        evaluationType: isSoftSkills ? 'soft_skills' : isWeekly ? 'weekly' : (evalData.evaluationType || 'comprehensive'),
        scores,
        technicalSubtotal,
        softSkillsSubtotal,
        logbookSubtotal,
        totalScore,
        grade,
        trainerSignature: evalData.trainerSignature || prev.trainerSignature || existingFormSig?.trainerSignature,
        lecturerSignature: evalData.lecturerSignature || prev.lecturerSignature || existingFormSig?.lecturerSignature,
        updatedAt: now
      };
      all[existingIdx] = saved;
    } else {
      saved = {
        id: evalData.id || `eval_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        studentId: evalData.studentId,
        studentName: evalData.studentName || '',
        studentMatric: evalData.studentMatric || '',
        studentProgram: evalData.studentProgram || '',
        companyName: evalData.companyName || '',
        companyAddress: evalData.companyAddress || '',
        courseCode: evalData.courseCode,
        courseName: evalData.courseName || evalData.courseCode,
        evaluationType: isSoftSkills ? 'soft_skills' : isWeekly ? 'weekly' : (evalData.evaluationType || 'comprehensive'),
        weekNumber: isSoftSkills ? undefined : evalData.weekNumber,
        startDate: evalData.startDate,
        endDate: evalData.endDate,
        weeklyTaskTitle: evalData.weeklyTaskTitle,
        weeklyDeliverableNotes: evalData.weeklyDeliverableNotes,
        weeklyScores: isSoftSkills ? undefined : evalData.weeklyScores,
        rubricScores: evalData.rubricScores,
        softSkillsWeightPercent: evalData.softSkillsWeightPercent,
        softSkillsMaxMarks: evalData.softSkillsMaxMarks,
        jiWeightedScore: evalData.jiWeightedScore,
        lecturerId: evalData.lecturerId || '',
        lecturerName: evalData.lecturerName || '',
        lecturerStaffId: evalData.lecturerStaffId || '',
        lecturerEmail: evalData.lecturerEmail || '',
        trainerId: evalData.trainerId || '',
        trainerName: evalData.trainerName || '',
        trainerPosition: evalData.trainerPosition || '',
        trainerCompany: evalData.trainerCompany || evalData.companyName || '',
        trainerEmail: evalData.trainerEmail || '',
        trainerPhone: evalData.trainerPhone || '',
        scores,
        technicalSubtotal,
        softSkillsSubtotal,
        logbookSubtotal,
        totalScore,
        grade,
        trainerComments: evalData.trainerComments || '',
        trainerRecommendation: evalData.trainerRecommendation || '',
        trainerSignature: evalData.trainerSignature || existingFormSig?.trainerSignature,
        lecturerSignature: evalData.lecturerSignature || existingFormSig?.lecturerSignature,
        status: evalData.status || 'draft',
        createdAt: now,
        updatedAt: now
      };
      all.push(saved);
    }

    inMemoryEvaluations = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.EVALUATIONS, all);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'student_evaluations', saved.id), sanitizeForFirebase(saved), { merge: true });
      } catch (e) {
        console.warn('Firebase evaluation sync notice:', e);
      }
    }

    // Mirror signatures to canonical evaluation_signatures store so Coordinator always sees persisted signatures
    if (saved.trainerSignature) {
      await StorageService.saveEvaluationSignature({
        evaluationId: saved.id,
        studentId: saved.studentId,
        studentMatric: saved.studentMatric,
        courseCode: saved.courseCode,
        scope: sigScope,
        weekNumber: saved.weekNumber,
        role: 'trainer',
        signatureDataUrl: saved.trainerSignature,
        signerName: saved.trainerName
      });
    }
    if (saved.lecturerSignature) {
      await StorageService.saveEvaluationSignature({
        evaluationId: saved.id,
        studentId: saved.studentId,
        studentMatric: saved.studentMatric,
        courseCode: saved.courseCode,
        scope: sigScope,
        weekNumber: saved.weekNumber,
        role: 'lecturer',
        signatureDataUrl: saved.lecturerSignature,
        signerName: saved.verifiedByLecturerName || saved.lecturerName
      });
    }

    return saved;
  },

  submitEvaluationToLecturer: async (id: string): Promise<StudentEvaluation> => {
    const all = StorageService.getEvaluations();
    const target = all.find(e => e.id === id);
    if (!target) throw new Error('Borang penilaian tidak ditemui.');

    const now = new Date().toISOString();
    const updated: StudentEvaluation = {
      ...target,
      status: 'submitted_by_trainer',
      submittedAt: now,
      updatedAt: now
    };

    const newAll = all.map(e => e.id === id ? updated : e);
    inMemoryEvaluations = [...newAll];
    safeSaveLocalStorage(STORAGE_KEYS.EVALUATIONS, newAll);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'student_evaluations', id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.warn('Firebase evaluation submit notice:', e);
      }
    }

    // Send notification to course lecturer
    try {
      await StorageService.createNotification({
        recipient_id: updated.lecturerId || 'coordinator',
        recipient_role: UserRole.LECTURER,
        sender_name: updated.trainerName,
        title_ms: `Penilaian Pelajar Dihantar - ${updated.courseCode}`,
        title_en: `Student Evaluation Submitted - ${updated.courseCode}`,
        message_ms: `Jurulatih Industri (${updated.trainerName}) telah menghantar penilaian pelajar ${updated.studentName} (${updated.studentMatric}) bagi kursus ${updated.courseCode} (${updated.courseName}) untuk pengesahan pensyarah. Markah: ${updated.totalScore}/100 (Gred ${updated.grade}).`,
        message_en: `Industry Coach (${updated.trainerName}) submitted evaluation for student ${updated.studentName} for course ${updated.courseCode}.`,
        is_read: false,
        created_at: now
      });
    } catch {}

    const cur = getCurrentUser();
    if (cur) {
      await StorageService.logActivity(
        cur.id,
        cur.username,
        cur.role,
        cur.name,
        'EVALUATION_SUBMITTED',
        `Menghantar borang penilaian kursus ${updated.courseCode} bagi pelajar ${updated.studentName} (${updated.studentMatric}) kepada pensyarah kursus.`,
        `Submitted student evaluation for ${updated.studentName}.`
      );
    }

    return updated;
  },

  verifyEvaluationByLecturer: async (id: string, verification: { lecturerComments?: string; verifiedByLecturerName: string; lecturerSignature?: string }): Promise<StudentEvaluation> => {
    const all = StorageService.getEvaluations();
    const target = all.find(e => e.id === id);
    if (!target) throw new Error('Borang penilaian tidak ditemui.');

    const sigScope: EvaluationSignatureScope =
      target.evaluationType === 'soft_skills'
        ? 'soft_skills'
        : (target.evaluationType === 'weekly' || (target.weekNumber !== undefined && target.weekNumber !== null))
        ? 'weekly'
        : 'comprehensive';

    const existingFormSig = StorageService.getFormSignatures({
      studentId: target.studentId,
      studentMatric: target.studentMatric,
      courseCode: target.courseCode,
      scope: sigScope
    });

    const now = new Date().toISOString();
    const updated: StudentEvaluation = {
      ...target,
      status: 'verified_by_lecturer',
      lecturerComments: verification.lecturerComments || target.lecturerComments,
      verifiedByLecturerName: verification.verifiedByLecturerName,
      lecturerSignature: verification.lecturerSignature || target.lecturerSignature || existingFormSig?.lecturerSignature,
      trainerSignature: target.trainerSignature || existingFormSig?.trainerSignature,
      verifiedAt: now,
      updatedAt: now,
      revisionNotes: undefined
    };

    const newAll = all.map(e => e.id === id ? updated : e);
    inMemoryEvaluations = [...newAll];
    safeSaveLocalStorage(STORAGE_KEYS.EVALUATIONS, newAll);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'student_evaluations', id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.warn('Firebase evaluation verify notice:', e);
      }
    }

    if (updated.lecturerSignature) {
      await StorageService.saveEvaluationSignature({
        evaluationId: updated.id,
        studentId: updated.studentId,
        studentMatric: updated.studentMatric,
        courseCode: updated.courseCode,
        scope: sigScope,
        weekNumber: updated.weekNumber,
        role: 'lecturer',
        signatureDataUrl: updated.lecturerSignature,
        signerName: verification.verifiedByLecturerName
      });
    }

    // Send notification to student
    try {
      await StorageService.createNotification({
        recipient_id: updated.studentId,
        recipient_role: UserRole.STUDENT,
        sender_name: verification.verifiedByLecturerName,
        title_ms: `Penilaian Kursus Disahkan - ${updated.courseCode}`,
        title_en: `Course Evaluation Verified - ${updated.courseCode}`,
        message_ms: `Pensyarah Kursus (${verification.verifiedByLecturerName}) telah mengesahkan penilaian industri anda bagi kursus ${updated.courseCode} (${updated.courseName}). Gred Akhir: ${updated.grade} (${updated.totalScore}%).`,
        message_en: `Course Lecturer verified your industrial evaluation for ${updated.courseCode}. Final Grade: ${updated.grade}.`,
        is_read: false,
        created_at: now
      });
    } catch {}

    // Send notification to trainer
    try {
      await StorageService.createNotification({
        recipient_id: updated.trainerId || 'trainer',
        recipient_role: UserRole.TRAINER,
        sender_name: verification.verifiedByLecturerName,
        title_ms: `Pengesahan Penilaian Selesai - ${updated.studentName}`,
        title_en: `Evaluation Verification Completed - ${updated.studentName}`,
        message_ms: `Pensyarah Kursus (${verification.verifiedByLecturerName}) telah mengesahkan penilaian pelajar ${updated.studentName} bagi kursus ${updated.courseCode}.`,
        message_en: `Course Lecturer verified the evaluation for student ${updated.studentName}.`,
        is_read: false,
        created_at: now
      });
    } catch {}

    const cur = getCurrentUser();
    if (cur) {
      await StorageService.logActivity(
        cur.id,
        cur.username,
        cur.role,
        cur.name,
        'EVALUATION_VERIFIED',
        `Mengesahkan borang penilaian kursus ${updated.courseCode} bagi pelajar ${updated.studentName} (${updated.studentMatric}). Gred: ${updated.grade}.`,
        `Verified course evaluation for student ${updated.studentName}.`
      );
    }

    return updated;
  },

  requestRevisionEvaluation: async (id: string, notes: string, lecturerName: string): Promise<StudentEvaluation> => {
    const all = StorageService.getEvaluations();
    const target = all.find(e => e.id === id);
    if (!target) throw new Error('Borang penilaian tidak dijumpai.');

    const now = new Date().toISOString();
    const updated: StudentEvaluation = {
      ...target,
      status: 'revision_requested',
      revisionNotes: notes,
      updatedAt: now
    };

    const newAll = all.map(e => e.id === id ? updated : e);
    inMemoryEvaluations = [...newAll];
    safeSaveLocalStorage(STORAGE_KEYS.EVALUATIONS, newAll);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'student_evaluations', id), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.warn('Firebase evaluation revision request notice:', e);
      }
    }

    // Send notification to trainer
    try {
      await StorageService.createNotification({
        recipient_id: updated.trainerId || 'trainer',
        recipient_role: UserRole.TRAINER,
        sender_name: lecturerName,
        title_ms: `Semakan Semula Penilaian - ${updated.studentName}`,
        title_en: `Evaluation Revision Requested - ${updated.studentName}`,
        message_ms: `Pensyarah Kursus (${lecturerName}) memohon semakan semula bagi penilaian pelajar ${updated.studentName} untuk kursus ${updated.courseCode}. Catatan: "${notes}"`,
        message_en: `Course Lecturer requested revisions for ${updated.studentName}'s evaluation.`,
        is_read: false,
        created_at: now
      });
    } catch {}

    return updated;
  },

  deleteEvaluation: async (id: string): Promise<void> => {
    const all = StorageService.getEvaluations().filter(e => e.id !== id);
    inMemoryEvaluations = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.EVALUATIONS, all);
    notifyListeners();
    if (db) await deleteDoc(doc(db, 'student_evaluations', id));
  },

  // ==================== PERSISTENT FORM DIGITAL SIGNATURES ====================
  getEvaluationSignatures: (): PersistedFormSignature[] => {
    if (inMemoryEvaluationSignatures.length > 0) return inMemoryEvaluationSignatures;
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.EVALUATION_SIGNATURES);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          inMemoryEvaluationSignatures = parsed;
          return parsed;
        }
      }
    } catch {}
    return [];
  },

  getFormSignatures: (params: {
    studentId?: string;
    studentMatric?: string;
    courseCode: string;
    scope: EvaluationSignatureScope;
  }): PersistedFormSignature | undefined => {
    const list = StorageService.getEvaluationSignatures();
    const normCourse = (params.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, '').trim().toUpperCase();
    const normMat = normalizeMatric(params.studentMatric || '');
    const sid = (params.studentId || '').trim();

    const exact = list.find(item => {
      const itemCourse = (item.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, '').trim().toUpperCase();
      if (itemCourse !== normCourse || item.scope !== params.scope) return false;
      const itemMat = normalizeMatric(item.studentMatric || '');
      const matchMat = Boolean(normMat && itemMat && itemMat === normMat);
      const matchId = Boolean(sid && item.studentId && item.studentId === sid);
      return matchMat || matchId;
    });

    if (exact) return exact;

    // Fallback: resolve from existing student_evaluations matching the same student, course & scope
    const evals = StorageService.getEvaluations().filter(e => {
      const eCourse = (e.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, '').trim().toUpperCase();
      if (eCourse !== normCourse) return false;
      const eMat = normalizeMatric(e.studentMatric || '');
      const matchMat = Boolean(normMat && eMat && eMat === normMat);
      const matchId = Boolean(sid && e.studentId && e.studentId === sid);
      if (!matchMat && !matchId) return false;
      if (params.scope === 'soft_skills') return e.evaluationType === 'soft_skills';
      if (params.scope === 'weekly') return e.evaluationType !== 'soft_skills' && (e.evaluationType === 'weekly' || (e.weekNumber !== undefined && e.weekNumber !== null));
      return e.evaluationType !== 'soft_skills' && e.evaluationType !== 'weekly' && !e.weekNumber;
    });

    const trainerSigEval = evals.find(e => Boolean(e.trainerSignature));
    const lecturerSigEval = evals.find(e => Boolean(e.lecturerSignature));
    if (!trainerSigEval && !lecturerSigEval) return undefined;

    return {
      id: `derived_${normMat || sid}_${normCourse}_${params.scope}`,
      studentId: sid || trainerSigEval?.studentId || lecturerSigEval?.studentId || '',
      studentMatric: params.studentMatric || trainerSigEval?.studentMatric || lecturerSigEval?.studentMatric || '',
      courseCode: params.courseCode,
      scope: params.scope,
      trainerSignature: trainerSigEval?.trainerSignature,
      trainerName: trainerSigEval?.trainerName,
      lecturerSignature: lecturerSigEval?.lecturerSignature,
      lecturerName: lecturerSigEval?.verifiedByLecturerName || lecturerSigEval?.lecturerName,
      updatedAt: trainerSigEval?.updatedAt || lecturerSigEval?.updatedAt || new Date().toISOString()
    };
  },

  saveEvaluationSignature: async (params: {
    evaluationId?: string;
    studentId?: string;
    studentMatric?: string;
    courseCode: string;
    scope: EvaluationSignatureScope;
    weekNumber?: number;
    role: 'trainer' | 'lecturer';
    signatureDataUrl: string | null;
    signerName?: string;
  }): Promise<PersistedFormSignature> => {
    const now = new Date().toISOString();
    const normCourse = (params.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, '').trim().toUpperCase();
    const normMat = normalizeMatric(params.studentMatric || '');
    const sid = (params.studentId || '').trim();
    const docKeyStudent = (normMat || sid || 'STUDENT').replace(/[^A-Z0-9_-]/gi, '_');
    const docKeyCourse = (normCourse || 'COURSE').replace(/[^A-Z0-9_-]/gi, '_');
    const docId = `sig_${docKeyStudent}_${docKeyCourse}_${params.scope}`;

    const allSigs = [...StorageService.getEvaluationSignatures()];
    const existingIdx = allSigs.findIndex(item => {
      if (item.id === docId) return true;
      const itemCourse = (item.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, '').trim().toUpperCase();
      if (itemCourse !== normCourse || item.scope !== params.scope) return false;
      const itemMat = normalizeMatric(item.studentMatric || '');
      return Boolean((normMat && itemMat === normMat) || (sid && item.studentId === sid));
    });

    const prev: PersistedFormSignature = existingIdx !== -1
      ? allSigs[existingIdx]
      : {
          id: docId,
          studentId: sid,
          studentMatric: params.studentMatric || '',
          courseCode: params.courseCode,
          scope: params.scope,
          updatedAt: now
        };

    const nextSig: PersistedFormSignature = {
      ...prev,
      id: prev.id || docId,
      studentId: sid || prev.studentId,
      studentMatric: params.studentMatric || prev.studentMatric,
      courseCode: params.courseCode || prev.courseCode,
      scope: params.scope,
      updatedAt: now
    };

    if (params.role === 'trainer') {
      nextSig.trainerSignature = params.signatureDataUrl || undefined;
      if (params.signerName) nextSig.trainerName = params.signerName;
      nextSig.trainerSignedAt = params.signatureDataUrl ? now : undefined;
    } else {
      nextSig.lecturerSignature = params.signatureDataUrl || undefined;
      if (params.signerName) nextSig.lecturerName = params.signerName;
      nextSig.lecturerSignedAt = params.signatureDataUrl ? now : undefined;
    }

    if (existingIdx !== -1) {
      allSigs[existingIdx] = nextSig;
    } else {
      allSigs.push(nextSig);
    }

    inMemoryEvaluationSignatures = [...allSigs];
    safeSaveLocalStorage(STORAGE_KEYS.EVALUATION_SIGNATURES, allSigs);

    if (db) {
      try {
        await setDoc(doc(db, 'evaluation_signatures', nextSig.id), sanitizeForFirebase(nextSig), { merge: true });
      } catch (e) {
        console.warn('Firebase evaluation signature sync notice:', e);
      }
    }

    // Also propagate signature onto matching student_evaluations documents so every form record stays permanently signed
    const allEvals = StorageService.getEvaluations();
    const updatedEvalIds: StudentEvaluation[] = [];
    const nextEvals = allEvals.map(ev => {
      const evCourse = (ev.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, '').trim().toUpperCase();
      const evMat = normalizeMatric(ev.studentMatric || '');
      const matchStudent = Boolean((normMat && evMat && evMat === normMat) || (sid && ev.studentId && ev.studentId === sid));
      const matchIdDirect = Boolean(params.evaluationId && ev.id === params.evaluationId);

      let matchesTarget = false;
      if (params.scope === 'weekly') {
        const isEvWeekly = ev.evaluationType !== 'soft_skills' && (ev.evaluationType === 'weekly' || (ev.weekNumber !== undefined && ev.weekNumber !== null));
        matchesTarget = matchIdDirect || (matchStudent && evCourse === normCourse && isEvWeekly);
      } else if (params.scope === 'soft_skills') {
        matchesTarget = matchIdDirect || (matchStudent && evCourse === normCourse && ev.evaluationType === 'soft_skills');
      } else {
        const isEvComp = ev.evaluationType !== 'soft_skills' && ev.evaluationType !== 'weekly' && !ev.weekNumber;
        matchesTarget = matchIdDirect || (matchStudent && evCourse === normCourse && isEvComp);
      }

      if (!matchesTarget) return ev;

      const updatedEv: StudentEvaluation = {
        ...ev,
        ...(params.role === 'trainer'
          ? { trainerSignature: params.signatureDataUrl || undefined }
          : { lecturerSignature: params.signatureDataUrl || undefined }),
        updatedAt: now
      };
      updatedEvalIds.push(updatedEv);
      return updatedEv;
    });

    if (updatedEvalIds.length > 0) {
      inMemoryEvaluations = [...nextEvals];
      safeSaveLocalStorage(STORAGE_KEYS.EVALUATIONS, nextEvals);
      if (db) {
        await Promise.all(
          updatedEvalIds.map(async (ev) => {
            try {
              await setDoc(doc(db, 'student_evaluations', ev.id), sanitizeForFirebase(ev), { merge: true });
            } catch (e) {
              console.warn('Firebase evaluation signature propagation notice:', e);
            }
          })
        );
      }
    }

    notifyListeners();
    return nextSig;
  },

  // ==================== COURSE ANNOUNCEMENTS MODULE ====================
  getCourseAnnouncements: (courseCode?: string): CourseAnnouncement[] => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.COURSE_ANNOUNCEMENTS);
      let list: CourseAnnouncement[] = [];
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          list = parsed;
        }
      }
      
      // If empty, generate realistic seed announcements
      if (list.length === 0) {
        const now = new Date();
        const d1 = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
        const d2 = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000).toISOString();
        const d3 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();

        const defaultAnnouncements: CourseAnnouncement[] = [
          {
            id: 'ann_btmt3273_1',
            courseCode: 'BTMT 3273(i)',
            courseName: 'Keusahawanan Digital',
            lecturerId: 'coordinator',
            lecturerName: 'Dr. Mohd Guzairy bin Abd Ghani',
            lecturerStaffId: 'FPTT0145',
            lecturerEmail: 'guzairy@utem.edu.my',
            title: 'Peringatan Penghantaran Laporan Tugasan & Penilaian Industri Minggu ke-5',
            content: 'Salam sejahtera kepada semua pelajar WBL Kursus BTMT 3273(i). Sukacita diingatkan bahawa penilaian kemahiran teknikal oleh Jurulatih Industri bagi Tugasan Minggu 1-5 perlu diselesaikan selewat-lewatnya pada minggu hadapan. Sila pastikan buku log mingguan telah disahkan oleh jurulatih sebelum sesi semakan penyelia universiti.',
            priority: 'important',
            category: 'assessment',
            semester: 'Semester 7',
            readReceipts: [
              {
                studentId: '0b27c9ec-d003-4043-9fac-f2162ce675ef',
                studentName: 'NURUL IZZATI BINTI YUSRI',
                studentMatric: 'B062310215',
                studentEmail: 'nrlizzati84@gmail.com',
                studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
                readAt: new Date(now.getTime() - 36 * 60 * 60 * 1000).toISOString()
              },
              {
                studentId: '8ad1aac5-d624-41c1-9607-e379b3c19e43',
                studentName: 'AUNI HAZIQAH BINTI HASWADI',
                studentMatric: 'B062310703',
                studentEmail: 'hazihaziqah19@gmail.com',
                studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
                readAt: new Date(now.getTime() - 20 * 60 * 60 * 1000).toISOString()
              }
            ],
            createdAt: d1,
            updatedAt: d1
          },
          {
            id: 'ann_btmt3283_1',
            courseCode: 'BTMT 3283(i)',
            courseName: 'Pemasaran Digital & E-Dagang',
            lecturerId: 'coordinator',
            lecturerName: 'Dr. Mohd Guzairy bin Abd Ghani',
            lecturerStaffId: 'FPTT0145',
            lecturerEmail: 'guzairy@utem.edu.my',
            title: 'Sesi Taklimat Rubrik Penilaian WBL Bersama Jurulatih Industri',
            content: 'Taklimat penyelarasan rubrik 4-tahap UTeM bagi kursus BTMT 3283(i) akan diadakan secara dalam talian pada hari Jumaat, jam 3:00 petang. Semua pelajar dan jurulatih industri dijemput menyertai pautan Webex yang disediakan.',
            priority: 'normal',
            category: 'rubric',
            semester: 'Semester 7',
            readReceipts: [
              {
                studentId: '51515bde-267d-43a0-9c43-a31919d77933',
                studentName: 'aaron',
                studentMatric: '123456',
                studentEmail: 'aaron@gmail.com',
                studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
                readAt: new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString()
              }
            ],
            createdAt: d2,
            updatedAt: d2
          },
          {
            id: 'ann_btmi3113_1',
            courseCode: 'BTMI 3113(i)',
            courseName: 'Teknologi Pembuatan & Automasi',
            lecturerId: 'lec_rahayu',
            lecturerName: 'Dr. Siti Rahayu binti Ahmad',
            lecturerStaffId: 'FPTT0208',
            lecturerEmail: 'rahayu@utem.edu.my',
            title: 'Pengesahan Kehadiran & Pematuhan SOP Keselamatan Industri WBL',
            content: 'PERHATIAN SEGERA: Semua pelajar yang menjalani penempatan industri diwajibkan mematuhi peraturan keselamatan bengkel dan memakai PPE lengkap setiap masa. Sebarang insiden atau cuti kecemasan hendaklah dimaklumkan kepada Penyelia Fakulti dan Jurulatih Industri dalam tempoh 24 jam.',
            priority: 'urgent',
            category: 'reminder',
            semester: 'Semester 7',
            readReceipts: [
              {
                studentId: '8ad1aac5-d624-41c1-9607-e379b3c19e43',
                studentName: 'AUNI HAZIQAH BINTI HASWADI',
                studentMatric: 'B062310703',
                studentEmail: 'hazihaziqah19@gmail.com',
                studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
                readAt: new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString()
              },
              {
                studentId: '3d23ca0f-4757-48d7-8133-9a9894d64b98',
                studentName: 'AHMAD RIFA’AT BIN ROSDI',
                studentMatric: 'B062310394',
                studentEmail: 'ahmadrifaat2629@gmail.com',
                studentProgram: 'Ijazah Sarjana Muda Teknousahawanan dengan Kepujian',
                readAt: new Date(now.getTime() - 8 * 60 * 60 * 1000).toISOString()
              }
            ],
            createdAt: d3,
            updatedAt: d3
          }
        ];
        list = defaultAnnouncements;
        safeSaveLocalStorage(STORAGE_KEYS.COURSE_ANNOUNCEMENTS, list);
      }

      inMemoryAnnouncements = list;
      if (courseCode && courseCode !== 'all') {
        return list.filter(a => a.courseCode === courseCode);
      }
      return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    } catch {
      return inMemoryAnnouncements;
    }
  },

  getCourseAnnouncementById: (id: string): CourseAnnouncement | undefined => {
    const all = StorageService.getCourseAnnouncements();
    return all.find(a => a.id === id);
  },

  saveCourseAnnouncement: async (announcementData: Omit<CourseAnnouncement, 'id' | 'createdAt' | 'readReceipts'> & { id?: string; readReceipts?: CourseAnnouncementReadReceipt[] }): Promise<CourseAnnouncement> => {
    const all = StorageService.getCourseAnnouncements();
    const now = new Date().toISOString();
    const id = announcementData.id || `ann_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const existing = all.find(a => a.id === id);

    const announcement: CourseAnnouncement = {
      id,
      courseCode: announcementData.courseCode,
      courseName: announcementData.courseName,
      lecturerId: announcementData.lecturerId,
      lecturerName: announcementData.lecturerName,
      lecturerStaffId: announcementData.lecturerStaffId,
      lecturerEmail: announcementData.lecturerEmail,
      title: announcementData.title,
      content: announcementData.content,
      priority: announcementData.priority || 'normal',
      category: announcementData.category || 'general',
      semester: announcementData.semester || 'Semester 7',
      targetStudentIds: announcementData.targetStudentIds || [],
      readReceipts: existing?.readReceipts || announcementData.readReceipts || [],
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };

    let updatedList: CourseAnnouncement[];
    if (existing) {
      updatedList = all.map(a => a.id === id ? announcement : a);
    } else {
      updatedList = [announcement, ...all];
    }

    inMemoryAnnouncements = updatedList;
    safeSaveLocalStorage(STORAGE_KEYS.COURSE_ANNOUNCEMENTS, updatedList);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'course_announcements', id), sanitizeForFirebase(announcement), { merge: true });
      } catch (e) {
        console.warn('Firebase announcement notice:', e);
      }
    }

    // Notify enrolled students in this course
    try {
      const assignments = StorageService.getCourseAssignments();
      const course = assignments.find(ca => ca.courseCode === announcement.courseCode);
      const enrolledStudentIds = course?.assignedStudentIds || [];
      const users = StorageService.getUsers();

      let recipientStudentIds: string[] = [];
      if (enrolledStudentIds.length > 0) {
        recipientStudentIds = enrolledStudentIds;
      } else {
        recipientStudentIds = users.filter(u => u.role === UserRole.STUDENT).map(u => u.id);
      }

      for (const sId of recipientStudentIds) {
        const studentUser = users.find(u => u.id === sId || u.matric_no === sId);
        if (studentUser) {
          StorageService.createNotification({
            recipient_id: studentUser.id,
            recipient_role: UserRole.STUDENT,
            sender_name: announcement.lecturerName,
            title_ms: `[${announcement.courseCode}] Pengumuman Baharu: ${announcement.title}`,
            title_en: `[${announcement.courseCode}] New Announcement: ${announcement.title}`,
            message_ms: `${announcement.lecturerName} telah menerbitkan pengumuman bagi kursus ${announcement.courseCode}: "${announcement.title}". Sila buka untuk membaca maklumat penuh.`,
            message_en: `${announcement.lecturerName} published a new announcement for ${announcement.courseCode}.`,
            is_read: false,
            created_at: now
          }).catch(() => {});
        }
      }
    } catch (e) {
      console.warn('Error broadcasting announcement notifications:', e);
    }

    const cur = getCurrentUser();
    if (cur) {
      await StorageService.logActivity(
        cur.id,
        cur.username,
        cur.role,
        cur.name,
        'COURSE_ANNOUNCEMENT_POSTED',
        `Menerbitkan pengumuman kursus "${announcement.title}" bagi kursus ${announcement.courseCode}.`,
        `Posted course announcement for ${announcement.courseCode}.`
      );
    }

    return announcement;
  },

  deleteCourseAnnouncement: async (id: string): Promise<void> => {
    const all = StorageService.getCourseAnnouncements().filter(a => a.id !== id);
    inMemoryAnnouncements = all;
    safeSaveLocalStorage(STORAGE_KEYS.COURSE_ANNOUNCEMENTS, all);
    notifyListeners();
    if (db) {
      try {
        await deleteDoc(doc(db, 'course_announcements', id));
      } catch {}
    }
  },

  markAnnouncementAsRead: async (announcementId: string, studentUser: { id: string; name: string; matric_no?: string; email?: string; program?: string }): Promise<void> => {
    const all = StorageService.getCourseAnnouncements();
    const idx = all.findIndex(a => a.id === announcementId);
    if (idx === -1) return;

    const current = all[idx];
    const existingReceipt = (current.readReceipts || []).find(r => 
      r.studentId === studentUser.id || 
      (studentUser.matric_no && r.studentMatric === studentUser.matric_no)
    );

    if (existingReceipt) return; // Already marked as read

    const now = new Date().toISOString();
    const newReceipt: CourseAnnouncementReadReceipt = {
      studentId: studentUser.id,
      studentName: studentUser.name,
      studentMatric: studentUser.matric_no || studentUser.id,
      studentEmail: studentUser.email,
      studentProgram: studentUser.program,
      readAt: now
    };

    const updated: CourseAnnouncement = {
      ...current,
      readReceipts: [...(current.readReceipts || []), newReceipt],
      updatedAt: now
    };

    all[idx] = updated;
    inMemoryAnnouncements = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.COURSE_ANNOUNCEMENTS, all);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'course_announcements', announcementId), sanitizeForFirebase(updated), { merge: true });
      } catch (e) {
        console.warn('Firebase read receipt notice:', e);
      }
    }
  },

  sendAnnouncementReminder: async (announcementId: string, studentUser: { id: string; name: string; matric_no?: string }): Promise<void> => {
    const announcement = StorageService.getCourseAnnouncementById(announcementId);
    if (!announcement) return;

    const now = new Date().toISOString();
    const cur = getCurrentUser();
    const senderName = cur?.name || announcement.lecturerName || 'Pensyarah Kursus';

    await StorageService.createNotification({
      recipient_id: studentUser.id,
      recipient_role: UserRole.STUDENT,
      sender_name: senderName,
      title_ms: `🔔 Peringatan Baca Pengumuman: ${announcement.courseCode}`,
      title_en: `🔔 Announcement Reminder: ${announcement.courseCode}`,
      message_ms: `Salam ${studentUser.name}, anda belum membaca pengumuman penting bagi kursus ${announcement.courseCode}: "${announcement.title}". Sila semak di portal WBL sekarang.`,
      message_en: `Reminder: Please read the announcement for ${announcement.courseCode}: "${announcement.title}".`,
      is_read: false,
      created_at: now
    });
  },

  sendBulkAnnouncementReminders: async (announcementId: string, unreadStudents: { id: string; name: string; matric_no?: string }[]): Promise<number> => {
    let sentCount = 0;
    for (const s of unreadStudents) {
      try {
        await StorageService.sendAnnouncementReminder(announcementId, s);
        sentCount++;
      } catch {}
    }
    return sentCount;
  },

  // ==================== WBL MESSAGING MODULE ====================
  getWBLConversations: (userId?: string): WBLConversation[] => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.WBL_CONVERSATIONS);
      let list: WBLConversation[] = [];
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          list = parsed;
        }
      }

      // If empty, generate seed conversations
      if (list.length === 0) {
        const now = new Date();
        const d1 = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
        const d2 = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
        const d3 = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
        const d4 = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();

        const seedConvs: WBLConversation[] = [
          {
            id: 'conv_trio_aaron',
            type: 'student_trio',
            title: 'Perbincangan Pelatih - aaron (CYCLE PROCESS)',
            participantIds: ['3c83f639-c17c-4644-9cc4-b77421c2e6d3', 'coordinator', 'supervisor_fahrin'],
            participantRoles: {
              '3c83f639-c17c-4644-9cc4-b77421c2e6d3': UserRole.TRAINER,
              'coordinator': UserRole.COORDINATOR,
              'supervisor_fahrin': UserRole.SUPERVISOR
            },
            participantNames: {
              '3c83f639-c17c-4644-9cc4-b77421c2e6d3': 'hisham',
              'coordinator': 'Penyelaras WBL FPTT',
              'supervisor_fahrin': 'Fahrin'
            },
            participantCompanies: {
              '3c83f639-c17c-4644-9cc4-b77421c2e6d3': 'CYCLE PROCESS SDN BHD',
              'coordinator': 'Penyelaras WBL FPTT',
              'supervisor_fahrin': 'FPTT UTeM'
            },
            relatedStudentId: '51515bde-267d-43a0-9c43-a31919d77933',
            relatedStudentName: 'aaron',
            relatedStudentMatric: '123456',
            relatedCourseCode: 'BTMT 3273(i)',
            lastMessageSnippet: 'Terima kasih En. Hisham atas bimbingan rapi pihak CYCLE PROCESS. Buku log telah disahkan.',
            lastMessageAt: d1,
            lastSenderName: 'Penyelaras WBL FPTT',
            createdAt: d3,
            updatedAt: d1
          },
          {
            id: 'conv_direct_hisham',
            type: 'direct',
            title: 'En. Hisham & Dr. Mohd Guzairy',
            participantIds: ['hisham_trainer', 'coordinator_guzairy', 'coordinator'],
            participantRoles: {
              'hisham_trainer': UserRole.TRAINER,
              'coordinator_guzairy': UserRole.COORDINATOR,
              'coordinator': UserRole.COORDINATOR
            },
            participantNames: {
              'hisham_trainer': 'En. Hisham bin Ahmad',
              'coordinator_guzairy': 'Dr. Mohd Guzairy bin Abd Ghani',
              'coordinator': 'Penyelaras WBL FPTT'
            },
            participantCompanies: {
              'hisham_trainer': 'CYCLE PROCESS SDN BHD',
              'coordinator_guzairy': 'FPTT UTeM',
              'coordinator': 'Penyelaras WBL FPTT'
            },
            lastMessageSnippet: 'Salam Dr. Guzairy, saya telah menyemak perkembangan modul latihan industri minggu ini. Penilaian rubrik akan dikemukakan hari ini.',
            lastMessageAt: d1,
            lastSenderName: 'En. Hisham bin Ahmad',
            createdAt: d3,
            updatedAt: d1
          },
          {
            id: 'conv_trio_izzati',
            type: 'student_trio',
            title: 'Perbincangan Pelatih - NURUL IZZATI (PETRONAS Chemicals)',
            participantIds: ['trainer_shanida', 'coordinator', 'supervisor_guzairy'],
            participantRoles: {
              'trainer_shanida': UserRole.TRAINER,
              'coordinator': UserRole.COORDINATOR,
              'supervisor_guzairy': UserRole.SUPERVISOR
            },
            participantNames: {
              'trainer_shanida': 'Pn. Noorul Shanida binti Ahmad Fadzil',
              'coordinator': 'Penyelaras WBL FPTT',
              'supervisor_guzairy': 'Dr. Mohd Guzairy bin Abd Ghani'
            },
            participantCompanies: {
              'trainer_shanida': 'PETRONAS Chemicals Marketing (Labuan) Ltd,',
              'coordinator': 'Penyelaras WBL FPTT',
              'supervisor_guzairy': 'FPTT UTeM'
            },
            relatedStudentId: '0b27c9ec-d003-4043-9fac-f2162ce675ef',
            relatedStudentName: 'NURUL IZZATI BINTI YUSRI',
            relatedStudentMatric: 'B062310215',
            relatedCourseCode: 'BTMT 3273(i)',
            lastMessageSnippet: 'Buku log latihan amali industri Nurul Izzati sedang dalam proses pengisian.',
            lastMessageAt: d2,
            lastSenderName: 'Penyelaras WBL FPTT',
            createdAt: d4,
            updatedAt: d2
          },
          {
            id: 'conv_direct_infineon',
            type: 'direct',
            title: 'Pn. Norhafizah (Infineon) & Dr. Mohd Guzairy',
            participantIds: ['trainer_norhafizah', 'coordinator'],
            participantRoles: {
              'trainer_norhafizah': UserRole.TRAINER,
              'coordinator': UserRole.LECTURER
            },
            participantNames: {
              'trainer_norhafizah': 'Pn. Norhafizah binti Othman',
              'coordinator': 'Dr. Mohd Guzairy bin Abd Ghani'
            },
            participantCompanies: {
              'trainer_norhafizah': 'Infineon Technologies (Malaysia) Sdn Bhd',
              'coordinator': 'FPTT UTeM'
            },
            relatedCourseCode: 'BTMT 3283(i)',
            lastMessageSnippet: 'Markah rubrik 88% telah saya sahkan dalam sistem dan slip rasmi telah dijana.',
            lastMessageAt: d2,
            lastSenderName: 'Dr. Mohd Guzairy bin Abd Ghani',
            createdAt: d4,
            updatedAt: d2
          },
          {
            id: 'conv_group_course_btmt3273',
            type: 'course_group',
            title: 'Penyelarasan Kursus [BTMT 3273(i)] - Pensyarah & Penyelaras',
            participantIds: ['coordinator', 'supervisor_guzairy', 'lec_rahayu'],
            participantRoles: {
              'coordinator': UserRole.COORDINATOR,
              'supervisor_guzairy': UserRole.LECTURER,
              'lec_rahayu': UserRole.LECTURER
            },
            participantNames: {
              'coordinator': 'Penyelaras WBL FPTT',
              'supervisor_guzairy': 'Dr. Mohd Guzairy bin Abd Ghani',
              'lec_rahayu': 'Dr. Siti Rahayu binti Ahmad'
            },
            relatedCourseCode: 'BTMT 3273(i)',
            lastMessageSnippet: 'Peringatan mesra untuk semak penilaian industri pelajar cohort semester 7 sebelum mesyuarat fakulti.',
            lastMessageAt: d3,
            lastSenderName: 'Penyelaras WBL FPTT',
            createdAt: d4,
            updatedAt: d3
          },
          {
            id: 'conv_trio_auni',
            type: 'student_trio',
            title: 'Penyeliaan Industri - AUNI HAZIQAH (FERRY RICH)',
            participantIds: ['trainer_ferry', 'coordinator', 'supervisor_amiruddin'],
            participantRoles: {
              'trainer_ferry': UserRole.TRAINER,
              'coordinator': UserRole.COORDINATOR,
              'supervisor_amiruddin': UserRole.SUPERVISOR
            },
            participantNames: {
              'trainer_ferry': 'Jurulatih Industri FERRY RICH',
              'coordinator': 'Penyelaras WBL FPTT',
              'supervisor_amiruddin': 'Amiruddin Ahamat'
            },
            participantCompanies: {
              'trainer_ferry': 'FERRY RICH SDN BHD',
              'coordinator': 'Penyelaras WBL FPTT',
              'supervisor_amiruddin': 'FPTT UTeM'
            },
            relatedStudentId: '8ad1aac5-d624-41c1-9607-e379b3c19e43',
            relatedStudentName: 'AUNI HAZIQAH BINTI HASWADI',
            relatedStudentMatric: 'B062310703',
            relatedCourseCode: 'BTMT 3283(i)',
            lastMessageSnippet: 'Jadual lawatan penyeliaan industri kedua telah ditetapkan pada hari Khamis minggu hadapan.',
            lastMessageAt: d4,
            lastSenderName: 'Dr. Mohd Guzairy bin Abd Ghani',
            createdAt: d4,
            updatedAt: d4
          }
        ];
        list = seedConvs;
        safeSaveLocalStorage(STORAGE_KEYS.WBL_CONVERSATIONS, list);
      }

      inMemoryConversations = list;
      if (userId) {
        const cur = StorageService.getCurrentUser();
        const isCoord = cur?.role === UserRole.COORDINATOR || cur?.is_jkwbl || (cur as any)?.is_admin;
        return list.filter(c => isCoord || c.participantIds.includes(userId) || (c.participantNames && Object.keys(c.participantNames).includes(userId)));
      }
      return list.sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime());
    } catch {
      return inMemoryConversations;
    }
  },

  getWBLConversationById: (id: string): WBLConversation | undefined => {
    const all = StorageService.getWBLConversations();
    return all.find(c => c.id === id);
  },

  createWBLConversation: async (data: Omit<WBLConversation, 'id' | 'createdAt' | 'updatedAt'>): Promise<WBLConversation> => {
    const all = StorageService.getWBLConversations();
    const now = new Date().toISOString();
    const id = `conv_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;

    const newConv: WBLConversation = {
      ...data,
      id,
      createdAt: now,
      updatedAt: now
    };

    const updated = [newConv, ...all];
    inMemoryConversations = updated;
    safeSaveLocalStorage(STORAGE_KEYS.WBL_CONVERSATIONS, updated);
    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'wbl_conversations', id), sanitizeForFirebase(newConv), { merge: true });
      } catch (e) {
        console.warn('Firebase conversation save notice:', e);
      }
    }

    return newConv;
  },

  getWBLMessages: (conversationId: string): WBLMessage[] => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.WBL_MESSAGES);
      let all: WBLMessage[] = [];
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          all = parsed;
        }
      }

      // If empty, generate seed messages for default conversations
      if (all.length === 0) {
        const now = new Date();
        const t1 = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
        const t2 = new Date(now.getTime() - 90 * 60 * 1000).toISOString();
        const t3 = new Date(now.getTime() - 30 * 60 * 1000).toISOString();

        all = [
          {
            id: 'msg_1',
            conversationId: 'conv_trio_aaron',
            senderId: 'supervisor_fahrin',
            senderName: 'Fahrin',
            senderRole: UserRole.SUPERVISOR,
            senderCompany: 'FPTT UTeM',
            content: 'Salam En. Hisham, bagaimana perkembangan latihan industri Aaron pada minggu ini? Adakah latihan di bahagian ICT CYCLE PROCESS SDN BHD berjalan lancar?',
            createdAt: t1,
            readBy: [{ userId: 'supervisor_fahrin', readAt: t1 }, { userId: '3c83f639-c17c-4644-9cc4-b77421c2e6d3', readAt: t2 }]
          },
          {
            id: 'msg_2',
            conversationId: 'conv_trio_aaron',
            senderId: '3c83f639-c17c-4644-9cc4-b77421c2e6d3',
            senderName: 'hisham',
            senderRole: UserRole.TRAINER,
            senderCompany: 'CYCLE PROCESS SDN BHD',
            content: 'Salam Dr. Fahrin & Penyelaras WBL. Prestasi Aaron amat baik. Beliau sangat berdisiplin dan cepat memahami konfigurasi perkhidmatan awan. Buku log mingguan beliau telah saya sahkan.',
            createdAt: t2,
            readBy: [{ userId: '3c83f639-c17c-4644-9cc4-b77421c2e6d3', readAt: t2 }, { userId: 'coordinator', readAt: t3 }]
          },
          {
            id: 'msg_3',
            conversationId: 'conv_trio_aaron',
            senderId: 'coordinator',
            senderName: 'Penyelaras WBL FPTT',
            senderRole: UserRole.COORDINATOR,
            content: 'Terima kasih banyak En. Hisham atas bimbingan rapi pihak CYCLE PROCESS. Rekod pengesahan telah dikemaskini dalam portal WBL.',
            createdAt: t3,
            readBy: [{ userId: 'coordinator', readAt: t3 }]
          },
          {
            id: 'msg_4',
            conversationId: 'conv_direct_hisham',
            senderId: 'hisham_trainer',
            senderName: 'En. Hisham bin Ahmad',
            senderRole: UserRole.TRAINER,
            senderCompany: 'CYCLE PROCESS SDN BHD',
            content: 'Salam Dr. Guzairy, saya telah menyemak perkembangan modul latihan industri minggu ini. Penilaian rubrik mingguan akan dikemukakan mengikut jadual modul.',
            createdAt: t1,
            readBy: [{ userId: 'hisham_trainer', readAt: t1 }, { userId: 'coordinator', readAt: t2 }]
          },
          {
            id: 'msg_5',
            conversationId: 'conv_direct_hisham',
            senderId: 'coordinator',
            senderName: 'Dr. Mohd Guzairy bin Abd Ghani',
            senderRole: UserRole.COORDINATOR,
            content: 'Terima kasih En. Hisham. Kerjasama pihak CYCLE PROCESS SDN BHD dalam membimbing pelajar WBL amat dihargai pihak universiti.',
            createdAt: t2,
            readBy: [{ userId: 'coordinator', readAt: t2 }]
          },
          {
            id: 'msg_izzati_1',
            conversationId: 'conv_trio_izzati',
            senderId: 'trainer_shanida',
            senderName: 'Pn. Noorul Shanida binti Ahmad Fadzil',
            senderRole: UserRole.TRAINER,
            senderCompany: 'PETRONAS Chemicals Marketing (Labuan) Ltd',
            content: 'Salam Dr. Guzairy, buku log latihan amali industri Nurul Izzati binti Yusri sedang dalam proses semakan. Prestasi beliau dalam unit reporting amat memuaskan.',
            createdAt: t2,
            readBy: [{ userId: 'trainer_shanida', readAt: t2 }, { userId: 'coordinator', readAt: t3 }]
          }
        ];
        safeSaveLocalStorage(STORAGE_KEYS.WBL_MESSAGES, all);
      }

      inMemoryMessages = all;
      return all.filter(m => m.conversationId === conversationId).sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    } catch {
      return inMemoryMessages.filter(m => m.conversationId === conversationId);
    }
  },

  sendWBLMessage: async (data: Omit<WBLMessage, 'id' | 'createdAt' | 'readBy'>): Promise<WBLMessage> => {
    const raw = localStorage.getItem(STORAGE_KEYS.WBL_MESSAGES);
    let all: WBLMessage[] = [];
    if (raw) {
      try {
        all = JSON.parse(raw);
      } catch {}
    }
    if (all.length === 0) all = inMemoryMessages;

    const now = new Date().toISOString();
    const id = `msg_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;

    const newMsg: WBLMessage = {
      ...data,
      id,
      createdAt: now,
      readBy: [{ userId: data.senderId, readAt: now }]
    };

    all.push(newMsg);
    inMemoryMessages = all;
    safeSaveLocalStorage(STORAGE_KEYS.WBL_MESSAGES, all);

    // Update conversation snippet and timestamp
    const convs = StorageService.getWBLConversations();
    const convIdx = convs.findIndex(c => c.id === data.conversationId);
    if (convIdx !== -1) {
      const conv = convs[convIdx];
      const updatedConv: WBLConversation = {
        ...conv,
        lastMessageSnippet: data.content.slice(0, 80) + (data.content.length > 80 ? '...' : ''),
        lastMessageAt: now,
        lastSenderName: data.senderName,
        updatedAt: now
      };
      convs[convIdx] = updatedConv;
      inMemoryConversations = [...convs];
      safeSaveLocalStorage(STORAGE_KEYS.WBL_CONVERSATIONS, convs);

      // Notify other participants in the conversation
      const otherParticipantIds = (conv.participantIds || []).filter(pId => pId !== data.senderId);
      for (const recipientId of otherParticipantIds) {
        StorageService.createNotification({
          recipient_id: recipientId,
          sender_name: data.senderName,
          title_ms: `Mesej Baharu daripada ${data.senderName}`,
          title_en: `New Message from ${data.senderName}`,
          message_ms: `[${conv.title}] ${data.senderName}: "${data.content.slice(0, 60)}${data.content.length > 60 ? '...' : ''}"`,
          message_en: `[${conv.title}] ${data.senderName}: "${data.content.slice(0, 60)}"`,
          is_read: false,
          created_at: now
        }).catch(() => {});
      }

      if (db) {
        try {
          await setDoc(doc(db, 'wbl_conversations', conv.id), sanitizeForFirebase(updatedConv), { merge: true });
        } catch {}
      }
    }

    notifyListeners();

    if (db) {
      try {
        await setDoc(doc(db, 'wbl_messages', id), sanitizeForFirebase(newMsg), { merge: true });
      } catch (e) {
        console.warn('Firebase message save notice:', e);
      }
    }

    return newMsg;
  },

  markConversationAsRead: async (conversationId: string, userId: string): Promise<void> => {
    const raw = localStorage.getItem(STORAGE_KEYS.WBL_MESSAGES);
    let all: WBLMessage[] = [];
    if (raw) {
      try { all = JSON.parse(raw); } catch {}
    }
    if (all.length === 0) all = inMemoryMessages;

    const now = new Date().toISOString();
    let hasChanges = false;
    const modifiedMsgs: WBLMessage[] = [];

    const updated = all.map(m => {
      if (m.conversationId === conversationId && m.senderId !== userId) {
        const alreadyRead = (m.readBy || []).some(r => r.userId === userId);
        if (!alreadyRead) {
          hasChanges = true;
          const up: WBLMessage = {
            ...m,
            readBy: [...(m.readBy || []), { userId, readAt: now }]
          };
          modifiedMsgs.push(up);
          return up;
        }
      }
      return m;
    });

    if (hasChanges) {
      inMemoryMessages = updated;
      safeSaveLocalStorage(STORAGE_KEYS.WBL_MESSAGES, updated);
      notifyListeners();

      if (db) {
        for (const m of modifiedMsgs) {
          try {
            await setDoc(doc(db, 'wbl_messages', m.id), sanitizeForFirebase(m), { merge: true });
          } catch (e) {
            console.warn('Firebase sync read status notice:', e);
          }
        }
      }
    }
  },

  markConversationAsUnread: async (conversationId: string, userId: string): Promise<void> => {
    const raw = localStorage.getItem(STORAGE_KEYS.WBL_MESSAGES);
    let all: WBLMessage[] = [];
    if (raw) {
      try { all = JSON.parse(raw); } catch {}
    }
    if (all.length === 0) all = inMemoryMessages;

    let hasChanges = false;
    const modifiedMsgs: WBLMessage[] = [];

    const updated = all.map(m => {
      if (m.conversationId === conversationId && m.senderId !== userId) {
        const hasMyRead = (m.readBy || []).some(r => r.userId === userId);
        if (hasMyRead) {
          hasChanges = true;
          const up: WBLMessage = {
            ...m,
            readBy: (m.readBy || []).filter(r => r.userId !== userId)
          };
          modifiedMsgs.push(up);
          return up;
        }
      }
      return m;
    });

    if (hasChanges) {
      inMemoryMessages = updated;
      safeSaveLocalStorage(STORAGE_KEYS.WBL_MESSAGES, updated);
      notifyListeners();

      if (db) {
        for (const m of modifiedMsgs) {
          try {
            await setDoc(doc(db, 'wbl_messages', m.id), sanitizeForFirebase(m), { merge: true });
          } catch {}
        }
      }
    }
  },

  markMessageAsRead: async (messageId: string, userId: string): Promise<void> => {
    const raw = localStorage.getItem(STORAGE_KEYS.WBL_MESSAGES);
    let all: WBLMessage[] = [];
    if (raw) {
      try { all = JSON.parse(raw); } catch {}
    }
    if (all.length === 0) all = inMemoryMessages;

    const now = new Date().toISOString();
    let hasChanges = false;
    let targetMsg: WBLMessage | null = null;

    const updated = all.map(m => {
      if (m.id === messageId) {
        const alreadyRead = (m.readBy || []).some(r => r.userId === userId);
        if (!alreadyRead) {
          hasChanges = true;
          targetMsg = {
            ...m,
            readBy: [...(m.readBy || []), { userId, readAt: now }]
          };
          return targetMsg;
        }
      }
      return m;
    });

    if (hasChanges && targetMsg) {
      inMemoryMessages = updated;
      safeSaveLocalStorage(STORAGE_KEYS.WBL_MESSAGES, updated);
      notifyListeners();

      if (db) {
        try {
          await setDoc(doc(db, 'wbl_messages', (targetMsg as WBLMessage).id), sanitizeForFirebase(targetMsg), { merge: true });
        } catch {}
      }
    }
  },

  markMessageAsUnread: async (messageId: string, userId: string): Promise<void> => {
    const raw = localStorage.getItem(STORAGE_KEYS.WBL_MESSAGES);
    let all: WBLMessage[] = [];
    if (raw) {
      try { all = JSON.parse(raw); } catch {}
    }
    if (all.length === 0) all = inMemoryMessages;

    let hasChanges = false;
    let targetMsg: WBLMessage | null = null;

    const updated = all.map(m => {
      if (m.id === messageId) {
        const hasMyRead = (m.readBy || []).some(r => r.userId === userId);
        if (hasMyRead) {
          hasChanges = true;
          targetMsg = {
            ...m,
            readBy: (m.readBy || []).filter(r => r.userId !== userId)
          };
          return targetMsg;
        }
      }
      return m;
    });

    if (hasChanges && targetMsg) {
      inMemoryMessages = updated;
      safeSaveLocalStorage(STORAGE_KEYS.WBL_MESSAGES, updated);
      notifyListeners();

      if (db) {
        try {
          await setDoc(doc(db, 'wbl_messages', (targetMsg as WBLMessage).id), sanitizeForFirebase(targetMsg), { merge: true });
        } catch {}
      }
    }
  },

  disentangleHishamMessages: async (): Promise<{ count: number; conversationId: string }> => {
    const rawConvs = localStorage.getItem(STORAGE_KEYS.WBL_CONVERSATIONS);
    const rawMsgs = localStorage.getItem(STORAGE_KEYS.WBL_MESSAGES);
    let convs: WBLConversation[] = rawConvs ? JSON.parse(rawConvs) : inMemoryConversations;
    let msgs: WBLMessage[] = rawMsgs ? JSON.parse(rawMsgs) : inMemoryMessages;
    let movedCount = 0;

    // Find dedicated Hisham conversation or create one
    let hishamConv = convs.find(c => c.id === 'conv_direct_hisham' || (
      c.type === 'direct' && Object.values(c.participantNames || {}).some(n => n.toLowerCase().includes('hisham'))
    ));

    const now = new Date().toISOString();
    if (!hishamConv) {
      hishamConv = {
        id: 'conv_direct_hisham',
        type: 'direct',
        title: 'En. Hisham & Dr. Mohd Guzairy',
        participantIds: ['hisham_trainer', 'coordinator_guzairy', 'coordinator'],
        participantRoles: {
          'hisham_trainer': UserRole.TRAINER,
          'coordinator_guzairy': UserRole.COORDINATOR,
          'coordinator': UserRole.COORDINATOR
        },
        participantNames: {
          'hisham_trainer': 'En. Hisham bin Ahmad',
          'coordinator_guzairy': 'Dr. Mohd Guzairy bin Abd Ghani',
          'coordinator': 'Penyelaras WBL FPTT'
        },
        participantCompanies: {
          'hisham_trainer': 'CTRM Aerostructures Sdn Bhd',
          'coordinator_guzairy': 'FPTT UTeM',
          'coordinator': 'Penyelaras WBL FPTT'
        },
        lastMessageSnippet: 'Salam Dr. Guzairy, saya telah menyemak perkembangan modul latihan industri minggu ini.',
        lastMessageAt: now,
        lastSenderName: 'En. Hisham bin Ahmad',
        createdAt: now,
        updatedAt: now
      };
      convs = [hishamConv, ...convs];
    } else {
      // Ensure Hisham's conversation has clean direct properties
      hishamConv.type = 'direct';
      hishamConv.relatedStudentName = undefined;
      hishamConv.relatedStudentId = undefined;
      hishamConv.relatedStudentMatric = undefined;
    }

    // Identify messages from Hisham that are wrongly assigned
    const modifiedMsgs: WBLMessage[] = [];
    msgs = msgs.map(m => {
      const isFromHisham = m.senderName && m.senderName.toLowerCase().includes('hisham');
      if (isFromHisham && m.conversationId !== hishamConv!.id) {
        movedCount++;
        const updatedMsg: WBLMessage = {
          ...m,
          conversationId: hishamConv!.id
        };
        modifiedMsgs.push(updatedMsg);
        return updatedMsg;
      }
      return m;
    });

    if (movedCount > 0 || !rawConvs) {
      // Update Hisham conversation snippet with its latest message
      const hishamAllMsgs = msgs.filter(m => m.conversationId === hishamConv!.id);
      if (hishamAllMsgs.length > 0) {
        const lastM = hishamAllMsgs[hishamAllMsgs.length - 1];
        hishamConv.lastMessageSnippet = lastM.content.slice(0, 80);
        hishamConv.lastMessageAt = lastM.createdAt;
        hishamConv.lastSenderName = lastM.senderName;
        hishamConv.updatedAt = lastM.createdAt;
      }

      inMemoryConversations = [...convs];
      safeSaveLocalStorage(STORAGE_KEYS.WBL_CONVERSATIONS, convs);
      inMemoryMessages = [...msgs];
      safeSaveLocalStorage(STORAGE_KEYS.WBL_MESSAGES, msgs);
      notifyListeners();

      if (db) {
        try {
          await setDoc(doc(db, 'wbl_conversations', hishamConv.id), sanitizeForFirebase(hishamConv), { merge: true });
          for (const m of modifiedMsgs) {
            await setDoc(doc(db, 'wbl_messages', m.id), sanitizeForFirebase(m), { merge: true });
          }
        } catch (e) {
          console.warn('Firebase disentangle sync notice:', e);
        }
      }
    }

    return { count: movedCount, conversationId: hishamConv.id };
  },

  reassignConversation: async (conversationId: string, updates: Partial<WBLConversation>): Promise<void> => {
    const convs = StorageService.getWBLConversations();
    const idx = convs.findIndex(c => c.id === conversationId);
    if (idx !== -1) {
      const updated = {
        ...convs[idx],
        ...updates,
        updatedAt: new Date().toISOString()
      };
      convs[idx] = updated;
      inMemoryConversations = [...convs];
      safeSaveLocalStorage(STORAGE_KEYS.WBL_CONVERSATIONS, convs);
      notifyListeners();

      if (db) {
        try {
          await setDoc(doc(db, 'wbl_conversations', conversationId), sanitizeForFirebase(updated), { merge: true });
        } catch {}
      }
    }
  },

  markAllConversationsAsRead: async (userId: string): Promise<number> => {
    const raw = localStorage.getItem(STORAGE_KEYS.WBL_MESSAGES);
    let all: WBLMessage[] = [];
    if (raw) {
      try { all = JSON.parse(raw); } catch {}
    }
    if (all.length === 0) all = inMemoryMessages;

    const now = new Date().toISOString();
    let readCount = 0;
    const modifiedMsgs: WBLMessage[] = [];

    const updated = all.map(m => {
      if (m.senderId !== userId) {
        const alreadyRead = (m.readBy || []).some(r => r.userId === userId);
        if (!alreadyRead) {
          readCount++;
          const up: WBLMessage = {
            ...m,
            readBy: [...(m.readBy || []), { userId, readAt: now }]
          };
          modifiedMsgs.push(up);
          return up;
        }
      }
      return m;
    });

    if (readCount > 0) {
      inMemoryMessages = updated;
      safeSaveLocalStorage(STORAGE_KEYS.WBL_MESSAGES, updated);
      notifyListeners();

      if (db) {
        for (const m of modifiedMsgs) {
          try {
            await setDoc(doc(db, 'wbl_messages', m.id), sanitizeForFirebase(m), { merge: true });
          } catch {}
        }
      }
    }
    return readCount;
  },

  getUnreadWBLMessagesCount: (userId: string): number => {
    try {
      const convs = StorageService.getWBLConversations(userId);
      const myConvIds = new Set(convs.map(c => c.id));
      const raw = localStorage.getItem(STORAGE_KEYS.WBL_MESSAGES);
      let all: WBLMessage[] = [];
      if (raw) {
        try { all = JSON.parse(raw); } catch {}
      }
      if (all.length === 0) all = inMemoryMessages;

      let unread = 0;
      all.forEach(m => {
        if (myConvIds.has(m.conversationId) && m.senderId !== userId) {
          const isRead = (m.readBy || []).some(r => r.userId === userId);
          if (!isRead) unread++;
        }
      });
      return unread;
    } catch {
      return 0;
    }
  },

  // =========================================================================
  // INDUSTRY TRAINER CV GENERATOR & COORDINATOR APPOINTMENT REVIEW
  // =========================================================================
  getTrainerCVs: (): TrainerCV[] => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.TRAINER_CVS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          inMemoryTrainerCVs = parsed;
          return parsed;
        }
      }
    } catch {}
    return inMemoryTrainerCVs || [];
  },

  getTrainerCVByUserId: (userId: string): TrainerCV | undefined => {
    const all = StorageService.getTrainerCVs();
    return all.find(cv => cv.userId === userId);
  },

  saveTrainerCV: async (cvData: TrainerCV, notifyCoordinatorOnSubmit = false): Promise<TrainerCV> => {
    const all = StorageService.getTrainerCVs();
    const now = new Date().toISOString();
    const existingIdx = all.findIndex(c => c.id === cvData.id || c.userId === cvData.userId);

    const saved: TrainerCV = {
      ...cvData,
      id: cvData.id || `cv_${cvData.userId}`,
      createdAt: existingIdx !== -1 ? all[existingIdx].createdAt : (cvData.createdAt || now),
      updatedAt: now
    };

    if (existingIdx !== -1) {
      all[existingIdx] = saved;
    } else {
      all.unshift(saved);
    }

    inMemoryTrainerCVs = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.TRAINER_CVS, all);
    notifyListeners();

    if (db) {
      try {
        const cleanDoc = sanitizeForFirebase({
          ...saved,
          profileImage: saved.profileImage && saved.profileImage.length > 5000 ? '' : saved.profileImage
        });
        await setDoc(doc(db, 'trainer_cvs', saved.id), cleanDoc, { merge: true });
      } catch (e) {
        console.warn('Firebase sync notice for trainer_cvs:', e);
      }
    }

    if (notifyCoordinatorOnSubmit && saved.status === 'submitted') {
      try {
        await StorageService.createNotification({
          recipient_id: 'coordinator',
          recipient_role: UserRole.COORDINATOR,
          title_ms: saved.isEligible
            ? `CV Lantikan JI (LAYAK / HIJAU) Dihantar: ${saved.fullName}`
            : `CV Lantikan JI Dihantar untuk Semakan: ${saved.fullName}`,
          title_en: saved.isEligible
            ? `Eligible Industry Trainer CV Submitted: ${saved.fullName}`
            : `Industry Trainer CV Submitted for Review: ${saved.fullName}`,
          message_ms: `${saved.fullName} (${saved.companyName}) telah menjana dan menghantar CV bagi semakan lantikan Jurulatih Industri. ${saved.isEligible ? 'Syarat kelayakan akademik & pengalaman DIPENUHI (HIJAU).' : 'Memerlukan semakan lanjut syarat kelayakan.'}`,
          message_en: `${saved.fullName} (${saved.companyName}) submitted their CV for Industry Trainer appointment review.`,
          sender_name: saved.fullName,
          is_read: false,
          created_at: now
        });
      } catch {}
    }

    return saved;
  },

  reviewTrainerCV: async (
    cvId: string,
    decision: Exclude<TrainerCVStatus, 'draft' | 'submitted'>,
    reviewNote: string,
    reviewer: User,
    appointmentLetterRef?: string
  ): Promise<TrainerCV> => {
    const all = StorageService.getTrainerCVs();
    const idx = all.findIndex(c => c.id === cvId);
    if (idx === -1) throw new Error('Rekod CV tidak ditemui.');

    const now = new Date().toISOString();
    const updated: TrainerCV = {
      ...all[idx],
      status: decision,
      coordinatorReviewNote: reviewNote,
      reviewedBy: reviewer.name,
      reviewedAt: now,
      appointmentLetterRef: decision === 'appointed' ? (appointmentLetterRef || all[idx].appointmentLetterRef || `UTeM/FPTT/WBL/JI/${new Date().getFullYear()}/${String(idx + 1).padStart(3, '0')}`) : all[idx].appointmentLetterRef,
      updatedAt: now
    };

    all[idx] = updated;
    inMemoryTrainerCVs = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.TRAINER_CVS, all);
    notifyListeners();

    if (db) {
      try {
        const cleanDoc = sanitizeForFirebase({
          ...updated,
          profileImage: updated.profileImage && updated.profileImage.length > 5000 ? '' : updated.profileImage
        });
        await setDoc(doc(db, 'trainer_cvs', updated.id), cleanDoc, { merge: true });
      } catch (e) {
        console.warn('Firebase sync notice for reviewTrainerCV:', e);
      }
    }

    try {
      await StorageService.createNotification({
        recipient_id: updated.userId,
        recipient_role: updated.userRole,
        title_ms: decision === 'appointed'
          ? 'Tahniah! CV Lantikan Jurulatih Industri Anda Telah Disahkan & Dilantik'
          : 'Semakan Penyelaras: CV Jurulatih Industri Perlu Dikemaskini',
        title_en: decision === 'appointed'
          ? 'Approved: You have been appointed as WBL Industry Trainer'
          : 'Coordinator Review: Industry Trainer CV Requires Update',
        message_ms: decision === 'appointed'
          ? `Penyelaras WBL (${reviewer.name}) telah menyemak CV anda dan meluluskan lantikan sebagai Jurulatih Industri (No. Rujukan: ${updated.appointmentLetterRef}).${reviewNote ? ` Ulasan: ${reviewNote}` : ''}`
          : `Penyelaras WBL (${reviewer.name}) memohon anda mengemaskini CV lantikan Jurulatih Industri.${reviewNote ? ` Catatan: ${reviewNote}` : ''}`,
        message_en: reviewNote || (decision === 'appointed' ? 'Your Industry Trainer appointment has been approved.' : 'Please update your CV details.'),
        sender_name: reviewer.name,
        is_read: false,
        created_at: now
      });
    } catch {}

    return updated;
  },

  deleteTrainerCV: async (cvId: string): Promise<void> => {
    const all = StorageService.getTrainerCVs().filter(c => c.id !== cvId);
    inMemoryTrainerCVs = [...all];
    safeSaveLocalStorage(STORAGE_KEYS.TRAINER_CVS, all);
    notifyListeners();

    if (db) {
      try {
        await deleteDoc(doc(db, 'trainer_cvs', cvId));
      } catch {}
    }
  },

  getFullSystemBackup: () => ({
    users: StorageService.getUsers(),
    companies: StorageService.getCompanies(),
    applications: StorageService.getApplications(),
    logbooks: StorageService.getWeeklyLogbooks(),
    trainerCVs: StorageService.getTrainerCVs(),
    adConfig: StorageService.getAdConfig(),
    timestamp: new Date().toISOString()
  }),

  restoreFullSystem: (data: any) => {
    if (!hasSystemAccess()) throw new Error('Akses Ditolak.');
    safeSaveLocalStorage(STORAGE_KEYS.USERS, data.users || []);
    safeSaveLocalStorage(STORAGE_KEYS.COMPANIES, data.companies || []);
    safeSaveLocalStorage(STORAGE_KEYS.APPLICATIONS, data.applications || []);
    if (data.logbooks) safeSaveLocalStorage(STORAGE_KEYS.LOGBOOKS, data.logbooks || []);
    if (data.trainerCVs) safeSaveLocalStorage(STORAGE_KEYS.TRAINER_CVS, data.trainerCVs || []);
    if (data.adConfig) safeSaveLocalStorage(STORAGE_KEYS.AD_CONFIG, data.adConfig);
    notifyListeners();
  }
};
