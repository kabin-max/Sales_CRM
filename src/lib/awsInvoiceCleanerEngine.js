/**
 * Pure Client-Side AWS Invoice Cleaner & Recalculator Engine
 * 
 * Runs 100% in the browser (Zero backend, Zero Python, Works on AWS S3 / CloudFront / Vercel):
 * - Extracts text via pdfjs-dist without ArrayBuffer detachment.
 * - Parses AWS line items, discovers accounts, and excludes promotional credits & discounts.
 * - Recalculates subtotal, statutory taxes, and true amount due.
 * - Performs vector stream transformations using pdf-lib and pako (15.1pt row collapse & header shifting).
 * - Generates clean vector expected_invoice.pdf directly as a Blob.
 */

import { PDFDocument, PDFName, PDFDict, PDFArray } from 'pdf-lib';
import * as pako from 'pako';
import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import {
  buildAccountPageMap,
  findForeignAccountLeaks,
  removeForeignRows,
  selectPagesForAccount,
} from './awsInvoiceAccountScope';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Configure pdfjs worker using locally bundled Vite worker asset (Zero external CDN dependency)
if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;
}

// 1. Text Extractor via pdfjs-dist (groups by Y baseline to reconstruct horizontal lines)
export async function extractTextFromPdfInBrowser(pdfBuffer) {
  const pages = await extractPageLinesFromPdf(pdfBuffer);
  return pages.flat().join('\n');
}

/** Text lines per page (top to bottom), grouped by Y baseline. */
export async function extractPageLinesFromPdf(pdfBuffer) {
  const clonedData = new Uint8Array(pdfBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data: clonedData,
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: true
  });
  const pdfDoc = await loadingTask.promise;
  const pages = [];

  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const pageLines = [];
    const page = await pdfDoc.getPage(p);
    const textContent = await page.getTextContent();
    const linesMap = new Map();
    for (const it of textContent.items) {
      if (!it.str) continue;
      const y = Math.round(it.transform[5]);
      if (!linesMap.has(y)) linesMap.set(y, []);
      linesMap.get(y).push(it);
    }
    const sortedYs = Array.from(linesMap.keys()).sort((a, b) => b - a);
    for (const y of sortedYs) {
      const items = linesMap.get(y).sort((a, b) => a.transform[4] - b.transform[4]);
      pageLines.push(items.map(i => i.str).join(' ').trim());
    }
    pages.push(pageLines);
  }

  // pdf.js 6 exposes destroy() on the loading task, not on the document.
  await loadingTask.destroy();
  return pages;
}

