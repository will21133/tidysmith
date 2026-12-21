// Automated check used by CI on the installed desktop app (TIDYSMITH_SELFTEST=1).
import { api } from './api.ts';
import { makeStep, sourceTable } from '../../core/model.ts';
import { applyRecipe } from '../../core/steps.ts';

export async function runSelftest() {
  const log = (step: string, ok: boolean, detail?: unknown) => api.selftest({ step, ok, detail: detail === undefined ? undefined : String(detail) }).catch(() => {});
  try {
    await new Promise((r) => setTimeout(r, 800));
    await log('start-page', !!document.querySelector('.home'), document.title);
    const info = await api.info();
    await log('info', true, `${info.version} ${info.platform}`);
    const p = await api.create({ example: true, lang: 'zh' });
    const { project, rev } = await api.get(p.id);
    const steps = [...project.steps, makeStep({ op: 'to_number', columns: ['月支出', '满意度', '每周时长'] }), makeStep({ op: 'to_date', columns: ['填写日期'] }), makeStep({ op: 'dedupe' })];
    const r = applyRecipe(sourceTable(project.source), steps);
    await log('clean', !r.failed && r.table.columns[3].values.filter((v) => typeof v === 'number').length >= 15, r.failed?.en ?? r.table.src.length);
    await api.patch(p.id, { steps, baseRev: rev });
    const csv = await api.export(p.id, { format: 'csv', lang: 'zh', fileName: 'selftest' });
    await log('export-csv', !!csv.path && (csv.rows ?? 0) > 10, csv.path);
    const xlsx = await api.export(p.id, { format: 'xlsx', lang: 'zh', fileName: 'selftest' });
    await log('export-xlsx', !!xlsx.path, xlsx.path);
    location.hash = `#/p/${p.id}`;
    await new Promise((r) => setTimeout(r, 1500));
    await log('editor', !!document.querySelector('.dgrid-cell'), document.querySelectorAll('.step-item').length);
    await log('done', true);
  } catch (e) {
    await log('error', false, (e as Error)?.message ?? e);
  }
}
