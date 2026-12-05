// =========================================================================
// QuizMaster Pro - Cloud Functions
// 1) geminiGenerate: proxy gọi Gemini, khóa API nằm trên server (không lộ ra trình duyệt)
// 2) startAssignmentAttempt / checkAssignmentAnswer / submitAssignmentAttempt:
//    chấm bài giao trên server, đáp án không gửi về máy học viên khi đang thi
// =========================================================================
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

initializeApp();
const db = getFirestore();

const OPTS = { region: 'us-central1', memory: '256MiB', timeoutSeconds: 120 };
const DEFAULT_MODEL = 'gemini-3.8-flash';
const AI_CALLS_PER_DAY = 200;          // giới hạn lượt AI mỗi người mỗi ngày
const MAX_AI_PAYLOAD_CHARS = 60000;
const MAX_ANSWER_CHARS = 2000;
const ATTEMPT_GRACE_MS = 2 * 60 * 1000; // dung sai nộp trễ vài phút do mạng

// ---------- Tiện ích ----------
function normalizeText(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

function safeId(v, label) {
  const s = String(v || '');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(s)) {
    throw new HttpsError('invalid-argument', `${label} không hợp lệ.`);
  }
  return s;
}

async function requireActiveUser(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Bạn cần đăng nhập.');
  const snap = await db.collection('users_registry').doc(request.auth.uid).get();
  if (!snap.exists) throw new HttpsError('permission-denied', 'Chưa có hồ sơ tài khoản.');
  const p = snap.data();
  if (p.status === 'locked' || p.deleted === true) {
    throw new HttpsError('permission-denied', 'Tài khoản đã bị khóa.');
  }
  return { uid: request.auth.uid, profile: p };
}

