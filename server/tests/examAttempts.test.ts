import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeAnswers, paperEndsAt, paperWindow } from '../src/utils/examAttempts.js';

const paper = { startsAt: new Date('2027-05-01T10:00:00Z'), durationMinutes: 60 };

test('a paper is open from its start time until the duration is over', () => {
  assert.equal(paperEndsAt(paper).toISOString(), '2027-05-01T11:00:00.000Z');
  assert.equal(paperWindow(paper, new Date('2027-05-01T09:59:59Z')), 'upcoming');
  assert.equal(paperWindow(paper, new Date('2027-05-01T10:00:00Z')), 'open');
  assert.equal(paperWindow(paper, new Date('2027-05-01T10:59:59Z')), 'open');
  assert.equal(paperWindow(paper, new Date('2027-05-01T11:00:00Z')), 'closed');
});

test('only correct answers earn their marks', () => {
  const questions = [{ id: 'a', correctIndex: 0, marks: 2 }, { id: 'b', correctIndex: 1, marks: 3 }, { id: 'c', correctIndex: 2, marks: 5 }];
  assert.equal(gradeAnswers(questions, { a: 0, b: 0 }), 2);
  assert.equal(gradeAnswers(questions, { a: 0, b: 1, c: 2 }), 10);
  assert.equal(gradeAnswers(questions, {}), 0);
});
