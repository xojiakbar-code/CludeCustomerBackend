// ============================================================
// TEACHERS - ADMIN CUSTOMER (TO'LIQ TUZATILGAN)
// ⭐ AVTOMATIK TO'LOV YO'Q!
// ⭐ USTUNLAR MOSLIGI TUZATILDI (remaining olib tashlandi)
// ⭐ YUKLASH TEZLIGI OPTIMALLASHTIRILDI
// ============================================================

let teachersData = [];
let subjectsList = [];

// ==================== YORDAMCHI FUNKSIYALAR ====================

function formatMoney(amount) {
    if (!amount && amount !== 0) return '0';
    const num = typeof amount === 'string' ? parseFloat(amount) : amount;
    if (isNaN(num)) return '0';
    return num.toLocaleString('uz-UZ');
}

function getGenderLabel(gender) {
    if (gender === 'male') return 'Erkak';
    if (gender === 'female') return 'Ayol';
    return '-';
}

function getGenderBadge(gender) {
    if (gender === 'male') return '<span class="gender-badge male"><i class="fas fa-mars"></i> Erkak</span>';
    if (gender === 'female') return '<span class="gender-badge female"><i class="fas fa-venus"></i> Ayol</span>';
    return '-';
}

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

function renderWorkingHours(lessons) {
    if (!lessons || !Array.isArray(lessons) || lessons.length === 0) {
        return '<span class="text-muted" style="font-size:0.7rem;">-</span>';
    }
    const totalHours = calculateTotalHours(lessons);
    return '<span style="font-size:0.85rem;font-weight:600;color:var(--color-purple);background:var(--bg-hover);padding:2px 10px;border-radius:12px;display:inline-block;">' + totalHours + '</span>';
}

// ==================== ASOSIY ISHGA TUSHIRISH ====================

document.addEventListener('DOMContentLoaded', async () => {
    const token = localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
    if (!token) { window.location.href = 'index.html'; return; }

    const user = Auth.getUser();
    if (user) {
        document.getElementById('userName').textContent = user.fullName || 'Admin';
        document.getElementById('userInitial').textContent = Auth.getUserInitial();
    }

    document.addEventListener('keydown', function(e) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
            e.preventDefault();
            var searchInput = document.getElementById('searchInput');
            if (searchInput) { searchInput.focus(); searchInput.select(); }
        }
        if (e.key === 'Escape') {
            var searchInput = document.getElementById('searchInput');
            if (searchInput && document.activeElement === searchInput) searchInput.blur();
        }
    });

    initThemeToggle();
    await loadSubjects();
    await loadTeachers();
    setupListeners();
});

function initThemeToggle() {
    var headerToggle = document.getElementById('themeToggleHeader');
    var floatingToggle = document.getElementById('themeToggle');
    var html = document.documentElement;

    function updateIcons(theme) {
        if (headerToggle) {
            var moon = headerToggle.querySelector('.moon-icon');
            var sun = headerToggle.querySelector('.sun-icon');
            if (theme === 'dark') {
                if (moon) moon.style.display = 'none';
                if (sun) sun.style.display = 'block';
            } else {
                if (moon) moon.style.display = 'block';
                if (sun) sun.style.display = 'none';
            }
        }
        if (floatingToggle) {
            var fMoon = floatingToggle.querySelector('.moon');
            var fSun = floatingToggle.querySelector('.sun');
            if (theme === 'dark') {
                if (fMoon) fMoon.style.display = 'none';
                if (fSun) fSun.style.display = 'block';
            } else {
                if (fMoon) fMoon.style.display = 'block';
                if (fSun) fSun.style.display = 'none';
            }
        }
    }

    var savedTheme = localStorage.getItem('theme') || 'light';
    html.setAttribute('data-theme', savedTheme);
    updateIcons(savedTheme);

    if (headerToggle) {
        headerToggle.addEventListener('click', function() {
            var current = html.getAttribute('data-theme');
            var newTheme = current === 'dark' ? 'light' : 'dark';
            html.setAttribute('data-theme', newTheme);
            localStorage.setItem('theme', newTheme);
            updateIcons(newTheme);
        });
    }

    if (floatingToggle) {
        floatingToggle.addEventListener('click', function() {
            var current = html.getAttribute('data-theme');
            var newTheme = current === 'dark' ? 'light' : 'dark';
            html.setAttribute('data-theme', newTheme);
            localStorage.setItem('theme', newTheme);
            updateIcons(newTheme);
        });
    }
}

