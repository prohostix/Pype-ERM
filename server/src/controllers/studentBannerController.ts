import { Request, Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const getBanners = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = (req as any).user.organizationId;
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
  const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 10));
  const where = { organizationId };

  const [data, total] = await Promise.all([
    prisma.studentBanner.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
      select: { id: true, title: true, imageUrl: true, linkUrl: true, academicCenterIds: true, startDate: true, endDate: true, isActive: true }
    }),
    prisma.studentBanner.count({ where })
  ]);

  res.json({ success: true, data, total });
});

export const createBanner = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = (req as any).user.organizationId;
  const file = (req as any).file;
  const title = String(req.body.title || '').trim().slice(0, 120);
  const linkUrl = String(req.body.linkUrl || '').trim();
  const startDate = String(req.body.startDate || '');
  const endDate = String(req.body.endDate || '');
  const fail = (message: string) => res.status(400).json({ success: false, message });

  if (!organizationId) return fail('Organization ID is required');
  if (!file?.location) return fail('Please choose a banner image');
  if (!title) return fail('Title is required');
  if (linkUrl && !/^https?:\/\//i.test(linkUrl)) return fail('The link must start with http:// or https://');
  if ((startDate && !DATE.test(startDate)) || (endDate && !DATE.test(endDate))) return fail('Invalid date');
  if (startDate && endDate && endDate < startDate) return fail('End date cannot be before start date');

  const requested = String(req.body.academicCenterId || '');
  if (requested && !(await prisma.academicCenter.findFirst({ where: { id: requested, organizationId }, select: { id: true } }))) {
    return fail('Academic center not found');
  }

  const banner = await prisma.studentBanner.create({
    data: {
      organizationId,
      title,
      imageUrl: file.location,
      linkUrl: linkUrl || null,
      academicCenterIds: requested ? [requested] : [],
      startDate: startDate || null,
      endDate: endDate || null
    }
  });
  res.status(201).json({ success: true, data: banner });
});

export const setBannerActive = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = (req as any).user.organizationId;
  const { count } = await prisma.studentBanner.updateMany({
    where: { id: req.params.id, organizationId },
    data: { isActive: req.body.isActive === true }
  });
  if (!count) return res.status(404).json({ success: false, message: 'Banner not found' });
  res.json({ success: true });
});

export const deleteBanner = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = (req as any).user.organizationId;
  const { count } = await prisma.studentBanner.deleteMany({ where: { id: req.params.id, organizationId } });
  if (!count) return res.status(404).json({ success: false, message: 'Banner not found' });
  res.json({ success: true });
});
