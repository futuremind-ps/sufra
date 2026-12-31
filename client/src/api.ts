export const token = (): string => localStorage.getItem('sufra_token') || '';
export const setToken = (t: string): void => { if (t) localStorage.setItem('sufra_token', t); else localStorage.removeItem('sufra_token'); };

export async function api<T = any>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(auth && token() ? { Authorization: `Bearer ${token()}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'حدث خطأ غير متوقع');
  return data as T;
}
export async function downloadCsv(path: string, filename: string): Promise<void> {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${token()}` } });
  if (!res.ok) throw new Error('تعذّر تنزيل الملف');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  URL.revokeObjectURL(a.href);
}
export const fmt = (minor: number, currency = '₪'): string =>
  `${(minor / 100).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
export const toMinor = (v: string): number => Math.round((parseFloat(v.replace(',', '.')) || 0) * 100);
export const STATION_AR: Record<string, string> = { grill: 'مشاوي', fryer: 'قلي', cold: 'بارد', drinks: 'مشروبات', dessert: 'حلويات' };
export const STATUS_AR: Record<string, string> = {
  pending_request: 'بانتظار القبول', new: 'جديد', preparing: 'قيد التحضير', ready: 'جاهز',
  served: 'قُدّم', completed: 'مكتمل', cancelled: 'ملغي',
};
export const CHANNEL_AR: Record<string, string> = { dine_in: 'داخل المطعم', takeaway: 'سفري', delivery: 'توصيل' };
export const TABLE_STATUS_AR: Record<string, string> = { free: 'فارغة', occupied: 'مشغولة', reserved: 'محجوزة', cleaning: 'تنظيف' };
