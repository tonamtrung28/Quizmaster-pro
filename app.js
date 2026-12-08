/* ===== Admin Runtime Error & Diagnostic Collector ===== */
window.__QM_ERROR_LOGS__ = window.__QM_ERROR_LOGS__ || [];
(function initQMErrorCollector() {
if (window.__QM_ERROR_COLLECTOR_READY__) return;
window.__QM_ERROR_COLLECTOR_READY__ = true;
const pushLog = (type, msg, detail) => {
try {
window.__QM_ERROR_LOGS__.push({
time: new Date().toLocaleTimeString('vi-VN'),
type,
message: String(msg || '').slice(0, 400),
detail: String(detail || '').slice(0, 600)
});
if (window.__QM_ERROR_LOGS__.length > 25) window.__QM_ERROR_LOGS__.shift();
} catch (_) {}
};
window.addEventListener('error', (ev) => {
pushLog('JS_ERROR', ev.message || 'Runtime error', `${ev.filename || ''}:${ev.lineno || 0}:${ev.colno || 0}`);
});
window.addEventListener('unhandledrejection', (ev) => {
const reason = ev.reason;
pushLog('PROMISE_REJECT', reason && reason.message ? reason.message : String(reason), reason && reason.stack ? reason.stack : '');
});
const origConsoleError = console.error;
console.error = function(...args) {
pushLog('CONSOLE_ERROR', args.map(a => (a && a.message) ? a.message : String(a)).join(' '), '');
if (origConsoleError) origConsoleError.apply(console, args);
};
})();

