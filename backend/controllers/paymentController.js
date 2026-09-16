// ============================================================
// PAYMENT CONTROLLER - HAQIQIY
// ============================================================

const { ObjectId } = require('mongodb');
const { getDB } = require('../config/db');

// Barcha to'lovlarni olish
async function getAllPayments(req, res) {
    try {
        const { search, status } = req.query;
        const userId = req.userId;
        const db = getDB();
        
        // AdminCustomerga tegishli teacherlarni topish
        const teachers = await db.collection('teachers')
            .find({ adminCustomerId: new ObjectId(userId) })
            .toArray();
        const teacherIds = teachers.map(t => t._id);
        
        // Studentlarni topish
        const students = await db.collection('students')
            .find({ teacherId: { $in: teacherIds } })
            .toArray();
        const studentIds = students.map(s => s._id);
        
        const query = { studentId: { $in: studentIds } };
        if (status && status !== 'all') {
            query.status = status;
        }
        
        // To'lovlarni olish
        let payments = await db.collection('payments')
            .find(query)
            .sort({ month: -1 })
            .toArray();
        
        // Student va teacher nomlarini qo'shish
        for (const payment of payments) {
            const student = await db.collection('students').findOne({
                _id: payment.studentId
            });
            if (student) {
                payment.studentName = student.fullName;
                const teacher = await db.collection('teachers').findOne({
                    _id: student.teacherId
                });
                payment.teacherName = teacher?.fullName || 'Noma\'lum';
            }
        }
        
        // Qidiruv
        if (search) {
            payments = payments.filter(p => 
                p.studentName?.toLowerCase().includes(search.toLowerCase()) ||
                p.teacherName?.toLowerCase().includes(search.toLowerCase())
            );
        }
        
        res.json({
            success: true,
            count: payments.length,
            data: payments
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
        const db = getDB();
        
        if (!studentId || !teacherId || !amount || !month) {
            return res.status(400).json({
                success: false,
                message: 'Barcha maydonlar majburiy!'
            });
        }
        
        // Teacherga ruxsatni tekshirish
        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(teacherId),
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) {
            return res.status(403).json({
                success: false,
                message: 'Ruxsat yo\'q!'
            });
        }
        
        const payment = {
            studentId: new ObjectId(studentId),
            teacherId: new ObjectId(teacherId),
            amount: parseFloat(amount),
            month: month,
            status: 'pending',
            createdAt: new Date(),
            updatedAt: new Date()
        };
        
        const result = await db.collection('payments').insertOne(payment);
        
        res.status(201).json({
            success: true,
            message: 'To\'lov yaratildi!',
            data: { ...payment, _id: result.insertedId }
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
        const db = getDB();
        
        if (!ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }
        
        const payment = await db.collection('payments').findOne({
            _id: new ObjectId(id)
        });
        if (!payment) {
            return res.status(404).json({
                success: false,
                message: 'To\'lov topilmadi!'
            });
        }
        
        // Ruxsatni tekshirish
        const teacher = await db.collection('teachers').findOne({
            _id: payment.teacherId,
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) {
            return res.status(403).json({
                success: false,
                message: 'Ruxsat yo\'q!'
            });
        }
        
        await db.collection('payments').updateOne(
            { _id: new ObjectId(id) },
            { 
                $set: { 
                    status: status,
                    updatedAt: new Date()
                } 
            }
        );
        
        const updatedPayment = await db.collection('payments').findOne({
            _id: new ObjectId(id)
        });
        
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
        const db = getDB();
        
        if (!ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }
        
        const payment = await db.collection('payments').findOne({
            _id: new ObjectId(id)
        });
        if (!payment) {
            return res.status(404).json({
                success: false,
                message: 'To\'lov topilmadi!'
            });
        }
        
        // Ruxsatni tekshirish
        const teacher = await db.collection('teachers').findOne({
            _id: payment.teacherId,
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) {
            return res.status(403).json({
                success: false,
                message: 'Ruxsat yo\'q!'
            });
        }
        
        await db.collection('payments').deleteOne({
            _id: new ObjectId(id)
        });
        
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