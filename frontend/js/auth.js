// ============================================================
// AUTH - ADMIN-CUSTOMER (REFRESH MUAMMOSI TUZATILGAN)
// Loyiha: Admin-Customer Frontend
// Fayl: js/auth.js
// ============================================================

const Auth = {
    // ============================================================
    // LOGIN
    // ============================================================
    async login(email, password) {
        try {
            console.log('📡 Login so\'rovi yuborilmoqda...');
            const data = await API.post('/api/auth/login', { email, password });
            console.log('📥 Login javobi:', data);
            
            if (data.success && data.token) {
                // ⭐ TOKEN VA USER MA'LUMOTLARINI SAQLASH
                localStorage.setItem('customerToken', data.token);
                localStorage.setItem('customerUser', JSON.stringify(data.user));
                sessionStorage.setItem('customerToken', data.token);
                sessionStorage.setItem('customerUser', JSON.stringify(data.user));
                localStorage.setItem('customerLastAuth', Date.now().toString());
                
                // ⭐ ESKI REDIRECT URL LARNI TOZALASH
                localStorage.removeItem('redirectUrl');
                sessionStorage.removeItem('redirectUrl');
                
                // ⭐ THEME VA TILNI QO'LLASH
                if (data.user && data.user.theme) {
                    document.documentElement.setAttribute('data-theme', data.user.theme);
                    localStorage.setItem('theme', data.user.theme);
                }
                if (data.user && data.user.language) {
                    localStorage.setItem('admin-language', data.user.language);
                }
                
                return { success: true, data };
            }
            
            if (data.action === 'contact_support') {
                const phone = data.phone || '+998 94 022 44 92';
                const message = data.message || 'Iltimos, yordam uchun raqamga qo\'ng\'iroq qiling.';
                const confirmCall = confirm(`${message}\n\n📞 Raqamga qo'ng'iroq qilmoqchimisiz? ${phone}`);
                if (confirmCall) {
                    window.location.href = `tel:${phone.replace(/\s/g, '')}`;
                }
                return { success: false, error: message, phone, action: 'contact_support' };
            }
            
            return { success: false, error: data.message || 'Login xatosi' };
        } catch (error) {
            console.error('❌ Login xatosi:', error);
            return { success: false, error: error.message };
        }
    },
    
    // ============================================================
    // LOGOUT
    // ============================================================
    logout() {
        console.log('🔓 Logout bosildi');
        
        localStorage.removeItem('customerToken');
        localStorage.removeItem('customerUser');
        localStorage.removeItem('customerLastAuth');
        localStorage.removeItem('authMessage');
        localStorage.removeItem('redirectUrl');
        localStorage.removeItem('admin-language');
        
        sessionStorage.removeItem('customerToken');
        sessionStorage.removeItem('customerUser');
        sessionStorage.removeItem('customerLastAuth');
        sessionStorage.removeItem('redirectUrl');
        
        document.cookie.split(';').forEach(function(c) {
            document.cookie = c.replace(/^ +/, '').replace(/=.*/, '=;expires=' + new Date().toUTCString() + ';path=/');
        });
        
        if ('caches' in window) {
            caches.keys().then(function(names) {
                for (let name of names) {
                    caches.delete(name);
                }
            });
        }
        
        const basePath = window.location.pathname.substring(0, window.location.pathname.lastIndexOf('/') + 1);
        const target = basePath + 'index.html';
        
        try {
            window.location.replace(target);
        } catch (e) {
            window.location.href = target;
        }
    },
    
    // ============================================================
    // AUTHENTICATED TEKSHIRISH
    // ============================================================
    isAuthenticated() {
        return !!localStorage.getItem('customerToken') || !!sessionStorage.getItem('customerToken');
    },
    
    // ============================================================
    // USER MA'LUMOTLARI
    // ============================================================
    getUser() {
        const user = localStorage.getItem('customerUser') || sessionStorage.getItem('customerUser');
        return user ? JSON.parse(user) : null;
    },

    getUserName() {
        const user = this.getUser();
        return user?.fullName || 'Admin';
    },
    
    getUserInitial() {
        const name = this.getUserName();
        if (name && name.length > 0) {
            const parts = name.split(/\s+/).filter(Boolean);
            if (parts.length >= 2) {
                return (parts[0][0] + parts[1][0]).toUpperCase();
            }
            return name[0].toUpperCase();
        }
        return 'A';
    },
    
    // ============================================================
    // TOKEN OLISH
    // ============================================================
    getToken() {
        return localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
    },
    
    // ============================================================
    // ⭐ LAST AUTH VAQTI
    // ============================================================
    getLastAuthAge() {
        const last = localStorage.getItem('customerLastAuth');
        return last ? Date.now() - parseInt(last) : Infinity;
    },

    // ============================================================
    // ⭐ PROFILNI YANGILASH (SERVERDAN)
    // ============================================================
    async syncProfile() {
        const token = this.getToken();
        if (!token) return { valid: false, reason: 'no_token' };

        try {
            const data = await API.get('/api/auth/me');
            
            if (data.status === 0) {
                console.warn('⚠️ Server javob bermadi');
                return { valid: true, reason: null };
            }
            
            if (!data.success) {
                if (data.status === 401 || data.status === 403) {
                    console.warn('⚠️ Token yaroqsiz, logout qilinmoqda...');
                    this.logout();
                    return { valid: false, reason: 'unauthorized' };
                }
                return { valid: true, reason: null };
            }

            const serverUser = data.user;
            if (!serverUser) return { valid: false, reason: 'no_user' };

            const localUser = this.getUser();
            let changed = false;

            if (localUser) {
                if (localUser.email !== serverUser.email) changed = true;
                if (localUser.fullName !== serverUser.fullName) changed = true;
                if (localUser.phone !== serverUser.phone) changed = true;
                if (localUser.schoolName !== serverUser.schoolName) changed = true;
                if (localUser.status !== serverUser.status) changed = true;
                if (localUser.subscription?.status !== serverUser.subscription?.status) changed = true;
                if (localUser.theme !== serverUser.theme) changed = true;
            }

            if (changed || !localUser) {
                console.log('🔄 Profil yangilanmoqda...');
                
                const updatedUser = {
                    id: serverUser._id || serverUser.id,
                    fullName: serverUser.fullName,
                    email: serverUser.email,
                    phone: serverUser.phone || '',
                    role: serverUser.role,
                    status: serverUser.status,
                    subscription: serverUser.subscription,
                    schoolName: serverUser.schoolName || '',
                    language: serverUser.language || 'uz',
                    theme: serverUser.theme || 'auto'
                };
                
                if (localStorage.getItem('customerToken')) {
                    localStorage.setItem('customerUser', JSON.stringify(updatedUser));
                } else {
                    sessionStorage.setItem('customerUser', JSON.stringify(updatedUser));
                }
                localStorage.setItem('customerLastAuth', Date.now().toString());
                
                if (updatedUser.theme) {
                    document.documentElement.setAttribute('data-theme', updatedUser.theme);
                    localStorage.setItem('theme', updatedUser.theme);
                }
                
                if (updatedUser.language && typeof I18N !== 'undefined') {
                    localStorage.setItem('admin-language', updatedUser.language);
                    I18N.currentLanguage = updatedUser.language;
                    I18N.updateUI();
                }
                
                document.dispatchEvent(new CustomEvent('profileUpdated', { detail: { user: updatedUser } }));
                this.updateUI(updatedUser);
                
                return { valid: true, reason: null, changed: true };
            }

            if (localStorage.getItem('customerToken')) {
                localStorage.setItem('customerUser', JSON.stringify(serverUser));
            } else {
                sessionStorage.setItem('customerUser', JSON.stringify(serverUser));
            }
            localStorage.setItem('customerLastAuth', Date.now().toString());

            // ⭐ ACCOUNT ACTIVE CHECK
            if (serverUser.status === 'inactive' || serverUser.status === 'blocked') {
                console.warn('⚠️ Hisob faol emas yoki bloklangan, logout...');
                this.logout();
                return { valid: false, reason: 'inactive' };
            }

            // ⭐ SUBSCRIPTION CHECK
            if (serverUser.subscription?.status === 'expired' || serverUser.subscription?.status === 'inactive') {
                console.warn('⚠️ Obuna muddati tugagan yoki faol emas, logout...');
                this.logout();
                return { valid: false, reason: 'expired' };
            }

            return { valid: true, reason: null };
        } catch (error) {
            console.warn('⚠️ Auth check xatosi:', error.message);
            return { valid: true, reason: null };
        }
    },

    // ⭐ UI NI YANGILASH
    updateUI(user) {
        if (!user) return;
        
        const nameEl = document.getElementById('userName');
        if (nameEl) nameEl.textContent = user.fullName || 'Admin';
        
        const initialEl = document.getElementById('userInitial');
        if (initialEl) {
            const name = user.fullName || 'Admin';
            if (name && name.length > 0) {
                const parts = name.split(/\s+/).filter(Boolean);
                if (parts.length >= 2) {
                    initialEl.textContent = (parts[0][0] + parts[1][0]).toUpperCase();
                } else {
                    initialEl.textContent = name[0].toUpperCase();
                }
            }
        }
        
        const schoolEl = document.getElementById('schoolName');
        if (schoolEl) {
            schoolEl.textContent = user.schoolName || "Nurli Ta'lim Markazi";
        }
    },

    // ⭐ REAL-TIME SINXRONIZATSIYA (HAR 30 SONIYADA)
    startRealtimeSync() {
        if (this._syncInterval) {
            clearInterval(this._syncInterval);
        }
        
        this._syncInterval = setInterval(async () => {
            const token = this.getToken();
            if (!token) return;
            
            const result = await this.syncProfile();
            if (result && result.changed) {
                console.log('🔄 Profil real-time yangilandi!');
            }
        }, 30000); // ⭐ 30 soniyaga oshirildi (10 emas)
        
        console.log('✅ Real-time sinxronizatsiya boshlandi (30 soniyada)');
    },

    stopRealtimeSync() {
        if (this._syncInterval) {
            clearInterval(this._syncInterval);
            this._syncInterval = null;
        }
    },

    // ============================================================
    // ⭐ CHECK AUTH - SAHIFA YUKLANGANDA (REFRESH MUAMMOSI HAL QILINDI)
    // ============================================================
    async checkAuth() {
        const token = this.getToken();
        if (!token) {
            console.log('⚠️ Token topilmadi');
            return { valid: false, reason: 'no_token' };
        }

        // ⭐ CACHE: 5 daqiqa ichida qayta so'ramaslik
        const CACHE = 5 * 60 * 1000;
        if (this.getLastAuthAge() < CACHE) {
            console.log('✅ Auth cache — server chaqirilmadi');
            return { valid: true, reason: null };
        }

        const result = await this.syncProfile();
        
        // ⭐ Agar result valid bo'lmasa, logout qilmasdan qaytarish
        // (logout qilish syncProfile ichida bajariladi)
        return result;
    }
};

