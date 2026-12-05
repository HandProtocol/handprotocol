// Reads a WebVTT captions file (learn/content/<course>/<key>.vtt) into its
// cue text, for the transcript under a module video. Our own files, so a
// small reader: header, cue blocks, NOTE/STYLE/REGION blocks skipped.

import { decodeEntities } from './fragment.mjs';

// Returns { cues: [text], errors }.
export function parseVtt(text) {
  const errors = [];
  const src = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (!/^WEBVTT(?:[ \t]|\n|$)/.test(src)) errors.push('does not start with WEBVTT');
  const cues = [];
  const blocks = src.split(/\n{2,}/).slice(1);
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    if (!lines.length || /^(NOTE|STYLE|REGION)\b/.test(lines[0])) continue;
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at === -1) continue;
    const cue = lines.slice(at + 1).join(' ').replace(/<[^>]*>/g, '');
    const words = decodeEntities(cue).replace(/\s+/g, ' ').trim();
    if (words) cues.push(words);
  }
  if (!errors.length && !cues.length) errors.push('has no captions in it');
  return { cues, errors };
}

// Cue text as plain-text paragraphs (the template escapes them): a new
// paragraph starts after a sentence ends once the current one has 40 words.
export function transcriptParagraphs(cues) {
  const paras = [];
  let cur = [];
  let words = 0;
  for (const cue of cues) {
    cur.push(cue);
    words += cue.split(' ').length;
    if (words >= 40 && /[.!?]["')\]]?$/.test(cue)) { paras.push(cur.join(' ')); cur = []; words = 0; }
  }
  if (cur.length) paras.push(cur.join(' '));
  return paras;
}
