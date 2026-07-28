import type { VercelRequest, VercelResponse } from '@vercel/node';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://tolzqxflecqbjdefohom.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const ADMIN_CODE = process.env.ADMIN_CODE || 'joan123';
const PAYPAL_EMAIL = 'joanlazaro83@gmail.com';

async function supa(path: string, opts: RequestInit = {}): Promise<any> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...((opts.headers as Record<string, string>) || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${text}`);
  try { return JSON.parse(text); } catch { return text; }
}

async function handleData(_req: VercelRequest, res: VercelResponse) {
  let rows = await supa(`r3dmoon_state?key=eq.main&select=*`);
  let state = rows?.[0]?.state || {
    balance: 0, netGains: 0, totalWithdrawals: 0,
    bandcampSales: 0, bandcampSold: 0, appDownloads: 0, affiliateClicks: 0
  };
  res.json({
    ...state,
    paypalEmail: PAYPAL_EMAIL,
    bandcampUrl: 'https://joanakaredmoon.bandcamp.com',
    lastUpdated: rows?.[0]?.updated_at || new Date().toISOString()
  });
}

async function handleIncome(req: VercelRequest, res: VercelResponse) {
  const code = req.headers['x-admin-code'] as string;
  if (code !== ADMIN_CODE) return res.status(401).json({ error: 'Código inválido' });
  const { source, amount, description } = req.body || {};
  if (!source || !amount) return res.status(400).json({ error: 'source y amount requeridos' });

  const rows = await supa(`r3dmoon_state?key=eq.main&select=state`);
  const state = rows?.[0]?.state || {};
  state.netGains = (state.netGains || 0) + Number(amount);
  state.balance = (state.balance || 0) + Number(amount);
  if (source === 'bandcamp') state.bandcampSales = (state.bandcampSales || 0) + Number(amount);
  state.lastUpdated = new Date().toISOString();

  await supa(`r3dmoon_state?key=eq.main`, {
    method: 'PATCH',
    body: JSON.stringify({ state, updated_at: new Date().toISOString() }),
  });
  await supa(`r3dmoon_transactions`, {
    method: 'POST',
    body: JSON.stringify({ type: 'INCOME', amount: Number(amount), status: 'COMPLETED', description: description || source, reference: source, gateway: source }),
  });

  res.json({ success: true, balance: state.balance, netGains: state.netGains });
}

async function handleWithdraw(req: VercelRequest, res: VercelResponse) {
  const code = req.headers['x-admin-code'] as string;
  if (code !== ADMIN_CODE) return res.status(401).json({ error: 'Código inválido' });
  const { amount } = req.body || {};
  if (!amount || amount <= 0) return res.status(400).json({ error: 'Monto inválido' });

  const rows = await supa(`r3dmoon_state?key=eq.main&select=state`);
  const state = rows?.[0]?.state || {};
  if (Number(amount) > (state.balance || 0)) return res.status(400).json({ error: 'Saldo insuficiente' });

  state.balance = (state.balance || 0) - Number(amount);
  state.totalWithdrawals = (state.totalWithdrawals || 0) + Number(amount);
  state.lastUpdated = new Date().toISOString();

  await supa(`r3dmoon_state?key=eq.main`, {
    method: 'PATCH',
    body: JSON.stringify({ state, updated_at: new Date().toISOString() }),
  });
  await supa(`r3dmoon_withdrawals`, {
    method: 'POST',
    body: JSON.stringify({ amount: Number(amount), method: 'paypal', destination: PAYPAL_EMAIL }),
  });
  await supa(`r3dmoon_transactions`, {
    method: 'POST',
    body: JSON.stringify({ type: 'WITHDRAWAL', amount: Number(amount), status: 'PENDING', description: `Retiro a PayPal ${PAYPAL_EMAIL}`, gateway: 'paypal' }),
  });

  res.json({ success: true, balance: state.balance, message: `Retiro de ${amount}€ solicitado a ${PAYPAL_EMAIL}` });
}

async function handleSync(req: VercelRequest, res: VercelResponse) {
  const code = req.headers['x-admin-code'] as string;
  if (code !== ADMIN_CODE) return res.status(401).json({ error: 'Código inválido' });
  const { state } = req.body || {};
  if (!state) return res.status(400).json({ error: 'State requerido' });
  await supa(`r3dmoon_state?key=eq.main`, {
    method: 'PATCH',
    body: JSON.stringify({ state, updated_at: new Date().toISOString() }),
  });
  res.json({ success: true });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-code');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const url = new URL(req.url || '', 'http://localhost');
    const path = url.pathname.replace(/\/api\//, '').split('?')[0];
    switch (path) {
      case 'data': return await handleData(req, res);
      case 'income': return await handleIncome(req, res);
      case 'withdraw': return await handleWithdraw(req, res);
      case 'sync': return await handleSync(req, res);
      default: return res.status(404).json({ error: 'Not found' });
    }
  } catch (e: any) {
    console.error('handler error:', e);
    res.status(500).json({ error: e.message || 'Error interno' });
  }
}