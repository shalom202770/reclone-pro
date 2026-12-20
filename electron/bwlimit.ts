/** Speed limit with an optional daily "limited hours" window, turned into rclone's --bwlimit value. */
export interface BwSchedule { enabled: boolean; from: string; to: string; limit: string }
export interface BwSettings { bwlimitDownload?: string; bwlimitUpload?: string; bwSchedule?: BwSchedule }

const isLimit = (v?: string) => !!v && v !== '0' && v !== 'Unlimited';
const validTime = (v?: string) => !!v && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/**
 * rclone timetable: "HH:MM,UP:DOWN HH:MM,UP:DOWN ...", each entry holds until the next one, wrapping around midnight.
 * Inside the window both directions use the window limit; outside it the normal upload/download limits apply.
 * Returns '' when nothing is limited.
 */
export const buildBwLimit = (s: BwSettings): string => {
  const up = isLimit(s.bwlimitUpload) ? s.bwlimitUpload! : 'off';
  const down = isLimit(s.bwlimitDownload) ? s.bwlimitDownload! : 'off';
  const normal = up === 'off' && down === 'off' ? 'off' : `${up}:${down}`;
  const w = s.bwSchedule;
  if (w?.enabled && isLimit(w.limit) && validTime(w.from) && validTime(w.to) && w.from !== w.to) {
    const entries = [{ at: w.from, v: w.limit }, { at: w.to, v: normal }].sort((a, b) => a.at.localeCompare(b.at));
    return entries.map((e) => `${e.at},${e.v}`).join(' ');
  }
  return normal === 'off' ? '' : normal;
};
