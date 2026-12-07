/** Partners, students and teachers are not staff. The server enforces the same list. */
const NON_STAFF = ['superadmin', 'student', 'center_student', 'faculty', 'center_admin', 'study_abroad_admin', 'university_admin', 'teacher', 'center_teacher'];

export const canRaiseComplaints = (role?: string): boolean => Boolean(role) && !NON_STAFF.includes(role as string);

/** Menu entries that open the complaints screen (Sales calls it Support Requests). */
export const COMPLAINT_TABS = ['complaints', 'support_requests'];
