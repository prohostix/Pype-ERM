import multer from 'multer';
import path from 'path';
import { Request, Response, NextFunction } from 'express';

const MAX_FILES = 5;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024; // mail providers reject large messages
const ALLOWED = ['.pdf', '.jpg', '.jpeg', '.png', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.csv', '.txt'];

// Held in memory only while the campaign is sending; nothing is stored
const parse = multer({
  storage: multer.memoryStorage(),
  limits: { files: MAX_FILES, fileSize: MAX_TOTAL_BYTES, fieldSize: 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED.includes(path.extname(file.originalname).toLowerCase())) cb(null, true);
    else cb(new Error('Only PDF, image, Office, CSV and text files can be attached'));
  }
}).array('attachments', MAX_FILES);

export const emailAttachments = (req: Request, res: Response, next: NextFunction) => {
  parse(req, res, (error: any) => {
    const total = ((req.files as Express.Multer.File[]) || []).reduce((sum, f) => sum + f.size, 0);
    let message = '';
    if (error?.code === 'LIMIT_FILE_SIZE' || total > MAX_TOTAL_BYTES) message = 'Attachments can be 5 MB in total at most';
    else if (error?.code === 'LIMIT_FILE_COUNT' || error?.code === 'LIMIT_UNEXPECTED_FILE') message = `Attach at most ${MAX_FILES} files`;
    else if (error) message = error.message;
    if (message) {
      res.status(400).json({ success: false, message });
      return;
    }
    next();
  });
};