async function loadSubjects() {
    try {
        const data = await API.getSubjects();
        if (data.success) {
            subjectsList = data.data || [];
        } else {
            subjectsList = [];
        }
    } catch (error) {
        console.error('❌ Fanlarni yuklash xatosi:', error);
        subjectsList = [];
    }
}

// ⭐⭐⭐ TEZLASHTIRILGAN YUKLASH FUNKSIYASI ⭐⭐⭐
async function loadTeachers() {
    try {
        const data = await API.getTeachers();
        console.log('📦 API dan kelgan ma\'lumot:', data);

        if (data.success) {
            teachersData = data.data || [];

            // Performance: do not eagerly load lessons for every teacher (can be heavy).
            // We'll lazy-load lessons when viewing/editing a teacher.
            teachersData = teachersData.map(t => ({ ...t, lessons: [] }));
            renderTeachers(teachersData);
        } else {
            renderTeachers([]);
            showError(data.message || 'Ma\'lumotlarni yuklashda xatolik!');
        }
    } catch (error) {
        console.error('❌ O\'qituvchilarni yuklash xatosi:', error);
        showError('Tarmoq xatosi!');
        renderTeachers([]);
    }
}

// ⭐⭐⭐ TUZATILGAN RENDER FUNKSIYASI ⭐⭐⭐
// remaining (qolgan qarz) ustuni olib tashlandi
function renderTeachers(teachers) {
    const tbody = document.getElementById('teachersBody');
    if (!teachers || teachers.length === 0) {
        tbody.innerHTML = '<tr><td colspan="10" class="text-center text-muted">Ma\'lumot yo\'q</td></tr>';
        return;
    }

    tbody.innerHTML = teachers.map((teacher, index) => {
        const salary = teacher.salary || 0;

        return `
            <tr>
                <td>${index + 1}</td>
                <td><strong>${teacher.fullName || '-'}</strong></td>
                <td>${teacher.email || '-'}</td>
                <td>${teacher.phone || '-'}</td>
                <td>${teacher.subject || '-'}</td>
                <td>${getGenderBadge(teacher.gender)}</td>
                <td>${renderWorkingHours(teacher.lessons || [])}</td>
                <td>${formatMoney(salary)}</td>
                <td><span class="status-badge ${Utils.getStatusClass(teacher.status)}">${Utils.formatStatus(teacher.status)}</span></td>
                <td>
                    <div class="actions-container">
                        <button class="btn-view" onclick="viewTeacher('${teacher._id}')" title="Ko'rish">
                            <i class="fas fa-eye"></i>
                        </button>
                        <button class="btn-secondary" onclick="editTeacher('${teacher._id}')" title="Tahrirlash">
                            <i class="fas fa-edit"></i>
                        </button>
                        <button class="btn-danger" onclick="deleteTeacher('${teacher._id}')" title="O'chirish">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

// ==================== CRUD AMALLARI ====================

function viewTeacher(id) {
    window.location.href = 'teacher-profile.html?id=' + id;
}

function createDayBlock(day, existingLessons = []) {
    const dayId = day.replace(/\s/g, '');
    const isChecked = existingLessons && existingLessons.length > 0;
    const lessonsHtml = (existingLessons && existingLessons.length > 0)
        ? existingLessons.map((l, i) => createLessonRow(day, l, i)).join('')
        : createLessonRow(day, null, 0);

    const dayTotal = calculateTotalHours(existingLessons);
    const infoText = isChecked ? existingLessons.length + ' dars | ' + dayTotal : '';

    return `
        <div class="day-block" style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:8px;padding:10px;margin-bottom:8px;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                <div style="display:flex;align-items:center;gap:6px;">
                    <input type="checkbox" class="day-check" id="daycheck_${dayId}" data-day="${day}" data-day-id="${dayId}" ${isChecked ? 'checked' : ''}
                           onchange="toggleDayBlock(this, '${dayId}')" />
                    <strong style="font-size:0.82rem;">${day}</strong>
                    <span id="dayinfo_${dayId}" style="font-size:0.6rem;color:var(--color-success);${isChecked ? '' : 'display:none;'}">${infoText}</span>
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
    const grpVal = lessonData ? lessonData.group : 'A';

    let subjectOptions = '<option value="">Fan tanlang...</option>';
    if (subjectsList && subjectsList.length > 0) {
        subjectsList.forEach(subject => {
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
            <input type="text" class="lesson-group" placeholder="Guruh" value="${grpVal}"
                   style="padding:3px 6px;border:1px solid var(--border-color);border-radius:4px;font-size:0.72rem;width:60px;background:var(--bg-input);color:var(--text-primary);" />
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
        const grp = row.querySelector('.lesson-group')?.value || 'A';
        if (start && end && subj) {
            lessons.push({ day, startTime: start, endTime: end, subject: subj, group: grp });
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
            const grp = row.querySelector('.lesson-group')?.value || 'A';
            if (start && end && subj) {
                lessons.push({ day, startTime: start, endTime: end, subject: subj, group: grp });
            }
        });
    });
    return lessons;
}

function togglePassword(inputId, button) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const icon = button.querySelector('i');
    if (input.type === 'password') { input.type = 'text'; icon.className = 'fas fa-eye-slash'; }
    else { input.type = 'password'; icon.className = 'fas fa-eye'; }
}

// ==================== MODAL: QO'SHISH ====================

function showAddTeacherModal() {
    const days = ['Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'];

    let subjectOptions = '<option value="">Fan tanlang...</option>';
    if (subjectsList && subjectsList.length > 0) {
        subjectsList.forEach(subject => {
            subjectOptions += '<option value="' + (subject.name || subject._id) + '">' + (subject.name || subject.title || 'Noma\'lum fan') + '</option>';
        });
    }

    const modal = document.createElement('div');
    modal.className = 'modal show';
    modal.innerHTML = `
        <div class="modal-content" style="max-width:720px;max-height:92vh;overflow-y:auto;">
            <div class="modal-header">
                <h3><i class="fas fa-user-plus"></i> O'qituvchi qo'shish</h3>
                <button class="modal-close" onclick="this.closest('.modal').remove()">×</button>
            </div>
            <form id="addTeacherForm">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>F.I.SH *</label>
                        <input type="text" id="teacherName" placeholder="F.I.SH" required
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                    <div class="form-group">
                        <label>Email *</label>
                        <input type="email" id="teacherEmail" placeholder="email@example.com" required
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>Parol *</label>
                        <div style="position:relative;">
                            <input type="password" id="teacherPassword" placeholder="••••••" required
                                   style="width:100%;padding:8px 36px 8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);box-sizing:border-box;" />
                            <button type="button" onclick="togglePassword('teacherPassword',this)"
                                    style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;color:var(--text-muted);">
                                <i class="fas fa-eye"></i>
                            </button>
                        </div>
                    </div>
                    <div class="form-group">
                        <label>Telefon</label>
                        <input type="text" id="teacherPhone" placeholder="+998 90 123 45 67"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>Fan</label>
                        <select id="teacherSubject"
                                style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);">
                            ${subjectOptions}
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Tug'ilgan sana</label>
                        <input type="date" id="teacherBirthDate"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                </div>

                <div class="form-group">
                    <label><i class="fas fa-venus-mars"></i> Jinsi</label>
                    <div class="gender-wrapper">
                        <label class="gender-option active">
                            <input type="radio" name="teacherGender" value="male" checked /> Erkak
                        </label>
                        <label class="gender-option">
                            <input type="radio" name="teacherGender" value="female" /> Ayol
                        </label>
                    </div>
                </div>

                <div class="form-group">
                    <label><i class="fas fa-money-bill"></i> Oylik maosh</label>
                    <input type="number" id="teacherSalary" placeholder="0" value="0"
                           style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                </div>

                <div class="form-group" style="background:var(--bg-hover);padding:12px;border-radius:8px;margin-bottom:16px;">
                    <div style="display:flex;justify-content:space-between;font-size:0.9rem;padding:4px 0;">
                        <span>Oylik maosh:</span>
                        <span id="displayMonthlySalary" style="font-weight:600;">0</span>
                    </div>
                    <div style="display:flex;justify-content:space-between;font-size:0.9rem;padding:4px 0;">
                        <span>Yillik maosh:</span>
                        <span id="displayYearlySalary" style="font-weight:600;">0</span>
                    </div>
                    <div style="display:flex;justify-content:space-between;font-size:0.9rem;padding:4px 0;border-top:1px solid var(--border-color);padding-top:8px;margin-top:4px;">
                        <span>Kunlik maosh:</span>
                        <span id="displayDailySalary" style="font-weight:600;">0</span>
                    </div>
                </div>

                <div class="form-group">
                    <label><i class="fas fa-info-circle"></i> Ta'rif</label>
                    <textarea id="teacherDescription" placeholder="O'qituvchi haqida qo'shimcha ma'lumot..."
                              style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);min-height:80px;resize:vertical;font-family:inherit;"></textarea>
                </div>

                <div class="form-group">
                    <label style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
                        <i class="fas fa-calendar-alt"></i> Dars jadvali
                        <span style="font-size:0.7rem;color:var(--text-muted);">(faqat belgilangan kunlar hisoblanadi)</span>
                    </label>
                    <div id="dayBlocksContainer">
                        ${days.map(day => createDayBlock(day, [])).join('')}
                    </div>
                </div>

                <div class="form-group">
                    <label>Holati</label>
                    <select id="teacherStatus"
                            style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);">
                        <option value="active">Faol</option>
                        <option value="inactive">Faol emas</option>
                        <option value="blocked">Bloklangan</option>
                    </select>
                </div>

                <div class="modal-footer" style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;">
                    <button type="button" class="btn-secondary" onclick="this.closest('.modal').remove()"
                            style="width:auto;padding:8px 20px;font-size:0.85rem;">Bekor qilish</button>
                    <button type="submit" class="btn-primary"
                            style="width:auto;padding:8px 20px;font-size:0.85rem;"><i class="fas fa-save"></i> Saqlash</button>
                </div>
            </form>
        </div>
    `;
    document.body.appendChild(modal);

    document.querySelectorAll('.gender-option').forEach(function(option) {
        option.addEventListener('click', function() {
            document.querySelectorAll('.gender-option').forEach(function(o) { o.classList.remove('active'); });
            this.classList.add('active');
            var radio = this.querySelector('input[type="radio"]');
            if (radio) radio.checked = true;
        });
    });

    const salaryInput = document.getElementById('teacherSalary');
    salaryInput.addEventListener('input', function() {
        const monthly = parseInt(this.value) || 0;
        document.getElementById('displayMonthlySalary').textContent = formatMoney(monthly);
        document.getElementById('displayYearlySalary').textContent = formatMoney(monthly * 12);
        document.getElementById('displayDailySalary').textContent = formatMoney(Math.round(monthly / 30));
    });

    document.getElementById('addTeacherForm').addEventListener('submit', async (e) => {
        e.preventDefault();

        const fullName = document.getElementById('teacherName').value.trim();
        const email = document.getElementById('teacherEmail').value.trim();
        const password = document.getElementById('teacherPassword').value;
        const phone = document.getElementById('teacherPhone').value.trim();
        const subject = document.getElementById('teacherSubject').value;
        const birthDate = document.getElementById('teacherBirthDate').value;
        const salary = parseInt(document.getElementById('teacherSalary').value) || 0;
        const status = document.getElementById('teacherStatus').value;
        const gender = document.querySelector('input[name="teacherGender"]:checked')?.value || 'male';
        const description = document.getElementById('teacherDescription').value.trim();

        if (!fullName || !email || !password) {
            showError('F.I.SH, Email va Parol majburiy!');
            return;
        }
        if (password.length < 6) {
            showError('Parol kamida 6 ta belgi bo\'lishi kerak!');
            return;
        }

        const lessons = collectLessons();

        if (lessons.length === 0) {
            showError('Hech bo\'lmaganda bitta dars qo\'shing!');
            return;
        }

        const submitBtn = e.target.querySelector('[type="submit"]');
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saqlanmoqda...';

        try {
            const totalHours = calculateTotalHours(lessons);

            const teacherData = await API.createTeacher({
                fullName, email, password, phone, subject,
                birthDate, salary, status, gender, description,
                workingHours: totalHours
            });

            if (teacherData.success) {
                const teacherId = teacherData.data._id;

                const results = await Promise.all(lessons.map(lesson =>
                    API.createTeacherLesson({
                        teacherId, day: lesson.day,
                        startTime: lesson.startTime, endTime: lesson.endTime,
                        subject: lesson.subject || subject, group: lesson.group || 'A'
                    }).catch(err => ({ success: false, message: err?.message }))
                ));
                const failed = results.filter(r => !r || !r.success);

                modal.remove();
                if (failed.length > 0) {
                    showError('O\'qituvchi qo\'shildi, lekin ' + failed.length + ' ta dars saqlanmadi.');
                } else {
                    showSuccess('O\'qituvchi qo\'shildi! ' + lessons.length + ' ta dars, jami ' + totalHours + ' soat.');
                }
                await loadTeachers();
            } else {
                showError(teacherData.message || 'Xatolik yuz berdi!');
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<i class="fas fa-save"></i> Saqlash';
            }
        } catch (error) {
            console.error('❌ Teacher yaratish xatosi:', error);
            showError('Tarmoq xatosi!');
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fas fa-save"></i> Saqlash';
        }
    });
}

// ==================== MODAL: TAHRIRLASH ====================

async function editTeacher(id) {
    const teacher = teachersData.find(t => t._id === id);
    if (!teacher) { showError('O\'qituvchi topilmadi!'); return; }

    let existingLessons = [];
    try {
        const lessonsRes = await API.getTeacherLessons({ teacherId: id });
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

    const salary = teacher.salary || 0;

    let subjectOptions = '<option value="">Fan tanlang...</option>';
    if (subjectsList && subjectsList.length > 0) {
        subjectsList.forEach(subject => {
            const selected = (teacher.subject === subject.name || teacher.subject === subject._id) ? 'selected' : '';
            subjectOptions += '<option value="' + (subject.name || subject._id) + '" ' + selected + '>' + (subject.name || subject.title || 'Noma\'lum fan') + '</option>';
        });
    }

    const modal = document.createElement('div');
    modal.className = 'modal show';
    modal.innerHTML = `
        <div class="modal-content" style="max-width:720px;max-height:92vh;overflow-y:auto;">
            <div class="modal-header">
                <h3><i class="fas fa-user-edit"></i> O'qituvchini tahrirlash</h3>
                <button class="modal-close" onclick="this.closest('.modal').remove()">×</button>
            </div>
            <form id="editTeacherForm">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>F.I.SH *</label>
                        <input type="text" id="editTeacherName" value="${teacher.fullName}" required
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                    <div class="form-group">
                        <label>Email *</label>
                        <input type="email" id="editTeacherEmail" value="${teacher.email}" required
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>Telefon</label>
                        <input type="text" id="editTeacherPhone" value="${teacher.phone || ''}"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                    <div class="form-group">
                        <label>Fan</label>
                        <select id="editTeacherSubject"
                                style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);">
                            ${subjectOptions}
                        </select>
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div class="form-group">
                        <label>Tug'ilgan sana</label>
                        <input type="date" id="editTeacherBirthDate" value="${teacher.birthDate || ''}"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                    <div class="form-group">
                        <label>Oylik maosh</label>
                        <input type="number" id="editTeacherSalary" value="${teacher.salary || 0}"
                               style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    </div>
                </div>

                <div class="form-group">
                    <label><i class="fas fa-venus-mars"></i> Jinsi</label>
                    <div class="gender-wrapper">
                        <label class="gender-option ${teacher.gender === 'male' ? 'active' : ''}">
                            <input type="radio" name="editTeacherGender" value="male" ${teacher.gender === 'male' ? 'checked' : ''} /> Erkak
                        </label>
                        <label class="gender-option ${teacher.gender === 'female' ? 'active' : ''}">
                            <input type="radio" name="editTeacherGender" value="female" ${teacher.gender === 'female' ? 'checked' : ''} /> Ayol
                        </label>
                    </div>
                </div>

                <div class="form-group" style="background:var(--bg-hover);padding:12px;border-radius:8px;margin-bottom:16px;">
                    <div style="display:flex;justify-content:space-between;font-size:0.9rem;padding:4px 0;">
                        <span>Oylik maosh:</span>
                        <span id="editDisplayMonthlySalary" style="font-weight:600;">${formatMoney(salary)}</span>
                    </div>
                    <div style="display:flex;justify-content:space-between;font-size:0.9rem;padding:4px 0;">
                        <span>Yillik maosh:</span>
                        <span id="editDisplayYearlySalary" style="font-weight:600;">${formatMoney(salary * 12)}</span>
                    </div>
                    <div style="display:flex;justify-content:space-between;font-size:0.9rem;padding:4px 0;border-top:1px solid var(--border-color);padding-top:8px;margin-top:4px;">
                        <span>Kunlik maosh:</span>
                        <span id="editDisplayDailySalary" style="font-weight:600;">${formatMoney(Math.round(salary / 30))}</span>
                    </div>
                </div>

                <div class="form-group">
                    <label>Ta'rif</label>
                    <textarea id="editTeacherDescription" placeholder="O'qituvchi haqida qo'shimcha ma'lumot..."
                              style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);min-height:80px;resize:vertical;font-family:inherit;">${teacher.description || ''}</textarea>
                </div>

                <div class="form-group">
                    <label>Yangi parol (ixtiyoriy)</label>
                    <input type="password" id="editTeacherPassword" placeholder="Yangi parol kiriting..."
                           style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);" />
                    <small style="font-size:0.7rem;color:var(--text-muted);">Bo'sh qoldirilsa eski parol saqlanadi</small>
                </div>

                <div class="form-group">
                    <label>Holati</label>
                    <select id="editTeacherStatus"
                            style="width:100%;padding:8px 12px;border:1px solid var(--border-color);border-radius:6px;background:var(--bg-input);color:var(--text-primary);">
                        <option value="active" ${teacher.status === 'active' ? 'selected' : ''}>Faol</option>
                        <option value="inactive" ${teacher.status === 'inactive' ? 'selected' : ''}>Faol emas</option>
                        <option value="blocked" ${teacher.status === 'blocked' ? 'selected' : ''}>Bloklangan</option>
                    </select>
                </div>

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
                            style="width:auto;padding:8px 20px;font-size:0.85rem;">Bekor qilish</button>
                    <button type="submit" class="btn-primary"
                            style="width:auto;padding:8px 20px;font-size:0.85rem;"><i class="fas fa-save"></i> Yangilash</button>
                </div>
            </form>
        </div>
    `;
    document.body.appendChild(modal);

    document.querySelectorAll('.gender-option').forEach(function(option) {
        option.addEventListener('click', function() {
            document.querySelectorAll('.gender-option').forEach(function(o) { o.classList.remove('active'); });
            this.classList.add('active');
            var radio = this.querySelector('input[type="radio"]');
            if (radio) radio.checked = true;
        });
    });

    const editSalaryInput = document.getElementById('editTeacherSalary');
    editSalaryInput.addEventListener('input', function() {
        const val = parseInt(this.value) || 0;
        document.getElementById('editDisplayMonthlySalary').textContent = formatMoney(val);
        document.getElementById('editDisplayYearlySalary').textContent = formatMoney(val * 12);
        document.getElementById('editDisplayDailySalary').textContent = formatMoney(Math.round(val / 30));
    });

    document.getElementById('editTeacherForm').addEventListener('submit', async (e) => {
        e.preventDefault();

        const fullName = document.getElementById('editTeacherName').value.trim();
        const email = document.getElementById('editTeacherEmail').value.trim();
        const phone = document.getElementById('editTeacherPhone').value.trim();
        const subject = document.getElementById('editTeacherSubject').value;
        const birthDate = document.getElementById('editTeacherBirthDate').value;
        const salary = parseInt(document.getElementById('editTeacherSalary').value) || 0;
        const status = document.getElementById('editTeacherStatus').value;
        const newPassword = document.getElementById('editTeacherPassword')?.value?.trim() || '';
        const gender = document.querySelector('input[name="editTeacherGender"]:checked')?.value || teacher.gender || 'male';
        const description = document.getElementById('editTeacherDescription').value.trim();

        if (!fullName || !email) { showError('F.I.SH va Email majburiy!'); return; }

        const lessons = collectLessons();

        if (lessons.length === 0) {
            showError('Hech bo\'lmaganda bitta dars qo\'shing!');
            return;
        }

        const submitBtn = e.target.querySelector('[type="submit"]');
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Yangilanmoqda...';

        try {
            const totalHours = calculateTotalHours(lessons);

            const updateData = {
                fullName, email, phone, subject, birthDate, salary, status,
                gender, description, workingHours: totalHours
            };

            if (newPassword && newPassword.length >= 6) {
                updateData.password = newPassword;
            } else if (newPassword && newPassword.length < 6) {
                showError('Yangi parol kamida 6 ta belgi bo\'lishi kerak!');
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<i class="fas fa-save"></i> Yangilash';
                return;
            }

            const teacherData = await API.updateTeacher(id, updateData);

            if (teacherData.success) {
                await API.deleteTeacherLessonsByTeacher(id)
                    .catch(err => ({ success: false, message: err?.message }));

                const createResults = await Promise.all(lessons.map(lesson =>
                    API.createTeacherLesson({
                        teacherId: id, day: lesson.day,
                        startTime: lesson.startTime, endTime: lesson.endTime,
                        subject: lesson.subject || subject, group: lesson.group || 'A'
                    }).catch(err => ({ success: false, message: err?.message }))
                ));
                const failedCreates = createResults.filter(r => !r || !r.success).length;

                modal.remove();

                if (failedCreates > 0) {
                    showError(failedCreates + ' ta dars saqlanmadi!');
                } else {
                    showSuccess('O\'qituvchi yangilandi! ' + lessons.length + ' ta dars.');
                }
                await loadTeachers();
            } else {
                showError(teacherData.message || 'Xatolik yuz berdi!');
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<i class="fas fa-save"></i> Yangilash';
            }
        } catch (error) {
            console.error('❌ Teacher yangilash xatosi:', error);
            showError('Tarmoq xatosi!');
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fas fa-save"></i> Yangilash';
        }
    });
}

// ==================== O'CHIRISH ====================

async function deleteTeacher(id) {
    if (!confirm('Haqiqatan ham bu o\'qituvchini o\'chirmoqchimisiz?')) return;
    try {
        const data = await API.deleteTeacher(id);
        if (data.success) {
            showSuccess('O\'qituvchi o\'chirildi!');
            await loadTeachers();
        } else {
            showError(data.message || 'Xatolik yuz berdi!');
        }
    } catch (error) {
        console.error('❌ Teacher o\'chirish xatosi:', error);
        showError('Tarmoq xatosi!');
    }
}

// ==================== FILTR VA LISTENERS ====================

function filterTeachers() {
    const search = document.getElementById('searchInput').value.toLowerCase();
    const status = document.getElementById('statusFilter').value;
    let filtered = teachersData;
    if (search) filtered = filtered.filter(t => t.fullName.toLowerCase().includes(search) || t.email.toLowerCase().includes(search));
    if (status !== 'all') filtered = filtered.filter(t => t.status === status);
    renderTeachers(filtered);
}

function setupListeners() {
    document.getElementById('searchInput').addEventListener('input', filterTeachers);
    document.getElementById('statusFilter').addEventListener('change', filterTeachers);

    const addBtn = document.getElementById('addTeacherBtn');
    if (addBtn) {
        const newBtn = addBtn.cloneNode(true);
        addBtn.parentNode.replaceChild(newBtn, addBtn);
        newBtn.addEventListener('click', showAddTeacherModal);
    }

    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        const newBtn = logoutBtn.cloneNode(true);
        logoutBtn.parentNode.replaceChild(newBtn, logoutBtn);
        newBtn.addEventListener('click', () => Auth.logout());
    }
}

// ==================== XABARNOMALAR ====================

function showError(msg) {
    const div = document.createElement('div');
    div.style.cssText = 'position:fixed;top:20px;right:20px;z-index:9999;padding:14px 18px;background:#fef2f2;border:1px solid #fecaca;border-radius:10px;color:#dc2626;max-width:400px;box-shadow:0 10px 40px rgba(0,0,0,0.1);display:flex;align-items:center;gap:10px;font-size:0.85rem;';
    div.innerHTML = '<i class="fas fa-exclamation-circle"></i><span>' + msg + '</span><button onclick="this.parentElement.remove()" style="margin-left:auto;background:none;border:none;color:#dc2626;cursor:pointer;font-size:1.1rem;">×</button>';
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 5000);
}

function showSuccess(msg) {
    const div = document.createElement('div');
    div.style.cssText = 'position:fixed;top:20px;right:20px;z-index:9999;padding:14px 18px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;color:#065f46;max-width:400px;box-shadow:0 10px 40px rgba(0,0,0,0.1);display:flex;align-items:center;gap:10px;font-size:0.85rem;';
    div.innerHTML = '<i class="fas fa-check-circle"></i><span>' + msg + '</span><button onclick="this.parentElement.remove()" style="margin-left:auto;background:none;border:none;color:#065f46;cursor:pointer;font-size:1.1rem;">×</button>';
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 3000);
}

console.log('✅ teachers.js yuklandi (To\'liq tuzatilgan versiya)');
