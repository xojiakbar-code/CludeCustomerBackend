// ============================================================
// STAFF - XODIMLAR (TO'LIQ TUZATILGAN + THEME)
// ============================================================

let staffData = [];
let currentFilter = { search: '', position: 'all', status: 'all' };

// ============================================================
// ⭐ THEME FUNKSIYASI
// ============================================================
function toggleTheme() {
    const html = document.documentElement;
    const current = html.getAttribute('data-theme');
    const newTheme = current === 'dark' ? 'light' : 'dark';
    
    // ⭐ HTML ga qo'llash
    html.setAttribute('data-theme', newTheme);
    localStorage.setItem('theme', newTheme);
    
    // ⭐ Headerdagi iconni yangilash
    const headerBtn = document.getElementById('themeToggleBtn');
    if (headerBtn) {
        const moon = headerBtn.querySelector('.moon-icon');
        const sun = headerBtn.querySelector('.sun-icon');
        if (newTheme === 'dark') {
            if (moon) moon.style.display = 'none';
            if (sun) sun.style.display = 'block';
        } else {
            if (moon) moon.style.display = 'block';
            if (sun) sun.style.display = 'none';
        }
    }
    
    // ⭐ Floating iconni yangilash
    const floatingBtn = document.getElementById('themeToggle');
    if (floatingBtn) {
        const moon = floatingBtn.querySelector('.moon');
        const sun = floatingBtn.querySelector('.sun');
        if (newTheme === 'dark') {
            if (moon) moon.style.display = 'none';
            if (sun) sun.style.display = 'block';
        } else {
            if (moon) moon.style.display = 'block';
            if (sun) sun.style.display = 'none';
        }
    }
    
    console.log('🌓 Theme changed to:', newTheme);
}

// ⭐ Theme ni yuklash
function loadTheme() {
    const savedTheme = localStorage.getItem('theme') || 'light';
    const html = document.documentElement;
    html.setAttribute('data-theme', savedTheme);
    
    // Iconlarni yangilash
    const headerBtn = document.getElementById('themeToggleBtn');
    if (headerBtn) {
        const moon = headerBtn.querySelector('.moon-icon');
        const sun = headerBtn.querySelector('.sun-icon');
        if (savedTheme === 'dark') {
            if (moon) moon.style.display = 'none';
            if (sun) sun.style.display = 'block';
        } else {
            if (moon) moon.style.display = 'block';
            if (sun) sun.style.display = 'none';
        }
    }
    
    const floatingBtn = document.getElementById('themeToggle');
    if (floatingBtn) {
        const moon = floatingBtn.querySelector('.moon');
        const sun = floatingBtn.querySelector('.sun');
        if (savedTheme === 'dark') {
            if (moon) moon.style.display = 'none';
            if (sun) sun.style.display = 'block';
        } else {
            if (moon) moon.style.display = 'block';
            if (sun) sun.style.display = 'none';
        }
    }
}

// ============================================================
// PULNI FORMATLASH
// ============================================================
function formatMoney(amount) {
    if (!amount && amount !== 0) return '0 so\'m';
    const num = typeof amount === 'string' ? parseFloat(amount) : amount;
    if (isNaN(num)) return '0 so\'m';
    return num.toLocaleString('uz-UZ') + ' so\'m';
}

// ============================================================
// STAFF MA'LUMOTLARINI YUKLASH
// ============================================================
async function loadStaff() {
    try {
        const token = localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
        if (!token) {
            console.warn('⚠️ Token topilmadi');
            return;
        }

        console.log('📡 Staff so\'rovi yuborilmoqda...');

        const response = await fetch(window.__API_BASE_URL__ + '/api/staff', {
            headers: {
                'Authorization': 'Bearer ' + token,
                'Content-Type': 'application/json'
            }
        });

        console.log('📥 Staff javob status:', response.status);

        if (!response.ok) {
            if (response.status === 401 || response.status === 403) {
                Auth.logout();
                return;
            }
            throw new Error('Server xatosi: ' + response.status);
        }

        const data = await response.json();
        console.log('📦 Staff ma\'lumotlar:', data);

        if (data.success) {
            staffData = data.data || [];
            renderStaff(staffData);
            updateStats(staffData);
        } else {
            showError(data.message || 'Ma\'lumotlar yuklanmadi');
            staffData = [];
            renderStaff([]);
            updateStats([]);
        }
    } catch (error) {
        console.error('❌ Staff yuklash xatosi:', error);
        showError('Server bilan bog\'lanib bo\'lmadi. Iltimos, qayta urinib ko\'ring.');
        staffData = [];
        renderStaff([]);
        updateStats([]);
    }
}

