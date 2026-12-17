const test=require('node:test'); const assert=require('node:assert');
const {mediaDurationSeconds}=require('../utils/avatarUpload');
test('mp4 mvhd duration',()=>{const b=Buffer.alloc(64);b.write('mvhd',4);b.writeUInt32BE(1000,20);b.writeUInt32BE(25000,24);assert.strictEqual(mediaDurationSeconds(b,'video/mp4'),25);});
test('gif delays',()=>{const b=Buffer.from([0x21,0xf9,4,0,100,0,0,0,0x21,0xf9,4,0,50,0,0,0]);assert.strictEqual(mediaDurationSeconds(b,'image/gif'),1.5);});
