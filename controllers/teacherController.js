// ============================================================
// TEACHER CONTROLLER - BACKEND (TO'LIQ TUZATILGAN) - SUPABASE VERSIYA
// ⭐ TUZATILGAN:
//   1) O'qituvchi qo'shilganda avtomatik to'lov qo'shilmaydi
//   2) To'lov faqat qo'lda qo'shilganda yaratiladi
//   3) Teacher ma'lumotlari to'liq qaytariladi
// ============================================================

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { supabase } = require('../config/supabase');

// ============================================================
// BARCHA O'QITUVCHILARNI OLISH
// ============================================================
async function getAllTeachers(req, res) {
    try {
        const userId = req.userId;
        const { search, status } = req.query;

        let q = supabase.from('teachers').select('*').eq('adminCustomerId', userId).order('createdAt', { ascending: false });

        if (status && status !== 'all') {
            q = q.eq('status', status);
        }

        const { data: teachers } = await q;
        let result = teachers || [];

        // ⭐ Har bir o'qituvchi uchun o'quvchilar sonini hisoblash
        for (const teacher of result) {
            const { count: studentCount } = await supabase.from('students').select('*', { count: 'exact', head: true }).eq('teacherId', String(teacher._id));
            teacher.studentCount = studentCount || 0;

            // ⭐ To'langan summani hisoblash
            const { data: payments } = await supabase.from('payments').select('*').eq('teacherId', String(teacher._id)).eq('status', 'paid');

            const totalPaid = (payments || []).reduce((sum, p) => sum + (p.amount || 0), 0);
            teacher.totalPaid = totalPaid;

            // ⭐ Parolni o'chirish
            delete teacher.password;
        }

        if (search) {
            const s = search.toLowerCase();
            result = result.filter(t =>
                t.fullName?.toLowerCase().includes(s) ||
                t.email?.toLowerCase().includes(s)
            );
        }

        res.json({
            success: true,
            count: result.length,
            data: result
        });
    } catch (error) {
        console.error('❌ Teachers get error:', error);
        res.status(500).json({
            success: false,
            message: 'Server xatosi!',
            error: error.message
        });
    }
}

// ============================================================
// BIRTA O'QITUVCHINI OLISH
// ============================================================
async function getTeacherById(req, res) {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }

        const { data: teacher } = await supabase.from('teachers').select('*').eq('_id', String(id)).eq('adminCustomerId', userId).single();

        if (!teacher) {
            return res.status(404).json({
                success: false,
                message: 'O\'qituvchi topilmadi!'
            });
        }

        // ⭐ O'quvchilar sonini hisoblash
        const { count: studentCount } = await supabase.from('students').select('*', { count: 'exact', head: true }).eq('teacherId', String(teacher._id));
        teacher.studentCount = studentCount || 0;

        // ⭐ O'quvchilar ro'yxatini olish
        const { data: students } = await supabase.from('students').select('*').eq('teacherId', String(teacher._id));
        teacher.students = students || [];

        // ⭐ To'langan summani hisoblash
        const { data: payments } = await supabase.from('payments').select('*').eq('teacherId', String(teacher._id)).eq('status', 'paid');

        const totalPaid = (payments || []).reduce((sum, p) => sum + (p.amount || 0), 0);
        teacher.totalPaid = totalPaid;

        // ⭐ Parolni o'chirish
        delete teacher.password;

        res.json({
            success: true,
            data: teacher
        });
    } catch (error) {
        console.error('❌ Teacher get by id error:', error);
        res.status(500).json({
            success: false,
            message: 'Server xatosi!',
            error: error.message
        });
    }
}

