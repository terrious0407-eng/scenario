import assert from 'node:assert/strict';
import test from 'node:test';
import { indexTextLinkNodes, readIndexedTextLink } from '../src/index.mjs';

function textRun(startIndex, content) {
  return { startIndex, endIndex: startIndex + content.length, textRun: { content } };
}

function paragraph(...elements) {
  return { paragraph: { elements } };
}

function tableCell(...content) {
  return { table: { tableRows: [{ tableCells: [{ content }] }] } };
}

function read(index, startIndex, endIndex) {
  return readIndexedTextLink(index, { startIndex, endIndex });
}

test('reads an end-exclusive range across adjacent text runs', () => {
  const index = indexTextLinkNodes([paragraph(textRun(1, 'spring'), textRun(7, ' tide'))]);
  assert.equal(index.sorted, true);
  assert.equal(read(index, 4, 9), 'ing t');
  assert.equal(read(index, 1, 7), 'spring');
  assert.equal(read(index, 7, 8), ' ');
});

test('uses UTF-16 offsets for Hangul and characters outside the BMP', () => {
  const index = indexTextLinkNodes([paragraph(textRun(1, 'A😀한'))]);
  assert.equal(read(index, 2, 4), '😀');
  assert.equal(read(index, 4, 5), '한');
  assert.equal(read(index, 1, 5), 'A😀한');
});

test('visits paragraphs inside nested table cells in document order', () => {
  const index = indexTextLinkNodes([
    paragraph(textRun(1, 'ab')),
    tableCell(paragraph(textRun(3, 'cd')), tableCell(paragraph(textRun(5, 'ef')))),
    paragraph(textRun(7, 'gh')),
  ]);
  assert.equal(index.sorted, true);
  assert.equal(read(index, 2, 8), 'bcdefg');
});

test('returns empty text for an empty document, gaps and empty ranges', () => {
  assert.equal(read(indexTextLinkNodes([]), 1, 4), '');
  const index = indexTextLinkNodes([paragraph(textRun(2, 'ab'), textRun(7, 'cd'))]);
  assert.equal(read(index, 4, 7), '');
  assert.equal(read(index, 3, 3), '');
  assert.equal(read(index, 9, 12), '');
  assert.equal(read(index, 0, 15), 'abcd');
});

test('uses paragraph offsets when a text run omits its offsets', () => {
  const index = indexTextLinkNodes([{
    startIndex: 8, endIndex: 11,
    paragraph: { elements: [{ textRun: { content: 'map' } }] },
  }]);
  assert.equal(read(index, 9, 11), 'ap');
});

test('falls back to traversal order when start offsets decrease', () => {
  const index = indexTextLinkNodes([paragraph(textRun(4, 'def'), textRun(1, 'abc'))]);
  assert.equal(index.sorted, false);
  assert.equal(read(index, 2, 6), 'debc');
});

test('also falls back when starts increase but ends decrease', () => {
  const index = indexTextLinkNodes([paragraph(textRun(1, 'abcdef'), textRun(2, 'bc'))]);
  assert.equal(index.sorted, false);
  assert.equal(read(index, 3, 5), 'cdc');
});
