// ============================================================
// AVATAR UPLOAD (sharp + R2)
// ============================================================

const sharp = require('sharp');
const { uploadToR2 } = require('../config/r2');

async function processAndUploadAvatar(fileBuffer, folder, id, mimetype = 'image/jpeg') {
    // ⭐ Video va GIF bo'lsa — sharp ishlatilmaydi, to'g'ridan-to'g'ri R2 ga yuklanadi
    if (mimetype === 'video/mp4' || mimetype === 'video/webm' || mimetype === 'image/gif') {
        const ext = mimetype.split('/')[1]; // mp4, webm, gif
        const key = `avatars/${folder}/${id}_${Date.now()}.${ext}`;
        const publicUrl = await uploadToR2(fileBuffer, key, mimetype);
        return { publicUrl, key };
    }

    // Rasm bo'lsa — sharp orqali 400x400 qilinadi
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(mimetype)) throw new Error('Faqat JPEG, PNG, WEBP, GIF yoki MP4/WEBM!');

    let pipeline = null;
    try {
        pipeline = sharp(fileBuffer);
        const processedBuffer = await pipeline
            .resize(400, 400, { fit: 'cover', position: 'center' })
            .jpeg({ quality: 85 })
            .toBuffer();

        const key = `avatars/${folder}/${id}_${Date.now()}.jpg`;
        const publicUrl = await uploadToR2(processedBuffer, key, 'image/jpeg');
        return { publicUrl, key };
    } catch (error) {
        throw new Error('Rasm qayta ishlanmadi: ' + error.message);
    } finally {
        if (pipeline) pipeline.destroy();
    }
}

module.exports = { processAndUploadAvatar };
