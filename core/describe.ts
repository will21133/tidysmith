// Plain-language descriptions of steps, for the step list and for a methods section.
import type { Step } from './model.ts';

type Lang = 'en' | 'zh';

const q = (s: string, lang: Lang) => (lang === 'zh' ? `“${s}”` : `“${s}”`);
const list = (cols: string[], lang: Lang) => {
  if (!cols.length) return lang === 'zh' ? '所有列' : 'all columns';
  const shown = cols.slice(0, 4).map((c) => q(c, lang)).join(lang === 'zh' ? '、' : ', ');
  const more = cols.length > 4 ? (lang === 'zh' ? ` 等 ${cols.length} 列` : ` and ${cols.length - 4} more`) : '';
  return shown + more;
};

const TESTS: Record<string, [string, string]> = {
  equals: ['is', '等于'],
  not_equals: ['is not', '不等于'],
  contains: ['contains', '包含'],
  not_contains: ['does not contain', '不包含'],
  starts_with: ['starts with', '开头是'],
  ends_with: ['ends with', '结尾是'],
  matches: ['matches', '匹配'],
  empty: ['is empty', '为空'],
  not_empty: ['is not empty', '不为空'],
  gt: ['>', '>'],
  ge: ['≥', '≥'],
  lt: ['<', '<'],
  le: ['≤', '≤'],
  is_number: ['is a number', '是数字'],
  not_number: ['is not a number', '不是数字'],
};

