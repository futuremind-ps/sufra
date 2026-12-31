import { useCallback, useEffect, useState } from 'react';
import { api, downloadCsv, fmt, setToken, toMinor, token, CHANNEL_AR, STATION_AR, STATUS_AR, TABLE_STATUS_AR } from './api';

type Page = 'dashboard' | 'orders' | 'new-order' | 'order' | 'kitchen' | 'tables' | 'menu' | 'recipes' | 'stock' | 'reports' | 'settings';
let toastFn: (msg: string, error?: boolean) => void = () => undefined;
const toast = (m: string, e = false) => toastFn(m, e);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'حدث خطأ');

function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []): { data: T | null; error: string; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    fn().then((d) => { if (live) { setData(d); setError(''); } })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}
const Loading = () => <div className="loading">جارٍ التحميل…</div>;
const Empty = ({ text }: { text: string }) => <div className="empty">{text}</div>;
const Err = ({ text }: { text: string }) => <div className="empty" style={{ color: 'var(--red)' }}>{text}</div>;

// ------------------------------------------------------------------ landing / auth
function Landing({ go }: { go: (v: 'login' | 'register') => void }) {
  return (
    <div>
      <div className="hero">
        <h1>سفرة 🍽️</h1>
        <p>نظام تشغيل المطاعم العربي أولًا — الطاولات والمطبخ والفواتير في تدفق واحد، من طلب QR حتى تقرير إغلاق اليوم.</p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn saffron" onClick={() => go('register')}>أنشئ مطعمك مجانًا</button>
          <button className="btn ghost" style={{ color: '#faf6ee', borderColor: '#57534e' }} onClick={() => go('login')}>تسجيل الدخول</button>
        </div>
        <p className="small" style={{ color: '#a8a29e' }}>للتجربة: demo@sufra.app / demo1234 — بيانات خيالية للعرض فقط</p>
      </div>
      <div className="wrap">
        <div className="grid cols3">
          {[
            ['شاشة مطبخ KDS', 'تذاكر موجّهة حسب المحطة (مشاوي، قلي، بارد…) مع مؤقّتات وتنبيه تأخير وتقدير وقت تحضير.'],
            ['تكلفة وصفات حقيقية', 'تكلفة الحصة مع الهدر، نسبة تكلفة الطعام، وسعر مقترح من هدفك — وخصم مخزون تلقائي عند إغلاق الفاتورة.'],
            ['هندسة قائمة', 'تصنيف نجوم/حصان شغل/لغز/عبء من الشعبية × الهامش مع توصيات عربية لكل صنف.'],
            ['طلب من الطاولة بـ QR', 'قائمة عامة برمز QR؛ الزبون يطلب من طاولته والطلب يصل بانتظار قبولك ثم إلى المطبخ.'],
            ['فواتير وتقسيم', 'خصم وخدمة وضريبة (شاملة أو مضافة)، دفع مقسّم نقدي/بطاقة، تقسيم فاتورة وباقي دقيق.'],
            ['تقرير Z وإغلاق يوم', 'مبيعات حسب القناة والدفع والتصنيف، قابل للطباعة والتصدير CSV بالعربية.'],
          ].map(([t, d]) => (
            <div className="card feature" key={t}><b>{t}</b><p className="muted">{d}</p></div>
          ))}
        </div>
        <p className="muted small" style={{ textAlign: 'center', marginTop: '2rem' }}>
          سفرة Sufra — مشروع مفتوح المصدر من FutureMind Technologies · MIT
        </p>
      </div>
    </div>
  );
}

