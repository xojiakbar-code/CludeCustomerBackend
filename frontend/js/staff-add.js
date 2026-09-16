// ============================================================
// STAFF ADD - YANGI XODIM (TO'LIQ TUZATILGAN)
// ============================================================

let editingId = null;

// ⭐ PULNI FORMATLASH
function formatMoney(amount) {
    if (!amount && amount !== 0) return '0 so\'m';
    const num = typeof amount === 'string' ? parseFloat(amount) : amount;
    if (isNaN(num)) return '0 so\'m';
    return num.toLocaleString('uz-UZ') + ' so\'m';
}

// ⭐ MAOSH HISOBLASH
function calculateSalary() {
    const salaryInput = document.getElementById('salary');
    const salary = parseInt(salaryInput.value) || 0;

    const yearly = salary * 12;
    const daily = Math.round(salary / 30);

    document.getElementById('monthlyDisplay').textContent = formatMoney(salary);
    document.getElementById('yearlyDisplay').textContent = formatMoney(yearly);
    document.getElementById('dailyDisplay').textContent = formatMoney(daily);
}

// ⭐ ISH KUNLARINI YIG'ISH
function collectWorkDays() {
    const days = [];
    const dayGroups = document.querySelectorAll('.work-day-group');

    dayGroups.forEach(group => {
        const checkbox = group.querySelector('.day-check');
        if (checkbox && checkbox.checked) {
            const dayName = group.dataset.day || 'monday';
            const dayLabels = {
                'monday': 'Dushanba',
                'tuesday': 'Seshanba',
                'wednesday': 'Chorshanba',
                'thursday': 'Payshanba',
                'friday': 'Juma',
                'saturday': 'Shanba',
                'sunday': 'Yakshanba'
            };

            const slots = group.querySelectorAll('.work-slot-item');
            slots.forEach(slot => {
                const startInput = slot.querySelector('.slot-start');
                const endInput = slot.querySelector('.slot-end');
                const subjectInput = slot.querySelector('.slot-subject-input');

                const startTime = startInput ? startInput.value : '09:00';
                const endTime = endInput ? endInput.value : '18:00';
                const subject = subjectInput ? subjectInput.value.trim() : '';

                if (startTime && endTime) {
                    days.push({
                        day: dayLabels[dayName] || dayName,
                        startTime: startTime,
                        endTime: endTime,
                        subject: subject || ''
                    });
                }
            });
        }
    });

    return days;
}

// ⭐ LAVOZIM QIYMATINI OLISH
function getPositionValue() {
    const select = document.getElementById('position');
    const otherInput = document.getElementById('positionOther');

    if (select.value === 'other' && otherInput.value.trim() !== '') {
        return otherInput.value.trim();
    }
    return select.value;
}

// ⭐ LOADING HOLATI
function setLoading(isLoading) {
    const submitBtn = document.getElementById('submitBtn');
    if (isLoading) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="spinner"></span> Saqlanmoqda...';
        submitBtn.classList.add('btn-loading');
    } else {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fas fa-save"></i> ' + (editingId ? 'Yangilash' : 'Saqlash');
        submitBtn.classList.remove('btn-loading');
    }
}

// ⭐ XABAR FUNKSIYALARI
function showError(msg) {
    const div = document.getElementById('formMessage');
    div.textContent = msg;
    div.className = 'form-message error';
    div.style.display = 'block';
    setTimeout(() => { div.style.display = 'none'; }, 5000);
}

function showSuccess(msg) {
    const div = document.getElementById('formMessage');
    div.textContent = msg;
    div.className = 'form-message success';
    div.style.display = 'block';
    setTimeout(() => { div.style.display = 'none'; }, 3000);
}

