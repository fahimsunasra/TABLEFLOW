import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(
  "create extension pgcrypto; create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions; create function auth.uid() returns uuid language sql as $$select '11111111-1111-1111-1111-111111111111'::uuid$$; create function auth.role() returns text language sql as $$select 'authenticated'::text$$; create publication supabase_realtime;",
);
const dir = "drizzle/migrations/";
for (const file of fs
  .readdirSync(dir)
  .filter((x) => x.endsWith(".sql"))
  .sort()) {
  try {
    await db.exec(fs.readFileSync(dir + file, "utf8"));
  } catch (e) {
    console.log(file, e.message, e.position);
    process.exit(1);
  }
}
console.log("migrated");
import assert from "node:assert/strict";
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const { id: r } = await one(
  "insert into restaurants(name,slug) values('Test','tf-test') returning id",
);
const { id: t } = await one(
  "insert into tables(restaurant_id,table_number) values($1,'7') returning id",
  [r],
);
const visit = async (total) => {
  const b = await one(
    "insert into reservations(restaurant_id,table_id,customer_name,customer_email,booking_date,arrival_time,status) values($1,$2,'Alex','alex@example.org',current_date,'13:00','seated') returning id,guest_token",
    [r, t],
  );
  await one(
    "insert into orders(restaurant_id,table_id,reservation_id,order_number,total_amount,subtotal) values($1,$2,$3,1,$4,$4)",
    [r, t, b.id, total],
  );
  return b;
};
const b = await visit(20);
const pay = (amount, method, id = b.id) =>
  one("select counter_payment($1,$2,$3,$4)", [t, id, amount, method]);
await assert.rejects(pay(20, "Cash"), /Access denied/);
await one(
  "insert into staff_members(user_id,restaurant_id,full_name,role) values(auth.uid(),$1,'Test','owner')",
  [r],
);
await one(
  "insert into retention(restaurant_id,points_rate,events) values($1,1,'{thanks}')",
  [r],
);
await one(
  "insert into promotions(restaurant_id,title,code,discount_value) values($1,'Test','TEST',10)",
  [r],
);
await one("select apply_offer($1,$2,'TEST',false)", [b.id, b.guest_token]);
await assert.rejects(pay(20, "Cash"), /Bill changed/);
await assert.rejects(pay(18, "Rounding Adjustment"), /Invalid waiver/);
await pay(18, "EFTPOS");
await assert.rejects(pay(18, "Cash"));
assert.equal(
  (await one("select status from tables where id=$1", [t])).status,
  "cleaning",
);
assert.equal(
  Number(
    (await one("select balance_due from reservations where id=$1", [b.id]))
      .balance_due,
  ),
  0,
);
assert.equal(
  (
    await one("select loyalty_points from customers where restaurant_id=$1", [
      r,
    ])
  ).loyalty_points,
  18,
);
const small = await visit(0.49);
await pay(0.49, "Rounding Adjustment", small.id);
const card = await visit(90);
await one(
  "insert into checkout_attempts(id,restaurant_id,reservation_id,kind,cents,expires_at) values('cs_1',$1,$2,'balance',9000,now()+interval '1 hour')",
  [r, card.id],
);
await one("update orders set total_amount=100 where reservation_id=$1", [
  card.id,
]);
await assert.rejects(pay(100, "Cash", card.id), /Online checkout/);
await db.exec(
  "select capture_checkout('cs_1');select capture_checkout('cs_1');",
);
await pay(10, "Cash", card.id);
assert.equal(
  (
    await one(
      "select count(*)::int n from payment_ledger where restaurant_id=$1",
      [r],
    )
  ).n,
  4,
);
console.log(
  await one("select restaurant_report($1,current_date,current_date+1)", [r]),
);
const pre = await one(
  "insert into reservations(restaurant_id,table_id,customer_name,booking_date,arrival_time) values($1,$2,'Preorder',current_date,'12:00') returning id,guest_token",
  [r, t],
);
await one(
  "insert into orders(restaurant_id,table_id,reservation_id,order_number,order_type,total_amount,subtotal) values($1,$2,$3,22,'eta_preorder',60,60)",
  [r, t, pre.id],
);
await assert.rejects(
  one("update reservations set status='seated' where id=$1", [pre.id]),
  /2 km/,
);
await db.exec(
  "create or replace function auth.role() returns text language sql as $$select 'service_role'::text$$",
);
await one("select settle_deposit($1,30,'cs_pre')", [pre.id]);
await one(
  "update reservations set is_proximity_verified=true,status='seated' where id=$1",
  [pre.id],
);
await db.exec(
  "create or replace function auth.role() returns text language sql as $$select 'authenticated'::text$$;set role authenticated",
);
await pay(30, "Cash", pre.id);
await db.exec("reset role");
assert.equal(
  (await one("select guest_track($1,$2) as track", [pre.id, pre.guest_token]))
    .track.status,
  "completed",
);
await one(
  "insert into promotions(restaurant_id,title,automatic,discount_value) values($1,'Lunch',true,20)",
  [r],
);
const auto = await visit(50);
assert.equal(
  Number(
    (await one("select balance_due from reservations where id=$1", [auto.id]))
      .balance_due,
  ),
  40,
);
await pay(40, "Cash", auto.id);
assert.ok((await one("select count(*)::int n from claim_delivery()")).n > 0);
const {id:other}=await one("insert into restaurants(name,slug) values('Other','other-test') returning id")
await one("insert into payment_ledger(restaurant_id,method,amount) values($1,'Cash',5)",[other])
await db.exec("set role authenticated")
assert.equal((await one("select count(*)::int n from payment_ledger where restaurant_id=$1",[other])).n,0)
await assert.rejects(one("select restaurant_report($1,current_date,current_date+1)",[other]),/Access denied/)
await db.exec("reset role")
const item=await one("insert into menu_items(restaurant_id,name,price) values($1,'Salad',10) returning id",[r])
await one("select qr_contact('tf-test','7',$1::jsonb,'','qr@example.org')",[JSON.stringify([{menu_item_id:item.id,quantity:1}])])
await one("select counter_payment($1,null,11,'EFTPOS')",[t])
assert.equal(Number((await one("select lifetime_spend from customers where email='qr@example.org'")).lifetime_spend),11)
console.log("Database smoke checks passed");
await db.close();