function AuthForm({ mode, done, back }: { mode: 'login' | 'register'; done: () => void; back: () => void }) {
  const [f, setF] = useState({ name: '', email: '', password: '', restaurantName: '', slug: '', city: '' });
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api('POST', `/api/auth/${mode}`, f, false);
      setToken(r.token); done();
    } catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  };
  return (
    <div className="wrap" style={{ maxWidth: 460 }}>
      <button className="btn ghost small" onClick={back}>→ العودة</button>
      <div className="card" style={{ marginTop: '1rem' }}>
        <h2>{mode === 'login' ? 'تسجيل الدخول' : 'إنشاء حساب مطعم'}</h2>
        {mode === 'register' && <>
          <div className="field"><label>اسمك</label><input value={f.name} onChange={set('name')} /></div>
          <div className="field"><label>اسم المطعم</label><input value={f.restaurantName} onChange={set('restaurantName')} /></div>
          <div className="field"><label>رابط القائمة العامة (slug لاتيني)</label><input dir="ltr" value={f.slug} onChange={set('slug')} placeholder="my-restaurant" /></div>
          <div className="field"><label>المدينة</label><input value={f.city} onChange={set('city')} /></div>
        </>}
        <div className="field"><label>البريد الإلكتروني</label><input dir="ltr" type="email" value={f.email} onChange={set('email')} /></div>
        <div className="field"><label>كلمة المرور</label><input dir="ltr" type="password" value={f.password} onChange={set('password')} /></div>
        <button className="btn saffron" style={{ width: '100%' }} disabled={busy} onClick={submit}>
          {busy ? 'جارٍ…' : mode === 'login' ? 'دخول' : 'إنشاء الحساب'}
        </button>
        {mode === 'login' && <p className="muted small">حساب تجريبي (بيانات خيالية): demo@sufra.app / demo1234</p>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ dashboard
function Dashboard({ go }: { go: (p: Page, id?: number) => void }) {
  const { data, error } = useLoad<any>(() => api('GET', '/api/dashboard'));
  if (error) return <Err text={error} />;
  if (!data) return <Loading />;
  const eng = data.menuEngineering;
  return (
    <div>
      <h1>لوحة اليوم</h1>
      <div className="grid cols4">
        <div className="card"><div className="muted small">مبيعات اليوم</div><div className="big">{fmt(data.salesMinor)}</div></div>
        <div className="card"><div className="muted small">طلبات مكتملة</div><div className="big">{data.orders}</div></div>
        <div className="card"><div className="muted small">متوسط الفاتورة</div><div className="big">{fmt(data.avgTicketMinor)}</div></div>
        <div className="card"><div className="muted small">في المطبخ الآن</div><div className="big">{data.kitchenQueue}</div>
          {data.pendingRequests > 0 && <span className="badge red">{data.pendingRequests} طلب QR بانتظار القبول</span>}</div>
        <div className="card"><div className="muted small">إشغال الطاولات</div><div className="big">{data.tables.occupied}/{data.tables.total}</div>
          <span className="muted small">{data.tables.occupancyPct}%</span></div>
        <div className="card"><div className="muted small">متوسط تكلفة الطعام</div><div className="big">{data.avgFoodCostPct}%</div>
          <span className="muted small">الهدف {data.targetFoodCostPct}%</span></div>
        <div className="card"><div className="muted small">هندسة القائمة</div>
          <div className="row"><span className="badge green">نجوم {eng.star}</span><span className="badge">حصان {eng.plowhorse}</span>
            <span className="badge blue">لغز {eng.puzzle}</span><span className="badge red">عبء {eng.dog}</span></div></div>
        <div className="card"><div className="muted small">مخزون منخفض</div><div className="big">{data.lowStock.length}</div>
          {data.lowStock.slice(0, 3).map((i: any) => <div key={i.id} className="small">{i.name}: {i.stock_qty} {i.unit}</div>)}</div>
      </div>
      <div className="grid cols2" style={{ marginTop: '1rem' }}>
        <div className="card">
          <h3>الأكثر مبيعًا (٧ أيام)</h3>
          {data.topItems.length === 0 ? <Empty text="لا مبيعات بعد" /> : (
            <table><thead><tr><th>الصنف</th><th>الوحدات</th><th>الإيراد</th></tr></thead>
              <tbody>{data.topItems.map((t: any) => <tr key={t.name}><td>{t.name}</td><td>{t.units}</td><td>{fmt(t.revenue_minor)}</td></tr>)}</tbody></table>
          )}
        </div>
        <div className="card">
          <h3>إجراءات سريعة</h3>
          <div className="row">
            <button className="btn saffron" onClick={() => go('new-order')}>طلب جديد</button>
            <button className="btn" onClick={() => go('kitchen')}>شاشة المطبخ</button>
            <button className="btn ghost" onClick={() => go('tables')}>الطاولات</button>
            <button className="btn ghost" onClick={() => go('reports')}>تقرير إغلاق اليوم</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ orders
function Orders({ go }: { go: (p: Page, id?: number) => void }) {
  const [status, setStatus] = useState('');
  const { data, error, reload } = useLoad<any>(() => api('GET', `/api/orders${status ? `?status=${status}` : ''}`), [status]);
  const accept = async (id: number) => { try { await api('POST', `/api/orders/${id}/accept`, {}); toast('تم قبول الطلب وإرساله للمطبخ'); reload(); } catch (e) { toast(errMsg(e), true); } };
  return (
    <div>
      <div className="spread"><h1>الطلبات</h1><button className="btn saffron" onClick={() => go('new-order')}>+ طلب جديد</button></div>
      <div className="row" style={{ marginBottom: '1rem' }}>
        {['', 'pending_request', 'new', 'preparing', 'ready', 'served', 'completed', 'cancelled'].map((s) => (
          <button key={s} className={`chip ${status === s ? 'active' : ''}`} onClick={() => setStatus(s)}>
            {s === '' ? 'الكل' : STATUS_AR[s]}
          </button>
        ))}
      </div>
      {error ? <Err text={error} /> : !data ? <Loading /> : data.orders.length === 0 ? <Empty text="لا طلبات هنا بعد" /> : (
        <div className="card" style={{ overflowX: 'auto' }}>
          <table><thead><tr><th>الكود</th><th>القناة</th><th>الطاولة/الزبون</th><th>الأصناف</th><th>الإجمالي</th><th>الحالة</th><th></th></tr></thead>
            <tbody>{data.orders.map((o: any) => (
              <tr key={o.id}>
                <td><b>{o.code}</b>{o.source === 'qr' && <span className="badge blue" style={{ marginInlineStart: 6 }}>QR</span>}</td>
                <td>{CHANNEL_AR[o.channel]}</td>
                <td>{o.table_number ? `طاولة ${o.table_number}` : o.customer_name || '—'}</td>
                <td>{o.items.reduce((a: number, i: any) => a + i.qty, 0)}</td>
                <td>{fmt(o.totals.totalMinor)}</td>
                <td><span className={`badge ${o.status === 'completed' ? 'green' : o.status === 'pending_request' ? 'red' : ''}`}>{STATUS_AR[o.status]}</span></td>
                <td><div className="row">
                  {o.status === 'pending_request' && <button className="btn small saffron" onClick={() => accept(o.id)}>قبول</button>}
                  <button className="btn small ghost" onClick={() => go('order', o.id)}>فتح</button>
                </div></td>
              </tr>
            ))}</tbody></table>
        </div>
      )}
    </div>
  );
}

interface CartLine { itemId: number; name: string; variantId?: number; variantName?: string; modifierOptionIds: number[]; modifierNames: string[]; unitPriceMinor: number; qty: number; notes: string }
function ItemPicker({ onAdd }: { onAdd: (l: CartLine) => void }) {
  const { data } = useLoad<any>(() => api('GET', '/api/items'));
  const cats = useLoad<any>(() => api('GET', '/api/categories'));
  const [cat, setCat] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<any | null>(null);
  const [variantId, setVariantId] = useState<number | undefined>(undefined);
  const [mods, setMods] = useState<number[]>([]);
  const [qty, setQty] = useState(1);
  if (!data) return <Loading />;
  const items = data.items.filter((i: any) => i.active && (cat === null || i.category_id === cat) && (!q || i.name.includes(q)));
  const open = (i: any) => { setSel(i); setVariantId(i.variants[0]?.id); setMods([]); setQty(1); };
  const confirm = () => {
    const v = sel.variants.find((x: any) => x.id === variantId);
    const allOpts = sel.modifierGroups.flatMap((g: any) => g.options);
    const chosen = allOpts.filter((o: any) => mods.includes(o.id));
    onAdd({
      itemId: sel.id, name: sel.name, variantId, variantName: v?.name,
      modifierOptionIds: mods, modifierNames: chosen.map((o: any) => o.name),
      unitPriceMinor: sel.price_minor + (v?.price_delta_minor ?? 0) + chosen.reduce((a: number, o: any) => a + o.price_delta_minor, 0),
      qty, notes: '',
    });
    setSel(null);
  };
  return (
    <div>
      <div className="row" style={{ marginBottom: '.8rem' }}>
        <button className={`chip ${cat === null ? 'active' : ''}`} onClick={() => setCat(null)}>الكل</button>
        {(cats.data?.categories ?? []).map((c: any) => (
          <button key={c.id} className={`chip ${cat === c.id ? 'active' : ''}`} onClick={() => setCat(c.id)}>{c.name}</button>
        ))}
        <input style={{ maxWidth: 220 }} placeholder="ابحث عن صنف…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {items.length === 0 ? <Empty text="لا أصناف — أضف من صفحة القائمة" /> : (
        <div className="pick">{items.map((i: any) => (
          <button key={i.id} onClick={() => open(i)}>
            <b>{i.name}</b><div className="muted small">{STATION_AR[i.station]} · {i.prep_minutes} د</div>
            <div>{fmt(i.price_minor)}</div>
          </button>
        ))}</div>
      )}
      {sel && (
        <div className="card" style={{ marginTop: '1rem', borderColor: 'var(--saffron)' }}>
          <h3>{sel.name} — {fmt(sel.price_minor)}</h3>
          {sel.variants.length > 0 && (
            <div className="field"><label>الحجم</label>
              <div className="row">{sel.variants.map((v: any) => (
                <button key={v.id} className={`chip ${variantId === v.id ? 'active' : ''}`} onClick={() => setVariantId(v.id)}>
                  {v.name} {v.price_delta_minor !== 0 && `(${v.price_delta_minor > 0 ? '+' : ''}${fmt(v.price_delta_minor)})`}
                </button>))}</div></div>
          )}
          {sel.modifierGroups.map((g: any) => (
            <div className="field" key={g.id}><label>{g.name}</label>
              <div className="row">{g.options.map((o: any) => (
                <button key={o.id} className={`chip ${mods.includes(o.id) ? 'active' : ''}`}
                  onClick={() => setMods(mods.includes(o.id) ? mods.filter((m) => m !== o.id) : [...mods, o.id])}>
                  {o.name} {o.price_delta_minor !== 0 && `+${fmt(o.price_delta_minor)}`}
                </button>))}</div></div>
          ))}
          <div className="row">
            <label style={{ margin: 0 }}>الكمية</label>
            <input type="number" min={1} style={{ width: 90 }} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} />
            <button className="btn saffron" onClick={confirm}>إضافة للطلب</button>
            <button className="btn ghost" onClick={() => setSel(null)}>إلغاء</button>
          </div>
        </div>
      )}
    </div>
  );
}

function NewOrder({ go }: { go: (p: Page, id?: number) => void }) {
  const [channel, setChannel] = useState('dine_in');
  const [tableId, setTableId] = useState<number | undefined>(undefined);
  const [partySize, setPartySize] = useState(2);
  const [name, setName] = useState(''); const [phone, setPhone] = useState('');
  const [address, setAddress] = useState(''); const [fee, setFee] = useState('15');
  const [cart, setCart] = useState<CartLine[]>([]);
  const tables = useLoad<any>(() => api('GET', '/api/tables'));
  const subtotal = cart.reduce((a, l) => a + l.unitPriceMinor * l.qty, 0);
  const submit = async () => {
    if (cart.length === 0) { toast('أضف صنفًا واحدًا على الأقل', true); return; }
    try {
      const r = await api('POST', '/api/orders', {
        channel, tableId: channel === 'dine_in' ? tableId : undefined, partySize,
        customerName: name, phone, address, deliveryFeeMinor: toMinor(fee),
        items: cart.map((l) => ({ itemId: l.itemId, variantId: l.variantId, modifierOptionIds: l.modifierOptionIds, qty: l.qty, notes: l.notes })),
      });
      toast(`أُنشئ الطلب ${r.order.code} وأُرسل للمطبخ`);
      go('order', r.order.id);
    } catch (e) { toast(errMsg(e), true); }
  };
  return (
    <div>
      <h1>طلب جديد</h1>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,2fr) minmax(280px,1fr)' }}>
        <div className="card"><ItemPicker onAdd={(l) => setCart([...cart, l])} /></div>
        <div className="card">
          <div className="field"><label>القناة</label>
            <div className="row">{Object.entries(CHANNEL_AR).map(([k, v]) => (
              <button key={k} className={`chip ${channel === k ? 'active' : ''}`} onClick={() => setChannel(k)}>{v}</button>))}</div></div>
          {channel === 'dine_in' && <>
            <div className="field"><label>الطاولة</label>
              <select value={tableId ?? ''} onChange={(e) => setTableId(e.target.value ? Number(e.target.value) : undefined)}>
                <option value="">بدون طاولة</option>
                {(tables.data?.tables ?? []).map((t: any) => <option key={t.id} value={t.id}>طاولة {t.number} ({TABLE_STATUS_AR[t.status]})</option>)}
              </select></div>
            <div className="field"><label>عدد الأشخاص</label>
              <input type="number" min={1} value={partySize} onChange={(e) => setPartySize(Math.max(1, Number(e.target.value) || 1))} /></div>
          </>}
          {channel !== 'dine_in' && <>
            <div className="field"><label>اسم الزبون</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="field"><label>الهاتف</label><input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          </>}
          {channel === 'delivery' && <>
            <div className="field"><label>العنوان</label><input value={address} onChange={(e) => setAddress(e.target.value)} /></div>
            <div className="field"><label>رسوم التوصيل (₪)</label><input value={fee} onChange={(e) => setFee(e.target.value)} /></div>
          </>}
          <h3>الأصناف</h3>
          {cart.length === 0 ? <Empty text="السلة فارغة" /> : cart.map((l, i) => (
            <div className="spread" key={i} style={{ borderBottom: '1px solid var(--line)', padding: '.4rem 0' }}>
              <span>{l.name}{l.variantName && ` (${l.variantName})`}{l.modifierNames.length > 0 && <span className="muted small"> + {l.modifierNames.join('، ')}</span>} × {l.qty}</span>
              <span className="row">{fmt(l.unitPriceMinor * l.qty)}
                <button className="btn small ghost" onClick={() => setCart(cart.filter((_, j) => j !== i))}>حذف</button></span>
            </div>
          ))}
          <div className="spread" style={{ marginTop: '.8rem' }}><b>المجموع الفرعي</b><b>{fmt(subtotal)}</b></div>
          <p className="muted small">تُضاف الخدمة والضريبة حسب إعدادات المطعم عند إنشاء الطلب.</p>
          <button className="btn saffron" style={{ width: '100%' }} onClick={submit}>إنشاء الطلب وإرساله للمطبخ</button>
        </div>
      </div>
    </div>
  );
}

