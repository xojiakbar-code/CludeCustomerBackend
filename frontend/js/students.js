// ============================================================
// STUDENTS - ADMIN CUSTOMER (TO'LIQ YANGILANGAN)
// ⭐ DARS JADVALI, PAYMENT CARD, GURUH TEXT, FANLAR SONI
// ============================================================

let studentsData = [];
let teachersData = [];
let subjectsData = [];

// ============================================================
// SVG ICONLAR
// ============================================================
const SVG_ICONS = {
    user: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
    mail: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>',
    phone: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',
    teacher: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>',
    calendar: '<svg class="svg-icon" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
    star: '<svg class="svg-icon" viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
    money: '<svg class="svg-icon" viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>',
    check: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    alert: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    book: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    clock: '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    eye: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
    edit: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
    trash: '<svg class="svg-icon" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
    chart: '<svg class="svg-icon" viewBox="0 0 24 24"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>',
    clock2: '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>'
};

// ============================================================
// PULNI FORMATLASH (KATTA RAQAMLAR UCHUN)
// ============================================================
function formatMoney(amount) {
    if (!amount && amount !== 0) return '0 so\'m';
    const num = typeof amount === 'string' ? parseFloat(amount) : amount;
    if (isNaN(num)) return '0 so\'m';

    if (num >= 1e9) {
        const billions = num / 1e9;
        if (billions >= 1e3) {
            const trillions = billions / 1e3;
            return trillions.toFixed(2) + ' trln so\'m';
        }
        return billions.toFixed(2) + ' mlrd so\'m';
    }

    if (num >= 1e6) {
        const millions = num / 1e6;
        return millions.toFixed(2) + ' mln so\'m';
    }

    return num.toLocaleString('uz-UZ') + ' so\'m';
}

function formatMoneyFull(amount) {
    if (!amount && amount !== 0) return '0 so\'m';
    const num = typeof amount === 'string' ? parseFloat(amount) : amount;
    if (isNaN(num)) return '0 so\'m';
    return num.toLocaleString('uz-UZ') + ' so\'m';
}

// ============================================================
// YOSHNI HISOBLASH
// ============================================================
function calculateAge(birthDate) {
    if (!birthDate) return '—';
    try {
        const today = new Date();
        const birth = new Date(birthDate);
        if (isNaN(birth.getTime())) return '—';
        let age = today.getFullYear() - birth.getFullYear();
        const m = today.getMonth() - birth.getMonth();
        if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--;
        if (age < 0) return '—';
        return age;
    } catch (error) { return '—'; }
}

// ============================================================
// VAQTNI HISOBLASH (dars jadvali uchun)
// ============================================================
function timeToMinutes(timeStr) {
    if (!timeStr) return 0;
    const parts = timeStr.split(':');
    if (parts.length === 2) return parseInt(parts[0]) * 60 + parseInt(parts[1]);
    return 0;
}
function minutesToTime(totalMinutes) {
    if (totalMinutes <= 0) return '0:00';
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return hours + ':' + minutes.toString().padStart(2, '0');
}
function calculateTotalHours(lessons) {
    if (!lessons || lessons.length === 0) return '0:00';
    let totalMinutes = 0;
    lessons.forEach(lesson => {
        if (lesson.startTime && lesson.endTime) {
            const startMin = timeToMinutes(lesson.startTime);
            const endMin = timeToMinutes(lesson.endTime);
            if (endMin > startMin) totalMinutes += (endMin - startMin);
        }
    });
    return minutesToTime(totalMinutes);
}

// ============================================================
// DOMContentLoaded
// ============================================================
document.addEventListener('DOMContentLoaded', async () => {
    const token = localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
    if (!token) { window.location.href = 'index.html'; return; }

    const user = Auth.getUser();
    if (user) {
        document.getElementById('userName').textContent = user.fullName || 'Admin';
        document.getElementById('userInitial').textContent = Auth.getUserInitial();
    }

    // ⭐ Ctrl+K → search focus, Esc → blur
    document.addEventListener('keydown', function(e) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
            e.preventDefault();
            const searchInput = document.getElementById('searchInput');
            if (searchInput) { searchInput.focus(); searchInput.select(); }
        }
        if (e.key === 'Escape') {
            const searchInput = document.getElementById('searchInput');
            if (searchInput && document.activeElement === searchInput) searchInput.blur();
        }
    });

    await loadData();
    setupListeners();
});

