// 学習相談室 API（Cloudflare Pages Functions）
// エンドポイント: /api/community
// 保存先: KV バインディング COMMUNITY_KV
//   バインディングが無い場合は「準備中」エラーを返し、画面側は投稿ボタンを無効化する。
// 旧 Netlify Functions 実装の置き換え。新規実装のため旧投稿データは引き継がない。

const COOKIE_NAME = 'dojo_sess';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 180; // 180日
const FEED_PAGE_SIZE = 20;
const REPLY_PAGE_SIZE = 50;
const FEED_SCAN_LIMIT = 400;
const POST_INDEX_CAP = 2000;
const REPLY_INDEX_CAP = 5000;
const WRITE_MIN_INTERVAL_MS = 15000;
const WRITE_HOURLY_LIMIT = 20;

const CATEGORIES = { worry: '悩み相談', question: '質問', report: '勉強報告' };
const QUALIFICATIONS = { takken: '宅建', shihoshoshi: '司法書士', other: 'その他' };
const REPORT_REASONS = new Set(['personal', 'abuse', 'spam', 'other']);
const ID_PATTERN = /^\d{8}-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const textLength = (value) => [...String(value)].length;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function fail(status, message) {
  return json({ ok: false, error: message }, status);
}

function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function jstDatePrefix(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('year')}${get('month')}${get('day')}`;
}

function newRecordId() {
  return `${jstDatePrefix()}-${crypto.randomUUID()}`;
}

function cleanText(value) {
  if (typeof value !== 'string') return '';
  // 制御文字（改行・タブを除く）を除去
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

function containsUrl(text) {
  return /(https?:\/\/|www\.)/i.test(text);
}

function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) cookies[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return cookies;
}

async function loadSession(kv, request, create) {
  const cookies = parseCookies(request);
  const sid = cookies[COOKIE_NAME];
  if (sid && /^[0-9a-f]{64}$/.test(sid)) {
    const raw = await kv.get(`sess:${sid}`);
    if (raw) {
      try {
        return { sid, data: JSON.parse(raw), isNew: false };
      } catch {
        /* fall through to create */
      }
    }
  }
  if (!create) return null;
  const newSid = randomHex(32);
  const data = { csrf: randomHex(32), nickname: '', createdAt: new Date().toISOString() };
  await kv.put(`sess:${newSid}`, JSON.stringify(data), { expirationTtl: SESSION_TTL_SECONDS });
  return { sid: newSid, data, isNew: true };
}

function sessionCookieHeader(sid) {
  return {
    'Set-Cookie': `${COOKIE_NAME}=${sid}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; Secure; SameSite=Lax`,
  };
}

async function getJson(kv, key, fallback) {
  const raw = await kv.get(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function publicRecord(record, authorHash) {
  if (!record) return null;
  if (record.deleted) {
    return {
      id: record.id,
      parentId: record.parentId || null,
      createdAt: record.createdAt,
      deleted: true,
      isMine: !!authorHash && record.author === authorHash,
    };
  }
  return {
    id: record.id,
    parentId: record.parentId || null,
    category: record.category,
    qualification: record.qualification,
    title: record.title,
    nickname: record.nickname,
    message: record.message,
    createdAt: record.createdAt,
    deleted: false,
    isMine: !!authorHash && record.author === authorHash,
  };
}

// カーソル（前ページ最後のID）以降をページサイズ分返す
function paginate(ids, cursor, pageSize) {
  let start = 0;
  if (cursor) {
    const idx = ids.indexOf(cursor);
    if (idx >= 0) start = idx + 1;
  }
  const page = ids.slice(start, start + pageSize);
  const hasMore = start + pageSize < ids.length;
  return { page, nextCursor: hasMore && page.length ? page[page.length - 1] : null };
}

function decodeCursor(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(atob(raw.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof parsed.last === 'string' && ID_PATTERN.test(parsed.last) ? parsed.last : null;
  } catch {
    return null;
  }
}

function encodeCursor(id) {
  if (!id) return null;
  return btoa(JSON.stringify({ last: id })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function checkRateLimit(kv, authorHash, ipHash) {
  const now = Date.now();
  for (const key of [`rl:s:${authorHash}`, `rl:i:${ipHash}`]) {
    const state = await getJson(kv, key, { last: 0, hour: [] });
    if (now - state.last < WRITE_MIN_INTERVAL_MS) return false;
    const hour = (Array.isArray(state.hour) ? state.hour : []).filter((t) => now - t < 3600_000);
    if (hour.length >= WRITE_HOURLY_LIMIT) return false;
    hour.push(now);
    await kv.put(key, JSON.stringify({ last: now, hour }), { expirationTtl: 3600 });
  }
  return true;
}

async function handleSession(kv, request) {
  const session = await loadSession(kv, request, true);
  const headers = session.isNew ? sessionCookieHeader(session.sid) : {};
  return json(
    { ready: true, csrf: session.data.csrf, nickname: session.data.nickname || '' },
    200,
    headers,
  );
}

async function handleFeed(kv, request, url, authorHash) {
  const qualification = url.searchParams.get('qualification') || '';
  const category = url.searchParams.get('category') || '';
  if (qualification && !QUALIFICATIONS[qualification]) return fail(400, '絞り込み条件を確認してください。');
  if (category && !CATEGORIES[category]) return fail(400, '絞り込み条件を確認してください。');
  const cursor = decodeCursor(url.searchParams.get('cursor'));
  const index = await getJson(kv, 'idx:posts', []);
  const ids = (Array.isArray(index) ? index : []).slice(0, FEED_SCAN_LIMIT);
  const records = [];
  for (const id of ids) {
    const record = await getJson(kv, `rec:${id}`, null);
    if (!record || record.deleted || record.parentId) continue;
    if (qualification && record.qualification !== qualification) continue;
    if (category && record.category !== category) continue;
    records.push(record);
  }
  const orderedIds = records.map((r) => r.id);
  const { page, nextCursor } = paginate(orderedIds, cursor, FEED_PAGE_SIZE);
  const byId = new Map(records.map((r) => [r.id, r]));
  return json({
    posts: page.map((id) => publicRecord(byId.get(id), authorHash)),
    nextCursor: encodeCursor(nextCursor),
  });
}

async function handleThread(kv, url, authorHash) {
  const id = url.searchParams.get('id') || '';
  if (!ID_PATTERN.test(id)) return fail(400, '相談の指定が正しくありません。');
  const post = await getJson(kv, `rec:${id}`, null);
  if (!post || post.parentId) return fail(404, '相談が見つかりませんでした。');
  if (post.deleted) return fail(410, 'この相談は削除されています。');
  const cursor = decodeCursor(url.searchParams.get('cursor'));
  const index = await getJson(kv, `idx:replies:${id}`, []);
  const ids = Array.isArray(index) ? index : [];
  const { page, nextCursor } = paginate(ids, cursor, REPLY_PAGE_SIZE);
  const replies = [];
  for (const replyId of page) {
    const reply = await getJson(kv, `rec:${replyId}`, null);
    if (reply) replies.push(publicRecord(reply, authorHash));
  }
  return json({
    post: publicRecord(post, authorHash),
    replies,
    nextCursor: encodeCursor(nextCursor),
  });
}

async function handleProfile(kv, session, body) {
  const nickname = cleanText(body.nickname);
  if (!nickname || textLength(nickname) > 20) return fail(400, 'ニックネームは1〜20文字で入力してください。');
  if (containsUrl(nickname)) return fail(400, 'ニックネームにURLは使えません。');
  session.data.nickname = nickname;
  await kv.put(`sess:${session.sid}`, JSON.stringify(session.data), {
    expirationTtl: SESSION_TTL_SECONDS,
  });
  return json({ nickname });
}

async function assertNotBlockedContent(kv, message) {
  const hash = await sha256Hex(message.replace(/\s+/g, ' ').trim());
  const blocked = await kv.get(`blocked:${hash}`);
  return blocked ? hash : null;
}

async function handlePost(kv, session, authorHash, body) {
  if (body.consent !== true) return fail(400, '公開への同意を確認してください。');
  if (!CATEGORIES[body.category] || !QUALIFICATIONS[body.qualification]) {
    return fail(400, '種類・資格を選び直してください。');
  }
  const title = cleanText(body.title);
  const message = cleanText(body.message);
  if (!title || textLength(title) > 80) return fail(400, 'タイトルは1〜80文字で入力してください。');
  if (!message || textLength(message) > 2000) return fail(400, '本文は1〜2000文字で入力してください。');
  if (containsUrl(title) || containsUrl(message)) return fail(400, '本文やタイトルにURLは書けません。');
  if (await assertNotBlockedContent(kv, message)) {
    return fail(400, 'この内容は投稿できません。表現を変えてお試しください。');
  }
  const record = {
    id: newRecordId(),
    parentId: null,
    category: body.category,
    qualification: body.qualification,
    title,
    nickname: session.data.nickname,
    message,
    createdAt: new Date().toISOString(),
    author: authorHash,
    deleted: false,
  };
  await kv.put(`rec:${record.id}`, JSON.stringify(record));
  const index = await getJson(kv, 'idx:posts', []);
  const next = [record.id, ...(Array.isArray(index) ? index : []).filter((x) => x !== record.id)].slice(0, POST_INDEX_CAP);
  await kv.put('idx:posts', JSON.stringify(next));
  return json({ post: publicRecord(record, authorHash) });
}

async function handleReply(kv, session, authorHash, body) {
  if (body.consent !== true) return fail(400, '公開への同意を確認してください。');
  const parentId = typeof body.parentId === 'string' ? body.parentId : '';
  if (!ID_PATTERN.test(parentId)) return fail(400, '返信する相談を開き直してください。');
  const parent = await getJson(kv, `rec:${parentId}`, null);
  if (!parent || parent.parentId) return fail(404, '相談が見つかりませんでした。');
  if (parent.deleted) return fail(410, 'この相談は削除されています。');
  const message = cleanText(body.message);
  if (!message || textLength(message) > 1000) return fail(400, '返信は1〜1000文字で入力してください。');
  if (containsUrl(message)) return fail(400, '返信にURLは書けません。');
  if (await assertNotBlockedContent(kv, message)) {
    return fail(400, 'この内容は投稿できません。表現を変えてお試しください。');
  }
  const record = {
    id: newRecordId(),
    parentId,
    nickname: session.data.nickname,
    message,
    createdAt: new Date().toISOString(),
    author: authorHash,
    deleted: false,
  };
  await kv.put(`rec:${record.id}`, JSON.stringify(record));
  const index = await getJson(kv, `idx:replies:${parentId}`, []);
  const next = [...(Array.isArray(index) ? index : []).filter((x) => x !== record.id), record.id].slice(-REPLY_INDEX_CAP);
  await kv.put(`idx:replies:${parentId}`, JSON.stringify(next));
  return json({ reply: publicRecord(record, authorHash) });
}

async function handleReport(kv, authorHash, body) {
  const id = typeof body.id === 'string' ? body.id : '';
  if (!ID_PATTERN.test(id)) return fail(400, '通報する投稿を確認してください。');
  if (!REPORT_REASONS.has(body.reason)) return fail(400, '通報の理由を選んでください。');
  const target = await getJson(kv, `rec:${id}`, null);
  if (!target) return fail(404, '投稿が見つかりませんでした。');
  const reportId = crypto.randomUUID();
  await kv.put(
    `rep:${reportId}`,
    JSON.stringify({ targetId: id, reason: body.reason, reporter: authorHash, createdAt: new Date().toISOString() }),
  );
  return json({ ok: true });
}

async function handleRemove(kv, authorHash, body) {
  const id = typeof body.id === 'string' ? body.id : '';
  if (!ID_PATTERN.test(id)) return fail(400, '削除する投稿を確認してください。');
  const record = await getJson(kv, `rec:${id}`, null);
  if (!record) return fail(404, '投稿が見つかりませんでした。');
  if (record.author !== authorHash) return fail(403, '投稿した同じブラウザから削除してください。');
  if (!record.deleted) {
    // 削除済み内容の再投稿防止のため、本文の識別情報（ハッシュ）だけを保持する
    if (record.message) {
      const hash = await sha256Hex(record.message.replace(/\s+/g, ' ').trim());
      await kv.put(`blocked:${hash}`, JSON.stringify({ deletedAt: new Date().toISOString() }), {
        expirationTtl: 60 * 60 * 24 * 365,
      });
    }
    record.deleted = true;
    delete record.title;
    delete record.message;
    delete record.nickname;
    await kv.put(`rec:${id}`, JSON.stringify(record));
  }
  return json({ ok: true });
}

async function handleMine(kv, authorHash, body) {
  const ids = Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string' && ID_PATTERN.test(x)).slice(0, 100) : [];
  const records = [];
  for (const id of ids) {
    const record = await getJson(kv, `rec:${id}`, null);
    if (record) records.push(publicRecord(record, authorHash));
  }
  records.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return json({ posts: records });
}

export async function onRequest(context) {
  const { request, env } = context;
  const kv = env.COMMUNITY_KV;
  if (!kv) {
    return fail(503, '公開機能の準備ができていません。時間をおいて再確認してください。');
  }
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const action = url.searchParams.get('action');
    // 読み取り用にセッションがあれば著者判定へ使う（無ければ作らない）
    const session = await loadSession(kv, request, false);
    const authorHash = session ? await sha256Hex(session.sid) : null;
    if (action === 'session') return handleSession(kv, request);
    if (action === 'feed') return handleFeed(kv, request, url, authorHash);
    if (action === 'thread') return handleThread(kv, url, authorHash);
    return fail(400, 'リクエストを確認してください。');
  }

  if (request.method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      return fail(400, 'リクエストを確認してください。');
    }
    const session = await loadSession(kv, request, false);
    if (!session) return fail(401, '接続を再確認してからお試しください。');
    if (request.headers.get('X-Community-CSRF') !== session.data.csrf) {
      return fail(403, 'このページから操作をやり直してください。');
    }
    const authorHash = await sha256Hex(session.sid);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const ipHash = await sha256Hex(`ip:${ip}`);

    if (body.op === 'profile') return handleProfile(kv, session, body);
    if (!['post', 'reply', 'report', 'remove', 'mine'].includes(body.op)) {
      return fail(400, 'リクエストを確認してください。');
    }
    if (body.op !== 'mine') {
      const allowed = await checkRateLimit(kv, authorHash, ipHash);
      if (!allowed) return fail(429, '短時間の連続投稿は制限しています。少し時間をおいてお試しください。');
    }
    if ((body.op === 'post' || body.op === 'reply') && !session.data.nickname) {
      return fail(400, '先に公開ニックネームを保存してください。');
    }
    if (body.op === 'post') return handlePost(kv, session, authorHash, body);
    if (body.op === 'reply') return handleReply(kv, session, authorHash, body);
    if (body.op === 'report') return handleReport(kv, authorHash, body);
    if (body.op === 'remove') return handleRemove(kv, authorHash, body);
    return handleMine(kv, authorHash, body);
  }

  return fail(405, 'リクエストを確認してください。');
}
