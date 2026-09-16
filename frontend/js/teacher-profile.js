// ============================================================
// TEACHER PROFILE - ADMIN-CUSTOMER (TO'LIQ TUZATILGAN)
// ⭐ TUZATILGAN:
//   1) Qolgan qarz MANFIY BO'LMAYDI
//   2) To'lov sanasi TO'LIQ ko'rinadi (yil-oy-kun soat:daqiqa)
//   3) To'lovlar CARD ICHIDA SCROLL qiladi
//   4) O'quvchilar to'g'ri ko'rinadi
// ============================================================

let teacherId = null;
let currentTeacher = null;
let teacherAttendanceData = [];
let teacherAttendanceExpanded = false;
let attendanceFilterDate = new Date().toISOString().split('T')[0];

// ============================================================
// VAQT HISOBLASH
// ============================================================
function timeToMinutesProfile(timeStr) {
    if (!timeStr) return 0;
    var parts = timeStr.split(':');
    if (parts.length === 2) {
        return parseInt(parts[0]) * 60 + parseInt(parts[1]);
    }
    return 0;
}

function minutesToTimeProfile(totalMinutes) {
    if (totalMinutes <= 0) return '0:00';
    var hours = Math.floor(totalMinutes / 60);
    var minutes = totalMinutes % 60;
    return hours + ':' + minutes.toString().padStart(2, '0');
}

function calculateTotalHoursProfile(lessons) {
    if (!lessons || lessons.length === 0) return '0:00';
    var totalMinutes = 0;
    lessons.forEach(function(lesson) {
        if (lesson.startTime && lesson.endTime) {
            var startMin = timeToMinutesProfile(lesson.startTime);
            var endMin = timeToMinutesProfile(lesson.endTime);
            if (endMin > startMin) {
                totalMinutes += (endMin - startMin);
            }
        }
    });
    return minutesToTimeProfile(totalMinutes);
}

