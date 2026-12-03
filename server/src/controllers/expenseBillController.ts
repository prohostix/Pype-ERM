import { Response } from 'express';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import type { PageRequest } from '../access/pageGuard.js';
import { can } from '../access/resolve.js';
import { billKeyOf } from '../utils/expenseCategories.js';

const s3 = new S3Client({
  region: process.env.AWS_REGION || 'us-east-1',
  credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID || '', secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '' },
});

/** Answer to the bill upload; the file itself was stored by the upload middleware. */
export const uploadBill = (req: PageRequest, res: Response): void => {
  const file = req.file as (Express.Multer.File & { key?: string }) | undefined;
  if (!file?.key) {
    res.status(400).json({ success: false, message: 'No file uploaded' });
    return;
  }
  res.status(201).json({ success: true, url: file.key, name: file.originalname, size: file.size });
};

/** Streams one bill of a claim. Only the person who filed it, or someone who can approve or edit expenses, may open it. */
export const getExpenseBill = asyncHandler(async (req: PageRequest, res: Response) => {
  const claim = await prisma.expenseClaim.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    select: { employeeId: true, receipts: true },
  });
  const index = Number(req.params.index);
  const key = claim && Array.isArray(claim.receipts) ? billKeyOf(claim.receipts[index]) : null;
  if (!claim || !key) {
    res.status(404).json({ success: false, message: 'Bill not found' });
    return;
  }
  const allowed = claim.employeeId === req.user.id || can(req.access!, 'expenses', 'approve') || can(req.access!, 'expenses', 'edit');
  if (!allowed) {
    res.status(403).json({ success: false, message: 'You cannot open this bill' });
    return;
  }
  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: process.env.AWS_S3_BUCKET_NAME || 'my-bucket', Key: key }));
    if (!object.Body) throw new Error('empty');
    res.setHeader('Content-Type', object.ContentType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${key}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    (object.Body as NodeJS.ReadableStream).pipe(res);
  } catch {
    res.status(404).json({ success: false, message: 'The bill file could not be found' });
  }
});
