/** Who may do what with a complaint. Pure, so it can be tested without a database. */

/** Partners, students and teachers are not staff and have no complaints screen. */
const NON_STAFF = ['superadmin', 'student', 'center_student', 'faculty', 'center_admin', 'study_abroad_admin', 'university_admin', 'teacher', 'center_teacher'];
export const isStaff = (role: string): boolean => !NON_STAFF.includes(role);

export type ComplaintAction = 'start' | 'priority' | 'comment' | 'escalate' | 'send_back' | 'resolve' | 'close';

export interface ComplaintState {
  employeeId: string;
  status: string;
  escalatedToId: string | null;
  /** Sent straight to management: HR neither sees nor handles it. */
  confidential: boolean;
}

/** `isHr` means the caller handles the HR queue this complaint belongs to. */
export const allowedActions = (complaint: ComplaintState, userId: string, isHr: boolean): ComplaintAction[] => {
  // Nobody handles their own complaint
  if (complaint.employeeId === userId) return [];
  if (complaint.status === 'resolved' || complaint.status === 'closed') return [];

  if (complaint.escalatedToId === userId) {
    return ['comment', 'escalate', ...(complaint.confidential ? [] : ['send_back' as const]), 'resolve', 'close'];
  }
  if (!isHr || complaint.confidential) return [];
  // While someone senior holds it, HR can follow up or move it, but not decide it
  if (complaint.escalatedToId) return ['comment', 'priority', 'escalate'];
  return [...(complaint.status === 'open' ? ['start' as const] : []), 'comment', 'priority', 'escalate', 'resolve', 'close'];
};
