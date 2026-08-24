export class SarvamFinalTranscript {
  private readonly segments = new Map<number, string>();

  add(utteranceIndex: number, text: string) {
    const existing = this.segments.get(utteranceIndex);
    if (existing !== undefined) return existing === text;

    this.segments.set(utteranceIndex, text);
    return true;
  }

  complete(expectedUtterances: number | undefined) {
    const segments = [...this.segments].sort(([left], [right]) => left - right);
    if (
      (expectedUtterances !== undefined &&
        segments.length !== expectedUtterances) ||
      segments.some(([utteranceIndex], index) => utteranceIndex !== index)
    ) {
      return undefined;
    }

    return segments
      .map(([, text]) => text.trim())
      .filter((text) => text.length > 0)
      .join(' ');
  }

  clear() {
    this.segments.clear();
  }
}
