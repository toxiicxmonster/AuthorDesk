import { useMemo, useState } from 'react';
import type { Book, Chapter } from '../../domain/schema';
import { calendarWeeks, DEFAULT_PAGE_SIZE, estimatePages, evenChapterTarget, PAGE_SIZES, projectFinish, writingStreak } from '../../domain/targets';
import { updateRecord } from '../../storage/repo';
import type { ManuscriptTree } from '../data';
import { href } from '../router';
import { confirmDialog, reportError, toast } from '../store';
import { CommitInput } from './common';
import { usePageData } from './BookPages';
import { resolveExtraPages } from '../../domain/bookPages';

const SIZE_KEY = 'authordesk.pageEstimateSize';

function loadSize(): string {
  try {
    return localStorage.getItem(SIZE_KEY) ?? DEFAULT_PAGE_SIZE;
  } catch {
    return DEFAULT_PAGE_SIZE;
  }
}

/** What a chapter still needs: "1,250 to go", or "Done" once it reaches its target. */
export function wordsLeft(words: number, target: number): string {
  const left = target - words;
  return left > 0 ? `${left.toLocaleString()} to go` : 'Done';
}

/** "12,000" or "12000" or "12k" → 12000; blank → undefined (no target). */
export function parseTarget(v: string): number | undefined | null {
  const t = v.trim().toLowerCase().replace(/[,\s]/g, '');
  if (!t) return undefined;
  const m = /^(\d+(?:\.\d+)?)(k?)$/.exec(t);
  if (!m) return null;
  return Math.round(parseFloat(m[1]) * (m[2] ? 1000 : 1));
}

const pct = (n: number, of: number) => Math.min(100, Math.max(0, of ? (n / of) * 100 : 0));

/**
 * Home card: book and chapter word targets with progress, when the book will be finished at the current pace,
 * the writing streak, and how many printed pages the book and each chapter come to at a chosen size.
 */
