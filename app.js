let parsedData = {
theorySections: [],
questions: [],
matchedCount: 0,
duplicateRemoved: 0
};
let currentSourceTitle = 'Bộ đề tổng hợp';
let currentArchiveFilter = 'all';
let examState = {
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
// Khóa lưu trữ theo từng tài khoản. Dữ liệu cũ (không có uid) được chép một lần cho tài khoản đầu tiên đăng nhập, bản gốc vẫn giữ lại.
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
// Dữ liệu đọc lỗi: không ghi đè lên nó để tránh mất dữ liệu cũ
archiveReadFailed = true;
console.error('Không đọc được kho bộ đề:', e);
return [];
}
const deduped = deduplicateDeckBundles(rawList);
if (deduped.length !== rawList.length) {
// Lỗi khi ghi lại chỉ bỏ qua việc dọn trùng, KHÔNG được làm mất danh sách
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
const result = await mammoth.extractRawText({ arrayBuffer });
text = result.value;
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
    alert('🔑 Gemini API Key do Admin quản lý trên Cloud (tab Quản trị). Bạn không cần nhập key.');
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

async function fetchGeminiWithAutoRotate(payloadObj) {
  if (usingCloudAI()) return AuthService.callGeminiCloud(payloadObj);
  let pool = getGeminiKeyPool();
  if (pool.length === 0) {
    const k = getGeminiKey();
    if (!k) throw new Error('Chưa nhập Gemini API Key.');
    pool = [k];
  }
  const model = encodeURIComponent(getGeminiModel());
  let lastErr = null;

  for (let i = 0; i < pool.length; i++) {
    const apiKey = pool[i];
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadObj)
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      // Đưa key hoạt động tốt lên đầu danh sách bộ nhớ phiên để các câu sau gọi thẳng key này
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
      continue; // Thử key tiếp theo trong api_keys.js
    }
    if (res.status === 429) {
      lastErr = new Error(`Key #${i + 1} đã hết quota/token (429): ${msg}`);
      continue; // Tự động chuyển sang key tiếp theo trong api_keys.js
    }
    if (res.status === 404) {
      throw new Error(`Không tìm thấy model ${getGeminiModel()}: ${msg}`);
    }
    throw new Error(`API lỗi (${res.status}): ${msg}`);
  }
  throw lastErr || new Error('Tất cả API Key đều đã hết hạn mức hoặc không hợp lệ.');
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
  });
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
  const BATCH = 10;
  let solved = 0;
  let stopReason = '';

  for (let i = 0; i < missing.length; i += BATCH) {
    const batch = missing.slice(i, i + BATCH);
    statusEl.textContent = `🤖 AI đang giải câu ${Math.min(i + BATCH, missing.length)}/${missing.length} câu thiếu đáp án...`;
    let text;
    try {
      text = await callGeminiJSON(apiKey, buildAnswerPrompt(batch));
    } catch (err) {
      stopReason = err.message;
      break;
    }
    let map = {};
    try {
      map = parseAnswerJSON(text);
    } catch (err) {
      console.warn('AI trả về sai định dạng, bỏ qua lô này:', text);
      continue;
    }
    batch.forEach((q, k) => {
      const idx = map[k + 1];
      if (idx !== undefined && idx < q.options.length) {
        q.correctIndex = idx;
        q.aiSolved = true;
        solved++;
      }
    });
    if (i + BATCH < missing.length) await new Promise(r => setTimeout(r, 1000));
  }

  parsedData.matchedCount = parsedData.questions.filter(q => q.correctIndex !== -1).length;
  const msg = stopReason
    ? `❌ Dừng giữa chừng: ${stopReason}. Đã giải được ${solved}/${missing.length} câu.`
    : `🤖 AI đã giải ${solved}/${missing.length} câu thiếu đáp án. Đáp án do AI giải chỉ để tham khảo, nên kiểm tra lại trước khi tin.`;
  applyParsedDataToUI(parsedData, msg);
  if (AuthService.currentUser) AuthService.syncCurrentSubjectState(parsedData, null);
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
async function startExam(customSubset = null, overrides = null) {
let selected = customSubset ? [...customSubset] : [...parsedData.questions];
if (!customSubset && !(overrides && overrides.assignmentId)) {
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
if (!(overrides && overrides.assignmentId)) selected = selected.filter(q => q.correctIndex >= 0);
const skippedNoAnswer = beforeAnsFilter - selected.length;
if (selected.length === 0) {
alert('Các câu trong phạm vi này đều chưa có đáp án đúng nên không chấm điểm được. Hãy dùng chức năng AI giải đáp án thiếu hoặc bổ sung đáp án vào tài liệu.');
return;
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
if (targetCount > 0 && targetCount < selected.length) {
const groups = {};
selected.forEach(q => {
const baseChapter = (q.chapter || 'Tổng hợp').split('•')[0].trim();
if (!groups[baseChapter]) groups[baseChapter] = [];
groups[baseChapter].push(q);
});
const chapterKeys = Object.keys(groups);
if (shouldShuffleQ) {
chapterKeys.forEach(k => fisherYatesShuffle(groups[k]));
}
const balanced = [];
let pointer = 0;
while (balanced.length < targetCount) {
let addedInRound = false;
for (const key of chapterKeys) {
if (pointer < groups[key].length && balanced.length < targetCount) {
balanced.push(groups[key][pointer]);
addedInRound = true;
}
}
if (!addedInRound) break;
pointer++;
}
selected = shouldShuffleQ ? fisherYatesShuffle(balanced) : balanced;
} else if (shouldShuffleQ) {
fisherYatesShuffle(selected);
}
if (overrides ? overrides.shuffleOpt !== false : document.getElementById('cfg-shuffle-opt').checked) {
selected.forEach(q => {
if (q.correctIndex < 0) {
fisherYatesShuffle(q.options);
} else if (q.options[q.correctIndex]) {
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
let attemptId = null;
if (overrides && overrides.assignmentId) {
  attemptId = await AuthService.beginAssignmentAttempt(overrides.assignmentId, selected.map(q => q.qid));
  if (!attemptId) return;
}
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
attemptId: attemptId,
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
if (examState.assignmentId && examState.mode === 'practice') revealAssignmentAnswer(qIdx);
}
async function revealAssignmentAnswer(qIdx) {
  const q = examState.questions[qIdx];
  const choice = examState.userAnswers[qIdx];
  if (q.qid === undefined || choice === undefined) return;
  const res = await AuthService.checkAssignmentAnswer(examState.assignmentId, examState.attemptId, q.qid, q.options[choice]);
  if (!res) return;
  const idx = q.options.indexOf(res.correctText);
  if (idx >= 0) q.correctIndex = idx;
  if (res.explanation) q.explanation = res.explanation;
  renderExamPage();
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
async function submitExam(force = false) {
if (examState.isSubmitted) return;
const answered = Object.keys(examState.userAnswers).length;
const total = examState.questions.length;
if (!force && answered < total) {
const ok = confirm(`Bạn mới làm ${answered}/${total} câu. Bạn có chắc chắn muốn nộp bài ngay không?`);
if (!ok) return;
}
examState.isSubmitted = true; // chặn nộp hai lần trong lúc chờ máy chủ
let correct = 0;
let wrong = 0;
let skipped = 0;
let score10;
if (examState.assignmentId) {
// Bài giao: máy chủ chấm điểm, trình duyệt không tự chấm
const answers = [];
examState.questions.forEach((q, idx) => {
const choice = examState.userAnswers[idx];
if (choice !== undefined && q.qid !== undefined) answers.push({ qid: q.qid, text: q.options[choice] });
});
const res = await AuthService.submitAssignmentAttempt(examState.assignmentId, examState.attemptId, answers);
if (!res) {
examState.isSubmitted = false; // cho phép nộp lại
return;
}
correct = res.correct;
wrong = res.wrong;
skipped = res.skipped;
score10 = Number(res.score).toFixed(2);
if (res.reveal) {
examState.questions.forEach(q => {
const rv = res.reveal[q.qid];
if (!rv) return;
const i = q.options.indexOf(rv.correct);
if (i >= 0) q.correctIndex = i;
if (rv.explanation) q.explanation = rv.explanation;
});
examState.revealed = true;
}
} else {
examState.questions.forEach((q, idx) => {
const ans = examState.userAnswers[idx];
if (ans === undefined) skipped++;
else if (ans === q.correctIndex) correct++;
else wrong++;
});
score10 = ((correct / total) * 10).toFixed(2);
}
clearInterval(examState.timerInterval);
setExamLockState(false);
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
const t = document.getElementById('result-bundle-title');
if (t) t.textContent += ' • 📌 Đã ghi nhận bài giao';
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
if (examState.assignmentId && !examState.revealed) {
container.innerHTML = '<div class="card"><p>Bài được giao ở chế độ thi thật không hiển thị đáp án. Điểm và số câu đúng/sai đã được ghi nhận ở trên.</p></div>';
return;
}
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
if (examState.assignmentId) {
alert('Bài được giao không hỗ trợ làm lại câu sai. Hãy vào tab "Bài được giao" để làm lại.');
return;
}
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

  // Escape HTML an toàn
  text = escapeHtml(text);

  // Chuyển đổi Markdown cơ bản sang HTML sạch đẹp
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
  // Khôi phục lại LaTeX để KaTeX render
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
if (viewName === 'admin') AuthService.refreshAssignmentsAdmin();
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