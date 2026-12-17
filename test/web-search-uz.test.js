const assert=require('assert');
const {webVariants,fixUzTypos}=require('../services/webSearch');
assert.strictEqual(fixUzTypos('buloqboshi tuani hokimi kim'),'buloqboshi tumani hokimi kim');
const v=webVariants('Andijon viloyati buloqboshi tuani hokimi kim');
assert.ok(v[0].includes('tumani'));
assert.ok(v.some(x=>x.includes('hokimligi rahbariyat')));
assert.ok(v.some(x=>x.includes('site:gov.uz')));
assert.ok(v.some(x=>x.includes('site:kun.uz')));
console.log('web-search-uz ok',v);
