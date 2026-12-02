import React, { useState, useMemo, useEffect } from 'react';
import {
  User,
  Application,
  UserRole,
  WeeklyLogbook,
  PsmCaseStudyWeeklyLog,
  StudentEvaluation,
  CourseLecturerAssignment,
  PersistedFormSignature
} from '../types';
import {
  UsersRound,
  Eye,
  Building2,
  CheckCircle2,
  Search,
  GraduationCap,
  Printer,
  ShieldCheck,
  FileCheck,
  Target,
  RefreshCcw,
  Infinity,
  Clock,
  BookOpen,
  Award,
  MessageSquare,
  BarChart2,
  FileText,
  ChevronRight,
  ClipboardCheck,
  AlertCircle,
  X
} from 'lucide-react';
import { Modal } from '../components/Modal';
import { DocumentViewer } from '../components/DocumentViewer';
import { Language, t } from '../translations';
import { toast } from 'react-hot-toast';
import { StorageService } from '../services/storage';
import { WBL_COURSE_SEQUENCE, UTEM_WEEKLY_ASSESSMENTS, WblCourseSequenceItem } from '../constants/utemWblRubrics';
import { calculateUTeMGrade } from '../constants';
import { normalizeMatric } from '../utils/wblRemindersAndEnrollment';
import {
  generateMultiWeekAssessmentPrint,
  generateSoftSkillsAssessmentPrint,
  generateEvaluationPrint,
  getSoftSkillsRubricPart
} from '../utils/evaluationGenerator';

interface SupervisedStudentsProps {
  currentUser: User;
  users: User[];
  applications: Application[];
  language: Language;
  onUpdateApplication: (app: Application) => Promise<void>;
  onNavigate?: (view: string) => void;
}

interface CourseAssessmentProgress {
  course: WblCourseSequenceItem;
  lecturerName: string;
  lecturerStaffId?: string;
  trainerName: string;
  totalWeeks: number;
  weeklyEvaluatedCount: number;
  weeklyVerifiedCount: number;
  weeklyAvgPercent: number | null;
  weeklyGrade: string | null;
  weeklyEvalsMap: Map<number, StudentEvaluation>;
  softSkillsEval?: StudentEvaluation;
  comprehensiveEval?: StudentEvaluation;
  progressPercent: number;
  overallStatus: 'verified' | 'partial_verified' | 'pending' | 'revision' | 'unassessed';
  latestLecturerComment?: string;
  latestTrainerComment?: string;
  latestVerifiedAt?: string;
  hasTrainerSig: boolean;
  hasLecturerSig: boolean;
  savedWeeklySigs?: PersistedFormSignature;
  savedSoftSkillsSigs?: PersistedFormSignature;
}

interface EnrichedSupervisedStudent extends User {
  activeApp?: Application;
  studentApps: Application[];
  wblUpdatedWeeks: number;
  wblVerifiedWeeks: number;
  wblPercent: number;
  psmUpdatedWeeks: number;
  psmVerifiedWeeks: number;
  psmPercent: number;
  courseProgressList: CourseAssessmentProgress[];
  assessedCoursesCount: number;
  overallCourseProgressPercent: number;
}