// 2. Parse AWS bill text, exclude credits & discounts, and recalculate totals
export function parseAwsBillFromText(rawText, targetFilter = null) {
  const invoiceNumMatch = rawText.match(/Invoice Number:\s*(\d+)/i);
  const invoiceDateMatch = rawText.match(/Invoice Date:\s*([^\n\r]+)/i);
  const periodMatch = rawText.match(/billing period\s*([^\n\r]+)/i);
  const masterAccountMatch = rawText.match(/Account number:?\s*(\d+)/i);
  const billToMatch = rawText.match(/ATTN:\s*([^\r\n]+)/i) || rawText.match(/Bill to Address:\s*[\r\n]+(?:ATTN:\s*)?([^\r\n]+)/i);

  const invoiceNum = invoiceNumMatch ? invoiceNumMatch[1].trim() : '2901087001';
  const invoiceDate = invoiceDateMatch ? invoiceDateMatch[1].trim() : 'November 1, 2026';
  const billingPeriod = periodMatch ? periodMatch[1].trim() : 'October 1 - October 31, 2026';
  const masterAccount = masterAccountMatch ? masterAccountMatch[1].trim() : '477423275654';
  const masterAccountHolder = billToMatch ? billToMatch[1].trim() : 'Consolidated Account';

  // Discover all linked accounts
  const discoveredAccounts = [
    {
      id: 'consolidated',
      name: `${masterAccountHolder} (Consolidated Account)`,
      accountId: masterAccount
    }
  ];

  const linkedSections = rawText.split(/Summary for Linked Account/i);
  if (linkedSections.length > 1) {
    for (let i = 1; i < linkedSections.length; i++) {
      const sec = linkedSections[i];
      const firstLine = sec.trim().split('\n')[0];
      const headerMatch = firstLine.match(/^(.*?)\s*\((\d{12})\)/);
      if (headerMatch) {
        const accName = headerMatch[1].trim();
        const accId = headerMatch[2].trim();
        if (!discoveredAccounts.some(a => a.accountId === accId)) {
          discoveredAccounts.push({
            id: accId,
            name: `${accName} (${accId})`,
            accountId: accId
          });
        }
      }
    }
  }

  const filter = (targetFilter || '').trim().toLowerCase();
  let detailText = '';
  let customerName = '';
  let customerAccountId = '';

  const isSpecificLinked = filter &&
    filter !== 'all' &&
    filter !== 'consolidated' &&
    filter !== masterAccount.toLowerCase();

  if (isSpecificLinked && linkedSections.length > 1) {
    for (let i = 1; i < linkedSections.length; i++) {
      const sec = linkedSections[i];
      const firstLine = sec.trim().split('\n')[0];
      const headerMatch = firstLine.match(/^(.*?)\s*\((\d+)\)/);
      const accName = headerMatch ? headerMatch[1].trim() : 'Linked Account';
      const accId = headerMatch ? headerMatch[2].trim() : '';

      // Exact match only: a partial name match could pick another company's section.
      if (accId === filter || accName.toLowerCase() === filter) {
        const detailSplit = sec.split(/Detail for Linked Account/i);
        detailText = detailSplit[1] || sec;
        customerName = accName;
        customerAccountId = accId;
        break;
      }
    }
  }

  if (!detailText) {
    const consSplit = rawText.split(/Detail for Consolidated Bill/i)[1];
    if (consSplit) {
      detailText = consSplit.split(/LINKED ACCOUNT ALLOCATION|Summary for Linked Account/i)[0];
      customerName = `${masterAccountHolder} (Consolidated Account)`;
      customerAccountId = masterAccount;
    } else if (linkedSections.length > 1) {
      const sec = linkedSections[1];
      const firstLine = sec.trim().split('\n')[0];
      const headerMatch = firstLine.match(/^(.*?)\s*\((\d+)\)/);
      customerName = headerMatch ? headerMatch[1].trim() : 'Linked Account';
      customerAccountId = headerMatch ? headerMatch[2].trim() : '';
      const detailSplit = sec.split(/Detail for Linked Account/i);
      detailText = detailSplit[1] || sec;
    }
  }

  const cleanedDetail = (detailText || rawText)
    .replace(/=== PAGE \d+ ===/g, '')
    .replace(/For line item details[^\n\r]*/gi, '')
    .replace(/\* May include estimated[^\n\r]*/gi, '')
    .replace(/Amazon Web Services, Inc\. is registered under[^\n\r]*/gi, '')
    .replace(/AWS, Inc\. is a "Registered Foreign Supplier"[^\n\r]*/gi, '')
    .replace(/transaction \(as a “Digital Service”\)[^\n\r]*/gi, '')
    .replace(/\*\* This is not a VAT[^\n\r]*/gi, '')
    .replace(/\*\*\*\* Please reference the tax[^\n\r]*/gi, '')
    .replace(/^\s*\d+\s*$/gm, '');

  const lines = cleanedDetail.split('\n').map(l => l.trim()).filter(Boolean);

  const knownServices = [
    'Amazon Rekognition', 'Amazon Simple Storage Service', 'AWS Data Transfer',
    'Amazon Simple Email Service', 'Amazon Virtual Private Cloud',
    'Amazon Elastic Compute Cloud', 'Amazon Route 53', 'AmazonCloudWatch',
    'Amazon S3 Glacier Deep Archive', 'AWS Key Management Service',
    'Amazon CloudFront', 'AWS Secrets Manager', 'Amazon Simple Notification Service',
    'Amazon EC2 Container Registry (ECR)', 'Amazon Elastic File System',
    'AWS Glue', 'Amazon DynamoDB', 'CloudFront Flat-Rate Plans',
    'Amazon Simple Queue Service', 'Amazon Location Service',
    'Amazon Registrar', 'AWS Certificate Manager'
  ];

  const serviceMap = new Map();
  let activeService = null;
  let totalCreditsRemoved = 0;
  let totalDiscountsRemoved = 0;
  let totalTaxPreserved = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    let matchedService = knownServices.find(s =>
      line === s || line.startsWith(s + ' ') || line.startsWith(s + ' USD')
    );

    // Dynamic fallback: any non-item header line immediately followed by "Charges"
    if (!matchedService && i + 1 < lines.length && /^Charges\b/i.test(lines[i + 1])) {
      const lower = line.toLowerCase();
      const isControlLine = [
        'charges', 'credits', 'discount', 'vat', 'gst', 'ct', 'tax', 'estimated',
        'summary for', 'detail for', 'activity by account', 'aws service charges',
        'account ', 'total'
      ].some(k => lower.startsWith(k));
      if (!isControlLine && !/\(\d{12}\)/.test(line)) {
        matchedService = line.replace(/\s+-?USD\s+[\d,]+\.\d+$/i, '').trim();
      }
    }

    if (matchedService) {
      activeService = matchedService;
      if (!serviceMap.has(activeService)) {
        serviceMap.set(activeService, { charges: 0, tax: 0 });
      }
      continue;
    }

    if (activeService) {
      const chargeMatch = line.match(/^Charges\s+USD\s+([\d,]+\.\d+)/i);
      if (chargeMatch) {
        const val = parseFloat(chargeMatch[1].replace(/,/g, ''));
        const curr = serviceMap.get(activeService);
        curr.charges = Math.max(curr.charges, val);
        continue;
      }

      const creditMatch = line.match(/^Credits\s+-USD\s+([\d,]+\.\d+)/i);
      if (creditMatch) {
        totalCreditsRemoved += parseFloat(creditMatch[1].replace(/,/g, ''));
        continue;
      }

      const discountMatch = line.match(/^Discount[^\n\r]*?-USD\s+([\d,]+\.\d+)/i);
      if (discountMatch) {
        totalDiscountsRemoved += parseFloat(discountMatch[1].replace(/,/g, ''));
        continue;
      }

      const taxMatch = line.match(/^(?:VAT\s*\*\*|GST|CT|Tax|Estimated US sales tax)\s+USD\s+([\d,]+\.\d+)/i);
      if (taxMatch) {
        const taxVal = parseFloat(taxMatch[1].replace(/,/g, ''));
        if (taxVal > 0) {
          const curr = serviceMap.get(activeService);
          curr.tax += taxVal;
          totalTaxPreserved += taxVal;
        }
        continue;
      }
    }
  }

  const remainingServices = [];
  let calculatedSubtotal = 0;

  for (const [name, val] of serviceMap.entries()) {
    remainingServices.push({
      name,
      charges: val.charges,
      tax: val.tax,
      total: val.charges + val.tax
    });
    calculatedSubtotal += val.charges;
  }

  // Fallback to Page 1 charges if detail breakdown didn't parse individual line items
  if (calculatedSubtotal === 0) {
    const p1ChargeMatch = rawText.match(/Charges\s+USD\s+([\d,]+\.\d+)/i);
    if (p1ChargeMatch) {
      calculatedSubtotal = parseFloat(p1ChargeMatch[1].replace(/,/g, ''));
    }
  }

  const grandTotal = calculatedSubtotal + totalTaxPreserved;

  return {
    metadata: {
      invoiceNum,
      invoiceDate,
      billingPeriod,
      masterAccount,
      customerName: customerName || masterAccountHolder,
      customerAccountId: customerAccountId || masterAccount
    },
    accounts: discoveredAccounts,
    services: remainingServices,
    summary: {
      subtotal: calculatedSubtotal,
      creditsRemoved: totalCreditsRemoved,
      discountsRemoved: totalDiscountsRemoved,
      tax: totalTaxPreserved,
      grandTotal: grandTotal
    }
  };
}

