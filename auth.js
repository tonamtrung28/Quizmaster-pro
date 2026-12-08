window.FIREBASE_CONFIG = {
apiKey: "AIzaSyATUL79moFGoM3NtDGa3U1Xp9L1_YVgdqY",
authDomain: "quizmaster-pro-76c23.firebaseapp.com",
projectId: "quizmaster-pro-76c23",
storageBucket: "quizmaster-pro-76c23.firebasestorage.app",
messagingSenderId: "287351953581",
appId: "1:287351953581:web:68034668808266b0750e24",
measurementId: "G-7MKVMHJGDD"
};
window.GEMINI_PROXY_URL = 'https://quizmaster-gemini.tonamtrung9.workers.dev/gemini';
window.KEY_MANAGE_MSG = '🔑 Key Gemini được quản lý bằng cf_admin.py trên Termux (lưu trên Cloudflare, không lưu trên Firebase).';
function byteSize(str) {
try { return new TextEncoder().encode(String(str)).length; } catch (e) { return String(str).length * 3; }
}
window.FIRESTORE_DOC_SAFE_BYTES = 950000;
window.AuthService = {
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
resetWorkspaceUI() {
if (typeof parsedData !== 'undefined') {
parsedData = { theorySections: [], questions: [], matchedCount: 0, duplicateRemoved: 0 };
}
if (typeof currentSourceTitle !== 'undefined') {
currentSourceTitle = 'Bộ đề tổng hợp';
}
if (typeof examState !== 'undefined') {
if (examState.timerInterval) clearInterval(examState.timerInterval);
examState = {
questions: [],
userAnswers: {},
flagged: {},
mode: 'exam',
currentPage: 1,
pageSize: 15,
timerInterval: null,
secondsLeft: 0,
isSubmitted: false,
isInProgress: false,
bundleTitle: ''
};
}
const rawInput = document.getElementById('raw-input');
if (rawInput) rawInput.value = '';
const parseSummary = document.getElementById('parse-summary');
if (parseSummary) parseSummary.classList.add('hidden');
const fileStatus = document.getElementById('file-status');
if (fileStatus) {
fileStatus.textContent = '';
fileStatus.classList.add('hidden');
}
const fileReport = document.getElementById('file-report');
if (fileReport) fileReport.classList.add('hidden');
const quizBadge = document.getElementById('quiz-badge');
if (quizBadge) quizBadge.textContent = '0';
const theoryBadge = document.getElementById('theory-badge');
if (theoryBadge) theoryBadge.textContent = '0';
const navExam = document.getElementById('nav-exam');
if (navExam) navExam.disabled = true;
const navTheory = document.getElementById('nav-theory');
if (navTheory) navTheory.disabled = true;
const navResult = document.getElementById('nav-result');
if (navResult) navResult.disabled = true;
const btnReadTheory = document.getElementById('btn-read-theory');
if (btnReadTheory) btnReadTheory.classList.add('hidden');
const tabsList = document.getElementById('subject-tabs-list');
if (tabsList) tabsList.innerHTML = '';
const histList = document.getElementById('exam-history-list');
if (histList) histList.innerHTML = '';
const adminTbody = document.getElementById('admin-users-tbody');
if (adminTbody) adminTbody.innerHTML = '';
},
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
this.resetWorkspaceUI();
if (typeof loadSavedSettings === 'function') loadSavedSettings();
if (typeof renderArchiveBundles === 'function') renderArchiveBundles();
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
if (!this.currentUser || this.currentUser.uid !== profile.uid) {
this.resetWorkspaceUI();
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
const histKey = `QM_HISTORY_${uid}`;
const histDoc = await base.collection('meta').doc('history').get();
if (histDoc.exists) {
localStorage.setItem(histKey, histDoc.data().json);
this._metaSent.history = histDoc.data().json;
} else if ((localStorage.getItem(histKey) || '[]') !== '[]') {
this.cloudSetMeta('history', localStorage.getItem(histKey));
}
const setKey = scopedKey(SETTINGS_STORAGE_KEY);
const setDoc = await base.collection('meta').doc('settings').get();
if (setDoc.exists) {
localStorage.setItem(setKey, setDoc.data().json);
this._metaSent.settings = setDoc.data().json;
} else if (localStorage.getItem(setKey)) {
this.cloudSetMeta('settings', localStorage.getItem(setKey));
}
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
try {
if (!this.auth && typeof FIREBASE_CONFIG !== 'undefined' && FIREBASE_CONFIG.apiKey && window.firebase) {
if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
this.auth = firebase.auth();
this.db = firebase.firestore();
this.useCloud = true;
}
if (!this.useCloud || !this.auth) {
alert('Chưa cấu hình FIREBASE_CONFIG trong auth.js!');
return;
}
const provider = new firebase.auth.GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });
await this.auth.signInWithPopup(provider);
if (typeof closeAuthModal === 'function') closeAuthModal();
} catch (err) {
if (err && (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment')) {
try {
const provider = new firebase.auth.GoogleAuthProvider();
await this.auth.signInWithRedirect(provider);
return;
} catch (err2) {
alert('Lỗi đăng nhập Google: ' + (err2 && err2.message ? err2.message : err2));
return;
}
}
alert('Lỗi đăng nhập Google: ' + (err && err.message ? err.message : err));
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
usersDB[key] = {
uid: 'u_' + Date.now(),
email: key,
password,
name: displayName || email.split('@')[0],
isCloud: false
};
localStorage.setItem('QM_LOCAL_USERS', JSON.stringify(usersDB));
} else {
if (!usersDB[key] || usersDB[key].password !== password) {
alert('Sai tên đăng nhập hoặc mật khẩu!');
return;
}
}
const userObj = { ...usersDB[key] };
delete userObj.password;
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
this.resetWorkspaceUI();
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
const otpCode = String(Math.floor(100000 + Math.random() * 900000));
const expiresAt = Date.now() + 15 * 60 * 1000;
const resetOtp = {
code: otpCode,
expiresAt,
expiresStr: new Date(expiresAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
};
user.resetOtp = resetOtp;
this.saveUserRegistry(reg);
if (this.useCloud && this.db) {
await this.db.collection('users_registry').doc(targetUid).update({ resetOtp });
}
this.renderAdminPanel();
if (navigator.clipboard) navigator.clipboard.writeText(otpCode).catch(() => {});
alert(`🔑 Đã cấp mã OTP cho "${user.name}" (${user.email}):\n\nMã OTP: ${otpCode}\nHiệu lực đến: ${resetOtp.expiresStr}`);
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
const reg = this.getUserRegistry();
const targetUser = Object.values(reg).find(u => (u.email || '').toLowerCase() === key);
if (!targetUser || !targetUser.resetOtp || targetUser.resetOtp.code !== otp) {
alert('❌ Mã OTP không chính xác hoặc tài khoản không tồn tại!');
return;
}
if (Date.now() > targetUser.resetOtp.expiresAt) {
delete reg[targetUser.uid].resetOtp;
this.saveUserRegistry(reg);
alert('⏰ Mã OTP đã hết hạn! Hãy xin Admin cấp mã mới.');
return;
}
const usersDB = JSON.parse(localStorage.getItem('QM_LOCAL_USERS') || '{}');
if (!usersDB[key]) usersDB[key] = { uid: targetUser.uid, email: key, name: targetUser.name, isCloud: false };
usersDB[key].password = newPassword;
localStorage.setItem('QM_LOCAL_USERS', JSON.stringify(usersDB));
delete reg[targetUser.uid].resetOtp;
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
? `<span class="badge badge-warning" style="font-family:monospace;">🔑 ${escapeHtml(u.resetOtp.code)}</span><br><small class="text-muted">Hết hạn: ${escapeHtml(u.resetOtp.expiresStr)}</small>`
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
this.loadCloudApiKeys();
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
_asgFmtDur(sec) {
if (!Number.isFinite(sec) || sec < 0) return '—';
const h = Math.floor(sec / 3600);
const m = Math.floor((sec % 3600) / 60);
const x = sec % 60;
const p = (n) => String(n).padStart(2, '0');
return h > 0 ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`;
},
_asgTimeCell(s) {
const last = this._asgFmtDur(s.durationSec);
const hist = Array.isArray(s.history) ? s.history : [];
if (!hist.length) return `<strong>${last}</strong>`;
const lines = hist.map(h => `Lần ${h.n}: <strong>${this._asgFmtDur(h.durationSec)}</strong> • bắt đầu ${escapeHtml(this._asgFmt(h.startedAt) || '—')}`).join('<br>');
return `<strong>${last}</strong> <small class="text-muted">(lần gần nhất)</small><details style="margin-top:4px;"><summary style="font-size:12px; cursor:pointer;">Xem ${hist.length} lượt làm</summary><small>${lines}</small></details>`;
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
const qs = deck.questions.map((q, i) => ({ ...q, __id: i }));
let prevSub = this.mySubs[id] || null;
try {
const subSnap = await this.db.collection('assignments').doc(id).collection('submissions').doc(this.currentUser.uid).get();
if (subSnap.exists) prevSub = subSnap.data();
} catch (_) { }
startExam(qs, {
assignmentId: id,
title: a.title,
count: a.examQuestions || 0,
time: a.timeMinutes || 0,
mode: a.mode || 'exam',
shuffleQ: a.shuffleQ !== false,
shuffleOpt: a.shuffleOpt !== false,
seenIds: prevSub && Array.isArray(prevSub.seenIds) ? prevSub.seenIds : [],
lastIds: prevSub && Array.isArray(prevSub.lastIds) ? prevSub.lastIds : []
});
} catch (err) {
alert('❌ Không tải được nội dung bài giao: ' + err.message);
}
},
async submitAssignmentResult(assignmentId, r) {
if (!this.useCloud || !this.db || !this.currentUser) return false;
const a = this.assignments.find(x => x.id === assignmentId);
const uid = this.currentUser.uid;
const ref = this.db.collection('assignments').doc(assignmentId).collection('submissions').doc(uid);
try {
const snap = await ref.get();
const prev = snap.exists ? snap.data() : null;
const score = parseFloat(r.score);
const nowIso = new Date().toISOString();
const startedIso = r.startedAt ? new Date(r.startedAt).toISOString() : '';
const durationSec = Number.isFinite(r.durationSec) ? r.durationSec : null;
const attempts = (prev && prev.attempts ? prev.attempts : 0) + 1;
const history = (prev && Array.isArray(prev.history) ? prev.history : []).concat([{
n: attempts,
startedAt: startedIso,
submittedAt: nowIso,
durationSec,
score,
correct: r.correct,
total: r.total
}]).slice(-30);
const data = {
uid,
name: this.currentUser.name || '',
email: this.currentUser.email || '',
score,
bestScore: Math.max(score, prev && typeof prev.bestScore === 'number' ? prev.bestScore : 0),
correct: r.correct,
wrong: r.wrong,
skipped: r.skipped,
total: r.total,
attempts,
submittedAt: nowIso,
late: this._asgIsOverdue(a),
startedAt: startedIso,
durationSec,
history,
seenIds: Array.isArray(r.seenIds) ? r.seenIds.slice(0, 3000) : ((prev && prev.seenIds) || []),
lastIds: Array.isArray(r.pickedIds) ? r.pickedIds.slice(0, 3000) : ((prev && prev.lastIds) || [])
};
await ref.set(data);
this.mySubs[assignmentId] = data;
this.updateAssignedBadge();
return true;
} catch (err) {
console.warn('Lỗi ghi kết quả bài giao:', err);
alert('⚠️ Không lưu được kết quả bài giao lên Cloud: ' + err.message);
return false;
}
},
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
const json = JSON.stringify({ questions });
if (byteSize(json) > 900000) {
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
for (const sub of ['submissions', 'content']) {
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
const durs = rows.filter(r => r.s && Number.isFinite(r.s.durationSec)).map(r => r.s.durationSec);
const avgDur = durs.length ? Math.round(durs.reduce((p, c) => p + c, 0) / durs.length) : null;
const avgDurHtml = avgDur !== null ? `<p class="text-muted" style="margin-top:8px; font-size:13px;">Thời gian làm trung bình (lần gần nhất) của ${durs.length} người đã nộp: <strong>${this._asgFmtDur(avgDur)}</strong></p>` : '';
table = `
<div class="table-responsive" style="margin-top:10px;">
<table class="admin-table" style="min-width:700px;">
<thead><tr><th>Người nhận</th><th>Trạng thái</th><th>Điểm gần nhất</th><th>Điểm cao nhất</th><th>Số lần</th><th>Thời gian làm bài</th><th>Nộp lúc</th></tr></thead>
<tbody>${rows.map(r => `
<tr>
<td><strong>${escapeHtml(r.u ? r.u.name : '(tài khoản đã xóa)')}</strong><br><small class="text-muted">${escapeHtml(r.u ? r.u.email : r.uid)}</small></td>
<td>${r.s
? '<span class="badge badge-success">Đã nộp</span>' + (r.s.late ? ' <span class="badge badge-warning">Muộn</span>' : '')
: '<span class="badge badge-danger">Chưa nộp</span>'}</td>
<td>${r.s ? Number(r.s.score).toFixed(2) + '/10 <small class="text-muted">(' + r.s.correct + '/' + r.s.total + ')</small>' : '-'}</td>
<td>${r.s ? Number(r.s.bestScore ?? r.s.score).toFixed(2) + '/10' : '-'}</td>
<td>${r.s ? (r.s.attempts || 1) : '-'}</td>
<td>${r.s ? this._asgTimeCell(r.s) : '-'}</td>
<td><small>${r.s ? escapeHtml(this._asgFmt(r.s.submittedAt)) : '-'}</small></td>
</tr>`).join('')}</tbody>
</table>
</div>
${avgDurHtml}${avg !== null ? `<p class="text-muted" style="margin-top:8px; font-size:13px;">Điểm cao nhất trung bình của ${best.length} người đã nộp: <strong>${avg}/10</strong></p>` : ''}`;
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
window.GEMINI_API_KEYS = [...cleanKeys];
if (model && String(model).trim()) {
this.cloudGeminiModel = String(model).trim();
window.GEMINI_MODEL = this.cloudGeminiModel;
}
this.renderCloudApiKeysAdmin();
},
async callGeminiCloud(payload, options = {}) {
if (!this.useCloud || !this.auth || !this.auth.currentUser) throw new Error('Cần đăng nhập để dùng AI.');
if (!GEMINI_PROXY_URL || GEMINI_PROXY_URL.indexOf('PASTE_') === 0) {
throw new Error('Chưa cấu hình địa chỉ proxy AI (GEMINI_PROXY_URL trong auth.js).');
}
const idToken = await this.auth.currentUser.getIdToken();
const reqBody = { payload: payload };
if (options && typeof options.model === 'string' && options.model.trim()) {
reqBody.model = options.model.trim();
}
if (options && options.stream) {
reqBody.stream = true;
}
const res = await fetch(GEMINI_PROXY_URL, {
method: 'POST',
headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + idToken },
body: JSON.stringify(reqBody)
});
const contentType = (res.headers.get('content-type') || '').toLowerCase();
if (res.ok && contentType.includes('text/event-stream') && res.body) {
const reader = res.body.getReader();
const decoder = new TextDecoder('utf-8');
let buffer = '';
let fullText = '';
let lastChunkObj = null;
while (true) {
const { value, done } = await reader.read();
if (done) break;
buffer += decoder.decode(value, { stream: true });
const lines = buffer.split('\n');
buffer = lines.pop() || '';
for (const rawLine of lines) {
const line = rawLine.trim();
if (!line.startsWith('data:')) continue;
const jsonStr = line.slice(5).trim();
if (!jsonStr || jsonStr === '[DONE]') continue;
try {
const obj = JSON.parse(jsonStr);
lastChunkObj = obj;
const parts = obj?.candidates?.[0]?.content?.parts || [];
for (const p of parts) {
if (typeof p.text === 'string' && !p.thought) {
fullText += p.text;
if (typeof options.onChunk === 'function') {
try { options.onChunk(fullText); } catch (_) {}
}
}
}
} catch (_) {}
}
}
if (fullText) {
return {
candidates: [{
content: { parts: [{ text: fullText }], role: 'model' },
finishReason: lastChunkObj?.candidates?.[0]?.finishReason || 'STOP'
}]
};
}
if (lastChunkObj) return lastChunkObj;
}
const data = await res.json().catch(() => ({}));
if (!res.ok) throw new Error(data.error || ('Lỗi AI (HTTP ' + res.status + ')'));
return data;
},
async loadCloudApiKeys(forceRefresh = false) {
const listEl = document.getElementById('admin-apikeys-list');
if (!listEl) return;
if (!forceRefresh) {
listEl.innerHTML = '<p class="text-muted" style="font-size:13px;">' + KEY_MANAGE_MSG + '</p>';
return;
}
listEl.innerHTML = '<p class="text-muted" style="font-size:13px;">⏳ Đang kiểm tra trực tiếp Cloudflare Worker...</p>';
try {
const healthUrl = GEMINI_PROXY_URL.replace(/\/gemini\/?$/, '/health');
const res = await fetch(healthUrl, { method: 'GET' });
const data = await res.json().catch(() => ({}));
if (res.ok && data.ok) {
listEl.innerHTML = `<div class="saved-item"><div>✅ <strong>Cloudflare Worker đang hoạt động</strong> • Số key trên KV: <strong>${Number(data.keyCount || 0)} key</strong> • Model mặc định: <code>${escapeHtml(data.defaultModel || 'gemini-3.8-flash')}</code></div></div>`;
} else {
listEl.innerHTML = `<p class="text-danger" style="font-size:13px;">⚠️ Worker phản hồi HTTP ${res.status}: ${escapeHtml(data.error || 'Không rõ lỗi')}</p>`;
}
} catch (err) {
listEl.innerHTML = `<p class="text-danger" style="font-size:13px;">❌ Không kết nối được tới Worker: ${escapeHtml(err.message)}</p>`;
}
},
renderCloudApiKeysAdmin(errMsg = '') {
const listEl = document.getElementById('admin-apikeys-list');
if (!listEl) return;
listEl.innerHTML = errMsg
? `<p class="text-danger" style="font-size:13px;">⚠️ ${escapeHtml(errMsg)}</p>`
: '<p class="text-muted" style="font-size:13px;">' + KEY_MANAGE_MSG + '</p>';
},
async addCloudApiKeys() {
alert(KEY_MANAGE_MSG);
},
async removeCloudApiKey() {
alert(KEY_MANAGE_MSG);
},
async promoteCloudApiKey() {
alert(KEY_MANAGE_MSG);
},
async saveCloudGeminiModel() {
alert(KEY_MANAGE_MSG);
},
async clearCloudApiKeys() {
alert(KEY_MANAGE_MSG);
}
});

/* ===== Admin AI Debug Bot Methods (Strict Admin-Only) ===== */
Object.assign(AuthService, {
  _lastDebugPatchCode: '',
  _isStrictAdmin() {
    return !!(this.currentUser && this.currentUser.role === 'admin');
  },
  refreshDebugLogsUI() {
    if (!this._isStrictAdmin()) return;
    const box = document.getElementById('admin-debug-logs-box');
    if (!box) return;
    const logs = Array.isArray(window.__QM_ERROR_LOGS__) ? window.__QM_ERROR_LOGS__ : [];
    if (logs.length === 0) {
      box.innerHTML = '<div style="color:#94a3b8;">✅ Chưa ghi nhận lỗi runtime nào trong phiên làm việc này.</div>';
      return;
    }
    box.innerHTML = logs.map((l) =>
      `<div style="margin-bottom:4px; border-bottom:1px solid #1e293b; padding-bottom:4px;">` +
      `<span style="color:#38bdf8;">[${escapeHtml(l.time)}]</span> ` +
      `<span style="color:#f87171; font-weight:700;">${escapeHtml(l.type)}</span>: ` +
      `<span>${escapeHtml(l.message)}</span>` +
      (l.detail ? ` <span style="color:#94a3b8;">(${escapeHtml(l.detail)})</span>` : '') +
      `</div>`
    ).join('');
    box.scrollTop = box.scrollHeight;
  },
  clearDebugLogs() {
    if (!this._isStrictAdmin()) return;
    window.__QM_ERROR_LOGS__ = [];
    this.refreshDebugLogsUI();
  },
  repairLocalState() {
    if (!this._isStrictAdmin()) {
      alert('⛔ Chỉ Admin mới được sử dụng công cụ này!');
      return;
    }
    if (!confirm('Dọn cache tạm thời (giữ nguyên tài khoản đăng nhập) và đặt lại trạng thái thi bị kẹt?')) return;
    if (typeof examState !== 'undefined') {
      if (examState.timerInterval) clearInterval(examState.timerInterval);
      examState.isInProgress = false;
      examState.isSubmitted = false;
    }
    const replyEl = document.getElementById('admin-debug-reply');
    if (replyEl) {
      replyEl.classList.remove('hidden');
      replyEl.textContent = '✅ Đã đặt lại trạng thái phòng thi và giải phóng bộ nhớ tạm. Nếu vẫn lỗi giao diện, hãy bấm Ctrl + Shift + R.';
    }
  },
  async runQuickHealthCheck() {
    if (!this._isStrictAdmin()) {
      alert('⛔ Chỉ Admin mới được sử dụng công cụ này!');
      return;
    }
    this.refreshDebugLogsUI();
    const replyEl = document.getElementById('admin-debug-reply');
    if (replyEl) {
      replyEl.classList.remove('hidden');
      replyEl.textContent = '🩺 Đang kiểm tra Firebase, Firestore, Cloudflare Worker và bộ đề hiện tại...';
    }
    const checks = [];
    checks.push(`• Tài khoản Admin: ${this.currentUser.email || this.currentUser.name} (role: ${this.currentUser.role})`);
    checks.push(`• Firebase Cloud: ${this.useCloud && this.auth ? '✅ Đã kết nối' : '❌ Chưa kết nối'}`);
    checks.push(`• URL Worker Proxy: ${typeof GEMINI_PROXY_URL !== 'undefined' ? GEMINI_PROXY_URL : 'Chưa cấu hình'}`);
    const qList = (typeof parsedData !== 'undefined' && Array.isArray(parsedData.questions)) ? parsedData.questions : [];
    const missingAns = qList.filter(q => q.correctIndex < 0).length;
    checks.push(`• Bộ đề đang nạp: ${qList.length} câu (thiếu đáp án: ${missingAns} câu)`);
    checks.push(`• Số lỗi runtime ghi nhận: ${(window.__QM_ERROR_LOGS__ || []).length}`);
    try {
      if (this.useCloud && this.auth && this.auth.currentUser) {
        const token = await this.auth.currentUser.getIdToken();
        const pingRes = await fetch(GEMINI_PROXY_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
          body: JSON.stringify({ contents: [{ parts: [{ text: 'ping' }] }], generationConfig: { maxOutputTokens: 5 } })
        });
        checks.push(`• Kết nối AI Proxy: ${pingRes.ok ? '✅ Hoạt động tốt (HTTP ' + pingRes.status + ')' : '⚠️ Phản hồi HTTP ' + pingRes.status}`);
      }
    } catch (e) {
      checks.push(`• Kết nối AI Proxy: ❌ Lỗi (${e.message})`);
    }
    if (replyEl) {
      replyEl.textContent = '📋 KẾT QUẢ KIỂM TRA SỨC KHỎE HỆ THỐNG:\n\n' + checks.join('\n');
    }
  },
  async askDebugBot(presetQuestion = '') {
    if (!this._isStrictAdmin()) {
      alert('⛔ Chức năng này chỉ dành cho tài khoản quản trị (Admin)!');
      return;
    }
    this.refreshDebugLogsUI();
    const inputEl = document.getElementById('admin-debug-prompt');
    const userIssue = (presetQuestion || (inputEl ? inputEl.value : '') || '').trim();
    if (!userIssue) {
      alert('Vui lòng nhập mô tả lỗi hoặc chọn một nút chẩn đoán nhanh!');
      return;
    }
    const btn = document.getElementById('btn-ask-debug-bot');
    const patchBtn = document.getElementById('btn-apply-hotpatch');
    const replyEl = document.getElementById('admin-debug-reply');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ AI đang phân tích...'; }
    if (patchBtn) patchBtn.classList.add('hidden');
    this._lastDebugPatchCode = '';
    if (replyEl) {
      replyEl.classList.remove('hidden');
      replyEl.textContent = '🤖 Đang gửi ngữ cảnh hệ thống cho AI chẩn đoán...';
    }
    try {
      const logs = (window.__QM_ERROR_LOGS__ || []).slice(-15);
      const qList = (typeof parsedData !== 'undefined' && Array.isArray(parsedData.questions)) ? parsedData.questions : [];
      const diagContext = {
        url: location.href,
        userAgent: navigator.userAgent,
        useCloud: !!this.useCloud,
        proxyUrl: typeof GEMINI_PROXY_URL !== 'undefined' ? GEMINI_PROXY_URL : '',
        loadedQuestionsCount: qList.length,
        missingAnswersCount: qList.filter(q => q.correctIndex < 0).length,
        sampleQuestions: qList.slice(0, 3).map(q => ({ n: q.number, q: (q.question || '').slice(0, 100), ans: q.correctIndex })),
        recentErrors: logs
      };
      const promptText = [
        'Bạn là Kỹ sư trưởng chuyên debug & vá lỗi cho ứng dụng web tĩnh QuizMaster Pro (HTML/CSS/JS thuần + Firebase Auth/Firestore + Cloudflare Worker Gemini Proxy).',
        'Chỉ trả lời ngắn gọn, đi thẳng vào nguyên nhân gốc rễ và cách sửa triệt để bằng tiếng Việt.',
        'Nếu có thể vá nóng trực tiếp trên trình duyệt hiện tại bằng JavaScript thuần, hãy đặt đoạn mã JS an toàn đó trong duy nhất một khối ```js ... ``` ở cuối câu trả lời.',
        'QUAN TRỌNG VỀ PHẠM VI BIẾN KHI VIẾT MÃ VÁ NÓNG (eval trên window):',
        '- Các biến & hàm toàn cục thực sự tồn tại trên window gồm: window.parsedData (object {theorySections, questions, matchedCount, duplicateRemoved}), window.examState, window.AuthService, DocumentParser (cleanQuestionCore, getQuestionFingerprint, areQuestionsDuplicate, deduplicateQuestions, parse), applyParsedDataToUI(result, msg), startExam(), renderArchiveBundles(), document.getElementById("raw-input").value.',
        '- TUYỆT ĐỐI KHÔNG tự ý gọi các biến cục bộ không tồn tại trên window như rawText, questions, selected, items mà phải đọc trực tiếp từ document.getElementById("raw-input")?.value hoặc window.parsedData.questions.',
        '',
        'YÊU CẦU TỪ ADMIN: ' + userIssue,
        '',
        'NGỮ CẢNH HỆ THỐNG:',
        JSON.stringify(diagContext, null, 2)
      ].join('\n');

      const payload = {
        contents: [{ parts: [{ text: promptText }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 1600 }
      };
      const data = await this.callGeminiCloud(payload, {
        model: 'gemini-3.8-flash',
        stream: true,
        onChunk: (partial) => {
          if (replyEl) replyEl.textContent = partial;
        }
      });
      const answer = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'AI không trả về nội dung chẩn đoán.';
      const codeMatch = answer.match(/```(?:js|javascript)\s*([\s\S]*?)```/i);
      if (codeMatch && codeMatch[1] && codeMatch[1].trim()) {
        this._lastDebugPatchCode = codeMatch[1].trim();
        if (patchBtn) patchBtn.classList.remove('hidden');
      }
      if (replyEl) replyEl.textContent = answer;
    } catch (err) {
      if (replyEl) replyEl.textContent = '❌ Không thể gọi AI Debug Bot: ' + (err && err.message ? err.message : err);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🚀 Gửi AI Chẩn đoán & Tạo bản vá'; }
    }
  },
  /* ===== AI Tự Sửa Code Nguồn & Đẩy Lên GitHub (Strict Admin-Only) ===== */
  _lastSourcePatch: null, // { path, newContent }
  _githubInfoCache: null,

  async _getGithubInfo() {
    if (this._githubInfoCache) return this._githubInfoCache;
    const healthUrl = GEMINI_PROXY_URL.replace(/\/gemini\/?$/, '/health');
    const res = await fetch(healthUrl, { method: 'GET' });
    const data = await res.json();
    if (!data || !data.github) throw new Error('Worker chưa trả về thông tin GitHub (hãy deploy lại bản Worker mới nhất).');
    this._githubInfoCache = data.github;
    return data.github;
  },

  async proposeSourceFix() {
    if (!this._isStrictAdmin()) {
      alert('⛔ Chức năng này chỉ dành cho tài khoản quản trị (Admin)!');
      return;
    }
    const pathEl = document.getElementById('src-patch-file');
    const issueEl = document.getElementById('src-patch-issue');
    const filePath = pathEl ? pathEl.value : '';
    const issue = (issueEl ? issueEl.value : '').trim();
    if (!filePath) { alert('Chọn file cần sửa!'); return; }
    if (!issue) { alert('Mô tả lỗi cần sửa trước đã!'); return; }

    const btn = document.getElementById('btn-propose-src-fix');
    const pushBtn = document.getElementById('btn-push-src-fix');
    const resultEl = document.getElementById('src-patch-result');
    const previewEl = document.getElementById('src-patch-preview');
    if (pushBtn) pushBtn.classList.add('hidden');
    this._lastSourcePatch = null;
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang tải file & hỏi AI...'; }
    if (resultEl) { resultEl.classList.remove('hidden'); resultEl.textContent = '📥 Đang tải nội dung hiện tại của ' + filePath + ' từ GitHub...'; }
    if (previewEl) previewEl.classList.add('hidden');

    try {
      const gh = await this._getGithubInfo();
      if (!gh.owner || !gh.repo) throw new Error('Worker chưa cấu hình GitHub owner/repo (chạy cf_admin.py mục 9).');
      const rawUrl = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${gh.branch}/${filePath}?t=${Date.now()}`;
      const fileRes = await fetch(rawUrl);
      if (!fileRes.ok) throw new Error('Không tải được file từ GitHub (HTTP ' + fileRes.status + '). Kiểm tra đúng tên file/branch chưa.');
      const currentContent = await fileRes.text();

      if (resultEl) resultEl.textContent = '🤖 Đã tải xong (' + currentContent.length + ' ký tự). AI đang phân tích & viết lại file...';

      const fence = filePath.endsWith('.html') ? 'html' : (filePath.endsWith('.css') ? 'css' : 'js');
      const promptText = [
        'Bạn là kỹ sư trưởng bảo trì mã nguồn tĩnh (HTML/CSS/JS thuần) cho web app QuizMaster Pro.',
        'Dưới đây là TOÀN BỘ nội dung hiện tại của file "' + filePath + '".',
        'Hãy sửa đúng lỗi admin mô tả, giữ nguyên mọi phần code không liên quan, không đổi tên hàm/biến toàn cục đang được file khác hoặc HTML (onclick=...) gọi tới, không rút gọn hay xoá tính năng khác.',
        'Trả lời DUY NHẤT một khối mã ```' + fence + ' ... ``` chứa TOÀN BỘ nội dung file sau khi đã sửa (không giải thích, không phần thừa trước/sau khối mã).',
        '',
        'MÔ TẢ LỖI CẦN SỬA: ' + issue,
        '',
        '===== NỘI DUNG FILE HIỆN TẠI (' + filePath + ') =====',
        currentContent,
      ].join('\n');

      const data = await this.callGeminiCloud(
        { contents: [{ parts: [{ text: promptText }] }], generationConfig: { temperature: 0.15, maxOutputTokens: 8192 } },
        { model: 'gemini-3.8-flash', stream: true, onChunk: (partial) => {
          if (resultEl) resultEl.textContent = '🤖 AI đang viết lại file (' + partial.length + ' ký tự)...';
        } }
      );
      const answer = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const codeMatch = answer.match(/```(?:html|css|js|javascript)?\s*([\s\S]*?)```/i);
      const newContent = codeMatch && codeMatch[1] ? codeMatch[1].trim() : '';
      if (!newContent) throw new Error('AI không trả về nội dung file hợp lệ (không thấy khối mã).');

      this._lastSourcePatch = { path: filePath, newContent };
      if (previewEl) {
        previewEl.classList.remove('hidden');
        previewEl.value = newContent;
      }
      if (resultEl) {
        resultEl.textContent = '✅ AI đã đề xuất bản sửa cho ' + filePath + ' (' + currentContent.length + ' → ' + newContent.length + ' ký tự). Hãy ĐỌC KỸ nội dung bên dưới trước khi đẩy lên GitHub!';
      }
      if (pushBtn) pushBtn.classList.remove('hidden');
    } catch (err) {
      if (resultEl) resultEl.textContent = '❌ Lỗi: ' + (err && err.message ? err.message : err);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🧠 Tải file & Nhờ AI sửa'; }
    }
  },

  async pushSourceFixToGithub() {
    if (!this._isStrictAdmin()) {
      alert('⛔ Chỉ Admin mới được đẩy code lên GitHub!');
      return;
    }
    if (!this._lastSourcePatch || !this._lastSourcePatch.newContent) {
      alert('Chưa có bản sửa nào để đẩy lên. Bấm "Tải file & Nhờ AI sửa" trước.');
      return;
    }
    const previewEl = document.getElementById('src-patch-preview');
    const finalContent = previewEl ? previewEl.value : this._lastSourcePatch.newContent; // cho phép Admin tự sửa tay trước khi đẩy
    if (!confirm('⚠️ Bạn sắp GHI ĐÈ file "' + this._lastSourcePatch.path + '" trên GitHub và site sẽ cập nhật cho TẤT CẢ người dùng ngay sau khi GitHub Pages build xong.\nBạn đã đọc kỹ nội dung ở trên chưa?')) {
      return;
    }
    const pushBtn = document.getElementById('btn-push-src-fix');
    const resultEl = document.getElementById('src-patch-result');
    if (pushBtn) { pushBtn.disabled = true; pushBtn.textContent = '⏳ Đang đẩy lên GitHub...'; }
    try {
      const idToken = await this.auth.currentUser.getIdToken();
      const patchUrl = GEMINI_PROXY_URL.replace(/\/gemini\/?$/, '/github-patch');
      const res = await fetch(patchUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + idToken },
        body: JSON.stringify({
          path: this._lastSourcePatch.path,
          content: finalContent,
          message: 'AI auto-fix: ' + this._lastSourcePatch.path + ' (admin: ' + (this.currentUser.email || this.currentUser.name) + ')',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || ('Lỗi HTTP ' + res.status));
      if (resultEl) {
        resultEl.textContent = '🚀 Đã đẩy lên GitHub thành công! Commit: ' + (data.commitUrl || data.sha || '(không rõ)') + '\nGitHub Pages sẽ tự build lại sau khoảng 30-60 giây.';
      }
      this._lastSourcePatch = null;
      if (pushBtn) pushBtn.classList.add('hidden');
    } catch (err) {
      if (resultEl) resultEl.textContent = '❌ Đẩy GitHub thất bại: ' + (err && err.message ? err.message : err);
    } finally {
      if (pushBtn) { pushBtn.disabled = false; pushBtn.textContent = '🚀 Đẩy bản vá này lên GitHub'; }
    }
  },

  applyDebugHotpatch() {
    if (!this._isStrictAdmin()) {
      alert('⛔ Chỉ Admin mới được phép chạy bản vá!');
      return;
    }
    if (!this._lastDebugPatchCode) {
      alert('Không có đoạn mã vá nào để chạy.');
      return;
    }
    if (!confirm('⚠️ Bạn sắp thực thi trực tiếp đoạn mã JavaScript vá nóng do AI đề xuất trên phiên trình duyệt hiện tại.\nHãy kiểm tra kỹ code trước khi chạy. Tiếp tục?')) {
      return;
    }
    try {
      const patchRunner = new Function(
        'rawText',
        'questions',
        'parsedData',
        'examState',
        'AuthService',
        'DocumentParser',
        this._lastDebugPatchCode
      );
      const rawInputEl = document.getElementById('raw-input');
      const currentRaw = rawInputEl ? rawInputEl.value : '';
      const currentParsed = window.parsedData || { theorySections: [], questions: [], matchedCount: 0, duplicateRemoved: 0 };
      patchRunner.call(
        window,
        currentRaw,
        currentParsed.questions || [],
        currentParsed,
        window.examState,
        window.AuthService,
        typeof DocumentParser !== 'undefined' ? DocumentParser : undefined
      );
      alert('✅ Đã áp dụng bản vá nóng trên phiên hiện tại! Hãy test lại tính năng vừa lỗi.');
    } catch (e) {
      alert('❌ Lỗi khi chạy bản vá: ' + e.message);
    }
  }
});


