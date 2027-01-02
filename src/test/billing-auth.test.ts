import { it, expect, vi } from 'vitest';
const { member, stripe } = vi.hoisted(() => ({ member: { role: null as string | null }, stripe: vi.fn() }));
vi.mock('@tanstack/react-start', () => ({ createServerFn: () => { const chain = { middleware: () => chain, validator: () => chain, handler: (fn: unknown) => fn }; return chain; } }));
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: {} }));
vi.mock('../lib/stripe.server', () => ({ stripeClient: stripe }));
import { billing } from '../lib/billing.functions';
const context = { userId:'user', supabase: { from: () => { const q = { select: () => q, eq: () => q, single: async () => ({ data:member.role ? { role:member.role } : null }) }; return q; } } };
it('explains missing membership before ever calling Stripe', async () => {
 member.role=null; await expect((billing as unknown as (args: unknown) => Promise<unknown>)({ context, data:{ id:'tenant',action:'starter' } })).rejects.toThrow('not linked'); expect(stripe).not.toHaveBeenCalled();
});
it('denies manager billing without calling Stripe', async () => {
 member.role='manager'; await expect((billing as unknown as (args: unknown) => Promise<unknown>)({ context, data:{ id:'tenant',action:'portal' } })).rejects.toThrow('Only the restaurant owner'); expect(stripe).not.toHaveBeenCalled();
});
