import type { TranslationFunc } from '@/hooks/useTranslation';
import { type Period, type Report, type Slice } from '@/services/statistics/readingReports';
import { formatDuration } from '@/utils/duration';
import { getLocale } from '@/utils/misc';

export const readingTime = (seconds: number, _: TranslationFunc) =>
  seconds > 0 && seconds < 60 ? _('< 1m') : formatDuration(Math.floor(seconds / 60), _);

const colors = ['#176c61', '#d37646', '#6570aa', '#b28a31', '#995478', '#788680'];
const ink = '#173931';
const muted = '#50685f';

// Draw the preview at export resolution. Keep the paper and inks independent of the app theme.
const paper = (canvas: HTMLCanvasElement, height: number) => {
  canvas.width = 1080;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(2, 2);
  ctx.fillStyle = '#fbf8ef';
  ctx.fillRect(0, 0, 540, height);
  const text = (
    value: string,
    x: number,
    y: number,
    size: number,
    width: number,
    color = ink,
    bold = false,
    align: CanvasTextAlign = 'left',
  ) => {
    ctx.fillStyle = color;
    ctx.font = (bold ? '600 ' : '') + size + 'px system-ui, sans-serif';
    ctx.textAlign = align;
    let line = value;
    if (ctx.measureText(line).width > width) {
      const chars = Array.from(value);
      let low = 0,
        high = chars.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (ctx.measureText(chars.slice(0, mid).join('') + '…').width <= width) low = mid;
        else high = mid - 1;
      }
      line = chars.slice(0, low).join('') + '…';
    }
    ctx.fillText(line, x, y);
  };
  return { ctx, text };
};

export function drawReport(
  canvas: HTMLCanvasElement,
  report: Report,
  period: Period,
  daily: Map<string, number>,
  heading: string,
  covers: (HTMLImageElement | null)[],
  topAuthor: Slice | undefined,
  _: TranslationFunc,
) {
  const top = report.books.slice(0, 3);
  const y = 232 + top.length * 78;
  const page = paper(canvas, y + 172);
  if (!page) return;
  const { ctx, text } = page;
  const days = [...daily].filter(
    ([key, seconds]) => key >= period.from && key <= period.to && seconds > 0,
  );
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, 540, 174);
  text(heading, 28, 38, 23, 370, '#fff9ee', true);
  text('Readest', 512, 38, 17, 106, '#b9e6ce', true, 'right');
  text(period.from + '  –  ' + period.to, 28, 67, 16, 480, '#b9e6ce');
  const stats = [
    [readingTime(report.seconds, _), _('Reading Time')],
    [String(report.pages), _('Pages')],
    [String(report.finished), _('Finished')],
    [String(days.length), _('Active days')],
  ] as const;
  stats.forEach(([value, label], i) => {
    const x = [28, 186, 294, 402][i]!;
    text(value, x, 119, 26, i === 0 ? 150 : 104, '#fff9ee', true);
    text(label, x, 148, 14, i === 0 ? 150 : 104, '#b9e6ce');
  });
  text(_('Most read'), 28, 210, 19, 180, ink, true);
  if (topAuthor)
    text(_('Top author') + '  ·  ' + topAuthor.label, 512, 210, 14, 298, muted, false, 'right');
  const max = top[0]?.seconds || 1;
  top.forEach((book, i) => {
    const row = 226 + i * 78;
    ctx.fillStyle = colors[i]!;
    ctx.fillRect(28, row, 44, 64);
    text(String(i + 1), 50, row + 39, 20, 36, 'white', true, 'center');
    const cover = covers[i];
    if (cover) ctx.drawImage(cover, 28, row, 44, 64);
    text(book.title, 88, row + 19, 17, 310, ink, true);
    text(book.authors, 88, row + 42, 14, 410, muted);
    text(readingTime(book.seconds, _), 512, row + 19, 16, 104, ink, true, 'right');
    ctx.fillStyle = '#e3e4da';
    ctx.fillRect(88, row + 55, 424, 6);
    ctx.fillStyle = colors[i]!;
    ctx.fillRect(88, row + 55, (424 * book.seconds) / max, 6);
  });
  text(_('Activity'), 28, y + 22, 18, 208, ink, true);
  const peak = days.sort((a, b) => b[1] - a[1])[0];
  if (peak)
    text(
      _('Best day') + '  ·  ' + peak[0] + '  ·  ' + readingTime(peak[1], _),
      512,
      y + 22,
      14,
      330,
      muted,
      false,
      'right',
    );
  // One cell per day. Long custom ranges use weekly totals to keep cells legible.
  const dayNumber = (key: string) => Date.parse(key) / 86_400_000;
  const first = dayNumber(period.from);
  const length = dayNumber(period.to) - first + 1;
  const stride = length > 371 ? 7 * Math.ceil(length / (371 * 7)) : 1;
  const cells = Array<number>(Math.ceil(length / stride)).fill(0);
  for (const [day, seconds] of days) {
    const i = Math.floor((dayNumber(day) - first) / stride);
    cells[i] = (cells[i] ?? 0) + seconds;
  }
  const columns = Math.min(cells.length, Math.max(16, Math.ceil(cells.length / 7)));
  const rows = Math.ceil(cells.length / columns);
  const width = 484 / columns;
  const height = Math.min(54, 84 / rows);
  const maxDay = Math.max(1, ...cells);
  cells.forEach((seconds, i) => {
    ctx.fillStyle = seconds ? '#176c61' : '#e1e5dc';
    ctx.globalAlpha = seconds ? 0.35 + (0.65 * seconds) / maxDay : 1;
    ctx.fillRect(
      28 + (i % columns) * width,
      y + 41 + Math.floor(i / columns) * height,
      width - 2,
      height - 2,
    );
  });
  ctx.globalAlpha = 1;
  text(
    stride === 1 ? _('One square per day') : _('{{count}} days per square', { count: stride }),
    28,
    y + 149,
    13,
    240,
    muted,
  );
  text(_('Darker squares mean more time'), 512, y + 149, 13, 240, muted, false, 'right');
}

