// ============================================================
// SUBJECT CATEGORY (Fan kategoriyasini aniqlash)
// ============================================================

const IT_KEYWORDS = ['it', 'program', 'dastur', 'web', 'mobile', 'python', 'javascript', 'java', 'kompyuter', 'computer', 'kod', 'code', 'frontend', 'backend', 'fullstack', 'react', 'node', 'flutter', 'android', 'ios', 'devops', 'cyber', 'data'];
const TIL_KEYWORDS = ['ingliz', 'english', 'rus', 'russian', 'nemis', 'german', 'fransuz', 'french', 'arab', 'koreys', 'yapon', 'xitoy', 'til', 'language', 'ielts', 'cefr', 'general', 'speaking', 'grammar'];

function getSubjectCategory(subjectName) {
    if (!subjectName) return 'boshqa';
    const lower = String(subjectName).toLowerCase();
    for (const kw of IT_KEYWORDS) if (lower.includes(kw)) return 'it';
    for (const kw of TIL_KEYWORDS) if (lower.includes(kw)) return 'til';
    return 'boshqa';
}

module.exports = { getSubjectCategory, IT_KEYWORDS, TIL_KEYWORDS };