// 3. Font ToUnicode CMap parser
function parseToUnicode(cdata) {
  const charToHex = {};
  const hexToChar = {};

  const bfcharBlocks = cdata.match(/beginbfchar([\s\S]*?)endbfchar/g) || [];
  for (const block of bfcharBlocks) {
    for (const line of block.split(/\r?\n/)) {
      const m = line.trim().match(/<([0-9a-fA-F]+)>\s+<([0-9a-fA-F]+)>/);
      if (m) {
        const src = m[1].toLowerCase().padStart(4, '0');
        const dst = String.fromCharCode(parseInt(m[2], 16));
        charToHex[dst] = src;
        hexToChar[src] = dst;
      }
    }
  }

  const bfrangeBlocks = cdata.match(/beginbfrange([\s\S]*?)endbfrange/g) || [];
  for (const block of bfrangeBlocks) {
    for (const line of block.split(/\r?\n/)) {
      const m = line.trim().match(/<([0-9a-fA-F]+)>\s+<([0-9a-fA-F]+)>\s+<([0-9a-fA-F]+)>/);
      if (m) {
        const sCode = parseInt(m[1], 16);
        const eCode = parseInt(m[2], 16);
        const dCode = parseInt(m[3], 16);
        for (let c = sCode; c <= eCode; c++) {
          const src = c.toString(16).padStart(4, '0').toLowerCase();
          const dst = String.fromCharCode(dCode + (c - sCode));
          charToHex[dst] = src;
          hexToChar[src] = dst;
        }
      }
    }
  }

  return { charToHex, hexToChar };
}