// ============================================================
// ⭐ SAHIFA YUKLANGANDA — REFRESH LOOP OLDINI OLISH
// ============================================================
document.addEventListener('DOMContentLoaded', async () => {
    const path = window.location.pathname;
    const isLoginPage = path.includes('index.html') || path === '/' || path.endsWith('/');

    // ⭐ Login sahifasida bo'lsak, hech narsa qilmaymiz
    if (isLoginPage) {
        console.log('🔐 Login sahifasi');
        return;
    }

    // ⭐ Boshqa sahifalarda auth tekshirish
    console.log('🔍 Auth tekshirilmoqda...', path);

    if (!Auth.isAuthenticated()) {
        console.log('⚠️ Token topilmadi, login sahifasiga o\'tish...');
        const basePath = path.substring(0, path.lastIndexOf('/') + 1);
        window.location.replace(basePath + 'index.html');
        return;
    }

    // ⭐ REAL-TIME SINXRONIZATSIYANI BOSHLASH
    Auth.startRealtimeSync();

    // ⭐ AUTH TEKSHIRISH
    const result = await Auth.checkAuth();
    console.log('📊 Auth natijasi:', result);

    if (!result || result.valid !== true) {
        const reason = result?.reason || 'unauthorized';
        console.log('⚠️ Auth yaroqsiz:', reason);
        
        // ⭐ Agar sabab logout bo'lmasa, faqat login sahifasiga o'tish
        if (reason !== 'no_token') {
            const basePath = path.substring(0, path.lastIndexOf('/') + 1);
            window.location.replace(basePath + 'index.html');
        }
        return;
    }

    // ⭐ USER MA'LUMOTLARINI UI DA KO'RSATISH
    const user = Auth.getUser();
    if (user) {
        Auth.updateUI(user);
        console.log('✅ Foydalanuvchi:', user.fullName);
    }

    // ⭐ Agar teacher-profile sahifasida bo'lsak, ID ni tekshirish
    if (path.includes('teacher-profile.html')) {
        const params = new URLSearchParams(window.location.search);
        const teacherId = params.get('id');
        if (!teacherId) {
            console.warn('⚠️ teacher-profile da ID topilmadi, teachers.html ga o\'tish...');
            // ⭐ ID bo'lmasa, teachers.html ga o'tish, lekin refresh loop hosil qilmaslik
            window.location.replace('teachers.html');
        }
    }
});

// ⭐ SAHIFA YOPILGANDA
window.addEventListener('beforeunload', function() {
    Auth.stopRealtimeSync();
});

console.log('✅ auth.js yuklandi (Refresh muammosi tuzatilgan)');
