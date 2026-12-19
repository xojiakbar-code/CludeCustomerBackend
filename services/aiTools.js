// AI agent CRM vositalari — barchasi tenant (admincustomerid) bilan cheklangan.
// Yozish vositalari routes/ai.js da tasdiqlashdan keyin chaqiriladi.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { supabase } = require('../config/supabase');
const { safeWrite, safeAttendanceInsert, safeAttendanceUpdate, attStatusField, attStatusOf, attTypeOf } = require('../utils/safeWrite');
const { buildPaymentScheduleFields, applyPaymentToOldestDebts, getDebtsSummaryMap } = require('./debtService');
const { webSearch, fetchPage, fixUzTypos } = require('./webSearch');

const pick = (o, ...n) => { for (const k of n) if (o && o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };
const rowId = r => pick(r, 'id', '_id');
const adminOf = r => pick(r, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id');
const money = v => { const n = Number(String(v ?? '').replace(/[^\d.-]/g, '')); return isNaN(n) ? 0 : Math.round(n); };
const fmt = n => money(n).toLocaleString('ru-RU').replace(/,/g, ' ') + " so'm";
const todayTashkent = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);

async function fetchTenant(table, userId, limit = 2000) {
  const { data, error } = await supabase.from(table).select('*').limit(limit);
  if (error) throw new Error(table + ': ' + error.message);
  return (data || []).filter(r => { const a = adminOf(r); return a !== undefined && String(a) === String(userId); });
}
async function fetchAll(table, limit = 2000) {
  const { data, error } = await supabase.from(table).select('*').limit(limit);
  if (error) return [];
  return data || [];
}
function clean(r, extra = {}) {
  if (!r) return null;
  const c = { ...r, ...extra };
  delete c.password; delete c.telegram; delete c.avatar; delete c.location;
  c.id = String(rowId(r));
  return c;
}
const nameOf = r => pick(r, 'fullname', 'fullName', 'name') || '';
function match(rows, q) {
  if (!q) return rows;
  const s = String(q).toLowerCase();
  return rows.filter(r => JSON.stringify([nameOf(r), r.phone, r.email, r.subject, r.position, r.name]).toLowerCase().includes(s));
}
async function findOne(table, userId, idOrName, label) {
  const rows = await fetchTenant(table, userId);
  let row = rows.find(r => String(rowId(r)) === String(idOrName));
  if (!row) { const m = match(rows, idOrName); if (m.length === 1) row = m[0]; else if (m.length > 1) throw new Error(`${label} bir nechta topildi: ${m.map(nameOf).join(', ')}. Aniqroq ayting.`); }
  if (!row) throw new Error(`${label} topilmadi: ${idOrName}`);
  return row;
}
const briefPerson = r => ({ id: String(rowId(r)), ism: nameOf(r), telefon: r.phone || '', email: r.email || '', fan: r.subject || undefined, lavozim: r.position || undefined, holat: r.status || 'active', summa: money(pick(r, 'paymentamount', 'paymentAmount', 'monthlypayment', 'monthlyPayment', 'salary')) || undefined });
const briefGroup = r => ({ id: String(rowId(r)), nom: r.name, fan: r.subject || '', oqituvchi: pick(r, 'teachername', 'teacherName') || '', oquvchilar: Array.isArray(r.students) ? r.students.length : 0, holat: r.status || 'active' });

async function allPayments(userId) {
  const [pays, staffPays] = await Promise.all([fetchTenant('payments', userId), fetchAll('staffpayments')]);
  const staff = await fetchTenant('staff', userId);
  const staffIds = new Set(staff.map(s => String(rowId(s))));
  const seen = new Set(pays.map(p => String(rowId(p))));
  const extra = staffPays.filter(p => staffIds.has(String(pick(p, 'staffid', 'staffId'))) && !seen.has(String(rowId(p))))
    .map(p => ({ ...p, paymenttype: 'staff_salary', _staff: true }));
  return [...pays, ...extra];
}
const payDate = p => pick(p, 'paidat', 'paidAt', 'createdat', 'createdAt');
function inPeriod(p, from, to) { const d = String(payDate(p) || '').slice(0, 10); return (!from || d >= from) && (!to || d <= to); }
function sums(pays) {
  let daromad = 0, zarar = 0;
  for (const p of pays) {
    if (p.status !== 'paid') continue;
    const t = pick(p, 'paymenttype', 'paymentType') || 'student_fee';
    if (t === 'student_fee' || t === 'other_income') daromad += money(p.amount);
    else if (t === 'teacher_salary' || t === 'staff_salary') zarar += money(p.amount);
  }
  return { daromad, zarar, sofFoyda: daromad - zarar };
}
function periodRange(period, from, to) {
  const today = todayTashkent();
  if (period === 'today') return [today, today];
  if (period === 'week') return [new Date(Date.now() + 5 * 3600e3 - 6 * 86400e3).toISOString().slice(0, 10), today];
  if (period === 'month') return [today.slice(0, 8) + '01', today];
  if (period === 'custom') return [from || null, to || null];
  return [null, null];
}

// ── Tayyor grafik agregatlari: model ro'yxatni o'zi hisoblamaydi (1 data raund) ──
const METHOD_LABELS = { cash: 'Naqd pul', click: 'Click', paynet: 'Paynet', payme: 'Payme', uzum: 'Uzum', uzcard: 'Uzcard', humo: 'Humo', visa: 'Visa', mastercard: 'Mastercard', applepay: 'Apple Pay', googlepay: 'Google Pay', other: 'Boshqa', card: 'Karta', bank: "Bank o'tkazmasi" };
const methodKey = p => String(pick(p, 'paymentmethod', 'paymentMethod') || 'other').toLowerCase().replace(/[\s_-]/g, '');
// To'lov usuli: model cash deb adashsa ham foydalanuvchi matni ustun (Uzum != Naqd)
const METHOD_PATTERNS = [
  ['applepay', /apple\s*pay|эпл\s*пей/i], ['googlepay', /google\s*pay|гугл\s*пей/i],
  ['mastercard', /master\s*card|мастеркард/i], ['visa', /\bvisa|виза/i],
  ['uzcard', /uz\s*card|узкар[дт]/i], ['humo', /\bhumo|хумо/i],
  ['uzum', /\buzum|узум/i], ['paynet', /pay\s*net|пайнет/i],
  ['payme', /pay\s*me|пайми/i], ['click', /\bclick|\bklik|клик/i],
  ['cash', /naqd|\bnqd|naxt|\bcash|налич/i],
];
function parsePaymentMethod(text) {
  const t = String(text || '').replace(/[’‘`ʻʼ]/g, "'");
  // Oxirgi aytilgan usul olinadi ("naqd emas, uzumda qil")
  let best = null, bestAt = -1;
  for (const [key, re] of METHOD_PATTERNS) {
    const g = new RegExp(re.source, 'gi'); let m;
    while ((m = g.exec(t))) { if (m.index > bestAt) { bestAt = m.index; best = key; } }
  }
  return best;
}
function normalizeMethodValue(v) {
  if (!v) return undefined;
  const k = String(v).toLowerCase().replace(/[\s_-]/g, '');
  if (METHOD_LABELS[k]) return k;
  if (k === 'boshqa') return 'other';
  return parsePaymentMethod(v) || undefined;
}
const chartReady = (type, title, labels, series, unit, extra = {}) => ({
  type, title, labels, series, unit, ...extra,
  note: "make_chartga shu type/title/labels/series/unitni aynan ber."
});
function aggregatePaymentMethods(pays, a = {}) {
  const [f, t] = periodRange(a.period || 'all', a.from, a.to);
  const totals = new Map();
  for (const p of pays || []) {
    if (p.status !== 'paid' || !inPeriod(p, f, t)) continue;
    const type = pick(p, 'paymenttype', 'paymentType') || 'student_fee';
    if (type !== 'student_fee' && type !== 'other_income') continue;
    const key = methodKey(p);
    totals.set(key, (totals.get(key) || 0) + money(p.amount));
  }
  const rows = [...totals.entries()].filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
  const total = rows.reduce((s, [, v]) => s + v, 0);
  return chartReady('donut', "To'lov usullari ulushi",
    rows.map(([k]) => METHOD_LABELS[k] || k),
    [{ name: 'Daromad', data: rows.map(([, v]) => v) }], "so'm", { total });
}
const MONTH_UZ = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
function monthKeys(months, today = todayTashkent()) {
  const n = Math.max(2, Math.min(12, Math.round(Number(months) || 6)));
  const [y, m] = String(today).slice(0, 7).split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1));
    const key = d.toISOString().slice(0, 7);
    return { key, label: `${MONTH_UZ[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}` };
  });
}
function aggregateMonthlyFinance(pays, a = {}) {
  const months = monthKeys(a.months, a.today);
  const byMonth = new Map(months.map(x => [x.key, { daromad: 0, zarar: 0 }]));
  for (const p of pays || []) {
    if (p.status !== 'paid') continue;
    const bucket = byMonth.get(String(payDate(p) || '').slice(0, 7));
    if (!bucket) continue;
    const type = pick(p, 'paymenttype', 'paymentType') || 'student_fee';
    if (type === 'student_fee' || type === 'other_income') bucket.daromad += money(p.amount);
    else if (type === 'teacher_salary' || type === 'staff_salary') bucket.zarar += money(p.amount);
  }
  return chartReady('bar', 'Oylik daromad va zarar', months.map(x => x.label), [
    { name: 'Daromad', data: months.map(x => byMonth.get(x.key).daromad) },
    { name: 'Zarar', data: months.map(x => byMonth.get(x.key).zarar) }
  ], "so'm");
}
function aggregateGroupFill(groups) {
  const rows = (groups || []).map(g => ({
    label: String(g.name || 'Guruh').slice(0, 20),
    value: Array.isArray(g.students) ? g.students.length : money(pick(g, 'studentcount', 'studentCount', 'studentscount'))
  })).sort((x, y) => y.value - x.value);
  const top = rows.slice(0, 8);
  if (rows.length > 8) top.push({ label: 'Boshqalar', value: rows.slice(8).reduce((s, r) => s + r.value, 0) });
  return chartReady('bar', "Guruhlar to'lishi", top.map(r => r.label),
    [{ name: "O'quvchilar", data: top.map(r => r.value) }], 'ta',
    { total: rows.reduce((s, r) => s + r.value, 0) });
}
function aggregateAttendanceRate(rows, a = {}) {
  const months = monthKeys(a.months, a.today);
  const byMonth = new Map(months.map(x => [x.key, { present: 0, total: 0 }]));
  for (const r of rows || []) {
    const bucket = byMonth.get(String(r.date || '').slice(0, 7));
    if (!bucket) continue;
    bucket.total++;
    if (attStatusOf(r) === 'present') bucket.present++;
  }
  return chartReady('line', 'Davomat foizi', months.map(x => x.label), [{
    name: 'Davomat',
    data: months.map(x => { const b = byMonth.get(x.key); return b.total ? Math.round(b.present / b.total * 1000) / 10 : 0; })
  }], '%');
}
function aggregateChartData(kind, datasets = {}, a = {}) {
  if (kind === 'payment_methods') return aggregatePaymentMethods(datasets.payments, a);
  if (kind === 'monthly_finance') return aggregateMonthlyFinance(datasets.payments, a);
  if (kind === 'group_fill') return aggregateGroupFill(datasets.groups);
  if (kind === 'attendance_rate') return aggregateAttendanceRate(datasets.attendances, a);
  throw new Error('Noma\'lum grafik turi: ' + kind);
}

const S = (props, required = []) => ({ type: 'object', properties: props, required });
const str = d => ({ type: 'string', description: d });
const num = d => ({ type: 'number', description: d });

const TOOLS = [
  { name: 'plan', icon: 'list-checks', write: false, label: 'Reja tuzayapman', source: 'AI agent', description: 'Har bir vazifa boshida birinchi chaqir: bajariladigan qadamlar rejasi. steps: qadamlar massivi.', schema: S({ steps: {}, plan: {}, items: {}, tasks: {}, text: {} }) },
  { name: 'dashboard_summary', icon: 'layout-dashboard', label: 'Umumiy holatni tekshiryapman', source: 'Dashboard', description: 'O\'quvchi/o\'qituvchi/xodim/guruh soni, daromad, zarar, qarz.', schema: S({}) },
  { name: 'search_students', icon: 'graduation-cap', label: 'O\'quvchilar bazasidan qidiryapman', source: 'O\'quvchilar', description: 'O\'quvchilarni ism/telefon bo\'yicha qidirish (bo\'sh = hammasi).', schema: S({ query: str('Qidiruv matni') }) },
  { name: 'search_teachers', icon: 'presentation', label: 'O\'qituvchilar bazasidan qidiryapman', source: 'O\'qituvchilar', description: 'O\'qituvchilarni qidirish.', schema: S({ query: str('Qidiruv') }) },
  { name: 'search_staff', icon: 'briefcase', label: 'Xodimlar bazasidan qidiryapman', source: 'Xodimlar', description: 'Xodimlarni qidirish.', schema: S({ query: str('Qidiruv') }) },
  { name: 'search_groups', icon: 'users', label: 'Guruhlar bazasidan qidiryapman', source: 'Guruhlar', description: 'Guruhlarni qidirish.', schema: S({ query: str('Qidiruv') }) },
  { name: 'search_subjects', icon: 'book-open', label: 'Fanlar bazasidan qidiryapman', source: 'Fanlar', description: 'Fanlarni qidirish.', schema: S({ query: str('Qidiruv') }) },
  { name: 'get_profile', icon: 'user-round', label: 'Profilni ochayapman', source: 'CRM profili', description: 'Bitta o\'quvchi/o\'qituvchi/xodim/guruh profili (id yoki ism).', schema: S({ kind: { type: 'string', enum: ['student', 'teacher', 'staff', 'group'] }, idOrName: str('ID yoki ism') }) },
  { name: 'list_payments', icon: 'wallet', label: 'To\'lovlar bo\'limidan hisoblayapman', source: 'To\'lovlar', description: 'To\'lovlar ro\'yxati filtr bilan.', schema: S({ period: { type: 'string', enum: ['today', 'week', 'month', 'all', 'custom'] }, from: str('YYYY-MM-DD'), to: str('YYYY-MM-DD'), type: { type: 'string', enum: ['student_fee', 'teacher_salary', 'staff_salary', 'other_income'] }, limit: num('Maks yozuv (default 30)') }) },
  { name: 'reports_summary', icon: 'chart-column', label: 'Hisobotlardan hisoblayapman', source: 'Hisobotlar', description: 'Daromad, zarar, sof foyda davr bo\'yicha.', schema: S({ period: { type: 'string', enum: ['today', 'week', 'month', 'all', 'custom'] }, from: str('YYYY-MM-DD'), to: str('YYYY-MM-DD') }) },
  { name: 'list_debtors', icon: 'triangle-alert', label: 'Qarzdorlarni tekshiryapman', source: 'Qarzlar', description: 'Qarzdorlar ro\'yxati summa va muddat bilan.', schema: S({}) },
  { name: 'attendance_by_date', icon: 'calendar-check', label: 'Davomatni tekshiryapman', source: 'Davomat', description: 'Sana bo\'yicha davomat (default bugun).', schema: S({ date: str('YYYY-MM-DD') }) },
  { name: 'list_notifications', icon: 'bell', label: 'Bildirishnomalarni tekshiryapman', source: 'Bildirishnomalar', description: 'Oxirgi bildirishnomalar.', schema: S({ limit: num('Soni') }) },
  { name: 'poof_list_chats', icon: 'messages-square', label: 'Poof chatlarini ochayapman', source: 'Poof', description: "Poof (bog'langan akkaunt) chatlar ro'yxati: nom, tur, o'qilmagan, oxirgi xabar. query bilan qidirish mumkin.", schema: S({ query: str('Chat nomi bo\'yicha qidiruv'), limit: num('Soni (default 15)') }) },
  { name: 'poof_read_messages', icon: 'message-circle', label: 'Poof xabarlarini o\'qiyapman', source: 'Poof', description: "Poof chatidagi xabarlarni o'qish (o'qilgan deb belgilanmaydi). chat = aniq nom/@username.", schema: S({ chat: str('Chat nomi yoki @username'), limit: num('Xabarlar soni (default 20)') }, ['chat']) },
  { name: 'poof_send_message', icon: 'send', write: true, confirmAlways: true, label: 'Poofga xabar yuborayapman', source: 'Poof', description: "Poof chatiga xabar YUBORISH (tasdiq kartasi chiqadi). chat = aniq chat nomi/@username, text = xabar matni. Avval chat aniq ekanini poof_list_chats bilan tekshir.", schema: S({ chat: str('Chat nomi yoki @username'), text: str('Xabar matni') }, ['chat', 'text']) },
  { name: 'poof_schedule_message', icon: 'clock', write: true, confirmAlways: true, label: 'Poof xabarini rejalashtiryapman', source: 'Poof', description: "Poof xabarini BELGILANGAN VAQTDA yuborish uchun rejalashtirish (tasdiq kartasi chiqadi, cron o'sha vaqtda yuboradi). chat = aniq chat nomi/@username, text = xabar matni, time = HH:MM (Toshkent vaqti), date = YYYY-MM-DD (ixtiyoriy), day = 'ertaga' (ixtiyoriy). Foydalanuvchi vaqt aytsa poof_send_message EMAS, shu vosita.", schema: S({ chat: str('Chat nomi yoki @username'), text: str('Xabar matni'), time: str('Vaqt HH:MM (Toshkent)'), date: str('Sana YYYY-MM-DD'), day: str('ertaga') }, ['chat', 'text', 'time']) },
  { name: 'group_fill', icon: 'users', label: 'Guruhlar to\'lishini tekshiryapman', source: 'Guruhlar', description: 'Har guruhda nechta o\'quvchi.', schema: S({}) },
  { name: 'chart_data', icon: 'chart-column', label: 'Grafik ma\'lumotini hisoblayapman', source: 'Hisobotlar', description: "Tayyor grafik agregati: to'lov usuli, oylik moliya, guruh, davomat. Natijani make_chartga aynan ber.", schema: S({ kind: { type: 'string', enum: ['payment_methods', 'monthly_finance', 'group_fill', 'attendance_rate'] }, period: { type: 'string', enum: ['today', 'week', 'month', 'all', 'custom'] }, months: num('Oylar soni (default 6)'), from: str('YYYY-MM-DD'), to: str('YYYY-MM-DD') }) },
  // WRITE — tasdiqlash kerak
  { name: 'add_student', icon: 'user-plus', write: true, label: 'Yangi o\'quvchi qo\'shayapman', source: 'O\'quvchilar', description: 'Yangi o\'quvchi. teacherIdOrName va monthlyPayment majburiy.', schema: S({ fullName: str('F.I.SH'), teacherIdOrName: str('O\'qituvchi id/ismi'), monthlyPayment: num('Oylik to\'lov so\'m'), phone: str('Telefon'), email: str('Email'), password: str('Parol (bo\'sh bo\'lsa avtomatik)') }, ['fullName']) },
  { name: 'add_teacher', icon: 'user-plus', write: true, label: 'Yangi o\'qituvchi qo\'shayapman', source: 'O\'qituvchilar', description: 'Yangi o\'qituvchi.', schema: S({ fullName: str('F.I.SH'), subject: str('Fan'), salary: num('Oylik maosh'), phone: str('Telefon'), email: str('Email') }, ['fullName']) },
  { name: 'add_staff', icon: 'user-plus', write: true, label: 'Yangi xodim qo\'shayapman', source: 'Xodimlar', description: 'Yangi xodim.', schema: S({ fullName: str('F.I.SH'), position: str('Lavozim'), salary: num('Maosh'), phone: str('Telefon') }, ['fullName']) },
  { name: 'add_group', icon: 'users', write: true, label: 'Yangi guruh ochayapman', source: 'Guruhlar', description: 'Yangi guruh.', schema: S({ name: str('Guruh nomi'), subject: str('Fan'), teacherIdOrName: str('O\'qituvchi') }, ['name']) },
  { name: 'add_subject', icon: 'book-plus', write: true, label: 'Yangi fan qo\'shayapman', source: 'Fanlar', description: 'Yangi fan.', schema: S({ name: str('Fan nomi'), price: num('Narxi') }, ['name']) },
  { name: 'edit_record', icon: 'pen-line', write: true, label: 'Yozuvni tahrirlayapman', source: 'CRM', description: 'O\'quvchi/o\'qituvchi/xodim/guruh asosiy maydonlarini tahrirlash.', schema: S({ kind: { type: 'string', enum: ['student', 'teacher', 'staff', 'group'] }, idOrName: str('ID yoki ism'), fullName: str('Yangi ism'), phone: str('Telefon'), email: str('Email'), subject: str('Fan'), position: str('Lavozim'), amount: num('Oylik to\'lov/maosh'), status: str('active/inactive/frozen'), name: str('Guruh nomi') }) },
  { name: 'add_payment', icon: 'wallet', write: true, label: 'To\'lov yozayapman', source: 'To\'lovlar', description: 'To\'lov qo\'shish: student_fee (o\'quvchi), teacher_salary, staff_salary, other_income (boshqa daromad).', schema: S({ type: { type: 'string', enum: ['student_fee', 'teacher_salary', 'staff_salary', 'other_income'] }, personIdOrName: str('Shaxs id/ismi (other_income da kerak emas)'), amount: num('Summa so\'m'), method: str('cash/click/payme/paynet/uzum/uzcard/humo/visa/mastercard/applepay/googlepay/other'), note: str('Izoh') }, ['amount']) },
  { name: 'edit_payment', icon: 'pen-line', write: true, label: "To'lovni tahrirlayapman", source: "To'lovlar", description: "Mavjud to'lovni TAHRIRLASH (yangi yaratmaydi): usulni o'zgartirish cash/click/payme/paynet/uzum/uzcard/humo/visa/mastercard/applepay/googlepay/other, izoh/holat. Eng oxirgi mos to'lov olinadi.", schema: S({ personIdOrName: str('Shaxs id/ismi (bo\'sh = eng oxirgi to\'lov)'), paymentId: str("To'lov id (aniq bo'lsa)"), amount: num('Mos summa (aniqlash uchun)'), method: str('Yangi usul: cash/click/payme/paynet/uzum/uzcard/humo/visa/mastercard/applepay/googlepay/other'), note: str('Yangi izoh'), status: str('paid/unpaid') }) },
  { name: 'mark_attendance', icon: 'calendar-check', write: true, label: 'Davomat belgilayapman', source: 'Davomat', description: 'Davomat: present=keldi, absent=kelmadi, absent_reason=sababli.', schema: S({ kind: { type: 'string', enum: ['student', 'teacher', 'staff'] }, personIdOrName: str('Shaxs'), status: { type: 'string', enum: ['present', 'absent', 'absent_reason'] }, date: str('YYYY-MM-DD, default bugun'), reason: str('Sabab') }, ['personIdOrName']) },
  { name: 'add_notification', icon: 'bell-plus', write: true, label: 'Bildirishnoma yozayapman', source: 'Bildirishnomalar', description: 'O\'ziga bildirishnoma qo\'shish.', schema: S({ title: str('Sarlavha'), message: str('Matn') }) },
  { name: 'delete_record', icon: 'trash-2', write: true, danger: true, label: 'Yozuvni o\'chirayapman', source: 'CRM', description: 'O\'CHIRISH: student/teacher/staff/group/subject/payment.', schema: S({ kind: { type: 'string', enum: ['student', 'teacher', 'staff', 'group', 'subject', 'payment'] }, idOrName: str('ID yoki ism') }, ['kind', 'idOrName']) },
  { name: 'search_image', icon: 'image-search', label: 'Rasm qidiryapman', source: 'Bing / DuckDuckGo / Yandex rasmlari', description: "Internetdan rasm topish va chatga qo'yish (joy, yodgorlik, shaxs — aniq nom bilan). Foydalanuvchi rasm so'rasa ishlat. Query ni foydalanuvchi tilida, aniq yoz (masalan: Andijon Bog'ishamol Bobur bog'i choynak).", schema: S({ query: str('Qidiruv (aniq nom, foydalanuvchi tilida)'), count: num('Nechta rasm (1-6, default 6)') }) },
  { name: 'generate_image', icon: 'image-plus', label: 'Rasm generatsiya qilyapman', source: 'AI generatsiya', description: "Yangi rasm yaratish (bepul Pollinations, kalit kerak emas; Gemini/OpenAI kaliti bo'lsa o'sha ishlatiladi). Promptni batafsil inglizcha yoz.", schema: S({ prompt: str('Rasm tavsifi (inglizcha batafsil)') }) },
  { name: 'make_chart', icon: 'chart-pie', label: 'Grafik chizayapman', source: 'Grafik', description: "Chatda grafik chizish: line=chiziqli, bar=ustunli, pie/donut=doiraviy (ulush %). labels+series:[{name,data}]. CRM grafigida chart_data natijasini aynan ishlat, to'qima.", schema: S({ type: { type: 'string', enum: ['line', 'bar', 'pie', 'donut'] }, title: str('Grafik sarlavhasi'), labels: { type: 'array', items: { type: 'string' } }, data: { type: 'array', items: { type: 'number' } }, series: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, data: { type: 'array', items: { type: 'number' } } } } }, unit: str("Birlik: so'm, %, mlrd, ta") }) },
  { name: 'web_search', icon: 'globe', label: 'Internetdan qidiryapman', source: 'Internet (DuckDuckGo / Bing / Wikipedia)', description: "Internetdan real vaqt qidiruv: fakt, kompaniya/mahsulot egasi, narx, limit, statistika, yangilik — javobdan OLDIN chaqir. Natijalar [1][2] raqamli manbalar bilan keladi, javobda shu raqamlar bilan iqtibos qil.", schema: S({ query: str('Qidiruv so\'rovi (aniq, kerak bo\'lsa inglizcha kalit so\'zlar bilan)'), count: num('Natijalar soni (maks 6)') }) },
  { name: 'fetch_page', icon: 'file-text', label: 'Sahifani ochib o\'qiyapman', source: 'Internet sahifasi', description: "web_search natijasidagi sahifani ochib matnini olish (snippet yetarli bo'lmasa, masalan narx/limit jadvali).", schema: S({ url: str('Sahifa URL (qidiruv natijasidan)') }) },
];
const toolByName = Object.fromEntries(TOOLS.map(t => [t.name, t]));
const TABLES = { student: 'students', teacher: 'teachers', staff: 'staff', group: 'groups', subject: 'subjects', payment: 'payments' };
const LABELS = { student: "O'quvchi", teacher: "O'qituvchi", staff: 'Xodim', group: 'Guruh', subject: 'Fan', payment: "To'lov" };

// Model argumentlarini tolerant normallashtirish: noto'g'ri shakl butun turnni 400 qilmasin
// Reja qadamlari har doim o'zbekcha chiqadi: model inglizcha/tool nomi bilan yozsa o'giramiz
function uzPlanStep(raw) {
  let x = String(raw || '').trim();
  const exact = [
    [/list[_ ]payments?.*current month/i, "Joriy oy to'lovlarini olish"],
    [/calculate.*share.*payment method/i, "Har bir to'lov usuli ulushini hisoblash"],
    [/make[_ ]chart.*pie.*payment/i, "Ulushlarni doiraviy grafikda ko'rsatish"],
    [/make[_ ]chart/i, "Grafik chizish"],
    [/search[_ ]students?/i, "O'quvchilarni qidirish"],
    [/search[_ ]teachers?/i, "O'qituvchilarni qidirish"],
    [/search[_ ]staff/i, "Xodimlarni qidirish"],
    [/search[_ ]groups?/i, "Guruhlarni qidirish"],
    [/web[_ ]search/i, "Internetdan qidirish"],
    [/generate[_ ]image/i, "Rasm generatsiya qilish"],
    [/search[_ ]image/i, "Rasm qidirish"]
  ];
  for (const [re, uz] of exact) if (re.test(x)) return uz;
  x = x.replace(/\b[a-z]+(?:_[a-z]+)+\b/g, name => toolByName[name]?.label || name.replace(/_/g, ' '));
  const words = [
    [/\bcurrent month\b/gi, 'joriy oy'], [/\blast month\b/gi, "o'tgan oy"],
    [/\bpayment methods?\b/gi, "to'lov usullari"], [/\bpayments?\b/gi, "to'lovlar"],
    [/\bstudents?\b/gi, "o'quvchilar"], [/\bteachers?\b/gi, "o'qituvchilar"],
    [/\bstaff\b/gi, 'xodimlar'], [/\bgroups?\b/gi, 'guruhlar'], [/\bsubjects?\b/gi, 'fanlar'],
    [/\battendance\b/gi, 'davomat'], [/\bincome\b/gi, 'daromad'], [/\bexpenses?\b/gi, 'zarar'],
    [/\bmonthly\b/gi, 'oylik'], [/\bshare\b/gi, 'ulush'], [/\bchart\b/gi, 'grafik'],
    [/\bcalculate\b/gi, 'hisoblash'], [/\bsearch\b/gi, 'qidirish'], [/\bfind\b/gi, 'topish'],
    [/\badd\b/gi, "qo'shish"], [/\bcreate\b/gi, 'yaratish'], [/\bcheck\b/gi, 'tekshirish'],
    [/\bshow\b/gi, "ko'rsatish"], [/\blist\b/gi, "ro'yxati"], [/\breport\b/gi, 'hisobot'],
    [/\bfor\b/gi, 'uchun'], [/\beach\b/gi, 'har bir'], [/\bof\b/gi, ''], [/\bthe\b/gi, '']
  ];
  for (const [re, uz] of words) x = x.replace(re, uz);
  x = x.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
  return x ? x[0].toUpperCase() + x.slice(1) : x;
}
function normalizePlanSteps(a = {}) {
  const raw = a.steps ?? a.plan ?? a.items ?? a.tasks ?? a.text ?? a.step ?? [];
  let arr = [];
  if (Array.isArray(raw)) arr = raw;
  else if (typeof raw === 'string') arr = raw.split(/\r?\n|;|(?<=\.)\s+(?=\d+[.)]\s)/);
  else if (raw && typeof raw === 'object') arr = Object.values(raw);
  return arr.map(x => {
    if (x && typeof x === 'object') return String(x.title || x.step || x.text || x.name || x.description || '').trim();
    return String(x || '').replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim();
  }).map(uzPlanStep).filter(Boolean).slice(0, 8);
}
// Grafik ma'lumotini tolerant normallashtirish: model shakli har xil bo'lishi mumkin
function normalizeChart(a = {}) {
  const typeMap = { line: 'line', chiziqli: 'line', trend: 'line', bar: 'bar', column: 'bar', ustunli: 'bar', pie: 'pie', doiraviy: 'pie', donut: 'donut', doughnut: 'donut', halqa: 'donut' };
  const type = typeMap[String(a.type || a.chartType || a.kind || 'bar').toLowerCase()] || 'bar';
  const toNums = arr => (Array.isArray(arr) ? arr : []).map(v => {
    if (v && typeof v === 'object') v = v.value ?? v.y ?? v.amount ?? v.data;
    const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, ''));
    return isFinite(n) ? n : 0;
  }).slice(0, 60);
  let labels = a.labels || a.categories || a.x || a.names || [];
  if (!Array.isArray(labels)) labels = [];
  labels = labels.map(x => String((x && typeof x === 'object') ? (x.label ?? x.name ?? x.x ?? '') : x).slice(0, 40)).slice(0, 60);
  let series = a.series || a.datasets || a.lines || null;
  if (!Array.isArray(series) || !series.length) {
    const data = toNums(a.data || a.values || a.y || a.amounts);
    series = data.length ? [{ name: a.seriesName || a.name || '', data }] : [];
  }
  series = series.slice(0, 6).map((s, i) => {
    if (Array.isArray(s)) return { name: '', data: toNums(s) };
    return { name: String(s?.name || s?.label || '').slice(0, 60), data: toNums(s?.data || s?.values || s?.y) };
  }).filter(s => s.data.length);
  const n = Math.max(labels.length, ...series.map(s => s.data.length), 0);
  if (!labels.length) labels = Array.from({ length: n }, (_, i) => String(i + 1));
  labels = labels.slice(0, n);
  series.forEach(s => { while (s.data.length < labels.length) s.data.push(0); s.data = s.data.slice(0, labels.length); });
  if ((type === 'pie' || type === 'donut') && series.length) series = [series[0]];
  return { type, title: String(a.title || a.name || 'Grafik').slice(0, 120), labels, series, unit: String(a.unit || '').slice(0, 20) };
}

// Telefon: model har xil shaklda beradi (telefon/tel/raqam, raqam sifatida,
// ichki changes obyekti) — hammasi bitta kanonik +998... shakliga keladi.
function normalizePhone(v) {
  if (v === undefined || v === null) return v;
  const raw = String(v).trim();
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 9) return '+998' + digits;
  if (digits.length >= 10 && digits.length <= 15) return '+' + digits;
  return raw;
}
function parsePhoneFromText(text) {
  const t = String(text || '');
  const candidates = t.match(/\+?\d[\d\s\-()]{7,}\d/g) || [];
  let best = null;
  for (const c of candidates) {
    const digits = c.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 15) continue;
    // Summa/sana adashmasin: + belgisi, 998 prefiksi yoki 9 xonali UZ raqami
    if (!c.trim().startsWith('+') && !digits.startsWith('998') && digits.length !== 9) continue;
    const norm = normalizePhone(c);
    if (norm.startsWith('+998')) return norm;
    if (!best) best = norm;
  }
  return best;
}
const phoneDigits = v => String(v || '').replace(/\D/g, '');
// edit_record patchi (sof funksiya, test uchun): o'zgarmagan maydonlar
// (masalan identifikator sifatida kelgan ism) o'zgarish hisoblanmaydi —
// aks holda telefonsiz bo'sh tahrir ham "tahrirlandi" deb chiqardi.
function buildEditPatch(row, a = {}, now = new Date().toISOString()) {
  const patch = { updatedat: now };
  const intended = [];
  const set = (key, value) => { patch[key] = value; intended.push(key); };
  if (a.fullName && a.kind !== 'group') set('fullname', String(a.fullName).trim());
  if (a.name && a.kind === 'group') set('name', String(a.name).trim());
  if (a.phone !== undefined && String(a.phone).trim() !== '') set('phone', normalizePhone(a.phone));
  if (a.email && String(a.email).trim() !== '') set('email', String(a.email).trim().toLowerCase());
  if (a.subject !== undefined && String(a.subject).trim() !== '') set('subject', String(a.subject).trim());
  if (a.position && String(a.position).trim() !== '') set('position', String(a.position).trim());
  if (a.status && ['active', 'inactive', 'frozen'].includes(String(a.status).toLowerCase())) set('status', String(a.status).toLowerCase());
  if (a.amount !== undefined && a.amount !== null && String(a.amount).trim() !== '') {
    const amt = money(a.amount);
    if (a.kind === 'student') set('monthlypayment', amt); else set('salary', amt);
    Object.assign(patch, buildPaymentScheduleFields({ paymentAmount: amt, existingRow: row, nextStatus: a.status || row.status || 'active' }));
  }
  const same = (key, value) => {
    const cur = row ? row[key] : undefined;
    if (key === 'phone') return phoneDigits(cur) === phoneDigits(value) && phoneDigits(value) !== '';
    if (key === 'monthlypayment' || key === 'salary') return money(cur) === money(value);
    return String(cur ?? '').trim().toLowerCase() === String(value ?? '').trim().toLowerCase();
  };
  const changes = intended.filter(k => !same(k, patch[k]));
  for (const k of intended) if (!changes.includes(k)) delete patch[k];
  if (!changes.includes('monthlypayment') && !changes.includes('salary')) {
    for (const k of Object.keys(patch)) if (k !== 'updatedat' && !intended.includes(k)) delete patch[k];
  }
  return { patch, intended, changes };
}
function normalizeToolArgs(name, args) {
  const a = (args && typeof args === 'object' && !Array.isArray(args)) ? { ...args } : {};
  const alias = (dst, ...srcs) => { if (a[dst] === undefined || a[dst] === null || a[dst] === '') for (const k of srcs) if (a[k] !== undefined && a[k] !== null && a[k] !== '') { a[dst] = a[k]; break; } };
  // Model o'zgarishlarni ichki obyektga solishi mumkin: {changes:{phone:...}}
  for (const nest of ['changes', 'fields', 'data', 'update', 'patch', 'values']) {
    if (a[nest] && typeof a[nest] === 'object' && !Array.isArray(a[nest])) {
      for (const [k, v] of Object.entries(a[nest])) if (a[k] === undefined || a[k] === null || a[k] === '') a[k] = v;
    }
  }
  alias('phone', 'telefon', 'phoneNumber', 'phonenumber', 'tel', 'raqam', 'contact', 'mobile');
  alias('email', 'mail', 'pochta');
  if (a.phone !== undefined && a.phone !== null && String(a.phone).trim() !== '') a.phone = normalizePhone(a.phone);
  // Telefon raqami amount/monthlyPayment ga adashib tushsa — telefon deb olamiz
  if (name === 'edit_record' && !a.phone) {
    for (const k of ['amount', 'monthlyPayment', 'salary']) {
      const d = phoneDigits(a[k]);
      if (d.length >= 12 && d.startsWith('998')) { a.phone = normalizePhone(a[k]); delete a[k]; break; }
    }
  }
  if (name === 'plan') { a.steps = normalizePlanSteps(a); return a; }
  alias('query', 'q', 'search', 'text', 'keyword');
  alias('fullName', 'name', 'ism', 'fio', 'fullname');
  alias('idOrName', 'id', 'name', 'person', 'personIdOrName', 'fullName');
  alias('personIdOrName', 'person', 'idOrName', 'id', 'name', 'fullName', 'student', 'teacher', 'staff');
  alias('teacherIdOrName', 'teacher', 'teacherId', 'teacherName');
  alias('monthlyPayment', 'monthlypayment', 'paymentAmount', 'amount', 'price', 'summa');
  alias('salary', 'amount', 'maosh', 'summa');
  alias('amount', 'summa', 'price', 'monthlyPayment', 'salary');
  alias('name', 'title', 'nom');
  alias('title', 'name', 'sarlavha');
  alias('message', 'text', 'matn', 'description');
  alias('prompt', 'query', 'text', 'description');
  if (name === 'search_image' || name === 'web_search') alias('query', 'prompt', 'text', 'q');
  if (name === 'fetch_page') alias('url', 'link', 'href', 'page');
  if ((name === 'get_profile' || name === 'edit_record' || name === 'delete_record') && !a.kind) a.kind = 'student';
  if (name === 'mark_attendance') { if (!a.kind) a.kind = 'student'; if (!a.status) a.status = 'present'; }
  if (name === 'add_payment' || name === 'edit_payment') { alias('method', 'paymentMethod', 'paymentmethod', 'newMethod', 'usul', 'tolovUsuli', 'yangiUsul'); a.method = normalizeMethodValue(a.method); if (a.oldMethod) a.oldMethod = normalizeMethodValue(a.oldMethod); }
  if (name === 'add_payment' && !a.type) a.type = a.personIdOrName ? 'student_fee' : 'other_income';
  if (name === 'edit_payment') alias('paymentId', 'payment_id', 'tolovId');
  if (name.startsWith('poof_')) { alias('chat', 'chatName', 'peer', 'name', 'title', 'username', 'kimga'); if (name === 'poof_send_message' || name === 'poof_schedule_message') { alias('text', 'message', 'matn', 'xabar'); alias('time', 'vaqt', 'at', 'soat'); alias('date', 'sana'); } }
  if (name === 'add_staff') { if (!a.position) a.position = 'Xodim'; if (a.salary === undefined) a.salary = 0; }
  if (name === 'add_notification') { if (!a.title) a.title = 'Bildirishnoma'; if (!a.message) a.message = a.title; }
  if (name === 'chart_data') {
    alias('kind', 'metric', 'aggregate', 'chartKind');
    const kinds = { payment_method: 'payment_methods', paymentmethods: 'payment_methods', methods: 'payment_methods', monthly: 'monthly_finance', finance: 'monthly_finance', income_expense: 'monthly_finance', groups: 'group_fill', attendance: 'attendance_rate' };
    a.kind = kinds[String(a.kind || '').toLowerCase()] || a.kind || 'payment_methods';
    if (!a.period) a.period = 'all';
    if (!a.months) a.months = 6;
  }
  return a;
}
function describeAction(name, rawArgs = {}) {
  const a = normalizeToolArgs(name, rawArgs);
  const poofText = tx => { const s = String(tx || ''); return s.slice(0, 1500) + (s.length > 1500 ? `… (jami ${s.length} belgi)` : ''); };
  if (name === 'poof_send_message') return `Poof: "${a.chat || '?'}" chatiga xabar yuborish: "${poofText(a.text)}"`;
  if (name === 'poof_schedule_message') return `Poof reja: ${a.date ? a.date + ' ' : ''}${a.day ? a.day + ' ' : ''}soat ${a.time || '?'} da "${a.chat || '?'}" chatiga xabar: "${poofText(a.text)}"`;
  if (name === 'edit_record') {
    const parts = [];
    if (a.phone) parts.push('telefon: ' + normalizePhone(a.phone));
    if (a.email) parts.push('email: ' + a.email);
    if (a.fullName) parts.push('ism: ' + a.fullName);
    if (a.status) parts.push('holat: ' + a.status);
    if (a.amount !== undefined && a.amount !== null && String(a.amount).trim() !== '') parts.push('summa: ' + fmt(a.amount));
    const who2 = a.idOrName || a.fullName || a.name || '';
    return `${toolByName[name]?.label || name}: ${who2}${parts.length ? ' — ' + parts.join(', ') : ''}`;
  }
  const amt = a.amount || a.monthlyPayment || a.salary;
  const who = a.fullName || a.name || a.personIdOrName || a.idOrName || a.title || '';
  return `${toolByName[name]?.label || name}: ${who}${amt ? ' — ' + fmt(amt) : ''}${a.type ? ' (' + a.type + ')' : ''}${name === 'add_payment' && a.method ? ' — ' + (METHOD_LABELS[a.method] || a.method) : ''}${name === 'edit_payment' && a.method ? ' — usul: ' + (a.oldMethod ? (METHOD_LABELS[a.oldMethod] || a.oldMethod) + ' → ' : '') + (METHOD_LABELS[a.method] || a.method) : ''}${a.status && name === 'mark_attendance' ? ' — ' + a.status : ''}`;
}

// ── Qidiruv iqtisodi: bitta turnda odatda 1 ta web_search (Groq TPM tejash) ──
const QUERY_STOP = new Set(['the','and','for','with','what','how','much','many','per','qancha','qaysi','kim','nima','uchun','bilan','haqida','beradi','boladi',"bo'ladi",'free','tier']);
function queryTokens(q) {
  return new Set(String(q || '').toLowerCase().replace(/[’‘`ʻʼ]/g, "'").replace(/[^a-z0-9' ]/g, ' ')
    .split(/\s+/).filter(w => (w.length > 2 || /\d/.test(w)) && !QUERY_STOP.has(w)));
}
function querySimilarity(a, b) {
  const A = queryTokens(a), B = queryTokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const w of A) if (B.has(w)) inter++;
  return inter / Math.min(A.size, B.size); // containment: biri ikkinchisining ichida bo'lsa ham o'xshash
}
// null = qidirishga ruxsat; aks holda blok sababi. 2-qidiruv faqat: 1-si <3 natija
// bergan bo'lsa yoki foydalanuvchi ko'p mavzuli savol bergan (ctx.turn.multiTopic) va so'rov o'xshash bo'lmasa.
function searchGate(turn, query) {
  const searches = turn?.searches || [];
  if (!searches.length) return null;
  if (searches.some(s => querySimilarity(s.query, query) >= 0.5)) return 'similar';
  const last = searches[searches.length - 1];
  if (last.count < 3) return null;
  if (turn.multiTopic && searches.length < 3) return null;
  return 'enough';
}
const SEARCH_BLOCK_NOTE = "Qayta qidirma: shu turnda allaqachon qidirilgan, oldingi manbalar [1][2]... yetarli. Endi o'shalardan javob yoz.";
// Modelga ixcham natija: top 6, snippet <=220, jami <=1800 belgi (Groq: <=700)
function compactSearchData(query, results, cap = 1800) {
  const groqCap = cap <= 700;
  let items = results.slice(0, groqCap ? 3 : 6).map(r => ({
    n: r.n, title: String(r.title || '').slice(0, groqCap ? 60 : 90), domain: r.domain,
    snippet: String(r.snippet || '').slice(0, groqCap ? 110 : (/wikipedia/.test(r.domain||'') ? 520 : /\.uz$/.test(r.domain||'') ? 340 : 220)), image: r.image || ''
  }));
  const note = groqCap
    ? "Shu natijalardan javob yoz, [1] [2] iqtibos qo'y. Qayta qidirma."
    : "Javobni SHU natijalardan yoz, har faktga [1] [2] iqtibos qo'y. Qayta web_search chaqirma — bitta qidiruv yetarli. Snippet yetmasa fetch_page bilan eng mos sahifani och. Manbalar chatda avtomatik chiqadi, URL ro'yxatini takrorlama.";
  let data = { query: String(query || '').slice(0, groqCap ? 50 : 80), results: items, note };
  while (JSON.stringify(data).length > cap && items.length > 2) { items = items.slice(0, -1); data = { ...data, results: items }; }
  while (JSON.stringify(data).length > cap) {
    const longest = items.reduce((m, x) => (x.snippet.length > (m?.snippet.length || 0) ? x : m), null);
    if (!longest || longest.snippet.length <= 30) break;
    longest.snippet = longest.snippet.slice(0, Math.floor(longest.snippet.length * 0.7));
  }
  return data;
}


// Mavjud to'lovni topish: id aniq bo'lsa o'sha, aks holda shaxsning (yoki umuman)
// eng oxirgi to'lovi; amount berilsa summasi mos kelgani afzal.
async function findPaymentForEdit(userId, a = {}) {
  const pays = (await allPayments(userId)).slice()
    .sort((x, y) => String(payDate(y) || '').localeCompare(String(payDate(x) || '')));
  if (!pays.length) throw new Error("Tahrirlash uchun to'lov topilmadi");
  let pool = pays;
  if (a.paymentId) {
    pool = pays.filter(p => String(rowId(p)) === String(a.paymentId));
    if (!pool.length) throw new Error("To'lov topilmadi: " + a.paymentId);
  } else if (a.personIdOrName) {
    const [st, te, sf] = await Promise.all([fetchTenant('students', userId), fetchTenant('teachers', userId), fetchTenant('staff', userId)]);
    const people = [...st, ...te, ...sf];
    const ids = new Set(match(people, a.personIdOrName).map(r => String(rowId(r))));
    if (people.some(r => String(rowId(r)) === String(a.personIdOrName))) ids.add(String(a.personIdOrName));
    if (ids.size) {
      const byPerson = pays.filter(p => ['studentid','teacherid','staffid'].some(k => ids.has(String(pick(p, k, k.replace('id','Id'))))));
      if (byPerson.length) pool = byPerson;
    }
  }
  if (a.amount && money(a.amount) > 0) {
    const byAmount = pool.filter(p => money(p.amount) === money(a.amount));
    if (byAmount.length) pool = byAmount;
  }
  return pool[0];
}
function isEditPaymentText(text) {
  const t = String(text || '').toLowerCase().replace(/[’‘`ʻʼ]/g, "'");
  const edit = /o'zgartir|ozgartir|tahrir|almashtir|o'zgartirib|tahrirlab|edit|change|измен|помен/.test(t);
  const pay = /to'lov|tolov|usul|payment|method|оплат|способ/.test(t) || !!parsePaymentMethod(t);
  const addOnly = /qo'sh|qosh|yangi to'lov|to'lov yoz|to'lov kirit/.test(t) && !edit;
  return edit && pay && !addOnly;
}

async function execute(userId, name, rawArgs = {}, ctx = {}) {
  const a = normalizeToolArgs(name, rawArgs);
  const now = new Date().toISOString();
  switch (name) {
    case 'plan': return { data: { ok: true }, summary: 'Reja tayyor: ' + (a.steps || []).length + ' qadam' };
    case 'dashboard_summary': {
      const [st, te, sf, gr, pays, debtMap] = await Promise.all([
        fetchTenant('students', userId), fetchTenant('teachers', userId), fetchTenant('staff', userId),
        fetchTenant('groups', userId), allPayments(userId), getDebtsSummaryMap(userId, null).catch(() => null)]);
      const [f, t] = periodRange('month'); const m = sums(pays.filter(p => inPeriod(p, f, t)));
      const data = { oquvchilar: st.length, faolOquvchilar: st.filter(s => (s.status || 'active') === 'active').length, oqituvchilar: te.length, xodimlar: sf.length, guruhlar: gr.length, shuOy: m, jami: sums(pays), qarz: debtMap ? debtMap.total || debtMap : undefined };
      return { data, summary: `${data.faolOquvchilar} faol o'quvchi, shu oy sof foyda ${fmt(m.sofFoyda)}` };
    }
    case 'search_students': case 'search_teachers': case 'search_staff': {
      const table = { search_students: 'students', search_teachers: 'teachers', search_staff: 'staff' }[name];
      const rows = match(await fetchTenant(table, userId), a.query);
      return { data: rows.slice(0, 50).map(briefPerson), summary: rows.length + ' ta topildi' };
    }
    case 'search_groups': { const rows = match(await fetchTenant('groups', userId), a.query); return { data: rows.slice(0, 50).map(briefGroup), summary: rows.length + ' ta guruh' }; }
    case 'search_subjects': { const rows = match(await fetchTenant('subjects', userId), a.query); return { data: rows.slice(0, 50).map(r => ({ id: String(rowId(r)), nom: r.name, narx: money(r.price) })), summary: rows.length + ' ta fan' }; }
    case 'get_profile': {
      const row = await findOne(TABLES[a.kind], userId, a.idOrName, LABELS[a.kind]);
      let extra = {};
      if (a.kind === 'student' || a.kind === 'teacher' || a.kind === 'staff') {
        const pays = (await allPayments(userId)).filter(p => String(pick(p, a.kind + 'id', a.kind + 'Id')) === String(rowId(row)));
        extra = { tolovlarSoni: pays.length, tolanganJami: pays.filter(p => p.status === 'paid').reduce((s, p) => s + money(p.amount), 0) };
      }
      return { data: clean(row, extra), summary: nameOf(row) + ' profili ochildi' };
    }
    case 'list_payments': {
      const [f, t] = periodRange(a.period || 'all', a.from, a.to);
      let pays = (await allPayments(userId)).filter(p => inPeriod(p, f, t));
      if (a.type) pays = pays.filter(p => (pick(p, 'paymenttype', 'paymentType') || 'student_fee') === a.type);
      pays.sort((x, y) => String(payDate(y)).localeCompare(String(payDate(x))));
      const data = pays.slice(0, Math.min(a.limit || 30, 100)).map(p => ({ id: String(rowId(p)), sana: String(payDate(p) || '').slice(0, 10), summa: money(p.amount), tur: pick(p, 'paymenttype', 'paymentType'), usul: pick(p, 'paymentmethod', 'paymentMethod'), holat: p.status, izoh: p.note || '' }));
      return { data: { jami: pays.length, yigindi: sums(pays), tolovlar: data }, summary: pays.length + " ta to'lov, daromad " + fmt(sums(pays).daromad) };
    }
    case 'reports_summary': {
      const [f, t] = periodRange(a.period || 'month', a.from, a.to);
      const pays = (await allPayments(userId)).filter(p => inPeriod(p, f, t));
      const data = { davr: { dan: f, gacha: t }, ...sums(pays), tranzaksiyalar: pays.length };
      return { data, summary: `Daromad ${fmt(data.daromad)}, zarar ${fmt(data.zarar)}, sof ${fmt(data.sofFoyda)}` };
    }
    case 'list_debtors': {
      const debts = (await fetchAll('debts')).filter(d => String(adminOf(d)) === String(userId) && d.status !== 'paid' && money(pick(d, 'remainingamount', 'remainingAmount', 'amount')) > 0);
      const [st, te, sf] = await Promise.all([fetchTenant('students', userId), fetchTenant('teachers', userId), fetchTenant('staff', userId)]);
      const names = {}; [...st, ...te, ...sf].forEach(r => names[String(rowId(r))] = nameOf(r));
      const data = debts.map(d => ({ ism: names[String(pick(d, 'entityid', 'entityId'))] || 'Noma\'lum', tur: pick(d, 'entitytype', 'entityType'), qarz: money(pick(d, 'remainingamount', 'remainingAmount', 'amount')), muddat: String(pick(d, 'duedate', 'dueDate') || '').slice(0, 10) }))
        .sort((x, y) => y.qarz - x.qarz);
      return { data: { soni: data.length, jamiQarz: data.reduce((s, d) => s + d.qarz, 0), qarzdorlar: data.slice(0, 50) }, summary: data.length + ' qarzdor, jami ' + fmt(data.reduce((s, d) => s + d.qarz, 0)) };
    }
    case 'attendance_by_date': {
      const date = a.date || todayTashkent();
      const rows = (await fetchTenant('attendances', userId)).filter(r => String(r.date).slice(0, 10) === date);
      const [st, te, sf] = await Promise.all([fetchTenant('students', userId), fetchTenant('teachers', userId), fetchTenant('staff', userId)]);
      const names = {}; [...st, ...te, ...sf].forEach(r => names[String(rowId(r))] = nameOf(r));
      const data = rows.map(r => ({ ism: names[String(pick(r, 'studentid', 'teacherid', 'staffid'))] || '?', tur: attTypeOf(r), holat: attStatusOf(r), sabab: r.reason || '' }));
      const count = s => data.filter(d => d.holat === s).length;
      return { data: { sana: date, keldi: count('present'), kelmadi: count('absent'), sababli: count('absent_reason'), royxat: data.slice(0, 100) }, summary: `${date}: ${count('present')} keldi, ${count('absent')} kelmadi` };
    }
    case 'list_notifications': {
      const rows = (await fetchAll('notifications')).filter(n => String(pick(n, 'recipientid', 'recipientId', 'admincustomerid')) === String(userId))
        .sort((x, y) => String(pick(y, 'createdat', 'createdAt')).localeCompare(String(pick(x, 'createdat', 'createdAt'))));
      return { data: rows.slice(0, Math.min(a.limit || 20, 50)).map(n => ({ sarlavha: n.title, matn: n.message, sana: pick(n, 'createdat', 'createdAt'), oqilgan: !!pick(n, 'isread', 'isRead') })), summary: rows.length + ' ta bildirishnoma' };
    }
    case 'group_fill': {
      const gr = await fetchTenant('groups', userId);
      return { data: gr.map(briefGroup), summary: gr.length + ' ta guruh' };
    }
    case 'chart_data': {
      let data;
      if (a.kind === 'payment_methods' || a.kind === 'monthly_finance') {
        data = aggregateChartData(a.kind, { payments: await allPayments(userId) }, a);
      } else if (a.kind === 'group_fill') {
        data = aggregateChartData(a.kind, { groups: await fetchTenant('groups', userId) }, a);
      } else if (a.kind === 'attendance_rate') {
        data = aggregateChartData(a.kind, { attendances: await fetchTenant('attendances', userId) }, a);
      } else throw new Error('Noma\'lum grafik turi: ' + a.kind);
      const points = data.labels.length;
      return { data, summary: points ? `Grafik ma'lumoti tayyor: ${data.title} (${points} ta nuqta)` : `Grafik uchun ma'lumot yo'q: ${data.title}` };
    }
    case 'poof_list_chats': case 'poof_read_messages': case 'poof_send_message': case 'poof_schedule_message': {
      const poof = require('./poofChats');
      const action = { poof_list_chats: 'list', poof_read_messages: 'read', poof_send_message: 'send', poof_schedule_message: 'schedule' }[name];
      return poof.run(userId, action, a);
    }
    // ── WRITE ──
    case 'add_student': {
      const teacher = await findOne('teachers', userId, a.teacherIdOrName, "O'qituvchi");
      if (!(money(a.monthlyPayment) > 0)) throw new Error("Oylik to'lov 0 dan katta bo'lishi kerak");
      const id = crypto.randomUUID();
      const sched = buildPaymentScheduleFields({ paymentType: 'monthly_end', paymentAmount: money(a.monthlyPayment), paymentStartDate: now, existingRow: null, nextStatus: 'active' });
      const row = { id, fullname: a.fullName.trim(), email: (a.email || '').toLowerCase(), phone: a.phone || '', password: await bcrypt.hash(a.password || crypto.randomBytes(6).toString('hex'), 10), teacherid: String(rowId(teacher)), admincustomerid: String(userId), group: 'A', totalxp: 0, monthlypayment: money(a.monthlyPayment), workinghours: '0:00', comment: '', extrainfo: {}, groupids: [], status: 'active', avatar: null, location: null, lessoncount: 0, ...sched, createdat: now, updatedat: now };
      await safeWrite({ table: 'students', op: 'insert', payload: row, required: ['id', 'fullname', 'admincustomerid'] });
      return { data: briefPerson(row), summary: `O'quvchi qo'shildi: ${a.fullName}` };
    }
    case 'add_teacher': {
      const id = crypto.randomUUID();
      const sched = buildPaymentScheduleFields({ paymentType: 'monthly_end', paymentAmount: money(a.salary), paymentStartDate: now, existingRow: null, nextStatus: 'active' });
      const row = { id, fullname: a.fullName.trim(), email: (a.email || `teacher-${id.slice(0, 8)}@c.crm`).toLowerCase(), password: await bcrypt.hash(crypto.randomBytes(6).toString('hex'), 10), phone: a.phone || '', subject: a.subject || '', gender: 'male', description: '', birthdate: null, salary: money(a.salary), workinghours: '0:00', admincustomerid: String(userId), students: [], status: 'active', avatar: null, location: null, lessons: [], telegram: null, ...sched, createdat: now, updatedat: now };
      await safeWrite({ table: 'teachers', op: 'insert', payload: row, required: ['id', 'fullname', 'admincustomerid'] });
      return { data: briefPerson(row), summary: `O'qituvchi qo'shildi: ${a.fullName}` };
    }
    case 'add_staff': {
      const id = crypto.randomUUID();
      const sched = buildPaymentScheduleFields({ paymentType: 'monthly_end', paymentAmount: money(a.salary), paymentStartDate: now, existingRow: null, nextStatus: 'active' });
      const row = { id, fullname: a.fullName.trim(), position: a.position, phone: a.phone || '', salary: money(a.salary), status: 'active', gender: '', birthdate: null, description: '', workdays: [], admincustomerid: String(userId), paidamount: 0, lastpayment: null, avatar: null, location: null, telegram: null, ...sched, createdat: now, updatedat: now };
      await safeWrite({ table: 'staff', op: 'insert', payload: row, required: ['id', 'fullname', 'admincustomerid'] });
      return { data: briefPerson(row), summary: `Xodim qo'shildi: ${a.fullName}` };
    }
    case 'add_group': {
      let teacher = null;
      if (a.teacherIdOrName) teacher = await findOne('teachers', userId, a.teacherIdOrName, "O'qituvchi");
      const row = { id: crypto.randomUUID(), admincustomerid: String(userId), name: a.name.trim(), type: 'Til', subject: a.subject || '', description: '', teacherid: teacher ? String(rowId(teacher)) : null, teachername: teacher ? nameOf(teacher) : '', students: [], password: '', schedule: [], telegram: null, avatar: null, status: 'active', createdat: now, updatedat: now };
      await safeWrite({ table: 'groups', op: 'insert', payload: row, required: ['id', 'name', 'admincustomerid'] });
      return { data: briefGroup(row), summary: `Guruh ochildi: ${a.name}` };
    }
    case 'add_subject': {
      const row = { id: crypto.randomUUID(), name: a.name.trim(), teacherid: null, price: money(a.price), group: 'A', admincustomerid: String(userId), status: 'active', createdat: now, updatedat: now };
      await safeWrite({ table: 'subjects', op: 'insert', payload: row, required: ['id', 'name', 'admincustomerid'] });
      return { data: { id: row.id, nom: row.name, narx: row.price }, summary: `Fan qo'shildi: ${a.name}` };
    }
    case 'edit_record': {
      const table = TABLES[a.kind];
      if (!table) throw new Error('Tahrirlash turi aniq emas (student/teacher/staff/group)');
      const row = await findOne(table, userId, a.idOrName, LABELS[a.kind]);
      const { patch, intended, changes } = buildEditPatch(row, a, now);
      if (!intended.length) throw new Error("Tahrir uchun hech qanday maydon kelmadi (telefon/email/ism/summa). Qiymatni aniq berib qayta chaqir — saqlanmagan narsani 'tahrirlandi' dema.");
      if (!changes.length) {
        // Qiymat allaqachon xuddi shunday — bu haqiqiy holat, yolg'on emas
        const cur = a.kind === 'group' ? briefGroup(row) : briefPerson(row);
        return { data: { ...cur, alreadySet: intended }, summary: `${LABELS[a.kind]}: qiymat allaqachon shunday (${nameOf(row)}${row.phone ? ', telefon: ' + row.phone : ''})` };
      }
      // required: ustun topilmasa jimgina tashlab ketilmaydi, aniq xato chiqadi
      await safeWrite({ table, op: 'update', id: rowId(row), payload: patch, required: changes });
      // Read-back: yozilganini bazadan qayta o'qib tekshiramiz
      const verified = await findOne(table, userId, String(rowId(row)), LABELS[a.kind]).catch(() => null);
      if (!verified) throw new Error("Tahrir yozildi, lekin qayta o'qib tekshirib bo'lmadi. Qayta so'rab tekshir.");
      for (const k of changes) {
        const ok = k === 'phone' ? phoneDigits(verified[k]) === phoneDigits(patch[k])
          : (k === 'monthlypayment' || k === 'salary') ? money(verified[k]) === money(patch[k])
          : String(verified[k] ?? '').trim().toLowerCase() === String(patch[k] ?? '').trim().toLowerCase();
        if (!ok) throw new Error(`Saqlanmadi: ${k} bazada '${verified[k] ?? ''}' bo'lib qoldi, kutilgan '${patch[k]}'. Qayta urinib ko'r.`);
      }
      const detail = changes.map(k => k === 'phone' ? 'telefon: ' + verified.phone
        : k === 'email' ? 'email: ' + verified.email
        : k === 'fullname' ? 'ism: ' + nameOf(verified)
        : k === 'status' ? 'holat: ' + verified.status
        : (k === 'monthlypayment' || k === 'salary') ? 'summa: ' + fmt(verified[k])
        : k + ': ' + verified[k]).join(', ');
      const brief = a.kind === 'group' ? briefGroup(verified) : briefPerson(verified);
      return { data: { ...brief, changed: changes }, summary: `${LABELS[a.kind]} tahrirlandi: ${nameOf(verified)}${detail ? ' — ' + detail : ''}` };
    }
    case 'add_payment': {
      if (!(money(a.amount) > 0)) throw new Error('Summa 0 dan katta bo\'lishi kerak');
      const month = todayTashkent().slice(0, 7);
      if (a.type === 'staff_salary') {
        const person = await findOne('staff', userId, a.personIdOrName, 'Xodim');
        const row = { id: crypto.randomUUID(), staffid: String(rowId(person)), admincustomerid: String(userId), amount: money(a.amount), month, status: 'paid', paymenttype: 'staff_salary', paymentmethod: a.method || 'cash', note: a.note || '', paidat: now, createdat: now, updatedat: now };
        await safeWrite({ table: 'staffpayments', op: 'insert', payload: row, required: ['id', 'staffid', 'amount'] });
        return { data: row, summary: `Xodim maoshi yozildi: ${nameOf(person)} — ${fmt(a.amount)}` };
      }
      let student = null, teacher = null;
      if (a.type === 'student_fee') { student = await findOne('students', userId, a.personIdOrName, "O'quvchi"); teacher = await findOne('teachers', userId, pick(student, 'teacherid', 'teacherId'), "O'qituvchi").catch(() => null); }
      if (a.type === 'teacher_salary') teacher = await findOne('teachers', userId, a.personIdOrName, "O'qituvchi");
      const row = { id: crypto.randomUUID(), studentid: student ? String(rowId(student)) : null, teacherid: teacher ? String(rowId(teacher)) : null, admincustomerid: String(userId), amount: money(a.amount), month, status: 'paid', paymenttype: a.type, paymentmethod: a.method || 'cash', note: a.note || '', paidat: now, createdat: now, updatedat: now };
      await safeWrite({ table: 'payments', op: 'insert', payload: row, required: ['id', 'admincustomerid', 'amount'] });
      if (a.type !== 'other_income') {
        await applyPaymentToOldestDebts({ adminId: userId, entityType: a.type === 'teacher_salary' ? 'teacher' : 'student', entityId: a.type === 'teacher_salary' ? row.teacherid : row.studentid, amount: row.amount, paymentId: row.id, paidAt: now }).catch(() => {});
      }
      return { data: row, summary: `To'lov yozildi: ${fmt(a.amount)} (${a.type}, ${METHOD_LABELS[a.method || 'cash']})` };
    }
    case 'edit_payment': {
      if (!a.method && a.note === undefined && !a.status) throw new Error("Nima o'zgartirish kerakligini ayting (masalan: usulini Click ga o'zgartir)");
      const row = await findPaymentForEdit(userId, a);
      const oldMethod = methodKey(row);
      const patch = { updatedat: now };
      if (a.method) patch.paymentmethod = a.method;
      if (a.note !== undefined) patch.note = a.note;
      if (a.status) patch.status = a.status;
      await safeWrite({ table: row._staff ? 'staffpayments' : 'payments', op: 'update', id: rowId(row), payload: patch });
      const change = a.method ? `usul ${METHOD_LABELS[oldMethod] || oldMethod} → ${METHOD_LABELS[a.method] || a.method}` : 'tahrirlandi';
      return { data: { id: String(rowId(row)), amount: money(row.amount), oldMethod, newMethod: a.method || oldMethod }, summary: `To'lov tahrirlandi (${fmt(row.amount)}): ${change}` };
    }
    case 'mark_attendance': {
      const table = TABLES[a.kind];
      const person = await findOne(table, userId, a.personIdOrName, LABELS[a.kind]);
      const date = a.date || todayTashkent();
      const rows = await fetchTenant('attendances', userId);
      const ex = rows.find(r => String(pick(r, a.kind + 'id')) === String(rowId(person)) && String(r.date).slice(0, 10) === date && attTypeOf(r) === a.kind);
      if (ex) await safeAttendanceUpdate(rowId(ex), { ...attStatusField(a.status), reason: a.reason || '', updatedat: now });
      else await safeAttendanceInsert({ id: crypto.randomUUID(), studentid: a.kind === 'student' ? String(rowId(person)) : null, teacherid: a.kind === 'teacher' ? String(rowId(person)) : (a.kind === 'student' ? pick(person, 'teacherid', 'teacherId') || null : null), staffid: a.kind === 'staff' ? String(rowId(person)) : null, groupid: null, date, ...attStatusField(a.status), reason: a.reason || '', admincustomerid: String(userId), createdat: now, updatedat: now });
      return { data: { ism: nameOf(person), sana: date, holat: a.status }, summary: `Davomat: ${nameOf(person)} — ${a.status}` };
    }
    case 'add_notification': {
      const row = { id: crypto.randomUUID(), admincustomerid: String(userId), recipientid: String(userId), title: a.title, message: a.message, type: 'ai_agent', priority: 'normal', isread: false, createdat: now, updatedat: now };
      await safeWrite({ table: 'notifications', op: 'insert', payload: row, required: ['id', 'title'] });
      return { data: { id: row.id }, summary: 'Bildirishnoma qo\'shildi' };
    }
    case 'delete_record': {
      const table = TABLES[a.kind];
      const row = await findOne(table, userId, a.idOrName, LABELS[a.kind]);
      const { error } = await supabase.from(table).delete().eq('id', String(rowId(row)));
      if (error) throw new Error(error.message);
      return { data: { deleted: String(rowId(row)) }, summary: `${LABELS[a.kind]} o'chirildi: ${nameOf(row) || rowId(row)}` };
    }
    case 'search_image': {
      const images = await searchImages(a.query, a.count || 6, null, ctx.onProgress);
      if (!images.length) throw new Error(`"${a.query}" bo'yicha rasm topilmadi. Boshqa so'z bilan urinib ko'ring.`);
      return { data: { found: images.length, titles: images.map(i => i.title), note: 'Rasmlar chatda ko\'rsatildi. Foydalanuvchiga qisqa ayt, URL yozma.' }, summary: `${images.length} ta rasm topildi (${images[0].source})`, images };
    }
    case 'generate_image': {
      const { generateImage } = require('./aiProviders');
      const img = await generateImage({ provider: ctx.provider, key: ctx.key, prompt: a.prompt, onProgress: ctx.onProgress });
      // Generatsiya so'ralganda HECH QACHON qidiruvga tushmaymiz: server ololmasa
      // ham Pollinations to'g'ridan-to'g'ri havolasi karta bo'lib chiqadi.
      return { data: { generated: true, note: 'Rasm chatda ko\'rsatildi. Qisqa tasdiqla, URL yozma, havola to\'qima.' }, summary: 'Rasm yaratildi (' + img.source + (img.direct ? ', to\'g\'ridan-to\'g\'ri yuklanadi' : '') + ')', images: [img] };
    }
    case 'make_chart': {
      const chart = normalizeChart(a);
      if (!chart.series.length || !chart.labels.length) throw new Error('Grafik uchun ma\'lumot yetarli emas (labels va data/series kerak)');
      const typeUz = { line: 'chiziqli', bar: 'ustunli', pie: 'doiraviy', donut: 'halqa' }[chart.type];
      return { data: { chartShown: true, type: chart.type, title: chart.title, note: 'Grafik chatda ko\'rsatildi. Endi qisqa xulosa yoz, raqamlarni jadval qilib takrorlama.' }, summary: `Grafik chizildi: ${chart.title} (${typeUz}, ${chart.labels.length} ta nuqta)`, chart };
    }
    case 'web_search': {
      ctx.turn = ctx.turn || { searches: [] };
      ctx.turn.searches = ctx.turn.searches || [];
      if (searchGate(ctx.turn, a.query)) {
        return { data: { alreadySearched: true, note: SEARCH_BLOCK_NOTE }, summary: 'Qidiruv takrorlanmadi — oldingi manbalar yetarli', sources: [] };
      }
      a.query = fixUzTypos(a.query);
      const results = (await webSearch(a.query, Math.min(6, a.count || 6), null, ctx.onProgress, { budgetMs: ctx.searchBudgetMs || 8000 })).slice(0, 6);
      ctx.turn.searches.push({ query: a.query, count: results.length });
      if (!results.length) throw new Error(`"${a.query}" bo'yicha internetda natija topilmadi. Boshqa so'zlar bilan qayta qidirib ko'r yoki bilmasligingni ayt — to'qima.`);
      return {
        data: compactSearchData(a.query, results, ctx.provider === 'groq' ? 700 : 1800),
        summary: `${results.length} ta manba topildi`,
        sources: results
      };
    }
    case 'fetch_page': {
      const page = await fetchPage(a.url, null, { ms: ctx.fetchMs || 4000 });
      const cap = ctx.provider === 'groq' ? 520 : 6000; // JSON bilan jami ~700 belgi (Groq TPM)
      return { data: { title: String(page.title || '').slice(0, 120), url: page.url, domain: page.domain, image: page.image || '', images: page.images || [], text: page.text.slice(0, cap), note: 'Shu matndan javob yoz, iqtibos qil. Qayta qidirma.' }, summary: `Sahifa o'qildi: ${page.domain}`, sources: [{ n: 0, title: page.title, url: page.url, domain: page.domain, snippet: page.text.slice(0, 200), source: 'Sahifa' }] };
    }
    default: throw new Error('Noma\'lum vosita: ' + name);
  }
}


// Rasm qidiruv: veb manbalar (Bing/DuckDuckGo/Yandex, kalitsiz) + ochiq litsenziya zaxira.
const IMG_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
async function fetchText(url, fetchImpl, headers = {}, ms = 3500) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await (fetchImpl || fetch)(url, { headers: { 'User-Agent': IMG_UA, 'Accept-Language': 'uz,ru;q=0.9,en;q=0.8', ...headers }, signal: ctrl.signal, redirect: 'follow' });
    if (!r.ok) return null;
    return await r.text();
  } catch (e) { return null; } finally { clearTimeout(t); }
}
async function fetchJson(url, fetchImpl) {
  const txt = await fetchText(url, fetchImpl, { 'User-Agent': 'CludeCRM-AI/1.0' }, 4000);
  try { return txt ? JSON.parse(txt) : null; } catch (e) { return null; }
}
function shapeOpenverse(json, count) {
  return (json?.results || []).filter(r => r.url).slice(0, count).map(r => ({
    url: r.url, thumb: r.thumbnail || r.url, title: (r.title || 'Rasm').slice(0, 90),
    attribution: [r.creator, r.license ? ('CC ' + String(r.license).toUpperCase()) : ''].filter(Boolean).join(' · '),
    source: 'Openverse' + (r.source ? ' / ' + r.source : ''), page: r.foreign_landing_url || ''
  }));
}
function shapeWikimedia(json, count) {
  const pages = Object.values(json?.query?.pages || {});
  return pages.filter(pg => pg.imageinfo?.[0]?.url).slice(0, count).map(pg => {
    const ii = pg.imageinfo[0];
    return { url: ii.url, thumb: ii.thumburl || ii.url, title: String(pg.title || 'Rasm').replace(/^File:/, '').slice(0, 90), attribution: 'Wikimedia Commons', source: 'Wikimedia Commons', page: ii.descriptionurl || '' };
  });
}
// --- Veb manbalar ---
async function ddgImages(q, fetchImpl) {
  const page = await fetchText('https://duckduckgo.com/?q=' + encodeURIComponent(q) + '&iax=images&ia=images', fetchImpl, {}, 2200);
  const m = page && page.match(/vqd=["']?([\d-]+)/);
  if (!m) return [];
  const txt = await fetchText(`https://duckduckgo.com/i.js?l=wt-wt&o=json&q=${encodeURIComponent(q)}&vqd=${m[1]}&f=,,,&p=1`, fetchImpl, { Referer: 'https://duckduckgo.com/' }, 2200);
  let j = null; try { j = txt && JSON.parse(txt); } catch (e) {}
  return (j?.results || []).filter(r => r.image).map(r => ({
    url: r.image, thumb: r.thumbnail || r.image, title: String(r.title || 'Rasm').slice(0, 110),
    attribution: r.source || '', source: 'DuckDuckGo', page: r.url || '', width: r.width || 0, height: r.height || 0
  }));
}
async function bingImages(q, fetchImpl) {
  const html = await fetchText('https://www.bing.com/images/search?q=' + encodeURIComponent(q) + '&form=HDRSC2&first=1', fetchImpl);
  if (!html) return [];
  const out = [];
  for (const it of html.matchAll(/m="(\{[^"]+\})"/g)) {
    try {
      const j = JSON.parse(it[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
      if (j.murl) out.push({ url: j.murl, thumb: j.turl || j.murl, title: String(j.t || 'Rasm').slice(0, 110), attribution: '', source: 'Bing', page: j.purl || '', width: 0, height: 0 });
    } catch (e) {}
  }
  return out;
}
async function yandexImages(q, fetchImpl) {
  const html = await fetchText('https://yandex.com/images/search?text=' + encodeURIComponent(q), fetchImpl, { 'Accept-Language': 'ru,en;q=0.8' });
  if (!html || /showcaptcha/i.test(html)) return [];
  const h = html.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#x27;/g, "'");
  const out = [];
  for (const m of h.matchAll(/"origUrl":"([^"]+)"[\s\S]{0,700}?"snippet":\{"title":"([^"]*)"/g)) {
    out.push({ url: m[1].replace(/\\\//g, '/'), thumb: m[1].replace(/\\\//g, '/'), title: String(m[2] || 'Rasm').slice(0, 110), attribution: '', source: 'Yandex', page: '', width: 0, height: 0 });
  }
  return out;
}
// --- So'rov variantlari: o'zbekcha -> ruscha/inglizcha kalit so'zlar ---
const UZ_RU = { andijon: 'Андижан', toshkent: 'Ташкент', samarqand: 'Самарканд', buxoro: 'Бухара', xiva: 'Хива', fargona: 'Фергана', namangan: 'Наманган', choynak: 'чайник', piyola: 'пиала', bog: 'парк', bogi: 'парк', haykal: 'памятник', haykali: 'памятник', yodgorlik: 'памятник', yodgorligi: 'памятник', masjid: 'мечеть', madrasa: 'медресе', muzey: 'музей', tog: 'гора', daryo: 'река', shahar: 'город', bozor: 'базар', minora: 'минарет', saroy: 'дворец', qalqa: 'крепость', qala: 'крепость' };
const UZ_EN = { choynak: 'teapot', piyola: 'bowl', bog: 'park', bogi: 'park', haykal: 'monument', haykali: 'monument', yodgorlik: 'monument', yodgorligi: 'monument', masjid: 'mosque', muzey: 'museum', tog: 'mountain', daryo: 'river', bozor: 'bazaar', minora: 'minaret', saroy: 'palace', andijon: 'Andijan', toshkent: 'Tashkent', samarqand: 'Samarkand', buxoro: 'Bukhara', xiva: 'Khiva' };
const normWord = w => w.toLowerCase().replace(/['’`‘]/g, '').replace(/[^a-zа-яё0-9]/gi, '');
const STOP = new Set(['viloyati','viloyat','rasmi','rasmini','rasm','topib','ber','dagi','shahar','shahri','tumani','tuman']);
function stem(w) {
  let x = w.replace(/(dagi|dagi|ning|lari|larni|ga|da|ni|si)$/, '');
  if (x.startsWith('bogishamol')) return 'bogishamol';
  if (x.startsWith('bog') && x.length <= 5) return 'bog';
  return x.length >= 3 ? x : w;
}
function queryVariants(query) {
  const q = String(query || '').trim();
  // "Bog'i shamol" / "Bog'i shamoldagi" -> bitta joy nomi bogishamol
  const joined = q.replace(/bog['’`‘]?i\s+shamol/gi, "Bog'ishamol");
  const words = joined.split(/\s+/).map(normWord).filter(w => w && !STOP.has(w)).map(stem);
  const variants = [words.join(' ') || q];
  const ru = words.map(w => UZ_RU[w] || (w === 'bobur' ? 'Бабура' : w === 'bogishamol' ? 'Богишамол' : w)).join(' ');
  if (ru && ru.toLowerCase() !== q.toLowerCase()) variants.push(ru);
  const en = words.map(w => UZ_EN[w] || (w === 'bobur' ? 'Babur' : w === 'bogishamol' ? 'Bogishamol' : w)).join(' ');
  if (en && en.toLowerCase() !== q.toLowerCase() && en !== ru) variants.push(en);
  // Bog'ishamol — joy nomi: Andijon/Bobur bog'i konteksti bilan qidiriladi (shamol chini emas)
  if (words.includes('bogishamol')) {
    if (!words.includes('andijon')) variants[0] = 'andijon ' + variants[0];
    if (!words.includes('bobur')) variants.push("Andijon Bog'ishamol Bobur bog'i choynak haykali");
  }
  return [...new Set(variants)].slice(0, 3);
}
const SYN = { choynak: ['choynak', 'чайник', 'teapot'], bog: ['bog', 'парк', 'park', 'bogishamol', 'богишамол'], bobur: ['bobur', 'бабур', 'babur'], andijon: ['andijon', 'андижан', 'andijan'], toshkent: ['toshkent', 'ташкент', 'tashkent'], haykal: ['haykal', 'памятник', 'monument', 'statue'], masjid: ['masjid', 'мечеть', 'mosque'] };
const PLACE_WORDS = ['bogishamol', 'andijon', 'bobur', 'toshkent', 'samarqand', 'buxoro', 'xiva', 'fargona', 'namangan'];
const LOCATION_SYN = ['bogishamol', 'богишамол', 'andijon', 'андижан', 'andijan', 'bobur', 'бабур', 'babur', 'toshkent', 'ташкент', 'tashkent', 'samarqand', 'самарканд', 'samarkand', 'buxoro', 'бухара', 'bukhara', 'xiva', 'хива', 'khiva'];
function scoreImage(img, query, rank) {
  const hay = (img.title + ' ' + img.url + ' ' + (img.page || '')).toLowerCase().replace(/['’`‘]/g, '');
  const compact = hay.replace(/[\s_-]+/g, '');
  const qWords = String(query).replace(/bog['’`‘]?i\s+shamol/gi, "Bog'ishamol").split(/\s+/).map(normWord).map(stem);
  // Joy so'rovi: joy nomi yo'q rasm pastga (keraksiz rasmlar chiqmaydi)
  if (qWords.some(w => PLACE_WORDS.includes(w)) && !LOCATION_SYN.some(x => hay.includes(x) || compact.includes(x))) return -100 + Math.max(0, 10 - rank);
  if (/wind ?chime|shamol ?chini|колокольчик|etsy|amazon|aliexpress|wildberries|uzum|olx|hotel|mehmonxona|отель|booking|гостиница/.test(hay)) return -90;
  let score = Math.max(0, 30 - rank); // manba tartibi
  for (const w of String(query).split(/\s+/).map(normWord).filter(w => w.length > 2)) {
    const syns = SYN[w] || [w];
    if (syns.some(s => hay.includes(s))) score += 25;
  }
  if (img.width && img.width < 300) score -= 40;
  if (/ytimg\.com/.test(img.url)) score -= 6; // video muqovasi fotodan keyin
  return score;
}
const IMG_CACHE = new Map(); // query -> {at, imgs} 1 soat
async function searchImages(query, count, fetchImpl, onProgress) {
  const n = Math.max(1, Math.min(6, Number(count) || 6));
  const q = String(query || '').trim();
  if (!q) return [];
  const cacheKey = 'img|' + q.toLowerCase().replace(/[^a-z0-9' ]/gi,' ').replace(/\s+/g,' ').trim() + '|' + n; // to'liq so'rov (ism+joy)
  const cached = IMG_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < 3600e3) {
    if (onProgress) onProgress({ label: 'Rasm qidiryapman (keshdan)', source: 'Kesh' });
    return cached.imgs;
  }
  const variants = queryVariants(q);
  if (onProgress) onProgress({ label: `Rasm qidiryapman: "${q.slice(0, 60)}"`, source: 'Bing / DuckDuckGo / Yandex rasmlari' });
  const jobs = [];
  const addJob = (name, promise) => jobs.push(promise.then(r => {
    if (onProgress) onProgress({ label: `${name} tayyor: ${r.length} ta rasm`, source: name + ' rasmlari' });
    return r;
  }).catch(() => []));
  variants.forEach((v, vi) => {
    addJob('DuckDuckGo', ddgImages(v, fetchImpl).then(r => r.map((x, i) => ({ ...x, _rank: i + vi * 4 }))));
    if (vi < 2) addJob('Bing', bingImages(v, fetchImpl).then(r => r.map((x, i) => ({ ...x, _rank: i + vi * 4 }))));
  });
  addJob('Yandex', yandexImages(variants[1] || variants[0], fetchImpl).then(r => r.map((x, i) => ({ ...x, _rank: i + 2 }))));
  // Umumiy budjet ~4.5s: eng sekin manba kutilmaydi, kelgan natijalar bilan davom etiladi
  const collected = [];
  let doneJobs = 0;
  await Promise.race([
    Promise.all(jobs.map(j => j.then(r => { collected.push(...r); doneJobs++; }))),
    new Promise(rs => setTimeout(rs, 4500))
  ]);
  const all = collected;
  const seen = new Set(); const uniq = [];
  for (const img of all) {
    if (!/^https?:\/\//.test(img.url)) continue;
    const key = img.url.split('?')[0].toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key); uniq.push(img);
  }
  uniq.sort((a, b) => scoreImage(b, q, b._rank) - scoreImage(a, q, a._rank));
  let imgs = uniq.filter(x => scoreImage(x, q, x._rank) > -50).slice(0, n).map(({ _rank, width, height, ...rest }) => rest);
  if (imgs.length >= Math.min(3, n)) { IMG_CACHE.set(cacheKey, { at: Date.now(), imgs }); if (IMG_CACHE.size > 100) IMG_CACHE.delete(IMG_CACHE.keys().next().value); return imgs; }
  // Zaxira: ochiq litsenziya
  if (onProgress) onProgress({ label: 'Ochiq litsenziyali rasmlardan qidiryapman', source: 'Openverse / Wikimedia' });
  const eq = encodeURIComponent(q);
  const ov = await fetchJson(`https://api.openverse.org/v1/images/?q=${eq}&page_size=${n * 2}&filter_dead=false`, fetchImpl);
  imgs = imgs.concat(shapeOpenverse(ov, n - imgs.length));
  if (!imgs.length) {
    const wm = await fetchJson(`https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${eq}%20filetype:bitmap&gsrnamespace=6&gsrlimit=${n * 2}&prop=imageinfo&iiprop=url&iiurlwidth=900&format=json`, fetchImpl);
    imgs = shapeWikimedia(wm, n);
  }
  imgs = imgs.slice(0, n);
  if (imgs.length) { IMG_CACHE.set(cacheKey, { at: Date.now(), imgs }); if (IMG_CACHE.size > 100) IMG_CACHE.delete(IMG_CACHE.keys().next().value); }
  return imgs;
}

module.exports = { normalizePhone, parsePhoneFromText, buildEditPatch, TOOLS, toolByName, execute, searchGate, querySimilarity, compactSearchData, SEARCH_BLOCK_NOTE, describeAction, fmt, searchImages, normalizeToolArgs, normalizePlanSteps, normalizeChart, aggregateChartData, aggregatePaymentMethods, aggregateMonthlyFinance, aggregateGroupFill, aggregateAttendanceRate, shapeOpenverse, shapeWikimedia, queryVariants, scoreImage, parsePaymentMethod, normalizeMethodValue, METHOD_LABELS, isEditPaymentText, findPaymentForEdit };
