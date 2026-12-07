// ============================================================
// UPLOAD MIDDLEWARE — Multer (memory storage) - SUPABASE VERSIYA
// ⭐ Avatar upload uchun
// ⭐ Fayl req.file.buffer da bo'ladi (sharp ishlatish uchun)
// ⭐ Limit: 5 MB
// ============================================================

const multer = require('multer');

// Memory storage — fayl RAM ga yuklanadi (diskka yozilmaydi)
// req.file.buffer orqali sharp ga uzatiladi
const storage = multer.memoryStorage();

const upload = multer({
    storage,
    limits: {
        fileSize: 5 * 1024 * 1024  // 5 MB
    }
});

module.exports = upload;
