/** Кодирует текст в подслова общего BPE и восстанавливает исходные байты UTF-8. */
class WriterTokenizer {
  constructor(model) {
    const bytes = [...Array(256).keys()];
    let extra = 256;
    this.alphabet = bytes.map(i => String.fromCodePoint(
      (i >= 33 && i <= 126 || i >= 161 && i <= 172 || i >= 174) ? i : extra++));
    this.inverse = new Map(this.alphabet.map((c, i) => [c, i]));
    this.vocab = model.vocab;
    this.tokens = Object.keys(this.vocab).sort((a,b) => this.vocab[a]-this.vocab[b]);
    this.rank = new Map(model.merges.map((pair,i) => [Array.isArray(pair) ? pair.join(" ") : pair,i]));
    this.encoder = new TextEncoder();
    this.decoder = new TextDecoder();
  }
  /** Разбивает текст по правилам ByteLevel и применяет слияния в порядке обучения. */
  encode(text) {
    const chunks = text.match(/'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu) || [];
    return chunks.flatMap(chunk => {
      let pieces = Array.from(this.encoder.encode(chunk), b => this.alphabet[b]);
      while (pieces.length > 1) {
        let best = Infinity, index = -1;
        for (let i=1;i<pieces.length;i++) {
          const rank = this.rank.get(pieces[i-1]+" "+pieces[i]);
          if (rank < best) { best=rank; index=i; }
        }
        if (index<0) break;
        pieces.splice(index-1,2,pieces[index-1]+pieces[index]);
      }
      return pieces.map(p => this.vocab[p]);
    });
  }
  /** Декодирует последовательность токенов, включая части одного символа. */
  decode(ids) {
    return this.decoder.decode(Uint8Array.from([...ids.map(i=>this.tokens[i]).join("")], c=>this.inverse.get(c)));
  }
}
