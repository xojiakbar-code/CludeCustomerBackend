// ============================================================
// API - ADMIN-CUSTOMER (TO'LIQ VA OPTIMALLASHTIRILGAN)
// ⭐ STUDENT LESSONS QO'SHILGAN
// ============================================================

function getApiBaseURL() {
    const metaTag = document.querySelector('meta[name="api-base-url"]');
    if (metaTag && metaTag.getAttribute('content')) {
        return metaTag.getAttribute('content').trim().replace(/\/$/, '');
    }
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        return 'http://127.0.0.1:5001';
    }
    return 'https://cludecustomerbackend.onrender.com';
}

const API = {
    baseURL: getApiBaseURL(),
    TIMEOUT_MS: 30000,
    MAX_RETRIES: 2,
    RETRY_DELAY: 500,
    _cache: {},
    _cacheTime: 60000,

    // ============================================================
    // TOKEN
    // ============================================================
    getToken() {
        return localStorage.getItem('customerToken') || sessionStorage.getItem('customerToken');
    },

    getHeaders() {
        const token = this.getToken();
        return {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Authorization': token ? `Bearer ${token}` : '',
            'X-Client-Version': '2.0.0',
            'X-Client-Platform': 'web'
        };
    },

    // ============================================================
    // REQUEST - KESH BILAN
    // ============================================================
    async request(endpoint, options = {}, retryCount = 0, useCache = true) {
        const cacheKey = `${options.method || 'GET'}:${endpoint}`;

        if (useCache && (!options.method || options.method === 'GET')) {
            const cached = this._cache[cacheKey];
            if (cached && (Date.now() - cached.time < this._cacheTime)) {
                console.log(`📦 Cache dan: ${endpoint}`);
                return cached.data;
            }
        }

        try {
            const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
            const url = endpoint.startsWith('http') ? endpoint : `${this.baseURL}${normalizedEndpoint}`;

            console.log(`📡 ${options.method || 'GET'} ${url}`);

            const controller = new AbortController();
            const timeoutId = setTimeout(() => {
                console.warn('⏱️ Request timeout:', endpoint);
                controller.abort();
            }, this.TIMEOUT_MS);

            const response = await fetch(url, {
                ...options,
                mode: 'cors',
                credentials: 'include',
                signal: controller.signal,
                headers: {
                    ...this.getHeaders(),
                    ...options.headers
                }
            });

            clearTimeout(timeoutId);

            const contentType = response.headers.get('content-type') || '';
            let data;

            if (contentType.includes('application/json')) {
                data = await response.json();
            } else {
                const text = await response.text();
                try {
                    data = JSON.parse(text);
                } catch (parseError) {
                    data = {
                        success: false,
                        message: `Server JSON emas javob qaytardi: ${response.status}`,
                        status: response.status,
                        rawText: text
                    };
                }
            }

            if (response.status === 404) {
                console.warn('⚠️ Route topilmadi:', response.url);
                return { ...data, success: false, status: 404, message: data?.message || 'Route topilmadi!', _notFound: true };
            }

            if (response.status === 429 && retryCount < this.MAX_RETRIES) {
                console.warn(`⏳ Rate limit (429), ${retryCount + 1}-qayta urinish...`);
                await new Promise(resolve => setTimeout(resolve, this.RETRY_DELAY * (retryCount + 1)));
                return this.request(endpoint, options, retryCount + 1, useCache);
            }

            if (response.status === 503 && retryCount < this.MAX_RETRIES) {
                console.warn(`⏳ Server band (503), ${retryCount + 1}-qayta urinish...`);
                await new Promise(resolve => setTimeout(resolve, this.RETRY_DELAY * (retryCount + 1)));
                return this.request(endpoint, options, retryCount + 1, useCache);
            }

            if (response.status === 401 || response.status === 403) {
                console.warn('⚠️ Auth xatosi:', data?.message);
                if (response.status === 401) {
                    localStorage.removeItem('customerToken');
                    sessionStorage.removeItem('customerToken');
                    window.location.href = 'index.html';
                }
                return { ...data, success: false, status: response.status, message: data?.message || 'Ruxsat yo\'q!' };
            }

            if (!response.ok) {
                console.error(`❌ ${response.status} ${url}`, data);
                return { ...data, success: false, status: response.status, message: data?.message || data?.error || `Request failed with status ${response.status}` };
            }

            if (useCache && (!options.method || options.method === 'GET') && data.success) {
                this._cache[cacheKey] = { data, time: Date.now() };
                console.log(`💾 Cache ga saqlandi: ${endpoint}`);
            }

            return data;
        } catch (error) {
            if (error.name === 'AbortError') {
                console.error('⏱️ API timeout:', endpoint);
                return { success: false, message: 'Server javob bermadi. Iltimos, qayta urinib ko\'ring.', status: 408, timeout: true };
            }
            console.error('❌ API xatosi:', error);
            return { success: false, message: error?.message || 'Tarmoq xatosi!', status: 0, error: error };
        }
    },

    // ============================================================
    // KESHNI TOZALASH
    // ============================================================
    clearCache() {
        this._cache = {};
        console.log('🗑️ Cache tozalandi');
    },

    // ============================================================
    // CRUD METHODS
    // ============================================================
    async get(endpoint, params = {}, useCache = true) {
        const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
        const query = new URLSearchParams(params).toString();
        const url = query ? `${normalizedEndpoint}?${query}` : normalizedEndpoint;
        return this.request(url, { method: 'GET' }, 0, useCache);
    },

    async post(endpoint, data = {}) {
        const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
        this.clearCache();
        return this.request(normalizedEndpoint, { method: 'POST', body: JSON.stringify(data) }, 0, false);
    },

    async put(endpoint, data = {}) {
        const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
        this.clearCache();
        return this.request(normalizedEndpoint, { method: 'PUT', body: JSON.stringify(data) }, 0, false);
    },

    async delete(endpoint) {
        const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
        this.clearCache();
        return this.request(normalizedEndpoint, { method: 'DELETE' }, 0, false);
    },

    // ============================================================
    // BATCH REQUESTS
    // ============================================================
    async batch(requests) {
        return Promise.all(requests.map(({ endpoint, method = 'GET', data = null }) => {
            if (method === 'GET') return this.get(endpoint, {}, false);
            if (method === 'POST') return this.post(endpoint, data);
            if (method === 'PUT') return this.put(endpoint, data);
            if (method === 'DELETE') return this.delete(endpoint);
            return this.get(endpoint, {}, false);
        }));
    },

    // ============================================================
    // AUTH / PROFILE
    // ============================================================
    async getProfile() {
        return this.get('/api/auth/me');
    },

    async updateProfile(data) {
        return this.put('/api/auth/profile', data);
    },

    async changePassword(data) {
        return this.post('/api/auth/change-password', data);
    },

    async updateTheme(theme) {
        try {
            const result = await this.put('/api/auth/theme', { theme });
            if (result._notFound) {
                console.log('ℹ️ Theme route\'i topilmadi, lokal saqlandi');
                return { success: true, local: true };
            }
            return result;
        } catch (error) {
            console.error('❌ Theme saqlash xatosi:', error);
            return { success: false, message: error.message };
        }
    },

    async updateLanguage(lang) {
        try {
            const result = await this.put('/api/auth/language', { language: lang });
            if (result._notFound) {
                console.log('ℹ️ Language route\'i topilmadi, lokal saqlandi');
                return { success: true, local: true };
            }
            return result;
        } catch (error) {
            console.error('❌ Language saqlash xatosi:', error);
            return { success: false, message: error.message };
        }
    },

    async getSubscriptionStatus() {
        return this.get('/api/auth/subscription-status');
    },

    // ============================================================
    // DASHBOARD
    // ============================================================
    async getDashboardStats() {
        return this.get('/api/dashboard/stats');
    },

    // ============================================================
    // TEACHERS
    // ============================================================
    async getTeachers(params = {}) {
        // Default: do not request includeLessons to avoid heavy server joins
        return this.get('/api/teachers', { ...params });
    },

    async getTeacher(id) {
        return this.get(`/api/teachers/${id}`);
    },

    async createTeacher(data) {
        return this.post('/api/teachers', data);
    },

    async updateTeacher(id, data) {
        return this.put(`/api/teachers/${id}`, data);
    },

    async deleteTeacher(id) {
        return this.delete(`/api/teachers/${id}`);
    },

    // ============================================================
    // TEACHER LESSONS
    // ============================================================
    async getTeacherLessons(params = {}) {
        return this.get('/api/teacherlessons', params);
    },

    async createTeacherLesson(data) {
        return this.post('/api/teacherlessons', data);
    },

    async deleteTeacherLesson(id) {
        return this.delete(`/api/teacherlessons/${id}`);
    },

    async deleteTeacherLessonsByTeacher(teacherId) {
        return this.delete(`/api/teacherlessons?teacherId=${teacherId}`);
    },

    // ============================================================
    // STUDENTS
    // ============================================================
    async getStudents(params = {}) {
        return this.get('/api/students', params);
    },

    async getStudent(id) {
        return this.get(`/api/students/${id}`);
    },

    async createStudent(data) {
        return this.post('/api/students', data);
    },

    async updateStudent(id, data) {
        return this.put(`/api/students/${id}`, data);
    },

    async deleteStudent(id) {
        return this.delete(`/api/students/${id}`);
    },

    // ============================================================
    // ⭐ STUDENT LESSONS (YANGI)
    // ============================================================
    async getStudentLessons(params = {}) {
        return this.get('/api/studentlessons', params);
    },

    async createStudentLesson(data) {
        return this.post('/api/studentlessons', data);
    },

    async deleteStudentLesson(id) {
        return this.delete(`/api/studentlessons/${id}`);
    },

    async deleteStudentLessonsByStudent(studentId) {
        return this.delete(`/api/studentlessons/student/${studentId}`);
    },

    // ============================================================
    // ATTENDANCES
    // ============================================================
    async getAttendances(params = {}) {
        return this.get('/api/attendances', params);
    },

    async createAttendance(data) {
        return this.post('/api/attendances', data);
    },

    // ============================================================
    // PAYMENTS
    // ============================================================
    async getPayments(params = {}) {
        return this.get('/api/payments', params);
    },

    async createPayment(data) {
        return this.post('/api/payments', data);
    },

    async updatePayment(id, data) {
        return this.put(`/api/payments/${id}`, data);
    },

    async deletePayment(id) {
        return this.delete(`/api/payments/${id}`);
    },

    // ============================================================
    // SUBJECTS
    // ============================================================
    async getSubjects() {
        return this.get('/api/subjects', {}, true);
    },

    async createSubject(data) {
        return this.post('/api/subjects', data);
    },

    async updateSubject(id, data) {
        return this.put(`/api/subjects/${id}`, data);
    },

    async deleteSubject(id) {
        return this.delete(`/api/subjects/${id}`);
    },

    // ============================================================
    // STAFF
    // ============================================================
    async getStaff(params = {}) {
        return this.get('/api/staff', params);
    },

    async getStaffMember(id) {
        return this.get(`/api/staff/${id}`);
    },

    async createStaff(data) {
        return this.post('/api/staff', data);
    },

    async updateStaff(id, data) {
        return this.put(`/api/staff/${id}`, data);
    },

    async deleteStaff(id) {
        return this.delete(`/api/staff/${id}`);
    },

    // ============================================================
    // NOTIFICATIONS
    // ============================================================
    async getNotifications(params = {}) {
        try {
            const result = await this.get('/api/notifications', params);
            if (!result.success && result.status === 0) {
                console.warn('⚠️ Server javob bermadi, local xabarlar ko\'rsatiladi');
                return { success: true, data: [], message: 'Server bilan bog\'lanib bo\'lmadi' };
            }
            return result;
        } catch (error) {
            console.error('❌ Notifications error:', error);
            return { success: true, data: [], message: 'Xabarlar yuklanmadi, mahalliy rejim' };
        }
    },

    async markNotificationRead(id) {
        return this.post(`/api/notifications/${id}/read`);
    },

    async markAllNotificationsRead() {
        return this.post('/api/notifications/mark-all-read');
    },

    // ============================================================
    // SESSIONS
    // ============================================================
    async getSessions() {
        return this.get('/api/auth/sessions');
    },

    async terminateSession(id) {
        return this.delete(`/api/auth/sessions/${id}`);
    },

    async terminateAllSessions() {
        return this.delete('/api/auth/sessions/terminate-all');
    },

    async renameSession(id, deviceName) {
        return this.put(`/api/auth/sessions/${id}/rename`, { deviceName });
    },

    // ============================================================
    // DELETE ACCOUNT
    // ============================================================
    async checkPassword(password) {
        return this.post('/api/auth/check-password', { password });
    },

    async deleteAccount() {
        return this.delete('/api/auth/delete-account');
    }
};

console.log('✅ api.js yuklandi (To\'liq va optimallashtirilgan)');
console.log('📡 API baseURL:', API.baseURL);
