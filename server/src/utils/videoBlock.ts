/** Blocking and restoring a student's online class videos, by an admin or the class's principal in charge. */
import prisma from '../lib/prisma.js';

export const setVideoBlock = async (
  student: { id: string; videoBlocked: boolean },
  actor: { id: string; role: string; organizationId: string },
  body: any,
  ip?: string,
) => {
  const blocked = body?.blocked === true;
  const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 300) : '';

  const updated = await prisma.student.update({
    where: { id: student.id },
    data: blocked
      ? { videoBlocked: true, videoBlockReason: reason || null, videoBlockedAt: new Date(), videoBlockedBy: actor.id }
      : { videoBlocked: false, videoBlockReason: null, videoBlockedAt: null, videoBlockedBy: null },
    select: { id: true, videoBlocked: true, videoBlockReason: true, videoBlockedAt: true, videoBlockedBy: true }
  });

  // Faculty are not in the User table, so only their actorId can be recorded
  const isFaculty = actor.role === 'faculty';
  prisma.auditLog.create({
    data: {
      organizationId: actor.organizationId,
      userId: isFaculty ? null : actor.id,
      actorId: actor.id,
      actorType: isFaculty ? 'faculty' : 'user',
      action: blocked ? 'STUDENT_VIDEO_BLOCKED' : 'STUDENT_VIDEO_UNBLOCKED',
      entityType: 'student',
      entityId: student.id,
      oldValue: { videoBlocked: student.videoBlocked },
      newValue: { videoBlocked: blocked, reason: reason || null },
      ipAddress: ip || '0.0.0.0',
    },
  }).catch((e) => console.error('[students] video block audit error', e));

  return { data: updated, message: blocked ? 'Video access blocked' : 'Video access restored' };
};
