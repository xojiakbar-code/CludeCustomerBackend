// ============================================================
// AI CONTROLLER - GROQ API BILAN
// ============================================================

const axios = require('axios');

const GROQ_API_KEY = process.env.GROQ_API_KEY || process.env.AI_API_KEY;
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';

async function analyzeData(req, res) {
    try {
        if (!GROQ_API_KEY) {
            console.error('Missing AI API key in environment (GROQ_API_KEY or AI_API_KEY)');
            return res.status(500).json({ success: false, message: 'Server AI configuration missing' });
        }
        const { data, prompt } = req.body;
        
        if (!data) {
            return res.status(400).json({
                success: false,
                message: 'Ma\'lumotlar topilmadi'
            });
        }
        
        const response = await axios.post(GROQ_API_URL, {
            model: 'mixtral-8x7b-32768',
            messages: [
                {
                    role: 'system',
                    content: 'Siz Admin Customer tizimi uchun yordamchi. Ma\'lumotlarni tahlil qilib, qisqa va foydali xulosa chiqaring.'
                },
                {
                    role: 'user',
                    content: prompt
                }
            ],
            temperature: 0.7,
            max_tokens: 500
        }, {
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${GROQ_API_KEY}`
            }
        });
        
        const analysis = response.data.choices[0]?.message?.content || 'Tahlil qilishda xatolik yuz berdi.';
        
        res.json({
            success: true,
            analysis: analysis
        });
    } catch (error) {
        console.error('AI analiz xatosi:', error.message);
        res.status(500).json({
            success: false,
            message: 'AI analiz xatosi',
            analysis: 'Hozircha tahlil qilish imkoni yo\'q. Keyinroq urinib ko\'ring.'
        });
    }
}

module.exports = {
    analyzeData
};