// ============================================================
// MA'LUMOTLARNI YUKLASH
// ============================================================
async function loadData() {
    try {
        const [teachersRes, subjectsRes, studentsRes] = await Promise.all([
            API.getTeachers(),
            API.getSubjects(),
            API.getStudents()
        ]);

        if (teachersRes.success) teachersData = teachersRes.data || [];
        if (subjectsRes.success) subjectsData = subjectsRes.data || [];

        if (studentsRes.success) {
            studentsData = studentsRes.data || [];

            // Qo'shimcha: barcha student darslarini olib, har bir student uchun fanlar soni va darslar sonini hisoblaymiz
            try {
                const lessonsRes = await API.getStudentLessons();
                const lessons = (lessonsRes && lessonsRes.success) ? (lessonsRes.data || []) : [];

                const lessonsByStudent = {};
                lessons.forEach(l => {
                    const sid = l.studentId || l.studentId === 0 ? String(l.studentId) : (l.studentId || l.student || '');
                    if (!sid) return;
                    if (!lessonsByStudent[sid]) lessonsByStudent[sid] = [];
                    lessonsByStudent[sid].push(l);
                });

                // augment studentsData with counts
                studentsData = studentsData.map(s => {
                    const sid = String(s._id);
                    const sLessons = lessonsByStudent[sid] || [];
                    const subjectSet = new Set();
                    sLessons.forEach(ls => { if (ls.subject) subjectSet.add(String(ls.subject)); });
                    return {
                        ...s,
                        subjectCount: subjectSet.size,
                        lessonCount: sLessons.length,
                        weeklyHours: calculateTotalHours(sLessons)
                    };
                });
            } catch (err) {
                console.warn('Darslarni hisoblashda xato:', err);
            }

            renderStudents(studentsData);
        } else {
            renderStudents([]);
            showError(studentsRes.message || 'Ma\'lumotlarni yuklashda xatolik!');
        }
    } catch (error) {
        console.error('❌ Ma\'lumotlarni yuklash xatosi:', error);
        showError('Tarmoq xatosi!');
        renderStudents([]);
    }
}