export function BookProgress({ projectId, book, tree, wordlog }: { projectId: string; book: Book; tree: ManuscriptTree; wordlog: Record<string, number> }) {
  const [sizeId, setSizeId] = useState(loadSize);
  const chapters = tree.chapters;
  const words = useMemo(() => chapters.map((c) => (tree.scenesByChapter.get(c.id) ?? []).reduce((n, s) => n + s.wordCount, 0)), [chapters, tree]);
  const pageData = usePageData();
  // Only the book pages this book actually has (a dedication, an about-the-author page…) add to the count.
  const extras = useMemo(() => (pageData ? Object.values(resolveExtraPages(book.id, projectId, pageData.projects, pageData.books)) : []), [pageData, book.id, projectId]);
  const pages = useMemo(() => estimatePages(words, sizeId, extras), [words, sizeId, extras]);
  const extraCount = extras.filter((t) => t.trim()).length;
  const target = book.targetWords ?? 0;
  const projection = target ? projectFinish(wordlog, tree.wordCount, target) : null;
  const streak = writingStreak(wordlog);
  const weeks = calendarWeeks(12);
  const most = Math.max(1, ...Object.values(wordlog));
  const shownDays = weeks.flat().filter((k): k is string => !!k);
  const daysWritten = shownDays.filter((k) => (wordlog[k] ?? 0) > 0).length;
  const wordsInWeeks = shownDays.reduce((n, k) => n + Math.max(0, wordlog[k] ?? 0), 0);
  const size = PAGE_SIZES.find((s) => s.id === sizeId) ?? PAGE_SIZES.find((s) => s.id === DEFAULT_PAGE_SIZE)!;

  const chooseSize = (id: string) => {
    setSizeId(id);
    try {
      localStorage.setItem(SIZE_KEY, id);
    } catch {
      /* the choice just isn't remembered */
    }
  };
  const saveTarget = async (table: 'books' | 'chapters', id: string, v: string) => {
    const n = parseTarget(v);
    if (n === null) return toast('Type a number of words, like 80000 or 80k.', { kind: 'error' });
    try {
      await updateRecord(table, id, { targetWords: n } as Partial<Book & Chapter>);
    } catch (e) {
      reportError(e, 'Could not save the target');
    }
  };
  const splitEvenly = async () => {
    const each = evenChapterTarget(target, chapters.length);
    if (chapters.some((c) => c.targetWords)) {
      const ok = await confirmDialog('Replace the chapter targets?', `Every chapter gets a target of ${each.toLocaleString()} words, replacing the targets you set.`, { confirmLabel: 'Replace' });
      if (!ok) return;
    }
    try {
      for (const c of chapters) if (c.targetWords !== each) await updateRecord('chapters', c.id, { targetWords: each } as Partial<Chapter>);
      toast(`Each chapter's target is now ${each.toLocaleString()} words.`);
    } catch (e) {
      reportError(e, 'Could not set the chapter targets');
    }
  };

  const finishText = () => {
    if (!projection) return null;
    if (projection.remaining === 0) return 'You’ve reached your target. 🎉';
    if (!projection.finishBy) return `${projection.remaining.toLocaleString()} words to go. Write on a few days and you’ll see when you’re likely to finish.`;
    const date = projection.finishBy.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: projection.finishBy.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
    return `${projection.remaining.toLocaleString()} words to go. At your ${projection.days}-day average of ${projection.perDay.toLocaleString()} words a day, you’ll reach ${target.toLocaleString()} by ${date}.`;
  };

  return (
    <section className="card book-progress">
      <h2>Targets & length</h2>
      <div className="progress-head">
        <div>
          <CommitInput label="Book target (words)" value={target ? String(target) : ''} placeholder="e.g. 80000" onCommit={(v) => void saveTarget('books', book.id, v)} />
          {target > 0 && (
            <>
              <div className="progress" role="progressbar" aria-label="Book target" aria-valuenow={tree.wordCount} aria-valuemin={0} aria-valuemax={target}>
                <div style={{ width: `${pct(tree.wordCount, target)}%` }} />
              </div>
              <p className="small">
                {tree.wordCount.toLocaleString()} of {target.toLocaleString()} words ({Math.round(pct(tree.wordCount, target))}%). {finishText()}
              </p>
            </>
          )}
        </div>
        <div>
          <label className="field">
            <span>Page estimate for</span>
            <select value={size.id} onChange={(e) => chooseSize(e.target.value)}>
              {PAGE_SIZES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <div className="big-num">≈ {pages.total.toLocaleString()} pages</div>
          <p className="small muted">
            Your chapters{extraCount ? ` and ${extraCount} book page${extraCount === 1 ? '' : 's'}` : ''}, at about {pages.wordsPerPage} words a page
            {size.trim ? ` (${size.fontSize} pt text)` : ''}.
            {pages.printed !== null && pages.printed > pages.total
              ? ` As a paperback, with a title page, copyright and contents, and chapters opening on right-hand pages, it comes to about ${pages.printed.toLocaleString()}. The paperback export gives the exact count.`
              : ''}
          </p>
        </div>
      </div>

      {chapters.length > 0 && (
        <table className="chapter-targets">
          <thead>
            <tr>
              <th>Chapter</th>
              <th className="num">Words</th>
              <th>Target</th>
              <th className="num">Pages</th>
            </tr>
          </thead>
          <tbody>
            {chapters.map((c, i) => {
              const first = tree.scenesByChapter.get(c.id)?.[0];
              return (
                <tr key={c.id}>
                  <td>{first ? <a href={href(projectId, 'write', first.id)}>{c.title || `Chapter ${i + 1}`}</a> : c.title || `Chapter ${i + 1}`}</td>
                  <td className="num">{words[i].toLocaleString()}</td>
                  <td>
                    <div className="target-cell">
                      <CommitInput className="target-input" placeholder="—" value={c.targetWords ? String(c.targetWords) : ''} onCommit={(v) => void saveTarget('chapters', c.id, v)} />
                      {c.targetWords ? (
                        <div className="progress" role="progressbar" aria-label={`${c.title} target`} aria-valuenow={words[i]} aria-valuemin={0} aria-valuemax={c.targetWords} title={`${Math.round(pct(words[i], c.targetWords))}%`}>
                          <div style={{ width: `${pct(words[i], c.targetWords)}%` }} />
                        </div>
                      ) : null}
                      {c.targetWords ? <span className="target-left">{wordsLeft(words[i], c.targetWords)}</span> : null}
                    </div>
                  </td>
                  <td className="num">{pages.perChapter[i] || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {target > 0 && chapters.length > 1 && (
        <button className="small" onClick={() => void splitEvenly()}>
          Split the book target evenly ({evenChapterTarget(target, chapters.length).toLocaleString()} words a chapter)
        </button>
      )}

      <h3>
        Writing streak: {streak} day{streak === 1 ? '' : 's'}
      </h3>
      <div className="streak-wrap">
        <div className="streak-days" aria-hidden>
          {['Mon', '', 'Wed', '', 'Fri', '', ''].map((d, i) => (
            <span key={i}>{d}</span>
          ))}
        </div>
        <div>
          <div className="streak-months" aria-hidden>
            {weeks.map((w, i) => {
              const month = (k: string | null | undefined) => (k ? fromKey(k).toLocaleDateString(undefined, { month: 'short' }) : '');
              // A month's name over its first week; the first column only when it isn't a month's last few days.
              const starts = i === 0 ? month(w[0]) === month(weeks[1]?.[0]) : month(w[0]) !== month(weeks[i - 1][0]);
              return <span key={i}>{starts ? month(w[0]) : ''}</span>;
            })}
          </div>
          <div className="streak-cal" role="img" aria-label={`Words written per day, last 12 weeks. Current streak ${streak} days.`}>
            {weeks.map((w, i) => (
              <div key={i} className="streak-week">
                {w.map((k, j) => {
                  const n = k ? (wordlog[k] ?? 0) : 0;
                  const day = k ? fromKey(k).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : '';
                  return <span key={j} className={`streak-day${!k ? ' future' : n > 0 ? ' on' : ''}`} style={n > 0 ? { opacity: 0.3 + (0.7 * n) / most } : undefined} title={k ? `${day}: ${n.toLocaleString()} words` : undefined} />;
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
      {daysWritten > 0 && (
        <p className="small muted">
          Wrote on {daysWritten} day{daysWritten === 1 ? '' : 's'} in the last 12 weeks · {wordsInWeeks.toLocaleString()} words
        </p>
      )}
    </section>
  );
}

/** A "2026-10-15" day key as a local date. */
function fromKey(k: string): Date {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
}