/** Short title of a step, as shown in the step list. */
export function stepTitle(s: Step, lang: Lang): string {
  const zh = lang === 'zh';
  switch (s.op) {
    case 'trim':
      return zh ? `去除首尾空格${s.collapse ? '和多余空格' : ''}：${list(s.columns, lang)}` : `Trim ${s.collapse ? 'and collapse ' : ''}spaces in ${list(s.columns, lang)}`;
    case 'case': {
      const m = { lower: ['lower case', '小写'], upper: ['UPPER CASE', '大写'], title: ['Title Case', '首字母大写'], sentence: ['Sentence case', '句首大写'] }[s.mode];
      return zh ? `${list(s.columns, lang)} 改为${m[1]}` : `${list(s.columns, lang)} to ${m[0]}`;
    }
    case 'replace': {
      const how = s.regex ? (zh ? '（正则）' : ' (regex)') : '';
      return zh
        ? `在${list(s.columns, lang)}中把 ${q(s.find, lang)} 替换为 ${q(s.replace, lang)}${how}${s.wholeCell ? '（整个单元格）' : ''}`
        : `Replace ${q(s.find, lang)} with ${q(s.replace, lang)}${how}${s.wholeCell ? ' (whole cell)' : ''} in ${list(s.columns, lang)}`;
    }
    case 'missing':
      return zh ? `把 ${s.tokens.slice(0, 5).join(' ')}${s.tokens.length > 5 ? ' 等' : ''} 视为空值：${list(s.columns, lang)}` : `Treat ${s.tokens.slice(0, 5).join(' ')}${s.tokens.length > 5 ? ' …' : ''} as empty in ${list(s.columns, lang)}`;
    case 'to_number': {
      const dec = s.decimal === 'auto' ? '' : zh ? `，小数点为 ${q(s.decimal, lang)}` : `, decimal mark ${q(s.decimal, lang)}`;
      const pct = s.percent === 'fraction' ? (zh ? '，百分数转为小数' : ', percentages as fractions') : '';
      return zh ? `${list(s.columns, lang)} 转为数字${dec}${pct}` : `Convert ${list(s.columns, lang)} to numbers${dec}${pct}`;
    }
    case 'to_date': {
      const ord = s.order === 'auto' ? '' : zh ? `，按 ${s.order} 顺序` : `, read as ${s.order}`;
      return zh ? `${list(s.columns, lang)} 转为日期（YYYY-MM-DD）${ord}` : `Convert ${list(s.columns, lang)} to dates (YYYY-MM-DD)${ord}`;
    }
    case 'to_text':
      return zh ? `${list(s.columns, lang)} 转为文字` : `Convert ${list(s.columns, lang)} to text`;
    case 'fill':
      return s.mode === 'value'
        ? zh ? `用 ${q(s.value, lang)} 填充空值：${list(s.columns, lang)}` : `Fill empty cells in ${list(s.columns, lang)} with ${q(s.value, lang)}`
        : zh ? `${list(s.columns, lang)} 的空值${s.mode === 'down' ? '向下' : '向上'}填充` : `Fill empty cells in ${list(s.columns, lang)} ${s.mode === 'down' ? 'down' : 'up'}`;
    case 'map_values': {
      const n = s.mapping.reduce((k, m) => k + m.from.length, 0);
      if (s.mapping.length === 1)
        return zh ? `把 ${q(s.column, lang)} 中的 ${s.mapping[0].from.slice(0, 3).map((x) => q(x, lang)).join('、')}${n > 3 ? ' 等' : ''} 统一为 ${q(s.mapping[0].to, lang)}` : `In ${q(s.column, lang)}, change ${s.mapping[0].from.slice(0, 3).map((x) => q(x, lang)).join(', ')}${n > 3 ? ' …' : ''} to ${q(s.mapping[0].to, lang)}`;
      const shown = s.mapping.slice(0, 3).map((m) => `${m.from.slice(0, 2).map((x) => q(x, lang)).join(zh ? '、' : ', ')}${m.from.length > 2 ? '…' : ''} → ${q(m.to, lang)}`).join(zh ? '；' : '; ');
      const more = s.mapping.length > 3 ? (zh ? `；等 ${s.mapping.length} 组` : `; ${s.mapping.length} groups in all`) : '';
      return zh ? `统一 ${q(s.column, lang)} 中的写法：${shown}${more}` : `Merge spellings in ${q(s.column, lang)}: ${shown}${more}`;
    }
    case 'set_cell': {
      const was = s.was === undefined ? '' : zh ? `（原为 ${q(String(s.was ?? ''), lang)}）` : ` (was ${q(String(s.was ?? ''), lang)})`;
      return zh ? `将 ${q(s.column, lang)} 中${s.row >= 1_000_000 ? '后来加入的一行' : `原始数据第 ${s.row + 1} 行`}改为 ${q(String(s.value ?? ''), lang)}${was}` : `Set ${q(s.column, lang)} in ${s.row >= 1_000_000 ? 'an added row' : `original row ${s.row + 1}`} to ${q(String(s.value ?? ''), lang)}${was}`;
    }
    case 'drop_empty_rows':
      return zh ? '删除空行' : 'Remove empty rows';
    case 'dedupe':
      return zh
        ? `删除重复行（${s.columns.length ? `按${list(s.columns, lang)}` : '整行比较'}，保留${s.keep === 'first' ? '第一条' : '最后一条'}${s.ignoreCase ? '，不区分大小写' : ''}）`
        : `Remove duplicate rows (${s.columns.length ? `by ${list(s.columns, lang)}` : 'whole row'}, keep ${s.keep}${s.ignoreCase ? ', ignoring case' : ''})`;
    case 'filter': {
      const [en, cn] = TESTS[s.test];
      const needs = !['empty', 'not_empty', 'is_number', 'not_number'].includes(s.test);
      const cond = zh ? `${q(s.column, lang)} ${cn}${needs ? ' ' + q(s.value, lang) : ''}` : `${q(s.column, lang)} ${en}${needs ? ' ' + q(s.value, lang) : ''}`;
      return zh ? `${s.action === 'keep' ? '只保留' : '删除'} ${cond} 的行` : `${s.action === 'keep' ? 'Keep only' : 'Remove'} rows where ${cond}`;
    }
    case 'sort':
      return zh ? `按 ${q(s.column, lang)} ${s.descending ? '降序' : '升序'}排序` : `Sort by ${q(s.column, lang)} ${s.descending ? 'descending' : 'ascending'}`;
    case 'split':
      return zh ? `按 ${q(s.separator, lang)} 拆分 ${q(s.column, lang)}` : `Split ${q(s.column, lang)} at ${q(s.separator, lang)}`;
    case 'merge':
      return zh ? `合并 ${list(s.columns, lang)} 为 ${q(s.name, lang)}` : `Merge ${list(s.columns, lang)} into ${q(s.name, lang)}`;
    case 'join': {
      const keys = s.on.map((k) => (k.here === k.there ? q(k.here, lang) : `${q(k.here, lang)} = ${q(k.there, lang)}`)).join(zh ? '、' : ' and ');
      const what = s.take.length ? list(s.take, lang) : zh ? '所有列' : 'all columns';
      const size = zh ? `${s.other.rows.length} 行` : `${s.other.rows.length} rows`;
      const kind = { left: ['', ''], both: [', keeping only rows found in both tables', '，只保留两张表都有的行'], all: [', and add the rows found only there', '，并加上只在那张表里有的行'] }[s.kind];
      const many = s.many === 'all' ? [', repeating rows with several matches', '，多个对应时逐一列出'] : ['', ''];
      const exact = s.match === 'exact' ? [', exact match', '，须完全一致'] : ['', ''];
      return zh ? `按 ${keys} 从${q(s.other.name, lang)}（${size}）带入${what}${kind[1]}${many[1]}${exact[1]}` : `Look up ${what} in ${q(s.other.name, lang)} (${size}) by ${keys}${kind[0]}${many[0]}${exact[0]}`;
    }
    case 'append':
      return zh ? `在下面接上${q(s.other.name, lang)}的 ${s.other.rows.length} 行` : `Add the ${s.other.rows.length} rows of ${q(s.other.name, lang)} underneath`;
    case 'rename':
      return zh ? `将 ${q(s.column, lang)} 重命名为 ${q(s.to, lang)}` : `Rename ${q(s.column, lang)} to ${q(s.to, lang)}`;
    case 'delete_columns':
      return zh ? `删除列 ${list(s.columns, lang)}` : `Delete ${list(s.columns, lang)}`;
    case 'move_column':
      return zh ? `将 ${q(s.column, lang)} 移到第 ${s.to + 1} 列` : `Move ${q(s.column, lang)} to position ${s.to + 1}`;
    case 'header_row':
      return zh ? `以第 ${s.row + 1} 行作为列名` : `Use row ${s.row + 1} as column names`;
  }
}

/** The whole recipe as a numbered Markdown list, for a methods section or an appendix. */
export function recipeMarkdown(name: string, sourceName: string, steps: Step[], lang: Lang, version: string): string {
  const zh = lang === 'zh';
  const lines = [zh ? `# 数据清洗步骤：${name}` : `# Data cleaning steps: ${name}`, ''];
  lines.push(zh ? `原始数据：${sourceName || '（无）'}。使用 Tidysmith ${version} 处理，原始文件未被修改。` : `Original data: ${sourceName || '(none)'}. Processed with Tidysmith ${version}; the original file was not changed.`, '');
  if (!steps.length) lines.push(zh ? '没有清洗步骤。' : 'No cleaning steps.');
  steps.forEach((s, i) => {
    lines.push(`${i + 1}. ${stepTitle(s, lang)}${s.note ? ` — ${s.note}` : ''}`);
  });
  return lines.join('\n') + '\n';
}
