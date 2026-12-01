import prisma from '../lib/prisma.js';

/**
 * Delete a student profile and disable its login, which is a separate User row that would otherwise
 * keep working. The login is disabled rather than deleted so linked history stays and enrolling the
 * student again reactivates it. Staff accounts that share the address are left alone.
 */
export const deleteStudentAndDisableLogin = (studentId: string, { withEnrollments = false } = {}) =>
  prisma.$transaction(async (tx) => {
    if (withEnrollments) await tx.enrollment.deleteMany({ where: { studentId } });
    const student = await tx.student.delete({
      where: { id: studentId },
      select: { email: true, organizationId: true },
    });
    await tx.user.updateMany({
      where: {
        email: student.email,
        role: 'student',
        OR: [{ organizationId: student.organizationId }, { organizationId: null }],
      },
      data: { status: 'inactive' },
    });
  });