export const SupervisedStudents: React.FC<SupervisedStudentsProps> = ({
  currentUser,
  users,
  applications,
  language,
  onUpdateApplication,
  onNavigate
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedApp, setSelectedApp] = useState<Application | null>(null);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [selectedProgressStudentId, setSelectedProgressStudentId] = useState<string | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState(new Date());

  // Live data states from StorageService
  const [weeklyLogbooks, setWeeklyLogbooks] = useState<WeeklyLogbook[]>([]);
  const [psmLogs, setPsmLogs] = useState<PsmCaseStudyWeeklyLog[]>([]);
  const [evaluations, setEvaluations] = useState<StudentEvaluation[]>([]);
  const [courseAssignments, setCourseAssignments] = useState<CourseLecturerAssignment[]>([]);
  const [formSignatures, setFormSignatures] = useState<PersistedFormSignature[]>([]);

  const loadLiveData = () => {
    setWeeklyLogbooks(StorageService.getWeeklyLogbooks());
    setPsmLogs(StorageService.getPsmCaseStudyLogs());
    setEvaluations(StorageService.getEvaluations());
    setCourseAssignments(StorageService.getCourseAssignments());
    setFormSignatures(StorageService.getEvaluationSignatures());
  };

  useEffect(() => {
    loadLiveData();
    const unsub = StorageService.subscribe(loadLiveData);
    return () => unsub();
  }, []);

  const isCoordinator = currentUser.role === UserRole.COORDINATOR;

  // Helper: find assigned lecturer info for a course code
  const getAssignedLecturerInfo = (courseCode: string): { name: string; staffId?: string } => {
    const clean = courseCode.replace(/\(i\)/gi, '').replace(/\s+/g, ' ').trim().toLowerCase();
    const matches = courseAssignments.filter(ca => {
      const caClean = (ca.courseCode || '').replace(/\(i\)/gi, '').replace(/\s+/g, ' ').trim().toLowerCase();
      return ca.courseCode === courseCode || caClean === clean;
    });
    if (matches.length > 0) {
      const sorted = [...matches].sort(
        (a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
      );
      const found = sorted[0];
      const userLec =
        users.find(u => u.id === found.lecturerId) ||
        users.find(
          u => u.name && found.lecturerName && u.name.trim().toLowerCase() === found.lecturerName.trim().toLowerCase()
        );
      return {
        name: userLec?.name || found.lecturerName || 'Pensyarah Kursus FPTT',
        staffId: (userLec as any)?.staff_id || found.lecturerStaffId
      };
    }
    return { name: 'Pensyarah Kursus FPTT' };
  };

  // LOGIK PENYELIAAN + PENGIRAAN LOGBOOK WBL, LOGBOOK PSM & PROGRESS PENILAIAN KURSUS
  const supervisedStudents: EnrichedSupervisedStudent[] = useMemo(() => {
    const supNameNorm = (currentUser.name || '').trim().toLowerCase();

    const filtered = users
      .filter(u => {
        if (u.role !== UserRole.STUDENT) return false;

        // Kriteria 1: Padanan ID (Sangat tepat)
        const isMyStudentById = u.faculty_supervisor_id === currentUser.id;

        // Kriteria 2: Padanan Nama (case-insensitive trimmed)
        const isMyStudentByName =
          Boolean(supNameNorm) && (u.faculty_supervisor_name || '').trim().toLowerCase() === supNameNorm;

        // Kriteria 3: Semakan tambahan pada permohonan aktif
        const studentApps = applications.filter(
          a =>
            (u.matric_no && normalizeMatric(a.student_id) === normalizeMatric(u.matric_no)) ||
            (u.username && a.created_by === u.username)
        );
        const isMyStudentInApps = studentApps.some(
          a =>
            a.faculty_supervisor_id === currentUser.id ||
            (Boolean(supNameNorm) && (a.faculty_supervisor_name || '').trim().toLowerCase() === supNameNorm)
        );

        const isMySupervisedStudent = isMyStudentById || isMyStudentByName || isMyStudentInApps;

        const searchMatch =
          u.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
          (u.matric_no?.toLowerCase() || '').includes(searchTerm.toLowerCase());

        return isMySupervisedStudent && searchMatch;
      })
      .map(student => {
        const normMatric = normalizeMatric(student.matric_no);
        const studentApps = applications.filter(
          a =>
            (normMatric && normalizeMatric(a.student_id) === normMatric) ||
            (student.username && a.created_by === student.username)
        );
        const activeApp =
          studentApps.find(a => a.application_status === 'Diluluskan' && a.student_preferred) ||
          studentApps.find(a => a.application_status === 'Diluluskan') ||
          studentApps.find(a => a.student_preferred) ||
          studentApps.find(a => a.application_status === 'Menunggu') ||
          studentApps[0];

        // 1. Peratusan Update Logbook WBL (20 minggu)
        const studentWblLogs = weeklyLogbooks.filter(
          l =>
            l.studentId === student.id ||
            (Boolean(normMatric) && normalizeMatric(l.studentMatric) === normMatric)
        );
        const wblUpdatedSet = new Set<number>();
        const wblVerifiedSet = new Set<number>();
        studentWblLogs.forEach(log => {
          const wk = Number(log.weekNumber);
          if (!wk || wk < 1 || wk > 20) return;
          const hasEntries = (log.entries || []).some(
            e => Boolean(e.tasks?.trim() || e.learningOutcomes?.trim() || e.remarks?.trim())
          );
          const isUpdated = log.status !== 'draft' || Boolean(log.weeklySummary?.trim()) || hasEntries;
          if (isUpdated) wblUpdatedSet.add(wk);
          if (log.status === 'verified' || Boolean(log.supervisorReviewedAt)) {
            wblVerifiedSet.add(wk);
          }
        });
        const wblUpdatedWeeks = wblUpdatedSet.size;
        const wblVerifiedWeeks = wblVerifiedSet.size;
        const wblPercent = Math.min(100, Math.round((wblUpdatedWeeks / 20) * 100));

        // 2. Peratusan Update Logbook PSM (Kajian Kes) (20 minggu)
        const studentPsmLogs = psmLogs.filter(
          l =>
            l.studentId === student.id ||
            (Boolean(normMatric) && normalizeMatric(l.studentMatric) === normMatric)
        );
        const psmUpdatedSet = new Set<number>();
        const psmVerifiedSet = new Set<number>();
        studentPsmLogs.forEach(log => {
          const wk = Number(log.weekNumber);
          if (!wk || wk < 1 || wk > 20) return;
          const hasContent = Boolean(
            log.caseTitle?.trim() ||
              log.problemStatement?.trim() ||
              log.methodologyActions?.trim() ||
              log.keyFindings?.trim() ||
              log.technopreneurSolution?.trim() ||
              log.studentReflection?.trim()
          );
          const isUpdated = log.status !== 'draft' || hasContent;
          if (isUpdated) psmUpdatedSet.add(wk);
          if (
            log.supervisorStatus === 'verified' ||
            log.status === 'reviewed_by_supervisor' ||
            log.status === 'completed'
          ) {
            psmVerifiedSet.add(wk);
          }
        });
        const psmUpdatedWeeks = psmUpdatedSet.size;
        const psmVerifiedWeeks = psmVerifiedSet.size;
        const psmPercent = Math.min(100, Math.round((psmUpdatedWeeks / 20) * 100));

        // 3. Progress Penilaian Setiap Kursus (WBL_COURSE_SEQUENCE)
        const studentEvals = evaluations.filter(
          e =>
            e.studentId === student.id ||
            (Boolean(normMatric) && normalizeMatric(e.studentMatric) === normMatric)
        );

        const courseProgressList: CourseAssessmentProgress[] = WBL_COURSE_SEQUENCE.map(course => {
          const weekConfigs = UTEM_WEEKLY_ASSESSMENTS[course.courseCode] || [];
          const totalWeeks = weekConfigs.length || (course.courseCode.includes('4084') ? 20 : 5);
          const assignedLec = getAssignedLecturerInfo(course.courseCode);

          const cEvals = studentEvals.filter(e => e.courseCode === course.courseCode);
          const weeklyEvalsMap = new Map<number, StudentEvaluation>();
          let softSkillsEval: StudentEvaluation | undefined;
          let comprehensiveEval: StudentEvaluation | undefined;

          cEvals.forEach(ev => {
            if (ev.evaluationType === 'soft_skills') {
              softSkillsEval = ev;
            } else if (ev.evaluationType === 'weekly' || (ev.weekNumber !== undefined && ev.weekNumber !== null)) {
              if (ev.weekNumber) weeklyEvalsMap.set(ev.weekNumber, ev);
            } else {
              comprehensiveEval = ev;
            }
          });

          const weeklyEvalList = Array.from(weeklyEvalsMap.values());
          const weeklyEvaluatedCount = weekConfigs.length > 0
            ? weekConfigs.filter(wc => Boolean(weeklyEvalsMap.get(wc.week)?.weeklyScores)).length
            : weeklyEvalList.filter(ev => Boolean(ev.weeklyScores)).length;

          const weeklyVerifiedCount = weeklyEvalList.filter(ev => ev.status === 'verified_by_lecturer').length;

          const weeklyAvgPercent =
            weeklyEvaluatedCount > 0
              ? Math.round(
                  weeklyEvalList.reduce((sum, ev) => {
                    if (!ev.weeklyScores) return sum;
                    return sum + (ev.weeklyScores.total / 12) * 100;
                  }, 0) / weeklyEvaluatedCount
                )
              : null;

          const weeklyGrade = weeklyAvgPercent !== null ? calculateUTeMGrade(weeklyAvgPercent).grade : null;

          // Total items = totalWeeks + 1 (Soft Skills)
          const completedUnits = weeklyEvaluatedCount + (softSkillsEval ? 1 : 0);
          const totalUnits = totalWeeks + 1;
          const progressPercent = Math.min(100, Math.round((completedUnits / totalUnits) * 100));

          const allCourseEvals = [...weeklyEvalList, ...(softSkillsEval ? [softSkillsEval] : []), ...(comprehensiveEval ? [comprehensiveEval] : [])];
          const verifiedCount = allCourseEvals.filter(ev => ev.status === 'verified_by_lecturer').length;
          const revisionCount = allCourseEvals.filter(ev => ev.status === 'revision_requested').length;

          let overallStatus: CourseAssessmentProgress['overallStatus'] = 'unassessed';
          if (allCourseEvals.length > 0) {
            if (revisionCount > 0) {
              overallStatus = 'revision';
            } else if (verifiedCount === allCourseEvals.length) {
              overallStatus = 'verified';
            } else if (verifiedCount > 0) {
              overallStatus = 'partial_verified';
            } else {
              overallStatus = 'pending';
            }
          }

          const latestWithLecComment = allCourseEvals.find(ev => Boolean(ev.lecturerComments?.trim()));
          const latestWithTrComment = allCourseEvals.find(ev => Boolean(ev.trainerComments?.trim()));
          const latestVerified = allCourseEvals.find(ev => Boolean(ev.verifiedAt));
          const anyEval = comprehensiveEval || softSkillsEval || weeklyEvalList[0];

          const savedWeeklySigs = formSignatures.length >= 0
            ? StorageService.getFormSignatures({
                studentId: student.id,
                studentMatric: student.matric_no,
                courseCode: course.courseCode,
                scope: 'weekly'
              })
            : undefined;
          const savedSoftSkillsSigs = formSignatures.length >= 0
            ? StorageService.getFormSignatures({
                studentId: student.id,
                studentMatric: student.matric_no,
                courseCode: course.courseCode,
                scope: 'soft_skills'
              })
            : undefined;

          const hasTrainerSig = Boolean(
            savedWeeklySigs?.trainerSignature ||
              savedSoftSkillsSigs?.trainerSignature ||
              allCourseEvals.some(ev => Boolean(ev.trainerSignature))
          );
          const hasLecturerSig = Boolean(
            savedWeeklySigs?.lecturerSignature ||
              savedSoftSkillsSigs?.lecturerSignature ||
              allCourseEvals.some(ev => Boolean(ev.lecturerSignature))
          );

          return {
            course,
            lecturerName: anyEval?.verifiedByLecturerName || assignedLec.name || anyEval?.lecturerName || 'Pensyarah Kursus FPTT',
            lecturerStaffId: assignedLec.staffId,
            trainerName: anyEval?.trainerName || (activeApp as any)?.company_pic_name || 'Jurulatih Industri',
            totalWeeks,
            weeklyEvaluatedCount,
            weeklyVerifiedCount,
            weeklyAvgPercent,
            weeklyGrade,
            weeklyEvalsMap,
            softSkillsEval,
            comprehensiveEval,
            progressPercent,
            overallStatus,
            latestLecturerComment: latestWithLecComment?.lecturerComments,
            latestTrainerComment: latestWithTrComment?.trainerComments,
            latestVerifiedAt: latestVerified?.verifiedAt,
            hasTrainerSig,
            hasLecturerSig,
            savedWeeklySigs,
            savedSoftSkillsSigs
          };
        });

        const assessedCoursesCount = courseProgressList.filter(
          cp => cp.weeklyEvaluatedCount > 0 || Boolean(cp.softSkillsEval) || Boolean(cp.comprehensiveEval)
        ).length;
        const overallCourseProgressPercent =
          courseProgressList.length > 0
            ? Math.round(
                courseProgressList.reduce((acc, cp) => acc + cp.progressPercent, 0) / courseProgressList.length
              )
            : 0;

        return {
          ...student,
          activeApp,
          studentApps,
          wblUpdatedWeeks,
          wblVerifiedWeeks,
          wblPercent,
          psmUpdatedWeeks,
          psmVerifiedWeeks,
          psmPercent,
          courseProgressList,
          assessedCoursesCount,
          overallCourseProgressPercent
        };
      });

    return filtered;
  }, [
    users,
    applications,
    currentUser,
    searchTerm,
    lastRefreshed,
    weeklyLogbooks,
    psmLogs,
    evaluations,
    courseAssignments,
    formSignatures
  ]);

  const selectedProgressStudent = useMemo(() => {
    if (!selectedProgressStudentId) return null;
    return supervisedStudents.find(s => s.id === selectedProgressStudentId) || null;
  }, [supervisedStudents, selectedProgressStudentId]);

  const handleRefresh = () => {
    loadLiveData();
    setLastRefreshed(new Date());
    toast.success(language === 'ms' ? 'Senarai & progress seliaan dikemaskini!' : 'Supervised list & progress updated!');
  };

  const totalSupervised = supervisedStudents.length;

  // LOGIK KUOTA: Min 2 untuk sasaran dicapai. Maks 5 untuk pensyarah biasa.
  const isGoalReached = totalSupervised >= 2;
  const isMaxReached = !isCoordinator && totalSupervised >= 5;

  const handleVerifyBorang = async (app: Application) => {
    try {
      await onUpdateApplication({
        ...app,
        reply_form_verified: true,
        reply_form_verified_by: currentUser.name,
        reply_form_verified_at: new Date().toISOString()
      });
      toast.success(language === 'ms' ? 'Borang disahkan!' : 'Form verified!');
      setIsPdfModalOpen(false);
    } catch (err) {
      toast.error('Gagal mengesahkan borang.');
    }
  };

  const handleOpenCourseInEvaluation = (student: EnrichedSupervisedStudent, courseCode?: string, goWeekly = false) => {
    if (!onNavigate) return;
    if (student.matric_no || student.id) {
      sessionStorage.setItem('selectedWeeklyStudentMatric', student.matric_no || student.id);
      sessionStorage.setItem('selectedEvaluationSearch', student.matric_no || student.name);
    }
    if (courseCode) {
      sessionStorage.setItem('selectedWeeklyCourseCode', courseCode);
      if (!goWeekly) {
        sessionStorage.setItem('selectedEvaluationCourseCode', courseCode);
      }
    }
    setSelectedProgressStudentId(null);
    onNavigate(goWeekly ? 'weeklyAssessment' : 'studentEvaluation');
  };

  const handlePrintStudentMultiWeek = (student: EnrichedSupervisedStudent, cp: CourseAssessmentProgress) => {
    const weekConfigs = UTEM_WEEKLY_ASSESSMENTS[cp.course.courseCode] || [];
    const evalsByWeek: Record<number, StudentEvaluation | undefined> = {};
    cp.weeklyEvalsMap.forEach((ev, wk) => {
      evalsByWeek[wk] = ev;
    });
    const anyWeekly = Array.from(cp.weeklyEvalsMap.values())[0];
    generateMultiWeekAssessmentPrint({
      student: {
        studentId: student.id,
        studentName: student.name,
        studentMatric: student.matric_no || '',
        studentProgram: student.program || student.academic_level || 'Sarjana Muda Teknousahawanan (WBL)',
        companyName: anyWeekly?.companyName || student.activeApp?.company_name || 'Organisasi Latihan Industri'
      },
      course: {
        courseCode: cp.course.courseCode,
        courseName: cp.course.courseName,
        jiWeightPercent: cp.course.jiWeightPercent || 40,
        lecturerName: cp.lecturerName,
        lecturerStaffId: cp.lecturerStaffId
      },
      trainer: {
        trainerName: anyWeekly?.trainerName || cp.trainerName,
        trainerPosition: anyWeekly?.trainerPosition,
        trainerCompany: anyWeekly?.companyName || student.activeApp?.company_name
      },
      weekConfigs,
      evaluationsByWeek: evalsByWeek,
      initialTrainerSignature: cp.savedWeeklySigs?.trainerSignature || anyWeekly?.trainerSignature,
      initialLecturerSignature: cp.savedWeeklySigs?.lecturerSignature || anyWeekly?.lecturerSignature,
      language
    });
  };

  const handlePrintStudentSoftSkills = (student: EnrichedSupervisedStudent, cp: CourseAssessmentProgress) => {
    if (!cp.softSkillsEval) return;
    const evalToPrint: StudentEvaluation = {
      ...cp.softSkillsEval,
      trainerSignature: cp.softSkillsEval.trainerSignature || cp.savedSoftSkillsSigs?.trainerSignature,
      lecturerSignature: cp.softSkillsEval.lecturerSignature || cp.savedSoftSkillsSigs?.lecturerSignature
    };
    generateSoftSkillsAssessmentPrint(evalToPrint, language);
  };

  const getProgressBarColor = (pct: number) => {
    if (pct >= 80) return 'bg-emerald-500';
    if (pct >= 40) return 'bg-blue-500';
    if (pct > 0) return 'bg-amber-500';
    return 'bg-slate-300';
  };

  const getProgressBadgeClass = (pct: number) => {
    if (pct >= 80) return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    if (pct >= 40) return 'bg-blue-100 text-blue-800 border-blue-200';
    if (pct > 0) return 'bg-amber-100 text-amber-800 border-amber-200';
    return 'bg-slate-100 text-slate-600 border-slate-200';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <ShieldCheck className="text-blue-600" />
            {t(language, 'supervisedTitle')}
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            {language === 'ms'
              ? 'Pantau pelajar seliaan, peratusan kemaskini Logbook WBL & PSM (Kajian Kes), serta progress penilaian setiap kursus.'
              : t(language, 'supervisedDesc')}
          </p>
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto">
          <button
            onClick={handleRefresh}
            className="p-2 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 text-slate-500 shadow-sm transition-all active:rotate-180 duration-500"
            title="Refresh Senarai & Progress"
          >
            <RefreshCcw size={18} />
          </button>
          <div className="relative flex-1 md:w-64">
            <Search className="absolute left-3 top-2.5 text-slate-400" size={18} />
            <input
              type="text"
              placeholder={t(language, 'search')}
              className="w-full pl-10 pr-4 py-2 border rounded-lg bg-white shadow-sm outline-none focus:ring-2 focus:ring-blue-500"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* STATUS KUOTA SELIAAN */}
      <div
        className={`p-6 rounded-2xl border transition-all duration-500 flex flex-col md:flex-row items-center justify-between gap-6 shadow-sm ${
          isCoordinator
            ? 'bg-purple-50 border-purple-200'
            : isMaxReached
            ? 'bg-indigo-50 border-indigo-200'
            : isGoalReached
            ? 'bg-green-50 border-green-200'
            : 'bg-orange-50 border-orange-200'
        }`}
      >
        <div className="flex items-center gap-5">
          <div
            className={`p-4 rounded-2xl shadow-sm ${
              isCoordinator
                ? 'bg-purple-600 text-white'
                : isMaxReached
                ? 'bg-indigo-600 text-white'
                : isGoalReached
                ? 'bg-green-600 text-white'
                : 'bg-orange-500 text-white'
            }`}
          >
            {isCoordinator ? <Infinity size={28} /> : <Target size={28} />}
          </div>
          <div>
            <h3
              className={`font-black text-lg ${
                isCoordinator
                  ? 'text-purple-900'
                  : isMaxReached
                  ? 'text-indigo-900'
                  : isGoalReached
                  ? 'text-green-900'
                  : 'text-orange-900'
              }`}
            >
              {isCoordinator
                ? language === 'ms'
                  ? 'Status Seliaan Penyelaras'
                  : 'Coordinator Supervision Status'
                : t(language, 'supervisedQuotaTitle')}
            </h3>
            <p
              className={`text-xs font-bold ${
                isCoordinator
                  ? 'text-purple-700'
                  : isMaxReached
                  ? 'text-indigo-700'
                  : isGoalReached
                  ? 'text-green-700'
                  : 'text-orange-700'
              }`}
            >
              {totalSupervised} {language === 'ms' ? 'Pelajar dipilih' : 'Students selected'} •
              {isCoordinator
                ? language === 'ms'
                  ? ' Tiada had kuota untuk Penyelaras'
                  : ' No quota limit for Coordinator'
                : isMaxReached
                ? language === 'ms'
                  ? ' Kuota maksimum dicapai'
                  : ' Max quota reached'
                : isGoalReached
                ? language === 'ms'
                  ? ' Sasaran minimum dicapai'
                  : ' Min target reached'
                : language === 'ms'
                ? ' Pilih sekurang-kurangnya 2 orang'
                : ' Select at least 2 students'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {!isCoordinator && (
            <div className="text-right hidden sm:block">
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                {language === 'ms' ? 'Progress Seliaan' : 'Supervision Progress'}
              </p>
              <div className="w-48 h-2 bg-slate-200 rounded-full mt-1 overflow-hidden">
                <div
                  className={`h-full transition-all duration-1000 ${isGoalReached ? 'bg-green-500' : 'bg-orange-500'}`}
                  style={{ width: `${Math.min((totalSupervised / 5) * 100, 100)}%` }}
                />
              </div>
            </div>
          )}
          <div
            className={`w-14 h-14 rounded-full border-4 flex items-center justify-center font-black text-lg shadow-inner ${
              isCoordinator
                ? 'bg-white border-purple-200 text-purple-600'
                : isMaxReached
                ? 'bg-white border-indigo-200 text-indigo-600'
                : isGoalReached
                ? 'bg-white border-green-200 text-green-600'
                : 'bg-white border-orange-200 text-orange-600'
            }`}
          >
            {totalSupervised}
            {!isCoordinator && '/5'}
          </div>
        </div>
      </div>

      {/* SENARAI KAD PELAJAR SELIAAN */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {supervisedStudents.length === 0 ? (
          <div className="col-span-full bg-white p-16 rounded-3xl border border-dashed border-slate-300 text-center">
            <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
              <UsersRound size={32} className="text-slate-300" />
            </div>
            <h3 className="text-lg font-bold text-slate-700">
              {language === 'ms' ? 'Tiada Pelajar Seliaan' : 'No Supervised Students'}
            </h3>
            <p className="text-slate-500 text-sm mt-1 max-w-xs mx-auto">
              {language === 'ms'
                ? `Akaun ${currentUser.name} belum dikesan mempunyai pelajar seliaan. Sila ke menu "Senarai Pelajar" untuk memilih pelajar anda.`
                : `Account ${currentUser.name} has no supervised students yet. Please go to "Student List" to select yours.`}
            </p>
            <button
              onClick={handleRefresh}
              className="mt-6 inline-flex items-center gap-2 px-4 py-2 bg-blue-50 text-blue-600 rounded-xl text-xs font-bold hover:bg-blue-100 transition-all"
            >
              <RefreshCcw size={14} /> Cuba Refresh Senarai
            </button>
          </div>
        ) : (
          supervisedStudents.map(student => (
            <div
              key={student.id}
              className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden hover:shadow-md transition-all group flex flex-col"
            >
              {/* Student Header */}
              <div className="p-5 border-b border-slate-100 bg-slate-50/70">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 rounded-2xl bg-blue-100 overflow-hidden flex items-center justify-center text-blue-700 font-bold shrink-0 shadow-sm border border-white">
                      {student.profile_image ? (
                        <img src={student.profile_image} className="w-full h-full object-cover" alt={student.name} />
                      ) : (
                        student.name.charAt(0)
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-bold text-slate-800 leading-tight group-hover:text-blue-700 transition-colors truncate">
                          {student.name}
                        </h3>
                        {(() => {
                          const activeNames = [
                            'nor afizzi aqimi bin norihsan',
                            'nurul izzati binti yusri',
                            'yap yan zi',
                            "ahmad rifa'at bin rosdi rifaa'at",
                            'muhammad arif izzuddin bin mad nasir',
                            'auni haziqah binti haswadi',
                            'irsyad bin ahmad nizam',
                            'joviar khor jian h’ng',
                            "joviar khor jian h'ng",
                            'muhammad nor hafiz ahmad saidi',
                            'muhammad fikri bin hamzah',
                            'intan natasha binti mohd farino',
                            'wong wen hui',
                            'teoh yi xian',
                            'muhammad alif bin md farid',
                            'laila suraya bt adnan',
                            'laila suraya binti adnan',
                            'nur syahirah binti mohd nor radzief',
                            'putri zainab binti dzainuddin',
                            'noor suhaila binti mohamed',
                            'ker guo fuk',
                            'siti nurnazura binti mohd nahar',
                            'danial haikal bin abdul latif'
                          ];
                          const normalizedName = student.name.toLowerCase().trim();
                          const matchedActiveStatic = activeNames.some(activeName => {
                            const cleanActive = activeName.replace(/[^a-z0-9]/g, '');
                            const cleanInput = normalizedName.replace(/[^a-z0-9]/g, '');
                            return (
                              cleanInput === cleanActive ||
                              cleanInput.includes(cleanActive) ||
                              cleanActive.includes(cleanInput)
                            );
                          });
                          const isActive = student.is_active !== undefined ? student.is_active : matchedActiveStatic;
                          return isActive ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200">
                              AKTIF
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-black bg-rose-100 text-rose-800 border border-rose-200">
                              TIDAK AKTIF
                            </span>
                          );
                        })()}
                      </div>
                      <p className="text-[11px] font-bold text-blue-600 uppercase mt-0.5 font-mono">
                        {student.matric_no}
                      </p>
                      <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                        {student.program || student.academic_level || 'Sarjana Muda Teknousahawanan (WBL)'}
                      </p>
                    </div>
                  </div>
                  {student.activeApp?.reply_form_verified && (
                    <div className="text-green-600 shrink-0" title="Borang Jawapan Disahkan">
                      <CheckCircle2 size={18} />
                    </div>
                  )}
                </div>
              </div>

              <div className="p-5 flex-1 space-y-4">
                {/* 1. PERATUSAN UPDATE LOGBOOK WBL & LOGBOOK PSM (KAJIAN KES) */}
                <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                      <BookOpen size={12} className="text-blue-600" />
                      {language === 'ms' ? 'Status Kemaskini Buku Log (20 Minggu)' : 'Logbook Update Status (20 Weeks)'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Logbook WBL */}
                    <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">Logbook WBL</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-black border ${getProgressBadgeClass(
                            student.wblPercent
                          )}`}
                        >
                          {student.wblPercent}%
                        </span>
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-700 ${getProgressBarColor(
                            student.wblPercent
                          )}`}
                          style={{ width: `${student.wblPercent}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-500">
                        <span>
                          <strong>{student.wblUpdatedWeeks}/20</strong> minggu dikemaskini
                        </span>
                        <span className="text-emerald-700 font-semibold">{student.wblVerifiedWeeks} disahkan</span>
                      </div>
                    </div>

                    {/* Logbook PSM (Kajian Kes) */}
                    <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">Logbook PSM (Kajian Kes)</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-black border ${getProgressBadgeClass(
                            student.psmPercent
                          )}`}
                        >
                          {student.psmPercent}%
                        </span>
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-700 ${getProgressBarColor(
                            student.psmPercent
                          )}`}
                          style={{ width: `${student.psmPercent}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-500">
                        <span>
                          <strong>{student.psmUpdatedWeeks}/20</strong> minggu dikemaskini
                        </span>
                        <span className="text-emerald-700 font-semibold">{student.psmVerifiedWeeks} disahkan</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. PROGRESS PENILAIAN SETIAP KURSUS */}
                <div className="bg-indigo-50/40 border border-indigo-200/70 rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black text-indigo-900 uppercase tracking-wider flex items-center gap-1.5">
                      <BarChart2 size={12} className="text-indigo-600" />
                      {language === 'ms' ? 'Progress Penilaian Setiap Kursus' : 'Course Assessment Progress'}
                    </span>
                    <span className="text-[10px] font-bold text-indigo-700">
                      {student.assessedCoursesCount}/{student.courseProgressList.length} kursus dinilai
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {student.courseProgressList.map(cp => {
                      const statusBadge =
                        cp.overallStatus === 'verified'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                          : cp.overallStatus === 'partial_verified'
                          ? 'bg-blue-100 text-blue-800 border-blue-200'
                          : cp.overallStatus === 'pending'
                          ? 'bg-amber-100 text-amber-800 border-amber-200'
                          : cp.overallStatus === 'revision'
                          ? 'bg-rose-100 text-rose-800 border-rose-200'
                          : 'bg-slate-100 text-slate-500 border-slate-200';

                      const statusText =
                        cp.overallStatus === 'verified'
                          ? 'Disahkan'
                          : cp.overallStatus === 'partial_verified'
                          ? 'Sebahagian'
                          : cp.overallStatus === 'pending'
                          ? 'Menunggu'
                          : cp.overallStatus === 'revision'
                          ? 'Semakan'
                          : 'Belum';

                      return (
                        <button
                          key={cp.course.courseCode}
                          type="button"
                          onClick={() => setSelectedProgressStudentId(student.id)}
                          className="text-left bg-white hover:bg-indigo-50/60 border border-slate-200 hover:border-indigo-300 rounded-xl p-2.5 transition-all space-y-1.5"
                          title={`Klik untuk lihat markah terperinci ${cp.course.courseCode}`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-mono text-[11px] font-black text-slate-800">
                              {cp.course.courseCode}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${statusBadge}`}>
                              {statusText}
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${getProgressBarColor(cp.progressPercent)}`}
                              style={{ width: `${cp.progressPercent}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-slate-500">
                            <span>
                              Mgg: <strong>{cp.weeklyEvaluatedCount}/{cp.totalWeeks}</strong>
                              {cp.softSkillsEval ? ' • SS ✓' : ''}
                            </span>
                            <span className="font-bold text-indigo-700">
                              {cp.weeklyAvgPercent !== null
                                ? `${cp.weeklyAvgPercent}% (${cp.weeklyGrade})`
                                : cp.softSkillsEval
                                ? `${cp.softSkillsEval.totalScore}%`
                                : `${cp.progressPercent}%`}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedProgressStudentId(student.id)}
                    className="w-full py-2 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition-all"
                  >
                    <ClipboardCheck size={14} />
                    <span>
                      {language === 'ms'
                        ? 'Lihat Progress & Markah Setiap Kursus (JI & Pensyarah)'
                        : 'View Course Progress & Marks (IC & Lecturer)'}
                    </span>
                    <ChevronRight size={14} />
                  </button>
                </div>

                {/* 3. SYARIKAT PENEMPATAN */}
                <div className="pt-2 border-t border-slate-100">
                  <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1">
                    <Building2 size={11} /> {language === 'ms' ? 'Syarikat Penempatan / Dimohon' : 'Applied Companies'}
                  </div>
                  {student.studentApps && student.studentApps.length > 0 ? (
                    <div className="space-y-2 max-h-[140px] overflow-y-auto pr-1">
                      {student.studentApps.map(app => {
                        const isTicked = app.student_preferred || app.student_has_offer;
                        return (
                          <div
                            key={app.id}
                            className={`p-2.5 rounded-xl border transition-all ${
                              isTicked
                                ? 'bg-emerald-50/70 border-emerald-200'
                                : 'bg-slate-50 border-slate-100 hover:border-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-bold text-slate-800 truncate" title={app.company_name}>
                                {app.company_name}
                                {app.student_preferred && ' ⭐'}
                                {app.student_has_offer && ' ✅'}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase shrink-0 ${
                                  app.application_status === 'Diluluskan'
                                    ? 'bg-green-100 text-green-700'
                                    : app.application_status === 'Ditolak'
                                    ? 'bg-red-100 text-red-700'
                                    : 'bg-yellow-100 text-yellow-700'
                                }`}
                              >
                                {app.application_status}
                              </span>
                            </div>

                            <div className="mt-1.5 flex items-center justify-between gap-1">
                              <div className="text-[10px] text-slate-500">
                                {app.reply_form_image || app.reply_form_uploaded_tick ? (
                                  app.reply_form_verified ? (
                                    <span className="text-green-600 font-bold">Borang Disahkan</span>
                                  ) : (
                                    <span className="text-orange-600 font-medium">Borang Menunggu</span>
                                  )
                                ) : (
                                  <span className="text-slate-400">Borang tiada</span>
                                )}
                              </div>

                              {app.reply_form_image && (
                                <button
                                  onClick={() => {
                                    setSelectedApp(app);
                                    setIsPdfModalOpen(true);
                                  }}
                                  className="flex items-center gap-1 px-2 py-0.5 bg-white border border-blue-200 text-blue-600 rounded-md text-[10px] font-bold hover:bg-blue-600 hover:text-white transition-all shadow-xs"
                                >
                                  <Eye size={10} />
                                  <span>Semak</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-slate-400 text-[11px] italic py-1">
                      <Clock size={12} /> Belum Memohon Penempatan
                    </div>
                  )}
                </div>
              </div>

              {/* Footer Quick Actions */}
              <div className="px-5 py-3 bg-slate-50/70 border-t border-slate-100 flex flex-wrap justify-between items-center gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {onNavigate && (
                    <>
                      <button
                        onClick={() => onNavigate('dailyLogbook')}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-bold transition-all"
                      >
                        <BookOpen size={12} />
                        <span>{language === 'ms' ? 'Logbook WBL' : 'WBL Logbook'}</span>
                      </button>

                      <button
                        onClick={() => onNavigate('psmCaseStudy')}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg text-[11px] font-bold transition-all"
                      >
                        <FileText size={12} />
                        <span>{language === 'ms' ? 'Logbook PSM' : 'PSM Logbook'}</span>
                      </button>

                      <button
                        onClick={() => handleOpenCourseInEvaluation(student, undefined, false)}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[11px] font-bold transition-all"
                      >
                        <Award size={12} />
                        <span>{language === 'ms' ? 'Borang Penilaian' : 'Evaluations'}</span>
                      </button>

                      <button
                        onClick={() => onNavigate('wblMessaging')}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[11px] font-bold transition-all"
                        title="Buka Pusat Permesejan WBL untuk berhubung dengan Jurulatih Industri"
                      >
                        <MessageSquare size={12} />
                        <span>{language === 'ms' ? 'Mesej JI' : 'Chat IC'}</span>
                      </button>
                    </>
                  )}
                </div>
                {student.activeApp?.reply_form_uploaded_at && (
                  <span className="text-[9px] text-slate-400 font-medium">
                    Kemas Kini: {new Date(student.activeApp.reply_form_uploaded_at).toLocaleDateString()}
                  </span>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* MODAL 1: PROGRESS PENILAIAN & MARKAH SETIAP KURSUS PELAJAR SELIAAN */}
      {selectedProgressStudent && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-5xl w-full max-h-[92vh] overflow-hidden flex flex-col shadow-2xl border border-slate-200">
            {/* Header */}
            <div className="p-5 sm:p-6 bg-gradient-to-r from-indigo-900 via-blue-900 to-slate-900 text-white flex justify-between items-start gap-4">
              <div>
                <span className="text-[10px] font-bold bg-white/15 px-2.5 py-0.5 rounded-full uppercase tracking-wider text-blue-200">
                  Progress Buku Log & Penilaian Kursus Pelajar Seliaan
                </span>
                <h3 className="text-xl font-black mt-1">
                  {selectedProgressStudent.name} ({selectedProgressStudent.matric_no})
                </h3>
                <p className="text-xs text-blue-200 mt-0.5">
                  {selectedProgressStudent.activeApp?.company_name || 'Syarikat Penempatan Industri'} •{' '}
                  {selectedProgressStudent.program || selectedProgressStudent.academic_level || 'Sarjana Muda Teknousahawanan (WBL)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedProgressStudentId(null)}
                className="p-2 text-white/80 hover:text-white hover:bg-white/10 rounded-xl transition-all"
              >
                <X size={18} />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 sm:p-6 overflow-y-auto flex-1 bg-slate-50 space-y-5">
              {/* Top 3 KPI Summary Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                      <BookOpen size={14} className="text-blue-600" />
                      Logbook WBL (Harian/Mingguan)
                    </span>
                    <span className="text-lg font-black text-blue-700">{selectedProgressStudent.wblPercent}%</span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${getProgressBarColor(selectedProgressStudent.wblPercent)}`}
                      style={{ width: `${selectedProgressStudent.wblPercent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>{selectedProgressStudent.wblUpdatedWeeks} / 20 minggu dikemaskini</span>
                    <span className="text-emerald-700 font-bold">{selectedProgressStudent.wblVerifiedWeeks} disahkan</span>
                  </div>
                </div>

                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                      <FileText size={14} className="text-teal-600" />
                      Logbook PSM (Kajian Kes)
                    </span>
                    <span className="text-lg font-black text-teal-700">{selectedProgressStudent.psmPercent}%</span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${getProgressBarColor(selectedProgressStudent.psmPercent)}`}
                      style={{ width: `${selectedProgressStudent.psmPercent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>{selectedProgressStudent.psmUpdatedWeeks} / 20 minggu dikemaskini</span>
                    <span className="text-emerald-700 font-bold">{selectedProgressStudent.psmVerifiedWeeks} disahkan</span>
                  </div>
                </div>

                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                      <Award size={14} className="text-indigo-600" />
                      Keseluruhan Penilaian Kursus
                    </span>
                    <span className="text-lg font-black text-indigo-700">
                      {selectedProgressStudent.overallCourseProgressPercent}%
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${getProgressBarColor(
                        selectedProgressStudent.overallCourseProgressPercent
                      )}`}
                      style={{ width: `${selectedProgressStudent.overallCourseProgressPercent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>
                      {selectedProgressStudent.assessedCoursesCount} / {selectedProgressStudent.courseProgressList.length}{' '}
                      kursus ada markah
                    </span>
                    <span className="font-semibold text-indigo-700">6 Kursus WBL</span>
                  </div>
                </div>
              </div>

              {/* Per-Course Detailed Breakdown */}
              <div className="space-y-4">
                <h4 className="text-sm font-black text-slate-800 flex items-center gap-2">
                  <GraduationCap size={18} className="text-indigo-600" />
                  <span>Pecahan Progress & Markah Setiap Kursus (Jurulatih Industri & Pensyarah Kursus)</span>
                </h4>

                {selectedProgressStudent.courseProgressList.map(cp => {
                  const ssSpec = getSoftSkillsRubricPart(cp.course.courseCode);
                  const weekEntries = Array.from(cp.weeklyEvalsMap.entries()).sort((a, b) => a[0] - b[0]);

                  return (
                    <div
                      key={cp.course.courseCode}
                      className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden"
                    >
                      {/* Course Header Row */}
                      <div className="p-4 bg-slate-50/80 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-black px-2.5 py-0.5 bg-indigo-100 text-indigo-900 rounded-lg">
                              {cp.course.courseCode}
                            </span>
                            <span className="text-xs font-bold text-slate-800">{cp.course.courseName}</span>
                            <span className="text-[10px] font-bold text-slate-500 bg-white px-2 py-0.5 rounded-md border border-slate-200">
                              {cp.course.startDate} – {cp.course.endDate}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                            <span>
                              <strong>Pensyarah Kursus:</strong> {cp.lecturerName}
                            </span>
                            <span>
                              <strong>Jurulatih Industri:</strong> {cp.trainerName}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-slate-400 uppercase">Kemajuan Kursus</div>
                            <div className="text-sm font-black text-indigo-800">{cp.progressPercent}%</div>
                          </div>
                          <div className="w-20 h-2 bg-slate-200 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${getProgressBarColor(cp.progressPercent)}`}
                              style={{ width: `${cp.progressPercent}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      {/* 3 Score Tiles */}
                      <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                        {/* Tile 1: Penilaian Mingguan JI */}
                        <div className="p-3.5 bg-blue-50/40 rounded-xl border border-blue-200/80 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-blue-950">Penilaian Mingguan (JI)</span>
                            <span className="text-[11px] font-black text-blue-700">
                              {cp.weeklyEvaluatedCount}/{cp.totalWeeks} Minggu
                            </span>
                          </div>
                          {cp.weeklyAvgPercent !== null ? (
                            <div>
                              <div className="text-lg font-black text-blue-900">
                                {cp.weeklyAvgPercent}%{' '}
                                <span className="text-xs px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 font-black">
                                  Gred {cp.weeklyGrade}
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1 mt-2">
                                {weekEntries.map(([wk, ev]) => (
                                  <span
                                    key={wk}
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                      ev.status === 'verified_by_lecturer'
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        : 'bg-white text-slate-700 border-slate-200'
                                    }`}
                                    title={`Minggu ${wk}: ${ev.weeklyScores?.total ?? 0}/12 (${ev.totalScore}%)`}
                                  >
                                    M{wk}: {ev.weeklyScores?.total ?? '-'}/12
                                  </span>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-400 italic">Belum dinilai oleh Jurulatih Industri.</p>
                          )}
                        </div>

                        {/* Tile 2: Penilaian Soft Skills JI */}
                        <div className="p-3.5 bg-teal-50/40 rounded-xl border border-teal-200/80 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-teal-950">Soft Skills ({ssSpec.part?.partCode || 'JI'})</span>
                            {cp.softSkillsEval ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-100 text-teal-800">
                                Dinilai
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">
                                Belum
                              </span>
                            )}
                          </div>
                          {cp.softSkillsEval ? (
                            <div className="space-y-1">
                              <div className="text-lg font-black text-teal-900">
                                {cp.softSkillsEval.totalScore}%{' '}
                                <span className="text-xs px-2 py-0.5 rounded-md bg-teal-100 text-teal-800 font-black">
                                  Gred {cp.softSkillsEval.grade}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-600">
                                Skor Mentah:{' '}
                                <strong>
                                  {cp.softSkillsEval.softSkillsSubtotal}/{cp.softSkillsEval.softSkillsMaxMarks || 24}
                                </strong>
                              </div>
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-400 italic">Penilaian Soft Skills belum diisi.</p>
                          )}
                          {cp.comprehensiveEval && (
                            <div className="pt-1.5 border-t border-teal-100 text-[11px] text-indigo-800 font-semibold">
                              Penilaian Menyeluruh: {cp.comprehensiveEval.totalScore}/100 (Gred {cp.comprehensiveEval.grade})
                            </div>
                          )}
                        </div>

                        {/* Tile 3: Pengesahan & Ulasan Pensyarah Kursus */}
                        <div className="p-3.5 bg-emerald-50/40 rounded-xl border border-emerald-200/80 space-y-2">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-emerald-950">Pensyarah Kursus</span>
                            <span
                              className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                                cp.overallStatus === 'verified'
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                  : cp.overallStatus === 'partial_verified'
                                  ? 'bg-blue-100 text-blue-800 border-blue-300'
                                  : cp.overallStatus === 'pending'
                                  ? 'bg-amber-100 text-amber-800 border-amber-300'
                                  : cp.overallStatus === 'revision'
                                  ? 'bg-rose-100 text-rose-800 border-rose-300'
                                  : 'bg-slate-100 text-slate-500 border-slate-200'
                              }`}
                            >
                              {cp.overallStatus === 'verified'
                                ? 'Disahkan'
                                : cp.overallStatus === 'partial_verified'
                                ? `${cp.weeklyVerifiedCount}/${cp.weeklyEvaluatedCount} Disahkan`
                                : cp.overallStatus === 'pending'
                                ? 'Menunggu Sah'
                                : cp.overallStatus === 'revision'
                                ? 'Semakan Semula'
                                : 'Belum Dinilai'}
                            </span>
                          </div>

                          <div className="text-[11px] text-slate-700 font-semibold">{cp.lecturerName}</div>

                          {cp.latestLecturerComment ? (
                            <div className="text-[11px] text-slate-600 italic bg-white p-2 rounded-lg border border-emerald-100 line-clamp-2">
                              "{cp.latestLecturerComment}"
                            </div>
                          ) : (
                            <div className="text-[11px] text-slate-400 italic">
                              {cp.overallStatus === 'unassessed'
                                ? 'Menunggu penilaian daripada Jurulatih Industri.'
                                : 'Tiada ulasan bertulis daripada Pensyarah Kursus.'}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {cp.hasTrainerSig && (
                              <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                                ✓ Sign JI
                              </span>
                            )}
                            {cp.hasLecturerSig && (
                              <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                ✓ Sign Pensyarah
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Course Action Footer */}
                      <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                        {cp.latestTrainerComment ? (
                          <div className="text-[11px] text-slate-500 truncate max-w-md" title={cp.latestTrainerComment}>
                            <strong className="text-slate-700">Ulasan JI:</strong> "{cp.latestTrainerComment}"
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {cp.latestVerifiedAt
                              ? `Disahkan: ${new Date(cp.latestVerifiedAt).toLocaleDateString('ms-MY')}`
                              : 'Klik untuk menyemak borang penilaian penuh'}
                          </span>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5">
                          {onNavigate && (
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenCourseInEvaluation(selectedProgressStudent, cp.course.courseCode, true)
                              }
                              className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all"
                            >
                              <Eye size={12} />
                              <span>Semak Borang & Markah</span>
                            </button>
                          )}

                          {cp.weeklyEvaluatedCount > 0 && (
                            <button
                              type="button"
                              onClick={() => handlePrintStudentMultiWeek(selectedProgressStudent, cp)}
                              className="px-3 py-1.5 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all"
                            >
                              <Printer size={12} />
                              <span>PDF Mingguan</span>
                            </button>
                          )}

                          {cp.softSkillsEval && (
                            <button
                              type="button"
                              onClick={() => handlePrintStudentSoftSkills(selectedProgressStudent, cp)}
                              className="px-3 py-1.5 bg-white hover:bg-teal-50 text-teal-700 border border-teal-200 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all"
                            >
                              <Printer size={12} />
                              <span>PDF Soft Skills</span>
                            </button>
                          )}

                          {cp.comprehensiveEval && (
                            <button
                              type="button"
                              onClick={() => generateEvaluationPrint(cp.comprehensiveEval!, language)}
                              className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all"
                            >
                              <Printer size={12} />
                              <span>PDF Menyeluruh</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 bg-white border-t border-slate-200 flex flex-wrap justify-between items-center gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {onNavigate && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedProgressStudentId(null);
                        onNavigate('dailyLogbook');
                      }}
                      className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold flex items-center gap-1.5"
                    >
                      <BookOpen size={14} />
                      <span>Semak Logbook WBL</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedProgressStudentId(null);
                        onNavigate('psmCaseStudy');
                      }}
                      className="px-3.5 py-2 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-xl text-xs font-bold flex items-center gap-1.5"
                    >
                      <FileText size={14} />
                      <span>Semak Logbook PSM</span>
                    </button>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedProgressStudentId(null)}
                className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold"
              >
                {language === 'ms' ? 'Tutup' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: SEMAKAN DOKUMEN BORANG JAWAPAN */}
      <Modal isOpen={isPdfModalOpen} onClose={() => setIsPdfModalOpen(false)} title="Semakan Dokumen Pelajar Seliaan">
        <div className="space-y-6">
          <div className="bg-blue-50 p-4 rounded-xl border border-blue-100">
            <h4 className="font-bold text-blue-900 text-sm leading-tight">{selectedApp?.student_name}</h4>
            <p className="text-xs text-blue-600 mt-1 uppercase font-bold">{selectedApp?.company_name}</p>
          </div>

          <DocumentViewer
            fileUrl={selectedApp?.reply_form_image}
            docTitle="Borang Jawapan Industri"
            studentName={selectedApp?.student_name}
            matricNo={selectedApp?.student_id}
            downloadFileName={`Borang_Jawapan_${selectedApp?.student_id || 'Pelajar'}`}
          />

          <div className="flex flex-col gap-3">
            <div className="flex gap-3">
              <button
                onClick={() => setIsPdfModalOpen(false)}
                className="w-full py-3 bg-slate-100 text-slate-700 rounded-xl font-bold hover:bg-slate-200 text-xs"
              >
                {t(language, 'cancel')}
              </button>
            </div>

            {selectedApp?.reply_form_image && !selectedApp.reply_form_verified && (
              <button
                onClick={() => selectedApp && handleVerifyBorang(selectedApp)}
                className="w-full py-3 bg-green-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-green-700 shadow-lg shadow-green-100 transition-all active:scale-[0.98] text-xs"
              >
                <FileCheck size={18} />
                Sahkan Borang Jawapan
              </button>
            )}
          </div>

          {selectedApp?.reply_form_verified && (
            <div className="p-3 bg-green-50 border border-green-100 rounded-lg flex items-center gap-3">
              <CheckCircle2 size={20} className="text-green-600" />
              <div>
                <p className="text-[11px] font-bold text-green-800 uppercase">Dokumen Telah Disahkan</p>
                <p className="text-[10px] text-green-600 italic">
                  Disahkan oleh: {selectedApp.reply_form_verified_by}
                </p>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
};
