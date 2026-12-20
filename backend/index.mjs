import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Driver } from '@ydbjs/core';
import { MetadataCredentialsProvider } from '@ydbjs/auth/metadata';
import { query } from '@ydbjs/query';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';

const APP_ORIGIN = process.env.APP_ORIGIN || 'https://clawmobile-afk.github.io';
const SESSION_DAYS = 30;
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_COOLDOWN_MS = 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const MAX_SYNC_BYTES = 3 * 1024 * 1024;

function json(statusCode, payload, origin = '') {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': origin === APP_ORIGIN ? APP_ORIGIN : APP_ORIGIN,
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
      'Vary': 'Origin'
    },
    body: JSON.stringify(payload)
  };
}

function text(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, body };
}

function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;
  const contentType = String(event.headers?.['content-type'] || event.headers?.['Content-Type'] || '');
  if (contentType.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(raw));
  }
  try { return JSON.parse(raw); } catch { throw Object.assign(new Error('Некорректный JSON'), { status: 400 }); }
}

function requestPath(event) {
  const raw = event.rawPath || event.path || event.url || '/';
  try { return new URL(raw, 'https://api.clawmobile.invalid').pathname.replace(/\/+$/, '') || '/'; }
  catch { return '/'; }
}

function requestMethod(event) {
  return String(event.httpMethod || event.requestContext?.http?.method || 'GET').toUpperCase();
}

function requestOrigin(event) {
  return event.headers?.origin || event.headers?.Origin || '';
}

export function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw Object.assign(new Error('Проверь адрес электронной почты.'), { status: 400 });
  }
  return email;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function codeDigest(email, code) {
  const pepper = process.env.OTP_PEPPER;
  if (!pepper || pepper.length < 32) throw new Error('OTP_PEPPER must be configured with at least 32 characters');
  return createHmac('sha256', pepper).update(email + ':' + code).digest('hex');
}

