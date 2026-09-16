// ============================================================
// TEACHER CONTROLLER - BACKEND (TO'LIQ TUZATILGAN)
// ⭐ TUZATILGAN:
//   1) O'qituvchi qo'shilganda avtomatik to'lov qo'shilmaydi
//   2) To'lov faqat qo'lda qo'shilganda yaratiladi
//   3) Teacher ma'lumotlari to'liq qaytariladi
// ============================================================

const { ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');

// ============================================================
// BARCHA O'QITUVCHILARNI OLISH
// ============================================================
async function getAllTeachers(req, res) {
    try {
        const userId = req.userId;
        const db = req.db;
        const { search, status } = req.query;

        const query = { adminCustomerId: new ObjectId(userId) };
        
        if (status && status !== 'all') {
            query.status = status;
        }
        
        if (search) {
            query.$or = [
                { fullName: { $regex: search, $options: 'i' } },
                { email: { $regex: search, $options: 'i' } }
            ];
        }

        const teachers = await db.collection('teachers')
            .find(query)
            .sort({ createdAt: -1 })
            .toArray();

        // ⭐ Har bir o'qituvchi uchun o'quvchilar sonini hisoblash
        for (const teacher of teachers) {
            const studentCount = await db.collection('students')
                .countDocuments({ teacherId: teacher._id });
            teacher.studentCount = studentCount;
            
            // ⭐ To'langan summani hisoblash
            const payments = await db.collection('payments')
                .find({ 
                    teacherId: teacher._id,
                    status: 'paid'
                })
                .toArray();
            
            const totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
            teacher.totalPaid = totalPaid;
            
            // ⭐ Parolni o'chirish
            delete teacher.password;
        }

        res.json({
            success: true,
            count: teachers.length,
            data: teachers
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
        const db = req.db;

        if (!ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });

        if (!teacher) {
            return res.status(404).json({
                success: false,
                message: 'O\'qituvchi topilmadi!'
            });
        }

        // ⭐ O'quvchilar sonini hisoblash
        const studentCount = await db.collection('students')
            .countDocuments({ teacherId: teacher._id });
        teacher.studentCount = studentCount;

        // ⭐ O'quvchilar ro'yxatini olish
        const students = await db.collection('students')
            .find({ teacherId: teacher._id })
            .toArray();
        teacher.students = students;

        // ⭐ To'langan summani hisoblash
        const payments = await db.collection('payments')
            .find({ 
                teacherId: teacher._id,
                status: 'paid'
            })
            .toArray();
        
        const totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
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
        const db = req.db;

        // ⭐ Validatsiya
        if (!fullName || !email || !password || !subject) {
            return res.status(400).json({
                success: false,
                message: 'F.I.SH, Email, Fan va Parol majburiy!'
            });
        }

        // ⭐ Email mavjudligini tekshirish
        const existingTeacher = await db.collection('teachers').findOne({
            email: email.toLowerCase().trim(),
            adminCustomerId: new ObjectId(userId)
        });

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
            adminCustomerId: new ObjectId(userId),
            students: [],
            status: status || 'active',
            createdAt: new Date(),
            updatedAt: new Date(),
            // ⭐ To'lov ma'lumotlari (avtomatik 0)
            totalPaid: 0,
            remaining: salary || 0
        };

        // ⭐ Teacherni saqlash
        const result = await db.collection('teachers').insertOne(teacher);
        
        // ⭐ Parolni o'chirib, javob qaytarish
        delete teacher.password;

        res.status(201).json({
            success: true,
            message: 'O\'qituvchi muvaffaqiyatli yaratildi!',
            data: { ...teacher, _id: result.insertedId }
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
        const db = req.db;
        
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

        if (!ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }

        // ⭐ Teacher mavjudligini tekshirish
        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });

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
            updatedAt: new Date()
        };

        // ⭐ Agar yangi parol berilgan bo'lsa, hash qilish
        if (password && password.length >= 6) {
            updateData.password = await bcrypt.hash(password, 10);
        }

        // ⭐ Email boshqa o'qituvchi tomonidan ishlatilayotganligini tekshirish
        if (email && email.toLowerCase().trim() !== teacher.email) {
            const existing = await db.collection('teachers').findOne({
                email: email.toLowerCase().trim(),
                adminCustomerId: new ObjectId(userId),
                _id: { $ne: new ObjectId(id) }
            });
            
            if (existing) {
                return res.status(400).json({
                    success: false,
                    message: 'Bu email boshqa o\'qituvchi tomonidan ishlatilmoqda!'
                });
            }
        }

        // ⭐ Yangilash
        await db.collection('teachers').updateOne(
            { _id: new ObjectId(id) },
            { $set: updateData }
        );

        // ⭐ Yangilangan ma'lumotlarni olish
        const updatedTeacher = await db.collection('teachers').findOne({
            _id: new ObjectId(id)
        });

        // ⭐ O'quvchilar sonini hisoblash
        const studentCount = await db.collection('students')
            .countDocuments({ teacherId: updatedTeacher._id });
        updatedTeacher.studentCount = studentCount;

        // ⭐ To'langan summani hisoblash
        const payments = await db.collection('payments')
            .find({ 
                teacherId: updatedTeacher._id,
                status: 'paid'
            })
            .toArray();
        
        const totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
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
        const db = req.db;

        if (!ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }

        // ⭐ Teacher mavjudligini tekshirish
        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });

        if (!teacher) {
            return res.status(404).json({
                success: false,
                message: 'O\'qituvchi topilmadi!'
            });
        }

        // ⭐ O'qituvchiga tegishli barcha o'quvchilarni o'chirish
        await db.collection('students').deleteMany({
            teacherId: new ObjectId(id)
        });

        // ⭐ O'qituvchiga tegishli barcha davomatlarni o'chirish
        await db.collection('attendances').deleteMany({
            teacherId: new ObjectId(id)
        });

        // ⭐ O'qituvchiga tegishli barcha to'lovlarni o'chirish
        await db.collection('payments').deleteMany({
            teacherId: new ObjectId(id)
        });

        // ⭐ O'qituvchini o'chirish
        await db.collection('teachers').deleteOne({
            _id: new ObjectId(id)
        });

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
        const db = req.db;

        if (!ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Noto\'g\'ri ID format!'
            });
        }

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });

        if (!teacher) {
            return res.status(404).json({
                success: false,
                message: 'O\'qituvchi topilmadi!'
            });
        }

        // ⭐ O'quvchilar soni
        const studentCount = await db.collection('students')
            .countDocuments({ teacherId: teacher._id });

        // ⭐ To'langan summa
        const paidPayments = await db.collection('payments')
            .find({ 
                teacherId: teacher._id,
                status: 'paid'
            })
            .toArray();
        const totalPaid = paidPayments.reduce((sum, p) => sum + (p.amount || 0), 0);

        // ⭐ Kutilayotgan to'lovlar
        const pendingPayments = await db.collection('payments')
            .find({ 
                teacherId: teacher._id,
                status: { $in: ['pending', 'unpaid'] }
            })
            .toArray();
        const totalPending = pendingPayments.reduce((sum, p) => sum + (p.amount || 0), 0);

        res.json({
            success: true,
            data: {
                studentCount,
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
