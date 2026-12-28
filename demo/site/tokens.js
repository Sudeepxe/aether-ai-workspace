// Counts tokens like tiktoken's cl100k_base, which the app uses to size passages.

const SPLIT = /'(?:[sdmtSDMT]|[lL]{2}|[vV][eE]|[rR][eE])|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s+$|\s*[\r\n]|\s+(?!\S)|\s/gu;

/** `file` is the published token list: one "base64 rank" pair per line. */
export function createCounter(file) {
  const ranks = new Map();
  for (const line of file.split("\n")) {
    const space = line.indexOf(" ");
    if (space > 0) ranks.set(atob(line.slice(0, space)), Number(line.slice(space + 1)));
  }
  const encoder = new TextEncoder();
  const known = new Map();

  function countPiece(piece) {
    let parts = Array.from(encoder.encode(piece), (byte) => String.fromCharCode(byte));
    if (ranks.has(parts.join(""))) return 1;
    // A very long run without spaces is cut, because merging takes quadratic time.
    if (parts.length > 500) {
      const middle = piece.length >> 1;
      return countPiece(piece.slice(0, middle)) + countPiece(piece.slice(middle));
    }
    while (parts.length > 1) {
      let best = Infinity;
      let at = -1;
      for (let i = 0; i < parts.length - 1; i++) {
        const value = ranks.get(parts[i] + parts[i + 1]) ?? Infinity;
        if (value < best) [best, at] = [value, i];
      }
      if (at < 0) break;
      parts.splice(at, 2, parts[at] + parts[at + 1]);
    }
    return parts.length;
  }

  return (text) => {
    let total = 0;
    for (const [piece] of text.matchAll(SPLIT)) {
      if (!known.has(piece)) known.set(piece, countPiece(piece));
      total += known.get(piece);
    }
    return total;
  };
}
