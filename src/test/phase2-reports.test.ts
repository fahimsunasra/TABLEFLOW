// @vitest-environment node
import { beforeAll, afterAll, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFileSync, readdirSync } from "node:fs";
const db = new PGlite({ extensions: { pgcrypto } });
const uid = '11111111-1111-1111-1111-111111111111';
let rid: string;
async function one(sql: string, params: unknown[] = []) {
  return (await db.query<Record<string, any>>(sql, params)).rows[0]!;
}
const report = () => one("select restaurant_report($1,'2027-01-02','2027-01-03') as r", [rid]).then(x => x['r']);
beforeAll(async () => {
  await db.exec(`create extension pgcrypto; create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions; create function auth.uid() returns uuid language sql as $$select '${uid}'::uuid$$; create function auth.role() returns text language sql as $$select 'service_role'::text$$; create publication supabase_realtime;`);
  for (const file of readdirSync('drizzle/migrations').filter(x => x.endsWith('.sql') && (Number(x.slice(0,4)) <= 14 || Number(x.slice(0,4)) >= 19)).sort()) await db.exec(readFileSync('drizzle/migrations/' + file,'utf8'));
  rid = (await one("insert into restaurants(name,slug) values('Phase 2','phase2') returning id"))['id'];
  await one("insert into staff_members(user_id,restaurant_id,full_name,role) values($1,$2,'Owner','owner')", [uid,rid]);
  const visit = (await one("insert into reservations(restaurant_id,customer_name,booking_date,arrival_time,party_size,status) values($1,'Report','2027-01-02','13:00',2,'completed') returning id", [rid]))['id'];
  await one("update reservations set deposit_paid=true,seated_at='2027-01-02T02:00Z',closed_at='2027-01-02T03:00Z' where id=$1", [visit]);
  const order = (await one("insert into orders(restaurant_id,reservation_id,order_number,total_amount,subtotal,discount_amount,order_type,created_at) values($1,$2,1,100,100,10,'eta_preorder','2027-01-02T01:00Z') returning id", [rid,visit]))['id'];
  await one("insert into order_items(order_id,restaurant_id,name,quantity,unit_price) values($1,$2,'Dish',3,30)", [order,rid]);
  await one("insert into reservations(restaurant_id,customer_name,booking_date,arrival_time,status) values($1,'Cancel','2027-01-02','14:00','cancelled'),($1,'No show','2027-01-02','15:00','no_show')", [rid]);
  await one("insert into orders(restaurant_id,order_number,total_amount,subtotal,status,created_at) values($1,2,999,999,'cancelled','2027-01-02T01:00Z'),($1,3,999,999,'incoming','2027-01-03T01:00Z')", [rid]);
  await one("insert into payment_ledger(restaurant_id,method,amount,created_at) values($1,'Deposit',50,'2027-01-02T01:00Z'),($1,'Online Card',10,'2027-01-02T01:00Z'),($1,'EFTPOS',30,'2027-01-02T01:00Z'),($1,'Cash',10,'2027-01-02T01:00Z'),($1,'Rounding Adjustment',0.1,'2027-01-02T01:00Z')", [rid]);
}, 60000);
afterAll(async () => db.close());
it('reports gross revenue excluding cancelled orders and dates outside the local range', async () => expect((await report())['Gross revenue (AUD)']).toBe(110));
it('counts paid pre-order deposit collection and spend per completed cover', async () => {
  const r = await report(); expect(r['Deposits collected (%)']).toBe(100); expect(r['Spend per cover (AUD)']).toBe(50);
});
it('reports Stripe, EFTPOS and cash separately without counting rounding waivers as cash', async () => {
  const r = await report(); expect(r['Payments · Stripe Online']).toBe(60); expect(r['Payments · EFTPOS']).toBe(30); expect(r['Payments · Cash']).toBe(10); expect(r['Rounding adjustments (AUD)']).toBe(0.1);
});
it('reports turnover, completion, cancellation, no-show outcomes and top dish units', async () => {
  const r = await report(); expect(r['Turnover (minutes)']).toBe(60); expect(r['Completed (%)']).toBe(33.3); expect(r['Cancelled (%)']).toBe(33.3); expect(r['No-show (%)']).toBe(33.3); expect(r['Units · Dish']).toBe(3);
});
it('aggregates more than the API row cap', async () => {
  await one("insert into orders(restaurant_id,order_number,total_amount,subtotal,created_at) select $1,g,1,1,'2027-01-02T01:00Z' from generate_series(10,1110) g", [rid]);
  expect((await report())['Gross revenue (AUD)']).toBe(1211);
});
it('blocks unrelated restaurants, FOH and unauthenticated reports', async () => {
  const other = (await one("insert into restaurants(name,slug) values('Other','phase2-other') returning id"))['id'];
  await expect(one("select restaurant_report($1,'2027-01-02','2027-01-03')", [other])).rejects.toThrow('Access denied');
  await one("update staff_members set role='foh' where restaurant_id=$1", [rid]);
  await expect(report()).rejects.toThrow('Access denied');
  await one("update staff_members set role='owner' where restaurant_id=$1", [rid]);
  await db.exec('set role anon');
  try { await expect(report()).rejects.toThrow('permission denied'); } finally { await db.exec('reset role'); }
});
it('guards subscription fields and gives new restaurants exactly 30 trial days', async () => {
  const r = await one("select extract(epoch from trial_ends_at-now()) seconds from restaurants where id=$1", [rid]);
  expect(Number(r['seconds'])).toBeGreaterThan(2591900); expect(Number(r['seconds'])).toBeLessThanOrEqual(2592000);
  await db.exec('set role authenticated');
  try { await expect(one("update restaurants set subscription_status='active' where id=$1", [rid])).rejects.toThrow('server managed'); } finally { await db.exec('reset role'); }
});
it('records seating/completion clocks without resetting them on unrelated edits', async () => {
  const b = (await one("insert into reservations(restaurant_id,customer_name,booking_date,arrival_time,status) values($1,'Clock','2027-01-03','13:00','seated') returning id,seated_at", [rid]));
  expect(b['seated_at']).toBeTruthy();
  await one("update reservations set status='completed' where id=$1", [b['id']]);
  const result = await one("select seated_at,closed_at from reservations where id=$1", [b['id']]);
  expect(result['seated_at']).toEqual(b['seated_at']); expect(result['closed_at']).toBeTruthy();
});