function OrderDetail({ id, go }: { id: number; go: (p: Page, id?: number) => void }) {
  const { data, error, reload } = useLoad<any>(() => api('GET', `/api/orders/${id}`), [id]);
  const [payAmount, setPayAmount] = useState(''); const [method, setMethod] = useState('cash');
  const [discountType, setDiscountType] = useState('percent'); const [discountValue, setDiscountValue] = useState('');
  const [people, setPeople] = useState(2); const [shares, setShares] = useState<number[]>([]);
  const [showBill, setShowBill] = useState(false);
  if (error) return <Err text={error} />;
  if (!data) return <Loading />;
  const o = data.order; const t = o.totals;
  const act = async (fn: () => Promise<any>, msg: string) => {
    try { const r = await fn(); toast(msg); if (r?.warnings?.length) toast(r.warnings.join(' · '), true); reload(); }
    catch (e) { toast(errMsg(e), true); }
  };
  const nextStatus: Record<string, string> = { new: 'preparing', preparing: 'ready', ready: 'served' };
  return (
    <div>
      <div className="spread no-print">
        <h1>طلب {o.code} <span className="badge">{STATUS_AR[o.status]}</span> <span className="badge dark">{CHANNEL_AR[o.channel]}</span></h1>
        <div className="row">
          {o.status === 'pending_request' && <button className="btn saffron" onClick={() => act(() => api('POST', `/api/orders/${id}/accept`, {}), 'تم القبول')}>قبول الطلب</button>}
          {nextStatus[o.status] && <button className="btn" onClick={() => act(() => api('POST', `/api/orders/${id}/status`, { status: nextStatus[o.status] }), 'تم تحديث الحالة')}>
            نقل إلى: {STATUS_AR[nextStatus[o.status]]}</button>}
          {!['completed', 'cancelled'].includes(o.status) && <button className="btn danger" onClick={() => act(() => api('POST', `/api/orders/${id}/status`, { status: 'cancelled' }), 'أُلغي الطلب')}>إلغاء</button>}
          <button className="btn ghost" onClick={() => go('orders')}>كل الطلبات</button>
        </div>
      </div>
      <p className="muted">
        {o.table_number && `طاولة ${o.table_number} · `}{o.customer_name && `${o.customer_name} · `}{o.phone && `${o.phone} · `}
        {o.address && `${o.address} · `}وقت تحضير متوقع {o.prep.minutes} د · مرّ {o.aging.elapsedMinutes} د
        {o.aging.overdue && <span className="badge red">متأخر</span>}
      </p>
      <div className="grid cols2">
        <div className="card">
          <h3>الأصناف</h3>
          <table><thead><tr><th>الصنف</th><th>المحطة</th><th>الكمية</th><th>المبلغ</th><th></th></tr></thead>
            <tbody>{o.items.map((i: any) => (
              <tr key={i.id}><td>{i.name_snapshot}{i.variant_name && ` (${i.variant_name})`}
                {i.modifiers.length > 0 && <div className="muted small">+ {i.modifiers.map((m: any) => m.name).join('، ')}</div>}
                {i.notes && <div className="muted small">{i.notes}</div>}</td>
                <td>{STATION_AR[i.station]}</td><td>{i.qty}</td><td>{fmt(i.line_total_minor)}</td>
                <td>{!['completed', 'cancelled'].includes(o.status) &&
                  <button className="btn small ghost" onClick={() => act(() => api('DELETE', `/api/orders/${id}/items/${i.id}`), 'حُذف الصنف')}>حذف</button>}</td></tr>
            ))}</tbody></table>
          {!['completed', 'cancelled'].includes(o.status) && (
            <details style={{ marginTop: '1rem' }}><summary style={{ cursor: 'pointer', fontWeight: 600 }}>إضافة أصناف</summary>
              <div style={{ marginTop: '.8rem' }}>
                <ItemPicker onAdd={(l) => act(() => api('POST', `/api/orders/${id}/items`, {
                  items: [{ itemId: l.itemId, variantId: l.variantId, modifierOptionIds: l.modifierOptionIds, qty: l.qty }],
                }), 'أُضيف الصنف')} />
              </div></details>
          )}
        </div>
        <div className="card">
          <h3>الحساب</h3>
          <table><tbody>
            <tr><td>المجموع الفرعي</td><td>{fmt(t.subtotalMinor)}</td></tr>
            <tr><td>الخصم</td><td>-{fmt(t.discountMinor)}</td></tr>
            <tr><td>رسوم خدمة ({o.service_pct}%)</td><td>{fmt(t.serviceMinor)}</td></tr>
            <tr><td>ضريبة ({o.tax_pct}%{o.tax_inclusive ? ' شاملة' : ''})</td><td>{fmt(t.taxMinor)}</td></tr>
            {t.deliveryFeeMinor > 0 && <tr><td>توصيل</td><td>{fmt(t.deliveryFeeMinor)}</td></tr>}
            <tr><td><b>الإجمالي</b></td><td><b>{fmt(t.totalMinor)}</b></td></tr>
            <tr><td>المدفوع</td><td>{fmt(o.summary.paidMinor)}</td></tr>
            <tr><td>المتبقي</td><td>{fmt(o.summary.remainingMinor)}</td></tr>
            {o.summary.changeMinor > 0 && <tr><td>الباقي للزبون</td><td>{fmt(o.summary.changeMinor)}</td></tr>}
          </tbody></table>
          {o.payments.length > 0 && <p className="muted small">الدفعات: {o.payments.map((p: any) => `${p.method === 'cash' ? 'نقدي' : 'بطاقة'} ${fmt(p.amount_minor)}`).join(' · ')}</p>}
          {!['completed', 'cancelled'].includes(o.status) && <>
            <div className="row no-print" style={{ marginTop: '.8rem' }}>
              <select style={{ width: 130 }} value={discountType} onChange={(e) => setDiscountType(e.target.value)}>
                <option value="percent">خصم %</option><option value="fixed">خصم مبلغ</option><option value="none">بدون خصم</option>
              </select>
              <input style={{ width: 110 }} placeholder="القيمة" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} />
              <button className="btn small ghost" onClick={() => act(() => api('PUT', `/api/orders/${id}/discount`, {
                discountType, discountValue: discountType === 'fixed' ? toMinor(discountValue) : Number(discountValue) || 0,
              }), 'طُبّق الخصم')}>تطبيق</button>
            </div>
            <div className="row no-print" style={{ marginTop: '.8rem' }}>
              <select style={{ width: 130 }} value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="cash">نقدي</option><option value="card">بطاقة</option>
              </select>
              <input style={{ width: 140 }} placeholder={`المبلغ (المتبقي ${(o.summary.remainingMinor / 100).toFixed(2)})`} value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
              <button className="btn small" onClick={() => act(() => api('POST', `/api/orders/${id}/payments`, {
                method, amountMinor: payAmount ? toMinor(payAmount) : o.summary.remainingMinor,
              }), 'سُجّلت الدفعة')}>تسجيل دفعة</button>
            </div>
            <div className="row no-print" style={{ marginTop: '.8rem' }}>
              <label style={{ margin: 0 }}>تقسيم على</label>
              <input type="number" min={1} style={{ width: 80 }} value={people} onChange={(e) => setPeople(Math.max(1, Number(e.target.value) || 1))} />
              <button className="btn small ghost" onClick={async () => {
                const r = await api('GET', `/api/orders/${id}/split?people=${people}`); setShares(r.shares);
              }}>احسب</button>
              {shares.length > 0 && <span className="small">{shares.map((s) => fmt(s)).join(' · ')}</span>}
            </div>
            <div className="row no-print" style={{ marginTop: '1rem' }}>
              <button className="btn saffron" disabled={!o.summary.settled}
                onClick={() => act(() => api('POST', `/api/orders/${id}/close`, {}), 'أُغلق الطلب وخُصم المخزون')}>
                إغلاق الفاتورة وخصم المخزون</button>
              <button className="btn ghost" onClick={() => setShowBill(!showBill)}>الفاتورة للطباعة</button>
            </div>
            {!o.summary.settled && <p className="muted small">أكمل الدفع لتفعيل الإغلاق.</p>}
          </>}
          {o.status === 'completed' && <button className="btn ghost no-print" onClick={() => setShowBill(!showBill)}>الفاتورة للطباعة</button>}
        </div>
      </div>
      {showBill && (
        <div className="bill" style={{ marginTop: '1.2rem' }}>
          <h3 style={{ textAlign: 'center' }}>فاتورة {o.code}</h3>
          <p className="muted small" style={{ textAlign: 'center' }}>{CHANNEL_AR[o.channel]}{o.table_number && ` · طاولة ${o.table_number}`} · {o.created_at}</p>
          <table><tbody>
            {o.items.map((i: any) => <tr key={i.id}><td>{i.name_snapshot} × {i.qty}</td><td>{fmt(i.line_total_minor)}</td></tr>)}
            <tr><td>المجموع الفرعي</td><td>{fmt(t.subtotalMinor)}</td></tr>
            {t.discountMinor > 0 && <tr><td>خصم</td><td>-{fmt(t.discountMinor)}</td></tr>}
            <tr><td>خدمة</td><td>{fmt(t.serviceMinor)}</td></tr>
            <tr><td>ضريبة</td><td>{fmt(t.taxMinor)}</td></tr>
            {t.deliveryFeeMinor > 0 && <tr><td>توصيل</td><td>{fmt(t.deliveryFeeMinor)}</td></tr>}
            <tr><td><b>الإجمالي</b></td><td><b>{fmt(t.totalMinor)}</b></td></tr>
          </tbody></table>
          <p style={{ textAlign: 'center' }}>شكرًا لزيارتكم — بالهناء والشفاء 🌿</p>
          <button className="btn no-print" style={{ width: '100%' }} onClick={() => window.print()}>طباعة</button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ kitchen KDS
function Kitchen({ go }: { go: (p: Page, id?: number) => void }) {
  const [station, setStation] = useState('');
  const { data, error, reload } = useLoad<any>(() => api('GET', `/api/kitchen${station ? `?station=${station}` : ''}`), [station]);
  useEffect(() => { const t = setInterval(reload, 10000); return () => clearInterval(t); }, [reload]);
  const bump = async (id: number, status: string) => {
    try { await api('POST', `/api/orders/${id}/status`, { status }); reload(); } catch (e) { toast(errMsg(e), true); }
  };
  const cols: [string, string][] = [['new', 'جديد'], ['preparing', 'قيد التحضير'], ['ready', 'جاهز للتقديم']];
  const next: Record<string, string> = { new: 'preparing', preparing: 'ready', ready: 'served' };
  return (
    <div>
      <div className="spread"><h1>شاشة المطبخ KDS</h1>
        <span className="muted small">تحديث تلقائي كل ١٠ ثوانٍ{data?.pendingRequests > 0 && ` · ${data.pendingRequests} طلب QR بانتظار القبول`}</span></div>
      <div className="row" style={{ marginBottom: '1rem' }}>
        <button className={`chip ${station === '' ? 'active' : ''}`} onClick={() => setStation('')}>كل المحطات</button>
        {Object.entries(STATION_AR).map(([k, v]) => (
          <button key={k} className={`chip ${station === k ? 'active' : ''}`} onClick={() => setStation(k)}>{v}</button>
        ))}
        <button className="btn small ghost" onClick={reload}>تحديث الآن</button>
      </div>
      {error ? <Err text={error} /> : !data ? <Loading /> : (
        <div className="kds">
          {cols.map(([status, label]) => (
            <div key={status}>
              <h3>{label} ({data.tickets.filter((t: any) => t.status === status).length})</h3>
              <div className="grid">
                {data.tickets.filter((t: any) => t.status === status).map((t: any) => (
                  <div className={`card ticket ${t.aging.level}`} key={t.id}>
                    <div className="spread">
                      <b>{t.code}</b>
                      <span className={`timer ${t.aging.overdue ? 'overdue' : ''}`}>⏱ {t.aging.elapsedMinutes} د / {t.target_minutes} د</span>
                    </div>
                    <div className="muted small">{CHANNEL_AR[t.channel]}{t.table_number && ` · طاولة ${t.table_number}`}
                      {t.customer_name && ` · ${t.customer_name}`} · تحضير متوقع {t.prep.minutes} د</div>
                    {Object.entries(t.byStation).filter(([s]) => !station || s === station).map(([s, items]: any) => (
                      <div key={s} style={{ marginTop: '.5rem' }}>
                        <span className="badge dark">{STATION_AR[s]}</span>
                        {items.map((i: any) => (
                          <div key={i.id}>{i.qty} × {i.name_snapshot}{i.variant_name && ` (${i.variant_name})`}
                            {i.modifiers.length > 0 && <span className="muted small"> + {i.modifiers.map((m: any) => m.name).join('، ')}</span>}
                            {i.notes && <div className="muted small">📝 {i.notes}</div>}</div>
                        ))}
                      </div>
                    ))}
                    <div className="row" style={{ marginTop: '.8rem' }}>
                      <button className="btn small saffron" onClick={() => bump(t.id, next[t.status])}>
                        {t.status === 'new' ? 'بدء التحضير' : t.status === 'preparing' ? 'جاهز ✓' : 'تم التقديم'}
                      </button>
                      <button className="btn small ghost" onClick={() => go('order', t.id)}>الطلب</button>
                    </div>
                  </div>
                ))}
                {data.tickets.filter((t: any) => t.status === status).length === 0 && <Empty text="لا تذاكر" />}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ tables
function Tables() {
  const tables = useLoad<any>(() => api('GET', '/api/tables'));
  const zones = useLoad<any>(() => api('GET', '/api/zones'));
  const [number, setNumber] = useState(''); const [seats, setSeats] = useState(4);
  const [zoneId, setZoneId] = useState<number | undefined>(undefined);
  const [zoneName, setZoneName] = useState('');
  const [party, setParty] = useState<Record<number, number>>({});
  const act = async (fn: () => Promise<any>, msg: string) => {
    try { await fn(); toast(msg); tables.reload(); zones.reload(); } catch (e) { toast(errMsg(e), true); }
  };
  return (
    <div>
      <h1>الطاولات والصالة</h1>
      {tables.error ? <Err text={tables.error} /> : !tables.data ? <Loading /> : tables.data.tables.length === 0 ? <Empty text="لا طاولات بعد — أضف أول طاولة" /> : (
        <div className="floor">
          {tables.data.tables.map((t: any) => (
            <div className={`card table-card ${t.status}`} key={t.id}>
              <div className="num">{t.number}</div>
              <div className="muted small">{t.zone_name || 'بدون منطقة'} · {t.seats} مقاعد</div>
              <span className={`badge ${t.status === 'free' ? 'green' : t.status === 'occupied' ? 'red' : 'blue'}`}>{TABLE_STATUS_AR[t.status]}</span>
              {t.status === 'occupied' && <div className="small">{t.party_size} أشخاص{t.seated_at && ` · منذ ${t.seated_at.slice(11, 16)}`}</div>}
              <div className="row" style={{ justifyContent: 'center', marginTop: '.7rem' }}>
                {t.status !== 'occupied' ? <>
                  <input type="number" min={1} style={{ width: 70 }} value={party[t.id] ?? 2}
                    onChange={(e) => setParty({ ...party, [t.id]: Math.max(1, Number(e.target.value) || 1) })} />
                  <button className="btn small saffron" onClick={() => act(() => api('POST', `/api/tables/${t.id}/seat`, { partySize: party[t.id] ?? 2 }), 'تم إجلاس الضيوف')}>إجلاس</button>
                </> : <button className="btn small" onClick={() => act(() => api('POST', `/api/tables/${t.id}/free`, {}), 'حُرّرت الطاولة')}>تحرير</button>}
                <select style={{ width: 110 }} value={t.status} onChange={(e) => act(() => api('POST', `/api/tables/${t.id}/status`, { status: e.target.value }), 'حُدّثت الحالة')}>
                  {Object.entries(TABLE_STATUS_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <button className="btn small ghost" onClick={() => act(() => api('DELETE', `/api/tables/${t.id}`), 'حُذفت الطاولة')}>حذف</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="grid cols2" style={{ marginTop: '1.2rem' }}>
        <div className="card"><h3>طاولة جديدة</h3>
          <div className="field"><label>الرقم</label><input value={number} onChange={(e) => setNumber(e.target.value)} /></div>
          <div className="field"><label>المقاعد</label><input type="number" min={1} value={seats} onChange={(e) => setSeats(Math.max(1, Number(e.target.value) || 1))} /></div>
          <div className="field"><label>المنطقة</label>
            <select value={zoneId ?? ''} onChange={(e) => setZoneId(e.target.value ? Number(e.target.value) : undefined)}>
              <option value="">بدون منطقة</option>
              {(zones.data?.zones ?? []).map((z: any) => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select></div>
          <button className="btn saffron" onClick={() => act(async () => {
            await api('POST', '/api/tables', { number, seats, zoneId }); setNumber('');
          }, 'أُضيفت الطاولة')}>إضافة</button>
        </div>
        <div className="card"><h3>المناطق</h3>
          {(zones.data?.zones ?? []).map((z: any) => (
            <div className="spread" key={z.id} style={{ padding: '.3rem 0' }}><span>{z.name}</span>
              <button className="btn small ghost" onClick={() => act(() => api('DELETE', `/api/zones/${z.id}`), 'حُذفت المنطقة')}>حذف</button></div>
          ))}
          <div className="row" style={{ marginTop: '.8rem' }}>
            <input style={{ maxWidth: 220 }} placeholder="منطقة جديدة (تراس، عائلات…)" value={zoneName} onChange={(e) => setZoneName(e.target.value)} />
            <button className="btn small" onClick={() => act(async () => {
              await api('POST', '/api/zones', { name: zoneName }); setZoneName('');
            }, 'أُضيفت المنطقة')}>إضافة</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ menu admin
function MenuAdmin() {
  const items = useLoad<any>(() => api('GET', '/api/items'));
  const cats = useLoad<any>(() => api('GET', '/api/categories'));
  const [catName, setCatName] = useState('');
  const [editing, setEditing] = useState<any | null>(null);
  const blank = { name: '', description: '', price: '', station: 'grill', prepMinutes: 10, categoryId: undefined as number | undefined, active: true,
    variants: [] as { name: string; delta: string }[], groups: [] as { name: string; options: { name: string; delta: string }[] }[] };
  const [f, setF] = useState(blank);
  const act = async (fn: () => Promise<any>, msg: string) => {
    try { await fn(); toast(msg); items.reload(); cats.reload(); } catch (e) { toast(errMsg(e), true); }
  };
  const startEdit = (i: any) => {
    setEditing(i);
    setF({
      name: i.name, description: i.description, price: (i.price_minor / 100).toString(), station: i.station,
      prepMinutes: i.prep_minutes, categoryId: i.category_id ?? undefined, active: !!i.active,
      variants: i.variants.map((v: any) => ({ name: v.name, delta: (v.price_delta_minor / 100).toString() })),
      groups: i.modifierGroups.map((g: any) => ({ name: g.name, options: g.options.map((o: any) => ({ name: o.name, delta: (o.price_delta_minor / 100).toString() })) })),
    });
  };
  const save = () => act(async () => {
    const body = {
      name: f.name, description: f.description, priceMinor: toMinor(f.price), station: f.station,
      prepMinutes: f.prepMinutes, categoryId: f.categoryId, active: f.active,
      variants: f.variants.filter((v) => v.name).map((v) => ({ name: v.name, priceDeltaMinor: toMinor(v.delta) })),
      modifierGroups: f.groups.filter((g) => g.name).map((g) => ({
        name: g.name, options: g.options.filter((o) => o.name).map((o) => ({ name: o.name, priceDeltaMinor: toMinor(o.delta) })),
      })),
    };
    if (editing) await api('PUT', `/api/items/${editing.id}`, body);
    else await api('POST', '/api/items', body);
    setEditing(null); setF(blank);
  }, 'حُفظ الصنف');
  return (
    <div>
      <h1>القائمة</h1>
      <div className="card" style={{ marginBottom: '1rem' }}>
        <h3>التصنيفات</h3>
        <div className="row">
          {(cats.data?.categories ?? []).map((c: any) => (
            <span key={c.id} className="chip">{c.name}
              <button style={{ border: 0, background: 'none', color: 'var(--red)' }}
                onClick={() => act(() => api('DELETE', `/api/categories/${c.id}`), 'حُذف التصنيف')}>×</button></span>
          ))}
          <input style={{ maxWidth: 200 }} placeholder="تصنيف جديد" value={catName} onChange={(e) => setCatName(e.target.value)} />
          <button className="btn small" onClick={() => act(async () => { await api('POST', '/api/categories', { name: catName }); setCatName(''); }, 'أُضيف التصنيف')}>إضافة</button>
        </div>
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,2fr) minmax(300px,1fr)' }}>
        <div className="card" style={{ overflowX: 'auto' }}>
          {items.error ? <Err text={items.error} /> : !items.data ? <Loading /> : items.data.items.length === 0 ? <Empty text="لا أصناف بعد" /> : (
            <table><thead><tr><th>الصنف</th><th>السعر</th><th>المحطة</th><th>التحضير</th><th>أحجام/إضافات</th><th></th></tr></thead>
              <tbody>{items.data.items.map((i: any) => (
                <tr key={i.id} style={{ opacity: i.active ? 1 : 0.45 }}>
                  <td><b>{i.name}</b><div className="muted small">{i.description}</div></td>
                  <td>{fmt(i.price_minor)}</td><td>{STATION_AR[i.station]}</td><td>{i.prep_minutes} د</td>
                  <td className="small">{i.variants.map((v: any) => v.name).join('، ')}
                    {i.modifierGroups.length > 0 && <div className="muted">{i.modifierGroups.map((g: any) => g.name).join('، ')}</div>}</td>
                  <td><div className="row">
                    <button className="btn small ghost" onClick={() => startEdit(i)}>تعديل</button>
                    <button className="btn small ghost" onClick={() => act(() => api('DELETE', `/api/items/${i.id}`), 'حُذف الصنف')}>حذف</button>
                  </div></td>
                </tr>
              ))}</tbody></table>
          )}
        </div>
        <div className="card">
          <h3>{editing ? `تعديل: ${editing.name}` : 'صنف جديد'}</h3>
          <div className="field"><label>الاسم</label><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="field"><label>الوصف</label><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
          <div className="field"><label>السعر (₪)</label><input value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></div>
          <div className="field"><label>التصنيف</label>
            <select value={f.categoryId ?? ''} onChange={(e) => setF({ ...f, categoryId: e.target.value ? Number(e.target.value) : undefined })}>
              <option value="">بدون تصنيف</option>
              {(cats.data?.categories ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
          <div className="row">
            <div className="field" style={{ flex: 1 }}><label>محطة المطبخ</label>
              <select value={f.station} onChange={(e) => setF({ ...f, station: e.target.value })}>
                {Object.entries(STATION_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></div>
            <div className="field" style={{ flex: 1 }}><label>دقائق التحضير</label>
              <input type="number" min={0} value={f.prepMinutes} onChange={(e) => setF({ ...f, prepMinutes: Number(e.target.value) || 0 })} /></div>
          </div>
          <label className="row" style={{ marginBottom: '.8rem' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> متاح في القائمة
          </label>
          <h4>الأحجام (فرق سعر)</h4>
          {f.variants.map((v, i) => (
            <div className="row" key={i} style={{ marginBottom: '.4rem' }}>
              <input style={{ flex: 2 }} placeholder="كبير" value={v.name} onChange={(e) => { const vs = [...f.variants]; vs[i].name = e.target.value; setF({ ...f, variants: vs }); }} />
              <input style={{ flex: 1 }} placeholder="+6" value={v.delta} onChange={(e) => { const vs = [...f.variants]; vs[i].delta = e.target.value; setF({ ...f, variants: vs }); }} />
              <button className="btn small ghost" onClick={() => setF({ ...f, variants: f.variants.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          <button className="btn small ghost" onClick={() => setF({ ...f, variants: [...f.variants, { name: '', delta: '0' }] })}>+ حجم</button>
          <h4>مجموعات إضافات</h4>
          {f.groups.map((g, gi) => (
            <div key={gi} style={{ border: '1px solid var(--line)', borderRadius: '.7rem', padding: '.7rem', marginBottom: '.6rem' }}>
              <div className="row">
                <input style={{ flex: 1 }} placeholder="اسم المجموعة (إضافات)" value={g.name}
                  onChange={(e) => { const gs = [...f.groups]; gs[gi].name = e.target.value; setF({ ...f, groups: gs }); }} />
                <button className="btn small ghost" onClick={() => setF({ ...f, groups: f.groups.filter((_, j) => j !== gi) })}>حذف المجموعة</button>
              </div>
              {g.options.map((o, oi) => (
                <div className="row" key={oi} style={{ marginTop: '.4rem' }}>
                  <input style={{ flex: 2 }} placeholder="جبنة إضافية" value={o.name}
                    onChange={(e) => { const gs = [...f.groups]; gs[gi].options[oi].name = e.target.value; setF({ ...f, groups: gs }); }} />
                  <input style={{ flex: 1 }} placeholder="+5" value={o.delta}
                    onChange={(e) => { const gs = [...f.groups]; gs[gi].options[oi].delta = e.target.value; setF({ ...f, groups: gs }); }} />
                  <button className="btn small ghost" onClick={() => { const gs = [...f.groups]; gs[gi].options = gs[gi].options.filter((_, j) => j !== oi); setF({ ...f, groups: gs }); }}>×</button>
                </div>
              ))}
              <button className="btn small ghost" style={{ marginTop: '.4rem' }}
                onClick={() => { const gs = [...f.groups]; gs[gi].options.push({ name: '', delta: '0' }); setF({ ...f, groups: gs }); }}>+ خيار</button>
            </div>
          ))}
          <button className="btn small ghost" onClick={() => setF({ ...f, groups: [...f.groups, { name: '', options: [{ name: '', delta: '0' }] }] })}>+ مجموعة إضافات</button>
          <div className="row" style={{ marginTop: '1rem' }}>
            <button className="btn saffron" onClick={save}>حفظ الصنف</button>
            {editing && <button className="btn ghost" onClick={() => { setEditing(null); setF(blank); }}>إلغاء التعديل</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ recipes / costing
function Recipes() {
  const costing = useLoad<any>(() => api('GET', '/api/costing'));
  const ingredients = useLoad<any>(() => api('GET', '/api/ingredients'));
  const [itemId, setItemId] = useState<number | null>(null);
  const recipe = useLoad<any>(() => (itemId ? api('GET', `/api/items/${itemId}/recipe`) : Promise.resolve(null)), [itemId]);
  const [lines, setLines] = useState<any[]>([]);
  useEffect(() => {
    if (recipe.data) setLines(recipe.data.lines.map((l: any) => ({
      ingredientId: l.ingredient_id, qty: String(l.qty), unit: l.unit, wastePct: String(l.waste_pct),
    })));
  }, [recipe.data]);
  const save = async () => {
    try {
      await api('PUT', `/api/items/${itemId}/recipe`, {
        lines: lines.filter((l) => l.ingredientId).map((l) => ({
          ingredientId: Number(l.ingredientId), qty: Number(l.qty) || 0, unit: l.unit, wastePct: Number(l.wastePct) || 0,
        })),
      });
      toast('حُفظت الوصفة'); recipe.reload(); costing.reload();
    } catch (e) { toast(errMsg(e), true); }
  };
  return (
    <div>
      <h1>الوصفات وتكلفة الأصناف</h1>
      {costing.error ? <Err text={costing.error} /> : !costing.data ? <Loading /> : (
        <div className="card" style={{ overflowX: 'auto', marginBottom: '1rem' }}>
          <p className="muted small">هدف تكلفة الطعام: {costing.data.targetFoodCostPct}% — السعر المقترح يُقرَّب لأعلى نصف شيكل حتى لا يُخترق الهدف.</p>
          <table><thead><tr><th>الصنف</th><th>السعر</th><th>تكلفة الحصة</th><th>تكلفة طعام %</th><th>الهامش</th><th>السعر المقترح</th><th></th></tr></thead>
            <tbody>{costing.data.rows.map((r: any) => (
              <tr key={r.item.id}>
                <td><b>{r.item.name}</b></td><td>{fmt(r.item.price_minor)}</td>
                <td>{fmt(r.costing.portionCostMinor)}</td>
                <td><span className={`badge ${r.costing.foodCostPct <= costing.data.targetFoodCostPct ? 'green' : 'red'}`}>{r.costing.foodCostPct}%</span></td>
                <td>{fmt(r.costing.marginMinor)} ({r.costing.marginPct}%)</td>
                <td>{r.costing.suggestedPriceMinor ? fmt(r.costing.suggestedPriceMinor) : '—'}</td>
                <td><button className="btn small ghost" onClick={() => setItemId(r.item.id)}>الوصفة</button></td>
              </tr>
            ))}</tbody></table>
        </div>
      )}
      {itemId && recipe.data && (
        <div className="card">
          <h3>وصفة: {recipe.data.item.name}</h3>
          {lines.length === 0 && <Empty text="لا مكوّنات بعد — أضف أول مكوّن" />}
          {lines.map((l, i) => (
            <div className="row" key={i} style={{ marginBottom: '.5rem' }}>
              <select style={{ flex: 2 }} value={l.ingredientId} onChange={(e) => { const ls = [...lines]; ls[i].ingredientId = Number(e.target.value); setLines(ls); }}>
                <option value="">اختر مكوّنًا</option>
                {(ingredients.data?.ingredients ?? []).map((g: any) => <option key={g.id} value={g.id}>{g.name} (لكل {g.unit}: {fmt(g.cost_per_unit_minor)})</option>)}
              </select>
              <input style={{ flex: 1 }} placeholder="الكمية" value={l.qty} onChange={(e) => { const ls = [...lines]; ls[i].qty = e.target.value; setLines(ls); }} />
              <select style={{ flex: 1 }} value={l.unit} onChange={(e) => { const ls = [...lines]; ls[i].unit = e.target.value; setLines(ls); }}>
                {['g', 'kg', 'ml', 'l', 'piece'].map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
              <input style={{ flex: 1 }} placeholder="هدر %" value={l.wastePct} onChange={(e) => { const ls = [...lines]; ls[i].wastePct = e.target.value; setLines(ls); }} />
              <button className="btn small ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <div className="row">
            <button className="btn small ghost" onClick={() => setLines([...lines, { ingredientId: '', qty: '', unit: 'g', wastePct: '0' }])}>+ مكوّن</button>
            <button className="btn saffron" onClick={save}>حفظ الوصفة</button>
            <span className="muted small">تكلفة الحصة الحالية: {fmt(recipe.data.costing.portionCostMinor)} · تكلفة طعام {recipe.data.costing.foodCostPct}%</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ stock
function Stock() {
  const data = useLoad<any>(() => api('GET', '/api/ingredients'));
  const movements = useLoad<any>(() => api('GET', '/api/stock/movements'));
  const [f, setF] = useState({ name: '', unit: 'kg', cost: '', stockQty: '', lowThreshold: '' });
  const [move, setMove] = useState<Record<number, { type: string; qty: string }>>({});
  const act = async (fn: () => Promise<any>, msg: string) => {
    try { await fn(); toast(msg); data.reload(); movements.reload(); } catch (e) { toast(errMsg(e), true); }
  };
  const MOVE_AR: Record<string, string> = { purchase: 'شراء', waste: 'هدر/تلف', adjustment: 'تسوية', order_deduction: 'خصم طلب' };
  return (
    <div>
      <h1>المخزون</h1>
      {data.error ? <Err text={data.error} /> : !data.data ? <Loading /> : <>
        <div className="grid cols3" style={{ marginBottom: '1rem' }}>
          <div className="card"><div className="muted small">قيمة المخزون</div><div className="big">{fmt(data.data.valuationMinor)}</div></div>
          <div className="card"><div className="muted small">مكوّنات</div><div className="big">{data.data.ingredients.length}</div></div>
          <div className="card"><div className="muted small">منخفض/نافد</div><div className="big" style={{ color: data.data.lowStock.length ? 'var(--red)' : undefined }}>{data.data.lowStock.length}</div>
            {data.data.lowStock.map((i: any) => <div key={i.id} className="small">{i.name}: {i.stock_qty} {i.unit}</div>)}</div>
        </div>
        <div className="card" style={{ overflowX: 'auto', marginBottom: '1rem' }}>
          <table><thead><tr><th>المكوّن</th><th>المخزون</th><th>حد التنبيه</th><th>التكلفة/وحدة</th><th>القيمة</th><th>حركة مخزون</th><th></th></tr></thead>
            <tbody>{data.data.ingredients.map((i: any) => (
              <tr key={i.id}>
                <td><b>{i.name}</b>{i.low && <span className="badge red" style={{ marginInlineStart: 6 }}>منخفض</span>}</td>
                <td style={{ color: i.stock_qty < 0 ? 'var(--red)' : undefined }}>{i.stock_qty} {i.unit}</td>
                <td>{i.low_threshold}</td><td>{fmt(i.cost_per_unit_minor)}</td><td>{fmt(i.value_minor)}</td>
                <td><div className="row">
                  <select style={{ width: 100 }} value={move[i.id]?.type ?? 'purchase'}
                    onChange={(e) => setMove({ ...move, [i.id]: { type: e.target.value, qty: move[i.id]?.qty ?? '' } })}>
                    <option value="purchase">شراء</option><option value="waste">هدر</option><option value="adjustment">تسوية ±</option>
                  </select>
                  <input style={{ width: 90 }} placeholder="كمية" value={move[i.id]?.qty ?? ''}
                    onChange={(e) => setMove({ ...move, [i.id]: { type: move[i.id]?.type ?? 'purchase', qty: e.target.value } })} />
                  <button className="btn small" onClick={() => act(() => api('POST', `/api/ingredients/${i.id}/movement`, {
                    type: move[i.id]?.type ?? 'purchase', qty: Number(move[i.id]?.qty) || 0,
                  }), 'سُجّلت الحركة')}>تنفيذ</button>
                </div></td>
                <td><button className="btn small ghost" onClick={() => act(() => api('DELETE', `/api/ingredients/${i.id}`), 'حُذف المكوّن')}>حذف</button></td>
              </tr>
            ))}</tbody></table>
        </div>
      </>}
      <div className="grid cols2">
        <div className="card"><h3>مكوّن جديد</h3>
          <div className="field"><label>الاسم</label><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="row">
            <div className="field" style={{ flex: 1 }}><label>الوحدة</label>
              <select value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>
                {['kg', 'g', 'l', 'ml', 'piece'].map((u) => <option key={u} value={u}>{u}</option>)}
              </select></div>
            <div className="field" style={{ flex: 1 }}><label>التكلفة لكل وحدة (₪)</label>
              <input value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></div>
          </div>
          <div className="row">
            <div className="field" style={{ flex: 1 }}><label>المخزون الافتتاحي</label>
              <input value={f.stockQty} onChange={(e) => setF({ ...f, stockQty: e.target.value })} /></div>
            <div className="field" style={{ flex: 1 }}><label>حد التنبيه المنخفض</label>
              <input value={f.lowThreshold} onChange={(e) => setF({ ...f, lowThreshold: e.target.value })} /></div>
          </div>
          <button className="btn saffron" onClick={() => act(async () => {
            await api('POST', '/api/ingredients', {
              name: f.name, unit: f.unit, costPerUnitMinor: toMinor(f.cost),
              stockQty: Number(f.stockQty) || 0, lowThreshold: Number(f.lowThreshold) || 0,
            });
            setF({ name: '', unit: 'kg', cost: '', stockQty: '', lowThreshold: '' });
          }, 'أُضيف المكوّن')}>إضافة</button>
        </div>
        <div className="card"><h3>سجل الحركات</h3>
          {!movements.data ? <Loading /> : movements.data.movements.length === 0 ? <Empty text="لا حركات بعد" /> : (
            <div style={{ maxHeight: 380, overflowY: 'auto' }}>
              <table><thead><tr><th>المكوّن</th><th>النوع</th><th>الكمية</th><th>ملاحظة</th></tr></thead>
                <tbody>{movements.data.movements.slice(0, 40).map((m: any) => (
                  <tr key={m.id}><td>{m.ingredient_name}</td><td>{MOVE_AR[m.type] ?? m.type}</td>
                    <td style={{ color: m.qty_delta < 0 ? 'var(--red)' : 'var(--green)' }}>{m.qty_delta > 0 ? '+' : ''}{m.qty_delta} {m.unit}</td>
                    <td className="muted small">{m.note}</td></tr>
                ))}</tbody></table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ reports
function Reports() {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const z = useLoad<any>(() => api('GET', `/api/reports/z?date=${date}`), [date]);
  const eng = useLoad<any>(() => api('GET', '/api/reports/menu-engineering'));
  const tables = useLoad<any>(() => api('GET', '/api/reports/tables'));
  const valuation = useLoad<any>(() => api('GET', '/api/reports/stock-valuation'));
  const dl = async (path: string, name: string) => { try { await downloadCsv(path, name); } catch (e) { toast(errMsg(e), true); } };
  const CLASS_BADGE: Record<string, string> = { star: 'green', plowhorse: '', puzzle: 'blue', dog: 'red' };
  return (
    <div>
      <h1>التقارير</h1>
      <div className="card" style={{ marginBottom: '1rem' }}>
        <div className="spread no-print"><h3>تقرير إغلاق اليوم (Z)</h3>
          <div className="row">
            <input type="date" style={{ width: 180 }} value={date} onChange={(e) => setDate(e.target.value)} />
            <button className="btn small ghost" onClick={() => window.print()}>طباعة</button>
            <button className="btn small ghost" onClick={() => dl('/api/reports/sales.csv', 'sufra-sales.csv')}>مبيعات CSV</button>
            <button className="btn small ghost" onClick={() => dl('/api/reports/items.csv', 'sufra-items.csv')}>أداء أصناف CSV</button>
          </div></div>
        {z.error ? <Err text={z.error} /> : !z.data ? <Loading /> : z.data.z.orderCount === 0 ? <Empty text="لا طلبات مكتملة في هذا اليوم" /> : (
          <div className="grid cols2">
            <table><tbody>
              <tr><td>طلبات مكتملة</td><td>{z.data.z.orderCount}</td></tr>
              <tr><td>إجمالي قبل الخصم</td><td>{fmt(z.data.z.grossMinor)}</td></tr>
              <tr><td>خصومات</td><td>-{fmt(z.data.z.discountsMinor)}</td></tr>
              <tr><td>رسوم خدمة محصّلة</td><td>{fmt(z.data.z.serviceMinor)}</td></tr>
              <tr><td>ضريبة محصّلة</td><td>{fmt(z.data.z.taxMinor)}</td></tr>
              <tr><td>رسوم توصيل</td><td>{fmt(z.data.z.deliveryMinor)}</td></tr>
              <tr><td><b>صافي المبيعات</b></td><td><b>{fmt(z.data.z.totalMinor)}</b></td></tr>
              <tr><td>متوسط الفاتورة</td><td>{fmt(z.data.z.avgTicketMinor)}</td></tr>
            </tbody></table>
            <div>
              <h4>حسب القناة</h4>
              {Object.entries(z.data.z.byChannel).map(([k, v]: any) => (
                <div className="spread" key={k}><span>{CHANNEL_AR[k]} ({v.orders})</span><span>{fmt(v.totalMinor)}</span></div>
              ))}
              <h4>حسب الدفع</h4>
              <div className="spread"><span>نقدي</span><span>{fmt(z.data.z.byPayment.cash ?? 0)}</span></div>
              <div className="spread"><span>بطاقة</span><span>{fmt(z.data.z.byPayment.card ?? 0)}</span></div>
              <h4>حسب التصنيف</h4>
              {Object.entries(z.data.z.byCategory).map(([k, v]: any) => (
                <div className="spread" key={k}><span>{k}</span><span>{fmt(v)}</span></div>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="card" style={{ overflowX: 'auto', marginBottom: '1rem' }}>
        <h3>هندسة القائمة</h3>
        {eng.error ? <Err text={eng.error} /> : !eng.data ? <Loading /> : <>
          <p className="muted small">عتبة الشعبية {eng.data.popularityThresholdPct}% من المبيعات · متوسط المساهمة المرجّح {fmt(eng.data.weightedAvgContributionMinor)}</p>
          <table><thead><tr><th>الصنف</th><th>المباع</th><th>الشعبية %</th><th>المساهمة</th><th>التصنيف</th><th>التوصية</th></tr></thead>
            <tbody>{eng.data.rows.map((r: any) => (
              <tr key={r.id}><td><b>{r.name}</b></td><td>{r.unitsSold}</td><td>{r.popularitySharePct}%</td>
                <td>{fmt(r.contributionMinor)}</td>
                <td><span className={`badge ${CLASS_BADGE[r.classification]}`}>{r.labelAr}</span></td>
                <td className="muted small">{r.recommendationAr}</td></tr>
            ))}</tbody></table>
        </>}
      </div>
      <div className="grid cols2">
        <div className="card"><h3>تحليلات الطاولات</h3>
          {!tables.data ? <Loading /> : tables.data.sessions === 0 ? <Empty text="لا جلسات مكتملة بعد" /> : <>
            <div className="row">
              <span className="badge">جلسات {tables.data.sessions}</span>
              <span className="badge">متوسط الدوران {tables.data.avgTurnMinutes} د</span>
              <span className="badge">إشغال {tables.data.avgOccupancyPct}%</span>
              <span className="badge">متوسط إنفاق {fmt(tables.data.avgPartySpendMinor)}</span>
            </div>
            <table><thead><tr><th>الطاولة</th><th>المنطقة</th><th>جلسات</th><th>الإيراد</th><th>الدوران</th></tr></thead>
              <tbody>{tables.data.perTable.map((t: any) => (
                <tr key={t.tableId}><td>{t.tableNumber}</td><td>{t.zone}</td><td>{t.sessions}</td>
                  <td>{fmt(t.revenueMinor)}</td><td>{t.avgTurnMinutes} د</td></tr>
              ))}</tbody></table>
            {tables.data.perZone.map((zn: any) => (
              <div className="spread" key={zn.zone}><span>{zn.zone} ({zn.sessions} جلسة)</span><span>{fmt(zn.revenueMinor)}</span></div>
            ))}
          </>}
        </div>
        <div className="card"><h3>تقييم المخزون</h3>
          {!valuation.data ? <Loading /> : <>
            <div className="big">{fmt(valuation.data.totalMinor)}</div>
            <div style={{ maxHeight: 320, overflowY: 'auto' }}>
              <table><tbody>{valuation.data.rows.map((r: any) => (
                <tr key={r.id}><td>{r.name}{r.low && <span className="badge red" style={{ marginInlineStart: 6 }}>منخفض</span>}</td>
                  <td>{r.stock_qty} {r.unit}</td><td>{fmt(r.value_minor)}</td></tr>
              ))}</tbody></table>
            </div>
          </>}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ settings
function Settings({ restaurant, refresh }: { restaurant: any; refresh: () => void }) {
  const [f, setF] = useState({
    name: restaurant.name, city: restaurant.city, currency: restaurant.currency,
    taxPct: String(restaurant.tax_pct), servicePct: String(restaurant.service_pct),
    targetFoodCostPct: String(restaurant.target_food_cost_pct), taxInclusive: !!restaurant.tax_inclusive,
  });
  const qr = useLoad<any>(() => api('GET', '/api/settings/qr'));
  const auditLog = useLoad<any>(() => api('GET', '/api/audit'));
  const notes = useLoad<any>(() => api('GET', '/api/notifications'));
  const save = async () => {
    try {
      await api('PUT', '/api/settings', {
        ...f, taxPct: Number(f.taxPct) || 0, servicePct: Number(f.servicePct) || 0,
        targetFoodCostPct: Number(f.targetFoodCostPct) || 30,
      });
      toast('حُفظت الإعدادات'); refresh();
    } catch (e) { toast(errMsg(e), true); }
  };
  return (
    <div>
      <h1>إعدادات المطعم</h1>
      <div className="grid cols2">
        <div className="card">
          <div className="field"><label>اسم المطعم</label><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="field"><label>المدينة</label><input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></div>
          <div className="row">
            <div className="field" style={{ flex: 1 }}><label>العملة</label>
              <select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
                <option value="ILS">شيكل ₪</option><option value="JOD">دينار</option><option value="USD">دولار $</option>
              </select></div>
            <div className="field" style={{ flex: 1 }}><label>ضريبة %</label>
              <input value={f.taxPct} onChange={(e) => setF({ ...f, taxPct: e.target.value })} /></div>
            <div className="field" style={{ flex: 1 }}><label>رسوم خدمة %</label>
              <input value={f.servicePct} onChange={(e) => setF({ ...f, servicePct: e.target.value })} /></div>
            <div className="field" style={{ flex: 1 }}><label>هدف تكلفة الطعام %</label>
              <input value={f.targetFoodCostPct} onChange={(e) => setF({ ...f, targetFoodCostPct: e.target.value })} /></div>
          </div>
          <label className="row"><input type="checkbox" style={{ width: 'auto' }} checked={f.taxInclusive}
            onChange={(e) => setF({ ...f, taxInclusive: e.target.checked })} /> الأسعار شاملة الضريبة</label>
          <p className="muted small">رابط القائمة العامة: <a href={`/menu/${restaurant.slug}`}>/menu/{restaurant.slug}</a></p>
          <button className="btn saffron" onClick={save}>حفظ</button>
        </div>
        <div className="card" style={{ textAlign: 'center' }}>
          <h3>رمز QR للقائمة والطلب من الطاولة</h3>
          {qr.data ? <>
            <img src={qr.data.qrDataUrl} alt="QR القائمة" style={{ width: 220, height: 220 }} />
            <p className="muted small" dir="ltr">{qr.data.url}</p>
            <button className="btn ghost no-print" onClick={() => window.print()}>طباعة الرمز للطاولات</button>
          </> : <Loading />}
        </div>
        <div className="card"><h3>الإشعارات (سجل)</h3>
          <p className="muted small">القناة المفعّلة: السجل فقط. واتساب/SMS قابلة للتوصيل كقنوات إضافية (انظر README).</p>
          {!notes.data ? <Loading /> : notes.data.notifications.slice(0, 15).map((n: any) => (
            <div key={n.id} className="small" style={{ padding: '.3rem 0', borderBottom: '1px solid var(--line)' }}>
              {n.message} <span className="muted">· {n.created_at}</span></div>
          ))}
        </div>
        <div className="card"><h3>سجل التدقيق</h3>
          {!auditLog.data ? <Loading /> : auditLog.data.audit.slice(0, 15).map((a: any) => (
            <div key={a.id} className="small" style={{ padding: '.3rem 0', borderBottom: '1px solid var(--line)' }}>
              <b dir="ltr">{a.action}</b> {a.detail} <span className="muted">· {a.created_at}</span></div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ public menu
function PublicMenu({ slug }: { slug: string }) {
  const { data, error } = useLoad<any>(() => api('GET', `/api/public/menu/${slug}`, undefined, false), [slug]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [tableNumber, setTableNumber] = useState('');
  const [name, setName] = useState(''); const [phone, setPhone] = useState('');
  const [done, setDone] = useState('');
  const [sel, setSel] = useState<any | null>(null);
  const [variantId, setVariantId] = useState<number | undefined>(undefined);
  const [mods, setMods] = useState<number[]>([]);
  if (error) return <div className="wrap"><Err text="القائمة غير موجودة" /></div>;
  if (!data) return <Loading />;
  const add = () => {
    const v = sel.variants.find((x: any) => x.id === variantId);
    const chosen = sel.modifierGroups.flatMap((g: any) => g.options).filter((o: any) => mods.includes(o.id));
    setCart([...cart, {
      itemId: sel.id, name: sel.name, variantId, variantName: v?.name, modifierOptionIds: mods,
      modifierNames: chosen.map((o: any) => o.name),
      unitPriceMinor: sel.price_minor + (v?.price_delta_minor ?? 0) + chosen.reduce((a: number, o: any) => a + o.price_delta_minor, 0),
      qty: 1, notes: '',
    }]);
    setSel(null);
  };
  const submit = async () => {
    try {
      const r = await api('POST', `/api/public/menu/${slug}/order`, {
        tableNumber, name, phone,
        items: cart.map((l) => ({ itemId: l.itemId, variantId: l.variantId, modifierOptionIds: l.modifierOptionIds, qty: l.qty })),
      }, false);
      setDone(`تم إرسال طلبك (${r.code}) — سيؤكده المطعم قريبًا. بالهناء والشفاء 🌿`);
      setCart([]);
    } catch (e) { toast(errMsg(e), true); }
  };
  const total = cart.reduce((a, l) => a + l.unitPriceMinor * l.qty, 0);
  return (
    <div>
      <div className="hero" style={{ padding: '2.4rem 1.4rem' }}>
        <h1 style={{ fontSize: '2.2rem' }}>{data.restaurant.name}</h1>
        <p>{data.restaurant.city} · اطلب من طاولتك مباشرة</p>
      </div>
      <div className="wrap">
        {done && <div className="card" style={{ borderColor: 'var(--green)', marginBottom: '1rem' }}>✅ {done}</div>}
        {data.categories.map((c: any) => {
          const items = data.items.filter((i: any) => i.category_id === c.id);
          if (items.length === 0) return null;
          return (
            <div key={c.id} style={{ marginBottom: '1.4rem' }}>
              <h2>{c.name}</h2>
              <div className="pick">{items.map((i: any) => (
                <button key={i.id} onClick={() => { setSel(i); setVariantId(i.variants[0]?.id); setMods([]); }}>
                  <b>{i.name}</b><div className="muted small">{i.description}</div><div>{fmt(i.price_minor)}</div>
                </button>
              ))}</div>
            </div>
          );
        })}
        {sel && (
          <div className="card" style={{ borderColor: 'var(--saffron)', marginBottom: '1rem' }}>
            <h3>{sel.name} — {fmt(sel.price_minor)}</h3>
            {sel.variants.length > 0 && <div className="row" style={{ marginBottom: '.6rem' }}>
              {sel.variants.map((v: any) => (
                <button key={v.id} className={`chip ${variantId === v.id ? 'active' : ''}`} onClick={() => setVariantId(v.id)}>
                  {v.name}{v.price_delta_minor !== 0 && ` (${v.price_delta_minor > 0 ? '+' : ''}${fmt(v.price_delta_minor)})`}
                </button>))}
            </div>}
            {sel.modifierGroups.map((g: any) => (
              <div className="row" key={g.id} style={{ marginBottom: '.6rem' }}>
                <span className="muted small">{g.name}:</span>
                {g.options.map((o: any) => (
                  <button key={o.id} className={`chip ${mods.includes(o.id) ? 'active' : ''}`}
                    onClick={() => setMods(mods.includes(o.id) ? mods.filter((m) => m !== o.id) : [...mods, o.id])}>
                    {o.name}{o.price_delta_minor !== 0 && ` +${fmt(o.price_delta_minor)}`}
                  </button>))}
              </div>
            ))}
            <div className="row">
              <button className="btn saffron" onClick={add}>إضافة للطلب</button>
              <button className="btn ghost" onClick={() => setSel(null)}>إلغاء</button>
            </div>
          </div>
        )}
        <div className="card">
          <h3>طلبك</h3>
          {cart.length === 0 ? <Empty text="اختر أصنافًا من القائمة" /> : cart.map((l, i) => (
            <div className="spread" key={i} style={{ padding: '.3rem 0' }}>
              <span>{l.name}{l.variantName && ` (${l.variantName})`}{l.modifierNames.length > 0 && <span className="muted small"> + {l.modifierNames.join('، ')}</span>}</span>
              <span className="row">{fmt(l.unitPriceMinor)}
                <button className="btn small ghost" onClick={() => setCart(cart.filter((_, j) => j !== i))}>حذف</button></span>
            </div>
          ))}
          <div className="spread" style={{ margin: '.8rem 0' }}><b>المجموع الفرعي</b><b>{fmt(total)}</b></div>
          <p className="muted small">تُضاف الخدمة والضريبة عند تأكيد المطعم للطلب.</p>
          <div className="grid cols3">
            <div className="field"><label>رقم الطاولة</label><input value={tableNumber} onChange={(e) => setTableNumber(e.target.value)} placeholder="مثال: 3" /></div>
            <div className="field"><label>الاسم (اختياري)</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="field"><label>الهاتف (اختياري)</label><input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          </div>
          <button className="btn saffron" style={{ width: '100%' }} disabled={cart.length === 0} onClick={submit}>إرسال الطلب للمطعم</button>
        </div>
        <p className="muted small" style={{ textAlign: 'center' }}>مدعوم بـ سفرة Sufra · FutureMind Technologies</p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ root
export default function App() {
  const [toastState, setToastState] = useState<{ msg: string; error: boolean } | null>(null);
  useEffect(() => {
    toastFn = (msg, error = false) => {
      setToastState({ msg, error });
      setTimeout(() => setToastState(null), 4200);
    };
  }, []);
  const publicSlug = window.location.pathname.match(/^\/menu\/([a-z0-9-]+)/)?.[1];
  const [view, setView] = useState<'landing' | 'login' | 'register' | 'app'>(token() ? 'app' : 'landing');
  const [page, setPage] = useState<Page>('dashboard');
  const [orderId, setOrderId] = useState<number | null>(null);
  const me = useLoad<any>(() => (view === 'app' ? api('GET', '/api/me') : Promise.resolve(null)), [view]);
  const go = (p: Page, id?: number) => { setPage(p); if (id !== undefined) setOrderId(id); window.scrollTo(0, 0); };
  const logout = async () => { try { await api('POST', '/api/auth/logout', {}); } catch { /* stateless */ } setToken(''); setView('landing'); };

  if (publicSlug) {
    return <>{toastState && <div className={`toast ${toastState.error ? 'error' : ''}`}>{toastState.msg}</div>}<PublicMenu slug={publicSlug} /></>;
  }
  if (view === 'landing') return <>{toastState && <div className="toast">{toastState.msg}</div>}<Landing go={setView} /></>;
  if (view === 'login' || view === 'register') {
    return <>{toastState && <div className={`toast ${toastState.error ? 'error' : ''}`}>{toastState.msg}</div>}
      <AuthForm mode={view} done={() => setView('app')} back={() => setView('landing')} /></>;
  }
  const nav: [Page, string][] = [
    ['dashboard', '🏠 اللوحة'], ['orders', '🧾 الطلبات'], ['new-order', '➕ طلب جديد'],
    ['kitchen', '👨‍🍳 المطبخ KDS'], ['tables', '🪑 الطاولات'], ['menu', '📖 القائمة'],
    ['recipes', '🧮 الوصفات والتكلفة'], ['stock', '📦 المخزون'], ['reports', '📊 التقارير'], ['settings', '⚙️ الإعدادات'],
  ];
  return (
    <div className="shell">
      {toastState && <div className={`toast ${toastState.error ? 'error' : ''}`}>{toastState.msg}</div>}
      <aside className="side no-print">
        <div className="logo">سفرة 🍽️</div>
        <div className="rest">{me.data?.restaurant?.name ?? '…'}<br />
          <span className="small">{me.data?.user?.name ?? ''}</span></div>
        {nav.map(([p, label]) => (
          <button key={p} className={page === p || (p === 'orders' && page === 'order') ? 'active' : ''} onClick={() => go(p)}>{label}</button>
        ))}
        <div style={{ flex: 1 }} />
        <button onClick={logout}>تسجيل الخروج</button>
      </aside>
      <main className="main">
        {page === 'dashboard' && <Dashboard go={go} />}
        {page === 'orders' && <Orders go={go} />}
        {page === 'new-order' && <NewOrder go={go} />}
        {page === 'order' && orderId !== null && <OrderDetail id={orderId} go={go} />}
        {page === 'kitchen' && <Kitchen go={go} />}
        {page === 'tables' && <Tables />}
        {page === 'menu' && <MenuAdmin />}
        {page === 'recipes' && <Recipes />}
        {page === 'stock' && <Stock />}
        {page === 'reports' && <Reports />}
        {page === 'settings' && (me.data ? <Settings restaurant={me.data.restaurant} refresh={me.reload} /> : <Loading />)}
      </main>
    </div>
  );
}