async function loadAssignedFor(uid, assignmentId) {
  const snap = await db.collection('assignments').doc(assignmentId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Bài giao không tồn tại.');
  const a = snap.data();
  if (!Array.isArray(a.assignedTo) || !a.assignedTo.includes(uid)) {
    throw new HttpsError('permission-denied', 'Bài này không được giao cho bạn.');
  }
  return a;
}

async function loadAttemptFor(uid, assignmentId, attemptId) {
  const ref = db.collection('assignments').doc(assignmentId).collection('attempts').doc(attemptId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Không tìm thấy lượt làm bài.');
  const att = snap.data();
  if (att.uid !== uid) throw new HttpsError('permission-denied', 'Lượt làm bài không thuộc về bạn.');
  return { ref, att };
}

async function loadKey(assignmentId) {
  const snap = await db.collection('assignments').doc(assignmentId)
    .collection('private').doc('key').get();
  if (!snap.exists) throw new HttpsError('failed-precondition', 'Bài giao thiếu dữ liệu chấm, hãy báo Admin.');
  try {
    return JSON.parse(snap.data().json || '[]');
  } catch (e) {
    throw new HttpsError('internal', 'Dữ liệu chấm bị hỏng, hãy báo Admin.');
  }
}

function expectedCount(a) {
  const total = Number(a.totalQuestions) || 0;
  const exam = Number(a.examQuestions) || 0;
  return exam > 0 ? Math.min(exam, total) : total;
}

// ---------- 1. Proxy Gemini ----------
async function consumeAiQuota(uid) {
  const day = new Date().toISOString().slice(0, 10);
  const ref = db.collection('ai_usage').doc(`${uid}_${day}`);
  await db.runTransaction(async (t) => {
    const s = await t.get(ref);
    const n = s.exists ? (s.data().count || 0) : 0;
    if (n >= AI_CALLS_PER_DAY) {
      throw new HttpsError('resource-exhausted', 'Bạn đã dùng hết lượt AI trong hôm nay.');
    }
    t.set(ref, { count: n + 1, uid, day }, { merge: true });
  });
}

exports.geminiGenerate = onCall(OPTS, async (request) => {
  const { uid } = await requireActiveUser(request);
  const payload = request.data && request.data.payload;
  if (!payload || typeof payload !== 'object') {
    throw new HttpsError('invalid-argument', 'Thiếu nội dung yêu cầu.');
  }
  if (JSON.stringify(payload).length > MAX_AI_PAYLOAD_CHARS) {
    throw new HttpsError('invalid-argument', 'Nội dung yêu cầu quá dài.');
  }

  // Chỉ cho phép các trường an toàn, không cho client đổi model hay thêm tham số lạ
  const body = {};
  if (payload.systemInstruction) body.systemInstruction = payload.systemInstruction;
  if (payload.contents) body.contents = payload.contents;
  if (payload.generationConfig) {
    const gc = payload.generationConfig;
    body.generationConfig = {};
    if (typeof gc.temperature === 'number') body.generationConfig.temperature = gc.temperature;
    if (typeof gc.responseMimeType === 'string') body.generationConfig.responseMimeType = gc.responseMimeType;
  }

  await consumeAiQuota(uid);

  const secSnap = await db.collection('system_secrets').doc('gemini').get();
  const sec = secSnap.exists ? secSnap.data() : {};
  const keys = (Array.isArray(sec.keys) ? sec.keys : [])
    .map(k => String(k || '').trim())
    .filter(Boolean);
  if (keys.length === 0) {
    throw new HttpsError('failed-precondition', 'Admin chưa thêm Gemini API Key nào.');
  }
  const model = /^[a-z0-9.\-]{3,60}$/i.test(sec.model || '') ? sec.model : DEFAULT_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  let lastMsg = '';
  for (const key of keys) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;

    const msg = (data && data.error && data.error.message) || `HTTP ${res.status}`;
    lastMsg = msg;
    const badKey = res.status === 401 || res.status === 403 || (res.status === 400 && /api[ _]?key/i.test(msg));
    if (badKey || res.status === 429) continue; // thử key kế tiếp
    // Lỗi do nội dung yêu cầu: không đổi key
    throw new HttpsError('internal', msg);
  }
  throw new HttpsError('resource-exhausted', `Tất cả API Key đều lỗi hoặc hết quota: ${lastMsg}`);
});

// ---------- 2. Chấm bài giao ----------
exports.startAssignmentAttempt = onCall(OPTS, async (request) => {
  const { uid } = await requireActiveUser(request);
  const assignmentId = safeId(request.data && request.data.assignmentId, 'Mã bài giao');
  const a = await loadAssignedFor(uid, assignmentId);

  const qids = request.data && request.data.qids;
  const total = Number(a.totalQuestions) || 0;
  if (!Array.isArray(qids) || qids.length !== expectedCount(a) || new Set(qids).size !== qids.length ||
      qids.some(q => !Number.isInteger(q) || q < 0 || q >= total)) {
    throw new HttpsError('invalid-argument', 'Danh sách câu hỏi của lượt làm bài không hợp lệ.');
  }

  const ref = db.collection('assignments').doc(assignmentId).collection('attempts').doc();
  await ref.set({
    uid,
    qids,
    mode: a.mode === 'practice' ? 'practice' : 'exam',
    startedMs: Date.now(),
    timeLimitMs: (Number(a.timeMinutes) || 0) * 60000,
    submitted: false
  });
  return { attemptId: ref.id };
});

exports.checkAssignmentAnswer = onCall(OPTS, async (request) => {
  const { uid } = await requireActiveUser(request);
  const assignmentId = safeId(request.data && request.data.assignmentId, 'Mã bài giao');
  const attemptId = safeId(request.data && request.data.attemptId, 'Mã lượt làm bài');
  await loadAssignedFor(uid, assignmentId);
  const { att } = await loadAttemptFor(uid, assignmentId, attemptId);

  if (att.submitted) throw new HttpsError('failed-precondition', 'Bài này đã được nộp.');
  if (att.mode !== 'practice') {
    throw new HttpsError('permission-denied', 'Bài thi thật không hiển thị đáp án khi đang làm.');
  }
  const qid = request.data && request.data.qid;
  if (!att.qids.includes(qid)) throw new HttpsError('invalid-argument', 'Câu hỏi không thuộc lượt làm bài này.');

  const items = await loadKey(assignmentId);
  const item = items[qid];
  if (!item) throw new HttpsError('not-found', 'Không tìm thấy đáp án của câu này.');
  const text = String(request.data.text ?? '').slice(0, MAX_ANSWER_CHARS);
  return {
    correct: normalizeText(text) === normalizeText(item.correct),
    correctText: item.correct,
    explanation: item.explanation || ''
  };
});

exports.submitAssignmentAttempt = onCall(OPTS, async (request) => {
  const { uid, profile } = await requireActiveUser(request);
  const assignmentId = safeId(request.data && request.data.assignmentId, 'Mã bài giao');
  const attemptId = safeId(request.data && request.data.attemptId, 'Mã lượt làm bài');
  const a = await loadAssignedFor(uid, assignmentId);
  const items = await loadKey(assignmentId);

  const rawAnswers = Array.isArray(request.data && request.data.answers) ? request.data.answers : [];
  const attemptRef = db.collection('assignments').doc(assignmentId).collection('attempts').doc(attemptId);
  const subRef = db.collection('assignments').doc(assignmentId).collection('submissions').doc(uid);
  const now = Date.now();

  const result = await db.runTransaction(async (t) => {
    const aSnap = await t.get(attemptRef);
    if (!aSnap.exists) throw new HttpsError('not-found', 'Không tìm thấy lượt làm bài.');
    const att = aSnap.data();
    if (att.uid !== uid) throw new HttpsError('permission-denied', 'Lượt làm bài không thuộc về bạn.');
    if (att.submitted) throw new HttpsError('failed-precondition', 'Bài này đã được nộp rồi.');

    const subSnap = await t.get(subRef);
    const prev = subSnap.exists ? subSnap.data() : null;

    // Chỉ chấm các câu thuộc lượt làm bài; bỏ qua mọi câu lạ do client gửi
    const qidSet = new Set(att.qids);
    const answerMap = new Map();
    for (const r of rawAnswers) {
      if (r && qidSet.has(r.qid)) {
        answerMap.set(r.qid, String(r.text ?? '').slice(0, MAX_ANSWER_CHARS));
      }
    }
    let correct = 0, wrong = 0, skipped = 0;
    for (const qid of att.qids) {
      if (!answerMap.has(qid)) { skipped++; continue; }
      const ok = normalizeText(answerMap.get(qid)) === normalizeText(items[qid] && items[qid].correct);
      if (ok) correct++; else wrong++;
    }
    const total = att.qids.length;
    const score = total ? Math.round((correct / total) * 1000) / 100 : 0;
    const late = !!(a.dueAt && now > Date.parse(a.dueAt));
    const overtime = att.timeLimitMs > 0 && now > att.startedMs + att.timeLimitMs + ATTEMPT_GRACE_MS;

    t.update(attemptRef, { submitted: true, submittedMs: now, score, correct, wrong, skipped, total });
    t.set(subRef, {
      uid,
      name: profile.name || '',
      email: profile.email || '',
      score,
      bestScore: Math.max(score, prev && typeof prev.bestScore === 'number' ? prev.bestScore : 0),
      correct, wrong, skipped, total,
      attempts: (prev && prev.attempts ? prev.attempts : 0) + 1,
      submittedAt: new Date(now).toISOString(),
      late,
      overtime
    });

    // Bài luyện tập: trả đáp án sau khi nộp. Bài thi thật: chỉ trả điểm.
    let reveal = null;
    if (att.mode === 'practice') {
      reveal = {};
      for (const qid of att.qids) {
        const it = items[qid] || {};
        reveal[qid] = { correct: it.correct || '', explanation: it.explanation || '' };
      }
    }
    return { score, correct, wrong, skipped, total, reveal };
  });

  return result;
});