/* ===== Bug Report & Admin Inbox Methods ===== */
Object.assign(AuthService, {
  cachedBugReports: [],
  _getLocalBugReports() {
    try {
      const raw = localStorage.getItem('QM_LOCAL_BUG_REPORTS');
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  },
  _saveLocalBugReports(list) {
    try {
      localStorage.setItem('QM_LOCAL_BUG_REPORTS', JSON.stringify((list || []).slice(0, 100)));
    } catch (_) {}
  },
  async submitBugReport() {
    const catEl = document.getElementById('bug-report-category');
    const titleEl = document.getElementById('bug-report-title');
    const descEl = document.getElementById('bug-report-desc');
    const attachEl = document.getElementById('bug-report-attach-logs');
    const btn = document.getElementById('btn-submit-bug-report');

    const category = catEl ? catEl.value : 'bug_parser';
    const title = (titleEl ? titleEl.value : '').trim();
    const description = (descEl ? descEl.value : '').trim();
    const attachLogs = attachEl ? !!attachEl.checked : true;

    if (!title && !description) {
      alert('Vui lòng nhập tiêu đề hoặc mô tả lỗi trước khi gửi!');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Đang gửi...';
    }

    try {
      const qList = (typeof parsedData !== 'undefined' && Array.isArray(parsedData.questions)) ? parsedData.questions : [];
      const reportDoc = {
        category,
        title: title || description.slice(0, 60),
        description: description || title,
        status: 'open',
        createdAt: new Date().toISOString(),
        reporterUid: this.currentUser ? this.currentUser.uid : 'guest',
        reporterName: this.currentUser ? (this.currentUser.name || 'Người dùng') : 'Khách chưa đăng nhập',
        reporterEmail: this.currentUser ? (this.currentUser.email || '') : '',
        pageUrl: location.href,
        userAgent: navigator.userAgent.slice(0, 180),
        diag: attachLogs ? {
          loadedQuestions: qList.length,
          missingAnswers: qList.filter(q => q.correctIndex < 0).length,
          recentErrors: (window.__QM_ERROR_LOGS__ || []).slice(-10)
        } : null
      };

      let sentToCloud = false;
      if (this.useCloud && this.db && this.auth && this.auth.currentUser) {
        try {
          await this.db.collection('bug_reports').add(reportDoc);
          sentToCloud = true;
        } catch (cloudErr) {
          console.warn('Không gửi được lên Firestore bug_reports, lưu dự phòng cục bộ:', cloudErr);
        }
      }

      if (!sentToCloud) {
        const localList = this._getLocalBugReports();
        localList.unshift({ id: 'local_bug_' + Date.now(), _local: true, ...reportDoc });
        this._saveLocalBugReports(localList);
      }

      if (titleEl) titleEl.value = '';
      if (descEl) descEl.value = '';
      if (typeof closeBugReportModal === 'function') closeBugReportModal();

      if (this._isStrictAdmin()) {
        await this.loadBugReportsAdmin(true);
      }
      alert(sentToCloud
        ? '✅ Đã gửi báo lỗi thành công tới Hòm thư Admin!'
        : '✅ Đã ghi nhận báo lỗi (lưu cục bộ trên thiết bị này — hãy đăng nhập Cloud để đồng bộ thẳng tới Admin).'
      );
    } catch (err) {
      alert('❌ Lỗi khi gửi báo lỗi: ' + (err && err.message ? err.message : err));
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '📨 Gửi vào Hòm thư Admin';
      }
    }
  },
  async loadBugReportsAdmin(forceAlert = false) {
    if (!this._isStrictAdmin()) return;
    const listEl = document.getElementById('admin-bug-inbox-list');
    if (listEl) {
      listEl.innerHTML = '<p class="text-muted" style="font-size:13px;">⏳ Đang tải hòm thư báo lỗi...</p>';
    }
    const merged = [];
    if (this.useCloud && this.db) {
      try {
        const snap = await this.db.collection('bug_reports').orderBy('createdAt', 'desc').limit(100).get();
        snap.forEach(doc => {
          merged.push({ id: doc.id, _local: false, ...doc.data() });
        });
      } catch (err) {
        if (listEl) {
          listEl.innerHTML = `<p class="text-danger" style="font-size:13px;">⚠️ Chưa đọc được collection <code>bug_reports</code> trên Firestore (${escapeHtml(err.message)}). Hãy cập nhật Firestore Rules cho phép <code>bug_reports</code>.</p>`;
        }
        if (forceAlert) alert('Lỗi tải hòm thư Cloud: ' + err.message);
      }
    }
    const locals = this._getLocalBugReports();
    locals.forEach(item => merged.push(item));
    merged.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    this.cachedBugReports = merged;
    this.renderBugReportsAdmin();
  },
  renderBugReportsAdmin() {
    if (!this._isStrictAdmin()) return;
    const listEl = document.getElementById('admin-bug-inbox-list');
    const badgeEl = document.getElementById('admin-bug-unread-badge');
    const filterEl = document.getElementById('admin-bug-filter');
    const filterVal = filterEl ? filterEl.value : 'all';

    const all = Array.isArray(this.cachedBugReports) ? this.cachedBugReports : [];
    const openCount = all.filter(r => r.status !== 'resolved').length;
    if (badgeEl) badgeEl.textContent = String(openCount);

    if (!listEl) return;
    const filtered = all.filter(r => {
      if (filterVal === 'open') return r.status !== 'resolved';
      if (filterVal === 'resolved') return r.status === 'resolved';
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = '<p class="text-muted" style="font-size:13px;">📭 Hòm thư hiện đang trống.</p>';
      return;
    }

    const catLabels = {
      bug_parser: '📄 Lỗi tách đề',
      bug_exam: '✍️ Lỗi phòng thi',
      bug_ai: '🤖 Lỗi AI',
      bug_ui: '📱 Lỗi giao diện/Login',
      suggestion: '💡 Góp ý'
    };

    listEl.innerHTML = filtered.map(r => {
      const isResolved = r.status === 'resolved';
      const timeStr = r.createdAt ? new Date(r.createdAt).toLocaleString('vi-VN') : '';
      const errCount = (r.diag && Array.isArray(r.diag.recentErrors)) ? r.diag.recentErrors.length : 0;
      const safeId = escapeHtml(r.id);
      return (
        `<div class="saved-item" style="flex-direction:column; align-items:stretch; gap:8px; border-left:4px solid ${isResolved ? '#10b981' : '#f43f5e'};">` +
          `<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap;">` +
            `<div>` +
              `<span class="badge ${isResolved ? 'badge-success' : 'badge-warning'}" style="margin-right:6px;">${isResolved ? '✅ Đã xử lý' : '🔴 Chưa xử lý'}</span>` +
              `<span class="sync-tag" style="margin-right:6px;">${escapeHtml(catLabels[r.category] || r.category || 'Báo lỗi')}</span>` +
              `<strong>${escapeHtml(r.title || 'Không tiêu đề')}</strong>` +
            `</div>` +
            `<span class="text-muted" style="font-size:12px;">${escapeHtml(timeStr)}</span>` +
          `</div>` +
          `<div style="font-size:13.5px; color:#1e293b; white-space:pre-wrap; background:#f8fafc; padding:8px 10px; border-radius:6px;">${escapeHtml(r.description || '')}</div>` +
          `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; font-size:12px; color:#64748b;">` +
            `<span>👤 ${escapeHtml(r.reporterName || 'Ẩn danh')}${r.reporterEmail ? ' (' + escapeHtml(r.reporterEmail) + ')' : ''}${errCount > 0 ? ' • ⚠️ Kèm ' + errCount + ' log lỗi' : ''}</span>` +
            `<div style="display:flex; gap:6px; flex-wrap:wrap;">` +
              `<button type="button" class="btn btn-sm btn-outline" onclick="AuthService.sendBugToDebugBot('${safeId}')">🤖 Đẩy sang AI Debug</button>` +
              `<button type="button" class="btn btn-sm ${isResolved ? 'btn-ghost' : 'btn-success'}" onclick="AuthService.toggleBugReportStatus('${safeId}')">${isResolved ? '↩️ Mở lại' : '✅ Đánh dấu xong'}</button>` +
              `<button type="button" class="btn btn-sm btn-ghost text-danger" onclick="AuthService.deleteBugReport('${safeId}')">🗑️ Xóa</button>` +
            `</div>` +
          `</div>` +
        `</div>`
      );
    }).join('');
  },
  sendBugToDebugBot(bugId) {
    if (!this._isStrictAdmin()) return;
    const item = (this.cachedBugReports || []).find(r => r.id === bugId);
    if (!item) return;
    const promptEl = document.getElementById('admin-debug-prompt');
    const summary = [
      `[Báo lỗi từ người dùng: ${item.title}]`,
      `Mô tả: ${item.description}`,
      item.diag ? `Log kèm theo: ${JSON.stringify(item.diag)}` : ''
    ].filter(Boolean).join('\n');
    if (promptEl) {
      promptEl.value = summary;
      promptEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    this.askDebugBot(summary);
  },
  async toggleBugReportStatus(bugId) {
    if (!this._isStrictAdmin()) return;
    const item = (this.cachedBugReports || []).find(r => r.id === bugId);
    if (!item) return;
    const nextStatus = item.status === 'resolved' ? 'open' : 'resolved';
    if (item._local) {
      const locals = this._getLocalBugReports().map(r => r.id === bugId ? { ...r, status: nextStatus } : r);
      this._saveLocalBugReports(locals);
    } else if (this.useCloud && this.db) {
      await this.db.collection('bug_reports').doc(bugId).update({ status: nextStatus });
    }
    item.status = nextStatus;
    this.renderBugReportsAdmin();
  },
  async deleteBugReport(bugId) {
    if (!this._isStrictAdmin()) return;
    if (!confirm('Xóa thư báo lỗi này khỏi hòm thư?')) return;
    const item = (this.cachedBugReports || []).find(r => r.id === bugId);
    if (!item) return;
    if (item._local) {
      const locals = this._getLocalBugReports().filter(r => r.id !== bugId);
      this._saveLocalBugReports(locals);
    } else if (this.useCloud && this.db) {
      await this.db.collection('bug_reports').doc(bugId).delete();
    }
    this.cachedBugReports = (this.cachedBugReports || []).filter(r => r.id !== bugId);
    this.renderBugReportsAdmin();
  }
});
