export function decodeActionVectors(phrases: readonly (readonly string[])[], stored: Record<string, string>) {
  return phrases.map(group => group.map(phrase => {
    if (!Object.hasOwn(stored, phrase)) throw new Error('搜索动作索引与应用版本不一致');
    return new Float32Array(Uint8Array.from(atob(stored[phrase]), character => character.charCodeAt(0)).buffer);
  }));
}

export function scoreActionVectors(embedding: Float32Array, vectors: Float32Array[][]): number[] {
  return vectors.map(group => Math.max(...group.map(reference => {
    let product = 0;
    for (let i = 0; i < reference.length; i++) product += embedding[i] * reference[i];
    return product;
  })));
}
