import { strToU8, zipSync } from 'fflate';
import { collectProject, type ProjectData } from './archive';
import type { Book, Chapter, DocJson, ReferenceEntry, Scene } from '../domain/schema';
import { REFERENCE_TEMPLATES, REFERENCE_TYPE_LABELS } from '../domain/referenceTemplates';
import { chronological } from '../domain/continuity';
import type { PmNode } from '../domain/text';
import { NO_EXTRA_PAGES, type ExtraPagesText } from '../domain/bookPages';
import { buildOutline } from '../domain/outlineExport';
import type { PlanLine } from '../domain/planChecklist';

/** Ordered manuscript for one book: chapters (live, ordered) with their live scenes. */
export function bookManuscript(data: ProjectData, bookId: string): { book: Book; chapters: { chapter: Chapter; scenes: Scene[] }[] } {
  const book = data.books.find((b) => b.id === bookId);
  if (!book) throw new Error('Book not found');
  const chapters = data.chapters.filter((c) => c.bookId === bookId && !c.archivedAt).sort((a, b) => a.order - b.order);
  return {
    book,
    chapters: chapters.map((chapter) => ({
      chapter,
      scenes: data.scenes.filter((s) => s.chapterId === chapter.id && !s.archivedAt).sort((a, b) => a.order - b.order),
    })),
  };
}

// ---------- Markdown ----------