// ============================================================
// ⭐ YANGI O'QITUVCHI YARATISH (AVTOMATIK TO'LOV YO'Q)
// ============================================================
async function createTeacher(req, res) {
    try {
        const {
            fullName,
            email,
            password,
            phone,
            subject,
            gender,
            description,
            birthDate,
            salary,
            status,
            workingHours
        } = req.body;

        const userId = req.userId;

        // ⭐ Validatsiya
        if (!fullName || !email || !password || !subject) {
            return res.status(400).json({
                success: false,
                message: 'F.I.SH, Email, Fan va Parol majburiy!'
            });
        }

        // ⭐ Email mavjudligini tekshirish
        const { data: existingTeacher } = await supabase.from('teachers').select('*').eq('email', email.toLowerCase().trim()).eq('adminCustomerId', userId).single();

        if (existingTeacher) {
            return res.status(400).json({
                success: false,
                message: 'Bu email siz uchun allaqachon ro\'yxatdan o\'tgan!'
            });
        }

        // ⭐ Parolni hash qilish
        const hashedPassword = await bcrypt.hash(password, 10);

        // ⭐ Teacher ma'lumotlarini tayyorlash
        const teacher = {
            _id: crypto.randomUUID(),
            fullName: fullName.trim(),
            email: email.toLowerCase().trim(),
            password: hashedPassword,
            phone: phone || '',
            subject: subject || '',
            gender: gender || 'male',
            description: description || '',
            birthDate: birthDate || null,
            salary: salary || 0,
            workingHours: workingHours || '0:00',
            adminCustomerId: userId,
            students: [],
            status: status || 'active',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            // ⭐ To'lov ma'lumotlari (avtomatik 0)
            totalPaid: 0,
            remaining: salary || 0
        };

        // ⭐ Teacherni saqlash
        await supabase.from('teachers').insert(teacher);

        // ⭐ Parolni o'chirib, javob qaytarish
        delete teacher.password;

        res.status(201).json({
            success: true,
            message: 'O\'qituvchi muvaffaqiyatli yaratildi!',
            data: teacher
        });

    } catch (error) {
        console.error('❌ Teacher create error:', error);
        res.status(500).json({
            success: false,
            message: 'Server xatosi!',
            error: error.message
        });
    }
}

// ============================================================
// O'QITUVCHINI YANGILASH
// ============================================================
async function updateTeacher(req, res) {
    try {
        const { id } = req.params;
        const userId = req.userId;

        const {
            fullName,
            email,
            phone,
            subject,
            gender,
            description,
            birthDate,
            salary,
            status,
            password,
            workingHours
        } = req.body;

        if (!id) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }

        // ⭐ Teacher mavjudligini tekshirish
        const { data: teacher } = await supabase.from('teachers').select('*').eq('_id', String(id)).eq('adminCustomerId', userId).single();

        if (!teacher) {
            return res.status(404).json({
                success: false,
                message: 'O\'qituvchi topilmadi!'
            });
        }

        // ⭐ Yangilash ma'lumotlari
        const updateData = {
            fullName: fullName?.trim() || teacher.fullName,
            email: email?.toLowerCase().trim() || teacher.email,
            phone: phone || teacher.phone || '',
            subject: subject || teacher.subject || '',
            gender: gender || teacher.gender || 'male',
            description: description !== undefined ? description : (teacher.description || ''),
            birthDate: birthDate || teacher.birthDate || null,
            salary: salary || teacher.salary || 0,
            status: status || teacher.status,
            workingHours: workingHours || teacher.workingHours || '0:00',
            updatedAt: new Date().toISOString()
        };

        // ⭐ Agar yangi parol berilgan bo'lsa, hash qilish
        if (password && password.length >= 6) {
            updateData.password = await bcrypt.hash(password, 10);
        }

        // ⭐ Email boshqa o'qituvchi tomonidan ishlatilayotganligini tekshirish
        if (email && email.toLowerCase().trim() !== teacher.email) {
            const { data: allWithEmail } = await supabase.from('teachers').select('*').eq('email', email.toLowerCase().trim()).eq('adminCustomerId', userId);
            const existing = (allWithEmail || []).find(t => String(t._id) !== String(id));

            if (existing) {
                return res.status(400).json({
                    success: false,
                    message: 'Bu email boshqa o\'qituvchi tomonidan ishlatilmoqda!'
                });
            }
        }

        // ⭐ Yangilash
        await supabase.from('teachers').update(updateData).eq('_id', String(id));

        // ⭐ Yangilangan ma'lumotlarni olish
        const { data: updatedTeacher } = await supabase.from('teachers').select('*').eq('_id', String(id)).single();

        // ⭐ O'quvchilar sonini hisoblash
        const { count: studentCount } = await supabase.from('students').select('*', { count: 'exact', head: true }).eq('teacherId', String(updatedTeacher._id));
        updatedTeacher.studentCount = studentCount || 0;

        // ⭐ To'langan summani hisoblash
        const { data: payments } = await supabase.from('payments').select('*').eq('teacherId', String(updatedTeacher._id)).eq('status', 'paid');

        const totalPaid = (payments || []).reduce((sum, p) => sum + (p.amount || 0), 0);
        updatedTeacher.totalPaid = totalPaid;

        // ⭐ Parolni o'chirish
        delete updatedTeacher.password;

        res.json({
            success: true,
            message: 'O\'qituvchi yangilandi!',
            data: updatedTeacher
        });

    } catch (error) {
        console.error('❌ Teacher update error:', error);
        res.status(500).json({
            success: false,
            message: 'Server xatosi!',
            error: error.message
        });
    }
}

