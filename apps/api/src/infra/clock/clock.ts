/** Injected everywhere a service needs "now". SystemClock in the app, FakeClock in tests. */
export abstract class Clock {
  abstract now(): Date;
}

export class SystemClock extends Clock {
  now(): Date {
    return new Date(); // the only place the API reads the wall clock
  }
}

export class FakeClock extends Clock {
  private t: number;
  constructor(start: Date) {
    super();
    this.t = start.getTime();
  }
  now(): Date {
    return new Date(this.t);
  }
  set(d: Date): void {
    this.t = d.getTime();
  }
  advance(ms: number): void {
    this.t += ms;
  }
}
