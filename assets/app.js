/* =========================================================================
   견적모아 (QuoteCraft) — app.js
   Zero-backend quote / statement / receipt generator.
   Everything runs in the browser; share links carry the document in the URL.
   ========================================================================= */
(function () {
  'use strict';

  /* ---------------------------------------------------------------- utils */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const PAPER_W = Math.round((210 / 25.4) * 96 * 100) / 100; // 793.7px
  const FREE_LIMIT = 5;
  const PRO_KEY = 'quotecraft.v1.pro';
  const DRAFT_KEY = 'quotecraft.v1.draft';
  const QUOTA_KEY = 'quotecraft.v1.quota';

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function uid() {
    return 'it_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  }

  function toNum(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    const cleaned = String(value == null ? '' : value).replace(/[^\d.-]/g, '');
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  function won(n) {
    const num = Number.isFinite(n) ? Math.round(n) : 0;
    return new Intl.NumberFormat('ko-KR').format(num);
  }

  const KOR_DIGITS = ['영', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
  const KOR_UNITS = ['', '십', '백', '천'];
  const KOR_BIG = ['', '만', '억', '조'];

  /** 1234000 -> "일백이십삼만사천" */
  function koreanAmount(value) {
    let n = Math.round(Math.abs(Number(value) || 0));
    if (n === 0) return '영';
    let out = '';
    let big = 0;
    while (n > 0 && big < KOR_BIG.length) {
      const chunk = n % 10000;
      if (chunk > 0) {
        let part = '';
        let rest = chunk;
        let unit = 0;
        while (rest > 0) {
          const digit = rest % 10;
          if (digit > 0) part = KOR_DIGITS[digit] + KOR_UNITS[unit] + part;
          rest = Math.floor(rest / 10);
          unit += 1;
        }
        out = part + KOR_BIG[big] + out;
      }
      n = Math.floor(n / 10000);
      big += 1;
    }
    return out;
  }

  function isoToday() {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function addDays(iso, days) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    const base = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date();
    base.setDate(base.getDate() + days);
    const local = new Date(base.getTime() - base.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function isIsoDate(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
  }

  function fmtDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return iso || '—';
    return m[1] + '. ' + m[2] + '. ' + m[3] + '.';
  }

  function normalizeDateInput(value) {
    const digits = String(value || '').replace(/[^\d]/g, '');
    if (digits.length !== 8) return null;
    const iso = digits.slice(0, 4) + '-' + digits.slice(4, 6) + '-' + digits.slice(6, 8);
    if (!isIsoDate(iso)) return null;
    const y = +iso.slice(0, 4);
    const mo = +iso.slice(5, 7) - 1;
    const d = +iso.slice(8, 10);
    const probe = new Date(y, mo, d);
    if (probe.getFullYear() !== y || probe.getMonth() !== mo || probe.getDate() !== d) return null;
    return iso;
  }

  function monthKey() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  function str(value, max) {
    const s = String(value == null ? '' : value);
    return max ? s.slice(0, max) : s;
  }

  function debounce(fn, wait) {
    let t = null;
    return function () {
      clearTimeout(t);
      t = setTimeout(fn, wait);
    };
  }

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeSet(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }
  function safeRemove(key) {
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------- constants */
  const DOC = {
    quote: {
      short: '견적서',
      title: '견 적 서',
      prefix: 'Q',
      numberLabel: '견적번호',
      dateLabel: '작성일',
      ieLabel: '유효기간',
      clientHead: '공급받는자',
      legal: (s) => '본 견적서는 <strong>' + fmtDate(s.validUntil) + '</strong>까지 유효합니다.',
      plainLegal: '위 견적은 상기 조건에 따라 유효합니다.'
    },
    statement: {
      short: '거래명세서',
      title: '거래명세서',
      prefix: 'T',
      numberLabel: '거래번호',
      dateLabel: '거래일자',
      ieLabel: '결제조건',
      clientHead: '공급받는자',
      legal: () => '위와 같이 거래하였음을 확인합니다.',
      plainLegal: '위와 같이 거래하였음을 확인합니다.'
    },
    receipt: {
      short: '영수증',
      title: '영 수 증',
      prefix: 'R',
      numberLabel: '영수번호',
      dateLabel: '영수일자',
      ieLabel: '부가세',
      clientHead: '고객',
      legal: () => '위 금액을 정히 <strong>영수</strong>하였습니다.',
      plainLegal: '위 금액을 정히 영수하였습니다.'
    }
  };

  const VAT_LABEL = { exclusive: '별도', inclusive: '포함', exempt: '면세' };

  const PRESETS = {
    it: {
      label: 'IT·웹 외주',
      validDays: 14,
      vat: 'exclusive',
      supplier: {
        name: '(주)코드웨이랩', ceo: '김도현', biz: '123-45-67890',
        addr: '서울시 마포구 성미산로 27, 4층', tel: '02-322-4810',
        email: 'hello@codewaylab.kr',
        account: '신한은행 110-482-993021 (주)코드웨이랩'
      },
      client: {
        name: '한빛커머스(주)', ceo: '이정우', biz: '214-88-00314',
        addr: '경기도 성남시 분당구 판교로 242, B동 7층', tel: '031-702-5580',
        email: 'jw.lee@hanbitcommerce.co.kr'
      },
      items: [
        ['서비스 기획 · 요구사항 정의', '1식', 1, 1200000],
        ['반응형 UI 디자인', '8페이지', 8, 180000],
        ['프론트엔드 개발 (Next.js)', '1식', 1, 3500000],
        ['관리자 페이지 개발', '1식', 1, 1800000],
        ['배포 · QA · 인수인계', '1식', 1, 600000]
      ],
      note: '계약금 입금 후 착수하며, 화면 시안 2회 수정까지 포함입니다.\n추가 페이지는 1페이지당 18만 원(VAT 별도)입니다.',
      split: { enabled: true, deposit: 30, interim: 40, balance: 30 }
    },
    interior: {
      label: '인테리어·시공',
      validDays: 20,
      vat: 'exclusive',
      supplier: {
        name: '한결인테리어', ceo: '박성호', biz: '402-21-77190',
        addr: '대구시 수성구 달구벌대로 2430, 2층', tel: '053-742-3310',
        email: 'hangyeol@naver.com',
        account: '국민은행 004-21-8890-331 한결인테리어'
      },
      client: {
        name: '장미빌라 302호', ceo: '김수진', biz: '',
        addr: '대구시 동구 신암로 88 장미빌라 302호', tel: '010-4002-1188',
        email: ''
      },
      items: [
        ['철거 및 폐기물 처리', '1식', 1, 850000],
        ['전기 · 배관 증설', '1식', 1, 1600000],
        ['욕실 타일 시공', '12㎡', 12, 85000],
        ['도배 · 도장', '58㎡', 58, 18000],
        ['조명 · 스위치 교체', '1식', 1, 480000],
        ['붙박이장 제작 · 설치', '1식', 1, 2300000]
      ],
      note: '공사 기간은 착수일로부터 약 3주 예정입니다.\n자재비 변동 시 사전 협의 후 조정합니다.',
      split: { enabled: true, deposit: 40, interim: 30, balance: 30 }
    },
    media: {
      label: '디자인·영상 촬영',
      validDays: 14,
      vat: 'exclusive',
      supplier: {
        name: '스튜디오 모먼트', ceo: '이서연', biz: '762-09-03371',
        addr: '서울시 성동구 성수이로 118, 3층', tel: '02-462-7712',
        email: 'studio@moment.kr',
        account: '카카오뱅크 3333-01-9923841 스튜디오 모먼트'
      },
      client: {
        name: '브루클린 커피(주)', ceo: '정하늘', biz: '318-86-02045',
        addr: '서울시 용산구 이태원로 54, 1층', tel: '02-794-2201',
        email: 'hello@brooklyncoffee.kr'
      },
      items: [
        ['브랜드 로고 디자인', '1식', 1, 1500000],
        ['브랜드 가이드라인', '1식', 1, 900000],
        ['제품 촬영', '30컷', 30, 35000],
        ['유튜브 영상 촬영 · 편집', '1편', 1, 1200000],
        ['썸네일 디자인', '5종', 5, 40000]
      ],
      note: '촬영 원본은 작업 완료 후 2주간 보관합니다.\n추가 수정은 별도 견적으로 진행됩니다.',
      split: { enabled: false, deposit: 30, interim: 40, balance: 30 }
    }
  };

  /* ---------------------------------------------------------------- state */
  let state = null;
  let saveTimer = null;
  let lastFocus = null;
  let dragId = null;
  let viewerMode = false;

  function emptyItem(qty) {
    return { id: uid(), name: '', spec: '', qty: qty == null ? '1' : String(qty), unitPrice: '' };
  }

  function baseState(docType) {
    const today = isoToday();
    const type = DOC[docType] ? docType : 'quote';
    return {
      docType: type,
      number: DOC[type].prefix + '-' + today.replace(/-/g, '') + '-001',
      date: today,
      validUntil: addDays(today, 14),
      supplier: { name: '', ceo: '', biz: '', addr: '', tel: '', email: '', account: '' },
      client: { name: '', ceo: '', biz: '', addr: '', tel: '', email: '' },
      items: [emptyItem()],
      vat: 'exclusive',
      note: '',
      split: { enabled: false, deposit: 30, interim: 40, balance: 30 },
      stamp: { shape: 'circle', text: '' },
      isSample: false
    };
  }

  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const base = baseState(raw.docType);
    const s = Object.assign({}, base, raw);
    s.docType = DOC[raw.docType] ? raw.docType : 'quote';
    s.number = str(raw.number, 60) || base.number;
    s.date = isIsoDate(raw.date) ? raw.date : base.date;
    s.validUntil = isIsoDate(raw.validUntil) ? raw.validUntil : addDays(s.date, 14);
    s.supplier = Object.assign({}, base.supplier, raw.supplier && typeof raw.supplier === 'object' ? raw.supplier : {});
    s.client = Object.assign({}, base.client, raw.client && typeof raw.client === 'object' ? raw.client : {});
    Object.keys(s.supplier).forEach((k) => { s.supplier[k] = str(s.supplier[k], 200); });
    Object.keys(s.client).forEach((k) => { s.client[k] = str(s.client[k], 200); });
    s.items = Array.isArray(raw.items) && raw.items.length
      ? raw.items.slice(0, 60).map((it) => ({
        id: it && it.id ? str(it.id, 40) : uid(),
        name: str(it && it.name, 200),
        spec: str(it && it.spec, 80),
        qty: str(it && it.qty, 20) || '1',
        unitPrice: str(it && it.unitPrice, 20)
      }))
      : [emptyItem()];
    s.vat = ['exclusive', 'inclusive', 'exempt'].indexOf(raw.vat) >= 0 ? raw.vat : 'exclusive';
    s.note = str(raw.note, 2000);
    s.split = Object.assign({}, base.split, raw.split && typeof raw.split === 'object' ? raw.split : {});
    s.split.enabled = !!s.split.enabled;
    ['deposit', 'interim', 'balance'].forEach((k) => {
      const v = Math.max(0, Math.min(100, Number(s.split[k])));
      s.split[k] = Number.isFinite(v) ? v : 0;
    });
    s.stamp = Object.assign({}, base.stamp, raw.stamp && typeof raw.stamp === 'object' ? raw.stamp : {});
    s.stamp.shape = ['circle', 'square', 'oval'].indexOf(s.stamp.shape) >= 0 ? s.stamp.shape : 'circle';
    s.stamp.text = str(s.stamp.text, 4);
    s.isSample = !!raw.isSample;
    return s;
  }

  function sampleState() {
    const s = baseState('quote');
    applyPresetData(s, PRESETS.it);
    s.isSample = true;
    return s;
  }

  function applyPresetData(target, preset) {
    target.date = isoToday();
    target.validUntil = addDays(target.date, preset.validDays || 14);
    target.supplier = Object.assign({}, preset.supplier);
    target.client = Object.assign({}, preset.client);
    target.items = preset.items.map((row) => ({
      id: uid(),
      name: row[0], spec: row[1], qty: String(row[2]), unitPrice: String(row[3])
    }));
    target.vat = preset.vat || 'exclusive';
    target.note = preset.note || '';
    target.split = Object.assign({}, preset.split);
    target.stamp = { shape: 'circle', text: '' };
  }

  /* ----------------------------------------------------------- calculations */
  function calculate(s) {
    const lines = s.items.map((it) => {
      const qty = Math.max(0, toNum(it.qty));
      const price = Math.max(0, toNum(it.unitPrice));
      return Math.round(qty * price);
    });
    const gross = lines.reduce((a, b) => a + b, 0);
    let supply;
    let vat;
    let total;
    if (s.vat === 'inclusive') {
      total = gross;
      supply = Math.round(gross / 1.1);
      vat = total - supply;
    } else if (s.vat === 'exempt') {
      supply = gross;
      vat = 0;
      total = gross;
    } else {
      supply = gross;
      vat = Math.round(gross * 0.1);
      total = gross + vat;
    }
    return { lines: lines, gross: gross, supply: supply, vat: vat, total: total };
  }

  function splitAmounts(s, total) {
    const pct = s.split;
    return {
      deposit: Math.round(total * (Number(pct.deposit) || 0) / 100),
      interim: Math.round(total * (Number(pct.interim) || 0) / 100),
      balance: Math.round(total * (Number(pct.balance) || 0) / 100)
    };
  }

  /* ------------------------------------------------------------- stamp SVG */
  function sealChars(name) {
    let raw = String(name || '').trim();
    if (!raw) return [];
    raw = raw.replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|\(사\)|사단법인|재단법인/g, '');
    raw = raw.replace(/[\s.,·\-_/\\]/g, '');
    const chars = Array.from(raw).filter((ch) => /[\p{L}\p{N}]/u.test(ch));
    return chars.slice(0, 6);
  }

  function stampSVG(s) {
    const chars = sealChars(s.stamp.text || s.supplier.name);
    if (!chars.length) return '';
    const shape = s.stamp.shape || 'circle';
    let frame = '';
    if (shape === 'square') {
      frame = '<rect x="4" y="4" width="92" height="92" rx="9" fill="none" stroke="#bf3b2c" stroke-width="3.2"/>' +
        '<rect x="9.5" y="9.5" width="81" height="81" rx="5" fill="none" stroke="#bf3b2c" stroke-width="0.9" opacity=".75"/>';
    } else if (shape === 'oval') {
      frame = '<ellipse cx="50" cy="50" rx="47" ry="35.5" fill="none" stroke="#bf3b2c" stroke-width="3.2"/>' +
        '<ellipse cx="50" cy="50" rx="41" ry="29.5" fill="none" stroke="#bf3b2c" stroke-width="0.9" opacity=".75"/>';
    } else {
      frame = '<circle cx="50" cy="50" r="46.5" fill="none" stroke="#bf3b2c" stroke-width="3.2"/>' +
        '<circle cx="50" cy="50" r="41" fill="none" stroke="#bf3b2c" stroke-width="0.9" opacity=".75"/>';
    }

    const font = 'font-family="Noto Serif CJK KR, Nanum Myeongjo, Batang, serif" font-weight="700" fill="#bf3b2c" text-anchor="middle"';
    let text = '';
    if (chars.length === 1) {
      text = '<text x="50" y="61" font-size="34" ' + font + '>' + esc(chars[0]) + '</text>';
    } else if (chars.length <= 3) {
      const size = chars.length === 2 ? 27 : 22;
      const ys = chars.length === 2 ? [46, 76] : [37, 58, 79];
      text = chars.map((ch, i) =>
        '<text x="50" y="' + ys[i] + '" font-size="' + size + '" ' + font + '>' + esc(ch) + '</text>'
      ).join('');
    } else {
      const perCol = Math.ceil(chars.length / 2);
      const size = chars.length === 4 ? 24 : 17.5;
      const xFor = (col) => (col === 0 ? 63.5 : 36.5);
      const ysFor = (count) => {
        if (count <= 1) return [50];
        if (count === 2) return [41, 67];
        return [31, 50, 69];
      };
      const columns = [chars.slice(0, perCol), chars.slice(perCol)];
      columns.forEach((colChars, col) => {
        const ys = ysFor(colChars.length);
        colChars.forEach((ch, i) => {
          const y = ys[i] + size * 0.34;
          text += '<text x="' + xFor(col) + '" y="' + y.toFixed(1) + '" font-size="' + size + '" ' + font + '>' + esc(ch) + '</text>';
        });
      });
    }

    return '<div class="doc-stamp" aria-hidden="true"><svg viewBox="0 0 100 100" role="presentation">' +
      frame + text + '</svg></div>';
  }

  /* ------------------------------------------------------------- rendering */
  function partyRows(rows) {
    return rows.map((row) => {
      const label = row[0];
      const value = row[1];
      return '<div class="party-row"><dt>' + label + '</dt><dd class="' + (value ? '' : 'is-muted') + '">' +
        (value ? esc(value) : '—') + '</dd></div>';
    }).join('');
  }

  function renderDocTo(el, s) {
    if (!el) return;
    const d = DOC[s.docType];
    const c = calculate(s);
    const isReceipt = s.docType === 'receipt';

    const vatNote = s.vat === 'inclusive' ? '부가세 포함' : (s.vat === 'exempt' ? '면세' : '');
    const metaThird = s.docType === 'quote'
      ? '<div class="doc-meta-item"><dt>유효기간</dt><dd>' + esc(fmtDate(s.validUntil)) + '</dd></div>'
      : '<div class="doc-meta-item"><dt>부가세</dt><dd>' + VAT_LABEL[s.vat] + '</dd></div>';

    const supplierRows = partyRows([
      ['상호', s.supplier.name],
      ['대표', s.supplier.ceo],
      ['사업자', s.supplier.biz],
      ['주소', s.supplier.addr],
      ['연락처', s.supplier.tel],
      ['이메일', s.supplier.email]
    ]);
    const clientRows = partyRows([
      ['상호', s.client.name],
      ['대표', s.client.ceo],
      ['사업자', s.client.biz],
      ['주소', s.client.addr],
      ['연락처', s.client.tel],
      ['이메일', s.client.email]
    ]);

    const tableHead = '<thead><tr>' +
      '<th class="c-name">품명</th>' +
      (isReceipt ? '' : '<th class="c-spec">규격</th>') +
      '<th class="c-qty">수량</th>' +
      '<th class="c-price">단가</th>' +
      '<th class="c-amount">금액</th>' +
      '</tr></thead>';

    const bodyRows = s.items.map((it, i) => {
      const qtyNum = Math.max(0, toNum(it.qty));
      const qtyText = qtyNum % 1 === 0 ? String(qtyNum) : String(Math.round(qtyNum * 100) / 100);
      return '<tr>' +
        '<td class="c-name">' + (it.name ? esc(it.name) : '&nbsp;') + '</td>' +
        (isReceipt ? '' : '<td class="c-spec">' + (it.spec ? esc(it.spec) : '&nbsp;') + '</td>') +
        '<td class="num c-qty">' + esc(qtyText) + '</td>' +
        '<td class="num c-price">' + won(toNum(it.unitPrice)) + '</td>' +
        '<td class="num c-amount">' + won(c.lines[i]) + '</td>' +
        '</tr>';
    }).join('');

    const emptyCount = Math.max(0, 6 - s.items.length);
    let emptyRows = '';
    for (let i = 0; i < emptyCount; i += 1) {
      emptyRows += '<tr class="empty"><td class="c-name">&nbsp;</td>' +
        (isReceipt ? '' : '<td class="c-spec">&nbsp;</td>') +
        '<td class="num c-qty">&nbsp;</td><td class="num c-price">&nbsp;</td><td class="num c-amount">&nbsp;</td></tr>';
    }

    const totalWords = '일금 ' + koreanAmount(c.total) + '원정';
    const banner = '<div class="doc-banner">' +
      '<span class="doc-banner-label">합계금액</span>' +
      '<span class="doc-banner-words">' + esc(totalWords) +
      (vatNote ? '<span class="vat-note">' + vatNote + '</span>' : '') + '</span>' +
      '<span class="doc-banner-num">₩' + won(c.total) + '</span>' +
      '</div>';

    const totals = '<div class="doc-totals">' +
      '<div class="doc-total-row"><span>공급가액</span><b>' + won(c.supply) + '</b></div>' +
      '<div class="doc-total-row"><span>부가세' + (vatNote ? ' (' + vatNote + ')' : '') + '</span><b>' + won(c.vat) + '</b></div>' +
      '<div class="doc-total-row is-grand"><span>합계금액</span><b>₩' + won(c.total) + '</b></div>' +
      '</div>';

    let pay = '';
    if (s.split.enabled && !isReceipt && c.total > 0) {
      const parts = splitAmounts(s, c.total);
      pay = '<div class="doc-pay"><div class="doc-pay-head">지급 조건 · 분할 납부</div><div class="doc-pay-grid">' +
        '<div class="doc-pay-cell"><span>계약금 ' + (Number(s.split.deposit) || 0) + '%</span><b>' + won(parts.deposit) + '원</b></div>' +
        '<div class="doc-pay-cell"><span>중도금 ' + (Number(s.split.interim) || 0) + '%</span><b>' + won(parts.interim) + '원</b></div>' +
        '<div class="doc-pay-cell"><span>잔금 ' + (Number(s.split.balance) || 0) + '%</span><b>' + won(parts.balance) + '원</b></div>' +
        '</div></div>';
    }

    const note = '<div class="doc-note"><dt>비고</dt><dd>' + (s.note ? esc(s.note) : '—') + '</dd></div>' +
      (s.supplier.account ? '<div class="doc-bank"><span>입금 계좌</span>' + esc(s.supplier.account) + '</div>' : '');

    let sign = '';
    if (isReceipt) {
      sign = '<div class="doc-issuer"><span>영수자</span><b>' + esc(s.supplier.name || '—') + '</b>' +
        (s.supplier.ceo ? '<span>대표 ' + esc(s.supplier.ceo) + '</span>' : '') +
        '<span class="seal-mark">(인)</span></div>';
    } else if (s.docType === 'statement') {
      sign = '<div class="doc-sign-grid">' +
        '<div class="doc-sign-box"><span>공급자</span><b>' + esc(s.supplier.name || '—') + '</b><span>(인)</span></div>' +
        '<div class="doc-sign-box"><span>공급받는자</span><b>' + esc(s.client.name || '—') + '</b><span>(인)</span></div>' +
        '</div>';
    } else {
      sign = '<div class="doc-issuer"><span>발행자</span><b>' + esc(s.supplier.name || '—') + '</b>' +
        (s.supplier.ceo ? '<span>대표 ' + esc(s.supplier.ceo) + '</span>' : '') +
        '<span class="seal-mark">(인)</span></div>';
    }

    const hasStamp = !!(sealChars(s.stamp.text || s.supplier.name).length);

    el.className = 'paper paper--' + s.docType;
    el.innerHTML = '<div class="doc-body">' +
      '<h1 class="doc-title">' + d.title + '</h1>' +
      '<dl class="doc-meta">' +
        '<div class="doc-meta-item"><dt>' + d.numberLabel + '</dt><dd>' + esc(s.number || '—') + '</dd></div>' +
        '<div class="doc-meta-item"><dt>' + d.dateLabel + '</dt><dd>' + esc(fmtDate(s.date)) + '</dd></div>' +
        metaThird +
      '</dl>' +
      '<div class="doc-parties">' +
        '<div class="party party--supplier"><div class="party-head">공급자</div><dl class="party-body">' + supplierRows + '</dl>' +
          (hasStamp ? stampSVG(s) : '') + '</div>' +
        '<div class="party party--client"><div class="party-head">' + d.clientHead + '</div><dl class="party-body">' + clientRows + '</dl></div>' +
      '</div>' +
      banner +
      '<table class="doc-table">' + tableHead + '<tbody>' + bodyRows + emptyRows + '</tbody></table>' +
      totals +
      pay +
      note +
      '<div class="doc-signoff">' +
        '<p class="doc-legal">' + d.legal(s) + '</p>' +
        sign +
      '</div>' +
      '<div class="doc-foot"><span>본 양식은 거래 확인용이며 세금계산서를 대체하지 않습니다.</span><span><b>견적모아</b> · QuoteCraft</span></div>' +
      '</div>';
  }

  function renderDocument() {
    if (!state) return;
    renderDocTo($('#paper'), state);
    fitPaper();
  }

  function fitPaper() {
    const stage = $('#paperStage');
    const scaler = $('#paperScaler');
    if (!stage || !scaler || viewerMode) return;
    const style = getComputedStyle(stage);
    const padX = parseFloat(style.paddingLeft || '0') + parseFloat(style.paddingRight || '0');
    const avail = stage.clientWidth - padX;
    if (avail <= 0) return;
    let zoom = avail / PAPER_W;
    zoom = Math.max(0.32, Math.min(1, zoom));
    scaler.style.zoom = zoom.toFixed(4);
  }

  function fitViewer() {
    const stage = $('#viewerStage');
    const scaler = $('#viewerScaler');
    if (!stage || !scaler) return;
    const avail = Math.min(stage.clientWidth, window.innerWidth) - 36;
    const zoom = Math.max(0.3, Math.min(1, avail / PAPER_W));
    scaler.style.zoom = zoom.toFixed(4);
  }

  /* --------------------------------------------------------------- editor */
  function syncEditor() {
    $('#docNumber').value = state.number;
    $('#docDate').value = state.date;
    $('#validUntil').value = state.validUntil;
    $('#supName').value = state.supplier.name;
    $('#supCeo').value = state.supplier.ceo;
    $('#supBiz').value = state.supplier.biz;
    $('#supAddr').value = state.supplier.addr;
    $('#supTel').value = state.supplier.tel;
    $('#supEmail').value = state.supplier.email;
    $('#supAccount').value = state.supplier.account;
    $('#cliName').value = state.client.name;
    $('#cliCeo').value = state.client.ceo;
    $('#cliBiz').value = state.client.biz;
    $('#cliAddr').value = state.client.addr;
    $('#cliTel').value = state.client.tel;
    $('#cliEmail').value = state.client.email;
    $('#note').value = state.note;
    $('#splitToggle').checked = state.split.enabled;
    $('#splitFields').hidden = !state.split.enabled;
    $('#splitDeposit').value = state.split.deposit;
    $('#splitInterim').value = state.split.interim;
    $('#splitBalance').value = state.split.balance;
    $('#stampText').value = state.stamp.text;
    syncDocTypeUI();
    syncVatUI();
    syncStampUI();
    renderItems();
    recalc();
    renderDocument();
    updateSampleNote();
    updateQuotaUI();
  }

  function syncDocTypeUI() {
    $$('[data-doctype]').forEach((btn) => {
      const on = btn.dataset.doctype === state.docType;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('#dateLabel').textContent = DOC[state.docType].dateLabel;
    $('#validWrap').hidden = state.docType !== 'quote';
    $('#clientHeadHint').textContent = state.docType === 'receipt' ? '영수 대상' : '회사·개인 모두 가능';
  }

  function syncVatUI() {
    $$('[data-vat]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.vat === state.vat);
    });
  }

  function syncStampUI() {
    $$('[data-stamp-shape]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.stampShape === state.stamp.shape);
      btn.classList.toggle('is-locked', !isPro());
    });
    const input = $('#stampText');
    if (input) {
      input.readOnly = !isPro();
      input.placeholder = isPro() ? '비우면 상호에서 자동' : 'PRO에서 직접 지정';
    }
  }

  function renderItems() {
    const list = $('#itemList');
    if (!list) return;
    list.innerHTML = state.items.map((it, i) => {
      const amount = Math.round(Math.max(0, toNum(it.qty)) * Math.max(0, toNum(it.unitPrice)));
      return '<div class="item-row" data-id="' + esc(it.id) + '">' +
        '<div class="drag-handle" draggable="true" role="button" tabindex="-1" aria-label="드래그해서 순서 변경" title="드래그해서 순서 변경">⠿</div>' +
        '<div class="item-body">' +
          '<div class="item-top">' +
            '<input class="i-name" type="text" value="' + esc(it.name) + '" placeholder="품명 (예: 반응형 UI 디자인)" aria-label="' + (i + 1) + '번째 품명">' +
            '<input class="i-spec" type="text" value="' + esc(it.spec) + '" placeholder="규격" aria-label="' + (i + 1) + '번째 규격">' +
          '</div>' +
          '<div class="item-bottom">' +
            '<label class="mini"><span>수량</span><input class="i-qty" type="text" inputmode="decimal" value="' + esc(it.qty) + '" aria-label="수량"></label>' +
            '<span class="op">×</span>' +
            '<label class="mini"><span>단가</span><input class="i-price" type="text" inputmode="numeric" value="' + (it.unitPrice === '' ? '' : esc(won(toNum(it.unitPrice)))) + '" aria-label="단가"></label>' +
            '<span class="op">=</span>' +
            '<span class="i-amount"><b class="amt">' + won(amount) + '</b><span>원</span></span>' +
            '<div class="row-actions">' +
              '<button type="button" class="icon-btn i-up" aria-label="위로 이동"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
              '<button type="button" class="icon-btn i-down" aria-label="아래로 이동"' + (i === state.items.length - 1 ? ' disabled' : '') + '>↓</button>' +
              '<button type="button" class="icon-btn i-del" aria-label="품목 삭제">✕</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
    $('#itemCount').textContent = state.items.length;
  }

  function updateRowAmount(row) {
    if (!row) return;
    const it = state.items.find((item) => item.id === row.dataset.id);
    if (!it) return;
    const amount = Math.round(Math.max(0, toNum(it.qty)) * Math.max(0, toNum(it.unitPrice)));
    const el = row.querySelector('.amt');
    if (el) el.textContent = won(amount);
  }

  function recalc() {
    const c = calculate(state);
    $('#calcSupply').textContent = won(c.supply) + '원';
    $('#calcVat').textContent = won(c.vat) + '원';
    $('#calcTotal').textContent = won(c.total) + '원';
    $('#calcWords').textContent = '일금 ' + koreanAmount(c.total) + '원정';
    $('#calcVatLabel').textContent = state.vat === 'exempt' ? '부가세 (면세)' : (state.vat === 'inclusive' ? '부가세 (포함)' : '부가세');

    const parts = splitAmounts(state, c.total);
    $('#splitDepositAmt').textContent = won(parts.deposit) + '원';
    $('#splitInterimAmt').textContent = won(parts.interim) + '원';
    $('#splitBalanceAmt').textContent = won(parts.balance) + '원';
    const sum = (Number(state.split.deposit) || 0) + (Number(state.split.interim) || 0) + (Number(state.split.balance) || 0);
    const sumEl = $('#splitSum');
    if (sum === 100) {
      sumEl.textContent = '합계 100%';
      sumEl.classList.remove('is-warn');
    } else {
      sumEl.textContent = '합계 ' + sum + '% — 100%로 맞춰 주세요';
      sumEl.classList.add('is-warn');
    }
  }

  function onEdit() {
    markEdited();
    recalc();
    renderDocument();
    saveDraftSoon();
  }

  function markEdited() {
    if (state.isSample) {
      state.isSample = false;
      updateSampleNote();
    }
  }

  function updateSampleNote() {
    const el = $('#sampleNote');
    if (el) el.hidden = !state.isSample;
  }

  /* ---------------------------------------------------------- draft saving */
  function saveDraft() {
    safeSet(DRAFT_KEY, JSON.stringify(state));
  }

  function setSaveState(mode) {
    const el = $('#saveState');
    if (!el) return;
    el.classList.toggle('saving', mode === 'saving');
    el.classList.toggle('saved', mode === 'saved');
    el.textContent = mode === 'saving' ? '저장 중…' : (mode === 'saved' ? '저장됨' : '초안 자동 저장');
  }

  function saveDraftSoon() {
    setSaveState('saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveDraft();
      setSaveState('saved');
    }, 400);
  }

  function loadDraft() {
    const raw = safeGet(DRAFT_KEY);
    if (!raw) return null;
    try { return normalizeState(JSON.parse(raw)); } catch (e) { return null; }
  }

  /* ------------------------------------------------------------ pro & quota */
  function isPro() {
    return safeGet(PRO_KEY) === '1';
  }

  function setPro(on) {
    safeSet(PRO_KEY, on ? '1' : '0');
    syncStampUI();
    updateQuotaUI();
  }

  function loadQuota() {
    let q = null;
    try { q = JSON.parse(safeGet(QUOTA_KEY) || 'null'); } catch (e) { q = null; }
    const m = monthKey();
    if (!q || q.month !== m || !Array.isArray(q.issued)) q = { month: m, issued: [] };
    return q;
  }

  function saveQuota(q) {
    safeSet(QUOTA_KEY, JSON.stringify(q));
  }

  function updateQuotaUI() {
    const pill = $('#quotaPill');
    const text = $('#quotaText');
    if (!pill || !text) return;
    const q = loadQuota();
    const used = Math.min(q.issued.length, FREE_LIMIT);
    if (isPro()) {
      text.textContent = 'PRO · 무제한';
      pill.classList.add('is-pro');
      pill.classList.remove('is-full');
    } else {
      text.textContent = '무료 ' + used + ' / ' + FREE_LIMIT + '건';
      pill.classList.remove('is-pro');
      pill.classList.toggle('is-full', used >= FREE_LIMIT);
    }
    const proBtn = $('#proBtn');
    if (proBtn) proBtn.textContent = isPro() ? 'PRO 체험 중' : 'Pro 업그레이드';
  }

  function issue() {
    if (isPro()) return { ok: true };
    const q = loadQuota();
    const key = String(state.number || '').trim() || '(문서번호 없음)';
    if (q.issued.indexOf(key) >= 0) return { ok: true };
    if (q.issued.length >= FREE_LIMIT) {
      openPro('quota');
      return { ok: false };
    }
    q.issued.push(key);
    saveQuota(q);
    updateQuotaUI();
    return { ok: true };
  }

  /* ---------------------------------------------------------------- modals */
  function openModal(modal) {
    if (!modal) return;
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    const target = modal.querySelector('.modal-card .btn, .modal-card button');
    if (target) target.focus();
  }

  function closeModal(modal) {
    if (!modal) return;
    modal.hidden = true;
    document.body.style.overflow = '';
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  }

  function openPro(reason) {
    const note = $('#proQuotaNote');
    const btn = $('#demoProBtn');
    if (note) {
      if (reason === 'quota') {
        note.hidden = false;
        note.textContent = '이번 달 무료 ' + FREE_LIMIT + '건을 모두 사용했어요. 데모 Pro를 켜면 바로 계속 발행할 수 있습니다.';
      } else {
        note.hidden = true;
        note.textContent = '';
      }
    }
    if (btn) {
      btn.textContent = isPro() ? '데모 Pro 끄기' : '데모용으로 Pro 체험하기';
      btn.className = isPro() ? 'btn btn-ghost btn-block' : 'btn btn-primary btn-block';
    }
    openModal($('#proModal'));
  }

  function toast(message) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, 2600);
  }

  /* -------------------------------------------------------- share encoding */
  function bytesToB64url(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64urlToBytes(value) {
    let s = String(value).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  function packState(s) {
    return {
      v: 1,
      t: s.docType,
      no: s.number,
      d: s.date,
      vd: s.validUntil,
      s: [s.supplier.name, s.supplier.ceo, s.supplier.biz, s.supplier.addr, s.supplier.tel, s.supplier.email, s.supplier.account],
      c: [s.client.name, s.client.ceo, s.client.biz, s.client.addr, s.client.tel, s.client.email],
      i: s.items.map((it) => [it.name, it.spec, String(it.qty), String(it.unitPrice)]),
      v: s.vat,
      n: s.note,
      p: s.split.enabled ? [Number(s.split.deposit) || 0, Number(s.split.interim) || 0, Number(s.split.balance) || 0] : 0,
      st: [s.stamp.shape, s.stamp.text]
    };
  }

  function unpackState(u) {
    if (!u || typeof u !== 'object') throw new Error('empty');
    const base = baseState(u.t);
    const s = base;
    s.docType = DOC[u.t] ? u.t : 'quote';
    s.number = str(u.no, 60) || base.number;
    s.date = isIsoDate(u.d) ? u.d : base.date;
    s.validUntil = isIsoDate(u.vd) ? u.vd : addDays(s.date, 14);
    const sup = Array.isArray(u.s) ? u.s : [];
    const cli = Array.isArray(u.c) ? u.c : [];
    s.supplier = {
      name: str(sup[0], 200), ceo: str(sup[1], 60), biz: str(sup[2], 40),
      addr: str(sup[3], 200), tel: str(sup[4], 60), email: str(sup[5], 120), account: str(sup[6], 160)
    };
    s.client = {
      name: str(cli[0], 200), ceo: str(cli[1], 60), biz: str(cli[2], 40),
      addr: str(cli[3], 200), tel: str(cli[4], 60), email: str(cli[5], 120)
    };
    s.items = Array.isArray(u.i) && u.i.length
      ? u.i.slice(0, 60).map((row) => ({
        id: uid(),
        name: str(row && row[0], 200),
        spec: str(row && row[1], 80),
        qty: str(row && row[2], 20) || '1',
        unitPrice: str(row && row[3], 20)
      }))
      : [emptyItem()];
    s.vat = ['exclusive', 'inclusive', 'exempt'].indexOf(u.v) >= 0 ? u.v : 'exclusive';
    s.note = str(u.n, 2000);
    if (Array.isArray(u.p) && u.p.length === 3) {
      s.split = {
        enabled: true,
        deposit: Math.max(0, Math.min(100, Number(u.p[0]) || 0)),
        interim: Math.max(0, Math.min(100, Number(u.p[1]) || 0)),
        balance: Math.max(0, Math.min(100, Number(u.p[2]) || 0))
      };
    } else {
      s.split = { enabled: false, deposit: 30, interim: 40, balance: 30 };
    }
    const st = Array.isArray(u.st) ? u.st : [];
    s.stamp = {
      shape: ['circle', 'square', 'oval'].indexOf(st[0]) >= 0 ? st[0] : 'circle',
      text: str(st[1], 4)
    };
    s.isSample = false;
    return s;
  }

  async function encodeState(s) {
    const json = JSON.stringify(packState(s));
    const bytes = new TextEncoder().encode(json);
    if (typeof CompressionStream === 'function') {
      try {
        const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
        const buffer = await new Response(stream).arrayBuffer();
        return 'z' + bytesToB64url(new Uint8Array(buffer));
      } catch (e) { /* fall through to plain base64 */ }
    }
    return 'b' + bytesToB64url(bytes);
  }

  async function decodeState(payload) {
    if (!payload) throw new Error('empty');
    const kind = payload.charAt(0);
    const bytes = b64urlToBytes(payload.slice(1));
    if (kind === 'z') {
      if (typeof DecompressionStream !== 'function') throw new Error('unsupported');
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      const buffer = await new Response(stream).arrayBuffer();
      return JSON.parse(new TextDecoder().decode(buffer));
    }
    if (kind === 'b') {
      return JSON.parse(new TextDecoder().decode(bytes));
    }
    throw new Error('unknown');
  }

  function shareURL(payload) {
    return location.href.split('#')[0] + '#q=' + payload;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fall through */ }
    try {
      const input = $('#shareLink');
      if (!input) return false;
      input.focus();
      input.select();
      input.setSelectionRange(0, input.value.length);
      return document.execCommand('copy');
    } catch (e) {
      return false;
    }
  }

  /* ------------------------------------------------------------- documents */
  function setDocType(type, silent) {
    if (!DOC[type] || state.docType === type) return;
    state.docType = type;
    if (/^[QTR]-/.test(state.number)) {
      state.number = state.number.replace(/^[QTR]-/, DOC[type].prefix + '-');
    }
    if (!String(state.number || '').trim()) {
      state.number = DOC[type].prefix + '-' + state.date.replace(/-/g, '') + '-001';
    }
    $('#docNumber').value = state.number;
    syncDocTypeUI();
    markEdited();
    recalc();
    renderDocument();
    saveDraftSoon();
    if (!silent) {
      const msg = type === 'quote' ? '견적서로 바꿨습니다'
        : (type === 'statement' ? '거래명세서로 바꿨습니다' : '영수증으로 바꿨습니다');
      toast(msg);
    }
  }

  function applyPreset(key) {
    if (key === 'blank') {
      state = baseState(state ? state.docType : 'quote');
      toast('빈 문서로 시작합니다');
    } else {
      const preset = PRESETS[key];
      if (!preset) return;
      const next = baseState(state ? state.docType : 'quote');
      next.number = DOC[next.docType].prefix + '-' + isoToday().replace(/-/g, '') + '-001';
      applyPresetData(next, preset);
      next.isSample = true;
      state = next;
      toast(preset.label + ' 샘플을 불러왔습니다 — 칸을 눌러 고쳐 보세요');
    }
    syncEditor();
    saveDraft();
    setSaveState('saved');
    if (location.hash) {
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    }
  }

  function convertToStatement() {
    if (!isPro()) { openPro('feature'); return; }
    if (state.docType === 'statement') { toast('이미 거래명세서입니다'); return; }
    if (state.docType !== 'quote') { toast('견적서에서만 1클릭 전환할 수 있어요'); return; }
    state.docType = 'statement';
    state.number = state.number.replace(/^Q-/, 'T-');
    $('#docNumber').value = state.number;
    syncDocTypeUI();
    markEdited();
    recalc();
    renderDocument();
    saveDraftSoon();
    toast('견적서를 거래명세서로 전환했습니다 — 내용은 그대로예요');
  }

  function resetAll() {
    if (!window.confirm('작성 중인 내용을 모두 지우고 빈 문서로 시작할까요?')) return;
    state = baseState('quote');
    safeRemove(DRAFT_KEY);
    syncEditor();
    saveDraft();
    toast('모든 내용을 지웠습니다');
  }

  /* ---------------------------------------------------------------- viewer */
  async function initViewer() {
    const hash = location.hash || '';
    if (hash.indexOf('#q=') !== 0) return false;
    viewerMode = true;
    document.body.classList.add('is-viewer');
    const viewer = $('#viewer');
    if (viewer) viewer.hidden = false;

    try {
      const data = await decodeState(hash.slice(3));
      const shared = unpackState(data);
      state = shared;
      renderDocTo($('#viewerPaper'), shared);
      document.title = DOC[shared.docType].short + ' 확인하기 — 견적모아';
      const badge = $('#viewerBadge');
      if (badge) badge.textContent = DOC[shared.docType].short + ' 확인하기';
      $('#viewerMeta').textContent = (shared.number || '') + ' · ' + fmtDate(shared.date) +
        (shared.client.name ? ' · ' + shared.client.name : '');
      $('#viewer').hidden = false;
      fitViewer();
      setTimeout(fitViewer, 120);
      window.addEventListener('resize', debounce(fitViewer, 120));
      return true;
    } catch (e) {
      showViewerError();
      return true;
    }
  }

  function showViewerError() {
    const stage = $('#viewerStage');
    const note = $('.viewer-note');
    const err = $('#viewerError');
    if (stage) stage.hidden = true;
    if (note) note.hidden = true;
    if (err) err.hidden = false;
    const meta = $('#viewerMeta');
    if (meta) meta.textContent = '';
    const badge = $('#viewerBadge');
    if (badge) badge.textContent = '문서 확인하기';
    document.title = '문서를 열 수 없습니다 — 견적모아';
  }

  function leaveViewer() {
    location.href = location.pathname + location.search;
  }

  /* ------------------------------------------------------------- bindings */
  function bindInput(selector, apply) {
    const el = $(selector);
    if (!el) return;
    el.addEventListener('input', () => {
      apply(el.value);
      onEdit();
    });
  }

  function setupDateField(textId, nativeId, key) {
    const text = $('#' + textId);
    const native = $('#' + nativeId);
    const btn = document.querySelector('[data-date-for="' + textId + '"]');
    if (!text || !native || !btn) return;

    btn.addEventListener('click', () => {
      native.value = isIsoDate(text.value) ? text.value : (isIsoDate(state[key]) ? state[key] : isoToday());
      if (typeof native.showPicker === 'function') {
        try { native.showPicker(); return; } catch (e) { /* fall back to click */ }
      }
      native.focus();
      native.click();
    });

    native.addEventListener('change', () => {
      if (!isIsoDate(native.value)) return;
      state[key] = native.value;
      text.value = native.value;
      onEdit();
    });

    text.addEventListener('blur', () => {
      const normalized = normalizeDateInput(text.value);
      if (normalized) {
        const changed = state[key] !== normalized;
        text.value = normalized;
        state[key] = normalized;
        if (changed) onEdit();
      } else if (text.value.trim() === '') {
        text.value = state[key] || '';
      } else {
        text.value = state[key] || '';
      }
    });
  }

  function bindEvents() {
    // document fields
    bindInput('#docNumber', (v) => { state.number = v; });
    bindInput('#docDate', (v) => { state.date = v; });
    bindInput('#validUntil', (v) => { state.validUntil = v; });
    bindInput('#supName', (v) => { state.supplier.name = v; });
    bindInput('#supCeo', (v) => { state.supplier.ceo = v; });
    bindInput('#supBiz', (v) => { state.supplier.biz = v; });
    bindInput('#supAddr', (v) => { state.supplier.addr = v; });
    bindInput('#supTel', (v) => { state.supplier.tel = v; });
    bindInput('#supEmail', (v) => { state.supplier.email = v; });
    bindInput('#supAccount', (v) => { state.supplier.account = v; });
    bindInput('#cliName', (v) => { state.client.name = v; });
    bindInput('#cliCeo', (v) => { state.client.ceo = v; });
    bindInput('#cliBiz', (v) => { state.client.biz = v; });
    bindInput('#cliAddr', (v) => { state.client.addr = v; });
    bindInput('#cliTel', (v) => { state.client.tel = v; });
    bindInput('#cliEmail', (v) => { state.client.email = v; });
    bindInput('#note', (v) => { state.note = v; });
    setupDateField('docDate', 'docDateNative', 'date');
    setupDateField('validUntil', 'validUntilNative', 'validUntil');

    // document type
    $$('[data-doctype]').forEach((btn) => {
      btn.addEventListener('click', () => setDocType(btn.dataset.doctype));
    });

    // presets
    $$('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
    });
    const heroSample = $('#heroSample');
    if (heroSample) {
      heroSample.addEventListener('click', () => {
        applyPreset('it');
        const app = $('#app');
        if (app) app.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
    const sampleClose = $('#sampleNoteClose');
    if (sampleClose) {
      sampleClose.addEventListener('click', () => {
        state.isSample = false;
        updateSampleNote();
        saveDraftSoon();
      });
    }

    // vat
    $$('[data-vat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.vat = btn.dataset.vat;
        syncVatUI();
        markEdited();
        recalc();
        renderDocument();
        saveDraftSoon();
      });
    });

    // split
    const splitToggle = $('#splitToggle');
    if (splitToggle) {
      splitToggle.addEventListener('change', () => {
        state.split.enabled = splitToggle.checked;
        $('#splitFields').hidden = !splitToggle.checked;
        markEdited();
        recalc();
        renderDocument();
        saveDraftSoon();
      });
    }
    [['#splitDeposit', 'deposit'], ['#splitInterim', 'interim'], ['#splitBalance', 'balance']].forEach((pair) => {
      const el = $(pair[0]);
      if (!el) return;
      el.addEventListener('input', () => {
        const v = Math.max(0, Math.min(100, Number(el.value) || 0));
        state.split[pair[1]] = v;
        markEdited();
        recalc();
        renderDocument();
        saveDraftSoon();
      });
    });

    // stamp tools (Pro)
    $$('[data-stamp-shape]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!isPro()) { openPro('feature'); return; }
        state.stamp.shape = btn.dataset.stampShape;
        syncStampUI();
        markEdited();
        renderDocument();
        saveDraftSoon();
      });
    });
    const stampText = $('#stampText');
    if (stampText) {
      stampText.addEventListener('click', () => { if (!isPro()) openPro('feature'); });
      stampText.addEventListener('input', () => {
        if (!isPro()) { stampText.value = ''; return; }
        state.stamp.text = stampText.value.slice(0, 4);
        markEdited();
        renderDocument();
        saveDraftSoon();
      });
    }

    // items
    const itemList = $('#itemList');
    if (itemList) {
      itemList.addEventListener('input', (e) => {
        const row = e.target.closest('.item-row');
        if (!row) return;
        const it = state.items.find((item) => item.id === row.dataset.id);
        if (!it) return;
        if (e.target.classList.contains('i-name')) it.name = e.target.value;
        else if (e.target.classList.contains('i-spec')) it.spec = e.target.value;
        else if (e.target.classList.contains('i-qty')) it.qty = e.target.value;
        else if (e.target.classList.contains('i-price')) it.unitPrice = e.target.value;
        else return;
        updateRowAmount(row);
        markEdited();
        recalc();
        renderDocument();
        saveDraftSoon();
      });

      itemList.addEventListener('focusout', (e) => {
        const input = e.target;
        if (!input.classList) return;
        const row = input.closest('.item-row');
        if (!row) return;
        const it = state.items.find((item) => item.id === row.dataset.id);
        if (!it) return;
        if (input.classList.contains('i-price')) {
          const n = Math.max(0, toNum(input.value));
          input.value = n ? won(n) : '';
          it.unitPrice = n ? String(n) : '';
          updateRowAmount(row);
          recalc();
          renderDocument();
          saveDraftSoon();
        } else if (input.classList.contains('i-qty')) {
          input.value = String(input.value).replace(/,/g, '.').replace(/\.$/, '');
          it.qty = input.value;
        }
      });

      itemList.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        const row = btn.closest('.item-row');
        if (!row) return;
        const idx = state.items.findIndex((item) => item.id === row.dataset.id);
        if (idx < 0) return;
        if (btn.classList.contains('i-del')) {
          state.items.splice(idx, 1);
          if (!state.items.length) state.items.push(emptyItem());
        } else if (btn.classList.contains('i-up') && idx > 0) {
          const tmp = state.items[idx - 1];
          state.items[idx - 1] = state.items[idx];
          state.items[idx] = tmp;
        } else if (btn.classList.contains('i-down') && idx < state.items.length - 1) {
          const tmp = state.items[idx + 1];
          state.items[idx + 1] = state.items[idx];
          state.items[idx] = tmp;
        } else {
          return;
        }
        renderItems();
        markEdited();
        recalc();
        renderDocument();
        saveDraftSoon();
      });

      // drag & drop reorder
      itemList.addEventListener('dragstart', (e) => {
        const handle = e.target.closest('.drag-handle');
        if (!handle) { e.preventDefault(); return; }
        const row = handle.closest('.item-row');
        dragId = row.dataset.id;
        row.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', dragId);
        }
      });
      itemList.addEventListener('dragover', (e) => {
        const row = e.target.closest('.item-row');
        if (!row || row.dataset.id === dragId) return;
        e.preventDefault();
        $$('.item-row', itemList).forEach((r) => r.classList.toggle('drag-over', r === row));
      });
      itemList.addEventListener('dragleave', (e) => {
        const row = e.target.closest('.item-row');
        if (row) row.classList.remove('drag-over');
      });
      itemList.addEventListener('drop', (e) => {
        e.preventDefault();
        const row = e.target.closest('.item-row');
        if (!row || !dragId || row.dataset.id === dragId) return;
        const from = state.items.findIndex((item) => item.id === dragId);
        const to = state.items.findIndex((item) => item.id === row.dataset.id);
        if (from < 0 || to < 0) return;
        const moved = state.items.splice(from, 1)[0];
        state.items.splice(to, 0, moved);
        dragId = null;
        renderItems();
        markEdited();
        recalc();
        renderDocument();
        saveDraftSoon();
      });
      itemList.addEventListener('dragend', () => {
        dragId = null;
        $$('.item-row', itemList).forEach((r) => r.classList.remove('dragging', 'drag-over'));
      });
    }

    const addBtn = $('#addItemBtn');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        const item = emptyItem('1');
        state.items.push(item);
        renderItems();
        const rows = $$('.item-row', itemList);
        const last = rows[rows.length - 1];
        if (last) {
          last.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const nameInput = last.querySelector('.i-name');
          if (nameInput) setTimeout(() => nameInput.focus(), 60);
        }
        markEdited();
        recalc();
        renderDocument();
        saveDraftSoon();
      });
    }

    // action buttons
    const shareBtn = $('#shareBtn');
    if (shareBtn) {
      shareBtn.addEventListener('click', async () => {
        const res = issue();
        if (!res.ok) return;
        shareBtn.disabled = true;
        try {
          const payload = await encodeState(state);
          const url = shareURL(payload);
          const input = $('#shareLink');
          input.value = url;
          openModal($('#shareModal'));
          requestAnimationFrame(() => { input.scrollLeft = 0; });
          const copied = await copyText(url);
          toast(copied ? '공유 링크를 복사했습니다' : '공유 링크가 만들어졌습니다 — 복사 버튼을 눌러 주세요');
        } catch (e) {
          toast('공유 링크를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.');
        } finally {
          shareBtn.disabled = false;
        }
      });
    }

    const copyLinkBtn = $('#copyLinkBtn');
    if (copyLinkBtn) {
      copyLinkBtn.addEventListener('click', async () => {
        const input = $('#shareLink');
        const ok = await copyText(input.value);
        if (!ok && input) { input.focus(); input.select(); }
        toast(ok ? '링크를 복사했습니다' : '링크를 직접 선택해 복사해 주세요');
      });
    }

    const openShareBtn = $('#openShareBtn');
    if (openShareBtn) {
      openShareBtn.addEventListener('click', () => {
        const url = $('#shareLink').value;
        if (!url) return;
        const win = window.open(url, '_blank', 'noopener');
        if (!win) toast('팝업이 차단되었습니다 — 링크를 복사해 새 탭에 붙여 넣어 주세요');
      });
    }

    const printBtn = $('#printBtn');
    if (printBtn) {
      printBtn.addEventListener('click', () => {
        const res = issue();
        if (!res.ok) return;
        window.print();
      });
    }

    $$('[data-open-pro]').forEach((btn) => {
      btn.addEventListener('click', () => openPro());
    });

    const demoProBtn = $('#demoProBtn');
    if (demoProBtn) {
      demoProBtn.addEventListener('click', () => {
        if (isPro()) {
          setPro(false);
          closeModal($('#proModal'));
          toast('데모 Pro를 껐습니다');
        } else {
          setPro(true);
          closeModal($('#proModal'));
          toast('데모 Pro가 켜졌습니다 — 이 브라우저에서만 적용됩니다');
        }
      });
    }

    const convertBtn = $('#convertBtn');
    if (convertBtn) {
      convertBtn.addEventListener('click', convertToStatement);
    }

    const resetBtn = $('#resetBtn');
    if (resetBtn) resetBtn.addEventListener('click', resetAll);

    // modal close
    $$('.modal').forEach((modal) => {
      $$('[data-close]', modal).forEach((el) => {
        el.addEventListener('click', () => closeModal(modal));
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        $$('.modal').forEach((modal) => { if (!modal.hidden) closeModal(modal); });
      }
    });

    // mobile tabs
    $$('#mobileTabs button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = btn.dataset.view;
        document.body.classList.toggle('mobile-preview', view === 'preview');
        $$('#mobileTabs button').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        if (view === 'preview') {
          const app = $('#app');
          if (app) window.scrollTo({ top: app.offsetTop - 66, behavior: 'smooth' });
          setTimeout(fitPaper, 120);
          setTimeout(fitPaper, 400);
        }
      });
    });

    // viewer actions
    const viewerPrint = $('#viewerPrintBtn');
    if (viewerPrint) viewerPrint.addEventListener('click', () => window.print());
    ['#viewerNewBtn', '#viewerErrorBtn'].forEach((sel) => {
      const btn = $(sel);
      if (btn) btn.addEventListener('click', leaveViewer);
    });

    // keep paper fitted
    window.addEventListener('resize', debounce(() => { fitPaper(); fitViewer(); }, 140));
    window.addEventListener('hashchange', () => {
      if (location.hash.indexOf('#q=') === 0) location.reload();
    });
    window.addEventListener('load', () => { fitPaper(); fitViewer(); });
    if (typeof ResizeObserver === 'function') {
      const stage = $('#paperStage');
      if (stage) new ResizeObserver(debounce(fitPaper, 60)).observe(stage);
      const vStage = $('#viewerStage');
      if (vStage) new ResizeObserver(debounce(fitViewer, 60)).observe(vStage);
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !viewerMode) {
        clearTimeout(saveTimer);
        saveDraft();
      }
    });
    window.addEventListener('beforeunload', () => {
      if (!viewerMode) saveDraft();
    });
  }

  /* ------------------------------------------------------------------ init */
  async function init() {
    bindEvents();
    const inViewer = await initViewer();
    if (inViewer) return;

    const draft = loadDraft();
    state = draft || sampleState();
    syncEditor();
    setSaveState('idle');
    requestAnimationFrame(fitPaper);
    setTimeout(fitPaper, 200);
  }

  init();
})();