// ============================================================
// STATISTIKANI YANGILASH
// ============================================================
function updateStats(staff) {
    const total = staff.length;
    const active = staff.filter(s => s.status === 'active').length;
    const inactive = staff.filter(s => s.status === 'inactive').length;
    const frozen = staff.filter(s => s.status === 'frozen').length;

    document.getElementById('totalStaff').textContent = total;
    document.getElementById('activeStaff').textContent = active;
    document.getElementById('inactiveStaff').textContent = inactive;
    document.getElementById('frozenStaff').textContent = frozen;

    checkSalaryWarnings(staff);
}

// ============================================================
// TO'LOV OGOHLANTIRISHI
// ============================================================
function checkSalaryWarnings(staff) {
    const warningEl = document.getElementById('salaryWarning');
    const warningText = document.getElementById('salaryWarningText');

    const now = new Date();
    const currentMonth = now.getMonth();
    const monthNames = ['Yanvar', 'Fevral', 'Mart', 'April', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
    const monthName = monthNames[currentMonth];

    let warnings = [];

    staff.forEach(s => {
        if (s.status !== 'active') return;
        const salary = s.salary || 0;
        const paidAmount = s.paidAmount || 0;
        const remaining = salary - paidAmount;

        if (remaining > 0) {
            warnings.push({
                name: s.fullName,
                position: s.position,
                salary: salary,
                paid: paidAmount,
                remaining: remaining,
                month: monthName
            });
        }
    });

    if (warnings.length > 0) {
        warningEl.classList.add('show');
        let html = '<i class="fas fa-exclamation-triangle"></i> ';
        html += warnings.map(w => 
            `<strong>${w.name}</strong> (${positionLabels[w.position] || w.position}): ` +
            `${formatMoney(w.salary)} dan ${formatMoney(w.paid)} to'langan, ` +
            `<span style="color: #d32f2f;">${formatMoney(w.remaining)} qoldi</span> ` +
            `(${w.month})`
        ).join('<br>');
        warningText.innerHTML = html;
    } else {
        warningEl.classList.remove('show');
    }
}

// ============================================================
// LAVOZIM LABELLARI
// ============================================================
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
// STAFF RO'YXATINI RENDER QILISH
// ============================================================
function renderStaff(staff) {
    const tbody = document.getElementById('staffTableBody');

    if (!staff || staff.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="7">
                    <div class="empty-state-wrapper">
                        <svg class="empty-icon" viewBox="0 0 24 24">
                            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                            <circle cx="9" cy="7" r="4"/>
                            <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                            <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                        </svg>
                        <div class="empty-title">Xodimlar topilmadi</div>
                        <div class="empty-sub">Yangi xodim qo'shish uchun "Yangi xodim" tugmasini bosing</div>
                    </div>
                </td>
            </tr>
        `;
        return;
    }

    tbody.innerHTML = staff.map((s, index) => {
        const statusClass = s.status === 'active' ? 'active' : s.status === 'frozen' ? 'frozen' : 'inactive';
        const statusLabel = s.status === 'active' ? '✅ Faol' : s.status === 'frozen' ? '❄️ Muzlatilgan' : '⛔ Faol emas';

        return `
            <tr>
                <td>${index + 1}</td>
                <td><strong>${s.fullName || '-'}</strong></td>
                <td>${positionLabels[s.position] || s.position || '-'}</td>
                <td>${s.phone || '-'}</td>
                <td>${formatMoney(s.salary || 0)}</td>
                <td><span class="status-badge ${statusClass}">${statusLabel}</span></td>
                <td>
                    <div class="actions-cell">
                        <a href="staff-profile.html?id=${s._id}" class="btn-icon view" title="Ko'rish">
                            <svg viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                            <span>Ko'rish</span>
                        </a>
                        <a href="staff-add.html?id=${s._id}" class="btn-icon edit" title="Tahrirlash">
                            <svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                            <span>Tahrirlash</span>
                        </a>
                        <button class="btn-icon delete" onclick="deleteStaff('${s._id}')" title="O'chirish">
                            <svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                            <span>O'chirish</span>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

// ============================================================
// QIDIRUV (ID BO'YICHA HAM)
// ============================================================
function filterAndRenderStaff() {
    let filtered = staffData;

    if (currentFilter.search) {
        const searchLower = currentFilter.search.toLowerCase();
        filtered = filtered.filter(s =>
            s.fullName?.toLowerCase().includes(searchLower) ||
            s.position?.toLowerCase().includes(searchLower) ||
            s.phone?.includes(searchLower) ||
            (s._id && s._id.toString().toLowerCase().includes(searchLower))
        );
    }

    if (currentFilter.position !== 'all') {
        filtered = filtered.filter(s => s.position === currentFilter.position);
    }

    if (currentFilter.status !== 'all') {
        filtered = filtered.filter(s => s.status === currentFilter.status);
    }

    renderStaff(filtered);
    updateStats(filtered);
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
            await loadStaff();
        } else {
            showError(result.message || 'Xatolik yuz berdi!');
        }
    } catch (error) {
        console.error('❌ O\'chirish xatosi:', error);
        showError('Server xatosi! Qayta urinib ko\'ring.');
    }
}

// ============================================================
// EKSPORT - FAQAT EXCEL (CSV)
// ============================================================
function exportToExcel() {
    if (!staffData || staffData.length === 0) {
        showError('Eksport qilish uchun xodimlar mavjud emas!');
        return;
    }

    const headers = ['#', 'ID', 'F.I.SH', 'Lavozimi', 'Telefon', 'Oylik maosh', 'Holati', 'Tug\'ilgan sana', 'Jinsi', 'Tavsif'];

    const rows = staffData.map((s, i) => [
        i + 1,
        s._id || '',
        s.fullName || '',
        s.position || '',
        s.phone || '',
        s.salary || 0,
        s.status === 'active' ? 'Faol' : s.status === 'frozen' ? 'Muzlatilgan' : 'Faol emas',
        s.birthDate || '',
        s.gender || '',
        s.description || ''
    ]);

    let csv = headers.join(',') + '\n';
    rows.forEach(row => {
        csv += row.join(',') + '\n';
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'xodimlar_' + new Date().toISOString().split('T')[0] + '.csv';
    link.click();
    URL.revokeObjectURL(link.href);

    showSuccess('Excel fayl yuklandi!');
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

    // ⭐ THEME YUKLASH
    loadTheme();

    // ⭐ THEME TOGGLE - HEADERDAGI TUGMA
    const themeBtn = document.getElementById('themeToggleBtn');
    if (themeBtn) {
        // Eski eventlarni tozalash
        const newBtn = themeBtn.cloneNode(true);
        themeBtn.parentNode.replaceChild(newBtn, themeBtn);
        
        newBtn.addEventListener('click', function(e) {
            e.preventDefault();
            toggleTheme();
        });
    }

    // ⭐ FLOATING THEME TOGGLE
    const floatingBtn = document.getElementById('themeToggle');
    if (floatingBtn) {
        const newBtn = floatingBtn.cloneNode(true);
        floatingBtn.parentNode.replaceChild(newBtn, floatingBtn);
        
        newBtn.addEventListener('click', function(e) {
            e.preventDefault();
            toggleTheme();
        });
    }

    // Event listenerlar
    document.getElementById('searchInput').addEventListener('input', function() {
        currentFilter.search = this.value.toLowerCase();
        filterAndRenderStaff();
    });

    document.getElementById('positionFilter').addEventListener('change', function() {
        currentFilter.position = this.value;
        filterAndRenderStaff();
    });

    document.getElementById('statusFilter').addEventListener('change', function() {
        currentFilter.status = this.value;
        filterAndRenderStaff();
    });

    document.getElementById('exportBtn').addEventListener('click', exportToExcel);

    document.getElementById('logoutBtn').addEventListener('click', function() {
        if (confirm('Haqiqatan ham chiqmoqchimisiz?')) {
            Auth.logout();
        }
    });

    document.addEventListener('keydown', function(e) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
            e.preventDefault();
            document.getElementById('searchInput').focus();
        }
    });

    loadStaff();
});

console.log('✅ staff.js yuklandi');
