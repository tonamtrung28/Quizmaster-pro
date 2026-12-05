const FIREBASE_CONFIG = {
apiKey: "AIzaSyATUL79moFGoM3NtDGa3U1Xp9L1_YVgdqY",
authDomain: "quizmaster-pro-76c23.firebaseapp.com",
projectId: "quizmaster-pro-76c23",
storageBucket: "quizmaster-pro-76c23.firebasestorage.app",
messagingSenderId: "287351953581",
appId: "1:287351953581:web:68034668808266b0750e24",
measurementId: "G-7MKVMHJGDD"
};
// ===== Tiện ích mã hóa (Web Crypto) dùng cho chế độ cục bộ =====
function requireWebCrypto() {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('Trình duyệt không hỗ trợ Web Crypto (cần mở bằng HTTPS hoặc localhost).');
  }
}
function toHex(buf) {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomHex(bytes = 16) {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}
async function sha256Hex(text) {
  requireWebCrypto();
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}
async function pbkdf2Hex(password, saltHex) {
  requireWebCrypto();
  const salt = new Uint8Array(saltHex.match(/.{2}/g).map(h => parseInt(h, 16)));
  const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, keyMaterial, 256);
  return toHex(bits);
}
async function setLocalPassword(rec, password) {
  rec.passSalt = randomHex(16);
  rec.passHash = await pbkdf2Hex(password, rec.passSalt);
  delete rec.password;
}
async function verifyLocalPassword(rec, password) {
  if (rec.passHash && rec.passSalt) return (await pbkdf2Hex(password, rec.passSalt)) === rec.passHash;
  // Tài khoản cũ còn lưu mật khẩu dạng văn bản: so sánh rồi mã hóa lại khi đăng nhập
  return typeof rec.password === 'string' && rec.password === password;
}

