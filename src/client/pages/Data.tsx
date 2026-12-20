import { useEffect, useState, type ReactNode } from 'react';
import { DAY_TYPES, MEAL_NAMES, MEALS, type Meal, type MealRecord } from '../../shared/types.ts';
import type { Permission } from '../../shared/permissions.ts';
import { addDays } from '../../shared/dates.ts';
import { api, errorText, fieldErrors } from '../api.ts';
import { Confirm, DataTable, Field, Loading, Modal, PageHead, PermButton, useAction, useApi, useApp, type Col } from '../ui.tsx';
import { dateLabel, inr, num } from '../format.ts';

const TABS = [
  ['records', 'Daily records'], ['calendar', 'Calendar'], ['menu', 'Weekly menu'], ['dishes', 'Dishes'], ['recipes', 'Recipes'],
  ['ingredients', 'Ingredients'], ['suppliers', 'Suppliers'], ['import', 'Import / export'],
] as const;
type Tab = (typeof TABS)[number][0];
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ---------- generic master-data editor ----------
type FieldSpec = { key: string; label: string; type: 'text' | 'number' | 'select' | 'date' | 'multi'; options?: { v: string; l: string }[]; step?: number; readOnlyOnEdit?: boolean; hint?: string };

function EntityEditor<T extends { id: string }>({ entity, cols, fields, blank, url, title, help }: {
  entity: string; cols: Col<T>[]; fields: FieldSpec[]; blank: Record<string, unknown>; url?: string; title: string; help?: ReactNode;
}) {
  const { data, error, reload } = useApi<T[]>(url ?? `/api/master/${entity}`);
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<{ row: Record<string, unknown>; id: string | null } | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [del, setDel] = useState<T | null>(null);
  const perm = `${entity}:write` as Permission;
  if (!data) return <Loading error={error} onRetry={reload} />;
  const save = async () => {
    if (!edit) return;
    const body: Record<string, unknown> = {};
    for (const f of fields) body[f.key] = edit.row[f.key];
    try {
      if (edit.id) await run(() => api('PUT', `/api/master/${entity}/${edit.id}`, body), 'Saved');
      else await run(() => api('POST', `/api/master/${entity}`, body), 'Created');
      setEdit(null); setErrs({});
    } catch (e) { setErrs(fieldErrors(e)); }
  };
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>{title} ({data.length})</h2><div className="spacer" />
        <a className="btn small" href={`/api/export/${entity}`} download>Export CSV</a>
        <PermButton perm={perm} className="small primary" onClick={() => { setErrs({}); setEdit({ row: { ...blank }, id: null }); }}>Add</PermButton>
      </div>
      {help && <p className="muted small">{help}</p>}
      <DataTable rows={data} rowKey={(r) => r.id} max={60}
        cols={[...cols, {
          key: 'act', label: '', render: (r) => (
            <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
              <PermButton perm={perm} className="small" onClick={() => { setErrs({}); setEdit({ row: { ...(r as unknown as Record<string, unknown>) }, id: r.id }); }}>Edit</PermButton>
              <PermButton perm={perm} className="small danger" onClick={() => setDel(r)}>Delete</PermButton>
            </div>
          ),
        }]} />
      {edit && (
        <Modal title={`${edit.id ? 'Edit' : 'Add'} ${title.toLowerCase().replace(/s$/, '')}${edit.id ? ` ${edit.id}` : ''}`} onClose={() => setEdit(null)}
          footer={<><button onClick={() => setEdit(null)}>Cancel</button><button className="primary" disabled={busy} onClick={save}>Save</button></>}>
          <div className="form-grid">
            {fields.map((f) => {
              const v = edit.row[f.key];
              const set = (x: unknown) => setEdit({ ...edit, row: { ...edit.row, [f.key]: x } });
              const ro = !!(f.readOnlyOnEdit && edit.id);
              return (
                <Field key={f.key} label={f.label} error={errs[f.key]} hint={f.hint}>
                  {f.type === 'select' ? (
                    <select value={String(v ?? '')} disabled={ro} onChange={(e) => set(f.key === 'weekday' ? Number(e.target.value) : e.target.value)} className={errs[f.key] ? 'invalid' : ''}>
                      <option value="">Choose…</option>
                      {f.options!.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                    </select>
                  ) : f.type === 'multi' ? (
                    <div className="row">{f.options!.map((o) => {
                      const arr = (v as string[]) ?? [];
                      return <label key={o.v} className="row small" style={{ gap: 4, fontWeight: 400 }}><input type="checkbox" checked={arr.includes(o.v)} onChange={(e) => set(e.target.checked ? [...arr, o.v] : arr.filter((x) => x !== o.v))} />{o.l}</label>;
                    })}</div>
                  ) : (
                    <input type={f.type} step={f.step} disabled={ro} value={String(v ?? '')} className={errs[f.key] ? 'invalid' : ''}
                      onChange={(e) => set(e.target.value)} />
                  )}
                </Field>
              );
            })}
          </div>
          {errs._ && <p className="err">{errs._}</p>}
        </Modal>
      )}
      {del && <Confirm title={`Delete ${del.id}?`} text="The deletion is recorded in the audit log. Records still in use cannot be deleted." confirmLabel="Delete" danger
        onConfirm={() => { run(() => api('DELETE', `/api/master/${entity}/${del.id}`), `${del.id} deleted`).catch(() => undefined); }} onClose={() => setDel(null)} />}
    </div>
  );
}

