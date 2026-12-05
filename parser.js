/* QuizMaster Pro - Encoded Module (parser.js) */
(function(){
  const _d = ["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"].join('');
  const _bin = atob(_d);
  const _bytes = new Uint8Array(_bin.length);
  for (let i = 0; i < _bin.length; i++) _bytes[i] = _bin.charCodeAt(i);

function _qmInflate(bytes) {
  let pos = 0, bitBuf = 0, bitCnt = 0;
  function getBits(n) {
    while (bitCnt < n) {
      bitBuf |= bytes[pos++] << bitCnt;
      bitCnt += 8;
    }
    const v = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCnt -= n;
    return v;
  }
  function buildHuff(lengths, maxSym) {
    const blCount = new Int32Array(17);
    for (let i = 0; i < maxSym; i++) blCount[lengths[i]]++;
    blCount[0] = 0;
    const nextCode = new Int32Array(17);
    let code = 0;
    for (let bits = 1; bits <= 16; bits++) {
      code = (code + blCount[bits - 1]) << 1;
      nextCode[bits] = code;
    }
    const table = new Map();
    for (let i = 0; i < maxSym; i++) {
      const len = lengths[i];
      if (len !== 0) {
        let rev = 0, c = nextCode[len]++;
        for (let b = 0; b < len; b++) { rev = (rev << 1) | (c & 1); c >>>= 1; }
        table.set((len << 16) | rev, i);
      }
    }
    return table;
  }
  function decodeSym(tbl) {
    let code = 0;
    for (let len = 1; len <= 16; len++) {
      code |= getBits(1) << (len - 1);
      const sym = tbl.get((len << 16) | code);
      if (sym !== undefined) return sym;
    }
    throw new Error('Invalid Huffman code');
  }
  const lenBase = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
  const lenExt  = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  const distBase = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
  const distExt  = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  const clOrder = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
  const out = [];
  let bfinal = 0;
  while (!bfinal) {
    bfinal = getBits(1);
    const btype = getBits(2);
    if (btype === 0) {
      bitBuf = 0; bitCnt = 0;
      const len = bytes[pos] | (bytes[pos + 1] << 8);
      pos += 4;
      for (let i = 0; i < len; i++) out.push(bytes[pos++]);
    } else if (btype === 1 || btype === 2) {
      let litTbl, distTbl;
      if (btype === 1) {
        const l1 = new Uint8Array(288);
        for (let i = 0; i <= 143; i++) l1[i] = 8;
        for (let i = 144; i <= 255; i++) l1[i] = 9;
        for (let i = 256; i <= 279; i++) l1[i] = 7;
        for (let i = 280; i <= 287; i++) l1[i] = 8;
        litTbl = buildHuff(l1, 288);
        const l2 = new Uint8Array(32).fill(5);
        distTbl = buildHuff(l2, 32);
      } else {
        const hlit = getBits(5) + 257;
        const hdist = getBits(5) + 1;
        const hclen = getBits(4) + 4;
        const clLen = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) clLen[clOrder[i]] = getBits(3);
        const clTbl = buildHuff(clLen, 19);
        const allLen = new Uint8Array(hlit + hdist);
        let idx = 0;
        while (idx < hlit + hdist) {
          const sym = decodeSym(clTbl);
          if (sym < 16) { allLen[idx++] = sym; }
          else if (sym === 16) { const rep = getBits(2) + 3; const v = allLen[idx - 1]; for (let k = 0; k < rep; k++) allLen[idx++] = v; }
          else if (sym === 17) { const rep = getBits(3) + 3; for (let k = 0; k < rep; k++) allLen[idx++] = 0; }
          else { const rep = getBits(7) + 11; for (let k = 0; k < rep; k++) allLen[idx++] = 0; }
        }
        litTbl = buildHuff(allLen.slice(0, hlit), hlit);
        distTbl = buildHuff(allLen.slice(hlit), hdist);
      }
      while (true) {
        const sym = decodeSym(litTbl);
        if (sym < 256) {
          out.push(sym);
        } else if (sym === 256) {
          break;
        } else {
          const li = sym - 257;
          const length = lenBase[li] + (lenExt[li] ? getBits(lenExt[li]) : 0);
          const di = decodeSym(distTbl);
          const dist = distBase[di] + (distExt[di] ? getBits(distExt[di]) : 0);
          for (let k = 0; k < length; k++) out.push(out[out.length - dist]);
        }
      }
    } else {
      throw new Error('Reserved block type');
    }
  }
  return new TextDecoder('utf-8').decode(new Uint8Array(out));
}

  (1, eval)(_qmInflate(_bytes));
})();
