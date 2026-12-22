import { Response } from 'express';
import PDFDocument from 'pdfkit';
import type { marksheetData } from './examReport.js';

/** Writes the mark sheet as a PDF. An unpublished one is marked as provisional. */
export const sendMarksheet = (res: Response, data: Awaited<ReturnType<typeof marksheetData>>, provisional: boolean): void => {
  const { exam, student, result } = data;
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const fileName = `marksheet-${(student.enrollmentNo || student.name).replace(/[^\w-]+/g, '_')}.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  doc.pipe(res);

  doc.font('Helvetica-Bold').fontSize(16).text(exam.organization.name, { align: 'center' });
  doc.fontSize(12).text(exam.university.name, { align: 'center' });
  doc.moveDown(0.5).fontSize(13).text(provisional ? 'Mark sheet (provisional, not published)' : 'Mark sheet', { align: 'center' });
  doc.moveDown().font('Helvetica').fontSize(10);
  doc.text(`Name: ${student.name}`);
  doc.text(`Enrollment no: ${student.enrollmentNo || '-'}`);
  doc.text(`Program: ${exam.program.name}${exam.semester ? `, Semester ${exam.semester}` : ''}`);
  doc.text(`Examination: ${exam.title}`);
  doc.moveDown();

  const columns = [{ x: 40, w: 205 }, { x: 250, w: 55 }, { x: 310, w: 55 }, { x: 370, w: 60 }, { x: 435, w: 55 }, { x: 495, w: 60 }];
  const line = (cells: string[], bold = false) => {
    if (doc.y > 760) doc.addPage();
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    let bottom = y;
    cells.forEach((cell, i) => {
      doc.text(cell, columns[i].x, y, { width: columns[i].w, align: i ? 'right' : 'left' });
      bottom = Math.max(bottom, doc.y);
    });
    doc.moveTo(40, bottom + 3).lineTo(555, bottom + 3).strokeColor('#cccccc').stroke();
    doc.x = 40;
    doc.y = bottom + 8;
  };
  line(['Subject', 'Exam', 'Internal', 'Total', 'Out of', 'Result'], true);
  for (const s of result.subjects) {
    line([
      `${s.name} (${s.code})`,
      s.absent ? '-' : String(s.exam),
      s.internal === null ? '-' : String(s.internal),
      String(s.total), String(s.max),
      s.absent ? 'Absent' : s.passed ? 'Pass' : 'Fail',
    ]);
  }
  doc.moveDown().font('Helvetica-Bold').fontSize(11);
  doc.text(`Total: ${result.total} / ${result.max}    Percentage: ${result.percentage}%    Result: ${result.result.toUpperCase()}`, 40);
  if (exam.publishedAt) doc.moveDown().font('Helvetica').fontSize(8).text(`Published on ${exam.publishedAt.toLocaleDateString('en-IN')}`);
  doc.end();
};
