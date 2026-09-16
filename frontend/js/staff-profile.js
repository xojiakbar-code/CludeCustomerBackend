// ============================================================
// STAFF PROFILE - XODIM PROFILI (TO'LIQ + TO'LOV TARIXI + SVG ICONLAR)
// ============================================================

let staffId = null;

// ⭐ SVG ICONLAR - KICHIK VA CHIROYLI
const SVG_ICONS = {
    phone: `<svg class="icon-svg" viewBox="0 0 24 24"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`,

    salary: `<svg class="icon-svg" viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>`,

    calendar: `<svg class="icon-svg" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,

    clock: `<svg class="icon-svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,

    id: `<svg class="icon-svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,

    monthly: `<svg class="icon-svg icon-monthly" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,

    yearly: `<svg class="icon-svg icon-yearly" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="3" y1="14" x2="21" y2="14"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`,

    daily: `<svg class="icon-svg icon-daily" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,

    workDays: `<svg class="icon-svg" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,

    description: `<svg class="icon-svg" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>`,

    paymentHistory: `<svg class="icon-svg" viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>`,

    warning: `<svg class="icon-svg icon-warning" viewBox="0 0 24 24"><path d="M12 9v4"/><path d="M12 17h.01"/><circle cx="12" cy="12" r="10"/></svg>`,

    check: `<svg class="icon-svg icon-success" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg>`,

    user: `<svg class="icon-svg" viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`,

    arrowLeft: `<svg class="icon-svg" viewBox="0 0 24 24"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`,

    edit: `<svg class="icon-svg" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,

    trash: `<svg class="icon-svg" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,

    note: `<svg class="icon-svg" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,

    moneyWave: `<svg class="icon-svg" viewBox="0 0 24 24"><path d="M2 17v3a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-3"/><path d="M2 7v3a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7"/><path d="M12 12v3"/><path d="M6 12v3"/><path d="M18 12v3"/></svg>`
};

// ⭐ PULNI FORMATLASH
function formatMoney(amount) {
    if (!amount && amount !== 0) return '0 so\'m';
    const num = typeof amount === 'string' ? parseFloat(amount) : amount;
    if (isNaN(num)) return '0 so\'m';
    return num.toLocaleString('uz-UZ') + ' so\'m';
}

// ⭐ SANANI FORMATLASH
function formatDate(date) {
    if (!date) return '-';
    const d = new Date(date);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleDateString('uz-UZ', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

// ⭐ LAVOZIM LABELLARI
const positionLabels = {
    'tozalovchi': 'Tozalovchi',
    'tamirlovchi': 'Tamirlovchi',
    'haydovchi': 'Haydovchi',
    'oshpaz': 'Oshpaz',
    'farrosh': 'Farrosh',
    'qorovul': 'Qorovul',
    'ofitsiant': 'Ofitsiant',
    'administrator': 'Administrator',
    'buxgalter': 'Buxgalter',
    'kotib': 'Kotib',
    'menejer': 'Menejer',
    'xodim': 'Xodim',
    'mutaxassis': 'Mutaxassis',
    'yordamchi': 'Yordamchi'
};

// ============================================================
// PROFILNI RENDER QILISH
// ============================================================
function renderProfile(staff) {
    const container = document.getElementById('profileCard');
    document.getElementById('profileName').textContent = staff.fullName || 'Xodim';

    const salary = staff.salary || 0;
    const yearly = salary * 12;
    const daily = Math.round(salary / 30);

    const now = new Date();
    const monthNames = ['Yanvar', 'Fevral', 'Mart', 'April', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
    const currentMonth = monthNames[now.getMonth()];
    const paidAmount = staff.paidAmount || 0;
    const remaining = salary - paidAmount;

    // ⭐ TO'LOV TARIXI
    const paymentHistory = staff.paymentHistory || [];

    // ⭐ STATUS BADGE
    const statusMap = {
        'active': { class: 'status-active', label: 'Faol' },
        'inactive': { class: 'status-inactive', label: 'Faol emas' },
        'frozen': { class: 'status-frozen', label: 'Muzlatilgan' }
    };
    const statusInfo = statusMap[staff.status] || statusMap.inactive;

    // ⭐ JINS BADGE
    let genderHtml = '';
    if (staff.gender) {
        const genderMap = {
            'erkak': { class: 'gender-male', label: 'Erkak' },
            'ayol': { class: 'gender-female', label: 'Ayol' }
        };
        const genderInfo = genderMap[staff.gender.toLowerCase()] || null;
        if (genderInfo) {
            genderHtml = `<span class="badge-item ${genderInfo.class}">${SVG_ICONS.user} ${genderInfo.label}</span>`;
        } else {
            genderHtml = `<span class="badge-item" style="background:var(--bg-hover);">${staff.gender}</span>`;
        }
    }

    // ⭐ TUG'ILGAN SANA
    const birthDateDisplay = staff.birthDate ? formatDate(staff.birthDate) : '-';

    // ⭐ ISH KUNLARI
    let workDaysHtml = '';
    if (staff.workDays && Array.isArray(staff.workDays) && staff.workDays.length > 0) {
        const days = staff.workDays.map(day => `
            <div class="work-day-item">
                <span class="day-name">${day.day || '-'}</span>
                <span>
                    <span class="day-time">${day.startTime || '-'} — ${day.endTime || '-'}</span>
                    ${day.subject ? `<span class="day-subject">| ${day.subject}</span>` : ''}
                </span>
            </div>
        `).join('');
        workDaysHtml = `
            <div class="work-days-section">
                <div class="section-title">
                    ${SVG_ICONS.workDays}
                    Ish kunlari
                </div>
                ${days}
            </div>
        `;
    } else {
        workDaysHtml = `
            <div class="work-days-section">
                <div class="section-title">
                    ${SVG_ICONS.workDays}
                    Ish kunlari
                </div>
                <div class="work-day-item">
                    <span class="day-name" style="color:var(--text-muted);">Ish kunlari belgilanmagan</span>
                </div>
            </div>
        `;
    }

    // ⭐ TAVSIF
    let descriptionHtml = '';
    if (staff.description && staff.description.trim() !== '' && staff.description !== 'null' && staff.description !== 'undefined') {
        descriptionHtml = `
            <div class="description-section">
                <div class="section-title">
                    ${SVG_ICONS.description}
                    Qisqacha tavsif
                </div>
                <div class="desc-text" style="text-align: left; word-wrap: break-word; white-space: pre-wrap; line-height: 1.8;">${staff.description}</div>
            </div>
        `;
    } else {
        descriptionHtml = `
            <div class="description-section">
                <div class="section-title">
                    ${SVG_ICONS.description}
                    Qisqacha tavsif
                </div>
                <div class="desc-text empty" style="text-align: left;">Tavsif kiritilmagan</div>
            </div>
        `;
    }

    // ⭐ TO'LOV OGOHLANTIRISHI
    let paymentWarningHtml = '';
    if (remaining > 0 && staff.status === 'active') {
        paymentWarningHtml = `
            <div class="payment-warning">
                <div class="warning-title">
                    ${SVG_ICONS.warning} To'lov ogohlantirishi
                </div>
                <div class="warning-text">
                    <strong>${staff.fullName}</strong> (${positionLabels[staff.position] || staff.position}) uchun 
                    <strong>${currentMonth}</strong> oyida <strong>${formatMoney(remaining)}</strong> to'lanishi kerak!
                    (Jami: ${formatMoney(salary)}, To'langan: ${formatMoney(paidAmount)})
                </div>
            </div>
        `;
    } else if (staff.status === 'active' && remaining <= 0) {
        paymentWarningHtml = `
            <div class="payment-warning" style="background:#e8f5e9; border-left-color:#34c759;">
                <div class="warning-title" style="color:#34c759;">
                    ${SVG_ICONS.check} Barcha to'lovlar to'liq amalga oshirilgan
                </div>
            </div>
        `;
    }

    // ⭐ TO'LOV TARIXI
    let paymentHistoryHtml = '';
    const totalPaid = paymentHistory.reduce((sum, p) => sum + (p.amount || 0), 0);
    
    if (paymentHistory && paymentHistory.length > 0) {
        const historyItems = paymentHistory.map(p => {
            const statusClass = p.status === 'success' || p.status === 'paid' ? 'success' : 
                               p.status === 'pending' ? 'pending' : 'failed';
            const statusLabel = p.status === 'success' || p.status === 'paid' ? 'To\'langan' :
                               p.status === 'pending' ? 'Kutilmoqda' : 'Bekor qilingan';
            
            return `
                <div class="payment-history-item">
                    <div class="payment-left">
                        <span class="payment-amount">${formatMoney(p.amount || 0)}</span>
                        <span class="payment-date">
                            ${SVG_ICONS.calendar} ${formatDate(p.paymentDate || p.createdAt)}
                            ${p.note ? `| ${SVG_ICONS.note} ${p.note}` : ''}
                        </span>
                    </div>
                    <span class="payment-status ${statusClass}">${statusLabel}</span>
                </div>
            `;
        }).join('');

        paymentHistoryHtml = `
            <div class="payment-history-section">
                <div class="section-title">
                    <span>
                        ${SVG_ICONS.paymentHistory}
                        To'lov tarixi
                    </span>
                    <span class="total-paid">Jami: ${formatMoney(totalPaid)}</span>
                </div>
                <div class="payment-history-list">
                    ${historyItems}
                </div>
            </div>
        `;
    } else {
        paymentHistoryHtml = `
            <div class="payment-history-section">
                <div class="section-title">
                    <span>
                        ${SVG_ICONS.paymentHistory}
                        To'lov tarixi
                    </span>
                    <span class="total-paid">Jami: 0 so'm</span>
                </div>
                <div class="payment-history-empty">
                    ${SVG_ICONS.moneyWave}
                    <p>To'lov tarixi mavjud emas</p>
                </div>
            </div>
        `;
    }

    container.innerHTML = `
        <!-- PROFILE HEADER -->
        <div class="profile-header">
            <div class="profile-avatar">${(staff.fullName || 'A').charAt(0).toUpperCase()}</div>
            <div class="profile-info">
                <h2>${staff.fullName || '-'}</h2>
                <div class="position-text">${positionLabels[staff.position] || staff.position || '-'}</div>
                <div class="profile-badges">
                    <span class="badge-item ${statusInfo.class}">${statusInfo.label}</span>
                    ${genderHtml}
                    ${staff._id ? `<span class="badge-item" style="background:var(--bg-hover); color:var(--text-muted); font-size:0.6rem;">${SVG_ICONS.id} ${staff._id.slice(-6)}</span>` : ''}
                </div>
            </div>
            <div class="profile-actions">
                <a href="staff.html" class="btn-action btn-back">
                    ${SVG_ICONS.arrowLeft} Orqaga
                </a>
                <a href="staff-add.html?id=${staff._id}" class="btn-action btn-edit">
                    ${SVG_ICONS.edit} Tahrirlash
                </a>
                <button class="btn-action btn-delete" onclick="deleteStaff('${staff._id}')">
                    ${SVG_ICONS.trash} O'chirish
                </button>
            </div>
        </div>

        <!-- DETAILS GRID -->
        <div class="details-grid">
            <div class="detail-item">
                <div class="detail-label">
                    ${SVG_ICONS.phone}
                    Telefon
                </div>
                <div class="detail-value">${staff.phone || '-'}</div>
            </div>
            <div class="detail-item">
                <div class="detail-label">
                    ${SVG_ICONS.salary}
                    Oylik maosh
                </div>
                <div class="detail-value" style="color: var(--color-success);">${formatMoney(salary)}</div>
            </div>
            <div class="detail-item">
                <div class="detail-label">
                    ${SVG_ICONS.calendar}
                    Tug'ilgan sana
                </div>
                <div class="detail-value">${birthDateDisplay}</div>
            </div>
            <div class="detail-item">
                <div class="detail-label">
                    ${SVG_ICONS.clock}
                    Qo'shilgan sana
                </div>
                <div class="detail-value">${formatDate(staff.createdAt)}</div>
            </div>
            <div class="detail-item" style="grid-column: 1 / -1;">
                <div class="detail-label">
                    ${SVG_ICONS.id}
                    ID
                </div>
                <div class="detail-value id-value">${staff._id || '-'}</div>
            </div>
        </div>

        <!-- SALARY BREAKDOWN -->
        <div class="salary-breakdown">
            <div class="section-title">
                ${SVG_ICONS.salary}
                Maosh tafsilotlari
            </div>
            <div class="salary-row">
                <span class="row-label">${SVG_ICONS.monthly} Oylik</span>
                <span class="row-value monthly">${formatMoney(salary)}</span>
            </div>
            <div class="salary-row">
                <span class="row-label">${SVG_ICONS.yearly} Yillik</span>
                <span class="row-value yearly">${formatMoney(yearly)}</span>
            </div>
            <div class="salary-row">
                <span class="row-label">${SVG_ICONS.daily} Kunlik (30 kun)</span>
                <span class="row-value daily">${formatMoney(daily)}</span>
            </div>
        </div>

        <!-- WORK DAYS -->
        ${workDaysHtml}

        <!-- DESCRIPTION -->
        ${descriptionHtml}

        <!-- PAYMENT WARNING -->
        ${paymentWarningHtml}

        <!-- ⭐ TO'LOV TARIXI -->
        ${paymentHistoryHtml}
    `;
}

// ============================================================
// XODIM MA'LUMOTLARINI YUKLASH
// ============================================================
async function loadStaffProfile(id) {
    try {
        const token = localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
        const response = await fetch(window.__API_BASE_URL__ + '/api/staff/' + id, {
            headers: {
                'Authorization': 'Bearer ' + token,
                'Content-Type': 'application/json'
            }
        });

        const data = await response.json();

        console.log('📦 API dan kelgan ma\'lumotlar:', data);

        if (data.success && data.data) {
            renderProfile(data.data);
        } else {
            showError(data.message || 'Xodim topilmadi!');
            setTimeout(() => window.location.href = 'staff.html', 2000);
        }
    } catch (error) {
        console.error('❌ Staff profil yuklash xatosi:', error);
        showError('Server xatosi!');
        document.getElementById('profileCard').innerHTML = `
            <div class="empty-state">
                <div class="loading-spinner"></div>
                <p>Xodim ma'lumotlari yuklanmadi</p>
                <button class="btn-secondary" style="width: auto; margin-top: 12px; padding: 8px 20px;" onclick="location.reload()">
                    <i class="fas fa-sync-alt"></i> Qayta yuklash
                </button>
            </div>
        `;
    }
}

// ============================================================
// XODIMNI O'CHIRISH
// ============================================================
async function deleteStaff(id) {
    if (!confirm('Haqiqatan ham bu xodimni o\'chirmoqchimisiz?')) return;

    try {
        const token = localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
        const response = await fetch(window.__API_BASE_URL__ + '/api/staff/' + id, {
            method: 'DELETE',
            headers: {
                'Authorization': 'Bearer ' + token
            }
        });

        const result = await response.json();

        if (result.success) {
            showSuccess('Xodim o\'chirildi!');
            setTimeout(() => window.location.href = 'staff.html', 1000);
        } else {
            showError(result.message || 'Xatolik yuz berdi!');
        }
    } catch (error) {
        console.error('❌ O\'chirish xatosi:', error);
        showError('Server xatosi! Qayta urinib ko\'ring.');
    }
}

// ============================================================
// XABAR FUNKSIYALARI
// ============================================================
function showError(msg) {
    const div = document.createElement('div');
    div.style.cssText = `
        position: fixed; top: 20px; right: 20px; z-index: 99999;
        padding: 14px 18px; background: #fef2f2;
        border: 1px solid #fecaca; border-radius: 10px;
        color: #dc2626; max-width: 400px;
        box-shadow: 0 10px 40px rgba(0,0,0,0.1);
        display: flex; align-items: center; gap: 10px;
        font-size: 0.85rem;
    `;
    div.innerHTML = `
        <i class="fas fa-exclamation-circle"></i>
        <span>${msg}</span>
        <button onclick="this.parentElement.remove()" style="margin-left: auto; background: none; border: none; color: #dc2626; cursor: pointer; font-size: 1.1rem;">×</button>
    `;
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 5000);
}

function showSuccess(msg) {
    const div = document.createElement('div');
    div.style.cssText = `
        position: fixed; top: 20px; right: 20px; z-index: 99999;
        padding: 14px 18px; background: #ecfdf5;
        border: 1px solid #a7f3d0; border-radius: 10px;
        color: #065f46; max-width: 400px;
        box-shadow: 0 10px 40px rgba(0,0,0,0.1);
        display: flex; align-items: center; gap: 10px;
        font-size: 0.85rem;
    `;
    div.innerHTML = `
        <i class="fas fa-check-circle"></i>
        <span>${msg}</span>
        <button onclick="this.parentElement.remove()" style="margin-left: auto; background: none; border: none; color: #065f46; cursor: pointer; font-size: 1.1rem;">×</button>
    `;
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 3000);
}

// ============================================================
// SAHIFA YUKLANGANDA
// ============================================================
document.addEventListener('DOMContentLoaded', function() {
    const token = localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
    if (!token) {
        window.location.href = 'index.html';
        return;
    }

    const user = Auth.getUser();
    if (user) {
        document.getElementById('userName').textContent = user.fullName || 'Admin';
        document.getElementById('userInitial').textContent = Auth.getUserInitial();
    }

    // ⭐ THEME TOGGLE
    const themeBtn = document.getElementById('themeToggleBtn');
    if (themeBtn) {
        themeBtn.addEventListener('click', function() {
            const html = document.documentElement;
            const newTheme = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
            html.setAttribute('data-theme', newTheme);
            localStorage.setItem('theme', newTheme);
        });
    }

    // ⭐ HAMBURGER MENU
    const menuToggle = document.getElementById('menuToggle');
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');

    if (menuToggle && sidebar) {
        menuToggle.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            sidebar.classList.toggle('open');
            if (overlay) overlay.classList.toggle('show');
        });
    }

    if (overlay) {
        overlay.addEventListener('click', function() {
            sidebar.classList.remove('open');
            overlay.classList.remove('show');
        });
    }

    document.addEventListener('click', function(e) {
        if (window.innerWidth <= 768) {
            const isSidebar = sidebar.contains(e.target);
            const isToggle = menuToggle.contains(e.target);
            if (!isSidebar && !isToggle && sidebar.classList.contains('open')) {
                sidebar.classList.remove('open');
                if (overlay) overlay.classList.remove('show');
            }
        }
    });

    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && sidebar.classList.contains('open')) {
            sidebar.classList.remove('open');
            if (overlay) overlay.classList.remove('show');
        }
    });

    window.addEventListener('resize', function() {
        if (window.innerWidth > 768 && sidebar.classList.contains('open')) {
            sidebar.classList.remove('open');
            if (overlay) overlay.classList.remove('show');
        }
        updateDivider();
    });

    if (window.innerWidth <= 768) {
        sidebar.classList.remove('open');
        if (overlay) overlay.classList.remove('show');
    }

    // ⭐ ID ni olish
    const params = new URLSearchParams(window.location.search);
    staffId = params.get('id');

    if (!staffId) {
        showError('Xodim ID topilmadi!');
        setTimeout(() => window.location.href = 'staff.html', 2000);
        return;
    }

    loadStaffProfile(staffId);
});

// ⭐ HEADER DIVIDER - SIDEBAR BILAN TEKIS
function updateDivider() {
    const brand = document.querySelector('.sidebar-brand');
    const divider = document.getElementById('headerDivider');
    if (brand && divider) {
        const rect = brand.getBoundingClientRect();
        divider.style.top = rect.bottom + 'px';
    }
}

console.log('✅ staff-profile.js yuklandi');
