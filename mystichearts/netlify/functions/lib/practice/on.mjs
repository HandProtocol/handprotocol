// Is this a practice preview? Always false here. scripts/publish-mhh.sh turns it to true in the copy it sends for one
// (DRAFT=name PRACTICE=1). The gate wants this and the file land3d-practice.json to say the same, and answers nothing
// when they do not: a stray file never puts the live page in practice, and a preview whose file was left out never
// writes to the real records.
export const PRACTICE = false;
