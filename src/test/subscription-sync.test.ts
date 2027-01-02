import { it, expect, vi, beforeEach } from 'vitest';
import type Stripe from 'stripe';
const { restaurant, updates, read } = vi.hoisted(() => ({
 restaurant: { stripe_customer_id: 'cus_owner', stripe_subscription_id: null as string | null, subscription_status: 'trialing' },
 updates: vi.fn(), read: vi.fn(),
}));
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: { from: () => ({
 select: () => ({ eq: () => ({ single: () => ({ throwOnError: async () => { read(); return { data: restaurant }; } }) }) }),
 update: (fields: unknown) => { updates(fields); const q = { eq: () => q, throwOnError: async () => ({}) }; return q; },
}) } }));
import { syncSubscription } from '../lib/subscription.server';
const sub = { id:'sub_one', customer:'cus_owner', status:'active', metadata:{ restaurant_id:'tenant' }, items:{ data:[{ quantity:1, price:{ id:'price_starter', currency:'aud', unit_amount:14900, recurring:{ interval:'month', interval_count:1 } } }] }, trial_end:null } as unknown as Stripe.Subscription;
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('STRIPE_PRICE_STARTER','price_starter'); restaurant.stripe_customer_id='cus_owner'; restaurant.stripe_subscription_id=null; restaurant.subscription_status='trialing'; });
it.each(['trialing','active','past_due','canceled'])('synchronizes %s from verified current subscription', async status => {
 await syncSubscription({ ...sub, status } as Stripe.Subscription); expect(updates).toHaveBeenCalledWith(expect.objectContaining({ subscription_status:status, subscription_plan:'starter', stripe_subscription_id:'sub_one' }));
});
it('rejects subscription/customer cross-restaurant mismatch', async () => {
 restaurant.stripe_customer_id='cus_other'; await expect(syncSubscription(sub)).rejects.toThrow('customer mismatch'); expect(updates).not.toHaveBeenCalled();
});
it('rejects unrelated subscription references and unknown prices', async () => {
 restaurant.stripe_subscription_id='sub_other'; restaurant.subscription_status='active'; await expect(syncSubscription(sub)).rejects.toThrow('reference mismatch');
 vi.stubEnv('STRIPE_PRICE_STARTER','price_unknown'); await expect(syncSubscription(sub)).rejects.toThrow('Unrecognized'); expect(updates).not.toHaveBeenCalled();
});
