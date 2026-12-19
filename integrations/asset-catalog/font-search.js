/* exported fontSearch */
// Shared by the specimen gallery and both Single Inspector pickers.
const fontSearch = (() => {
  const clean = (value) =>
    String(value)
      .normalize('NFD')
      .toLowerCase()
      .replace(/\p{M}/gu, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const compact = (value) => clean(value).replaceAll(' ', '');
  const words = (text) => text.split(' ').filter(Boolean);
  function index(names, tags) {
    const families = names.map((name) => {
      const parts = words(clean(name.replace(/([a-z])([A-Z])/g, '$1 $2')));
      return { text: parts.join(''), initials: parts.map((p) => p[0]).join(''), parts };
    });
    return { families, tokens: words(clean(tags.join(' '))) };
  }

  // Bounded edit distance with adjacent transpositions. Only try it when
  // literal matches fail, and keep very short inputs literal.
  function close(a, b) {
    const max = a.length >= 9 ? 2 : 1;
    if (a.length < 4 || a.length > 60 || Math.abs(a.length - b.length) > max) return false;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i),
      before;
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        let n = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1]));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, before[j - 2] + 1);
        row.push(n);
        best = Math.min(best, n);
      }
      if (best > max) return false;
      before = prev;
      prev = row;
    }
    return prev[b.length] <= max;
  }
  function ranker(input) {
    const query = compact(input),
      terms = words(clean(input));
    if (!query) return () => 0;
    return (item) => {
      const { families, tokens } = item;
      if (families.some((n) => n.text === query)) return 0;
      if (families.some((n) => n.text.startsWith(query))) return 1;
      if (query.length >= 3 && families.some((n) => n.initials === query)) return 2;
      if (families.some((n) => n.text.includes(query))) return 3;
      const literal = (t) =>
        families.some((n) => n.parts.some((p) => p.startsWith(t))) || tokens.some((p) => p.startsWith(t));
      if (terms.every(literal)) return 4;
      if (families.some((n) => close(query, n.text))) return 5;
      if (
        terms.every(
          (t) =>
            literal(t) || families.some((n) => n.parts.some((p) => close(t, p))) || tokens.some((p) => close(t, p)),
        )
      )
        return 6;
      return Infinity;
    };
  }
  function ranked(matches, scores, tie = () => 0) {
    // Keep an exact family or tag search free of unrelated spelling guesses.
    const literal = matches.some((row) => scores.get(row) <= 4);
    const selected = literal ? matches.filter((row) => scores.get(row) <= 4) : matches;
    return selected.sort((a, b) => scores.get(a) - scores.get(b) || tie(a, b));
  }
  return { index, ranker, ranked, compact };
})();
