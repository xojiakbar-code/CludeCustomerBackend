// ============================================================
// AVATAR UPLOAD (sharp + R2)
// ============================================================

const sharp = require('sharp');
const { uploadToR2 } = require('../config/r2');

const MAX_SIZE = 5 * 1024 * 1024;
const MAX_SECONDS = 20.5;
const VIDEO_TYPES = { 'video/mp4':'mp4', 'video/webm':'webm', 'video/quicktime':'mov', 'video/x-m4v':'m4v' };

function mp4Duration(buf) {
    const i = buf.indexOf('mvhd');
    if (i < 0 || i + 32 > buf.length) return null;
    const version = buf[i + 4];
    let timescale, duration;
    if (version === 1) {
        timescale = buf.readUInt32BE(i + 24);
        duration = Number(buf.readBigUInt64BE(i + 28));
    } else {
        timescale = buf.readUInt32BE(i + 16);
        duration = buf.readUInt32BE(i + 20);
    }
    return timescale ? duration / timescale : null;
}
function webmDuration(buf) {
    let scale = 1000000, duration = null;
    for (let i = 0; i + 4 < buf.length; i++) {
        if (buf[i] === 0x2a && buf[i+1] === 0xd7 && buf[i+2] === 0xb1) {
            const len = buf[i+3] & 0x7f;
            if (len > 0 && len <= 8 && i + 4 + len <= buf.length) {
                scale = 0; for (let j = 0; j < len; j++) scale = scale * 256 + buf[i+4+j];
            }
        }
        if (buf[i] === 0x44 && buf[i+1] === 0x89) {
            const len = buf[i+2] & 0x7f;
            if (len === 4 && i + 7 <= buf.length) duration = buf.readFloatBE(i + 3);
            else if (len === 8 && i + 11 <= buf.length) duration = buf.readDoubleBE(i + 3);
        }
    }
    return duration == null ? null : duration * scale / 1e9;
}
function gifDuration(buf) {
    let total = 0, frames = 0;
    for (let i = 0; i + 7 < buf.length; i++) {
        if (buf[i] === 0x21 && buf[i+1] === 0xf9 && buf[i+2] === 4) {
            total += buf.readUInt16LE(i + 4) / 100; frames++;
        }
    }
    return frames ? total : null;
}
function mediaDurationSeconds(buf, mimetype) {
    if (mimetype === 'image/gif') return gifDuration(buf);
    if (mimetype === 'video/webm') return webmDuration(buf);
    if (VIDEO_TYPES[mimetype]) return mp4Duration(buf);
    return null;
}

async function processAndUploadAvatar(fileBuffer, folder, id, mimetype = 'image/jpeg', options = {}) {
    if (!fileBuffer || !fileBuffer.length) throw new Error('Fayl bo\'sh!');
    if (fileBuffer.length > MAX_SIZE) throw new Error('Fayl hajmi 5 MB dan oshmasligi kerak!');
    if (VIDEO_TYPES[mimetype] || mimetype === 'image/gif') {
        const seconds = mediaDurationSeconds(fileBuffer, mimetype);
        if (seconds != null && seconds > MAX_SECONDS) throw new Error('Video/GIF 20 soniyadan uzun bo\'lmasligi kerak! (Sizniki: ' + Math.round(seconds) + ' soniya)');
    }
    // ⭐ Video va GIF bo'lsa — sharp ishlatilmaydi, to'g'ridan-to'g'ri R2 ga yuklanadi
    if (VIDEO_TYPES[mimetype] || mimetype === 'image/gif') {
        const ext = VIDEO_TYPES[mimetype] || 'gif';
        const key = `avatars/${folder}/${id}_${Date.now()}.${ext}`;
        const publicUrl = await uploadToR2(fileBuffer, key, mimetype);
        return { publicUrl, key };
    }

    // Rasm bo'lsa — sharp orqali 400x400 qilinadi
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif'];
    if (!allowedTypes.includes(mimetype)) throw new Error('Faqat JPEG, PNG, WEBP, AVIF, GIF yoki MP4/WEBM/MOV/M4V!');

    let pipeline = null;
    try {
        pipeline = sharp(fileBuffer).rotate();
        let processedBuffer, ext, outType;
        if (options.preserveAspect) {
            // Logo: istalgan o'lcham/n nisbat qabul qilinadi, kesilmaydi.
            // Faqat juda katta rasm 1024 ichiga sig'dirib kichraytiriladi,
            // shaffoflik saqlanadi (PNG/WebP/AVIF -> PNG).
            const resized = pipeline.resize(1024, 1024, { fit: 'inside', withoutEnlargement: true });
            if (mimetype === 'image/jpeg' || mimetype === 'image/jpg') {
                processedBuffer = await resized.jpeg({ quality: 90 }).toBuffer();
                ext = 'jpg'; outType = 'image/jpeg';
            } else {
                processedBuffer = await resized.png().toBuffer();
                ext = 'png'; outType = 'image/png';
            }
        } else {
            processedBuffer = await pipeline
                .resize(400, 400, { fit: 'cover', position: 'center' })
                .jpeg({ quality: 85 })
                .toBuffer();
            ext = 'jpg'; outType = 'image/jpeg';
        }
        const key = `avatars/${folder}/${id}_${Date.now()}.${ext}`;
        const publicUrl = await uploadToR2(processedBuffer, key, outType);
        return { publicUrl, key };
    } catch (error) {
        throw new Error('Rasm qayta ishlanmadi: ' + error.message);
    } finally {
        if (pipeline) pipeline.destroy();
    }
}

module.exports = { processAndUploadAvatar, mediaDurationSeconds, MAX_SIZE, MAX_SECONDS };
