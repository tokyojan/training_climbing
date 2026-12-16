import React from 'react';

interface MarkdownContentProps {
  content: string;
  className?: string;
}

export function stripMarkdownPreview(md: string): string {
  return (md || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*_]{3,}\s*$/gm, ' ')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandCodePlaceholders(
  segment: string,
  codeSpans: string[],
  keyPrefix: string
): React.ReactNode[] {
  const parts = segment.split(/\u0000CODE_(\d+)\u0000/);
  const nodes: React.ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) {
      if (parts[i]) nodes.push(parts[i]);
    } else {
      const idx = Number(parts[i]);
      const rawCode = codeSpans[idx] ?? '';
      nodes.push(
        <code
          key={`${keyPrefix}-c-${i}`}
          className="rounded border border-slate-700/80 bg-slate-800/90 px-1.5 py-0.5 font-mono text-[0.86em] text-cyan-300"
        >
          {rawCode}
        </code>
      );
    }
  }
  return nodes;
}

function renderInlineNodes(
  text: string,
  codeSpans: string[],
  keyPrefix: string
): React.ReactNode {
  const tokenRe =
    /\[([^\]]+)\]\(([^)\s]+)\)|\*\*\*([\s\S]+?)\*\*\*|\*\*([\s\S]+?)\*\*|\*(?!\s)([^*\n]+?)(?<!\s)\*/g;

  const out: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let seq = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const before = text.slice(lastIndex, match.index);
      out.push(...expandCodePlaceholders(before, codeSpans, `${keyPrefix}-t-${seq}`));
    }

    const tokenKey = `${keyPrefix}-m-${seq++}`;
    if (match[1] !== undefined && match[2] !== undefined) {
      const href = match[2].trim();
      const safeHref = /^(https?:\/\/|\/)/i.test(href) ? href : '#';
      out.push(
        <a
          key={tokenKey}
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          className="text-cyan-300 underline decoration-cyan-500/50 hover:text-cyan-200"
        >
          {renderInlineNodes(match[1], codeSpans, tokenKey)}
        </a>
      );
    } else if (match[3] !== undefined) {
      out.push(
        <strong key={tokenKey} className="font-semibold text-white">
          <em className="italic">{renderInlineNodes(match[3], codeSpans, tokenKey)}</em>
        </strong>
      );
    } else if (match[4] !== undefined) {
      out.push(
        <strong key={tokenKey} className="font-semibold text-white">
          {renderInlineNodes(match[4], codeSpans, tokenKey)}
        </strong>
      );
    } else if (match[5] !== undefined) {
      out.push(
        <em key={tokenKey} className="italic text-slate-200">
          {renderInlineNodes(match[5], codeSpans, tokenKey)}
        </em>
      );
    }

    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    out.push(...expandCodePlaceholders(text.slice(lastIndex), codeSpans, `${keyPrefix}-end`));
  }

  return out.length === 1 ? out[0] : out;
}

