// ============================================================
// CLOUDFLARE R2 CONFIGURATION - SUPABASE VERSIYA
// ⭐ Render loglarida ulangan yoki ulanmaganligini ko'rsatadi
// ⭐ R2 o'zgarishsiz — faqat rasm URL Supabase da saqlanadi
// ============================================================

const { S3Client, PutObjectCommand, DeleteObjectCommand, HeadBucketCommand } = require('@aws-sdk/client-s3');

function validateR2Config() {
    const required = [
        'R2_ACCESS_KEY_ID',
        'R2_SECRET_ACCESS_KEY',
        'R2_ACCOUNT_ID',
        'R2_BUCKET_NAME',
        'R2_PUBLIC_URL'
    ];

    const missing = required.filter(key => !process.env[key]);

    if (missing.length > 0) {
        console.error('═══════════════════════════════════════════════════');
        console.error('❌ CLOUDFLARE R2 ULANMAGAN!');
        console.error('═══════════════════════════════════════════════════');
        console.error('📌 Yetishmayotgan ENV o\'zgaruvchilar:');
        missing.forEach(key => console.error(`   ❌ ${key}`));
        console.error('═══════════════════════════════════════════════════');
        return false;
    }

    console.log('═══════════════════════════════════════════════════');
    console.log('✅ CLOUDFLARE R2 ENV O\'ZGARUVCHILARI TOPILDI');
    console.log('═══════════════════════════════════════════════════');
    console.log(`   📦 Bucket: ${process.env.R2_BUCKET_NAME}`);
    console.log(`   🌐 Public URL: ${process.env.R2_PUBLIC_URL}`);
    console.log(`   🆔 Account ID: ${process.env.R2_ACCOUNT_ID.substring(0, 8)}...`);
    console.log('═══════════════════════════════════════════════════');
    return true;
}

const isR2Configured = validateR2Config();

let R2 = null;
let BUCKET_NAME = null;
let PUBLIC_URL = null;

if (isR2Configured) {
    try {
        R2 = new S3Client({
            region: 'auto',
            endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
            credentials: {
                accessKeyId: process.env.R2_ACCESS_KEY_ID,
                secretAccessKey: process.env.R2_SECRET_ACCESS_KEY
            }
        });

        BUCKET_NAME = process.env.R2_BUCKET_NAME;
        PUBLIC_URL = process.env.R2_PUBLIC_URL;

        console.log('✅ CLOUDFLARE R2 CLIENT YARATILDI');
    } catch (error) {
        console.error('❌ CLOUDFLARE R2 CLIENT YARATISHDA XATOLIK:', error.message);
        R2 = null;
    }
}

async function checkR2Connection() {
    if (!R2) {
        console.log('⚠ Cloudflare R2: CLIENT YO\'Q — rasm yuklash ishlamaydi');
        return false;
    }

    try {
        console.log('🔄 Cloudflare R2 ulanish tekshirilmoqda...');
        await R2.send(new HeadBucketCommand({ Bucket: BUCKET_NAME }));
        console.log('═══════════════════════════════════════════════════');
        console.log('✅ CLOUDFLARE R2 ULANDI!');
        console.log('═══════════════════════════════════════════════════');
        console.log(`   📦 Bucket: ${BUCKET_NAME}`);
        console.log(`   🌐 Public URL: ${PUBLIC_URL}`);
        console.log(`   🚀 Rasm yuklashga tayyor!`);
        console.log('═══════════════════════════════════════════════════');
        return true;
    } catch (error) {
        console.error('═══════════════════════════════════════════════════');
        console.error('❌ CLOUDFLARE R2 ULANMADI!');
        console.error('═══════════════════════════════════════════════════');
        console.error('📌 Xatolik:', error.message);
        console.error('═══════════════════════════════════════════════════');
        return false;
    }
}

async function uploadToR2(buffer, key, contentType = 'image/jpeg') {
    if (!R2) {
        throw new Error('Cloudflare R2 ulanmagan! ENV o\'zgaruvchilarni tekshiring.');
    }

    try {
        const command = new PutObjectCommand({
            Bucket: BUCKET_NAME,
            Key: key,
            Body: buffer,
            ContentType: contentType,
            CacheControl: 'public, max-age=31536000'
        });

        await R2.send(command, { abortSignal: AbortSignal.timeout(20000) });
        const publicUrl = `${PUBLIC_URL}/${key}`;
        console.log(`✅ R2 ga yuklandi: ${key}`);
        return publicUrl;
    } catch (error) {
        console.error('❌ R2 yuklash xatosi:', error.message);
        throw new Error('R2 yuklashda xatolik: ' + error.message);
    }
}

async function deleteFromR2(key) {
    if (!R2 || !key) return;

    try {
        const command = new DeleteObjectCommand({
            Bucket: BUCKET_NAME,
            Key: key
        });
        await R2.send(command, { abortSignal: AbortSignal.timeout(10000) });
        console.log(`🗑 R2 dan o'chirildi: ${key}`);
    } catch (error) {
        console.error('❌ R2 o\'chirish xatosi:', error.message);
    }
}

function extractKeyFromUrl(url) {
    if (!url || !PUBLIC_URL || !url.includes(PUBLIC_URL)) return null;
    return url.replace(`${PUBLIC_URL}/`, '');
}

module.exports = {
    R2,
    uploadToR2,
    deleteFromR2,
    extractKeyFromUrl,
    checkR2Connection,
    isR2Configured: () => !!R2,
    BUCKET_NAME,
    PUBLIC_URL
};