function getFontMaps(pdfDoc) {
  for (let i = 0; i < pdfDoc.getPageCount(); i++) {
    const page = pdfDoc.getPage(i);
    const resources = page.node.Resources();
    if (!resources) continue;
    const fontDict = resources.get(PDFName.of('Font'));
    if (!fontDict || !(fontDict instanceof PDFDict)) continue;

    for (const [key, fontRef] of fontDict.entries()) {
      const font = pdfDoc.context.lookup(fontRef);
      if (!(font instanceof PDFDict)) continue;
      const toUnicodeRef = font.get(PDFName.of('ToUnicode'));
      if (!toUnicodeRef) continue;
      const toUnicodeStream = pdfDoc.context.lookup(toUnicodeRef);
      if (toUnicodeStream && toUnicodeStream.getContents) {
        let streamBytes = toUnicodeStream.getContents();
        try { streamBytes = pako.inflate(streamBytes); } catch (e) {}
        const cdata = new TextDecoder('latin1').decode(streamBytes);
        const maps = parseToUnicode(cdata);
        if (Object.keys(maps.charToHex).length > 20) return maps;
      }
    }
  }
  return { charToHex: {}, hexToChar: {} };
}

function getXOffset(text, fontSize = 10) {
  const widths = {
    'U': 722, 'S': 667, 'D': 722, ' ': 278,
    '0': 556, '1': 556, '2': 556, '3': 556, '4': 556,
    '5': 556, '6': 556, '7': 556, '8': 556, '9': 556,
    ',': 278, '.': 278, '-': 333
  };
  const totalW = text.split('').reduce((acc, c) => acc + (widths[c] || 556), 0) * (fontSize / 1000.0);
  return Number((131.53 - totalW).toFixed(2));
}

function parsePageRows(stream, charToHex, hexToChar) {
  function dec(h) {
    let s = '';
    for (let i = 0; i < h.length; i += 4) {
      s += hexToChar[h.slice(i, i + 4).toLowerCase()] || '?';
    }
    return s;
  }

  const rowRegex = /q\r?\n1 0 0 1 0\.5 ([\d\.]+) cm[\s\S]*?1 0 0 1 405 \1 cm[\s\S]*?ET\r?\nQ\r?\n/g;
  const rows = [];
  let m;
  while ((m = rowRegex.exec(stream)) !== null) {
    const y = m[1];
    const fullBlock = m[0];
    const marker405 = `1 0 0 1 405 ${y} cm`;
    const pos405 = fullBlock.indexOf(marker405);
    const leftSub = fullBlock.slice(0, pos405);
    const rightSub = fullBlock.slice(pos405);

    const leftHex = Array.from(leftSub.matchAll(/<([0-9a-fA-F]+)>/g)).map(x => x[1]);
    const leftTxt = leftHex.map(dec).join('').trim();
    const rightHex = Array.from(rightSub.matchAll(/<([0-9a-fA-F]+)>/g)).map(x => x[1]);
    const rightTxt = rightHex.map(dec).join('').trim();

    rows.push({
      y,
      yFloat: parseFloat(y),
      start: m.index,
      end: m.index + fullBlock.length,
      leftText: leftTxt,
      rightText: rightTxt,
      block: fullBlock
    });
  }
  return rows;
}

function parseUsdAmount(text) {
  if (!text) return 0;
  const m = text.match(/USD\s+([\d,]+\.\d+)/i);
  return m ? parseFloat(m[1].replace(/,/g, '')) : 0;
}

