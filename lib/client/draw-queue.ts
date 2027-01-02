/**
 * Draws pages a few at a time, nearest to the window first. Going quickly
 * through a long document asks for far more pages than are ever looked at, and
 * the one in front of the learner shouldn't wait behind them.
 */

/** One thing waiting to be drawn. */
type Job = { run: () => Promise<void>; rank: () => number }

/** A queue that looks at how near each job is when its turn comes, not when it was added. */
export class DrawQueue {
  private readonly waiting = new Set<Job>()
  private running = 0
  private readonly most: number

  /** @param most How many are drawn at once. */
  constructor(most: number) {
    this.most = most
  }

  /**
   * Adds a job.
   * @param run Draws it. It deals with its own failures.
   * @param rank How far it is from being looked at; the lowest goes first.
   * @returns Takes it out again, if it hasn't begun.
   */
  add(run: () => Promise<void>, rank: () => number): () => void {
    const job = { run, rank }
    this.waiting.add(job)
    // Everything asked for in one go is there before the first is chosen.
    queueMicrotask(() => this.next())
    return () => this.waiting.delete(job)
  }

  /** Starts the nearest job when there is room for one. */
  private next(): void {
    while (this.running < this.most && this.waiting.size) {
      let nearest: Job | undefined
      let least = Infinity
      for (const job of this.waiting) {
        const rank = job.rank()
        if (nearest && rank >= least) continue
        nearest = job
        least = rank
      }
      if (!nearest) return
      this.waiting.delete(nearest)
      this.running += 1
      void nearest
        .run()
        .catch(() => undefined)
        .then(() => {
          this.running -= 1
          this.next()
        })
    }
  }
}
