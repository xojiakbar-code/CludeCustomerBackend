// ============================================================
// LOGIN - TIZIMGA KIRISH (ABORT ERROR TUZATILGAN)
// ============================================================

document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('loginForm');
    const emailInput = document.getElementById('email');
    const passwordInput = document.getElementById('password');
    const btn = document.getElementById('loginBtn');
    const errorDiv = document.getElementById('errorMessage');
    const errorText = document.getElementById('errorText');
    const passwordToggle = document.getElementById('passwordToggle');

    // ⭐ Agar allaqachon tizimda bo'lsa, dashboardga o'tish
    if (Auth.isAuthenticated()) {
        window.location.href = 'dashboard.html';
        return;
    }

    // ⭐ Password toggle
    if (passwordToggle && passwordInput) {
        passwordToggle.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            const type = passwordInput.type === 'password' ? 'text' : 'password';
            passwordInput.type = type;
            const icon = this.querySelector('i');
            if (icon) {
                icon.className = type === 'password' ? 'fas fa-eye' : 'fas fa-eye-slash';
            }
        });
    }

    // ⭐ Email validation
    emailInput.addEventListener('blur', function() {
        const value = this.value.trim();
        const isValid = value.includes('@') && value.includes('.');
        this.classList.remove('success', 'error');
        if (value.length > 0) {
            this.classList.add(isValid ? 'success' : 'error');
        }
    });

    // ⭐ Password validation
    passwordInput.addEventListener('blur', function() {
        const value = this.value;
        const isValid = value.length >= 6;
        this.classList.remove('success', 'error');
        if (value.length > 0) {
            this.classList.add(isValid ? 'success' : 'error');
        }
    });

    // ⭐ Form submit
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        
        const email = emailInput.value.trim();
        const password = passwordInput.value;

        // ⭐ Validatsiya
        let isValid = true;
        if (!email || !email.includes('@') || !email.includes('.')) {
            emailInput.classList.add('error');
            emailInput.classList.remove('success');
            isValid = false;
        } else {
            emailInput.classList.add('success');
            emailInput.classList.remove('error');
        }
        
        if (!password || password.length < 6) {
            passwordInput.classList.add('error');
            passwordInput.classList.remove('success');
            isValid = false;
        } else {
            passwordInput.classList.add('success');
            passwordInput.classList.remove('error');
        }

        if (!isValid) {
            errorText.textContent = I18N.t('all_fields_required');
            errorDiv.classList.add('show');
            return;
        }

        // ⭐ Button loading holati
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ' + I18N.t('loading');
        errorDiv.classList.remove('show');

        // ⭐ AbortController - timeout uchun
        const controller = new AbortController();
        const timeoutId = setTimeout(() => {
            console.log('⏱️ Login timeout, abort qilinmoqda...');
            controller.abort();
        }, 30000);

        try {
            console.log('📡 Login so\'rovi yuborilmoqda...');
            
            const response = await fetch(API.baseURL + '/api/auth/login', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ email, password }),
                signal: controller.signal
            });
            
            // ⭐ Timeoutni tozalash
            clearTimeout(timeoutId);
            
            const result = await response.json();
            console.log('📥 Login javobi:', result);
            
            // ⭐ MUVAFFAQIYATLI LOGIN
            if (result.success && result.token) {
                // Token va user ma'lumotlarini saqlash
                localStorage.setItem('customerToken', result.token);
                localStorage.setItem('customerUser', JSON.stringify(result.user));
                sessionStorage.setItem('customerToken', result.token);
                sessionStorage.setItem('customerUser', JSON.stringify(result.user));
                localStorage.setItem('customerLastAuth', Date.now().toString());
                
                // ⭐ ESKI REDIRECT URL LARNI TOZALASH
                localStorage.removeItem('redirectUrl');
                sessionStorage.removeItem('redirectUrl');
                
                // ⭐ THEME VA TILNI QO'LLASH
                if (result.user && result.user.theme) {
                    document.documentElement.setAttribute('data-theme', result.user.theme);
                    localStorage.setItem('theme', result.user.theme);
                }
                if (result.user && result.user.language) {
                    localStorage.setItem('admin-language', result.user.language);
                    if (typeof I18N !== 'undefined') {
                        I18N.currentLanguage = result.user.language;
                        I18N.updateUI();
                    }
                }
                
                btn.innerHTML = '<i class="fas fa-check"></i> ' + I18N.t('success');
                
                // ⭐ FAQAT DASHBOARDGA YO'NALTIRISH
                setTimeout(() => {
                    window.location.href = 'dashboard.html';
                }, 500);
                
            } else {
                // ⭐ BLOKLANGAN YOKI OBUNA TUGAGAN USER
                if (result.action === 'contact_support') {
                    const phone = result.phone || '+998 94 022 44 92';
                    const message = result.message || 'Iltimos, yordam uchun raqamga qo\'ng\'iroq qiling.';
                    
                    const confirmCall = confirm(
                        message + '\n\n📞 Raqamga qo\'ng\'iroq qilmoqchimisiz? ' + phone
                    );
                    
                    if (confirmCall) {
                        window.location.href = 'tel:' + phone.replace(/\s/g, '');
                    }
                    
                    errorText.textContent = message;
                    errorDiv.classList.add('show');
                } else {
                    errorText.textContent = result.message || I18N.t('error');
                    errorDiv.classList.add('show');
                }
                
                btn.innerHTML = '<i class="fas fa-sign-in-alt"></i> ' + I18N.t('login_btn');
                btn.disabled = false;
            }
            
        } catch (error) {
            // ⭐ Timeoutni tozalash
            clearTimeout(timeoutId);
            
            console.error('❌ Login xatosi:', error);
            
            // ⭐ AbortError - timeout sababli bo'lsa
            if (error.name === 'AbortError') {
                errorText.textContent = 'Server javob bermadi. Iltimos, qayta urinib ko\'ring.';
                errorDiv.classList.add('show');
            } else {
                errorText.textContent = error.message || I18N.t('network_error');
                errorDiv.classList.add('show');
            }
            
            btn.innerHTML = '<i class="fas fa-sign-in-alt"></i> ' + I18N.t('login_btn');
            btn.disabled = false;
        }
    });

    // ⭐ Enter tugmasi bilan submit
    passwordInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            form.requestSubmit();
        }
    });

    // ⭐ Input o'zgarganda xatolik xabarini yashirish
    [emailInput, passwordInput].forEach(inp => {
        inp.addEventListener('input', () => {
            errorText.textContent = '';
            errorDiv.classList.remove('show');
        });
        inp.addEventListener('focus', () => {
            errorText.textContent = '';
            errorDiv.classList.remove('show');
        });
    });
});

console.log('✅ login.js yuklandi (Abort error tuzatilgan)');
