import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BoxedList,
  SettingsRow,
  SettingsSelect,
  SettingsSwitchRow,
} from '@/components/settings/primitives';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { type ReadingRange, shiftPeriod, toDateKey } from '@/services/statistics/readingStats';
import {
  buildReport,
  dateBounds,
  distribution,
  localDate,
  rankBooks,
  reportCsv,
  reportPeriod,
  trends,
  type Metric,
  type Period,
  type Report,
  type Split,
} from '@/services/statistics/readingReports';
import type { StatisticsDb } from '@/services/statistics/statisticsDb';
import { useLibraryStore } from '@/store/libraryStore';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import { getLocale } from '@/utils/misc';
import { drawCharts, drawReport, readingTime } from './reportImage';

function SelectRow<T extends string>({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  change: (value: T) => void;
}) {
  return (
    <SettingsRow label={label}>
      <SettingsSelect
        ariaLabel={label}
        value={value}
        options={Object.keys(options).map((key) => ({ value: key, label: options[key as T] }))}
        onChange={(e) => change(e.target.value as T)}
      />
    </SettingsRow>
  );
}

function DateFields({ period, onChange }: { period: Period; onChange: (p: Period) => void }) {
  const _ = useTranslation();
  return (
    <div className='flex flex-wrap gap-3 py-3 pe-4'>
      {(['from', 'to'] as const).map((key) => (
        <label key={key} className='flex min-w-32 flex-1 flex-col gap-1 text-sm'>
          {key === 'from' ? _('From') : _('To')}
          <input
            type='date'
            className='input input-sm eink-bordered w-full min-w-0'
            value={period[key]}
            max={toDateKey(new Date())}
            min='1000-01-01'
            onChange={(e) => onChange({ ...period, [key]: e.target.value })}
          />
        </label>
      ))}
    </div>
  );
}

async function loadCover(app: AppService, book?: Book) {
  if (!book) return null;
  let url = '';
  try {
    url = book.coverImageUrl || (await app.generateCoverImageUrl(book));
    if (!url || (!url.startsWith('blob:') && !url.startsWith('data:') && app.appPlatform === 'web'))
      return null;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = url;
    await image.decode();
    return image;
  } catch {
    return null;
  } finally {
    if (!book.coverImageUrl && url.startsWith('blob:')) URL.revokeObjectURL(url);
  }
}

function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject())),
  );
}

type Props = { db: StatisticsDb; daily: Map<string, number> };
type Results = { report: Report; comparison?: Report; library: Map<string, Book> };