// ============================================================
// O'QITUVCHINI O'CHIRISH
// ============================================================
async function deleteTeacher(req, res) {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }

        // ⭐ Teacher mavjudligini tekshirish
        const { data: teacher } = await supabase.from('teachers').select('*').eq('_id', String(id)).eq('adminCustomerId', userId).single();

        if (!teacher) {
            return res.status(404).json({
                success: false,
                message: 'O\'qituvchi topilmadi!'
            });
        }

        // ⭐ O'qituvchiga tegishli barcha o'quvchilarni o'chirish
        await supabase.from('students').delete().eq('teacherId', String(id));

        // ⭐ O'qituvchiga tegishli barcha davomatlarni o'chirish
        await supabase.from('attendances').delete().eq('teacherId', String(id));

        // ⭐ O'qituvchiga tegishli barcha to'lovlarni o'chirish
        await supabase.from('payments').delete().eq('teacherId', String(id));

        // ⭐ O'qituvchini o'chirish
        await supabase.from('teachers').delete().eq('_id', String(id));

        res.json({
            success: true,
            message: 'O\'qituvchi va unga tegishli barcha ma\'lumotlar o\'chirildi!'
        });

    } catch (error) {
        console.error('❌ Teacher delete error:', error);
        res.status(500).json({
            success: false,
            message: 'Server xatosi!',
            error: error.message
        });
    }
}

// ============================================================
// O'QITUVCHI STATISTIKASI
// ============================================================
async function getTeacherStats(req, res) {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }

        const { data: teacher } = await supabase.from('teachers').select('*').eq('_id', String(id)).eq('adminCustomerId', userId).single();

        if (!teacher) {
            return res.status(404).json({
                success: false,
                message: 'O\'qituvchi topilmadi!'
            });
        }

        // ⭐ O'quvchilar soni
        const { count: studentCount } = await supabase.from('students').select('*', { count: 'exact', head: true }).eq('teacherId', String(teacher._id));

        // ⭐ To'langan summa
        const { data: paidPayments } = await supabase.from('payments').select('*').eq('teacherId', String(teacher._id)).eq('status', 'paid');
        const totalPaid = (paidPayments || []).reduce((sum, p) => sum + (p.amount || 0), 0);

        // ⭐ Kutilayotgan to'lovlar
        const { data: pendingPayments } = await supabase.from('payments').select('*').eq('teacherId', String(teacher._id)).in('status', ['pending', 'unpaid']);
        const totalPending = (pendingPayments || []).reduce((sum, p) => sum + (p.amount || 0), 0);

        res.json({
            success: true,
            data: {
                studentCount: studentCount || 0,
                totalPaid,
                totalPending,
                remaining: teacher.salary - totalPaid,
                salary: teacher.salary
            }
        });

    } catch (error) {
        console.error('❌ Teacher stats error:', error);
        res.status(500).json({
            success: false,
            message: 'Server xatosi!',
            error: error.message
        });
    }
}

module.exports = {
    getAllTeachers,
    getTeacherById,
    createTeacher,
    updateTeacher,
    deleteTeacher,
    getTeacherStats
};
