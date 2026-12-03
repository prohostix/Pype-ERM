import { NextFunction, RequestHandler, Response } from 'express';
import prisma from '../lib/prisma.js';

/**
 * A person the organization appointed as a Collection Agent may work the Collections page whatever
 * their role. For them the role is added to the route's own list of roles, so everything else still
 * applies: an Org Admin's setting for this person (such as a block), and any branch limit.
 */
export const forOverseers = (guard: (legacyRoles: string[]) => RequestHandler, legacyRoles: string[]): RequestHandler =>
  async (req: any, res: Response, next: NextFunction): Promise<void> => {
    try {
      const overseer = await prisma.collectionOverseer.findFirst({
        where: { userId: req.user.id, organizationId: req.user.organizationId },
        select: { id: true },
      });
      await guard(overseer ? [...new Set([...legacyRoles, req.user.role])] : legacyRoles)(req, res, next);
    } catch (error) {
      next(error);
    }
  };
