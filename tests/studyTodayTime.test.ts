// S5, fixes after review round 1, points 5 and 10: how much of today is left, late evenings, short gaps and the two
// days the clocks change. All by hand, on a US clock.
process.env.TZ = "America/Chicago";
import { describe, expect, it } from "vitest";
import { dayPlan, freeGaps, freeMinutes, type Ready } from "../src/main/studyPlan";

const on = (month: number, day: number, h: number, m = 0) => new Date(2027, month - 1, day, h, m).getTime();
const at = (h: number, m = 0) => on(2, 22, h, m);
const free = (now: number, events: [number, number][] = [], due: { title: string; dueAt: number }[] = []) => freeMinutes({ now, events: events.map(([start, end]) => ({ start, end })), due });
const gaps = (now: number, events: [number, number][] = []) => freeGaps({ now, events: events.map(([start, end]) => ({ start, end })) });

describe("point 5: the evening", () => {
  it("counts to 22:00, and under 5 minutes is nothing", () => {
    expect(free(at(20))).toBe(120);
    expect(free(at(21, 44))).toBe(16);
  });
  // (round 2, point 7: from 21:45 the late rule holds already)
  it("from 21:45 the late rule holds: 15, and 'full' never flips to '5 minutes'", () => {
    for (const m of [45, 50, 55, 56, 59]) expect(free(at(21, m)), `21:${m}`).toBe(15);
    for (let m = 40; m <= 70; m++) {
      const now = at(21, m);
      expect(plan({ now, free: free(now), gaps: gaps(now) }).full, `21:00 + ${m}`).toBe(false);
    }
  });
  it("before 5:00 at most 15 minutes count", () => {
    for (const now of [at(0), at(2, 30), at(4, 59)]) expect(free(now)).toBe(15);
    expect(free(at(5))).toBe(17 * 60);
    expect(plan({ now: at(2), free: free(at(2)), gaps: gaps(at(2)) })).toMatchObject({ minutes: 5, late: true, full: false });
  });
  it("when 22:00 is past it counts to midnight, 15 minutes at most", () => {
    expect(free(at(22))).toBe(15);
    expect(free(at(23, 30))).toBe(15);
    expect(free(at(23, 50))).toBe(10);
    expect(free(at(23, 57))).toBe(0);
    expect(free(at(22, 30), [[at(22, 30), at(23, 59)]])).toBe(0);
    // 120 minutes less a 30 minute post due in the morning, and still 15
    expect(free(at(22), [], [{ title: "Discussion post", dueAt: on(2, 23, 9) }])).toBe(15);
  });
  it("a gap under 5 minutes does not count", () => {
    // 15 minutes before and after each thing: 18:00 to 18:04, then 19:15 to 22:00
    expect(free(at(18), [[at(18, 19), at(19)]])).toBe(165);
    // one of 5 does
    expect(gaps(at(18), [[at(18, 20), at(21, 45)]])).toEqual([5]);
    expect(gaps(at(18), [[at(18, 19), at(21, 45)]])).toEqual([]);
  });
  const ready: Ready[] = [{ key: "pricing", name: "Pricing", score: 40, due: true, answers: 6, missed: false }, { key: "branding", name: "Branding", score: 60, due: false, answers: 6, missed: false }];
  const plan = (o: { free: number | null; gaps?: number[]; now?: number; size?: number; days?: number }) =>
    dayPlan({ now: o.now ?? at(12), free: o.free, gaps: o.gaps, size: o.size, exams: [{ classId: "m", className: "Marketing", exam: "Midterm", date: new Date(2027, 1, 22 + (o.days ?? 6), 14).toISOString(), weight: 20, ready }] })!;
  it("5 and 12 minutes fit in one gap; 40 may be split over gaps of 10 and more", () => {
    const two = gaps(at(18), [[at(18, 21), at(19)], [at(19, 36), at(21, 45)]]);
    expect(two).toEqual([6, 6]);
    expect(plan({ free: 12, gaps: two })).toMatchObject({ minutes: 5, count: 4, sizes: [5] });
    expect(plan({ free: 12, gaps: two, size: 12 })).toMatchObject({ minutes: 5 });
    expect(plan({ free: 44, gaps: [11, 11, 11, 11] })).toMatchObject({ minutes: 5, sizes: [5, 40] });
    expect(plan({ free: 40, gaps: [30, 10] }).sizes).toEqual([5, 12, 40]);
    expect(plan({ free: 41, gaps: [32, 9] }).sizes).toEqual([5, 12]);
    expect(plan({ free: 45, gaps: [9, 9, 9, 9, 9] })).toMatchObject({ minutes: 5, sizes: [5] });
  });
  it("late at night the warm-up is 5 minutes, and 40 is not offered", () => {
    expect(plan({ now: at(22, 30), free: 15, gaps: [90] })).toMatchObject({ minutes: 5, late: true, full: false, sizes: [5, 12] });
    const unread = plan({ now: at(22, 30), free: null });
    expect(unread).toMatchObject({ minutes: 5, late: true, fits: false });
    expect(unread.sizes).not.toContain(40);
    expect(plan({ now: at(22, 30), free: 15, gaps: [90], days: 1 })).toMatchObject({ days: 1, minutes: 5, late: true });
    expect(plan({ free: 300, days: 1 }).late).toBeFalsy();
  });
});

describe("point 10: the days the clocks change (Mar 14 and Nov 7, 2027)", () => {
  it("is on a clock that changes", () => {
    expect(on(3, 15, 0) - on(3, 14, 0)).toBe(23 * 3600e3);
    expect(on(11, 8, 0) - on(11, 7, 0)).toBe(25 * 3600e3);
  });
  it("counts real minutes until 22:00 on that day's clock", () => {
    // (round 2, point 7: before 5:00 only 15; the clocks have changed by then, so 5:00 to 22:00 is 17 real hours)
    for (const [m, d] of [[3, 14], [11, 7]]) {
      for (const [hh, mm] of [[0, 0], [1, 0], [3, 0], [4, 59]]) expect(free(on(m, d, hh, mm)), `${m}/${d} ${hh}:${mm}`).toBe(15);
      expect(free(on(m, d, 5)), `${m}/${d}`).toBe(17 * 60);
      expect(free(on(m, d, 10)), `${m}/${d}`).toBe(12 * 60);
    }
  });
  it("around the calendar, late, and with work due next morning", () => {
    for (const [m, d] of [[3, 14], [11, 7]]) {
      expect(free(on(m, d, 10), [[on(m, d, 12), on(m, d, 13)]]), `${m}/${d}`).toBe(105 + 525);
      expect(free(on(m, d, 22, 30)), `${m}/${d}`).toBe(15);
      expect(free(on(m, d, 23, 52)), `${m}/${d}`).toBe(8);
      // the day before: due at 11:59 on the changed day counts, at 12:01 it does not
      expect(free(on(m, d - 1, 10), [], [{ title: "Discussion post", dueAt: on(m, d, 11, 59) }]), `${m}/${d}`).toBe(720 - 30);
      expect(free(on(m, d - 1, 10), [], [{ title: "Discussion post", dueAt: on(m, d, 12, 1) }]), `${m}/${d}`).toBe(720);
    }
  });
});
