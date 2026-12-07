// ============================================================
// LEGACY FIXES (eski ma'lumotlarni tuzatish) - SUPABASE VERSIYA
// ============================================================

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { supabase } = require('../config/supabase');

async function fixLegacyAttendances() {
    try {
        const { data: all } = await supabase.from('attendances').select('*');
        let teacherFixed = 0, studentFixed = 0, staffFixed = 0;
        for (const a of (all || [])) {
            if (a.type) continue;
            let newType = null;
            if (a.teacherId) { newType = 'teacher'; teacherFixed++; }
            else if (a.studentId) { newType = 'student'; studentFixed++; }
            else if (a.staffId) { newType = 'staff'; staffFixed++; }
            if (newType) {
                await supabase.from('attendances').update({ type: newType }).eq('_id', a._id);
            }
        }
        if (teacherFixed > 0) console.log(`✅ ${teacherFixed} teacher type fixed`);
        if (studentFixed > 0) console.log(`✅ ${studentFixed} student type fixed`);
        if (staffFixed > 0) console.log(`✅ ${staffFixed} staff type fixed`);
    } catch (error) {
        console.error('⚠ fixLegacyAttendances:', error.message);
    }
}

async function fixLegacyLocks() {
    try {
        const { data: all } = await supabase.from('attendance_locks').select('*');
        let fixed = 0;
        for (const l of (all || [])) {
            if (l.lockType) continue;
            await supabase.from('attendance_locks').update({ lockType: 'students' }).eq('_id', l._id);
            fixed++;
        }
        if (fixed > 0) console.log(`✅ ${fixed} lock lockType fixed`);
    } catch (error) {
        console.error('⚠ fixLegacyLocks:', error.message);
    }
}

async function cleanupDuplicateAttendances() {
    try {
        const { data: all } = await supabase.from('attendances').select('*');

        const seen = new Map();
        const idsToDelete = [];
        for (const a of (all || [])) {
            const key = `${a.date}|${a.type}|${a.teacherId || ''}|${a.studentId || ''}|${a.staffId || ''}`;
            if (seen.has(key)) {
                idsToDelete.push(a._id);
            } else {
                seen.set(key, a._id);
            }
        }

        if (idsToDelete.length === 0) {
            console.log('✅ Dublikat topilmadi');
            return;
        }

        let deletedCount = 0;
        for (const id of idsToDelete) {
            await supabase.from('attendances').delete().eq('_id', id);
            deletedCount++;
        }
        console.log(`🗑 ${deletedCount} ta dublikat o'chirildi`);
    } catch (error) {
        console.error('⚠ cleanupDuplicate:', error.message);
    }
}

async function ensureAdminCustomerExists() {
    try {
        const { data: admin } = await supabase.from('admincustomers').select('*').eq('email', 'customer@example.com').single();

        if (!admin) {
            const hashedPassword = await bcrypt.hash('123456', 10);
            await supabase.from('admincustomers').insert({
                _id: crypto.randomUUID(),
                fullName: 'Admin Customer',
                email: 'customer@example.com',
                password: hashedPassword,
                phone: '+998901234567',
                role: 'admin_customer',
                subscription: {
                    type: 'yearly',
                    status: 'active',
                    startDate: new Date().toISOString(),
                    endDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
                    amount: 3599999
                },
                schoolName: 'Nurli Ta\'lim Markazi',
                status: 'active',
                language: 'uz',
                theme: 'auto',
                avatar: null,
                telegramSettings: {
                    botToken: '',
                    channelId: '',
                    studentsChannelId: '',
                    staffChannelId: '',
                    enabled: false,
                    verified: false
                },
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            });
            console.log('✅ Admin yaratildi: customer@example.com / 123456');
        } else {
            console.log('✅ Admin mavjud');
        }
    } catch (error) {
        console.log('⚠ Admin:', error.message);
    }
}

module.exports = {
    fixLegacyAttendances,
    fixLegacyLocks,
    cleanupDuplicateAttendances,
    ensureAdminCustomerExists
};
