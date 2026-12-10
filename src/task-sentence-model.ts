// A small supervised retrieval model. Each example is labelled with the action it
// leads to. The learned feature weights give action-specific evidence more weight
// than phrases that appear in many unrelated requests.
type Features = Map<string, number>;
type Vector = { values: Features; length: number };

const filler = /我想要?|我需要|想知道|帮我|请问|怎么|怎样|如何|看一下|查一下|这个|那个|的话|可以|能不能|请帮忙|给我|\b(?:how|can|i|please|the|a|an|two|of|and|with|in|into|does|my)\b/gu;
const weakCharacters = new Set('的了在把有用哪些个么呢上里中为和与是能到从将要一下');

function features(text: string): Features {
  const values: Features = new Map();
  const parts = text.replace(filler, ' ').match(/[\p{Script=Han}]+|[a-z][a-z0-9+#.-]*|\d+/gu) ?? [];
  for (const part of parts) {
    if (/^\d+$/.test(part)) {
      values.set('#number', 0.18);
      continue;
    }
    if (!/^\p{Script=Han}/u.test(part)) {
      values.set(part, 1.2);
      continue;
    }
    const characters = Array.from(part);
    for (let i = 0; i < characters.length; i++) {
      if (!weakCharacters.has(characters[i])) values.set(characters[i], 0.36);
      if (i + 1 < characters.length) values.set(characters.slice(i, i + 2).join(''), 1);
      if (i + 2 < characters.length) values.set(characters.slice(i, i + 3).join(''), 0.65);
    }
  }
  return values;
}

export function trainTaskSentenceModel(examples: readonly (readonly string[])[]) {
  const groups = examples.map(group => group.map(features));
  const frequency = new Map<string, number>();
  for (const group of groups) {
    const distinct = new Set(group.flatMap(values => [...values.keys()]));
    for (const term of distinct) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  }
  const weight = (key: string) => {
    const count = frequency.get(key);
    return count ? Math.log1p(groups.length / count) : 1;
  };
  const vector = (terms: Features): Vector => {
    const values = new Map([...terms].map(([key, value]) => [key, value * weight(key)]));
    return { values, length: Math.hypot(...values.values()) };
  };
  const matrix = groups.map(group => group.map(vector));

  return (query: string, accepts: (index: number) => boolean = () => true) => {
    const input = vector(features(query));
    if (input.values.size < 3 || input.length === 0) return;
    let best = { index: -1, score: 0 };
    let runnerUp = 0;
    for (let index = 0; index < matrix.length; index++) {
      if (!accepts(index)) continue;
      let peak = 0, neighbor = 0;
      for (const sample of matrix[index]) {
        if (!sample.length) continue;
        let product = 0, evidence = 0;
        for (const [key, value] of input.values) {
          const other = sample.values.get(key);
          if (other === undefined) continue;
          product += value * other;
          if (key !== '#number') evidence += key.length > 1 ? 2 : 1;
        }
        // Keep a bare shared word or number from becoming a task recommendation.
        if (evidence < 4) continue;
        const similarity = product / (input.length * sample.length);
        if (similarity > peak) { neighbor = peak; peak = similarity; }
        else neighbor = Math.max(neighbor, similarity);
      }
      const score = peak * 0.9 + neighbor * 0.1;
      if (score > best.score) { runnerUp = best.score; best = { index, score }; }
      else runnerUp = Math.max(runnerUp, score);
    }
    // The examples support a suggestion only when it is a close, distinguishable match.
    return best.score >= 0.38 && best.score - runnerUp >= 0.055 ? best.index : undefined;
  };
}