// ============================================================
// ⭐ SANA VA VAQTNI TO'LIQ FORMATLASH
// ============================================================
function formatDateTimeFull(date) {
    if (!date) return 'Noma\'lum vaqt';
    try {
        var d = new Date(date);
        if (isNaN(d.getTime())) return 'Noma\'lum vaqt';
        
        return d.toLocaleString('uz-UZ', {
            timeZone: 'Asia/Tashkent',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).replace(/\//g, '-');
    } catch (error) {
        return 'Noma\'lum vaqt';
    }
}

// ============================================================
// SVG ICONLAR
// ============================================================
function genderIconSvgProfile(gender) {
    if (gender === 'male') {
        return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;"><circle cx="10" cy="14" r="5"></circle><line x1="14" y1="10" x2="20" y2="4"></line><polyline points="20 8 20 4 16 4"></polyline></svg>';
    }
    if (gender === 'female') {
        return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;"><circle cx="12" cy="9" r="5"></circle><line x1="12" y1="14" x2="12" y2="21"></line><line x1="9" y1="18" x2="15" y2="18"></line></svg>';
    }
    return '';
}

function getInitials(name) {
    if (!name) return 'A';
    var parts = name.trim().split(' ');
    if (parts.length >= 2) {
        return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name[0].toUpperCase();
}

// ============================================================
// THEME TOGGLE
// ============================================================
function initThemeToggle() {
    var toggleBtn = document.getElementById('themeToggleHeader');
    if (!toggleBtn) return;

    var html = document.documentElement;

    function updateIcons(theme) {
        var moon = toggleBtn.querySelector('.moon-icon');
        var sun = toggleBtn.querySelector('.sun-icon');
        if (theme === 'dark') {
            if (moon) moon.style.display = 'none';
            if (sun) sun.style.display = 'block';
        } else {
            if (moon) moon.style.display = 'block';
            if (sun) sun.style.display = 'none';
        }
    }

    var savedTheme = localStorage.getItem('theme') || 'light';
    html.setAttribute('data-theme', savedTheme);
    updateIcons(savedTheme);

    toggleBtn.addEventListener('click', function() {
        var current = html.getAttribute('data-theme');
        var newTheme = current === 'dark' ? 'light' : 'dark';
        html.setAttribute('data-theme', newTheme);
        localStorage.setItem('theme', newTheme);
        updateIcons(newTheme);

        var token = localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
        if (token) {
            fetch(window.__API_BASE_URL__ + '/api/auth/theme', {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token
                },
                body: JSON.stringify({ theme: newTheme })
            }).catch(function(err) {
                console.error('Theme saqlash xatosi:', err);
            });
        }
    });
}

// ============================================================
// DOMContentLoaded
// ============================================================
document.addEventListener('DOMContentLoaded', async function() {
    var token = localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
    if (!token) {
        window.location.href = 'index.html';
        return;
    }

    var user = Auth.getUser();
    if (user) {
        var nameEl = document.getElementById('userName');
        var initialEl = document.getElementById('userInitial');
        if (nameEl) nameEl.textContent = user.fullName || 'Admin';
        if (initialEl) initialEl.textContent = Auth.getUserInitial();
    }

    var params = new URLSearchParams(window.location.search);
    teacherId = params.get('id');
    if (!teacherId) {
        showError('O\'qituvchi ID topilmadi!');
        setTimeout(function() { window.location.href = 'teachers.html'; }, 2000);
        return;
    }

    initThemeToggle();

    var today = new Date().toISOString().split('T')[0];
    var dateInput = document.getElementById('attendanceDateFilter');
    if (dateInput) {
        dateInput.value = today;
        attendanceFilterDate = today;
    }

    await Promise.all([
        loadTeacherProfile(),
        loadTeacherLessons(),
        loadTeacherPayments(),
        loadTeacherAttendance()
    ]);

    setupListeners();
    updateDivider();
    setTimeout(updateDivider, 100);
    window.addEventListener('resize', updateDivider);
});

// ============================================================
// HEADER DIVIDER
// ============================================================
function updateDivider() {
    var brand = document.querySelector('.sidebar-brand');
    var divider = document.getElementById('headerDivider');
    if (brand && divider) {
        var rect = brand.getBoundingClientRect();
        divider.style.top = rect.bottom + 'px';
    }
}

// ============================================================
// O'QITUVCHI MA'LUMOTLARI
// ============================================================
async function loadTeacherProfile() {
    try {
        var data = await API.getTeacher(teacherId);
        console.log('🔍 Backenddan kelgan teacher:', data);
        
        if (data.success && data.data) {
            currentTeacher = data.data;
            
            var studentCount = 0;
            if (currentTeacher.students && Array.isArray(currentTeacher.students)) {
                if (currentTeacher.students.length > 0 && typeof currentTeacher.students[0] === 'string') {
                    studentCount = currentTeacher.students.length;
                } else {
                    var validStudents = currentTeacher.students.filter(function(s) {
                        return s && s.fullName && s.fullName !== 'Noma\'lum' && s.fullName.trim() !== '';
                    });
                    studentCount = validStudents.length;
                }
            }
            if (currentTeacher.studentCount !== undefined && currentTeacher.studentCount > 0) {
                studentCount = currentTeacher.studentCount;
            }
            currentTeacher.studentCount = studentCount;
            
            renderProfile(currentTeacher);
            updateTeacherSalary(currentTeacher);
            await renderStudents(currentTeacher);
        } else {
            showError('O\'qituvchi topilmadi!');
            setTimeout(function() { window.location.href = 'teachers.html'; }, 2000);
        }
    } catch (error) {
        console.error('❌ Xatolik:', error);
        showError('Tarmoq xatosi! Qayta urinib ko\'ring.');
    }
}

// ============================================================
// DARS JADVALI
// ============================================================
async function loadTeacherLessons() {
    try {
        var data = await API.getTeacherLessons({ teacherId: teacherId });
        console.log('📚 Dars jadvali:', data);
        if (data.success) {
            renderWorkingHours(data.data || []);
        }
    } catch (error) {
        console.error('❌ Dars jadvalini yuklash xatosi:', error);
    }
}

// ============================================================
// TO'LOVLAR
// ============================================================
async function loadTeacherPayments() {
    try {
        var data = await API.getPayments({ teacherId: teacherId });
        console.log('💰 To\'lovlar:', data);
        if (data.success) {
            renderPayments(data.data || []);
            
            if (currentTeacher && data.data && data.data.length > 0) {
                var totalPaid = data.data
                    .filter(function(p) { return p.status === 'paid' || p.status === 'Paid'; })
                    .reduce(function(sum, p) { return sum + (p.amount || 0); }, 0);
                
                currentTeacher.totalPaid = totalPaid;
                updateTeacherSalary(currentTeacher);
            }
        }
    } catch (error) {
        console.error('❌ To\'lovlarni yuklash xatosi:', error);
    }
}

// ============================================================
// DAVOMAT
// ============================================================
async function loadTeacherAttendance() {
    try {
        var endDate = new Date(attendanceFilterDate);
        var startDate = new Date(attendanceFilterDate);
        startDate.setDate(startDate.getDate() - 10);
        endDate.setDate(endDate.getDate() + 10);

        var data = await API.getAttendances({
            studentId: teacherId,
            type: 'teacher',
            dateFrom: startDate.toISOString().split('T')[0],
            dateTo: endDate.toISOString().split('T')[0]
        });

        console.log('📅 Davomat:', data);
        
        if (data.success) {
            teacherAttendanceData = data.data || [];
            renderAttendance(teacherAttendanceData);
        }
    } catch (error) {
        console.error('❌ Davomatni yuklash xatosi:', error);
    }
}

// ============================================================
// PROFILNI KO'RSATISH
// ============================================================
function renderProfile(teacher) {
    function setText(id, value) {
        var el = document.getElementById(id);
        if (el) el.textContent = value || '-';
    }

    var avatarEl = document.getElementById('teacherAvatar');
    if (avatarEl) {
        avatarEl.textContent = getInitials(teacher.fullName);
        avatarEl.style.display = 'flex';
        avatarEl.style.alignItems = 'center';
        avatarEl.style.justifyContent = 'center';
        avatarEl.style.fontSize = '2.2rem';
        avatarEl.style.fontWeight = '700';
        avatarEl.style.background = 'var(--text-primary)';
        avatarEl.style.color = 'var(--bg-primary)';
    }

    setText('teacherFullName', teacher.fullName);
    setText('teacherEmail', teacher.email);
    setText('teacherPhone', teacher.phone);
    setText('teacherProfileName', teacher.fullName);
    setText('teacherSubject', teacher.subject);
    setText('teacherStudentCount', teacher.studentCount || 0);
    setText('teacherJoined', formatDate(teacher.createdAt));
    setText('teacherBirthDate', formatDate(teacher.birthDate));

    var genderEl = document.getElementById('teacherGenderBadge');
    if (genderEl) {
        var genderLabel = teacher.gender === 'male' ? 'Erkak' : (teacher.gender === 'female' ? 'Ayol' : '-');
        genderEl.innerHTML = genderIconSvgProfile(teacher.gender) + ' ' + genderLabel;
    }

    var statusEl = document.getElementById('teacherStatus');
    if (statusEl) {
        if (teacher.status === 'active') {
            statusEl.textContent = '✅ Faol';
            statusEl.style.color = '#34c759';
        } else if (teacher.status === 'blocked') {
            statusEl.textContent = '⛔ Bloklangan';
            statusEl.style.color = '#ff3b30';
        } else {
            statusEl.textContent = '⛔ Faol emas';
            statusEl.style.color = 'var(--text-muted)';
        }
    }

    setText('statStudents', teacher.studentCount || 0);
    setText('statAge', calculateAge(teacher.birthDate));
    setText('statStatus', teacher.status === 'active' ? 'Faol' : teacher.status === 'blocked' ? 'Bloklangan' : 'Faol emas');
    setText('studentCountBadge', teacher.studentCount || 0);

    var descEl = document.getElementById('teacherDescription');
    if (descEl) {
        if (teacher.description && teacher.description.trim() !== '') {
            descEl.innerHTML = teacher.description;
            descEl.style.display = 'block';
        } else {
            descEl.innerHTML = '<span class="text-muted" style="font-style:italic;">Ma\'lumot kiritilmagan</span>';
            descEl.style.display = 'block';
        }
    }
}

// ============================================================
// O'QUVCHILAR RO'YXATI
// ============================================================
async function renderStudents(teacher) {
    var container = document.getElementById('studentsList');
    if (!container) return;

    var students = [];
    
    if (teacher.students && Array.isArray(teacher.students)) {
        if (teacher.students.length > 0 && typeof teacher.students[0] === 'string') {
            var studentPromises = teacher.students.map(function(studentId) {
                return API.getStudent(studentId)
                    .then(function(response) {
                        if (response.success && response.data) return response.data;
                        return null;
                    })
                    .catch(function(err) {
                        console.error('❌ Student yuklash xatosi:', studentId, err);
                        return null;
                    });
            });
            
            var studentResults = await Promise.all(studentPromises);
            students = studentResults.filter(function(s) { return s !== null; });
        } else {
            students = teacher.students;
        }
    } else if (teacher.students && typeof teacher.students === 'object') {
        students = Object.values(teacher.students);
    }

    students = students.filter(function(s) {
        return s && typeof s === 'object' && !Array.isArray(s);
    });

    var formattedStudents = students.map(function(s) {
        var fullName = s.fullName || s.name || s.FullName || s.full_name || s.studentName || 'Noma\'lum';
        var status = s.status || s.Status || s.isActive || s.active || 'inactive';

        if (status === true || status === 'true' || status === 1 || status === 'active' || status === 'Active') {
            status = 'active';
        } else if (status === false || status === 'false' || status === 0 || status === 'inactive' || status === 'Inactive') {
            status = 'inactive';
        } else if (status === 'blocked' || status === 'Blocked' || status === 'block') {
            status = 'blocked';
        } else {
            status = 'inactive';
        }

        return {
            _id: s._id || s.id || s.studentId || '',
            fullName: fullName,
            status: status,
            email: s.email || s.Email || '',
            phone: s.phone || s.Phone || ''
        };
    });

    var validStudents = formattedStudents.filter(function(s) {
        return s.fullName && 
               s.fullName !== 'Noma\'lum' && 
               s.fullName.trim() !== '' &&
               s.fullName !== 'undefined' &&
               s.fullName !== 'null' &&
               s.fullName !== '-';
    });

    var badge = document.getElementById('studentCountBadge');
    if (badge) badge.textContent = validStudents.length;

    if (!validStudents || validStudents.length === 0) {
        container.innerHTML = '<div class="empty-state"><i class="fas fa-user-graduate"></i><p>O\'quvchilar mavjud emas</p></div>';
        return;
    }

    container.innerHTML = validStudents.map(function(s, index) {
        var statusClass = s.status === 'active' ? 'active' : 'inactive';
        var statusLabel = s.status === 'active' ? '✅ Faol' : '⛔ Faol emas';
        var statusIcon = s.status === 'active' ? '🟢' : '🔴';
        var profileLink = s._id ? 'student-profile.html?id=' + s._id : '#';
        
        return '<div class="student-list-item" onclick="window.location.href=\'' + profileLink + '\'" style="cursor:pointer;">' +
            '<span class="name">' +
                '<i class="fas fa-user-circle"></i> ' + 
                (index + 1) + '. ' + s.fullName +
                (s.email ? ' <span style="font-size:0.7rem;color:var(--text-muted);">(' + s.email + ')</span>' : '') +
            '</span>' +
            '<span class="status-badge ' + statusClass + '" style="font-size:0.65rem;padding:4px 12px;">' + 
                statusIcon + ' ' + statusLabel + 
            '</span>' +
        '</div>';
    }).join('');
}

// ============================================================
// ISH VAQTLARI
// ============================================================
function renderWorkingHours(lessons) {
    var container = document.getElementById('teacherWorkingHours');
    if (!container) return;

    function setText(id, value) {
        var el = document.getElementById(id);
        if (el) el.textContent = value;
    }

    if (!lessons || lessons.length === 0) {
        container.innerHTML = '<div class="empty-state"><i class="fas fa-clock"></i><p>Ish vaqtlari belgilanmagan</p></div>';
        setText('teacherDailyLessons', '0 kun');
        setText('teacherLessonDuration', '0:00 soat');
        return;
    }

    var days = ['Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'];
    var sortedLessons = lessons.slice().sort(function(a, b) {
        var dayDiff = days.indexOf(a.day) - days.indexOf(b.day);
        if (dayDiff !== 0) return dayDiff;
        return (a.startTime || '').localeCompare(b.startTime || '');
    });

    container.innerHTML = sortedLessons.map(function(lesson) {
        var subjectHtml = lesson.subject ? '<span class="lesson-subject-badge"><i class="fas fa-book"></i> ' + lesson.subject + '</span>' : '';
        var groupHtml = (lesson.group !== undefined && lesson.group !== null && lesson.group !== '') ?
            '<span class="lesson-group-badge"><i class="fas fa-users"></i> ' + lesson.group + '</span>' : '';

        return '<div class="working-hour-item">' +
            '<div class="wh-top-row">' +
                '<span class="day">' + (lesson.day || '-') + '</span>' +
                '<span class="time">' + (lesson.startTime || '') + ' - ' + (lesson.endTime || '') + '</span>' +
            '</div>' +
            ((subjectHtml || groupHtml) ? '<div class="wh-bottom-row">' + subjectHtml + groupHtml + '</div>' : '') +
        '</div>';
    }).join('');

    var uniqueDays = {};
    lessons.forEach(function(l) { if (l.day) uniqueDays[l.day] = true; });
    var dayCount = Object.keys(uniqueDays).length;
    var totalHours = calculateTotalHoursProfile(lessons);

    setText('teacherDailyLessons', dayCount + ' kun');
    setText('teacherLessonDuration', totalHours + ' soat');
}

// ============================================================
// ⭐ MAOSH MA'LUMOTLARI - QARZ MANFIY BO'LMAYDI
// ============================================================
function updateTeacherSalary(teacher) {
    var salary = teacher.salary || 0;
    var totalPaid = teacher.totalPaid || 0;
    
    // ⭐ QOLGAN QARZ: MANFIY BO'LMASLIGI UCHUN Math.max
    var remaining = Math.max(0, salary - totalPaid);
    
    var yearly = salary * 12;
    var daily = Math.round(salary / 30);

    console.log('💰 Maosh ma\'lumotlari:', {
        salary: salary,
        totalPaid: totalPaid,
        remaining: remaining,
        yearly: yearly,
        daily: daily
    });

    function setText(id, value) {
        var el = document.getElementById(id);
        if (el) el.textContent = value;
    }

    setText('teacherMonthlySalaryDisplay', formatMoney(salary));
    setText('teacherTotalPaidDisplay', formatMoney(totalPaid));
    setText('teacherRemainingDisplay', formatMoney(remaining));
    setText('teacherYearlySalaryDisplay', formatMoney(yearly));
    setText('teacherDailySalaryDisplay', formatMoney(daily));
    setText('teacherTotalSalaryDisplay2', formatMoney(totalPaid));
}

// ============================================================
// ⭐⭐⭐ TO'LOVLAR - TO'LIQ TUZATILGAN (sana + scroll) ⭐⭐⭐
// ============================================================
function renderPayments(payments) {
    var container = document.getElementById('teacherPaymentsList');
    if (!container) return;

    // ⭐ To'langan to'lovlarni hisoblash
    var totalPaid = 0;
    var paidPayments = [];
    
    if (payments && payments.length > 0) {
        paidPayments = payments.filter(function(p) {
            return p.status === 'paid' || p.status === 'Paid';
        });
        
        totalPaid = paidPayments.reduce(function(sum, p) {
            return sum + (p.amount || 0);
        }, 0);
    }

    if (currentTeacher) {
        currentTeacher.totalPaid = totalPaid;
    }

    // ⭐ To'lovlar yo'q bo'lsa
    if (!payments || payments.length === 0) {
        container.innerHTML = '<div class="empty-state"><i class="fas fa-money-bill"></i><p>To\'lovlar mavjud emas</p></div>';
        return;
    }

    // ⭐ Jami to'lov summasi
    var total = payments.reduce(function(sum, p) { return sum + (p.amount || 0); }, 0);
    var totalEl = document.getElementById('teacherTotalSalaryDisplay2');
    if (totalEl) totalEl.textContent = formatMoney(total);

    // ⭐ To'lovlar HTML - CARD ICHIDA SCROLL
    var paymentsHtml = payments.map(function(p) {
        var statusLabel = p.status === 'paid' || p.status === 'Paid' ? '✅ To\'langan' : 
                          p.status === 'pending' ? '⏳ Kutilmoqda' : '❌ To\'lanmagan';
        var statusClass = p.status === 'paid' || p.status === 'Paid' ? 'paid' : 
                          p.status === 'pending' ? 'pending' : 'unpaid';
        
        var studentName = p.studentName || p.student?.fullName || 'Noma\'lum';
        
        // ⭐ SANA VA VAQTNI TO'LIQ FORMATLASH
        var paymentDate = p.createdAt || p.paymentDate || p.date || null;
        var formattedDate = formatDateTimeFull(paymentDate);
        
        return '<div class="payment-item-full">' +
            '<div class="payment-info">' +
                '<span class="payment-name">' + studentName + '</span>' +
                '<span class="payment-date">' +
                    '<i class="fas fa-calendar-alt"></i> ' + formattedDate +
                    ' | <i class="fas fa-calendar"></i> ' + (p.month || '-') +
                '</span>' +
            '</div>' +
            '<div class="payment-amount-box">' +
                '<span class="payment-amount">' + formatMoney(p.amount) + '</span>' +
                '<span class="status status-badge ' + statusClass + ' payment-status-badge">' + statusLabel + '</span>' +
            '</div>' +
        '</div>';
    }).join('');

    // ⭐ SCROLL CONTAINER ICHIDA TO'LOVLAR
    container.innerHTML = 
        '<div class="payments-scroll-container">' +
            paymentsHtml +
        '</div>';

    // ⭐ Agar 5 tadan ko'p to'lov bo'lsa, scroll ko'rsatkichi
    if (payments.length > 5) {
        container.innerHTML += 
            '<div class="payments-scroll-hint">' +
                '<i class="fas fa-arrows-alt-v"></i> ' +
                'Scroll qilib barcha to\'lovlarni ko\'ring (' + payments.length + ' ta)' +
            '</div>';
    }
}

// ============================================================
// DAVOMAT - KALENDAR BILAN
// ============================================================
function renderAttendance(attendances) {
    var container = document.getElementById('teacherAttendanceList');
    if (!container) return;

    var filtered = attendances;
    if (attendanceFilterDate) {
        filtered = attendances.filter(function(a) {
            return a.date === attendanceFilterDate;
        });
    }

    if (!filtered || filtered.length === 0) {
        var dateDisplay = attendanceFilterDate ? formatDate(attendanceFilterDate) : 'Bugun';
        container.innerHTML = '<div class="empty-state"><i class="fas fa-calendar"></i><p>' + dateDisplay + ' kuni davomat ma\'lumotlari mavjud emas</p></div>';
        return;
    }

    container.innerHTML = filtered.map(function(a) {
        var statusClass = getStatusClass(a.attendance);
        var statusLabel = formatStatus(a.attendance);
        var reasonHtml = a.reason ? '<span class="meta"><i class="fas fa-comment"></i> ' + a.reason + '</span>' : '';
        var dateDisplay = a.date ? formatDate(a.date) : '-';

        return '<div class="history-item-slim">' +
            '<div class="left">' +
                '<span class="name">' + dateDisplay + '</span>' +
                reasonHtml +
            '</div>' +
            '<div class="right">' +
                '<span class="status status-badge ' + statusClass + '" style="font-size:0.8rem;padding:4px 14px;">' + statusLabel + '</span>' +
            '</div>' +
        '</div>';
    }).join('');
}

// ============================================================
// KALENDAR FILTER
// ============================================================
function setupAttendanceFilter() {
    var dateInput = document.getElementById('attendanceDateFilter');
    var filterBtn = document.getElementById('filterAttendanceBtn');
    var resetBtn = document.getElementById('resetAttendanceBtn');

    if (filterBtn) {
        filterBtn.addEventListener('click', function() {
            if (dateInput) {
                attendanceFilterDate = dateInput.value;
                renderAttendance(teacherAttendanceData);
            }
        });
    }

    if (resetBtn) {
        resetBtn.addEventListener('click', function() {
            var today = new Date().toISOString().split('T')[0];
            if (dateInput) {
                dateInput.value = today;
                attendanceFilterDate = today;
            }
            renderAttendance(teacherAttendanceData);
        });
    }

    if (dateInput) {
        dateInput.addEventListener('keydown', function(e) {
            if (e.key === 'Enter') {
                attendanceFilterDate = this.value;
                renderAttendance(teacherAttendanceData);
            }
        });
    }
}

// ============================================================
// EVENT LISTENERLAR
// ============================================================
function setupListeners() {
    var logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        var newBtn = logoutBtn.cloneNode(true);
        logoutBtn.parentNode.replaceChild(newBtn, logoutBtn);
        newBtn.addEventListener('click', function() {
            if (confirm('Haqiqatan ham chiqmoqchimisiz?')) Auth.logout();
        });
    }

    var menuToggle = document.getElementById('menuToggle');
    var backBtn = document.getElementById('backButton');
    var sidebar = document.getElementById('sidebar');
    var overlay = document.getElementById('sidebarOverlay');

    if (menuToggle && sidebar) {
        var newToggle = menuToggle.cloneNode(true);
        menuToggle.parentNode.replaceChild(newToggle, menuToggle);
        newToggle.addEventListener('click', function() {
            sidebar.classList.toggle('open');
            if (overlay) overlay.classList.toggle('show');
        });
    }

    if (overlay) {
        var newOverlay = overlay.cloneNode(true);
        overlay.parentNode.replaceChild(newOverlay, overlay);
        newOverlay.addEventListener('click', function() {
            sidebar.classList.remove('open');
            this.classList.remove('show');
        });
    }

    if (backBtn) {
        backBtn.addEventListener('click', function(e) {
            e.preventDefault();
            window.location.href = 'teachers.html';
        });
    }

    setupAttendanceFilter();
}

// ============================================================
// YORDAMCHI FUNKSIYALAR
// ============================================================
function formatMoney(amount) {
    if (!amount && amount !== 0) return '0 so\'m';
    var num = typeof amount === 'string' ? parseFloat(amount) : amount;
    if (isNaN(num)) return '0 so\'m';
    return num.toLocaleString('uz-UZ') + ' so\'m';
}

function formatDate(date) {
    if (!date) return '-';
    var d = new Date(date);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleDateString('uz-UZ', {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    });
}

function calculateAge(birthDate) {
    if (!birthDate) return '-';
    var today = new Date();
    var birth = new Date(birthDate);
    var age = today.getFullYear() - birth.getFullYear();
    var m = today.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) { age--; }
    return age;
}

