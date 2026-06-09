type Answers = Record<string, string>;

/** ask 질문에 대한 사용자 응답을 thread 단위로 비동기 회수한다. */
export class PendingAnswers {
  private waiters = new Map<string, (a: Answers) => void>();
  register(threadTs: string): Promise<Answers> {
    return new Promise((resolve) => this.waiters.set(threadTs, resolve));
  }
  resolve(threadTs: string, answers: Answers): void {
    const w = this.waiters.get(threadTs);
    if (!w) return;
    this.waiters.delete(threadTs);
    w(answers);
  }
  has(threadTs: string): boolean { return this.waiters.has(threadTs); }
}
