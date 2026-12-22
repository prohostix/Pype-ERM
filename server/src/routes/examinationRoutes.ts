import express from 'express';
import * as exams from '../controllers/examinationController.js';
import { protect } from '../middleware/auth.js';
import { pageAction } from '../access/pageGuard.js';
import type { Action } from '../access/catalog.js';

const router = express.Router();

router.use(protect);

// Questions carry the answers, so only Operations and administrators reach these unless given the page
const may = (action: Action) => pageAction('examinations', action, ['superadmin', 'org_admin', 'ops_admin', 'ops_sub_admin']);

router.get('/options', may('view'), exams.getExamOptions);

router.route('/subjects').get(may('view'), exams.getSubjects).post(may('create'), exams.createSubject);
router.route('/subjects/:id').put(may('edit'), exams.updateSubject).delete(may('delete'), exams.deleteSubject);

router.route('/').get(may('view'), exams.getExams).post(may('create'), exams.createExam);
router.route('/:id').get(may('view'), exams.getExam).put(may('edit'), exams.updateExam).delete(may('delete'), exams.deleteExam);
router.patch('/:id/status', may('edit'), exams.setExamStatus);

router.post('/:id/papers', may('edit'), exams.createPaper);
router.route('/:id/papers/:paperId').put(may('edit'), exams.updatePaper).delete(may('delete'), exams.deletePaper);

router.route('/:id/papers/:paperId/questions').get(may('view'), exams.getQuestions).post(may('edit'), exams.createQuestions);
router.route('/:id/papers/:paperId/questions/:questionId').put(may('edit'), exams.updateQuestion).delete(may('delete'), exams.deleteQuestion);

router.get('/:id/marks', may('view'), exams.getMarkList);
router.put('/:id/marks', may('edit'), exams.correctMarks);
router.get('/:id/marks/export', may('view'), exams.exportMarkList);
router.get('/:id/marks/history', may('view'), exams.markHistory);
router.patch('/:id/publish', may('edit'), exams.setPublished);
router.get('/:id/candidates/:candidateId/marksheet', may('view'), exams.getMarksheet);

router.route('/:id/candidates').get(may('view'), exams.getCandidates).post(may('edit'), exams.addCandidates);
router.get('/:id/candidates/search', may('edit'), exams.findStudentsToAdd);
router.patch('/:id/candidates/:candidateId', may('edit'), exams.setCandidateRemoved);

export default router;