function getStatusClass(status) {
    var map = {
        'active': 'active', 'inactive': 'inactive', 'blocked': 'blocked',
        'present': 'present', 'absent': 'absent', 'absent_reason': 'absent-reason',
        'paid': 'paid', 'pending': 'pending', 'unpaid': 'unpaid'
    };
    return map[status] || 'inactive';
}

function formatStatus(status) {
    var map = {
        'active': '✅ Faol', 'inactive': '⛔ Faol emas', 'blocked': '🚫 Bloklangan',
        'present': '✅ Keldi', 'absent': '❌ Kelmadi', 'absent_reason': '⚠️ Sababli',
        'paid': '✅ To\'langan', 'pending': '⏳ Kutilmoqda', 'unpaid': '❌ To\'lanmagan'
    };
    return map[status] || status;
}

function showError(msg) {
    console.error('⚠️ Xatolik:', msg);
    var div = document.createElement('div');
    div.style.cssText = 'position:fixed;top:20px;right:20px;z-index:9999;padding:14px 18px;background:#fef2f2;border:1px solid #fecaca;border-radius:10px;color:#dc2626;max-width:400px;box-shadow:0 10px 40px rgba(0,0,0,0.1);display:flex;align-items:center;gap:10px;font-size:0.85rem;';
    div.innerHTML = '<i class="fas fa-exclamation-circle"></i><span>' + msg + '</span><button onclick="this.parentElement.remove()" style="margin-left:auto;background:none;border:none;color:#dc2626;cursor:pointer;font-size:1.1rem;">×</button>';
    document.body.appendChild(div);
    setTimeout(function() { if (div.parentElement) div.remove(); }, 5000);
}

console.log('✅ teacher-profile.js yuklandi (Sana+scroll+qarz tuzatilgan)');
