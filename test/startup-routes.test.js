// Startup guard: every route module must load without ReferenceError/TDZ.
// Regression: routes/telegram-account.js twice had a route block inserted
// above `const router = ...` (chats 6b94f15, media b63a435), crashing both
// backends on boot. This test fails before deploy instead.
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'dummy';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'dummy';
process.env.TOKEN_ENCRYPTION_KEY = process.env.TOKEN_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

test('telegram-account router loads and defines each route once', () => {
  const router = require('../routes/telegram-account');
  assert.equal(typeof router, 'function');
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'telegram-account.js'), 'utf8');
  const routerDecl = src.indexOf('const router =');
  const firstRoute = src.search(/^router\.(get|post|put|delete|use)\(/m);
  assert.ok(routerDecl >= 0 && firstRoute > routerDecl, 'route defined before router declaration');
  for (const route of ["'/media/:token'", "'/chats'", "'/diag'", "'/phone'", "'/code'"]) {
    const defs = (src.match(new RegExp('router\\.(?:get|post|put|delete)\\(' + route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
    assert.equal(defs, 1, route + ' must be defined exactly once');
  }
});

test('routes/index (all route modules) loads', () => {
  const index = require('../routes/index');
  assert.equal(typeof index, 'function');
});
