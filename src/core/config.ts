/**
 * Every number the agent relies on, in one place, with where it came from.
 * "Filing" is Battery Smart's December 2026 draft prospectus as reported by Autocar Pro and
 * others (links in docs/SOURCES.md). "Assumed" needs the company's own data before a rollout.
 */
export const CONFIG = {
  /** Assumed. Typical for GPS and battery trackers. */
  sampleEverySec: 30,

  charging: {
    /** Published e-rickshaw charger datasheets: 58.4 V, 25 A. */
    fullAmps: 25,
    /**
     * Above this charge level a lithium pack takes less and less current. Set for an older pack,
     * so that a charger is never blamed for an ageing battery.
     */
    taperFrom: 0.82,
    taperOver: 0.06,
    /** A battery this full can be handed to a driver. */
    readySoc: 0.9,
    /** Assumed: minutes for a returned battery to become ready again. */
    minutesToReady: 100,
  },

  sensing: {
    /** Below this expected current a battery is nearly full and proves nothing. */
    tellingAmps: 6,
    /** At or below this, no current is flowing. Anything above it proves that the charger has power. */
    zeroAmps: 1,
    /** A battery that should draw at least this much can show whether there is power, even if it proves no more. */
    showsPowerAmps: 2,
    /** A battery fades out as it fills up. One that stops from this much current was cut off. */
    cutOffFromAmps: 3,
    /** Batteries cut off within this many seconds of each other lost the same supply. */
    togetherSec: 60,
    /** A charger delivering this share of what the battery should draw is working. */
    workingShare: 0.6,
    /** Zero readings in a row before we call a charger dead. */
    readingsToBelieve: 3,
    /** Seconds without a word before a tracker counts as silent. */
    silentAfterSec: 240,
    /** Pack temperature that counts as unusual, and the one that stops all work. */
    hotC: 48,
    dangerC: 60,
    /**
     * Assumed: without current a pack cools down. One that gets this many degrees warmer over
     * this many readings (a minute and a half) makes its own heat, which also stops all work.
     */
    selfHeatingC: 3,
    selfHeatingReadings: 4,
    /** How long a past failure of a battery or a charger still counts as history, in days. */
    rememberDays: 14,
  },

  money: {
    /** Filing, FY26: Rs 314.72 crore revenue over 44.01 million swaps. */
    revenuePerSwap: 71.5,
    /** Assumed: about half an hour of a driver's earnings lost on a wasted visit. */
    driverWastedVisit: 60,
    /** Assumed: a special trip, and a stop added to a trip already planned. */
    technicianNow: 400,
    technicianPlanned: 150,
    /** Assumed: about Rs 1,000 for a working day, plus a little for every interruption. */
    partnerMinute: 2,
    partnerInterrupted: 4,
    /**
     * Assumed: treating a real charger fault as a quiet battery. The next battery on that
     * charger will show it, so this is a delay and an annoyed partner, not a disaster.
     */
    missedFault: 300,
    /** Assumed: a good battery taken out of use for a check it did not need. */
    batteryPulledForNothing: 100,
    /** Assumed: an operations person taking the case over. */
    humanTakesOver: 600,
  },

  timing: {
    /** Assumed: middle estimate for how long an area power cut lasts, in minutes. */
    powerCutMin: 45,
    lowVoltageMin: 60,
    phaseBackMin: 90,
    afterRechargeMin: 30,
    /** Give up on "the power will come back by itself" after this many times the middle estimate. */
    patience: 1.6,
    /** How long a stoppage can go on hurting after it ends, because batteries were not charging meanwhile. */
    aftermathMin: 240,
    /** Minutes without an answer before a reminder, then before we stop relying on the partner. */
    remindAfterMin: 4,
    giveUpAfterMin: 12,
    /** A visit this much overdue is treated as a no-show. */
    lateAfterMin: 30,
  },

  loadTest: {
    /** Share of the current a battery should draw. */
    share: 0.8,
    minutes: 5,
    /** Longer after a switch has dropped, because it may drop again under load. */
    minutesAfterTrip: 10,
    /** Longer still when a charger comes back and nobody knows why, or its current has come and gone. A loose plug does that. */
    minutesUnexplained: 15,
    /** How much longer to wait for enough low batteries before going by the ones there are. */
    fewBatteriesMin: 15,
    /** A weak charger is judged only on batteries that want at least this share of full current. */
    weakNeeds: 0.8,
    /** The same fault within this time means the repair did not hold, so the case opens again. */
    watchMin: 60,
  },

  drivers: {
    /** Never plan to use the last fifth of the range. */
    rangeSafety: 0.8,
    /** Assumed: nobody is sent to a station further than this by road from the one they were heading for. */
    detourKm: 10,
    /** Assumed: e-rickshaw speed through city traffic. */
    kmPerMin: 0.25,
    batteriesPerSwap: 2,
    holdMin: 45,
  },

  technicianKmPerMin: 0.35,
} as const;

/** The least current a healthy battery should draw at this charge level on a healthy charger. */
export function expectedAmps(soc: number): number {
  const { fullAmps, taperFrom, taperOver } = CONFIG.charging;
  if (soc >= 0.995) return 0;
  return soc <= taperFrom ? fullAmps : fullAmps * Math.exp(-(soc - taperFrom) / taperOver);
}