export default function ReadingReports({ db, daily }: Props) {
  const _ = useTranslation();
  const { appService } = useEnv();
  const books = useLibraryStore((s) => s.library);
  const [today] = useState(() => new Date());
  const [range, setRange] = useState<ReadingRange | 'custom' | 'all'>('year');
  const [date, setDate] = useState(toDateKey(today));
  const [custom, setCustom] = useState(() => reportPeriod('month', today, today));
  const [compare, setCompare] = useState(false);
  const [other, setOther] = useState(() =>
    reportPeriod('year', shiftPeriod('year', today, -1), today),
  );
  const [result, setResult] = useState<Results | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [metric, setMetric] = useState<Metric>('seconds');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [split, setSplit] = useState<Split>('author');
  const [unit, setUnit] = useState<'month' | 'year'>('month');
  const [ready, setReady] = useState(false);
  const card = useRef<HTMLCanvasElement>(null);
  const chart = useRef<HTMLCanvasElement>(null);
  const end = toDateKey(today);
  const period = useMemo(() => {
    if (range === 'custom') return custom;
    if (range === 'all')
      return { from: [...daily.keys()].reduce((a, b) => (a < b ? a : b), end), to: end };
    return date ? reportPeriod(range, localDate(date), today) : { from: '', to: '' };
  }, [custom, daily, date, end, range, today]);
  const valid = ({ from, to }: Period) =>
    from >= '1000-01-01' && from <= to && to <= end && to.length === 10 && from.length === 10;
  const invalid = !valid(period) || (compare && !valid(other));

  useEffect(() => {
    setResult(null);
    setFailed(false);
    if (invalid || !appService) return;
    let cancelled = false;
    Promise.all([
      db.getBookStats(undefined, dateBounds(period)),
      compare ? db.getBookStats(undefined, dateBounds(other)) : undefined,
      books.length ? books : appService.loadLibraryBooks().catch(() => []),
    ])
      .then(([rows, previous, loaded]) => {
        if (cancelled) return;
        const library = new Map(loaded.filter((b) => !b.deletedAt).map((b) => [b.hash, b]));
        setResult({
          report: buildReport(rows, library, period),
          library,
          comparison: previous ? buildReport(previous, library, other) : undefined,
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [appService, books, compare, daily, db, invalid, other, period]);

  const heading =
    range === 'year'
      ? _('My year in books')
      : range === 'month'
        ? _('My month in books')
        : range === 'week'
          ? _('My week in books')
          : _('Reading Report');
  const groups = {
    book: _('Book'),
    author: _('Author'),
    genre: _('Genre'),
    language: _('Language'),
    tag: _('Tag'),
  };
  const units = { month: _('Monthly trend'), year: _('Yearly trend') };
  const report = result?.report;
  const comparison = result?.comparison;
  const unknown = _('Unknown');
  const sorted = useMemo(
    () => (report ? rankBooks(report.books, metric, order) : []),
    [report, metric, order],
  );
  const authors = useMemo(
    () => distribution(report?.books ?? [], 'author', unknown),
    [report, unknown],
  );
  const slices = useMemo(
    () => (split === 'author' ? authors : distribution(report?.books ?? [], split, unknown)),
    [authors, report, split, unknown],
  );
  const series = useMemo(
    () => (invalid ? [] : trends(daily, period, unit)),
    [daily, invalid, period, unit],
  );
  const group = groups[split],
    trend = units[unit];

  useEffect(() => {
    setReady(false);
    if (!result || !appService || !card.current) return;
    let cancelled = false;
    Promise.all(
      result.report.books.slice(0, 3).map((b) => loadCover(appService, result.library.get(b.md5))),
    ).then((covers) => {
      if (cancelled || !card.current) return;
      drawReport(card.current, result.report, period, daily, heading, covers, authors[0], _);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [appService, result, period, daily, heading, authors, _]);

  useEffect(() => {
    if (!chart.current || !report?.seconds) return;
    const legend =
      slices.length <= 6
        ? slices
        : [
            ...slices.slice(0, 5),
            { label: _('Other'), seconds: slices.slice(5).reduce((n, s) => n + s.seconds, 0) },
          ];
    drawCharts(chart.current, period, group, legend, trend, series, _);
  }, [report, period, group, slices, trend, series, _]);

  const save = async (kind: 'report' | 'charts' | 'csv' | 'json', share = false) => {
    if (!appService || !report) return;
    setSaveError(false);
    setSaving(true);
    const base = 'readest-' + period.from + '-' + period.to;
    try {
      if (kind === 'report' || kind === 'charts') {
        const image = await png((kind === 'report' ? card : chart).current!);
        const saved = await appService.saveFile(
          base + '-' + kind + '.png',
          await image.arrayBuffer(),
          {
            mimeType: 'image/png',
            share,
          },
        );
        if (!saved) setSaveError(true);
      } else {
        const events = await db.getReportEvents(dateBounds(period));
        const byId = new Map(report.books.map((b) => [b.md5, b]));
        const csv = kind === 'csv';
        const data = csv
          ? reportCsv(
              events.map((event) => {
                const b = byId.get(event.bookMd5);
                return {
                  ...event,
                  title: b?.title ?? '',
                  authors: b?.authors ?? '',
                  language: b?.language.join(', ') ?? '',
                  genres: b?.genre.join(', ') ?? '',
                  tags: b?.tag.join(', ') ?? '',
                  finishedAt: b?.finished ? new Date(b.finished * 1000).toISOString() : '',
                };
              }),
            )
          : JSON.stringify({ period, ...report, events }, null, 2);
        const saved = await appService.saveFile(base + '.' + kind, data, {
          mimeType: csv ? 'text/csv' : 'application/json',
        });
        if (!saved) setSaveError(true);
      }
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  };

  const time = (seconds: number) => readingTime(seconds, _);

  const summary = (r: Report) => [time(r.seconds), r.pages, r.books.length, r.finished];
  const labels = [_('Reading Time'), _('Pages'), _('Books'), _('Finished')];

  return (
    <div className='flex flex-col gap-5'>
      <BoxedList>
        <SelectRow
          label={_('Period')}
          value={range}
          change={setRange}
          options={{
            week: _('Week'),
            month: _('Month'),
            year: _('Year'),
            all: _('All Time'),
            custom: _('Custom'),
          }}
        />
        {range === 'custom' ? (
          <DateFields period={custom} onChange={setCustom} />
        ) : (
          range !== 'all' && (
            <SettingsRow label={_('Date in period')} asLabel>
              <input
                className='input input-sm eink-bordered w-auto min-w-0'
                type='date'
                min='1000-01-01'
                max={end}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </SettingsRow>
          )
        )}
        <SettingsSwitchRow
          label={_('Compare periods')}
          checked={compare}
          onChange={() => {
            if (!compare && !invalid && range !== 'custom' && range !== 'all') {
              setOther(reportPeriod(range, shiftPeriod(range, localDate(period.from), -1), today));
            }
            setCompare(!compare);
          }}
        />
        {compare && (
          <fieldset className='min-w-0 pt-2'>
            <legend className='pt-2 text-sm font-medium'>{_('Compare with')}</legend>
            <DateFields period={other} onChange={setOther} />
          </fieldset>
        )}
      </BoxedList>
      {invalid ? (
        <p role='alert'>{_('Choose a valid date range ending today or earlier')}</p>
      ) : failed ? (
        <p role='alert'>{_('Failed to load reading statistics')}</p>
      ) : !report ? (
        <p role='status'>{_('Loading…')}</p>
      ) : (
        <>
          <BoxedList
            title={period.from + ' – ' + period.to}
            description={_('Only books read and marked finished in this period count as finished.')}
          >
            {comparison && (
              <SettingsRow label={_('Compare with')}>
                <span className='text-sm'>
                  {other.from} – {other.to}
                </span>
              </SettingsRow>
            )}
            {labels.map((label, i) => (
              <SettingsRow key={label} label={label}>
                <span className='flex flex-wrap justify-end gap-3 tabular-nums'>
                  <strong>{summary(report)[i]}</strong>
                  {comparison && (
                    <span className='text-base-content/70'>
                      {_('vs. {{value}}', { value: summary(comparison)[i]! })}
                    </span>
                  )}
                </span>
              </SettingsRow>
            ))}
          </BoxedList>
          {!report.seconds ? (
            <p className='py-4 text-center'>{_('No reading activity in this period')}</p>
          ) : (
            <>
              <section>
                <canvas
                  ref={card}
                  role='img'
                  aria-label={heading + ' · ' + time(report.seconds)}
                  className='eink-bordered w-full rounded-xl'
                />
                <div className='mt-3 flex flex-wrap gap-2'>
                  <button
                    type='button'
                    disabled={saving || !ready}
                    className='btn btn-contrast btn-sm'
                    onClick={() => save('report')}
                  >
                    {_('Save report as PNG')}
                  </button>
                  <button
                    type='button'
                    disabled={saving || !ready}
                    className='btn btn-sm eink-bordered'
                    onClick={() => save('report', true)}
                  >
                    {_('Share')}
                  </button>
                </div>
              </section>
              <BoxedList
                title={_('Reading Time')}
                description={_(
                  'Time is divided equally among multiple authors, genres or tags. Genres come from book subjects.',
                )}
              >
                <SelectRow label={_('Group by')} value={split} options={groups} change={setSplit} />
                <SelectRow label={_('Trend')} value={unit} options={units} change={setUnit} />
                <div className='py-3 pe-4'>
                  <canvas
                    ref={chart}
                    role='img'
                    aria-label={group + ' · ' + trend}
                    className='eink-bordered w-full rounded-lg'
                  />
                  <details className='my-3 text-sm'>
                    <summary className='cursor-pointer'>{_('Chart data')}</summary>
                    {[slices, series].map((data, i) => (
                      <div key={i} className='mt-2'>
                        <strong>{i === 0 ? group : trend}</strong>
                        {data.map(({ label, seconds }, j) => (
                          <div key={j} className='flex justify-between gap-3 py-1'>
                            <bdi className='break-all'>{label}</bdi>
                            <span className='shrink-0'>{time(seconds)}</span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </details>
                  <button
                    type='button'
                    disabled={saving}
                    className='btn btn-sm eink-bordered'
                    onClick={() => save('charts')}
                  >
                    {_('Save charts as PNG')}
                  </button>
                </div>
              </BoxedList>
              <BoxedList title={_('Book rankings')}>
                <SelectRow
                  label={_('Sort by')}
                  value={metric}
                  change={setMetric}
                  options={{
                    seconds: _('Reading Time'),
                    pages: _('Pages read'),
                    finished: _('Completion date'),
                  }}
                />
                <SelectRow
                  label={_('Sort order')}
                  value={order}
                  change={setOrder}
                  options={{ asc: _('Ascending'), desc: _('Descending') }}
                />
                <ol aria-label={_('Book rankings')} className='max-h-80 overflow-y-auto pe-4'>
                  {sorted.map((b, i) => (
                    <li key={b.md5} className='flex items-start gap-3 py-2'>
                      <span className='text-base-content/60'>{i + 1}</span>
                      <div className='min-w-0 flex-1'>
                        <bdi className='block break-words font-medium'>{b.title}</bdi>
                        <span className='text-base-content/70 break-words text-sm'>
                          {[
                            b.authors,
                            time(b.seconds),
                            _('{{count}} pages', { count: b.pages }),
                            b.finished
                              ? new Date(b.finished * 1000).toLocaleDateString(getLocale())
                              : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                        <div className='bg-base-content/10 mt-1 h-1 rounded'>
                          <div
                            className='bg-base-content h-full rounded'
                            style={{ width: (100 * b.seconds) / report.books[0]!.seconds + '%' }}
                          />
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              </BoxedList>
              <BoxedList title={_('Most read authors')}>
                <ol className='max-h-64 overflow-y-auto pe-4'>
                  {authors.map((a, i) => (
                    <li key={a.label} className='flex gap-3 py-3'>
                      <span className='text-base-content/60'>{i + 1}</span>
                      <bdi className='min-w-0 flex-1 break-words'>{a.label}</bdi>
                      <span>{time(a.seconds)}</span>
                    </li>
                  ))}
                </ol>
              </BoxedList>
              <BoxedList
                title={_('Export data')}
                description={_(
                  'Includes book details and individual page visits for the selected period. Start times are Unix seconds.',
                )}
              >
                <div className='flex gap-2 py-3'>
                  {(['csv', 'json'] as const).map((kind) => (
                    <button
                      type='button'
                      className='btn btn-sm eink-bordered'
                      disabled={saving}
                      key={kind}
                      onClick={() => save(kind)}
                    >
                      {kind.toUpperCase()}
                    </button>
                  ))}
                </div>
              </BoxedList>
            </>
          )}
        </>
      )}
      {saveError && <p role='alert'>{_('Failed to export reading statistics')}</p>}
    </div>
  );
}
