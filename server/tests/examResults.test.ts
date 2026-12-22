import { test } from 'node:test';
import assert from 'node:assert/strict';
import { internalFromRecords, studentResult, subjectResult } from '../src/utils/examResults.js';

const maths = { id: 'p1', maxMarks: 80, passMarks: 32, internalMaxMarks: 20, subject: { name: 'Maths', code: 'M1' } };
const english = { id: 'p2', maxMarks: 100, passMarks: 40, internalMaxMarks: 0, subject: { name: 'English', code: 'E1' } };
const record = (subject: string, marks: number, maxMarks: number, day: number) => ({ subject, marks, maxMarks, updatedAt: new Date(2027, 0, day) });
const attempt = (score: number) => ({ score, warnings: 0, submitReason: 'student' });

test('internal marks are matched by name or code, newest first, and scaled', () => {
  assert.equal(internalFromRecords(maths, [record(' maths ', 40, 50, 1), record('m1', 45, 50, 2), record('English', 50, 50, 3)]), 18);
  assert.equal(internalFromRecords(maths, [record('English', 10, 10, 1)]), null);
});

test('the pass mark applies to the exam marks alone', () => {
  const result = subjectResult(maths, { attempt: attempt(31), change: { examMarks: null, internalMarks: 20 } });
  assert.equal(result.total, 51);
  assert.equal(result.passed, false);
});

test('a staff change replaces the automatic mark', () => {
  const result = subjectResult(maths, { attempt: attempt(31), change: { examMarks: 40, internalMarks: null } });
  assert.equal(result.exam, 40);
  assert.equal(result.passed, true);
  assert.equal(result.internalMissing, true);
});

test('overall result: absent only when every paper was missed', () => {
  assert.equal(studentResult([maths, english], () => ({})).result, 'absent');
  const one = studentResult([maths, english], (id) => (id === 'p2' ? { attempt: attempt(90) } : {}));
  assert.equal(one.result, 'fail');
  const both = studentResult([maths, english], (id) => ({ attempt: attempt(id === 'p1' ? 60 : 90), change: id === 'p1' ? { examMarks: null, internalMarks: 20 } : undefined }));
  assert.deepEqual([both.result, both.total, both.max, both.percentage], ['pass', 170, 200, 85]);
});