function inlineMd(node: PmNode): string {
  if (node.type === 'hardBreak') return '  \n';
  if (node.type !== 'text') return (node.content ?? []).map(inlineMd).join('');
  let t = (node.text ?? '').replace(/([*_`\\])/g, '\\$1');
  const marks = node.marks?.map((m) => m.type) ?? [];
  if (marks.includes('bold')) t = `**${t}**`;
  if (marks.includes('italic')) t = `*${t}*`;
  if (marks.includes('strike')) t = `~~${t}~~`;
  return t;
}

export function docToMarkdown(doc: DocJson | null | undefined): string {
  if (!doc) return '';
  const out: string[] = [];
  const block = (n: PmNode, prefix = ''): void => {
    switch (n.type) {
      case 'paragraph':
        out.push(prefix + inlineMd(n));
        break;
      case 'heading':
        out.push(prefix + '#'.repeat(Math.min(6, Number(n.attrs?.level ?? 2) + 1)) + ' ' + inlineMd(n));
        break;
      case 'horizontalRule':
        out.push(prefix + '* * *');
        break;
      case 'blockquote':
        (n.content ?? []).forEach((c) => block(c, prefix + '> '));
        break;
      case 'bulletList':
        (n.content ?? []).forEach((li) => (li.content ?? []).forEach((c) => block(c, prefix + '- ')));
        break;
      case 'orderedList':
        (n.content ?? []).forEach((li, i) => (li.content ?? []).forEach((c) => block(c, `${prefix}${i + 1}. `)));
        break;
      default:
        (n.content ?? []).forEach((c) => block(c, prefix));
    }
  };
  ((doc as PmNode).content ?? []).forEach((n) => block(n));
  return out.join('\n\n').trim();
}

function safeName(s: string): string {
  // eslint-disable-next-line no-control-regex
  return (s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() || 'Untitled').slice(0, 80);
}

function referenceMarkdown(r: ReferenceEntry, all: ReferenceEntry[]): string {
  const lines = [`# ${r.name}`, '', `*${REFERENCE_TYPE_LABELS[r.type]}*${r.status ? ` · ${r.status}` : ''}`];
  if (r.aliases.length) lines.push('', `**Also known as:** ${r.aliases.join(', ')}`);
  if (r.summary) lines.push('', r.summary);
  for (const f of REFERENCE_TEMPLATES[r.type]) if (r.fields[f.key]?.trim()) lines.push('', `## ${f.label}`, '', r.fields[f.key]);
  for (const [k, v] of Object.entries(r.fields)) if (v.trim() && !REFERENCE_TEMPLATES[r.type].some((f) => f.key === k)) lines.push('', `## ${k}`, '', v);
  if (r.links.length) {
    lines.push('', '## Connections', '');
    for (const l of r.links) lines.push(`- ${all.find((x) => x.id === l.targetId)?.name ?? '(missing)'}${l.label ? ` — ${l.label}` : ''}`);
  }
  if (r.notes) lines.push('', '## Notes', '', r.notes);
  if (r.tags.length) lines.push('', `Tags: ${r.tags.join(', ')}`);
  return lines.join('\n') + '\n';
}

/** Book pages to include in an export (empty string = leave the page out). */
export type ExtraPages = ExtraPagesText;
const NO_PAGES = NO_EXTRA_PAGES;

/** The book pages in reading order, split into front (before chapter 1) and back (after the last chapter). */
export function extraPageList(pages: ExtraPages): { front: { title: string; text: string }[]; back: { title: string; text: string }[] } {
  const item = (title: string, text: string) => (text.trim() ? [{ title, text: text.trim() }] : []);
  return {
    front: [...item('Dedication', pages.dedication), ...item('Epigraph', pages.epigraph)],
    back: [...item('Acknowledgements', pages.acknowledgements), ...item('About the Author', pages.aboutAuthor), ...item('Also by', pages.alsoBy)],
  };
}

/**
 * Markdown export: a zip with one folder per book, one file per chapter, plus reference notes.
 * `pagesFor` gives each book's Dedication / About the Author (as files before and after the chapters).
 */
export async function exportMarkdownZip(projectId: string, pagesFor: (bookId: string) => ExtraPages = () => NO_PAGES): Promise<Uint8Array> {
  const data = await collectProject(projectId);
  const files: Record<string, Uint8Array> = {};
  const root = safeName(data.projects[0].name);
  for (const book of data.books.filter((b) => !b.archivedAt).sort((a, b) => a.order - b.order)) {
    const { chapters } = bookManuscript(data, book.id);
    const extra = pagesFor(book.id);
    const folder = `${root}/${safeName(book.title)}`;
    const { front, back } = extraPageList(extra);
    front.forEach((p, i) => (files[`${folder}/00${String.fromCharCode(97 + i)} - ${p.title}.md`] = strToU8(`# ${p.title}\n\n${p.text}\n`)));
    back.forEach((p, i) => (files[`${folder}/${String(chapters.length + 1 + i).padStart(2, '0')} - ${p.title}.md`] = strToU8(`# ${p.title}\n\n${p.text}\n`)));
    chapters.forEach(({ chapter, scenes }, i) => {
      const parts = [`# ${chapter.title}`];
      if (chapter.summary) parts.push(`<!-- Summary: ${chapter.summary.replace(/-->/g, '—>')} -->`);
      scenes.forEach((s, si) => {
        if (scenes.length > 1) parts.push(`## ${s.title}`);
        else if (si > 0) parts.push('* * *');
        parts.push(docToMarkdown(s.content));
      });
      files[`${root}/${safeName(book.title)}/${String(i + 1).padStart(2, '0')} - ${safeName(chapter.title)}.md`] = strToU8(parts.join('\n\n') + '\n');
    });
  }
  const refs = data.references.filter((r) => !r.archivedAt);
  for (const r of refs) files[`${root}/References/${safeName(REFERENCE_TYPE_LABELS[r.type])}/${safeName(r.name)}.md`] = strToU8(referenceMarkdown(r, refs));
  for (const n of data.notes.filter((n) => !n.archivedAt)) {
    files[`${root}/Notes/${safeName(n.title)}.md`] = strToU8(`# ${n.title}\n\n${n.url ? `Source: ${n.url}\n\n` : ''}${n.body}\n`);
  }
  const threads = data.plotThreads.filter((t) => !t.archivedAt);
  if (threads.length) {
    files[`${root}/Plot Threads.md`] = strToU8(
      '# Plot threads\n\n' + threads.map((t) => `## ${t.name} (${t.status})\n\n${t.description}\n\n**Stakes:** ${t.stakes}\n\n**Resolution:** ${t.resolution}`).join('\n\n') + '\n',
    );
  }
  const events = chronological(data.timelineEvents.filter((e) => !e.archivedAt));
  if (events.length) {
    files[`${root}/Timeline.md`] = strToU8('# Timeline\n\n' + events.map((e) => `- **${e.when || 'Undated'}** — ${e.title}${e.description ? `: ${e.description}` : ''}`).join('\n') + '\n');
  }
  return zipSync(files);
}

/** The whole book, or only the chapter `chapterId` (then without the title page and book pages). */
function manuscriptPart(data: ProjectData, bookId: string, chapterId?: string) {
  const m = bookManuscript(data, bookId);
  if (!chapterId) return m;
  const one = m.chapters.filter((c) => c.chapter.id === chapterId);
  if (!one.length) throw new Error('Chapter not found');
  return { ...m, chapters: one };
}

/** Plain-text manuscript for a book, or for one of its chapters. */
export async function exportText(projectId: string, bookId: string, pages: ExtraPages = NO_PAGES, chapterId?: string): Promise<string> {
  const data = await collectProject(projectId);
  const { book, chapters } = manuscriptPart(data, bookId, chapterId);
  const out = chapterId ? [] : [book.title.toUpperCase(), book.subtitle, ''].filter((x, i) => x || i === 2);
  const { front, back } = extraPageList(chapterId ? NO_PAGES : pages);
  for (const p of front) out.push('', p.text, '');
  for (const { chapter, scenes } of chapters) {
    out.push('', '', chapter.title, '');
    scenes.forEach((s, i) => {
      if (i > 0) out.push('', '* * *', '');
      out.push(s.plainText);
    });
  }
  for (const p of back) out.push('', '', p.title.toUpperCase(), '', p.text);
  return out.join('\n').replace(/\n{4,}/g, '\n\n\n').replace(/^\n+/, '') + '\n';
}

/** DOCX manuscript for a book (standard manuscript-style: chapters start on a new page), or for one of its chapters. */
export async function exportDocx(projectId: string, bookId: string, pages: ExtraPages = NO_PAGES, chapterId?: string): Promise<Blob> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, PageBreak } = await import('docx');
  const data = await collectProject(projectId);
  const { book, chapters } = manuscriptPart(data, bookId, chapterId);

  const runs = (n: PmNode): InstanceType<typeof TextRun>[] => {
    if (n.type === 'text') {
      const m = n.marks?.map((x) => x.type) ?? [];
      return [new TextRun({ text: n.text ?? '', bold: m.includes('bold'), italics: m.includes('italic'), underline: m.includes('underline') ? {} : undefined, strike: m.includes('strike') })];
    }
    if (n.type === 'hardBreak') return [new TextRun({ text: '', break: 1 })];
    return (n.content ?? []).flatMap(runs);
  };

  const paras: InstanceType<typeof Paragraph>[] = [];
  const blocks = (n: PmNode, quote = false) => {
    switch (n.type) {
      case 'paragraph':
        paras.push(new Paragraph({ children: runs(n), indent: quote ? { left: 720, right: 720 } : { firstLine: 360 }, spacing: { line: 480 } }));
        break;
      case 'heading':
        paras.push(new Paragraph({ children: runs(n), heading: HeadingLevel.HEADING_2 }));
        break;
      case 'horizontalRule':
        paras.push(new Paragraph({ children: [new TextRun('* * *')], alignment: AlignmentType.CENTER, spacing: { before: 240, after: 240 } }));
        break;
      case 'blockquote':
        (n.content ?? []).forEach((c) => blocks(c, true));
        break;
      default:
        (n.content ?? []).forEach((c) => blocks(c, quote));
    }
  };

  if (!chapterId) paras.push(new Paragraph({ children: [new TextRun({ text: book.title, size: 48, bold: true })], alignment: AlignmentType.CENTER, spacing: { before: 3000 } }));
  if (book.subtitle && !chapterId) paras.push(new Paragraph({ children: [new TextRun({ text: book.subtitle, size: 32 })], alignment: AlignmentType.CENTER }));
  const textParas = (text: string, italics = false, center = false) =>
    text
      .trim()
      .split(/\n+/)
      .map((line) => new Paragraph({ children: [new TextRun({ text: line, italics })], alignment: center ? AlignmentType.CENTER : undefined, spacing: { line: 480 } }));
  const { front, back } = extraPageList(chapterId ? NO_PAGES : pages);
  for (const p of front) {
    paras.push(new Paragraph({ children: [new PageBreak()] }));
    paras.push(new Paragraph({ text: '', spacing: { before: 2400 } }));
    paras.push(...textParas(p.text, true, true));
  }
  for (const { chapter, scenes } of chapters) {
    if (!chapterId) paras.push(new Paragraph({ children: [new PageBreak()] }));
    paras.push(new Paragraph({ text: chapter.title, heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER, spacing: { before: 1200, after: 600 } }));
    scenes.forEach((s, i) => {
      if (i > 0) paras.push(new Paragraph({ children: [new TextRun('* * *')], alignment: AlignmentType.CENTER, spacing: { before: 240, after: 240 } }));
      ((s.content as PmNode).content ?? []).forEach((n) => blocks(n));
    });
  }
  for (const p of back) {
    paras.push(new Paragraph({ children: [new PageBreak()] }));
    paras.push(new Paragraph({ text: p.title, heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER, spacing: { before: 1200, after: 600 } }));
    paras.push(...textParas(p.text));
  }
  const doc = new Document({
    creator: 'AuthorDesk',
    title: chapterId ? `${book.title}: ${chapters[0].chapter.title}` : book.title,
    styles: { default: { document: { run: { font: 'Times New Roman', size: 24 } } } },
    sections: [{ children: paras }],
  });
  return Packer.toBlob(doc);
}

/** The book's plan as a Word file: chapter and scene summaries, details and plan points (☐ to do, ☑ done). */
export async function exportOutlineDocx(projectId: string, bookId: string): Promise<Blob> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } = await import('docx');
  const data = await collectProject(projectId);
  const { book, chapters } = bookManuscript(data, bookId);
  const outline = buildOutline(chapters, data.references);
  const paras: InstanceType<typeof Paragraph>[] = [];
  const lines = (list: PlanLine[], indent = 0) => {
    for (const l of list)
      paras.push(
        l.kind === 'point'
          ? new Paragraph({ children: [new TextRun({ text: `${l.done ? '☑' : '☐'}  ${l.text}`, color: l.done ? '777777' : undefined })], indent: { left: indent + 360, hanging: 360 }, spacing: { after: 60 } })
          : new Paragraph({ children: [new TextRun(l.text)], indent: { left: indent }, spacing: { after: 120 } }),
      );
  };
  paras.push(new Paragraph({ children: [new TextRun({ text: book.title, size: 40, bold: true })], alignment: AlignmentType.CENTER }));
  paras.push(new Paragraph({ children: [new TextRun({ text: 'Outline', size: 28 })], alignment: AlignmentType.CENTER, spacing: { after: 120 } }));
  if (outline.points)
    paras.push(new Paragraph({ children: [new TextRun({ text: `${outline.done} of ${outline.points} plan points done`, italics: true, color: '555555' })], alignment: AlignmentType.CENTER, spacing: { after: 360 } }));
  for (const c of outline.chapters) {
    paras.push(new Paragraph({ text: c.title, heading: HeadingLevel.HEADING_1, spacing: { before: 360, after: 120 } }));
    if (!c.summary.length && !c.scenes.length) paras.push(new Paragraph({ children: [new TextRun({ text: 'No summary or plan yet.', italics: true, color: '777777' })] }));
    lines(c.summary);
    for (const s of c.scenes) {
      paras.push(new Paragraph({ text: s.title, heading: HeadingLevel.HEADING_3, spacing: { before: 200, after: 40 } }));
      paras.push(new Paragraph({ children: [new TextRun({ text: s.details, size: 18, color: '666666' })], spacing: { after: 80 } }));
      lines(s.summary, 360);
      lines(s.notes, 360);
      if (s.inText.length) {
        paras.push(new Paragraph({ children: [new TextRun({ text: 'Plan typed in the text:', italics: true, color: '666666' })], indent: { left: 360 }, spacing: { after: 40 } }));
        lines(s.inText, 360);
      }
    }
  }
  const doc = new Document({
    creator: 'AuthorDesk',
    title: `${book.title}: outline`,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [{ children: paras }],
  });
  return Packer.toBlob(doc);
}

function csvCell(v: string): string {
  const s = v.replace(/\r?\n/g, ' ');
  // Prevent spreadsheet formula injection.
  const safe = /^[=+\-@\t]/.test(s) ? `'${s}` : s;
  return /[",]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** CSV of reference entries (one row per entry, union of all template and custom fields). */
export async function exportReferencesCsv(projectId: string): Promise<string> {
  const data = await collectProject(projectId);
  const refs = data.references.filter((r) => !r.archivedAt).sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  const fieldKeys = [...new Set(refs.flatMap((r) => Object.keys(r.fields)))];
  const header = ['id', 'type', 'name', 'aliases', 'summary', 'status', 'tags', 'favorite', ...fieldKeys, 'notes'];
  const rows = refs.map((r) => [r.id, r.type, r.name, r.aliases.join('; '), r.summary, r.status, r.tags.join('; '), r.favorite ? 'yes' : '', ...fieldKeys.map((k) => r.fields[k] ?? ''), r.notes]);
  return '﻿' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