function safeEqualHex(a, b) {
  if (!/^[a-f0-9]{64}$/i.test(a || '') || !/^[a-f0-9]{64}$/i.test(b || '')) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

async function withDb(work) {
  if (!process.env.YDB_CONNECTION_STRING) throw new Error('YDB_CONNECTION_STRING is not configured');
  const driver = new Driver(process.env.YDB_CONNECTION_STRING, {
    credentialsProvider: new MetadataCredentialsProvider(),
    'ydb.sdk.enable_discovery': false
  });
  try {
    await driver.ready();
    return await work(query(driver));
  } finally {
    driver.close();
  }
}

async function sendLoginCode(email, code) {
  const required = ['POSTBOX_ACCESS_KEY_ID', 'POSTBOX_SECRET_ACCESS_KEY', 'POSTBOX_FROM_EMAIL'];
  if (required.some(key => !process.env[key])) throw new Error('Yandex Cloud Postbox is not configured');
  const client = new SESv2Client({
    region: 'ru-central1',
    endpoint: 'https://postbox.cloud.yandex.net',
    credentials: {
      accessKeyId: process.env.POSTBOX_ACCESS_KEY_ID,
      secretAccessKey: process.env.POSTBOX_SECRET_ACCESS_KEY
    }
  });
  await client.send(new SendEmailCommand({
    FromEmailAddress: process.env.POSTBOX_FROM_EMAIL,
    Destination: { ToAddresses: [email] },
    Content: {
      Simple: {
        Subject: { Data: 'Код входа в Claw Mobile', Charset: 'UTF-8' },
        Body: {
          Text: {
            Data: 'Твой код для входа в Claw Mobile: ' + code + '\n\nКод действует 10 минут. Если ты не запрашивала вход, просто проигнорируй это письмо.',
            Charset: 'UTF-8'
          }
        }
      }
    }
  }));
}

async function requestCode(body) {
  const email = normalizeEmail(body.email);
  const now = new Date();
  const nowIso = now.toISOString();
  const result = await withDb(async sql => {
    const rows = (await sql`SELECT sent_at FROM LoginCodes WHERE email = ${email}`)[0] || [];
    if (rows[0]?.sent_at && now.getTime() - Date.parse(rows[0].sent_at) < CODE_COOLDOWN_MS) {
      return { limited: true };
    }
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    await sql`UPSERT INTO LoginCodes (email, code_hash, expires_at, attempts, sent_at) VALUES (${email}, ${codeDigest(email, code)}, ${new Date(now.getTime() + CODE_TTL_MS).toISOString()}, 0n, ${nowIso})`;
    return { code };
  });
  if (result.limited) return { status: 429, body: { error: 'Новый код можно запросить немного позже.' } };
  await sendLoginCode(email, result.code);
  return { status: 200, body: { ok: true, message: 'Код отправлен на почту. Проверь входящие и папку «Спам».' } };
}

async function verifyCode(body) {
  const email = normalizeEmail(body.email);
  const code = String(body.code || '').trim();
  if (!/^\d{6}$/.test(code)) throw Object.assign(new Error('Введи шестизначный код из письма.'), { status: 400 });
  const sessionToken = randomBytes(32).toString('base64url');
  const tokenHash = sha256(sessionToken);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86400000).toISOString();

  const result = await withDb(async sql => {
    const codeRows = (await sql`SELECT code_hash, expires_at, attempts FROM LoginCodes WHERE email = ${email}`)[0] || [];
    const stored = codeRows[0];
    if (!stored || Date.parse(stored.expires_at) < now.getTime()) {
      await sql`DELETE FROM LoginCodes WHERE email = ${email}`;
      return { error: 'Код истёк. Запроси новый.' };
    }
    if (Number(stored.attempts) >= MAX_CODE_ATTEMPTS) {
      return { error: 'Слишком много попыток. Запроси новый код.', status: 429 };
    }
    if (!safeEqualHex(stored.code_hash, codeDigest(email, code))) {
      await sql`UPDATE LoginCodes SET attempts = attempts + 1 WHERE email = ${email}`;
      return { error: 'Код не подошёл. Проверь письмо и попробуй ещё раз.' };
    }
    await sql`DELETE FROM LoginCodes WHERE email = ${email}`;
    const emailRows = (await sql`SELECT user_id FROM UserEmails WHERE email = ${email}`)[0] || [];
    let userId = emailRows[0]?.user_id;
    if (!userId) {
      userId = randomUUID();
      await sql`UPSERT INTO Users (user_id, email, created_at) VALUES (${userId}, ${email}, ${nowIso})`;
      await sql`UPSERT INTO UserEmails (email, user_id) VALUES (${email}, ${userId})`;
    }
    const user = { user_id: userId, email };
    await sql`UPSERT INTO Sessions (token_hash, user_id, expires_at, created_at) VALUES (${tokenHash}, ${user.user_id}, ${expiresAt}, ${nowIso})`;
    return { user, expiresAt };
  });
  if (result.error) return { status: result.status || 400, body: { error: result.error } };
  return { status: 200, body: { ok: true, token: sessionToken, expiresAt: result.expiresAt, user: { id: result.user.user_id, email: result.user.email } } };
}

async function authenticate(event) {
  const headers = event.headers || {};
  const auth = headers.authorization || headers.Authorization || '';
  const token = String(auth).replace(/^Bearer\s+/i, '').trim();
  if (!token || token.length < 32 || token.length > 200) return null;
  const tokenHash = sha256(token);
  return withDb(async sql => {
    const rows = (await sql`SELECT user_id, expires_at FROM Sessions WHERE token_hash = ${tokenHash}`)[0] || [];
    const session = rows[0];
    if (!session || Date.parse(session.expires_at) <= Date.now()) {
      if (session) await sql`DELETE FROM Sessions WHERE token_hash = ${tokenHash}`;
      return null;
    }
    return { userId: session.user_id, tokenHash };
  });
}

