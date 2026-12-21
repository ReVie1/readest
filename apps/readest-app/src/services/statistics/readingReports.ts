import {
  getBookAuthors,
  getBookSubjects,
  getBookTags,
  parseAuthors,
} from '@/app/library/utils/libraryUtils';
import type { Book } from '@/types/book';
import type { BookStats } from '@/types/statistics';
import { type ReadingRange, shiftPeriod, toDateKey } from './readingStats';

export type Period = { from: string; to: string };
export type Split = 'book' | 'author' | 'genre' | 'language' | 'tag';
export type Metric = 'seconds' | 'pages' | 'finished';
export type Slice = { label: string; seconds: number };
export type ReportBook = BookStats & {
  /** Recorded completion in Unix seconds, like lastRead. */
  finished: number | null;
  author: string[];
  genre: string[];
  language: string[];
  tag: string[];
};

export const localDate = (key: string) => new Date(key + 'T00:00:00');

export function reportPeriod(range: ReadingRange, date: Date, today: Date): Period {
  const end = shiftPeriod(range, date, 1);
  end.setDate(end.getDate() - 1);
  return { from: toDateKey(shiftPeriod(range, date, 0)), to: toDateKey(end > today ? today : end) };
}

// The picker includes the last day. Advance by a local day, even across DST.
export function dateBounds({ from, to }: Period) {
  const end = localDate(to);
  end.setDate(end.getDate() + 1);
  return { start: localDate(from).getTime() / 1000, end: end.getTime() / 1000 };
}

export function buildReport(rows: BookStats[], library: Map<string, Book>, period: Period) {
  const { start, end } = dateBounds(period);
  const books = rows.map((row): ReportBook => {
    const book = library.get(row.md5);
    const finished = book?.readingStatus === 'finished' ? book.readingStatusUpdatedAt : undefined;
    return {
      ...row,
      title: book?.title || row.title,
      authors: book?.author || row.authors,
      finished:
        finished && finished >= start * 1000 && finished < end * 1000
          ? Math.floor(finished / 1000)
          : null,
      author: book?.author ? getBookAuthors(book) : parseAuthors(row.authors),
      genre: book ? getBookSubjects(book) : [],
      language: book?.primaryLanguage ? [book.primaryLanguage] : [],
      tag: book ? getBookTags(book) : [],
    };
  });
  return {
    // The statistics query returns recent reads first. Cover picks always rank by time.
    books: rankBooks(books, 'seconds', 'desc'),
    seconds: books.reduce((n, b) => n + b.seconds, 0),
    pages: books.reduce((n, b) => n + b.pages, 0),
    finished: books.filter((b) => b.finished !== null).length,
  };
}

export type Report = ReturnType<typeof buildReport>;

export function rankBooks(books: ReportBook[], metric: Metric, order: 'asc' | 'desc') {
  return [...books].sort((a, b) => {
    const x = a[metric],
      y = b[metric];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return (order === 'asc' ? x - y : y - x) || a.title.localeCompare(b.title);
  });
}

// A multi-author book contributes once in total, like a book with several tags.
export function distribution(books: ReportBook[], split: Split, unknown: string): Slice[] {
  const totals = new Map<string, Slice>();
  for (const book of books) {
    const labels =
      split === 'book'
        ? [book.title]
        : [...new Set(book[split].map((s) => s.trim()).filter(Boolean))];
    if (!labels.length) labels.push(unknown);
    for (const label of labels) {
      const key = split === 'book' ? book.md5 : label;
      const entry = totals.get(key) ?? { label, seconds: 0 };
      entry.seconds += book.seconds / labels.length;
      totals.set(key, entry);
    }
  }
  return [...totals.values()].sort(
    (a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label),
  );
}

export function trends(
  daily: Map<string, number>,
  period: Period,
  unit: 'month' | 'year',
): Slice[] {
  const values = new Map<string, number>();
  const key = (day: string) => day.slice(0, unit === 'month' ? 7 : 4);
  const end = localDate(period.to);
  for (
    let date = shiftPeriod(unit, localDate(period.from), 0);
    date <= end;
    date = shiftPeriod(unit, date, 1)
  ) {
    values.set(key(toDateKey(date)), 0);
  }
  for (const [day, seconds] of daily) {
    if (day >= period.from && day <= period.to)
      values.set(key(day), (values.get(key(day)) ?? 0) + seconds);
  }
  return [...values].map(([label, seconds]) => ({ label, seconds }));
}

// Metadata is user-controlled. Quoting alone won't stop a spreadsheet evaluating a formula.
export function reportCsv(rows: Record<string, string | number>[]) {
  if (!rows.length) return '';
  const fields = Object.keys(rows[0]!);
  const cell = (value: string | number) => {
    if (typeof value === 'number') return String(value);
    const safe = /^\s*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return [fields.join(','), ...rows.map((row) => fields.map((k) => cell(row[k]!)).join(','))].join(
    '\r\n',
  );
}
