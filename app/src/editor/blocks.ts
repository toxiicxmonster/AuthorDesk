import type { Node as PmNode } from '@tiptap/pm/model';

export interface TextBlock {
  /** Position of the first character of the block's inline content. */
  pos: number;
  text: string;
}

/**
 * Collect textblocks with a 1:1 mapping between string offsets and document positions.
 * Leaf inline nodes (hard breaks) are rendered as a single "\n" so offsets stay aligned.
 */
/** Indexes (into collectTextBlocks) of the textblocks that start a new section: the first one after each page-break rule. */
export function sectionStarts(doc: PmNode): Set<number> {
  const starts = new Set<number>();
  let n = 0;
  doc.descendants((node) => {
    if (node.type.name === 'horizontalRule') starts.add(n);
    if (node.isTextblock) {
      n++;
      return false;
    }
    return true;
  });
  return starts;
}

export function collectTextBlocks(doc: PmNode): TextBlock[] {
  const blocks: TextBlock[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      blocks.push({ pos: pos + 1, text: node.textBetween(0, node.content.size, undefined, '\n') });
      return false;
    }
    return true;
  });
  return blocks;
}
