// A client with no login: the CFO adds them to look at their workbook screens. Nothing is emailed and no
// login is made. The database here is a stand-in that only knows insert and delete, so any attempt to create
// a login or send mail (db.auth...) would throw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeEnv } from './fixtures/fakeQuickBooks.js';

fakeEnv();
const { addClientWithoutLogin, isNoLoginEmail, NO_LOGIN_DOMAIN } = await import('../partner/clientAccess.js');

function standIn({ failClientRow = false } = {}) {
  const rows = { users: [], partner_clients: [] };
  const deleted = [];
  return {
    rows,
    deleted,
    from(table) {
      return {
        insert(row) {
          if (table === 'partner_clients' && failClientRow) {
            return { select: () => ({ single: async () => ({ data: null, error: new Error('no room') }) }) };
          }
          rows[table].push(row);
          const result = { data: { id: 'row-1', ...row }, error: null };
          return { then: (ok) => ok(result), select: () => ({ single: async () => result }) };
        },
        delete() {
          return { eq: async (column, value) => { deleted.push([table, column, value]); rows[table] = rows[table].filter((r) => r[column] !== value); return { error: null }; } };
        },
      };
    },
  };
}

test('adding a client with no login makes a profile and a client row, and no login', async () => {
  const db = standIn();
  const out = await addClientWithoutLogin('partner-1', { client_name: ' Anneliese Vance ', business_name: 'Be Present Advertising' }, db);

  assert.equal(db.rows.users.length, 1);
  const profile = db.rows.users[0];
  assert.match(profile.id, /^[0-9a-f-]{36}$/);
  assert.equal(profile.email, `client-${profile.id}@${NO_LOGIN_DOMAIN}`);      // an address that cannot receive mail
  assert.ok(isNoLoginEmail(profile.email));
  assert.equal(profile.user_type, 'client');
  assert.equal(profile.managed_by_partner_id, 'partner-1');
  assert.equal(profile.full_name, 'Anneliese Vance');

  assert.deepEqual(db.rows.partner_clients, [{
    partner_id: 'partner-1', client_user_id: profile.id, client_name: 'Anneliese Vance', business_name: 'Be Present Advertising', status: 'active',
  }]);
  assert.equal(out.no_login, true);
  assert.equal(out.client_user_id, profile.id);
});

test('a business name alone is enough; nothing at all is refused', async () => {
  const db = standIn();
  await addClientWithoutLogin('partner-1', { business_name: 'Be Present Advertising' }, db);
  assert.equal(db.rows.partner_clients[0].client_name, 'Be Present Advertising');
  await assert.rejects(() => addClientWithoutLogin('partner-1', { client_name: '  ' }, standIn()), /required/);
});

test('if the client row cannot be made, the profile is taken back out', async () => {
  const db = standIn({ failClientRow: true });
  await assert.rejects(() => addClientWithoutLogin('partner-1', { client_name: 'A' }, db), /no room/);
  assert.equal(db.rows.users.length, 0);
  assert.equal(db.deleted.length, 1);
});

test('only the no-login address counts as no login', () => {
  assert.equal(isNoLoginEmail('client-123@no-login.invalid'), true);
  assert.equal(isNoLoginEmail('jane@smithplumbing.com'), false);
  assert.equal(isNoLoginEmail('no-login.invalid@gmail.com'), false);
  assert.equal(isNoLoginEmail(null), false);
});
