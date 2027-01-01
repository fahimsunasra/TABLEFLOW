// @vitest-environment node
import { beforeAll, afterAll, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFileSync, readdirSync } from "node:fs";
const db = new PGlite({ extensions: { pgcrypto } });
const uid = "11111111-1111-1111-1111-111111111111";
let rid: string, tid: string;
async function one(sql: string, params: unknown[] = []) {
  return (await db.query<Record<string, any>>(sql, params)).rows[0]!;
}
async function visit(total: number, deposit = 0) {
  const b = await one("insert into reservations(restaurant_id,table_id,customer_name,booking_date,arrival_time,status) values($1,$2,'Phase 1',current_date,'13:00','seated') returning id,guest_token", [rid, tid]);
  await one("insert into orders(restaurant_id,table_id,reservation_id,order_number,total_amount,subtotal) values($1,$2,$3,1,$4,$4)", [rid, tid, b['id'], total]);
  if (deposit) {
    await db.exec("create or replace function auth.role() returns text language sql as $$select 'service_role'::text$$");
    await one("select settle_deposit($1,$2,$3)", [b['id'], deposit, "cs_dep_" + b['id']]);
    await db.exec("create or replace function auth.role() returns text language sql as $$select 'authenticated'::text$$");
  }
  return b;
}
const pay = (id: string | null, amount: number, method: string) => one("select counter_payment($1,$2,$3,$4)", [tid, id, amount, method]);
beforeAll(async () => {
  await db.exec(`create extension pgcrypto; create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions; create function auth.uid() returns uuid language sql as $$select '${uid}'::uuid$$; create function auth.role() returns text language sql as $$select 'authenticated'::text$$; create publication supabase_realtime;`);
  for (const file of readdirSync('drizzle/migrations').filter(x => x.endsWith('.sql') && (Number(x.slice(0,4)) <= 14 || x.includes('phase1_connect_counter_ledger'))).sort()) await db.exec(readFileSync('drizzle/migrations/' + file, 'utf8'));
  rid = (await one("insert into restaurants(name,slug) values('Phase 1','phase1') returning id"))['id'];
  tid = (await one("insert into tables(restaurant_id,table_number) values($1,'1') returning id", [rid]))['id'];
  await one("insert into staff_members(user_id,restaurant_id,full_name,role) values($1,$2,'Staff','owner')", [uid, rid]);
}, 60000);
afterAll(async () => db.close());
it.each(['EFTPOS','Cash'])('settles %s after deducting the paid deposit, closes guest tracking and cleans the table', async method => {
  const b = await visit(100, 50);
  await pay(b['id'], 50, method);
  const r = await one("select status,balance_due,balance_paid_amount from reservations where id=$1", [b['id']]);
  expect(r['status']).toBe('completed'); expect(Number(r['balance_due'])).toBe(0); expect(Number(r['balance_paid_amount'])).toBe(50);
  expect((await one("select status from tables where id=$1", [tid]))['status']).toBe('cleaning');
  expect((await one("select guest_track($1,$2) as track", [b['id'], b['guest_token']]))['track'].status).toBe('completed');
  expect(Number((await one("select amount from payment_ledger where reservation_id=$1 and method=$2", [b['id'], method]))['amount'])).toBe(50);
});
it.each([0.01,0.49])('waives a %s balance without claiming cash was received', async amount => {
  const b = await visit(amount); await pay(b['id'],amount,'Rounding Adjustment');
  expect(Number((await one("select balance_adjustment from reservations where id=$1", [b['id']]))['balance_adjustment'])).toBe(amount);
});
it('rejects waivers of 50 cents and stale bill amounts', async () => {
  const b = await visit(0.5); await expect(pay(b['id'],0.5,'Rounding Adjustment')).rejects.toThrow('Invalid waiver');
  await expect(pay(b['id'],0.49,'Cash')).rejects.toThrow('Bill changed');
});
it('preserves partial online settlement and prevents duplicate collection while checkout is open', async () => {
  const b = await visit(90);
  await one("insert into checkout_attempts(id,restaurant_id,reservation_id,kind,cents,expires_at) values($1,$2,$3,'balance',9000,now()+interval '1 hour')", ['cs_partial',rid,b['id']]);
  await one("update orders set total_amount=100 where reservation_id=$1", [b['id']]);
  await expect(pay(b['id'],100,'Cash')).rejects.toThrow('Online checkout');
  await db.exec("select capture_checkout('cs_partial'); select capture_checkout('cs_partial');");
  expect(Number((await one("select balance_due from reservations where id=$1", [b['id']]))['balance_due'])).toBe(10);
  await pay(b['id'],10,'Cash');
  expect(Number((await one("select count(*) n from payment_ledger where session_id='cs_partial'"))['n'])).toBe(1);
});
it('rejects other restaurant settlement and hides its ledger through RLS', async () => {
  const other = (await one("insert into restaurants(name,slug) values('Other','phase1-other') returning id"))['id'];
  const table = (await one("insert into tables(restaurant_id,table_number) values($1,'2') returning id", [other]))['id'];
  await one("insert into payment_ledger(restaurant_id,method,amount) values($1,'Cash',5)", [other]);
  await expect(one("select counter_payment($1,null,5,'Cash')", [table])).rejects.toThrow('Access denied');
  await db.exec('set role authenticated');
  try { expect(Number((await one("select count(*) n from payment_ledger where restaurant_id=$1", [other]))['n'])).toBe(0); }
  finally { await db.exec('reset role'); }
});
it('prevents staff from editing Stripe readiness or settlement fields directly', async () => {
  const b = await visit(10);
  await db.exec('set role authenticated');
  try {
    await expect(one("update restaurants set stripe_onboarding_complete=true where id=$1", [rid])).rejects.toThrow('server managed');
    await expect(one("update reservations set balance_due=0 where id=$1", [b['id']])).rejects.toThrow('server managed');
    await expect(one("insert into payment_ledger(restaurant_id,method,amount) values($1,'Cash',10)", [rid])).rejects.toThrow();
  } finally { await db.exec('reset role'); }
});