// ============================================================
// ⭐ O'QUVCHILARNI KO'RSATISH (FANLAR SONI BILAN)
// ============================================================
function renderStudents(students) {
    const tbody = document.getElementById('studentsBody');
    if (!students || students.length === 0) {
        tbody.innerHTML = `<tr><td colspan="11" class="text-center text-muted" data-i18n="no_data">Ma'lumot yo'q</td></tr>`;
        if (window.I18N && I18N.updateUI) I18N.updateUI();
        return;
    }

    tbody.innerHTML = students.map((student, index) => {
        // ⭐ Backend dan keladigan subjectCount va lessonCount
        const subjectCount = student.subjectCount || 0;
        const lessonCount = student.lessonCount || 0;
        const weeklyHours = student.weeklyHours || '0:00';

        const monthlyPayment = student.monthlyPayment || 0;
        const totalPaid = student.totalPaid || 0;
        const remaining = Math.max(0, monthlyPayment - totalPaid);
        const dailyPayment = Math.round(monthlyPayment / 30);
        const age = calculateAge(student.birthDate);
        const totalXP = student.totalXP || 0;

        const monthlyFormatted = formatMoney(monthlyPayment);
        const monthlyFull = formatMoneyFull(monthlyPayment);
        const paidFormatted = formatMoney(totalPaid);
        const paidFull = formatMoneyFull(totalPaid);
        const remainingFormatted = formatMoney(remaining);
        const remainingFull = formatMoneyFull(remaining);
        const dailyFormatted = formatMoney(dailyPayment);
        const dailyFull = formatMoneyFull(dailyPayment);

        return `
            <tr>
                <td>${index + 1}</td>
                <td><strong>${SVG_ICONS.user} ${student.fullName || 'Noma\'lum'}</strong></td>
                <td>${SVG_ICONS.mail} ${student.email || '—'}</td>
                <td>${SVG_ICONS.phone} ${student.phone || '—'}</td>
                <td>${SVG_ICONS.teacher} ${student.teacherName || '—'}</td>
                <td><span class="age-badge">${SVG_ICONS.calendar} ${age === '—' ? '—' : age + ' yosh'}</span></td>
                <td><span style="display:inline-flex;align-items:center;gap:4px;color:#ff9500;font-weight:600;">${SVG_ICONS.star} ${totalXP}</span></td>
                <td><span title="${monthlyFull}" style="display:inline-flex;align-items:center;gap:4px;color:#007aff;font-weight:600;">${SVG_ICONS.money} ${monthlyFormatted}</span></td>
                <td><span title="${paidFull}" style="display:inline-flex;align-items:center;gap:4px;color:#34c759;font-weight:600;">${SVG_ICONS.check} ${paidFormatted}</span></td>
                <td><span title="${remainingFull}" style="display:inline-flex;align-items:center;gap:4px;color:${remaining > 0 ? '#ff3b30' : '#34c759'};font-weight:600;">${remaining > 0 ? SVG_ICONS.alert : SVG_ICONS.check} ${remainingFormatted}</span></td>
                <td><span title="${dailyFull}" style="display:inline-flex;align-items:center;gap:4px;color:#7c3aed;font-weight:600;">${SVG_ICONS.clock} ${dailyFormatted}</span></td>
                <td>
                    <span title="Haftalik: ${lessonCount} dars, ${weeklyHours} soat" style="display:inline-flex;align-items:center;gap:4px;color:#007aff;font-weight:600;">
                        ${SVG_ICONS.book} ${subjectCount} ta fan
                    </span>
                    ${lessonCount > 0 ? `<span style="display:inline-flex;align-items:center;gap:4px;margin-left:8px;font-size:0.7rem;color:var(--text-muted);">(${lessonCount} dars)</span>` : ''}
                </td>
                <td><span class="status-badge ${Utils.getStatusClass(student.status)}">${Utils.formatStatus(student.status)}</span></td>
                <td>
                    <div class="actions-container">
                        <button class="btn-view" onclick="viewStudent('${student._id}')" title="Ko'rish">${SVG_ICONS.eye}</button>
                        <button class="btn-secondary" onclick="editStudent('${student._id}')" title="Tahrirlash">${SVG_ICONS.edit}</button>
                        <button class="btn-danger" onclick="deleteStudent('${student._id}')" title="O'chirish">${SVG_ICONS.trash}</button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
    if (window.I18N && I18N.updateUI) I18N.updateUI();
}

// ============================================================
// DARS JADVALI UCHUN KUN BLOKI
// ============================================================
function createDayBlock(day, existingLessons = []) {
    const dayId = day.replace(/\s/g, '');
    const isChecked = existingLessons && existingLessons.length > 0;
    const lessonsHtml = (existingLessons && existingLessons.length > 0)
        ? existingLessons.map((l, i) => createLessonRow(day, l, i)).join('')
        : createLessonRow(day, null, 0);

    const dayTotal = calculateTotalHours(existingLessons);
    const infoText = isChecked ? existingLessons.length + ' dars | ' + dayTotal : '';

    return `
        <div class="day-block">
            <div class="day-header">
                <div class="day-header-left">
                    <input type="checkbox" class="day-check" id="daycheck_${dayId}" data-day="${day}" data-day-id="${dayId}" ${isChecked ? 'checked' : ''}
                           onchange="toggleDayBlock(this, '${dayId}')" />
                    <strong style="font-size:0.82rem;">${day}</strong>
                    <span id="dayinfo_${dayId}" class="day-info" style="${isChecked ? '' : 'display:none;'}">${infoText}</span>
                </div>
                <button type="button" onclick="addLessonRow('${dayId}', '${day}')"
                        style="padding:3px 10px;background:var(--color-purple);color:#fff;border:none;border-radius:5px;font-size:0.72rem;cursor:pointer;">
                    + Dars qo'sh
                </button>
            </div>
            <div class="day-lessons" id="lessons_${dayId}" style="${isChecked ? '' : 'display:none;'}">
                ${lessonsHtml}
            </div>
        </div>
    `;
}

function createLessonRow(day, lessonData = null, index = 0) {
    const startVal = lessonData ? lessonData.startTime : '09:00';
    const endVal = lessonData ? lessonData.endTime : '10:00';
    const subjVal = lessonData ? lessonData.subject : '';

    let subjectOptions = '<option value="">Fan tanlang...</option>';
    if (subjectsData && subjectsData.length > 0) {
        subjectsData.forEach(subject => {
            const selected = (subjVal === subject.name || subjVal === subject._id) ? 'selected' : '';
            subjectOptions += '<option value="' + (subject.name || subject._id) + '" ' + selected + '>' + (subject.name || subject.title || 'Noma\'lum fan') + '</option>';
        });
    }

    return `
        <div class="lesson-row" data-day="${day}" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;background:var(--bg-hover);padding:6px 8px;border-radius:6px;">
            <input type="time" class="lesson-start" value="${startVal}" onchange="updateDayInfoLabel('${day.replace(/\s/g, '')}')"
                   style="padding:3px 6px;border:1px solid var(--border-color);border-radius:4px;font-size:0.72rem;width:80px;background:var(--bg-input);color:var(--text-primary);" />
            <span style="font-size:0.7rem;color:var(--text-muted);">—</span>
            <input type="time" class="lesson-end" value="${endVal}" onchange="updateDayInfoLabel('${day.replace(/\s/g, '')}')"
                   style="padding:3px 6px;border:1px solid var(--border-color);border-radius:4px;font-size:0.72rem;width:80px;background:var(--bg-input);color:var(--text-primary);" />
            <select class="lesson-subject" style="padding:3px 6px;border:1px solid var(--border-color);border-radius:4px;font-size:0.72rem;flex:1;min-width:100px;background:var(--bg-input);color:var(--text-primary);">
                ${subjectOptions}
            </select>
            <button type="button" onclick="removeLessonRow(this, '${day}')"
                    style="padding:3px 7px;background:#fee2e2;color:#dc2626;border:none;border-radius:4px;cursor:pointer;font-size:0.8rem;">✕</button>
        </div>
    `;
}

function updateDayInfoLabel(dayId) {
    const lessonsDiv = document.getElementById('lessons_' + dayId);
    const infoEl = document.getElementById('dayinfo_' + dayId);
    if (!lessonsDiv || !infoEl) return;

    const rows = lessonsDiv.querySelectorAll('.lesson-row');
    if (rows.length === 0) {
        infoEl.textContent = '';
        infoEl.style.display = 'none';
        return;
    }

    const dayBlock = lessonsDiv.closest('.day-block');
    const lessons = collectLessonsFromBlock(dayBlock);
    const total = calculateTotalHours(lessons);
    infoEl.textContent = rows.length + ' dars | ' + total;
    infoEl.style.display = '';
}

function removeLessonRow(button, day) {
    const dayId = day.replace(/\s/g, '');
    const row = button.closest('.lesson-row');
    const lessonsDiv = document.getElementById('lessons_' + dayId);
    const checkbox = document.getElementById('daycheck_' + dayId);

    if (row) row.remove();

    const remaining = lessonsDiv ? lessonsDiv.querySelectorAll('.lesson-row').length : 0;

    if (remaining === 0) {
        if (checkbox) checkbox.checked = false;
        if (lessonsDiv) {
            lessonsDiv.style.display = 'none';
            lessonsDiv.innerHTML = '';
        }
    }
    updateDayInfoLabel(dayId);
}

function collectLessonsFromBlock(block) {
    const lessons = [];
    if (!block) return lessons;
    const day = block.querySelector('.day-check').dataset.day;
    block.querySelectorAll('.lesson-row').forEach(row => {
        const start = row.querySelector('.lesson-start')?.value;
        const end = row.querySelector('.lesson-end')?.value;
        const subjectSelect = row.querySelector('.lesson-subject');
        const subj = subjectSelect ? subjectSelect.value : '';
        if (start && end && subj) {
            lessons.push({ day, startTime: start, endTime: end, subject: subj });
        }
    });
    return lessons;
}

function toggleDayBlock(checkbox, dayId) {
    const lessonsDiv = document.getElementById('lessons_' + dayId);
    if (!lessonsDiv) return;

    if (checkbox.checked) {
        lessonsDiv.style.display = '';
        if (!lessonsDiv.querySelector('.lesson-row')) {
            const day = checkbox.dataset.day;
            lessonsDiv.insertAdjacentHTML('beforeend', createLessonRow(day, null, 0));
        }
    } else {
        lessonsDiv.style.display = 'none';
        lessonsDiv.innerHTML = '';
    }
    updateDayInfoLabel(dayId);
}

function addLessonRow(dayId, day) {
    const lessonsDiv = document.getElementById('lessons_' + dayId);
    if (!lessonsDiv) return;
    lessonsDiv.insertAdjacentHTML('beforeend', createLessonRow(day, null, lessonsDiv.querySelectorAll('.lesson-row').length));
    const checkbox = document.getElementById('daycheck_' + dayId);
    if (checkbox) {
        checkbox.checked = true;
        lessonsDiv.style.display = '';
    }
    updateDayInfoLabel(dayId);
}

function collectLessons() {
    const lessons = [];
    document.querySelectorAll('.day-block').forEach(block => {
        const checkbox = block.querySelector('.day-check');
        const day = checkbox.dataset.day;

        if (!checkbox.checked) return;

        block.querySelectorAll('.lesson-row').forEach(row => {
            const start = row.querySelector('.lesson-start')?.value;
            const end = row.querySelector('.lesson-end')?.value;
            const subjectSelect = row.querySelector('.lesson-subject');
            const subj = subjectSelect ? subjectSelect.value : '';
            if (start && end && subj) {
                lessons.push({ day, startTime: start, endTime: end, subject: subj });
            }
        });
    });
    return lessons;
}

// ============================================================
// PAYMENT CARD HTML
// ============================================================
function getPaymentCardHTML(prefix, monthlyPayment) {
    const monthlyFormatted = formatMoney(monthlyPayment);
    const monthlyFull = formatMoneyFull(monthlyPayment);
    const yearlyFormatted = formatMoney(monthlyPayment * 12);
    const yearlyFull = formatMoneyFull(monthlyPayment * 12);
    const dailyFormatted = formatMoney(Math.round(monthlyPayment / 30));
    const dailyFull = formatMoneyFull(Math.round(monthlyPayment / 30));

    return `
        <div class="payment-info-card">
            <div class="payment-info-grid">
                <div class="payment-info-item monthly">
                    <span class="label">${SVG_ICONS.calendar} Oylik to'lov:</span>
                    <span class="value" id="${prefix}DisplayMonthly" title="${monthlyFull}">${monthlyFormatted}</span>
                </div>
                <div class="payment-info-item yearly">
                    <span class="label">${SVG_ICONS.chart} Yillik to'lov:</span>
                    <span class="value" id="${prefix}DisplayYearly" title="${yearlyFull}">${yearlyFormatted}</span>
                </div>
                <div class="payment-info-item daily">
                    <span class="label">${SVG_ICONS.clock2} Kunlik (30 kun):</span>
                    <span class="value" id="${prefix}DisplayDaily" title="${dailyFull}">${dailyFormatted}</span>
                </div>
            </div>
        </div>
    `;
}

// ============================================================
// O'QUVCHI QO'SHISH MODAL
// ============================================================
function showAddStudentModal() {
    const days = ['Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'];

    const modal = document.createElement('div');
    modal.className = 'modal show';
    modal.innerHTML = `
        <div class="modal-content" style="max-width:720px;max-height:92vh;overflow-y:auto;">
            <div class="modal-header">
                <h3>${SVG_ICONS.user} ${I18N.t('add_student')}</h3>
                <button class="modal-close" onclick="this.closest('.modal').remove()">×</button>
            </div>
            <form id="addStudentForm">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>${I18N.t('full_name')} *</label>
                        <input type="text" id="studentName" placeholder="${I18N.t('full_name')}" required
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                    <div class="form-group">
                        <label>${I18N.t('email')}</label>
                        <input type="email" id="studentEmail" placeholder="email@example.com"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>${I18N.t('password')} *</label>
                        <div style="position:relative;">
                            <input type="password" id="studentPassword" placeholder="••••••" required
                                   style="width:100%;padding:8px 36px 8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);box-sizing:border-box;" />
                            <button type="button" onclick="togglePassword('studentPassword',this)"
                                    style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;color:var(--text-muted);">
                                <i class="fas fa-eye"></i>
                            </button>
                        </div>
                    </div>
                    <div class="form-group">
                        <label>${I18N.t('phone')}</label>
                        <input type="text" id="studentPhone" placeholder="+998 90 123 45 67"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>${I18N.t('student_teacher')} *</label>
                        <select id="studentTeacher" required
                                style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);">
                            <option value="">${I18N.t('select_teacher')}</option>
                            ${teachersData.map(t => `<option value="${t._id}">${t.fullName}</option>`).join('')}
                        </select>
                    </div>
                    <div class="form-group">
                        <label>${I18N.t('birth_date')}</label>
                        <input type="date" id="studentBirthDate"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>${I18N.t('monthly_payment')} (so'm)</label>
                        <input type="number" id="studentMonthlyPayment" placeholder="0" value="0"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                    <div class="form-group">
                        <label>Guruh</label>
                        <input type="text" id="studentGroup" placeholder="Masalan: A, B, 101..." value="A"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                </div>

                ${getPaymentCardHTML('add', 0)}

                <div class="form-group">
                    <label style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
                        <i class="fas fa-calendar-alt"></i> Dars jadvali
                        <span style="font-size:0.7rem;color:var(--text-muted);">(qatnashadigan kunlar)</span>
                    </label>
                    <div id="dayBlocksContainer">
                        ${days.map(day => createDayBlock(day, [])).join('')}
                    </div>
                </div>

                <div class="modal-footer" style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;">
                    <button type="button" class="btn-secondary" onclick="this.closest('.modal').remove()"
                            style="width:auto;padding:8px 20px;font-size:0.85rem;">${I18N.t('cancel')}</button>
                    <button type="submit" class="btn-primary"
                            style="width:auto;padding:8px 20px;font-size:0.85rem;"><i class="fas fa-save"></i> ${I18N.t('save')}</button>
                </div>
            </form>
        </div>
    `;
    document.body.appendChild(modal);

    const monthlyInput = document.getElementById('studentMonthlyPayment');
    monthlyInput.addEventListener('input', function() {
        const monthly = parseInt(this.value) || 0;
        document.getElementById('addDisplayMonthly').textContent = formatMoney(monthly);
        document.getElementById('addDisplayMonthly').title = formatMoneyFull(monthly);
        document.getElementById('addDisplayYearly').textContent = formatMoney(monthly * 12);
        document.getElementById('addDisplayYearly').title = formatMoneyFull(monthly * 12);
        document.getElementById('addDisplayDaily').textContent = formatMoney(Math.round(monthly / 30));
        document.getElementById('addDisplayDaily').title = formatMoneyFull(Math.round(monthly / 30));
    });

    if (window.I18N && I18N.updateUI) I18N.updateUI();

    modal.querySelector('#addStudentForm').addEventListener('submit', async (e) => {
        e.preventDefault();

        const fullName = modal.querySelector('#studentName').value.trim();
        const email = modal.querySelector('#studentEmail').value.trim();
        const password = modal.querySelector('#studentPassword').value;
        const phone = modal.querySelector('#studentPhone').value.trim();
        const teacherId = modal.querySelector('#studentTeacher').value;
        const birthDate = modal.querySelector('#studentBirthDate').value;
        const monthlyPayment = parseInt(modal.querySelector('#studentMonthlyPayment').value) || 0;
        const group = modal.querySelector('#studentGroup').value.trim();

        if (!fullName || !password || !teacherId) {
            showError(I18N.t('all_fields_required'));
            return;
        }

        const lessons = collectLessons();
        const totalHours = calculateTotalHours(lessons);

        const submitBtn = e.target.querySelector('[type="submit"]');
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saqlanmoqda...';

        try {
            const studentData = await API.createStudent({
                fullName, email, phone, password, teacherId,
                birthDate, monthlyPayment, group,
                workingHours: totalHours
            });

            if (studentData.success) {
                const studentId = studentData.data._id;

                if (lessons.length > 0) {
                    await Promise.all(lessons.map(lesson =>
                        API.createStudentLesson({
                            studentId, day: lesson.day,
                            startTime: lesson.startTime, endTime: lesson.endTime,
                            subject: lesson.subject
                        }).catch(err => ({ success: false, message: err?.message }))
                    ));
                }

                modal.remove();
                showSuccess('O\'quvchi qo\'shildi!');
                await loadData();
            } else {
                showError(studentData.message || I18N.t('error'));
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<i class="fas fa-save"></i> ' + I18N.t('save');
            }
        } catch (error) {
            console.error('❌ Student yaratish xatosi:', error);
            showError(I18N.t('network_error'));
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fas fa-save"></i> ' + I18N.t('save');
        }
    });
}

// ============================================================
// PAROL KO'RSATISH
// ============================================================
function togglePassword(inputId, button) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const icon = button.querySelector('i');
    if (input.type === 'password') { input.type = 'text'; icon.className = 'fas fa-eye-slash'; }
    else { input.type = 'password'; icon.className = 'fas fa-eye'; }
}

// ============================================================
// O'QUVCHI TAHRIRLASH
// ============================================================
async function editStudent(id) {
    const student = studentsData.find(s => s._id === id);
    if (!student) { showError(I18N.t('error')); return; }

    let existingLessons = [];
    try {
        const lessonsRes = await API.getStudentLessons({ studentId: id });
        if (lessonsRes.success) existingLessons = lessonsRes.data || [];
    } catch (error) {
        console.error('Darslarni yuklash xatosi:', error);
    }

    const days = ['Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'];
    const lessonsByDay = {};
    days.forEach(d => { lessonsByDay[d] = []; });
    existingLessons.forEach(l => {
        if (lessonsByDay[l.day]) lessonsByDay[l.day].push(l);
    });

    const monthlyPayment = student.monthlyPayment || 0;

    const modal = document.createElement('div');
    modal.className = 'modal show';
    modal.innerHTML = `
        <div class="modal-content" style="max-width:720px;max-height:92vh;overflow-y:auto;">
            <div class="modal-header">
                <h3>${SVG_ICONS.edit} ${I18N.t('edit')}</h3>
                <button class="modal-close" onclick="this.closest('.modal').remove()">×</button>
            </div>
            <form id="editStudentForm">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>${I18N.t('full_name')} *</label>
                        <input type="text" id="editStudentName" value="${student.fullName}" required
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                    <div class="form-group">
                        <label>${I18N.t('email')}</label>
                        <input type="email" id="editStudentEmail" value="${student.email || ''}"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>${I18N.t('phone')}</label>
                        <input type="text" id="editStudentPhone" value="${student.phone || ''}"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                    <div class="form-group">
                        <label>${I18N.t('student_teacher')} *</label>
                        <select id="editStudentTeacher" required
                                style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);">
                            ${teachersData.map(t => `<option value="${t._id}" ${t._id === student.teacherId ? 'selected' : ''}>${t.fullName}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>${I18N.t('birth_date')}</label>
                        <input type="date" id="editStudentBirthDate" value="${student.birthDate || ''}"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                    <div class="form-group">
                        <label>${I18N.t('monthly_payment')} (so'm)</label>
                        <input type="number" id="editStudentMonthlyPayment" value="${monthlyPayment}"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>Guruh</label>
                        <input type="text" id="editStudentGroup" value="${student.group || 'A'}"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                    <div class="form-group">
                        <label>${I18N.t('status')}</label>
                        <select id="editStudentStatus"
                                style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);">
                            <option value="active" ${student.status === 'active' ? 'selected' : ''}>Faol</option>
                            <option value="inactive" ${student.status === 'inactive' ? 'selected' : ''}>Faol emas</option>
                        </select>
                    </div>
                </div>

                ${getPaymentCardHTML('edit', monthlyPayment)}

                <div class="form-group">
                    <label style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
                        <i class="fas fa-calendar-alt"></i> Dars jadvali
                    </label>
                    <div id="dayBlocksContainer">
                        ${days.map(day => createDayBlock(day, lessonsByDay[day] || [])).join('')}
                    </div>
                </div>

                <div class="modal-footer" style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;">
                    <button type="button" class="btn-secondary" onclick="this.closest('.modal').remove()"
                            style="width:auto;padding:8px 20px;font-size:0.85rem;">${I18N.t('cancel')}</button>
                    <button type="submit" class="btn-primary"
                            style="width:auto;padding:8px 20px;font-size:0.85rem;"><i class="fas fa-save"></i> ${I18N.t('save')}</button>
                </div>
            </form>
        </div>
    `;
    document.body.appendChild(modal);

    const editMonthlyInput = document.getElementById('editStudentMonthlyPayment');
    editMonthlyInput.addEventListener('input', function() {
        const monthly = parseInt(this.value) || 0;
        document.getElementById('editDisplayMonthly').textContent = formatMoney(monthly);
        document.getElementById('editDisplayMonthly').title = formatMoneyFull(monthly);
        document.getElementById('editDisplayYearly').textContent = formatMoney(monthly * 12);
        document.getElementById('editDisplayYearly').title = formatMoneyFull(monthly * 12);
        document.getElementById('editDisplayDaily').textContent = formatMoney(Math.round(monthly / 30));
        document.getElementById('editDisplayDaily').title = formatMoneyFull(Math.round(monthly / 30));
    });

    if (window.I18N && I18N.updateUI) I18N.updateUI();

    modal.querySelector('#editStudentForm').addEventListener('submit', async (e) => {
        e.preventDefault();

        const fullName = modal.querySelector('#editStudentName').value.trim();
        const email = modal.querySelector('#editStudentEmail').value.trim();
        const phone = modal.querySelector('#editStudentPhone').value.trim();
        const teacherId = modal.querySelector('#editStudentTeacher').value;
        const birthDate = modal.querySelector('#editStudentBirthDate').value;
        const monthlyPayment = parseInt(modal.querySelector('#editStudentMonthlyPayment').value) || 0;
        const group = modal.querySelector('#editStudentGroup').value.trim();
        const status = modal.querySelector('#editStudentStatus').value;

        if (!fullName || !teacherId) { showError(I18N.t('all_fields_required')); return; }

        const lessons = collectLessons();
        const totalHours = calculateTotalHours(lessons);

        const submitBtn = e.target.querySelector('[type="submit"]');
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saqlanmoqda...';

        try {
            const studentData = await API.updateStudent(id, {
                fullName, email, phone, teacherId, birthDate,
                monthlyPayment, group, status,
                workingHours: totalHours
            });

            if (studentData.success) {
                await API.deleteStudentLessonsByStudent(id).catch(err => console.warn('Darslarni o\'chirish xatosi:', err));

                if (lessons.length > 0) {
                    await Promise.all(lessons.map(lesson =>
                        API.createStudentLesson({
                            studentId: id, day: lesson.day,
                            startTime: lesson.startTime, endTime: lesson.endTime,
                            subject: lesson.subject
                        }).catch(err => ({ success: false, message: err?.message }))
                    ));
                }

                modal.remove();
                showSuccess('O\'quvchi yangilandi!');
                await loadData();
            } else {
                showError(studentData.message || I18N.t('error'));
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<i class="fas fa-save"></i> ' + I18N.t('save');
            }
        } catch (error) {
            console.error('❌ Student yangilash xatosi:', error);
            showError(I18N.t('network_error'));
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fas fa-save"></i> ' + I18N.t('save');
        }
    });
}

// ============================================================
// O'QUVCHI KO'RISH
// ============================================================
function viewStudent(id) {
    window.location.href = `student-profile.html?id=${id}`;
}

// ============================================================
// O'QUVCHI O'CHIRISH
// ============================================================
async function deleteStudent(id) {
    if (!confirm('Haqiqatan ham bu o\'quvchini o\'chirmoqchimisiz?')) return;
    try {
        const data = await API.deleteStudent(id);
        if (data.success) { showSuccess(I18N.t('success')); await loadData(); }
        else showError(data.message || I18N.t('error'));
    } catch (error) {
        console.error('❌ Student o\'chirish xatosi:', error);
        showError(I18N.t('network_error'));
    }
}

// ============================================================
// FILTER VA SEARCH
// ============================================================
function filterStudents() {
    const search = document.getElementById('searchInput').value.toLowerCase();
    const status = document.getElementById('statusFilter').value;
    let filtered = studentsData;
    if (search) filtered = filtered.filter(s => s.fullName.toLowerCase().includes(search) || (s.email || '').toLowerCase().includes(search));
    if (status !== 'all') filtered = filtered.filter(s => s.status === status);
    renderStudents(filtered);
}

// ============================================================
// EVENT LISTENERLAR
// ============================================================
function setupListeners() {
    document.getElementById('searchInput').addEventListener('input', filterStudents);
    document.getElementById('statusFilter').addEventListener('change', filterStudents);

    const addBtn = document.getElementById('addStudentBtn');
    if (addBtn) {
        const newBtn = addBtn.cloneNode(true);
        addBtn.parentNode.replaceChild(newBtn, addBtn);
        newBtn.addEventListener('click', showAddStudentModal);
    }

    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        const newBtn = logoutBtn.cloneNode(true);
        logoutBtn.parentNode.replaceChild(newBtn, logoutBtn);
        newBtn.addEventListener('click', () => Auth.logout());
    }
}

// ============================================================
// XABAR FUNKSIYALARI
// ============================================================
function showError(msg) {
    const div = document.createElement('div');
    div.style.cssText = `position:fixed;top:20px;right:20px;z-index:9999;padding:14px 18px;background:#fef2f2;border:1px solid #fecaca;border-radius:10px;color:#dc2626;max-width:400px;box-shadow:0 10px 40px rgba(0,0,0,0.1);display:flex;align-items:center;gap:10px;font-size:0.85rem;`;
    div.innerHTML = `<i class="fas fa-exclamation-circle"></i><span>${msg}</span><button onclick="this.parentElement.remove()" style="margin-left:auto;background:none;border:none;color:#dc2626;cursor:pointer;font-size:1.1rem;">×</button>`;
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 5000);
}

function showSuccess(msg) {
    const div = document.createElement('div');
    div.style.cssText = `position:fixed;top:20px;right:20px;z-index:9999;padding:14px 18px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;color:#065f46;max-width:400px;box-shadow:0 10px 40px rgba(0,0,0,0.1);display:flex;align-items:center;gap:10px;font-size:0.85rem;`;
    div.innerHTML = `<i class="fas fa-check-circle"></i><span>${msg}</span><button onclick="this.parentElement.remove()" style="margin-left:auto;background:none;border:none;color:#065f46;cursor:pointer;font-size:1.1rem;">×</button>`;
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 3000);
}

console.log('✅ students.js yuklandi (Fanlar soni to\'g\'ri hisoblanadi)');