async function deleteAccount(userId) {
  return withDb(async sql => sql.begin(async tx => {
    const users = (await tx`SELECT email FROM Users WHERE user_id = ${userId}`)[0] || [];
    const email = users[0]?.email;
    const sessions = (await tx`SELECT token_hash FROM Sessions WHERE user_id = ${userId}`)[0] || [];
    for (const session of sessions) await tx`DELETE FROM Sessions WHERE token_hash = ${session.token_hash}`;
    await tx`DELETE FROM UserData WHERE user_id = ${userId}`;
    await tx`DELETE FROM Subscriptions WHERE user_id = ${userId}`;
    if (email) {
      await tx`DELETE FROM LoginCodes WHERE email = ${email}`;
      await tx`DELETE FROM UserEmails WHERE email = ${email}`;
      await tx`DELETE FROM Users WHERE user_id = ${userId}`;
    }
    return { deleted: true };
  }));
}

async function getAccount(userId) {
  return withDb(async sql => {
    const users = (await sql`SELECT email FROM Users WHERE user_id = ${userId}`)[0] || [];
    const subs = (await sql`SELECT plan, status, expires_at FROM Subscriptions WHERE user_id = ${userId}`)[0] || [];
    const sub = subs[0];
    const active = !!sub && sub.status === 'active' && Date.parse(sub.expires_at) > Date.now();
    return { user: users[0] || null, premium: { active, plan: active ? sub.plan : null, expiresAt: active ? sub.expires_at : null } };
  });
}

async function pullSync(userId) {
  return withDb(async sql => {
    const rows = (await sql`SELECT revision, payload, updated_at FROM UserData WHERE user_id = ${userId}`)[0] || [];
    if (!rows[0]) return { revision: 0, snapshot: null, updatedAt: null };
    return { revision: Number(rows[0].revision), snapshot: JSON.parse(rows[0].payload), updatedAt: rows[0].updated_at };
  });
}

async function pushSync(userId, body) {
  const payload = validateSnapshot(body.snapshot);
  const expectedRevision = Number(body.expectedRevision ?? 0);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Object.assign(new Error('Некорректная версия облачной копии.'), { status: 400 });
  const now = new Date().toISOString();
  return withDb(async sql => sql.begin(async tx => {
    const rows = (await tx`SELECT revision FROM UserData WHERE user_id = ${userId}`)[0] || [];
    const currentRevision = rows[0] ? Number(rows[0].revision) : 0;
    if (currentRevision !== expectedRevision) {
      return { conflict: true, revision: currentRevision };
    }
    const nextRevision = currentRevision + 1;
    await tx`UPSERT INTO UserData (user_id, revision, payload, updated_at) VALUES (${userId}, ${BigInt(nextRevision)}, ${payload}, ${now})`;
    return { conflict: false, revision: nextRevision, updatedAt: now };
  }));
}

export function robokassaHash(value) {
  const algorithm = String(process.env.ROBOKASSA_HASH_ALGORITHM || 'md5').toLowerCase();
  if (!['md5', 'sha1', 'sha256', 'sha384', 'sha512'].includes(algorithm)) throw new Error('Unsupported Robokassa hash algorithm');
  return createHash(algorithm).update(value, 'utf8').digest('hex').toUpperCase();
}

export function formatPrice(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) throw new Error('Premium price is not configured correctly');
  return amount.toFixed(2);
}

export function validateSnapshot(snapshot) {
  if (!snapshot || snapshot.app !== 'Claw Mobile' || !Number.isInteger(Number(snapshot.schemaVersion)) || Number(snapshot.schemaVersion) < 1 || Number(snapshot.schemaVersion) > 5) {
    throw Object.assign(new Error('Формат данных Claw Mobile не распознан.'), { status: 400 });
  }
  const data = snapshot.data;
  if (!data || !Array.isArray(data.pets) || !Array.isArray(data.tasks) || !Array.isArray(data.expenses) || !Array.isArray(data.history) || !Array.isArray(data.checklistPlans) || !data.feeding || typeof data.feeding !== 'object' || Array.isArray(data.feeding) || !data.checklistCompletions || typeof data.checklistCompletions !== 'object' || Array.isArray(data.checklistCompletions)) {
    throw Object.assign(new Error('В облачную копию попали неполные или повреждённые данные.'), { status: 400 });
  }
  const payload = JSON.stringify(snapshot);
  if (Buffer.byteLength(payload, 'utf8') > MAX_SYNC_BYTES) {
    throw Object.assign(new Error('Облачная копия слишком большая. Фотоистория пока не переносится через синхронизацию; используй резервную копию для полного переноса.'), { status: 413 });
  }
  return payload;
}