function byteSize(str) {
try { return new TextEncoder().encode(String(str)).length; } catch (e) { return String(str).length * 3; }
}
const FIRESTORE_DOC_SAFE_BYTES = 950000;
const AuthService = {
currentUser: null,
activeSubjectId: null,
useCloud: false,
db: null,
auth: null,
cachedRegistry: {},
cachedSharedDecks: [],
  _subjectsSent: {},
  _archiveSent: {},
  _metaSent: {},
init() {
if (FIREBASE_CONFIG.apiKey && window.firebase) {
try {
if (!firebase.apps.length) {
firebase.initializeApp(FIREBASE_CONFIG);
}
this.auth = firebase.auth();
this.db = firebase.firestore();
this.useCloud = true;
this.auth.onAuthStateChanged(async (user) => {
if (user) {
await this.handleUserSession({
uid: user.uid,
name: user.displayName || (user.email ? user.email.split('@')[0] : 'Người dùng'),
email: user.email || '',
isCloud: true
});
} else {
this.currentUser = null;
this.activeSubjectId = null;
this.updateAuthUI();
}
});
return;
} catch (err) {
console.warn('Lỗi khởi tạo Firebase, chuyển sang chế độ cục bộ:', err);
}
}
this.loadLocalSession();
},
loadLocalSession() {
const saved = localStorage.getItem('QM_CURRENT_USER');
let savedUser = null;
try { savedUser = saved ? JSON.parse(saved) : null; } catch (e) { localStorage.removeItem('QM_CURRENT_USER'); }
if (savedUser) {
this.handleUserSession(savedUser, false);
} else {
this.currentUser = null;
this.activeSubjectId = null;
this.updateAuthUI();
}
},
async handleUserSession(basicUser, updateTimestamp = true) {
const nowStr = new Date().toLocaleString('vi-VN');
let profile = null;
if (this.useCloud && this.db) {
const docRef = this.db.collection('users_registry').doc(basicUser.uid);
const snap = await docRef.get();
if (!snap.exists) {
profile = {
uid: basicUser.uid,
name: basicUser.name,
email: basicUser.email,
role: 'student',
status: 'active',
createdAt: nowStr,
lastLogin: nowStr,
loginCount: 1,
isCloud: true
};
await docRef.set(profile);
} else {
profile = snap.data();
if (profile.status === 'locked') {
alert('⛔ Tài khoản của bạn đã bị Quản trị viên tạm khóa!');
await this.logout();
return;
}
if (updateTimestamp) {
profile.lastLogin = nowStr;
profile.loginCount = (profile.loginCount || 1) + 1;
await docRef.set({
lastLogin: profile.lastLogin,
loginCount: profile.loginCount
}, { merge: true }).catch(() => {});
}
}
} else {
const registry = this.getUserRegistry();
profile = registry[basicUser.uid] || {
uid: basicUser.uid,
name: basicUser.name,
email: basicUser.email,
role: 'student',
status: 'active',
createdAt: nowStr,
lastLogin: nowStr,
loginCount: 1,
isCloud: false
};
if (profile.status === 'locked') {
alert('⛔ Tài khoản của bạn đã bị Quản trị viên tạm khóa!');
await this.logout();
return;
}
if (updateTimestamp) {
profile.lastLogin = nowStr;
profile.loginCount = (profile.loginCount || 1) + 1;
}
registry[basicUser.uid] = profile;
this.saveUserRegistry(registry);
}
this.currentUser = profile;
localStorage.setItem('QM_CURRENT_USER', JSON.stringify(profile));
await this.pullUserData(profile.uid);
    const subjects = this.getUserSubjects();
const lastSubId = localStorage.getItem(`QM_LAST_SUB_${profile.uid}`);
this.activeSubjectId = (lastSubId && subjects[lastSubId]) ? lastSubId : Object.keys(subjects)[0];
await this.syncCloudData();
this.updateAuthUI();
if (typeof loadSavedSettings === 'function') loadSavedSettings();
    if (typeof renderArchiveBundles === 'function') renderArchiveBundles();
    this.loadActiveSubjectIntoWorkspace();
this.renderSubjectsBar();
this.renderUserHistory();
if (profile.role === 'admin') {
this.renderAdminPanel();
}
},
// ===== Đồng bộ dữ liệu từng tài khoản lên Firestore (users/{uid}/...) =====
  userDataRef(uid) {
    return this.db.collection('users').doc(uid);
  },

  async pullUserData(uid) {
    if (!this.useCloud || !this.db) return;
    try {
      const base = this.userDataRef(uid);
      this._subjectsSent = {};
      this._archiveSent = {};
      this._metaSent = {};

      // Môn học: cloud là nguồn chính; nếu cloud trống thì đẩy dữ liệu local lên
      const subSnap = await base.collection('subjects').get();
      if (!subSnap.empty) {
        const subjects = {};
        subSnap.forEach(d => {
          subjects[d.id] = JSON.parse(d.data().json);
          this._subjectsSent[d.id] = d.data().json;
        });
        localStorage.setItem(`QM_SUBJECTS_${uid}`, JSON.stringify(subjects));
      } else {
        await this.cloudSyncSubjects(this.getUserSubjects());
      }

      // Lịch sử làm bài
      const histKey = `QM_HISTORY_${uid}`;
      const histDoc = await base.collection('meta').doc('history').get();
      if (histDoc.exists) {
        localStorage.setItem(histKey, histDoc.data().json);
        this._metaSent.history = histDoc.data().json;
      } else if ((localStorage.getItem(histKey) || '[]') !== '[]') {
        this.cloudSetMeta('history', localStorage.getItem(histKey));
      }

      // Cài đặt thi
      const setKey = scopedKey(SETTINGS_STORAGE_KEY);
      const setDoc = await base.collection('meta').doc('settings').get();
      if (setDoc.exists) {
        localStorage.setItem(setKey, setDoc.data().json);
        this._metaSent.settings = setDoc.data().json;
      } else if (localStorage.getItem(setKey)) {
        this.cloudSetMeta('settings', localStorage.getItem(setKey));
      }

      // Kho bộ đề đã lưu
      const archKey = scopedKey(ARCHIVE_BUNDLES_KEY);
      const archSnap = await base.collection('archive').get();
      if (!archSnap.empty) {
        const docs = archSnap.docs.map(d => ({ id: d.id, pos: d.data().pos || 0, json: d.data().json }));
        docs.sort((a, b) => a.pos - b.pos);
        docs.forEach(d => { this._archiveSent[d.id] = `${d.pos}|${d.json}`; });
        localStorage.setItem(archKey, JSON.stringify(docs.map(d => JSON.parse(d.json))));
      } else {
        const local = JSON.parse(localStorage.getItem(archKey) || '[]');
        if (local.length) await this.cloudSyncArchive(local);
      }
    } catch (err) {
      console.warn('Không thể tải dữ liệu từ Cloud:', err);
    }
  },

  async cloudSyncSubjects(subjects) {
    if (!this.useCloud || !this.db || !this.currentUser) return;
    const col = this.userDataRef(this.currentUser.uid).collection('subjects');
    const current = {};
    const ops = [];
    for (const id of Object.keys(subjects)) {
      const json = JSON.stringify(subjects[id]);
      current[id] = json;
      if (this._subjectsSent[id] !== json) {
        if (byteSize(json) > FIRESTORE_DOC_SAFE_BYTES) { this._warnTooBig('subject:' + id, `Môn "${subjects[id].name}"`); continue; }
        ops.push(col.doc(id).set({ json })
          .then(() => { this._subjectsSent[id] = json; })
          .catch(e => console.warn('Lỗi lưu môn học lên Cloud:', e)));
      }
    }
    for (const id of Object.keys(this._subjectsSent)) {
      if (!current[id]) {
        ops.push(col.doc(id).delete()
          .then(() => { delete this._subjectsSent[id]; })
          .catch(e => console.warn('Lỗi xóa môn học trên Cloud:', e)));
      }
    }
    await Promise.all(ops);
  },

  async cloudSyncArchive(list) {
    if (!this.useCloud || !this.db || !this.currentUser) return;
    const col = this.userDataRef(this.currentUser.uid).collection('archive');
    const current = {};
    const ops = [];
    list.forEach((b, i) => {
      const id = String(b.id || ('b_' + i));
      const json = JSON.stringify(b);
      current[id] = `${i}|${json}`;
      if (this._archiveSent[id] !== current[id]) {
        if (byteSize(json) > FIRESTORE_DOC_SAFE_BYTES) { this._warnTooBig('archive:' + id, `Bộ đề "${b.label || id}"`); return; }
        ops.push(col.doc(id).set({ json, pos: i })
          .then(() => { this._archiveSent[id] = current[id]; })
          .catch(e => console.warn('Lỗi lưu bộ đề lên Cloud:', e)));
      }
    });
    for (const id of Object.keys(this._archiveSent)) {
      if (!current[id]) {
        ops.push(col.doc(id).delete()
          .then(() => { delete this._archiveSent[id]; })
          .catch(e => console.warn('Lỗi xóa bộ đề trên Cloud:', e)));
      }
    }
    await Promise.all(ops);
  },

  cloudSetMeta(name, json) {
    if (!this.useCloud || !this.db || !this.currentUser || json == null) return;
    if (this._metaSent[name] === json) return;
    this.userDataRef(this.currentUser.uid).collection('meta').doc(name).set({ json })
      .then(() => { this._metaSent[name] = json; })
      .catch(e => console.warn(`Lỗi lưu ${name} lên Cloud:`, e));
  },

  async deleteUserCloudData(uid) {
    if (!this.useCloud || !this.db) return;
    const base = this.userDataRef(uid);
    for (const name of ['subjects', 'archive', 'meta']) {
      const snap = await base.collection(name).get();
      await Promise.all(snap.docs.map(d => d.ref.delete()));
    }
  },

  async syncCloudData() {
if (!this.useCloud || !this.db) return;
try {
const decksSnap = await this.db.collection('shared_decks').orderBy('createdAt', 'desc').get();
this.cachedSharedDecks = decksSnap.docs.map(d => ({ id: d.id, ...d.data() }));
if (this.currentUser && this.currentUser.role === 'admin') {
const usersSnap = await this.db.collection('users_registry').get();
const reg = {};
usersSnap.forEach(doc => { reg[doc.id] = doc.data(); });
this.cachedRegistry = reg;
}
await this.loadAssignments();
} catch (err) {
console.warn('Không thể đồng bộ dữ liệu Cloud:', err);
}
},
async loginWithGoogle() {
if (!this.useCloud) {
alert('Chưa cấu hình FIREBASE_CONFIG trong auth.js!');
return;
}
try {
const provider = new firebase.auth.GoogleAuthProvider();
await this.auth.signInWithPopup(provider);
closeAuthModal();
} catch (err) {
alert('Lỗi đăng nhập Google: ' + err.message);
}
},
async handleEmailAuth(isRegister, email, password, displayName) {
if (!email || !password) {
alert('Vui lòng nhập đầy đủ Email và Mật khẩu!');
return;
}
if (this.useCloud) {
try {
if (isRegister) {
const cred = await this.auth.createUserWithEmailAndPassword(email, password);
if (displayName) await cred.user.updateProfile({ displayName });
} else {
await this.auth.signInWithEmailAndPassword(email, password);
}
closeAuthModal();
} catch (err) {
alert('Lỗi xác thực: ' + err.message);
}
return;
}
const usersDB = JSON.parse(localStorage.getItem('QM_LOCAL_USERS') || '{}');
const key = email.toLowerCase();
if (isRegister) {
if (usersDB[key]) {
alert('Tài khoản này đã tồn tại! Hãy chuyển sang Đăng nhập.');
return;
}
if (password.length < 6) {
alert('Mật khẩu cần ít nhất 6 ký tự!');
return;
}
const rec = { uid: 'u_' + Date.now(), email: key, name: displayName || email.split('@')[0], isCloud: false };
await setLocalPassword(rec, password);
usersDB[key] = rec;
localStorage.setItem('QM_LOCAL_USERS', JSON.stringify(usersDB));
} else {
const rec = usersDB[key];
if (!rec || !(await verifyLocalPassword(rec, password))) {
alert('Sai tên đăng nhập hoặc mật khẩu!');
return;
}
if (!rec.passHash) {
// Tài khoản cũ lưu mật khẩu thô: mã hóa lại ngay
await setLocalPassword(rec, password);
localStorage.setItem('QM_LOCAL_USERS', JSON.stringify(usersDB));
}
}
const userObj = { ...usersDB[key] };
delete userObj.password;
delete userObj.passHash;
delete userObj.passSalt;
await this.handleUserSession(userObj, true);
closeAuthModal();
},
async logout() {
try { await this.flushSubjectSync(); } catch (e) {}
if (this.useCloud && this.auth && this.auth.currentUser) {
await this.auth.signOut();
}
localStorage.removeItem('QM_CURRENT_USER');
this.currentUser = null;
this.activeSubjectId = null;
if (typeof loadSavedSettings === 'function') loadSavedSettings();
if (typeof renderArchiveBundles === 'function') renderArchiveBundles();
this.updateAuthUI();
switchView('import');
},
getUserSubjects() {
if (!this.currentUser) return {};
const storageKey = `QM_SUBJECTS_${this.currentUser.uid}`;
let subjects = JSON.parse(localStorage.getItem(storageKey) || '{}');
if (Object.keys(subjects).length === 0) {
const defaultId = 'sub_default';
subjects[defaultId] = {
id: defaultId,
name: 'Môn học mặc định',
updatedAt: new Date().toLocaleString('vi-VN'),
parsedData: null,
settings: { from: '', to: '', count: 50, time: 60, mode: 'exam', shuffleQ: true, shuffleOpt: true }
};
localStorage.setItem(storageKey, JSON.stringify(subjects));
}
return subjects;
},
saveUserSubjects(subjects) {
if (!this.currentUser) return;
localStorage.setItem(`QM_SUBJECTS_${this.currentUser.uid}`, JSON.stringify(subjects));
this.scheduleSubjectSync();
},
_subSyncTimer: null,
scheduleSubjectSync() {
if (!this.useCloud) return;
clearTimeout(this._subSyncTimer);
this._subSyncTimer = setTimeout(() => {
this._subSyncTimer = null;
this.cloudSyncSubjects(this.getUserSubjects());
}, 1500);
},
flushSubjectSync() {
if (!this._subSyncTimer) return Promise.resolve();
clearTimeout(this._subSyncTimer);
this._subSyncTimer = null;
return this.cloudSyncSubjects(this.getUserSubjects());
},
_bigWarned: {},
_warnTooBig(key, label) {
if (this._bigWarned[key]) return;
this._bigWarned[key] = true;
alert(`⚠️ ${label} quá lớn (vượt ~1MB) nên chưa đồng bộ lên Cloud được; dữ liệu vẫn lưu trên máy này. Hãy chia nhỏ bộ đề.`);
},
createNewSubject(subjectName) {
if (!this.currentUser) { openAuthModal(); return; }
const cleanName = (subjectName || '').trim();
if (!cleanName) return;
const subjects = this.getUserSubjects();
const newId = 'sub_' + Date.now();
subjects[newId] = {
id: newId,
name: cleanName,
updatedAt: new Date().toLocaleString('vi-VN'),
parsedData: null,
settings: { from: '', to: '', count: 50, time: 60, mode: 'exam', shuffleQ: true, shuffleOpt: true }
};
this.saveUserSubjects(subjects);
this.switchSubject(newId);
},
switchSubject(subjectId) {
if (!this.currentUser) return;
const subjects = this.getUserSubjects();
if (!subjects[subjectId]) return;
this.activeSubjectId = subjectId;
localStorage.setItem(`QM_LAST_SUB_${this.currentUser.uid}`, subjectId);
this.loadActiveSubjectIntoWorkspace();
this.renderSubjectsBar();
},
deleteSubject(subjectId) {
if (!this.currentUser) return;
const subjects = this.getUserSubjects();
if (Object.keys(subjects).length <= 1) {
alert('Cần giữ lại ít nhất 1 không gian môn học!');
return;
}
if (!confirm(`Xóa môn "${subjects[subjectId].name}" và toàn bộ đề trong môn này?`)) return;
delete subjects[subjectId];
this.saveUserSubjects(subjects);
if (this.activeSubjectId === subjectId) {
this.activeSubjectId = Object.keys(subjects)[0];
localStorage.setItem(`QM_LAST_SUB_${this.currentUser.uid}`, this.activeSubjectId);
}
this.loadActiveSubjectIntoWorkspace();
this.renderSubjectsBar();
},
syncCurrentSubjectState(currentParsedData, currentSettings) {
if (!this.currentUser || !this.activeSubjectId) return;
const subjects = this.getUserSubjects();
const sub = subjects[this.activeSubjectId];
if (!sub) return;
if (currentParsedData && currentParsedData.questions && currentParsedData.questions.length > 0) {
sub.parsedData = currentParsedData;
}
if (currentSettings) sub.settings = currentSettings;
sub.updatedAt = new Date().toLocaleString('vi-VN');
this.saveUserSubjects(subjects);
this.renderSubjectsBar();
},
loadActiveSubjectIntoWorkspace() {
if (!this.currentUser || !this.activeSubjectId) return;
const subjects = this.getUserSubjects();
const sub = subjects[this.activeSubjectId];
if (!sub) return;
const cfg = sub.settings || {};
document.getElementById('cfg-from').value = cfg.from ?? '';
document.getElementById('cfg-to').value = cfg.to ?? '';
document.getElementById('cfg-count').value = cfg.count ?? 50;
document.getElementById('cfg-time').value = cfg.time ?? 60;
document.getElementById('cfg-mode').value = cfg.mode ?? 'exam';
document.getElementById('cfg-shuffle-q').checked = cfg.shuffleQ !== false;
document.getElementById('cfg-shuffle-opt').checked = cfg.shuffleOpt !== false;
if (sub.parsedData && sub.parsedData.questions && sub.parsedData.questions.length > 0) {
parsedData = sub.parsedData;
applyParsedDataToUI(parsedData, `✅ Đã tự động khôi phục dữ liệu môn "${sub.name}" (${parsedData.questions.length} câu).`);
} else {
parsedData = { theorySections: [], questions: [], matchedCount: 0, duplicateRemoved: 0 };
document.getElementById('raw-input').value = '';
document.getElementById('parse-summary').classList.add('hidden');
document.getElementById('nav-exam').disabled = true;
document.getElementById('nav-theory').disabled = true;
document.getElementById('quiz-badge').textContent = '0';
document.getElementById('theory-badge').textContent = '0';
const statusEl = document.getElementById('file-status');
statusEl.classList.remove('hidden');
statusEl.textContent = `📂 Không gian môn "${sub.name}" đang trống. Hãy tải file Word/TXT hoặc dán đề vào bên dưới!`;
}
},
renderSubjectsBar() {
const container = document.getElementById('subject-tabs-list');
if (!container || !this.currentUser) return;
const subjects = this.getUserSubjects();
container.innerHTML = Object.values(subjects).map(sub => {
const isActive = sub.id === this.activeSubjectId;
const qCount = sub.parsedData?.questions?.length || 0;
return `
<div class="subject-pill ${isActive ? 'active' : ''}" onclick="AuthService.switchSubject('${sub.id}')">
<span>📘 <strong>${escapeHtml(sub.name)}</strong> <small>(${qCount} câu)</small></span>
${Object.keys(subjects).length > 1
? `<button type="button" class="del-sub-btn" onclick="event.stopPropagation(); AuthService.deleteSubject('${sub.id}')" title="Xóa môn này">×</button>`
: ''}
</div>
`;
}).join('');
},
async saveExamHistory(record) {
if (!this.currentUser) return;
const subjects = this.getUserSubjects();
const subName = subjects[this.activeSubjectId]?.name || 'Chung';
const key = `QM_HISTORY_${this.currentUser.uid}`;
const list = JSON.parse(localStorage.getItem(key) || '[]');
list.unshift({ ...record, subjectName: subName, date: new Date().toLocaleString('vi-VN') });
localStorage.setItem(key, JSON.stringify(list.slice(0, 50)));
    this.cloudSetMeta('history', localStorage.getItem(key));
this.renderUserHistory();
},
renderUserHistory() {
if (!this.currentUser) return;
const list = JSON.parse(localStorage.getItem(`QM_HISTORY_${this.currentUser.uid}`) || '[]');
const el = document.getElementById('exam-history-list');
if (!el) return;
el.innerHTML = list.length
? list.map(h => `
<div class="saved-item">
<div>
<span class="badge badge-info">${escapeHtml(h.subjectName)}</span>
<strong>Điểm: <span class="text-primary">${h.score}/10</span></strong>
<small class="text-muted"> (Đúng ${h.correct}/${h.total} • ${h.date})</small>
</div>
</div>
`).join('')
: '<p class="text-muted" style="font-size:13px;">Chưa có lịch sử làm bài nào.</p>';
},
async publishSharedDeck() {
if (!this.currentUser || !['admin', 'creator'].includes(this.currentUser.role)) {
alert('⛔ Chỉ Admin hoặc Người tạo đề mới có quyền đăng đề dùng chung!');
return;
}
if (!parsedData.questions || parsedData.questions.length === 0) {
alert('Hãy tách một bộ đề trước khi phát hành!');
return;
}
const subjects = this.getUserSubjects();
const defaultTitle = subjects[this.activeSubjectId]?.name || `Bộ đề ${parsedData.questions.length} câu`;
const title = prompt('Nhập tên bộ đề dùng chung cho cả lớp:', defaultTitle);
if (!title) return;
const newDeck = {
title: title.trim(),
authorUid: this.currentUser.uid,
author: this.currentUser.name,
createdAt: new Date().toISOString(),
totalQuestions: parsedData.questions.length,
parsedData
};
if (this.useCloud && this.db && byteSize(JSON.stringify(newDeck)) > FIRESTORE_DOC_SAFE_BYTES) {
alert('❌ Bộ đề quá lớn để phát hành (vượt ~1MB). Hãy chia nhỏ bộ đề rồi đăng từng phần.');
return;
}
if (this.useCloud && this.db) {
try {
await this.db.collection('shared_decks').add(newDeck);
await this.syncCloudData();
} catch (err) {
alert('❌ Lỗi quyền Firestore: ' + err.message);
return;
}
} else {
const sharedDecks = JSON.parse(localStorage.getItem('QM_SHARED_DECKS') || '[]');
sharedDecks.unshift({ id: 'shared_' + Date.now(), ...newDeck });
localStorage.setItem('QM_SHARED_DECKS', JSON.stringify(sharedDecks));
}
alert(`✅ Đã phát hành "${title}" vào Thư viện Đề chung cho tất cả tài khoản!`);
this.renderSharedDecks();
},
renderSharedDecks() {
const sharedDecks = this.useCloud
? this.cachedSharedDecks
: JSON.parse(localStorage.getItem('QM_SHARED_DECKS') || '[]');
const el = document.getElementById('shared-decks-list');
if (!el) return;
el.innerHTML = sharedDecks.length
? sharedDecks.map((d, idx) => `
<div class="saved-item">
<div>
<strong>🌐 ${escapeHtml(d.title)}</strong>
<small class="text-muted"> (${d.totalQuestions} câu • Đăng bởi ${escapeHtml(d.author)})</small>
</div>
<button type="button" class="btn btn-sm btn-primary" onclick="importSharedDeckToCurrentSubject(${idx})">Nạp vào môn đang học</button>
</div>
`).join('')
: '<p class="text-muted" style="font-size:13px;">Chưa có đề dùng chung nào từ Quản trị viên.</p>';
},
getUserRegistry() {
return this.useCloud ? this.cachedRegistry : JSON.parse(localStorage.getItem('QM_USER_REGISTRY') || '{}');
},
saveUserRegistry(reg) {
if (this.useCloud) {
this.cachedRegistry = reg;
} else {
localStorage.setItem('QM_USER_REGISTRY', JSON.stringify(reg));
}
},
async changeUserRole(targetUid, newRole) {
if (!this.currentUser || this.currentUser.role !== 'admin') return;
const reg = this.getUserRegistry();
if (!reg[targetUid]) return;
reg[targetUid].role = newRole;
this.saveUserRegistry(reg);
if (this.useCloud && this.db) {
try {
await this.db.collection('users_registry').doc(targetUid).update({ role: newRole });
} catch (err) {
alert('❌ Từ chối quyền trên server: ' + err.message);
}
}
this.renderAdminPanel();
},
async toggleUserLock(targetUid) {
if (!this.currentUser || this.currentUser.role !== 'admin') return;
if (targetUid === this.currentUser.uid) {
alert('Không thể tự khóa tài khoản Admin đang đăng nhập!');
return;
}
const reg = this.getUserRegistry();
if (!reg[targetUid]) return;
const newStatus = reg[targetUid].status === 'locked' ? 'active' : 'locked';
reg[targetUid].status = newStatus;
this.saveUserRegistry(reg);
if (this.useCloud && this.db) {
await this.db.collection('users_registry').doc(targetUid).update({ status: newStatus });
}
this.renderAdminPanel();
},
  async generateUserOTP(targetUid) {
if (!this.currentUser || this.currentUser.role !== 'admin') return;
if (this.useCloud) {
alert('Chế độ Cloud dùng email đặt lại mật khẩu của Firebase nên không cần mã OTP. Người dùng chỉ cần bấm "Quên mật khẩu" ở màn hình đăng nhập.');
return;
}
const reg = this.getUserRegistry();
const user = reg[targetUid];
if (!user) return;
const n = crypto.getRandomValues(new Uint32Array(1))[0];
const otpCode = String(100000 + (n % 900000));
const salt = randomHex(16);
const expiresAt = Date.now() + 15 * 60 * 1000;
const expiresStr = new Date(expiresAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
user.resetOtp = {
hash: await sha256Hex(salt + otpCode),
salt,
expiresAt,
expiresStr,
attempts: 0
};
this.saveUserRegistry(reg);
this.renderAdminPanel();
if (navigator.clipboard) navigator.clipboard.writeText(otpCode).catch(() => {});
alert(`🔑 Đã cấp mã OTP cho "${user.name}" (${user.email}):\n\nMã OTP: ${otpCode}\nHiệu lực đến: ${expiresStr}\n\nMã chỉ hiển thị một lần. Nhập sai quá 5 lần sẽ bị vô hiệu.`);
},
  async resetPasswordWithOTP(emailInput, otpInput, newPassword) {
const key = (emailInput || '').trim().toLowerCase();
const otp = (otpInput || '').trim();
if (!key) {
alert('Vui lòng nhập Email hoặc Tên đăng nhập!');
return;
}
if (this.useCloud && this.auth) {
try {
await this.auth.sendPasswordResetEmail(key);
alert('📧 Hệ thống Cloud Firebase đã gửi liên kết đặt lại mật khẩu trực tiếp về email ' + key + '!');
toggleForgotMode(null, false);
} catch (err) {
alert('Lỗi gửi email khôi phục: ' + err.message);
}
return;
}
if (!otp || !newPassword) {
alert('Vui lòng nhập đầy đủ Mã OTP và Mật khẩu mới!');
return;
}
if (newPassword.length < 6) {
alert('Mật khẩu mới cần ít nhất 6 ký tự!');
return;
}
const reg = this.getUserRegistry();
const targetUser = Object.values(reg).find(u => (u.email || '').toLowerCase() === key);
const otpRec = targetUser && targetUser.resetOtp;
if (!otpRec) {
alert('❌ Mã OTP không chính xác hoặc tài khoản không tồn tại!');
return;
}
if (Date.now() > otpRec.expiresAt) {
delete targetUser.resetOtp;
this.saveUserRegistry(reg);
alert('⏰ Mã OTP đã hết hạn! Hãy xin Admin cấp mã mới.');
return;
}
if ((otpRec.attempts || 0) >= 5) {
delete targetUser.resetOtp;
this.saveUserRegistry(reg);
alert('⛔ Nhập sai quá 5 lần. Hãy xin Admin cấp mã OTP mới.');
return;
}
if ((await sha256Hex(otpRec.salt + otp)) !== otpRec.hash) {
otpRec.attempts = (otpRec.attempts || 0) + 1;
this.saveUserRegistry(reg);
alert('❌ Mã OTP không chính xác!');
return;
}
const usersDB = JSON.parse(localStorage.getItem('QM_LOCAL_USERS') || '{}');
if (!usersDB[key]) usersDB[key] = { uid: targetUser.uid, email: key, name: targetUser.name, isCloud: false };
await setLocalPassword(usersDB[key], newPassword);
localStorage.setItem('QM_LOCAL_USERS', JSON.stringify(usersDB));
delete targetUser.resetOtp;
this.saveUserRegistry(reg);
alert('✅ Đặt lại mật khẩu thành công!');
toggleForgotMode(null, false);
},
async deleteUserAccount(targetUid) {
if (!this.currentUser || this.currentUser.role !== 'admin') return;
if (targetUid === this.currentUser.uid) {
alert('⛔ Không thể tự xóa tài khoản Admin đang đăng nhập!');
return;
}
const reg = this.getUserRegistry();
const target = reg[targetUid];
if (!target) return;
if (!confirm(`⚠️ Xóa vĩnh viễn tài khoản "${target.name}" (${target.email})?`)) return;
const emailKey = (target.email || '').toLowerCase();
if (this.useCloud && this.db) {
reg[targetUid] = { ...target, status: 'locked', deleted: true };
} else {
delete reg[targetUid];
}
this.saveUserRegistry(reg);
const usersDB = JSON.parse(localStorage.getItem('QM_LOCAL_USERS') || '{}');
if (usersDB[emailKey]) {
delete usersDB[emailKey];
localStorage.setItem('QM_LOCAL_USERS', JSON.stringify(usersDB));
}
localStorage.removeItem(`QM_SUBJECTS_${targetUid}`);
localStorage.removeItem(`QM_HISTORY_${targetUid}`);
localStorage.removeItem(`QM_LAST_SUB_${targetUid}`);
if (this.useCloud && this.db) {
try {
await this.deleteUserCloudData(targetUid);
await this.db.collection('users_registry').doc(targetUid).update({ status: 'locked', deleted: true, deletedAt: new Date().toISOString() });
} catch (err) {
alert('❌ Không xóa được trên server: ' + err.message + '\n(Hãy kiểm tra đã Publish firestore.rules mới chưa.)');
await this.syncCloudData();
this.renderAdminPanel();
return;
}
}
this.renderAdminPanel();
alert(this.useCloud
? `🗑️ Đã xóa dữ liệu và khóa vĩnh viễn tài khoản "${target.name}".\nTài khoản đăng nhập Firebase vẫn còn nhưng không thể sử dụng. Muốn xóa hẳn hãy dùng admin_cli.py (mục 4) hoặc Firebase Console → Authentication.`
: `🗑️ Đã xóa tài khoản "${target.name}".`);
},
renderAdminPanel() {
if (!this.currentUser || this.currentUser.role !== 'admin') return;
const reg = this.getUserRegistry();
const tbody = document.getElementById('admin-users-tbody');
if (!tbody) return;
tbody.innerHTML = Object.values(reg).filter(u => !u.deleted).map(u => {
const hasValidOtp = u.resetOtp && Date.now() <= u.resetOtp.expiresAt;
const otpCellHtml = hasValidOtp
? `<span class="badge badge-warning" style="font-family:monospace;">🔑 Đã cấp</span><br><small class="text-muted">Hết hạn: ${escapeHtml(u.resetOtp.expiresStr)}</small>`
: `<small class="text-muted">Chưa cấp</small>`;
const isSelf = u.uid === this.currentUser.uid;
return `
<tr>
<td><strong>${escapeHtml(u.name)}</strong><br><small class="text-muted">${escapeHtml(u.email)}</small></td>
<td>
<select class="role-select" onchange="AuthService.changeUserRole('${u.uid}', this.value)" ${isSelf ? 'disabled' : ''}>
<option value="admin" ${u.role === 'admin' ? 'selected' : ''}>👑 Admin</option>
<option value="creator" ${u.role === 'creator' ? 'selected' : ''}>✍️ Người tạo đề</option>
<option value="student" ${u.role === 'student' ? 'selected' : ''}>🎓 Học viên</option>
</select>
</td>
<td><small>${escapeHtml(u.lastLogin || '-')}</small><br><small class="text-muted">(${u.loginCount || 1} lần)</small></td>
<td>${otpCellHtml}</td>
<td>
<span class="badge ${u.status === 'locked' ? 'badge-danger' : 'badge-success'}">
${u.status === 'locked' ? 'Đã khóa' : 'Hoạt động'}
</span>
</td>
<td>
<div style="display:flex; gap:6px; flex-wrap:wrap;">
<button type="button" class="btn btn-sm btn-outline" onclick="AuthService.generateUserOTP('${u.uid}')">🔑 Cấp OTP</button>
${!isSelf ? `
<button type="button" class="btn btn-sm btn-outline" onclick="AuthService.toggleUserLock('${u.uid}')">
${u.status === 'locked' ? 'Mở khóa' : 'Khóa'}
</button>
<button type="button" class="btn btn-sm btn-outline text-danger" onclick="AuthService.deleteUserAccount('${u.uid}')">🗑️ Xóa</button>
` : '<small class="text-muted">(Bạn)</small>'}
</div>
</td>
</tr>
`;
}).join('');
if (typeof this.renderAssignAdmin === 'function') this.renderAssignAdmin();
},
updateAuthUI() {
const guestBox = document.getElementById('auth-guest-box');
const userBox = document.getElementById('auth-user-box');
const workspaceBar = document.getElementById('subject-workspace-bar');
const dashPanel = document.getElementById('user-dashboard-panel');
const adminNavBtn = document.getElementById('nav-admin');
const publishBtn = document.getElementById('btn-publish-shared');
const assignedNavBtn = document.getElementById('nav-assigned');
this.renderSharedDecks();
if (this.currentUser) {
guestBox.classList.add('hidden');
userBox.classList.remove('hidden');
workspaceBar.classList.remove('hidden');
dashPanel.classList.remove('hidden');
const roleLabels = { admin: '👑 Admin', creator: '✍️ Tạo đề', student: '🎓 Học viên' };
document.getElementById('user-display-name').textContent = this.currentUser.name;
document.getElementById('user-role-badge').textContent = roleLabels[this.currentUser.role] || '🎓 Học viên';
adminNavBtn.classList.toggle('hidden', this.currentUser.role !== 'admin');
publishBtn.classList.toggle('hidden', !['admin', 'creator'].includes(this.currentUser.role));
if (assignedNavBtn) assignedNavBtn.classList.toggle('hidden', !this.useCloud);
if (typeof this.updateAssignedBadge === 'function') this.updateAssignedBadge();
if (this.currentUser.role === 'admin') this.loadCloudApiKeys();
} else {
guestBox.classList.remove('hidden');
userBox.classList.add('hidden');
workspaceBar.classList.add('hidden');
dashPanel.classList.add('hidden');
adminNavBtn.classList.add('hidden');
publishBtn.classList.add('hidden');
if (assignedNavBtn) assignedNavBtn.classList.add('hidden');
this.assignments = []; this.assignSubs = {}; this.mySubs = {};
}
}
};
function importSharedDeckToCurrentSubject(idx) {
const sharedDecks = AuthService.useCloud
? AuthService.cachedSharedDecks
: JSON.parse(localStorage.getItem('QM_SHARED_DECKS') || '[]');
if (!sharedDecks[idx]) return;
parsedData = JSON.parse(JSON.stringify(sharedDecks[idx].parsedData));
applyParsedDataToUI(parsedData, `✅ Đã nạp bộ đề dùng chung "${sharedDecks[idx].title}"!`);
if (AuthService.currentUser) {
AuthService.syncCurrentSubjectState(parsedData, null);
}
}

/* ===== v4: Giao bài cho người được chỉ định (chỉ Admin được giao) =====
   Firestore:
   - assignments/{id}                    : thông tin bài giao
   - assignments/{id}/content/deck       : { json } nội dung câu hỏi
   - assignments/{id}/submissions/{uid}  : kết quả của từng người được giao
*/
Object.assign(AuthService, {
  assignments: [],
  assignSubs: {},   // admin: { [assignmentId]: { [uid]: submission } }
  mySubs: {},       // người dùng thường: { [assignmentId]: submission }
  _asgPicked: new Set(),
  _asgOpen: {},

  // ---------- Tiện ích ----------
  _asgFmt(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleString('vi-VN');
  },
  _asgIsOverdue(a) {
    return !!(a && a.dueAt && Date.now() > new Date(a.dueAt).getTime());
  },
  _asgModeLabel(m) {
    return m === 'practice' ? 'Luyện tập' : 'Thi thật';
  },
  getMyAssignments() {
    if (!this.currentUser) return [];
    const uid = this.currentUser.uid;
    return this.assignments.filter(a => Array.isArray(a.assignedTo) && a.assignedTo.includes(uid));
  },
  getMySub(a) {
    if (!a || !this.currentUser) return null;
    return this.mySubs[a.id] || (this.assignSubs[a.id] || {})[this.currentUser.uid] || null;
  },
  updateAssignedBadge() {
    const badge = document.getElementById('assigned-badge');
    if (!badge) return;
    badge.textContent = this.getMyAssignments().filter(a => !this.getMySub(a)).length;
  },

  // ---------- Tải dữ liệu ----------
  async loadAssignments() {
    if (!this.useCloud || !this.db || !this.currentUser) {
      this.assignments = [];
      this.assignSubs = {};
      this.mySubs = {};
      this.updateAssignedBadge();
      return;
    }
    const uid = this.currentUser.uid;
    const isAdmin = this.currentUser.role === 'admin';
    try {
      const col = this.db.collection('assignments');
      // Người dùng thường bắt buộc phải lọc theo assignedTo để qua được luật bảo mật
      const snap = isAdmin ? await col.get() : await col.where('assignedTo', 'array-contains', uid).get();
      this.assignments = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      if (isAdmin) {
        const subs = {};
        await Promise.all(this.assignments.map(async a => {
          const s = await col.doc(a.id).collection('submissions').get();
          const m = {};
          s.forEach(x => { m[x.id] = x.data(); });
          subs[a.id] = m;
        }));
        this.assignSubs = subs;
        this.mySubs = {};
      } else {
        const mine = {};
        await Promise.all(this.assignments.map(async a => {
          const d = await col.doc(a.id).collection('submissions').doc(uid).get();
          if (d.exists) mine[a.id] = d.data();
        }));
        this.mySubs = mine;
        this.assignSubs = {};
      }
    } catch (err) {
      console.warn('Không thể tải bài được giao:', err);
    }
    this.updateAssignedBadge();
  },

  // ---------- Phía người làm bài ----------
  async refreshAssignedView() {
    this.renderAssignedView();
    await this.loadAssignments();
    this.renderAssignedView();
  },

  renderAssignedView() {
    const el = document.getElementById('assigned-list');
    if (!el) return;
    if (!this.useCloud) {
      el.innerHTML = '<p class="text-muted" style="font-size:13px;">Tính năng bài được giao cần bật Firebase Cloud.</p>';
      return;
    }
    const mine = this.getMyAssignments();
    if (!mine.length) {
      el.innerHTML = '<p class="text-muted" style="font-size:13px;">Hiện chưa có bài nào được giao cho bạn.</p>';
      return;
    }
    // Bài chưa làm lên trước, trong cùng nhóm thì bài có hạn sớm hơn lên trước
    const sorted = [...mine].sort((a, b) => {
      const da = this.getMySub(a) ? 1 : 0, db = this.getMySub(b) ? 1 : 0;
      if (da !== db) return da - db;
      const ta = a.dueAt ? new Date(a.dueAt).getTime() : Infinity;
      const tb = b.dueAt ? new Date(b.dueAt).getTime() : Infinity;
      if (ta !== tb) return ta - tb;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
    el.innerHTML = sorted.map(a => {
      const sub = this.getMySub(a);
      const overdue = this._asgIsOverdue(a);
      const nQ = a.examQuestions > 0 ? Math.min(a.examQuestions, a.totalQuestions) : a.totalQuestions;
      const dueHtml = a.dueAt
        ? `<span class="badge ${overdue && !sub ? 'badge-danger' : 'badge-warning'}">⏰ Hạn: ${escapeHtml(this._asgFmt(a.dueAt))}${overdue && !sub ? ' (đã quá hạn)' : ''}</span>`
        : '<span class="badge badge-info">Không giới hạn hạn nộp</span>';
      const statusHtml = sub
        ? `<span class="badge badge-success">✅ Đã làm ${sub.attempts || 1} lần</span> <small class="text-muted">Gần nhất: <strong>${Number(sub.score).toFixed(2)}</strong>/10 • Cao nhất: <strong>${Number(sub.bestScore ?? sub.score).toFixed(2)}</strong>/10${sub.late ? ' • có lần nộp muộn' : ''}</small>`
        : '<span class="badge badge-danger">⏳ Chưa làm</span>';
      return `
<div class="asg-item">
  <div class="asg-head">
    <div>
      <strong>📌 ${escapeHtml(a.title)}</strong>
      <div class="asg-meta">${nQ} câu • ${a.timeMinutes > 0 ? a.timeMinutes + ' phút' : 'Không giới hạn thời gian'} • ${this._asgModeLabel(a.mode)} • Giao bởi ${escapeHtml(a.createdByName || 'Admin')} (${escapeHtml(this._asgFmt(a.createdAt))})</div>
    </div>
    <button type="button" class="btn btn-sm btn-success" onclick="AuthService.startAssignment('${escapeHtml(a.id)}')">${sub ? '🔄 Làm lại' : '🎯 Làm bài'}</button>
  </div>
  <div style="margin-top:8px; display:flex; gap:8px; flex-wrap:wrap; align-items:center;">${dueHtml} ${statusHtml}</div>
  ${a.note ? `<div class="asg-note">💬 ${escapeHtml(a.note)}</div>` : ''}
</div>`;
    }).join('');
  },

  async startAssignment(id) {
    const a = this.assignments.find(x => x.id === id);
    if (!a || !this.useCloud || !this.db) return;
    if (examState.isInProgress) {
      alert('🚫 Bạn đang trong giờ làm bài khác!');
      return;
    }
    const nQ = a.examQuestions > 0 ? Math.min(a.examQuestions, a.totalQuestions) : a.totalQuestions;
    let msg = `Bắt đầu bài "${a.title}"?\n\n• ${nQ} câu\n• ${a.timeMinutes > 0 ? a.timeMinutes + ' phút' : 'Không giới hạn thời gian'}\n• Chế độ: ${this._asgModeLabel(a.mode)}`;
    if (this._asgIsOverdue(a)) msg += '\n\n⚠️ Bài đã quá hạn nộp, kết quả sẽ được ghi nhận là nộp muộn.';
    if (!confirm(msg)) return;
    try {
      const snap = await this.db.collection('assignments').doc(id).collection('content').doc('deck').get();
      if (!snap.exists) {
        alert('❌ Không tìm thấy nội dung bài giao (có thể đã bị xóa).');
        return;
      }
      const deck = JSON.parse(snap.data().json);
      if (!deck.questions || !deck.questions.length) {
        alert('❌ Bài giao này không có câu hỏi.');
        return;
      }
      await startExam(deck.questions.map((q, i) => ({ ...q, qid: i })), {
        assignmentId: id,
        title: a.title,
        count: a.examQuestions || 0,
        time: a.timeMinutes || 0,
        mode: a.mode || 'exam',
        shuffleQ: a.shuffleQ !== false,
        shuffleOpt: a.shuffleOpt !== false
      });
    } catch (err) {
      alert('❌ Không tải được nội dung bài giao: ' + err.message);
    }
  },

  // ---------- Gọi Cloud Function (AI và chấm bài giao trên máy chủ) ----------
  _fn(name) {
    return firebase.app().functions('us-central1').httpsCallable(name);
  },
  _fnErrMsg(err) {
    return String((err && err.message) || 'Lỗi máy chủ')
      .replace(/^(internal|failed-precondition|permission-denied|invalid-argument|not-found|resource-exhausted|unauthenticated):\s*/i, '');
  },
  async callGeminiCloud(payload) {
    if (!this.useCloud || !this.currentUser) throw new Error('Cần đăng nhập để dùng AI.');
    try {
      const res = await this._fn('geminiGenerate')({ payload });
      return res.data;
    } catch (err) {
      throw new Error(this._fnErrMsg(err));
    }
  },
  async beginAssignmentAttempt(assignmentId, qids) {
    try {
      const res = await this._fn('startAssignmentAttempt')({ assignmentId, qids });
      return res.data.attemptId;
    } catch (err) {
      alert('❌ Không bắt đầu được bài giao: ' + this._fnErrMsg(err));
      return null;
    }
  },
  async checkAssignmentAnswer(assignmentId, attemptId, qid, text) {
    try {
      const res = await this._fn('checkAssignmentAnswer')({ assignmentId, attemptId, qid, text });
      return res.data;
    } catch (err) {
      alert('❌ Không kiểm tra được đáp án: ' + this._fnErrMsg(err));
      return null;
    }
  },
  async submitAssignmentAttempt(assignmentId, attemptId, answers) {
    if (!this.useCloud || !this.currentUser) return null;
    try {
      const res = await this._fn('submitAssignmentAttempt')({ assignmentId, attemptId, answers });
      await this.loadAssignments();
      return res.data;
    } catch (err) {
      alert('⚠️ Không nộp được bài giao (bạn có thể thử nộp lại): ' + this._fnErrMsg(err));
      return null;
    }
  },

  // ---------- Phía Admin: tạo bài giao ----------
  async refreshAssignmentsAdmin() {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    await this.loadCloudApiKeys(true);
    this.renderAssignAdmin();
    await this.loadAssignments();
    this.renderAssignAdminList();
  },

  renderAssignAdmin() {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    this.renderAssignSources();
    this.renderAssignUsers();
    this.renderAssignAdminList();
  },

  _asgSources() {
    const list = [];
    if (typeof parsedData !== 'undefined' && parsedData.questions && parsedData.questions.length) {
      list.push({ value: 'current', label: `🆕 Bộ đề đang nạp ở trang Nhập tài liệu (${parsedData.questions.length} câu)` });
    }
    (this.cachedSharedDecks || []).forEach(d => {
      list.push({ value: 'shared:' + d.id, label: `🌐 ${d.title} (${d.totalQuestions} câu)` });
    });
    if (typeof getArchiveBundles === 'function') {
      getArchiveBundles().filter(b => b.type === 'deck').forEach(b => {
        list.push({ value: 'archive:' + b.id, label: `📁 ${b.label} (${b.total || (b.questions || []).length} câu)` });
      });
    }
    return list;
  },

  _asgResolveSource(value) {
    if (!value) return null;
    if (value === 'current') {
      return {
        name: (typeof currentSourceTitle !== 'undefined' && currentSourceTitle) || 'Bộ đề',
        questions: parsedData.questions || []
      };
    }
    if (value.startsWith('shared:')) {
      const d = (this.cachedSharedDecks || []).find(x => x.id === value.slice(7));
      return d && d.parsedData ? { name: d.title, questions: d.parsedData.questions || [] } : null;
    }
    if (value.startsWith('archive:')) {
      const b = getArchiveBundles().find(x => x.id === value.slice(8));
      return b ? { name: b.deckName || b.label, questions: b.questions || [] } : null;
    }
    return null;
  },

  renderAssignSources() {
    const sel = document.getElementById('asg-source');
    if (!sel) return;
    const prev = sel.value;
    const list = this._asgSources();
    sel.innerHTML = list.length
      ? list.map(s => `<option value="${escapeHtml(s.value)}">${escapeHtml(s.label)}</option>`).join('')
      : '<option value="">(Chưa có bộ đề — hãy tách hoặc nạp đề ở trang Nhập tài liệu)</option>';
    if (prev && list.some(s => s.value === prev)) sel.value = prev;
  },

  onAssignSourceChange() {
    const titleEl = document.getElementById('asg-title');
    const src = this._asgResolveSource(document.getElementById('asg-source').value);
    if (titleEl && src && !titleEl.value.trim()) titleEl.value = src.name;
  },

  _asgFilteredUsers() {
    const q = ((document.getElementById('asg-search') || {}).value || '').trim().toLowerCase();
    return Object.values(this.getUserRegistry())
      .filter(u => u.status !== 'locked' && !u.deleted)
      .filter(u => !q || (u.name || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'vi'));
  },

  renderAssignUsers() {
    const box = document.getElementById('asg-users-list');
    if (!box) return;
    const roleLabels = { admin: '👑 Admin', creator: '✍️ Tạo đề', student: '🎓 Học viên' };
    const users = this._asgFilteredUsers();
    box.innerHTML = users.length
      ? users.map(u => `
<label class="asg-user">
  <input type="checkbox" ${this._asgPicked.has(u.uid) ? 'checked' : ''} onchange="AuthService.toggleAssignPick('${escapeHtml(u.uid)}', this.checked)">
  <span><strong>${escapeHtml(u.name)}</strong> <small class="text-muted">${escapeHtml(u.email)}</small></span>
  <span class="sync-tag">${roleLabels[u.role] || '🎓 Học viên'}</span>
</label>`).join('')
      : '<p class="text-muted" style="padding:8px; font-size:13px;">Không tìm thấy tài khoản phù hợp.</p>';
    const cnt = document.getElementById('asg-picked-count');
    if (cnt) cnt.textContent = this._asgPicked.size;
  },

  toggleAssignPick(uid, checked) {
    if (checked) this._asgPicked.add(uid); else this._asgPicked.delete(uid);
    const cnt = document.getElementById('asg-picked-count');
    if (cnt) cnt.textContent = this._asgPicked.size;
  },
  pickAllAssignUsers() {
    this._asgFilteredUsers().forEach(u => this._asgPicked.add(u.uid));
    this.renderAssignUsers();
  },
  pickStudentsOnly() {
    this._asgFilteredUsers().filter(u => u.role === 'student').forEach(u => this._asgPicked.add(u.uid));
    this.renderAssignUsers();
  },
  clearAssignPicks() {
    this._asgPicked.clear();
    this.renderAssignUsers();
  },

  async createAssignment() {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      alert('⛔ Chỉ Admin mới được giao bài!');
      return;
    }
    if (!this.useCloud || !this.db) {
      alert('Tính năng giao bài cần bật Firebase Cloud (điền FIREBASE_CONFIG trong auth.js).');
      return;
    }
    const src = this._asgResolveSource(document.getElementById('asg-source').value);
    if (!src || !src.questions.length) {
      alert('Hãy chọn một bộ đề có câu hỏi để giao!');
      return;
    }
    const title = document.getElementById('asg-title').value.trim();
    if (!title) {
      alert('Hãy nhập tiêu đề bài giao!');
      return;
    }
    const assignedTo = [...this._asgPicked];
    if (!assignedTo.length) {
      alert('Hãy chọn ít nhất 1 người nhận bài!');
      return;
    }

    // Câu chưa có đáp án đúng thì không chấm được -> chỉ giao câu đã có đáp án
    let questions = src.questions.map((q, i) => ({
      number: q.number || (i + 1),
      chapter: q.chapter || '',
      passage: q.passage || '',
      question: q.question,
      options: [...(q.options || [])],
      correctIndex: q.correctIndex,
      explanation: q.explanation || ''
    }));
    const missing = questions.filter(q => !(q.correctIndex >= 0)).length;
    if (missing > 0) {
      if (!confirm(`Có ${missing} câu chưa có đáp án đúng nên không chấm điểm được.\nBấm OK để chỉ giao các câu đã có đáp án (${questions.length - missing} câu).`)) return;
      questions = questions.filter(q => q.correctIndex >= 0);
    }
    if (!questions.length) {
      alert('Bộ đề này chưa có câu nào có đáp án đúng!');
      return;
    }

    // Đề học viên xem: KHÔNG có đáp án đúng và lời giải
    const publicQs = questions.map(q => ({
      number: q.number, chapter: q.chapter, passage: q.passage, question: q.question,
      options: q.options, correctIndex: -1, explanation: ''
    }));
    const json = JSON.stringify({ questions: publicQs });
    // Đáp án và lời giải riêng: chỉ Admin và Cloud Function đọc được
    const keyJson = JSON.stringify(questions.map(q => ({
      correct: q.options[q.correctIndex], explanation: q.explanation || ''
    })));
    if (byteSize(json) > 900000 || byteSize(keyJson) > 900000) {
      alert('❌ Bộ đề quá lớn để giao (vượt giới hạn ~900KB). Hãy chia nhỏ bộ đề rồi giao từng phần.');
      return;
    }

    const dueRaw = document.getElementById('asg-due').value;
    let dueAt = '';
    if (dueRaw) {
      const dueDate = new Date(dueRaw);
      if (isNaN(dueDate.getTime()) || dueDate.getTime() < Date.now()) {
        alert('Hạn nộp phải là một thời điểm trong tương lai!');
        return;
      }
      dueAt = dueDate.toISOString();
    }

    const examQuestions = Math.min(Math.max(0, parseInt(document.getElementById('asg-count').value, 10) || 0), questions.length);
    const timeMinutes = Math.min(Math.max(0, parseInt(document.getElementById('asg-time').value, 10) || 0), 300);
    const meta = {
      title: title.slice(0, 150),
      note: document.getElementById('asg-note').value.trim().slice(0, 500),
      deckName: src.name,
      createdBy: this.currentUser.uid,
      createdByName: this.currentUser.name,
      createdAt: new Date().toISOString(),
      dueAt,
      assignedTo,
      totalQuestions: questions.length,
      examQuestions,
      timeMinutes,
      mode: document.getElementById('asg-mode').value === 'practice' ? 'practice' : 'exam',
      shuffleQ: document.getElementById('asg-shuffle-q').checked,
      shuffleOpt: document.getElementById('asg-shuffle-opt').checked
    };

    try {
      const ref = this.db.collection('assignments').doc();
      const batch = this.db.batch();
      batch.set(ref, meta);
      batch.set(ref.collection('content').doc('deck'), { json });
      batch.set(ref.collection('private').doc('key'), { json: keyJson });
      await batch.commit();
    } catch (err) {
      alert('❌ Không giao được bài (kiểm tra đã Publish firestore.rules mới chưa): ' + err.message);
      return;
    }

    this._asgPicked.clear();
    document.getElementById('asg-title').value = '';
    document.getElementById('asg-note').value = '';
    document.getElementById('asg-due').value = '';
    await this.loadAssignments();
    this.renderAssignAdmin();
    alert(`✅ Đã giao bài "${meta.title}" cho ${assignedTo.length} người.`);
  },

  toggleAsgResults(id) {
    this._asgOpen[id] = !this._asgOpen[id];
    this.renderAssignAdminList();
  },

  async deleteAssignment(id) {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    const a = this.assignments.find(x => x.id === id);
    if (!a) return;
    if (!confirm(`⚠️ Xóa bài giao "${a.title}" và toàn bộ kết quả đã nộp? Hành động này không hoàn tác được.`)) return;
    try {
      const ref = this.db.collection('assignments').doc(id);
      for (const sub of ['submissions', 'content', 'attempts', 'private']) {
        const snap = await ref.collection(sub).get();
        await Promise.all(snap.docs.map(d => d.ref.delete()));
      }
      await ref.delete();
    } catch (err) {
      alert('❌ Lỗi xóa bài giao: ' + err.message);
      return;
    }
    delete this._asgOpen[id];
    await this.loadAssignments();
    this.renderAssignAdminList();
  },

  renderAssignAdminList() {
    const el = document.getElementById('asg-admin-list');
    if (!el) return;
    if (!this.useCloud) {
      el.innerHTML = '<p class="text-muted" style="font-size:13px;">Tính năng giao bài cần bật Firebase Cloud.</p>';
      return;
    }
    if (!this.assignments.length) {
      el.innerHTML = '<p class="text-muted" style="font-size:13px;">Bạn chưa giao bài nào.</p>';
      return;
    }
    const reg = this.getUserRegistry();
    el.innerHTML = this.assignments.map(a => {
      const subs = this.assignSubs[a.id] || {};
      const recipients = a.assignedTo || [];
      const done = recipients.filter(u => subs[u]).length;
      const open = !!this._asgOpen[a.id];
      const nQ = a.examQuestions > 0 ? Math.min(a.examQuestions, a.totalQuestions) : a.totalQuestions;
      let table = '';
      if (open) {
        const rows = recipients.map(uid => {
          const u = (reg[uid] && !reg[uid].deleted) ? reg[uid] : null;
          return { uid, u, s: subs[uid] };
        }).sort((x, y) => ((x.u && x.u.name) || '').localeCompare((y.u && y.u.name) || '', 'vi'));
        const best = rows.filter(r => r.s).map(r => Number(r.s.bestScore ?? r.s.score));
        const avg = best.length ? (best.reduce((p, c) => p + c, 0) / best.length).toFixed(2) : null;
        table = `
<div class="table-responsive" style="margin-top:10px;">
<table class="admin-table" style="min-width:560px;">
<thead><tr><th>Người nhận</th><th>Trạng thái</th><th>Điểm gần nhất</th><th>Điểm cao nhất</th><th>Số lần</th><th>Nộp lúc</th></tr></thead>
<tbody>${rows.map(r => `
<tr>
<td><strong>${escapeHtml(r.u ? r.u.name : '(tài khoản đã xóa)')}</strong><br><small class="text-muted">${escapeHtml(r.u ? r.u.email : r.uid)}</small></td>
<td>${r.s
  ? '<span class="badge badge-success">Đã nộp</span>' + (r.s.late ? ' <span class="badge badge-warning">Muộn</span>' : '')
  : '<span class="badge badge-danger">Chưa nộp</span>'}</td>
<td>${r.s ? Number(r.s.score).toFixed(2) + '/10 <small class="text-muted">(' + r.s.correct + '/' + r.s.total + ')</small>' : '-'}</td>
<td>${r.s ? Number(r.s.bestScore ?? r.s.score).toFixed(2) + '/10' : '-'}</td>
<td>${r.s ? (r.s.attempts || 1) : '-'}</td>
<td><small>${r.s ? escapeHtml(this._asgFmt(r.s.submittedAt)) : '-'}</small></td>
</tr>`).join('')}</tbody>
</table>
</div>
${avg !== null ? `<p class="text-muted" style="margin-top:8px; font-size:13px;">Điểm cao nhất trung bình của ${best.length} người đã nộp: <strong>${avg}/10</strong></p>` : ''}`;
      }
      return `
<div class="asg-item">
  <div class="asg-head">
    <div>
      <strong>📌 ${escapeHtml(a.title)}</strong>
      <div class="asg-meta">Bộ đề: ${escapeHtml(a.deckName || '')} • ${nQ}/${a.totalQuestions} câu • ${a.timeMinutes > 0 ? a.timeMinutes + ' phút' : 'Không giới hạn thời gian'} • ${this._asgModeLabel(a.mode)}</div>
      <div class="asg-meta">Hạn nộp: ${a.dueAt ? escapeHtml(this._asgFmt(a.dueAt)) + (this._asgIsOverdue(a) ? ' (đã hết hạn)' : '') : 'Không giới hạn'} • Giao lúc ${escapeHtml(this._asgFmt(a.createdAt))}</div>
      <div style="margin-top:6px;"><span class="badge ${done === recipients.length && done > 0 ? 'badge-success' : 'badge-warning'}">✅ ${done}/${recipients.length} đã nộp</span></div>
    </div>
    <div class="asg-actions">
      <button type="button" class="btn btn-sm btn-outline" onclick="AuthService.toggleAsgResults('${escapeHtml(a.id)}')">${open ? '▲ Ẩn kết quả' : '📊 Xem kết quả'}</button>
      <button type="button" class="btn btn-sm btn-outline text-danger" onclick="AuthService.deleteAssignment('${escapeHtml(a.id)}')">🗑️ Xóa</button>
    </div>
  </div>
  ${a.note ? `<div class="asg-note">💬 ${escapeHtml(a.note)}</div>` : ''}
  ${table}
</div>`;
    }).join('');
  },

  // ---------- Quản lý Kho Gemini API Keys trên Firestore (Admin thêm/xóa trên ĐT) ----------
  cloudApiKeys: [],
  cloudGeminiModel: '',

  maskApiKey(k) {
    const s = String(k || '').trim();
    if (s.length <= 12) return '••••••••';
    return `${s.slice(0, 8)}••••••••${s.slice(-4)}`;
  },

  applyCloudApiKeysToRuntime(keys, model) {
    const cleanKeys = Array.isArray(keys)
      ? keys.map(k => String(k || '').trim()).filter(Boolean)
      : [];
    this.cloudApiKeys = cleanKeys;
    if (model && String(model).trim()) {
      this.cloudGeminiModel = String(model).trim();
    }
    this.renderCloudApiKeysAdmin();
  },

  async loadCloudApiKeys(forceRefresh = false) {
    if (!this.useCloud || !this.db || !this.currentUser || this.currentUser.role !== 'admin') return;
    try {
      const snap = await this.db.collection('system_secrets').doc('gemini').get();
      if (snap.exists) {
        const data = snap.data() || {};
        this.applyCloudApiKeysToRuntime(data.keys || [], data.model || '');
      } else {
        this.applyCloudApiKeysToRuntime([], 'gemini-3.8-flash');
      }
    } catch (err) {
      console.warn('Không tải được kho API key từ Cloud:', err);
      this.renderCloudApiKeysAdmin(err.message);
    }
  },

  renderCloudApiKeysAdmin(errMsg = '') {
    const listEl = document.getElementById('admin-apikeys-list');
    const modelInput = document.getElementById('admin-gemini-model');
    if (modelInput && (this.cloudGeminiModel || window.GEMINI_MODEL)) {
      modelInput.value = this.cloudGeminiModel || window.GEMINI_MODEL;
    }
    if (!listEl) return;
    if (!this.useCloud) {
      listEl.innerHTML = '<p class="text-muted" style="font-size:13px;">Cần bật Firebase Cloud để lưu API Key lên đám mây.</p>';
      return;
    }
    if (errMsg) {
      listEl.innerHTML = `<p class="text-danger" style="font-size:13px;">⚠️ Chưa đọc được kho key (${escapeHtml(errMsg)}). Hãy kiểm tra đã cập nhật Firestore Rules cho <code>system_secrets/gemini</code> chưa.</p>`;
      return;
    }
    const keys = this.cloudApiKeys || [];
    if (!keys.length) {
      listEl.innerHTML = '<p class="text-muted" style="font-size:13px;">Chưa có API Key nào trên Cloud. Hãy dán key vào ô phía trên và bấm <strong>Thêm &amp; Lưu lên Cloud</strong>.</p>';
      return;
    }
    listEl.innerHTML = keys.map((k, idx) => `
      <div class="asg-item" style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:10px 12px;">
        <div>
          <strong>#${idx + 1}</strong> <code>${escapeHtml(this.maskApiKey(k))}</code>
          ${idx === 0 ? '<span class="badge badge-success" style="margin-left:6px;">Ưu tiên chạy đầu</span>' : ''}
        </div>
        <div style="display:flex; gap:6px;">
          ${idx > 0 ? `<button type="button" class="btn btn-sm btn-outline" onclick="AuthService.promoteCloudApiKey(${idx})">⬆️ Lên đầu</button>` : ''}
          <button type="button" class="btn btn-sm btn-outline text-danger" onclick="AuthService.removeCloudApiKey(${idx})">🗑️ Xóa</button>
        </div>
      </div>
    `).join('');
  },

  async _saveCloudApiConfig(newKeys, newModel) {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      alert('⛔ Chỉ Quản trị viên (Admin) mới có quyền chỉnh sửa kho API Key!');
      return false;
    }
    if (!this.useCloud || !this.db) {
      alert('⚠️ Chưa kết nối Firebase Cloud.');
      return false;
    }
    const cleanKeys = [...new Set((newKeys || []).map(k => String(k || '').trim()).filter(Boolean))];
    const model = String(newModel || this.cloudGeminiModel || window.GEMINI_MODEL || 'gemini-3.8-flash').trim();
    try {
      await this.db.collection('system_secrets').doc('gemini').set({
        keys: cleanKeys,
        model,
        updatedAt: new Date().toISOString(),
        updatedBy: this.currentUser.uid
      }, { merge: true });
      this.applyCloudApiKeysToRuntime(cleanKeys, model);
      return true;
    } catch (err) {
      alert('❌ Lỗi lưu lên Firestore (hãy kiểm tra lại Firestore Rules): ' + err.message);
      return false;
    }
  },

  async addCloudApiKeys() {
    const inputEl = document.getElementById('admin-new-apikeys');
    const modelEl = document.getElementById('admin-gemini-model');
    if (!inputEl) return;
    const raw = inputEl.value.trim();
    if (!raw) {
      alert('Vui lòng dán ít nhất 1 Gemini API Key vào ô nhập.');
      return;
    }
    const incoming = raw.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
    const invalid = incoming.filter(k => !k.startsWith('AIza') || k.length < 25);
    if (invalid.length) {
      alert(`⚠️ Phát hiện key không đúng định dạng Gemini API Key (thường bắt đầu bằng AIza...): ${invalid[0].slice(0, 12)}...`);
      return;
    }
    const merged = [...(this.cloudApiKeys || []), ...incoming];
    const ok = await this._saveCloudApiConfig(merged, modelEl ? modelEl.value : '');
    if (ok) {
      inputEl.value = '';
      alert(`✅ Đã lưu thành công! Hiện có ${this.cloudApiKeys.length} key trên Cloud.`);
    }
  },

  async removeCloudApiKey(idx) {
    const keys = [...(this.cloudApiKeys || [])];
    if (idx < 0 || idx >= keys.length) return;
    if (!confirm(`Xóa key #${idx + 1} (${this.maskApiKey(keys[idx])}) khỏi Cloud?`)) return;
    keys.splice(idx, 1);
    const modelEl = document.getElementById('admin-gemini-model');
    await this._saveCloudApiConfig(keys, modelEl ? modelEl.value : '');
  },

  async promoteCloudApiKey(idx) {
    const keys = [...(this.cloudApiKeys || [])];
    if (idx <= 0 || idx >= keys.length) return;
    const [picked] = keys.splice(idx, 1);
    keys.unshift(picked);
    const modelEl = document.getElementById('admin-gemini-model');
    await this._saveCloudApiConfig(keys, modelEl ? modelEl.value : '');
  },

  async saveCloudGeminiModel() {
    const modelEl = document.getElementById('admin-gemini-model');
    const model = modelEl ? modelEl.value.trim() : '';
    if (!model) {
      alert('Vui lòng nhập tên model Gemini (VD: gemini-3.8-flash).');
      return;
    }
    const ok = await this._saveCloudApiConfig(this.cloudApiKeys || [], model);
    if (ok) alert(`✅ Đã cập nhật model mặc định thành: ${model}`);
  },

  async clearCloudApiKeys() {
    if (!confirm('⚠️ Xóa toàn bộ danh sách API Key trên Cloud?')) return;
    const modelEl = document.getElementById('admin-gemini-model');
    await this._saveCloudApiConfig([], modelEl ? modelEl.value : '');
  }
});
