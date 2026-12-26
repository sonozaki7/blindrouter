'use strict';
// A small filter for rude words, for names and messages that reach the big screen (and, with COURT, a jury outside the room).
// English only and short on purpose. Mostly whole words, so that names like Yamashita, Siriporn or Dickens pass;
// a few stems count wherever they stand ("xXfuckXx"). Letters written as digits or signs (sh1t, a$$) are read as letters.
const RUDE_WORD = /\b(?:(?:mother)?f+u+c*k+(?:s|ed|er|ers|ing|in|face|head|wit|off|you|u)?|(?:bull|horse)?s+h+i+t+(?:s|ty|head|face)?|b+i+t+c+h+(?:es|y|ing)?|c+u+n+t+s?|(?:dumb|jack|smart|bad|fat)?a+s+s+(?:hole|holes|es|hat|wipe)?|arse(?:hole|holes|s)?|d+i+c+k+(?:s|head|face)?|c+o+c+k+(?:s|sucker|head)?|p+u+s+s+y+|pussies|w+h+o+r+e+s?|s+l+u+t+s?|bastards?|wank(?:er|ers|ing)?|twats?|pricks?|n+i+g+g+(?:er|ers|a|as|ah)|fag(?:s|got|gots)?|retard(?:s|ed)?|rap(?:e|ed|es|ist|ists|ing)|nazis?|hitler|penis(?:es)?|vaginas?|dildos?|kys)\b/;
const RUDE_STEM = /f+u+c+k|c+u+n+t|b+i+t+c+h|n+i+g+g+(?:er|a)|a+s+s+h+o+l+e|whore|faggot/;
const LEET = { '@': 'a', 4: 'a', 3: 'e', 1: 'i', '!': 'i', 0: 'o', 5: 's', $: 's', 7: 't', '+': 't' };
function isRude(text) {
  // Word by word: signs at the two ends go ("shit!!"), a digit or sign inside a word is read as its letter, and a plain number stays a number ("455").
  const t = String(text).toLowerCase().split(/\s+/).map(w => (/[a-z]/.test(w) ? w.replace(/^[^a-z0-9@$]+|[^a-z0-9@$]+$/g, '').replace(/[@4310!5$7+]/g, c => LEET[c]).replace(/[^a-z]/g, '') : '')).join(' ').replace(/\s+/g, ' ').trim();
  const joined = t.replace(/\b(?:[a-z] ){2,}[a-z]\b/g, m => m.replace(/ /g, ''));   // "f u c k" is one word
  return RUDE_WORD.test(t) || RUDE_WORD.test(joined) || RUDE_STEM.test(t);
}
module.exports = { isRude };