function renderInline(raw: string, keyPrefix: string): React.ReactNode {
  const codeSpans: string[] = [];
  const tokenized = raw.replace(/`([^`]+)`/g, (_m, code: string) => {
    const id = codeSpans.length;
    codeSpans.push(code);
    return `\u0000CODE_${id}\u0000`;
  });
  return renderInlineNodes(tokenized, codeSpans, keyPrefix);
}

const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const HR_RE = /^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/;
const HEADING_RE = /^\s*(#{1,4})\s+(.+?)\s*#*\s*$/;
const LIST_ITEM_RE = /^(\s*)(?:(\d+)\.|([-*+]))\s+(.+)$/;

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableAlignments(sepLine: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(sepLine).map((cell) => {
    const t = cell.trim();
    const left = t.startsWith(':');
    const right = t.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

interface FlatListItem {
  indent: number;
  ordered: boolean;
  startNum: number;
  text: string;
}

interface ListNode {
  ordered: boolean;
  startNum: number;
  text: string;
  children: ListNode[];
}

function renderListTree(
  items: FlatListItem[],
  keyPrefix: string
): React.ReactNode {
  if (items.length === 0) return null;

  const buildGroups = (
    slice: FlatListItem[],
    baseIndent: number
  ): Array<{ ordered: boolean; startNum: number; nodes: ListNode[] }> => {
    const groups: Array<{ ordered: boolean; startNum: number; nodes: ListNode[] }> = [];
    let i = 0;
    while (i < slice.length) {
      const cur = slice[i];
      const itemIndent = cur.indent <= baseIndent ? cur.indent : baseIndent;
      const ordered = cur.ordered;
      const startNum = cur.startNum;
      const nodes: ListNode[] = [];

      while (i < slice.length) {
        const row = slice[i];
        if (row.indent > itemIndent) {
          // Attach deeper items to the last node if possible
          const childEnd = (() => {
            let j = i;
            while (j < slice.length && slice[j].indent > itemIndent) j++;
            return j;
          })();
          const childGroups = buildGroups(slice.slice(i, childEnd), slice[i].indent);
          if (nodes.length > 0) {
            for (const cg of childGroups) {
              nodes[nodes.length - 1].children.push(...cg.nodes);
            }
          } else {
            for (const cg of childGroups) {
              nodes.push(...cg.nodes);
            }
          }
          i = childEnd;
          continue;
        }
        if (row.indent < itemIndent || row.ordered !== ordered) {
          break;
        }
        nodes.push({
          ordered: row.ordered,
          startNum: row.startNum,
          text: row.text,
          children: [],
        });
        i++;
      }

      if (nodes.length > 0) {
        groups.push({ ordered, startNum, nodes });
      }
    }
    return groups;
  };

  const renderGroup = (
    group: { ordered: boolean; startNum: number; nodes: ListNode[] },
    gKey: string,
    depth: number
  ): React.ReactNode => {
    const Tag = group.ordered ? 'ol' : 'ul';
    const cls = group.ordered
      ? `${depth === 0 ? 'my-3' : 'my-1.5'} list-decimal space-y-1.5 pl-5 text-slate-200 marker:font-semibold marker:text-emerald-300`
      : `${depth === 0 ? 'my-3' : 'my-1.5'} list-disc space-y-1 pl-5 text-slate-300 marker:text-cyan-400`;

    return (
      <Tag
        key={gKey}
        start={group.ordered && group.startNum !== 1 ? group.startNum : undefined}
        className={cls}
      >
        {group.nodes.map((node, idx) => {
          const itemKey = `${gKey}-li-${idx}`;
          // Partition node.children back into ordered/unordered contiguous runs
          const childRuns: Array<{ ordered: boolean; startNum: number; nodes: ListNode[] }> = [];
          for (const ch of node.children) {
            const lastRun = childRuns[childRuns.length - 1];
            if (!lastRun || lastRun.ordered !== ch.ordered) {
              childRuns.push({ ordered: ch.ordered, startNum: ch.startNum, nodes: [ch] });
            } else {
              lastRun.nodes.push(ch);
            }
          }
          return (
            <li key={itemKey} className="leading-relaxed">
              <span>{renderInline(node.text, itemKey)}</span>
              {childRuns.map((run, rIdx) => renderGroup(run, `${itemKey}-c-${rIdx}`, depth + 1))}
            </li>
          );
        })}
      </Tag>
    );
  };

  const minIndent = Math.min(...items.map((x) => x.indent));
  const topGroups = buildGroups(items, minIndent);
  return topGroups.map((g, idx) => renderGroup(g, `${keyPrefix}-g-${idx}`, 0));
}

export const MarkdownContent: React.FC<MarkdownContentProps> = ({ content, className = '' }) => {
  const lines = (content || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockIdx = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    // 1. Fenced code block
    const fenceMatch = line.match(/^\s*```(.*)$/);
    if (fenceMatch) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre
          key={`b-${blockIdx++}`}
          className="my-3 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-200"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }

    // 2. Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push(<hr key={`b-${blockIdx++}`} className="my-5 border-slate-800" />);
      i++;
      continue;
    }

    // 3. Heading
    const headMatch = line.match(HEADING_RE);
    if (headMatch) {
      const level = headMatch[1].length;
      const hText = headMatch[2];
      const k = `b-${blockIdx++}`;
      const rendered = renderInline(hText, k);
      if (level === 1) {
        blocks.push(
          <h1 key={k} className="mt-5 mb-2.5 text-lg font-bold text-white first:mt-0">
            {rendered}
          </h1>
        );
      } else if (level === 2) {
        blocks.push(
          <h2
            key={k}
            className="mt-6 mb-3 border-b border-slate-800 pb-2 text-base font-bold text-white first:mt-0"
          >
            {rendered}
          </h2>
        );
      } else if (level === 3) {
        blocks.push(
          <h3 key={k} className="mt-4 mb-2 text-sm font-semibold text-emerald-300 first:mt-0">
            {rendered}
          </h3>
        );
      } else {
        blocks.push(
          <h4
            key={k}
            className="mt-3 mb-1.5 text-xs font-semibold uppercase tracking-wider text-cyan-300 first:mt-0"
          >
            {rendered}
          </h4>
        );
      }
      i++;
      continue;
    }

    // 4. GFM Table
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const headers = splitTableRow(line);
      const alignments = parseTableAlignments(lines[i + 1]);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      const tk = `b-${blockIdx++}`;
      const alignCls = (idx: number) =>
        alignments[idx] === 'right'
          ? 'text-right'
          : alignments[idx] === 'center'
          ? 'text-center'
          : 'text-left';

      blocks.push(
        <div
          key={tk}
          className="my-4 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/50"
        >
          <table className="w-full border-collapse text-xs">
            <thead className="border-b border-slate-800 bg-slate-900/90 text-slate-200">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={`${tk}-th-${hIdx}`}
                    className={`px-3 py-2.5 font-semibold ${alignCls(hIdx)}`}
                  >
                    {renderInline(h, `${tk}-th-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {bodyRows.map((row, rIdx) => (
                <tr key={`${tk}-tr-${rIdx}`} className="hover:bg-slate-900/40">
                  {headers.map((_, cIdx) => (
                    <td
                      key={`${tk}-td-${rIdx}-${cIdx}`}
                      className={`px-3 py-2 align-top text-slate-300 ${alignCls(cIdx)}`}
                    >
                      {renderInline(row[cIdx] ?? '', `${tk}-td-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // 5. Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const qk = `b-${blockIdx++}`;
      blocks.push(
        <blockquote
          key={qk}
          className="my-3 rounded-r-xl border-l-2 border-emerald-500/60 bg-emerald-500/5 py-2 pl-3.5 pr-3 text-slate-300"
        >
          {renderInline(quoteLines.join(' '), qk)}
        </blockquote>
      );
      continue;
    }

    // 6. Ordered & Unordered Lists (preserving numbering across blank-line-separated items)
    if (LIST_ITEM_RE.test(line)) {
      const flatItems: FlatListItem[] = [];
      while (i < lines.length) {
        const curLine = lines[i];
        const m = curLine.match(LIST_ITEM_RE);
        if (m) {
          flatItems.push({
            indent: m[1].replace(/\t/g, '  ').length,
            ordered: Boolean(m[2]),
            startNum: m[2] ? Number(m[2]) : 1,
            text: m[4].trim(),
          });
          i++;
          continue;
        }
        if (!curLine.trim()) {
          // Peek past contiguous blank lines: stay in list if next non-blank line is another item
          let peek = i + 1;
          while (peek < lines.length && !lines[peek].trim()) peek++;
          if (peek < lines.length && LIST_ITEM_RE.test(lines[peek])) {
            i = peek;
            continue;
          }
          break;
        }
        // Indented continuation line for previous list item
        if (/^\s{2,}\S/.test(curLine) && flatItems.length > 0) {
          flatItems[flatItems.length - 1].text += ` ${curLine.trim()}`;
          i++;
          continue;
        }
        break;
      }
      blocks.push(
        <React.Fragment key={`b-${blockIdx++}`}>
          {renderListTree(flatItems, `b-${blockIdx}`)}
        </React.Fragment>
      );
      continue;
    }

    // 7. Paragraph
    const paraLines: string[] = [line.trim()];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !HR_RE.test(lines[i]) &&
      !HEADING_RE.test(lines[i]) &&
      !LIST_ITEM_RE.test(lines[i]) &&
      !/^\s*```/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    const pk = `b-${blockIdx++}`;
    blocks.push(
      <p key={pk} className="my-2.5 leading-relaxed text-slate-200 first:mt-0 last:mb-0">
        {renderInline(paraLines.join(' '), pk)}
      </p>
    );
  }

  return <div className={`space-y-1 ${className}`}>{blocks}</div>;
};