// ⭐ XODIMNI SAQLASH
async function saveStaff() {
    const fullName = document.getElementById('fullName').value.trim();
    const position = getPositionValue();
    const gender = document.querySelector('input[name="gender"]:checked')?.value || 'erkak';
    const phone = document.getElementById('phone').value.trim();
    const birthDate = document.getElementById('birthDate').value;
    const salary = parseInt(document.getElementById('salary').value) || 0;
    const description = document.getElementById('description').value.trim();
    const status = document.getElementById('status').value;
    const workDays = collectWorkDays();

    // Validatsiya
    if (!fullName) {
        showError('F.I.SH majburiy!');
        document.getElementById('fullName').focus();
        return;
    }

    if (!position) {
        showError('Lavozim tanlang yoki yozing!');
        document.getElementById('position').focus();
        return;
    }

    if (!salary || salary <= 0) {
        showError('Maosh 0 dan katta bo\'lishi kerak!');
        document.getElementById('salary').focus();
        return;
    }

    if (workDays.length === 0) {
        showError('Kamida 1 kun ish kunini belgilang!');
        return;
    }

    setLoading(true);

    try {
        const token = localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
        const data = {
            fullName,
            position,
            gender,
            phone,
            birthDate,
            salary,
            description,
            status,
            workDays
        };

        let url = window.__API_BASE_URL__ + '/api/staff';
        let method = 'POST';

        if (editingId) {
            url += '/' + editingId;
            method = 'PUT';
        }

        const response = await fetch(url, {
            method: method,
            headers: {
                'Authorization': 'Bearer ' + token,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(data)
        });

        const result = await response.json();
        setLoading(false);

        if (result.success) {
            showSuccess(editingId ? 'Xodim yangilandi!' : 'Xodim qo\'shildi!');
            setTimeout(() => {
                window.location.href = 'staff.html';
            }, 1500);
        } else {
            showError(result.message || 'Xatolik yuz berdi!');
        }
    } catch (error) {
        console.error('❌ Saqlash xatosi:', error);
        setLoading(false);
        showError('Server xatosi! Qayta urinib ko\'ring.');
    }
}

// ⭐ XODIM MA'LUMOTLARINI YUKLASH (TAHRIRLASH UCHUN)
async function loadStaffData(id) {
    try {
        const token = localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
        const response = await fetch(window.__API_BASE_URL__ + '/api/staff/' + id, {
            headers: { 'Authorization': 'Bearer ' + token }
        });

        const data = await response.json();

        if (data.success && data.data) {
            const staff = data.data;
            
            // F.I.SH
            document.getElementById('fullName').value = staff.fullName || '';

            // Lavozim
            const select = document.getElementById('position');
            const otherInput = document.getElementById('positionOther');
            const position = staff.position || '';
            const selectOptions = Array.from(select.options).map(o => o.value);

            if (selectOptions.includes(position)) {
                select.value = position;
            } else if (position) {
                select.value = 'other';
                document.getElementById('positionOtherInput').classList.add('show');
                otherInput.value = position;
            }

            // Jinsiyat
            if (staff.gender) {
                document.querySelectorAll('input[name="gender"]').forEach(inp => {
                    inp.checked = inp.value === staff.gender;
                    inp.closest('.gender-option').classList.toggle('active', inp.value === staff.gender);
                });
            }

            // Telefon
            document.getElementById('phone').value = staff.phone || '';

            // Tug'ilgan sana
            document.getElementById('birthDate').value = staff.birthDate || '';

            // Maosh
            document.getElementById('salary').value = staff.salary || '';

            // Tavsif
            document.getElementById('description').value = staff.description || '';

            // Holati
            document.getElementById('status').value = staff.status || 'active';

            // Ish kunlari
            if (staff.workDays && Array.isArray(staff.workDays)) {
                const dayMap = {
                    'Dushanba': 'monday',
                    'Seshanba': 'tuesday',
                    'Chorshanba': 'wednesday',
                    'Payshanba': 'thursday',
                    'Juma': 'friday',
                    'Shanba': 'saturday',
                    'Yakshanba': 'sunday'
                };

                const daysWithSlots = {};
                staff.workDays.forEach(day => {
                    const key = dayMap[day.day];
                    if (!daysWithSlots[key]) daysWithSlots[key] = [];
                    daysWithSlots[key].push(day);
                });

                document.querySelectorAll('.work-day-group').forEach(group => {
                    const dayKey = group.dataset.day;
                    const checkbox = group.querySelector('.day-check');
                    const slots = group.querySelector('.work-day-slots');

                    if (daysWithSlots[dayKey] && daysWithSlots[dayKey].length > 0) {
                        checkbox.checked = true;
                        group.classList.add('active');
                        slots.style.display = 'flex';

                        // Slotlarni tozalash va yangilash
                        const existingSlots = slots.querySelectorAll('.work-slot-item');
                        const firstSlot = existingSlots[0];
                        const daysData = daysWithSlots[dayKey];

                        if (firstSlot) {
                            const startInput = firstSlot.querySelector('.slot-start');
                            const endInput = firstSlot.querySelector('.slot-end');
                            const subjectInput = firstSlot.querySelector('.slot-subject-input');
                            if (startInput) startInput.value = daysData[0].startTime || '09:00';
                            if (endInput) endInput.value = daysData[0].endTime || '18:00';
                            if (subjectInput) subjectInput.value = daysData[0].subject || '';
                        }

                        // Qo'shimcha slotlar
                        for (let i = 1; i < daysData.length; i++) {
                            const newSlot = firstSlot.cloneNode(true);
                            const startInput = newSlot.querySelector('.slot-start');
                            const endInput = newSlot.querySelector('.slot-end');
                            const subjectInput = newSlot.querySelector('.slot-subject-input');
                            if (startInput) startInput.value = daysData[i].startTime || '09:00';
                            if (endInput) endInput.value = daysData[i].endTime || '18:00';
                            if (subjectInput) subjectInput.value = daysData[i].subject || '';
                            
                            const removeBtn = newSlot.querySelector('.slot-remove');
                            removeBtn.addEventListener('click', function() {
                                const parent = this.closest('.work-slot-item');
                                const slotsContainer = parent.closest('.work-day-slots');
                                if (slotsContainer.querySelectorAll('.work-slot-item').length > 1) {
                                    parent.remove();
                                } else {
                                    parent.querySelectorAll('input').forEach(inp => {
                                        if (inp.classList.contains('slot-start')) inp.value = '09:00';
                                        else if (inp.classList.contains('slot-end')) inp.value = '18:00';
                                        else if (inp.classList.contains('slot-subject-input')) inp.value = '';
                                    });
                                }
                            });
                            
                            slots.insertBefore(newSlot, slots.querySelector('.add-slot-btn'));
                        }
                    } else {
                        checkbox.checked = false;
                        group.classList.remove('active');
                        slots.style.display = 'none !important';
                    }
                });
            }

            calculateSalary();
        }
    } catch (error) {
        console.error('❌ Xodim yuklash xatosi:', error);
        showError('Server xatosi!');
    }
}

// ⭐ SAHIFA YUKLANGANDA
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
    });

    if (window.innerWidth <= 768) {
        sidebar.classList.remove('open');
        if (overlay) overlay.classList.remove('show');
    }

    // ⭐ LAVOZIM BOSHQA
    const positionSelect = document.getElementById('position');
    const otherInput = document.getElementById('positionOtherInput');
    const otherInputField = document.getElementById('positionOther');

    positionSelect.addEventListener('change', function() {
        if (this.value === 'other') {
            otherInput.classList.add('show');
            otherInputField.focus();
        } else {
            otherInput.classList.remove('show');
            otherInputField.value = '';
        }
    });

    otherInputField.addEventListener('blur', function() {
        if (this.value.trim() === '') {
            positionSelect.value = '';
            otherInput.classList.remove('show');
        }
    });

    // ⭐ GENDER TOGGLE
    document.querySelectorAll('.gender-option').forEach(option => {
        option.addEventListener('click', function() {
            document.querySelectorAll('.gender-option').forEach(o => o.classList.remove('active'));
            this.classList.add('active');
            const radio = this.querySelector('input[type="radio"]');
            if (radio) radio.checked = true;
        });
    });

    // ⭐ ISH KUNLARI - CHECKBOX
    document.querySelectorAll('.day-check').forEach(checkbox => {
        checkbox.addEventListener('change', function() {
            const group = this.closest('.work-day-group');
            const slots = group.querySelector('.work-day-slots');
            group.classList.toggle('active', this.checked);
            if (this.checked) {
                slots.style.display = 'flex';
            } else {
                slots.style.display = 'none !important';
            }
        });
    });

    // ⭐ CHEVRON TOGGLE
    document.querySelectorAll('.work-day-header').forEach(header => {
        const icon = header.querySelector('.day-toggle-icon i');
        header.addEventListener('click', function(e) {
            if (e.target.type === 'checkbox') return;
            const group = this.closest('.work-day-group');
            const slots = group.querySelector('.work-day-slots');
            if (group.classList.contains('active')) {
                slots.classList.toggle('show');
                if (icon) {
                    icon.classList.toggle('fa-chevron-down');
                    icon.classList.toggle('fa-chevron-up');
                }
            }
        });
    });

    // ⭐ ADD SLOT
    document.querySelectorAll('.add-slot-btn').forEach(btn => {
        btn.addEventListener('click', function() {
            const slots = this.closest('.work-day-slots');
            const slotItem = slots.querySelector('.work-slot-item');
            const newSlot = slotItem.cloneNode(true);

            newSlot.querySelectorAll('input').forEach(inp => {
                if (inp.classList.contains('slot-start')) inp.value = '09:00';
                else if (inp.classList.contains('slot-end')) inp.value = '18:00';
                else if (inp.classList.contains('slot-subject-input')) inp.value = '';
            });

            const removeBtn = newSlot.querySelector('.slot-remove');
            removeBtn.addEventListener('click', function() {
                const parent = this.closest('.work-slot-item');
                const slotsContainer = parent.closest('.work-day-slots');
                if (slotsContainer.querySelectorAll('.work-slot-item').length > 1) {
                    parent.remove();
                } else {
                    parent.querySelectorAll('input').forEach(inp => {
                        if (inp.classList.contains('slot-start')) inp.value = '09:00';
                        else if (inp.classList.contains('slot-end')) inp.value = '18:00';
                        else if (inp.classList.contains('slot-subject-input')) inp.value = '';
                    });
                }
            });

            slots.insertBefore(newSlot, this);
        });
    });

    // ⭐ REMOVE SLOT
    document.querySelectorAll('.slot-remove').forEach(btn => {
        btn.addEventListener('click', function() {
            const parent = this.closest('.work-slot-item');
            const slots = parent.closest('.work-day-slots');
            if (slots.querySelectorAll('.work-slot-item').length > 1) {
                parent.remove();
            } else {
                parent.querySelectorAll('input').forEach(inp => {
                    if (inp.classList.contains('slot-start')) inp.value = '09:00';
                    else if (inp.classList.contains('slot-end')) inp.value = '18:00';
                    else if (inp.classList.contains('slot-subject-input')) inp.value = '';
                });
            }
        });
    });

    // ⭐ URL DAN ID OLISH
    const params = new URLSearchParams(window.location.search);
    editingId = params.get('id');

    if (editingId) {
        document.getElementById('pageTitle').innerHTML = '<i class="fas fa-edit"></i> Tahrirlash';
        document.getElementById('submitBtn').innerHTML = '<i class="fas fa-save"></i> Yangilash';
        loadStaffData(editingId);
    }

    // ⭐ FORM SUBMIT
    document.getElementById('staffForm').addEventListener('submit', function(e) {
        e.preventDefault();
        saveStaff();
    });

    // ⭐ MAOSH HISOBLASH
    document.getElementById('salary').addEventListener('input', calculateSalary);
    calculateSalary();
});

console.log('✅ staff-add.js yuklandi');
