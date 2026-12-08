const TOKEN_RE = /(?:^|[\s,;|(*])(?:Câu\s*)?(\d{1,4})\s*[|.:)\-–*]*\s*\(?([A-Da-d])\)?(?=$|[\s,;|.)*])/gm;
const DocumentParser = {
parse(rawText) {
const text = this.normalize(rawText);
const warnings = [];
const sections = this.splitSections(text);
const answerMap = Object.assign({}, this.extractAnswerKeyMap(sections.answerText), this.extractChooseMap(text));
let { blocks, notes } = this.splitQuestionBlocks(sections.bodyText);
if (blocks.length === 0 && sections.bodyText !== text) {
({ blocks, notes } = this.splitQuestionBlocks(text));
}
warnings.push(...notes);
const parsed = [];
for (const b of blocks) {
const q = this.parseSingleQuestion(b.text, answerMap, b.chapter);
if (q) {
parsed.push(q);
if (q.options.length < 4) warnings.push(`Câu ${b.number}: chỉ tách được ${q.options.length}/4 đáp án, hãy kiểm tra lại.`);
else if (q.options.length === 4 && /(^|\s)E\s*[.)]\s/.test(q.options[3])) warnings.push(`Câu ${b.number}: đáp án D có vẻ chứa đáp án E (hệ thống chỉ hỗ trợ A–D), hãy kiểm tra lại.`);
}
else warnings.push(`Câu ${b.number}: không tách được đủ đáp án A–D, đã bỏ qua.`);
}
const theorySections = this.parseTheorySections(sections.theoryText);
const { uniqueQuestions, duplicateCount, duplicates } = this.deduplicateQuestions(parsed);
const report = this.validateQuestions(uniqueQuestions);
if (report.errors.length) {
warnings.unshift(report.summary);
}
return {
theorySections,
questions: uniqueQuestions,
matchedCount: uniqueQuestions.filter(q => q.correctIndex !== -1).length,
duplicateRemoved: duplicateCount,
duplicates,
warnings,
report
};
},
validateQuestions(questions) {
const errors = [];
const cnt = { leak: 0, missingKey: 0, badCount: 0, dup: 0 };
const stemSeen = new Map();
for (const q of questions) {
const num = q.sourceNumber ?? q.number;
const opts = Array.isArray(q.options) ? q.options : [];
if (opts.length !== 4) { cnt.badCount++; errors.push(`Câu ${num}: thiếu đáp án, có ${opts.length}/4 (cần A, B, C, D)`); }
if (q.correctIndex === undefined || q.correctIndex < 0) { cnt.missingKey++; errors.push(`Câu ${num}: thiếu dòng "=> ĐÁP ÁN ĐÚNG: X"`); }
else if (opts.length && q.correctIndex >= opts.length) { cnt.missingKey++; errors.push(`Câu ${num}: đáp án đúng không có trong danh sách đáp án`); }
if (this.hasLeak(opts)) { cnt.leak++; errors.push(`Câu ${num}: đáp án lộ đáp án đúng (chữ "chính xác B", "nhiễu", "câu hỏi số N"…)`); }
const stem = String(q.question || '').toLowerCase().replace(/\s+/g, ' ').trim();
if (stem) {
if (stemSeen.has(stem)) { cnt.dup++; errors.push(`Câu ${num}: trùng nội dung với câu ${stemSeen.get(stem)}`); }
else stemSeen.set(stem, num);
}
}
const n = questions.length;
const dist = [0, 0, 0, 0];
questions.forEach(q => { if (q.correctIndex >= 0 && q.correctIndex < 4) dist[q.correctIndex]++; });
const distWarn = n >= 20 && Math.max(...dist) > 0.35 * n;
if (distWarn) errors.push(`Phân bố đáp án đúng lệch: A=${dist[0]}, B=${dist[1]}, C=${dist[2]}, D=${dist[3]} (nên xáo đều)`);
const parts = [];
if (cnt.leak) parts.push(`${cnt.leak} câu lộ đáp án`);
if (cnt.missingKey) parts.push(`${cnt.missingKey} câu thiếu đáp án đúng`);
if (cnt.badCount) parts.push(`${cnt.badCount} câu thiếu đáp án A–D`);
if (cnt.dup) parts.push(`${cnt.dup} câu trùng nội dung`);
if (distWarn) parts.push('đáp án đúng lệch vị trí');
const summary = errors.length ? `⛔ Kiểm tra: ${parts.join(', ')}. Bấm "Xem chi tiết kiểm tra" để biết từng câu.` : '';
return { errors, summary, counts: cnt, dist, leakQuestions: questions.filter(q => this.hasLeak(q.options)).map(q => q.sourceNumber ?? q.number) };
},
isLeakOption(t) {
const x = String(t || '');
return /(chính\s*xác|chuẩn\s*xác)\s+[A-D]\b/.test(x)
|| /phương\s*án\s*[A-D]?\s*nhiễu/i.test(x)
|| /phương\s*án\s*[A-D]\s+(chi\s*tiết|không\s*(đúng|chính\s*xác))/i.test(x)
|| /câu\s*hỏi\s*(số\s*)?#?\d+\s*$/i.test(x)
|| /#\d+\s*$/.test(x);
},
hasLeak(options) {
return Array.isArray(options) && options.some(o => this.isLeakOption(o));
},
normalize(rawText) {
return rawText
.replace(/\r\n?/g, '\n')
.replace(/[\u00A0\u2000-\u200F\u2028-\u202F\u205F\u3000\uFEFF]/g, ' ')
.replace(/\t+/g, '   ')
.replace(/([A-Za-zÀ-ỹ0-9]+)\s*[\u20D7\u20D6\u20D1\u20D0\u20E1\u20EF\u0362]/g, '$1⃗')
.replace(/[\u20D7\u20D6\u20D1\u20D0\u20E1\u20EF\u0362]/g, '→')
.replace(/[\u25A0-\u25FF\u2700-\u2704\u2706-\u2712\u2715-\u27BF\uE000-\uF8FF•▪▫◦◆◇★☆➢➣➤►▶]/g, ' ')
.replace(/([^\n])\s+((?:#+\s*)?(?:\*\*)?(?:PHẦN\s+(?:[IVX]{1,4}(?=\s*(?:[:.\-–]|$))|\d+\s*[:.\-–]?)|[IVX]+\.\s*(?:NHẬN\s*BIẾT|THÔNG\s*HIỂU|VẬN\s*DỤNG(?:\s*CAO)?)|CHƯƠNG\s+\d+(?=\s*[:.\-–])|BÀI\s+\d+(?=\s*[:.\-–])|BẢNG\s*ĐÁP\s*ÁN|ĐÁP\s*ÁN\s*(?:VÀ|CHI\s*TIẾT)?|HƯỚNG\s*DẪN\s*GIẢI))/gi, '$1\n$2')
.replace(/([^\s\n([{\-+*/=<>])([B-D]\s*[.):]\s+)/g, '$1   $2')
.replace(/\*?\s*sqrt\(\s*([a-zA-Z0-9.]+)\s*\)/gi, '√$1')
.replace(/\*?\s*sqrt\(\s*([^()]+?)\s*\)/gi, '√($1)')
.replace(/\^2(?![0-9])/g, '²')
.replace(/\^3(?![0-9])/g, '³')
.replace(/\bpi\b/g, 'π')
.replace(/<=>/g, '⇔')
.replace(/<=/g, '≤')
.replace(/>=/g, '≥')
.replace(/!=/g, '≠')
.replace(/->/g, '→')
.replace(/[ ]{2,}/g, '   ')
.replace(/\n{3,}/g, '\n\n')
.trim();
},
lineStarts(text) {
const starts = [];
let pos = 0;
for (const l of text.split('\n')) { starts.push(pos); pos += l.length + 1; }
return starts;
},
matchQuestionStart(line) {
const m = line.match(/^(?:#+\s*)?(?:\*\*)?(Câu\s*)?(\d{1,4})(?:\s*[\[(][^\]\)\n]{0,40}[\])])?\s*(?:\*\*)?\s*([:.)\-–]?)(.*)$/i);
if (!m) return null;
const hasCau = !!m[1];
const delim = m[3];
const rest = (m[4] || '').replace(/\*\*/g, '').trim();
if (!hasCau && !delim) return null;
if (!hasCau && !rest) return null;
return { num: parseInt(m[2], 10), hasCau };
},
acceptNumber(num, hasCau, last) {
if (last === 0) return hasCau || num >= 1;
if (num === last + 1) return true;
if (hasCau && num > 0) return true;
if (num > last && num <= last + 50) return true;
if (num === 1 && last > 5) return true;
return false;
},
isChapterHeader(clean) {
return (
/^(?:CHƯƠNG|BÀI|CHỦ\s*ĐỀ|MỨC\s*ĐỘ|CHAPTER|TOPIC)\s*\d+/i.test(clean) ||
/^(?:[IVX]+|\d+)\.\s*(?:NHẬN\s*BIẾT|THÔNG\s*HIỂU|VẬN\s*DỤNG(?:\s*CAO)?|CÂU\s*HỎI)\b/i.test(clean)
) && clean.length < 120;
},
isAnswerHeaderLine(line) {
const trimmed = line.trim();
const t = trimmed.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim();
if (!t || t.length > 120) return false;
if (/^(?:PHẦN|PART)\s*(?:[IVX]+|\d+)\s*[:.\-–]?\s*$/i.test(t)) return true;
const m = t.match(/^(?:(?:PHẦN|PART)\s*(?:[IVX]+|\d+)\s*[:.\-–]\s*)?(?:BẢNG\s*)?(?:ĐÁP\s*ÁN|ANSWER\s*KEY|LỜI\s*GIẢI|HƯỚNG\s*DẪN\s*GIẢI)\b(.*)$/i);
if (!m) return false;
const rest = (m[1] || '').trim();
if (rest === '' || /^[:.\-–]+\s*$/.test(rest)) return true;
return /^(VÀ|LỜI|HƯỚNG|GIẢI|CHI\s*TIẾT|\-|–|:)/i.test(rest);
},
findAnswerHeader(text, firstQuestionLine) {
const lines = text.split('\n');
const starts = this.lineStarts(text);
for (let i = 0; i < lines.length; i++) {
if (firstQuestionLine !== -1 && i <= firstQuestionLine) continue;
if (this.isAnswerHeaderLine(lines[i])) return starts[i];
}
return -1;
},
findAnswerLine(text, firstQuestionLine) {
const lines = text.split('\n');
const starts = this.lineStarts(text);
for (let i = 0; i < lines.length; i++) {
if (firstQuestionLine !== -1 && i <= firstQuestionLine) continue;
const t = lines[i].trim().replace(/^#+\s*/, '').replace(/\*\*/g, '');
if (!/^(?:đáp\s*án|answer|bảng\s*đáp\s*án)\s*[:：]/i.test(t) && !/^(?:đáp\s*án|answer|bảng\s*đáp\s*án)\s*$/i.test(t)) continue;
const re = new RegExp(TOKEN_RE.source, 'gm');
let count = 0; let m;
while ((m = re.exec(t)) !== null) count++;
if (count >= 5) return starts[i];
if (count >= 2) {
const rest = t.replace(/^(?:đáp\s*án|answer|bảng\s*đáp\s*án)\s*[:：]?/i, '').replace(new RegExp(TOKEN_RE.source, 'gm'), ' ').replace(/[\s,;|.\-–*:]/g, '');
if (rest === '') return starts[i];
}
}
return -1;
},
findTrailingAnswerRun(text) {
const pairRe = /^[\s|>*#]*(?:Câu\s*)?\d{1,4}[\s|.:)\-–]*\(?[A-Da-d]\)?\*{0,2}[\s|]*(?:[.,;)]|$)/;
const lines = text.split('\n');
const starts = this.lineStarts(text);
let count = 0, startLine = lines.length;
for (let i = lines.length - 1; i >= 0; i--) {
const t = lines[i].trim();
if (!t) continue;
if (pairRe.test(t)) { count++; startLine = i; } else break;
}
return count >= 5 ? starts[startLine] : -1;
},
splitSections(text) {
const lines = text.split('\n');
const starts = this.lineStarts(text);
const firstQ = lines.findIndex(l => this.matchQuestionStart(l.trim()));
let answerStart = this.findAnswerHeader(text, firstQ);
const partRe = /^\s*(?:#+\s*)?(?:\*\*)?(?:PHẦN|PART)\s*([IVX]+|\d+)\s*[:.\-–]/i;
const parts = [];
lines.forEach((l, i) => {
  if (/^\s*[-•]\s+/.test(l)) return; // bỏ qua gạch đầu dòng trong Lời nói đầu / Mục lục
  const m = l.match(partRe);
  if (m) {
    const rawNum = m[1].toUpperCase();
    const romanMap = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
    const n = romanMap[rawNum] || parseInt(rawNum, 10) || 0;
    parts.push({ n, line: l, start: starts[i] });
  }
});
if (answerStart === -1) {
const p3 = parts.find(p => p.n === 3 && !/CÂU/i.test(p.line) && !/LÝ\s*THUYẾT/i.test(p.line));
if (p3 && parts.some(p => p.n === 2)) answerStart = p3.start;
}
if (answerStart === -1) answerStart = this.findAnswerLine(text, firstQ);
if (answerStart === -1) answerStart = this.findTrailingAnswerRun(text);
const bodyEnd = answerStart === -1 ? text.length : answerStart;
let theoryText = '';
let bodyStart = 0;
const theoryCandidates = parts.filter(p => !/CÂU/i.test(p.line) && (/LÝ\s*THUYẾT|KIẾN\s*THỨC|TỪ\s*VỰNG/i.test(p.line) || p.n === 1) && p.start < bodyEnd);
const theoryPart = theoryCandidates.find(p => /^\s*(?:#+\s*)?(?:\*\*)?PHẦN\s+1\b/.test(p.line) && p.line === p.line.toUpperCase()) || theoryCandidates[theoryCandidates.length - 1];
if (theoryPart) {
const next = parts.find(p => p.start > theoryPart.start && p.start < bodyEnd && (/CÂU/i.test(p.line) || p.n >= 2));
let theoryEnd = next ? next.start : bodyEnd;
if (!next) {
const qLine = lines.findIndex((l, i) => starts[i] > theoryPart.start && starts[i] < bodyEnd && this.matchQuestionStart(l.trim()));
if (qLine !== -1) theoryEnd = starts[qLine];
}
theoryText = text.slice(theoryPart.start, theoryEnd).trim();
bodyStart = theoryEnd;
}
return {
bodyText: text.slice(bodyStart, bodyEnd),
answerText: answerStart === -1 ? '' : text.slice(answerStart),
theoryText
};
},
splitQuestionBlocks(bodyText) {
const allLines = bodyText.split('\n');
const usesCau = allLines.filter(l => { const q = this.matchQuestionStart(l.trim()); return q && q.hasCau; }).length >= 2;
const lines = allLines.flatMap(l => {
const cleanL = l.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim();
if (/^(?:PHẦN|PART|CHƯƠNG|BÀI|CHỦ\s*ĐỀ|MỨC\s*ĐỘ|CHAPTER|TOPIC)\b/i.test(cleanL)) return [l];
return l.replace(/([^\n(])\s+((?:#+\s*)?(?:\*\*)?Câu\s+\d{1,4}(?:\s*[\[(][^\]\)]+[\])])?\s*(?:\*\*)?\s*[:.)\-–])/gi, '$1\n$2').split('\n');
});
const blocks = [];
const notes = [];
let cur = null;
let last = 0;
let chapter = 'Tổng hợp';
const close = () => { if (cur) { blocks.push({ number: cur.number, chapter: cur.chapter, text: cur.lines.join('\n') }); cur = null; } };
for (const raw of lines) {
const line = raw.trim();
if (!line) continue;
const clean = line.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim();
const qm = this.matchQuestionStart(line);
if (!qm && /^(?:PHẦN|PART)\s*(?:[IVX]+|\d+)\b/i.test(clean) && clean.length < 180) {
close();
if (/\(\s*CÂU/i.test(clean)) chapter = clean;
continue;
}
if (!qm && this.isChapterHeader(clean)) {
close();
chapter = clean;
continue;
}
const bareOk = !qm || qm.hasCau || (!usesCau && (!cur || (cur.hasOptions && !cur.hasExplanation)));
if (qm && bareOk && this.acceptNumber(qm.num, qm.hasCau, last)) {
close();
if (qm.num > last + 1 && last > 0) notes.push(`Có thể thiếu câu ${last + 1}–${qm.num - 1}.`);
last = qm.num;
cur = { number: qm.num, chapter, lines: [line], hasOptions: false, hasExplanation: false };
continue;
}
if (cur && /^(?:\*\*)?[A-Da-d](?:\*\*)?\s*[.):]/.test(clean)) cur.hasOptions = true;
if (cur && /^(?:\*\*)?(?:Giải\s*thích|Lời\s*giải|Hướng\s*dẫn|Explanation)/i.test(clean)) cur.hasExplanation = true;
if (qm && qm.hasCau) {
close();
if (qm.num > last + 1 && last > 0) notes.push(`Có thể thiếu câu ${last + 1}–${qm.num - 1} (hoặc đánh số lại).`);
last = qm.num;
cur = { number: qm.num, chapter, lines: [line], hasOptions: false, hasExplanation: false };
continue;
}
if (cur) cur.lines.push(line);
}
close();
return { blocks, notes };
},
parseSingleQuestion(block, answerMap, chapter) {
const cleanBlock = block.replace(/^(?:#+\s*)?(?:\*\*)?/, '');
const headerMatch = cleanBlock.match(/^(?:Câu\s*)?(\d+)(?:\s*[\[(]([^\]\)]+)[\])])?\s*(?:\*\*)?\s*(?:[:.)\-–]\s*|\s+)([\s\S]*)/i);
if (!headerMatch) return null;
const origNumber = parseInt(headerMatch[1], 10);
const tagInfo = headerMatch[2] ? headerMatch[2].trim() : '';
let body = headerMatch[3].trim();
let inlineExplanation = '';
const expMatch = body.match(/(?:\|\s*)?(?:=>\s*)?(?:\*\*)?(?:Giải\s*thích|Lời\s*giải|Hướng\s*dẫn|Explanation)(?:\*\*)?\s*[:.-]\s*([\s\S]*)$/i);
if (expMatch) {
inlineExplanation = expMatch[1].replace(/\*\*/g, '').trim();
body = body.slice(0, expMatch.index).trim();
}
let inlineAnsIndex = -1;
if (inlineExplanation) {
const cm = inlineExplanation.match(/Chọn\s*\**\s*([A-D])(?![\p{L}])/u);
if (cm) inlineAnsIndex = cm[1].charCodeAt(0) - 65;
}
const inlineAnsMatch = body.match(/(?:(?:=>|[|>*•→–—(\[-])\s*)?(?:\*\*)?(?:Đáp\s*án(?:\s*đúng)?|Answer|Chọn)(?:\*\*)?(?:[ \t]*là)?[ \t]*(?:[:.-][ \t]*)?\(?([A-Da-d])\)?(?![\p{L}])[\s\S]*$/iu);
if (inlineAnsMatch) {
inlineAnsIndex = inlineAnsMatch[1].toUpperCase().charCodeAt(0) - 65;
body = body.slice(0, inlineAnsMatch.index).trim();
}
const optCands = this.findOptionCandidates(body);
const upperSeq = this.pickOptionSequence(body, optCands.filter(c => c.isUpper));
const lowerSeq = this.pickOptionSequence(body, optCands.filter(c => !c.isUpper));
let validOpts = upperSeq;
if (lowerSeq && (!upperSeq || lowerSeq.length > upperSeq.length)) validOpts = lowerSeq;
if ((!validOpts || validOpts.length < 4) && optCands.length >= 4) {
const reordered = this.pickReorderedOptions4(body, optCands.filter(c => c.isUpper)) || this.pickReorderedOptions4(body, optCands);
if (reordered && (!validOpts || reordered.length > validOpts.length)) validOpts = reordered;
}
if (!validOpts || validOpts.length < 2) return null;
const sortedByCode = [...validOpts].sort((x, y) => x.code - y.code);
const questionText = body.slice(0, validOpts[0].labelStart).replace(/\*\*/g, '').trim();
const options = [];
let markedAnsIndex = -1;
for (let i = 0; i < sortedByCode.length; i++) {
const item = sortedByCode[i];
const posInText = validOpts.indexOf(item);
const start = item.contentStart;
const end = posInText + 1 < validOpts.length ? validOpts[posInText + 1].labelStart : body.length;
let optText = body.slice(start, end).trim();
const rawOpt = optText.trim();
const hasTrailingMark = /(?:[✓✔✅]|\[\s*[xX✓✔]\s*\]|\(\s*(?:đúng|correct)\s*\))\s*$/i.test(rawOpt);
if (item.hasTick || item.singleStar || /^\*\*[\s\S]+\*\*$/.test(rawOpt) || (item.boldLabel && /\*\*$/.test(rawOpt)) || hasTrailingMark) markedAnsIndex = i;
optText = optText
.replace(/\*\*/g, '')
.replace(/(?:[✓✔✅]|\[\s*[xX✓✔]\s*\]|\(\s*(?:đúng|correct)\s*\))\s*$/i, '')
.replace(/^[✓✔✅]\s*/, '')
.trim();
options.push(optText);
}
let correctIndex = -1;
if (answerMap[origNumber] !== undefined) correctIndex = answerMap[origNumber];
else if (inlineAnsIndex !== -1) correctIndex = inlineAnsIndex;
else if (markedAnsIndex !== -1) correctIndex = markedAnsIndex;
return {
id: origNumber,
number: origNumber,
chapter: tagInfo ? `${chapter} • ${tagInfo}` : chapter,
passage: '',
question: questionText,
options,
correctIndex,
explanation: inlineExplanation
};
},
findOptionCandidates(body) {
const restRe = /(?:[-•]\s*)?(\(?)((?:[✓✔✅]\s*)?\*?\s*(?:\*\*)?[A-Da-d](?:\*\*)?)\s*([.):])(?:\*\*)?(?=\s|$|[\d√\-−+(\[$\\])/y;
const prefixOk = (p) => {
if (p === 0) return true;
const prev = body[p - 1];
if (/[\s.?!;)\d}$%°]/.test(prev)) return true;
if (/[a-z0-9$%°]/.test(prev) && /^[B-D][.):]/.test(body.slice(p, p + 2))) return true;
if (p >= 2 && /^[A-Z]{2}$/.test(body.slice(p - 2, p)) && /^[B-D][.):]\s/.test(body.slice(p, p + 3))) return true;
return false;
};
const out = [];
let p = 0;
while (p <= body.length) {
if (!prefixOk(p)) { p++; continue; }
restRe.lastIndex = p;
const m = restRe.exec(body);
if (!m) { p++; continue; }
p = m.index + m[0].length;
const rawLabel = m[2];
if (/[✓✔✅][ \t]*\n/.test(rawLabel)) { p = m.index + 1; continue; }
const labelIdx = m.index;
const letter = rawLabel.replace(/[^A-Da-d]/gi, '');
if (m[1] && m[3] !== ')') continue;
const end = m.index + m[0].length;
const before = body.slice(0, labelIdx);
const after = body.slice(end);
const atLineStart = /(^|\n)[ \t]*$/.test(before);
if (/^\s*=/.test(after) && !atLineStart) continue;
if (!atLineStart && /[=+\-*/×÷^<>]$/.test(before)) continue;
const noSpaceBefore = before.length > 0 && !/[\s\n]/.test(before[before.length - 1]);
out.push({
rawLabel,
cleanLetter: letter.toUpperCase(),
code: letter.toUpperCase().charCodeAt(0),
isUpper: letter === letter.toUpperCase(),
hasTick: /[✓✔✅]/.test(rawLabel),
singleStar: /^\s*\*(?!\*)/.test(rawLabel.replace(/[✓✔✅]\s*/, '')),
boldLabel: rawLabel.includes('**'),
labelStart: labelIdx,
contentStart: end,
quality: (atLineStart ? 3 : 0) + (/[?:.!…;]\s*$/.test(before) ? 1 : 0) - (noSpaceBefore ? 1 : 0)
});
}
return out;
},
compareOptionSeq(a, b) {
if (a.length !== b.length) return a.length - b.length;
const qa = a.reduce((s, c) => s + c.quality, 0);
const qb = b.reduce((s, c) => s + c.quality, 0);
return qa - qb;
},
pickOptionSequence(body, cands) {
if (cands.length < 2) return null;
const hasText = (a, b) => body.slice(a, b).trim().length > 0;
const memo = new Map();
const search = (cur) => {
if (memo.has(cur)) return memo.get(cur);
let best = hasText(cur.contentStart, body.length) ? [cur] : null;
for (const nx of cands) {
if (nx.code !== cur.code + 1 || nx.labelStart < cur.contentStart) continue;
if (!hasText(cur.contentStart, nx.labelStart)) continue;
const rest = search(nx);
if (!rest) continue;
const seq = [cur, ...rest];
if (!best || this.compareOptionSeq(seq, best) > 0) best = seq;
}
memo.set(cur, best);
return best;
};
let best = null;
for (const a of cands) {
if (a.code !== 65) continue;
const seq = search(a);
if (seq && (!best || this.compareOptionSeq(seq, best) >= 0)) best = seq;
}
return best && best.length >= 2 ? best : null;
},
pickReorderedOptions4(body, cands) {
for (let i = 0; i <= cands.length - 4; i++) {
const sub = cands.slice(i, i + 4);
if (sub[0].code !== 65) continue;
const codes = sub.map(c => c.code).sort((a, b) => a - b);
if (codes[0] === 65 && codes[1] === 66 && codes[2] === 67 && codes[3] === 68) {
if (body.slice(sub[0].contentStart, sub[1].labelStart).trim() &&
body.slice(sub[1].contentStart, sub[2].labelStart).trim() &&
body.slice(sub[2].contentStart, sub[3].labelStart).trim() &&
body.slice(sub[3].contentStart).trim()) {
return sub;
}
}
}
return null;
},
extractAnswerKeyMap(answerSection) {
const map = {};
if (!answerSection) return map;
const cleaned = answerSection
.replace(/Câu\s+\d+\s*(?:đến|-|–)\s*(?:Câu\s+)?\d+/gi, ' ')
.replace(/(?:^|\n)\s*(?:Câu|Đ\/A|Đáp\s*án)\s*(?=\n|$)/gi, ' ')
.replace(/(?:Câu\s*Đ\/A\s*)+/gi, ' ');
const tokenRe = new RegExp(TOKEN_RE.source, 'gm');
let tm;
while ((tm = tokenRe.exec(cleaned)) !== null) {
const qNum = parseInt(tm[1], 10);
if (qNum > 0) map[qNum] = tm[2].toUpperCase().charCodeAt(0) - 65;
}
const compactRe = /(?:^|[\s|;,])(?:Câu\s*)?(\d{1,4})\s*[.:\-–]?\s*([A-Da-d])(?=$|[\s|;,])/gm;
let cm;
while ((cm = compactRe.exec(cleaned)) !== null) {
const qNum = parseInt(cm[1], 10);
if (qNum > 0 && map[qNum] === undefined) {
map[qNum] = cm[2].toUpperCase().charCodeAt(0) - 65;
}
}
return map;
},
extractChooseMap(text) {
const map = {};
const chooseRe = /Câu\s*(\d{1,4})\s*[.:]\s*Chọn\s*([A-D])(?![\p{L}])/giu;
let cm;
while ((cm = chooseRe.exec(text)) !== null) map[parseInt(cm[1], 10)] = cm[2].toUpperCase().charCodeAt(0) - 65;
return map;
},
parseTheorySections(theoryText) {
if (!theoryText) return [];
const lines = theoryText.split('\n');
const sections = [];
let current = null;
for (const line of lines) {
const trimmed = line.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim();
if (!trimmed) continue;
if (/^(Chủ\s*đề|Topic|Bài|Chương)\s*\d+/i.test(trimmed)) {
if (current) sections.push(current);
current = { title: trimmed, content: [] };
} else if (current) {
current.content.push(trimmed);
}
}
if (current) sections.push(current);
if (sections.length === 0 && theoryText.length > 20) {
sections.push({ title: 'Nội dung Lý thuyết tổng hợp', content: [theoryText] });
}
return sections;
},
cleanQuestionCore(text) {
return String(text || '')

.replace(/^(?:câu|bài|question|q)\s*\d+\s*[.:)\-–]\s*/i, '')
.replace(/^\d+\s*[.:)\-]\s*/, '')
.replace(/\(Biến thể[^)]*\)\s*$/i, '')
.replace(/^(?:chọn\s+(?:đáp\s+án|phương\s+án|câu)\s+(?:đúng|sai|chính\s+xác)(?:\s+nhất)?\s*[:\-]\s*)/i, '')
.toLowerCase()
.replace(/[^\p{L}\p{N}\s]/gu, ' ')
.replace(/\s+/g, ' ')
.trim();
},
getQuestionFingerprint(q) {
const qClean = this.cleanQuestionCore(q?.question || '');
const qCompact = qClean.replace(/\s+/g, '');
const correctOpt = (q && typeof q.correctIndex === 'number' && q.correctIndex >= 0 && Array.isArray(q.options) && q.options[q.correctIndex])
? String(q.options[q.correctIndex]).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
: '';
const optsCompact = Array.isArray(q?.options)
? q.options.map(o => String(o || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).sort().join('|')
: '';
const qStr = String(q?.question || '');
const vMatchParen = qStr.match(/\((?:Variant|Phần nâng cao|Biến thể)\s*\d+\)/i);
const vMatchBracket = qStr.match(/^\[[^\]]+\]/);
const variantTag = [
  vMatchParen ? vMatchParen[0].toLowerCase() : '',
  vMatchBracket ? vMatchBracket[0].toLowerCase() : '',
  String(q?.chapter || '').toLowerCase()
].filter(Boolean).join('|');
const tokens = qClean.split(' ').filter(t => t.length >= 2);
return { qClean, qCompact, correctOpt, optsCompact, tokens, variantTag };
},
areQuestionsDuplicate(fpA, fpB) {
if (!fpA.qCompact || !fpB.qCompact) return true;
if (fpA.variantTag !== fpB.variantTag) return false;
if (fpA.qCompact === fpB.qCompact) {
if (!fpA.correctOpt || !fpB.correctOpt || fpA.correctOpt === fpB.correctOpt || fpA.optsCompact === fpB.optsCompact) {
return true;
}
}
if (fpA.tokens.length >= 5 && fpB.tokens.length >= 5) {
const setA = new Set(fpA.tokens);
const setB = new Set(fpB.tokens);
let inter = 0;
for (const t of setA) if (setB.has(t)) inter++;
const union = setA.size + setB.size - inter;
const jaccard = union > 0 ? inter / union : 0;
if (jaccard >= 0.90 && (!fpA.correctOpt || !fpB.correctOpt || fpA.correctOpt === fpB.correctOpt)) {
return true;
}
}
return false;
},
deduplicateQuestions(questions) {
const acceptedFps = [];
const exactSet = new Map();
const acceptedNums = [];
const duplicates = [];
const uniqueQuestions = [];
let duplicateCount = 0;
for (const q of (questions || [])) {
const fp = this.getQuestionFingerprint(q);
if (!fp.qCompact) {
duplicateCount++;
continue;
}
const strictKey = `${fp.qCompact}::${fp.variantTag}::${fp.correctOpt || fp.optsCompact}`;
if (exactSet.has(strictKey)) {
duplicateCount++;
duplicates.push({ sourceNumber: q.sourceNumber ?? q.number, dupOf: exactSet.get(strictKey) });
continue;
}
let isDup = false;
let dupIdx = -1;
for (let i = 0; i < acceptedFps.length; i++) {
if (this.areQuestionsDuplicate(fp, acceptedFps[i])) {
isDup = true;
dupIdx = i;
break;
}
}
if (isDup) {
duplicateCount++;
duplicates.push({ sourceNumber: q.sourceNumber ?? q.number, dupOf: dupIdx >= 0 ? acceptedNums[dupIdx] : null });
continue;
}
exactSet.set(strictKey, q.sourceNumber ?? q.number);
acceptedNums.push(q.sourceNumber ?? q.number);
acceptedFps.push(fp);
const newNum = uniqueQuestions.length + 1;
uniqueQuestions.push({ ...q, id: newNum, number: newNum, sourceNumber: q.sourceNumber ?? q.number });
}
return { uniqueQuestions, duplicateCount, duplicates };
}
};