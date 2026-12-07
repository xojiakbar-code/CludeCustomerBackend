// ============================================================
// PAYMENT CONTROLLER - HAQIQIY - SUPABASE VERSIYA
// ============================================================

const crypto = require('crypto');
const { supabase } = require('../config/supabase');

// Barcha to'lovlarni olish
async function getAllPayments(req, res) {
    try {
        const { search, status } = req.query;
        const userId = req.userId;

        // AdminCustomerga tegishli teacherlarni topish
        const { data: teachers } = await supabase.from('teachers').select('_id').eq('adminCustomerId', userId);
        const teacherIds = (teachers || []).map(t => String(t._id));

        // Studentlarni topish
        const { data: students } = teacherIds.length
            ? await supabase.from('students').select('*').in('teacherId', teacherIds)
            : { data: [] };
        const studentIds = (students || []).map(s => String(s._id));

        let q = supabase.from('payments').select('*').in('studentId', studentIds.length ? studentIds : ['__none__']).order('month', { ascending: false });
        if (status && status !== 'all') {
            q = q.eq('status', status);
        }
        const { data: payments } = await q;

        // Student va teacher nomlarini qo'shish
        const studentMap = {};
        (students || []).forEach(s => { studentMap[String(s._id)] = s; });

        const { data: allTeachers } = teacherIds.length
            ? await supabase.from('teachers').select('*').in('_id', teacherIds)
            : { data: [] };
        const teacherMap = {};
        (allTeachers || []).forEach(t => { teacherMap[String(t._id)] = t; });

        let result = (payments || []).map(payment => {
            const student = studentMap[String(payment.studentId)];
            if (student) {
                payment.studentName = student.fullName;
                const teacher = teacherMap[String(student.teacherId)];
                payment.teacherName = teacher?.fullName || 'Noma\'lum';
            }
            return payment;
        });

        // Qidiruv
        if (search) {
            result = result.filter(p =>
                p.studentName?.toLowerCase().includes(search.toLowerCase()) ||
                p.teacherName?.toLowerCase().includes(search.toLowerCase())
            );
        }

        res.json({
            success: true,
            count: result.length,
            data: result
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Server xatosi!',
            error: error.message
        });
    }
}

// Yangi to'lov yaratish
async function createPayment(req, res) {
    try {
        const { studentId, teacherId, amount, month } = req.body;
        const userId = req.userId;

        if (!studentId || !teacherId || !amount || !month) {
            return res.status(400).json({
                success: false,
                message: 'Barcha maydonlar majburiy!'
            });
        }

        // Teacherga ruxsatni tekshirish
        const { data: teacher } = await supabase.from('teachers').select('*').eq('_id', String(teacherId)).eq('adminCustomerId', userId).single();
        if (!teacher) {
            return res.status(403).json({
                success: false,
                message: 'Ruxsat yo\'q!'
            });
        }

        const payment = {
            _id: crypto.randomUUID(),
            studentId: String(studentId),
            teacherId: String(teacherId),
            amount: parseFloat(amount),
            month: month,
            status: 'pending',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        await supabase.from('payments').insert(payment);

        res.status(201).json({
            success: true,
            message: 'To\'lov yaratildi!',
            data: payment
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Server xatosi!',
            error: error.message
        });
    }
}

// To'lov holatini yangilash
async function updatePayment(req, res) {
    try {
        const { id } = req.params;
        const { status } = req.body;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }

        const { data: payment } = await supabase.from('payments').select('*').eq('_id', String(id)).single();
        if (!payment) {
            return res.status(404).json({
                success: false,
                message: 'To\'lov topilmadi!'
            });
        }

        // Ruxsatni tekshirish
        const { data: teacher } = await supabase.from('teachers').select('*').eq('_id', String(payment.teacherId)).eq('adminCustomerId', userId).single();
        if (!teacher) {
            return res.status(403).json({
                success: false,
                message: 'Ruxsat yo\'q!'
            });
        }

        await supabase.from('payments').update({
            status: status,
            updatedAt: new Date().toISOString()
        }).eq('_id', String(id));

        const { data: updatedPayment } = await supabase.from('payments').select('*').eq('_id', String(id)).single();

        res.json({
            success: true,
            message: 'To\'lov holati yangilandi!',
            data: updatedPayment
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Server xatosi!',
            error: error.message
        });
    }
}

// To'lovni o'chirish
async function deletePayment(req, res) {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }

        const { data: payment } = await supabase.from('payments').select('*').eq('_id', String(id)).single();
        if (!payment) {
            return res.status(404).json({
                success: false,
                message: 'To\'lov topilmadi!'
            });
        }

        // Ruxsatni tekshirish
        const { data: teacher } = await supabase.from('teachers').select('*').eq('_id', String(payment.teacherId)).eq('adminCustomerId', userId).single();
        if (!teacher) {
            return res.status(403).json({
                success: false,
                message: 'Ruxsat yo\'q!'
            });
        }

        await supabase.from('payments').delete().eq('_id', String(id));

        res.json({
            success: true,
            message: 'To\'lov o\'chirildi!'
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Server xatosi!',
            error: error.message
        });
    }
}

module.exports = {
    getAllPayments,
    createPayment,
    updatePayment,
    deletePayment
};