window.parsedData = {
theorySections: [],
questions: [],
matchedCount: 0,
duplicateRemoved: 0
};
window.currentSourceTitle = 'Bộ đề tổng hợp';
window.currentArchiveFilter = 'all';
window.examState = {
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
const SETTINGS_STORAGE_KEY = 'QUIZMASTER_USER_SETTINGS_V1';
const ARCHIVE_BUNDLES_KEY = 'QUIZMASTER_ARCHIVE_BUNDLES_V1';
function currentScopeId() {
return (typeof AuthService !== 'undefined' && AuthService.currentUser && AuthService.currentUser.uid) || 'guest';
}
function scopedKey(base) {
const scope = currentScopeId();
const key = `${base}__${scope}`;
const migratedFlag = `QM_LEGACY_MIGRATED_${base}`;
if (scope !== 'guest' && localStorage.getItem(key) === null &&
localStorage.getItem(base) !== null && localStorage.getItem(migratedFlag) === null) {
localStorage.setItem(key, localStorage.getItem(base));
localStorage.setItem(migratedFlag, scope);
}
return key;
}
window.addEventListener('DOMContentLoaded', () => {
loadSavedSettings();
renderArchiveBundles();
AuthService.init();
const flushPending = () => {
if (document.visibilityState === 'hidden' && typeof AuthService.flushSubjectSync === 'function') AuthService.flushSubjectSync();
};
document.addEventListener('visibilitychange', flushPending);
window.addEventListener('pagehide', () => { if (typeof AuthService.flushSubjectSync === 'function') AuthService.flushSubjectSync(); });
const tabsContainer = document.getElementById('subject-tabs-list');
if (tabsContainer) {
const observer = new MutationObserver(() => {
renderArchiveBundles();
});
observer.observe(tabsContainer, {
childList: true,
subtree: true,
attributes: true,
attributeFilter: ['class']
});
}
});
function getFormattedDateVN(dateObj = new Date()) {
const dd = String(dateObj.getDate()).padStart(2, '0');
const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
const yyyy = dateObj.getFullYear();
return `${dd}/${mm}/${yyyy}`;
}
function cleanSubjectLabel(raw) {
return (raw || 'Môn chung').replace(/[📘📚🗂️×]/g, '').replace(/\(\d+.*\)/, '').trim() || 'Môn chung';
}
function getActiveSubjectName() {
const activeTab = document.querySelector('#subject-tabs-list .active, .subject-pill.active, .subject-tab.active');
if (activeTab) {
const clone = activeTab.cloneNode(true);
clone.querySelectorAll('button, .del-sub-btn').forEach(el => el.remove());
const clean = cleanSubjectLabel(clone.textContent);
if (clean) return clean;
}
if (typeof AuthService !== 'undefined' && AuthService.currentSubjectName) {
return cleanSubjectLabel(AuthService.currentSubjectName);
}
return 'Môn chung';
}
function buildBundleLabel(subjectName, deckName, dateStr = getFormattedDateVN()) {
const cleanSub = cleanSubjectLabel(subjectName);
const cleanDeck = (deckName || 'Bộ đề ôn tập').trim();
return `${cleanSub} • ${cleanDeck} • ${dateStr}`;
}
function computeQuestionsSignature(questions) {
if (!Array.isArray(questions) || questions.length === 0) return 'empty';
const normalized = questions
.map(q => (q.question || '').toLowerCase().replace(/\s+/g, ' ').trim())
.sort()
.join('|');
let hash = 2166136261;
for (let i = 0; i < normalized.length; i++) {
hash ^= normalized.charCodeAt(i);
hash = Math.imul(hash, 16777619);
}
return `${questions.length}_${(hash >>> 0).toString(16)}`;
}
function deduplicateDeckBundles(list) {
const seenDeckSignatures = new Set();
const seenDeckLabels = new Set();
const cleaned = [];
for (const item of list) {
if (item.type === 'deck') {
const subKey = cleanSubjectLabel(item.subjectName).toLowerCase();
const sig = item.signature || computeQuestionsSignature(item.questions || []);
item.signature = sig;
const contentKey = `${subKey}::${sig}`;
const nameKey = `${subKey}::${(item.deckName || '').toLowerCase().trim()}::${item.total}`;
if (seenDeckSignatures.has(contentKey) || seenDeckLabels.has(nameKey)) {
continue;
}
seenDeckSignatures.add(contentKey);
seenDeckLabels.add(nameKey);
}
cleaned.push(item);
}
return cleaned;
}
function persistArchiveList(list) {
localStorage.setItem(scopedKey(ARCHIVE_BUNDLES_KEY), JSON.stringify(list));
if (typeof AuthService !== 'undefined' && AuthService.currentUser) AuthService.cloudSyncArchive(list);
}
let archiveReadFailed = false;
function getArchiveBundles() {
let rawList;
try {
rawList = JSON.parse(localStorage.getItem(scopedKey(ARCHIVE_BUNDLES_KEY)) || '[]');
archiveReadFailed = false;
} catch (e) {
archiveReadFailed = true;
console.error('Không đọc được kho bộ đề:', e);
return [];
}
const deduped = deduplicateDeckBundles(rawList);
if (deduped.length !== rawList.length) {
try { persistArchiveList(deduped); } catch (e) { console.warn('Không dọn được bản trùng:', e); }
}
return deduped;
}
function saveArchiveBundle(bundle) {
if (archiveReadFailed) {
alert('⚠️ Kho bộ đề trên máy đang bị lỗi dữ liệu nên chưa ghi thêm, để tránh mất các bộ đề cũ. Hãy báo lại cho người quản trị.');
return;
}
let list = getArchiveBundles();
if (bundle.type === 'deck') {
const subKey = cleanSubjectLabel(bundle.subjectName).toLowerCase();
const sig = bundle.signature || computeQuestionsSignature(bundle.questions || []);
bundle.signature = sig;
const contentKey = `${subKey}::${sig}`;
const nameKey = `${subKey}::${(bundle.deckName || '').toLowerCase().trim()}::${bundle.total}`;
list = list.filter(item => {
if (item.type !== 'deck') return true;
const itemSub = cleanSubjectLabel(item.subjectName).toLowerCase();
const itemSig = item.signature || computeQuestionsSignature(item.questions || []);
const itemContentKey = `${itemSub}::${itemSig}`;
const itemNameKey = `${itemSub}::${(item.deckName || '').toLowerCase().trim()}::${item.total}`;
return itemContentKey !== contentKey && itemNameKey !== nameKey;
});
}
list.unshift(bundle);
if (list.length > 40) list.length = 40;
try {
persistArchiveList(list);
} catch (e) {
handleArchiveWriteError(list, e);
}
renderArchiveBundles();
}
function handleArchiveWriteError(list, err) {
console.error('Không ghi được kho bộ đề vào localStorage:', err);
const loggedIn = typeof AuthService !== 'undefined' && AuthService.currentUser;
if (loggedIn) AuthService.cloudSyncArchive(list);
const usedKB = Math.round(JSON.stringify(localStorage).length / 1024);
alert(
'⚠️ Bộ nhớ trình duyệt đã đầy (đang dùng khoảng ' + usedKB + ' KB), nên chưa lưu được bộ đề mới trên máy.\n\n' +
(loggedIn
? 'Bộ đề đã được đồng bộ lên cloud. Các bộ đề cũ vẫn được giữ nguyên. Nên xóa bớt bộ đề cũ để giải phóng bộ nhớ.'
: 'Bạn chưa đăng nhập nên bộ đề này không được lưu. Hãy đăng nhập để lưu lên cloud, hoặc xóa bớt bộ đề cũ.')
);
}
function deleteArchiveBundle(id, event) {
if (event) event.stopPropagation();
if (!confirm('Xóa bộ đề / lịch sử này khỏi danh sách?')) return;
const list = getArchiveBundles().filter(item => item.id !== id);
persistArchiveList(list);
renderArchiveBundles();
}
function filterArchiveView(type, btn) {
currentArchiveFilter = type;
document.querySelectorAll('#tab-hist-all, #tab-hist-exams, #tab-hist-decks').forEach(b => b.classList.remove('active'));
if (btn) btn.classList.add('active');
renderArchiveBundles();
}
function renderArchiveBundles() {
const container = document.getElementById('archive-bundles-grid');
const badge = document.getElementById('archive-total-badge');
const titleEl = document.getElementById('archive-section-title');
if (!container) return;
const activeSubject = getActiveSubjectName();
if (titleEl) {
titleEl.textContent = `📚 Bộ đề & Lịch sử làm bài — Môn: ${activeSubject}`;
}
const subjectBundles = getArchiveBundles().filter(b => {
const cleanStoredSub = cleanSubjectLabel(b.subjectName);
return cleanStoredSub.toLowerCase() === activeSubject.toLowerCase();
});
if (badge) badge.textContent = subjectBundles.length;
const filtered = subjectBundles.filter(b => {
if (currentArchiveFilter === 'all') return true;
return b.type === currentArchiveFilter;
});
if (filtered.length === 0) {
container.innerHTML = `<p class="text-muted" style="padding:12px 0;">Môn <strong>${escapeHtml(activeSubject)}</strong> chưa có bộ đề hoặc bài thi nào. Khi tách tài liệu hoặc nộp bài ở môn này, hệ thống sẽ tự lưu riêng tại đây.</p>`;
return;
}
container.innerHTML = filtered.map(b => {
const isExam = b.type === 'exam';
const cleanSub = cleanSubjectLabel(b.subjectName || activeSubject);
const cleanLabel = `${cleanSub} • ${b.deckName} • ${b.dateStr}`;
const typeBadge = isExam
? `<span class="badge badge-success">🏆 Đã thi: ${b.score}/10đ (${b.correct}/${b.total} câu)</span>`
: `<span class="badge badge-warning">📁 Bộ đề đã tạo (${b.total} câu)</span>`;
return `
<div class="card" style="padding:14px; margin-bottom:10px; border:1px solid #e2e8f0; cursor:pointer; transition:0.2s;" onclick="openArchiveBundle('${b.id}')">
<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap;">
<div>
<div style="font-weight:700; font-size:15px; color:#1e293b; margin-bottom:4px;">
${isExam ? '📝' : '📦'} ${escapeHtml(cleanLabel)}
</div>
<div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; font-size:12.5px; color:#64748b;">
${typeBadge}
<span>📅 Ngày: <strong>${escapeHtml(b.dateStr)}</strong></span>
</div>
</div>
<div style="display:flex; gap:6px; align-items:center;">
<button type="button" class="btn btn-sm btn-primary" onclick="openArchiveBundle('${b.id}', event)">
${isExam ? '👁️ Xem bài đã thi' : '🎯 Nạp & Thi bộ này'}
</button>
<button type="button" class="btn btn-sm btn-ghost text-danger" onclick="deleteArchiveBundle('${b.id}', event)" title="Xóa bộ này">🗑️</button>
</div>
</div>
</div>
`;
}).join('');
}
function openArchiveBundle(id, event) {
if (event) event.stopPropagation();
const bundle = getArchiveBundles().find(b => b.id === id);
if (!bundle) return;
if (bundle.type === 'exam') {
examState = {
questions: JSON.parse(JSON.stringify(bundle.questions)),
userAnswers: { ...bundle.userAnswers },
flagged: {},
mode: 'exam',
currentPage: 1,
pageSize: 15,
timerInterval: null,
secondsLeft: 0,
isSubmitted: true,
isInProgress: false,
bundleTitle: bundle.label
};
document.getElementById('result-bundle-title').textContent = `Chi tiết: ${bundle.label}`;
document.getElementById('final-score').textContent = bundle.score;
document.getElementById('res-correct').textContent = bundle.correct;
document.getElementById('res-wrong').textContent = bundle.wrong;
document.getElementById('res-skipped').textContent = bundle.skipped;
document.getElementById('nav-result').disabled = false;
renderReviewList('all');
switchView('result');
} else {
currentSourceTitle = bundle.deckName;
const restoredQuestions = JSON.parse(JSON.stringify(bundle.questions || []));
const formattedQuestionsText = restoredQuestions.map((q, i) => {
const opts = (q.options || []).map((o, oi) => `${String.fromCharCode(65 + oi)}. ${o}`).join('\n');
const ans = q.correctIndex >= 0 ? `\n=> Đáp án đúng: ${String.fromCharCode(65 + q.correctIndex)}` : '';
return `Câu ${i + 1}: ${q.question}\n${opts}${ans}`;
}).join('\n\n');
document.getElementById('raw-input').value = formattedQuestionsText;
applyParsedDataToUI(
{
theorySections: [],
questions: restoredQuestions,
matchedCount: restoredQuestions.filter(q => q.correctIndex !== -1).length,
duplicateRemoved: 0
},
`📂 Đã nạp bộ câu hỏi: "${bundle.label}" (${restoredQuestions.length} câu hỏi chuẩn).`
);
window.scrollTo({ top: 0, behavior: 'smooth' });
}
}
function setExamLockState(locked) {
examState.isInProgress = locked;
const navImport = document.getElementById('nav-import');
const navTheory = document.getElementById('nav-theory');
const navResult = document.getElementById('nav-result');
const navAdmin = document.getElementById('nav-admin');
const navAssigned = document.getElementById('nav-assigned');
const btnLogout = document.getElementById('btn-logout-nav');
const drawerBtn = document.getElementById('btn-exam-theory-drawer');
const lockBadge = document.getElementById('exam-lock-indicator');
if (locked) {
if (navImport) navImport.disabled = true;
if (navTheory) navTheory.disabled = true;
if (navResult) navResult.disabled = true;
if (navAdmin) navAdmin.disabled = true;
if (navAssigned) navAssigned.disabled = true;
if (btnLogout) btnLogout.disabled = true;
if (examState.mode === 'exam') {
if (drawerBtn) drawerBtn.classList.add('hidden');
document.getElementById('theory-drawer').classList.add('hidden');
if (lockBadge) {
lockBadge.textContent = '🔒 Đang thi thật (Khóa Lý thuyết & Chuyển mục)';
lockBadge.className = 'badge badge-danger';
}
} else {
if (drawerBtn && parsedData.theorySections.length > 0 && !examState.assignmentId) {
drawerBtn.classList.remove('hidden');
}
if (lockBadge) {
lockBadge.textContent = '📝 Đang luyện tập (Khóa chuyển tab)';
lockBadge.className = 'badge badge-warning';
}
}
} else {
if (navImport) navImport.disabled = false;
if (navTheory) navTheory.disabled = parsedData.theorySections.length === 0;
if (navAdmin) navAdmin.disabled = false;
if (navAssigned) navAssigned.disabled = false;
if (btnLogout) btnLogout.disabled = false;
document.getElementById('theory-drawer').classList.add('hidden');
}
}
function abortExam() {
if (!examState.isInProgress) {
switchView('import');
return;
}
const ok = confirm('⚠️ Bạn đang trong giờ làm bài! Nếu thoát ngay bây giờ bài làm sẽ bị hủy và không tính điểm. Bạn chắc chắn muốn thoát?');
if (!ok) return;
clearInterval(examState.timerInterval);
examState.isInProgress = false;
setExamLockState(false);
document.getElementById('nav-exam').disabled = true;
switchView('import');
}
function loadSavedSettings() {
try {
const raw = localStorage.getItem(scopedKey(SETTINGS_STORAGE_KEY));
if (!raw) return;
const cfg = JSON.parse(raw);
if (cfg.from !== undefined) document.getElementById('cfg-from').value = cfg.from;
if (cfg.to !== undefined) document.getElementById('cfg-to').value = cfg.to;
if (cfg.count !== undefined) document.getElementById('cfg-count').value = cfg.count;
if (cfg.time !== undefined) document.getElementById('cfg-time').value = cfg.time;
if (cfg.mode) document.getElementById('cfg-mode').value = cfg.mode;
if (typeof cfg.shuffleQ === 'boolean') document.getElementById('cfg-shuffle-q').checked = cfg.shuffleQ;
if (typeof cfg.shuffleOpt === 'boolean') document.getElementById('cfg-shuffle-opt').checked = cfg.shuffleOpt;
} catch (e) {
console.warn('Không thể đọc cài đặt đã lưu:', e);
}
}
function saveDefaultSettings(showToast = false) {
const cfg = {
from: document.getElementById('cfg-from').value,
to: document.getElementById('cfg-to').value,
count: document.getElementById('cfg-count').value,
time: document.getElementById('cfg-time').value,
mode: document.getElementById('cfg-mode').value,
shuffleQ: document.getElementById('cfg-shuffle-q').checked,
shuffleOpt: document.getElementById('cfg-shuffle-opt').checked
};
if (AuthService.currentUser) {
AuthService.syncCurrentSubjectState(null, cfg);
} else {
localStorage.setItem(scopedKey(SETTINGS_STORAGE_KEY), JSON.stringify(cfg));
if (typeof AuthService !== 'undefined') AuthService.cloudSetMeta('settings', localStorage.getItem(scopedKey(SETTINGS_STORAGE_KEY)));
}
if (showToast) {
const toast = document.getElementById('save-setting-toast');
toast.classList.remove('hidden');
setTimeout(() => toast.classList.add('hidden'), 2500);
}
}
function autoSaveSettings() {
saveDefaultSettings(false);
}
function applyExamPreset(questionCount, minutes, shuffle, label) {
document.getElementById('cfg-count').value = questionCount;
document.getElementById('cfg-time').value = minutes;
document.getElementById('cfg-shuffle-q').checked = shuffle;
document.getElementById('cfg-shuffle-opt').checked = shuffle;
document.getElementById('cfg-mode').value = 'exam';
saveDefaultSettings(true);
const statusEl = document.getElementById('file-status');
if (statusEl) {
statusEl.classList.remove('hidden');
statusEl.textContent = `🎯 Đã áp dụng "${label}" (${questionCount === 0 ? 'Toàn bộ' : questionCount + ' câu'} • ${minutes === 0 ? 'Không giới hạn giờ' : minutes + ' phút'}).`;
}
}
function setQuickValue(inputId, val) {
const el = document.getElementById(inputId);
if (el) {
el.value = val;
autoSaveSettings();
}
}
function setQuestionRange(fromNum, toNum) {
const maxQ = parsedData.questions.length || toNum;
document.getElementById('cfg-from').value = Math.min(fromNum, maxQ);
document.getElementById('cfg-to').value = Math.min(toNum, maxQ);
autoSaveSettings();
}
function promptNewSubject() {
const name = prompt('Nhập tên môn học mới (VD: IDA131, CCI130, MAT140, Ngoại ngữ 1...):');
if (name) {
AuthService.createNewSubject(name);
}
}
async function handleFileUpload(event) {
const file = event.target.files[0];
if (!file) return;
event.target.value = '';
currentSourceTitle = file.name.replace(/\.(docx|txt)$/i, '');
const statusEl = document.getElementById('file-status');
statusEl.classList.remove('hidden');
statusEl.textContent = `⏳ Đang đọc tệp "${file.name}"...`;
try {
let text = '';
if (/\.docx$/i.test(file.name)) {
const arrayBuffer = await file.arrayBuffer();
if (typeof mammoth.convertToHtml === 'function') {
const htmlRes = await mammoth.convertToHtml({ arrayBuffer });
const tmp = document.createElement('div');
tmp.innerHTML = htmlRes.value || '';
tmp.querySelectorAll('table').forEach(tbl => {
const rows = [...tbl.querySelectorAll('tr')].map(tr =>
[...tr.querySelectorAll('th,td')].map(c => c.textContent.trim())
);
const outLines = [];
for (let r = 0; r < rows.length; r++) {
if (r + 1 < rows.length && rows[r].length === rows[r + 1].length && rows[r].length >= 2) {
const top = rows[r];
const bot = rows[r + 1];
const isPaired = top.some(c => /^\d{1,4}$/.test(c)) && bot.some(c => /^[A-Da-d]$/.test(c));
if (isPaired) {
const pairs = [];
for (let c = 0; c < top.length; c++) {
if (/^\d{1,4}$/.test(top[c]) && /^[A-Da-d]$/.test(bot[c])) {
pairs.push(`${top[c]}.${bot[c].toUpperCase()}`);
}
}
if (pairs.length) {
outLines.push(pairs.join(' | '));
r++;
continue;
}
}
}
const nonEmpty = rows[r].filter(Boolean);
if (nonEmpty.length) outLines.push(nonEmpty.join(' | '));
}
const p = document.createElement('p');
p.textContent = outLines.join('\n');
tbl.replaceWith(p);
});
tmp.querySelectorAll('strong, b').forEach(el => {
const t = el.textContent.trim();
if (/^\(?[A-Da-d][.):]/.test(t) && !t.startsWith('**')) {
el.textContent = `**${t}**`;
}
});
tmp.querySelectorAll('p, div, li, h1, h2, h3, h4, br').forEach(el => {
if (el.tagName === 'BR') el.replaceWith('\n');
else el.append('\n');
});
text = (tmp.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}
if (!text) {
const result = await mammoth.extractRawText({ arrayBuffer });
text = result.value;
}
} else {
text = await file.text();
}
document.getElementById('raw-input').value = text;
statusEl.textContent = `✅ Đã tải xong tệp "${file.name}" (${text.length.toLocaleString()} ký tự). Đang tự động tách & lọc trùng...`;
runSmartParser(currentSourceTitle);
} catch (err) {
statusEl.textContent = `❌ Lỗi đọc tệp: ${err.message}`;
}
}
function applyParsedDataToUI(data, statusMessage = '') {
parsedData = data;
document.getElementById('parse-summary').classList.remove('hidden');
document.getElementById('stat-total-q').textContent = `${parsedData.questions.length} câu`;
document.getElementById('stat-matched-ans').textContent = `${parsedData.matchedCount}/${parsedData.questions.length} câu`;
document.getElementById('stat-theory-status').textContent =
parsedData.theorySections.length > 0 ? `${parsedData.theorySections.length} chủ đề` : 'Không có';
document.getElementById('cfg-to').placeholder = `Tối đa ${parsedData.questions.length}`;
document.getElementById('quiz-badge').textContent = parsedData.questions.length;
document.getElementById('theory-badge').textContent = parsedData.theorySections.length;
document.getElementById('nav-exam').disabled = false;
if (parsedData.theorySections.length > 0) {
document.getElementById('nav-theory').disabled = false;
document.getElementById('btn-read-theory').classList.remove('hidden');
renderTheory();
} else {
document.getElementById('nav-theory').disabled = true;
document.getElementById('btn-read-theory').classList.add('hidden');
}
const statusEl = document.getElementById('file-status');
statusEl.classList.remove('hidden');
if (statusMessage) {
statusEl.textContent = statusMessage;
} else if (parsedData.duplicateRemoved > 0) {
statusEl.textContent = `🧹 Đã tự động lọc bỏ ${parsedData.duplicateRemoved} câu trùng lặp, giữ lại ${parsedData.questions.length} câu chuẩn!`;
} else {
statusEl.textContent = `✅ Đã tách thành công ${parsedData.questions.length} câu hỏi chuẩn (không có câu trùng lặp).`;
}
if (parsedData.warnings && parsedData.warnings.length) {
statusEl.textContent += ' ⚠️ ' + parsedData.warnings.slice(0, 3).join(' ');
}
const reportEl = document.getElementById('file-report');
const reportBody = document.getElementById('file-report-body');
if (reportEl && reportBody) {
const errs = (parsedData.report && parsedData.report.errors) || [];
const extra = (parsedData.warnings || []).filter(w => !/^⛔ Kiểm tra:/.test(w));
const lines = [...errs, ...extra];
if (lines.length) {
reportBody.textContent = lines.slice(0, 300).join('\n') + (lines.length > 300 ? `\n… và ${lines.length - 300} dòng khác` : '');
reportEl.classList.remove('hidden');
reportEl.open = true;
} else {
reportEl.classList.add('hidden');
}
}
}
function runSmartParser(customTitle = '') {
const rawText = document.getElementById('raw-input').value.trim();
if (!rawText) {
alert('Vui lòng dán nội dung hoặc chọn tệp Word/TXT trước!');
return;
}
const result = DocumentParser.parse(rawText);
if (result.questions.length === 0) {
alert('Không tìm thấy câu hỏi trắc nghiệm hợp lệ. Hãy kiểm tra định dạng (Câu 1: ... A. ... B. ...).');
return;
}
const firstLine = rawText.split('\n').map(l => l.replace(/^[#*\s]+/, '').trim()).find(l => l.length > 3 && l.length < 70);
const defaultDeckName = customTitle || firstLine || `Đề ${result.questions.length} câu`;
const userDeckName = prompt('Đặt tên cho bộ đề này (để lưu theo Môn + Tên + Ngày/Tháng/Năm):', defaultDeckName);
const finalDeckName = (userDeckName && userDeckName.trim()) ? userDeckName.trim() : defaultDeckName;
currentSourceTitle = finalDeckName;
const subjectName = getActiveSubjectName();
const dateStr = getFormattedDateVN();
const bundleLabel = buildBundleLabel(subjectName, finalDeckName, dateStr);
applyParsedDataToUI(result);
const cleanQuestionsOnly = result.questions.map((q, idx) => ({
number: q.number || (idx + 1),
chapter: q.chapter || '',
passage: q.passage || '',
question: q.question,
options: [...(q.options || [])],
correctIndex: q.correctIndex,
explanation: q.explanation || ''
}));
const deckSig = computeQuestionsSignature(cleanQuestionsOnly);
const existedBefore = getArchiveBundles().some(
b => b.type === 'deck' &&
cleanSubjectLabel(b.subjectName).toLowerCase() === subjectName.toLowerCase() &&
(b.signature || computeQuestionsSignature(b.questions || [])) === deckSig
);
saveArchiveBundle({
id: 'deck_' + Date.now(),
type: 'deck',
subjectName,
deckName: finalDeckName,
dateStr,
label: bundleLabel,
signature: deckSig,
total: cleanQuestionsOnly.length,
questions: cleanQuestionsOnly
});
if (existedBefore) {
const statusEl = document.getElementById('file-status');
if (statusEl) {
statusEl.classList.remove('hidden');
statusEl.textContent = `♻️ Bộ đề này trùng nội dung với đề đã lưu trước đó trong môn "${subjectName}" — hệ thống đã tự động gộp và cập nhật bản mới nhất (không tạo bản trùng tốn bộ nhớ).`;
}
}
if (AuthService.currentUser) {
AuthService.syncCurrentSubjectState(result, null);
}
}
function usingCloudAI() {
return !!(typeof AuthService !== 'undefined' && AuthService.useCloud && AuthService.currentUser);
}
function getGeminiModel() {
return (typeof window.GEMINI_MODEL === 'string' && window.GEMINI_MODEL.trim())
? window.GEMINI_MODEL.trim()
: 'gemini-3.8-flash';
}
function getGeminiKeyPool() {
const pool = [];
if (Array.isArray(window.GEMINI_API_KEYS)) {
for (const k of window.GEMINI_API_KEYS) {
if (typeof k === 'string' && k.trim() && !pool.includes(k.trim())) {
pool.push(k.trim());
}
}
}
const saved = localStorage.getItem(scopedKey('GEMINI_API_KEY')) || localStorage.getItem('GEMINI_API_KEY');
if (saved && saved.trim() && !pool.includes(saved.trim())) {
pool.push(saved.trim());
}
return pool;
}
function getGeminiKey() {
const pool = getGeminiKeyPool();
if (pool.length > 0) return pool[0];
let key = prompt('Chưa có API Key trên Cloud. Nhập tạm 1 Gemini API Key (lưu trên trình duyệt):');
if (!key || !key.trim()) return null;
key = key.trim();
localStorage.setItem(scopedKey('GEMINI_API_KEY'), key);
return key;
}
function configureGeminiKeyUI() {
if (usingCloudAI()) {
alert('🔑 Gemini API Key do Admin quản lý trên Cloud. Bạn không cần nhập key.');
return;
}
const fileKeys = Array.isArray(window.GEMINI_API_KEYS)
? window.GEMINI_API_KEYS.filter(k => typeof k === 'string' && k.trim())
: [];
const localKey = localStorage.getItem(scopedKey('GEMINI_API_KEY')) || localStorage.getItem('GEMINI_API_KEY') || '';
const info = [
`• Số key đang nạp (kho Cloud / api_keys.js): ${fileKeys.length} key`,
`• Key nhập tay trên trình duyệt: ${localKey ? localKey.slice(0, 8) + '...' + localKey.slice(-4) : 'Chưa có'}`,
`• Model đang dùng: ${getGeminiModel()}`
].join('\n');
const input = prompt(
`${info}\n\nĐể thêm nhiều key dùng lâu dài, Admin hãy thêm trong tab Quản trị (kho key trên Cloud).\nHoặc nhập nhanh 1 key dự phòng tại đây (gõ XOA để xóa key nhập tay):`,
''
);
if (input === null || !input.trim()) return;
if (input.trim().toUpperCase() === 'XOA') {
localStorage.removeItem(scopedKey('GEMINI_API_KEY'));
localStorage.removeItem('GEMINI_API_KEY');
alert('🗑️ Đã xóa key nhập tay trên trình duyệt.');
return;
}
localStorage.setItem(scopedKey('GEMINI_API_KEY'), input.trim());
alert('✅ Đã lưu key dự phòng trên trình duyệt!');
}
const QM_FAST_PARSE_MODEL = 'gemini-3.5-flash-lite';
const QM_DEEP_EXPLAIN_MODEL = 'gemini-3.8-flash';
async function fetchGeminiWithAutoRotate(payloadObj, options = {}) {
const MAX_RETRIES = 3;
if (usingCloudAI()) {
let lastCloudErr = null;
for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
try {
return await AuthService.callGeminiCloud(payloadObj, options);
} catch (err) {
lastCloudErr = err;
const msg = String(err?.message || '');
const isTransient = /(429|503|502|504|524|overloaded|quota|rate|timeout|fetch)/i.test(msg);
if (!isTransient || attempt === MAX_RETRIES) throw err;
await new Promise(r => setTimeout(r, 1800 * attempt));
}
}
throw lastCloudErr;
}
let pool = getGeminiKeyPool();
if (pool.length === 0) {
const k = getGeminiKey();
if (!k) throw new Error('Chưa nhập Gemini API Key.');
pool = [k];
}
const activePool = pool.slice(0, Math.max(3, pool.length));
const chosenModel = (options && typeof options.model === 'string' && options.model.trim()) ? options.model.trim() : getGeminiModel();
const model = encodeURIComponent(chosenModel);
let lastErr = null;
for (let i = 0; i < activePool.length; i++) {
const apiKey = activePool[i];
for (let attempt = 1; attempt <= 2; attempt++) {
let res;
try {
res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify(payloadObj)
});
} catch (netErr) {
lastErr = netErr;
if (attempt < 2) { await new Promise(r => setTimeout(r, 1800 * attempt)); continue; }
break;
}
const data = await res.json().catch(() => ({}));
if (res.ok) {
if (i > 0 && Array.isArray(window.GEMINI_API_KEYS)) {
const idxInFile = window.GEMINI_API_KEYS.findIndex(k => k && k.trim() === apiKey);
if (idxInFile > 0) {
window.GEMINI_API_KEYS.splice(idxInFile, 1);
window.GEMINI_API_KEYS.unshift(apiKey);
}
}
return data;
}
const msg = data?.error?.message || `HTTP ${res.status}`;
const looksLikeBadKey = res.status === 401 || res.status === 403 || (res.status === 400 && /api[ _]?key/i.test(msg));
if (looksLikeBadKey) {
if (localStorage.getItem(scopedKey('GEMINI_API_KEY')) === apiKey) {
localStorage.removeItem(scopedKey('GEMINI_API_KEY'));
}
lastErr = new Error(`Key #${i + 1} không hợp lệ hoặc bị khóa (${res.status}): ${msg}`);
break;
}
if (res.status === 429 || res.status === 503) {
lastErr = new Error(`Key #${i + 1} quá tải/hết quota (${res.status}): ${msg}`);
if (attempt < 2) {
await new Promise(r => setTimeout(r, 2000 * attempt));
continue;
}
break;
}
if (res.status === 404) {
throw new Error(`Không tìm thấy model ${getGeminiModel()}: ${msg}`);
}
throw new Error(`API lỗi (${res.status}): ${msg}`);
}
}
throw lastErr || new Error('Tất cả API Key đều đã hết hạn mức hoặc quá tải.');
}
async function callGeminiJSON(apiKey, promptText) {
const data = await fetchGeminiWithAutoRotate({
systemInstruction: {
parts: [{
text: "Bạn là một bậc thầy toán học và giảng viên chuyên môn xuất sắc. Khi giải bất kỳ câu hỏi nào (đặc biệt là Toán, Lý, Hóa, Tin), bạn bắt buộc phải tự nháp kỹ trong đầu theo quy trình: 1) Phân tích đề bài và công thức/định lý chuẩn; 2) Tính toán chi tiết từng bước rõ ràng, tuyệt đối không tính nhẩm ẩu hay bịa ra định lý không có thực; 3) Thử lại kết quả bằng cách thay ngược số hoặc đối chiếu điều kiện trước khi chốt phương án A, B, C hoặc D. Chỉ xuất ra đúng định dạng JSON được yêu cầu, không kèm lời giải thích."
}]
},
contents: [{ parts: [{ text: promptText }] }],
generationConfig: { responseMimeType: 'application/json', temperature: 0 }
}, { model: QM_FAST_PARSE_MODEL });
const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
if (!text) throw new Error('AI không trả lời được (có thể bị chặn nội dung).');
return text;
}
function buildAnswerPrompt(batch) {
const lines = batch.map((q, k) =>
`${k + 1}. ${q.question}\n` + q.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n')
).join('\n\n');
return `Hãy giải cẩn thận từng câu trắc nghiệm dưới đây, kiểm tra lại phép tính rồi chọn đúng 1 đáp án (A, B, C hoặc D).
Chỉ trả về JSON dạng {"1": "A", "2": "C"}, khóa là số thứ tự câu. Không giải thích, không thêm chữ nào khác.
${lines}`;
}
function parseAnswerJSON(text) {
const obj = JSON.parse(text.replace(/```json|```/g, '').trim());
const map = {};
for (const [k, v] of Object.entries(obj)) {
const letter = String(v).trim().toUpperCase().charAt(0);
const idx = letter ? 'ABCD'.indexOf(letter) : -1;
if (idx !== -1) map[parseInt(k, 10)] = idx;
}
return map;
}
async function runAIChunkedParser() {
if (!parsedData || !parsedData.questions || parsedData.questions.length === 0) {
runSmartParser();
if (!parsedData || !parsedData.questions || parsedData.questions.length === 0) return;
}
const missing = parsedData.questions.filter(q => q.correctIndex === -1);
if (missing.length === 0) {
alert(`Tất cả ${parsedData.questions.length} câu đã có đáp án trong tài liệu, không cần AI.`);
return;
}
const apiKey = usingCloudAI() ? 'cloud' : getGeminiKey();
if (!apiKey) return;
const statusEl = document.getElementById('file-status');
statusEl.classList.remove('hidden');
// BATCH lớn vì mỗi câu chỉ trả lời 1 chữ cái đáp án (output rất nhẹ) -> gộp nhiều câu
// vào 1 lượt gọi để tiết kiệm tối đa số request tới gemini-3.8-flash (quota free tier chỉ 20/ngày).
const BATCH = 30;
const WAVE = 1;
let solved = 0;
let stopReason = '';
const solveBatches = [];
for (let i = 0; i < missing.length; i += BATCH) {
solveBatches.push(missing.slice(i, i + BATCH));
}
for (let w = 0; w < solveBatches.length; w += WAVE) {
const curWave = solveBatches.slice(w, w + WAVE);
statusEl.textContent = `⚡ AI (${QM_FAST_PARSE_MODEL}) đang giải tuần tự lô ${Math.min(w + WAVE, solveBatches.length)}/${solveBatches.length} (${missing.length} câu thiếu đáp án)...`;
const resWave = await Promise.all(curWave.map(async (batch) => {
try {
const text = await callGeminiJSON(apiKey, buildAnswerPrompt(batch));
return { ok: true, batch, text };
} catch (err) {
return { ok: false, batch, err: err.message };
}
}));
for (const r of resWave) {
if (!r.ok) {
if (!stopReason) stopReason = r.err;
continue;
}
let map = {};
try {
map = parseAnswerJSON(r.text);
} catch (err) {
console.warn('AI trả về sai định dạng, bỏ qua lô này:', r.text);
continue;
}
r.batch.forEach((q, k) => {
const idx = map[k + 1];
if (idx !== undefined && idx < q.options.length) {
q.correctIndex = idx;
q.aiSolved = true;
solved++;
}
});
}
if (stopReason) break;
if (w + WAVE < solveBatches.length) await new Promise(r => setTimeout(r, 1000));
}
parsedData.matchedCount = parsedData.questions.filter(q => q.correctIndex !== -1).length;
const msg = stopReason
? `❌ Dừng giữa chừng: ${stopReason}. Đã giải được ${solved}/${missing.length} câu.`
: `🤖 AI đã giải ${solved}/${missing.length} câu thiếu đáp án. Đáp án do AI giải chỉ để tham khảo, nên kiểm tra lại trước khi tin.`;
applyParsedDataToUI(parsedData, msg);
if (AuthService.currentUser) AuthService.syncCurrentSubjectState(parsedData, null);
}
// maxChars tăng từ 3600 -> 16000: Gemini 3.5 Flash-Lite có cửa sổ ngữ cảnh ~1 triệu token
// và giới hạn output tới 65.536 token nên gộp được nhiều câu hơn hẳn trong 1 lượt gọi,
// giảm mạnh số request AI cần dùng cho mỗi lần tách đề (đỡ tốn quota).
function chunkRawTextForAI(rawText, maxChars = 6000, overlapLines = 6) {
const lines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n');
const chunks = [];
let buf = [];
let len = 0;
for (const line of lines) {
const addLen = line.length + 1;
if (len + addLen > maxChars && buf.length > 0) {
chunks.push(buf.join('\n'));
buf = buf.slice(-overlapLines);
len = buf.reduce((s, l) => s + l.length + 1, 0);
}
buf.push(line);
len += addLen;
}
if (buf.length > 0) chunks.push(buf.join('\n'));
return chunks;
}
function buildClassifyPrompt(chunkText) {
return `Nhiệm vụ: Đọc đoạn văn bản dưới đây và PHÂN LOẠI chính xác từng mục:
- Đâu là nội dung câu hỏi (question)
- Đâu là các phương án lựa chọn (options: A, B, C, D)
- Đâu là đáp án đúng (answer: "A"|"B"|"C"|"D"|null) và lời giải/giải thích nếu có (explanation: chuỗi hoặc null)
Quy tắc bắt buộc để tránh sai sót:
1. Chỉ lấy câu hỏi và đáp án CÓ THẬT trong đoạn văn bản. Tuyệt đối KHÔNG tự bịa câu hỏi mới và KHÔNG tự đoán đáp án nếu văn bản không có.
2. Giữ nguyên văn nội dung câu hỏi, lựa chọn, giải thích (chỉ dọn ký tự rác/ngắt dòng thừa).
3. Nếu một câu ở cuối đoạn bị cắt dở chưa đủ lựa chọn, vẫn đưa vào "items".
4. Trả về ĐÚNG JSON theo cấu trúc:
{
"items": [
{
"question": "Nội dung câu hỏi",
"options": ["...", "...", "...", "..."],
"answer": "A",
"explanation": null
}
]
}
Văn bản cần phân loại:
${chunkText}`;
}
async function callGeminiClassifyChunk(chunkText) {
const data = await fetchGeminiWithAutoRotate({
systemInstruction: {
parts: [{
text: "Bạn là bộ phân loại cấu trúc đề trắc nghiệm chính xác cao. Nhiệm vụ duy nhất là tách đúng câu hỏi, lựa chọn A-D, đáp án đúng và giải thích có sẵn trong văn bản, trả về JSON hợp lệ."
}]
},
contents: [{ parts: [{ text: buildClassifyPrompt(chunkText) }] }],
generationConfig: {
responseMimeType: 'application/json',
temperature: 0,
maxOutputTokens: 8192
}
}, { model: QM_FAST_PARSE_MODEL });
const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
const parsed = JSON.parse(raw.replace(/```json|```/g, '').trim());
return Array.isArray(parsed.items) ? parsed.items : [];
}
function normalizeClassifiedItems(rawItems) {
const pre = [];
for (const it of rawItems) {
const qText = String(it?.question || '').replace(/\s+/g, ' ').trim();
const opts = Array.isArray(it?.options)
? it.options.map(o => String(o || '').replace(/^[A-Da-d][.):]\s*/, '').replace(/\s+/g, ' ').trim()).filter(Boolean)
: [];
if (!qText || opts.length < 2) continue;
const ansChar = String(it?.answer || '').trim().toUpperCase().charAt(0);
const correctIndex = 'ABCD'.indexOf(ansChar);
const num = pre.length + 1;
pre.push({
id: num,
number: num,
sourceNumber: num,
chapter: 'AI phân loại',
passage: '',
question: qText,
options: opts.slice(0, 4),
correctIndex: correctIndex >= 0 && correctIndex < opts.length ? correctIndex : -1,
explanation: it?.explanation ? String(it.explanation).trim() : ''
});
}
if (typeof DocumentParser !== 'undefined' && typeof DocumentParser.deduplicateQuestions === 'function') {
return DocumentParser.deduplicateQuestions(pre).uniqueQuestions;
}
return pre;
}
function questionsToStandardText(questions) {
return questions.map((q, idx) => {
const opts = (q.options || []).map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n');
const ans = q.correctIndex >= 0 ? `\n=> Đáp án đúng: ${String.fromCharCode(65 + q.correctIndex)}` : '';
const exp = q.explanation ? ` | Giải thích: ${q.explanation}` : '';
return `Câu ${idx + 1}: ${q.question}\n${opts}${ans}${exp}`;
}).join('\n\n');
}
async function runAIClassifyImport() {
const rawText = document.getElementById('raw-input').value.trim();
if (!rawText) {
alert('Vui lòng dán nội dung hoặc chọn tệp Word/TXT trước!');
return;
}
if (!usingCloudAI() && getGeminiKeyPool().length === 0 && !getGeminiKey()) return;
const statusEl = document.getElementById('file-status');
statusEl.classList.remove('hidden');
const chunks = chunkRawTextForAI(rawText);
const collected = [];
let stopErr = '';
const CONCURRENCY = 1;
let completedChunks = 0;
for (let i = 0; i < chunks.length; i += CONCURRENCY) {
const wave = chunks.slice(i, i + CONCURRENCY);
statusEl.textContent = `⚡ Đang phân loại song song ${Math.min(i + CONCURRENCY, chunks.length)}/${chunks.length} đoạn bằng ${QM_FAST_PARSE_MODEL}...`;
const waveResults = await Promise.all(wave.map(async (chunkStr) => {
try {
const items = await callGeminiClassifyChunk(chunkStr);
completedChunks++;
statusEl.textContent = `⚡ Đã phân loại xong ${completedChunks}/${chunks.length} đoạn (${QM_FAST_PARSE_MODEL})...`;
return { ok: true, items };
} catch (err) {
return { ok: false, err: err.message };
}
}));
for (const r of waveResults) {
if (r.ok) collected.push(...r.items);
else if (!stopErr) stopErr = r.err;
}
if (stopErr) break;
if (i + CONCURRENCY < chunks.length) await new Promise(r => setTimeout(r, 1000));
}
const questions = normalizeClassifiedItems(collected);
if (questions.length === 0) {
alert(stopErr ? `❌ Lỗi AI: ${stopErr}` : 'AI không phân loại được câu hỏi hợp lệ nào từ văn bản này.');
return;
}
const firstLine = rawText.split('\n').map(l => l.replace(/^[#*\s]+/, '').trim()).find(l => l.length > 3 && l.length < 70);
const defaultDeckName = currentSourceTitle || firstLine || `Đề AI phân loại (${questions.length} câu)`;
const userDeckName = prompt('Đặt tên cho bộ đề này:', defaultDeckName);
const finalDeckName = (userDeckName && userDeckName.trim()) ? userDeckName.trim() : defaultDeckName;
currentSourceTitle = finalDeckName;
document.getElementById('raw-input').value = questionsToStandardText(questions);
const result = {
theorySections: [],
questions,
matchedCount: questions.filter(q => q.correctIndex !== -1).length,
duplicateRemoved: Math.max(0, collected.length - questions.length),
warnings: stopErr ? [`Dừng sớm do: ${stopErr}`] : [],
report: DocumentParser.validateQuestions(questions)
};
applyParsedDataToUI(
result,
stopErr
? `⚠️ Dừng giữa chừng (${stopErr}) — đã phân loại được ${questions.length} câu.`
: `✅ AI đã đọc & phân loại xong ${questions.length} câu hỏi (${result.matchedCount} câu có đáp án).`
);
const subjectName = getActiveSubjectName();
const dateStr = getFormattedDateVN();
saveArchiveBundle({
id: 'deck_' + Date.now(),
type: 'deck',
subjectName,
deckName: finalDeckName,
dateStr,
label: buildBundleLabel(subjectName, finalDeckName, dateStr),
signature: computeQuestionsSignature(questions),
total: questions.length,
questions
});
if (AuthService.currentUser) {
AuthService.syncCurrentSubjectState(result, null);
}
showAiQuizSetupModal(questions.length);
}
function showAiQuizSetupModal(totalCount) {
const modal = document.getElementById('ai-quiz-setup-modal');
if (!modal) return;
const total = Number(totalCount) || (parsedData?.questions?.length || 0);
const matched = (parsedData?.questions || []).filter(q => q.correctIndex >= 0).length;
const totalEl = document.getElementById('ai-setup-total-q');
const matchedEl = document.getElementById('ai-setup-matched-q');
const maxHintEl = document.getElementById('ai-setup-max-hint');
const countInput = document.getElementById('ai-modal-count');
const timeInput = document.getElementById('ai-modal-time');
const modeSelect = document.getElementById('ai-modal-mode');
if (totalEl) totalEl.textContent = total;
if (matchedEl) matchedEl.textContent = matched;
if (maxHintEl) maxHintEl.textContent = total;
const cfgCount = parseInt(document.getElementById('cfg-count')?.value, 10);
const cfgTime = parseInt(document.getElementById('cfg-time')?.value, 10);
const cfgMode = document.getElementById('cfg-mode')?.value || 'exam';
if (countInput) {
const defaultCount = (!isNaN(cfgCount) && cfgCount > 0) ? Math.min(cfgCount, total) : Math.min(50, total);
countInput.value = total > 0 ? defaultCount : 0;
}
if (timeInput) {
timeInput.value = !isNaN(cfgTime) ? cfgTime : 60;
}
if (modeSelect) {
modeSelect.value = cfgMode;
}
modal.classList.remove('hidden');
}
function closeAiQuizSetupModal() {
const modal = document.getElementById('ai-quiz-setup-modal');
if (modal) modal.classList.add('hidden');
}
function setAiModalPreset(count, minutes) {
const total = parsedData?.questions?.length || 0;
const countInput = document.getElementById('ai-modal-count');
const timeInput = document.getElementById('ai-modal-time');
if (countInput) countInput.value = count === 0 ? 0 : Math.min(count, total);
if (timeInput) timeInput.value = minutes;
}
function confirmAiQuizSetupModal() {
const countVal = Math.max(0, parseInt(document.getElementById('ai-modal-count')?.value, 10) || 0);
const timeVal = Math.max(0, parseInt(document.getElementById('ai-modal-time')?.value, 10) || 0);
const modeVal = document.getElementById('ai-modal-mode')?.value || 'exam';
const cfgFrom = document.getElementById('cfg-from');
const cfgTo = document.getElementById('cfg-to');
const cfgCount = document.getElementById('cfg-count');
const cfgTime = document.getElementById('cfg-time');
const cfgMode = document.getElementById('cfg-mode');
if (cfgFrom) cfgFrom.value = 1;
if (cfgTo) cfgTo.value = parsedData?.questions?.length || '';
if (cfgCount) cfgCount.value = countVal;
if (cfgTime) cfgTime.value = timeVal;
if (cfgMode) cfgMode.value = modeVal;
if (typeof autoSaveSettings === 'function') autoSaveSettings();
closeAiQuizSetupModal();
startExam();
}
function buildRepairQuestionsPrompt(batch) {
const lines = batch.map((item, k) => {
const q = item.q;
const opts = (q.options || []).map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n');
return `[Mục ${k + 1} - Câu gốc #${q.number}]
Nội dung: ${q.question}
${opts || '(Chưa tách được đủ 4 đáp án A-D)'}
Trạng thái: ${item.reason}`;
}).join('\n\n');
return `Bạn là chuyên gia chuẩn hóa & giải đề trắc nghiệm. Dưới đây là các câu hỏi bị thiếu đáp án đúng hoặc lỗi định dạng lựa chọn A-D được lọc ra từ một bộ đề lớn.
Nhiệm vụ cho từng mục:
1. Nếu câu bị thiếu/dính lựa chọn A, B, C, D: hãy tách chuẩn lại đủ 4 phương án A, B, C, D từ nội dung câu (giữ nguyên ý gốc, không tự bịa kiến thức sai lệch).
2. Phân tích kỹ đề bài, tính toán cẩn thận và xác định đúng 1 đáp án chính xác ("A", "B", "C" hoặc "D") cùng giải thích ngắn gọn.
3. Trả về ĐÚNG JSON theo định dạng:
{
"fixed": [
{
"index": 1,
"question": "Nội dung câu hỏi đã làm sạch",
"options": ["Đáp án A", "Đáp án B", "Đáp án C", "Đáp án D"],
"answer": "C",
"explanation": "Giải thích ngắn gọn lý do chọn C"
}
]
}
Danh sách câu cần vá:
${lines}`;
}
async function runHybridSmartAI() {
const rawText = document.getElementById('raw-input').value.trim();
if (!rawText) {
alert('Vui lòng dán nội dung hoặc chọn tệp Word/TXT trước!');
return;
}
const statusEl = document.getElementById('file-status');
statusEl.classList.remove('hidden');
statusEl.textContent = '⚙️ Bước 1/2: Code thuần đang tách các câu chuẩn & kiểm tra lỗi...';
const codeResult = DocumentParser.parse(rawText);
if (!codeResult.questions || codeResult.questions.length === 0) {
if (confirm('Code thuần chưa tách được câu nào (có thể file scan/OCR lộn xộn). Chuyển sang Chế độ 1 (AI đọc toàn bộ từ đầu đến cuối) nhé?')) {
return runAIClassifyImport();
}
return;
}
const rawMarkers = [];
const markerRegex = /(?:^|\n)[ \t>*#\-•]*(?:\*\*)?\s*(?:Câu|Question|Bài)\s*(\d{1,4})\s*(?:\*\*)?\s*(?:[\[:.)\]-]|\s)|[.?!]\s+(?:\*\*)?Câu\s*(\d{1,4})\s*(?:\*\*)?\s*[:.)\]-]/gi;
let m;
while ((m = markerRegex.exec(rawText)) !== null) {
const num = parseInt(m[1] || m[2], 10);
if (num > 0 && num <= 2000) {
rawMarkers.push({ num, pos: m.index });
}
}
const uniqueRawNums = [...new Set(rawMarkers.map(x => x.num))].sort((a, b) => a - b);
const parsedSourceNums = new Set(
codeResult.questions
.map(q => q.sourceNumber || q.number)
.filter(n => typeof n === 'number' && n > 0)
);
const missingNums = uniqueRawNums.filter(n => !parsedSourceNums.has(n));
const missingRawSlices = [];
if (missingNums.length > 0) {
const missingSet = new Set(missingNums);
let curGroupNums = [];
let groupStartPos = -1;
let groupEndPos = -1;
for (let i = 0; i < rawMarkers.length; i++) {
const cur = rawMarkers[i];
const nextPos = (i + 1 < rawMarkers.length) ? rawMarkers[i + 1].pos : rawText.length;
if (missingSet.has(cur.num)) {
if (curGroupNums.length === 0) {
groupStartPos = Math.max(0, cur.pos - 120);
}
curGroupNums.push(cur.num);
groupEndPos = Math.min(rawText.length, nextPos + 80);
if (groupEndPos - groupStartPos > 16000) {
missingRawSlices.push({
nums: [...curGroupNums],
text: rawText.slice(groupStartPos, groupEndPos).trim()
});
curGroupNums = [];
groupStartPos = -1;
groupEndPos = -1;
}
} else if (curGroupNums.length > 0) {
missingRawSlices.push({
nums: [...curGroupNums],
text: rawText.slice(groupStartPos, groupEndPos).trim()
});
curGroupNums = [];
groupStartPos = -1;
groupEndPos = -1;
}
}
if (curGroupNums.length > 0 && groupStartPos >= 0) {
missingRawSlices.push({
nums: [...curGroupNums],
text: rawText.slice(groupStartPos, groupEndPos).trim()
});
}
}
const brokenEntries = [];
codeResult.questions.forEach((q, idx) => {
const reasons = [];
if (!Array.isArray(q.options) || q.options.length !== 4) {
reasons.push(`Thiếu/lỗi lựa chọn (${(q.options || []).length}/4 đáp án)`);
}
if (q.correctIndex === undefined || q.correctIndex < 0 || q.correctIndex >= (q.options || []).length) {
reasons.push('Chưa có đáp án đúng');
}
if (DocumentParser.hasLeak(q.options)) {
reasons.push('Đáp án chứa từ khóa nhiễu/lộ đáp án');
}
if (reasons.length > 0) {
brokenEntries.push({ idx, q, reason: reasons.join('; ') });
}
});
const firstLine = rawText.split('\n').map(l => l.replace(/^[#*\s]+/, '').trim()).find(l => l.length > 3 && l.length < 70);
const defaultDeckName = currentSourceTitle || firstLine || `Đề Hybrid (${codeResult.questions.length} câu)`;
const userDeckName = prompt('Đặt tên cho bộ đề này:', defaultDeckName);
const finalDeckName = (userDeckName && userDeckName.trim()) ? userDeckName.trim() : defaultDeckName;
currentSourceTitle = finalDeckName;
let patchedCount = 0;
let recoveredCount = 0;
const recoveredNums = new Set();
const droppedRecovered = [];
let stopReason = '';
if (brokenEntries.length === 0 && missingRawSlices.length === 0) {
statusEl.textContent = `✅ Toàn bộ ${codeResult.questions.length} câu đều đã chuẩn 100% bằng Code thuần (0 tốn API)!`;
} else {
if (!usingCloudAI() && getGeminiKeyPool().length === 0 && !getGeminiKey()) return;
if (missingRawSlices.length > 0) {
const SLICE_CONCURRENCY = 1;
const existingSigSet = new Set(
codeResult.questions.map(q => (q.question || '').toLowerCase().replace(/\s+/g, ' ').trim())
);
for (let sIdx = 0; sIdx < missingRawSlices.length; sIdx += SLICE_CONCURRENCY) {
const waveSlices = missingRawSlices.slice(sIdx, sIdx + SLICE_CONCURRENCY);
statusEl.textContent = `⚡ Phát hiện thiếu ${missingNums.length} câu. AI (${QM_FAST_PARSE_MODEL}) đang bóc song song cụm ${Math.min(sIdx + SLICE_CONCURRENCY, missingRawSlices.length)}/${missingRawSlices.length}...`;
const sliceResults = await Promise.all(waveSlices.map(async (sliceObj) => {
try {
const items = await callGeminiClassifyChunk(sliceObj.text);
return { ok: true, sliceObj, items };
} catch (err) {
return { ok: false, sliceObj, err: err.message };
}
}));
for (const sr of sliceResults) {
if (!sr.ok) {
if (!stopReason) stopReason = sr.err;
continue;
}
for (const it of sr.items) {
const qText = String(it?.question || '').replace(/\s+/g, ' ').trim();
const opts = Array.isArray(it?.options)
? it.options.map(o => String(o || '').replace(/^[A-Da-d][.):]\s*/, '').replace(/\s+/g, ' ').trim()).filter(Boolean)
: [];
if (!qText || opts.length < 2) continue;
const normQ = qText.toLowerCase();
const preMatch = qText.match(/^(?:Câu|Question|Bài)\s*(\d{1,4})\s*[:.)\]-]/i);
const preNum = preMatch ? parseInt(preMatch[1], 10) : (sr.sliceObj.nums.find(n => !recoveredNums.has(n)) || sr.sliceObj.nums[0]);
if (existingSigSet.has(normQ)) { droppedRecovered.push({ num: preNum, text: qText.slice(0, 120) }); continue; }
existingSigSet.add(normQ);
const ansChar = String(it?.answer || '').trim().toUpperCase().charAt(0);
const ansIdx = 'ABCD'.indexOf(ansChar);
const srcNumMatch = qText.match(/^(?:Câu|Question|Bài)\s*(\d{1,4})\s*[:.)\]-]/i);
const srcNum = srcNumMatch ? parseInt(srcNumMatch[1], 10) : (preNum || codeResult.questions.length + 1);
const cleanQText = qText.replace(/^(?:Câu|Question|Bài)\s*\d{1,4}\s*[:.)\]-]\s*/i, '').trim();
const newQ = {
id: codeResult.questions.length + 1,
number: srcNum,
sourceNumber: srcNum,
chapter: 'AI bổ sung câu rớt',
passage: '',
question: cleanQText || qText,
options: opts.slice(0, 4),
correctIndex: (ansIdx >= 0 && ansIdx < opts.length) ? ansIdx : -1,
explanation: it?.explanation ? String(it.explanation).trim() : '',
aiSolved: true
};
codeResult.questions.push(newQ);
recoveredCount++;
recoveredNums.add(srcNum);
if (newQ.options.length !== 4 || newQ.correctIndex < 0) {
brokenEntries.push({
idx: codeResult.questions.length - 1,
q: newQ,
reason: 'Câu vừa bóc bổ sung cần chuẩn hóa đủ 4 đáp án & chốt đáp án đúng'
});
}
}
}
if (stopReason) break;
if (sIdx + SLICE_CONCURRENCY < missingRawSlices.length) {
await new Promise(r => setTimeout(r, 1000));
}
}
codeResult.questions.sort((a, b) => (a.sourceNumber || a.number || 0) - (b.sourceNumber || b.number || 0));
}
// Gộp nhiều câu lỗi/thiếu vào 1 lượt gọi hơn trước để đỡ tốn request AI (gemini-3.5-flash-lite).
const BATCH = 25;
const WAVE_SIZE = 1;
const batches = [];
for (let i = 0; i < brokenEntries.length; i += BATCH) {
batches.push(brokenEntries.slice(i, i + BATCH));
}
let doneBatches = 0;
for (let w = 0; w < batches.length; w += WAVE_SIZE) {
const waveBatches = batches.slice(w, w + WAVE_SIZE);
statusEl.textContent = `⚡ Bước 2/2: AI (${QM_FAST_PARSE_MODEL}) đang vá song song ${Math.min(w + WAVE_SIZE, batches.length)}/${batches.length} lô (${brokenEntries.length} câu cần xử lý)...`;
const waveRes = await Promise.all(waveBatches.map(async (batch) => {
try {
const data = await fetchGeminiWithAutoRotate({
systemInstruction: {
parts: [{
text: "Bạn là chuyên gia xử lý và giải đề trắc nghiệm. Chỉ sửa/giải đúng các câu được gửi trong danh sách và xuất JSON hợp lệ theo đúng schema."
}]
},
contents: [{ parts: [{ text: buildRepairQuestionsPrompt(batch) }] }],
generationConfig: {
responseMimeType: 'application/json',
temperature: 0,
maxOutputTokens: 8192
}
}, { model: QM_FAST_PARSE_MODEL });
doneBatches++;
statusEl.textContent = `⚡ Bước 2/2: Đã xử lý xong ${doneBatches}/${batches.length} lô (${QM_FAST_PARSE_MODEL})...`;
return { ok: true, batch, data };
} catch (err) {
return { ok: false, batch, err: err.message };
}
}));
for (const r of waveRes) {
if (!r.ok) {
if (!stopReason) stopReason = r.err;
continue;
}
const rawJson = r.data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
const parsedObj = JSON.parse(rawJson.replace(/```json|```/g, '').trim());
const fixedList = Array.isArray(parsedObj.fixed) ? parsedObj.fixed : [];
fixedList.forEach(item => {
const localIdx = (parseInt(item.index, 10) || 0) - 1;
if (localIdx < 0 || localIdx >= r.batch.length) return;
const target = r.batch[localIdx].q;
if (item.question && String(item.question).trim()) {
target.question = String(item.question).trim();
}
if (Array.isArray(item.options) && item.options.length >= 2) {
target.options = item.options.slice(0, 4).map(o => String(o || '').replace(/^[A-Da-d][.):]\s*/, '').trim());
}
const ansChar = String(item.answer || '').trim().toUpperCase().charAt(0);
const ansIdx = 'ABCD'.indexOf(ansChar);
if (ansIdx >= 0 && ansIdx < target.options.length) {
target.correctIndex = ansIdx;
target.aiSolved = true;
}
if (item.explanation && String(item.explanation).trim()) {
target.explanation = String(item.explanation).trim();
}
patchedCount++;
});
}
if (stopReason) break;
if (w + WAVE_SIZE < batches.length) {
await new Promise(r => setTimeout(r, 1000));
}
}
}
const mergedQuestions = codeResult.questions.map((q, i) => ({
...q,
id: i + 1,
number: i + 1
}));
const finalNums = new Set(mergedQuestions.map(q => q.sourceNumber || q.number));
const expectedNums = [...new Set(rawMarkers.map(x => x.num))].sort((a, b) => a - b);
const expectedSet = new Set(expectedNums);
const maxExpected = expectedNums.length ? expectedNums[expectedNums.length - 1] : 0;
const reconcile = [];
const notInText = [];
for (let n = 1; n <= maxExpected; n++) if (!expectedSet.has(n)) notInText.push(n);
if (notInText.length) reconcile.push(`Không thấy "Câu N" trong văn bản cho các số: ${notInText.slice(0, 40).join(', ')}${notInText.length > 40 ? '…' : ''} (có thể đã bị gộp vào câu trước hoặc mất định dạng trong file gốc).`);
for (const n of expectedNums.filter(n => !finalNums.has(n))) {
const d = (codeResult.duplicates || []).find(x => x.sourceNumber === n);
const r = droppedRecovered.find(x => x.num === n);
if (d) reconcile.push(`Câu ${n}: bị lọc vì trùng nội dung với câu ${d.dupOf ?? '?'} — kiểm tra lại nếu hai câu thực ra khác nhau.`);
else if (r) reconcile.push(`Câu ${n}: AI vớt được nhưng trùng nội dung với câu đã có nên bị bỏ — kiểm tra lại.`);
else reconcile.push(`Câu ${n}: có trong văn bản nhưng không tách được, hãy kiểm tra định dạng câu này trong file gốc.`);
}
const finalResult = {
theorySections: codeResult.theorySections || [],
questions: mergedQuestions,
matchedCount: mergedQuestions.filter(q => q.correctIndex >= 0).length,
duplicateRemoved: codeResult.duplicateRemoved || 0,
warnings: [...(stopReason ? [`AI dừng giữa chừng: ${stopReason}`] : []), ...reconcile.map(x => '🔎 ' + x)],
report: DocumentParser.validateQuestions(mergedQuestions)
};
if (brokenEntries.length > 0) {
document.getElementById('raw-input').value = questionsToStandardText(mergedQuestions);
}
const summaryMsg = (brokenEntries.length === 0 && missingRawSlices.length === 0)
? `✅ Code thuần tách xong ${mergedQuestions.length} câu chuẩn (0 câu lỗi, không tốn API)!`
: (stopReason
? `⚠️ Tách được ${mergedQuestions.length} câu (AI vớt thêm ${recoveredCount} câu rớt, vá ${patchedCount}/${brokenEntries.length} câu lỗi) trước khi dừng (${stopReason}).`
: `✅ Hybrid hoàn tất (${mergedQuestions.length} câu): AI đã vớt thêm ${recoveredCount} câu bị rớt & vá xong ${patchedCount}/${brokenEntries.length} câu lỗi/thiếu đáp án!`);
applyParsedDataToUI(finalResult, summaryMsg);
const subjectName = getActiveSubjectName();
const dateStr = getFormattedDateVN();
saveArchiveBundle({
id: 'deck_' + Date.now(),
type: 'deck',
subjectName,
deckName: finalDeckName,
dateStr,
label: buildBundleLabel(subjectName, finalDeckName, dateStr),
signature: computeQuestionsSignature(mergedQuestions),
total: mergedQuestions.length,
questions: mergedQuestions
});
if (AuthService.currentUser) {
AuthService.syncCurrentSubjectState(finalResult, null);
}
showAiQuizSetupModal(mergedQuestions.length);
}
function clearAll() {
document.getElementById('raw-input').value = '';
document.getElementById('parse-summary').classList.add('hidden');
document.getElementById('file-status').classList.add('hidden');
}
function loadSampleData() {
const sample = `Chương 1: Khung năng lực số & Môi trường máy tính
Câu 1: Theo Thông tư 02/2025/TT-BGDĐT, Khung năng lực số cho người học gồm bao nhiêu miền năng lực?
A. 4 miền
B. 5 miền
C. 6 miền
D. 8 miền
=> Đáp án đúng: C | Giải thích: Khung năng lực số gồm 6 miền: Tìm - Kết - Tạo - Giữ - Gỡ - AI.
Câu 2: Đơn vị đo dữ liệu nào là nhỏ nhất trong máy tính?
A. Byte
B. Bit
C. Kilobyte
D. Megabyte
=> Đáp án đúng: B | Giải thích: Bit là đơn vị lưu trữ dữ liệu nhỏ nhất, nhận giá trị 0 hoặc 1.`;
document.getElementById('raw-input').value = sample;
runSmartParser('Đề mẫu Năng lực số');
}
function renderTheory() {
const html = parsedData.theorySections.map(sec => `
<div class="theory-topic">
<h3>${escapeHtml(sec.title)}</h3>
<p>${escapeHtml(sec.content.join('\n'))}</p>
</div>
`).join('');
document.getElementById('theory-content').innerHTML = html || '<p>Không có dữ liệu lý thuyết.</p>';
document.getElementById('drawer-theory-body').innerHTML = html || '<p>Không có dữ liệu lý thuyết.</p>';
}
function toggleTheoryDrawer() {
if (examState.isInProgress && examState.mode === 'exam') {
alert('🚫 Không thể mở Lý thuyết khi đang ở chế độ Thi thật!');
return;
}
document.getElementById('theory-drawer').classList.toggle('hidden');
}
function startExam(customSubset = null, overrides = null) {
let selected = customSubset ? [...customSubset] : [...parsedData.questions];
if (!customSubset) {
const fromVal = parseInt(document.getElementById('cfg-from').value, 10) || 1;
const toVal = parseInt(document.getElementById('cfg-to').value, 10) || selected.length;
selected = selected.filter(q => q.number >= fromVal && q.number <= toVal);
}
if (selected.length === 0) {
alert('Phạm vi câu hỏi không hợp lệ! Hãy kiểm tra lại ô "Từ câu ... đến ...".');
return;
}
selected = JSON.parse(JSON.stringify(selected));
const beforeAnsFilter = selected.length;
selected = selected.filter(q => q.correctIndex >= 0);
const leakQs = selected.filter(q => DocumentParser.hasLeak(q.options));
if (leakQs.length) {
const isAdminUser = !!(AuthService.currentUser && AuthService.currentUser.role === 'admin');
const msg = `⛔ ${leakQs.length} câu có đáp án lộ đáp án đúng (chứa chữ "chính xác", "nhiễu"…).`;
if (!isAdminUser) {
alert(msg + '\nBộ đề này chưa thể thi. Hãy báo Admin thay nội dung đáp án.');
return;
}
if (!confirm(msg + '\nAdmin vẫn muốn thi bộ đề này?')) return;
}
const skippedNoAnswer = beforeAnsFilter - selected.length;
if (selected.length === 0) {
alert('Các câu trong phạm vi này đều chưa có đáp án đúng nên không chấm điểm được. Hãy dùng chức năng AI giải đáp án thiếu hoặc bổ sung đáp án vào tài liệu.');
return;
}
if (typeof DocumentParser !== 'undefined' && typeof DocumentParser.deduplicateQuestions === 'function') {
const dedupExam = DocumentParser.deduplicateQuestions(selected);
if (dedupExam && Array.isArray(dedupExam.uniqueQuestions) && dedupExam.uniqueQuestions.length > 0) {
selected = dedupExam.uniqueQuestions;
}
}
if (skippedNoAnswer > 0) {
alert(`ℹ️ Đã bỏ qua ${skippedNoAnswer} câu chưa có đáp án đúng (không chấm điểm được).`);
}
const targetCount = overrides ? Math.max(0, parseInt(overrides.count, 10) || 0) : (customSubset ? 0 : (parseInt(document.getElementById('cfg-count').value, 10) || 0));
const shouldShuffleQ = overrides ? overrides.shuffleQ !== false : document.getElementById('cfg-shuffle-q').checked;
const fisherYatesShuffle = (arr) => {
for (let i = arr.length - 1; i > 0; i--) {
const j = Math.floor(Math.random() * (i + 1));
[arr[i], arr[j]] = [arr[j], arr[i]];
}
return arr;
};
let examPickedIds = [];
let examCycleSeen = [];
if (targetCount > 0 && targetCount < selected.length) {
const pickBalanced = (list, n) => {
const groups = {};
list.forEach(q => {
const baseChapter = (q.chapter || 'Tổng hợp').split('•')[0].trim();
if (!groups[baseChapter]) groups[baseChapter] = [];
groups[baseChapter].push(q);
});
const chapterKeys = Object.keys(groups);
if (shouldShuffleQ) chapterKeys.forEach(k => fisherYatesShuffle(groups[k]));
const out = [];
let pointer = 0;
while (out.length < n) {
let addedInRound = false;
for (const key of chapterKeys) {
if (pointer < groups[key].length && out.length < n) {
out.push(groups[key][pointer]);
addedInRound = true;
}
}
if (!addedInRound) break;
pointer++;
}
return out;
};
// Lịch sử làm bài của người này trong bài giao: các câu đã gặp trong "vòng" hiện tại
// và các câu của lượt vừa làm. Lượt mới ưu tiên câu chưa gặp, hết vòng thì mở vòng mới.
const seenSet = new Set(overrides && Array.isArray(overrides.seenIds) ? overrides.seenIds : []);
const lastSet = new Set(overrides && Array.isArray(overrides.lastIds) ? overrides.lastIds : []);
const unseenQs = selected.filter(q => !seenSet.has(q.__id));
const seenQs = selected.filter(q => seenSet.has(q.__id));
let picked;
if (unseenQs.length >= targetCount) {
picked = pickBalanced(unseenQs, targetCount);
examCycleSeen = [...seenSet, ...picked.map(q => q.__id)];
} else {
const need = targetCount - unseenQs.length;
let fill = pickBalanced(seenQs.filter(q => !lastSet.has(q.__id)), need);
if (fill.length < need) fill = fill.concat(pickBalanced(seenQs.filter(q => lastSet.has(q.__id)), need - fill.length));
picked = unseenQs.concat(fill);
examCycleSeen = picked.map(q => q.__id);
}
examPickedIds = picked.map(q => q.__id);
selected = shouldShuffleQ ? fisherYatesShuffle(picked) : picked;
} else {
examPickedIds = selected.map(q => q.__id);
examCycleSeen = [...examPickedIds];
if (shouldShuffleQ) fisherYatesShuffle(selected);
}
if (overrides ? overrides.shuffleOpt !== false : document.getElementById('cfg-shuffle-opt').checked) {
selected.forEach(q => {
if (q.correctIndex >= 0 && q.options[q.correctIndex]) {
const correctText = q.options[q.correctIndex];
fisherYatesShuffle(q.options);
q.correctIndex = q.options.indexOf(correctText);
}
});
}
if (!customSubset) autoSaveSettings();
const subjectName = getActiveSubjectName();
const dateStr = getFormattedDateVN();
const deckTag = (overrides && overrides.title) ? overrides.title : (customSubset ? `${currentSourceTitle} (Ôn câu sai)` : currentSourceTitle);
examState = {
questions: selected,
userAnswers: {},
flagged: {},
mode: overrides ? (overrides.mode || 'exam') : document.getElementById('cfg-mode').value,
currentPage: 1,
pageSize: 15,
timerInterval: null,
secondsLeft: (overrides ? (parseInt(overrides.time, 10) || 0) : (parseInt(document.getElementById('cfg-time').value, 10) || 0)) * 60,
isSubmitted: false,
isInProgress: true,
bundleTitle: buildBundleLabel(subjectName, deckTag, dateStr),
assignmentId: overrides ? (overrides.assignmentId || null) : null,
startedAt: Date.now(),
pickedIds: examPickedIds.filter(id => id !== undefined),
cycleSeenIds: examCycleSeen.filter(id => id !== undefined),
sourceTitle: (overrides && overrides.title) ? overrides.title : ''
};
document.getElementById('exam-total-count').textContent = selected.length;
document.getElementById('answered-count').textContent = '0';
const fabTot = document.getElementById('fab-total-count');
const fabAns = document.getElementById('fab-answered-count');
if (fabTot) fabTot.textContent = selected.length;
if (fabAns) fabAns.textContent = '0';
startTimer();
renderExamPage();
renderPalette();
switchView('exam', true);
setExamLockState(true);
}
function startTimer() {
clearInterval(examState.timerInterval);
const timerEl = document.getElementById('timer-display');
if (examState.secondsLeft <= 0) {
timerEl.textContent = '⏱️ Không giới hạn';
return;
}
const updateDisplay = () => {
const m = Math.floor(examState.secondsLeft / 60);
const s = examState.secondsLeft % 60;
timerEl.textContent = `⏱️ ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};
updateDisplay();
const endAt = Date.now() + examState.secondsLeft * 1000;
examState.timerInterval = setInterval(() => {
examState.secondsLeft = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
updateDisplay();
if (examState.secondsLeft <= 0) {
clearInterval(examState.timerInterval);
alert('⏰ Đã hết giờ làm bài! Hệ thống sẽ tự động nộp bài.');
submitExam(true);
}
}, 1000);
}
function renderExamPage() {
const container = document.getElementById('questions-container');
const start = (examState.currentPage - 1) * examState.pageSize;
const end = Math.min(start + examState.pageSize, examState.questions.length);
const totalPages = Math.ceil(examState.questions.length / examState.pageSize);
let html = '';
for (let idx = start; idx < end; idx++) {
const q = examState.questions[idx];
const userChoice = examState.userAnswers[idx];
const isPracticeRevealed = examState.mode === 'practice' && userChoice !== undefined;
if (q.passage) {
html += `<div class="passage-box"><strong>📖 Đoạn văn đọc hiểu:</strong>${escapeHtml(q.passage)}</div>`;
}
html += `
<div class="card q-card" id="q-card-${idx}">
${q.chapter && q.chapter !== 'Tổng hợp' ? `<div class="q-chapter-tag">📂 ${escapeHtml(q.chapter)}</div>` : ''}
<div class="q-header">
<div class="q-title">
<span class="q-num">Câu ${idx + 1}:</span>${escapeHtml(q.question)}
</div>
<button type="button" class="flag-btn ${examState.flagged[idx] ? 'active' : ''}" onclick="toggleFlag(${idx})">
🚩 ${examState.flagged[idx] ? 'Đã đánh dấu' : 'Xem lại'}
</button>
</div>
<div class="options-list">
${q.options.map((opt, optIdx) => {
const letter = String.fromCharCode(65 + optIdx);
let cls = 'option-item';
if (userChoice === optIdx) cls += ' selected';
if (isPracticeRevealed) {
if (optIdx === q.correctIndex) cls += ' correct';
else if (optIdx === userChoice) cls += ' wrong';
}
return `
<div class="${cls}" onclick="selectOption(${idx}, ${optIdx})">
<strong>${letter}.</strong> <span>${escapeHtml(opt)}</span>
</div>
`;
}).join('')}
</div>
${isPracticeRevealed && q.explanation ? `<div class="explanation-box">💡 <strong>Gợi ý:</strong> ${escapeHtml(q.explanation)}</div>` : ''}
</div>
`;
}
container.innerHTML = html;
applyMathRender(container);
document.getElementById('page-indicator').textContent = `Trang ${examState.currentPage} / ${totalPages}`;
document.getElementById('btn-prev-page').disabled = examState.currentPage === 1;
document.getElementById('btn-next-page').disabled = examState.currentPage === totalPages;
}
function selectOption(qIdx, optIdx) {
if (examState.isSubmitted) return;
if (examState.mode === 'practice' && examState.userAnswers[qIdx] !== undefined) return;
examState.userAnswers[qIdx] = optIdx;
const ansLen = Object.keys(examState.userAnswers).length;
document.getElementById('answered-count').textContent = ansLen;
const fabAns = document.getElementById('fab-answered-count');
if (fabAns) fabAns.textContent = ansLen;
renderExamPage();
renderPalette();
}
function toggleFlag(qIdx) {
examState.flagged[qIdx] = !examState.flagged[qIdx];
renderExamPage();
renderPalette();
}
function renderPalette() {
const palette = document.getElementById('question-palette');
palette.innerHTML = examState.questions.map((q, idx) => {
let cls = 'pal-btn';
if (examState.userAnswers[idx] !== undefined) cls += ' answered';
if (examState.flagged[idx]) cls += ' flagged';
return `<button type="button" class="${cls}" onclick="jumpToQuestion(${idx})">${idx + 1}</button>`;
}).join('');
}
function toggleMobilePalette(open) {
const sidebar = document.getElementById('exam-sidebar-drawer');
const backdrop = document.getElementById('mobile-palette-backdrop');
if (!sidebar || !backdrop) return;
sidebar.classList.toggle('mobile-open', open);
backdrop.classList.toggle('hidden', !open);
}
function jumpToQuestion(qIdx) {
toggleMobilePalette(false);
const targetPage = Math.floor(qIdx / examState.pageSize) + 1;
if (targetPage !== examState.currentPage) {
examState.currentPage = targetPage;
renderExamPage();
}
setTimeout(() => {
const el = document.getElementById(`q-card-${qIdx}`);
if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}, 50);
}
function changePage(delta) {
const totalPages = Math.ceil(examState.questions.length / examState.pageSize);
const next = examState.currentPage + delta;
if (next >= 1 && next <= totalPages) {
examState.currentPage = next;
renderExamPage();
window.scrollTo({ top: 0, behavior: 'smooth' });
}
}
function submitExam(force = false) {
if (examState.isSubmitted) return;
const answered = Object.keys(examState.userAnswers).length;
const total = examState.questions.length;
if (!force && answered < total) {
const ok = confirm(`Bạn mới làm ${answered}/${total} câu. Bạn có chắc chắn muốn nộp bài ngay không?`);
if (!ok) return;
}
clearInterval(examState.timerInterval);
examState.isSubmitted = true;
setExamLockState(false);
let correct = 0;
let wrong = 0;
let skipped = 0;
examState.questions.forEach((q, idx) => {
const ans = examState.userAnswers[idx];
if (ans === undefined) skipped++;
else if (ans === q.correctIndex) correct++;
else wrong++;
});
const score10 = ((correct / total) * 10).toFixed(2);
const subjectName = getActiveSubjectName();
const dateStr = getFormattedDateVN();
const bundleLabel = examState.bundleTitle || buildBundleLabel(subjectName, currentSourceTitle, dateStr);
document.getElementById('result-bundle-title').textContent = `Kết quả: ${bundleLabel}`;
document.getElementById('final-score').textContent = score10;
document.getElementById('res-correct').textContent = correct;
document.getElementById('res-wrong').textContent = wrong;
document.getElementById('res-skipped').textContent = skipped;
saveArchiveBundle({
id: 'exam_' + Date.now(),
type: 'exam',
subjectName,
deckName: examState.sourceTitle || currentSourceTitle,
dateStr,
label: bundleLabel,
score: score10,
correct,
wrong,
skipped,
total,
questions: JSON.parse(JSON.stringify(examState.questions)),
userAnswers: { ...examState.userAnswers }
});
AuthService.saveExamHistory({
score: score10,
correct,
wrong,
skipped,
total,
bundleLabel
});
if (examState.assignmentId) {
const endedAt = Date.now();
const startedAt = examState.startedAt || endedAt;
AuthService.submitAssignmentResult(examState.assignmentId, {
score: score10, correct, wrong, skipped, total,
startedAt, endedAt,
durationSec: Math.max(0, Math.round((endedAt - startedAt) / 1000)),
pickedIds: examState.pickedIds || [],
seenIds: examState.cycleSeenIds || []
}).then(ok => {
if (ok) {
const t = document.getElementById('result-bundle-title');
if (t) t.textContent += ' • 📌 Đã ghi nhận bài giao';
}
});
}
document.getElementById('nav-result').disabled = false;
renderReviewList('all');
switchView('result', true);
}
function filterReview(type, btn) {
document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
btn.classList.add('active');
renderReviewList(type);
}
function renderReviewList(filterType) {
const container = document.getElementById('review-container');
let html = '';
examState.questions.forEach((q, idx) => {
const userChoice = examState.userAnswers[idx];
const isCorrect = userChoice === q.correctIndex;
const isSkipped = userChoice === undefined;
if (filterType === 'wrong' && (isCorrect || isSkipped)) return;
if (filterType === 'skipped' && !isSkipped) return;
if (filterType === 'correct' && !isCorrect) return;
const statusBadge = isSkipped
? '<span class="badge badge-warning">⚪ Bỏ qua</span>'
: isCorrect
? '<span class="badge badge-success">✅ Chính xác</span>'
: '<span class="badge badge-danger">❌ Làm sai</span>';
html += `
<div class="card">
${q.chapter && q.chapter !== 'Tổng hợp' ? `<div class="q-chapter-tag">📂 ${escapeHtml(q.chapter)}</div>` : ''}
<div class="q-header">
<div class="q-title"><span class="q-num">Câu ${idx + 1}:</span>${escapeHtml(q.question)}</div>
${statusBadge}
</div>
<div class="options-list">
${q.options.map((opt, optIdx) => {
const letter = String.fromCharCode(65 + optIdx);
let cls = 'option-item';
if (optIdx === q.correctIndex) cls += ' correct';
else if (optIdx === userChoice) cls += ' wrong';
return `<div class="${cls}"><strong>${letter}.</strong> <span>${escapeHtml(opt)}</span></div>`;
}).join('')}
</div>
<div class="explanation-box" id="exp-box-${idx}">
${q.explanation
? `💡 <strong>Giải thích:</strong> ${escapeHtml(q.explanation)}`
: `💡 <strong>Đáp án đúng:</strong> ${q.correctIndex >= 0 ? String.fromCharCode(65 + q.correctIndex) : 'Chưa xác định'}. `}
<div style="margin-top:8px;">
<button type="button" class="btn btn-sm btn-outline" onclick="explainWithAI(${idx})">✨ Nhờ AI giải thích sâu hơn câu này</button>
</div>
</div>
</div>
`;
});
container.innerHTML = html || '<div class="card"><p>Không có câu hỏi nào trong mục lọc này.</p></div>';
applyMathRender(container);
}
function retryWrongQuestions() {
const wrongList = examState.questions.filter((q, idx) => examState.userAnswers[idx] !== q.correctIndex);
if (wrongList.length === 0) {
alert('Chúc mừng! Bạn không làm sai câu nào.');
return;
}
startExam(wrongList);
}
function renderAiRichText(rawText) {
if (!rawText) return '';
// Bảo vệ các khối công thức LaTeX ($$...$$ và $...$) trước khi xử lý Markdown/HTML
const mathBlocks = [];
let text = String(rawText).replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => {
const idx = mathBlocks.push({ display: true, expr }) - 1;
return `@@MATH_${idx}@@`;
});
text = text.replace(/\$([^$\n]+?)\$/g, (_, expr) => {
const idx = mathBlocks.push({ display: false, expr }) - 1;
return `@@MATH_${idx}@@`;
});
text = escapeHtml(text);
const lines = text.split(/\r?\n/);
const out = [];
let inList = false;
const formatInline = (s) => s
.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
.replace(/`([^`]+?)`/g, '<code>$1</code>');
for (let line of lines) {
const trimmed = line.trim();
if (!trimmed || /^---+$/.test(trimmed)) {
if (inList) { out.push('</ul>'); inList = false; }
continue;
}
const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
if (headingMatch) {
if (inList) { out.push('</ul>'); inList = false; }
out.push(`<h4>${formatInline(headingMatch[1])}</h4>`);
continue;
}
const listMatch = trimmed.match(/^[*-]\s+(.+)$/);
if (listMatch) {
if (!inList) { out.push('<ul>'); inList = true; }
out.push(`<li>${formatInline(listMatch[1])}</li>`);
continue;
}
if (inList) { out.push('</ul>'); inList = false; }
out.push(`<p>${formatInline(trimmed)}</p>`);
}
if (inList) out.push('</ul>');
let html = out.join('');
html = html.replace(/@@MATH_(\d+)@@/g, (_, idxStr) => {
const item = mathBlocks[Number(idxStr)];
if (!item) return '';
const safeExpr = escapeHtml(item.expr);
return item.display ? `$$${safeExpr}$$` : `$${safeExpr}$`;
});
return html;
}
function applyMathRender(containerEl) {
if (!containerEl) return;
if (typeof renderMathInElement === 'function') {
try {
renderMathInElement(containerEl, {
delimiters: [
{ left: '$$', right: '$$', display: true },
{ left: '$', right: '$', display: false },
{ left: '\\(', right: '\\)', display: false },
{ left: '\\[', right: '\\]', display: true }
],
throwOnError: false
});
} catch (e) {
console.warn('KaTeX render warning:', e);
}
}
}
async function explainWithAI(qIdx) {
const q = examState.questions[qIdx];
const userChoice = examState.userAnswers[qIdx];
const userLetter = userChoice !== undefined ? `${String.fromCharCode(65 + userChoice)}. ${q.options[userChoice]}` : 'Chưa chọn';
const correctLetter = q.correctIndex >= 0 ? `${String.fromCharCode(65 + q.correctIndex)}. ${q.options[q.correctIndex]}` : 'Chưa rõ';
if (!usingCloudAI() && getGeminiKeyPool().length === 0 && !getGeminiKey()) return;
const box = document.getElementById(`exp-box-${qIdx}`);
box.innerHTML = '⏳ <em>Gia sư AI đang phân tích câu hỏi và lỗi sai...</em>';
const promptText = `Giải thích chính xác, rõ ràng bằng tiếng Việt cho câu hỏi trắc nghiệm sau.
Yêu cầu trình bày:
- Chia 4 mục ngắn gọn:
1) **Phân tích đề & Định hướng** (công thức, định lý hoặc kiến thức cốt lõi áp dụng)
2) **Các bước giải chi tiết** (biến đổi logic từng dòng, giải thích rõ vì sao suy ra bước đó)
3) **Thử lại & Đối chiếu kết quả** (thay ngược giá trị hoặc kiểm tra điều kiện để xác nhận kết quả chính xác)
4) **Nhận xét lựa chọn** (chỉ rõ vì sao đáp án đúng thỏa mãn và vì sao lựa chọn của người học sai nếu chọn nhầm)
- Không dùng đường kẻ ngang ---.
- Công thức toán học viết bằng LaTeX chuẩn đặt trong $...$ (công thức dòng riêng đặt trong $$...$$).
Câu hỏi: ${q.question}
Các lựa chọn: ${q.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join(' | ')}
Người học đã chọn: ${userLetter}
Đáp án đúng: ${correctLetter}`;
try {
const data = await fetchGeminiWithAutoRotate({
systemInstruction: {
parts: [{
text: "Bạn là một bậc thầy toán học và gia sư khoa học tận tâm. Khi giải bất kỳ bài toán hay câu hỏi nào, bạn bắt buộc phải trình bày mạch lạc theo cấu trúc: 1. Phân tích bài và định hướng; 2. Các bước giải chi tiết từng dòng (logic, giải thích vì sao lại suy ra bước đó); 3. Thử lại kết quả (thay số kiểm tra hoặc đối chiếu điều kiện); 4. Nhận xét lựa chọn. Tuyệt đối không được tính nhẩm sai hoặc bịa ra các định lý không có thực. Mọi công thức toán học bắt buộc viết bằng LaTeX chuẩn đặt trong $...$ hoặc $$...$$."
}]
},
contents: [{ parts: [{ text: promptText }] }],
generationConfig: { temperature: 0.2 }
}, {
model: QM_DEEP_EXPLAIN_MODEL,
stream: true,
onChunk: (partial) => {
box.innerHTML = `✨ <strong>Gia sư AI (${QM_DEEP_EXPLAIN_MODEL}) đang giải thích:</strong><div class="ai-reply-body">${renderAiRichText(partial)}</div>`;
}
});
const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;
if (!reply) {
const why = data?.promptFeedback ? JSON.stringify(data.promptFeedback) : 'không rõ lý do';
box.innerHTML = `❌ AI không trả lời được (${escapeHtml(why)}).`;
return;
}
box.innerHTML = `✨ <strong>Gia sư AI giải thích:</strong><div class="ai-reply-body">${renderAiRichText(reply)}</div>`;
applyMathRender(box);
} catch (err) {
box.innerHTML = `❌ ${escapeHtml(err.message)}`;
}
}
let isRegisterMode = false;
function openAuthModal() {
if (examState.isInProgress) {
alert('🚫 Không thể mở cửa sổ đăng nhập khi đang trong phòng thi!');
return;
}
toggleForgotMode(null, false);
document.getElementById('auth-modal').classList.remove('hidden');
}
function closeAuthModal() {
document.getElementById('auth-modal').classList.add('hidden');
}
function toggleAuthMode(e) {
e.preventDefault();
isRegisterMode = !isRegisterMode;
document.getElementById('auth-modal-title').textContent = isRegisterMode ? 'Đăng ký tài khoản mới' : 'Đăng nhập tài khoản';
document.getElementById('auth-name-group').style.display = isRegisterMode ? 'block' : 'none';
document.getElementById('auth-toggle-link').textContent = isRegisterMode ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký ngay';
}
function toggleForgotMode(e, isForgot) {
if (e) e.preventDefault();
document.getElementById('auth-standard-box').classList.toggle('hidden', isForgot);
document.getElementById('auth-forgot-box').classList.toggle('hidden', !isForgot);
document.getElementById('auth-modal-title').textContent = isForgot
? 'Khôi phục mật khẩu'
: (isRegisterMode ? 'Đăng ký tài khoản mới' : 'Đăng nhập tài khoản');
if (isForgot) {
const typedEmail = document.getElementById('auth-email').value.trim();
if (typedEmail) document.getElementById('forgot-email').value = typedEmail;
}
}
function submitAuthForm() {
const email = document.getElementById('auth-email').value.trim();
const pass = document.getElementById('auth-password').value;
const name = document.getElementById('auth-name').value.trim();
AuthService.handleEmailAuth(isRegisterMode, email, pass, name);
}
function submitResetPassword() {
const email = document.getElementById('forgot-email').value.trim();
const otp = document.getElementById('forgot-otp').value.trim();
const newPass = document.getElementById('forgot-new-password').value;
AuthService.resetPasswordWithOTP(email, otp, newPass);
}
function toggleMobileMenu(forceState) {
const nav = document.getElementById('main-nav-links');
const btn = document.getElementById('mobile-menu-btn');
if (!nav) return;
const isOpen = typeof forceState === 'boolean' ? forceState : !nav.classList.contains('open');
nav.classList.toggle('open', isOpen);
if (btn) btn.textContent = isOpen ? '✕' : '☰';
}
function switchView(viewName, bypassLock = false) {
toggleMobileMenu(false);
if (!bypassLock && examState.isInProgress && viewName !== 'exam') {
alert('🚫 Bạn đang trong giờ làm bài! Vui lòng bấm "Nộp Bài" hoặc "Thoát / Hủy thi" trước khi chuyển sang mục khác.');
return;
}
document.querySelectorAll('.view-section').forEach(sec => sec.classList.remove('active'));
document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
document.getElementById(`view-${viewName}`).classList.add('active');
const navBtn = document.getElementById(`nav-${viewName}`);
if (navBtn) navBtn.classList.add('active');
if (typeof AuthService !== 'undefined' && AuthService.currentUser) {
if (viewName === 'assigned') AuthService.refreshAssignedView();
if (viewName === 'admin') { AuthService.refreshAssignmentsAdmin(); if (typeof AuthService.refreshDebugLogsUI === 'function') AuthService.refreshDebugLogsUI(); if (typeof AuthService.loadBugReportsAdmin === 'function') AuthService.loadBugReportsAdmin(); }
}
}
function escapeHtml(str) {
if (str === null || str === undefined || str === '') return '';
return String(str)
.replace(/&/g, '&amp;')
.replace(/</g, '&lt;')
.replace(/>/g, '&gt;')
.replace(/"/g, '&quot;')
.replace(/'/g, '&#39;');
}

function openBugReportModal() {
  const modal = document.getElementById('bug-report-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  const titleEl = document.getElementById('bug-report-title');
  if (titleEl) setTimeout(() => titleEl.focus(), 50);
}
function closeBugReportModal() {
  const modal = document.getElementById('bug-report-modal');
  if (modal) modal.classList.add('hidden');
}