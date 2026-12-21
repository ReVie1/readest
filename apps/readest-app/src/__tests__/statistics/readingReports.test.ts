import { describe, expect, it } from 'vitest';
import {
  buildReport,
  dateBounds,
  distribution,
  rankBooks,
  reportPeriod,
  reportCsv,
  trends,
} from '@/services/statistics/readingReports';
import type { Book } from '@/types/book';

const rows = [
  { md5: 'a', title: 'A', authors: 'Sam', seconds: 120, pages: 1, lastRead: 1000 },
  { md5: 'b', title: 'B', authors: 'Sam', seconds: 60, pages: 2, lastRead: 1001 },
  { md5: 'c', title: 'C', authors: 'Kim', seconds: 90, pages: 3, lastRead: 1002 },
];
const period = { from: '2024-02-01', to: '2024-02-29' };
const library = new Map(
  ['a', 'b', 'c'].map((hash, i) => [
    hash,
    {
      hash,
      author: rows[i]!.authors,
      tags: ['One', 'Two', 'One'],
      readingStatus: i === 0 ? 'reading' : 'finished',
      readingStatusUpdatedAt: new Date(2024, 1, i + 1).getTime(),
    } as Book,
  ]),
);
const report = buildReport(rows, library, period);

describe('Reading Reports', () => {
  it('ranks the cover picks by time even when the most recent book was read briefly', () => {
    const recentFirst = buildReport([rows[1]!, rows[2]!, rows[0]!], library, period);
    expect(recentFirst.books.map((b) => b.md5)).toEqual(['a', 'c', 'b']);
  });

  it('uses local midnights, including the last day of a leap month', () => {
    expect(reportPeriod('month', new Date(2024, 1, 14), new Date(2024, 2, 5))).toEqual(period);
    expect(dateBounds(period)).toEqual({
      start: +new Date(2024, 1, 1) / 1000,
      end: +new Date(2024, 2, 1) / 1000,
    });
    expect(reportPeriod('week', new Date(2024, 2, 5), new Date(2024, 2, 5))).toEqual({
      from: '2024-03-03',
      to: '2024-03-05',
    });
  });
  it('keeps unfinished books last in both directions and counts only recorded finishes', () => {
    expect(rankBooks(report.books, 'finished', 'asc').map((b) => b.md5)).toEqual(['b', 'c', 'a']);
    expect(rankBooks(report.books, 'finished', 'desc').map((b) => b.md5)).toEqual(['c', 'b', 'a']);
    expect(report.finished).toBe(2);
    expect(buildReport(rows, library, { ...period, to: '2024-02-02' }).finished).toBe(1);
  });
  it('pools authors and shares each second among distinct tags', () => {
    expect(distribution(report.books, 'author', 'Unknown')).toEqual([
      { label: 'Sam', seconds: 180 },
      { label: 'Kim', seconds: 90 },
    ]);
    expect(distribution(report.books, 'tag', 'Unknown').map((x) => x.seconds)).toEqual([135, 135]);
    expect(distribution(report.books, 'genre', 'Unknown')).toEqual([
      { label: 'Unknown', seconds: 270 },
    ]);
  });
  it('fills empty months and years with zeroes', () => {
    const daily = new Map([
      ['2023-12-31', 60],
      ['2024-02-14', 45],
    ]);
    const range = { from: '2023-12-01', to: '2024-02-29' };
    expect(trends(daily, range, 'month').map((t) => t.seconds)).toEqual([60, 0, 45]);
    expect(trends(daily, range, 'year').map((t) => t.seconds)).toEqual([60, 45]);
  });
  it('escapes commas, quotes, line breaks and spreadsheet formulas in CSV', () => {
    expect(reportCsv([{ title: '=1+1', authors: 'A, "B"\nC', seconds: 32 }])).toBe(
      'title,authors,seconds\r\n"\'=1+1","A, ""B""\nC",32',
    );
  });
});