export function drawCharts(
  canvas: HTMLCanvasElement,
  period: Period,
  split: string,
  slices: Slice[],
  unit: string,
  bars: Slice[],
  _: TranslationFunc,
) {
  const page = paper(canvas, 456);
  if (!page) return;
  const { ctx, text } = page;
  text(split, 28, 40, 20, 245, ink, true);
  text(period.from + '  –  ' + period.to, 512, 39, 15, 232, muted, false, 'right');
  const total = slices.reduce((n, s) => n + s.seconds, 0);
  let angle = -Math.PI / 2;
  slices.forEach(({ label, seconds }, i) => {
    const part = seconds / total;
    const end = angle + Math.PI * 2 * part;
    ctx.strokeStyle = colors[i]!;
    ctx.lineWidth = 29;
    ctx.beginPath();
    ctx.arc(116, 156, 72, angle, end);
    ctx.stroke();
    angle = end;
    const y = 85 + i * 30;
    ctx.fillStyle = colors[i]!;
    ctx.fillRect(232, y - 12, 12, 12);
    text(label, 254, y, 16, 192);
    text(
      part.toLocaleString(getLocale(), { style: 'percent' }),
      512,
      y,
      15,
      62,
      ink,
      true,
      'right',
    );
  });
  text(readingTime(total, _), 116, 162, 17, 101, ink, true, 'center');
  text(unit, 28, 295, 19, 340, ink, true);
  const max = bars.reduce((n, b) => Math.max(n, b.seconds), 0);
  text(_('Peak') + '  ·  ' + readingTime(max, _), 512, 295, 15, 196, muted, false, 'right');
  const width = 484 / bars.length;
  bars.forEach(({ seconds, label }, i) => {
    const h = (seconds * 100) / (max || 1);
    ctx.fillStyle = seconds === max ? ink : colors[0]!;
    const barWidth = Math.min(64, width * 0.8);
    ctx.fillRect(28 + (i + 0.5) * width - barWidth / 2, 408 - h, barWidth, h);
    if (
      i === 0 ||
      i === bars.length - 1 ||
      (i % Math.ceil(78 / width) === 0 && (bars.length - 1 - i) * width > 78)
    ) {
      text(
        label,
        Math.max(59, Math.min(481, 28 + (i + 0.5) * width)),
        433,
        13,
        76,
        muted,
        false,
        'center',
      );
    }
  });
}
