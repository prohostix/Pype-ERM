import express from 'express';
import { getStudentMeetings } from '../controllers/classMeetingController.js';
import {
  getStudentProfile,
  getStudentNotifications,
  getStudentMaterials,
  getStudentClasses,
  getStudentTrialVideos,
  getLessonDoubts,
  createLessonDoubt,
  replyToLessonDoubt,
  getLessonNotes,
  createLessonNote,
  updateLessonNote,
  deleteLessonNote,
  registerClassAttendance,
  getStudentFees,
  getStudentInvoices,
  rateSession,
  videoHeartbeat,
  recordVideoView,
  getLessonAssessmentForStudent,
  submitLessonAssessment,
  getPortalConfig,
  getStudentBanners
} from '../controllers/studentPortalController.js';
import { protect, authorize } from '../middleware/auth.js';
import rateLimit from 'express-rate-limit';
import { getMyExams, startExam, saveAnswer, recordExamEvent, submitExam, getMyResults, getMyMarksheet } from '../controllers/studentExamController.js';

const router = express.Router();

router.use(protect);
router.use(authorize('student', 'center_student', 'org_admin', 'superadmin'));

// Per student, in place of the shared per-IP limit
const examLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 1500, keyGenerator: (req: any) => String(req.user.id) });
router.get('/exams', examLimiter, getMyExams);
router.get('/results', examLimiter, getMyResults);
router.get('/results/:examId/marksheet', examLimiter, getMyMarksheet);
router.post('/exams/:paperId/start', examLimiter, startExam);
router.put('/exams/:paperId/answers', examLimiter, saveAnswer);
router.post('/exams/:paperId/events', examLimiter, recordExamEvent);
router.post('/exams/:paperId/submit', examLimiter, submitExam);

router.get('/profile', getStudentProfile);
router.get('/config', getPortalConfig);
router.get('/banners', getStudentBanners);
router.get('/notifications', getStudentNotifications);
router.get('/materials', getStudentMaterials);
router.get('/classes', getStudentClasses);
router.get('/meetings', getStudentMeetings);
router.get('/trial-videos', getStudentTrialVideos);
router.get('/lessons/:lessonId/doubts', getLessonDoubts);
router.post('/lessons/:lessonId/doubts', createLessonDoubt);
router.post('/doubts/:doubtId/replies', replyToLessonDoubt);
router.get('/lessons/:lessonId/notes', getLessonNotes);
router.post('/lessons/:lessonId/notes', createLessonNote);
router.put('/notes/:noteId', updateLessonNote);
router.delete('/notes/:noteId', deleteLessonNote);
router.post('/classes/:classId/attendance', registerClassAttendance);
router.post('/sessions/:sessionId/rate', rateSession);
router.post('/video-heartbeat', videoHeartbeat);
router.post('/video-view', recordVideoView);
router.get('/fees', getStudentFees);
router.get('/invoices', getStudentInvoices);
// Refer Admission disabled
router.post('/refer', (_req, res) => res.status(403).json({ message: 'Refer Admission is currently disabled.' }));

router.get('/lessons/:lessonId/assessment', getLessonAssessmentForStudent);
router.post('/lessons/:lessonId/assessment', submitLessonAssessment);

export default router;
