// Qurilma sessiyalari: yozish/ro'yxat/bekor qilish sof mantiq testi
const assert = require('assert');
const {
    parseUserAgent, clientIp, isPrivateIp, ipQuality, geoLookup, geoLookupDetailed, legacySessionId,
    upsertSession, revokeSessions, isRevoked, pruneSessions, MAX_SESSIONS
} = require('../utils/deviceSessions');

let passed = 0;
function t(name, fn) { return Promise.resolve().then(fn).then(() => { passed++; console.log('ok -', name); }); }

(async () => {
    await t('UA parse: Chrome Windows desktop', () => {
        const ua = parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36');
        assert.strictEqual(ua.browser, 'Chrome');
        assert.strictEqual(ua.os, 'Windows 10/11');
        assert.strictEqual(ua.deviceType, 'desktop');
        assert.strictEqual(ua.deviceName, 'Chrome (Kompyuter)');
    });
    await t('UA parse: Android telefon / iPhone', () => {
        const a = parseUserAgent('Mozilla/5.0 (Linux; Android 14; SM-A325F) AppleWebKit Chrome/120 Mobile Safari/537.36');
        assert.strictEqual(a.deviceType, 'phone');
        assert.strictEqual(a.os, 'Android 14');
        const i = parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Safari/604.1');
        assert.strictEqual(i.deviceType, 'phone');
        assert.strictEqual(i.browser, 'Safari');
    });
    await t('clientIp: x-forwarded-for birinchi, ::ffff tozalanadi', () => {
        assert.strictEqual(clientIp({ headers: { 'x-forwarded-for': '84.54.1.2, 10.0.0.1' } }), '84.54.1.2');
        assert.strictEqual(clientIp({ headers: {}, ip: '::ffff:84.54.1.2' }), '84.54.1.2');
    });
    await t('isPrivateIp', () => {
        assert.ok(isPrivateIp('192.168.1.5') && isPrivateIp('10.0.0.1') && isPrivateIp('::1') && isPrivateIp('172.16.0.9'));
        assert.ok(!isPrivateIp('84.54.1.2') && !isPrivateIp('2a06:98c0:3600::103'));
    });
    await t('geo: xususiy IP -> Mahalliy tarmoq, ochiq IP -> shahar, davlat', async () => {
        assert.strictEqual(await geoLookup('192.168.0.2'), 'Mahalliy tarmoq');
        const fakeFetch = async () => ({ json: async () => ({ status: 'success', city: 'Tashkent', country: 'Uzbekistan' }) });
        assert.strictEqual(await geoLookup('84.54.9.9', fakeFetch), "Tashkent, O'zbekiston");
    });
    await t('legacy id barqaror', () => {
        assert.strictEqual(legacySessionId('tok'), legacySessionId('tok'));
        assert.notStrictEqual(legacySessionId('tok'), legacySessionId('tok2'));
    });
    await t('upsert: yangi qo\'shiladi, mavjud yangilanadi, nom saqlanadi', () => {
        let list = upsertSession([], { id: 'a', deviceName: 'Chrome (Kompyuter)', ip: '1.1.1.1', location: 'Toshkent' }, new Date('2026-12-16T10:00:00Z'));
        assert.strictEqual(list.length, 1);
        list[0].name = 'Mening noutbukim';
        list = upsertSession(list, { id: 'a', deviceName: 'Chrome (Kompyuter)', ip: '2.2.2.2', location: null }, new Date('2026-12-16T12:00:00Z'));
        assert.strictEqual(list.length, 1);
        assert.strictEqual(list[0].name, 'Mening noutbukim');
        assert.strictEqual(list[0].ip, '2.2.2.2');
        assert.strictEqual(list[0].location, 'Toshkent'); // eski joylashuv qoladi
        assert.strictEqual(list[0].firstSeen, '2026-12-16T10:00:00.000Z');
        assert.strictEqual(list[0].lastSeen, '2026-12-16T12:00:00.000Z');
    });
    await t('prune: 90 kundan eski chiqadi, cap 20, joriy qoladi', () => {
        const now = Date.now();
        const old = { id: 'old', lastSeen: new Date(now - 100 * 864e5).toISOString() };
        const many = Array.from({ length: 30 }, (_, i) => ({ id: 's' + i, lastSeen: new Date(now - i * 1000).toISOString() }));
        const pruned = pruneSessions([old, ...many], 's29', now);
        assert.strictEqual(pruned.length, MAX_SESSIONS);
        assert.ok(!pruned.some(s => s.id === 'old'));
        assert.ok(pruned.some(s => s.id === 's29'));
    });
    await t('revoke: ro\'yxatdan chiqadi + bekor qilingan deb belgilanadi, boshqalar tegilmaydi', () => {
        const settings = {
            telegramBotToken: 'enc',
            deviceSessions: [{ id: 'a' }, { id: 'b' }],
            revokedSessions: []
        };
        const next = revokeSessions(settings, ['a']);
        assert.deepStrictEqual(next.deviceSessions.map(s => s.id), ['b']);
        assert.ok(isRevoked(next, 'a'));
        assert.ok(!isRevoked(next, 'b'));
        assert.strictEqual(next.telegramBotToken, 'enc'); // boshqa sozlamalar saqlanadi
    });
    await t('b83 merge: ochiq IPv4+geo WARP IPv6 bilan ustiga yozilmaydi, lastSeen yangilanadi', () => {
        let list = upsertSession([], { id: 'a', ip: '84.54.1.2', location: "Toshkent, O'zbekiston", locationCity: 'Toshkent', locationCountry: "O'zbekiston" }, new Date('2026-12-16T10:00:00Z'));
        list = upsertSession(list, { id: 'a', ip: '2a06:98c0:3600::103', location: 'London, United Kingdom', locationCity: 'London', locationCountry: 'United Kingdom' }, new Date('2026-12-16T19:00:00Z'));
        assert.strictEqual(list[0].ip, '84.54.1.2');
        assert.strictEqual(list[0].location, "Toshkent, O'zbekiston");
        assert.strictEqual(list[0].locationCity, 'Toshkent');
        assert.strictEqual(list[0].firstSeen, '2026-12-16T10:00:00.000Z');
        assert.strictEqual(list[0].lastSeen, '2026-12-16T19:00:00.000Z');
    });
    await t('b83 merge: IPv6 dan IPv4 ga yaxshilanadi, geo noma\'lum bo\'lsa eski joy qoladi', () => {
        let list = upsertSession([], { id: 'a', ip: '2a06:98c0:3600::103', location: 'London, United Kingdom' }, new Date('2026-12-16T10:00:00Z'));
        list = upsertSession(list, { id: 'a', ip: '84.54.1.2', location: null }, new Date('2026-12-16T11:00:00Z'));
        assert.strictEqual(list[0].ip, '84.54.1.2');
        assert.strictEqual(list[0].location, 'London, United Kingdom');
        assert.ok(ipQuality('84.54.1.2') > ipQuality('2a06:98c0:3600::103'));
        assert.ok(ipQuality('2a06:98c0:3600::103') > ipQuality('192.168.1.2'));
    });
    await t('b83 geo detailed: city/country/label', async () => {
        const fakeFetch = async () => ({ json: async () => ({ status: 'success', city: 'Andijan', country: 'Uzbekistan' }) });
        const g = await geoLookupDetailed('84.54.7.7', fakeFetch);
        assert.deepStrictEqual(g, { city: 'Andijan', country: "O'zbekiston", label: "Andijan, O'zbekiston" });
    });
    console.log(`\n${passed}/12 test o'tdi`);
})().catch(e => { console.error(e); process.exit(1); });