function extractAccountChargesFromPages(pageStreams, charToHex, hexToChar) {
  const totalsMap = {};
  const detailTotalsMap = {};
  let activeAid = null;
  let seenChargesForActive = false;
  let lastSummaryAid = null;
  let activeDetailAid = null;

  for (const stream of pageStreams) {
    if (!stream) continue;
    const rows = parsePageRows(stream, charToHex, hexToChar);
    if (!rows || rows.length === 0) continue;
    rows.sort((a, b) => a.yFloat - b.yFloat);

    for (const r of rows) {
      const lt = r.leftText.trim();
      const ltLower = lt.toLowerCase();
      const rt = r.rightText.trim();

      if (ltLower.startsWith('detail for linked account')) {
        activeAid = null;
        seenChargesForActive = false;
        activeDetailAid = lastSummaryAid;
        if (activeDetailAid && !detailTotalsMap[activeDetailAid]) {
          detailTotalsMap[activeDetailAid] = { charges: 0, tax: 0 };
        }
        continue;
      }

      if (ltLower.startsWith('detail for') || ltLower.startsWith('summary for') || ltLower.includes('total statement') || ltLower === 'total') {
        activeAid = null;
        seenChargesForActive = false;
        activeDetailAid = null;
        continue;
      }

      const mAcc = lt.match(/\((\d{12})\)/);
      if (mAcc) {
        const aid = mAcc[1];
        lastSummaryAid = aid;
        activeDetailAid = null;
        if (!totalsMap[aid]) {
          totalsMap[aid] = { charges: 0, tax: 0 };
          activeAid = aid;
          seenChargesForActive = false;
        } else {
          activeAid = null;
          seenChargesForActive = false;
        }
        continue;
      }

      const isCharges = ltLower === 'charges' || ltLower.startsWith('charges ') || ltLower.startsWith('charges*');
      const isTax = ['vat', 'gst', 'ct', 'tax', 'estimated'].some(k => ltLower.startsWith(k));
      const isCut = ltLower.includes('credit') || ltLower.includes('discount');

      if (activeDetailAid) {
        if (isCharges) {
          detailTotalsMap[activeDetailAid].charges += parseUsdAmount(rt);
        } else if (isTax) {
          detailTotalsMap[activeDetailAid].tax += parseUsdAmount(rt);
        }
        continue;
      }

      if (!activeAid) continue;

      if (isCharges && !seenChargesForActive) {
        totalsMap[activeAid].charges = parseUsdAmount(rt);
        seenChargesForActive = true;
      } else if (isTax) {
        totalsMap[activeAid].tax += parseUsdAmount(rt);
      } else if (isCut) {
        continue;
      } else {
        activeAid = null;
        seenChargesForActive = false;
      }
    }
  }

  const accountCharges = {};
  const allAids = new Set([...Object.keys(totalsMap), ...Object.keys(detailTotalsMap)]);
  for (const aid of allAids) {
    const summaryVals = totalsMap[aid] || { charges: 0, tax: 0 };
    const detailVals = detailTotalsMap[aid] || { charges: 0, tax: 0 };
    const total = (summaryVals.charges === 0 && detailVals.charges > 0)
      ? (detailVals.charges + detailVals.tax)
      : (summaryVals.charges + summaryVals.tax);
    accountCharges[aid] = `USD ${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return accountCharges;
}

function processStreamUniversal(stream, charToHex, hexToChar, grandTotalStr, accountCharges = {}, isPage1 = false) {
  function enc(s) {
    return s.split('').map(c => charToHex[c] || '').join('');
  }

  const zeroHex = enc('USD 0.00');

  // 1. On Page 1, replace top banner TOTAL AMOUNT DUE ON ... USD 0.00 -> grandTotalStr
  if (isPage1 && grandTotalStr) {
    const zeroRegex = new RegExp(zeroHex, 'i');
    const m = stream.match(zeroRegex);
    if (m) {
      const zPos = m.index;
      const tmStart = stream.lastIndexOf('\n', zPos);
      const tmEnd = stream.indexOf('TJ', zPos) + 2;
      const newX = Number((95.0 - grandTotalStr.length * 5.0).toFixed(2));
      const repl = `\n1 0 0 -1 ${newX} 12.59000015 Tm [<${enc(grandTotalStr).toUpperCase()}>] TJ`;
      stream = stream.slice(0, tmStart) + repl + stream.slice(tmEnd);
    }
  }

  // 2. Parse all structured rows on this page
  const rows = parsePageRows(stream, charToHex, hexToChar);
  if (!rows || rows.length === 0) return stream;

  rows.sort((a, b) => a.yFloat - b.yFloat);

  // Identify cut rows (Credits & Discounts)
  const cutRows = [];
  const cutYList = [];
  for (const r of rows) {
    const lt = r.leftText.toLowerCase().trim();
    if (lt.includes('credit') || lt.includes('discount')) {
      cutRows.push(r);
      cutYList.push(r.yFloat);
    }
  }

  function getShiftAtY(yVal) {
    return cutYList.reduce((acc, cy) => (cy < yVal ? acc + 15.1 : acc), 0);
  }

  // Apply cuts (from bottom to top to preserve character offsets)
  cutRows.sort((a, b) => b.start - a.start);
  for (const r of cutRows) {
    stream = stream.slice(0, r.start) + stream.slice(r.end);
  }

  // Shift ALL remaining table elements (both column lines 0.5 & 405, and section headers like Detail for Consolidated Bill)
  const patCm = /1 0 0 1 (0\.5|405) ([\d\.]+) cm/g;
  stream = stream.replace(patCm, (match, x, yStr) => {
    const yVal = parseFloat(yStr);
    if (cutYList.length > 0 && yVal > Math.min(...cutYList) - 5) {
      const shift = getShiftAtY(yVal);
      if (shift > 0.001) {
        const newY = (yVal - shift).toFixed(3).replace(/\.?0+$/, '');
        return `1 0 0 1 ${x} ${newY} cm`;
      }
    }
    return match;
  });

  // Shift background rectangles (re f)
  const patRect = /([\d\.]+) ([\d\.]+) (539|404\.5|134\.5) (17|18\.351999) re f/g;
  stream = stream.replace(patRect, (match, x, yStr, w, h) => {
    const yVal = parseFloat(yStr);
    const shift = getShiftAtY(yVal);
    if (shift > 0.001) {
      const shiftedY = (yVal - shift).toFixed(6);
      return `${x} ${shiftedY} ${w} ${h} re f`;
    }
    return match;
  });

  // Shift clipping paths (W)
  const patClip = /([\d\.]+) ([\d\.]+) m ([\d\.]+) \2 l ([\d\.]+) ([\d\.]+) l ([\d\.]+) \5 l \1 \2 l W/g;
  stream = stream.replace(patClip, (match, x1, yStr, x2, x3, y2Str, x4) => {
    const yVal = parseFloat(yStr);
    const shift = getShiftAtY(yVal);
    if (shift > 0.001) {
      const yNew = (yVal - shift).toFixed(6);
      const y2New = (parseFloat(y2Str) - shift).toFixed(6);
      return `${x1} ${yNew} m ${x2} ${yNew} l ${x3} ${y2New} l ${x4} ${y2New} l ${x1} ${yNew} l W`;
    }
    return match;
  });

  // 3. Associate and replace amounts
  const headerRows = [];
  const chargesRows = [];
  const summaryRows = [];

  for (const r of rows) {
    const lt = r.leftText.trim();
    const ltLower = lt.toLowerCase();
    const rt = r.rightText.trim();

    const isTax = ['vat', 'gst', 'ct', 'tax', 'estimated'].some(k => ltLower.startsWith(k));
    const isCut = ltLower.includes('credit') || ltLower.includes('discount');
    const isCharges = ltLower === 'charges' || ltLower.startsWith('charges ') || ltLower.startsWith('charges*');
    const isTotal = ltLower.includes('total');

    if (isCharges) {
      chargesRows.push(r);
    } else if (isTotal) {
      summaryRows.push(r);
    } else if (/^USD\s+[\d,]+\.\d+$/i.test(rt) && !isTax && !isCut) {
      headerRows.push(r);
    }
  }

  const replacements = [];

  for (const h of headerRows) {
    const lt = h.leftText.trim();
    const rt = h.rightText.trim();
    const shift = getShiftAtY(h.yFloat);
    const effY = (h.yFloat - shift).toFixed(3).replace(/\.?0+$/, '');

    const mAcc = lt.match(/\((\d{12})\)/);
    if (mAcc) {
      const aid = mAcc[1];
      if (accountCharges[aid] && accountCharges[aid] !== 'USD 0.00') {
        replacements.push([effY, accountCharges[aid], rt]);
        const cand = chargesRows.filter(c => c.yFloat > h.yFloat && c.yFloat - h.yFloat < 30.0);
        if (cand.length > 0 && cand[0].rightText.trim() === 'USD 0.00') {
          const cShift = getShiftAtY(cand[0].yFloat);
          const cEffY = (cand[0].yFloat - cShift).toFixed(3).replace(/\.?0+$/, '');
          replacements.push([cEffY, accountCharges[aid], 'USD 0.00']);
        }
        continue;
      }
    }

    if (lt.toLowerCase() === 'aws service charges' && grandTotalStr) {
      replacements.push([effY, grandTotalStr, rt]);
      continue;
    }

    const cand = chargesRows.filter(c => c.yFloat > h.yFloat);
    if (cand.length > 0) {
      const cRow = cand[0];
      if (cRow.yFloat - h.yFloat < 30.0 && cRow.rightText && cRow.rightText !== 'USD 0.00') {
        replacements.push([effY, cRow.rightText, rt]);
      }
    }
  }

  for (const s of summaryRows) {
    const lt = s.leftText.trim();
    const rt = s.rightText.trim();
    const shift = getShiftAtY(s.yFloat);
    const effY = (s.yFloat - shift).toFixed(3).replace(/\.?0+$/, '');

    const mAcc = lt.match(/Account\s+(\d{12})\s+total allocated/i);
    if (mAcc) {
      const aid = mAcc[1];
      if (accountCharges[aid] && accountCharges[aid] !== 'USD 0.00') {
        replacements.push([effY, accountCharges[aid], rt]);
        continue;
      }
      const cand = chargesRows.filter(c => c.yFloat < s.yFloat);
      if (cand.length > 0 && cand[cand.length - 1].rightText && cand[cand.length - 1].rightText !== 'USD 0.00') {
        replacements.push([effY, cand[cand.length - 1].rightText, rt]);
      }
    } else if (grandTotalStr) {
      replacements.push([effY, grandTotalStr, rt]);
    }
  }

  for (const [yStr, amtStr, origAmtStr] of replacements) {
    if (!amtStr || amtStr === origAmtStr) continue;
    const marker = `1 0 0 1 405 ${yStr} cm`;
    const pos = stream.indexOf(marker);
    if (pos !== -1) {
      const targetHex = (origAmtStr && enc(origAmtStr)) ? enc(origAmtStr) : zeroHex;
      const targetRegex = new RegExp(targetHex, 'i');
      const sub = stream.slice(pos, pos + 1000);
      const m = sub.match(targetRegex);
      if (m) {
        const zPos = pos + m.index;
        const tmStart = stream.lastIndexOf('\n', zPos);
        const tmEnd = stream.indexOf('TJ', zPos) + 2;
        const newX = getXOffset(amtStr);
        const repl = `\n1 0 0 -1 ${newX} 12.59000015 Tm [<${enc(amtStr).toUpperCase()}>] TJ`;
        stream = stream.slice(0, tmStart) + repl + stream.slice(tmEnd);
      }
    }
  }

  return stream;
}

// 4. Main Top-Level Browser Function
function readPageStream(pdfDoc, page) {
  const contentsRef = page.node.get(PDFName.of('Contents'));
  if (!contentsRef) return null;

  const contents = pdfDoc.context.lookup(contentsRef);
  if (contents instanceof PDFArray) {
    const parts = [];
    for (let j = 0; j < contents.size(); j++) {
      const item = pdfDoc.context.lookup(contents.get(j));
      if (item && item.getContents) {
        let bytes = item.getContents();
        try {
          bytes = pako.inflate(bytes);
        } catch (e) {}
        parts.push(new TextDecoder('latin1').decode(bytes));
      }
    }
    return parts.length > 0 ? parts.join('\n') : null;
  }
  if (contents && contents.getContents) {
    let streamBytes = contents.getContents();
    try {
      streamBytes = pako.inflate(streamBytes);
    } catch (e) {}
    return new TextDecoder('latin1').decode(streamBytes);
  }
  return null;
}

function toArrayBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

export async function cleanAwsInvoiceClientSide(fileOrArrayBuffer, targetAccountId = 'consolidated') {
  let arrayBuffer;
  if (fileOrArrayBuffer instanceof ArrayBuffer) {
    arrayBuffer = fileOrArrayBuffer;
  } else if (fileOrArrayBuffer?.buffer instanceof ArrayBuffer) {
    arrayBuffer = fileOrArrayBuffer.buffer.slice(
      fileOrArrayBuffer.byteOffset || 0,
      (fileOrArrayBuffer.byteOffset || 0) + (fileOrArrayBuffer.byteLength || fileOrArrayBuffer.length)
    );
  } else if (fileOrArrayBuffer && typeof fileOrArrayBuffer.arrayBuffer === 'function') {
    arrayBuffer = await fileOrArrayBuffer.arrayBuffer();
  } else {
    throw new Error('Invalid PDF file provided.');
  }

  // Extract text per page, then parse the joined text exactly as before
  const pageLines = await extractPageLinesFromPdf(arrayBuffer);
  const rawText = pageLines.flat().join('\n');
  const data = parseAwsBillFromText(rawText, targetAccountId);

  // A linked company gets only its own pages; "consolidated" keeps the whole invoice.
  const target = String(targetAccountId || 'consolidated').trim();
  const targetAccount = data.accounts.find(a => a.id === target);
  const isLinked = target !== 'consolidated' && target !== data.metadata.masterAccount;
  if (isLinked && !targetAccount) {
    throw new Error(`Account ${target} was not found in this invoice.`);
  }

  let selection = null;
  let pageMap = null;
  if (isLinked) {
    pageMap = buildAccountPageMap(pageLines);
    selection = selectPagesForAccount(pageMap, target);
    if (!selection) {
      throw new Error(`No pages were found for ${targetAccount.name} in this invoice.`);
    }
  }

  // Load in pdf-lib for vector stream transformation
  const pdfDoc = await PDFDocument.load(arrayBuffer);
  const maps = getFontMaps(pdfDoc);
  const grandTotalStr = `USD ${data.summary.grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const numPages = pdfDoc.getPageCount();
  const pageEntries = [];
  for (let i = 0; i < numPages; i++) {
    const page = pdfDoc.getPage(i);
    pageEntries.push({ page, stream: readPageStream(pdfDoc, page) });
  }

  // Account totals come from the whole original invoice
  const accountCharges = extractAccountChargesFromPages(
    pageEntries.map(p => p.stream),
    maps.charToHex,
    maps.hexToChar
  );

  const keep = selection ? selection.keep : pageEntries.map((_, i) => i);
  const mixed = new Set(selection ? selection.mixed : []);
  if (isLinked && keep.includes(0)) mixed.add(0);
  const foreignAccountIds = isLinked
    ? data.accounts
        .filter(a => a.id !== 'consolidated' && a.id !== target && a.accountId !== data.metadata.masterAccount)
        .map(a => a.accountId)
    : [];
  const allowedLowerNames = isLinked
    ? data.accounts
        .filter(a => a.id === target || a.id === 'consolidated')
        .map(a => a.name.replace(/\s*\(\d{12}\)\s*$/, '').replace(/\s*\(consolidated account\)\s*$/i, '').trim().toLowerCase())
    : [];
  const foreignAccountNames = isLinked
    ? data.accounts
        .filter(a => a.id !== 'consolidated' && a.id !== target && a.accountId !== data.metadata.masterAccount)
        .map(a => a.name.replace(/\s*\(\d{12}\)\s*$/, '').trim().toLowerCase())
        .filter(name => name.length >= 4 && !allowedLowerNames.some(allowed => allowed.includes(name)))
    : [];

  for (const i of keep) {
    const { page } = pageEntries[i];
    let stream = pageEntries[i].stream;
    if (!stream) continue;

    if (mixed.has(i)) {
      stream = removeForeignRows({
        stream,
        hexToChar: maps.hexToChar,
        startOwner: pageMap[i].startOwner,
        targetAccountId: target,
        allowCover: i === 0,
        foreignAccountIds,
        foreignAccountNames,
      }).stream;
    }

    const newStream = processStreamUniversal(
      stream,
      maps.charToHex,
      maps.hexToChar,
      grandTotalStr,
      accountCharges,
      i === 0
    );

    const recompressedStream = pdfDoc.context.flateStream(new TextEncoder().encode(newStream));
    const newRef = pdfDoc.context.register(recompressedStream);
    page.node.set(PDFName.of('Contents'), newRef);
  }

  let outputPdfBytes;
  if (isLinked) {
    const out = await PDFDocument.create();
    const copied = await out.copyPages(pdfDoc, keep);
    copied.forEach(p => out.addPage(p));
    outputPdfBytes = await out.save();

    // Fail closed: never hand back a PDF that still shows another company.
    const outText = (await extractPageLinesFromPdf(toArrayBuffer(outputPdfBytes))).flat().join('\n');
    const leaks = findForeignAccountLeaks(outText, data.accounts, target);
    if (leaks.length > 0) {
      throw new Error(
        `Could not separate ${targetAccount.name} from the other accounts on this invoice ` +
        `(still shows ${leaks.map(a => a.accountId).join(', ')}). No PDF was created.`
      );
    }
  } else {
    outputPdfBytes = await pdfDoc.save();
  }

  const pdfBlob = new Blob([outputPdfBytes], { type: 'application/pdf' });
  const pdfUrl = URL.createObjectURL(pdfBlob);

  return {
    success: true,
    data,
    scope: {
      accountId: isLinked ? target : 'consolidated',
      accountName: isLinked ? targetAccount.name : (data.accounts[0]?.name || 'Consolidated Account'),
      pageCount: keep.length,
      sourcePages: keep.map(i => i + 1),
    },
    pdfBlob,
    pdfUrl
  };
}