// ---------- daily records ----------
interface Served { date: string; meal: Meal; mainDishId: string | null; dishes: { id: string; name: string; plannedKg: number | null }[]; existing: MealRecord | null }

function RecordForm() {
  const { meta } = useApp();
  const { run, busy } = useAction();
  const [date, setDate] = useState(meta.today);
  const [meal, setMeal] = useState<Meal>('B');
  const served = useApi<Served>(date <= meta.today && date >= addDays(meta.today, -60) ? `/api/menu/served?date=${date}&meal=${meal}` : null);
  const [f, setF] = useState<{ actualCovers: string; shortfallCovers: string; kg: Record<string, string> }>({ actualCovers: '', shortfallCovers: '0', kg: {} });
  const [errs, setErrs] = useState<Record<string, string>>({});
  useEffect(() => {
    const s = served.data;
    if (!s) return;
    const ex = s.existing;
    setF({
      actualCovers: ex ? String(ex.actualCovers) : '', shortfallCovers: ex ? String(ex.shortfallCovers) : '0',
      kg: Object.fromEntries(s.dishes.map((d) => [d.id, String(ex?.dishes.find((x) => x.dishId === d.id)?.preparedKg ?? d.plannedKg ?? '')])),
    });
    setErrs({});
  }, [served.data]);
  const s = served.data;
  const submit = async () => {
    if (!s || !s.mainDishId) return;
    try {
      await run(() => api('POST', '/api/records', {
        date, meal, mainDishId: s.mainDishId, actualCovers: f.actualCovers, shortfallCovers: f.shortfallCovers,
        dishes: s.dishes.map((d) => ({ dishId: d.id, preparedKg: f.kg[d.id] ?? '' })),
      }), `${MEAL_NAMES[meal]} ${dateLabel(date, false)} saved`);
    } catch (e) { setErrs(fieldErrors(e)); }
  };
  return (
    <div className="card">
      <h2>Record a meal</h2>
      <p className="muted small">After service: enter how many diners ate, how many were turned away or served substitutes, and what was cooked. Leftovers go in Waste.</p>
      <div className="form-grid">
        <Field label="Date"><input type="date" value={date} max={meta.today} min={addDays(meta.today, -60)} onChange={(e) => e.target.value && setDate(e.target.value)} /></Field>
        <Field label="Meal"><select value={meal} onChange={(e) => setMeal(e.target.value as Meal)}>{MEALS.map((m) => <option key={m} value={m}>{MEAL_NAMES[m]}</option>)}</select></Field>
        <Field label="Diners served (covers)" error={errs.actualCovers ?? (errs._?.includes('covers') ? errs._ : undefined)}><input type="number" min={0} value={f.actualCovers} onChange={(e) => setF({ ...f, actualCovers: e.target.value })} className={errs.actualCovers ? 'invalid' : ''} /></Field>
        <Field label="Short / turned away" error={errs.shortfallCovers}><input type="number" min={0} value={f.shortfallCovers} onChange={(e) => setF({ ...f, shortfallCovers: e.target.value })} /></Field>
      </div>
      {!s && <Loading error={served.error} />}
      {s && (
        <>
          {s.existing && <p className="notice" style={{ marginTop: 10 }}>A record already exists for this meal; saving will update it (logged in the audit trail).</p>}
          <table style={{ marginTop: 10 }}>
            <thead><tr><th>Dish served</th><th className="num">Planned kg</th><th className="num">Prepared kg</th></tr></thead>
            <tbody>
              {s.dishes.map((d, i) => (
                <tr key={d.id}><td>{d.name}</td><td className="num muted">{num(d.plannedKg, 1)}</td>
                  <td className="num"><input type="number" min={0} step={0.5} aria-label={`${d.name} prepared kg`} value={f.kg[d.id] ?? ''} className={errs[`dishes.${i}.preparedKg`] ? 'invalid' : ''} onChange={(e) => setF({ ...f, kg: { ...f.kg, [d.id]: e.target.value } })} /></td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {errs._ && <p className="err">{errs._}</p>}
      <div className="row" style={{ marginTop: 12 }}><PermButton perm="records:write" className="primary" disabled={busy || !s} onClick={submit}>{s?.existing ? 'Update record' : 'Save record'}</PermButton></div>
    </div>
  );
}

function RecordsTab() {
  const { meta } = useApp();
  const [days, setDays] = useState(14);
  const { data, error, reload } = useApi<MealRecord[]>(`/api/records?from=${addDays(meta.today, -days)}&to=${meta.today}`);
  const dish = (id: string) => meta.lookups.dishes.find((d) => d.id === id)?.name ?? id;
  return (
    <div className="grid g-12">
      <RecordForm />
      <div className="card">
        <div className="row" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Recent records</h2><div className="spacer" />
          <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={14}>Last 14 days</option><option value={60}>Last 60 days</option><option value={365}>Last 12 months</option></select>
          <a className="btn small" href="/api/export/records" download>Export CSV</a></div>
        {!data ? <Loading error={error} onRetry={reload} /> : (
          <DataTable rows={data} rowKey={(r) => r.id}
            cols={[
              { key: 'date', label: 'Date', render: (r) => dateLabel(r.date, true) },
              { key: 'meal', label: 'Meal', render: (r) => MEAL_NAMES[r.meal] },
              { key: 'main', label: 'Main dish', render: (r) => dish(r.mainDishId) },
              { key: 'actualCovers', label: 'Served', num: true, render: (r) => num(r.actualCovers) },
              { key: 'cookedCovers', label: 'Cooked for', num: true, render: (r) => num(r.cookedCovers) },
              { key: 'shortfallCovers', label: 'Short', num: true, render: (r) => (r.shortfallCovers ? <span className="bad">{num(r.shortfallCovers)}</span> : '0') },
              { key: 'kg', label: 'Prepared', num: true, sort: (r) => r.dishes.reduce((a, d) => a + d.preparedKg, 0), render: (r) => `${num(r.dishes.reduce((a, d) => a + d.preparedKg, 0), 0)} kg` },
            ]} />
        )}
      </div>
    </div>
  );
}

// ---------- import / export ----------
interface ImportResult { dataset: string; header: string[]; total: number; valid: number; errors: { row: number; messages: string[] }[]; errorCount: number; committed: boolean; applied: number }
const IMPORT_HELP: Record<string, string> = {
  calendar: 'Columns: date (YYYY-MM-DD), dayType (normal, exam, holiday, event, vacation), enrolled, note. Existing dates are updated.',
  ingredients: 'Columns: id (ING-…), name, unit (kg, l, pcs), costPerUnit, shelfLifeDays, packSize, supplierId, leadTimeDays, storage (dry, chilled, frozen). Matching ids are updated.',
  waste: 'Columns: date, meal (B, L, D), dishId or ingredientId (optional), kg, reason (overproduction, plate, spoilage, prep, other), note.',
};

function ImportTab() {
  const { toast } = useApp();
  const { run, busy } = useAction();
  const [ds, setDs] = useState<'calendar' | 'ingredients' | 'waste'>('calendar');
  const [csv, setCsv] = useState('');
  const [res, setRes] = useState<ImportResult | null>(null);
  const perm: Permission = ds === 'calendar' ? 'calendar:write' : ds === 'ingredients' ? 'ingredients:write' : 'waste:write';
  const go = async (commit: boolean) => {
    try {
      const r = await run(() => api<ImportResult>('POST', `/api/import/${ds}`, { csv, commit }), commit ? 'Import committed' : undefined);
      if (r) setRes(r);
    } catch (e) { toast(errorText(e), 'error'); }
  };
  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2_000_000) { toast('File larger than 2 MB', 'error'); return; }
    file.text().then((t) => { setCsv(t); setRes(null); });
  };
  return (
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="card">
        <h2>Import CSV</h2>
        <div className="form-grid">
          <Field label="Dataset"><select value={ds} onChange={(e) => { setDs(e.target.value as typeof ds); setRes(null); }}><option value="calendar">Calendar</option><option value="ingredients">Ingredients</option><option value="waste">Waste log</option></select></Field>
          <Field label="CSV file"><input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} /></Field>
        </div>
        <p className="muted small">{IMPORT_HELP[ds]} Download the current data as a template from the export list.</p>
        <Field label="…or paste CSV"><textarea rows={8} value={csv} onChange={(e) => { setCsv(e.target.value); setRes(null); }} style={{ fontFamily: 'monospace', fontSize: 12 }} placeholder={'date,dayType,enrolled,note\n2027-01-15,event,1200,Sports day'} /></Field>
        <div className="row" style={{ marginTop: 10 }}>
          <PermButton perm={perm} disabled={busy || !csv.trim()} onClick={() => go(false)}>Validate (dry run)</PermButton>
          <PermButton perm={perm} className="primary" disabled={busy || !res || res.committed || res.valid === 0} onClick={() => go(true)} title={!res ? 'Validate first' : undefined}>{res && !res.committed ? `Import ${res.valid} valid row${res.valid === 1 ? '' : 's'}` : 'Import valid rows'}</PermButton>
        </div>
        {res && (
          <div style={{ marginTop: 12 }}>
            <p className={res.errorCount ? 'notice' : 'notice blue'}>{res.committed ? `Imported ${res.applied} row(s).` : `${res.valid} of ${res.total} rows are valid.`} {res.errorCount ? `${res.errorCount} row(s) have errors and ${res.committed ? 'were' : 'will be'} skipped.` : ''}</p>
            {res.errors.length > 0 && (
              <table><thead><tr><th className="num">Row</th><th>Problem</th></tr></thead>
                <tbody>{res.errors.map((e) => <tr key={e.row}><td className="num">{e.row}</td><td className="err">{e.messages.join('; ')}</td></tr>)}</tbody></table>
            )}
          </div>
        )}
      </div>
      <div className="card">
        <h2>Export CSV</h2>
        <p className="muted small">Files are UTF-8 with a "_SIMULATED" suffix. Cells that start with =, +, - or @ are prefixed with an apostrophe so spreadsheets do not run them as formulas.</p>
        <ul>
          {[['records', 'Daily meal records'], ['waste', 'Waste log'], ['forecast', 'Forecast (next days)'], ['plan', 'Tomorrow\'s production plan'], ['stock', 'Stock status'], ['calendar', 'Calendar'], ['ingredients', 'Ingredients'], ['suppliers', 'Suppliers'], ['dishes', 'Dishes'], ['recipes', 'Recipes'], ['audit', 'Audit log']].map(([k, l]) => (
            <li key={k} style={{ marginBottom: 6 }}><a href={`/api/export/${k}`} download>{l}</a></li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function DataPage({ sub }: { sub: string | null }) {
  const { meta } = useApp();
  const tab: Tab = (TABS.some(([id]) => id === sub) ? sub : 'records') as Tab;
  const dishOpts = meta.lookups.dishes.map((d) => ({ v: d.id, l: d.name }));
  const ingOpts = meta.lookups.ingredients.map((d) => ({ v: d.id, l: d.name }));
  const supOpts = meta.lookups.suppliers.map((d) => ({ v: d.id, l: d.name }));
  const dish = (id: string) => meta.lookups.dishes.find((d) => d.id === id)?.name ?? id;
  const ing = (id: string) => meta.lookups.ingredients.find((d) => d.id === id);
  const mealOpts = MEALS.map((m) => ({ v: m, l: MEAL_NAMES[m] }));

  return (
    <>
      <PageHead title="Data" sub="Master data and daily records that drive the forecast, plan and reorder calculations. All demo data is simulated." />
      <div className="tabs" role="tablist">
        {TABS.map(([id, l]) => <a key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} href={`#/data/${id}`}>{l}</a>)}
      </div>
      {tab === 'records' && <RecordsTab />}
      {tab === 'calendar' && (
        <EntityEditor<{ id: string; date: string; dayType: string; enrolled: number; note: string }> entity="calendar" title="Calendar days"
          url={`/api/master/calendar?from=${addDays(meta.today, -30)}&to=${addDays(meta.today, 120)}`}
          help="Exams, holidays, events and vacations change attendance. Days with no entry are treated as normal with the default enrolment. Showing 30 days back to 120 days ahead."
          blank={{ date: addDays(meta.today, 1), dayType: 'event', enrolled: meta.enrolled, note: '' }}
          fields={[{ key: 'date', label: 'Date', type: 'date', readOnlyOnEdit: true }, { key: 'dayType', label: 'Day type', type: 'select', options: DAY_TYPES.map((d) => ({ v: d, l: d })) }, { key: 'enrolled', label: 'Enrolled diners', type: 'number' }, { key: 'note', label: 'Note', type: 'text' }]}
          cols={[{ key: 'date', label: 'Date', render: (r) => dateLabel(r.date) }, { key: 'dayType', label: 'Day type' }, { key: 'enrolled', label: 'Enrolled', num: true, render: (r) => num(r.enrolled) }, { key: 'note', label: 'Note' }]} />
      )}
      {tab === 'menu' && (
        <EntityEditor<{ id: string; weekday: number; meal: Meal; mainDishId: string }> entity="menu" title="Menu slots"
          help="The rotating main dish for each weekday and meal. Fixed items (rice, roti, dal, tea…) are added automatically."
          blank={{ weekday: 1, meal: 'L', mainDishId: '' }}
          fields={[{ key: 'weekday', label: 'Weekday', type: 'select', options: WD.map((w, i) => ({ v: String(i), l: w })) }, { key: 'meal', label: 'Meal', type: 'select', options: mealOpts }, { key: 'mainDishId', label: 'Main dish', type: 'select', options: meta.lookups.dishes.filter((d) => d.role === 'main').map((d) => ({ v: d.id, l: d.name })) }]}
          cols={[{ key: 'weekday', label: 'Weekday', render: (r) => WD[r.weekday] }, { key: 'meal', label: 'Meal', sort: (r) => MEALS.indexOf(r.meal), render: (r) => MEAL_NAMES[r.meal] }, { key: 'mainDishId', label: 'Main dish', render: (r) => dish(r.mainDishId) }]} />
      )}
      {tab === 'dishes' && (
        <EntityEditor<{ id: string; name: string; role: string; meals: Meal[]; portionG: number; takeRate: number }> entity="dishes" title="Dishes"
          help="Take rate = share of diners who take the dish; portion = grams per serving. Planned kg = covers × take rate × portion."
          blank={{ name: '', role: 'main', meals: ['L'], portionG: 150, takeRate: 1 }}
          fields={[{ key: 'name', label: 'Name', type: 'text' }, { key: 'role', label: 'Role', type: 'select', options: [{ v: 'main', l: 'Rotating main' }, { v: 'fixed', l: 'Fixed item' }] }, { key: 'meals', label: 'Served at', type: 'multi', options: mealOpts }, { key: 'portionG', label: 'Portion (g)', type: 'number' }, { key: 'takeRate', label: 'Take rate (0–1)', type: 'number', step: 0.05 }]}
          cols={[{ key: 'name', label: 'Dish' }, { key: 'role', label: 'Role' }, { key: 'meals', label: 'Meals', render: (r) => r.meals.map((m) => MEAL_NAMES[m]).join(', ') }, { key: 'portionG', label: 'Portion', num: true, render: (r) => `${r.portionG} g` }, { key: 'takeRate', label: 'Take rate', num: true }]} />
      )}
      {tab === 'recipes' && (
        <EntityEditor<{ id: string; dishId: string; ingredientId: string; qtyPerPortion: number }> entity="recipes" title="Recipe lines"
          help="Raw ingredient per portion, in the ingredient's unit (kg, litre or pieces). Used to turn the plan into ingredient requirements."
          blank={{ dishId: '', ingredientId: '', qtyPerPortion: 0.05 }}
          fields={[{ key: 'dishId', label: 'Dish', type: 'select', options: dishOpts }, { key: 'ingredientId', label: 'Ingredient', type: 'select', options: ingOpts }, { key: 'qtyPerPortion', label: 'Quantity per portion', type: 'number', step: 0.001 }]}
          cols={[{ key: 'dishId', label: 'Dish', sort: (r) => dish(r.dishId), render: (r) => dish(r.dishId) }, { key: 'ingredientId', label: 'Ingredient', sort: (r) => ing(r.ingredientId)?.name ?? '', render: (r) => ing(r.ingredientId)?.name }, { key: 'qtyPerPortion', label: 'Per portion', num: true, render: (r) => `${r.qtyPerPortion} ${ing(r.ingredientId)?.unit ?? ''}` }]} />
      )}
      {tab === 'ingredients' && (
        <EntityEditor<{ id: string; name: string; unit: string; costPerUnit: number; shelfLifeDays: number; packSize: number; supplierId: string; leadTimeDays: number; storage: string }> entity="ingredients" title="Ingredients"
          help="Prices are illustrative (simulated), not market quotes. Pack size rounds suggested orders up."
          blank={{ name: '', unit: 'kg', costPerUnit: '', shelfLifeDays: 30, packSize: 1, supplierId: '', leadTimeDays: 1, storage: 'dry' }}
          fields={[{ key: 'name', label: 'Name', type: 'text' }, { key: 'unit', label: 'Unit', type: 'select', options: [{ v: 'kg', l: 'kg' }, { v: 'l', l: 'litre' }, { v: 'pcs', l: 'pieces' }] }, { key: 'costPerUnit', label: 'Cost per unit (₹)', type: 'number' }, { key: 'shelfLifeDays', label: 'Shelf life (days)', type: 'number' }, { key: 'packSize', label: 'Pack size', type: 'number' }, { key: 'supplierId', label: 'Supplier', type: 'select', options: supOpts }, { key: 'leadTimeDays', label: 'Lead time (days)', type: 'number' }, { key: 'storage', label: 'Storage', type: 'select', options: [{ v: 'dry', l: 'Dry' }, { v: 'chilled', l: 'Chilled' }, { v: 'frozen', l: 'Frozen' }] }]}
          cols={[{ key: 'name', label: 'Ingredient' }, { key: 'unit', label: 'Unit' }, { key: 'costPerUnit', label: 'Cost', num: true, render: (r) => inr(r.costPerUnit) }, { key: 'shelfLifeDays', label: 'Shelf life', num: true, render: (r) => `${r.shelfLifeDays} d` }, { key: 'packSize', label: 'Pack', num: true }, { key: 'supplierId', label: 'Supplier', render: (r) => supOpts.find((s) => s.v === r.supplierId)?.l ?? r.supplierId }, { key: 'leadTimeDays', label: 'Lead time', num: true, render: (r) => `${r.leadTimeDays} d` }, { key: 'storage', label: 'Storage' }]} />
      )}
      {tab === 'suppliers' && (
        <EntityEditor<{ id: string; name: string; category: string; phone: string; cutoffTime: string }> entity="suppliers" title="Suppliers"
          help="Fictional suppliers for the demo. Phone numbers are placeholders."
          blank={{ name: '', category: '', phone: '', cutoffTime: '16:00' }}
          fields={[{ key: 'name', label: 'Name', type: 'text' }, { key: 'category', label: 'Category', type: 'text' }, { key: 'phone', label: 'Phone', type: 'text' }, { key: 'cutoffTime', label: 'Order cut-off (HH:MM)', type: 'text' }]}
          cols={[{ key: 'name', label: 'Supplier' }, { key: 'category', label: 'Category' }, { key: 'phone', label: 'Phone' }, { key: 'cutoffTime', label: 'Cut-off' }]} />
      )}
      {tab === 'import' && <ImportTab />}
    </>
  );
}