export function verifyRobokassaSignature(outSum, invoiceId, signature, password) {
  if (!password || !/^[0-9]+([.][0-9]{1,2})?$/.test(String(outSum)) || !/^[0-9]{6,20}$/.test(String(invoiceId))) return false;
  const expected = robokassaHash(String(outSum) + ':' + String(invoiceId) + ':' + password);
  const supplied = String(signature || '').toUpperCase();
  return supplied.length === expected.length && timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

async function createPayment(userId, body) {
  const plan = String(body.plan || '');
  if (!['monthly', 'yearly'].includes(plan)) throw Object.assign(new Error('Неизвестный вариант Premium.'), { status: 400 });
  if (process.env.PREMIUM_CONTENT_SERVER_READY !== 'true') {
    throw Object.assign(new Error('Приём оплаты пока выключен: премиум-материалы ещё не перенесены в защищённую серверную выдачу.'), { status: 503 });
  }
  const login = process.env.ROBOKASSA_LOGIN;
  const isTest = process.env.ROBOKASSA_TEST_MODE === 'true';
  const password1 = isTest ? (process.env.ROBOKASSA_TEST_PASSWORD1 || process.env.ROBOKASSA_PASSWORD1) : process.env.ROBOKASSA_PASSWORD1;
  const monthly = process.env.PREMIUM_MONTHLY_PRICE;
  const yearly = process.env.PREMIUM_YEARLY_PRICE;
  if (!login || !password1 || !monthly || !yearly) throw Object.assign(new Error('Оплата ещё не подключена: магазин и цены должны быть настроены владельцем.'), { status: 503 });
  const amount = formatPrice(plan === 'monthly' ? monthly : yearly);
  const invoiceId = String(Date.now()) + String(randomInt(100, 999));
  const description = plan === 'monthly' ? 'Claw Premium — 1 месяц' : 'Claw Premium — 1 год';
  const signature = robokassaHash(login + ':' + amount + ':' + invoiceId + ':' + password1);
  await withDb(async sql => {
    await sql`UPSERT INTO PaymentOrders (invoice_id, user_id, plan, amount, status, created_at) VALUES (${invoiceId}, ${userId}, ${plan}, ${amount}, 'pending', ${new Date().toISOString()})`;
  });
  const params = new URLSearchParams({
    MerchantLogin: login,
    OutSum: amount,
    InvId: invoiceId,
    Description: description,
    SignatureValue: signature,
    Culture: 'ru',
    Encoding: 'utf-8',
    ...(isTest ? { IsTest: '1' } : {})
  });
  return { paymentUrl: 'https://auth.robokassa.ru/Merchant/Index.aspx?' + params.toString(), invoiceId };
}

async function handlePaymentResult(body) {
  const outSum = String(body.OutSum || body.outSum || '');
  const invoiceId = String(body.InvId || body.InvID || body.invId || '');
  const signature = String(body.SignatureValue || body.signatureValue || '').toUpperCase();
  const testMode = process.env.ROBOKASSA_TEST_MODE === 'true';
  const password2 = testMode ? (process.env.ROBOKASSA_TEST_PASSWORD2 || process.env.ROBOKASSA_PASSWORD2) : process.env.ROBOKASSA_PASSWORD2;
  if (!/^\d{6,20}$/.test(invoiceId)) return text(400, 'bad request');
  if (!verifyRobokassaSignature(outSum, invoiceId, signature, password2)) return text(403, 'bad signature');

  const result = await withDb(async sql => sql.begin(async tx => {
    const rows = (await tx`SELECT user_id, plan, amount, status FROM PaymentOrders WHERE invoice_id = ${invoiceId}`)[0] || [];
    const order = rows[0];
    if (!order || String(order.amount) !== outSum) return { invalid: true };
    if (order.status === 'paid') return { alreadyPaid: true };
    const now = new Date();
    const subs = (await tx`SELECT expires_at FROM Subscriptions WHERE user_id = ${order.user_id}`)[0] || [];
    const currentExpiry = subs[0]?.expires_at && Date.parse(subs[0].expires_at) > now.getTime() ? new Date(subs[0].expires_at) : now;
    if (order.plan === 'monthly') currentExpiry.setMonth(currentExpiry.getMonth() + 1);
    else currentExpiry.setFullYear(currentExpiry.getFullYear() + 1);
    const expiresAt = currentExpiry.toISOString();
    await tx`UPSERT INTO PaymentOrders (invoice_id, user_id, plan, amount, status, created_at, paid_at) VALUES (${invoiceId}, ${order.user_id}, ${order.plan}, ${order.amount}, 'paid', ${now.toISOString()}, ${now.toISOString()})`;
    await tx`UPSERT INTO Subscriptions (user_id, plan, status, expires_at, provider, updated_at) VALUES (${order.user_id}, ${order.plan}, 'active', ${expiresAt}, 'robokassa', ${now.toISOString()})`;
    return { paid: true };
  }));
  if (result.invalid) return text(400, 'invalid invoice');
  return text(200, 'OK' + invoiceId);
}

export async function handler(event) {
  const method = requestMethod(event);
  const path = requestPath(event);
  const origin = requestOrigin(event);
  if (method === 'OPTIONS') return { statusCode: 204, headers: { 'Access-Control-Allow-Origin': APP_ORIGIN, 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Vary': 'Origin' }, body: '' };
  if (origin && origin !== APP_ORIGIN) return json(403, { error: 'Origin not allowed' }, origin);

  try {
    if (path === '/health' && method === 'GET') return json(200, { ok: true, service: 'claw-mobile-api' }, origin);

    if (path === '/billing/result' && (method === 'POST' || method === 'GET')) {
      const body = method === 'GET' ? (event.queryStringParameters || {}) : parseBody(event);
      return handlePaymentResult(body);
    }

    if (path === '/auth/request-code' && method === 'POST') {
      const result = await requestCode(parseBody(event));
      return json(result.status, result.body, origin);
    }
    if (path === '/auth/verify' && method === 'POST') {
      const result = await verifyCode(parseBody(event));
      return json(result.status, result.body, origin);
    }

    const auth = await authenticate(event);
    if (!auth) return json(401, { error: 'Нужно войти в аккаунт.' }, origin);

    if (path === '/auth/me' && method === 'GET') return json(200, await getAccount(auth.userId), origin);
    if (path === '/auth/delete-account' && method === 'POST') {
      await deleteAccount(auth.userId);
      return json(200, { ok: true, message: 'Аккаунт и облачные данные удалены. Платёжные документы могут храниться отдельно в соответствии с требованиями учёта.' }, origin);
    }
    if (path === '/auth/logout' && method === 'POST') {
      await withDb(sql => sql`DELETE FROM Sessions WHERE token_hash = ${auth.tokenHash}`);
      return json(200, { ok: true }, origin);
    }
    if (path === '/sync/pull' && method === 'GET') return json(200, await pullSync(auth.userId), origin);
    if (path === '/sync/push' && method === 'PUT') {
      const result = await pushSync(auth.userId, parseBody(event));
      return result.conflict
        ? json(409, { error: 'Облачная копия изменилась на другом устройстве.', revision: result.revision }, origin)
        : json(200, { ok: true, revision: result.revision, updatedAt: result.updatedAt }, origin);
    }
    if (path === '/billing/create' && method === 'POST') {
      const result = await createPayment(auth.userId, parseBody(event));
      return json(200, { ok: true, ...result }, origin);
    }
    return json(404, { error: 'Маршрут не найден.' }, origin);
  } catch (error) {
    const status = Number(error.status) || 500;
    if (status >= 500) console.error('Claw Mobile API error:', error?.message || error);
    return json(status, { error: status >= 500 ? 'Сервис временно недоступен. Попробуй позже.' : error.message }, origin);
  }
}
